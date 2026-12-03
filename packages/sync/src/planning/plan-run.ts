/**
 * What a run will do, decided before anything is exported: which documents
 * an earlier run held stay held, every address, short ID and redirect, the
 * folders' records, and which documents are exported again (ADR-053).
 *
 * It reads nothing itself. The sync gives it the manifest it keeps in Git
 * and the facts it reads from each published page; the publisher gives it
 * the manifest it keeps in the store and the same facts from it. Both reach
 * the same decisions from the same state, so the two pipelines cannot drift
 * apart while they run side by side.
 */
import { IMAGE_VERSION } from '../assets/crop-png.js';
import { type HeldDocument } from '../generation/unpublished.js';
import { sectionIndexPath } from '../generation/section-index.js';
import {
  GOOGLE_DRIVE_PDF_MIME_TYPE,
  mediaKind,
  spreadsheetFormat,
} from '../google/drive-types.js';
import {
  type InventorySelection,
  type RecordedPlacement,
  type SelectedInventoryItem,
  withDocumentsHeldBack,
} from '../inventory/inventory-graph.js';
import { type DocumentLink } from '../links/document-links.js';
import { type InternalLinkTargets } from '../links/rewrite-internal-links.js';
import {
  CONVERTER_VERSION,
  NORMALIZER_VERSION,
  type PlanDocumentRecord,
  type PlanManifest,
  type SyncedFolderRecord,
} from '../manifest.js';
import { mediaChecksum } from '../media/media-page.js';
import { parseOrderedLabel } from '../ordered-label.js';
import { PDF_TEXT_VERSION } from '../pdf/read-pdf.js';
import { keepPreviousAddresses } from '../redirect-history.js';
import { SHEET_VERSION } from '../sheet/sheet-markdown.js';
import { allocateShortIds } from '../short-id.js';
import { allocateReseededSlug, allocateStableSlugs } from '../slug.js';
import { type AddressPolicy, permanentLinkPath } from '@ctcstack/ctcdocs-core';

export class SyncSelectionError extends Error {
  override readonly name = 'SyncSelectionError';
}

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** What the run knows of a document it published before. */
export interface ExistingDocumentFacts {
  /** Whether its published page could be read at all. */
  readonly published: boolean;
  /** The folder labels its page names, when the page records them. */
  readonly folderPath: readonly string[] | undefined;
  /** Its links, read only when the corpus changed in a way links notice. */
  readonly links: (() => readonly DocumentLink[]) | undefined;
  /** Whether its page or files are missing or not what the manifest says. */
  readonly outputInvalid: boolean;
  /** Whether it has published images or files. */
  readonly hasAssets: boolean;
}

export interface PlanRunInput<TRecord extends PlanDocumentRecord> {
  readonly manifest: PlanManifest<TRecord>;
  readonly selection: InventorySelection;
  readonly heldBefore: ReadonlyMap<string, HeldDocument>;
  readonly scanSetup: string | undefined;
  readonly options: {
    readonly full?: boolean;
    readonly fileId?: string;
    readonly reseedSlugFileId?: string;
  };
  readonly navigation: {
    readonly addresses: AddressPolicy;
    readonly sectionIndexPages: boolean;
  };
  readonly runTimestamp: string;
  /** Every origin a link to the site may use, without repeats. */
  readonly siteOrigins: readonly string[];
  /** Documents whose source facts an earlier shape recorded (ADR-034). */
  readonly outdatedFacts: ReadonlySet<string>;
  /** The facts of a document the manifest records. */
  existing(fileId: string): ExistingDocumentFacts | undefined;
}

/** A document the run publishes, and whether it exports it again. */
export interface PlannedItem<TRecord extends PlanDocumentRecord> {
  readonly selected: SelectedInventoryItem;
  readonly stableSlug: string;
  readonly shortId: string;
  readonly existingRecord?: TRecord;
  readonly existingOutputInvalid: boolean;
  readonly metadataChanged: boolean;
  readonly needsExport: boolean;
  readonly added: boolean;
}

