import { describe, expect, it } from 'vitest';

import { readXlsx } from '../sheet/read-xlsx.js';
import {
  createXlsxFixture,
  type XlsxFixture,
} from '../test-support/create-xlsx-fixture.js';
import type { CompanyFact } from '../store/company-fact.js';
import { readCompanyFacts } from './read-company-facts.js';

function read(fixture: XlsxFixture, previous: readonly CompanyFact[] = []) {
  return readCompanyFacts(
    readXlsx(createXlsxFixture(fixture)),
    new Map(previous.map((fact) => [fact.key, fact])),
  );
}

const PREVIOUS: CompanyFact[] = [
  { key: 'shop.hours', value: '10–20', type: 'text', section: 'Shop' },
  { key: 'shop.site', value: 'https://a.test', type: 'url', section: 'Shop' },
];

describe('readCompanyFacts', () => {
  it('reads each visible tab under its header and leaves hidden ones out', () => {
    const { facts, problems } = read({
      sheets: [
        {
          name: 'Shipping',
          hiddenRows: [4],
          hiddenColumns: ['D'],
          cells: {
            A1: ' key ',
            B1: 'VALUE',
            C1: 'Description',
            D1: 'Notes',
            E1: 'Value (es)',
            A2: 'shipping.spain.free_from',
            B2: { value: 95, format: '0" €"' },
            C2: 'Free shipping from',
            D2: 'hidden note',
            A3: 'shipping.pickup.hold',
            A4: 'shipping.hidden',
            B4: 'not a fact',
            E5: 'only a column facts do not read',
            A6: 'shipping.days.weekday',
            B6: 'Mon–Sat',
            A7: 'shipping.days.weekend',
          },
          merges: ['B6:B8'],
        },
        {
          name: 'Shop',
          cells: {
            B2: 'Type',
            C2: 'Key',
            D2: 'Value',
            B3: 'url',
            C3: 'shop.site',
            D3: 'https://shop.test/a',
            B4: 'IBAN',
            C4: 'shop.iban',
            D4: 'GB82 WEST 1234 5698 7654 32',
          },
        },
        { name: 'Notes', hidden: true, cells: { A1: 'anything' } },
        { name: 'Empty' },
      ],
    });

    expect(problems).toEqual([]);
    expect(facts).toEqual([
      {
        key: 'shipping.days.weekday',
        value: 'Mon–Sat',
        type: 'text',
        section: 'Shipping',
      },
      {
        key: 'shipping.days.weekend',
        value: 'Mon–Sat',
        type: 'text',
        section: 'Shipping',
      },
      {
        key: 'shipping.pickup.hold',
        value: null,
        type: 'text',
        section: 'Shipping',
      },
      {
        key: 'shipping.spain.free_from',
        value: '95 €',
        type: 'text',
        section: 'Shipping',
        description: 'Free shipping from',
      },
      {
        key: 'shop.iban',
        value: 'GB82 WEST 1234 5698 7654 32',
        type: 'iban',
        section: 'Shop',
      },
      {
        key: 'shop.site',
        value: 'https://shop.test/a',
        type: 'url',
        section: 'Shop',
      },
    ]);
  });

  it.each([
    [
      'a tab without a Value column',
      { A1: 'Key', B1: 'Amount', A2: 'shop.hours' },
      'missing_column',
    ],
    [
      'a column named twice',
      { A1: 'Key', B1: 'Value', C1: 'value', A2: 'shop.hours' },
      'repeated_column',
    ],
  ])('keeps every previous fact for %s', (_, cells, reason) => {
    const reading = read(
      {
        sheets: [
          { name: 'Shop', cells: { A1: 'Key', B1: 'Value', A2: 'shop.x' } },
          { name: 'Broken', cells },
        ],
      },
      PREVIOUS,
    );

    expect(reading.facts).toEqual(PREVIOUS);
    expect(reading.problems).toEqual([
      { kind: 'structure', reason, section: 'Broken' },
    ]);
  });

  it('keeps the previous fact of a key whose row fails', () => {
    const { facts, problems } = read(
      {
        sheets: [
          {
            name: 'Shop',
            cells: {
              A1: 'Key',
              B1: 'Value',
              C1: 'Type',
              A2: 'shop.hours',
              B2: 'x'.repeat(501),
              A3: 'shop.site',
              B3: 'ftp://shop.test',
              C3: 'url',
              A4: 'shop.today',
              B4: { value: 46000, formula: 'TODAY()', format: 'yyyy-mm-dd' },
              A5: 'shop.draw',
              B5: { value: 1, formula: '_xlfn.RANDARRAY(1)' },
              A6: 'shop.ratio',
              B6: { formula: '1/0', error: '#DIV/0!' },
              A7: 'shop.mail',
              B7: 'not an address',
              C7: 'email',
              A8: 'shop.phone',
              B8: '+34 600',
              C8: 'phone',
              A9: 'Shop Hours',
              B9: 'x',
              B10: 'a value without a key',
              A11: 'shop.twice',
              B11: '1',
              A12: 'shop.twice',
              B12: '2',
              A13: 'shop.label',
              B13: {
                value: 'Open',
                formula: `IF('Old NOW (x)'!A1="NOW()","Open","Open")`,
              },
              A14: 'shop.emoji',
              B14: '😀'.repeat(500),
              A15: 'shop.www.home',
              B15: 'x',
              A16: 'shop.contact',
              B16: 'mailto:info@shop.test',
              C16: 'email',
              A17: 'shop.sale',
              B17: { value: '', formula: 'IF(TODAY()>1,"","Sale")' },
            },
          },
        ],
      },
      PREVIOUS,
    );

    expect(facts).toEqual([
      {
        key: 'shop.emoji',
        value: '😀'.repeat(500),
        type: 'text',
        section: 'Shop',
      },
      PREVIOUS[0],
      { key: 'shop.label', value: 'Open', type: 'text', section: 'Shop' },
      PREVIOUS[1],
    ]);
    expect(problems).toEqual(
      (
        [
          [2, 'shop.hours', 'too_long'],
          [3, 'shop.site', 'wrong_type'],
          [4, 'shop.today', 'volatile'],
          [5, 'shop.draw', 'volatile'],
          [6, 'shop.ratio', 'error'],
          [7, 'shop.mail', 'wrong_type'],
          [8, 'shop.phone', 'unknown_type'],
          [9, undefined, 'malformed_key'],
          [10, undefined, 'no_key'],
          [11, 'shop.twice', 'repeated_key'],
          [12, 'shop.twice', 'repeated_key'],
          [15, undefined, 'malformed_key'],
          [16, 'shop.contact', 'wrong_type'],
          [17, 'shop.sale', 'volatile'],
        ] as const
      ).map(([row, key, reason]) => ({
        kind: 'row',
        section: 'Shop',
        row,
        ...(key === undefined ? {} : { key }),
        reason,
      })),
    );
  });

  it('reads nothing from a workbook cut short', () => {
    const cells: Record<string, string> = { A1: 'Key', B1: 'Value' };
    for (let row = 2; row <= 2_001; row += 1) {
      cells[`A${row}`] = `shop.row_${row}`;
    }

    expect(read({ sheets: [{ name: 'Shop', cells }] }, PREVIOUS)).toEqual({
      facts: PREVIOUS,
      problems: [{ kind: 'structure', reason: 'cut_short' }],
    });
  });
});
