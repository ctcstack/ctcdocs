/**
 * A store project's site search in the browser (ADR-053): the query asked of
 * the Worker, which searches AI Search for the reader, and the answer read
 * defensively, so the page shows only text and links on this site.
 *
 * Browser code: the route is restated here and a test keeps it equal to the
 * Worker's, as the words an excerpt marks are kept equal to the Worker's.
 */

/** Where the Worker answers a search. */
export const SITE_SEARCH_ROUTE = '/_kb/search';
/** Characters of a query the Worker takes. */
export const SITE_QUERY_CHARACTERS = 256;

export interface SiteSearchHit {
  readonly title: string;
  readonly href: string;
  readonly excerpt?: string;
  /** A status its reader should know of before opening it (ADR-061). */
  readonly status?: { readonly text: string; readonly mark: string };
}

export type SiteSearchAnswer =
  | { readonly kind: 'results'; readonly hits: readonly SiteSearchHit[] }
  | { readonly kind: 'limited' }
  | { readonly kind: 'unavailable' };

/** A base no link resolves to unless it stays on the page's own site. */
const BASE = 'https://site.invalid';

/**
 * The link as a path on this site, parsed as the browser will parse it;
 * nothing for another origin, a scheme or a protocol-relative address.
 */
function onThisSite(href: string): string | undefined {
  if (!href.startsWith('/')) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(href, BASE);
  } catch {
    return undefined;
  }
  // A path normalized to start with two slashes would leave the site.
  if (url.origin !== BASE || url.pathname.startsWith('//')) {
    return undefined;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

function hitOf(value: unknown): SiteSearchHit | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { title, href, excerpt, status } = value as Record<string, unknown>;
  const path = typeof href === 'string' ? onThisSite(href) : undefined;
  if (typeof title !== 'string' || path === undefined) {
    return undefined;
  }
  const { text, mark } = (
    typeof status === 'object' && status !== null ? status : {}
  ) as Record<string, unknown>;
  return {
    title,
    href: path,
    ...(typeof excerpt === 'string' && excerpt.length > 0 ? { excerpt } : {}),
    ...(typeof text === 'string' && typeof mark === 'string'
      ? { status: { text, mark } }
      : {}),
  };
}

/** The Worker's answer to a query; an aborted search rejects. */
export async function askSiteSearch(
  query: string,
  signal: AbortSignal,
  fetchImplementation: typeof fetch = fetch,
): Promise<SiteSearchAnswer> {
  const url = `${SITE_SEARCH_ROUTE}?${new URLSearchParams({ q: query })}`;
  let response: Response;
  try {
    response = await fetchImplementation(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
    });
  } catch (error: unknown) {
    if (signal.aborted) {
      throw error;
    }
    return { kind: 'unavailable' };
  }
  if (response.status === 429) {
    return { kind: 'limited' };
  }
  if (!response.ok) {
    return { kind: 'unavailable' };
  }
  try {
    const body: unknown = await response.json();
    const results =
      typeof body === 'object' && body !== null && 'results' in body
        ? (body as { results: unknown }).results
        : undefined;
    if (!Array.isArray(results)) {
      return { kind: 'unavailable' };
    }
    return {
      kind: 'results',
      hits: results.flatMap((result) => hitOf(result) ?? []),
    };
  } catch (error: unknown) {
    if (signal.aborted) {
      throw error;
    }
    return { kind: 'unavailable' };
  }
}

/** The words of a query, as the Worker's excerpt looks for them. */
export function queryWords(query: string): string[] {
  return [
    ...new Set(
      query
        .toLocaleLowerCase()
        .split(/[\s\p{P}]+/u)
        .filter((word) => word.length > 1),
    ),
  ];
}

export interface Segment {
  readonly text: string;
  readonly marked: boolean;
}

/** The excerpt cut where the query's words are, each match marked. */
export function highlighted(text: string, query: string): Segment[] {
  const lower = text.toLocaleLowerCase();
  const words = queryWords(query);
  // A letter whose lower case is longer would shift every index after it.
  if (words.length === 0 || lower.length !== text.length) {
    return text.length > 0 ? [{ text, marked: false }] : [];
  }
  const segments: Segment[] = [];
  let from = 0;
  let plain = 0;
  while (from < lower.length) {
    let at = -1;
    let length = 0;
    for (const word of words) {
      const found = lower.indexOf(word, from);
      if (
        found >= 0 &&
        (at < 0 || found < at || (found === at && word.length > length))
      ) {
        at = found;
        length = word.length;
      }
    }
    if (at < 0) {
      break;
    }
    if (at > plain) {
      segments.push({ text: text.slice(plain, at), marked: false });
    }
    segments.push({ text: text.slice(at, at + length), marked: true });
    from = at + length;
    plain = from;
  }
  if (plain < text.length) {
    segments.push({ text: text.slice(plain), marked: false });
  }
  return segments;
}

/** A Pagefind message with its placeholders filled. */
export function filled(template: string, query: string, count = 0): string {
  return template
    .replaceAll('[SEARCH_TERM]', query)
    .replaceAll('[COUNT]', String(count));
}
