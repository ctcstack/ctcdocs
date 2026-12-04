/**
 * The site search's excerpts (ADR-053): a passage's text, read by a parser,
 * cut to a window around the first word of the query it holds.
 */
import { describe, expect, it } from 'vitest';

import {
  EXCERPT_CHARACTERS,
  excerpt,
  plainText,
  queryWords,
} from './excerpt.js';

const ELLIPSIS = '…';

describe('plainText', () => {
  it('reads Markdown as text, its blocks apart and its marks gone', () => {
    expect(
      plainText(
        '# Title\n\nSome **bold** and [a link](https://example.com).\n\n' +
          '- one\n- two\n\n| A | B |\n| - | - |\n| c | d |\n\n![An image](x.png)\n',
      ),
    ).toBe('Title Some bold and a link. one two A B c d An image');
  });

  it('leaves out the frontmatter a document starts with', () => {
    expect(
      plainText(
        '---\ntitle: "Plan"\nsource_url: "x"\n---\n\n# Plan\n\nText.\n',
      ),
    ).toBe('Plan Text.');
    // A thematic break later on is the document's own.
    expect(plainText('Before\n\n---\n\nAfter\n')).toBe('Before After');
  });

  it('keeps code as written', () => {
    expect(plainText('Run `pnpm verify`.\n\n```sh\nls -la\n```\n')).toBe(
      'Run pnpm verify. ls -la',
    );
  });
});

describe('queryWords', () => {
  it('splits a query into its distinct lower-case words of two letters or more', () => {
    expect(queryWords('Plan, plan a TRIP!')).toEqual(['plan', 'trip']);
  });
});

describe('excerpt', () => {
  const words = (count: number, from = 0) =>
    Array.from({ length: count }, (_, i) => `word${i + from}`).join(' ');

  it('is the whole text when it fits', () => {
    expect(excerpt('A *short* passage.', 'passage')).toBe('A short passage.');
  });

  it('starts a little before the first word of the query, at a word', () => {
    const text = `${words(60)} needle ${words(60, 60)}`;
    const shown = excerpt(text, 'Needle');
    expect(shown.startsWith(ELLIPSIS)).toBe(true);
    expect(shown.endsWith(ELLIPSIS)).toBe(true);
    expect(shown).toContain('needle');
    expect(shown.slice(1)).toMatch(/^word\d+ /u);
  });

  it('starts at the beginning when the query is not in it', () => {
    const shown = excerpt(words(100), 'absent');
    expect(shown.startsWith('word0 ')).toBe(true);
    expect(shown.endsWith(ELLIPSIS)).toBe(true);
  });

  it('never splits a character outside the basic plane', () => {
    const shown = excerpt('😀'.repeat(400), 'x');
    expect(shown.endsWith(ELLIPSIS)).toBe(true);
    expect(shown.slice(0, -1)).toBe('😀'.repeat((shown.length - 1) / 2));
  });

  it('holds at most the excerpt’s characters and two ellipses, for any text', () => {
    // A fixed sequence of texts mixing words, marks, spaces and pairs.
    const pieces = ['word', ' ', '**', '\n\n', '😀', 'é', '#', '`', 'needle'];
    let seed = 1;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let run = 0; run < 200; run += 1) {
      const text = Array.from(
        { length: next() % 600 },
        () => pieces[next() % pieces.length],
      ).join('');
      const shown = excerpt(text, run % 2 === 0 ? 'needle' : 'word');
      expect(shown.length).toBeLessThanOrEqual(EXCERPT_CHARACTERS + 2);
      // No half of a pair outside the basic plane.
      expect(shown).not.toMatch(/\p{Cs}/u);
    }
  });
});