/** The labels of the folders between the root and a document, as its page names them. */
function documentFolderPath(selected: SelectedInventoryItem): string[] {
  return selected.path
    .slice(1, -1)
    .map((segment) => parseOrderedLabel(segment).label);
}

function sameFolderPath(
  recorded: readonly string[] | undefined,
  current: readonly string[],
): boolean {
  return (
    recorded !== undefined &&
    recorded.length === current.length &&
    recorded.every((label, index) => label === current[index])
  );
}

/**
 * Which of a published page's links this run's change to the corpus reaches.
 * A link names an item by its permanent link once the item is published, or
 * by its Google address or site address until it is (ADR-022): so a page
 * changes when an item it links to starts or stops being published, or when
 * an address it names starts or stops naming an item, and not when an item
 * it links to is renamed or moved.
 */
function corpusChangeReach(
  existing: PlanManifest,
  targets: InternalLinkTargets,
): (links: () => readonly DocumentLink[]) => boolean {
  const publishedBefore = new Map<string, string>();
  for (const record of Object.values(existing.documents)) {
    if (record.shortId) {
      publishedBefore.set(record.googleFileId, record.shortId);
    }
  }
  for (const record of Object.values(existing.folders)) {
    if (record.shortId) {
      publishedBefore.set(record.googleFolderId, record.shortId);
    }
  }
  const changedItems = new Set<string>();
  for (const [itemId, shortId] of publishedBefore) {
    if (targets.shortIds.get(itemId) !== shortId) {
      changedItems.add(itemId);
    }
  }
  for (const [itemId, shortId] of targets.shortIds) {
    if (publishedBefore.get(itemId) !== shortId) {
      changedItems.add(itemId);
    }
  }
  const publishedShortIds = new Set(targets.shortIds.values());

  const ownersBefore = new Map<string, string>([
    ...Object.entries(existing.redirects).map(
      ([source, redirect]) => [source, redirect.googleFileId] as const,
    ),
    ...Object.values(existing.folders).flatMap((record) =>
      record.stableSlug
        ? [[record.stableSlug, record.googleFolderId] as const]
        : [],
    ),
    ...Object.values(existing.documents).map(
      (record) => [record.stableSlug, record.googleFileId] as const,
    ),
  ]);
  const changedAddresses = new Set<string>();
  for (const path of new Set([
    ...ownersBefore.keys(),
    ...targets.addressOwners.keys(),
  ])) {
    if (ownersBefore.get(path) !== targets.addressOwners.get(path)) {
      changedAddresses.add(path);
    }
  }

  if (changedItems.size === 0 && changedAddresses.size === 0) {
    return () => false;
  }
  return (links) =>
    links().some((link) => {
      switch (link.kind) {
        case 'google':
          return changedItems.has(link.fileId);
        case 'permanent':
          return !publishedShortIds.has(link.shortId);
        case 'address':
          return changedAddresses.has(link.path);
        // The sync leaves a download address as it is, whatever its file.
        case 'download':
          return false;
      }
    });
}

/**
 * The documents an earlier run held that Drive still reports at the version
 * they failed at (ADR-053). They are held again without being exported. One
 * held for a secret scan finding is held again only under the same scan
 * setup, so an allowlist entry or a new scanner tries it again (ADR-056).
 */
function unchangedHolds(
  manifest: PlanManifest,
  selection: InventorySelection,
  held: ReadonlyMap<string, HeldDocument>,
  scanSetup: string | undefined,
): Map<string, HeldDocument> {
  const modifiedTimes = new Map(
    selection.documents.map((document) => [
      document.item.id,
      document.item.modifiedTime,
    ]),
  );
  return new Map(
    Object.entries(manifest.held ?? {}).flatMap(([fileId, recorded]) =>
      !held.has(fileId) &&
      modifiedTimes.get(fileId) === recorded.googleModifiedTime &&
      (recorded.reason !== 'secret-found' ||
        (scanSetup !== undefined && recorded.scan === scanSetup))
        ? [
            [
              fileId,
              {
                reason: recorded.reason,
                ...(recorded.detail ? { detail: recorded.detail } : {}),
              },
            ] as const,
          ]
        : [],
    ),
  );
}

