import { describe, expect, it } from 'vitest';

import type { SyncManifest } from '../manifest.js';
import { memoryStoreBucket, type StoreBucket } from '../store/bucket.js';
import { canonicalJson } from '../store/canonical.js';
import { runKey, SEED_KEY } from '../store/layout.js';
import {
  parsePublishedManifest,
  type PublishedManifest,
} from '../store/manifest.js';
import { readManifest, readPointer } from '../store/state.js';
import {
  BASE_CASE,
  caseDrive,
  directSteps,
  type PublishCase,
  SCAN_FILES,
  SETTINGS,
} from '../test-support/publisher-run-fixture.js';
import { planPublish, PublishStepError, runPublish } from './run.js';
import { publisherScan } from './scan.js';
import { checkSeeded, parseSeed, SeedError } from './seed.js';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const SCAN = await publisherScan(SCAN_FILES);
const HASH = `sha256:${'0'.repeat(64)}`;

let runs = 0;

/** A run of its own ID: an isolate keeps the context of the run it last read. */
async function run(bucket: StoreBucket, input: PublishCase) {
  runs += 1;
  const runId = `run-${String(runs)}`;
  const drive = caseDrive(input);
  const result = await runPublish(directSteps(), {
    bucket,
    drive,
    settings: SETTINGS,
    runId,
    scan: SCAN,
    now: () => NOW,
  });
  return { result, exported: drive.exported };
}

async function current(bucket: StoreBucket): Promise<PublishedManifest> {
  const found = await readPointer(bucket);
  if (!found) {
    throw new Error('Nothing is published.');
  }
  return parsePublishedManifest(
    (await readManifest(bucket, found.pointer.current.manifest)).manifest,
  );
}

/** The manifest the sync would keep in Git for what `store` publishes. */
function gitManifestOf(store: PublishedManifest): SyncManifest {
  return {
    schemaVersion: 3,
    converterVersion: store.versions.converter,
    normalizerVersion: store.versions.normalizer,
    driveId: store.driveId,
    rootFolderId: store.rootFolderId,
    generatedAt: '2026-12-01T00:00:00.000Z',
    documents: Object.fromEntries(
      Object.entries(store.documents).map(([fileId, document]) => [
        fileId,
        {
          googleFileId: fileId,
          googleParentId: document.googleParentId,
          googleName: document.googleName,
          displayTitle: document.title,
          googleModifiedTime: document.googleModifiedTime,
          sourceUrl: document.sourceUrl,
          stableSlug: document.address,
          generatedMarkdownPath: `src/content/docs/_generated/${fileId}.md`,
          generatedAssetsDirectory: `src/assets/generated/${fileId}`,
          contentHash: HASH,
          outputHash: HASH,
          lastSuccessfulSyncAt: '2026-12-01T00:00:00.000Z',
          exportMode: document.exportMode,
          warnings: [],
          shortId: document.shortId,
          publishedReaders: document.readers.groups,
          publishedChain: document.readers.chain,
        },
      ]),
    ),
    folders: Object.fromEntries(
      Object.entries(store.folders).map(([folderId, folder]) => [
        folderId,
        {
          googleFolderId: folderId,
          googleParentId: folder.googleParentId,
          googleName: folder.googleName,
          displayLabel: folder.label,
          sortOrder: folder.order,
          ...(folder.address === undefined
            ? {}
            : { stableSlug: folder.address }),
          ...(folder.shortId === undefined ? {} : { shortId: folder.shortId }),
        },
      ]),
    ),
    redirects: store.redirects,
  };
}

/**
 * A Git manifest for the base case that differs from what a store would
 * allocate on its own: other short IDs, a redirect, and Alpha published
 * from the team's folder, so its move to the open guides waits for a rule.
 */
