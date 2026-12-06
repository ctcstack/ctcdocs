/**
 * When the probe starts the sync (ADR-057). Pure: the state goes in, the
 * state and the decision come out, so every rule is tested without a clock,
 * Drive or GitHub.
 *
 * The state holds fingerprints, times, a run's number and minutes. Never a
 * name, a path or a document's text.
 */

export interface ProbeSettings {
  /** How long Drive must be still before a dispatch. */
  readonly quietMilliseconds: number;
  /**
   * How long after a run that succeeded starts the next may start: a long
   * editing session then publishes in batches, not at every pause.
   */
  readonly cooldownMilliseconds: number;
  /** How long a change may wait while editors keep saving. */
  readonly maxWaitMilliseconds: number;
  /** The quiet period once most of the month's budget is spent. */
  readonly busyQuietMilliseconds: number;
  /** Billed Actions minutes the probe may spend in a calendar month (UTC). */
  readonly monthlyMinutes: number;
  /** The share of the budget past which the quiet period grows. */
  readonly busyShare: number;
  /**
   * Failures in a row after which the probe waits before trying the same
   * fingerprint again: the backoff, doubled with each further failure, up to
   * the longest backoff. A new change is tried without waiting.
   */
  readonly failuresBeforeBackoff: number;
  readonly backoffMilliseconds: number;
  readonly longestBackoffMilliseconds: number;
  /** A run that has not ended after this long is taken to have failed. */
  readonly longestRunMilliseconds: number;
  /**
   * A run GitHub did not name cannot be watched: it is taken to have ended
   * after this long.
   */
  readonly unnamedRunMilliseconds: number;
  /**
   * What a publishing run usually costs: counted for a run whose minutes the
   * probe cannot read, one GitHub did not name or one it released.
   */
  readonly usualRunMinutes: number;
}

const MINUTE = 60_000;

export const DEFAULT_PROBE_SETTINGS: Omit<ProbeSettings, 'monthlyMinutes'> = {
  quietMilliseconds: 5 * MINUTE,
  cooldownMilliseconds: 30 * MINUTE,
  maxWaitMilliseconds: 20 * MINUTE,
  busyQuietMilliseconds: 15 * MINUTE,
  busyShare: 0.8,
  failuresBeforeBackoff: 3,
  backoffMilliseconds: 60 * MINUTE,
  longestBackoffMilliseconds: 24 * 60 * MINUTE,
  longestRunMilliseconds: 6 * 60 * MINUTE,
  unnamedRunMilliseconds: 15 * MINUTE,
  usualRunMinutes: 12,
};

export interface ProbeState {
  /** The latest fingerprint read, and when it was first read. */
  readonly seen?: string;
  readonly seenAt?: number;
  /** The fingerprint the last dispatch started from. */
  readonly started?: string;
  /** When the oldest change not yet dispatched was first read. */
  readonly pendingSince?: number;
  /**
   * The run the probe started and has not seen end. `id` is absent when
   * GitHub did not name it.
   */
  readonly run?: { readonly id?: number; readonly dispatchedAt: number };
  /** Dispatches or runs that failed in a row. */
  readonly failures: number;
  /** The fingerprint the latest failure was trying to publish. */
  readonly failedOn?: string;
  readonly lastAttemptAt?: number;
  /**
   * When the last run that succeeded, or is still running, was dispatched:
   * the pause runs from it. A run that failed or was cancelled leaves none.
   */
  readonly lastDispatchedAt?: number;
  /** The calendar month (UTC, `YYYY-MM`) the minutes count. */
  readonly month: string;
  readonly minutes: number;
  readonly lastCheckAt?: number;
}

export function initialState(now: number): ProbeState {
  return { failures: 0, month: monthOf(now), minutes: 0 };
}

function monthOf(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}

/** The state without the named fields. */
function without(
  state: ProbeState,
  ...keys: readonly (keyof ProbeState)[]
): ProbeState {
  return Object.fromEntries(
    Object.entries(state).filter(
      ([key]) => !keys.includes(key as keyof ProbeState),
    ),
  ) as unknown as ProbeState;
}

function pending(state: ProbeState): boolean {
  return state.seen !== undefined && state.seen !== state.started;
}

/** A new month starts with no minutes spent. */
function withMonth(state: ProbeState, now: number): ProbeState {
  const month = monthOf(now);
  return month === state.month ? state : { ...state, month, minutes: 0 };
}

/** The probe read Drive. */
export function observe(
  state: ProbeState,
  fingerprint: string,
  now: number,
): ProbeState {
  const current = withMonth(state, now);
  const next: ProbeState =
    fingerprint === current.seen
      ? { ...current, lastCheckAt: now }
      : { ...current, seen: fingerprint, seenAt: now, lastCheckAt: now };
  if (!pending(next)) {
    return without(next, 'pendingSince');
  }
  return next.pendingSince === undefined
    ? { ...next, pendingSince: now }
    : next;
}

