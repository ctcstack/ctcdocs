/**
 * A short excerpt of a passage for the site's search results (ADR-053): the
 * passage's Markdown read as text by a real parser, and a window of it
 * around the first word of the query it holds.
 *
 * Web-standard only: remark is plain JavaScript.
 */
import type { Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const parser = unified().use(remarkParse).use(remarkGfm);

/** Characters an excerpt holds at most, the ellipses aside. */
export const EXCERPT_CHARACTERS = 240;
/** Characters an excerpt shows before the word it was found by. */
const LEAD = 60;
const ELLIPSIS = '…';

/** Nodes whose text stands apart from what follows it. */
const BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'tableCell',
  'code',
  'blockquote',
  'break',
]);

/** The text of a tree, its blocks kept apart by a space. */
function textOf(node: Nodes, parts: string[]): void {
  if (node.type === 'text' || node.type === 'inlineCode') {
    parts.push(node.value);
  } else if (node.type === 'code') {
    parts.push(node.value);
  } else if (node.type === 'image') {
    parts.push(node.alt ?? '');
  } else if ('children' in node) {
    for (const child of node.children) {
      textOf(child, parts);
    }
  }
  if (BLOCKS.has(node.type)) {
    parts.push(' ');
  }
}

const FENCE = '---';

/**
 * The passage without the frontmatter a document's first chunk starts
 * with: the lines between two fences, as the sync writes and reads them.
 */
function withoutFrontmatter(markdown: string): string {
  const lines = markdown.split('\n');
  if (lines[0]?.trimEnd() !== FENCE) {
    return markdown;
  }
  const closing = lines.findIndex(
    (line, index) => index > 0 && line.trimEnd() === FENCE,
  );
  return closing < 0 ? markdown : lines.slice(closing + 1).join('\n');
}

/** A passage's Markdown as one line of text, its frontmatter left out. */
export function plainText(markdown: string): string {
  const parts: string[] = [];
  textOf(parser.parse(withoutFrontmatter(markdown)), parts);
  return parts.join('').replace(/\s+/gu, ' ').trim();
}

/** The words of a query, as an excerpt looks for them. */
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

/** Whether a UTF-16 index splits a surrogate pair. */
const splits = (text: string, at: number) => {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff;
};

/** The index moved back to the start of the word it would cut. */
function boundary(text: string, at: number): number {
  if (at <= 0 || at >= text.length) {
    return Math.max(0, Math.min(at, text.length));
  }
  const space = text.lastIndexOf(' ', at);
  let found = space < 0 ? at : space + 1;
  // A word longer than the room is cut, never half of a character.
  if (Math.abs(found - at) > LEAD) {
    found = at;
  }
  return splits(text, found) ? found - 1 : found;
}

/**
 * Up to `EXCERPT_CHARACTERS` of the passage's text, from a little before the
 * first word of the query it holds, or from its start when it holds none.
 */
export function excerpt(markdown: string, query: string): string {
  const text = plainText(markdown);
  if (text.length <= EXCERPT_CHARACTERS) {
    return text;
  }
  const lower = text.toLocaleLowerCase();
  // A letter whose lower case is longer would shift every index after it.
  const hits =
    lower.length === text.length
      ? queryWords(query)
          .map((word) => lower.indexOf(word))
          .filter((index) => index >= 0)
      : [];
  const hit = hits.length > 0 ? Math.min(...hits) : 0;
  const start = boundary(text, Math.max(0, hit - LEAD));
  const end = boundary(text, start + EXCERPT_CHARACTERS);
  const shown = text.slice(
    start,
    end > start ? end : start + EXCERPT_CHARACTERS,
  );
  return `${start > 0 ? ELLIPSIS : ''}${shown.trim()}${
    start + shown.length < text.length ? ELLIPSIS : ''
  }`;
}
