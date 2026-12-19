import { describe, expect, it } from 'vitest';

import { companyFactsNotes } from './facts-notes.js';
import { fillCompanyFacts } from './fill-company-facts.js';
import type { CompanyFact } from '../store/company-fact.js';

const fact = (key: string, value: string | null): CompanyFact => ({
  key,
  value,
  type: 'text',
  section: 'Shop',
});

const FACTS = new Map([
  ['shop.hours', fact('shop.hours', '10–20')],
  ['shop.closed', fact('shop.closed', null)],
]);

const found = (markdown: string) => fillCompanyFacts(markdown, undefined);

describe('companyFactsNotes', () => {
  it('notes the sheet’s problems and each reference that shows no value', () => {
    const notes = companyFactsNotes({
      sheet: 'sheet',
      stored: {
        facts: FACTS,
        problems: [
          { kind: 'structure', reason: 'missing_column', section: 'Prices' },
          ...Array.from({ length: 11 }, (_, index) => ({
            kind: 'row' as const,
            section: 'Shop',
            row: index + 2,
            key: 'shop.twice',
            reason: 'repeated_key' as const,
          })),
        ],
      },
      references: new Map([
        ['sheet', found('{fact:shop.gone}')],
        [
          'doc',
          found(
            '[10–20](#fact:shop.hours) [9–18](#fact:shop.hours) {fact:shop.closed} {fact:shop.gone} {fact:Bad}',
          ),
        ],
        ['other', found('{fact:shop.hours}')],
      ]),
      shown: (fileId) => (fileId === 'doc' ? FACTS : undefined),
    });

    expect(Object.fromEntries(notes)).toEqual({
      sheet: [
        {
          code: 'facts-not-applied',
          detail: '“Prices”: no Key or no Value column',
        },
        {
          code: 'fact-row-failed',
          detail: `${Array.from(
            { length: 10 },
            (_, index) =>
              `“Shop” row ${String(index + 2)} (shop.twice): a key that appears twice`,
          ).join('; ')}; and 1 other row`,
        },
      ],
      doc: [
        { code: 'fact-unknown', detail: 'shop.gone; {fact:Bad}' },
        { code: 'fact-no-value', detail: 'shop.closed' },
        { code: 'fact-link-text-differs', detail: 'shop.hours' },
      ],
      other: [{ code: 'fact-not-shown', detail: 'shop.hours' }],
    });
  });
});
