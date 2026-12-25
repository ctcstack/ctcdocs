import { describe, expect, it } from 'vitest';

import {
  AGENT_DOCUMENT_FORMATS,
  type AccessMapFile,
  type AgentDocument,
  type AgentDocumentFormat,
} from '../access-map.js';
import type { Reader } from '../decide.js';
import {
  browseFolder,
  labelValues,
  collapsedFolders,
  NarrowingError,
  recentDocuments,
  searchDocuments,
  type DocumentAccess,
  type DocumentKind,
  type IndexedChunk,
} from './documents.js';
import { SEARCH_PARTS } from './narrowed-search.js';
import { FILTER_VALUES } from './search-filter.js';
import { MemoryStore } from './memory-store.js';
import type { McpCall, McpCallRecorder } from '../state/mcp-calls.js';
import { serveMcp } from './tools.js';
import {
  agentMap,
  agentSettings,
  FixedIndex,
  gitDocuments,
  ORIGIN,
  readers,
} from './test-support.js';

/**
 * A document: its id, title, folders, class, Drive time and, when it is not
 * a Google Doc, its format.
 */
type Row = [
  string,
  string,
  string[],
  string,
  string | null,
  AgentDocumentFormat?,
];

/**
 * A corpus where what a member may not open is newer than what they may,
 * and sits beside it: a team folder at the top, and a team folder inside a
 * folder members read. Some are not Google Docs, and of those, some only
 * the team may open.
 */
const DOCUMENTS: Row[] = [
  ['aaaaaa', 'Handbook', [], 'members', '2026-10-01T00:00:00.000Z'],
  [
    'bbbbbb',
    'Team plan',
    ['Team'],
    'team0001',
    '2026-10-03T00:00:00.000Z',
    'pdf',
  ],
  [
    'cccccc',
    'Unruled notes',
    ['Unruled'],
    'admins',
    '2026-10-02T00:00:00.000Z',
  ],
  [
    'dddddd',
    'Deliveries',
    ['Tools', 'Mailer'],
    'members',
    '2026-09-01T00:00:00.000Z',
  ],
  [
    'eeeeee',
    'Returns',
    ['Tools', 'Mailer'],
    'members',
    '2026-09-15T12:00:00.000Z',
    'sheet',
  ],
  [
    'ffffff',
    'Hidden tool',
    ['Tools', 'Hidden'],
    'team0001',
    '2026-10-04T00:00:00.000Z',
    'video',
  ],
  ['gggggg', 'Undated', ['Tools'], 'members', null, 'video'],
];

function catalogMap(documents: readonly Row[]): AccessMapFile {
  const entries: AgentDocument[] = documents.map(
    ([id, title, path, , modified, format = 'doc']) => ({
      id,
      title,
      markdown: `/${id}/index.md`,
      modified,
      path,
      source: null,
      format,
      characters: 1_000,
      hash: `h-${id}`,
    }),
  );
  return {
    ...agentMap,
    files: Object.fromEntries(
      documents.map(([id, , , cls]) => [`/${id}/index.md`, cls]),
    ),
    agents: {
      ...(agentMap.agents as NonNullable<AccessMapFile['agents']>),
      documents: entries,
    },
  };
}

const MAP = catalogMap(DOCUMENTS);

/** The budget a `browse` tree keeps to, as the project sets it. */
const BUDGET = agentSettings.browseCharacters;

/** `map` with the project's MCP settings changed. */
function withSettings(
  map: AccessMapFile,
  settings: Partial<NonNullable<AccessMapFile['agents']>>,
): AccessMapFile {
  return {
    ...map,
    agents: {
      ...(map.agents as NonNullable<AccessMapFile['agents']>),
      ...settings,
    },
  };
}

/** An index that returns a chunk of every document, whatever it is asked. */
function everything(documents: readonly Row[]) {
  return new FixedIndex(
    documents.map(([id, title, , cls]): IndexedChunk => ({
      key: `docs/${id}.md`,
      text: `A passage of ${title}.`,
      class: cls,
    })),
  );
}

function access(
  reader: Reader,
  { map = MAP, stale = false, index = everything(DOCUMENTS) } = {},
): DocumentAccess {
  return {
    ...gitDocuments(map, new MemoryStore()),
    reader,
    stale,
    origin: ORIGIN,
    index,
  };
}

const ids = (results: readonly { id: string }[] | undefined) =>
  (results ?? []).map((result) => result.id);

