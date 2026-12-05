/**
 * The Drive probe of a store-mode project (ADR-053, ADR-057), in the
 * publisher: every five minutes it reads Drive as the sync selects it and
 * starts the publish Workflow when what it would select has changed, at the
 * first tick of a newly deployed version, and once a day without a change.
 * "Sync now" asks it for a run at once, at most once a minute.
 *
 * It keeps the Git probe's rules, through the same governor, except the ones
 * that save Actions minutes: no pause between runs and no budget, since a
 * publish costs none and touches only what changed. One run goes at a time,
 * and one still going after an hour is terminated and counted as failed.
 *
 * A run that committed but whose index sync the instance refused owes one,
 * as does a run that failed, which may have failed after its commit; each
 * tick after it starts that sync until the instance takes it.
 *
 * Its state is one Durable Object's: fingerprints, times, a Workflow
 * instance's ID, a deployed version's and whether a sync is owed. Never a
 * name, a path or a text. `publisherStatus` reads its age from it.
 */
import type { DriveFingerprint } from '@ctcstack/ctcdocs-sync/probe';

import {
  decide,
  DEFAULT_PROBE_SETTINGS,
  dispatched,
  dispatchFailed,
  initialState,
  observe,
  requestRun,
  runEnded,
  type ProbeSettings,
  type ProbeState,
} from '../probe/governor.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const PUBLISHER_PROBE_SETTINGS: ProbeSettings = {
  ...DEFAULT_PROBE_SETTINGS,
  cooldownMilliseconds: 0,
  monthlyMinutes: Number.POSITIVE_INFINITY,
  longestRunMilliseconds: 60 * MINUTE,
  usualRunMinutes: 0,
};

/** "Sync now" starts at most one run a minute. */
const REQUEST_INTERVAL_MILLISECONDS = MINUTE;

/** What the probe's Durable Object keeps its state in. */
export interface DurableObjectStateLike {
  readonly storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
}

interface WorkflowInstanceLike {
  readonly id: string;
  status(): Promise<{ readonly status: string; readonly output?: unknown }>;
  terminate(): Promise<void>;
}

export interface WorkflowLike {
  create(options?: { id?: string }): Promise<WorkflowInstanceLike>;
  get(id: string): Promise<WorkflowInstanceLike>;
}

export interface PublisherProbeState {
  readonly governor: ProbeState;
  /** The Workflow instance the probe started and has not seen end. */
  readonly instance?: string;
  /** The deployed version the probe last started a run for. */
  readonly version?: string;
  /** When the probe last started a run, for any reason. */
  readonly startedAt?: number;
  /** A run committed, and the index has not yet taken its sync. */
  readonly indexOwed?: true;
  /** When the probe last saw a run end that succeeded. */
  readonly publishedAt?: number;
}

/** The index the probe starts an owed sync on. */
export interface IndexLike {
  sync(): Promise<void>;
}

export interface PublisherTickDependencies {
  readonly workflow: WorkflowLike;
  readonly readFingerprint: () => Promise<DriveFingerprint>;
  readonly now: () => number;
  /** The deployed version's ID, when the Worker is bound to its metadata. */
  readonly version: string | undefined;
  /** The instance that indexes the bucket, when one is bound. */
  readonly index?: IndexLike | undefined;
}

const RUNNING = new Set([
  'queued',
  'running',
  'paused',
  'waiting',
  'waitingForPause',
]);

/**
 * Whether the instance is still going. One Cloudflare cannot be asked about
 * is taken to be going, so a passing error never starts a second run beside
 * it; the hour's limit releases one that is truly lost.
 */
async function stillGoing(
  workflow: WorkflowLike,
  id: string,
): Promise<
  | { going: true; instance?: WorkflowInstanceLike }
  | { going: false; succeeded: boolean; indexOwed: boolean }
