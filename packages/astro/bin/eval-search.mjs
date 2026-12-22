/**
 * Measures the MCP server's search against a project's own questions, and
 * writes what it found to `evaluation/results/<date>-<label>/` in the
 * project, so that each run stays in its history (ADR-042, ADR-044).
 *
 * It calls the project's AI Search instance through the Worker's own search,
 * `searchDocuments`, with the settings and classes of the last build's access
 * map, so it measures exactly what an assistant is shown: which documents, in
 * which order, and which passages of them. Each variant changes one setting
 * from what is built. AI Search's cache is turned off for every request.
 *
 *   pnpm build
 *   ctcdocs-eval-search --label <what-changed> [--instance <name>]
 *                       [--runs <n>] [--variants <name,name>]
 *   ctcdocs-eval-search --propose-sections
 *
 * A Git project's documents are the build's; a store project's are those
 * of the map its publisher last wrote to the content bucket (ADR-053), read
 * and checked by its hash as the site Worker reads it.
 *
 * The questions are the project's, in `evaluation/search-questions.json`:
 *
 *   { "questions": [{ "id", "lang", "kind", "query",
 *                     "primary": "<short ID>" | null,
 *                     "expected": ["<short ID>", ...],
 *                     "answers": ["<words the answer holds>", ...],
 *                     "section": "<anchor>" }] }
 *
 * `answers` is optional: words a passage holds when it shows the answer, so a
 * run can tell a document found from an answer shown. `section` is
 * optional too: the anchor of the primary document's section that answers
 * (`""` for the text before its first second-level heading), so a run can
 * tell whether the first five chunks show that section (ADR-058).
 * `--propose-sections` prints, for each question without one, the section
 * that holds its answer words, for a person to check and copy in.
 *
 * `--runs` repeats every search, to show whether AI Search answers a query
 * alike every time; each variant is then compared with the built settings
 * question by question, by its median rank. A store project's run also
 * ranks the sections of every document a member may read by plain BM25,
 * offline, as a reference for the index.
 *
 * Needs CLOUDFLARE_API_TOKEN with AI Search Read and Run, and in a store
 * project Workers R2 Storage Read, from the
 * environment or the project's `.env`; CLOUDFLARE_ACCOUNT_ID is read from
 * there too, or from the token. Nothing of a document's text is written: per
 * chunk, its document, its scores and its length; per search, whether an
 * answer and the answering section were shown.
 */
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

