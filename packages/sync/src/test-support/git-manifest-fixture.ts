/**
 * The manifest the Git sync would keep for what a store publishes, for the
 * tests of a project's move (ADR-053): the same documents, folders and
 * redirects in the Git manifest's shape.
 */
import type { SyncManifest } from '../manifest.js';
import type { PublishedManifest } from '../store/manifest.js';

const HASH = `sha256:${'0'.repeat(64)}`;

/** The manifest the sync would keep in Git for what `store` publishes. */
export function gitManifestOf(store: PublishedManifest): SyncManifest {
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
          contentHash: document.contentHash,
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
