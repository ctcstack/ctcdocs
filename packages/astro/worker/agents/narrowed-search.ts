/**
 * How a search is kept to some documents (ADR-044): by naming those, or by
 * naming all the others, whichever keyword search still takes. When neither
 * is forty or fewer, the documents are asked for in parts of forty, at the
 * same time, and the parts' answers put into one order. Asked with neither,
 * the index ranks every document, and a search kept to a large folder finds
 * only what of the folder happens to rank among the rest.
 *
 * Web-standard code only.
 */
import type { DocumentRestriction, IndexedChunk } from './documents.js';
import { FILTER_VALUES } from './search-filter.js';

/**
 * Parts at most: each is a search of its own. Past it the index is asked
 * for everything the reader may open, and the rest is left out afterwards.
 */
export const SEARCH_PARTS = 5;

/**
 * What to ask the index for, one search for each: the documents `inside`,
 * or everything but those `outside`; none when that takes too many searches.
 */
export function restrictionsFor(
  inside: readonly string[],
  outside: readonly string[],
): readonly DocumentRestriction[] {
  if (inside.length <= FILTER_VALUES) {
    return [{ in: inside }];
  }
  if (outside.length <= FILTER_VALUES) {
    return [{ notIn: outside }];
  }
  const parts = Math.ceil(inside.length / FILTER_VALUES);
  return parts > SEARCH_PARTS
    ? []
    : Array.from({ length: parts }, (_, part) => ({
        in: inside.slice(part * FILTER_VALUES, (part + 1) * FILTER_VALUES),
      }));
}

/**
 * The parts' chunks in one order, as many as one search returns, each once:
 * a part whose filter grew too long was asked without its documents, and
 * finds what another did. The reranker scores a chunk by the query and its
 * text alone, so its scores compare across parts; without it, the parts take
 * turns.
 */
export function mergedChunks(
  parts: readonly (readonly IndexedChunk[])[],
  most: number,
): readonly IndexedChunk[] {
  const [only] = parts;
  if (parts.length <= 1) {
    return only ?? [];
  }
  const ranked = parts.flatMap((chunks, part) =>
    chunks.map((chunk, rank) => ({ chunk, part, rank })),
  );
  const scored = ranked.every(({ chunk }) => Number.isFinite(chunk.score));
  const seen = new Set<string>();
  return ranked
    .sort(
      (a, b) =>
        (scored ? (b.chunk.score ?? 0) - (a.chunk.score ?? 0) : 0) ||
        a.rank - b.rank ||
        a.part - b.part,
    )
    .map(({ chunk }) => chunk)
    .filter(({ key, text }) => {
      const chunk = JSON.stringify([key, text]);
      return !seen.has(chunk) && seen.add(chunk);
    })
    .slice(0, most);
}
