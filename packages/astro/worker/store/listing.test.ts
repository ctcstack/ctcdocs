import { describe, expect, it } from 'vitest';

import { MEMBERS_CLASS } from '../access-map.js';
import { drawListing, listingTemplates } from './listing.js';
import { CLASS, TEST_LISTING } from './test-support.js';
import type { ListingEntry } from './view.js';

const TEAM = `store-${CLASS.team}`;
const templates = listingTemplates(TEST_LISTING);

const ENTRIES: readonly ListingEntry[] = [
  {
    kind: 'folder',
    href: '/guides/team/',
    label: 'Team',
    counts: new Map([
      [TEAM, 2],
      [MEMBERS_CLASS, 1],
    ]),
  },
  {
    kind: 'document',
    href: '/guides/alpha/',
    label: 'Alpha',
    format: 'google-doc',
    description: 'What Alpha says',
    modified: '2026-12-01T10:00:00Z',
    class: MEMBERS_CLASS,
  },
  {
    kind: 'document',
    href: '/guides/plan/',
    label: 'Team plan',
    format: 'sheet',
    modified: '2026-11-30T23:30:00.000Z',
    class: TEAM,
  },
];

describe('listingTemplates', () => {
  it('refuses a template with a token it should not hold, or without one', () => {
    expect(() =>
      listingTemplates({
        ...TEST_LISTING,
        folder: TEST_LISTING.folder.replace('ctcdocs-nav:count', ''),
      }),
    ).toThrow(/folder template has no token for count/u);
    expect(() =>
      listingTemplates({
        ...TEST_LISTING,
        page: '<svg>ctcdocs-nav:icon</svg>',
      }),
    ).toThrow(/page template has an unexpected token: icon/u);
    expect(() =>
      listingTemplates({
        ...TEST_LISTING,
        description: `${TEST_LISTING.description}ctcdocs-nav:unknown`,
      }),
    ).toThrow(/description template has a token this code does not know/u);
  });
});

describe('drawListing', () => {
  it('draws every row a reader may read, with the documents they may read counted', () => {
    expect(drawListing(templates, ENTRIES, () => true)).toBe(
      [
        '<li data-kind="folder"><a href="/guides/team/"><span>Team</span><span class="meta">3 documents</span></a></li>',
        '<li data-kind="document"><a href="/guides/alpha/"><span><svg class="icon"></svg>Alpha</span><time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time></a><p class="description">What Alpha says</p></li>',
        '<li data-kind="document"><a href="/guides/plan/"><span><span class="icon kb-format kb-format-sheet"></span>Team plan</span><time datetime="2026-11-30T23:30:00.000Z">Nov 30, 2026</time></a></li>',
      ].join(''),
    );
  });

  it('names nothing a reader may not read, and counts only what they may', () => {
    const member = drawListing(
      templates,
      ENTRIES,
      (cls) => cls === MEMBERS_CLASS,
    );
    expect(member).toContain('<span class="meta">1 document</span>');
    expect(member).toContain('Alpha');
    expect(member).not.toContain('Team plan');
    // A folder holding nothing the reader may read is not listed.
    expect(
      drawListing(templates, ENTRIES.slice(0, 1), (cls) => cls === 'other'),
    ).toBe('');
  });

  it('writes labels, addresses and descriptions as text', () => {
    const drawn = drawListing(
      templates,
      [
        {
          kind: 'document',
          href: '/a/"b"/',
          label: '<i>Alpha</i> & co',
          format: 'google-doc',
          description: '<script>x</script>',
          modified: '2026-12-01T10:00:00.000Z',
          class: MEMBERS_CLASS,
        },
      ],
      () => true,
    );
    expect(drawn).toContain('href="/a/&quot;b&quot;/"');
    expect(drawn).toContain('&lt;i&gt;Alpha&lt;/i&gt; &amp; co');
    expect(drawn).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(drawn).not.toContain('<i>');
  });

  it('asks once for each class, however many rows it decides', () => {
    const asked: string[] = [];
    drawListing(templates, [...ENTRIES, ...ENTRIES], (cls) => {
      asked.push(cls);
      return true;
    });
    expect(asked.sort()).toEqual([MEMBERS_CLASS, TEAM].sort());
  });
});
