import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AccessMapFile } from '../access-map.js';
import { DRIVE_TOKEN_PREFIX, driveTokenKey } from '../drive-tokens.js';
import { pemKeyPair } from '../google-test-support.js';
import { SNAPSHOT_KEY } from '../snapshot.js';
import { memoryKv, type MemoryKv } from '../state/test-support.js';
import { refreshSnapshot } from './refresh-snapshot.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');

async function serviceAccountKey(): Promise<string> {
  return JSON.stringify({
    client_email: 'reader@project.iam.gserviceaccount.com',
    private_key: (await pemKeyPair()).pem,
  });
}

/** Google, answering the token and the users of one domain. */
function directoryWith(users: readonly string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'ya29.token' });
    }
    if (url.includes('/users?domain=')) {
      return Response.json({
        users: users.map((id) => ({ id, suspended: false, archived: false })),
      });
    }
    return Response.json({ error: { message: 'unexpected' } }, { status: 500 });
  }) as typeof fetch;
}

const map = {
  admins: [],
  classes: {},
  site: { workspaceDomains: ['example.com'], driveAccess: true },
} as unknown as AccessMapFile;

async function tokenKeys(state: MemoryKv) {
  return [...state.values.keys()]
    .filter((key) => key.startsWith(DRIVE_TOKEN_PREFIX))
    .sort();
}

describe('refreshSnapshot forgets departed readers’ Drive tokens (ADR-059)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('forgets only after a reading it accepted, and keeps the rest', async () => {
    const state = memoryKv();
    for (const sub of ['u1', 'u2', 'gone']) {
      state.values.set(await driveTokenKey(sub), 'sealed');
    }
    vi.stubGlobal('fetch', directoryWith(['u1', 'u2']));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await refreshSnapshot({
      state,
      key: await serviceAccountKey(),
      map,
      now: NOW,
    });

    expect(state.values.has(SNAPSHOT_KEY)).toBe(true);
    expect(await tokenKeys(state)).toEqual(
      [await driveTokenKey('u1'), await driveTokenKey('u2')].sort(),
    );
  });

  it('forgets nothing when it refuses a reading that lost too many people', async () => {
    const state = memoryKv();
    const many = Array.from({ length: 10 }, (_, index) => `u${index}`);
    state.values.set(
      SNAPSHOT_KEY,
      JSON.stringify({
        schemaVersion: 1,
        takenAt: new Date(NOW - 600_000).toISOString(),
        users: Object.fromEntries(many.map((sub) => [sub, true])),
        groups: {},
      }),
    );
    for (const sub of many) {
      state.values.set(await driveTokenKey(sub), 'sealed');
    }
    vi.stubGlobal('fetch', directoryWith(['u0']));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await refreshSnapshot({
      state,
      key: await serviceAccountKey(),
      map,
      now: NOW,
    });

    expect(await tokenKeys(state)).toHaveLength(10);
  });

  it('forgets nothing where rules decide who reads', async () => {
    const state = memoryKv();
    state.values.set(await driveTokenKey('gone'), 'sealed');
    vi.stubGlobal('fetch', directoryWith(['u1']));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await refreshSnapshot({
      state,
      key: await serviceAccountKey(),
      map: {
        ...map,
        site: { workspaceDomains: ['example.com'] },
      } as unknown as AccessMapFile,
      now: NOW,
    });

    expect(await tokenKeys(state)).toHaveLength(1);
  });
});