async function seedOfBase(): Promise<SyncManifest> {
  const fresh = memoryStoreBucket(() => NOW);
  await run(fresh, BASE_CASE);
  const git = gitManifestOf(await current(fresh));
  const alpha = git.documents['doc-a'];
  const beta = git.documents['doc-b'];
  const guides = git.folders.guides;
  if (!alpha || !beta || !guides) {
    throw new Error('The base case changed.');
  }
  git.documents['doc-a'] = {
    ...alpha,
    shortId: 'a1a1a1',
    publishedReaders: ['team@example.com'],
    publishedChain: ['team', 'guides', 'root'],
  };
  git.documents['doc-b'] = { ...beta, shortId: 'b2b2b2' };
  git.folders.guides = { ...guides, shortId: 'f3f3f3' };
  git.redirects = {
    'old-alpha': {
      googleFileId: 'doc-a',
      targetSlug: alpha.stableSlug,
      createdAt: '2026-11-15T00:00:00.000Z',
    },
  };
  return git;
}

async function seeded(
  seed: unknown,
): Promise<ReturnType<typeof memoryStoreBucket>> {
  const bucket = memoryStoreBucket(() => NOW);
  await bucket.put(SEED_KEY, canonicalJson(seed), {
    contentType: 'application/json',
  });
  return bucket;
}

describe('a store seeded from the Git manifest', () => {
  it('keeps its short IDs, redirects and waiting moves, and exports every document', async () => {
    const seed = await seedOfBase();
    const bucket = await seeded(seed);

    const { result, exported } = await run(bucket, BASE_CASE);

    expect(result).toMatchObject({ committed: true, documents: 3, widened: 1 });
    expect(exported.sort()).toEqual(['doc-a', 'doc-b', 'doc-c']);
    const manifest = await current(bucket);
    expect(manifest.documents['doc-a']?.shortId).toBe('a1a1a1');
    expect(manifest.documents['doc-b']?.shortId).toBe('b2b2b2');
    expect(manifest.folders.guides?.shortId).toBe('f3f3f3');
    expect(manifest.redirects).toEqual(seed.redirects);
    // A store that started from nothing would open Alpha to everyone.
    expect(manifest.documents['doc-a']?.readers).toMatchObject({
      groups: ['team@example.com'],
      held: { chain: ['guides', 'root'] },
    });
    expect(checkSeeded(seed, manifest)).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('runs/'))).toEqual([]);
  });

  it('reads the seed no more once a publish committed', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    await run(bucket, BASE_CASE);
    const before = await readPointer(bucket);
    await bucket.put(SEED_KEY, canonicalJson(await seedOfBase()), {
      contentType: 'application/json',
    });

    const { exported } = await run(bucket, BASE_CASE);

    expect(exported).toEqual([]);
    expect((await readPointer(bucket))?.pointer.current).toEqual(
      before?.pointer.current,
    );
  });

  it('plans every step of the run from the seed its first step copied', async () => {
    const bucket = await seeded(await seedOfBase());
    const common = {
      bucket,
      drive: caseDrive(BASE_CASE),
      settings: SETTINGS,
      runId: 'run-planned',
      scan: SCAN,
    };
    const first = await planPublish({ ...common, now: NOW });
    await bucket.delete([SEED_KEY]);

    expect(await planPublish({ ...common, now: NOW })).toEqual(first);
    expect(first.exports.find((entry) => entry.fileId === 'doc-a')).toEqual({
      fileId: 'doc-a',
      shortId: 'a1a1a1',
    });
    expect(await bucket.get(runKey('run-planned', 'seed.json'))).toBeDefined();
  });

  it('tries again a document Git keeps an earlier version of, and stops when it is held', async () => {
    const seed = await seedOfBase();
    seed.held = {
      'doc-c': {
        reason: 'export-too-large',
        googleModifiedTime: '2026-11-01T10:00:00.000Z',
      },
    };

    const exportable = await seeded(seed);
    const { result } = await run(exportable, BASE_CASE);
    expect(result).toMatchObject({ committed: true, documents: 3, held: 0 });

    const refused = await seeded(seed);
    await expect(
      run(refused, { ...BASE_CASE, tooLarge: ['doc-c'] }),
    ).rejects.toThrow(new PublishStepError('seed-held'));
    expect(await readPointer(refused)).toBeUndefined();
  });

  it('keeps a document Git never published held, without exporting it', async () => {
    const seed = await seedOfBase();
    const { 'doc-c': gamma, ...documents } = seed.documents;
    seed.documents = documents;
    seed.held = {
      'doc-c': {
        reason: 'export-too-large',
        googleModifiedTime: gamma?.googleModifiedTime ?? '',
      },
    };
    const bucket = await seeded(seed);

    const { result, exported } = await run(bucket, BASE_CASE);

    expect(exported.sort()).toEqual(['doc-a', 'doc-b']);
    expect(result).toMatchObject({ committed: true, documents: 2 });
    expect((await current(bucket)).held['doc-c']).toEqual(seed.held['doc-c']);
  });

  it('refuses a seed of another Drive, and publishes nothing', async () => {
    const bucket = await seeded({
      ...(await seedOfBase()),
      driveId: 'other',
    });

    await expect(run(bucket, BASE_CASE)).rejects.toThrow(
      new PublishStepError('seed-invalid'),
    );
    expect(await readPointer(bucket)).toBeUndefined();
  });
});

