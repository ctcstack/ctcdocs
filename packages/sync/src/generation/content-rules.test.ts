import type {
  ContentHealthConfiguration,
  TitleRule,
} from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import { headerOf, readHeader } from '../markdown/document-header.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import {
  contentRuleNotes,
  documentOwners,
  readRuledPage,
  titleProblems,
} from './content-rules.js';

const FIELDS = [
  { name: 'Type', values: ['Policy', 'Guide'] },
  { name: 'Status', values: ['Draft', 'Active', 'Needs Review', 'Archived'] },
  { name: 'Owner' },
  { name: 'Last reviewed' },
];
const TITLES: TitleRule = {
  labels: ['Policy', 'Guide', 'How to', 'Overview'],
  separator: '—',
  dates: false,
  avoid: ['Example Client', '(EN)'],
};
const RULES: ContentHealthConfiguration = {
  header: {
    fields: FIELDS,
    owner: 'Owner',
    status: {
      field: 'Status',
      offSite: ['Draft', 'Archived'],
      review: ['Needs Review'],
      retired: [],
    },
  },
  titles: TITLES,
  bankAccounts: true,
};

const header = (markdown: string) =>
  Object.fromEntries(readHeader(markdown, FIELDS));

describe('the header a document opens with', () => {
  const whole = {
    Type: 'Policy',
    Status: 'Active',
    Owner: 'Team lead (Kim)',
    'Last reviewed': '2026-05-01',
  };

  it.each<[string, string]>([
    [
      'a paragraph for each line, its name bold',
      '**Type:** Policy\n\n**Status:** Active\n\n**Owner**: Team lead (Kim)\n\n**Last reviewed:** 2026-05-01\n',
    ],
    [
      'one paragraph with line breaks, after a title',
      '# Leave policy\n\nType: Policy\\\nStatus: Active\\\nOwner: Team lead (Kim)\\\nLast reviewed: 2026-05-01\n',
    ],
    [
      'one line',
      'Type: Policy · Status: Active · Owner: Team lead (Kim) | Last reviewed: 2026-05-01\n',
    ],
    [
      'one line whose breaks Google’s export lost',
      '**Type:** Policy**Status:** Active**Owner:** Team lead (Kim)**Last reviewed: 2026-05-01**\n',
    ],
    [
      'a list',
      '- Type: Policy\n- STATUS: Active\n- Owner: Team lead (Kim)\n- Last reviewed: 2026-05-01\n',
    ],
    [
      'a table',
      '| Type | Policy |\n| --- | --- |\n| Status: | Active |\n| Owner | Team lead (Kim) |\n| Last reviewed | 2026-05-01 |\n',
    ],
  ])('is read from %s', (_case, markdown) => {
    expect(header(markdown)).toEqual(whole);
  });

  it('is not a sentence that uses the same words', () => {
    expect(
      header('The process owner: whoever opened it.\n\nCo-owner: Kim\n'),
    ).toEqual({});
  });

  it('is not text far below the opening', () => {
    expect(header(`${'Text.\n\n'.repeat(12)}Status: Draft\n`)).toEqual({});
  });

  it('is not text of a later section', () => {
    expect(
      header(
        'How to ask for access.\n\n## The form\n\n- Type: the kind of request\n- Status: where it is\n',
      ),
    ).toEqual({});
    expect(
      header('Type: Guide\n\n## The form\n\n- Status: where it is\n'),
    ).toEqual({ Type: 'Guide' });
    expect(
      header('Type: Guide\n\nHow to ask.\n\nStatus: say where it is.\n'),
    ).toEqual({ Type: 'Guide' });
  });

  it.each([
    ['a name left without a value', '**Next review:**'],
    ['a value that ends with a full stop', '**Approved by:** J. Smith Jr.'],
    [
      'a long value',
      '**Applies to:** all teams in Operations, Sales, Support and Finance',
    ],
    ['a few words', 'Internal use only'],
    ['a rule', '---'],
  ])('goes on after %s', (_case, line) => {
    expect(
      header(`**Type:** Guide\n\n${line}\n\n**Owner:** Kim Lee\n\nText.\n`),
    ).toEqual({ Type: 'Guide', Owner: 'Kim Lee' });
  });

  it('is found under a banner above the title', () => {
    expect(
      header('Internal use only\n\n# Refunds\n\nType: Guide\n\nText.\n'),
    ).toEqual({ Type: 'Guide' });
  });

  it('gives a value without the next name on its line', () => {
    for (const line of [
      '**Type:** Guide**Owner:** Kim Lee**Last edits:** 2 May 2026',
      'Type: Guide · Owner: Kim Lee · Updated: May 2026',
      'Type: Guide | Owner: Kim Lee | Backup: Ann',
    ]) {
      expect(header(`${line}\n`)).toEqual({ Type: 'Guide', Owner: 'Kim Lee' });
    }
    expect(header('Owner: Kim Lee, Ann; Bo (team: Ads)\n')).toEqual({
      Owner: 'Kim Lee, Ann',
    });
  });

  it('is read at once from a line of any length', () => {
    // Milliseconds in all; most of a minute for one of them where a pattern
    // tries the rest of the run from each of its characters.
    const started = performance.now();
    for (const mark of ['|', ' ', '· ', '\u200b', 'a:', 'Owner:']) {
      const line = `Type: a${mark.repeat(300_000)}b`;
      expect(headerOf([{ kind: 'text', lines: [line] }], FIELDS).size).toBe(
        mark === 'Owner:' ? 2 : 1,
      );
    }
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 120_000);

  it('is not the row that names a table’s columns', () => {
    expect(header('| Owner | Task |\n| --- | --- |\n| Kim | Mail |\n')).toEqual(
      {},
    );
  });

  it('is found under headings, a subtitle and a picture, past a rule', () => {
    expect(
      header(
        '# Leave\n\n## People\n\nA subtitle\n\n![Logo](logo.png)\n\nType: Guide\n\n---\n\nApproved by: Kim\n\nStatus: Active\n\nText.\n',
      ),
    ).toEqual({ Type: 'Guide', Status: 'Active' });
  });

  it('is read alike with and without what a build puts before the text', () => {
    const text = `${'Text.\n\n'.repeat(11)}Status: Draft\n`;
    expect(header(text)).toEqual({ Status: 'Draft' });
    expect(header(`<!-- A comment. -->\n\n# Title\n\n${text}`)).toEqual({
      Status: 'Draft',
    });
  });

  it('keeps the first of a line written twice, and an empty one', () => {
    expect(header('Status: Active\n\nOwner:\n\nStatus: Draft\n')).toEqual({
      Status: 'Active',
      Owner: '',
    });
  });
});

describe('what a title breaks', () => {
  const problems = (title: string) => titleProblems(title, TITLES);

  it('passes a label, the separator and a subject', () => {
    expect(problems('Policy — Time off')).toEqual([]);
    expect(problems('How to — Pay a supplier')).toEqual([]);
  });

  it.each<[string, RegExp]>([
    ['Time off', /Does not start with a label/u],
    ['Policymaking — Time off', /Does not start with a label/u],
    ['Policy - Time off', /Should start “Policy — …”/u],
    ['Policy: Time off', /Should start “Policy — …”/u],
    ['policy — Time off', /Should start “Policy — …”/u],
    ['Policy — ', /Should start “Policy — …”/u],
    ['Policy — Time off 2026', /Has a date: “2026”/u],
    ['Policy — Time off, 12.03.2026', /Has a date: “12\.03\.2026”/u],
    ['Policy — Time off, 1.3.2026', /Has a date: “1\.3\.2026”/u],
    ['Policy — Time off, 12.03.26', /Has a date: “12\.03\.26”/u],
    ['Policy — Time off, 1/3/26', /Has a date: “1\/3\/26”/u],
    ['Guide — Setup for example client', /Names “Example Client”/u],
    ['Guide — Setup (EN)', /Names “\(EN\)”/u],
    ['Copy of Guide — Setup', /Starts with “Copy of”/u],
  ])('%s', (title, message) => {
    expect(problems(title)).toEqual([expect.stringMatching(message)]);
  });

  it('takes no version, amount or longer number for a date', () => {
    expect(problems('Guide — Release 1.2 of 20 items, form 120265')).toEqual(
      [],
    );
    expect(problems('Guide — Release 1.2.34')).toEqual([]);
  });

  it('takes labels and words with any mark in them as they are written', () => {
    const rule: TitleRule = {
      labels: ['Follow-up', 'Q&A', 'A/B (test)'],
      separator: '|',
      dates: true,
      avoid: ['Acme-West', 'C++'],
    };
    for (const label of rule.labels) {
      expect(titleProblems(`${label} | Pricing`, rule)).toEqual([]);
    }
    expect(titleProblems('Q&A | Acme-West in C++', rule)).toEqual([
      'Names “Acme-West”, “C++”',
    ]);
  });
});

describe('the notes on a project’s rules', () => {
  const document = (title: string, googleDoc = true) => ({ title, googleDoc });
  const page = (markdown: string, rules = RULES) =>
    readRuledPage(parseMarkdown(markdown), rules);
  const full = (status: string) =>
    `Type: Policy\n\nStatus: ${status}\n\nOwner: Kim\n\nLast reviewed: 2026-05-01\n`;
  const noted = (
    title: string,
    markdown: string,
    rules = RULES,
    googleDoc = true,
  ) =>
    (
      contentRuleNotes({
        rules,
        landingTitles: ['Overview'],
        documents: new Map([['doc', document(title, googleDoc)]]),
        pages: new Map([['doc', page(markdown, rules)]]),
      }).get('doc') ?? []
    ).map(({ code, detail }) => [code, detail]);

  it('passes a document that follows them, and a landing document', () => {
    expect(noted('Policy — Time off', full('active'))).toEqual([]);
    expect(noted('Overview', full('Active'))).toEqual([]);
  });

  it('names a status that keeps a document off the site, and one to review', () => {
    expect(noted('Policy — A', full('Draft (checked in May)'))).toEqual([
      ['status-off-site', 'Status: Draft (checked in May)'],
    ]);
    expect(noted('Policy — A', full('Needs review'))).toEqual([
      ['status-review', 'Status: Needs review'],
    ]);
    expect(noted('Policy — A', full('draft for approval'))).toEqual([
      ['status-off-site', 'Status: draft for approval'],
    ]);
  });

  it('reads a value after a mark, and one written with a hyphen', () => {
    const rules: ContentHealthConfiguration = {
      header: {
        fields: [{ name: 'Sign-off', values: ['On-hold', 'Done'] }],
        status: {
          field: 'Sign-off',
          offSite: ['On-hold'],
          review: [],
          retired: [],
        },
      },
      bankAccounts: false,
    };
    expect(noted('A', 'Sign-off: 🟠 On-hold\n', rules)).toEqual([
      ['status-off-site', 'Sign-off: 🟠 On-hold'],
    ]);
    expect(noted('A', 'Sign-off: ✅ Done\n', rules)).toEqual([]);
    expect(noted('A', 'Sign-off: Not done\n', rules)).toEqual([
      ['header-incomplete', 'Sign-off is “Not done”, not one of On-hold, Done'],
    ]);
  });

  it('reads the longest status that fits', () => {
    const rules: ContentHealthConfiguration = {
      header: {
        fields: [{ name: 'Status', values: ['Draft', 'Draft approved'] }],
        status: {
          field: 'Status',
          offSite: ['Draft'],
          review: [],
          retired: [],
        },
      },
      bankAccounts: false,
    };
    expect(noted('A', 'Status: Draft approved\n', rules)).toEqual([]);
    expect(noted('A', 'Status: Draft\n', rules)).toHaveLength(1);
  });

  it('names what a header lacks, and a value the project does not list', () => {
    expect(noted('Policy — A', 'Time off is paid.\n')).toEqual([
      ['header-incomplete', 'No header'],
    ]);
    expect(
      noted('Policy — A', 'Type: Memo\n\nStatus: Active\n\nOwner: TBD\n'),
    ).toEqual([
      [
        'header-incomplete',
        'Missing: Owner, Last reviewed; Type is “Memo”, not one of Policy, Guide',
      ],
    ]);
  });

  it('counts bank accounts in any format, and never quotes one', () => {
    const notes = noted(
      'Guide — Payments',
      'Pay to DE89 3704 0044 0532 0130 00.\n',
      RULES,
      false,
    );
    expect(notes).toEqual([['bank-account', '1 account number']]);
  });

  it('asks a file of another format for a title, and for no header', () => {
    expect(noted('Leaflet', 'Text.\n', RULES, false)).toEqual([
      ['title-rule', 'Does not start with a label from the list'],
    ]);
  });

  it('checks nothing a project sets no rule for', () => {
    expect(
      noted(
        'Copy of notes 2026',
        'Status: Draft\n\nPay to DE89 3704 0044 0532 0130 00.\n',
        { bankAccounts: false },
      ),
    ).toEqual([]);
    expect(
      readRuledPage(parseMarkdown('Pay to DE89 3704 0044 0532 0130 00.\n'), {
        bankAccounts: false,
      }),
    ).toEqual({ header: new Map(), bankAccounts: 0 });
  });

  it('lists who answers for each Google Doc, and which has no one', () => {
    const input = {
      rules: RULES,
      documents: new Map([
        ['b', document('Policy — B')],
        ['a', document('Policy — A')],
        ['pdf', document('Leaflet', false)],
        ['unread', document('Policy — C')],
      ]),
      pages: new Map([
        ['b', page('Owner: TBD\n')],
        ['a', page(full('Active'))],
        ['pdf', page('Owner: Kim\n')],
      ]),
    };
    expect(JSON.stringify(documentOwners(input))).toBe('{"a":"Kim","b":null}');
    expect(
      documentOwners({ ...input, rules: { bankAccounts: true } }),
    ).toBeUndefined();
  });
});
