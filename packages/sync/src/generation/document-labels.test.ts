import type { ContentHealthConfiguration } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import { documentLabels, readHeader } from './document-labels.js';

const FIELDS = [
  { name: 'Status', values: ['Draft', 'Active', 'Needs Review', 'Old'] },
  { name: 'Owner' },
];
const RULES: ContentHealthConfiguration = {
  header: {
    fields: FIELDS,
    owner: 'Owner',
    owners: [{ name: 'Kim Lee', spellings: ['Team lead (Kim)', 'K. Lee'] }],
    status: {
      field: 'Status',
      offSite: ['Draft'],
      review: ['Needs Review'],
      retired: ['Old'],
    },
  },
  titles: {
    labels: ['How to', 'Guide'],
    separator: '—',
    dates: false,
    avoid: [],
  },
  bankAccounts: false,
};

const labels = (title: string, markdown: string, rules = RULES) =>
  documentLabels({ title, header: readHeader(markdown, FIELDS) }, rules);

describe('what a document says of itself', () => {
  it('is its type, status and owner, as the project spells them', () => {
    expect(
      labels('how to: Ask', 'STATUS: active (since May)\n\nOwner: Ann\n'),
    ).toEqual({ type: 'How to', status: 'Active', owner: 'Ann' });
  });

  it('is nothing where it says nothing, and nothing is guessed', () => {
    expect(labels('Asking', 'Text.\n')).toBeUndefined();
    expect(labels('Asking', 'Status: Maybe\n\nOwner: TBD\n')).toBeUndefined();
    // Another format has a title and no header.
    expect(documentLabels({ title: 'Guide — A' }, RULES)).toEqual({
      type: 'Guide',
    });
  });

  it.each([
    ['Needs review', 'Needs Review', 'review'],
    ['Old', 'Old', 'retired'],
    ['Draft', 'Draft', undefined],
  ])(
    'marks %s for a reader when it warns of something',
    (given, status, mark) => {
      expect(labels('A', `Status: ${given}\n`)).toEqual({
        status,
        ...(mark ? { mark } : {}),
      });
    },
  );

  it('is found however an accent is written', () => {
    const rules = {
      titles: { labels: ['Política'], separator: '—', dates: true, avoid: [] },
      bankAccounts: false,
    };
    const title = 'Política — Vacaciones';
    for (const form of ['NFC', 'NFD']) {
      expect(labels(title.normalize(form), '', rules)).toEqual({
        type: 'Política',
      });
    }
  });

  it('gives one owner one name, however a header writes it', () => {
    for (const written of ['K. Lee', 'team lead (kim)', 'KIM LEE']) {
      expect(labels('A', `Owner: ${written}\n`)).toEqual({ owner: 'Kim Lee' });
    }
    // A longer line may name someone else too, so it stays as written.
    expect(labels('A', 'Owner: K. Lee, Ann\n')).toEqual({
      owner: 'K. Lee, Ann',
    });
  });

  it('takes no status the project lists nowhere, since assistants are told of each', () => {
    const header = {
      fields: [{ name: 'Status' }],
      status: { field: 'Status', offSite: [], review: [], retired: ['Old'] },
    };
    const rules = { header, bankAccounts: false };
    expect(labels('Guide — A', 'Status: In use\n', rules)).toBeUndefined();
    expect(labels('Guide — A', 'Status: old\n', rules)).toEqual({
      status: 'Old',
      mark: 'retired',
    });
  });

  it('is nothing for a project without rules', () => {
    expect(
      labels('Guide — A', 'Status: Active\n', { bankAccounts: false }),
    ).toBeUndefined();
  });
});