describe('browse', () => {
  const links = `${ORIGIN}/d/{id}/`;

  it('lists the whole tree a member may see, and no other folder', () => {
    expect(browseFolder(access(readers.member))).toEqual({
      folder: [],
      count: 4,
      formats: { doc: 2, sheet: 1, video: 1 },
      links,
      documents: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          modified: '2026-10-01',
          characters: 1_000,
        },
      ],
      folders: [
        {
          name: 'Tools',
          count: 3,
          formats: { doc: 1, sheet: 1, video: 1 },
          documents: [
            {
              id: 'gggggg',
              title: 'Undated',
              format: 'video',
              characters: 1_000,
            },
          ],
          folders: [
            {
              name: 'Mailer',
              count: 2,
              formats: { doc: 1, sheet: 1 },
              documents: [
                {
                  id: 'dddddd',
                  title: 'Deliveries',
                  modified: '2026-09-01',
                  characters: 1_000,
                },
                {
                  id: 'eeeeee',
                  title: 'Returns',
                  format: 'sheet',
                  modified: '2026-09-15',
                  characters: 1_000,
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('lists only the levels asked for, the rest collapsed', () => {
    expect(browseFolder(access(readers.member), undefined, 1)).toEqual({
      folder: [],
      count: 4,
      formats: { doc: 2, sheet: 1, video: 1 },
      links,
      documents: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          modified: '2026-10-01',
          characters: 1_000,
        },
      ],
      folders: [
        {
          name: 'Tools',
          count: 3,
          formats: { doc: 1, sheet: 1, video: 1 },
          collapsed: true,
        },
      ],
    });
    expect(
      browseFolder(access(readers.member), undefined, 2)?.folders[0]?.folders,
    ).toEqual([
      {
        name: 'Mailer',
        count: 2,
        formats: { doc: 1, sheet: 1 },
        collapsed: true,
      },
    ]);
  });

  it('lists a folder, its folders counted by what the reader may open', () => {
    const tools = browseFolder(access(readers.member), 'Tools', 1);
    expect(tools?.folder).toEqual(['Tools']);
    expect(tools?.folders).toEqual([
      {
        name: 'Mailer',
        count: 2,
        formats: { doc: 1, sheet: 1 },
        collapsed: true,
      },
    ]);
    expect(ids(tools?.documents)).toEqual(['gggggg']);
    expect(
      browseFolder(access(readers.team), 'Tools', 1)?.folders.map(
        (folder) => folder.name,
      ),
    ).toEqual(['Hidden', 'Mailer']);
  });

  it('matches a path without case or surrounding space', () => {
    const listing = browseFolder(access(readers.member), ' tools /MAILER ');
    expect(listing?.folder).toEqual(['Tools', 'Mailer']);
    expect(ids(listing?.documents)).toEqual(['dddddd', 'eeeeee']);
  });

  it('reads a folder whose name holds a spaced slash, as the path results return', () => {
    const spaced = catalogMap([
      ['aaaaaa', 'Form guide', ['Forms / Pages'], 'members', null],
      [
        'bbbbbb',
        'Deep guide',
        ['Sites', 'Forms / Pages', 'Old'],
        'members',
        null,
      ],
    ]);
    const member = access(readers.member, { map: spaced });
    expect(
      browseFolder(member, undefined, 1)?.folders.map((folder) => folder.name),
    ).toEqual(['Forms / Pages', 'Sites']);
    // Its names as a list read it, and so does its name as a string.
    expect(ids(browseFolder(member, ['Forms / Pages'])?.documents)).toEqual([
      'aaaaaa',
    ]);
    expect(ids(browseFolder(member, 'Forms / Pages')?.documents)).toEqual([
      'aaaaaa',
    ]);
    expect(
      ids(browseFolder(member, ['Sites', 'Forms / Pages', 'Old'])?.documents),
    ).toEqual(['bbbbbb']);
  });

  it('reads a folder whose name holds a slash, and a path without spaces', () => {
    const slashed = catalogMap([
      ['aaaaaa', 'Form guide', ['Sites', 'Forms/Pages'], 'members', null],
      ['bbbbbb', 'Form/Page notes', ['Forms/Pages'], 'members', null],
    ]);
    const member = access(readers.member, { map: slashed });
    expect(ids(browseFolder(member, 'Sites / Forms/Pages')?.documents)).toEqual(
      ['aaaaaa'],
    );
    expect(ids(browseFolder(member, 'Forms/Pages')?.documents)).toEqual([
      'bbbbbb',
    ]);
    expect(
      ids(browseFolder(member, ['Sites', 'Forms/Pages'])?.documents),
    ).toEqual(['aaaaaa']);
    expect(
      ids(browseFolder(access(readers.member), 'Tools/Mailer')?.documents),
    ).toEqual(['dddddd', 'eeeeee']);
  });

  it('answers a folder the reader may open nothing under as one that does not exist', () => {
    const member = access(readers.member);
    expect(browseFolder(member, 'Team')).toBe(undefined);
    expect(browseFolder(member, 'Tools / Hidden')).toBe(undefined);
    expect(browseFolder(member, 'Unruled')).toBe(undefined);
    expect(browseFolder(member, 'No such folder')).toBe(undefined);
    expect(
      ids(browseFolder(access(readers.team), 'Tools / Hidden')?.documents),
    ).toEqual(['ffffff']);
  });

  it('shows a stale directory only what every member reads', () => {
    const stale = access(readers.team, { stale: true });
    expect(browseFolder(stale, 'Team')).toBe(undefined);
    expect(browseFolder(stale)?.folders.map((folder) => folder.name)).toEqual([
      'Tools',
    ]);
    expect(browseFolder(stale)).toEqual(browseFolder(access(readers.member)));
  });

  it('counts by format only what the reader may open, collapsed folders included', () => {
    const member = browseFolder(access(readers.member), undefined, 1);
    const team = browseFolder(access(readers.team), undefined, 1);
    expect(member?.formats).toEqual({ doc: 2, sheet: 1, video: 1 });
    expect(team).toMatchObject({
      count: 6,
      formats: { doc: 2, pdf: 1, sheet: 1, video: 2 },
      folders: [
        {
          name: 'Team',
          count: 1,
          formats: { pdf: 1 },
          collapsed: true,
        },
        {
          name: 'Tools',
          count: 4,
          formats: { doc: 1, sheet: 1, video: 2 },
          collapsed: true,
        },
      ],
    });
    expect(browseFolder(access(readers.admin))?.formats).toEqual({
      doc: 3,
      pdf: 1,
      sheet: 1,
      video: 2,
    });
    // Every count is the sum of its folder's documents, by format.
    for (const reader of [readers.member, readers.team, readers.admin]) {
      const tree = browseFolder(access(reader));
      const total = Object.values(tree?.formats ?? {}).reduce(
        (sum, count) => sum + count,
        0,
      );
      expect(total).toBe(tree?.count);
    }
  });

  it('lists and counts only the format asked for', () => {
    const member = access(readers.member);
    expect(
      browseFolder(member, undefined, undefined, { format: 'video' }),
    ).toEqual({
      folder: [],
      count: 1,
      formats: { video: 1 },
      links,
      documents: [],
      folders: [
        {
          name: 'Tools',
          count: 1,
          formats: { video: 1 },
          documents: [
            {
              id: 'gggggg',
              title: 'Undated',
              format: 'video',
              characters: 1_000,
            },
          ],
        },
      ],
    });
    expect(
      browseFolder(access(readers.team), 'Tools', undefined, {
        format: 'video',
      })?.formats,
    ).toEqual({ video: 2 });
    // A folder with none of the format is there, and empty.
    expect(
      browseFolder(member, 'Tools / Mailer', undefined, { format: 'video' }),
    ).toEqual({
      folder: ['Tools', 'Mailer'],
      count: 0,
      formats: {},
      links,
      documents: [],
      folders: [],
    });
    // The team's PDF is neither listed nor counted for a member.
    expect(
      browseFolder(member, undefined, undefined, { format: 'pdf' }),
    ).toMatchObject({
      count: 0,
      formats: {},
      documents: [],
      folders: [],
    });
    expect(browseFolder(member, 'Team', undefined, { format: 'pdf' })).toBe(
      undefined,
    );
    expect(
      browseFolder(member, 'Tools / Hidden', undefined, { format: 'video' }),
    ).toBe(undefined);
  });

  /** `count` documents with long titles in the folder at `path`. */
  const filled = (prefix: string, count: number, path: string[]): Row[] =>
    Array.from({ length: count }, (_, n) => [
      `${prefix}${n}`.padStart(6, '0'),
      `A document with a long enough title, number ${n}`,
      path,
      'members',
      '2026-10-01T00:00:00.000Z',
    ]);

  it('keeps a tree within its budget, collapsing the largest folders first', () => {
    const map = catalogMap([
      ...filled('b', 600, ['Big']),
      ...filled('s', 3, ['Small']),
      ...filled('i', 2, ['Small', 'Inner']),
    ]);
    const tree = browseFolder(access(readers.member, { map }));
    expect(JSON.stringify(tree).length).toBeLessThanOrEqual(BUDGET);
    expect(tree?.folders).toMatchObject([
      { name: 'Big', count: 600, collapsed: true },
      {
        name: 'Small',
        count: 5,
        folders: [{ name: 'Inner', count: 2 }],
      },
    ]);
    expect(tree?.folders[1]?.folders?.[0]?.documents).toHaveLength(2);
    expect(collapsedFolders(tree?.folders ?? [])).toBe(1);
  });

  it('keeps to the budget the project sets', () => {
    const map = catalogMap([
      ...filled('b', 600, ['Big']),
      ...filled('s', 3, ['Small']),
    ]);
    const larger = withSettings(map, { browseCharacters: BUDGET * 4 });
    const tree = browseFolder(access(readers.member, { map: larger }));
    expect(JSON.stringify(tree).length).toBeGreaterThan(BUDGET);
    expect(JSON.stringify(tree).length).toBeLessThanOrEqual(BUDGET * 4);
    expect(collapsedFolders(tree?.folders ?? [])).toBe(0);
  });

  it('lists a folder whole when it fits exactly, with no room kept for a count it does not need', () => {
    const map = catalogMap([
      ...filled('d', 20, ['Exact']),
      ...filled('i', 2, ['Exact', 'Inner']),
    ]);
    const whole = browseFolder(access(readers.member, { map }), 'Exact', 1);
    const exact = withSettings(map, {
      browseCharacters: JSON.stringify(whole).length,
    });
    expect(
      browseFolder(access(readers.member, { map: exact }), 'Exact', 1),
    ).toEqual(whole);
    expect(whole?.omitted).toBe(undefined);
  });

  it('lists a folder too large to fit as far as it fits, and counts the rest', () => {
    const map = catalogMap([
      ...filled('b', 600, ['Big']),
      ...filled('i', 2, ['Big', 'Inner']),
    ]);
    const tree = browseFolder(access(readers.member, { map }), 'Big');
    expect(JSON.stringify(tree).length).toBeLessThanOrEqual(BUDGET);
    // Its folders first, collapsed, then as many documents as fit.
    expect(tree?.folders).toEqual([
      { name: 'Inner', count: 2, formats: { doc: 2 }, collapsed: true },
    ]);
    const listed = tree?.documents.length ?? 0;
    expect(listed).toBeGreaterThan(100);
    expect(tree?.omitted).toEqual({ documents: 600 - listed, folders: 0 });
  });
});

describe('browse through the MCP server', () => {
  /** A `browse` call for `reader`, as an assistant makes it. */
  async function browse(reader: Reader, args: object, map = MAP) {
    const response = await serveMcp(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'browse', arguments: args },
        }),
      }),
      { ...access(reader, { map }), log: () => undefined, now: () => 0 },
    );
    // Answered over SSE: one `data:` line for the one message.
    const data = (await response.text())
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length);
    return JSON.parse(data ?? '{}') as {
      result?: {
        content?: { text?: string }[];
        structuredContent?: Record<string, unknown>;
        isError?: boolean;
      };
    };
  }

  it('answers a nested tree that passes its declared output schema', async () => {
    const { result } = await browse(readers.team, {});
    expect(result?.isError).not.toBe(true);
    expect(result?.structuredContent).toEqual(
      browseFolder(access(readers.team)),
    );
    expect(JSON.parse(result?.content?.[0]?.text ?? '')).toEqual(
      result?.structuredContent,
    );
  });

  it('says inside the answer what it collapsed or left out', async () => {
    expect(
      (await browse(readers.member, { depth: 1 })).result?.structuredContent,
    ).toMatchObject({
      folders: [{ name: 'Tools', collapsed: true }],
      note: expect.stringContaining('1 folder is collapsed'),
    });
    const big = catalogMap(
      Array.from(
        { length: 600 },
        (_, n): [string, string, string[], string, string | null] => [
          `${n}`.padStart(6, 'b'),
          `A document with a long enough title, number ${n}`,
          ['Big'],
          'members',
          null,
        ],
      ),
    );
    const answer = (await browse(readers.member, { folder: 'Big' }, big)).result
      ?.structuredContent;
    expect(answer?.note).toContain('documents and 0 folders directly in it');
    expect(
      (await browse(readers.member, { folder: 'Team' })).result
        ?.structuredContent,
    ).toMatchObject({
      folders: [],
      note: expect.stringContaining('No folder by that path'),
    });
    expect(
      (await browse(readers.member, { format: 'pdf' })).result
        ?.structuredContent,
    ).toMatchObject({
      count: 0,
      formats: {},
      note: expect.stringContaining('the counts are zero'),
    });
  });

  it('answers a format by its count, and refuses one it does not know', async () => {
    const { result } = await browse(readers.team, { format: 'video' });
    expect(result?.structuredContent).toEqual(
      browseFolder(access(readers.team), undefined, undefined, {
        format: 'video',
      }),
    );
    expect(result?.structuredContent).toMatchObject({
      count: 2,
      formats: { video: 2 },
    });
    expect(
      (await browse(readers.team, { format: 'google-doc' })).result?.isError,
    ).toBe(true);
  });
});

