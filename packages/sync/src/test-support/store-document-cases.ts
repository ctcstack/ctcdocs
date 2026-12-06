/**
 * Documents of every kind the publisher converts, as cases for
 * `runStoreCase`. Built in Node, with the synthetic fixtures the sync's own
 * tests use; no real content.
 */
import type { DriveItem } from '../google/drive-types.js';
import { createPdfFixture } from './create-pdf-fixture.js';
import { createXlsxFixture } from './create-xlsx-fixture.js';
import { createStoredZipFixture } from './create-zip-fixture.js';
import { gridPng } from './png-fixture.js';
import {
  SITE_ORIGIN,
  type StoreCase,
  toBase64,
} from './store-document-fixture.js';

const MODIFIED = '2026-11-01T10:00:00.000Z';
const CREATED = '2026-10-01T10:00:00.000Z';

function driveItem(
  id: string,
  name: string,
  mimeType: string,
  extra: Partial<DriveItem> = {},
): DriveItem {
  return {
    id,
    name,
    mimeType,
    parents: ['root'],
    modifiedTime: MODIFIED,
    createdTime: CREATED,
    trashed: false,
    ...extra,
  };
}

const text = (value: string) => toBase64(new TextEncoder().encode(value));

const LINKED = 'https://docs.google.com/document/d/doc-linked/edit';
const UNPUBLISHED = 'https://docs.google.com/document/d/doc-elsewhere/edit';

export const PDF_BYTES = createPdfFixture([
  ['Synthetic PDF', 'A line of text.'],
]);

export const PDF_CHECKSUM = 'a'.repeat(64);

export const IMAGE = gridPng(4, 4);

export const CASES: Record<string, StoreCase> = {
  'a Doc from its Markdown export': {
    item: driveItem(
      'doc-markdown',
      '01 Plain guide',
      'application/vnd.google-apps.document',
    ),
    title: 'Plain guide',
    exports: {
      markdown: text(
        [
          '# Plain guide',
          '',
          `Read [the linked guide](${LINKED}), [another](${UNPUBLISHED}),`,
          `[a page](${SITE_ORIGIN}/guides/missing/), [the site](${SITE_ORIGIN}/) and [the web](https://example.org/).`,
          '',
        ].join('\n'),
      ),
    },
  },
  'a Doc with an image, from its HTML export': {
    item: driveItem(
      'doc-image',
      'Illustrated guide',
      'application/vnd.google-apps.document',
    ),
    title: 'Illustrated guide',
    images: true,
    exports: {
      markdown: text('Illustrated guide\n'),
      htmlZip: toBase64(
        createStoredZipFixture([
          {
            path: 'IllustratedGuide.html',
            bytes: `<html><body><p>See <a href="${LINKED}">the linked guide</a>.</p><p><img src="images/image1.png" alt="A grid"></p><p>And again:</p><p><img src="images/image1.png" alt="The same grid"></p></body></html>`,
          },
          { path: 'images/image1.png', bytes: IMAGE },
        ]),
      ),
    },
  },
  'a PDF': {
    item: driveItem('pdf-file', 'Synthetic report.pdf', 'application/pdf', {
      size: String(PDF_BYTES.byteLength),
      sha256Checksum: PDF_CHECKSUM,
    }),
    title: 'Synthetic report',
    exports: { download: toBase64(PDF_BYTES) },
  },
  'a Google Sheet': {
    item: driveItem(
      'sheet-file',
      'Budget',
      'application/vnd.google-apps.spreadsheet',
    ),
    title: 'Budget',
    exports: {
      xlsx: toBase64(
        createXlsxFixture({
          sheets: [
            {
              name: 'Plan',
              cells: {
                A1: 'Item',
                B1: 'Cost',
                A2: 'Hosting',
                B2: 100,
                A3: 'Total',
                B3: { formula: 'SUM(B2:B2)', value: 100 },
              },
            },
          ],
        }),
      ),
    },
  },
  'a CSV file': {
    item: driveItem('csv-file', 'Contacts.csv', 'text/csv', {
      size: '40',
      sha256Checksum: 'b'.repeat(64),
    }),
    title: 'Contacts',
    exports: { download: text('Name,Role\nSam,Editor\nAlex,Reader\n') },
  },
  'a video': {
    item: driveItem('video-file', 'Walkthrough.mp4', 'video/mp4', {
      description: `A walkthrough. See ${LINKED}.`,
      videoMediaMetadata: { width: 1280, height: 720, durationMillis: 61_000 },
    }),
    title: 'Walkthrough',
    exports: {},
  },
};
