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
import { formulaFunctions } from '../sheet/formula.js';
import type { SheetCell, WorkbookData } from '../sheet/workbook.js';

/** `shipping.spain.free_from`: two or more parts joined by `.`. */
export const FACT_KEY = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/u;

const FACT_TYPES = ['text', 'url', 'email', 'iban'] as const;
type FactType = (typeof FACT_TYPES)[number];

export interface Fact {
  readonly key: string;
  /** As the sheet shows it; `null` when the sheet says it has none now. */
  readonly value: string | null;
  readonly type: FactType;
  /** The tab it is on. */
  readonly section: string;
  readonly description?: string;
}

type RowReason =
  | 'no_key'
  | 'malformed_key'
  | 'repeated_key'
  | 'too_long'
  | 'error'
  | 'volatile'
  | 'unknown_type'
  | 'wrong_type';

type FactsProblem =
  | {
      readonly kind: 'structure';
      readonly reason: 'cut_short' | 'missing_column' | 'repeated_column';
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

export interface FactsReading {
  readonly facts: readonly Fact[];
  readonly problems: readonly FactsProblem[];
}

const MAX_VALUE_CHARACTERS = 500;
const COLUMNS = ['key', 'value', 'type', 'description'] as const;
type Column = (typeof COLUMNS)[number];
/** Functions whose result changes at every export. */
const VOLATILE = new Set(['NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY']);

function ascending(left: Fact, right: Fact): number {
  return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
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

function ofType(type: FactType, value: string): boolean {
  switch (type) {
    case 'text':
      return true;
    case 'url':
      return (
        isAllowedLinkUrl(value) &&
        /^https?:\/\//iu.test(value) &&
        URL.canParse(value)
      );
    case 'email':
      return EMAIL.test(value);
    case 'iban':
      return isIban(value);
  }
}

function isFactType(value: string): value is FactType {
  return (FACT_TYPES as readonly string[]).includes(value);
}

interface Row {
  readonly section: string;
  readonly row: number;
  readonly cells: Partial<Record<Column, SheetCell>>;
}

/**
 * Each section's rows under its header, or the structure's problems. A
 * header names each column it knows once, `Key` and `Value` always.
 */
function rowsOf(workbook: WorkbookData): {
  rows: Row[];
  problems: FactsProblem[];
} {
  const problems: FactsProblem[] = [];
  if (
    workbook.omittedSheets > 0 ||
    workbook.sheets.some((sheet) => sheet.truncatedAfterRow !== undefined)
  ) {
    problems.push({ kind: 'structure', reason: 'cut_short' });
  }
  const rows: Row[] = [];
  for (const sheet of workbook.sheets) {
    const filled = sheet.cells.filter((cell) => cell.text !== '');
    const first = filled[0];
    if (first === undefined) {
      continue;
    }
    const columns = new Map<Column, number>();
    for (const cell of filled.filter((cell) => cell.row === first.row)) {
      const label = cell.text.trim().toLowerCase();
      const name = COLUMNS.find((column) => column === label);
      if (name === undefined) {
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
    if (!columns.has('key') || !columns.has('value')) {
      problems.push({
        kind: 'structure',
        reason: 'missing_column',
        section: sheet.name,
      });
    }
    const byRow = new Map<number, Row>();
    for (const cell of filled) {
      const column = COLUMNS.find((name) => columns.get(name) === cell.column);
      if (cell.row === first.row || column === undefined) {
        continue;
      }
      const row = byRow.get(cell.row) ?? {
        section: sheet.name,
        row: cell.row + 1,
        cells: {},
      };
      row.cells[column] = cell;
      byRow.set(cell.row, row);
    }
    rows.push(...byRow.values());
  }
  return { rows, problems };
}

/** A row's fact, or what keeps it from being one; a row with a key. */
function factOf(row: Row, key: string): Fact | RowReason {
  const { value, type, description } = row.cells;
  if (!FACT_KEY.test(key)) {
    return 'malformed_key';
  }
  const typeName = type?.text.trim().toLowerCase() || 'text';
  if (!isFactType(typeName)) {
    return 'unknown_type';
  }
  const fact = {
    key,
    value: value?.text ?? null,
    type: typeName,
    section: row.section,
    ...(description ? { description: description.text } : {}),
  };
  if (value === undefined) {
    return fact;
  }
  if (value.kind === 'error') {
    return 'error';
  }
  if (
    value.formula !== undefined &&
    formulaFunctions(value.formula).some((name) => VOLATILE.has(name))
  ) {
    return 'volatile';
  }
  if ([...value.text].length > MAX_VALUE_CHARACTERS) {
    return 'too_long';
  }
  if (!ofType(typeName, value.text)) {
    return 'wrong_type';
  }
  return fact;
}

/**
 * The facts a workbook gives, with what kept any of them from it. `previous`
 * is what the last publish had, by key.
 */
export function readFacts(
  workbook: WorkbookData,
  previous: ReadonlyMap<string, Fact> = new Map(),
): FactsReading {
  const { rows, problems } = rowsOf(workbook);
  if (problems.length > 0) {
    return { facts: [...previous.values()].sort(ascending), problems };
  }

  const keyOf = (row: Row) => row.cells.key?.text.trim() ?? '';
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + 1);
  }
  const facts = new Map<string, Fact>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === '' && row.cells.value === undefined) {
      continue;
    }
    const fact =
      key === ''
        ? 'no_key'
        : (counts.get(key) ?? 0) > 1 && FACT_KEY.test(key)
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
      ...(key === '' ? {} : { key }),
      reason: fact,
    });
    const kept = previous.get(key);
    if (kept !== undefined) {
      facts.set(key, kept);
    }
  }
  return { facts: [...facts.values()].sort(ascending), problems };
}
