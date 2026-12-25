/**
 * A store project's site search (ADR-053): the index narrows, the store's
 * map decides, and each reader is held to their limit.
 */
import { describe, expect, it } from 'vitest';

import { MCP_DEFAULTS } from '@ctcstack/ctcdocs-core';
import type {
  DocumentLabels,
  MapDocument,
  StoreMap,
} from '@ctcstack/ctcdocs-sync/store';

import type { AccessMapFile } from '../access-map.js';
import type { IndexedChunk } from '../agents/documents.js';
import {
  agentMap,
  FixedIndex,
  ORIGIN,
  readers,
} from '../agents/test-support.js';
import type { Reader } from '../decide.js';
import type { AgentDocuments } from '../handler.js';
import { MemoryDatabase, rowsOf } from '../state/test-support.js';
import { storeContent } from '../store/serve.js';
import {
  ACCESS,
  CLASS,
  MD_HASH,
  memoryContent,
  SHORT_ID,
  STORE_MAP,
  VIEW_NAVIGATION,
  type StoredTestObject,
} from '../store/test-support.js';
import { storeView } from '../store/view.js';
import {
  limitKey,
  SITE_QUERY_CHARACTERS,
  SITE_SEARCH_RESULTS,
  storeSearchAnswer,
  type SiteSearchHit,
} from './site-search.js';
import { checkSearch } from './check.js';

/** A store build's map with MCP off: the site's search has its own settings. */
const withoutAgents: AccessMapFile = { ...agentMap };
delete (withoutAgents as { agents?: unknown }).agents;
const map: AccessMapFile = {
  ...withoutAgents,
  site: { ...agentMap.site, mcp: false },
  classes: {
    members: { id: 'members', readers: '*' },
    admins: { id: 'admins', readers: [] },
  },
  files: { '/404.html': 'members' },
  siteSearch: MCP_DEFAULTS.search,
};

const md = (
  shortId: string,
  hash: string,
  cls: string,
): [string, StoredTestObject] => [
  `md/${shortId}.md`,
  {
    bytes: new TextEncoder().encode(`# ${shortId}\n`),
    etag: shortId,
    contentType: 'text/markdown; charset=utf-8',
    metadata: { class: cls, title: shortId, short_id: shortId, hash },
  },
];

async function documents(
  storeMap: StoreMap = STORE_MAP,
): Promise<AgentDocuments | undefined> {
  const { content } = memoryContent(
    new Map([
      md(SHORT_ID.alpha, MD_HASH.alpha, CLASS.guides),
      md(SHORT_ID.beta, MD_HASH.beta, CLASS.team),
      md(SHORT_ID.gamma, MD_HASH.gamma, CLASS.misplaced),
    ]),
  );
  const view = storeView(storeMap, ACCESS, VIEW_NAVIGATION);
  return storeContent({
    map,
    content,
    view: () => Promise.resolve(view),
    shell: () => Promise.reject(new Error('no shell')),
    log: () => undefined,
  }).agentDocuments();
}

const chunk = (shortId: string, cls: string, text?: string): IndexedChunk => ({
  key: `md/${shortId}.md`,
  text: text ?? `A passage of ${shortId} about the plan.`,
  class: cls,
});

const EVERY_CHUNK = [
  chunk(SHORT_ID.alpha, CLASS.guides),
  chunk(SHORT_ID.beta, CLASS.team),
  chunk(SHORT_ID.gamma, CLASS.misplaced),
  chunk(SHORT_ID.notes, CLASS.guides),
];

interface Asked {
  readonly reader?: Reader;
  readonly query?: string;
  readonly stale?: boolean;
  readonly chunks?: readonly IndexedChunk[];
  readonly allow?: boolean;
  readonly found?: () => Promise<AgentDocuments | undefined>;
  readonly siteMap?: AccessMapFile;
  readonly index?: FixedIndex;
}

async function ask({
  reader = readers.member,
  query = 'plan',
  stale = false,
  chunks = EVERY_CHUNK,
  allow = true,
  found = () => documents(),
  siteMap = map,
  index = new FixedIndex(chunks),
}: Asked = {}) {
  const keys: string[] = [];
  const url = new URL(`${ORIGIN}/_kb/search`);
  url.searchParams.set('q', query);
  const response = await storeSearchAnswer({
    url,
    map: siteMap,
    reader,
    stale,
    origin: ORIGIN,
    search: {
      index,
      allow: (key) => {
        keys.push(key);
        return Promise.resolve(allow);
      },
    },
    documents: found,
    log: () => undefined,
  });
  return { response, keys, index };
}

async function hits(asked: Asked): Promise<SiteSearchHit[]> {
  const { response } = await ask(asked);
  expect(response.status).toBe(200);
  return ((await response.json()) as { results: SiteSearchHit[] }).results;
}

