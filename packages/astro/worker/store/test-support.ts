/**
 * A store map for the gate's tests: one document every member reads, one
 * a team reads, one whose class does not match its place, an image both of
 * the first two show, an old address, and two folders with pages.
 */
import { createHash } from 'node:crypto';

import type { AccessRules, StoreMap } from '@ctcstack/ctcdocs-sync/store';

import {
  navigationToken,
  pageShellMarker,
  pageShellValue,
  isSiteShellKind,
  siteShellMarker,
  type PageShellKind,
  type ShellCorpus,
  type ShellHome,
  type ShellListing,
  type ShellNavigation,
  type SiteShellKind,
} from '../../lib/page-shell.js';
import type { ContentReader } from './state.js';
import type { ViewNavigation } from './view.js';

export const CLASS = {
  guides: 'a'.repeat(16),
  team: 'b'.repeat(16),
  misplaced: 'c'.repeat(16),
} as const;

export const SHORT_ID = {
  alpha: 'aaaaaa',
  beta: 'bbbbbb',
  gamma: 'cccccc',
  notes: 'dddddd',
  pdf: 'eeeeee',
  video: 'ffffff',
  guides: '0a0a0a',
  team: '0b0b0b',
} as const;

export const MD_HASH = {
  alpha: '1'.repeat(64),
  beta: '2'.repeat(64),
  gamma: '3'.repeat(64),
  notes: '6'.repeat(64),
} as const;

export const SHARED_IMAGE = `files/img-1/${'4'.repeat(64)}.png`;
export const ALPHA_IMAGE = `files/img-2/${'5'.repeat(64)}.png`;
export const DRAWING = `files/img-3/${'7'.repeat(64)}.svg`;

/** A parts object, as the renderer writes one. */
export function partsObject(parts: {
  main: string;
  contents: string;
  head: string;
}): string {
  return [
    `<template data-part="main">${parts.main}</template>`,
    `<template data-part="contents">${parts.contents}</template>`,
    `<template data-part="head">${parts.head}</template>`,
    '',
  ].join('\n');
}

/** The key the publish stores `text` under, named by its hash. */
const partsKey = (shortId: string, text: string) =>
  `html/${shortId}/${createHash('sha256').update(text).digest('hex')}.html`;

export const BETA_PARTS_TEXT = partsObject({
  main: '<p>Beta body</p>',
  contents: '<ul><li><a href="#one">One</a></li></ul>',
  head: '<meta property="og:title" content="Beta">',
});
export const BETA_PARTS = partsKey(SHORT_ID.beta, BETA_PARTS_TEXT);
/** Named by its hash, but not shaped as the renderer writes parts. */
export const GAMMA_PARTS_TEXT = '<p>Gamma</p>';
export const GAMMA_PARTS = partsKey(SHORT_ID.gamma, GAMMA_PARTS_TEXT);

export const PDF_FILE = `files/pdf-1/${'6'.repeat(64)}.pdf`;
export const PDF_PARTS_TEXT = partsObject({
  main: '<p>Text of the PDF</p>',
  contents: '',
  head: '<meta property="og:title" content="Handbook">',
});
export const PDF_PARTS = partsKey(SHORT_ID.pdf, PDF_PARTS_TEXT);
export const VIDEO_PARTS_TEXT = partsObject({
  main: '<p>A recording</p>',
  contents: '',
  head: '<meta property="og:title" content="Talk">',
});
export const VIDEO_PARTS = partsKey(SHORT_ID.video, VIDEO_PARTS_TEXT);

/** What the shell of each kind adds: its frame's slots. */
const FRAMES: Readonly<Record<PageShellKind, string>> = {
  document: '',
  sheet: '<sheet-tables></sheet-tables>',
  pdf: `<object data="${pageShellValue('pdf-file')}"></object><span>PDF · ${pageShellValue('pdf-facts')}</span>`,
  'pdf-large': `<p>This PDF (${pageShellValue('pdf-facts')}) is larger than the site can serve.</p>`,
  video: `<iframe src="${pageShellValue('media-player')}" style="aspect-ratio: ${pageShellValue('media-shape')}"></iframe>`,
  audio: `<iframe src="${pageShellValue('media-player')}"></iframe>`,
  vids: '<p>Watch in Google Vids</p>',
  folder: '',
};

