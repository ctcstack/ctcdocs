import assert from 'node:assert/strict';
import test from 'node:test';

import { MCP_DEFAULTS } from '@ctcstack/ctcdocs-core';

import {
  answerShown,
  BM25_REFERENCE,
  bm25Rows,
  chosenVariants,
  evaluate,
  EvaluationError,
  metrics,
  pairedWithBuilt,
  passagesOf,
  scored,
  seededAccess,
  sectionShownIn,
  summarize,
  VARIANTS,
} from './eval-search.mjs';
import { sectionsOf } from './eval-sections.mjs';

/* A synthetic project: two documents members read, one only admins read. */
const map = {
  site: {
    environments: {
      production: { origin: 'https://docs.example.com' },
    },
  },
  admins: ['admins@example.com'],
  classes: {
    members: { id: 'members', readers: '*' },
    admins: { id: 'admins', readers: [] },
  },
  files: {
    '/a/index.md': 'members',
    '/b/index.md': 'members',
    '/c/index.md': 'admins',
  },
  agents: {
    search: MCP_DEFAULTS.search,
    fetchCharacters: MCP_DEFAULTS.fetchCharacters,
    browseCharacters: MCP_DEFAULTS.browseCharacters,
    recent: MCP_DEFAULTS.recent,
    documents: ['a', 'b', 'c'].map((letter) => ({
      id: letter.repeat(6),
      title: `Document ${letter}`,
      markdown: `/${letter}/index.md`,
      modified: null,
      path: [],
      source: null,
      hash: `h-${letter}`,
    })),
  },
};

const chunk = (id, text, cls = 'members') => ({
  key: `docs/${id}.md`,
  text,
  class: cls,
  length: text.length,
  scores: { score: 0.5, vector: 0.5, keyword: 1, reranking: 0.5 },
});

/* An index that answers every query with the same chunks, as AI Search ranks. */
const index = {
  search: async (query, scope) =>
    [
      chunk('cccccc', 'The secret plan: admins only.', 'admins'),
      chunk('bbbbbb', 'Leave is requested in the HR portal.'),
      chunk('aaaaaa', 'Holidays are listed by country.'),
    ].filter((entry) => scope.readable.includes(entry.class)),
};

const questions = [
  {
    id: 'q1',
    lang: 'en',
    kind: 'lookup',
    query: 'how to request leave',
    primary: 'bbbbbb',
    expected: ['bbbbbb', 'aaaaaa'],
    answers: ['HR  portal'],
  },
  {
    id: 'q2',
    lang: 'ru',
    kind: 'none',
    query: 'ничего',
    primary: null,
    expected: [],
  },
];

test('tells an answer shown from a document found', () => {
  const results = [
    { id: 'bbbbbb', text: 'Leave is requested\nin the HR portal.' },
  ];
  const asked = (answers) => ({
    primary: 'bbbbbb',
    expected: ['bbbbbb'],
    answers,
  });
  assert.equal(answerShown(results, asked(['hr portal'])), true);
  assert.equal(answerShown(results, asked(['payroll'])), false);
  assert.equal(answerShown([{ id: 'bbbbbb' }], asked(['hr portal'])), false);
  assert.equal(answerShown(results, asked(undefined)), null);
  // A document the question does not need, holding the words, does not count.
  assert.equal(
    answerShown(
      [{ id: 'zzzzzz', text: 'The HR portal.' }],
      asked(['hr portal']),
    ),
    false,
  );
});

test('counts the passages a search shows', () => {
  assert.deepEqual(
    passagesOf([{ text: 'One.\n\n…\n\nTwo.' }, { text: 'Three.' }, {}]),
    { count: 3, characters: 14 },
  );
});

test('scores a search by the rank of its answer and what it recalls', () => {
  const row = scored(questions[0], [
    { id: 'aaaaaa', text: 'Holidays.' },
    { id: 'bbbbbb', text: 'The HR portal.' },
  ]);
  assert.equal(row.rank, 2);
  assert.equal(row.recall, 1);
  assert.equal(row.recallListed, 1);
  assert.equal(row.withText, 2);
  assert.equal(row.answerShown, true);
  assert.equal(scored(questions[1], []).rank, null);
});

