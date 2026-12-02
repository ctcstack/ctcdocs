/**
 * The Drive probe (ADR-057): every five minutes it reads the Shared Drive the
 * way the sync does, and starts the project's sync workflow when what the
 * sync would select has changed.
 *
 * It runs in the directory Worker, which has no route, on a cron of its own.
 * Its two secrets, a Drive reader's service account key and a GitHub App's
 * private key, never sit in the Worker that answers readers. One Durable
 * Object holds its state and runs one tick at a time. It logs decisions,
 * counts, minutes and run numbers, never a name or a token.
 */
import { readDriveFingerprint } from '@ctcstack/ctcdocs-sync/probe';
import { z } from 'zod';

import { accessToken, parseServiceAccountKey } from '../directory/refresh.js';
import {
  decide,
  DEFAULT_PROBE_SETTINGS,
  dispatched,
  dispatchFailed,
  initialState,
  observe,
  runEnded,
  type ProbeSettings,
  type ProbeState,
} from './governor.js';
import {
  dispatchWorkflow,
  GitHubError,
  importAppKey,
  installationToken,
  runOutcome,
  type GitHubTarget,
} from './github.js';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';
/** The probe's cron, as `PLATFORM_WORKERS.probeSchedule` declares it. */
export const PROBE_SCHEDULE = '*/5 * * * *';
const STATE_KEY = 'state';

interface DurableObjectStorageLike {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

interface DurableObjectStateLike {
  readonly storage: DurableObjectStorageLike;
}

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: string, init?: RequestInit): Promise<Response>;
  };
}

export interface ProbeEnv {
  /** Present where the probe runs: production, once it is configured. */
  readonly PROBE?: DurableObjectNamespaceLike;
  readonly PROBE_DRIVE_KEY?: string;
  readonly PROBE_GITHUB_KEY?: string;
  readonly GOOGLE_DRIVE_ID?: string;
  readonly GOOGLE_ROOT_FOLDER_ID?: string;
  readonly GOOGLE_IGNORED_FOLDER_IDS?: string;
  readonly PROBE_GITHUB_APP_ID?: string;
  readonly PROBE_GITHUB_INSTALLATION_ID?: string;
  readonly PROBE_REPOSITORY?: string;
  readonly PROBE_WORKFLOW?: string;
  readonly PROBE_REF?: string;
  readonly PROBE_MONTHLY_MINUTES?: string;
}

const driveIdentifier = z.string().regex(/^[A-Za-z0-9_-]+$/u);

/** The probe's variables. A missing or malformed one stops it, by name. */
const probeEnvironmentSchema = z.object({
  GOOGLE_DRIVE_ID: driveIdentifier,
  GOOGLE_ROOT_FOLDER_ID: driveIdentifier,
  GOOGLE_IGNORED_FOLDER_IDS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .pipe(z.array(driveIdentifier)),
  PROBE_GITHUB_APP_ID: z.string().regex(/^[A-Za-z0-9.]+$/u),
  PROBE_GITHUB_INSTALLATION_ID: z.string().regex(/^\d+$/u),
  PROBE_REPOSITORY: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u),
  PROBE_WORKFLOW: z.string().regex(/^[A-Za-z0-9_.-]+\.ya?ml$/u),
  PROBE_REF: z.string().min(1).default('main'),
  PROBE_MONTHLY_MINUTES: z.coerce.number().int().positive(),
});

export interface ProbeConfiguration {
  readonly scope: {
    readonly driveId: string;
    readonly rootFolderId: string;
    readonly ignoredFolderIds: readonly string[];
  };
  readonly github: GitHubTarget;
  readonly settings: ProbeSettings;
}

export function probeConfiguration(env: ProbeEnv): ProbeConfiguration {
  const parsed = probeEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    // Names the variables, never their values.
    const names = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0]))),
    ].sort();
    throw new Error(`The probe's variables are invalid: ${names.join(', ')}.`);
  }
  const value = parsed.data;
  return {
    scope: {
      driveId: value.GOOGLE_DRIVE_ID,
      rootFolderId: value.GOOGLE_ROOT_FOLDER_ID,
      ignoredFolderIds: value.GOOGLE_IGNORED_FOLDER_IDS,
    },
    github: {
      appId: value.PROBE_GITHUB_APP_ID,
      installationId: value.PROBE_GITHUB_INSTALLATION_ID,
      repository: value.PROBE_REPOSITORY,
      workflow: value.PROBE_WORKFLOW,
      ref: value.PROBE_REF,
    },
    settings: {
      ...DEFAULT_PROBE_SETTINGS,
      monthlyMinutes: value.PROBE_MONTHLY_MINUTES,
    },
  };
}

export interface TickDependencies {
  readonly fetch: typeof fetch;
  readonly now: () => number;
}

function stageOf(error: unknown): { stage: string; status?: number } {
  if (error instanceof GitHubError) {
    return {
      stage: `github-${error.stage}`,
      ...(error.status === undefined ? {} : { status: error.status }),
    };
  }
  if (error !== null && typeof error === 'object' && 'stage' in error) {
    const { stage, status } = error as { stage?: unknown; status?: unknown };
    return {
      stage: `google-${String(stage)}`,
      ...(typeof status === 'number' ? { status } : {}),
    };
  }
  return { stage: 'unknown' };
}

/**
 * One tick's work: see whether the probe's run has ended, read Drive, and
 * dispatch if the governor says so. Returns the next state; what went wrong is
 * logged and leaves the state as far as it got.
 */
