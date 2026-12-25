/**
 * A store project's MCP server (ADR-041, ADR-053): its documents are the
 * view's, judged by the class each page is, and their text is the content
 * bucket's `md/` object while it holds the map's hash.
 */
import { describe, expect, it } from 'vitest';

import type { AccessMapFile } from '../access-map.js';
import type { Reader } from '../decide.js';
import {
  canonicalJson,
  driveReader,
  factsKey,
  sha256Hex,
  type MapDocument,
} from '@ctcstack/ctcdocs-sync/store';

import {
  browseFolder,
  companyFacts,
  fetchDocument,
  recentDocuments,
  searchDocuments,
  type DocumentAccess,
  type IndexedChunk,
} from '../agents/documents.js';
import {
  agentMap,
  FixedIndex,
  ORIGIN,
  readers,
} from '../agents/test-support.js';
import { FILTER_VALUES } from '../agents/search-filter.js';
import { serveMcp } from '../agents/tools.js';
import type { AgentDocuments } from '../handler.js';
import { storeContent } from './serve.js';
import {
  ACCESS,
  CLASS,
  MD_HASH,
  memoryContent,
  SHORT_ID,
  STORE_MAP,
  VIEW_NAVIGATION,
  type StoredTestObject,
} from './test-support.js';
import type { StoreMap } from '@ctcstack/ctcdocs-sync/store';
import { storeView, type StoreView } from './view.js';

/** The build's map of a store project: its settings, no documents. */
const map: AccessMapFile = {
  ...agentMap,
  classes: {
    members: { id: 'members', readers: '*' },
    admins: { id: 'admins', readers: [] },
  },
  files: { '/404.html': 'members' },
  agents: {
    ...(agentMap.agents as NonNullable<AccessMapFile['agents']>),
    documents: [],
  },
};

const text = (value: string) => new TextEncoder().encode(value);

/** A document's text as the publisher writes it. */
const md = (
  shortId: string,
  body: string,
  hash: string,
  cls: string,
): [string, StoredTestObject] => [
  `md/${shortId}.md`,
  {
    bytes: text(body),
    etag: shortId,
    contentType: 'text/markdown; charset=utf-8',
    metadata: { class: cls, title: body, short_id: shortId, hash },
  },
];

const objects = new Map<string, StoredTestObject>([
  md(SHORT_ID.alpha, '# Alpha\n', MD_HASH.alpha, CLASS.guides),
  md(SHORT_ID.beta, '# Beta\n', MD_HASH.beta, CLASS.team),
  md(SHORT_ID.gamma, '# Gamma\n', MD_HASH.gamma, CLASS.misplaced),
  // An object the publish has not caught up with yet.
  md(SHORT_ID.notes, '# Old notes\n', '0'.repeat(64), CLASS.guides),
]);

async function documents(
  /** `null`: the store's map cannot be read. */
  view: StoreView | null = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION),
): Promise<AgentDocuments | undefined> {
  const { content } = memoryContent(objects);
  return storeContent({
    map,
    content,
    view: () => Promise.resolve(view ?? undefined),
    shell: () => Promise.reject(new Error('no shell')),
    log: () => undefined,
  }).agentDocuments();
}

async function access(
  reader: Reader,
  { stale = false, index = new FixedIndex([]) } = {},
): Promise<DocumentAccess> {
  const found = await documents();
  if (found === undefined) {
    throw new Error('The view is missing.');
  }
  return { ...found, reader, stale, origin: ORIGIN, index };
}

const chunk = (
  shortId: string,
  cls: string,
  overrides: Partial<IndexedChunk> = {},
): IndexedChunk => ({
  key: `md/${shortId}.md`,
  text: `A passage of ${shortId}.`,
  class: cls,
  ...overrides,
});

