/**
 * The site's search in a store project (ADR-053): the reader's query asked
 * of AI Search over the content bucket, in place of Pagefind, and answered
 * with the documents the reader may open, each with a short excerpt.
 *
 * The documents are judged exactly as the MCP server judges them, by the
 * store's current map and the reader's classes: the index narrows, the map
 * decides. Each reader is held to a number of searches a minute, so one
 * account cannot spend the index's budget. Web-standard only.
 */
import { markedStatus } from '../../lib/status-mark.js';
import type { AccessMapFile } from '../access-map.js';
import {
  PASSAGE_SEPARATOR,
  searchDocuments,
  type DocumentIndex,
  type SearchResult,
} from '../agents/documents.js';
import type { Reader } from '../decide.js';
import type { AgentDocuments } from '../handler.js';
import { sitePath } from '../paths.js';
import { excerpt } from './excerpt.js';

/** Documents a search lists at most, whatever the project's settings. */
export const SITE_SEARCH_RESULTS = 10;
/** Characters of a query, at most. */
export const SITE_QUERY_CHARACTERS = 256;

/** What the Worker hands the search: Cloudflare's parts. */
export interface SiteSearchContext {
  readonly index: DocumentIndex;
  /** Whether the reader with this key may search once more now. */
  readonly allow: (key: string) => Promise<boolean>;
}

/** One document found, as the site's search shows it. */
export interface SiteSearchHit {
  readonly title: string;
  /** The page's path on this site. */
  readonly href: string;
  readonly path: readonly string[];
  readonly format: SearchResult['format'];
  readonly excerpt?: string;
  /** A status its reader should know of before opening it (ADR-061). */
  readonly status?: { readonly text: string; readonly mark: string };
}

/** The key a reader's searches are counted by. */
export function limitKey(reader: Reader): string {
  return reader.kind === 'person'
    ? `person:${reader.sub}`
    : `machine:${reader.name}`;
}

const INDEX_SUFFIX = 'index.md';

/** A document's page: its Markdown address without `index.md`. */
function pageOf(markdown: string, fallback: string): string {
  return markdown.endsWith(`/${INDEX_SUFFIX}`)
    ? sitePath(markdown.slice(0, -INDEX_SUFFIX.length))
    : fallback;
}

export interface SiteSearchRequest {
  readonly url: URL;
  readonly map: AccessMapFile;
  readonly reader: Reader;
  readonly stale: boolean;
  readonly origin: string;
  readonly search: SiteSearchContext;
  /** The store's current documents; `undefined` while its map cannot be read. */
  readonly documents: () => Promise<AgentDocuments | undefined>;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

const UNAVAILABLE = 'Search is unavailable right now. Try again soon.';

const message = (text: string, status: number, headers: HeadersInit = {}) =>
  new Response(text, { status, headers });

export async function storeSearchAnswer({
  url,
  map,
  reader,
  stale,
  origin,
  search,
  documents,
  log,
}: SiteSearchRequest): Promise<Response> {
  const settings = map.siteSearch;
  if (!settings) {
    return message('Not found', 404);
  }
  const query = (url.searchParams.get('q') ?? '').trim();
  if (query.length === 0 || query.length > SITE_QUERY_CHARACTERS) {
    return message('Bad request', 400);
  }
  const unavailable = (error: unknown) => {
    log({
      event: 'site-search-failed',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return message(UNAVAILABLE, 503);
  };
  let allowed: boolean;
  try {
    allowed = await search.allow(limitKey(reader));
  } catch (error: unknown) {
    // A limit that cannot be counted admits no search.
    return unavailable(error);
  }
  if (!allowed) {
    return message('Too many searches. Try again in a minute.', 429, {
      'Retry-After': '60',
    });
  }
  let found: AgentDocuments | undefined;
  let results: SearchResult[];
  try {
    found = await documents();
    if (!found) {
      return message(UNAVAILABLE, 503);
    }
    results = await searchDocuments(
      { ...found, reader, stale, origin, index: search.index },
      query,
      {},
      { limit: SITE_SEARCH_RESULTS, settings },
    );
  } catch (error: unknown) {
    return unavailable(error);
  }
  const { catalog } = found;
  const hits: SiteSearchHit[] = results.map((result) => {
    const document = catalog.documents.get(result.id);
    const passage = result.text?.split(PASSAGE_SEPARATOR)[0];
    const shown = passage === undefined ? '' : excerpt(passage, query);
    const { labels } = document ?? {};
    const status = markedStatus(labels);
    return {
      title: result.title,
      href: pageOf(document?.markdown ?? '', new URL(result.url).pathname),
      path: result.path,
      format: result.format,
      ...(shown.length > 0 ? { excerpt: shown } : {}),
      ...(status !== undefined && labels?.mark !== undefined
        ? { status: { text: status, mark: labels.mark } }
        : {}),
    };
  });
  return Response.json({ results: hits });
}
