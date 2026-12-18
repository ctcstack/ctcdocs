import type { Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';

import { linearAutolinkLiterals } from './linear-autolinks.js';

const gfm = unified().use(remarkParse).use(remarkGfm);
const linear = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(linearAutolinkLiterals);

/** Literal autolinks in every place a block can hold text, and where none is made. */
const SAMPLE = [
  '# Heading at www.example.com',
  '',
  'A paragraph with https://example.com/path?q=1, mail@example.com and *www.example.org*.',
  '',
  '> Quoted www.example.net',
  '>',
  '> - listed https://example.com in a quote',
  '',
  '1. First www.example.com',
  '   - nested mail@example.org',
  '     > deeper https://example.net/a_b',
  '2. [A link to www.example.com](https://example.com) stays one link',
  '',
  '| Cell | Other |',
  '| --- | --- |',
  '| www.example.com | **mail@example.com** |',
  '',
  'Footnote[^note] and [a reference][ref] to www.example.com.',
  '',
  '[^note]: Defined at https://example.com/note.',
  '',
  '[ref]: https://example.com',
  '',
  '- [ ] task at www.example.com',
  '',
  '```',
  'www.example.com in code',
  '```',
  '',
  '<div>www.example.com in HTML</div>',
  '',
  'Not a link: http:// or www. alone, a@b, x.www.example.com.',
].join('\n');

describe('linearAutolinkLiterals', () => {
  it('makes the links remark-gfm makes, in the same tree', () => {
    const expected = gfm.parse(SAMPLE);
    const actual = linear.parse(SAMPLE);
    expect(actual).toEqual(expected);
    // One written link and the literal ones: a transform that made none fails.
    expect(JSON.stringify(actual).match(/"type":"link"/gu)).toHaveLength(17);
  });

  it('makes the same tree for a document of many blocks', () => {
    const source = Array.from(
      { length: 2_000 },
      (_, index) => `Paragraph ${index} names www.example${index}.com.`,
    ).join('\n\n');
    expect(linear.parse(source)).toEqual(gfm.parse(source));
  });

  it('searches a root of more children than a call takes arguments', () => {
    // The transforms alone, on a tree built here: parsing it would be slow.
    const transforms = (
      (linear.freeze().data('fromMarkdownExtensions') ?? []).flat() as {
        transforms?: ((tree: Root) => unknown)[];
      }[]
    ).flatMap((extension) => extension.transforms ?? []);
    const tree: Root = {
      type: 'root',
      children: Array.from({ length: 150_000 }, () => ({
        type: 'paragraph' as const,
        children: [{ type: 'text' as const, value: 'www.example.com' }],
      })),
    };
    for (const transform of transforms) {
      transform(tree);
    }
    expect(tree.children).toHaveLength(150_000);
    expect(JSON.stringify(tree.children.at(-1))).toContain('"type":"link"');
  });

  it('replaces the transform of another copy of the autolink extension', () => {
    // What two installed versions of `mdast-util-gfm-autolink-literal` give:
    // remark-gfm registers a transform that is not this package's copy.
    const seen: string[] = [];
    const original = (tree: Root): undefined => {
      seen.push(tree.type);
      return undefined;
    };
    const copy = {
      enter: { literalAutolink: () => undefined },
      transforms: [original],
    };
    const processor = unified().use(remarkParse);
    processor.data('fromMarkdownExtensions', [
      [{ transforms: [() => undefined] }, copy],
    ]);
    processor.use(linearAutolinkLiterals).freeze();
    expect(copy.transforms).toHaveLength(1);
    expect(copy.transforms[0]).not.toBe(original);
    // The replacement runs the original on each block, not on the root.
    const tree: Root = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'x' }] },
      ],
    };
    copy.transforms[0]?.(tree);
    expect(seen).toEqual(['paragraph']);
  });

  it('fails when the autolink extension holds other than one transform', () => {
    const processor = unified().use(remarkParse);
    processor.data('fromMarkdownExtensions', [
      { enter: { literalAutolink: () => undefined }, transforms: [] },
    ]);
    expect(() => processor.use(linearAutolinkLiterals).freeze()).toThrow(
      /one transform, found 0/u,
    );
  });

  it('fails without the remark-gfm transform to replace', () => {
    expect(() =>
      unified().use(remarkParse).use(linearAutolinkLiterals).freeze(),
    ).toThrow(/found 0/u);
  });
});
