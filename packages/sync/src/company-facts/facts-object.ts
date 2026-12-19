/**
 * The project's company facts as the store keeps them (ADR-060): one object,
 * `facts/<hash>.json`, named by the hash of its canonical bytes, so an
 * unchanged reading is one object and a publish over it writes nothing. It
 * holds the facts and what the reading found wrong, which content health
 * shows until the sheet is read again.
 */
import { z } from 'zod';

import { canonicalJson, sha256Hex } from '../store/canonical.js';
import { factsKey } from '../store/layout.js';
import {
  type CompanyFact,
  COMPANY_FACT_TYPES,
  type CompanyFactsProblem,
  type CompanyFactsReading,
  isCompanyFactKey,
  ROW_REASONS,
  STRUCTURE_REASONS,
} from './read-company-facts.js';

const factsObjectSchema = z
  .object({
    facts: z.array(
      z
        .object({
          key: z.string().refine(isCompanyFactKey),
          value: z.string().nullable(),
          type: z.enum(COMPANY_FACT_TYPES),
          section: z.string(),
          description: z.string().optional(),
        })
        .strict(),
    ),
    problems: z.array(
      z.discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('structure'),
            reason: z.enum(STRUCTURE_REASONS),
            section: z.string().optional(),
          })
          .strict(),
        z
          .object({
            kind: z.literal('row'),
            section: z.string(),
            row: z.number().int().positive(),
            key: z.string().optional(),
            reason: z.enum(ROW_REASONS),
          })
          .strict(),
      ]),
    ),
  })
  .strict();

export class CompanyFactsError extends Error {
  override readonly name = 'CompanyFactsError';
}

/** What an object holds: its facts by key, and its problems. */
export interface StoredCompanyFacts {
  readonly facts: ReadonlyMap<string, CompanyFact>;
  readonly problems: readonly CompanyFactsProblem[];
}

/** What an object holds; the error names no value. */
export function parseCompanyFacts(value: unknown): StoredCompanyFacts {
  const parsed = factsObjectSchema.safeParse(value);
  if (!parsed.success) {
    throw new CompanyFactsError(
      'The company facts object does not have its shape.',
    );
  }
  return {
    facts: new Map(
      parsed.data.facts.map((fact) => [fact.key, fact as CompanyFact]),
    ),
    problems: parsed.data.problems as CompanyFactsProblem[],
  };
}

/** The object for a reading, in the order `readCompanyFacts` gives it. */
export async function companyFactsObject(
  reading: CompanyFactsReading,
): Promise<{ key: string; bytes: Uint8Array }> {
  const bytes = canonicalJson({
    facts: reading.facts,
    problems: reading.problems,
  });
  return { key: factsKey(await sha256Hex(bytes)), bytes };
}
