/**
 * A store map for the gate's tests: one document every member reads, one
 * a team reads, one whose class does not match its place, an image both of
 * the first two show, and an old address.
 */
import { createHash } from 'node:crypto';

import type { AccessRules, StoreMap } from '@ctcstack/ctcdocs-sync/store';

import { pageShellMarker, pageShellValue } from '../../lib/page-shell.js';
import type { ContentReader } from './state.js';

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

/** A shell with every slot, as the build places them, in a frame of its own. */
export const TEST_SHELL = [
  `<html><head><title>${pageShellValue('title')} | Site</title>`,
  pageShellMarker('head'),
  `<link rel="alternate" type="text/markdown" href="${pageShellValue('markdown')}"></head><body>`,
  `<ol><li><a href="/">Home</a></li>${pageShellMarker('trail')}</ol>`,
  `<h1 id="_top">${pageShellValue('title')}</h1>`,
  `<time datetime="${pageShellValue('modified')}">${pageShellValue('modified-label')}</time>`,
  `<copy-link data-path="${pageShellValue('permanent-link')}"></copy-link>`,
  `<a href="https://forms.example.com/?page=${pageShellValue('feedback-page')}">Report a problem</a>`,
  `<div class="kb-contents kb-contents-mobile">${pageShellMarker('contents')}</div>`,
  `<main>${pageShellMarker('main')}</main>`,
  `<div class="kb-contents">${pageShellMarker('contents')}</div>`,
  '</body></html>',
].join('');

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

export const STORE_MAP: StoreMap = {
  schemaVersion: 1,
  root: 'root',
  classes: {
    [CLASS.guides]: { rules: ['guides'] },
    [CLASS.team]: { rules: ['guides', 'team'] },
    [CLASS.misplaced]: { rules: ['guides'] },
  },
  folders: {
    guides: { parent: 'root', label: 'Guides', order: null },
    team: { parent: 'guides', label: 'Team', order: null },
  },
  documents: {
    [SHORT_ID.alpha]: {
      ...document,
      address: 'guides/alpha',
      title: 'Alpha',
      folder: 'guides',
      class: CLASS.guides,
      md: MD_HASH.alpha,
      files: [SHARED_IMAGE, ALPHA_IMAGE].sort(),
    },
    // An address in the documents' own script.
    [SHORT_ID.notes]: {
      ...document,
      address: 'guides/заметки',
      title: 'Notes',
      folder: 'guides',
      class: CLASS.guides,
      md: MD_HASH.notes,
      files: [DRAWING],
    },
    [SHORT_ID.beta]: {
      ...document,
      address: 'guides/team/beta',
      title: 'Beta',
      folder: 'team',
      class: CLASS.team,
      md: MD_HASH.beta,
      parts: BETA_PARTS,
      files: [SHARED_IMAGE],
    },
    [SHORT_ID.gamma]: {
      ...document,
      address: 'guides/team/gamma',
      title: 'Gamma',
      folder: 'team',
      class: CLASS.misplaced,
      md: MD_HASH.gamma,
      parts: GAMMA_PARTS,
      files: [],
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
