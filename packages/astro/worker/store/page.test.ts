import { describe, expect, it } from 'vitest';

import { pageShellMarker, pageShellValue } from '../../lib/page-shell.js';
import { documentPage, documentParts, pageShell } from './page.js';
import { partsObject, TEST_SHELL } from './test-support.js';

const PARTS = {
  main: '<p>Body</p>\n<p>More</p>',
  contents: '<ul><li><a href="#one">One</a></li></ul>',
  head: '<meta property="og:title" content="Alpha">',
};

const ORIGIN = 'https://docs.example.com';

const FACTS = {
  title: 'Alpha & <b>"Beta"</b>',
  modified: '2026-12-01T10:00:00.000Z',
  address: 'guides/заметки',
  shortId: 'aaaaaa',
  trail: ['Guides', '<Team>'],
};

describe('pageShell', () => {
  it('cuts the shell at every slot it holds', () => {
    const shell = pageShell(TEST_SHELL);

    expect(shell.pieces).toHaveLength(shell.slots.length + 1);
    expect(shell.slots.filter((slot) => slot.name === 'contents')).toHaveLength(
      2,
    );
    expect(shell.pieces.join('')).not.toContain('ctcdocs-');
  });

  it('refuses a shell with a slot it does not know, or without one', () => {
    expect(() => pageShell(`${TEST_SHELL}<!--ctcdocs-slot:footer-->`)).toThrow(
      /unknown slot: footer/u,
    );
    expect(() => pageShell(`${TEST_SHELL}ctcdocs-value:author`)).toThrow(
      /unknown value: author/u,
    );
    expect(() =>
      pageShell(TEST_SHELL.replace(pageShellMarker('trail'), '')),
    ).toThrow(/no slot for trail/u);
    expect(() =>
      pageShell(TEST_SHELL.replaceAll(pageShellValue('modified-label'), '')),
    ).toThrow(/no slot for modified-label/u);
    // Only a project with a link to report a problem names the page in it.
    expect(() =>
      pageShell(TEST_SHELL.replaceAll(pageShellValue('feedback-page'), '')),
    ).not.toThrow();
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
  const page = documentPage(pageShell(TEST_SHELL), PARTS, FACTS, ORIGIN);

  it('places the parts as they are, and in both contents slots', () => {
    expect(page).toContain(`<main>${PARTS.main}</main>`);
    expect(page).toContain(`${PARTS.head}<link`);
    expect(page.split(PARTS.contents)).toHaveLength(3);
  });

  it('writes the facts as text, escaped in elements and attributes alike', () => {
    expect(page).toContain(
      '<title>Alpha &amp; &lt;b&gt;&quot;Beta&quot;&lt;/b&gt; | Site</title>',
    );
    expect(page).toContain(
      '<h1 id="_top">Alpha &amp; &lt;b&gt;&quot;Beta&quot;&lt;/b&gt;</h1>',
    );
    expect(page).toContain(
      '<li><a href="/">Home</a></li><li><span>Guides</span></li><li><span>&lt;Team&gt;</span></li></ol>',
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

  it('names no folder at the root', () => {
    expect(
      documentPage(
        pageShell(TEST_SHELL),
        PARTS,
        { ...FACTS, trail: [] },
        ORIGIN,
      ),
    ).toContain('<li><a href="/">Home</a></li></ol>');
  });
});
