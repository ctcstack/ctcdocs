/**
 * The project's facts, read from the spreadsheet it names (ADR-060).
 *
 * The workbook is the one the site publishes (ADR-046), so hidden tabs, rows
 * and columns are already left out: hidden is not a fact. Each visible tab
 * that holds anything is a section headed by its first non-empty row.
 *
 * A broken structure keeps every previous fact; a failed row keeps that
 * key's previous fact. The result is a pure function of the workbook and the
 * previous facts, sorted by key.
 */
import { isAllowedLinkUrl } from '../conversion/url-policy.js';
import { compareText } from '../planning/plan-run.js';
import { formulaFunctions } from '../sheet/formula.js';
import { cellKey, SheetGrid } from '../sheet/layout.js';
import type { SheetCell, WorkbookData } from '../sheet/workbook.js';

const KEY = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/u;

/**
 * Whether a key has the shape of one: `delivery.free_from`, two or more parts
 * of lowercase letters, digits and `_` joined by `.`. No part is `www`, which
 * Markdown would read in `{fact:<key>}` as the start of a web address.
 */
export function isCompanyFactKey(key: string): boolean {
  return KEY.test(key) && !key.split('.').includes('www');
}

export const COMPANY_FACT_TYPES = ['text', 'url', 'email', 'iban'] as const;
type CompanyFactType = (typeof COMPANY_FACT_TYPES)[number];

export interface CompanyFact {
  readonly key: string;
  /** As the sheet shows it; `null` when the sheet says it has none now. */
  readonly value: string | null;
  readonly type: CompanyFactType;
  /** The tab it is on. */
  readonly section: string;
  readonly description?: string;
}

/** Why a row gives no new value, in the order the checks run. */
export const ROW_REASONS = [
  'no_key',
  'malformed_key',
  'repeated_key',
  'unknown_type',
  'error',
  'volatile',
  'too_long',
  'wrong_type',
] as const;
type RowReason = (typeof ROW_REASONS)[number];

/** Why the sheet as a whole gives no new facts. */
export const STRUCTURE_REASONS = [
  'cut_short',
  'missing_column',
  'repeated_column',
] as const;

export type CompanyFactsProblem =
  | {
      readonly kind: 'structure';
      readonly reason: (typeof STRUCTURE_REASONS)[number];
      /** The tab, where one is at fault. */
      readonly section?: string;
    }
  | {
      readonly kind: 'row';
      readonly section: string;
      /** One-based, as the sheet numbers it. */
      readonly row: number;
      readonly key?: string;
      readonly reason: RowReason;
    };

export interface CompanyFactsReading {
  readonly facts: readonly CompanyFact[];
  readonly problems: readonly CompanyFactsProblem[];
}

const MAX_VALUE_CHARACTERS = 500;
const COLUMNS = ['key', 'value', 'type', 'description'] as const;
type Column = (typeof COLUMNS)[number];
/** Functions whose result changes at every export. */
const VOLATILE = new Set(['NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY']);