/** A shell of `kind` with every slot, as the build places them. */
export function testShell(kind: PageShellKind | SiteShellKind): string {
  if (isSiteShellKind(kind)) {
    return testSiteShell(kind);
  }
  if (kind === 'folder') {
    return [
      `<html><head><title>${pageShellValue('title')} | Site</title>`,
      `${pageShellMarker('head')}</head><body>`,
      `<nav data-hash="${pageShellValue('navigation-hash')}"><ul class="top-level"><li>Documentation</li>${pageShellMarker('navigation')}</ul></nav>`,
      `<ol><li><a href="/">Home</a></li>${pageShellMarker('trail')}</ol>${pageShellMarker('mark')}`,
      `<h1 id="_top">${pageShellValue('title')}</h1>`,
      `<copy-link data-path="${pageShellValue('permanent-link')}"></copy-link>`,
      `<a href="https://forms.example.com/?page=${pageShellValue('feedback-page')}">Report a problem</a>`,
      `<div class="kb-contents kb-contents-mobile">${pageShellMarker('contents')}</div>`,
      `<ul class="section-list">${pageShellMarker('main')}</ul>`,
      `<div class="kb-contents">${pageShellMarker('contents')}</div>`,
      `<div class="pagination-links">${pageShellMarker('previous')}${pageShellMarker('next')}</div>`,
      '</body></html>',
    ].join('');
  }
  return [
    `<html><head><title>${pageShellValue('title')} | Site</title>`,
    pageShellMarker('head'),
    `<link rel="alternate" type="text/markdown" href="${pageShellValue('markdown')}"></head><body>`,
    `<nav data-hash="${pageShellValue('navigation-hash')}"><ul class="top-level"><li>Documentation</li>${pageShellMarker('navigation')}</ul></nav>`,
    `<ol><li><a href="/">Home</a></li>${pageShellMarker('trail')}</ol>${pageShellMarker('mark')}`,
    `<h1 id="_top">${pageShellValue('title')}</h1>`,
    `<time datetime="${pageShellValue('modified')}">${pageShellValue('modified-label')}</time>`,
    `<copy-link data-path="${pageShellValue('permanent-link')}"></copy-link>`,
    `<a class="source" href="${pageShellValue('source')}">${pageShellValue('source-label')}</a>`,
    `<a href="https://forms.example.com/?page=${pageShellValue('feedback-page')}">Report a problem</a>`,
    `<div class="kb-contents kb-contents-mobile">${pageShellMarker('contents')}</div>`,
    `<div class="frame">${FRAMES[kind]}</div>`,
    `<main>${pageShellMarker('main')}</main>`,
    `<div class="kb-contents">${pageShellMarker('contents')}</div>`,
    `<div class="pagination-links">${pageShellMarker('previous')}${pageShellMarker('next')}</div>`,
    '</body></html>',
  ].join('');
}

/** A site shell of `kind` with every slot, as the build places them. */
export function testSiteShell(kind: SiteShellKind): string {
  return kind === 'home'
    ? [
        '<html><head><title>Site</title></head><body>',
        `<div class="hero">${siteShellMarker('stat')}${siteShellMarker('start')}</div>`,
        siteShellMarker('categories'),
        siteShellMarker('recent'),
        siteShellMarker('index'),
        `<p class="agents"><code>/&lt;document&gt;/index.md</code>${siteShellMarker('example')}</p>`,
        '</body></html>',
      ].join('')
    : [
        `<html><head><title>${kind === 'documents' ? 'All documents' : kind} | Site</title></head><body>`,
        `<nav data-hash="${pageShellValue('navigation-hash')}"><ul class="top-level"><li>Documentation</li>${siteShellMarker('navigation')}</ul></nav>`,
        `<main>${siteShellMarker('main')}</main>`,
        '</body></html>',
      ].join('');
}

/** A Google Doc's shell. */
export const TEST_SHELL = testShell('document');

const token = navigationToken;

/**
 * The navigation's templates, shaped as the build cuts them from
 * Starlight's markup, after one group and two links of the project's own.
 */
export const TEST_NAVIGATION: ShellNavigation = {
  group: `<li><details class="g"${token('open')}><summary><span class="large">${token('label')}</span></summary><sl-sidebar-restore data-index="${token('index')}"></sl-sidebar-restore><ul>${token('entries')}</ul></details></li>`,
  link: `<li><a href="${token('href')}" class="l"${token('attributes')}><span>${token('label')}</span>${token('badge')}</a></li>`,
  badge: `<span class="sl-badge kb-format kb-format-${token('format')}">${token('text')}</span>`,
  previous: `<a href="${token('href')}" rel="prev"><span class="link-title">${token('label')}</span></a>`,
  next: `<a href="${token('href')}" rel="next"><span class="link-title">${token('label')}</span></a>`,
  firstGroup: 1,
  links: [
    { href: '/', title: 'Home' },
    { href: '/about/', title: 'About this site' },
  ],
};

