/**
 * The project's own rules, checked against what the site publishes
 * (ADR-061): the header each document opens with, what a title looks like,
 * and bank account numbers. The names and values come from the project's
 * `contentHealth`; a rule it does not set is not checked.
 *
 * Everything is read from the published text and the Drive name, so a check
 * needs no export and no second reading of Google Docs.
 */
import type {
  ContentHealthConfiguration,
  HeaderRule,
  TitleRule,
} from '@ctcstack/ctcdocs-core';
import type { List, Nodes, Root, Table } from 'mdast';

import { countIbans } from '../iban.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import { plural } from '../plural.js';
import { plainText } from './near-duplicates.js';
import type { NoteCode } from './notes.js';

/** A header line's value by the line's name, as the project spells it. */
export type DocumentHeader = ReadonlyMap<string, string>;

/** What a published page holds that the project's rules are about. */
export interface RuledPage {
  readonly header: DocumentHeader;
  /** How many different bank account numbers its text holds. */
  readonly bankAccounts: number;
}

export interface RuleNote {
  readonly code: NoteCode;
  readonly detail?: string;
}

/**
 * How far into a document its header may be: past a title, a subtitle and a
 * logo, and before the text proper, whose sentences may use the same words.
 */
export const HEADER_BLOCKS = 12;

const folded = (value: string) =>
  value.normalize('NFC').toLocaleLowerCase('en');
/** A header line can run into the text after it; a note needs its start. */
const shortened = (value: string) => {
  const characters = [...value];
  return characters.length > 60
    ? `${characters.slice(0, 60).join('').trimEnd()}…`
    : value;
};
const quoted = (value: string) => `“${value}”`;
/** A hyphen stays as it is: with the `u` flag, escaping one is an error. */
const escaped = (value: string) =>
  value.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');

