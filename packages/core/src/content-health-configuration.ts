/**
 * A project's own rules for its documents, which the content health page
 * checks (ADR-061): the lines a document opens with, what a title looks
 * like, whether a bank account number may stand on a page, and the folder
 * drafts wait in. The full index's filters read a document's type, status and
 * owner by the same rules (ADR-017).
 *
 * The platform knows how to read a header and check a title; every name and
 * value it checks against is the project's. A rule a project does not set is
 * not checked.
 */
import { isDriveFolderId } from './access-configuration.js';

/** One line of the header: `Status: Active`. */
export interface HeaderField {
  /** The line's name, before its colon. */
  readonly name: string;
  /** The values it may take, when the project lists them. */
  readonly values?: readonly string[];
}

export interface HeaderStatusRule {
  /** The header line that holds a document's status. */
  readonly field: string;
  /** Statuses a published document must not have, such as `Draft`. */
  readonly offSite: readonly string[];
  /** Statuses that ask for a review, such as `Needs Review`. */
  readonly review: readonly string[];
  /** Statuses of a document no longer in use, such as `Deprecated`. */
  readonly retired: readonly string[];
}

/** Someone who answers for documents, and how headers write their name. */
export interface HeaderOwner {
  readonly name: string;
  /**
   * What else a header's owner line may say for the same person or team; the
   * name itself counts in any letter case.
   */
  readonly spellings: readonly string[];
}

export interface HeaderRule {
  /** The lines every Google Doc opens with, in order. */
  readonly fields: readonly HeaderField[];
  /** The line that names who answers for the document. */
  readonly owner?: string;
  /** Owners written in more than one way; any other is taken as written. */
  readonly owners?: readonly HeaderOwner[];
  readonly status?: HeaderStatusRule;
}

export interface TitleRule {
  /** The labels a title starts with, such as `Policy`. */
  readonly labels: readonly string[];
  /** What stands between the label and the subject, a space on each side. */
  readonly separator: string;
  /** Whether a title may hold a year or a date. */
  readonly dates: boolean;
  /** Words a title leaves out, such as the names of clients. */
  readonly avoid: readonly string[];
}

/** The folder drafts wait in, outside what the site publishes. */
export interface DraftsRule {
  readonly folder: string;
  /** What the project calls it, which the page heads its list with. */
  readonly label: string;
}

export interface ContentHealthConfiguration {
  readonly header?: HeaderRule;
  readonly titles?: TitleRule;
  /** Whether a bank account number on a page is a mistake to fix. */
  readonly bankAccounts: boolean;
  readonly drafts?: DraftsRule;
}

/** No rule of its own: what a project that sets none has. */
export const NO_CONTENT_RULES: ContentHealthConfiguration = Object.freeze({
  bankAccounts: false,
});

type Fail = (path: string, expectation: string) => never;

function object(
  value: unknown,
  path: string,
  keys: readonly string[],
  fail: Fail,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'must be an object');
  }
  const source = value as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    // A misspelled rule would otherwise be a rule nobody checks.
    if (!keys.includes(key)) {
      fail(`${path}.${key}`, 'is not a known setting');
    }
  }
  return source;
}

function text(value: unknown, path: string, fail: Fail): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(path, 'must be a non-empty string');
  }
  return value.trim();
}

function flag(
  value: unknown,
  path: string,
  fallback: boolean,
  fail: Fail,
): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'boolean') {
    fail(path, 'must be true or false');
  }
  return value;
}

const folded = (value: string) => value.toLocaleLowerCase('en');

/** Distinct texts, compared without case, as the checks compare them. */
function texts(value: unknown, path: string, fail: Fail): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(path, 'must be a non-empty list');
  }
  const list = value.map((entry: unknown, index) =>
    text(entry, `${path}[${index}]`, fail),
  );
  if (new Set(list.map(folded)).size !== list.length) {
    fail(path, 'must not repeat a value');
  }
  return Object.freeze(list);
}

const optionalTexts = (value: unknown, path: string, fail: Fail) =>
  value === undefined ? Object.freeze([]) : texts(value, path, fail);

function headerOwners(
  value: unknown,
  path: string,
  fail: Fail,
): readonly HeaderOwner[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(path, 'must be a non-empty list');
  }
  const owners = value.map((entry: unknown, index): HeaderOwner => {
    const at = `${path}[${index}]`;
    const owner = object(entry, at, ['name', 'spellings'], fail);
    return {
      name: text(owner.name, `${at}.name`, fail),
      spellings: optionalTexts(owner.spellings, `${at}.spellings`, fail),
    };
  });
  const written = owners.flatMap(({ name, spellings }) => [name, ...spellings]);
  if (new Set(written.map(folded)).size !== written.length) {
    fail(path, 'must not write one name twice');
  }
  return Object.freeze(owners);
}