const titles = (found: readonly SiteSearchHit[]) =>
  found.map((hit) => hit.title);

describe("a store project's site search", () => {
  it('lists only what the reader may open: a misplaced page to admins alone', async () => {
    expect(titles(await hits({ reader: readers.member }))).toEqual([
      'Alpha',
      'Notes',
    ]);
    expect(titles(await hits({ reader: readers.team }))).toEqual([
      'Alpha',
      'Beta',
      'Notes',
    ]);
    expect(titles(await hits({ reader: readers.admin }))).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Notes',
    ]);
  });

  it('lists what every member reads while the directory is stale', async () => {
    expect(titles(await hits({ reader: readers.admin, stale: true }))).toEqual([
      'Alpha',
      'Notes',
    ]);
  });

  it('drops a chunk whose class the reader may not read', async () => {
    // Text from when a page the member reads was the team's.
    expect(await hits({ chunks: [chunk(SHORT_ID.alpha, CLASS.team)] })).toEqual(
      [],
    );
  });

  it('links each page by its path, with an excerpt of what matched', async () => {
    const [alpha, notes] = await hits({});
    expect(alpha).toEqual({
      title: 'Alpha',
      href: '/guides/alpha/',
      path: ['Guides'],
      format: 'doc',
      excerpt: `A passage of ${SHORT_ID.alpha} about the plan.`,
    });
    expect(notes?.href).toBe(`/guides/${encodeURIComponent('заметки')}/`);
  });

  it('names a status its reader should know of, and no other', async () => {
    const statusOf = async (labels: DocumentLabels) => {
      const alpha = STORE_MAP.documents[SHORT_ID.alpha] as MapDocument;
      const labelled = {
        ...STORE_MAP,
        documents: {
          ...STORE_MAP.documents,
          [SHORT_ID.alpha]: { ...alpha, labels },
        },
      };
      const [found] = await hits({ found: () => documents(labelled) });
      expect(found?.title).toBe('Alpha');
      return found?.status;
    };
    expect(await statusOf({ status: 'Old', mark: 'retired' })).toEqual({
      text: 'Old',
      mark: 'retired',
    });
    expect(await statusOf({ status: 'Active', type: 'Guide' })).toBe(undefined);
  });

  it('asks with the site’s settings and lists ten pages at most', async () => {
    const settings = { ...MCP_DEFAULTS.search, results: 50 };
    const { index } = await ask({ siteMap: { ...map, siteSearch: settings } });
    expect(index.queries[0]?.settings).toEqual(settings);
    expect(SITE_SEARCH_RESULTS).toBe(10);
  });

  it('counts searches by the reader', async () => {
    expect((await ask({ reader: readers.member })).keys).toEqual([
      limitKey(readers.member),
    ]);
    expect(limitKey(readers.member)).not.toBe(limitKey(readers.team));
    expect(limitKey({ kind: 'machine', name: 'bot', groups: [] })).toBe(
      'machine:bot',
    );
  });

  it('refuses a reader past their limit before asking the index', async () => {
    const { response, index } = await ask({ allow: false });
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(index.queries).toEqual([]);
  });

  it('refuses an empty or overlong query without counting it', async () => {
    for (const query of ['   ', 'x'.repeat(SITE_QUERY_CHARACTERS + 1)]) {
      const { response, keys } = await ask({ query });
      expect(response.status).toBe(400);
      expect(keys).toEqual([]);
    }
  });

  it('is unavailable while the store’s map cannot be read, or the index fails', async () => {
    expect(
      (await ask({ found: () => Promise.resolve(undefined) })).response.status,
    ).toBe(503);
    const failing = new FixedIndex([]);
    failing.search = () => Promise.reject(new Error('down'));
    expect((await ask({ index: failing })).response.status).toBe(503);
  });

  it('admits no search while the limit cannot be counted', async () => {
    const index = new FixedIndex(EVERY_CHUNK);
    const url = new URL(`${ORIGIN}/_kb/search?q=plan`);
    const response = await storeSearchAnswer({
      url,
      map,
      reader: readers.member,
      stale: false,
      origin: ORIGIN,
      search: { index, allow: () => Promise.reject(new Error('down')) },
      documents,
      log: () => undefined,
    });
    expect(response.status).toBe(503);
    expect(index.queries).toEqual([]);
  });

  it('is not there in a build without site search', async () => {
    const without: AccessMapFile = { ...map };
    delete (without as { siteSearch?: unknown }).siteSearch;
    expect((await ask({ siteMap: without })).response.status).toBe(404);
  });
});