describe('what documents say of themselves', () => {
  const labelled = {
    ...MAP,
    agents: {
      ...(MAP.agents as NonNullable<AccessMapFile['agents']>),
      documents: (MAP.agents?.documents ?? []).map((document) => {
        const labels = {
          aaaaaa: { type: 'Guide', status: 'Active', owner: 'Ann Example' },
          bbbbbb: { type: 'Plan', status: 'Old', owner: 'Team Lead' },
        }[document.id];
        return labels
          ? {
              ...document,
              labels:
                labels.status === 'Old'
                  ? { ...labels, mark: 'retired' as const }
                  : labels,
            }
          : document;
      }),
    },
  };
  /** The map with an owner for each document, and nothing else said. */
  const withOwners = (owner: (n: number) => string, map = MAP) => ({
    ...map,
    agents: {
      ...(map.agents as NonNullable<AccessMapFile['agents']>),
      documents: (map.agents?.documents ?? []).map((document, n) => ({
        ...document,
        labels: { owner: owner(n) },
      })),
    },
  });
  /** One who may open documents that say a type, and none an owner. */
  const kinds = access(readers.member, {
    map: {
      ...MAP,
      agents: {
        ...(MAP.agents as NonNullable<AccessMapFile['agents']>),
        documents: (MAP.agents?.documents ?? []).map((document) => ({
          ...document,
          labels: { type: 'Guide' },
        })),
      },
    },
  });
  const member = access(readers.member, { map: labelled });
  const team = access(readers.team, { map: labelled });

  it('keeps a tree to a type, a status and an owner, any of several, in any case', () => {
    const counts = (kind: DocumentKind) =>
      browseFolder(team, undefined, undefined, kind)?.count;
    expect(counts({ type: 'guide' })).toBe(1);
    expect(counts({ type: ['Guide', 'Plan'] })).toBe(2);
    expect(counts({ type: ['Guide', 'Plan'], status: 'Old' })).toBe(1);
    expect(counts({ owner: ' ann example ' })).toBe(1);
    expect(counts({ type: 'Plan', format: 'doc' })).toBe(0);
  });

  it('names a status only where a reader should know of it', async () => {
    expect(
      browseFolder(team, 'Team')?.documents.find(({ id }) => id === 'bbbbbb'),
    ).toMatchObject({ status: 'Old' });
    expect(
      browseFolder(team)?.documents.find(({ id }) => id === 'aaaaaa'),
    ).not.toHaveProperty('status');
    const found = await searchDocuments(team, 'x');
    expect(
      Object.fromEntries(found.map(({ id, status }) => [id, status])),
    ).toMatchObject({ aaaaaa: undefined, bbbbbb: 'Old' });
  });

  it('names the values of the reader’s documents, and no others', () => {
    expect(labelValues(member)).toEqual({
      type: ['Guide'],
      status: ['Active'],
      owner: ['Ann Example'],
    });
    expect(labelValues(team).type).toEqual(['Guide', 'Plan']);
    expect(labelValues(team, 'Team').type).toEqual(['Plan']);
    expect(labelValues(member, 'Team').type).toEqual([]);
  });

  /** A call to the server as `reading`, and the text of its answer. */
  async function call(
    reading: DocumentAccess,
    method: string,
    params: object,
    record?: McpCallRecorder,
  ): Promise<string> {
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
      { ...reading, log: () => undefined, now: () => 0, record },
    );
    return response.text();
  }
  const browse = (args: object) => ({ name: 'browse', arguments: args });

  it('offers a reader the values there are, and a project without them no field', async () => {
    const offered = await call(member, 'tools/list', {});
    expect(offered).toContain('any in a list: Active. Many');
    expect(await call(kinds, 'tools/list', {})).toContain(
      'No document this person may open names its owner',
    );
    expect(offered).not.toMatch(/Plan|Old|Team Lead|Ann Example/u);
    const without = await call(access(readers.member), 'tools/list', {});
    expect(without).not.toContain('this owner');
  });

  it('answers for a label no document has, rather than leave it out', async () => {
    const answer = await call(kinds, 'tools/call', browse({ owner: 'Ann' }));
    expect(answer).toContain('They name no owners.');
    expect(answer).not.toContain('aaaaaa');
  });

  it('finds an owner however an accent is written', () => {
    const map = withOwners(() => 'Rene\u0301');
    expect(
      browseFolder(access(readers.member, { map }), undefined, undefined, {
        owner: 'Ren\u00e9',
      })?.count,
    ).toBeGreaterThan(0);
  });

  it('says how many values it leaves out of a long list', async () => {
    const many: Row[] = Array.from({ length: 45 }, (_, n) => [
      `${n}`.padStart(6, 'a'),
      `Page ${n}`,
      [],
      'members',
      null,
    ]);
    const map = withOwners((n) => `Owner ${n}`, catalogMap(many));
    expect(
      await call(
        access(readers.member, { map }),
        'tools/call',
        browse({ owner: 'Nobody' }),
      ),
    ).toContain('; and 5 more');
  });

  it('publishes a schema with every field an answer has', async () => {
    const message = (text: string) =>
      JSON.parse(text.replace(/^[\s\S]*?data: /u, '')) as {
        result: {
          tools: { name: string; outputSchema: Schema }[];
          structuredContent: Record<string, object[]>;
        };
      };
    type Schema = { properties: Record<string, { items: Schema }> };
    const { tools } = message(await call(team, 'tools/list', {})).result;
    for (const [name, list, args] of [
      ['browse', 'documents', { folder: 'Team' }],
      ['search', 'results', { query: 'x' }],
      ['recent', 'results', {}],
    ] as const) {
      const answer = message(
        await call(team, 'tools/call', { name, arguments: args }),
      ).result.structuredContent[list];
      const schema = tools.find((tool) => tool.name === name)?.outputSchema;
      const known = Object.keys(
        schema?.properties[list]?.items.properties ?? {},
      );
      const given = new Set(answer?.flatMap((entry) => Object.keys(entry)));
      expect(given, name).toContain('status');
      expect(known, name).toEqual(expect.arrayContaining([...given]));
    }
  });

  it('says which values there are when none matches, and records the narrowing', async () => {
    const calls: McpCall[] = [];
    const answer = await call(
      member,
      'tools/call',
      browse({ owner: 'Ann', type: ['Plan'] }),
      (recorded) => void calls.push(recorded),
    );
    expect(answer).toContain('Their types: Guide. Their owners: Ann Example.');
    expect(answer).not.toContain('Team Lead');
    expect(calls).toMatchObject([{ tool: 'browse', narrowed: true }]);
  });
});

