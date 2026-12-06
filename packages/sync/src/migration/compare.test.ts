import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { SyncManifest } from '../manifest.js';
import { runPublish } from '../publisher/run.js';
import { publisherScan } from '../publisher/scan.js';
import { memoryStoreBucket } from '../store/bucket.js';
import { fileKey } from '../store/layout.js';
import type { PublishedManifest } from '../store/manifest.js';
import { gitManifestOf } from '../test-support/git-manifest-fixture.js';
import {
  BASE_CASE,
  caseDrive,
  directSteps,
  SCAN_FILES,
  SETTINGS,
} from '../test-support/publisher-run-fixture.js';
import { type GitSide, comparePipelines, type StoreSide } from './compare.js';
import { storeSide } from './sides.js';

const NOW = new Date('2026-12-05T12:00:00.000Z');

/** The store after a first publish of the base case. */
async function published(): Promise<StoreSide> {
  const bucket = memoryStoreBucket(() => NOW);
  await runPublish(directSteps(), {
    bucket,
    drive: caseDrive(BASE_CASE),
    settings: SETTINGS,
    runId: 'compare',
    scan: await publisherScan(SCAN_FILES),
    now: () => NOW,
  });
  return storeSide(bucket);
}

function git(
  manifest: SyncManifest,
  pages: Record<string, string> = {},
  images: Record<string, Uint8Array> = {},
): GitSide {
  return {
    manifest,
    readBody: (record) => Promise.resolve(pages[record.googleFileId]),
    readImage: (_record, url) => Promise.resolve(images[url]),
  };
}

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

describe('the comparison of the two pipelines', () => {
  it('finds nothing when both publish the same', async () => {
    const store = await published();
    expect(
      await comparePipelines(git(gitManifestOf(store.manifest)), store),
    ).toEqual([]);
  });

  it('names each difference by code and Drive ID, never by title', async () => {
    const store = await published();
    const manifest = gitManifestOf(store.manifest);
    const documents = { ...manifest.documents };
    delete documents['doc-c'];
    const alpha = documents['doc-a'];
    const beta = documents['doc-b'];
    const guides = manifest.folders.guides;
    if (!alpha || !beta || !guides) {
      throw new Error('The base case changed.');
    }
    const changed: SyncManifest = {
      ...manifest,
      documents: {
        ...documents,
        'doc-a': {
          ...alpha,
          shortId: 'ffffff',
          displayTitle: 'Another title',
          contentHash: `sha256:${'1'.repeat(64)}`,
        },
        'doc-b': {
          ...beta,
          stableSlug: 'elsewhere',
          publishedReaders: '*',
        },
      },
      folders: {
        ...manifest.folders,
        guides: { ...guides, shortId: 'eeeeee' },
      },
      redirects: {
        gone: {
          googleFileId: 'doc-a',
          targetSlug: alpha.stableSlug,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      },
    };

    const differences = await comparePipelines(git(changed), store);

    expect(differences).toEqual([
      { code: 'address', id: 'doc-b' },
      { code: 'content', id: 'doc-a' },
      { code: 'only-in-store', id: 'doc-c' },
      { code: 'readers', id: 'doc-b' },
      { code: 'redirect', id: 'gone' },
      { code: 'short-id', id: 'doc-a' },
      { code: 'short-id', id: 'guides' },
      { code: 'title', id: 'doc-a' },
    ]);
    expect(JSON.stringify(differences)).not.toMatch(/Alpha|Another/u);
  });

  it('lets each pipeline date a redirect by its own run', async () => {
    const store = await published();
    const alpha = store.manifest.documents['doc-a'];
    if (!alpha) {
      throw new Error('The base case changed.');
    }
    const redirect = (createdAt: string) => ({
      old: { googleFileId: 'doc-a', targetSlug: alpha.address, createdAt },
    });
    const manifest = {
      ...gitManifestOf(store.manifest),
      redirects: redirect('2026-12-01T00:00:00.000Z'),
    };

    expect(
      await comparePipelines(git(manifest), {
        ...store,
        manifest: {
          ...store.manifest,
          redirects: redirect('2026-12-02T00:00:00.000Z'),
        },
      }),
    ).toEqual([]);
  });

  /** The store side with doc-a's text replaced, naming one image. */
  async function storedWithImage(
    text: (key: string) => string,
  ): Promise<{ base: StoreSide; store: StoreSide; image: Uint8Array }> {
    const store = await published();
    const image = new TextEncoder().encode('png bytes');
    const key = fileKey('doc-a', sha256(image), 'png');
    const alpha = store.manifest.documents['doc-a'];
    if (!alpha) {
      throw new Error('The base case changed.');
    }
    const textKey = 'text/stored-alpha';
    return {
      base: store,
      image,
      store: {
        manifest: {
          ...store.manifest,
          documents: {
            ...store.manifest.documents,
            'doc-a': {
              ...alpha,
              contentHash: `sha256:${'2'.repeat(64)}`,
              objects: { ...alpha.objects, text: textKey, files: [key] },
            },
          },
        } satisfies PublishedManifest,
        readText: (wanted) =>
          Promise.resolve(
            wanted === textKey
              ? new TextEncoder().encode(text(key))
              : undefined,
          ),
      },
    };
  }

  it.each([
    ['Markdown', (url: string) => `# Alpha\n\n![A panel](${url})\n`],
    [
      'a raw HTML table',
      (url: string) =>
        `# Alpha\n\n<table><tbody><tr><td>A panel <img alt="" src="${url}"></td></tr></tbody></table>\n`,
    ],
  ])("knows each pipeline's images in %s by their bytes", async (_, page) => {
    const {
      base,
      store: withImage,
      image,
    } = await storedWithImage((key) => page(key));
    const gitUrl = '../../assets/generated/doc-a/image-001.png';
    const body = page(gitUrl);
    const manifest = gitManifestOf(base.manifest);

    expect(
      await comparePipelines(
        git(manifest, { 'doc-a': body }, { [gitUrl]: image }),
        withImage,
      ),
    ).toEqual([]);
    expect(
      await comparePipelines(
        git(
          manifest,
          { 'doc-a': body },
          { [gitUrl]: new TextEncoder().encode('other bytes') },
        ),
        withImage,
      ),
    ).toEqual([{ code: 'content', id: 'doc-a' }]);
    expect(
      await comparePipelines(
        git(
          manifest,
          { 'doc-a': body.replace('A panel', 'Another panel') },
          { [gitUrl]: image },
        ),
        withImage,
      ),
    ).toEqual([{ code: 'content', id: 'doc-a' }]);
  });
});
