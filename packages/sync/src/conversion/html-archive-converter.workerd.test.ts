/**
 * The converter in `workerd`, Cloudflare's runtime, where the publisher runs
 * it (ADR-053). The Worker is bundled by Wrangler as a deployment bundles it,
 * so a bundler that picks a browser build of a dependency, or a runtime that
 * implements `node:zlib` differently, fails here before it fails a publish.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import { createStoredZipFixture } from '../test-support/create-zip-fixture.js';
import { gridPng } from '../test-support/png-fixture.js';
import { convertedForComparison } from '../test-support/workerd-converter.worker.js';

const htmlFixtureDirectory = new URL('../../fixtures/html/', import.meta.url);

/**
 * A document of exactly `size` bytes with a table, emphasis and many
 * paragraphs. Some sizes, such as 70,000 bytes, were refused by `workerd`'s
 * `node:zlib` when inflated with a limit just above them.
 */
function documentOfSize(size: number): string {
  const head =
    '<html><body><h2>Synthetic heading</h2>' +
    '<table><tr><td>Cell <b>one</b></td><td>Cell two</td></tr></table>';
  const tail = '</body></html>';
  const paragraphs: string[] = [];
  let length = head.length + tail.length;
  for (let index = 0; length < size - 200; index += 1) {
    const paragraph = `<p>Paragraph ${index} says <i>something</i> about item ${index * 7919}.</p>`;
    paragraphs.push(paragraph);
    length += paragraph.length;
  }
  const filler = `<p>${'x'.repeat(Math.max(0, size - length - 7))}</p>`;
  return `${head}${paragraphs.join('')}${filler}${tail}`;
}

async function archives(): Promise<[string, Uint8Array][]> {
  const crop = await readFile(
    new URL('google-image-crop.html', htmlFixtureDirectory),
  );
  return [
    ...[70_000, 140_000, 300_000].map((size): [string, Uint8Array] => [
      `a document of ${size} bytes`,
      createStoredZipFixture(
        [{ path: 'document.html', bytes: documentOfSize(size) }],
        { deflate: true },
      ),
    ]),
    [
      'images cropped in Google Docs',
      createStoredZipFixture(
        [
          { path: 'document.html', bytes: crop },
          // 100 rows of 1 + 175 × 4 bytes inflate to 70,100 bytes.
          { path: 'images/image1.png', bytes: gridPng(175, 100) },
          { path: 'images/image2.gif', bytes: Buffer.from('GIF89a synthetic') },
        ],
        { deflate: true },
      ),
    ],
  ];
}

describe('the converter in workerd', () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    worker = await unstable_dev(
      fileURLToPath(
        new URL('../test-support/workerd-converter.worker.ts', import.meta.url),
      ),
      {
        compatibilityDate: '2026-09-01',
        compatibilityFlags: ['nodejs_compat'],
        logLevel: 'error',
        experimental: { disableExperimentalWarning: true },
      },
    );
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  it('converts each export byte for byte as Node does', async () => {
    for (const [name, archive] of await archives()) {
      const response = await worker.fetch('/', {
        method: 'POST',
        body: archive,
      });
      const converted: unknown = await response.json();
      expect(converted, name).toEqual(convertedForComparison(archive));
    }
  }, 120_000);
});
