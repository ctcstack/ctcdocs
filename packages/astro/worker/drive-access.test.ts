import { beforeEach, describe, expect, it } from 'vitest';

import {
  batchStatuses,
  DRIVE_RECHECK_MS,
  DRIVE_REFRESH_MS,
  DRIVE_SET_KEPT_MS,
  DRIVE_SET_WAIT_MS,
  driveAccess,
  forgetDriveFailure,
  forgetDriveSets,
  type DriveAccessOptions,
} from './drive-access.js';
import type { DriveTokenStore, SealedRecords } from './drive-tokens.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');
/** Past the half minute a failed check is not tried again. */
const FAILED = 31_000;

/** Drive as the reader meets it: the files it opens to them, by Google ID. */
function google(options: {
  readable: ReadonlySet<string>;
  refuse?: boolean;
  failing?: ReadonlySet<string>;
  /** Answer these parts with Drive's rate limit. */
  limited?: ReadonlySet<string>;
  down?: boolean;
  /** Answer the parts last first. */
  reversed?: boolean;
  /** Answer the first batch 401, as for an access token that lapsed. */
  lapsed?: boolean;
  /** The token endpoint's error, as when an administrator blocks the app. */
  tokenError?: string;
  /** Answer every part 403: the token no longer carries the scope. */
  scopeGone?: boolean;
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
      if (options.tokenError) {
        return Response.json({ error: options.tokenError }, { status: 400 });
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
        const reason = options.scopeGone
          ? 'insufficientPermissions'
          : options.limited?.has(id)
            ? 'userRateLimitExceeded'
            : undefined;
        const status = options.failing?.has(id)
          ? '500 Internal Server Error'
          : reason !== undefined
            ? '403 Forbidden'
            : options.readable.has(id)
              ? '200 OK'
              : '404 Not Found';
        const json =
          reason === undefined
            ? '{}'
            : JSON.stringify({ error: { errors: [{ reason }] } });
        return `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <response-${position}>\r\n\r\nHTTP/1.1 ${status}\r\nContent-Type: application/json\r\n\r\n${json}\r\n`;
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

/** The state namespace's sealed records, by `sub`, as the store keeps them. */
function records() {
  const kept = new Map<string, string>();
  const store: SealedRecords & { kept: Map<string, string> } = {
    kept,
    get: async (sub) => kept.get(sub),
    put: async (sub, value) => {
      kept.set(sub, value);
    },
    delete: async (sub) => {
      kept.delete(sub);
    },
  };
  return store;
}

/** Lets queued work run until `ready` holds. */
async function until(ready: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1000 && !ready(); turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(ready()).toBe(true);
}

/** Collects the checks a request leaves to run after it, as `waitUntil` does. */
function scheduler() {
  const work: Promise<void>[] = [];
  return {
    schedule: (promise: Promise<void>) => {
      work.push(promise);
    },
    settle: () => Promise.all(work.splice(0)),
  };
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
    random: () => 0,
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

  it('remembers a failed check of new documents, still answering the set', async () => {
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
    const sets = records();
    const first = google({ readable: new Set(['g0']) });
    expect(await readableOf(options({ fetch: first.fetcher, sets }))).toEqual([
      'doc0',
    ]);
    // Another map, where doc0 is a file the reader cannot open.
    forgetDriveSets();
    const other = google({ readable: new Set(['g0']) });
    expect(
      await readableOf(
        options({
          fetch: other.fetcher,
          sets,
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

  it('answers a due set at once and asks Drive again whole in the background', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    // Unshared since: the next whole answer leaves the document out.
    const after = google({ readable: new Set(['g1']) });
    const { schedule, settle } = scheduler();
    const due = NOW + DRIVE_REFRESH_MS;
    expect(
      await readableOf(options({ fetch: after.fetcher, now: due - 1 })),
    ).toEqual(['doc0']);
    expect(after.calls.batches).toBe(0);
    expect(
      await readableOf(options({ fetch: after.fetcher, now: due, schedule })),
    ).toEqual(['doc0']);
    await settle();
    expect(after.calls.asked).toEqual([['g0', 'g1', 'g2']]);
    expect(
      await readableOf(options({ fetch: after.fetcher, now: due + 1000 })),
    ).toEqual(['doc1']);
    expect(after.calls.batches).toBe(1);
  });

  it('counts a whole check Drive answers in part, unsettling what it did not answer', async () => {
    const before = google({ readable: new Set(['g0', 'g1']) });
    await readableOf(options({ fetch: before.fetcher }));
    const due = NOW + DRIVE_REFRESH_MS;
    // g0 unshared since; g1 fails, and goes on failing.
    const after = google({
      readable: new Set(['g1']),
      failing: new Set(['g1']),
    });
    await readableOf(options({ fetch: after.fetcher, now: due }));
    expect(after.calls.asked).toEqual([['g0', 'g1', 'g2']]);
    // No stale grant for g1, and only g1 is asked again, alone.
    for (const at of [FAILED, 2 * FAILED, 3 * FAILED]) {
      expect(
        await readableOf(options({ fetch: after.fetcher, now: due + at })),
      ).toEqual([]);
    }
    expect(after.calls.asked.slice(1)).toEqual([['g1'], ['g1'], ['g1']]);
  });

  it('waits for Drive when the set is hours old, and answers it if Drive cannot be asked', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    const after = google({ readable: new Set(['g1']) });
    const { schedule, settle } = scheduler();
    expect(
      await readableOf(
        options({
          fetch: after.fetcher,
          now: NOW + DRIVE_SET_WAIT_MS,
          schedule,
        }),
      ),
    ).toEqual(['doc1']);
    await settle();
    forgetDriveSets();
    await readableOf(options({ fetch: before.fetcher }));
    const down = google({ readable: new Set(), down: true });
    expect(
      await readableOf(
        options({ fetch: down.fetcher, now: NOW + DRIVE_SET_WAIT_MS }),
      ),
    ).toEqual(['doc0']);
  });

  it('starts a whole check for a reader who asks while a check of new documents runs', async () => {
    const { fetcher, calls } = google({ readable: new Set(['g0', 'g3']) });
    await readableOf(options({ fetch: fetcher }));
    const { schedule, settle } = scheduler();
    const newer = readableOf(
      options({ fetch: fetcher, files: files(4), now: NOW + 1000, schedule }),
    );
    // The check of the new document is under way before the reader asks.
    await until(() => calls.batches === 2);
    const asked = readableOf(
      options({
        fetch: fetcher,
        files: files(4),
        now: NOW + 1000,
        schedule,
        trigger: 'recheck',
      }),
    );
    expect(await newer).toEqual(['doc0']);
    expect(await asked).toEqual(['doc0', 'doc3']);
    await settle();
    expect(calls.asked.slice(1)).toEqual([['g3'], ['g0', 'g1', 'g2', 'g3']]);
  });

  it('decides again from the set a whole check left, after waiting for it', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    // g0 unshared since; g4 published and shared.
    const after = google({ readable: new Set(['g4']) });
    const { schedule, settle } = scheduler();
    const due = NOW + DRIVE_REFRESH_MS;
    const background = readableOf(
      options({ fetch: after.fetcher, now: due, schedule }),
    );
    // The whole check is under way before the request for the new document.
    await until(() => after.calls.batches === 1);
    const forDocument = readableOf(
      options({
        fetch: after.fetcher,
        files: files(5),
        now: due,
        schedule,
        document: 'doc4',
      }),
    );
    expect(await background).toEqual(['doc0']);
    expect(await forDocument).toEqual(['doc4']);
    await settle();
    expect(
      await readableOf(
        options({ fetch: after.fetcher, files: files(5), now: due + 1000 }),
      ),
    ).toEqual(['doc4']);
  });

  it('reads the shared set again for a refused document, which another isolate may have rechecked', async () => {
    const sets = records();
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher, sets }));
    // Another isolate asked Drive again for the reader, who was just given g1.
    const stored = JSON.parse(sets.kept.get('sub-1') ?? '{}');
    sets.kept.set(
      'sub-1',
      JSON.stringify({
        ...stored,
        checkedAt: NOW + 1000,
        readable: ['g0', 'g1'],
      }),
    );
    const after = google({ readable: new Set() });
    expect(
      await readableOf(
        options({
          fetch: after.fetcher,
          sets,
          now: NOW + 2000,
          document: 'doc1',
        }),
      ),
    ).toEqual(['doc0', 'doc1']);
    expect(after.calls.batches).toBe(0);
  });

  it('tells a reader who asked that Drive failed, even with a set', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    const down = google({ readable: new Set(), down: true });
    expect(
      await readableOf(
        options({ fetch: down.fetcher, now: NOW + 1000, trigger: 'recheck' }),
      ),
    ).toBe('failed');
  });

  it('admits nothing once the person takes the Drive permission back, or an administrator blocks the site', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    const gone = google({ readable: new Set(['g0']), scopeGone: true });
    expect(
      await readableOf(
        options({ fetch: gone.fetcher, now: NOW + 1000, trigger: 'recheck' }),
      ),
    ).toBe('no-token');

    forgetDriveSets();
    const kept = tokens();
    const blocked = google({
      readable: new Set(['g0']),
      tokenError: 'admin_policy_enforced',
    });
    expect(
      await readableOf(options({ fetch: blocked.fetcher, tokens: kept })),
    ).toBe('no-token');
    // The token stays, for when an administrator allows the site again.
    expect(kept.kept()).toBe('refresh');
  });

  it('lets no assistant ask Google for half a minute after it refused a reader, but asks for a page', async () => {
    const gone = google({ readable: new Set(['g0']), scopeGone: true });
    const agent = (now: number, fetcher = gone.fetcher, count = 3) =>
      readableOf(
        options({ fetch: fetcher, now, trigger: 'agent', files: files(count) }),
      );
    expect(await agent(NOW)).toBe('no-token');
    const asked = gone.calls.batches + gone.calls.token;
    for (const at of [1000, 2000]) {
      expect(await agent(NOW + at)).toBe('no-token');
    }
    expect(gone.calls.batches + gone.calls.token).toBe(asked);
    // Past half a minute it asks again.
    await agent(NOW + 31_000);
    expect(gone.calls.batches + gone.calls.token).toBeGreaterThan(asked);

    // A page asks: its reader may have just allowed the site again elsewhere,
    // with an access token of its own, since the refused one was dropped.
    const back = google({ readable: new Set(['g0', 'g3']) });
    expect(
      await readableOf(options({ fetch: back.fetcher, now: NOW + 32_000 })),
    ).toEqual(['doc0']);
    expect(back.calls.token).toBe(1);
    // Drive answered as the reader: the refusal no longer holds back their
    // assistant, which asks about a new document.
    expect(await agent(NOW + 33_000, back.fetcher, 4)).toEqual(['doc0']);
    expect(back.calls.asked.at(-1)).toEqual(['g3']);

    // Signing in again lets the assistant ask at once.
    forgetDriveSets();
    expect(await agent(NOW)).toBe('no-token');
    await forgetDriveFailure('sub-1');
    expect(await agent(NOW + 1000, back.fetcher)).toEqual(['doc0']);
  });

  it('keeps a newer set another isolate wrote, and adds new documents only to the set they started from', async () => {
    const sets = records();
    const { fetcher } = google({ readable: new Set(['g0', 'g3']) });
    await readableOf(options({ fetch: fetcher, sets }));
    const newer = {
      ...JSON.parse(sets.kept.get('sub-1') ?? '{}'),
      checkedAt: NOW + 5000,
      readable: ['g2'],
    };
    sets.kept.set('sub-1', JSON.stringify(newer));
    // This isolate's copy is older: a check of a new document leaves KV alone.
    await readableOf(
      options({ fetch: fetcher, sets, files: files(4), now: NOW + 1000 }),
    );
    expect(JSON.parse(sets.kept.get('sub-1') ?? '{}')).toEqual(newer);
  });

  it('uses no set from KV whose last whole check is a day old', async () => {
    const sets = records();
    const { fetcher } = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: fetcher, sets }));
    forgetDriveSets();
    const down = google({ readable: new Set(), down: true });
    expect(
      await readableOf(
        options({ fetch: down.fetcher, sets, now: NOW + DRIVE_SET_KEPT_MS }),
      ),
    ).toBe('failed');
  });

  it('spreads the refresh over six minutes past the shortest time', async () => {
    const { fetcher, calls } = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: fetcher, random: () => 0.999 }));
    await readableOf(
      options({ fetch: fetcher, now: NOW + DRIVE_REFRESH_MS + 5 * 60_000 }),
    );
    expect(calls.batches).toBe(1);
    await readableOf(
      options({ fetch: fetcher, now: NOW + DRIVE_REFRESH_MS + 6 * 60_000 }),
    );
    expect(calls.batches).toBe(2);
  });

  it('asks about a new document in the background, or waits when the request is for it', async () => {
    const { fetcher, calls } = google({
      readable: new Set(['g0', 'g3', 'g4']),
    });
    await readableOf(options({ fetch: fetcher }));
    const { schedule, settle } = scheduler();
    expect(
      await readableOf(
        options({ fetch: fetcher, files: files(4), now: NOW + 1000, schedule }),
      ),
    ).toEqual(['doc0']);
    await settle();
    expect(calls.asked.at(-1)).toEqual(['g3']);
    expect(
      await readableOf(
        options({
          fetch: fetcher,
          files: files(5),
          now: NOW + 2000,
          schedule,
          document: 'doc4',
        }),
      ),
    ).toEqual(['doc0', 'doc3', 'doc4']);
    expect(calls.asked.at(-1)).toEqual(['g4']);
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

  it('admits nothing without a token, and forgets a token Google refuses with its set', async () => {
    const { fetcher } = google({ readable: new Set(['g0']) });
    expect(
      await readableOf(options({ fetch: fetcher, tokens: tokens(null) })),
    ).toBe('no-token');

    forgetDriveSets();
    const sets = records();
    const kept = tokens();
    await readableOf(options({ fetch: fetcher, tokens: kept, sets }));
    expect(sets.kept.size).toBe(1);
    // Revoked since: the background refresh finds out, and the set goes.
    forgetDriveSets();
    const refused = google({ readable: new Set(['g0']), refuse: true });
    const later = NOW + DRIVE_REFRESH_MS;
    await readableOf(
      options({ fetch: refused.fetcher, tokens: kept, sets, now: later }),
    );
    expect(kept.kept()).toBeUndefined();
    expect(sets.kept.size).toBe(0);
    expect(
      await readableOf(
        options({ fetch: refused.fetcher, tokens: kept, sets, now: later + 1 }),
      ),
    ).toBe('no-token');
  });

  it('fails closed with no set when Drive cannot be asked', async () => {
    const down = google({ readable: new Set(['g0']), down: true });
    expect(await readableOf(options({ fetch: down.fetcher }))).toBe('failed');
    // Not asked again on every request for half a minute.
    const batches = down.calls.batches;
    expect(
      await readableOf(options({ fetch: down.fetcher, now: NOW + 1000 })),
    ).toBe('failed');
    expect(down.calls.batches).toBe(batches);
  });

  it('answers a set while Drive is down, for a day and no longer', async () => {
    const up = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: up.fetcher }));
    const down = google({ readable: new Set(['g0']), down: true });
    expect(
      await readableOf(
        options({ fetch: down.fetcher, now: NOW + DRIVE_SET_KEPT_MS - 1 }),
      ),
    ).toEqual(['doc0']);
    expect(down.calls.batches).toBe(1);
    expect(
      await readableOf(
        options({ fetch: down.fetcher, now: NOW + DRIVE_SET_KEPT_MS + FAILED }),
      ),
    ).toBe('failed');
  });

  it('asks again at the reader’s request, at most once a minute', async () => {
    const before = google({ readable: new Set(['g0']) });
    await readableOf(options({ fetch: before.fetcher }));
    const after = google({ readable: new Set(['g0', 'g1']) });
    const ask = (now: number) =>
      readableOf(options({ fetch: after.fetcher, now, trigger: 'recheck' }));
    expect(await ask(NOW + 1000)).toEqual(['doc0', 'doc1']);
    expect(after.calls.batches).toBe(1);
    expect(await ask(NOW + 2000)).toEqual(['doc0', 'doc1']);
    expect(after.calls.batches).toBe(1);
    await ask(NOW + 1000 + DRIVE_RECHECK_MS);
    expect(after.calls.batches).toBe(2);
  });

  it('keeps a token a new sign-in kept while Google refused the old one', async () => {
    const kept = tokens();
    const racing: DriveTokenStore = {
      ...kept,
      get: async (sub) => {
        const token = await kept.get(sub);
        // The person signs in again just after the old token is read.
        await kept.put(sub, 'refresh-new');
        return token;
      },
    };
    const refused = google({ readable: new Set(['g0']), refuse: true });
    expect(
      await readableOf(options({ fetch: refused.fetcher, tokens: racing })),
    ).toBe('no-token');
    expect(kept.kept()).toBe('refresh-new');
  });

  it('shares a set between isolates through the state namespace', async () => {
    const sets = records();
    const { fetcher, calls } = google({ readable: new Set(['g1']) });
    await readableOf(options({ fetch: fetcher, sets }));
    forgetDriveSets();
    expect(
      await readableOf(options({ fetch: fetcher, sets, now: NOW + 1000 })),
    ).toEqual(['doc1']);
    expect(calls.batches).toBe(1);
    // Another isolate refreshed it: a due set here takes the shared one.
    const due = NOW + DRIVE_REFRESH_MS;
    const other = google({ readable: new Set(['g2']) });
    forgetDriveSets();
    await readableOf(options({ fetch: fetcher, sets }));
    const shared = sets.kept.get('sub-1') ?? '';
    sets.kept.set(
      'sub-1',
      JSON.stringify({
        ...JSON.parse(shared),
        checkedAt: due,
        readable: ['g2'],
      }),
    );
    expect(
      await readableOf(options({ fetch: other.fetcher, sets, now: due + 1 })),
    ).toEqual(['doc2']);
    expect(other.calls.batches).toBe(0);
  });

  it('logs what it asked and Drive’s rate limit, and no token, file or reader', async () => {
    const events: Record<string, unknown>[] = [];
    const { fetcher } = google({
      readable: new Set(['g0']),
      limited: new Set(['g2']),
    });
    await driveAccess(
      options({ fetch: fetcher, log: (event) => events.push({ ...event }) }),
    );
    expect(events).toEqual([
      {
        event: 'drive-check',
        outcome: 'checked',
        trigger: 'request',
        whole: true,
        asked: 3,
        unsettled: 1,
        limited: 1,
      },
    ]);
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
