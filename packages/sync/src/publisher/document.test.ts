import { describe, expect, it } from 'vitest';

import { PDF_TEXT_VERSION } from '../pdf/read-pdf.js';
import { sha256Hex } from '../store/canonical.js';
import { fileKey, textKey } from '../store/layout.js';
import {
  parsePublishedManifest,
  type PublishedDocument,
  storeIndexOfDocuments,
} from '../store/manifest.js';
import { publishedState } from '../test-support/published-state.js';
import {
  CASES,
  IMAGE,
  PDF_BYTES,
  PDF_CHECKSUM,
} from '../test-support/store-document-cases.js';
import {
  runStoreCase,
  type StoreCase,
  toBase64,
} from '../test-support/store-document-fixture.js';

function storeCase(name: string): StoreCase {
  const found = CASES[name];
  if (!found) {
    throw new Error(`No case ${name}.`);
  }
  return found;
}

/** The case's document as the current manifest would hold it. */
async function published(name: string) {
  const first = await runStoreCase(storeCase(name));
  const document = {
    ...first.facts,
    objects: { ...first.facts.objects, md: '0'.repeat(64), parts: '' },
  } as unknown as PublishedDocument;
  const objects: Record<string, string> = {
    [first.text.key]: toBase64(new TextEncoder().encode(first.text.body)),
  };
  for (const file of first.files) {
    objects[file.key] = file.bytes;
  }
  return { first, document, objects };
}

describe('storeDocument', () => {
  it('keeps a Doc as its body, named by its hash, with its links by kind', async () => {
    const stored = await runStoreCase(
      storeCase('a Doc from its Markdown export'),
    );
    expect(stored.text.key).toBe(
      textKey(await sha256Hex(new TextEncoder().encode(stored.text.body))),
    );
    expect(stored.text.body).not.toMatch(/^---/u);
    expect(stored.text.body).toContain('](/d/a1b2c3/)');
    expect(stored.files).toEqual([]);
    expect(stored.facts).toMatchObject({
      title: 'Plain guide',
      format: 'google-doc',
      exportMode: 'markdown',
      sourceUrl: 'https://docs.google.com/document/d/doc-markdown/edit',
      googleModifiedTime: '2026-11-01T10:00:00.000Z',
      links: {
        permanent: ['a1b2c3'],
        google: ['doc-elsewhere'],
        addresses: ['guides/missing'],
      },
      objects: { text: stored.text.key, files: [] },
    });
    expect(stored.facts.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });

  it('names an image in the text by its key in the store, stored once', async () => {
    const stored = await runStoreCase(
      storeCase('a Doc with an image, from its HTML export'),
    );
    const key = fileKey('doc-image', await sha256Hex(IMAGE), 'png');
    expect(stored.files).toEqual([
      { key, contentType: 'image/png', bytes: toBase64(IMAGE) },
    ]);
    expect(stored.text.body.split(key)).toHaveLength(3);
    expect(stored.text.body).not.toContain('assets/generated');
    expect(stored.facts).toMatchObject({
      exportMode: 'hybrid',
      links: { permanent: ['a1b2c3'], google: [], addresses: [] },
      objects: { files: [key] },
    });
  });

  it('keeps a PDF as its text and its file, with the facts its page shows', async () => {
    const stored = await runStoreCase(storeCase('a PDF'));
    const key = fileKey('pdf-file', await sha256Hex(PDF_BYTES), 'pdf');
    expect(stored.calls).toEqual(['download']);
    expect(stored.text.body).toContain('Synthetic PDF');
    expect(stored.files.map((file) => [file.key, file.contentType])).toEqual([
      [key, 'application/pdf'],
    ]);
    expect(stored.facts).toMatchObject({
      format: 'pdf',
      sourceChecksum: `sha256:${PDF_CHECKSUM}`,
      pdfTextVersion: PDF_TEXT_VERSION,
      pdf: { file: 'synthetic-report.pdf', pages: 1 },
    });
  });

  it('reuses an unchanged PDF from the bucket without reading Drive', async () => {
    const { first, document, objects } = await published('a PDF');
    // No Drive answer: reading Drive would fail the case.
    const again = await runStoreCase({
      ...storeCase('a PDF'),
      exports: {},
      previous: { document, objects },
    });
    expect(again.calls).toEqual([]);
    expect(again.text).toEqual(first.text);
    expect(again.files).toEqual(first.files);
    expect(again.facts).toEqual(first.facts);
  });

  it('reads a PDF again when the bucket has lost its file', async () => {
    const { first, document, objects } = await published('a PDF');
    const [file] = first.files;
    const kept = Object.fromEntries(
      Object.entries(objects).filter(([key]) => key !== file?.key),
    );
    const again = await runStoreCase({
      ...storeCase('a PDF'),
      previous: { document, objects: kept },
    });
    expect(again.calls).toEqual(['download']);
    expect(again.files).toEqual(first.files);
  });

  it('reuses an unchanged spreadsheet file only under the same title', async () => {
    const { first, document, objects } = await published('a CSV file');
    const same = await runStoreCase({
      ...storeCase('a CSV file'),
      previous: { document, objects },
    });
    expect(same.calls).toEqual([]);
    expect(same.text).toEqual(first.text);
    const renamed = await runStoreCase({
      ...storeCase('a CSV file'),
      title: 'People',
      previous: { document, objects },
    });
    expect(renamed.calls).toEqual(['download']);
  });

  it('keeps a Google Sheet and a recording with the facts their pages show', async () => {
    const sheet = await runStoreCase(storeCase('a Google Sheet'));
    expect(sheet.calls).toEqual(['xlsx']);
    expect(sheet.facts).toMatchObject({
      format: 'sheet',
      sheet: { sheets: 1, formulas: 1, googleSheet: true },
    });
    const video = await runStoreCase(storeCase('a video'));
    expect(video.calls).toEqual([]);
    expect(video.files).toEqual([]);
    expect(video.facts).toMatchObject({
      format: 'video',
      exportMode: 'video',
      media: { kind: 'video', seconds: 61, width: 1280, height: 720 },
      links: { permanent: ['a1b2c3'] },
    });
  });

  it('gives equal bytes and facts for equal input', async () => {
    for (const name of Object.keys(CASES)) {
      expect(await runStoreCase(storeCase(name)), name).toEqual(
        await runStoreCase(storeCase(name)),
      );
    }
  });

  it('gives facts the store manifest accepts, for every kind of document', async () => {
    const { manifest } = await publishedState();
    const placed = manifest.documents['doc-open'];
    if (!placed) {
      throw new Error('The state has no doc-open.');
    }
    for (const name of Object.keys(CASES)) {
      const { facts } = await runStoreCase(storeCase(name));
      const document: PublishedDocument = {
        ...placed,
        ...facts,
        objects: { ...placed.objects, ...facts.objects },
      };
      const documents = { ...manifest.documents, 'doc-open': document };
      const candidate = {
        ...manifest,
        documents,
        store: storeIndexOfDocuments(documents),
      };
      expect(
        parsePublishedManifest(JSON.parse(JSON.stringify(candidate))).documents[
          'doc-open'
        ],
        name,
      ).toEqual(document);
    }
  });
});