test('measures the Worker’s own search, as a member and as an admin', async () => {
  const runs = await evaluate({
    map,
    questions,
    index,
    origin: 'https://docs.example.com',
  });
  assert.equal(runs.length, VARIANTS.length * 2 + 2);
  const member = runs.find(
    (row) =>
      row.variant === 'built' && row.view === 'member' && row.id === 'q1',
  );
  // The admins' document is never shown to a member.
  assert.deepEqual(member.documents, ['bbbbbb', 'aaaaaa']);
  assert.equal(member.rank, 1);
  assert.equal(member.answerShown, true);
  const admin = runs.find((row) => row.view === 'admin' && row.id === 'q1');
  assert.deepEqual(admin.documents, ['cccccc', 'bbbbbb', 'aaaaaa']);
  // A variant changes the settings the Worker searches with.
  const five = runs.find(
    (row) => row.variant === 'results-5' && row.id === 'q1',
  );
  assert.equal(five.rank, 1);

  const summary = summarize({
    runs,
    questions,
    map,
    instance: { name: 'example' },
    platform: '0.0.0',
  });
  assert.equal(summary.variants.built.all.mrr, 1);
  assert.equal(summary.variants.built.all.answersShown, 1);
  assert.equal(summary.variants['built, admin view'].all.questions, 1);
  assert.deepEqual(Object.keys(summary.variants.built).sort(), [
    'all',
    'change',
    'en',
    'ru',
  ]);
});

test('asks as a reader Drive opens every document to, where Drive decides', async () => {
  const ids = ['aaaaaa', 'bbbbbb'];
  const driveClass = (id) => `store-${id}`;
  const scopes = [];
  const runs = await evaluate({
    map,
    questions: [questions[0]],
    // The class each chunk carries is one its document has since left.
    index: {
      search: async (query, scope) => {
        scopes.push(scope);
        return [
          chunk('bbbbbb', 'Leave is requested in the HR portal.', 'left'),
          chunk('aaaaaa', 'Holidays are listed by country.', 'left'),
        ];
      },
    },
    origin: 'https://docs.example.com',
    variants: VARIANTS.slice(0, 1),
    access: (searched) => ({
      map: {
        ...searched,
        fromDrive: true,
        classes: Object.fromEntries(
          ids.map((id) => [
            driveClass(id),
            { id: driveClass(id), readers: [`drive:${id}`] },
          ]),
        ),
      },
      catalog: {
        documents: new Map(
          ids.map((id) => [
            id,
            { id, title: id, path: [], modified: null, class: driveClass(id) },
          ]),
        ),
        indexClasses: ids.map(driveClass),
        idOf: (key) => key.slice('docs/'.length, -'.md'.length),
      },
      driveGroups: ids.map((id) => `drive:${id}`),
    }),
  });
  assert.deepEqual(
    runs.map((row) => [row.view, row.documents]),
    // An admin reads no more than the member there.
    [['member', ['bbbbbb', 'aaaaaa']]],
  );
  assert.deepEqual(scopes[0], { by: 'short_id', readable: ids, all: ids });
});

test('writes no document text into a run', async () => {
  const runs = await evaluate({
    map,
    questions,
    index,
    origin: 'https://docs.example.com',
  });
  const written = JSON.stringify(runs);
  for (const text of ['secret plan', 'HR portal', 'Holidays are listed']) {
    assert.equal(written.includes(text), false, text);
  }
  const built = runs.find(
    (row) => row.variant === 'built' && row.view === 'member',
  );
  assert.deepEqual(Object.keys(built.chunks[0]).sort(), [
    'class',
    'key',
    'keyword',
    'length',
    'reranking',
    'score',
    'vector',
  ]);
});

test('reports nothing for questions it was not asked', () => {
  assert.deepEqual(metrics([], questions).questions, 0);
});