import { findProjectRoot, PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';
import { parseAccessConfiguration } from '@ctcstack/ctcdocs-core/access-configuration';
import { driveReader, shortIdOfMdKey } from '@ctcstack/ctcdocs-sync/store';

import {
  gitCatalog,
  searchDocuments,
} from '../dist-node/worker/agents/documents.js';
import { searchFilter } from '../dist-node/worker/agents/search-filter.js';
import { mayRead } from '../dist-node/worker/decide.js';
import { storeCatalog } from '../dist-node/worker/store/agents.js';
import { storeState } from '../dist-node/worker/store/state.js';
import {
  bm25,
  chunkSpan,
  proposedSection,
  sectionsOf,
  sectionsSpanned,
} from './eval-sections.mjs';

const API = 'https://api.cloudflare.com/client/v4';
const QUESTIONS = 'evaluation/search-questions.json';
const RESULTS = 'evaluation/results';
const PARALLEL = 4;
/** Objects one page of an R2 listing holds. */
const LIST_PAGE = 1000;
/** Chunks, in the index's order, in which the answering section must show. */
const SECTION_DEPTH = 5;
/** The offline BM25 reference's name among the variants. */
export const BM25_REFERENCE = 'bm25-sections (offline)';
/** Between two passages of one result, as the Worker joins them. */
const PASSAGE_SEPARATOR = '\n\n…\n\n';

export class EvaluationError extends Error {
  name = 'EvaluationError';
}

/** Each variant changes one search setting from what is built. */
export const VARIANTS = [
  { name: 'built', change: () => ({}) },
  {
    name: 'no-reranking',
    change: (s) => ({ reranking: { ...s.reranking, enabled: false } }),
  },
  // For a project that turned reranking off: what turning it on would do.
  {
    name: 'reranking-on',
    change: (s) => ({ reranking: { ...s.reranking, enabled: true } }),
  },
  {
    name: 'other-keyword-match',
    change: (s) => ({ keywordMatch: s.keywordMatch === 'or' ? 'and' : 'or' }),
  },
  {
    name: 'other-context-chunks',
    change: (s) => ({ contextChunks: s.contextChunks === 0 ? 1 : 0 }),
  },
  {
    name: 'reranking-threshold-0.005',
    change: (s) => ({ reranking: { ...s.reranking, threshold: 0.005 } }),
  },
  {
    name: 'reranking-threshold-0.01',
    change: (s) => ({ reranking: { ...s.reranking, threshold: 0.01 } }),
  },
  {
    name: 'results-5',
    change: (s) => ({ results: Math.min(5, s.chunks) }),
  },
  {
    name: 'results-15',
    change: (s) => ({ results: Math.min(15, s.chunks) }),
  },
  // How AI Search retrieves, set in the request alone (ADR-058): no
  // setting of the project's, so only the measurement's index sends them.
  { name: 'keyword-only', change: () => ({ retrievalType: 'keyword' }) },
  { name: 'vector-only', change: () => ({ retrievalType: 'vector' }) },
  { name: 'fusion-max', change: () => ({ fusion: 'max' }) },
  {
    name: 'keyword-only-no-reranking',
    change: (s) => ({
      retrievalType: 'keyword',
      reranking: { ...s.reranking, enabled: false },
    }),
  },
];

/**
 * The variants `--variants` names, or all, `built` always first. Given the
 * built settings, a variant that would search with exactly those settings,
 * as `no-reranking` does where reranking is off, is left out: it would only
 * repeat `built`.
 */
export function chosenVariants(names, built) {
  const wanted = names
    ? new Set(names.split(',').map((name) => name.trim()))
    : undefined;
  const unknown = [...(wanted ?? [])].filter(
    (name) => !VARIANTS.some((variant) => variant.name === name),
  );
  if (unknown.length > 0) {
    throw new EvaluationError(`Unknown variants: ${unknown.join(', ')}.`);
  }
  const same = (variant) =>
    built !== undefined &&
    JSON.stringify({ ...built, ...variant.change(built) }) ===
      JSON.stringify(built);
  return VARIANTS.filter(
    (variant) =>
      variant.name === 'built' ||
      ((wanted === undefined || wanted.has(variant.name)) && !same(variant)),
  );
}

/** Text compared without case, and with every run of spaces as one. */
const normalized = (text) =>
  text.toLocaleLowerCase('en').replace(/\s+/gu, ' ').trim();

/**
 * Whether the passages of the documents a question needs show its answer:
 * whether any of them holds any of the answer's words. Another document that
 * happens to hold them does not count. `null` when the question names none.
 */
export function answerShown(results, question) {
  if (!question.answers?.length) {
    return null;
  }
  const needed = new Set([question.primary, ...question.expected]);
  const wanted = question.answers.map(normalized);
  return results.some((result) => {
    if (!needed.has(result.id)) {
      return false;
    }
    const text = normalized(result.text ?? '');
    return wanted.some((answer) => text.includes(answer));
  });
}

/** The passages a result shows, and their characters. */
export function passagesOf(results) {
  let count = 0;
  let characters = 0;
  for (const result of results) {
    if (!result.text) {
      continue;
    }
    const passages = result.text.split(PASSAGE_SEPARATOR);
    count += passages.length;
    characters += passages.reduce((sum, passage) => sum + passage.length, 0);
  }
  return { count, characters };
}

/** One question's search under one variant, as an assistant is shown it. */
export function scored(question, results, section = null) {
  const ids = results.map((result) => result.id);
  const rank = question.primary ? ids.indexOf(question.primary) + 1 : 0;
  const recallOf = (listed) =>
    question.expected.length
      ? question.expected.filter((id) => listed.includes(id)).length /
        question.expected.length
      : null;
  return {
    rank: rank || null,
    recall: recallOf(ids.slice(0, 10)),
    recallListed: recallOf(ids),
    withText: results.filter((result) => result.text).length,
    answerShown: answerShown(results, question),
    sectionShown: section,
    documents: ids,
    passages: passagesOf(results),
  };
}

/**
 * Whether the first chunks the index returned, among documents the catalog
 * lists, show the section that answers a question: whether one of the
 * primary document's spans it. `null` when the question names no section or
 * the document's text is not at hand; `located` counts the primary
 * document's chunks whose place in its text was found and not found.
 */
export function sectionShownIn(question, chunks, catalog, texts) {
  const located = { found: 0, missed: 0 };
  const document =
    question.primary && question.section !== undefined
      ? texts?.get(question.primary)
      : undefined;
  if (!document) {
    return { shown: null, located };
  }
  const listed = chunks.filter((chunk) =>
    catalog.documents.has(catalog.idOf(chunk.key) ?? ''),
  );
  let shown = false;
  for (const chunk of listed.slice(0, SECTION_DEPTH)) {
    if (catalog.idOf(chunk.key) !== question.primary) {
      continue;
    }
    const span = chunkSpan(document.text, chunk.text);
    if (!span) {
      located.missed += 1;
      continue;
    }
    located.found += 1;
    if (sectionsSpanned(document.sections, span).includes(question.section)) {
      shown = true;
    }
  }
  return { shown, located };
}

const mean = (values) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
const fixed = (value, digits = 3) =>
  value === null ? null : Number(value.toFixed(digits));

/** What a set of runs found, over the questions they asked. */
export function metrics(rows, questions) {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const asked = rows.filter((row) => byId.get(row.id)?.primary);
  const ranks = asked.map((row) => row.rank);
  const answered = rows.filter((row) => row.answerShown !== null);
  return {
    questions: asked.length,
    first: ranks.filter((rank) => rank === 1).length,
    top3: ranks.filter((rank) => rank && rank <= 3).length,
    top10: ranks.filter(Boolean).length,
    mrr: fixed(mean(ranks.map((rank) => (rank ? 1 / rank : 0)))),
    recallAt10: fixed(mean(asked.map((row) => row.recall))),
    recallListed: fixed(mean(asked.map((row) => row.recallListed))),
    answersShown: answered.filter((row) => row.answerShown).length,
    answersAsked: answered.length,
    sectionsShown: rows.filter((row) => row.sectionShown === true).length,
    sectionsAsked: rows.filter((row) => typeof row.sectionShown === 'boolean')
      .length,
    documentsPerSearch: fixed(mean(rows.map((row) => row.documents.length)), 1),
    withTextPerSearch: fixed(mean(rows.map((row) => row.withText)), 1),
    passagesPerSearch: fixed(mean(rows.map((row) => row.passages.count)), 1),
    passageCharactersPerSearch: Math.round(
      mean(rows.map((row) => row.passages.characters)) ?? 0,
    ),
  };
}

/** The map with one variant's search settings. */
function withSearch(map, search) {
  return { ...map, agents: { ...map.agents, search } };
}

/** A Git build's map and catalog, for a map with one variant's settings. */
const gitAccess = (searched) => ({
  map: searched,
  // A search reads no document's text, so the bucket is never asked.
  catalog: gitCatalog(searched, NO_STORE),
});

/** A measured reader, with the documents Drive opens to them (ADR-059). */
const readerWith = (groups, decided) => ({
  kind: 'person',
  sub: 'measured',
  groups: [...groups, ...(decided.driveGroups ?? [])],
});

/**
 * Runs every question under every variant as a member, and under the built
 * settings as an admin too, through the Worker's search. Where Drive decides
 * who reads, the member is a reader Drive opens every document to, and an
 * admin would read no more. `index` is asked as the Worker asks AI Search.
 * `access` gives the map the Worker decides by and its catalog, a Git build's
 * unless a store's is given; `texts` holds the text and sections of
 * documents, by short ID, for the section measure.
 */
export async function evaluate({
  map,
  questions,
  index,
  origin,
  access = gitAccess,
  texts,
  variants = VARIANTS,
  run = 1,
}) {
  const built = map.agents.search;
  const groups = { member: [], admin: [map.admins[0]] };
  const jobs = [
    ...variants.flatMap((variant) =>
      questions.map((question) => ({ variant, view: 'member', question })),
    ),
    // The admin's view once: it answers whether an access rule hides answers.
    ...(map.admins[0] && run === 1 && access(map).map.fromDrive !== true
      ? questions.map((question) => ({
          variant: variants[0],
          view: 'admin',
          question,
        }))
      : []),
  ];
  const runs = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < jobs.length) {
        const at = next++;
        const { variant, view, question } = jobs[at];
        const search = { ...built, ...variant.change(built) };
        const chunks = [];
        const decided = access(withSearch(map, search));
        const searching = {
          ...decided,
          reader: readerWith(groups[view], decided),
          stale: false,
          origin,
          index: {
            search: async (...args) => {
              const found = await index.search(...args);
              chunks.push(...found);
              return found;
            },
            sync: () => Promise.resolve(),
          },
        };
        const results = await searchDocuments(searching, question.query);
        const section = sectionShownIn(
          question,
          chunks,
          decided.catalog,
          texts,
        );
        runs[at] = {
          variant: variant.name,
          view,
          run,
          id: question.id,
          ...scored(question, results, section.shown),
          sectionLocated: section.located,
          // Every chunk of what is built, for thresholds simulated later.
          ...(variant.name === 'built' && view === 'member'
            ? {
                chunks: chunks.map(({ key, class: cls, scores, length }) => ({
                  key,
                  class: cls,
                  ...scores,
                  length,
                })),
              }
            : {}),
        };
      }
    }),
  );
  return runs;
}