/** An address, with none of the parts a `mailto:` link would read. */
const EMAIL = /^[^\s@:/?#]+@[^\s@:/?#]+\.[^\s@:/?#]+$/u;
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u;

/** ISO 13616: the rearranged IBAN, letters as 10 to 35, is 1 mod 97. */
function isIban(value: string): boolean {
  const iban = value.replaceAll(' ', '');
  if (!IBAN.test(iban)) {
    return false;
  }
  let rest = 0;
  for (const character of iban.slice(4) + iban.slice(0, 4)) {
    const digits = /\d/u.test(character)
      ? character
      : String(character.charCodeAt(0) - 55);
    for (const digit of digits) {
      rest = (rest * 10 + Number(digit)) % 97;
    }
  }
  return rest === 1;
}

function ofType(type: CompanyFactType, value: string): boolean {
  switch (type) {
    case 'text':
      return true;
    case 'url':
      return isAllowedLinkUrl(value) && /^https?:\/\//iu.test(value);
    case 'email':
      return EMAIL.test(value);
    case 'iban':
      return isIban(value);
  }
}

function isFactType(value: string): value is CompanyFactType {
  return (COMPANY_FACT_TYPES as readonly string[]).includes(value);
}

interface Row {
  readonly section: string;
  /** One-based, as the sheet numbers it. */
  readonly row: number;
  readonly cells: Partial<Record<Column, SheetCell>>;
}

/**
 * Each section's rows under its header, or the structure's problems. A
 * header names each column it knows once, `Key` and `Value` always. A merged
 * cell counts for every row it covers, as the sheet shows it; a formula that
 * shows nothing still counts, so it is checked.
 */
function rowsOf(workbook: WorkbookData): {
  rows: Row[];
  problems: CompanyFactsProblem[];
} {
  const problems: CompanyFactsProblem[] = [];
  if (
    workbook.omittedSheets > 0 ||
    workbook.sheets.some((sheet) => sheet.truncatedAfterRow !== undefined)
  ) {
    problems.push({ kind: 'structure', reason: 'cut_short' });
  }
  const rows: Row[] = [];
  for (const sheet of workbook.sheets) {
    const header = sheet.cells.find((cell) => cell.text !== '')?.row;
    if (header === undefined) {
      continue;
    }
    const columns = new Map<Column, number>();
    for (const cell of sheet.cells) {
      const name = COLUMNS.find((column) => column === cell.text.toLowerCase());
      if (cell.row !== header || name === undefined) {
        continue;
      }
      if (columns.has(name)) {
        problems.push({
          kind: 'structure',
          reason: 'repeated_column',
          section: sheet.name,
        });
      }
      columns.set(name, cell.column);
    }
    const value = columns.get('value');
    if (!columns.has('key') || value === undefined) {
      problems.push({
        kind: 'structure',
        reason: 'missing_column',
        section: sheet.name,
      });
      continue;
    }
    const grid = new SheetGrid(sheet);
    // Each row that holds a cell of its own, in order: a key is one.
    const below = new Set(
      sheet.cells.filter((cell) => cell.row > header).map((cell) => cell.row),
    );
    for (const row of below) {
      const cells: Row['cells'] = {};
      for (const [name, column] of columns) {
        const cell =
          grid.shown(row, column) ?? grid.cells.get(cellKey(row, column));
        if (cell !== undefined) {
          cells[name] = cell;
        }
      }
      // A merged value's own cell names its row; the rows it covers need a key.
      if (cells.key?.text || grid.isAnchor(row, value)) {
        rows.push({ section: sheet.name, row: row + 1, cells });
      }
    }
  }
  return { rows, problems };
}

/** A row's fact, or what keeps it from being one; a row with a key. */
function factOf(row: Row, key: string): CompanyFact | RowReason {
  const { value, type, description } = row.cells;
  if (!isCompanyFactKey(key)) {
    return 'malformed_key';
  }
  const typeName = type?.text.toLowerCase() || 'text';
  if (!isFactType(typeName)) {
    return 'unknown_type';
  }
  if (value?.kind === 'error') {
    return 'error';
  }
  if (
    value?.formula !== undefined &&
    formulaFunctions(value.formula).some((name) => VOLATILE.has(name))
  ) {
    return 'volatile';
  }
  const text = value?.text || null;
  if (text !== null && [...text].length > MAX_VALUE_CHARACTERS) {
    return 'too_long';
  }
  if (text !== null && !ofType(typeName, text)) {
    return 'wrong_type';
  }
  return {
    key,
    value: text,
    type: typeName,
    section: row.section,
    ...(description?.text ? { description: description.text } : {}),
  };
}

/**
 * The facts a workbook gives, with what kept any of them from it. `previous`
 * is what the last publish had, by key.
 */
export function readCompanyFacts(
  workbook: WorkbookData,
  previous: ReadonlyMap<string, CompanyFact> = new Map(),
): CompanyFactsReading {
  const sorted = (facts: Iterable<CompanyFact>) =>
    [...facts].sort((left, right) => compareText(left.key, right.key));
  const { rows, problems } = rowsOf(workbook);
  if (problems.length > 0) {
    return { facts: sorted(previous.values()), problems };
  }

  const keyOf = (row: Row) => row.cells.key?.text ?? '';
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + 1);
  }
  const facts = new Map<string, CompanyFact>();
  for (const row of rows) {
    const key = keyOf(row);
    const fact =
      key === ''
        ? 'no_key'
        : (counts.get(key) ?? 0) > 1 && isCompanyFactKey(key)
          ? 'repeated_key'
          : factOf(row, key);
    if (typeof fact !== 'string') {
      facts.set(key, fact);
      continue;
    }
    problems.push({
      kind: 'row',
      section: row.section,
      row: row.row,
      // A malformed key may be a value typed in the wrong column.
      ...(isCompanyFactKey(key) ? { key } : {}),
      reason: fact,
    });
    const kept = previous.get(key);
    if (kept !== undefined) {
      facts.set(key, kept);
    }
  }
  return { facts: sorted(facts.values()), problems };
}
