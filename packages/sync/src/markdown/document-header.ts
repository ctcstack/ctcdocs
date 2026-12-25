/**
 * The header a project's documents open with (ADR-061), lines such as
 * `Status: Active`: how it is read from a document's text, and where it ends.
 * The lines' names are the project's.
 */
import type { List, Nodes, Root, Table } from 'mdast';

import { escaped, folded } from './match-words.js';
import { markdownTree } from './parse-markdown.js';

/** A header line's value by the line's name, as the project spells it. */
export type DocumentHeader = ReadonlyMap<string, string>;

/**
 * How far into a document its header may be: past a title, a subtitle and a
 * logo, and before the text proper, whose sentences may use the same words.
 */
export const HEADER_BLOCKS = 12;

/** Stands where bold starts and ends; it is taken out of every value. */
const EDGE = '\u200b';

/**
 * An inline node's text, its line breaks kept. Google's export can lose the
 * break between two lines, `**Type:** Guide**Status:** Draft`: the edge of
 * the bold name still parts them.
 */
function inlineText(node: Nodes): string {
  if (node.type === 'break') {
    return '\n';
  }
  if (node.type === 'html') {
    return /^<br\s*\/?>$/iu.test(node.value.trim()) ? '\n' : '';
  }
  if ('children' in node) {
    const text = node.children.map(inlineText).join('');
    return node.type === 'strong' ? `${EDGE}${text}${EDGE}` : text;
  }
  return 'value' in node ? node.value : '';
}

/** A row of a table of names and values, as the line it stands for. */
export const rowLine = (name: string, value: string) =>
  `${name.replace(/\s*:$/u, '')}: ${value}`;

/**
 * The lines of a block a header may be written in: a paragraph, or several
 * lines in one, a list, or a table of names and values.
 */
function blockLines(block: Root['children'][number]): string[] {
  switch (block.type) {
    case 'paragraph':
      return inlineText(block).split('\n');
    case 'list':
      return (block satisfies List).children.flatMap((item) =>
        item.children.flatMap((child) =>
          child.type === 'definition' ? [] : blockLines(child as never),
        ),
      );
    case 'table':
      return (block satisfies Table).children.flatMap((row) => {
        const [name, value] = row.children.map((cell) =>
          inlineText(cell).replaceAll(EDGE, '').trim(),
        );
        return name && value !== undefined ? [rowLine(name, value)] : [];
      });
    default:
      return [];
  }
}

/**
 * The header a document opens with. Each field counts once, where it is
 * first written. Fields share a line when an editor kept them on one, such as
 * `Type: Guide · Status: Active`, but the line has to start with one: a
 * sentence that mentions an owner is not a header.
 */
export function readHeader(
  markdown: string | Root,
  fields: readonly { readonly name: string }[],
): DocumentHeader {
  return headerOf(
    markdownTree(markdown).children.slice(0, HEADER_BLOCKS).map(blockLines),
    fields,
  );
}

/** The header in a document's opening, given as the lines of each block. */
export function headerOf(
  blocks: readonly (readonly string[])[],
  fields: readonly { readonly name: string }[],
): DocumentHeader {
  const names = new Map(fields.map(({ name }) => [folded(name), name]));
  const field = new RegExp(
    `(?<![\\p{L}\\p{N}])(${[...names.values()]
      .sort((left, right) => right.length - left.length)
      .map(escaped)
      .join('|')})[\\s${EDGE}]*:`,
    'giu',
  );
  const header = new Map<string, string>();
  for (const lines of blocks) {
    for (const line of lines) {
      const found = [...line.matchAll(field)];
      if (/[\p{L}\p{N}]/u.test(line.slice(0, found[0]?.index))) {
        continue;
      }
      found.forEach((match, index) => {
        const name = names.get(folded(match[1] ?? ''));
        if (name !== undefined && !header.has(name)) {
          header.set(
            name,
            line
              .slice(match.index + match[0].length, found[index + 1]?.index)
              .replaceAll(EDGE, '')
              .replace(/^\s+|[\s·•|;,]+$/gu, '')
              .replace(/\s+/gu, ' '),
          );
        }
      });
    }
  }
  return header;
}

/**
 * A short line of a name and its value, such as `Last edits: May 2026`: what
 * editors write among a header's lines beyond those the project lists.
 */
const NAMED_VALUE = /^[^:]{1,40}:\s*\S/u;
const NAMED_VALUE_CHARACTERS = 60;

const namesValues = (block: Root['children'][number]) => {
  const lines = blockLines(block)
    .map((line) => line.replaceAll(EDGE, '').trim())
    .filter((line) => line.length > 0);
  return (
    lines.length > 0 &&
    lines.every(
      (line) => line.length <= NAMED_VALUE_CHARACTERS && NAMED_VALUE.test(line),
    )
  );
};

/**
 * Where the header stands among a text's blocks: from the first block that
 * holds one of its lines to the first after it that is not of the header.
 * Nothing for a text without one.
 */
export function headerBlocks(
  tree: Root,
  fields: readonly { readonly name: string }[],
): { readonly start: number; readonly end: number } | undefined {
  const opening = tree.children.slice(0, HEADER_BLOCKS);
  const start = opening.findIndex((block) => holdsLine(block, fields));
  if (start < 0) {
    return undefined;
  }
  const after = opening.findIndex(
    (block, index) =>
      index > start && !holdsLine(block, fields) && !namesValues(block),
  );
  return { start, end: after < 0 ? opening.length : after };
}

const holdsLine = (
  block: Root['children'][number],
  fields: readonly { readonly name: string }[],
) => headerOf([blockLines(block)], fields).size > 0;