/* The documents' text, for the section measure. */
const leaveText = [
  'Intro.',
  '',
  '## Holidays',
  '',
  'Holidays are listed by country.',
  '',
  '## Requests',
  '',
  'Leave is requested in the HR portal.',
  '',
].join('\n');
const texts = new Map([
  ['bbbbbb', { text: leaveText, sections: sectionsOf(leaveText) }],
]);
const catalogOf = (ids) => ({
  documents: new Map(ids.map((id) => [id, { id }])),
  idOf: (key) => key.slice('docs/'.length, -'.md'.length),
});

test('tells whether the first chunks show the section that answers', () => {
  const question = { ...questions[0], section: 'requests' };
  const catalog = catalogOf(['aaaaaa', 'bbbbbb']);
  const holidays = chunk('bbbbbb', 'Holidays are listed by country.');
  const requests = chunk('bbbbbb', 'Leave is requested in the HR portal.');
  assert.deepEqual(
    sectionShownIn(question, [holidays, requests], catalog, texts),
    { shown: true, located: { found: 2, missed: 0 } },
  );
  // Only the first five chunks of listed documents count.
  const others = Array.from({ length: 5 }, () => chunk('aaaaaa', 'Other.'));
  assert.equal(
    sectionShownIn(question, [...others, requests], catalog, texts).shown,
    false,
  );
  // A document the catalog does not list takes no place among the five.
  const unlisted = Array.from({ length: 5 }, () => chunk('zzzzzz', 'Gone.'));
  assert.equal(
    sectionShownIn(question, [...unlisted, requests], catalog, texts).shown,
    true,
  );
  // A chunk whose place is not found does not show its section.
  assert.deepEqual(
    sectionShownIn(
      question,
      [chunk('bbbbbb', 'Rewritten by the index.')],
      catalog,
      texts,
    ),
    { shown: false, located: { found: 0, missed: 1 } },
  );
  // No section named, or no text at hand: not measured.
  assert.equal(
    sectionShownIn(questions[0], [requests], catalog, texts).shown,
    null,
  );
  assert.equal(
    sectionShownIn(question, [requests], catalog, undefined).shown,
    null,
  );
});

test('compares a variant with the built settings by median rank', () => {
  const asked = [
    { id: 'q1', primary: 'a', expected: ['a'] },
    { id: 'q2', primary: 'b', expected: ['b'] },
    { id: 'q3', primary: 'c', expected: ['c'] },
    { id: 'q4', primary: null, expected: [] },
  ];
  const rows = (ranks) =>
    ranks.flatMap(([id, list]) => list.map((rank) => ({ id, rank })));
  const built = rows([
    ['q1', [2, 2, 2]],
    ['q2', [1, 1, 1]],
    ['q3', [null, 3, null]],
  ]);
  const variant = rows([
    ['q1', [1, 1, 5]],
    ['q2', [2, 2, 1]],
    ['q3', [null, null, 3]],
  ]);
  assert.deepEqual(pairedWithBuilt(variant, built, asked), {
    better: ['q1'],
    worse: ['q2'],
  });
});

test('runs the variants it is asked for, the built settings always', () => {
  assert.deepEqual(chosenVariants(undefined), VARIANTS);
  assert.deepEqual(
    chosenVariants('keyword-only, fusion-max').map((variant) => variant.name),
    ['built', 'keyword-only', 'fusion-max'],
  );
  assert.throws(() => chosenVariants('nope'), EvaluationError);
});

test('leaves out a variant that would search as the built settings do', () => {
  const on = { reranking: { enabled: true, threshold: 0 } };
  const off = { reranking: { enabled: false, threshold: 0 } };
  const namesFor = (built) =>
    chosenVariants('no-reranking,reranking-on', built).map(
      (variant) => variant.name,
    );
  assert.deepEqual(namesFor(on), ['built', 'no-reranking']);
  assert.deepEqual(namesFor(off), ['built', 'reranking-on']);
  assert.ok(
    chosenVariants(undefined, off).every(
      (variant) => variant.name !== 'no-reranking',
    ),
  );
});