/** The listing's templates, shaped as the build cuts them. */
export const TEST_LISTING: ShellListing = {
  folder: `<li data-kind="folder"><a href="${token('href')}"><span>${token('label')}</span><span class="meta">${token('count')}</span></a></li>`,
  document: `<li data-kind="document"><a href="${token('href')}"><span>${token('icon')}${token('label')}</span><time datetime="${token('modified')}">${token('date')}</time></a>${token('description')}</li>`,
  page: '<svg class="icon"></svg>',
  format: `<span class="icon kb-format kb-format-${token('format')}"></span>`,
  description: `<p class="description">${token('text')}</p>`,
};

const TEST_ICONS = (list: string) => ({
  page: `<svg class="${list}-icon"></svg>`,
  format: `<span class="${list}-icon kb-format kb-format-${token('format')}"></span>`,
});

/** The full index's templates, shaped as the build cuts them. */
export const TEST_CORPUS: ShellCorpus = {
  section: `<section class="corpus">${token('entries')}</section>`,
  group: `<section aria-labelledby="${token('id')}"><h2 id="${token('id')}">${token('label')}</h2><ul>${token('entries')}</ul></section>`,
  entry: `<li data-owner="${token('owner')}" data-status="${token('status')}" data-subfolder="${token('subfolder')}" data-type="${token('type')}"><a href="${token('href')}"><span>${token('icon')}${token('label')}${token('mark')}</span>${token('qualifier')}<time datetime="${token('modified')}">${token('date')}</time></a></li>`,
  qualifier: `<span class="qualifier">${token('text')}</span>`,
  icons: TEST_ICONS('corpus'),
  empty:
    '<section class="corpus"><p class="corpus-empty">No documents</p></section>',
};

/** The home page's templates, shaped as the build cuts them. */
export const TEST_HOME: ShellHome = {
  stat: `<p class="stat"><strong>${token('count')}</strong>${token('text')}</p>`,
  start: `<p class="start">Start with <a href="${token('href')}">${token('label')}</a>.</p>`,
  categories: `<section class="categories"><ul>${token('entries')}</ul></section>`,
  card: `<li><a class="card" href="${token('href')}"><span class="scale">${token('count')}</span><time datetime="${token('modified')}">${token('date')}</time><h3>${token('label')}</h3><div class="body">${token('body')}</div><span class="foot">${token('foot')}</span></a></li>`,
  description: `<p class="description">${token('text')}</p>`,
  preview: `<ul class="preview">${token('entries')}</ul>`,
  previewItem: `<li>${token('icon')}<span>${token('label')}</span></li>`,
  previewIcons: TEST_ICONS('preview'),
  recent: `<section class="recent"><ul>${token('entries')}</ul></section>`,
  recentItem: `<li><a href="${token('href')}"><span>${token('icon')}${token('label')}</span><span class="folder">${token('folder')}</span><time datetime="${token('modified')}">${token('date')}</time></a></li>`,
  recentIcons: TEST_ICONS('recent'),
  index: {
    link: `<p class="full-index"><a href="/documents/">${token('text')}</a></p>`,
  },
  example: ` — for example <a href="${token('href')}">${token('label')}</a>`,
};

/** The project's landing titles. */
export const LANDING_TITLES = ['Overview', 'README'];

/** The project's navigation settings: folders have pages. */
export const VIEW_NAVIGATION: ViewNavigation = {
  landingTitles: LANDING_TITLES,
  folderPages: true,
};

export const ACCESS: AccessRules = {
  admins: ['admins@example.com'],
  rules: [
    { folder: 'guides', readers: ['*'] },
    { folder: 'team', readers: ['team@example.com'] },
  ],
};

const document = {
  modified: '2026-12-01T10:00:00.000Z',
  format: 'google-doc',
  order: null,
} as const;

/** Where a document of `id` opens in Google Docs. */
const docs = (id: string) => ({
  googleFileId: id,
  source: `https://docs.google.com/document/d/${id}/edit`,
});

