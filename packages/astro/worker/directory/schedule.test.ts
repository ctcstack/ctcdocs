import { PLATFORM_WORKERS } from '@ctcstack/ctcdocs-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PROBE_SCHEDULE, runProbe } from '../probe/index.js';

vi.mock('ctcdocs-access-map', () => ({
  default: { site: { workspaceDomains: [] }, rules: [] },
}));

const { default: worker } = await import('./index.js');

function stateStore() {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  };
}

function probeNamespace() {
  const fetch = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status: 204 }),
  );
  return {
    fetch,
    namespace: { idFromName: () => 'id', get: () => ({ fetch }) },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the directory Worker runs each job on its own cron', () => {
  it('declares the probe cron the platform validates', () => {
    expect(PROBE_SCHEDULE).toBe(PLATFORM_WORKERS.probeSchedule);
    expect(PROBE_SCHEDULE).not.toBe(PLATFORM_WORKERS.directorySchedule);
  });

  it('hands the probe cron to the probe, and leaves the directory alone', async () => {
    const probe = probeNamespace();
    const state = stateStore();

    await worker.scheduled(
      { cron: PLATFORM_WORKERS.probeSchedule },
      { KB_STATE: state, PROBE: probe.namespace },
    );

    expect(probe.fetch).toHaveBeenCalledWith('https://probe/tick', {
      method: 'POST',
    });
    expect(state.get).not.toHaveBeenCalled();
  });

  it('refreshes the directory on its own cron, without the probe', async () => {
    const probe = probeNamespace();
    const state = stateStore();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    // No key: the refresh fails, which shows it ran.
    await expect(
      worker.scheduled(
        { cron: PLATFORM_WORKERS.directorySchedule },
        { KB_STATE: state, PROBE: probe.namespace },
      ),
    ).rejects.toThrow('The directory refresh failed');

    expect(state.get).toHaveBeenCalled();
    expect(probe.fetch).not.toHaveBeenCalled();
  });

  it('refuses to run the probe without its Durable Object', async () => {
    await expect(runProbe({})).rejects.toThrow('binding is missing');
  });
});
