import type { MapDocument } from '@ctcstack/ctcdocs-sync/store';
import { describe, expect, it } from 'vitest';

import { MEMBERS_CLASS } from '../access-map.js';
import { readerCorpus } from './corpus.js';
import {
  corpusFor,
  corpusTemplates,
  drawCorpus,
  drawHome,
  homeFor,
  homeTemplates,
} from './home.js';
import {
  ACCESS,
  CLASS,
  SHORT_ID,
  STORE_MAP,
  TEST_CORPUS,
  TEST_HOME,
  VIEW_NAVIGATION,
} from './test-support.js';
import { storeView } from './view.js';

const TEAM = `store-${CLASS.team}`;
const member = (cls: string) => cls === MEMBERS_CLASS;
const teamMember = (cls: string) => cls === MEMBERS_CLASS || cls === TEAM;

const view = storeView(
  {
    ...STORE_MAP,
    documents: {
      ...STORE_MAP.documents,
      [SHORT_ID.beta]: {
        ...(STORE_MAP.documents[SHORT_ID.beta] as MapDocument),
        title: 'Beta <plans>',
        labels: {
          type: 'Plan',
          status: 'Needs <review>',
          mark: 'review',
          owner: 'Kim & Ann',
        },
        modified: '2026-12-03T10:00:00.000Z',
      },
    },
  },
  ACCESS,
  VIEW_NAVIGATION,
);
const home = homeTemplates(TEST_HOME);
const corpus = corpusTemplates(TEST_CORPUS);
const SETTINGS = { recentLimit: 2, start: 'guides/handbook' };

describe('drawHome', () => {
  it('counts, dates, groups and lists only what the reader may read', () => {
    const drawn = drawHome(home, readerCorpus(view.corpus, member), SETTINGS);
    expect(drawn.stat).toBe(
      '<p class="stat"><strong>2</strong> documents · latest source edit Dec 1, 2026</p>',
    );
    expect(drawn.start).toBe(
      '<p class="start">Start with <a href="/guides/handbook/">Handbook</a>.</p>',
    );
    expect(drawn.categories).toBe(
      '<section class="categories"><ul><li><a class="card" href="/guides/"><span class="scale">2 documents</span><time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time><h3>Guides</h3><div class="body"><ul class="preview"><li><span class="preview-icon kb-format kb-format-pdf"></span><span>Handbook</span></li><li><span class="preview-icon kb-format kb-format-video"></span><span>Talk</span></li></ul></div><span class="foot">All 2 documents</span></a></li></ul></section>',
    );
    expect(drawn.recent).toContain('<span class="folder">Guides</span>');
    expect(drawn.index).toBe(
      '<p class="full-index"><a href="/documents/">Browse all 2 documents</a></p>',
    );
    expect(drawn.example).toBe(
      ' — for example <a href="/guides/handbook/index.md">/guides/handbook/index.md</a>',
    );
    expect(Object.values(drawn).join('')).not.toContain('Beta');
    expect(Object.values(drawn).join('')).not.toContain('Gamma');
  });

  it("writes a team member's documents escaped, and lists as many recent ones as the project asks", () => {
    const drawn = drawHome(
      home,
      readerCorpus(view.corpus, teamMember),
      SETTINGS,
    );
    expect(drawn.stat).toContain(
      '<strong>3</strong> documents · latest source edit Dec 3, 2026',
    );
    expect(drawn.recent).toBe(
      '<section class="recent"><ul><li><a href="/guides/team/beta/"><span><svg class="recent-icon"></svg>Beta &lt;plans&gt;</span><span class="folder">Guides</span><time datetime="2026-12-03T10:00:00.000Z">Dec 3, 2026</time></a></li><li><a href="/guides/handbook/"><span><span class="recent-icon kb-format kb-format-pdf"></span>Handbook</span><span class="folder">Guides</span><time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time></a></li></ul></section>',
    );
    expect(drawn.categories).toContain('All 3 documents');
    expect(drawn.example).toContain('/guides/team/beta/index.md');
  });

  it('links the start page only for a reader who may read it, and only where the project names one', () => {
    const start = { ...SETTINGS, start: 'guides/team/beta' };
    expect(drawHome(home, readerCorpus(view.corpus, member), start).start).toBe(
      '',
    );
    expect(
      drawHome(home, readerCorpus(view.corpus, teamMember), start).start,
    ).toContain('href="/guides/team/beta/"');
    expect(
      drawHome(home, readerCorpus(view.corpus, teamMember), {
        recentLimit: 2,
      }).start,
    ).toBe('');
  });

  it('draws an empty home page for a reader who may read nothing', () => {
    const drawn = drawHome(
      home,
      readerCorpus(view.corpus, () => false),
      SETTINGS,
    );
    expect(drawn).toEqual({
      stat: '<p class="stat"><strong>0</strong> documents</p>',
      start: '',
      categories: '',
      recent: '',
      index:
        '<p class="full-index"><a href="/documents/">Browse all 0 documents</a></p>',
      example: '',
      main: '',
      navigation: '',
    });
  });

  it('carries the full index itself where the home page does', () => {
    const withIndex = homeTemplates({
      ...TEST_HOME,
      index: { corpus: TEST_CORPUS },
    });
    const reader = readerCorpus(view.corpus, member);
    expect(drawHome(withIndex, reader, SETTINGS).index).toBe(
      drawCorpus(corpus, reader),
    );
  });

  it('draws each set of classes once', () => {
    const reader = readerCorpus(view.corpus, member);
    expect(homeFor(home, reader, SETTINGS)).toBe(
      homeFor(home, reader, SETTINGS),
    );
    expect(corpusFor(corpus, reader)).toBe(corpusFor(corpus, reader));
  });
});

