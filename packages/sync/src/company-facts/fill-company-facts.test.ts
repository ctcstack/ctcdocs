import fc from 'fast-check';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';

import { fillCompanyFacts } from './fill-company-facts.js';
import type { CompanyFact } from '../store/company-fact.js';

const text = (value: string | null) => ({ value, type: 'text' as const });

type Shown = Pick<CompanyFact, 'value' | 'type'>;

const VALUES = new Map<string, Shown>([
  ['shipping.free_from', text('100 €')],
  ['shop.closed', text(null)],
  ['shop.note', text('*bold* [x](javascript:alert(1)) <b>')],
  ['shop.site', { value: 'https://shop.test/a_b', type: 'url' }],
  ['shop.mail', { value: 'hi@shop.test', type: 'email' }],
]);

describe('fillCompanyFacts', () => {
  it('fills links and placeholders, and keeps what has no value', () => {
    const markdown = [
      'Free from [**95** €](#fact:shipping.free_from), or {fact:shipping.free\\_from}.',
      '',
      '[old](#fact:shop.closed), {fact:shop.closed}, [x](#fact:shop.gone) and {fact:shop.gone}.',
      '',
      'See [the {fact:shipping.free_from} offer](https://shop.test/).',
      '',
      '`{fact:shipping.free_from}` and [code](#fact:Not.A.Key) {fact:shop}',
      '',
      '```',
      '{fact:shipping.free_from}',
      '```',
      '',
      '[{fact:shop.note} ok](#fact:shop.gone)',
      '',
      '<table><tr><td rowspan="2"><a href="#fact:shipping.free_from">95 €</a></td><td>{fact:shop.note} <code>{fact:shop.note}</code></td></tr></table>',
    ].join('\n');

    const filled = fillCompanyFacts(markdown, VALUES);

    expect(filled.markdown).toBe(
      [
        'Free from [100 €](#fact:shipping.free_from), or [100 €](#fact:shipping.free_from).',
        '',
        '[old](#fact:shop.closed), {fact:shop.closed}, [x](#fact:shop.gone) and {fact:shop.gone}.',
        '',
        'See [the 100 € offer](https://shop.test/).',
        '',
        '`{fact:shipping.free_from}` and [code](#fact:Not.A.Key) {fact:shop}',
        '',
        '```',
        '{fact:shipping.free_from}',
        '```',
        '',
        '[\\*bold\\* \\[x\\](javascript:alert(1)) \\<b> ok](#fact:shop.gone)',
        '',
        '<table><tbody><tr><td rowspan="2"><a href="#fact:shipping.free_from">100 €</a></td><td><a href="#fact:shop.note">*bold* [x](javascript:alert(1)) &lt;b&gt;</a> <code>{fact:shop.note}</code></td></tr></tbody></table>',
        '',
      ].join('\n'),
    );
    expect(filled.references).toEqual([
      { key: 'shipping.free_from', form: 'link', text: '95 €' },
      { key: 'shipping.free_from', form: 'placeholder' },
      { key: 'shop.closed', form: 'link', text: 'old' },
      { key: 'shop.closed', form: 'placeholder' },
      { key: 'shop.gone', form: 'link', text: 'x' },
      { key: 'shop.gone', form: 'placeholder' },
      { key: 'shipping.free_from', form: 'placeholder' },
      { key: 'shop.gone', form: 'link', text: '{fact:shop.note} ok' },
      { key: 'shop.note', form: 'placeholder' },
      { key: 'shipping.free_from', form: 'link', text: '95 €' },
      { key: 'shop.note', form: 'placeholder' },
    ]);
    expect(filled.malformed).toEqual(['#fact:Not.A.Key', '{fact:shop}']);
  });

  it('writes a value as text, never as markup', () => {
    const tree = unified()
      .use(remarkParse)
      .parse(
        fillCompanyFacts(
          '{fact:shop.note}\n\n[See {fact:shop.note}](https://a.test)',
          VALUES,
        ).markdown,
      );

    expect(tree.children).toMatchObject([
      {
        type: 'paragraph',
        children: [
          {
            type: 'link',
            url: '#fact:shop.note',
            children: [{ type: 'text', value: VALUES.get('shop.note')?.value }],
          },
        ],
      },
      {
        type: 'paragraph',
        children: [
          {
            type: 'link',
            url: 'https://a.test',
            children: [
              {
                type: 'text',
                value: `See ${VALUES.get('shop.note')?.value}`,
              },
            ],
          },
        ],
      },
    ]);
  });

  it('shows a value on the page as text, or a link to its address', () => {
    const markdown = [
      '[95 €](#fact:shipping.free_from), {fact:shop.site}, [mail](#fact:shop.mail), [x](#fact:shop.closed)',
      '',
      '[See {fact:shop.mail}](https://a.test)',
      '',
      '<table><tr><td><a href="#fact:shipping.free_from">95 €</a> {fact:shop.site} <a href="#fact:shop.mail">mail</a></td></tr></table>',
    ].join('\n');

    expect(fillCompanyFacts(markdown, VALUES, 'page').markdown).toBe(
      [
        '100 €, <https://shop.test/a_b>, <hi@shop.test>, [x](#fact:shop.closed)',
        '',
        '[See hi@shop.test](https://a.test)',
        '',
        '<table><tbody><tr><td>100 € <a href="https://shop.test/a_b">https://shop.test/a_b</a> <a href="mailto:hi@shop.test">hi@shop.test</a></td></tr></tbody></table>',
        '',
      ].join('\n'),
    );
  });

  it('returns the input itself when it fills nothing', () => {
    const markdown = 'No facts,  *here*:\n\n| a | b |\n|---|---|\n';

    expect(fillCompanyFacts(markdown, VALUES).markdown).toBe(markdown);
    expect(fillCompanyFacts('{fact:shop.gone}', VALUES).markdown).toBe(
      '{fact:shop.gone}',
    );
    expect(
      fillCompanyFacts('[95 €](#fact:shipping.free_from)', undefined),
    ).toEqual({
      markdown: '[95 €](#fact:shipping.free_from)',
      references: [{ key: 'shipping.free_from', form: 'link', text: '95 €' }],
      malformed: [],
    });
  });

  it('fills a filled text to the same text', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.constantFrom(
              '{fact:shipping.free_from}',
              '[a](#fact:shop.note)',
              '{fact:shop.closed}',
              ' ',
              '\n\n',
            ),
            fc.stringMatching(/^[a-z ]{0,8}$/u),
          ),
          { maxLength: 12 },
        ),
        (parts) => {
          const once = fillCompanyFacts(parts.join(''), VALUES).markdown;
          expect(fillCompanyFacts(once, VALUES).markdown).toBe(once);
        },
      ),
    );
  });
});