> {
  let instance: WorkflowInstanceLike;
  let status: string;
  let output: unknown;
  try {
    instance = await workflow.get(id);
    ({ status, output } = await instance.status());
  } catch {
    return { going: true };
  }
  if (RUNNING.has(status)) {
    return { going: true, instance };
  }
  return {
    going: false,
    succeeded: status === 'complete',
    indexOwed:
      typeof output === 'object' &&
      output !== null &&
      (output as { index?: unknown }).index === 'owed',
  };
}

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ...fields }));
}

/** Watches the run going, if any: ends it in the state once it has ended. */
async function watchRun(
  state: PublisherProbeState,
  workflow: WorkflowLike,
  now: number,
): Promise<PublisherProbeState> {
  const { instance: id, governor } = state;
  if (id === undefined) {
    return state;
  }
  const watched = await stillGoing(workflow, id);
  let succeeded: boolean;
  let indexOwed = state.indexOwed === true;
  if (watched.going) {
    const startedAt = governor.run?.dispatchedAt ?? now;
    if (now - startedAt < PUBLISHER_PROBE_SETTINGS.longestRunMilliseconds) {
      return state;
    }
    try {
      await watched.instance?.terminate();
    } catch {
      // Released all the same: an instance that will not stop must not keep
      // the probe from publishing.
    }
    console.error(
      JSON.stringify({ event: 'publish-run-released', instance: id }),
    );
    succeeded = false;
    indexOwed = true;
  } else {
    succeeded = watched.succeeded;
    // A run that failed may have failed after its commit, with no output
    // to say so: a sync it did not need costs nothing.
    indexOwed ||= watched.indexOwed || !succeeded;
    log('publish-run-ended', { instance: id, succeeded });
  }
  const publishedAt = succeeded ? now : state.publishedAt;
  return {
    ...(state.version === undefined ? {} : { version: state.version }),
    ...(state.startedAt === undefined ? {} : { startedAt: state.startedAt }),
    ...(indexOwed ? { indexOwed: true as const } : {}),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    governor: runEnded(governor, { succeeded, minutes: 0 }, now),
  };
}

/**
 * The probe's age, as content health and an outside monitor read it
 * (ADR-053): when it last read Drive and when it last saw a publish
 * succeed, each also as seconds ago, the runs that failed in a row, and
 * whether one is going. A probe that is down starts nothing, so its age is
 * the signal. Times and counts only.
 */
export interface PublisherStatus {
  readonly checkedAt: string | null;
  readonly checkedSecondsAgo: number | null;
  readonly publishedAt: string | null;
  readonly publishedSecondsAgo: number | null;
  readonly failures: number;
  readonly running: boolean;
}

export function publisherStatus(
  state: PublisherProbeState | undefined,
  now: number,
): PublisherStatus {
  const at = (time: number | undefined) =>
    time === undefined ? null : new Date(time).toISOString();
  const ago = (time: number | undefined) =>
    time === undefined ? null : Math.max(0, Math.floor((now - time) / 1000));
  const checked = state?.governor.lastCheckAt;
  return {
    checkedAt: at(checked),
    checkedSecondsAgo: ago(checked),
    publishedAt: at(state?.publishedAt),
    publishedSecondsAgo: ago(state?.publishedAt),
    failures: state?.governor.failures ?? 0,
    running: state?.instance !== undefined,
  };
}

async function start(
  state: PublisherProbeState,
  workflow: WorkflowLike,
  now: number,
): Promise<PublisherProbeState & { readonly instance: string }> {
  const instance = await workflow.create();
  return {
    ...state,
    governor: dispatched(state.governor, undefined, now),
    instance: instance.id,
    startedAt: now,
  };
}

/**
 * One tick: watch the run going, ask for a run a new version or the day
 * needs, read Drive, and start a run if the governor says so. What went
 * wrong is logged by stage and leaves the state as far as it got.
 */
