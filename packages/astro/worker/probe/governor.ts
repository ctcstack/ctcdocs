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
  /** How long a change may wait while editors keep saving. */
  readonly maxWaitMilliseconds: number;
  /** The quiet period once most of the month's budget is spent. */
  readonly busyQuietMilliseconds: number;
  /** Billed Actions minutes the probe may spend in a calendar month (UTC). */
  readonly monthlyMinutes: number;
  /** The share of the budget past which the quiet period grows. */
  readonly busyShare: number;
  /** Failures in a row after which the probe tries once per backoff. */
  readonly failuresBeforeBackoff: number;
  readonly backoffMilliseconds: number;
}

const MINUTE = 60_000;

export const DEFAULT_PROBE_SETTINGS: Omit<ProbeSettings, 'monthlyMinutes'> = {
  quietMilliseconds: 3 * MINUTE,
  maxWaitMilliseconds: 20 * MINUTE,
  busyQuietMilliseconds: 15 * MINUTE,
  busyShare: 0.8,
  failuresBeforeBackoff: 3,
  backoffMilliseconds: 60 * MINUTE,
};

export interface ProbeState {
  /** The latest fingerprint read, and when it was first read. */
  readonly seen?: string;
  readonly seenAt?: number;
  /** The fingerprint the last dispatch started from. */
  readonly started?: string;
  /** When the oldest change not yet dispatched was first read. */
  readonly pendingSince?: number;
  /** The run the probe started and has not seen end. */
  readonly run?: { readonly id: number; readonly dispatchedAt: number };
  /** Dispatches or runs that failed in a row. */
  readonly failures: number;
  readonly lastAttemptAt?: number;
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

/** The run the probe started has ended. */
export function runEnded(
  state: ProbeState,
  outcome: { readonly succeeded: boolean; readonly minutes: number },
  now: number,
): ProbeState {
  const rest = without(withMonth(state, now), 'run');
  const counted = { ...rest, minutes: rest.minutes + outcome.minutes };
  if (outcome.succeeded) {
    return { ...counted, failures: 0 };
  }
  // What it started from was not published: it is pending again.
  const failed = without(counted, 'started');
  return {
    ...failed,
    failures: counted.failures + 1,
    pendingSince: counted.pendingSince ?? now,
  };
}

/** GitHub accepted a dispatch. `runId` is absent if it named no run. */
export function dispatched(
  state: ProbeState,
  runId: number | undefined,
  now: number,
): ProbeState {
  const rest = without(state, 'pendingSince', 'run');
  return {
    ...rest,
    ...(state.seen === undefined ? {} : { started: state.seen }),
    ...(runId === undefined ? {} : { run: { id: runId, dispatchedAt: now } }),
    lastAttemptAt: now,
  };
}

/** GitHub refused a dispatch, or could not be reached. */
export function dispatchFailed(state: ProbeState, now: number): ProbeState {
  return { ...state, failures: state.failures + 1, lastAttemptAt: now };
}

export type Decision =
  | { readonly action: 'dispatch'; readonly reason: 'still' | 'waited' }
  | {
      readonly action: 'wait';
      readonly reason: 'idle' | 'running' | 'quiet' | 'backoff' | 'budget';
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
  if (
    state.failures >= settings.failuresBeforeBackoff &&
    state.lastAttemptAt !== undefined &&
    now - state.lastAttemptAt < settings.backoffMilliseconds
  ) {
    return { action: 'wait', reason: 'backoff' };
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