/**
 * The requests a run refuses before it reads anything: a targeted export
 * under a new converter, and a targeted file the corpus does not hold.
 */
export function checkRunSelection(
  input: Pick<
    PlanRunInput<PlanDocumentRecord>,
    'manifest' | 'options' | 'selection'
  >,
): void {
  const { manifest, options, selection } = input;
  const targetedFileId = options.fileId ?? options.reseedSlugFileId;
  const versionChanged =
    manifest.converterVersion !== CONVERTER_VERSION ||
    manifest.normalizerVersion !== NORMALIZER_VERSION;
  if (
    targetedFileId &&
    versionChanged &&
    Object.keys(manifest.documents).length > 0
  ) {
    throw new SyncSelectionError(
      'A converter version change requires a full-corpus sync before targeted export.',
    );
  }
  if (
    targetedFileId &&
    !selection.documents.some((document) => document.item.id === targetedFileId)
  ) {
    throw new SyncSelectionError(
      'The requested Google file ID is not a document in the selected corpus.',
    );
  }
}

/**
 * Decides the run: holds, addresses, short IDs, redirects, the folders'
 * records, and which documents are exported again.
 */
export function planRun<TRecord extends PlanDocumentRecord>(
  input: PlanRunInput<TRecord>,
) {
  const existingManifest = input.manifest;
  const versionChanged =
    existingManifest.converterVersion !== CONVERTER_VERSION ||
    existingManifest.normalizerVersion !== NORMALIZER_VERSION;
  const forceFullExport = input.options.full || versionChanged;
  const targetedFileId = input.options.fileId ?? input.options.reseedSlugFileId;
  /*
   * A document an earlier run held stays held while Drive reports the version
   * it failed at, without another export. A full run, or a new converter,
   * tries every one again (ADR-053).
   */
  const held: ReadonlyMap<string, HeldDocument> =
    forceFullExport || targetedFileId
      ? input.heldBefore
      : new Map([
          ...input.heldBefore,
          ...unchangedHolds(
            existingManifest,
            input.selection,
            input.heldBefore,
            input.scanSetup,
          ),
        ]);
  checkRunSelection(input);
  const replacements = new Map<string, RecordedPlacement>();
  const removals = new Set<string>();
  for (const fileId of held.keys()) {
    const record = existingManifest.documents[fileId];
    if (record?.googleParentId) {
      replacements.set(fileId, {
        name: record.googleName,
        parentId: record.googleParentId,
        modifiedTime: record.googleModifiedTime,
      });
    } else {
      removals.add(fileId);
    }
  }
  const heldBack = withDocumentsHeldBack(
    input.selection,
    replacements,
    removals,
  );
  const { selection } = heldBack;
  /** Held-back documents whose published version stays on the site. */
  const kept = new Map(
    [...heldBack.replaced].flatMap((fileId) => {
      const record = existingManifest.documents[fileId];
      return record ? [[fileId, record] as const] : [];
    }),
  );
  /*
   * A redirect leaves with its target (ADR-021). Only a run over the whole
   * corpus knows what left; a targeted run keeps every redirect it found.
   */
  const currentItemIds = new Set([
    ...selection.folders.map((folder) => folder.item.id),
    ...selection.documents.map((document) => document.item.id),
  ]);
  let redirects = Object.fromEntries(
    Object.entries(existingManifest.redirects)
      .filter(
        ([, redirect]) =>
          targetedFileId !== undefined ||
          currentItemIds.has(redirect.googleFileId),
      )
      .map(([slug, redirect]) => [slug, { ...redirect }]),
  );
  /*
   * A targeted run sees one document, so it cannot tell a rename from a
   * collision elsewhere in the corpus: it keeps every address where it is.
   */
  const addressPolicy = targetedFileId ? 'stable' : input.navigation.addresses;
  const slugAllocation = allocateStableSlugs(
    selection.folders,
    selection.documents,
    { ...existingManifest, redirects },
    addressPolicy,
    new Set(kept.keys()),
  );
  const stableSlugs = slugAllocation.documents;
  const folderSlugs = slugAllocation.folders;
  if (addressPolicy === 'follow-names') {
    redirects = keepPreviousAddresses(
      redirects,
      slugAllocation.moves,
      new Map([...stableSlugs, ...folderSlugs]),
      input.runTimestamp,
    );
  }
  const shortIds = allocateShortIds(
    selection.folders,
    selection.documents,
    existingManifest,
    selection.rootFolderId,
  );
  let slugChange: { oldSlug: string; newSlug: string } | undefined;
  if (input.options.reseedSlugFileId) {
    const existingRecord =
      existingManifest.documents[input.options.reseedSlugFileId];
    const selected = selection.documents.find(
      (document) => document.item.id === input.options.reseedSlugFileId,
    );
    if (!existingRecord || !selected) {
      throw new SyncSelectionError(
        'Slug reseeding requires an existing manifest document.',
      );
    }
    const newSlug = allocateReseededSlug(selected, existingManifest);
    if (newSlug === existingRecord.stableSlug) {
      throw new SyncSelectionError(
        'The requested document already uses its current path-based slug.',
      );
    }
    stableSlugs.set(input.options.reseedSlugFileId, newSlug);
    for (const redirect of Object.values(redirects)) {
      if (redirect.targetSlug === existingRecord.stableSlug) {
        redirect.targetSlug = newSlug;
      }
    }
    redirects[existingRecord.stableSlug] = {
      googleFileId: input.options.reseedSlugFileId,
      targetSlug: newSlug,
      createdAt: input.runTimestamp,
    };
    slugChange = { oldSlug: existingRecord.stableSlug, newSlug };
  }
  const selectedForPlan = selection.documents.filter(
    (document) =>
      !targetedFileId ||
      document.item.id === targetedFileId ||
      existingManifest.documents[document.item.id] !== undefined,
  );
  /*
   * The targets a link may name. A targeted run rewrites one document against
   * the whole published corpus, including documents the inventory no longer
   * lists but the run preserves.
   */
  const recordedShortIds = targetedFileId
    ? [
        ...Object.values(existingManifest.documents).map(
          (record) => [record.googleFileId, record.shortId] as const,
        ),
        ...Object.values(existingManifest.folders).map(
          (record) => [record.googleFolderId, record.shortId] as const,
        ),
      ].flatMap(([itemId, shortId]) =>
        shortId === undefined ? [] : [[itemId, shortId] as const],
      )
    : [];
  const recordedAddresses = targetedFileId
    ? Object.values(existingManifest.documents).map(
        (record) => [record.stableSlug, record.googleFileId] as const,
      )
    : [];
  const linkTargets: InternalLinkTargets = {
    shortIds: new Map([...recordedShortIds, ...shortIds]),
    addressOwners: new Map([
      ...recordedAddresses,
      ...Object.entries(redirects).map(
        ([source, redirect]) => [source, redirect.googleFileId] as const,
      ),
      ...[...folderSlugs, ...stableSlugs].map(
        ([itemId, slug]) => [slug, itemId] as const,
      ),
    ]),
    siteOrigins: [...input.siteOrigins],
  };
  const publishedPermanentLinks = new Set(
    [...linkTargets.shortIds.values()].map(permanentLinkPath),
  );
  const linksReachedByChange = corpusChangeReach(existingManifest, linkTargets);
  const sectionIndexPages = input.navigation.sectionIndexPages;
  const folders: Record<string, SyncedFolderRecord> = Object.fromEntries(
    selection.folders
      .map((folder) => {
        const orderedLabel = parseOrderedLabel(folder.item.name);
        const stableSlug = folderSlugs.get(folder.item.id);
        const shortId = stableSlug ? shortIds.get(folder.item.id) : undefined;
        return [
          folder.item.id,
          {
            googleFolderId: folder.item.id,
            googleParentId:
              folder.item.id === selection.rootFolderId
                ? null
                : folder.parentId,
            googleName: folder.item.name,
            displayLabel: orderedLabel.label,
            sortOrder: orderedLabel.order,
            ...(stableSlug ? { stableSlug } : {}),
            ...(stableSlug && sectionIndexPages
              ? { generatedMarkdownPath: sectionIndexPath(folder.item.id) }
              : {}),
            // After the fields above: the manifest schema's own key order,
            // which is how an unchanged manifest is recognized.
            ...(shortId ? { shortId } : {}),
          },
        ] as const;
      })
      .sort(([left], [right]) => compareText(left, right)),
  );

  const documents = [...selectedForPlan]
    .sort((left, right) => compareText(left.item.id, right.item.id))
    .map((selected): PlannedItem<TRecord> => {
      const existingRecord = existingManifest.documents[selected.item.id];
      const facts = existingRecord
        ? input.existing(selected.item.id)
        : undefined;
      /*
       * A page names the folders above it, so a renamed or moved folder
       * reaches the documents inside it and no others.
       */
      const folderPathChanged =
        facts !== undefined &&
        facts.published &&
        !sameFolderPath(facts.folderPath, documentFolderPath(selected));
      const metadataChanged =
        existingRecord !== undefined &&
        (existingRecord.googleModifiedTime !== selected.item.modifiedTime ||
          existingRecord.googleName !== selected.item.name ||
          existingRecord.googleParentId !== selected.parentId ||
          folderPathChanged);
      const existingOutputInvalid =
        existingRecord !== undefined && (facts?.outputInvalid ?? true);
      const links = facts?.links;

      return {
        selected,
        stableSlug:
          stableSlugs.get(selected.item.id) ??
          (() => {
            throw new Error('Stable slug allocation is incomplete.');
          })(),
        shortId:
          shortIds.get(selected.item.id) ??
          (() => {
            throw new Error('Short ID allocation is incomplete.');
          })(),
        ...(existingRecord ? { existingRecord } : {}),
        existingOutputInvalid,
        metadataChanged,
        // A held-back document keeps what it has; it is retried next run.
        needsExport: kept.has(selected.item.id)
          ? false
          : targetedFileId
            ? selected.item.id === targetedFileId
            : forceFullExport ||
              existingRecord === undefined ||
              existingRecord.stableSlug !== stableSlugs.get(selected.item.id) ||
              existingRecord.shortId !== shortIds.get(selected.item.id) ||
              metadataChanged ||
              existingOutputInvalid ||
              // A PDF read by an earlier text extraction is read again.
              (selected.item.mimeType === GOOGLE_DRIVE_PDF_MIME_TYPE &&
                existingRecord.pdfTextVersion !== PDF_TEXT_VERSION) ||
              // A spreadsheet written by an earlier conversion (ADR-046).
              (spreadsheetFormat(selected.item.mimeType) !== undefined &&
                existingRecord.sheetVersion !== SHEET_VERSION) ||
              // A recording whose page would come out differently (ADR-047).
              (mediaKind(selected.item.mimeType) !== undefined &&
                existingRecord.sourceChecksum !==
                  mediaChecksum(selected.item)) ||
              // Images converted before they were counted, or cropped
              // before crops were applied (ADR-031).
              (existingRecord.exportMode === 'hybrid' &&
                (facts?.hasAssets ?? false) &&
                (existingRecord.undescribedImages === undefined ||
                  existingRecord.croppedImages === undefined ||
                  ((existingRecord.croppedImages ?? 0) > 0 &&
                    existingRecord.imageVersion !== IMAGE_VERSION))) ||
              // Source facts an earlier shape recorded (ADR-034).
              input.outdatedFacts.has(selected.item.id) ||
              // Last: it may parse the page's body.
              (links !== undefined && linksReachedByChange(links)),
        added: existingRecord === undefined,
      };
    });

  return {
    versionChanged,
    forceFullExport,
    targetedFileId,
    held,
    selection,
    kept,
    redirects,
    slugAllocation,
    stableSlugs,
    folderSlugs,
    shortIds,
    slugChange,
    linkTargets,
    publishedPermanentLinks,
    folders,
    documents,
  };
}