describe('recent', () => {
  it('lists what the reader may open, newest first, though others are newer', () => {
    expect(ids(recentDocuments(access(readers.member)))).toEqual([
      'aaaaaa',
      'eeeeee',
      'dddddd',
    ]);
    expect(ids(recentDocuments(access(readers.team)))).toEqual([
      'ffffff',
      'bbbbbb',
      'aaaaaa',
      'eeeeee',
      'dddddd',
    ]);
  });

  it('keeps to a date, a folder and a count', () => {
    const member = access(readers.member);
    expect(
      ids(recentDocuments(member, { changedSince: '2026-09-10' })),
    ).toEqual(['aaaaaa', 'eeeeee']);
    expect(
      ids(recentDocuments(member, { changedSince: '2026-09-15T12:00' })),
    ).toEqual(['aaaaaa', 'eeeeee']);
    expect(ids(recentDocuments(member, { folder: 'tools' }))).toEqual([
      'eeeeee',
      'dddddd',
    ]);
    expect(ids(recentDocuments(member, {}, 1))).toEqual(['aaaaaa']);
    expect(ids(recentDocuments(member, { format: 'sheet' }))).toEqual([
      'eeeeee',
    ]);
    // An undated video is not recent; the team's is, and the PDF is theirs.
    expect(
      ids(recentDocuments(access(readers.team), { format: 'video' })),
    ).toEqual(['ffffff']);
    expect(recentDocuments(member, { format: 'pdf' })).toEqual([]);
    expect(recentDocuments(member)[0]?.format).toBe('doc');
    expect(recentDocuments(member, {}, 0)).toHaveLength(1);
    expect(
      recentDocuments(access(readers.team), {}, 999).length,
    ).toBeLessThanOrEqual(agentSettings.recent.results);
  });

  it('gives the time in UTC, whatever offset Drive wrote it with', () => {
    const map = catalogMap([
      ['aaaaaa', 'Late', [], 'members', '2026-10-01T01:30:00+02:00'],
    ]);
    const member = access(readers.member, { map });
    expect(recentDocuments(member)[0]?.modified).toBe('2026-09-30T23:30Z');
    expect(browseFolder(member)?.documents[0]?.modified).toBe('2026-09-30');
  });

  it('lists as many as the project sets, unless asked, and no more than it allows', () => {
    const map = withSettings(MAP, {
      recent: { defaultResults: 1, results: 2 },
    });
    const team = access(readers.team, { map });
    expect(ids(recentDocuments(team))).toEqual(['ffffff']);
    expect(ids(recentDocuments(team, {}, 999))).toEqual(['ffffff', 'bbbbbb']);
  });

  it.each([
    'yesterday',
    '2026-13-45',
    '04/10/2026',
    '',
    '2026-02-30',
    '2026-04-31',
    '2026-09-15T24:00',
    '2026-09-15T12:60Z',
  ])(
    'refuses %j as a date, in words the assistant can act on',
    (changedSince) => {
      expect(() =>
        recentDocuments(access(readers.member), { changedSince }),
      ).toThrow(NarrowingError);
    },
  );
});