/**
 * The offline reference: every section of every document a member may read
 * ranked by plain BM25, its documents in the order of their best section,
 * as many as the built settings list, each shown with its best sections.
 */
export function bm25Rows({ questions, texts, documents, settings }) {
  const entries = documents.flatMap((document) => {
    const found = texts.get(document.id);
    return found
      ? found.sections.map((section) => ({
          id: document.id,
          anchor: section.anchor,
          text: found.text.slice(section.start, section.end),
        }))
      : [];
  });
  const index = bm25(entries);
  return questions.map((question) => {
    const hits = index.search(question.query);
    const byDocument = new Map();
    for (const hit of hits) {
      byDocument.set(hit.id, [...(byDocument.get(hit.id) ?? []), hit.text]);
    }
    const listed = [...byDocument].slice(0, settings.results);
    // Whole passages, breadth first, within the budget, as the Worker shows them.
    const shown = listed.map(() => []);
    let left = settings.passageCharacters;
    for (let round = 0; round < settings.passagesPerResult; round += 1) {
      listed.forEach(([, passages], at) => {
        const passage = passages[round];
        if (passage !== undefined && passage.length <= left) {
          shown[at].push(passage);
          left -= passage.length;
        }
      });
    }
    const results = listed.map(([id], at) => ({
      id,
      text: shown[at].join(PASSAGE_SEPARATOR),
    }));
    const sectionShown =
      question.primary && question.section !== undefined
        ? hits
            .slice(0, SECTION_DEPTH)
            .some(
              (hit) =>
                hit.id === question.primary && hit.anchor === question.section,
            )
        : null;
    return {
      variant: BM25_REFERENCE,
      view: 'member',
      run: 1,
      id: question.id,
      ...scored(question, results, sectionShown),
    };
  });
}

