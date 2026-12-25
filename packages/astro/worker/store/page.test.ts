import { describe, expect, it } from 'vitest';

import {
  PAGE_SHELL_KINDS,
  pageShellMarker,
  pageShellValue,
  siteShellMarker,
} from '../../lib/page-shell.js';
import {
  documentPage,
  documentParts,
  folderPage,
  pageShell,
  siteFilled,
  siteShell,
  type PageFacts,
} from './page.js';
import type { DrawnNavigation } from './navigation.js';
import {
  partsObject,
  TEST_SHELL,
  testShell,
  testSiteShell,
} from './test-support.js';

const PARTS = {
  main: '<p>Body</p>\n<p>More</p>',
  contents: '<ul><li><a href="#one">One</a></li></ul>',
  head: '<meta property="og:title" content="Alpha">',
};

const ORIGIN = 'https://docs.example.com';

const NAVIGATION: DrawnNavigation = {
  tree: '<li><a href="/guides/alpha/">Alpha</a></li>',
  previous: '<a href="/" rel="prev">Home</a>',
  next: '<a href="/guides/beta/" rel="next">Beta</a>',
  hash: '<hash>',
};

const FACTS: PageFacts = {
  kind: 'document',
  title: 'Alpha & <b>"Beta"</b>',
  modified: '2026-12-01T10:00:00.000Z',
  address: 'guides/заметки',
  shortId: 'aaaaaa',
  trail: [{ label: 'Guides', href: '/guides/' }, { label: '<Team>' }],
  source: 'https://docs.google.com/document/d/doc-1/edit?a=1&b=2',
  sourceLabel: 'Open in Google Docs',
};

describe('pageShell', () => {
  it('cuts the shell at every slot it holds', () => {
    const shell = pageShell(TEST_SHELL, 'document');

    expect(shell.kind).toBe('document');
    expect(shell.pieces).toHaveLength(shell.slots.length + 1);
    expect(shell.slots.filter((slot) => slot.name === 'contents')).toHaveLength(
      2,
    );
    expect(shell.pieces.join('')).not.toContain('ctcdocs-');
  });

  it('refuses a shell with a slot it does not know, or without one', () => {
    const cut = (html: string) => () => pageShell(html, 'document');
    expect(cut(`${TEST_SHELL}<!--ctcdocs-slot:footer-->`)).toThrow(
      /unknown slot: footer/u,
    );
    expect(cut(`${TEST_SHELL}ctcdocs-value:author`)).toThrow(
      /unknown value: author/u,
    );
    expect(cut(TEST_SHELL.replace(pageShellMarker('trail'), ''))).toThrow(
      /no slot for trail/u,
    );
    expect(
      cut(TEST_SHELL.replaceAll(pageShellValue('modified-label'), '')),
    ).toThrow(/no slot for modified-label/u);
    expect(cut(TEST_SHELL.replaceAll(pageShellValue('source'), ''))).toThrow(
      /no slot for source/u,
    );
    // Only a project with a link to report a problem names the page in it.
    expect(
      cut(TEST_SHELL.replaceAll(pageShellValue('feedback-page'), '')),
    ).not.toThrow();
  });

  it('holds each kind to the slots of its frame, and no others', () => {
    for (const kind of PAGE_SHELL_KINDS) {
      expect(pageShell(testShell(kind), kind).kind).toBe(kind);
    }
    // A Google Doc's shell has no PDF to place.
    expect(() => pageShell(testShell('pdf'), 'document')).toThrow(
      /document shell has a value it takes none of: pdf-file/u,
    );
    expect(() =>
      pageShell(
        testShell('video').replace(pageShellValue('media-shape'), ''),
        'video',
      ),
    ).toThrow(/no slot for media-shape/u);
    // A folder's page has no date, source or Markdown of its own.
    expect(() => pageShell(testShell('document'), 'folder')).toThrow(
      /folder shell has a value it takes none of: markdown/u,
    );
  });
});

