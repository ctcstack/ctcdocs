import type { MapDocument, StoreMap } from '@ctcstack/ctcdocs-sync/store';
import { describe, expect, it } from 'vitest';

import { MEMBERS_CLASS } from '../access-map.js';
import { readerCorpus } from './corpus.js';
import {
  ACCESS,
  CLASS,
  SHORT_ID,
  STORE_MAP,
  VIEW_NAVIGATION,
} from './test-support.js';
import { storeView } from './view.js';

const TEAM = `store-${CLASS.team}`;
const POLICIES = 'd'.repeat(16);
const CREW = 'e'.repeat(16);
const member = (cls: string) => cls === MEMBERS_CLASS;
const teamMember = (cls: string) => cls === MEMBERS_CLASS || cls === TEAM;
const admin = () => true;

const doc = (id: string) => ({
  format: 'google-doc' as const,
  order: null,
  files: [],
  md: '9'.repeat(64),
  characters: 120,
  parts: `html/${id}/parts.html`,
  googleFileId: `doc-${id}`,
  source: `https://docs.google.com/document/d/doc-${id}/edit`,
});

/**
 * The test map, with a second top-level folder every member reads, a
 * landing document only the team reads, and a document at the root.
 */
const MAP: StoreMap = {
  ...STORE_MAP,
  classes: { ...STORE_MAP.classes, [POLICIES]: { rules: ['policies'] } },
  folders: {
    ...STORE_MAP.folders,
    policies: {
      parent: 'root',
      label: 'Policies',
      order: null,
      address: 'policies',
      shortId: '0c0c0c',
    },
  },
  documents: {
    ...STORE_MAP.documents,
    [SHORT_ID.pdf]: {
      ...(STORE_MAP.documents[SHORT_ID.pdf] as MapDocument),
      modified: '2026-12-02T10:00:00.000Z',
    },
    gggggg: {
      ...doc('gggggg'),
      address: 'guides/team/overview',
      title: 'Overview',
      description: 'What the team agreed',
      folder: 'team',
      class: CLASS.team,
      modified: '2026-12-03T10:00:00.000Z',
    },
    hhhhhh: {
      ...doc('hhhhhh'),
      address: 'policies/holidays',
      title: 'Holidays',
      description: 'Days off',
      folder: 'policies',
      class: POLICIES,
      modified: '2026-11-01T10:00:00.000Z',
    },
    iiiiii: {
      ...doc('iiiiii'),
      address: 'welcome',
      title: 'Welcome',
      folder: 'root',
      class: CLASS.guides,
      modified: '2026-10-01T10:00:00.000Z',
    },
  },
};

const RULES = {
  ...ACCESS,
  rules: [...ACCESS.rules, { folder: 'policies', readers: ['*'] }],
};
const view = storeView(MAP, RULES, VIEW_NAVIGATION);

const shape = (mayRead: (cls: string) => boolean) => {
  const corpus = readerCorpus(view.corpus, mayRead);
  return {
    rows: corpus.rows.map((row) => row.title),
    groups: corpus.groups.map((group) => ({
      label: group.facts.label,
      href: group.href,
      rows: group.rows.map((row) => row.title),
      description: group.description,
    })),
  };
};

describe('readerCorpus', () => {
  it('lists what a member may read, grouped by top-level folder, most recent first', () => {
    expect(shape(member)).toEqual({
      rows: ['Handbook', 'Talk', 'Holidays'],
      groups: [
        {
          label: 'Guides',
          href: '/guides/',
          rows: ['Handbook', 'Talk'],
          description: undefined,
        },
        {
          label: 'Policies',
          href: '/policies/',
          rows: ['Holidays'],
          description: undefined,
        },
      ],
    });
  });

  it('describes a group only from a landing document the reader may read, and shows deeper folders on the row', () => {
    const team = shape(teamMember);
    expect(team.rows).toEqual([
      'Overview',
      'Handbook',
      'Beta',
      'Talk',
      'Holidays',
    ]);
    expect(team.groups[0]).toEqual({
      label: 'Guides',
      href: '/guides/',
      rows: ['Overview', 'Handbook', 'Beta', 'Talk'],
      description: 'What the team agreed',
    });
    expect(
      readerCorpus(view.corpus, teamMember).rows.find(
        (row) => row.title === 'Beta',
      ),
    ).toMatchObject({ folder: 'Guides', qualifier: 'Team' });
  });

  it("groups the root's documents under a heading of their own, at its place in the full index", () => {
    const all = shape(admin);
    expect(all.rows).toContain('Gamma');
    expect(all.groups.map((group) => group.label)).toContain('General');
    expect(all.groups.find((group) => group.label === 'General')).toEqual({
      label: 'General',
      href: '/documents/#section-general',
      rows: ['Welcome'],
      description: undefined,
    });
  });

  it('leads a group two folders share to the first of their pages its reader may open', () => {
    const shared: StoreMap = {
      ...MAP,
      classes: { ...MAP.classes, [CREW]: { rules: ['crew'] } },
      folders: {
        ...MAP.folders,
        crew: {
          parent: 'root',
          label: 'Policies',
          order: null,
          address: 'policies-crew',
          shortId: '0d0d0d',
        },
      },
      documents: {
        ...MAP.documents,
        jjjjjj: {
          ...doc('jjjjjj'),
          address: 'policies-crew/rota',
          title: 'Rota',
          folder: 'crew',
          class: CREW,
          modified: '2026-09-01T10:00:00.000Z',
        },
      },
    };
    const sharedView = storeView(
      shared,
      {
        ...RULES,
        rules: [
          ...RULES.rules,
          { folder: 'crew', readers: ['team@example.com'] },
        ],
      },
      VIEW_NAVIGATION,
    );
    const policies = (mayRead: (cls: string) => boolean) =>
      readerCorpus(sharedView.corpus, mayRead).groups.find(
        (group) => group.facts.label === 'Policies',
      );
    const crew = `store-${CREW}`;
    const pages = sharedView.navigation.flatMap((node) =>
      node.kind === 'group' && node.label === 'Policies'
        ? [node.folderPage]
        : [],
    );
    expect(pages.sort()).toEqual(['/policies-crew/', '/policies/']);

    expect(policies(member)).toMatchObject({
      href: '/policies/',
      rows: [{ title: 'Holidays' }],
    });
    expect(policies((cls) => cls === crew)).toMatchObject({
      href: '/policies-crew/',
      rows: [{ title: 'Rota' }],
    });
    const both = policies((cls) => cls === MEMBERS_CLASS || cls === crew);
    expect(both?.rows.map((row) => row.title)).toEqual(['Holidays', 'Rota']);
    // A reader of both is led to the folder the navigation lists first.
    const first = sharedView.navigation.find(
      (node) => node.kind === 'group' && node.label === 'Policies',
    );
    expect(both?.href).toBe(
      first?.kind === 'group' ? first.folderPage : undefined,
    );
  });

  it('shows a reader who may read nothing no group at all', () => {
    expect(shape(() => false)).toEqual({ rows: [], groups: [] });
  });

  it('keeps one corpus for each set of classes, and a new one for a new map', () => {
    const first = readerCorpus(view.corpus, member);
    expect(readerCorpus(view.corpus, (cls) => cls === MEMBERS_CLASS)).toBe(
      first,
    );
    expect(readerCorpus(view.corpus, teamMember)).not.toBe(first);
    const next = storeView(MAP, RULES, VIEW_NAVIGATION);
    expect(readerCorpus(next.corpus, member)).not.toBe(first);
    expect(readerCorpus(next.corpus, member)).toEqual(first);
  });
});