/** A bucket for a catalog whose text is never read. */
const NO_STORE = {
  get: () => Promise.resolve(null),
  put: () => Promise.reject(new Error('The evaluation writes nothing.')),
  list: () => Promise.resolve({ objects: [], truncated: false }),
  delete: () => Promise.reject(new Error('The evaluation deletes nothing.')),
};

/** An AI Search instance asked over its REST API as the Worker asks it. */
function restIndex({ api, instancePath }) {
  const round = (value) =>
    typeof value === 'number' ? Math.round(value * 10_000) / 10_000 : null;
  return {
    search: async (query, scope, settings, restriction) => {
      const filters = searchFilter(scope, restriction);
      const result = await api(`${instancePath}/search`, {
        method: 'POST',
        body: JSON.stringify({
          query,
          ai_search_options: {
            cache: { enabled: false },
            retrieval: {
              ...(settings.retrievalType
                ? { retrieval_type: settings.retrievalType }
                : {}),
              ...(settings.fusion ? { fusion_method: settings.fusion } : {}),
              max_num_results: settings.chunks,
              match_threshold: settings.vectorThreshold,
              keyword_match_mode: settings.keywordMatch,
              context_expansion: settings.contextChunks,
              ...(Object.keys(filters).length > 0 ? { filters } : {}),
            },
            reranking: {
              enabled: settings.reranking.enabled,
              model: settings.reranking.model,
              match_threshold: settings.reranking.threshold,
            },
          },
        }),
      });
      return (result.chunks ?? []).map((chunk) => {
        const cls = chunk.item.metadata?.class;
        return {
          key: chunk.item.key,
          text: chunk.text ?? '',
          class: typeof cls === 'string' ? cls : undefined,
          length: (chunk.text ?? '').length,
          scores: {
            score: round(chunk.score),
            vector: round(chunk.scoring_details?.vector_score),
            keyword: round(chunk.scoring_details?.keyword_score),
            reranking: round(chunk.scoring_details?.reranking_score),
          },
        };
      });
    },
  };
}

/**
 * The content bucket, read only, over R2's REST API, in the shape the site
 * Worker reads it: enough for the store's map and the documents' text. R2's
 * REST API returns an object's custom metadata only in a listing, so the
 * `md/` objects are listed once and their metadata joined to each read.
 */
