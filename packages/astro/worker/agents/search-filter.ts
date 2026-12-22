/**
 * The metadata filter a search sends AI Search (ADR-042, ADR-044), within
 * the limits AI Search applies but does not document:
 *
 * - A filter's compact JSON must be under 2,048 bytes, or the search fails.
 * - Keyword search takes at most 40 values in one `$in` or `$nin`; with more,
 *   a hybrid search silently runs vector search alone, and past 100 it fails.
 *
 * Neither part of the filter decides access: the Worker judges every chunk
 * against the reader whatever the index returns, and keeps a narrowed
 * search's documents itself. So a part that would break a limit is left out
 * rather than sent: the restriction to a narrowed search's documents first,
 * then the scope. A search without them ranks more of what the reader
 * cannot see, never shows it. Nor do `$nin` and no filter keep out an
 * object that is no document, such as the publishing marker, as `$in` does:
 * the Worker skips a chunk outside the documents' prefix.
 *
 * Web-standard code only.
 */
import type { DocumentRestriction, SearchScope } from './documents.js';

/** Values in one `$in` or `$nin` keyword search still takes. */
export const FILTER_VALUES = 40;
/** Values in one `$in` or `$nin` past which a search fails. */
const FILTER_MOST = 100;
/** A filter's compact JSON stays under this many bytes. */
const FILTER_BYTES = 2048;

export type SearchFilter = Record<string, Record<string, readonly string[]>>;

const bytes = (filter: SearchFilter) =>
  new TextEncoder().encode(JSON.stringify(filter)).length;

/**
 * The scope as a filter: what the reader may read, or all but that, whichever
 * keyword search still takes; none when that is everything. When neither
 * side is forty or fewer, keyword search gives way to whichever side a
 * search takes at all, the reader's first; when neither is a hundred or
 * fewer, no scope is sent.
 */
function scopeFilter({ by, all, readable }: SearchScope): SearchFilter {
  const theirs = new Set(readable);
  const others = all.filter((value) => !theirs.has(value));
  if (others.length === 0) {
    return {};
  }
  for (const most of [FILTER_VALUES, FILTER_MOST]) {
    if (readable.length <= most) {
      return { [by]: { $in: readable } };
    }
    if (others.length <= most) {
      return { [by]: { $nin: others } };
    }
  }
  return {};
}

/**
 * The scope and the restriction together. A scope of documents gives way to
 * a restriction, which names documents too and keeps within the scope.
 */
export function searchFilter(
  among: SearchScope,
  restriction?: DocumentRestriction,
): SearchFilter {
  const scope = scopeFilter(among);
  const narrowed: SearchFilter = !restriction
    ? {}
    : 'in' in restriction
      ? { short_id: { $in: restriction.in } }
      : { short_id: { $nin: restriction.notIn } };
  for (const filter of [{ ...scope, ...narrowed }, scope]) {
    if (bytes(filter) < FILTER_BYTES) {
      return filter;
    }
  }
  return {};
}