test('asks AI Search with the retrieval a variant sets', async () => {
  const seen = [];
  const recording = {
    search: async (query, classes, settings) => {
      seen.push(settings);
      return index.search(query, classes);
    },
  };
  await evaluate({
    map,
    questions: [questions[0]],
    index: recording,
    origin: 'https://docs.example.com',
    variants: chosenVariants('keyword-only-no-reranking'),
  });
  const variant = seen.find((settings) => settings.retrievalType);
  assert.equal(variant.retrievalType, 'keyword');
  assert.equal(variant.reranking.enabled, false);
});

test('repeats the runs and records the spread and the questions that moved', async () => {
  let reversed = false;
  // An index whose answer to q1 changes on the second run.
  const shifting = {
    search: async (query, classes) => {
      const found = await index.search(query, classes);
      return reversed && query.includes('leave') ? [...found].reverse() : found;
    },
  };
  const variants = chosenVariants('no-reranking');
  const runs = [];
  for (const run of [1, 2]) {
    reversed = run === 2;
    runs.push(
      ...(await evaluate({
        map,
        questions,
        index: shifting,
        origin: 'https://docs.example.com',
        variants,
        run,
      })),
    );
  }
  // The admin's view is measured once.
  assert.equal(runs.filter((row) => row.view === 'admin').length, 2);
  const summary = summarize({
    runs,
    questions,
    map,
    instance: { name: 'example' },
    platform: '0.0.0',
    documents: 3,
  });
  assert.equal(summary.runs, 2);
  assert.deepEqual(summary.unstable, ['q1']);
  assert.deepEqual(summary.variants.built.spread.mrr, [0.5, 1]);
  assert.ok(summary.variants['no-reranking'].paired);
  assert.equal(summary.variants.built.paired, undefined);
});

test('ranks the readable documents’ sections by BM25 as a reference', () => {
  const holidaysText = '## Holidays\n\nHolidays are listed by country.\n';
  const all = new Map([
    ...texts,
    ['aaaaaa', { text: holidaysText, sections: sectionsOf(holidaysText) }],
  ]);
  const [row] = bm25Rows({
    questions: [{ ...questions[0], section: 'requests' }],
    texts: all,
    documents: [{ id: 'aaaaaa' }, { id: 'bbbbbb' }],
    settings: { results: 10, passagesPerResult: 3, passageCharacters: 1000 },
  });
  assert.equal(row.variant, BM25_REFERENCE);
  assert.deepEqual(row.documents, ['bbbbbb']);
  assert.equal(row.rank, 1);
  assert.equal(row.sectionShown, true);
  assert.equal(row.answerShown, true);
});

test('reads a bucket seeded without a map as its objects describe it', async () => {
  const objects = {
    'md/abc123.md': {
      text: 'Text of abc.',
      metadata: { class: 'support', title: 'About', hash: 'h1' },
    },
    'md/def456.md': {
      text: 'Stale text.',
      metadata: { class: 'support', title: 'Old', hash: 'h2' },
    },
    'md/no-class.md': { text: '', metadata: {} },
  };
  const content = {
    listed: async () =>
      new Map(Object.entries(objects).map(([key, o]) => [key, o.metadata])),
    read: async (key) =>
      objects[key] && {
        body: new Response(objects[key].text).body,
        metadata:
          key === 'md/def456.md' ? { hash: 'newer' } : objects[key].metadata,
      },
  };
  const { access } = await seededAccess(content);
  const decided = access(map);
  assert.deepEqual([...decided.catalog.documents.keys()], ['abc123', 'def456']);
  assert.deepEqual(decided.catalog.indexClasses, ['support']);
  assert.equal(decided.catalog.idOf('md/abc123.md'), 'abc123');
  assert.deepEqual(decided.map.classes.support, {
    id: 'support',
    readers: '*',
  });
  const [abc, def] = decided.catalog.documents.values();
  assert.equal(await decided.catalog.text(abc), 'Text of abc.');
  // An object whose hash moved since the listing is not read.
  assert.equal(await decided.catalog.text(def), undefined);
  await assert.rejects(
    seededAccess({
      listed: async () => new Map(),
      read: async () => undefined,
    }),
    EvaluationError,
  );
});