/** A chunk of every document, each with the class its object carries. */
const EVERY_CHUNK = [
  chunk(SHORT_ID.alpha, CLASS.guides),
  chunk(SHORT_ID.beta, CLASS.team),
  chunk(SHORT_ID.gamma, CLASS.misplaced),
];

const ids = (results: readonly { id: string }[]) =>
  results.map((result) => result.id);

describe("a store project's documents", () => {
  it('are none while the map cannot be read', async () => {
    expect(await documents(null)).toBeUndefined();
  });

  it('list each with its folders, format and length, and nothing of its classes', async () => {
    const found = await recentDocuments(await access(readers.admin), {}, 10);
    expect(found.find((entry) => entry.id === SHORT_ID.pdf)).toEqual({
      id: SHORT_ID.pdf,
      title: 'Handbook',
      url: `${ORIGIN}/d/${SHORT_ID.pdf}/`,
      path: ['Guides'],
      format: 'pdf',
      modified: '2026-12-01T10:00Z',
      characters: 120,
    });
    expect(
      browseFolder(await access(readers.admin), 'Guides / Team')?.documents,
    ).toEqual([
      {
        id: SHORT_ID.beta,
        title: 'Beta',
        modified: '2026-12-01',
        characters: 120,
      },
      {
        id: SHORT_ID.gamma,
        title: 'Gamma',
        modified: '2026-12-01',
        characters: 120,
      },
    ]);
  });

  it('open to a reader as their pages do: a misplaced one to admins alone', async () => {
    const all = [
      SHORT_ID.alpha,
      SHORT_ID.beta,
      SHORT_ID.gamma,
      SHORT_ID.notes,
      SHORT_ID.pdf,
      SHORT_ID.video,
    ];
    const listed = async (reader: Reader, stale = false) =>
      ids(
        await recentDocuments(await access(reader, { stale }), {}, 10),
      ).sort();
    expect(await listed(readers.admin)).toEqual(all.sort());
    expect(await listed(readers.team)).toEqual(
      all.filter((id) => id !== SHORT_ID.gamma).sort(),
    );
    expect(await listed(readers.member)).toEqual(
      all.filter((id) => id !== SHORT_ID.gamma && id !== SHORT_ID.beta).sort(),
    );
    // A stale directory: only what every member reads, admins included.
    expect(await listed(readers.admin, true)).toEqual(
      await listed(readers.member),
    );
  });
});

describe("a store project's fetch", () => {
  it('reads the md object while it holds the hash the map gives', async () => {
    const fetched = await fetchDocument(
      await access(readers.member),
      SHORT_ID.alpha,
    );
    expect(fetched?.text).toBe('# Alpha\n');
    expect(fetched?.metadata).toMatchObject({
      path: ['Guides'],
      format: 'doc',
      source: 'https://docs.google.com/document/d/doc-alpha/edit',
      characters: '# Alpha\n'.length,
    });
  });

  it('hides a document whose object lags the map', async () => {
    expect(
      await fetchDocument(await access(readers.member), SHORT_ID.notes),
    ).toBeUndefined();
  });

  it('opens a document to no one its page is closed to', async () => {
    expect(
      await fetchDocument(await access(readers.member), SHORT_ID.beta),
    ).toBeUndefined();
    expect(
      (await fetchDocument(await access(readers.team), SHORT_ID.beta))?.text,
    ).toBe('# Beta\n');
    // Its object's class is one the team reads; its place is not.
    expect(
      await fetchDocument(await access(readers.team), SHORT_ID.gamma),
    ).toBeUndefined();
    expect(
      (await fetchDocument(await access(readers.admin), SHORT_ID.gamma))?.text,
    ).toBe('# Gamma\n');
    expect(
      await fetchDocument(
        await access(readers.admin, { stale: true }),
        SHORT_ID.beta,
      ),
    ).toBeUndefined();
  });
});