describe('drawCorpus', () => {
  it("lists a reader's documents by group, with their deeper folders", () => {
    expect(drawCorpus(corpus, readerCorpus(view.corpus, teamMember))).toBe(
      '<section class="corpus"><section aria-labelledby="section-guides"><h2 id="section-guides">Guides</h2><ul><li data-owner="Kim &amp; Ann" data-status="Needs &lt;review&gt;" data-subfolder="Team" data-type="Plan"><a href="/guides/team/beta/"><span><svg class="corpus-icon"></svg>Beta &lt;plans&gt; <span class="kb-status" data-mark="review">Needs &lt;review&gt;</span></span><span class="qualifier">Team</span><time datetime="2026-12-03T10:00:00.000Z">Dec 3, 2026</time></a></li><li data-owner="" data-status="" data-subfolder="" data-type=""><a href="/guides/handbook/"><span><span class="corpus-icon kb-format kb-format-pdf"></span>Handbook</span><time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time></a></li><li data-owner="" data-status="" data-subfolder="" data-type=""><a href="/guides/talk/"><span><span class="corpus-icon kb-format kb-format-video"></span>Talk</span><time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time></a></li></ul></section></section>',
    );
    expect(
      drawCorpus(
        corpus,
        readerCorpus(view.corpus, () => false),
      ),
    ).toBe(TEST_CORPUS.empty);
  });

  it('refuses templates of another release', () => {
    expect(() =>
      corpusTemplates({
        ...TEST_CORPUS,
        entry: TEST_CORPUS.entry.replace('ctcdocs-nav:qualifier', ''),
      }),
    ).toThrow(/entry template has no token for qualifier/u);
    expect(() =>
      corpusTemplates({
        ...TEST_CORPUS,
        group: `${TEST_CORPUS.group}ctcdocs-nav:entries`,
      }),
    ).toThrow(/group template has an unexpected token: entries/u);
    expect(() =>
      homeTemplates({
        ...TEST_HOME,
        card: `${TEST_HOME.card}ctcdocs-nav:folder`,
      }),
    ).toThrow(/card template has an unexpected token: folder/u);
  });
});