export interface RunEnd {
  readonly succeeded: boolean;
  /**
   * Cancelled before it published, as GitHub does to a run still waiting
   * when a newer one joins its concurrency group: neither a success nor a
   * failure, so what it carried is pending again without a backoff.
   */
  readonly cancelled?: boolean;
  readonly minutes: number;
}

/** The run the probe started has ended. */
export function runEnded(
  state: ProbeState,
  outcome: RunEnd,
  now: number,
): ProbeState {
  const rest = without(withMonth(state, now), 'run');
  const counted = { ...rest, minutes: rest.minutes + outcome.minutes };
  if (outcome.succeeded) {
    return { ...without(counted, 'failedOn'), failures: 0 };
  }
  // Nothing was published, so nothing to pause after: a fix goes out at once.
  const unpublished = without(counted, 'lastDispatchedAt');
  if (outcome.cancelled) {
    return {
      ...without(unpublished, 'started'),
      pendingSince: unpublished.pendingSince ?? now,
    };
  }
  // What it started from was not published: it is pending again.
  const failed = without(unpublished, 'started', 'failedOn');
  const failedOn = unpublished.started ?? unpublished.seen;
  return {
    ...failed,
    ...(failedOn === undefined ? {} : { failedOn }),
    failures: unpublished.failures + 1,
    pendingSince: unpublished.pendingSince ?? now,
  };
}

/**
 * GitHub accepted a dispatch. `runId` is absent if it named no run; the run
 * is held all the same, so that it is counted and runs alone.
 */
export function dispatched(
  state: ProbeState,
  runId: number | undefined,
  now: number,
): ProbeState {
  const rest = without(state, 'pendingSince', 'run');
  return {
    ...rest,
    ...(state.seen === undefined ? {} : { started: state.seen }),
    run: { ...(runId === undefined ? {} : { id: runId }), dispatchedAt: now },
    lastAttemptAt: now,
    lastDispatchedAt: now,
  };
}

/**
 * A run is wanted whether or not Drive changed: a new deployed version, or
 * the daily backstop. What was last started counts as pending again, so the
 * usual rules decide when it starts; a run going is left alone. Like a new
 * change, a request is not held back by the failures before it: a new
 * version may be the fix, and the backstop comes once a day.
 */
export function requestRun(state: ProbeState, now: number): ProbeState {
  if (state.run) {
    return state;
  }
  const rest = without(state, 'started', 'failedOn');
  // Without a reading yet, the first one makes the request pending.
  return rest.seen === undefined
    ? rest
    : { ...rest, pendingSince: state.pendingSince ?? now };
}

/** GitHub refused a dispatch, or could not be reached. */
export function dispatchFailed(state: ProbeState, now: number): ProbeState {
  return {
    ...without(state, 'failedOn'),
    ...(state.seen === undefined ? {} : { failedOn: state.seen }),
    failures: state.failures + 1,
    lastAttemptAt: now,
  };
}

/**
 * How long the probe waits before trying a fingerprint that has failed again:
 * nothing until the failures reach the threshold, then the backoff, doubled
 * with each further failure, up to the longest backoff.
 */
export function backoffMilliseconds(
  failures: number,
  settings: ProbeSettings,
): number {
  if (failures < settings.failuresBeforeBackoff) {
    return 0;
  }
  return Math.min(
    settings.backoffMilliseconds *
      2 ** (failures - settings.failuresBeforeBackoff),
    settings.longestBackoffMilliseconds,
  );
}

export type Decision =
  | { readonly action: 'dispatch'; readonly reason: 'still' | 'waited' }
  | {
      readonly action: 'wait';
      readonly reason:
        'idle' | 'running' | 'quiet' | 'cooldown' | 'backoff' | 'budget';
    };

export function decide(
  state: ProbeState,
  now: number,
  settings: ProbeSettings,
): Decision {
  if (state.run) {
    return { action: 'wait', reason: 'running' };
  }
  if (!pending(state)) {
    return { action: 'wait', reason: 'idle' };
  }
  const minutes = monthOf(now) === state.month ? state.minutes : 0;
  if (minutes >= settings.monthlyMinutes) {
    return { action: 'wait', reason: 'budget' };
  }
  // A run that fails every time must not spend the month on one input; a new
  // change, which may be the fix, is tried at once.
  if (
    state.seen === state.failedOn &&
    state.lastAttemptAt !== undefined &&
    now - state.lastAttemptAt < backoffMilliseconds(state.failures, settings)
  ) {
    return { action: 'wait', reason: 'backoff' };
  }
  if (
    state.lastDispatchedAt !== undefined &&
    now - state.lastDispatchedAt < settings.cooldownMilliseconds
  ) {
    return { action: 'wait', reason: 'cooldown' };
  }
  const quiet =
    minutes >= settings.monthlyMinutes * settings.busyShare
      ? settings.busyQuietMilliseconds
      : settings.quietMilliseconds;
  if (now - (state.seenAt ?? now) >= quiet) {
    return { action: 'dispatch', reason: 'still' };
  }
  if (now - (state.pendingSince ?? now) >= settings.maxWaitMilliseconds) {
    return { action: 'dispatch', reason: 'waited' };
  }
  return { action: 'wait', reason: 'quiet' };
}
