/**
 * What a document says of itself by the project's rules (ADR-061): its type,
 * from the label its title starts with, and its status and owner, from its
 * header. The full index is filtered by them, and assistants list documents
 * by them (ADR-017, ADR-044). What a document does not say stays unsaid:
 * nothing is guessed from its folder or its text.
 *
 * `@ctcstack/ctcdocs-sync/labels`: web-standard only, so a project's build
 * and the publisher read documents alike.
 */
import type {
  ContentHealthConfiguration,
  HeaderRule,
  TitleRule,
} from '@ctcstack/ctcdocs-core';

import type { DocumentHeader } from '../markdown/document-header.js';
import { escaped, folded, shortened, word } from '../markdown/match-words.js';
import type { DocumentLabels } from '../store/page-facts.js';

export { readHeader } from '../markdown/document-header.js';
export type { DocumentLabels };

const longestFirst = (values: readonly string[]) =>
  [...values].sort((left, right) => right.length - left.length);

/** The label a title starts with, as the project lists it. */
export function titleLabel(title: string, rule: TitleRule): string | undefined {
  return longestFirst(rule.labels).find(
    (label) => word(escaped(label)).exec(title.normalize('NFC'))?.index === 0,
  );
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
export function listedValue(
  value: string,
  listed: readonly string[],
): string | undefined {
  return longestFirst(listed).find((entry) => opensWith(value, entry));
}

export interface DocumentStatus {
  /** As the project lists it. */
  readonly value: string;
  /** Which of the project's lists it is in. */
  readonly among?: 'offSite' | 'review' | 'retired';
}

/**
 * A document's status, from its header; none for a value the project lists
 * nowhere. Assistants are told which statuses there are, so none of them may
 * be whatever an editor typed.
 */
export function documentStatus(
  header: DocumentHeader | undefined,
  rule: HeaderRule,
): DocumentStatus | undefined {
  const { status } = rule;
  const given = status && header?.get(status.field);
  if (!status || !given) {
    return undefined;
  }
  const values = rule.fields.find(({ name }) => name === status.field)?.values;
  const listed = listedValue(given, [
    ...(values ?? []),
    ...status.offSite,
    ...status.review,
    ...status.retired,
  ]);
  if (listed === undefined) {
    return undefined;
  }
  const among = (['offSite', 'review', 'retired'] as const).find((list) =>
    status[list].some((entry) => folded(entry) === folded(listed)),
  );
  return { value: listed, ...(among ? { among } : {}) };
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

/**
 * Who answers for a document, from its header, by the name the project gives
 * them where it lists several spellings; `null` when it names no one.
 */
export function documentOwner(
  header: DocumentHeader | undefined,
  rule: HeaderRule,
): string | null {
  const owner = rule.owner === undefined ? undefined : header?.get(rule.owner);
  if (!owner || !/\p{L}/u.test(owner) || NOBODY.has(folded(owner))) {
    return null;
  }
  const listed = rule.owners?.find(({ name, spellings }) =>
    [name, ...spellings].some((entry) => folded(entry) === folded(owner)),
  );
  return listed?.name ?? shortened(owner);
}

/**
 * What a document says of itself, or nothing. Only a Google Doc has a
 * header; a document of another format has none to give.
 */
export function documentLabels(
  document: { readonly title: string; readonly header?: DocumentHeader },
  rules: ContentHealthConfiguration,
): DocumentLabels | undefined {
  const type = rules.titles && titleLabel(document.title, rules.titles);
  const status = rules.header && documentStatus(document.header, rules.header);
  const owner = rules.header && documentOwner(document.header, rules.header);
  const labels: DocumentLabels = {
    ...(type ? { type } : {}),
    ...(status ? { status: status.value } : {}),
    ...(status?.among === 'review' || status?.among === 'retired'
      ? { mark: status.among }
      : {}),
    ...(owner ? { owner } : {}),
  };
  return Object.keys(labels).length > 0 ? labels : undefined;
}
