import type { DriveFingerprint } from '@ctcstack/ctcdocs-sync/probe';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type IndexLike,
  publisherStatus,
  publisherTick,
  type PublisherProbeState,
  requestPublish,
  type WorkflowLike,
} from './probe.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 3, 9, 0);

/** A Workflow binding whose instances end as the test says. */
function fakeWorkflow() {
  const statuses = new Map<string, string>();
  const outputs = new Map<string, unknown>();
  const terminated: string[] = [];
  let created = 0;
  const workflow: WorkflowLike = {
    create: () => {
      created += 1;
      const id = `run-${String(created)}`;
      statuses.set(id, 'running');
      return Promise.resolve(instance(id));
    },
    get: (id) =>
      statuses.has(id)
        ? Promise.resolve(instance(id))
        : Promise.reject(new Error('instance.not_found')),
  };
  function instance(id: string) {
    return {
      id,
      status: () =>
        Promise.resolve({
          status: statuses.get(id) ?? 'unknown',
          output: outputs.get(id),
        }),
      terminate: () => {
        terminated.push(id);
        statuses.set(id, 'terminated');
        return Promise.resolve();
      },
    };
  }
  return {
    workflow,
    statuses,
    outputs,
    terminated,
    created: () => created,
  };
}

const reading = (fingerprint: string): DriveFingerprint => ({
  fingerprint,
  items: 3,
  scope: 'selection',
});

function ticker(fake: ReturnType<typeof fakeWorkflow>, index?: IndexLike) {
  let state: PublisherProbeState | undefined;
  return async (
    at: number,
    fingerprint: string,
    options: { version?: string; failRead?: boolean } = {},
  ) => {
    state = await publisherTick(state, {
      workflow: fake.workflow,
      readFingerprint: () =>
        options.failRead
          ? Promise.reject(
              Object.assign(new Error('Drive said no.'), {
                stage: 'list',
                status: 503,
              }),
            )
          : Promise.resolve(reading(fingerprint)),
      now: () => at,
      version: options.version,
      index,
    });
    return state;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the publisher probe', () => {
  it('starts a run once Drive has been still for five minutes, and one at a time', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);

    await tick(START, 'a');
    expect(fake.created()).toBe(0);
    const started = await tick(START + 5 * MINUTE, 'a');
    expect(started.instance).toBe('run-1');

    // A change during the run waits for it.
    await tick(START + 10 * MINUTE, 'b');
    expect(fake.created()).toBe(1);

    fake.statuses.set('run-1', 'complete');
    // No pause between runs: what changed during it starts at once, being
    // still for five minutes already.
    const next = await tick(START + 15 * MINUTE, 'b');
    expect(next.instance).toBe('run-2');
  });

  it('starts no run while Drive is unchanged since the last one', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'complete');

    const idle = await tick(START + 10 * MINUTE, 'a');

    expect(idle.instance).toBeUndefined();
    expect(fake.created()).toBe(1);
  });

  it('starts a run for a new deployed version, and once a day', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a', { version: 'v1' });
    await tick(START + 5 * MINUTE, 'a', { version: 'v1' });
    fake.statuses.set('run-1', 'complete');
    await tick(START + 10 * MINUTE, 'a', { version: 'v1' });
    expect(fake.created()).toBe(1);

    const deployed = await tick(START + 15 * MINUTE, 'a', { version: 'v2' });
    expect(deployed.instance).toBe('run-2');
    fake.statuses.set('run-2', 'complete');

    await tick(START + 20 * MINUTE, 'a', { version: 'v2' });
    expect(fake.created()).toBe(2);
    const daily = await tick(START + 15 * MINUTE + 24 * 60 * MINUTE, 'a', {
      version: 'v2',
    });
    expect(daily.instance).toBe('run-3');
  });

  it('terminates a run still going after an hour, and counts it as failed', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');

    await tick(START + 60 * MINUTE, 'a');
    expect(fake.terminated).toEqual([]);
    const released = await tick(START + 65 * MINUTE, 'a');

    expect(fake.terminated).toEqual(['run-1']);
    expect(released.governor.failures).toBe(1);
    // What it carried is tried again at once.
    expect(released.instance).toBe('run-2');
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({ event: 'publish-run-released', instance: 'run-1' }),
    );
  });

  it('counts a run that errored as failed, and tries again', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'errored');

    const retried = await tick(START + 10 * MINUTE, 'a');

    expect(retried.governor.failures).toBe(1);
    expect(retried.instance).toBe('run-2');
  });

  it('takes a run it cannot ask about as going, until the hour releases it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.delete('run-1');

    const waiting = await tick(START + 10 * MINUTE, 'b');
    expect(waiting.instance).toBe('run-1');
    expect(fake.created()).toBe(1);

    const released = await tick(START + 65 * MINUTE, 'b');
    expect(released.governor.failures).toBe(1);
    expect(released.instance).toBe('run-2');
  });

  it('logs a failed Drive reading by stage and keeps its state', async () => {
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    const before = await tick(START, 'a');

    const after = await tick(START + 5 * MINUTE, 'a', { failRead: true });

    expect(after).toEqual(before);
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({
        event: 'probe-failed',
        stage: 'google-list',
        status: 503,
      }),
    );
  });

  it('counts a start Cloudflare refused as a failure', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    fake.workflow.create = () => Promise.reject(new Error('Refused.'));
    const tick = ticker(fake);
    await tick(START, 'a');

    const refused = await tick(START + 5 * MINUTE, 'a');

    expect(refused.instance).toBeUndefined();
    expect(refused.governor.failures).toBe(1);
  });
});