describe("a store project's search", () => {
  it('asks the index for the store classes of the reader’s documents', async () => {
    const index = new FixedIndex(EVERY_CHUNK);
    await searchDocuments(await access(readers.team, { index }), 'plan');
    expect(
      index.queries.map(({ by, readable, all }) => ({ by, readable, all })),
    ).toEqual([
      {
        by: 'class',
        readable: [CLASS.guides, CLASS.team].sort(),
        all: [CLASS.guides, CLASS.team, CLASS.misplaced].sort(),
      },
    ]);
  });

  it('shows a document only through a chunk of its md object the reader may read', async () => {
    const found = async (reader: Reader, chunks: readonly IndexedChunk[]) =>
      ids(
        await searchDocuments(
          await access(reader, { index: new FixedIndex(chunks) }),
          'plan',
        ),
      );
    expect(await found(readers.member, EVERY_CHUNK)).toEqual([SHORT_ID.alpha]);
    expect(await found(readers.team, EVERY_CHUNK)).toEqual([
      SHORT_ID.alpha,
      SHORT_ID.beta,
    ]);
    expect(await found(readers.admin, EVERY_CHUNK)).toEqual([
      SHORT_ID.alpha,
      SHORT_ID.beta,
      SHORT_ID.gamma,
    ]);
    // Text from when a document the member reads was the team's.
    expect(
      await found(readers.member, [chunk(SHORT_ID.alpha, CLASS.team)]),
    ).toEqual([]);
    // A key that is not the publisher's, or a chunk without a class.
    expect(
      await found(readers.member, [
        chunk(SHORT_ID.alpha, CLASS.guides, {
          key: `docs/${SHORT_ID.alpha}.md`,
        }),
        chunk(SHORT_ID.alpha, CLASS.guides, {
          key: `text/${SHORT_ID.alpha}.md`,
        }),
        chunk(SHORT_ID.alpha, CLASS.guides, { class: undefined }),
      ]),
    ).toEqual([]);
    // A stale directory: what every member reads.
    expect(
      ids(
        await searchDocuments(
          await access(readers.admin, {
            stale: true,
            index: new FixedIndex(EVERY_CHUNK),
          }),
          'plan',
        ),
      ),
    ).toEqual([SHORT_ID.alpha]);
  });
});