describe('a narrowed search', () => {
  it('asks the index only for what the reader may open there, and keeps only it', async () => {
    const index = everything(DOCUMENTS);
    const results = await searchDocuments(
      access(readers.member, { index }),
      'x',
      { folder: 'Tools' },
    );
    expect(ids(results).sort()).toEqual(['dddddd', 'eeeeee', 'gggggg']);
    expect(index.queries[0]?.restriction).toEqual({
      in: ['dddddd', 'eeeeee', 'gggggg'],
    });
  });

  it('keeps to one format, and asks the index only for those documents', async () => {
    const index = everything(DOCUMENTS);
    const member = await searchDocuments(
      access(readers.member, { index }),
      'x',
      { format: 'video' },
    );
    expect(ids(member)).toEqual(['gggggg']);
    expect(member[0]?.format).toBe('video');
    expect(index.queries[0]?.restriction).toEqual({ in: ['gggggg'] });
    expect(
      ids(
        await searchDocuments(access(readers.team), 'x', { format: 'video' }),
      ).sort(),
    ).toEqual(['ffffff', 'gggggg']);
    // The team's PDF is not asked for on a member's behalf.
    const none = everything(DOCUMENTS);
    expect(
      await searchDocuments(access(readers.member, { index: none }), 'x', {
        format: 'pdf',
      }),
    ).toEqual([]);
    expect(none.queries).toEqual([]);
  });

  it('keeps to documents changed since a date', async () => {
    const results = await searchDocuments(access(readers.member), 'x', {
      changedSince: '2026-09-10',
    });
    expect(ids(results).sort()).toEqual(['aaaaaa', 'eeeeee']);
  });

  it('finds nothing, without asking, under a folder the reader may open nothing in', async () => {
    const index = everything(DOCUMENTS);
    expect(
      await searchDocuments(access(readers.member, { index }), 'x', {
        folder: 'Team',
      }),
    ).toEqual([]);
    expect(index.queries).toEqual([]);
  });

  it('never finds more than a plain search shows the same reader', async () => {
    for (const reader of [readers.member, readers.team, readers.admin]) {
      const plain = ids(await searchDocuments(access(reader), 'x'));
      for (const folder of ['Tools', 'Team', 'Unruled', 'Tools / Hidden']) {
        const narrowed = ids(
          await searchDocuments(access(reader), 'x', { folder }),
        );
        expect(narrowed.every((id) => plain.includes(id))).toBe(true);
      }
      for (const format of AGENT_DOCUMENT_FORMATS) {
        const narrowed = ids(
          await searchDocuments(access(reader), 'x', { format }),
        );
        expect(narrowed.every((id) => plain.includes(id))).toBe(true);
      }
    }
  });

  it('excludes the rest when they are fewer, and else asks in parts at once', async () => {
    const corpus = (inside: number, outside: number) =>
      Array.from(
        { length: inside + outside },
        (_, n): [string, string, string[], string, string | null] => [
          `${n}`.padStart(6, 'a'),
          `Page ${n}`,
          n < inside ? ['In'] : ['Out'],
          'members',
          null,
        ],
      );
    const fewOut = corpus(FILTER_VALUES + 10, 3);
    const index = everything(fewOut);
    await searchDocuments(
      access(readers.member, { map: catalogMap(fewOut), index }),
      'x',
      { folder: 'In' },
    );
    expect(index.queries[0]?.restriction).toEqual({
      notIn: [0, 1, 2].map((n) => `${FILTER_VALUES + 10 + n}`.padStart(6, 'a')),
    });

    const neither = corpus(FILTER_VALUES + 1, FILTER_VALUES + 1);
    const wide = everything(neither);
    const results = await searchDocuments(
      access(readers.member, { map: catalogMap(neither), index: wide }),
      'x',
      { folder: 'In' },
    );
    const asked = wide.queries.map(({ restriction }) =>
      restriction && 'in' in restriction ? restriction.in : [],
    );
    expect(asked.map((ids) => ids.length)).toEqual([FILTER_VALUES, 1]);
    expect(new Set(asked.flat()).size).toBe(FILTER_VALUES + 1);
    // The Worker still keeps only the folder's documents.
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result.path[0] === 'In')).toBe(true);

    // Past the parts one search is worth, the index is asked for everything.
    const vast = corpus(SEARCH_PARTS * FILTER_VALUES + 1, FILTER_VALUES + 1);
    const everyone = everything(vast);
    await searchDocuments(
      access(readers.member, { map: catalogMap(vast), index: everyone }),
      'x',
      { folder: 'In' },
    );
    expect(everyone.queries.map(({ restriction }) => restriction)).toEqual([
      undefined,
    ]);
  });

  it('puts the answers of every part together, asked all at once', async () => {
    const corpus = Array.from(
      { length: 2 * (FILTER_VALUES + 1) },
      (_, n): Row => [
        `${n}`.padStart(6, 'a'),
        `Page ${n}`,
        n <= FILTER_VALUES ? ['In'] : ['Out'],
        'members',
        null,
      ],
    );
    const parts: (readonly string[])[] = [];
    let answer: () => void = () => undefined;
    const allAsked = new Promise<void>((resolve) => (answer = resolve));
    const index = {
      search: async (
        ...[, , , restriction]: Parameters<FixedIndex['search']>
      ): Promise<IndexedChunk[]> => {
        const part = restriction && 'in' in restriction ? restriction.in : [];
        parts.push(part);
        if (parts.length === 2) {
          answer();
        }
        // Never settles for parts asked one after another.
        await allAsked;
        return part.slice(0, 2).map((id, n) => ({
          key: `docs/${id}.md`,
          text: `A passage of ${id}.`,
          class: 'members',
          score: part.length === 1 ? 0.9 : 0.5 - n / 10,
        }));
      },
    };
    const results = await searchDocuments(
      access(readers.member, {
        map: catalogMap(corpus),
        index: index as unknown as FixedIndex,
      }),
      'x',
      { folder: 'In' },
    );
    // The second part is the one document past forty, and the best match.
    expect(parts.map((part) => part.length)).toEqual([FILTER_VALUES, 1]);
    expect(ids(results)).toEqual([parts[1]?.[0], parts[0]?.[0], parts[0]?.[1]]);
  });

  it('refuses a date it cannot read before asking the index', async () => {
    const index = everything(DOCUMENTS);
    await expect(
      searchDocuments(access(readers.member, { index }), 'x', {
        changedSince: 'last week',
      }),
    ).rejects.toThrow(NarrowingError);
    expect(index.queries).toEqual([]);
  });
});
