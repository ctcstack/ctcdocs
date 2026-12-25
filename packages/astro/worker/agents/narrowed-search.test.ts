import { describe, expect, it } from 'vitest';

import type { IndexedChunk } from './documents.js';
import {
  mergedChunks,
  restrictionsFor,
  SEARCH_PARTS,
} from './narrowed-search.js';
import { FILTER_VALUES } from './search-filter.js';

const some = (count: number, prefix = 'a') =>
  Array.from({ length: count }, (_, n) => `${prefix}${n}`);

describe('restrictionsFor', () => {
  it('names the documents, or all the others, when either fits one search', () => {
    const inside = some(FILTER_VALUES);
    expect(restrictionsFor(inside, some(99, 'b'))).toEqual([{ in: inside }]);
    expect(restrictionsFor(some(99), ['b0'])).toEqual([{ notIn: ['b0'] }]);
    expect(restrictionsFor(some(99), [])).toEqual([{ notIn: [] }]);
  });

  it('asks in parts for every document once, up to so many searches', () => {
    const inside = some(SEARCH_PARTS * FILTER_VALUES);
    const outside = some(FILTER_VALUES + 1, 'b');
    const parts = restrictionsFor(inside, outside).map((part) =>
      'in' in part ? part.in : [],
    );
    expect(parts.map((part) => part.length)).toEqual(
      Array.from({ length: SEARCH_PARTS }, () => FILTER_VALUES),
    );
    expect(parts.flat()).toEqual(inside);
    expect(restrictionsFor([...inside, 'more'], outside)).toEqual([]);
  });
});

describe('mergedChunks', () => {
  const chunk = (key: string, score?: number): IndexedChunk => ({
    key,
    text: key,
    class: undefined,
    ...(score === undefined ? {} : { score }),
  });
  const keys = (chunks: readonly IndexedChunk[]) =>
    chunks.map(({ key }) => key);

  it('leaves the answer of one search as it is', () => {
    const answer = [chunk('a', 0.1), chunk('b', 0.9)];
    expect(mergedChunks([answer], 1)).toBe(answer);
    expect(mergedChunks([], 1)).toEqual([]);
  });

  it('orders parts by score, as many as one search returns', () => {
    const parts = [
      [chunk('a', 0.9), chunk('b', 0.3)],
      [chunk('c', 0.8), chunk('d', 0.3), chunk('e', 0.1)],
    ];
    expect(keys(mergedChunks(parts, 4))).toEqual(['a', 'c', 'b', 'd']);
  });

  it('keeps one of a passage two parts found', () => {
    const answer = [chunk('a', 0.9), chunk('b', 0.3), chunk('c', 0.1)];
    expect(keys(mergedChunks([answer, answer, answer], 2))).toEqual(['a', 'b']);
  });

  it('takes the parts in turn where a chunk has no score', () => {
    const parts = [
      [chunk('a', 0.1), chunk('b')],
      [chunk('c', 0.9), chunk('d', 0.8), chunk('e', 0.7)],
    ];
    expect(keys(mergedChunks(parts, 9))).toEqual(['a', 'c', 'b', 'd', 'e']);
  });
});
