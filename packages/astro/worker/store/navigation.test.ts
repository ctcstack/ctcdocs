import { describe, expect, it } from 'vitest';

import { ADMINS_CLASS, MEMBERS_CLASS } from '../access-map.js';
import {
  drawNavigation,
  navigationTemplates,
  readerNavigation,
} from './navigation.js';
import {
  ACCESS,
  CLASS,
  LANDING_TITLES,
  STORE_MAP,
  TEST_NAVIGATION,
} from './test-support.js';
import { storeView } from './view.js';

const TEAM = `store-${CLASS.team}`;
const view = storeView(STORE_MAP, ACCESS, LANDING_TITLES);
const templates = navigationTemplates(TEST_NAVIGATION);

const member = (cls: string) => cls === MEMBERS_CLASS;
const teamMember = (cls: string) => cls === MEMBERS_CLASS || cls === TEAM;

describe('readerNavigation', () => {
  it('lists only what the reader may read, and a folder only while it holds some', () => {
    const labels = (mayRead: (cls: string) => boolean) =>
      readerNavigation(view, mayRead).links.map((link) => link.label);

    expect(labels(member)).toEqual(['Handbook', 'Talk']);
    expect(labels(teamMember)).toEqual(['Beta', 'Handbook', 'Talk']);
    expect(labels(() => true)).toEqual(['Beta', 'Gamma', 'Handbook', 'Talk']);
    expect(labels(() => false)).toEqual([]);
    expect(readerNavigation(view, () => false).nodes).toEqual([]);
    expect(JSON.stringify(readerNavigation(view, member).nodes)).not.toContain(
      'Team',
    );
  });

  it('keeps one navigation for each set of classes while the map lasts', () => {
    const first = readerNavigation(view, member);
    expect(readerNavigation(view, (cls) => cls === MEMBERS_CLASS)).toBe(first);
    expect(readerNavigation(view, teamMember)).not.toBe(first);
    // A class no document has does not make another set.
    expect(
      readerNavigation(view, (cls) => member(cls) || cls === 'store-unknown'),
    ).toBe(first);
    // A new map is a new view, which keeps its own.
    expect(
      readerNavigation(storeView(STORE_MAP, ACCESS, LANDING_TITLES), member),
    ).not.toBe(first);
  });

  it('names each tree apart, and the same tree alike', () => {
    const hash = (mayRead: (cls: string) => boolean) =>
      readerNavigation(view, mayRead).hash;
    expect(hash(member)).toMatch(/^[0-9a-z]{7}$/u);
    expect(hash(member)).not.toBe(hash(teamMember));
    expect(
      readerNavigation(storeView(STORE_MAP, ACCESS, LANDING_TITLES), member)
        .hash,
    ).toBe(hash(member));
  });
});

describe('navigationTemplates', () => {
  it('refuses a template with a token it should not hold, or without one', () => {
    expect(() =>
      navigationTemplates({
        ...TEST_NAVIGATION,
        link: TEST_NAVIGATION.link.replace('ctcdocs-nav:badge', ''),
      }),
    ).toThrow(/link template has no token for badge/u);
    expect(() =>
      navigationTemplates({
        ...TEST_NAVIGATION,
        badge: `${TEST_NAVIGATION.badge}ctcdocs-nav:href`,
      }),
    ).toThrow(/badge template has an unexpected token: href/u);
    expect(() =>
      navigationTemplates({
        ...TEST_NAVIGATION,
        next: `${TEST_NAVIGATION.next}ctcdocs-nav:label`,
      }),
    ).toThrow(/next template has an unexpected token: label/u);
    expect(() =>
      navigationTemplates({ ...TEST_NAVIGATION, firstGroup: -1 }),
    ).toThrow(/first group/u);
  });
});

