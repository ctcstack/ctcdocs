import { describe, expect, it } from 'vitest';

import { parseContentHealthConfiguration } from './content-health-configuration.js';

const fail = (path: string, expectation: string): never => {
  throw new Error(`${path} ${expectation}`);
};
const parse = (value: unknown) => parseContentHealthConfiguration(value, fail);

const header = {
  fields: [
    { name: 'Type', values: ['Policy', 'Guide'] },
    { name: 'Status', values: ['Draft', 'Active', 'Needs Review', 'Old'] },
    { name: 'Owner' },
  ],
  owner: 'owner',
  owners: [{ name: 'Kim Lee', spellings: ['Team lead (Kim)', 'K. Lee'] }],
  status: {
    field: 'Status',
    offSite: ['Draft'],
    review: ['Needs review'],
    retired: ['Old'],
  },
};

describe('content health configuration', () => {
  it('checks nothing of its own for a project that sets no rule', () => {
    expect(parse(undefined)).toEqual({ bankAccounts: false });
    expect(parse({})).toEqual({ bankAccounts: false });
  });

  it('takes an owner whose name is written in letter cases alone', () => {
    expect(
      parse({ header: { ...header, owners: [{ name: 'Kim Lee' }] } }).header
        ?.owners,
    ).toEqual([{ name: 'Kim Lee', spellings: [] }]);
  });

  it('reads every rule, naming a field as the header lists it', () => {
    expect(
      parse({
        header,
        titles: { labels: ['Policy', 'How to'], dates: false },
        bankAccounts: true,
        drafts: { folder: 'folder-drafts', label: 'Drafts' },
      }),
    ).toEqual({
      header: {
        fields: header.fields,
        owner: 'Owner',
        owners: header.owners,
        status: header.status,
      },
      titles: {
        labels: ['Policy', 'How to'],
        separator: '—',
        dates: false,
        avoid: [],
      },
      bankAccounts: true,
      drafts: { folder: 'folder-drafts', label: 'Drafts' },
    });
  });

  it('lets a project take a header without an owner, a status or values', () => {
    expect(parse({ header: { fields: [{ name: 'Team' }] } }).header).toEqual({
      fields: [{ name: 'Team' }],
    });
  });

  it.each<[string, unknown, RegExp]>([
    ['a misspelled rule', { headers: {} }, /headers is not a known setting/u],
    ['no field', { header: { fields: [] } }, /fields must be a non-empty/u],
    [
      'a field name with a colon',
      { header: { fields: [{ name: 'Owner:' }] } },
      /fields\[0\]\.name must not contain a colon/u,
    ],
    [
      'a field named twice',
      { header: { fields: [{ name: 'Owner' }, { name: 'owner' }] } },
      /fields must not repeat a name/u,
    ],
    [
      'an owner the header does not list',
      { header: { ...header, owner: 'Author' } },
      /owner must be one of contentHealth\.header\.fields/u,
    ],
    [
      'owners without the line they are written on',
      { header: { fields: header.fields, owners: header.owners } },
      /owners needs owner/u,
    ],
    [
      'a spelling that is another owner’s name',
      {
        header: {
          ...header,
          owners: [
            { name: 'Kim Lee', spellings: ['Kim'] },
            { name: 'KIM', spellings: ['Kim Park'] },
          ],
        },
      },
      /owners must not write one name twice/u,
    ],
    [
      'an empty list of spellings',
      { header: { ...header, owners: [{ name: 'Kim', spellings: [] }] } },
      /owners\[0\]\.spellings must be a non-empty/u,
    ],
    [
      'a status its field may not have',
      { header: { ...header, status: { field: 'Status', offSite: ['Gone'] } } },
      /names "Gone", which Status may not be/u,
    ],
    [
      'a status in two lists',
      {
        header: {
          ...header,
          status: { field: 'Status', offSite: ['Draft'], review: ['draft'] },
        },
      },
      /must not list one status in two/u,
    ],
    [
      'a status rule that lists none',
      { header: { ...header, status: { field: 'Status' } } },
      /must list a status in offSite, review or retired/u,
    ],
    ['no label', { titles: { labels: [] } }, /labels must be a non-empty/u],
    [
      'a flag that is not one',
      { bankAccounts: 'yes' },
      /bankAccounts must be true or false/u,
    ],
    [
      'a drafts folder that is not a Drive ID',
      { drafts: { folder: 'a/b', label: 'Drafts' } },
      /drafts\.folder must be a Drive folder ID/u,
    ],
    [
      'a drafts folder without its name',
      { drafts: { folder: 'folder-drafts' } },
      /drafts\.label must be a non-empty string/u,
    ],
  ])('refuses %s', (_case, value, message) => {
    expect(() => parse(value)).toThrow(message);
  });
});
