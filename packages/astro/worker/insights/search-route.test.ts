/**
 * A settled site search through the gate (ADR-051): recorded for a signed-in
 * person, from a page of the site, by the classes the session reads, and for
 * no one else.
 */
import { describe, expect, it } from 'vitest';

import { INSIGHTS_SEARCH_ROUTE, type AccessMapFile } from '../access-map.js';
import type { CatalogDocument } from '../agents/documents.js';
import { agentMap, ORIGIN } from '../agents/test-support.js';
import { directorySnapshot, sessionCookie } from '../google-test-support.js';
import { handle, type WorkerContext } from '../handler.js';
import { MACHINE_KEY_PREFIX } from '../machine-keys.js';
import { GoogleKeys } from '../oidc.js';
import type { StateDatabase } from '../state/database.js';
import { RecordLimit } from '../state/limit.js';
import { MemoryDatabase, rowsOf } from '../state/test-support.js';

const NOW = Date.parse('2026-10-12T09:00:00.000Z');
const SECRET = 'a-session-secret-long-enough-to-be-accepted-0123456789';

const map: AccessMapFile = {
  ...agentMap,
  site: {
    ...agentMap.site,
    insights: { enabled: true, retentionDays: 90, siteSearch: true },
  },
  files: {
    ...agentMap.files,
    '/handbook/': 'members',
    '/team/plan/': 'team0001',
    '/рабочие-заметки/': 'members',
  },
};

const snapshot = (age = 5 * 60_000) => directorySnapshot(NOW - age);

function gate(
  overrides: Partial<WorkerContext> & {
    database?: StateDatabase;
    searches?: RecordLimit;
  } = {},
) {
  const events: Record<string, unknown>[] = [];
  const writes: Promise<void>[] = [];
  const {
    database = new MemoryDatabase(),
    searches = new RecordLimit(30),
    ...rest
  } = overrides;
  const fetcher = () => Promise.reject(new Error('offline'));
  const context: WorkerContext = {
    map,
    assets: { fetch: async () => new Response('asset') },
    snapshot: async () => snapshot(),
    machineKeys: async () => null,
    secrets: {
      googleClientId: 'client-id.apps.googleusercontent.com',
      googleClientSecret: 'client-secret',
      sessionSecret: SECRET,
      previousSessionSecret: undefined,
    },
    fetch: fetcher,
    now: () => NOW,
    googleKeys: new GoogleKeys(fetcher, () => NOW),
    log: (event) => events.push({ ...event }),
    state: {
      database,
      schedule: (write) => writes.push(write),
      limits: { calls: new RecordLimit(), searches },
    },
    ...rest,
  };
  return { context, events, writes, database };
}

const cookie = (sub: string) => sessionCookie(SECRET, NOW, sub);