describe('drawNavigation', () => {
  const team = readerNavigation(view, teamMember);

  it('draws the tree as Starlight does, the current page marked and its groups open', () => {
    const drawn = drawNavigation(templates, team, '/guides/team/beta/');
    expect(drawn.tree).toBe(
      [
        '<li><details class="g" open><summary><span class="large">Guides</span></summary><sl-sidebar-restore data-index="1"></sl-sidebar-restore><ul>',
        '<li><details class="g" open><summary><span class="large">Team</span></summary><sl-sidebar-restore data-index="2"></sl-sidebar-restore><ul>',
        '<li><a href="/guides/team/beta/" class="l" aria-current="page"><span>Beta</span></a></li>',
        '</ul></details></li>',
        '<li><a href="/guides/handbook/" class="l"><span>Handbook</span><span class="sl-badge kb-format kb-format-pdf">PDF</span></a></li>',
        '<li><a href="/guides/talk/" class="l"><span>Talk</span><span class="sl-badge kb-format kb-format-video">Video</span></a></li>',
        '</ul></details></li>',
      ].join(''),
    );
    expect(drawn.hash).toBe(team.hash);
  });

  it('keeps a group closed when the page is not in it', () => {
    const drawn = drawNavigation(templates, team, '/guides/handbook/');
    expect(drawn.tree).toContain(
      '<details class="g" open><summary><span class="large">Guides</span>',
    );
    expect(drawn.tree).toContain(
      '<details class="g"><summary><span class="large">Team</span>',
    );
    expect(drawn.tree).toContain(
      '<a href="/guides/handbook/" class="l" aria-current="page">',
    );
  });

  it('links the pages on either side, after the pages the project writes', () => {
    const first = drawNavigation(templates, team, '/guides/team/beta/');
    expect(first.previous).toBe(
      '<a href="/about/" rel="prev"><span class="link-title">About this site</span></a>',
    );
    expect(first.next).toBe(
      '<a href="/guides/handbook/" rel="next"><span class="link-title">Handbook</span></a>',
    );
    const last = drawNavigation(templates, team, '/guides/talk/');
    expect(last.previous).toContain('Handbook');
    expect(last.next).toBe('');
    // The member who may not read Beta never sees it named beside Handbook.
    const memberHandbook = drawNavigation(
      templates,
      readerNavigation(view, member),
      '/guides/handbook/',
    );
    expect(memberHandbook.previous).toContain('About this site');
    expect(Object.values(memberHandbook).join('')).not.toMatch(
      /Beta|Gamma|Team/u,
    );
  });

  it('writes labels and addresses as text', () => {
    const hostile = storeView(
      {
        ...STORE_MAP,
        folders: {
          ...STORE_MAP.folders,
          guides: { parent: 'root', label: '<b>Guides</b>', order: null },
        },
        documents: Object.fromEntries(
          Object.entries(STORE_MAP.documents).map(([shortId, document]) => [
            shortId,
            document.title === 'Handbook'
              ? { ...document, title: 'A & "B" <i>' }
              : document,
          ]),
        ),
      },
      ACCESS,
      LANDING_TITLES,
    );
    const drawn = drawNavigation(
      templates,
      readerNavigation(hostile, member),
      '/guides/talk/',
    );
    expect(drawn.tree).toContain('&lt;b&gt;Guides&lt;/b&gt;');
    expect(drawn.tree).toContain(
      '<span>A &amp; &quot;B&quot; &lt;i&gt;</span>',
    );
    expect(drawn.previous).toContain('A &amp; &quot;B&quot; &lt;i&gt;');
    expect(drawn.tree).not.toContain('<i>');
  });

  it('draws nothing beside a page the tree does not hold', () => {
    const drawn = drawNavigation(
      templates,
      readerNavigation(view, () => false),
      '/guides/handbook/',
    );
    expect(drawn).toMatchObject({ tree: '', previous: '', next: '' });
  });

  it("keeps an admin-only document out of every other reader's tree", () => {
    expect(
      readerNavigation(view, (cls) => cls !== ADMINS_CLASS).links.map(
        (link) => link.label,
      ),
    ).not.toContain('Gamma');
  });
});
