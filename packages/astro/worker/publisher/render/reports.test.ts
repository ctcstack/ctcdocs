import { readFileSync } from 'node:fs';

import type { PublishedManifest } from '@ctcstack/ctcdocs-sync/store';
import type { Element, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { toString as hastToString } from 'hast-util-to-string';
import { describe, expect, it } from 'vitest';

import {
  publishedCorpus,
  publishedFolderPages,
  publishedOrder,
  reportPages,
} from './reports.js';

/** Closes a quoted attribute, then opens an element, if set as markup. */
const HOSTILE = '"><img src=x onerror=alert(1)>';

type Document = PublishedManifest['documents'][string];
type Folder = PublishedManifest['folders'][string];

function document(
  shortId: string,
  folder: string,
  address: string,
  title: string,
  extra: Partial<Document> = {},
): Document {
  return {
    shortId,
    address,
    googleParentId: folder,
    googleName: title,
    title,
    order: null,
    googleModifiedTime: '2026-12-01T10:00:00.000Z',
    sourceUrl: `https://docs.google.com/document/d/${shortId}/edit`,
    format: 'google-doc',
    exportMode: 'markdown',
    contentHash: `sha256:${'0'.repeat(64)}`,
    warnings: [],
    readers: { groups: '*', chain: [folder] },
    class: '0123456789abcdef',
    folderPath: [],
    links: { permanent: [], google: [], addresses: [] },
    objects: {
      text: `text/${shortId}.md`,
      md: '0'.repeat(64),
      characters: 1,
      parts: `html/${shortId}.html`,
      files: [],
    },
    ...extra,
  } as Document;
}

const folder = (
  parent: string | null,
  label: string,
  extra: Partial<Folder> = {},
): Folder => ({
  googleParentId: parent,
  googleName: label,
  label,
  order: null,
  ...extra,
});

const manifest = {
  rootFolderId: 'root',
  folders: {
    root: folder(null, 'Shared'),
    guides: folder('root', 'Guides', {
      order: 2,
      address: 'guides',
      shortId: 'aaaaaa',
    }),
    reference: folder('root', 'Reference', {
      order: 1,
      address: 'reference',
      shortId: 'bbbbbb',
    }),
    // A folder with nothing served below it has no page.
    empty: folder('root', 'Empty', { address: 'empty', shortId: 'cccccc' }),
    loose: folder('root', HOSTILE, { address: 'loose' }),
  },
  documents: {
    zeta: document('dddddd', 'reference', 'reference/zeta', 'Zeta'),
    alpha: document('eeeeee', 'reference', 'reference/alpha', 'Alpha'),
    tone: document('ffffff', 'guides', 'guides/tone', 'Tone', {
      readers: {
        groups: ['writers@example.com'],
        chain: ['guides', 'root'],
        held: { chain: ['guides', 'root'], rules: '0123456789abcdef' },
      },
    }),
    unrendered: document('abcdef', 'empty', 'empty/draft', 'Draft', {
      objects: {
        text: 'text/abcdef.md',
        md: '0'.repeat(64),
        characters: 1,
        files: [],
      },
    }),
  },
} as unknown as PublishedManifest;

const fixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../fixtures/project/site.config.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as Record<string, unknown>;

const configuration = (extra: Record<string, unknown> = {}) => {
  // The pages read the same settings in either mode.
  const rest = { ...fixture };
  delete rest.access;
  delete rest.insights;
  // Its drafts are listed for admins alone, whom access rules name.
  delete rest.contentHealth;
  return { ...rest, ...extra };
};

const parse = (html: string): Root => fromHtml(html, { fragment: true });

function select(tree: Root | Element, test: (node: Element) => boolean) {
  const found: Element[] = [];
  const walk = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type === 'element') {
        if (test(child)) {
          found.push(child);
        }
        walk(child);
      }
    }
  };
  walk(tree);
  return found;
}

