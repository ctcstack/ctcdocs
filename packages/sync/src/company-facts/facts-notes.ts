/**
 * What content health says of company facts (ADR-060), as notes on the
 * documents they concern: on the sheet, why it gave no new facts or which
 * rows gave none; on a document, each reference that shows no value and
 * why, and each link whose text in Drive is not the value published.
 *
 * Notes name keys, tabs and rows, never a value.
 */
import type { NoteCode } from '../generation/notes.js';
import { plural } from '../plural.js';
import type { StoredCompanyFacts } from '../store/company-facts.js';
import type { FilledCompanyFacts } from './fill-company-facts.js';
import type {
  CompanyFact,
  CompanyFactsProblem,
} from '../store/company-fact.js';

export interface FactNote {
  readonly code: NoteCode;
  readonly detail: string;
}

/** How many problems or keys a note names before it counts the rest. */
const NAMED = 10;

const STRUCTURE: Readonly<
  Record<Extract<CompanyFactsProblem, { kind: 'structure' }>['reason'], string>
> = {
  cut_short: 'the sheet is longer than the site reads',
  missing_column: 'no Key or no Value column',
  repeated_column: 'a column named twice',
};

const ROW: Readonly<
  Record<Extract<CompanyFactsProblem, { kind: 'row' }>['reason'], string>
> = {
  no_key: 'a value without a key',
  malformed_key: 'a key that is not lowercase parts joined by dots',
  repeated_key: 'a key that appears twice',
  unknown_type: 'a type other than text, url, email or iban',
  error: 'a cell that shows an error',
  volatile: 'a formula that changes at every export',
  too_long: 'a value over 500 characters',
  wrong_type: 'a value that is not of its type',
};

const quoted = (name: string) => `“${name}”`;

/** The first items, then how many more. */
function listed(items: readonly string[], noun: string): string {
  const more = items.length - NAMED;
  return more > 0
    ? `${items.slice(0, NAMED).join('; ')}; and ${plural(more, `other ${noun}`)}`
    : items.join('; ');
}

function problemText(problem: CompanyFactsProblem): string {
  if (problem.kind === 'structure') {
    const where = problem.section ? `${quoted(problem.section)}: ` : '';
    return `${where}${STRUCTURE[problem.reason]}`;
  }
  const key = problem.key ? ` (${problem.key})` : '';
  return `${quoted(problem.section)} row ${String(problem.row)}${key}: ${ROW[problem.reason]}`;
}

/**
 * The notes on facts, by Drive file ID. `references` holds what each
 * published text names; `shown` gives the facts a document may show.
 */
export function companyFactsNotes(input: {
  readonly sheet: string;
  readonly stored: StoredCompanyFacts;
  readonly references: ReadonlyMap<
    string,
    Pick<FilledCompanyFacts, 'references' | 'malformed'>
  >;
  readonly shown: (
    fileId: string,
  ) => ReadonlyMap<string, CompanyFact> | undefined;
}): Map<string, FactNote[]> {
  const notes = new Map<string, FactNote[]>();
  const add = (fileId: string, code: NoteCode, items: readonly string[]) => {
    if (items.length > 0) {
      const sorted = [...new Set(items)].sort();
      notes.set(fileId, [
        ...(notes.get(fileId) ?? []),
        { code, detail: listed(sorted, 'key') },
      ]);
    }
  };

  const { problems, facts } = input.stored;
  const structure = problems.filter((problem) => problem.kind === 'structure');
  const rows = problems.filter((problem) => problem.kind === 'row');
  if (structure.length > 0) {
    notes.set(input.sheet, [
      {
        code: 'facts-not-applied',
        detail: listed(structure.map(problemText), 'problem'),
      },
    ]);
  }
  if (rows.length > 0) {
    notes.set(input.sheet, [
      ...(notes.get(input.sheet) ?? []),
      { code: 'fact-row-failed', detail: listed(rows.map(problemText), 'row') },
    ]);
  }

  for (const [fileId, found] of input.references) {
    if (fileId === input.sheet) {
      continue;
    }
    const shown = input.shown(fileId);
    const unknown = [...found.malformed];
    const empty: string[] = [];
    const kept: string[] = [];
    const differs: string[] = [];
    for (const { key, form, text } of found.references) {
      const fact = facts.get(key);
      if (fact === undefined) {
        unknown.push(key);
      } else if (fact.value === null) {
        empty.push(key);
      } else if (shown === undefined) {
        kept.push(key);
      } else if (form === 'link' && text?.trim() !== fact.value) {
        differs.push(key);
      }
    }
    add(fileId, 'fact-unknown', unknown);
    add(fileId, 'fact-no-value', empty);
    add(fileId, 'fact-not-shown', kept);
    add(fileId, 'fact-link-text-differs', differs);
  }
  return notes;
}