export const STORE_MAP: StoreMap = {
  schemaVersion: 1,
  root: 'root',
  classes: {
    [CLASS.guides]: { rules: ['guides'] },
    [CLASS.team]: { rules: ['guides', 'team'] },
    [CLASS.misplaced]: { rules: ['guides'] },
  },
  folders: {
    guides: {
      parent: 'root',
      label: 'Guides',
      order: null,
      address: 'guides',
      shortId: SHORT_ID.guides,
    },
    team: {
      parent: 'guides',
      label: 'Team',
      order: null,
      address: 'guides/team',
      shortId: SHORT_ID.team,
    },
  },
  documents: {
    [SHORT_ID.alpha]: {
      ...document,
      ...docs('doc-alpha'),
      address: 'guides/alpha',
      title: 'Alpha',
      folder: 'guides',
      class: CLASS.guides,
      md: MD_HASH.alpha,
      characters: 120,
      files: [SHARED_IMAGE, ALPHA_IMAGE].sort(),
    },
    // An address in the documents' own script.
    [SHORT_ID.notes]: {
      ...document,
      ...docs('doc-notes'),
      address: 'guides/заметки',
      title: 'Notes',
      folder: 'guides',
      class: CLASS.guides,
      md: MD_HASH.notes,
      characters: 120,
      files: [DRAWING],
    },
    [SHORT_ID.beta]: {
      ...document,
      ...docs('doc-beta'),
      address: 'guides/team/beta',
      title: 'Beta',
      folder: 'team',
      class: CLASS.team,
      md: MD_HASH.beta,
      characters: 120,
      parts: BETA_PARTS,
      files: [SHARED_IMAGE],
    },
    [SHORT_ID.gamma]: {
      ...document,
      ...docs('doc-gamma'),
      address: 'guides/team/gamma',
      title: 'Gamma',
      folder: 'team',
      class: CLASS.misplaced,
      md: MD_HASH.gamma,
      characters: 120,
      parts: GAMMA_PARTS,
      files: [],
    },
    [SHORT_ID.pdf]: {
      ...document,
      format: 'pdf',
      googleFileId: 'pdf-1',
      source: 'https://drive.google.com/file/d/pdf-1/view',
      address: 'guides/handbook',
      title: 'Handbook',
      folder: 'guides',
      class: CLASS.guides,
      md: 'a'.repeat(64),
      characters: 120,
      parts: PDF_PARTS,
      files: [PDF_FILE],
      pdf: { file: PDF_FILE, bytes: 1_572_864, pages: 12 },
    },
    [SHORT_ID.video]: {
      ...document,
      format: 'video',
      googleFileId: 'video-1',
      source: 'https://drive.google.com/file/d/video-1/view',
      address: 'guides/talk',
      title: 'Talk',
      folder: 'guides',
      class: CLASS.guides,
      md: 'b'.repeat(64),
      characters: 120,
      parts: VIDEO_PARTS,
      files: [],
      media: {
        kind: 'video',
        vids: false,
        seconds: 60,
        width: 1080,
        height: 1920,
      },
    },
  },
  redirects: { 'old/alpha': SHORT_ID.alpha },
};

/** A bucket in memory, read as the gate reads R2; it counts its reads. */
export function memoryContent(objects: Map<string, StoredTestObject>): {
  content: ContentReader;
  reads: string[];
} {
  const reads: string[] = [];
  return {
    reads,
    content: {
      async read(key, options = {}) {
        reads.push(key);
        const object = objects.get(key);
        if (object === undefined) {
          return undefined;
        }
        if (options.ifNoneMatch === object.etag) {
          return 'unchanged';
        }
        const size = object.bytes.byteLength;
        let bytes = object.bytes.slice();
        const { range } = options;
        if (range !== undefined) {
          if ('suffix' in range) {
            bytes = bytes.slice(Math.max(0, size - range.suffix));
          } else if (range.offset >= size) {
            // As R2 may: a range past the end is an error.
            throw new RangeError('The range is not satisfiable.');
          } else {
            bytes = bytes.slice(
              range.offset,
              range.length === undefined
                ? undefined
                : range.offset + range.length,
            );
          }
        }
        return {
          body: new Response(bytes).body ?? new ReadableStream(),
          etag: object.etag,
          httpEtag: `"${object.etag}"`,
          size,
          ...(object.contentType === undefined
            ? {}
            : { contentType: object.contentType }),
          metadata: object.metadata ?? {},
        };
      },
    },
  };
}

export interface StoredTestObject {
  readonly bytes: Uint8Array;
  readonly etag: string;
  readonly contentType?: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

/** The pointer bytes naming `map`. */
export function pointerTo(map: string): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schemaVersion: 1,
      current: {
        manifest: `state/manifest-${'9'.repeat(64)}.json`,
        map,
        since: '2026-12-01T10:00:00.000Z',
      },
      previous: null,
      retired: [],
    }),
  );
}