describe('publishedCorpus', () => {
  it('reads each document’s folder, readers and held move as the sync manifest names them', () => {
    const corpus = publishedCorpus(manifest);

    expect(corpus.rootFolderId).toBe('root');
    expect(corpus.folders.get('reference')).toEqual({
      id: 'reference',
      parentId: 'root',
      name: 'Reference',
      label: 'Reference',
      slug: 'reference',
    });
    expect(corpus.folders.get('root')?.slug).toBeUndefined();
    expect(corpus.documents.get('tone')).toEqual({
      id: 'tone',
      parentId: 'guides',
      slug: 'guides/tone',
      shortId: 'ffffff',
      title: 'Tone',
      modified: '2026-12-01T10:00:00.000Z',
      source: 'https://docs.google.com/document/d/ffffff/edit',
      publishedReaders: ['writers@example.com'],
      readersHeld: true,
    });
    expect(corpus.documents.get('zeta')?.readersHeld).toBeUndefined();
  });
});

describe('publishedOrder', () => {
  it('orders depth first, siblings as the navigation does', () => {
    expect([...publishedOrder(manifest, []).keys()]).toEqual([
      'reference',
      'reference/alpha',
      'reference/zeta',
      'guides',
      'guides/tone',
      // Its label begins with a quote, which sorts first.
      'loose',
      'empty',
      'empty/draft',
    ]);
  });

  it('puts a landing document first among its siblings', () => {
    const order = [...publishedOrder(manifest, ['Zeta']).keys()];

    expect(order.indexOf('reference/zeta')).toBeLessThan(
      order.indexOf('reference/alpha'),
    );
  });
});

describe('publishedFolderPages', () => {
  it('gives a page to each folder with an address above a served document', () => {
    expect([...publishedFolderPages(manifest, true)].sort()).toEqual([
      'guides',
      'reference',
    ]);
    expect(publishedFolderPages(manifest, false).size).toBe(0);
  });
});

describe('reportPages', () => {
  const access = {
    admins: ['admins@example.com'],
    rules: [
      {
        folder: 'reference',
        label: 'Reference',
        readers: ['engineering@example.com'],
      },
      { folder: 'guides', label: 'Guides', readers: ['writers@example.com'] },
    ],
  };

  it('says what is missing when the reports are not what the sync writes', () => {
    const drawn = reportPages(configuration()).draw({
      titleReport: 'not json',
      syncReport: JSON.stringify({ schemaVersion: 1 }),
      manifest,
    });

    expect(hastToString(parse(drawn.contentHealth))).toContain(
      'The next sync writes the report this page is built from.',
    );
    expect(hastToString(parse(drawn.accessReview))).toBe(
      'This site has no access rules: every signed-in member reads every document.',
    );
  });

  it('reviews the rules over the manifest, setting names from Drive as text', () => {
    const drawn = reportPages(configuration({ access })).draw({
      titleReport: JSON.stringify({
        schemaVersion: 2,
        checks: [],
        summary: {
          documents: 0,
          inspected: 0,
          severity: { fix: 0, note: 0 },
          checks: {},
        },
        documents: [],
      }),
      syncReport: JSON.stringify({
        schemaVersion: 3,
        generatedAt: '2026-12-01T10:00:00.000Z',
        summary: {
          published: { googleDocs: 4, pdfs: 0, sheets: 0, media: 0 },
          conversion: { markdown: 4, html: 0 },
          notPublished: 0,
          outOfDate: 0,
          incomplete: 0,
          notes: 0,
        },
        reasons: [],
        unpublished: [],
        ignoredFolders: [],
        noteKinds: [],
        notes: [],
      }),
      manifest,
    });
    const review = parse(drawn.accessReview);

    expect(select(review, (node) => node.tagName === 'img')).toEqual([]);
    const text = hastToString(review);
    expect(text).toContain(HOSTILE);
    expect(text).toContain('Reference');
    const [root] = select(review, (node) => node.tagName === 'access-review');
    expect(root?.properties.dataAdmins).toBe('admins@example.com');
    // A folder with a page links to it; one without has no link.
    const hrefs = select(review, (node) => node.tagName === 'a').map((node) =>
      String(node.properties.href),
    );
    expect(hrefs).toContain('/reference/');
    expect(hrefs).not.toContain('/empty/');

    // Content health names the folders closed for want of a rule.
    const health = parse(drawn.contentHealth);
    expect(
      select(
        health,
        (node) =>
          node.tagName === 'a' &&
          String(node.properties.href).endsWith('#folder-empty'),
      ),
    ).toHaveLength(1);
  });
});