describe("a store project's search when Drive decides who reads (ADR-059)", () => {
  // Each document in a class of its own, as a publish files it.
  const shortIds = Object.keys(STORE_MAP.documents).sort();
  const classOf = (shortId: string) =>
    (shortIds.indexOf(shortId) + 1).toString(16).padStart(16, '0');
  const driveMap: StoreMap = {
    ...STORE_MAP,
    classes: Object.fromEntries(
      shortIds.map((id) => [classOf(id), { rules: [], document: id }]),
    ),
    documents: Object.fromEntries(
      Object.entries(STORE_MAP.documents).map(([id, entry]) => [
        id,
        { ...entry, class: classOf(id) },
      ]),
    ),
  };
  const view = storeView(
    driveMap,
    { source: 'drive', admins: ACCESS.admins, rules: [] },
    VIEW_NAVIGATION,
  );

  /** A person Drive lets open these documents, and no other. */
  const opening = (...documentIds: string[]): Reader => ({
    kind: 'person',
    sub: 'reader',
    groups: documentIds.map(driveReader),
  });

  async function search(
    reader: Reader,
    chunks: readonly IndexedChunk[],
    { stale = false, folder }: { stale?: boolean; folder?: string } = {},
  ) {
    const index = new FixedIndex(chunks);
    const found = await documents(view);
    if (found === undefined) {
      throw new Error('The view is missing.');
    }
    const results = await searchDocuments(
      { ...found, reader, stale, origin: ORIGIN, index },
      'plan',
      folder === undefined ? {} : { folder },
    );
    return { found: ids(results), query: index.queries[0] };
  }

  it('finds a document whose text was indexed before Drive decided', async () => {
    // AI Search does not reindex an object whose metadata alone changed: the
    // chunks still carry the classes the rules gave their documents.
    expect(
      (await search(opening(SHORT_ID.alpha, SHORT_ID.beta), EVERY_CHUNK)).found,
    ).toEqual([SHORT_ID.alpha, SHORT_ID.beta]);
    expect(
      (
        await search(opening(SHORT_ID.alpha), [
          chunk(SHORT_ID.alpha, '', { class: undefined }),
        ])
      ).found,
    ).toEqual([SHORT_ID.alpha]);
  });

  it('shows no document Drive does not open to the reader, whatever its chunk carries', async () => {
    // Beta's chunk claims the class of the one document the reader may open.
    const chunks = [
      chunk(SHORT_ID.beta, classOf(SHORT_ID.alpha)),
      chunk(SHORT_ID.beta, 'members'),
      chunk(SHORT_ID.beta, classOf(SHORT_ID.beta)),
      chunk(SHORT_ID.alpha, classOf(SHORT_ID.alpha)),
    ];
    expect((await search(opening(SHORT_ID.alpha), chunks)).found).toEqual([
      SHORT_ID.alpha,
    ]);
    // An admin reads what Drive opens to them, and a stale directory nothing.
    expect((await search(readers.admin, chunks)).found).toEqual([]);
    expect(
      (await search(opening(SHORT_ID.alpha), chunks, { stale: true })).found,
    ).toEqual([]);
  });

  it('asks the index for the documents themselves', async () => {
    const reader = opening(SHORT_ID.beta, SHORT_ID.alpha);
    expect((await search(reader, EVERY_CHUNK)).query).toMatchObject({
      by: 'short_id',
      readable: [SHORT_ID.alpha, SHORT_ID.beta],
      all: shortIds,
      restriction: undefined,
    });
    const narrowed = await search(reader, EVERY_CHUNK, {
      folder: 'Guides / Team',
    });
    expect(narrowed.found).toEqual([SHORT_ID.beta]);
    expect(narrowed.query?.restriction).toEqual({ in: [SHORT_ID.beta] });
  });

  it('leaves out of a narrowed search what the reader may not open too', async () => {
    // Too many match to name: all but the others, the unreadable among them.
    const many = Array.from(
      { length: FILTER_VALUES + 1 },
      (_, n) => `9${n.toString(16).padStart(5, '0')}`,
    );
    const alpha = driveMap.documents[SHORT_ID.alpha] as MapDocument;
    const wide = storeView(
      {
        ...driveMap,
        classes: {
          ...driveMap.classes,
          ...Object.fromEntries(
            many.map((id) => [`${id}0000000000`, { rules: [], document: id }]),
          ),
        },
        documents: {
          ...driveMap.documents,
          ...Object.fromEntries(
            many.map((id) => [
              id,
              {
                ...alpha,
                address: `guides/${id}`,
                class: `${id}0000000000`,
              },
            ]),
          ),
        },
      },
      { source: 'drive', admins: ACCESS.admins, rules: [] },
      VIEW_NAVIGATION,
    );
    const found = await documents(wide);
    const index = new FixedIndex([]);
    await searchDocuments(
      {
        ...(found as AgentDocuments),
        reader: opening(...many, SHORT_ID.pdf),
        stale: false,
        origin: ORIGIN,
        index,
      },
      'plan',
      { format: 'doc' },
    );
    expect(index.queries[0]?.restriction).toEqual({ notIn: shortIds });
  });
});