describe('the check after a deploy', () => {
  const recording: AccessMapFile = {
    ...map,
    site: { ...map.site, insights: { enabled: true, retentionDays: 90 } },
  };
  const check = (
    overrides: Partial<Parameters<typeof checkSearch>[0]> & {
      readonly index?: FixedIndex;
    } = {},
  ) => {
    const { index = new FixedIndex(EVERY_CHUNK), ...rest } = overrides;
    return checkSearch({
      map: recording,
      origin: ORIGIN,
      search: { index, allow: () => Promise.resolve(true) },
      documents,
      database: new MemoryDatabase(),
      now: Date.parse('2026-12-25T10:00:00.000Z'),
      log: () => undefined,
      ...rest,
    });
  };

  /** The store's documents where Drive decides, each a class of its own. */
  async function fromDrive(): Promise<AgentDocuments | undefined> {
    const found = await documents();
    if (!found) {
      return undefined;
    }
    const held = [...found.catalog.documents.values()].map((document) => ({
      ...document,
      class: `store-${document.id}`,
      indexClass: document.id,
    }));
    return {
      map: {
        ...found.map,
        fromDrive: true,
        classes: Object.fromEntries(
          held.map((document) => [
            document.class,
            { id: document.class, readers: [`drive:${document.id}`] },
          ]),
        ),
      },
      catalog: {
        ...found.catalog,
        idOf: (key) => found.catalog.idOf(key),
        text: (document) => found.catalog.text(document),
        documents: new Map(held.map((document) => [document.id, document])),
      },
    };
  }

  it('looks for a document by its title, and leaves no record behind', async () => {
    const index = new FixedIndex(EVERY_CHUNK);
    const database = new MemoryDatabase();
    expect(await check({ index, database })).toEqual({
      search: 'found',
      records: 'taken',
    });
    expect(index.queries.map(({ query }) => query)).toEqual(['Alpha']);
    expect(rowsOf(database, 'mcp_calls')).toEqual([]);
    expect(rowsOf(database, 'site_searches')).toEqual([]);
  });

  it('takes any document of its class for an answer where folder rules decide', async () => {
    const index = new FixedIndex([chunk(SHORT_ID.notes, CLASS.guides)]);
    expect((await check({ index })).search).toBe('found');
  });

  it('asks as a reader of that document alone where Drive decides', async () => {
    const index = new FixedIndex(EVERY_CHUNK);
    expect((await check({ index, documents: fromDrive })).search).toBe('found');
    expect(index.queries[0]?.by).toBe('short_id');
    expect(index.queries[0]?.readable).toEqual([SHORT_ID.alpha]);
  });

  it('says so when every passage is refused, as after a change of classes', async () => {
    const index = new FixedIndex([chunk(SHORT_ID.alpha, 'a-class-it-left')]);
    expect((await check({ index })).search).toBe('missed');
  });

  it('says so when search cannot answer, or is not bound', async () => {
    expect((await check({ search: undefined })).search).toBe('unavailable');
    expect(
      (await check({ documents: () => Promise.reject(new Error('down')) }))
        .search,
    ).toBe('unavailable');
    expect(
      (
        await check({
          search: {
            index: new FixedIndex(EVERY_CHUNK),
            allow: () => Promise.resolve(false),
          },
        })
      ).search,
    ).toBe('unavailable');
  });

  it('passes over a site that holds no document', async () => {
    const empty = async () => {
      const found = await documents();
      return (
        found && {
          ...found,
          catalog: { ...found.catalog, documents: new Map() },
        }
      );
    };
    expect((await check({ documents: empty })).search).toBe('none');
  });

  it('names what an assistant’s record would where Drive decides, which the schema takes', async () => {
    // Up to 0.37.0 such a record named no class, and the schema refused it.
    const database = new MemoryDatabase();
    expect((await check({ documents: fromDrive, database })).records).toBe(
      'taken',
    );
  });

  it('names a closed class of the store as the schema takes it', async () => {
    const team = async () => {
      const found = await documents();
      const beta = found?.catalog.documents.get(SHORT_ID.beta);
      return (
        found &&
        beta && {
          ...found,
          catalog: {
            ...found.catalog,
            idOf: (key: string) => found.catalog.idOf(key),
            documents: new Map([[beta.id, beta]]),
          },
        }
      );
    };
    expect(await check({ documents: team })).toEqual({
      search: 'found',
      records: 'taken',
    });
  });

  it('says so when the database refuses a record, and when none is bound', async () => {
    const database = new MemoryDatabase();
    // As when a migration was not applied.
    database.sqlite.exec('DROP TABLE site_searches');
    const events: unknown[] = [];
    expect(
      (await check({ database, log: (event) => events.push(event) })).records,
    ).toBe('refused');
    expect(events).toContainEqual(
      expect.objectContaining({ event: 'state-check-failed' }),
    );
    expect(rowsOf(database, 'mcp_calls')).toEqual([]);
    expect((await check({ database: undefined })).records).toBe('refused');
    expect((await check({ map })).records).toBe('off');
  });
});