describe('documentParts', () => {
  it('finds each part by its place', () => {
    expect(documentParts(partsObject(PARTS))).toEqual(PARTS);
    expect(
      documentParts(partsObject({ main: '', contents: '', head: '' })),
    ).toEqual({ main: '', contents: '', head: '' });
  });

  it('refuses an object not shaped as the renderer writes one', () => {
    const object = partsObject(PARTS);
    for (const malformed of [
      '',
      object.slice(1),
      object.slice(0, -1),
      // A part holding an end tag, which the renderer never writes.
      partsObject({
        ...PARTS,
        main: 'x</template>\n<template data-part="contents">y',
      }),
      partsObject({ ...PARTS, head: '</TEMPLATE>' }),
      object.replace('data-part="contents"', 'data-part="head"'),
    ]) {
      expect(documentParts(malformed)).toBeUndefined();
    }
  });
});

describe('documentPage', () => {
  const page = documentPage(
    pageShell(TEST_SHELL, 'document'),
    PARTS,
    FACTS,
    NAVIGATION,
    ORIGIN,
  );

  it('places the parts as they are, and in both contents slots', () => {
    expect(page).toContain(`<main>${PARTS.main}</main>`);
    expect(page).toContain(`${PARTS.head}<link`);
    expect(page.split(PARTS.contents)).toHaveLength(3);
  });

  it('marks a status its reader should know of, and no other', () => {
    const withLabels = (labels: PageFacts['labels']) =>
      documentPage(
        pageShell(TEST_SHELL, 'document'),
        PARTS,
        { ...FACTS, ...(labels ? { labels } : {}) },
        NAVIGATION,
        ORIGIN,
      );
    expect(withLabels({ status: 'Old <b>', mark: 'retired' })).toContain(
      '<span class="kb-status" data-mark="retired">Old &lt;b&gt;</span></div>',
    );
    expect(withLabels({ type: 'Guide', status: 'Active' })).toBe(page);
    expect(page).not.toContain('kb-status');
  });

  it('writes the facts as text, escaped in elements and attributes alike', () => {
    expect(page).toContain(
      '<title>Alpha &amp; &lt;b&gt;&quot;Beta&quot;&lt;/b&gt; | Site</title>',
    );
    expect(page).toContain(
      '<h1 id="_top">Alpha &amp; &lt;b&gt;&quot;Beta&quot;&lt;/b&gt;</h1>',
    );
    expect(page).toContain(
      '<li><a href="/">Home</a></li><li><a href="/guides/">Guides</a></li><li><span>&lt;Team&gt;</span></li></ol>',
    );
    expect(page).toContain(
      '<time datetime="2026-12-01T10:00:00.000Z">Dec 1, 2026</time>',
    );
    expect(page).toContain('href="/guides/заметки/index.md"');
    expect(page).toContain('data-path="/d/aaaaaa/"');
    expect(page).toContain(
      `href="https://forms.example.com/?page=${encodeURIComponent(new URL('/guides/заметки/', ORIGIN).href)}"`,
    );
    expect(page).not.toContain('ctcdocs-');
  });

  it("places the reader's navigation as it was drawn, and names it as text", () => {
    expect(page).toContain(`<li>Documentation</li>${NAVIGATION.tree}</ul>`);
    expect(page).toContain(
      `<div class="pagination-links">${NAVIGATION.previous}${NAVIGATION.next}</div>`,
    );
    expect(page).toContain('<nav data-hash="&lt;hash&gt;">');
  });

  it('names no folder at the root', () => {
    expect(
      documentPage(
        pageShell(TEST_SHELL, 'document'),
        PARTS,
        { ...FACTS, trail: [] },
        NAVIGATION,
        ORIGIN,
      ),
    ).toContain('<li><a href="/">Home</a></li></ol>');
  });

  it('writes the source and its link as text', () => {
    expect(page).toContain(
      '<a class="source" href="https://docs.google.com/document/d/doc-1/edit?a=1&amp;b=2">Open in Google Docs</a>',
    );
  });

  it('fills the frame of its kind, and refuses a shell of another', () => {
    const pdf = documentPage(
      pageShell(testShell('pdf'), 'pdf'),
      PARTS,
      {
        ...FACTS,
        kind: 'pdf',
        pdfFile: '/files/x/y.pdf',
        pdfFacts: '12 pages · 1.5 MB',
      },
      NAVIGATION,
      ORIGIN,
    );
    expect(pdf).toContain('<object data="/files/x/y.pdf"></object>');
    expect(pdf).toContain('<span>PDF · 12 pages · 1.5 MB</span>');

    expect(() =>
      documentPage(
        pageShell(testShell('pdf'), 'pdf'),
        PARTS,
        FACTS,
        NAVIGATION,
        ORIGIN,
      ),
    ).toThrow(/document page was given the pdf shell/u);
    // A view that gave a kind too few facts fails rather than leave a slot.
    expect(() =>
      documentPage(
        pageShell(testShell('pdf'), 'pdf'),
        PARTS,
        { ...FACTS, kind: 'pdf' },
        NAVIGATION,
        ORIGIN,
      ),
    ).toThrow(/no pdf-file for its shell/u);
  });
});