/** As `navigator.sendBeacon` sends it from a page of the site. */
async function report(
  context: WorkerContext,
  body: unknown,
  {
    sub = 'user-member',
    headers = {},
    method = 'POST',
  }: {
    sub?: string | null;
    headers?: Record<string, string>;
    method?: string;
  } = {},
) {
  return handle(
    new Request(`${ORIGIN}${INSIGHTS_SEARCH_ROUTE}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'no-cors',
        ...(sub ? { Cookie: await cookie(sub) } : {}),
        ...headers,
      },
      ...(method === 'POST'
        ? { body: typeof body === 'string' ? body : JSON.stringify(body) }
        : {}),
    }),
    context,
  );
}

const rows = async ({
  writes,
  database,
}: {
  writes: Promise<void>[];
  database: StateDatabase;
}) => {
  await Promise.all(writes);
  return rowsOf(database as MemoryDatabase, 'site_searches').map((row) => {
    const kept = { ...row };
    delete kept.id;
    return kept;
  });
};

describe('a site search reported', () => {
  it('is recorded by the classes the session reads, never the body', async () => {
    const recording = gate();
    const answer = await report(recording.context, {
      query: '  parking permit  ',
      results: 3,
      opened: '/handbook/#where-to-park',
      classes: ['admins'],
      sub: 'someone-else',
    });
    expect(answer.status).toBe(204);
    expect(answer.headers.get('Cache-Control')).toBe('no-store');
    expect(await rows(recording)).toEqual([
      {
        at: new Date(NOW).toISOString(),
        query: 'parking permit',
        classes: '["members"]',
        results: 3,
        opened: '/handbook/',
      },
    ]);
  });

  it('takes the classes from the access decision, as it is now', async () => {
    const recording = gate();
    await report(
      recording.context,
      { query: 'a', results: 0 },
      { sub: 'user-team' },
    );
    await report(
      recording.context,
      { query: 'b', results: 0 },
      { sub: 'user-admin' },
    );
    const stale = gate({
      database: recording.database,
      snapshot: async () => snapshot(3 * 60 * 60_000),
    });
    await report(
      stale.context,
      { query: 'c', results: 0 },
      { sub: 'user-admin' },
    );
    await Promise.all(stale.writes);
    expect((await rows(recording)).map((row) => row.classes)).toEqual([
      '["members","team0001"]',
      '["admins"]',
      '["members"]',
    ]);
  });

  it('keeps the page opened only when it is one the reader may read', async () => {
    const recording = gate();
    for (const opened of [
      '/team/plan/',
      'https://example.org/handbook/',
      '/no/such/page/',
      '/handbook/../team/plan/',
      42,
      `/${'x'.repeat(600)}/`,
    ]) {
      await report(recording.context, { query: 'q', results: 1, opened });
    }
    await report(recording.context, {
      query: 'q',
      results: 1,
      opened: `${ORIGIN}/%D1%80%D0%B0%D0%B1%D0%BE%D1%87%D0%B8%D0%B5-%D0%B7%D0%B0%D0%BC%D0%B5%D1%82%D0%BA%D0%B8/`,
    });
    expect((await rows(recording)).map((row) => row.opened)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      '/рабочие-заметки/',
    ]);
  });

  it('keeps the page opened from a store project’s map, when its reader may read it', async () => {
    const document = (id: string, address: string, cls: string) =>
      [
        id,
        { id, markdown: `/${address}/index.md`, class: cls } as CatalogDocument,
      ] as const;
    const recording = gate({
      store: {
        serve: async (request) => request.notFound(),
        agentDocuments: async () => ({
          map,
          catalog: {
            documents: new Map([
              document('aaaaaa', 'guides/alpha', 'members'),
              document('bbbbbb', 'guides/beta', 'team0001'),
            ]),
            indexClasses: [],
            idOf: () => undefined,
            text: async () => undefined,
          },
        }),
        driveFiles: async () => undefined,
        driveDocumentAt: async () => undefined,
      },
    });
    const opened = async (page: string, sub = 'user-member') =>
      report(
        recording.context,
        { query: 'q', results: 1, opened: page },
        { sub },
      );
    await opened('/guides/alpha/');
    await opened('/guides/beta/');
    await opened('/guides/beta/', 'user-team');
    await opened('/guides/');
    expect((await rows(recording)).map((row) => row.opened)).toEqual([
      '/guides/alpha/',
      null,
      '/guides/beta/',
      null,
    ]);
  });

  it('keeps the search when a store project’s map cannot be read', async () => {
    for (const agentDocuments of [
      async () => undefined,
      () => Promise.reject(new Error('R2 is down')),
    ]) {
      const recording = gate({
        store: {
          serve: async (request) => request.notFound(),
          agentDocuments,
          driveFiles: async () => undefined,
          driveDocumentAt: async () => undefined,
        },
      });
      const answer = await report(recording.context, {
        query: 'q',
        results: 1,
        opened: '/guides/alpha/',
      });
      expect(answer.status).toBe(204);
      expect((await rows(recording)).map((row) => row.opened)).toEqual([null]);
    }
  });

  it('is refused from another site, a machine, or no one', async () => {
    const recording = gate();
    const body = { query: 'q', results: 0 };
    for (const headers of [
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://example.org' },
    ]) {
      expect((await report(recording.context, body, { headers })).status).toBe(
        403,
      );
    }
    expect((await report(recording.context, body, { sub: null })).status).toBe(
      401,
    );

    const key = `${MACHINE_KEY_PREFIX}${'D'.repeat(43)}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key),
    );
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const keyed = gate({
      database: recording.database,
      machineKeys: async () => [
        {
          name: 'agent',
          owner: 'ops@example.com',
          hash,
          groups: ['team@example.com'],
          expires: new Date(NOW + 60 * 60_000).toISOString(),
        },
      ],
    });
    expect(
      (
        await report(keyed.context, body, {
          sub: null,
          headers: { Authorization: `Bearer ${key}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (await report(recording.context, body, { method: 'GET' })).status,
    ).toBe(405);
    expect(await rows(recording)).toEqual([]);
  });

  it('reads where it was sent from by either header, and needs one', async () => {
    const recording = gate();
    const body = { query: 'q', results: 0 };
    const sentWith = async (headers: Record<string, string>) =>
      (
        await handle(
          new Request(`${ORIGIN}${INSIGHTS_SEARCH_ROUTE}`, {
            method: 'POST',
            headers: { Cookie: await cookie('user-member'), ...headers },
            body: JSON.stringify(body),
          }),
          recording.context,
        )
      ).status;
    // A browser that sends no Fetch Metadata still names its origin.
    expect(await sentWith({ Origin: ORIGIN })).toBe(204);
    expect(await sentWith({})).toBe(403);
    expect(await sentWith({ Origin: 'null' })).toBe(403);
    expect(await sentWith({ 'Sec-Fetch-Site': 'same-site' })).toBe(403);
    expect(await sentWith({ 'Sec-Fetch-Site': 'none' })).toBe(403);
    expect(await rows(recording)).toHaveLength(1);
  });

  it('keeps no page opened that the stale directory closes', async () => {
    const stale = gate({ snapshot: async () => snapshot(3 * 60 * 60_000) });
    await report(
      stale.context,
      { query: 'q', results: 1, opened: '/team/plan/' },
      { sub: 'user-team' },
    );
    await report(
      stale.context,
      { query: 'q', results: 1, opened: '/handbook/' },
      { sub: 'user-team' },
    );
    expect((await rows(stale)).map((row) => [row.classes, row.opened])).toEqual(
      [
        ['["members"]', null],
        ['["members"]', '/handbook/'],
      ],
    );
  });

  it('refuses a body it cannot read', async () => {
    const recording = gate();
    for (const body of [
      'not json',
      { results: 1 },
      { query: '   ', results: 1 },
      { query: 'q', results: -1 },
      { query: 'q', results: 1.5 },
      { query: 'q', results: '3' },
    ]) {
      expect((await report(recording.context, body)).status).toBe(400);
    }
    expect(
      (
        await report(recording.context, {
          query: 'q'.repeat(5000),
          results: 1,
        })
      ).status,
    ).toBe(413);
    expect(await rows(recording)).toEqual([]);
  });

  it('records 30 a minute for one person, and answers every one alike', async () => {
    const recording = gate();
    const answers = [];
    for (let index = 0; index < 32; index += 1) {
      answers.push(
        (await report(recording.context, { query: `q${index}`, results: 0 }))
          .status,
      );
    }
    expect(new Set(answers)).toEqual(new Set([204]));
    expect(await rows(recording)).toHaveLength(30);
    expect(recording.events).toContainEqual({
      event: 'state-record-limited',
      table: 'site_searches',
    });
    // Another person has a minute of their own.
    await report(
      recording.context,
      { query: 'q', results: 0 },
      {
        sub: 'user-team',
      },
    );
    expect(await rows(recording)).toHaveLength(31);
  });

  it('records nothing with insights or site searches off, and says the same', async () => {
    for (const insights of [
      { enabled: false, retentionDays: 90, siteSearch: true },
      { enabled: true, retentionDays: 90, siteSearch: false },
    ]) {
      const recording = gate({
        map: { ...map, site: { ...map.site, insights } },
      });
      expect(
        (await report(recording.context, { query: 'q', results: 0 })).status,
      ).toBe(204);
      expect(await rows(recording)).toEqual([]);
    }
  });

  it('answers the same when the write fails, and logs it', async () => {
    const failing: StateDatabase = {
      prepare: () => {
        throw new Error('D1_ERROR: no such table: site_searches');
      },
      batch: () => Promise.reject(new Error('unused')),
    };
    const recording = gate({ database: failing });
    expect(
      (await report(recording.context, { query: 'q', results: 0 })).status,
    ).toBe(204);
    await Promise.all(recording.writes);
    expect(recording.events).toContainEqual({
      event: 'state-write-failed',
      table: 'site_searches',
      error: 'D1_ERROR: no such table: site_searches',
    });
  });
});