function restContent({ api, account, bucket }) {
  const base = `/accounts/${account}/r2/buckets/${bucket}/objects`;
  let listing;
  // One listing for every reader: a reader that arrives while it pages waits.
  const metadataOf = () =>
    (listing ??= (async () => {
      // A listing that failed is asked again by the next reader.
      const listed = new Map();
      let cursor;
      do {
        const page = await api(
          `${base}?prefix=md/&per_page=${LIST_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          { page: true },
        );
        const objects = page.result ?? [];
        for (const object of objects) {
          listed.set(object.key, object.custom_metadata ?? {});
        }
        cursor = page.result_info?.is_truncated
          ? page.result_info.cursor
          : undefined;
        if (!cursor && objects.length === LIST_PAGE) {
          // A full page with no way on would hide the rest of the bucket.
          throw new EvaluationError(
            'The bucket listing filled a page and gave no cursor to go on.',
          );
        }
      } while (cursor);
      return listed;
    })().catch((error) => {
      listing = undefined;
      throw error;
    }));
  return {
    /** Each `md/` object's custom metadata, by key. */
    listed: metadataOf,
    async read(key) {
      const response = await api(
        `${base}/${key.split('/').map(encodeURIComponent).join('/')}`,
        { raw: true },
      );
      if (response === undefined) {
        return undefined;
      }
      const etag = (response.headers.get('etag') ?? '').replaceAll('"', '');
      return {
        body: response.body,
        etag,
        httpEtag: `"${etag}"`,
        size: Number(response.headers.get('content-length') ?? 0),
        metadata: key.startsWith('md/')
          ? ((await metadataOf()).get(key) ?? {})
          : {},
      };
    },
  };
}

/**
 * A store project's map and catalog, from the map its publisher last wrote,
 * read and checked by its hash as the site Worker reads it, and judged by
 * the deployed configuration's `access` section.
 */
async function storeAccess({ map, content, accessSource }) {
  const access =
    accessSource === undefined
      ? undefined
      : parseAccessConfiguration(accessSource, (path, expectation) => {
          throw new EvaluationError(
            `The configuration's ${path} ${expectation}.`,
          );
        });
  const view = await storeState({
    content,
    access,
    navigation: {
      landingTitles: map.shell?.landingTitles ?? [],
      folderPages: map.shell?.folderPages ?? false,
    },
    now: () => Date.now(),
    log: () => {},
  })();
  if (view === undefined) {
    return seededAccess(content);
  }
  return {
    access: (searched) => ({
      map: {
        ...searched,
        classes: { ...searched.classes, ...view.classes },
        ...(view.fromDrive ? { fromDrive: true } : {}),
      },
      catalog: storeCatalog(view, content),
      driveGroups: [...view.driveFiles.keys()].map(driveReader),
    }),
  };
}

/**
 * The catalog of a bucket written before any publish, by a project's own
 * script in the publisher's format: each `md/` object a document, with the
 * title, class and hash its metadata carries. With no map there are no
 * access rules to apply, so every class the bucket holds counts as one a
 * member reads: the measurement asks the index, not the gate.
 */
export async function seededAccess(content) {
  const documents = new Map();
  for (const [key, metadata] of await content.listed()) {
    const id = shortIdOfMdKey(key);
    if (id === undefined || typeof metadata.class !== 'string') {
      continue;
    }
    documents.set(id, {
      id,
      title: metadata.title ?? id,
      markdown: `/${id}/index.md`,
      modified: null,
      path: [],
      source: null,
      hash: metadata.hash ?? '',
      class: metadata.class,
      indexClass: metadata.class,
    });
  }
  if (documents.size === 0) {
    throw new EvaluationError('The content bucket holds no documents.');
  }
  const indexClasses = [
    ...new Set([...documents.values()].map((document) => document.class)),
  ].sort();
  const catalog = {
    documents,
    indexClasses,
    idOf: shortIdOfMdKey,
    async text(document) {
      const object = await content.read(`md/${document.id}.md`);
      if (object === undefined || object.metadata.hash !== document.hash) {
        await object?.body?.cancel();
        return undefined;
      }
      return new Response(object.body).text();
    },
  };
  return {
    access: (searched) => ({
      map: {
        ...searched,
        classes: {
          ...searched.classes,
          ...Object.fromEntries(
            indexClasses.map((cls) => [cls, { id: cls, readers: '*' }]),
          ),
        },
      },
      catalog,
    }),
  };
}

/** Each document's text and sections, by short ID, read a few at a time. */
async function documentTexts(catalog, documents) {
  const texts = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < documents.length) {
        const document = documents[next++];
        const text = await catalog.text(document);
        if (text !== undefined) {
          texts.set(document.id, { text, sections: sectionsOf(text) });
        }
      }
    }),
  );
  return texts;
}

function cloudflareApi(token) {
  return async function api(path, init = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const { raw, page, ...request } = init;
      const response = await fetch(`${API}${path}`, {
        ...request,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      if (raw && response.status === 404) {
        return undefined;
      }
      if (response.ok) {
        if (raw) {
          return response;
        }
        const body = await response.json();
        return page ? body : body.result;
      }
      if (attempt < 3 && [429, 500, 502, 503, 504].includes(response.status)) {
        await new Promise((done) => setTimeout(done, 2000 * (attempt + 1)));
        continue;
      }
      throw new EvaluationError(
        `${init.method ?? 'GET'} ${path}: ${response.status}`,
      );
    }
  };
}

/** The project's `.env`, for values the environment does not set. */
async function loadProjectEnv(projectRoot) {
  const text = await readFile(resolve(projectRoot, '.env'), 'utf8').catch(
    () => '',
  );
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (process.env[name] === undefined) {
      process.env[name] = value;
    }
  }
}

/** The AI Search instance the project's Wrangler configuration binds. */
async function boundInstance(projectRoot) {
  const require = createRequire(resolve(projectRoot, 'package.json'));
  let wrangler;
  try {
    wrangler = await import(pathToFileURL(require.resolve('wrangler')).href);
  } catch {
    throw new EvaluationError(
      'Wrangler is not installed in the project; name the instance with --instance.',
    );
  }
  const config = wrangler.unstable_readConfig({
    config: resolve(projectRoot, 'wrangler.jsonc'),
    env: 'production',
  });
  return config.ai_search?.[0]?.instance_name;
}

const cell = (text) => String(text).replaceAll('|', '\\|');

