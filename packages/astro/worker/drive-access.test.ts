import { beforeEach, describe, expect, it } from 'vitest';

import {
  batchStatuses,
  DRIVE_SET_MS,
  driveAccess,
  forgetDriveSets,
  type DriveAccessOptions,
  type DriveSet,
} from './drive-access.js';
import type { DriveTokenStore } from './drive-tokens.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');

/** Drive as the reader meets it: the files it opens to them, by Google ID. */
function google(options: {
  readable: ReadonlySet<string>;
  refuse?: boolean;
  failing?: ReadonlySet<string>;
  down?: boolean;
  /** Answer the parts last first. */
  reversed?: boolean;
  /** Answer the first batch 401, as for an access token that lapsed. */
  lapsed?: boolean;
}) {
  let lapsed = options.lapsed === true;
  const calls = {
    token: 0,
    batches: 0,
    asked: [] as string[][],
    open: 0,
    most: 0,
  };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      calls.token += 1;
      if (options.refuse) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return Response.json({
        access_token: `access-${calls.token}`,
        expires_in: 3600,
      });
    }
    if (url === 'https://www.googleapis.com/batch/drive/v3') {
      calls.batches += 1;
      calls.open += 1;
      calls.most = Math.max(calls.most, calls.open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      calls.open -= 1;
      if (options.down) {
        return new Response('unavailable', { status: 503 });
      }
      if (lapsed) {
        lapsed = false;
        return new Response('lapsed', { status: 401 });
      }
      const boundary = 'answer';
      const body = String(init?.body);
      const ids = body
        .split('\r\n')
        .filter((line) => line.startsWith('GET /drive/v3/files/'))
        .map((line) =>
          decodeURIComponent(
            line.slice('GET /drive/v3/files/'.length).split('?')[0] ?? '',
          ),
        );
      calls.asked.push(ids);
      const parts = ids.map((id, position) => {
        const status = options.failing?.has(id)
          ? '500 Internal Server Error'
          : options.readable.has(id)
            ? '200 OK'
            : '404 Not Found';
        return `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <response-${position}>\r\n\r\nHTTP/1.1 ${status}\r\nContent-Type: application/json\r\n\r\n{}\r\n`;
      });
      if (options.reversed) {
        parts.reverse();
      }
      return new Response(`${parts.join('')}--${boundary}--\r\n`, {
        headers: { 'Content-Type': `multipart/mixed; boundary=${boundary}` },
      });
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;
  return { fetcher, calls };
}

function tokens(initial: string | null = 'refresh') {
  let kept = initial ?? undefined;
  const store: DriveTokenStore & { kept: () => string | undefined } = {
    kept: () => kept,
    get: async () => kept,
    put: async (_sub, token) => {
      kept = token;
    },
    delete: async () => {
      kept = undefined;
    },
  };
  return store;
}

function files(count: number): Map<string, string> {
  return new Map(
    Array.from({ length: count }, (_, index) => [`doc${index}`, `g${index}`]),
  );
}

function options(
  overrides: Partial<DriveAccessOptions> & Pick<DriveAccessOptions, 'fetch'>,
): DriveAccessOptions {
  return {
    sub: 'sub-1',
    files: files(3),
    tokens: tokens(),
    clientId: 'client',
    clientSecret: 'secret',
    now: NOW,
    log: () => undefined,
    ...overrides,
  };
}

const readableOf = async (options_: DriveAccessOptions) => {
  const access = await driveAccess(options_);
  return access.kind === 'checked' ? [...access.readable].sort() : access.kind;
};

beforeEach(() => {
  forgetDriveSets();
});

describe('which documents Drive opens to a reader (ADR-059)', () => {
  it('admits what Drive answers 200 for and nothing it answers 404 for', async () => {
    const { fetcher } = google({ readable: new Set(['g0', 'g2']) });
    expect(await readableOf(options({ fetch: fetcher }))).toEqual([
      'doc0',
      'doc2',
    ]);
  });

  it('reads each answer by its position, in whatever order the parts come', async () => {
    const { fetcher } = google({
      readable: new Set(['g1', 'g140']),
      reversed: true,
    });
    expect(
      await readableOf(options({ fetch: fetcher, files: files(150) })),
    ).toEqual(['doc1', 'doc140']);
  });

  it('keeps each reader’s set apart', async () => {
    const { fetcher } = google({ readable: new Set(['g0']) });
    expect(await readableOf(options({ fetch: fetcher }))).toEqual(['doc0']);
    const other = google({ readable: new Set(['g2']) });
    expect(
      await readableOf(options({ fetch: other.fetcher, sub: 'sub-2' })),
    ).toEqual(['doc2']);
    const [first, second] = await Promise.all([
      readableOf(options({ fetch: fetcher, sub: 'sub-3' })),
      readableOf(options({ fetch: other.fetcher, sub: 'sub-4' })),
    ]);
    expect([first, second]).toEqual([['doc0'], ['doc2']]);
  });

  it('renews an access token Drive refuses, once', async () => {
    const { fetcher, calls } = google({
      readable: new Set(['g0']),
      lapsed: true,
    });
    expect(await readableOf(options({ fetch: fetcher }))).toEqual(['doc0']);
    expect(calls.token).toBe(2);
  });

  it('makes one check for concurrent requests, kept alive past the request that started it', async () => {
    const { fetcher, calls } = google({ readable: new Set(['g0']) });
    const scheduled: Promise<void>[] = [];
    const schedule = (write: Promise<void>) => {
      scheduled.push(write);
    };
    const [first, second] = await Promise.all([
      readableOf(options({ fetch: fetcher, schedule })),
      readableOf(options({ fetch: fetcher, schedule })),
    ]);
    expect([first, second]).toEqual([['doc0'], ['doc0']]);
    expect(calls.token).toBe(1);
    expect(calls.batches).toBe(1);
    expect(scheduled.length).toBeGreaterThan(0);
  });

  it('asks Google nothing when Drive decides no document', async () => {
    const { fetcher, calls } = google({ readable: new Set() });
    expect(
      await readableOf(options({ fetch: fetcher, files: new Map() })),
    ).toEqual([]);
    expect(calls.token + calls.batches).toBe(0);
  });

  it('remembers a failed check of new documents, still answering the fresh set', async () => {
    const up = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: up.fetcher }));
    const down = google({ readable: new Set(['g0']), down: true });
    for (const at of [1000, 2000, 3000]) {
      expect(
        await readableOf(
          options({ fetch: down.fetcher, files: files(4), now: NOW + at }),
        ),
      ).toEqual(['doc0']);
    }
    expect(down.calls.batches).toBe(1);
  });

  it('admits nothing for a short ID another map gives to another file', async () => {
    const shared = new Map<string, DriveSet>();
    const cache = {
      get: async (key: string) => shared.get(key),
      put: async (key: string, set: DriveSet) => {
        shared.set(key, set);
      },
    };
    const first = google({ readable: new Set(['g0']) });
    expect(await readableOf(options({ fetch: first.fetcher, cache }))).toEqual([
      'doc0',
    ]);
    // Another deployment of the zone, where doc0 is a file the reader cannot open.
    forgetDriveSets();
    const other = google({ readable: new Set(['g0']) });
    expect(
      await readableOf(
        options({
          fetch: other.fetcher,
          cache,
          files: new Map([['doc0', 'other-file']]),
          now: NOW + 1000,
        }),
      ),
    ).toEqual([]);
    expect(other.calls.asked.at(-1)).toEqual(['other-file']);
  });

  it('asks in batches of 100, at most six at a time', async () => {
    const { fetcher, calls } = google({ readable: new Set(['g0', 'g999']) });
    expect(
      await readableOf(options({ fetch: fetcher, files: files(1000) })),
    ).toEqual(['doc0', 'doc999']);
    expect(calls.batches).toBe(10);
    expect(Math.max(...calls.asked.map((ids) => ids.length))).toBe(100);
    expect(calls.most).toBeLessThanOrEqual(6);
  });

  it('keeps the set ten minutes, asks about a new document alone, then asks again whole', async () => {
    const { fetcher, calls } = google({ readable: new Set(['g0', 'g3']) });
    expect(await readableOf(options({ fetch: fetcher }))).toEqual(['doc0']);
    expect(
      await readableOf(options({ fetch: fetcher, now: NOW + 1000 })),
    ).toEqual(['doc0']);
    expect(calls.batches).toBe(1);

    expect(
      await readableOf(
        options({ fetch: fetcher, files: files(4), now: NOW + 2000 }),
      ),
    ).toEqual(['doc0', 'doc3']);
    expect(calls.asked.at(-1)).toEqual(['g3']);

    await readableOf(
      options({ fetch: fetcher, files: files(4), now: NOW + DRIVE_SET_MS }),
    );
    expect(calls.asked.at(-1)).toHaveLength(4);
  });

  it('asks again for what Drive did not settle, after half a minute', async () => {
    const { fetcher, calls } = google({
      readable: new Set(['g0', 'g1']),
      failing: new Set(['g1']),
    });
    expect(await readableOf(options({ fetch: fetcher }))).toEqual(['doc0']);
    await readableOf(options({ fetch: fetcher, now: NOW + 31_000 }));
    expect(calls.asked.at(-1)).toEqual(['g1']);
  });

  it('admits nothing without a token, and forgets a token Google refuses', async () => {
    const { fetcher } = google({ readable: new Set(['g0']) });
    expect(
      await readableOf(options({ fetch: fetcher, tokens: tokens(null) })),
    ).toBe('no-token');

    forgetDriveSets();
    const refused = google({ readable: new Set(['g0']), refuse: true });
    const kept = tokens();
    expect(
      await readableOf(options({ fetch: refused.fetcher, tokens: kept })),
    ).toBe('no-token');
    expect(kept.kept()).toBeUndefined();
  });

  it('fails closed when Drive cannot be asked, and keeps using a fresh set', async () => {
    const down = google({ readable: new Set(['g0']), down: true });
    expect(await readableOf(options({ fetch: down.fetcher }))).toBe('failed');
    // Not asked again on every request for half a minute.
    const batches = down.calls.batches;
    expect(
      await readableOf(options({ fetch: down.fetcher, now: NOW + 1000 })),
    ).toBe('failed');
    expect(down.calls.batches).toBe(batches);
    forgetDriveSets();

    const up = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: up.fetcher }));
    expect(
      await readableOf(
        options({ fetch: down.fetcher, files: files(4), now: NOW + 1000 }),
      ),
    ).toEqual(['doc0']);
    expect(
      await readableOf(
        options({
          fetch: down.fetcher,
          files: files(4),
          now: NOW + DRIVE_SET_MS,
        }),
      ),
    ).toBe('failed');
  });

  it('shares a set through the cache, never past ten minutes', async () => {
    const shared = new Map<string, DriveSet>();
    const cache = {
      get: async (key: string) => shared.get(key),
      put: async (key: string, set: DriveSet) => {
        shared.set(key, set);
      },
    };
    const { fetcher, calls } = google({ readable: new Set(['g1']) });
    await readableOf(options({ fetch: fetcher, cache }));
    expect(JSON.stringify([...shared.keys()])).not.toContain('sub-1');
    forgetDriveSets();
    expect(
      await readableOf(options({ fetch: fetcher, cache, now: NOW + 1000 })),
    ).toEqual(['doc1']);
    expect(calls.batches).toBe(1);
    forgetDriveSets();
    await readableOf(
      options({ fetch: fetcher, cache, now: NOW + DRIVE_SET_MS }),
    );
    expect(calls.batches).toBe(2);
  });

  it('logs no token, file or reader', async () => {
    const events: unknown[] = [];
    const { fetcher } = google({ readable: new Set(['g0']) });
    await driveAccess(
      options({ fetch: fetcher, log: (event) => events.push(event) }),
    );
    const logged = JSON.stringify(events);
    for (const secret of ['sub-1', 'refresh', 'access-1', 'g0', 'doc0']) {
      expect(logged).not.toContain(secret);
    }
  });
});

describe('batchStatuses', () => {
  it('reads each part’s status by its position, and skips what it cannot read', () => {
    const body = [
      '--b\r\nContent-ID: <response-1>\r\n\r\nHTTP/1.1 404 Not Found\r\n\r\n',
      '--b\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\n\r\n',
      '--b\r\nContent-ID: <other>\r\n\r\nHTTP/1.1 200 OK\r\n\r\n',
      '--b--',
    ].join('');
    expect([...batchStatuses(body, 'multipart/mixed; boundary=b')]).toEqual([
      [1, 404],
      [0, 200],
    ]);
    expect(batchStatuses(body, 'application/json').size).toBe(0);
  });
});
