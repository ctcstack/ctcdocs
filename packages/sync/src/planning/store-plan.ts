/**
 * The plan of a publish, from the manifest the publisher keeps in the store
 * (ADR-053): the same decisions `planRun` makes for the sync, read from the
 * store instead of Git.
 *
 * Each fact the sync reads from a published page is in the store manifest:
 * the folders the page names, what its links point at, and whether its
 * objects are all in the bucket, as the store check found them. Nothing here
 * reads the bucket or Drive; the Workflow gives it what they returned.
 */
import type { HeldDocument } from '../generation/unpublished.js';
import type { InventorySelection } from '../inventory/inventory-graph.js';
import type { DocumentLink } from '../links/document-links.js';
import type {
  PlanDocumentRecord,
  PlanFolderRecord,
  PlanManifest,
} from '../manifest.js';
import type {
  PublishedDocument,
  PublishedManifest,
} from '../store/manifest.js';
import {
  type ExistingDocumentFacts,
  planRun,
  type PlanRunInput,
} from './plan-run.js';

/** A store manifest's document, as planning reads a manifest record. */
export type StorePlanRecord = PlanDocumentRecord & {
  readonly published: PublishedDocument;
};

function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

/** The store manifest as planning reads a manifest. */
function planManifestOf(
  manifest: PublishedManifest,
): PlanManifest<StorePlanRecord> {
  const documents: Record<string, StorePlanRecord> = {};
  for (const [fileId, document] of Object.entries(manifest.documents)) {
    documents[fileId] = {
      googleFileId: fileId,
      googleParentId: document.googleParentId,
      googleName: document.googleName,
      googleModifiedTime: document.googleModifiedTime,
      stableSlug: document.address,
      shortId: document.shortId,
      exportMode: document.exportMode,
      ...optional('sourceChecksum', document.sourceChecksum),
      ...optional('pdfTextVersion', document.pdfTextVersion),
      ...optional('sheetVersion', document.sheetVersion),
      ...optional('undescribedImages', document.undescribedImages),
      ...optional('croppedImages', document.croppedImages),
      ...optional('imageVersion', document.imageVersion),
      published: document,
    };
  }
  const folders: Record<string, PlanFolderRecord> = {};
  for (const [folderId, folder] of Object.entries(manifest.folders)) {
    folders[folderId] = {
      googleFolderId: folderId,
      googleParentId: folder.googleParentId,
      googleName: folder.googleName,
      ...optional('stableSlug', folder.address),
      ...optional('shortId', folder.shortId),
    };
  }
  return {
    converterVersion: manifest.versions.converter,
    normalizerVersion: manifest.versions.normalizer,
    documents,
    folders,
    redirects: manifest.redirects,
    ...(Object.keys(manifest.held).length > 0 ? { held: manifest.held } : {}),
  };
}

/** What a document's recorded links point at, as the sync reads a page's. */
function linksOf(document: PublishedDocument): DocumentLink[] {
  return [
    ...document.links.permanent.map((shortId): DocumentLink => ({
      kind: 'permanent',
      shortId,
    })),
    ...document.links.google.map((fileId): DocumentLink => ({
      kind: 'google',
      fileId,
      typed: false,
    })),
    ...document.links.addresses.map((path): DocumentLink => ({
      kind: 'address',
      path,
    })),
  ];
}

/** The facts the sync reads from a page, from the store manifest. */
function storeFacts(
  document: PublishedDocument,
  missing: ReadonlySet<string>,
): ExistingDocumentFacts {
  const { objects } = document;
  const incomplete = [
    objects.text,
    ...(objects.parts === undefined ? [] : [objects.parts]),
    ...objects.files,
  ].some((key) => missing.has(key));
  return {
    published: !incomplete,
    folderPath: incomplete ? undefined : document.folderPath,
    links: incomplete ? undefined : () => linksOf(document),
    outputInvalid: incomplete,
    hasAssets: objects.files.length > 0,
  };
}

export interface StorePlanInput extends Omit<
  PlanRunInput<StorePlanRecord>,
  'existing' | 'manifest' | 'outdatedFacts'
> {
  readonly manifest: PublishedManifest;
  /**
   * Documents whose title facts the store's title report holds in an
   * earlier shape, exported again once (ADR-034); none when omitted.
   */
  readonly outdatedFacts?: ReadonlySet<string>;
  /** Content objects the store check found missing (`checkStore`). */
  readonly missing: readonly string[];
  readonly selection: InventorySelection;
  readonly heldBefore: ReadonlyMap<string, HeldDocument>;
}

/** What `planFromStore` decides. */
export type StorePlan = ReturnType<typeof planFromStore>;

/** The plan of a publish over the store's current manifest. */
export function planFromStore(input: StorePlanInput) {
  const { manifest, missing, outdatedFacts, ...rest } = input;
  const view = planManifestOf(manifest);
  const absent = new Set(missing);
  return planRun({
    ...rest,
    manifest: view,
    outdatedFacts: outdatedFacts ?? new Set(),
    existing: (fileId) => {
      const record = Object.hasOwn(view.documents, fileId)
        ? view.documents[fileId]
        : undefined;
      return record ? storeFacts(record.published, absent) : undefined;
    },
  });
}
