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
import type { Root } from 'mdast';

import { countIbans } from '../iban.js';
import {
  type DocumentHeader,
  readHeader,
} from '../markdown/document-header.js';
import { escaped, folded, shortened, word } from '../markdown/match-words.js';
import { plural } from '../plural.js';
import {
  documentOwner,
  documentStatus,
  listedValue,
  titleLabel,
} from './document-labels.js';
import { plainText } from './near-duplicates.js';
import type { NoteCode } from './notes.js';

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

const quoted = (value: string) => `“${value}”`;

export function readRuledPage(
  tree: Root,
  rules: ContentHealthConfiguration,
): RuledPage {
  return {
    header: rules.header ? readHeader(tree, rules.header.fields) : new Map(),
    bankAccounts: rules.bankAccounts ? countIbans(plainText(tree)) : 0,
  };
}

function headerNotes(header: DocumentHeader, rule: HeaderRule): RuleNote[] {
  const notes: RuleNote[] = [];
  const status = documentStatus(header, rule);
  if (
    rule.status &&
    (status?.among === 'offSite' || status?.among === 'review')
  ) {
    const { field } = rule.status;
    notes.push({
      code: status.among === 'offSite' ? 'status-off-site' : 'status-review',
      detail: `${field}: ${shortened(header.get(field) ?? '')}`,
    });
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
  const label = titleLabel(title, rule);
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