/** A pattern that is not part of a longer word, in any alphabet. */
const word = (pattern: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'iu');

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
  const tree =
    typeof markdown === 'string' ? parseMarkdown(markdown) : markdown;
  return headerOf(
    tree.children.slice(0, HEADER_BLOCKS).map(blockLines),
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

export function readRuledPage(
  tree: Root,
  rules: ContentHealthConfiguration,
): RuledPage {
  return {
    header: rules.header ? readHeader(tree, rules.header.fields) : new Map(),
    bankAccounts: rules.bankAccounts ? countIbans(plainText(tree)) : 0,
  };
}

/** Whether a text opens with an entry, whatever mark stands before it. */
function opensWith(value: string, entry: string): boolean {
  const at = word(escaped(entry)).exec(value)?.index;
  return at !== undefined && !/[\p{L}\p{N}]/u.test(value.slice(0, at));
}

/**
 * The listed value a header line starts with, whatever its case, and
 * whatever an editor added after it: `Draft (checked in May)` is a draft.
 * The longest that fits is meant, so `Active trial` is not `Active` where
 * the project lists both.
 */
function listedValue(
  value: string,
  listed: readonly string[],
): string | undefined {
  return [...listed]
    .sort((left, right) => right.length - left.length)
    .find((entry) => opensWith(value, entry));
}

/** Values that stand for no one yet. */
const NOBODY: ReadonlySet<string> = new Set([
  'n/a',
  'nobody',
  'none',
  'tba',
  'tbc',
  'tbd',
  'unassigned',
]);

/** Who answers for a document, from its header; `null` when it names no one. */
export function documentOwner(
  header: DocumentHeader | undefined,
  rule: HeaderRule,
): string | null {
  const owner = rule.owner === undefined ? undefined : header?.get(rule.owner);
  return owner && /\p{L}/u.test(owner) && !NOBODY.has(folded(owner))
    ? shortened(owner)
    : null;
}

function headerNotes(header: DocumentHeader, rule: HeaderRule): RuleNote[] {
  const notes: RuleNote[] = [];
  const { status } = rule;
  const given = status ? header.get(status.field) : undefined;
  if (status && given) {
    const listed = listedValue(given, [
      ...(rule.fields.find(({ name }) => name === status.field)?.values ?? []),
      ...status.offSite,
      ...status.review,
    ]);
    const among = (statuses: readonly string[]) =>
      listed !== undefined &&
      statuses.some((entry) => folded(entry) === folded(listed));
    const code = among(status.offSite)
      ? 'status-off-site'
      : among(status.review)
        ? 'status-review'
        : undefined;
    if (code) {
      notes.push({ code, detail: `${status.field}: ${shortened(given)}` });
    }
  }

  const missing = rule.fields.filter(({ name }) =>
    name === rule.owner
      ? documentOwner(header, rule) === null
      : !header.get(name),
  );
  const unlisted = rule.fields.flatMap(({ name, values }) => {
    const value = header.get(name);
    return value && values && !listedValue(value, values)
      ? [
          `${name} is ${quoted(shortened(value))}, not one of ${values.join(', ')}`,
        ]
      : [];
  });
  if (header.size === 0) {
    notes.push({ code: 'header-incomplete', detail: 'No header' });
  } else if (missing.length + unlisted.length > 0) {
    notes.push({
      code: 'header-incomplete',
      detail: [
        ...(missing.length > 0
          ? [`Missing: ${missing.map(({ name }) => name).join(', ')}`]
          : []),
        ...unlisted,
      ].join('; '),
    });
  }
  return notes;
}

/**
 * A day written in digits, or a year from 1990 to 2049. A year of two digits
 * makes a day only with two for the day and the month, or between slashes:
 * `1.2.34` is a version.
 */
const DATE = word(
  [
    '\\d{4}[./-]\\d{1,2}[./-]\\d{1,2}',
    '\\d{1,2}[./-]\\d{1,2}[./-]\\d{4}',
    '\\d{2}[.-]\\d{2}[.-]\\d{2}',
    '\\d{1,2}/\\d{1,2}/\\d{2}',
    '199\\d|20[0-4]\\d',
  ].join('|'),
);
/** Google's prefix for a copied file. */
const COPY_OF = /^copy of\s/iu;

/** What a title breaks of the project's rule, in words. */
export function titleProblems(title: string, rule: TitleRule): string[] {
  const problems: string[] = [];
  const label = [...rule.labels]
    .sort((left, right) => right.length - left.length)
    .find((candidate) => word(escaped(candidate)).exec(title)?.index === 0);
  if (COPY_OF.test(title)) {
    problems.push('Starts with “Copy of”');
  } else if (label === undefined) {
    problems.push('Does not start with a label from the list');
  } else {
    const start = `${label} ${rule.separator} `;
    if (!title.startsWith(start) || !title.slice(start.length).trim()) {
      problems.push(`Should start ${quoted(`${start}…`)}`);
    }
  }
  const date = rule.dates ? undefined : DATE.exec(title)?.[0];
  if (date) {
    problems.push(`Has a date: ${quoted(date)}`);
  }
  const avoided = rule.avoid.filter((entry) =>
    word(escaped(entry)).test(title),
  );
  if (avoided.length > 0) {
    problems.push(`Names ${avoided.map(quoted).join(', ')}`);
  }
  return problems;
}

/** A published page, as the rules read it. */
export interface RuledDocument {
  /** The name the site shows, without its order number. */
  readonly title: string;
  /** Whether it is a Google Doc, the one format a header is written in. */
  readonly googleDoc: boolean;
}

/** What each document breaks of the project's rules, by Drive file ID. */
export function contentRuleNotes(input: {
  readonly rules: ContentHealthConfiguration;
  /** Titles that open a folder, which carry no label. */
  readonly landingTitles: readonly string[];
  readonly documents: ReadonlyMap<string, RuledDocument>;
  /** What each page's text holds; a page nobody could read is absent. */
  readonly pages: ReadonlyMap<string, RuledPage>;
}): Map<string, RuleNote[]> {
  const { rules } = input;
  const landing = new Set(input.landingTitles.map(folded));
  const notes = new Map<string, RuleNote[]>();
  for (const [id, document] of input.documents) {
    const page = input.pages.get(id);
    const found: RuleNote[] = [];
    if (page && page.bankAccounts > 0) {
      found.push({
        code: 'bank-account',
        detail: plural(page.bankAccounts, 'account number'),
      });
    }
    if (page && rules.header && document.googleDoc) {
      found.push(...headerNotes(page.header, rules.header));
    }
    if (
      rules.titles &&
      !landing.has(folded(document.title)) &&
      // The title report's own check names these (ADR-024).
      !(document.googleDoc && COPY_OF.test(document.title))
    ) {
      const problems = titleProblems(document.title, rules.titles);
      if (problems.length > 0) {
        found.push({ code: 'title-rule', detail: problems.join('; ') });
      }
    }
    if (found.length > 0) {
      notes.set(id, found);
    }
  }
  return notes;
}

/**
 * Who answers for each Google Doc on the site, by Drive file ID, sorted;
 * `null` for one whose header names no one. Nothing when the project names no
 * owner line. Other formats have no header, so they are absent.
 */
export function documentOwners(input: {
  readonly rules: ContentHealthConfiguration;
  readonly documents: ReadonlyMap<string, RuledDocument>;
  readonly pages: ReadonlyMap<string, RuledPage>;
}): Record<string, string | null> | undefined {
  const rule = input.rules.header;
  if (rule?.owner === undefined) {
    return undefined;
  }
  return Object.fromEntries(
    [...input.documents]
      .filter(([id, { googleDoc }]) => googleDoc && input.pages.has(id))
      .map(
        ([id]) =>
          [id, documentOwner(input.pages.get(id)?.header, rule)] as const,
      )
      .sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}