function report({ name, questions, summary, runs, titleOf }) {
  const title = (id) => titleOf(id) ?? id;
  const built = runs.filter(
    (row) => row.variant === 'built' && row.view === 'member' && row.run === 1,
  );
  const variantNames = Object.keys(summary.variants).filter(
    (variant) => summary.variants[variant].change?.reader !== 'admin',
  );
  const range = (pair) => (pair ? `${pair[0]}–${pair[1]}` : '');
  return [
    `# Search measurement ${name}`,
    '',
    `${questions.length} questions, ${summary.documents} documents, as a ` +
      'member and, for the built settings, as an admin. Each variant changes ' +
      'one setting from what is built, but `keyword-only-no-reranking`, which ' +
      'changes two; `' +
      BM25_REFERENCE +
      '` is not AI Search but plain BM25 over the sections, run once, its ' +
      `passages held to the same budget. ${summary.runs} run(s) of each. ` +
      `Measured with \`ctcdocs-eval-search\` ${summary.platform}.`,
    '',
    summary.runs > 1
      ? `The answer's rank under the built settings changed between runs for ${summary.unstable.length} question(s)${summary.unstable.length ? `: ${summary.unstable.join(', ')}` : ''}. Better and worse compare each question's median rank with the built settings'.`
      : 'One run: better and worse compare each question’s rank with the built settings’.',
    '',
    '## Settings',
    '',
    '```json',
    JSON.stringify(
      { built: summary.built, instance: summary.instance },
      null,
      2,
    ),
    '```',
    '',
    '## Variants',
    '',
    '| Variant | Answer first | First, runs | Top 3 | Top 10 | MRR | MRR, runs | MRR ru | MRR en | Recall at 10 | Answers shown | Sections shown | Better / worse than built | Documents per search | Passages per search | Passage characters per search |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...Object.entries(summary.variants).map(([variant, value]) =>
      [
        '',
        cell(variant),
        `${value.all.first} of ${value.all.questions}`,
        range(value.spread?.first),
        value.all.top3,
        value.all.top10,
        value.all.mrr,
        range(value.spread?.mrr),
        value.ru?.mrr ?? '',
        value.en?.mrr ?? '',
        value.all.recallAt10,
        value.all.answersAsked
          ? `${value.all.answersShown} of ${value.all.answersAsked}`
          : '',
        value.all.sectionsAsked
          ? `${value.all.sectionsShown} of ${value.all.sectionsAsked}`
          : '',
        value.paired
          ? `${value.paired.better.length} / ${value.paired.worse.length}`
          : '',
        value.all.documentsPerSearch,
        value.all.passagesPerSearch,
        value.all.passageCharactersPerSearch,
        '',
      ]
        .join(' | ')
        .trim(),
    ),
    '',
    ...(summary.located.found + summary.located.missed > 0
      ? [
          `The section measure found the place of ${summary.located.found} of ${summary.located.found + summary.located.missed} answering documents' chunks in their text; a chunk not found counts as not showing its section.`,
          '',
        ]
      : []),
    '## Better and worse than built',
    '',
    ...Object.entries(summary.variants)
      .filter(([, value]) => value.paired)
      .map(
        ([variant, value]) =>
          `- ${cell(variant)}: better ${value.paired.better.join(', ') || '—'}; worse ${value.paired.worse.join(', ') || '—'}`,
      ),
    '',
    '## Questions',
    '',
    `Rank of the answer in the first run under each variant (${variantNames.map(cell).join(', ')}); — when it is not among the results.`,
    '',
    '| ID | Language | Kind | Query | Answer | Ranks | Recall | Answer shown | Section shown |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...summary.questions.map((row) => {
      const question = questions.find((q) => q.id === row.id);
      const yesNo = (value) => (value === null ? '' : value ? 'yes' : 'no');
      return `| ${row.id} | ${question.lang} | ${question.kind} | ${cell(question.query)} | ${
        question.primary ? cell(title(question.primary)) : 'none'
      } | ${Object.values(row.ranks)
        .map((rank) => rank ?? '—')
        .join(
          ' / ',
        )} | ${row.recall === null ? '' : fixed(row.recall, 2)} | ${yesNo(
        row.answerShown,
      )} | ${yesNo(row.sectionShown)} |`;
    }),
    '',
    '## Missed under the built settings',
    '',
    ...built.flatMap((row) => {
      const question = questions.find((q) => q.id === row.id);
      const missing = question.expected.filter(
        (id) => !row.documents.includes(id),
      );
      return missing.length
        ? [
            `- ${row.id} “${cell(question.query)}”: ${missing.map((id) => `${cell(title(id))} (${id})`).join(', ')}`,
          ]
        : [];
    }),
    '',
    '## Found, but the answer not shown',
    '',
    ...built
      .filter((row) => row.answerShown === false && row.rank)
      .map((row) => {
        const question = questions.find((q) => q.id === row.id);
        return `- ${row.id} “${cell(question.query)}”: ${cell(title(question.primary))} ranked ${row.rank}`;
      }),
    '',
  ].join('\n');
}