describe('the seed', () => {
  it('names the fields it cannot read, never a value', async () => {
    const seed = await seedOfBase();
    const scope = { driveId: 'drive', rootFolderId: 'root' };
    expect(parseSeed(seed, scope)).toEqual(seed);

    const broken = { ...seed, documents: { x: { googleName: 'Secret plan' } } };
    expect(() => parseSeed(broken, scope)).toThrow(SeedError);
    expect(() => parseSeed(broken, scope)).not.toThrow(/Secret plan/u);
    expect(() => parseSeed({ ...seed, schemaVersion: 2 }, scope)).toThrow(
      SeedError,
    );

    const unidentified = { ...seed.documents['doc-a'] };
    delete unidentified.shortId;
    expect(() =>
      parseSeed(
        { ...seed, documents: { ...seed.documents, 'doc-a': unidentified } },
        scope,
      ),
    ).toThrow(/without a short ID/u);
  });

  it('finds every identity the first publish lost', async () => {
    const seed = await seedOfBase();
    const bucket = await seeded(seed);
    await run(bucket, BASE_CASE);
    const manifest = await current(bucket);
    const alpha = manifest.documents['doc-a'];
    const beta = manifest.documents['doc-b'];
    const guides = manifest.folders.guides;
    if (!alpha || !beta || !guides) {
      throw new Error('The base case changed.');
    }

    const lost = checkSeeded(seed, {
      ...manifest,
      documents: {
        ...manifest.documents,
        'doc-a': { ...alpha, shortId: 'ffffff' },
        'doc-b': {
          ...beta,
          address: 'elsewhere',
          readers: { groups: '*', chain: beta.readers.chain },
        },
      },
      folders: {
        ...manifest.folders,
        guides: { ...guides, shortId: 'eeeeee' },
      },
      redirects: {},
    });

    expect(lost).toEqual([
      'address:doc-b',
      'readers:doc-b',
      'redirect:doc-a',
      'short-id:doc-a',
      'short-id:guides',
    ]);
  });

  it('accepts an address the run moved when it redirects the old one there', async () => {
    const seed = await seedOfBase();
    const bucket = await seeded(seed);
    await run(bucket, BASE_CASE);
    const manifest = await current(bucket);
    const beta = manifest.documents['doc-b'];
    if (!beta) {
      throw new Error('The base case changed.');
    }

    expect(
      checkSeeded(seed, {
        ...manifest,
        documents: {
          ...manifest.documents,
          'doc-b': { ...beta, address: 'moved' },
        },
        redirects: {
          ...manifest.redirects,
          [beta.address]: {
            googleFileId: 'doc-b',
            targetSlug: 'moved',
            createdAt: NOW.toISOString(),
          },
        },
      }),
    ).toEqual([]);
  });
});
