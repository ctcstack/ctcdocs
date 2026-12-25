/**
 * The header a project's documents open with (ADR-061), lines such as
 * `Status: Active`: how it is read from a document's text, and where it ends.
 * The lines' names are the project's.
 *
 * It stands at the start: after headings, and after text no heading follows,
 * such as a subtitle. A line of a later section that uses the same words is
 * that section's text.
 */
import type { Nodes, Root } from 'mdast';

import { escaped, folded } from './match-words.js';
import { markdownTree } from './parse-markdown.js';

/** A header line's value by the line's name, as the project spells it. */
export type DocumentHeader = ReadonlyMap<string, string>;

/**
 * How many blocks of text a document may open with, its header among them.
 * What holds no text does not count, nor does a heading.
 */
const HEADER_BLOCKS = 12;

/** A block of a document's opening, as its header is looked for in it. */
export interface OpeningBlock {
  /**
   * `text` and `table` are what a header is written in; `other` is text it
   * is not written in, such as code. A picture, a rule or an empty paragraph
   * is `nothing`.
   */
  readonly kind: 'heading' | 'text' | 'table' | 'other' | 'nothing';
  readonly lines: readonly string[];
}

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
 * The lines of what a header may be written in: a paragraph, or several
 * lines in one, a list, or a table of names and values.
 */
function linesOf(node: Nodes): string[] {
  switch (node.type) {
    case 'paragraph':
      return inlineText(node).split('\n');
    case 'list':
    case 'listItem':
      return node.children.flatMap(linesOf);
    case 'table':
      return node.children.flatMap((row) => {
        const [name, value] = row.children.map((cell) =>
          shown(inlineText(cell)),
        );
        return name && value !== undefined ? [rowLine(name, value)] : [];
      });
    default:
      return [];
  }
}

function openingBlock(node: Root['children'][number]): OpeningBlock {
  switch (node.type) {
    case 'heading':
      return { kind: 'heading', lines: [] };
    case 'paragraph':
    case 'list':
      return { kind: 'text', lines: linesOf(node) };
    case 'table':
      return { kind: 'table', lines: linesOf(node) };
    case 'html':
    case 'definition':
    case 'thematicBreak':
      return { kind: 'nothing', lines: [] };
    default:
      return { kind: 'other', lines: [] };
  }
}

/** A line as a reader sees it. */
const shown = (line: string) => line.replaceAll(EDGE, '').trim();

/**
 * Reads the fields a line holds. Fields share a line when an editor kept
 * them on one, such as `Type: Guide · Status: Active`, but the line has to
 * start with one: a sentence that mentions an owner is not a header.
 */
function fieldReader(fields: readonly { readonly name: string }[]) {
  const names = new Map(fields.map(({ name }) => [folded(name), name]));
  const field = new RegExp(
    `(?<![\\p{L}\\p{N}])(${[...names.values()]
      .sort((left, right) => right.length - left.length)
      .map(escaped)
      .join('|')})[\\s${EDGE}]*:`,
    'giu',
  );
  return (line: string): (readonly [name: string, value: string])[] => {
    const found = [...line.matchAll(field)];
    if (/[\p{L}\p{N}]/u.test(line.slice(0, found[0]?.index))) {
      return [];
    }
    return found.flatMap((match, index) => {
      const name = names.get(folded(match[1] ?? ''));
      const value = line
        .slice(match.index + match[0].length, found[index + 1]?.index)
        .replaceAll(EDGE, '')
        .replace(/^\s+|[\s·•|;,]+$/gu, '')
        .replace(/\s+/gu, ' ');
      return name === undefined ? [] : [[name, value] as const];
    });
  };
}

/**
 * A short line of a name and its value, such as `Last edits: May 2026`: what
 * editors write among a header's lines beyond those the project lists. One
 * that ends as a sentence does is text, as is a time or an address.
 */
const NAMED_VALUE = /^[^:]{1,40}:(?:\s+\S|\p{L})(?:.*[^.!?…])?$/u;
const NAMED_VALUE_CHARACTERS = 60;

const namesValue = (line: string) =>
  line.length <= NAMED_VALUE_CHARACTERS && NAMED_VALUE.test(line);

interface FoundHeader {
  /** Each field counts once, where it is first written. */
  readonly header: DocumentHeader;
  /** The blocks it takes: from the first, to the one after the last. */
  readonly start: number;
  readonly end: number;
  /** Text an editor wrote right under it, in the same paragraph. */
  readonly under: readonly string[];
}

/** The header a document opens with, or nothing for one without. */
function findHeader(
  blocks: Iterable<OpeningBlock>,
  fields: readonly { readonly name: string }[],
): FoundHeader | undefined {
  const fieldsOf = fieldReader(fields);
  const header = new Map<string, string>();
  let start: number | undefined;
  let end = 0;
  let under: string[] = [];
  let texts = 0;
  let index = -1;
  for (const { kind, lines: written } of blocks) {
    index += 1;
    if (kind === 'heading') {
      // Headings may stand before the header; after any text, one ends it.
      if (texts > 0) {
        break;
      }
      continue;
    }
    const lines = written.filter((line) => shown(line).length > 0);
    if (kind === 'nothing' || (kind !== 'other' && lines.length === 0)) {
      continue;
    }
    texts += 1;
    if (texts > HEADER_BLOCKS) {
      break;
    }
    const found = lines.map(fieldsOf);
    const last = found.findLastIndex((values) => values.length > 0);
    // A table's first row alone names its columns: `Owner`, `Task`.
    if (last > 0 || (last === 0 && !(kind === 'table' && lines.length > 1))) {
      for (const [name, value] of found.flat()) {
        if (!header.has(name)) {
          header.set(name, value);
        }
      }
      start ??= index;
      end = index + 1;
      under =
        kind === 'text'
          ? lines
              .slice(last + 1)
              .map(shown)
              .filter((line) => !namesValue(line))
          : [];
    } else if (start !== undefined) {
      if (kind === 'other' || !lines.map(shown).every(namesValue)) {
        break;
      }
      end = index + 1;
    }
  }
  return start === undefined ? undefined : { header, start, end, under };
}

const NO_HEADER: DocumentHeader = new Map();

/** The header a document's blocks open with; empty for one without. */
export const headerOf = (
  blocks: Iterable<OpeningBlock>,
  fields: readonly { readonly name: string }[],
): DocumentHeader => findHeader(blocks, fields)?.header ?? NO_HEADER;

/** The header a document's Markdown opens with; empty for one without. */
export const readHeader = (
  markdown: string | Root,
  fields: readonly { readonly name: string }[],
): DocumentHeader =>
  headerOf(markdownTree(markdown).children.map(openingBlock), fields);

/** A text's blocks around its header, or nothing for a text without one. */
export function aroundHeader(
  tree: Root,
  fields: readonly { readonly name: string }[],
) {
  const found = findHeader(tree.children.map(openingBlock), fields);
  return (
    found && {
      under: found.under,
      before: tree.children.slice(0, found.start),
      after: tree.children.slice(found.end),
    }
  );
}
