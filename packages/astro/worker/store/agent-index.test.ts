import type { MapDocument } from '@ctcstack/ctcdocs-sync/store';
import { describe, expect, it } from 'vitest';

import { ADMINS_CLASS, MEMBERS_CLASS } from '../access-map.js';
import { agentIndex } from './agent-index.js';
import { readerNavigation } from './navigation.js';
import {
  ACCESS,
  CLASS,
  SHORT_ID,
  STORE_MAP,
  VIEW_NAVIGATION,
} from './test-support.js';
import { storeView, type StoreView } from './view.js';

const TEAM = `store-${CLASS.team}`;
const SITE = { title: 'Example', description: 'Documents for tests' };

const member = (cls: string) => cls === MEMBERS_CLASS;
const teamMember = (cls: string) => cls === MEMBERS_CLASS || cls === TEAM;

const described = storeView(
  {
    ...STORE_MAP,
    documents: {
      ...STORE_MAP.documents,
      [SHORT_ID.pdf]: {
        ...(STORE_MAP.documents[SHORT_ID.pdf] as MapDocument),
        description: 'Rules for *all*',
      },
      [SHORT_ID.beta]: {
        ...(STORE_MAP.documents[SHORT_ID.beta] as MapDocument),
        description: 'What the team plans',
      },
    },
  },
  ACCESS,
  VIEW_NAVIGATION,
);

const index = (
  view: StoreView,
  mayRead: (cls: string) => boolean,
  path: string,
) => agentIndex(view, readerNavigation(view, mayRead), SITE, path);

describe('agentIndex', () => {
  it("lists what the reader may read in the navigation's order, each described", () => {
    expect(index(described, teamMember, '/llms.txt')).toBe(
      [
        '# Example',
        '',
        '> Documents for tests',
        '',
        "Every document on this site, in the order its navigation shows them. Each link is the document's Markdown version: its page address plus `index.md`. A top-level section with an index of its own links to it first.",
        '',
        '## Guides',
        '',
        '- [Guides: section index](/guides/llms.txt): Every document in this section, on its own.',
        '- [Handbook (PDF)](/guides/handbook/index.md): Rules for \\*all\\*',
        '- [Talk (video)](/guides/talk/index.md)',
        '',
        '## Guides / Team',
        '',
        '- [Beta](/guides/team/beta/index.md): What the team plans',
        '',
      ].join('\n'),
    );
  });

  it('names no document the reader may not read', () => {
    const text = index(described, member, '/llms.txt') ?? '';
    expect(text).toContain('Handbook');
    expect(text).not.toMatch(/Beta|Gamma|Team|team plans/u);
    expect(index(described, () => false, '/llms.txt')).not.toContain('## ');
  });

  it("keeps each set of classes' index apart, on one view", () => {
    const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
    expect(index(view, teamMember, '/llms.txt')).toContain('Beta');
    expect(index(view, member, '/llms.txt')).not.toContain('Beta');
    expect(index(view, teamMember, '/guides/llms.txt')).toContain('Beta');
    expect(index(view, member, '/guides/llms.txt')).not.toContain('Beta');
  });

  it("writes a top-level folder's index, and none where the reader reads nothing", () => {
    const text = index(described, member, '/guides/llms.txt') ?? '';
    expect(text).toMatch(
      /^# Guides\n\n> Every document in this section of Example\./u,
    );
    expect(text).toContain('- [Talk (video)](/guides/talk/index.md)');
    expect(text).not.toContain('Beta');
    expect(index(described, () => false, '/guides/llms.txt')).toBeUndefined();
    expect(index(described, member, '/other/llms.txt')).toBeUndefined();
  });

  it('names no document the navigation does not link, whoever asks first', () => {
    // A document outside the tree is read by admins alone and is in no
    // group, so admins are not among the navigation's classes here.
    const view = storeView(
      {
        ...STORE_MAP,
        documents: {
          ...STORE_MAP.documents,
          [SHORT_ID.gamma]: {
            ...(STORE_MAP.documents[SHORT_ID.gamma] as MapDocument),
            title: 'Stray',
            address: 'stray',
            folder: 'nowhere',
          },
        },
      },
      ACCESS,
      VIEW_NAVIGATION,
    );
    expect(view.navigationClasses).not.toContain(ADMINS_CLASS);
    const admin = (cls: string) =>
      cls === MEMBERS_CLASS || cls === ADMINS_CLASS;
    expect(index(view, admin, '/llms.txt')).not.toContain('Stray');
    expect(index(view, member, '/llms.txt')).not.toContain('Stray');
  });

  it("finds each top-level folder's index by its page, whatever its name", () => {
    const MORE = 'd'.repeat(16);
    const twins = (label: string) =>
      storeView(
        {
          ...STORE_MAP,
          classes: { ...STORE_MAP.classes, [MORE]: { rules: ['more'] } },
          folders: {
            ...STORE_MAP.folders,
            guides: {
              parent: 'root',
              label,
              order: null,
              address: 'guides',
              shortId: SHORT_ID.guides,
            },
            more: {
              parent: 'root',
              label,
              order: null,
              address: 'more',
              shortId: 'dddddd',
            },
          },
          documents: {
            ...STORE_MAP.documents,
            [SHORT_ID.video]: {
              ...(STORE_MAP.documents[SHORT_ID.video] as MapDocument),
              address: 'more/talk',
              folder: 'more',
              class: MORE,
            },
          },
        },
        {
          ...ACCESS,
          rules: [...ACCESS.rules, { folder: 'more', readers: ['*'] }],
        },
        VIEW_NAVIGATION,
      );
    const view = twins('Guides');
    expect(view.entries.get('/more/llms.txt')).toMatchObject({
      target: { kind: 'index', path: '/more/llms.txt' },
    });
    const site = index(view, member, '/llms.txt') ?? '';
    expect(site).toContain('(/guides/llms.txt)');
    expect(site).toContain('(/more/llms.txt)');
    expect(index(view, member, '/more/llms.txt')).toContain(
      '(/more/talk/index.md)',
    );
    expect(index(view, member, '/more/llms.txt')).not.toContain('Handbook');
    // A name the navigation trims is still found by its page.
    expect(index(twins('Guides / '), member, '/llms.txt')).toContain(
      '(/guides/llms.txt)',
    );
  });
});