describe('folderPage', () => {
  const shell = pageShell(testShell('folder'), 'folder');
  const facts = {
    title: '<Team> & co',
    address: 'guides/team',
    shortId: '0b0b0b',
    trail: [{ label: 'Guides', href: '/guides/' }],
  };
  const page = folderPage(shell, facts, '<li>row</li>', NAVIGATION, ORIGIN);

  it('places the listing, the trail and the navigation, with no contents', () => {
    expect(page).toContain('<ul class="section-list"><li>row</li></ul>');
    expect(page).toContain(
      '<li><a href="/">Home</a></li><li><a href="/guides/">Guides</a></li></ol>',
    );
    expect(page).toContain(
      `<ul class="top-level"><li>Documentation</li>${NAVIGATION.tree}</ul>`,
    );
    expect(page).toContain('<div class="kb-contents"></div>');
    expect(page).not.toMatch(/ctcdocs-(slot|value)/u);
  });

  it('writes its title, head line and links as text', () => {
    expect(page).toContain('<title>&lt;Team&gt; &amp; co | Site</title>');
    expect(page).toContain(
      '<meta property="og:title" content="&lt;Team&gt; &amp; co">',
    );
    expect(page).toContain('<copy-link data-path="/d/0b0b0b/">');
    expect(page).toContain(
      `page=${encodeURIComponent('https://docs.example.com/guides/team/')}`,
    );
  });

  it("refuses a shell other than a folder's", () => {
    expect(() =>
      folderPage(
        pageShell(TEST_SHELL, 'document'),
        facts,
        '',
        NAVIGATION,
        ORIGIN,
      ),
    ).toThrow(/folder's page was given the document shell/u);
  });
});

describe('siteShell', () => {
  it('fills each slot of its kind, writing values escaped', () => {
    const documents = siteShell(testSiteShell('documents'), 'documents');
    expect(
      siteFilled(
        documents,
        { main: '<p>Index</p>', navigation: '<li>Tree</li>' },
        { 'navigation-hash': '<h>' },
      ),
    ).toContain('data-hash="&lt;h&gt;"');
    expect(() => siteFilled(documents, {}, {})).toThrow(
      /no navigation-hash for its shell/u,
    );
  });

  it('refuses a shell with a slot or a value its kind does not take, or without one it does', () => {
    const home = testSiteShell('home');
    expect(() =>
      siteShell(
        home.replace('</body>', `${siteShellMarker('main')}</body>`),
        'home',
      ),
    ).toThrow(/home shell has a slot it takes none of: main/u);
    expect(() =>
      siteShell(
        home.replace('</body>', `${pageShellValue('feedback-page')}</body>`),
        'home',
      ),
    ).toThrow(/home shell has a value it takes none of: feedback-page/u);
    expect(() =>
      siteShell(home.replace(siteShellMarker('recent'), ''), 'home'),
    ).toThrow(/no slot for recent/u);
  });
});