describe("the probe's status", () => {
  it('says when the probe last read Drive and last saw a publish succeed', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);

    expect(publisherStatus(undefined, START)).toEqual({
      checkedAt: null,
      checkedSecondsAgo: null,
      publishedAt: null,
      publishedSecondsAgo: null,
      failures: 0,
      running: false,
    });

    await tick(START, 'a');
    const going = await tick(START + 5 * MINUTE, 'a');
    expect(publisherStatus(going, START + 6 * MINUTE)).toMatchObject({
      checkedAt: new Date(START + 5 * MINUTE).toISOString(),
      checkedSecondsAgo: 60,
      publishedAt: null,
      running: true,
    });

    fake.statuses.set('run-1', 'complete');
    const done = await tick(START + 10 * MINUTE, 'a');
    expect(publisherStatus(done, START + 12 * MINUTE)).toMatchObject({
      publishedAt: new Date(START + 10 * MINUTE).toISOString(),
      publishedSecondsAgo: 120,
      failures: 0,
      running: false,
    });

    // A failed run and a failed reading keep the last publish and the last
    // reading: the ages grow, which is what a monitor watches.
    await tick(START + 15 * MINUTE, 'b');
    const failing = await tick(START + 20 * MINUTE, 'b');
    expect(failing.instance).toBe('run-2');
    fake.statuses.set('run-2', 'errored');
    const failed = await tick(START + 25 * MINUTE, 'b', { failRead: true });
    expect(publisherStatus(failed, START + 30 * MINUTE)).toMatchObject({
      checkedAt: new Date(START + 20 * MINUTE).toISOString(),
      publishedAt: new Date(START + 10 * MINUTE).toISOString(),
      publishedSecondsAgo: 20 * 60,
      failures: 1,
      running: false,
    });
  });
});

describe('an owed index sync', () => {
  /** An index that refuses the syncs the test says, then takes them. */
  function fakeIndex(refusals: number) {
    let left = refusals;
    const index = {
      synced: 0,
      sync: () => {
        if (left > 0) {
          left -= 1;
          return Promise.reject(new Error('A sync is running.'));
        }
        index.synced += 1;
        return Promise.resolve();
      },
    };
    return index;
  }

  it('is started on the next tick after a run that owes one, until the instance takes it', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const index = fakeIndex(1);
    const tick = ticker(fake, index);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'complete');
    fake.outputs.set('run-1', { committed: true, index: 'owed' });

    const refused = await tick(START + 6 * MINUTE, 'a');
    expect(refused.indexOwed).toBe(true);
    expect(index.synced).toBe(0);
    expect(logs).toHaveBeenCalledWith(
      JSON.stringify({ event: 'index-sync-owed' }),
    );

    const taken = await tick(START + 7 * MINUTE, 'a');
    expect(taken.indexOwed).toBeUndefined();
    expect(index.synced).toBe(1);

    await tick(START + 8 * MINUTE, 'a');
    expect(index.synced).toBe(1);
  });

  it('is not owed by a run whose sync started', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const index = fakeIndex(0);
    const tick = ticker(fake, index);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'complete');
    fake.outputs.set('run-1', { committed: true, index: 'started' });

    const after = await tick(START + 6 * MINUTE, 'a');

    expect(after.indexOwed).toBeUndefined();
    expect(index.synced).toBe(0);
  });

  it('is owed by a run that failed, which may have committed first', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const index = fakeIndex(0);
    const tick = ticker(fake, index);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'errored');

    await tick(START + 6 * MINUTE, 'a');

    expect(index.synced).toBe(1);
  });

  it('stays owed while no index is bound', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const tick = ticker(fake);
    await tick(START, 'a');
    await tick(START + 5 * MINUTE, 'a');
    fake.statuses.set('run-1', 'complete');
    fake.outputs.set('run-1', { index: 'owed' });

    expect((await tick(START + 6 * MINUTE, 'a')).indexOwed).toBe(true);
    expect((await tick(START + 7 * MINUTE, 'a')).indexOwed).toBe(true);
  });
});

describe('"Sync now"', () => {
  it('starts a run at once, then refuses while it goes and for a minute after', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const ask = (state: PublisherProbeState | undefined, at: number) =>
      requestPublish(state, { workflow: fake.workflow, now: () => at });

    const first = await ask(undefined, START);
    expect(first.request).toEqual({ started: true, instance: 'run-1' });

    const going = await ask(first.state, START + 10_000);
    expect(going.request).toEqual({
      started: false,
      reason: 'running',
      instance: 'run-1',
    });

    fake.statuses.set('run-1', 'complete');
    const soon = await ask(going.state, START + 30_000);
    expect(soon.request).toEqual({ started: false, reason: 'too-soon' });

    const later = await ask(soon.state, START + MINUTE);
    expect(later.request).toEqual({ started: true, instance: 'run-2' });
  });

  it('keeps the probe from starting a second run beside it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const fake = fakeWorkflow();
    const { state } = await requestPublish(undefined, {
      workflow: fake.workflow,
      now: () => START,
    });

    const ticked = await publisherTick(state, {
      workflow: fake.workflow,
      readFingerprint: () => Promise.resolve(reading('b')),
      now: () => START + 10 * MINUTE,
      version: undefined,
    });

    expect(ticked.instance).toBe('run-1');
    expect(fake.created()).toBe(1);
  });
});