export async function tick(
  env: ProbeEnv,
  previous: ProbeState | undefined,
  dependencies: TickDependencies,
): Promise<ProbeState> {
  const configuration = probeConfiguration(env);
  /*
   * A tick's time is the minute its cron fired, whenever in that minute it
   * runs: ticks are then exactly five minutes apart, and the quiet period,
   * the pause and the longest wait need no allowance for drift.
   */
  const tickTime = Math.floor(dependencies.now() / 60_000) * 60_000;
  const now = () => tickTime;
  let state = previous ?? initialState(now());
  let githubToken: string | undefined;
  const github = async (): Promise<string> => {
    githubToken ??= await installationToken(
      configuration.github,
      await importAppKey(env.PROBE_GITHUB_KEY),
      dependencies.fetch,
      now(),
    );
    return githubToken;
  };
  const failed = (error: unknown) =>
    console.error(JSON.stringify({ event: 'probe-failed', ...stageOf(error) }));

  const run = state.run;
  if (run && run.id === undefined) {
    // GitHub did not name the run, so it cannot be watched: it is taken to
    // have ended, at its usual cost, once a run would have.
    if (
      now() - run.dispatchedAt >=
      configuration.settings.unnamedRunMilliseconds
    ) {
      console.log(
        JSON.stringify({
          event: 'probe-run-assumed',
          minutes: configuration.settings.usualRunMinutes,
        }),
      );
      state = runEnded(
        state,
        { succeeded: true, minutes: configuration.settings.usualRunMinutes },
        now(),
      );
    }
  } else if (run?.id !== undefined) {
    const id = run.id;
    let outcome: Awaited<ReturnType<typeof runOutcome>>;
    let unknown = false;
    try {
      outcome = await runOutcome(
        configuration.github,
        await github(),
        id,
        dependencies.fetch,
      );
    } catch (error: unknown) {
      failed(error);
      // Only the run's own address answering 404 means GitHub no longer
      // knows it; a 404 for the token means the App's installation is wrong.
      unknown =
        error instanceof GitHubError &&
        error.stage === 'run' &&
        error.status === 404;
    }
    if (outcome) {
      console.log(
        JSON.stringify({
          event: 'probe-run-ended',
          run: id,
          succeeded: outcome.succeeded,
          ...(outcome.cancelled ? { cancelled: true } : {}),
          minutes: outcome.minutes,
        }),
      );
      state = runEnded(state, outcome, now());
    } else if (
      unknown ||
      now() - run.dispatchedAt > configuration.settings.longestRunMilliseconds
    ) {
      // A run GitHub no longer knows, or one still queued, waiting or going
      // after hours, must not keep the probe from reading Drive: it is
      // counted as failed, at a run's usual cost since it may still be
      // billed, and what it carried is pending again.
      console.error(
        JSON.stringify({
          event: 'probe-run-released',
          run: id,
          reason: unknown ? 'unknown' : 'overdue',
        }),
      );
      state = runEnded(
        state,
        {
          succeeded: false,
          minutes: configuration.settings.usualRunMinutes,
        },
        now(),
      );
    }
  }

  let items: number;
  let scope: string;
  try {
    const key = parseServiceAccountKey(env.PROBE_DRIVE_KEY, 'probe Drive key');
    const fingerprint = await readDriveFingerprint({
      ...configuration.scope,
      accessTokenProvider: {
        getAccessToken: () =>
          accessToken(key, dependencies.fetch, now(), [DRIVE_SCOPE]),
      },
      fetchImplementation: dependencies.fetch,
    });
    items = fingerprint.items;
    scope = fingerprint.scope;
    state = observe(state, fingerprint.fingerprint, now());
  } catch (error: unknown) {
    failed(error);
    return state;
  }

  const decision = decide(state, now(), configuration.settings);
  if (decision.action === 'dispatch') {
    try {
      const runId = await dispatchWorkflow(
        configuration.github,
        await github(),
        dependencies.fetch,
      );
      state = dispatched(state, runId, now());
      if (runId === undefined) {
        console.error(JSON.stringify({ event: 'probe-run-unnamed' }));
      }
    } catch (error: unknown) {
      failed(error);
      state = dispatchFailed(state, now());
    }
  }
  console.log(
    JSON.stringify({
      event: 'probe',
      action: decision.action,
      reason: decision.reason,
      items,
      scope,
      minutes: state.minutes,
      failures: state.failures,
      ...(state.run?.id === undefined ? {} : { run: state.run.id }),
    }),
  );
  return state;
}

/** The one Durable Object that holds the probe's state. */
export class Probe {
  /**
   * A tick that outlasts its interval — Drive retrying, say — makes the next
   * one skip, rather than run beside it on the same state.
   */
  private ticking = false;

  constructor(
    private readonly state: DurableObjectStateLike,
    private readonly env: ProbeEnv,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response(null, { status: 405 });
    }
    if (this.ticking) {
      console.log(JSON.stringify({ event: 'probe-skipped' }));
      return new Response(null, { status: 204 });
    }
    this.ticking = true;
    try {
      const previous = await this.state.storage.get<ProbeState>(STATE_KEY);
      const next = await tick(this.env, previous, {
        fetch: (input, init) => fetch(input, init),
        now: () => Date.now(),
      });
      await this.state.storage.put(STATE_KEY, next);
    } finally {
      this.ticking = false;
    }
    return new Response(null, { status: 204 });
  }
}

/** The probe's cron fired: hand the tick to its one Durable Object. */
export async function runProbe(env: ProbeEnv): Promise<void> {
  if (!env.PROBE) {
    throw new Error(
      "The probe's cron fired, but its Durable Object binding is missing.",
    );
  }
  const probe = env.PROBE.get(env.PROBE.idFromName('probe'));
  const response = await probe.fetch('https://probe/tick', {
    method: 'POST',
  });
  if (!response.ok) {
    throw new Error(`The probe's tick failed (${response.status}).`);
  }
}