export async function publisherTick(
  previous: PublisherProbeState | undefined,
  dependencies: PublisherTickDependencies,
): Promise<PublisherProbeState> {
  // A tick's time is the minute its cron fired, as the Git probe's is.
  const now = Math.floor(dependencies.now() / MINUTE) * MINUTE;
  let state = await watchRun(
    previous ?? { governor: initialState(now) },
    dependencies.workflow,
    now,
  );

  if (state.indexOwed && dependencies.index) {
    state = await syncOwed(state, dependencies.index);
  }

  if (state.instance === undefined) {
    const { version } = dependencies;
    if (version !== undefined && version !== state.version) {
      state = { ...state, governor: requestRun(state.governor, now), version };
      log('publish-requested', { reason: 'version' });
    } else if (state.startedAt !== undefined && now - state.startedAt >= DAY) {
      state = { ...state, governor: requestRun(state.governor, now) };
      log('publish-requested', { reason: 'daily' });
    }
  }

  let fingerprint: DriveFingerprint;
  try {
    fingerprint = await dependencies.readFingerprint();
  } catch (error: unknown) {
    console.error(JSON.stringify({ event: 'probe-failed', ...stageOf(error) }));
    return state;
  }
  state = {
    ...state,
    governor: observe(state.governor, fingerprint.fingerprint, now),
  };

  const decision = decide(state.governor, now, PUBLISHER_PROBE_SETTINGS);
  if (decision.action === 'dispatch') {
    try {
      state = await start(state, dependencies.workflow, now);
    } catch {
      console.error(JSON.stringify({ event: 'publish-start-failed' }));
      state = { ...state, governor: dispatchFailed(state.governor, now) };
    }
  }
  log('probe', {
    action: decision.action,
    reason: decision.reason,
    items: fingerprint.items,
    scope: fingerprint.scope,
    failures: state.governor.failures,
    ...(state.instance === undefined ? {} : { instance: state.instance }),
  });
  return state;
}

/** Starts the sync a run owes; a refusal keeps it owed for the next tick. */
async function syncOwed(
  state: PublisherProbeState,
  index: IndexLike,
): Promise<PublisherProbeState> {
  try {
    await index.sync();
  } catch {
    log('index-sync-owed');
    return state;
  }
  log('index-synced');
  const synced: {
    -readonly [K in keyof PublisherProbeState]: PublisherProbeState[K];
  } = { ...state };
  delete synced.indexOwed;
  return synced;
}

export type RunRequest =
  | { readonly started: true; readonly instance: string }
  | {
      readonly started: false;
      readonly reason: 'running' | 'too-soon';
      readonly instance?: string;
    };

/** "Sync now": a run at once, unless one is going or one just started. */
export async function requestPublish(
  previous: PublisherProbeState | undefined,
  dependencies: Pick<PublisherTickDependencies, 'workflow' | 'now'>,
): Promise<{ state: PublisherProbeState; request: RunRequest }> {
  const now = dependencies.now();
  const state = await watchRun(
    previous ?? { governor: initialState(now) },
    dependencies.workflow,
    now,
  );
  if (state.instance !== undefined) {
    return {
      state,
      request: { started: false, reason: 'running', instance: state.instance },
    };
  }
  if (
    state.startedAt !== undefined &&
    now - state.startedAt < REQUEST_INTERVAL_MILLISECONDS
  ) {
    return { state, request: { started: false, reason: 'too-soon' } };
  }
  const next = await start(state, dependencies.workflow, now);
  log('publish-requested', { reason: 'sync-now' });
  return {
    state: next,
    request: { started: true, instance: next.instance },
  };
}

function stageOf(error: unknown): { stage: string; status?: number } {
  if (error !== null && typeof error === 'object' && 'stage' in error) {
    const { stage, status } = error as { stage?: unknown; status?: unknown };
    return {
      stage: `google-${String(stage)}`,
      ...(typeof status === 'number' ? { status } : {}),
    };
  }
  return { stage: 'unknown' };
}