function headerRule(value: unknown, fail: Fail): HeaderRule {
  const path = 'contentHealth.header';
  const source = object(
    value,
    path,
    ['fields', 'owner', 'owners', 'status'],
    fail,
  );
  if (!Array.isArray(source.fields) || source.fields.length === 0) {
    fail(`${path}.fields`, 'must be a non-empty list');
  }
  const fields = source.fields.map((entry: unknown, index): HeaderField => {
    const at = `${path}.fields[${index}]`;
    const field = object(entry, at, ['name', 'values'], fail);
    const name = text(field.name, `${at}.name`, fail);
    if (name.includes(':')) {
      fail(`${at}.name`, 'must not contain a colon, which ends it');
    }
    return {
      name,
      ...(field.values === undefined
        ? {}
        : { values: texts(field.values, `${at}.values`, fail) }),
    };
  });
  if (new Set(fields.map(({ name }) => folded(name))).size !== fields.length) {
    fail(`${path}.fields`, 'must not repeat a name');
  }
  /** A field the rule names, as `fields` spells it. */
  const named = (given: unknown, at: string): HeaderField => {
    const name = text(given, at, fail);
    return (
      fields.find((field) => folded(field.name) === folded(name)) ??
      fail(at, `must be one of ${path}.fields`)
    );
  };

  let status: HeaderStatusRule | undefined;
  if (source.status !== undefined) {
    const at = `${path}.status`;
    const given = object(
      source.status,
      at,
      ['field', 'offSite', 'review', 'retired'],
      fail,
    );
    const field = named(given.field, `${at}.field`);
    const offSite = optionalTexts(given.offSite, `${at}.offSite`, fail);
    const review = optionalTexts(given.review, `${at}.review`, fail);
    const retired = optionalTexts(given.retired, `${at}.retired`, fail);
    const statuses = [...offSite, ...review, ...retired];
    if (statuses.length === 0) {
      fail(at, 'must list a status in offSite, review or retired');
    }
    const listed = field.values?.map(folded);
    for (const value of statuses) {
      if (listed && !listed.includes(folded(value))) {
        fail(at, `names "${value}", which ${field.name} may not be`);
      }
    }
    if (new Set(statuses.map(folded)).size !== statuses.length) {
      fail(
        at,
        'must not list one status in two of offSite, review and retired',
      );
    }
    status = { field: field.name, offSite, review, retired };
  }
  if (source.owners !== undefined && source.owner === undefined) {
    fail(`${path}.owners`, 'needs owner, the line the names are written on');
  }
  return {
    fields,
    ...(source.owner === undefined
      ? {}
      : { owner: named(source.owner, `${path}.owner`).name }),
    ...(source.owners === undefined
      ? {}
      : { owners: headerOwners(source.owners, `${path}.owners`, fail) }),
    ...(status ? { status } : {}),
  };
}

function titleRule(value: unknown, fail: Fail): TitleRule {
  const path = 'contentHealth.titles';
  const source = object(
    value,
    path,
    ['labels', 'separator', 'dates', 'avoid'],
    fail,
  );
  return {
    labels: texts(source.labels, `${path}.labels`, fail),
    separator:
      source.separator === undefined
        ? '—'
        : text(source.separator, `${path}.separator`, fail),
    dates: flag(source.dates, `${path}.dates`, true, fail),
    avoid: optionalTexts(source.avoid, `${path}.avoid`, fail),
  };
}

function draftsRule(value: unknown, fail: Fail): DraftsRule {
  const path = 'contentHealth.drafts';
  const source = object(value, path, ['folder', 'label'], fail);
  if (!isDriveFolderId(source.folder)) {
    fail(`${path}.folder`, 'must be a Drive folder ID');
  }
  return {
    folder: source.folder,
    label: text(source.label, `${path}.label`, fail),
  };
}

export function parseContentHealthConfiguration(
  value: unknown,
  fail: Fail,
): ContentHealthConfiguration {
  if (value === undefined) {
    return NO_CONTENT_RULES;
  }
  const source = object(
    value,
    'contentHealth',
    ['header', 'titles', 'bankAccounts', 'drafts'],
    fail,
  );
  return {
    ...(source.header === undefined
      ? {}
      : { header: headerRule(source.header, fail) }),
    ...(source.titles === undefined
      ? {}
      : { titles: titleRule(source.titles, fail) }),
    bankAccounts: flag(
      source.bankAccounts,
      'contentHealth.bankAccounts',
      false,
      fail,
    ),
    ...(source.drafts === undefined
      ? {}
      : { drafts: draftsRule(source.drafts, fail) }),
  };
}
