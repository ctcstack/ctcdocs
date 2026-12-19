/**
 * A company fact and what a reading of the sheet finds wrong (ADR-060), as
 * the store keeps them and every reader of the facts object reads them.
 * Web-standard only, and light: the site Worker reads facts with it.
 */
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
export type CompanyFactType = (typeof COMPANY_FACT_TYPES)[number];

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
export type RowReason = (typeof ROW_REASONS)[number];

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