describe("a store project's company facts", () => {
  const bytes = canonicalJson({
    facts: [
      { key: 'shop.hours', value: '10–20', type: 'text', section: 'Shop' },
      { key: 'shop.phone', value: null, type: 'text', section: 'Contact' },
    ],
    problems: [],
  });

  /** Beta, the team's, is the sheet; Alpha and the misplaced Gamma name a fact. */
  async function factsAccess(
    reader: Reader,
    stored: Uint8Array = bytes,
    stale = false,
  ): Promise<DocumentAccess> {
    const object = factsKey(await sha256Hex(bytes));
    const named = (shortId: string) => ({
      ...STORE_MAP.documents[shortId],
      facts: ['shop.hours'],
    });
    const view = storeView(
      {
        ...STORE_MAP,
        documents: {
          ...STORE_MAP.documents,
          [SHORT_ID.alpha]: named(SHORT_ID.alpha),
          [SHORT_ID.gamma]: named(SHORT_ID.gamma),
        } as StoreMap['documents'],
        companyFacts: { object, sheet: SHORT_ID.beta },
      },
      ACCESS,
      VIEW_NAVIGATION,
    );
    const { content } = memoryContent(
      new Map([...objects, [object, { bytes: stored, etag: 'facts' }]]),
    );
    const found = await storeContent({
      map,
      content,
      view: () => Promise.resolve(view),
      shell: () => Promise.reject(new Error('no shell')),
      log: () => undefined,
    }).agentDocuments();
    if (found === undefined) {
      throw new Error('The view is missing.');
    }
    return {
      ...found,
      reader,
      stale,
      origin: ORIGIN,
      index: new FixedIndex([]),
    };
  }

  /** One JSON-RPC call to the MCP server, as `reader`. */
  async function call(
    access: DocumentAccess,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<{ result?: Record<string, unknown> }> {
    const response = await serveMcp(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      { ...access, log: () => undefined, now: () => 0 },
    );
    // A 2025-era client is answered over SSE: one `data:` line per message.
    const data = (await response.text())
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length);
    return JSON.parse(data ?? '{}') as { result?: Record<string, unknown> };
  }

  it('answer only a reader of the sheet, naming documents that reader may read', async () => {
    expect(
      await companyFacts(await factsAccess(readers.member), {}),
    ).toBeUndefined();

    expect(
      await companyFacts(await factsAccess(readers.team), {
        keys: ['shop.hours', 'shop.gone'],
      }),
    ).toEqual({
      sheet: {
        id: SHORT_ID.beta,
        title: 'Beta',
        url: `${ORIGIN}/d/${SHORT_ID.beta}/`,
      },
      facts: [
        {
          key: 'shop.hours',
          value: '10–20',
          type: 'text',
          section: 'Shop',
          documents: [SHORT_ID.alpha],
        },
      ],
      unknown: ['shop.gone'],
    });
    const admin = await companyFacts(await factsAccess(readers.admin), {
      section: 'Shop',
    });
    expect(admin?.facts[0]?.documents).toEqual([
      SHORT_ID.alpha,
      SHORT_ID.gamma,
    ]);
  });

  it('answer no one while the directory is stale, the sheet being the team’s', async () => {
    expect(
      await companyFacts(await factsAccess(readers.team, bytes, true), {}),
    ).toBeUndefined();
  });

  it('are a tool offered to a reader of the sheet alone', async () => {
    const tools = async (reader: Reader) =>
      (
        (await call(await factsAccess(reader), 'tools/list')).result?.tools as {
          name: string;
        }[]
      ).map((tool) => tool.name);
    expect(await tools(readers.member)).not.toContain('facts');
    expect(await tools(readers.team)).toContain('facts');

    const answer = await call(await factsAccess(readers.team), 'tools/call', {
      name: 'facts',
      arguments: { section: 'Contact' },
    });
    expect(answer.result?.isError).toBeUndefined();
    expect(answer.result?.structuredContent).toMatchObject({
      facts: [
        {
          key: 'shop.phone',
          value: null,
          type: 'text',
          section: 'Contact',
          documents: [],
        },
      ],
    });
  });

  it('read nothing from an object without the hash it is named by', async () => {
    expect(
      await companyFacts(
        await factsAccess(readers.admin, new TextEncoder().encode('{}')),
        {},
      ),
    ).toBeUndefined();
  });
});
