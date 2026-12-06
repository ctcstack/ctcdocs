import { describe, expect, it } from 'vitest';

import {
  backoffMilliseconds,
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
} from './governor.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 10, 30, 9, 0);
const SETTINGS: ProbeSettings = {
  ...DEFAULT_PROBE_SETTINGS,
  monthlyMinutes: 600,
};

/** A probe that published fingerprint `a` an hour before `START`. */
function settled(now = START - 60 * MINUTE): ProbeState {
  const started = dispatched(observe(initialState(now), 'a', now), 1, now);
  return observe(
    runEnded(started, { succeeded: true, minutes: 0 }, now),
    'a',
    now,
  );
}

describe('the probe governor', () => {
  it('dispatches at the tick after its first once Drive is still, so nothing before it is missed', () => {
    const first = observe(initialState(START), 'a', START);

    expect(decide(first, START, SETTINGS)).toEqual({
      action: 'wait',
      reason: 'quiet',
    });
    expect(decide(first, START + 4 * MINUTE, SETTINGS).reason).toBe('quiet');
    expect(decide(first, START + 5 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('stays idle while Drive does not change', () => {
    const state = observe(settled(), 'a', START + 10 * MINUTE);

    expect(state.pendingSince).toBeUndefined();
    expect(decide(state, START + 10 * MINUTE, SETTINGS).reason).toBe('idle');
  });

  it('waits for Drive to be still for the quiet period', () => {
    let state = observe(settled(), 'b', START + MINUTE);
    expect(decide(state, START + 3 * MINUTE, SETTINGS).reason).toBe('quiet');

    state = observe(state, 'c', START + 3 * MINUTE);
    expect(decide(state, START + 6 * MINUTE, SETTINGS).reason).toBe('quiet');
    expect(decide(state, START + 8 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('dispatches after the longest wait even while editors keep saving', () => {
    let state = settled();
    for (let minute = 1; minute <= 21; minute += 1) {
      state = observe(state, `edit-${minute}`, START + minute * MINUTE);
    }

    expect(decide(state, START + 21 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'waited',
    });
  });

  it('runs one run at a time, and dispatches again for what changed during it', () => {
    let state = observe(settled(), 'b', START);
    state = dispatched(state, 7, START + 3 * MINUTE);
    expect(state.started).toBe('b');

    state = observe(state, 'c', START + 4 * MINUTE);
    expect(decide(state, START + 10 * MINUTE, SETTINGS).reason).toBe('running');

    state = runEnded(
      state,
      { succeeded: true, minutes: 12 },
      START + 12 * MINUTE,
    );
    expect(state.run).toBeUndefined();
    expect(state.minutes).toBe(12);
    // What changed during the run waits out the pause after a publish.
    expect(decide(state, START + 12 * MINUTE, SETTINGS).reason).toBe(
      'cooldown',
    );
    expect(decide(state, START + 33 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('pauses thirty minutes after a publish, so a long editing session publishes in batches', () => {
    let state = observe(settled(), 'b', START);
    state = dispatched(state, 7, START + 5 * MINUTE);
    state = runEnded(
      state,
      { succeeded: true, minutes: 10 },
      START + 12 * MINUTE,
    );
    for (const minute of [15, 20, 25]) {
      state = observe(state, `edit-${minute}`, START + minute * MINUTE);
    }

    // Still, and past the longest wait, yet within the pause.
    expect(decide(state, START + 34 * MINUTE, SETTINGS).reason).toBe(
      'cooldown',
    );
    expect(decide(state, START + 35 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('settles when the run published the latest change', () => {
    let state = observe(settled(), 'b', START);
    state = dispatched(state, 7, START + 3 * MINUTE);
    state = runEnded(
      state,
      { succeeded: true, minutes: 9 },
      START + 12 * MINUTE,
    );
    state = observe(state, 'b', START + 13 * MINUTE);

    expect(decide(state, START + 13 * MINUTE, SETTINGS).reason).toBe('idle');
  });

  it('dispatches again after a run that failed, even with no new change', () => {
    let state = observe(settled(), 'b', START);
    state = dispatched(state, 7, START + 3 * MINUTE);
    state = runEnded(
      state,
      { succeeded: false, minutes: 2 },
      START + 6 * MINUTE,
    );
    state = observe(state, 'b', START + 7 * MINUTE);

    expect(state.failures).toBe(1);
    expect(decide(state, START + 7 * MINUTE, SETTINGS).action).toBe('dispatch');
  });

  it('takes a cancelled run as neither a success nor a failure', () => {
    let state = observe(settled(), 'b', START);
    for (const minute of [3, 4, 5]) {
      state = dispatchFailed(state, START + minute * MINUTE);
    }
    state = observe(state, 'c', START + 10 * MINUTE);
    state = dispatched(state, 7, START + 13 * MINUTE);
    state = runEnded(
      state,
      { succeeded: false, cancelled: true, minutes: 1 },
      START + 14 * MINUTE,
    );

    expect(state.run).toBeUndefined();
    expect(state.started).toBeUndefined();
    expect(state.failures).toBe(3);
    expect(state.failedOn).toBe('b');
    expect(state.minutes).toBe(1);
    // Nothing was published, so no pause: only the quiet period applies.
    expect(decide(state, START + 15 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('waits an hour after three failures in a row, then twice as long each time', () => {
    let state = observe(settled(), 'b', START);
    for (const minute of [3, 4, 5]) {
      state = dispatchFailed(state, START + minute * MINUTE);
    }

    expect(decide(state, START + 30 * MINUTE, SETTINGS).reason).toBe('backoff');
    expect(decide(state, START + 65 * MINUTE, SETTINGS).action).toBe(
      'dispatch',
    );

    state = dispatchFailed(state, START + 65 * MINUTE);
    expect(decide(state, START + 150 * MINUTE, SETTINGS).reason).toBe(
      'backoff',
    );
    expect(decide(state, START + 185 * MINUTE, SETTINGS).action).toBe(
      'dispatch',
    );

    state = runEnded(
      dispatched(state, 8, START + 185 * MINUTE),
      { succeeded: true, minutes: 10 },
      START + 195 * MINUTE,
    );
    expect(state.failures).toBe(0);
    expect(state.failedOn).toBeUndefined();
  });

  it('never waits longer than a day', () => {
    expect(backoffMilliseconds(2, SETTINGS)).toBe(0);
    expect(backoffMilliseconds(3, SETTINGS)).toBe(60 * MINUTE);
    expect(backoffMilliseconds(5, SETTINGS)).toBe(4 * 60 * MINUTE);
    expect(backoffMilliseconds(40, SETTINGS)).toBe(24 * 60 * MINUTE);
  });

  it('retries a sync that keeps failing ever less often, spending little of the budget', () => {
    let state = observe(settled(), 'b', START);
    let now = START;
    let dispatches = 0;
    // A week of five-minute ticks with a sync that fails every time.
    for (; now < START + 7 * 24 * 60 * MINUTE; now += 5 * MINUTE) {
      state = observe(state, 'b', now);
      if (decide(state, now, SETTINGS).action === 'dispatch') {
        dispatches += 1;
        state = runEnded(
          dispatched(state, dispatches, now),
          { succeeded: false, minutes: 9 },
          now,
        );
      }
    }

    expect(dispatches).toBeLessThan(15);
    expect(state.minutes).toBeLessThan(SETTINGS.monthlyMinutes / 4);
  });

  it('tries a new change at once, even while it waits on one that failed', () => {
    let state = observe(settled(), 'b', START);
    for (const minute of [3, 4, 5, 6]) {
      state = dispatchFailed(state, START + minute * MINUTE);
    }
    expect(decide(state, START + 30 * MINUTE, SETTINGS).reason).toBe('backoff');

    state = observe(state, 'c', START + 30 * MINUTE);
    expect(decide(state, START + 35 * MINUTE, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
  });

  it('remembers what a failed run was publishing, not what changed during it', () => {
    let state = observe(settled(), 'b', START);
    state = dispatched(state, 7, START + 3 * MINUTE);
    state = observe(state, 'c', START + 5 * MINUTE);
    state = runEnded(
      state,
      { succeeded: false, minutes: 4 },
      START + 10 * MINUTE,
    );

    expect(state.failedOn).toBe('b');
    expect(state.seen).toBe('c');
  });

  it('waits longer once most of the budget is spent, and stops at the budget', () => {
    const busy = { ...observe(settled(), 'b', START), minutes: 500 };
    expect(decide(busy, START + 5 * MINUTE, SETTINGS).reason).toBe('quiet');
    expect(decide(busy, START + 15 * MINUTE, SETTINGS).action).toBe('dispatch');

    const spent = { ...busy, minutes: 600 };
    expect(decide(spent, START + 60 * MINUTE, SETTINGS).reason).toBe('budget');
  });

  it('starts each month with no minutes spent', () => {
    const spent = { ...observe(settled(), 'b', START), minutes: 600 };
    const nextMonth = Date.UTC(2026, 11, 1, 0, 5);

    expect(decide(spent, nextMonth, SETTINGS).action).toBe('dispatch');
    expect(observe(spent, 'b', nextMonth)).toMatchObject({
      month: '2026-12',
      minutes: 0,
    });
  });

  it('holds a run GitHub did not name, so it runs alone', () => {
    let state = dispatched(observe(settled(), 'b', START), undefined, START);
    expect(state.run).toEqual({ dispatchedAt: START });
    expect(state.started).toBe('b');

    state = observe(state, 'c', START + 5 * MINUTE);
    expect(decide(state, START + 10 * MINUTE, SETTINGS).reason).toBe('running');
  });

  it('starts a requested run over an unchanged Drive once it is still', () => {
    const now = START + 120 * MINUTE;
    const requested = observe(requestRun(settled(), now), 'a', now);

    expect(decide(requested, now, SETTINGS)).toEqual({
      action: 'dispatch',
      reason: 'still',
    });
    expect(decide(observe(settled(), 'a', now), now, SETTINGS)).toEqual({
      action: 'wait',
      reason: 'idle',
    });
  });

  it('starts a requested run at once after failures, as a new change would', () => {
    let state = observe(settled(), 'b', START);
    for (const minute of [3, 4, 5]) {
      state = dispatchFailed(state, START + minute * MINUTE);
    }
    expect(decide(state, START + 30 * MINUTE, SETTINGS).reason).toBe('backoff');

    // A new version, which may be the fix, over the same Drive.
    const requested = observe(
      requestRun(state, START + 30 * MINUTE),
      'b',
      START + 30 * MINUTE,
    );

    expect(requested.failures).toBe(3);
    expect(decide(requested, START + 30 * MINUTE, SETTINGS).action).toBe(
      'dispatch',
    );
  });

  it('leaves a run going alone when another is requested', () => {
    const going = dispatched(
      observe(initialState(START), 'a', START),
      1,
      START,
    );

    expect(requestRun(going, START + MINUTE)).toBe(going);
  });

  it('makes a request before the first reading pending once Drive is read', () => {
    const requested = observe(
      requestRun(initialState(START), START),
      'a',
      START,
    );

    expect(requested.pendingSince).toBe(START);
  });
});