/** The middle of some ranks, a missing answer ranking below every other. */
function medianRank(ranks) {
  const sorted = ranks
    .map((rank) => rank ?? Number.POSITIVE_INFINITY)
    .sort((x, y) => x - y);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * The questions a variant ranks the answer of higher and lower than the
 * built settings, each by its median rank over the runs.
 */
export function pairedWithBuilt(rows, builtRows, questions) {
  const better = [];
  const worse = [];
  for (const question of questions) {
    if (!question.primary) {
      continue;
    }
    const ranksOf = (list) =>
      list.filter((row) => row.id === question.id).map((row) => row.rank);
    const own = ranksOf(rows);
    const base = ranksOf(builtRows);
    if (own.length === 0 || base.length === 0) {
      continue;
    }
    const difference = medianRank(base) - medianRank(own);
    if (difference > 0) {
      better.push(question.id);
    } else if (difference < 0) {
      worse.push(question.id);
    }
  }
  return { better, worse };
}

export function summarize({
  runs,
  questions,
  map,
  instance,
  platform,
  documents,
}) {
  const members = runs.filter((row) => row.view === 'member');
  const runCount = Math.max(1, ...members.map((row) => row.run));
  const names = [...new Set(members.map((row) => row.variant))];
  const builtRows = members.filter((row) => row.variant === 'built');
  const byLanguage = (rows) =>
    Object.fromEntries(
      [...new Set(questions.map((question) => question.lang))]
        .sort()
        .map((lang) => [
          lang,
          metrics(
            rows.filter(
              (row) =>
                questions.find((question) => question.id === row.id).lang ===
                lang,
            ),
            questions,
          ),
        ]),
    );
  const variants = {};
  for (const name of names) {
    const rows = members.filter((row) => row.variant === name);
    const first = rows.filter((row) => row.run === 1);
    const variant = VARIANTS.find((entry) => entry.name === name);
    const perRun = Array.from({ length: runCount }, (_, at) =>
      metrics(
        rows.filter((row) => row.run === at + 1),
        questions,
      ),
    ).filter((value) => value.questions > 0);
    const spreadOf = (key) => {
      const values = perRun.map((value) => value[key]);
      return [Math.min(...values), Math.max(...values)];
    };
    variants[name] = {
      change: variant ? variant.change(map.agents.search) : { offline: true },
      all: metrics(first, questions),
      ...byLanguage(first),
      ...(perRun.length > 1
        ? {
            spread: {
              first: spreadOf('first'),
              top3: spreadOf('top3'),
              mrr: spreadOf('mrr'),
              sectionsShown: spreadOf('sectionsShown'),
            },
          }
        : {}),
      ...(name === 'built'
        ? {}
        : { paired: pairedWithBuilt(rows, builtRows, questions) }),
    };
  }
  const admin = runs.filter((row) => row.view === 'admin');
  if (admin.length > 0) {
    variants['built, admin view'] = {
      change: { reader: 'admin' },
      all: metrics(admin, questions),
    };
  }
  const firstRow = (id, name) =>
    members.find(
      (row) => row.id === id && row.variant === name && row.run === 1,
    );
  const located = { found: 0, missed: 0 };
  for (const row of builtRows) {
    located.found += row.sectionLocated?.found ?? 0;
    located.missed += row.sectionLocated?.missed ?? 0;
  }
  return {
    platform,
    instance,
    built: map.agents.search,
    documents,
    runs: runCount,
    unstable: questions
      .filter(
        (question) =>
          question.primary &&
          new Set(
            builtRows
              .filter((row) => row.id === question.id)
              .map((row) => row.rank),
          ).size > 1,
      )
      .map((question) => question.id),
    located,
    variants,
    questions: questions.map((question) => ({
      id: question.id,
      ranks: Object.fromEntries(
        names.map((name) => [name, firstRow(question.id, name)?.rank ?? null]),
      ),
      recall: firstRow(question.id, 'built').recall,
      answerShown: firstRow(question.id, 'built').answerShown,
      sectionShown: firstRow(question.id, 'built').sectionShown,
    })),
  };
}

/**
 * The project's content mode and the bucket of its production environment,
 * the one whose AI Search instance the measurement asks, or else the first
 * environment that names a bucket.
 */
async function projectContent(projectRoot) {
  const config = JSON.parse(
    await readFile(
      resolve(projectRoot, PROJECT_LAYOUT.configurationFile),
      'utf8',
    ),
  );
  const environments = config.deployment?.environments ?? {};
  const bucket =
    environments.production?.bucket ??
    Object.values(environments).find((environment) => environment.bucket)
      ?.bucket;
  return {
    store: config.content?.mode === 'store',
    bucket,
    accessSource: config.access,
  };
}

/** The members' view of the documents: those a member may read. */
function memberDocuments(decided) {
  const member = readerWith([], decided);
  return [...decided.catalog.documents.values()].filter((document) =>
    mayRead(decided.map, member, document.class, false),
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      label: { type: 'string', default: 'run' },
      // Another instance indexing the same bucket, to compare its indexing.
      instance: { type: 'string' },
      runs: { type: 'string', default: '1' },
      variants: { type: 'string' },
      'propose-sections': { type: 'boolean', default: false },
    },
  });
  if (!/^[a-z0-9][a-z0-9.-]*$/u.test(values.label)) {
    throw new EvaluationError(
      '--label takes lowercase letters, digits, dots and dashes.',
    );
  }
  const runCount = Number(values.runs);
  if (!Number.isInteger(runCount) || runCount < 1 || runCount > 5) {
    throw new EvaluationError('--runs takes a whole number from 1 to 5.');
  }
  // Checked before anything is asked, and again with the built settings.
  chosenVariants(values.variants);
  const projectRoot = findProjectRoot();
  await loadProjectEnv(projectRoot);
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) {
    throw new EvaluationError('CLOUDFLARE_API_TOKEN is not set.');
  }
  const json = async (path) =>
    JSON.parse(await readFile(resolve(projectRoot, path), 'utf8'));
  if (!existsSync(resolve(projectRoot, PROJECT_LAYOUT.accessMapFile))) {
    throw new EvaluationError(
      `${PROJECT_LAYOUT.accessMapFile} is missing; run pnpm build first.`,
    );
  }
  const map = await json(PROJECT_LAYOUT.accessMapFile);
  if (!map.agents) {
    throw new EvaluationError(
      'The build has no MCP server; mcp.enabled is off.',
    );
  }
  const variants = chosenVariants(values.variants, map.agents.search);
  if (!existsSync(resolve(projectRoot, QUESTIONS))) {
    throw new EvaluationError(`${QUESTIONS} is missing.`);
  }
  const { questions } = await json(QUESTIONS);
  const api = cloudflareApi(token);
  const account =
    process.env.CLOUDFLARE_ACCOUNT_ID || (await api('/accounts'))[0]?.id;

  const content = await projectContent(projectRoot);
  let access = gitAccess;
  let texts;
  if (content.store) {
    if (!content.bucket) {
      throw new EvaluationError('site.config.json names no content bucket.');
    }
    const store = await storeAccess({
      map,
      content: restContent({ api, account, bucket: content.bucket }),
      accessSource: content.accessSource,
    });
    access = store.access;
    const decided = access(map);
    texts = await documentTexts(decided.catalog, memberDocuments(decided));
  }
  const decided = access(map);
  const titleOf = (id) => decided.catalog.documents.get(id)?.title;

  if (values['propose-sections']) {
    if (!texts) {
      throw new EvaluationError(
        '--propose-sections reads the documents of a store project.',
      );
    }
    const proposals = questions
      .filter(
        (question) =>
          question.primary &&
          question.section === undefined &&
          question.answers?.length,
      )
      .map((question) => {
        const found = texts.get(question.primary);
        const proposal = found
          ? proposedSection(found.text, question.answers)
          : undefined;
        return {
          id: question.id,
          document: titleOf(question.primary) ?? question.primary,
          ...(proposal ?? { anchor: null }),
        };
      });
    console.log(JSON.stringify(proposals, null, 2));
    return;
  }

  const instanceName = values.instance ?? (await boundInstance(projectRoot));
  if (!instanceName) {
    throw new EvaluationError('wrangler.jsonc names no AI Search instance.');
  }
  const instancePath = `/accounts/${account}/ai-search/namespaces/default/instances/${instanceName}`;
  const origin =
    Object.values(map.site.environments)[0]?.origin ?? 'https://example.com';

  const index = restIndex({ api, instancePath });
  const runs = [];
  for (let run = 1; run <= runCount; run += 1) {
    runs.push(
      ...(await evaluate({
        map,
        questions,
        origin,
        index,
        access,
        texts,
        variants,
        run,
      })),
    );
  }
  if (texts) {
    runs.push(
      ...bm25Rows({
        questions,
        texts,
        documents: memberDocuments(decided),
        settings: map.agents.search,
      }),
    );
  }
  const settings = await api(instancePath);
  const { version } = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const summary = summarize({
    runs,
    questions,
    map,
    platform: version,
    documents: decided.catalog.documents.size,
    instance: {
      name: instanceName,
      ...Object.fromEntries(
        [
          'embedding_model',
          'chunk_size',
          'chunk_overlap',
          'index_method',
          'fusion_method',
          'indexing_options',
          'retrieval_options',
        ].map((key) => [key, settings[key] ?? null]),
      ),
    },
  });

  const date = new Date().toISOString().slice(0, 10);
  const name = `${date}-${values.label}`;
  const target = resolve(projectRoot, RESULTS, name);
  if (existsSync(target)) {
    throw new EvaluationError(
      `${RESULTS}/${name} exists; choose another label.`,
    );
  }
  // Written whole or not at all: a run that fails leaves no partial result.
  const temporary = resolve(projectRoot, RESULTS, `.${name}.tmp`);
  await rm(temporary, { recursive: true, force: true });
  await mkdir(temporary, { recursive: true });
  await writeFile(
    resolve(temporary, 'summary.json'),
    `${JSON.stringify({ date, label: values.label, ...summary }, null, 2)}\n`,
  );
  await writeFile(resolve(temporary, 'runs.json'), `${JSON.stringify(runs)}\n`);
  await writeFile(
    resolve(temporary, 'README.md'),
    report({ name, questions, summary, runs, titleOf }),
  );
  await rename(temporary, target);
  console.log(`${RESULTS}/${name}/`);
  console.table(
    Object.fromEntries(
      Object.entries(summary.variants).map(([variant, value]) => [
        variant,
        {
          first: value.all.first,
          top3: value.all.top3,
          mrr: value.all.mrr,
          sections: value.all.sectionsShown,
          better: value.paired?.better.length,
          worse: value.paired?.worse.length,
        },
      ]),
    ),
  );
}

/** Whether this module is the program being run, through a bin link too. */
function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    await main();
  } catch (error) {
    if (error instanceof EvaluationError) {
      console.error(`ERROR [EVAL_SEARCH]: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
