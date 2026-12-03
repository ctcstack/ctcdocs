/**
 * The converter in `workerd`, Cloudflare's runtime, where the publisher runs
 * it (ADR-053). The Worker is bundled by Wrangler as a deployment bundles it,
 * so a bundler that picks a browser build of a dependency, or a runtime that
 * implements `node:zlib` differently, fails here before it fails a publish.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import {
  crc32,
  createStoredZipFixture,
} from '../test-support/create-zip-fixture.js';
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

/**
 * A PNG whose header says 20 × 20 while its image data is that of 200 × 200:
 * its data inflates far beyond what the header allows, so no crop is made.
 */
function pngLargerThanItsHeader(): Uint8Array {
  const png = Buffer.from(gridPng(200, 200));
  // The IHDR chunk follows the signature: length, type, then width and height.
  png.writeUInt32BE(20, 16);
  png.writeUInt32BE(20, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
}

let profileBomb: Buffer | undefined;

/** A grid PNG carrying a color profile that would inflate to 100 MB, made once. */
function pngWithProfileBomb(): Uint8Array {
  profileBomb ??= deflateSync(Buffer.alloc(100_000_000));
  return pngWithProfile(profileBomb);
}

function pngWithProfile(compressedProfile: Buffer): Uint8Array {
  const png = Buffer.from(gridPng(64, 32));
  const data = Buffer.concat([
    Buffer.from('iCCP', 'latin1'),
    Buffer.from('synthetic\0\0', 'latin1'),
    compressedProfile,
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(data));
  // After the signature and the IHDR chunk.
  return Buffer.concat([
    png.subarray(0, 33),
    length,
    data,
    crc,
    png.subarray(33),
  ]);
}

/** Archives Node refuses, which workerd must refuse the same way. */
function hostileArchives(): [string, Uint8Array][] {
  const html = documentOfSize(70_000);
  return [
    [
      'an entry larger than it declares',
      createStoredZipFixture(
        [{ path: 'document.html', bytes: html, declaredBytes: 69_000 }],
        { deflate: true },
      ),
    ],
    [
      // Declares 1,000 bytes; holds 5 MB, which a ratio check cannot see.
      'an entry that inflates far beyond what it declares',
      createStoredZipFixture(
        [
          {
            path: 'document.html',
            bytes: Buffer.alloc(5_000_000, 0x20),
            declaredBytes: 1_000,
          },
        ],
        { deflate: true },
      ),
    ],
    [
      'an entry whose deflated stream is cut short',
      createStoredZipFixture([
        {
          path: 'document.html',
          bytes: html,
          deflated: deflateRawSync(Buffer.from(html)).subarray(0, 1_000),
        },
      ]),
    ],
  ];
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
    [
      'an image with a color profile that would inflate to 100 MB',
      createStoredZipFixture(
        [
          { path: 'document.html', bytes: crop },
          { path: 'images/image1.png', bytes: pngWithProfileBomb() },
          { path: 'images/image2.gif', bytes: Buffer.from('GIF89a synthetic') },
        ],
        { deflate: true },
      ),
    ],
    [
      'an image whose data is larger than its header says',
      createStoredZipFixture(
        [
          { path: 'document.html', bytes: crop },
          { path: 'images/image1.png', bytes: pngLargerThanItsHeader() },
          { path: 'images/image2.gif', bytes: Buffer.from('GIF89a synthetic') },
        ],
        { deflate: true },
      ),
    ],
  ];
}

/** Node's answer for `archive`, in the shape the Worker answers with. */
function nodeAnswer(archive: Uint8Array): unknown {
  try {
    return convertedForComparison(archive);
  } catch (error: unknown) {
    return {
      error: error instanceof Error ? `${error.name}: ${error.message}` : '',
    };
  }
}

/**
 * Sends `archive` to the Worker. A transport error, the local runtime's
 * connection reset under a busy CI runner, is retried once: a converter that
 * fails answers with an error, and a runtime that crashed fails the retry too.
 */
async function convertInWorker(
  worker: Unstable_DevWorker,
  archive: Uint8Array,
): Promise<Response> {
  const send = () => worker.fetch('/', { method: 'POST', body: archive });
  try {
    return await send();
  } catch (error: unknown) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
    return send();
  }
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
        experimental: {
          disableExperimentalWarning: true,
          disableDevRegistry: true,
        },
      },
    );
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  it('converts each export byte for byte as Node does', async () => {
    for (const [name, archive] of await archives()) {
      const response = await convertInWorker(worker, archive);
      const converted: unknown = await response.json();
      expect(converted, name).toEqual(convertedForComparison(archive));
    }
  }, 120_000);

  it('refuses each hostile export as Node does', async () => {
    for (const [name, archive] of hostileArchives()) {
      const response = await convertInWorker(worker, archive);
      const { error } = (await response.json()) as { error?: string };
      expect(response.status, name).toBe(500);
      expect({ error }, name).toEqual(nodeAnswer(archive));
    }
  }, 120_000);
});
