/**
 * The project's company facts as the store keeps them (ADR-060): one object,
 * `facts/<hash>.json`, named by the hash of its canonical bytes, so equal
 * facts are one object and a publish over unchanged facts writes nothing.
 */
import { z } from 'zod';

import { canonicalJson, sha256Hex } from '../store/canonical.js';
import { factsKey } from '../store/layout.js';
import {
  type CompanyFact,
  COMPANY_FACT_TYPES,
  isCompanyFactKey,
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
  })
  .strict();

export class CompanyFactsError extends Error {
  override readonly name = 'CompanyFactsError';
}

/** The facts an object holds, by key; the error names no value. */
export function parseCompanyFacts(value: unknown): Map<string, CompanyFact> {
  const parsed = factsObjectSchema.safeParse(value);
  if (!parsed.success) {
    throw new CompanyFactsError(
      'The company facts object does not have its shape.',
    );
  }
  return new Map(
    parsed.data.facts.map((fact) => [fact.key, fact as CompanyFact]),
  );
}

/** The object for `facts`, sorted by key as `readCompanyFacts` gives them. */
export async function companyFactsObject(
  facts: readonly CompanyFact[],
): Promise<{ key: string; bytes: Uint8Array }> {
  const bytes = canonicalJson({ facts });
  return { key: factsKey(await sha256Hex(bytes)), bytes };
}
