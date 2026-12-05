/**
 * A store project's reports (ADR-053): the title report and the sync report
 * a Git project's sync writes to `data/`, in the same shapes, written by the
 * publisher to the bucket's `reports/` after every run, so content health
 * reads what it reads in Git. They are made from the run's Drive listing,
 * its plan and the manifest that is current after its write.
 *
 * Pure: the step that reads the bucket and writes them is in `run.ts`.
 */
import {
  createIgnoredFolders,
  createUnpublishedItems,
  type IncompleteDocument,
  incompleteParts,
  type PublishedPage,
  UNPUBLISHED_REASONS,
} from '../generation/unpublished.js';
import { NOTE_KINDS } from '../generation/notes.js';
import type { SyncReport } from '../generation/sync-report.js';
import type { InventorySelection } from '../inventory/inventory-graph.js';
import type { StorePlan } from '../planning/store-plan.js';
import { reportKey } from '../store/layout.js';
import type { PublishedManifest } from '../store/manifest.js';
import type { SourceTitleFacts } from '../titles/source-title.js';
import {
  createTitleReport,
  type RecordedFacts,
  type TitleReport,
} from '../titles/title-report.js';

/** Where the title report is kept, as `data/title-report.json` in Git. */
export const TITLE_REPORT_KEY = reportKey('title-report.json');
/** Where the sync report is kept, as `data/latest-sync-report.json` in Git. */
export const SYNC_REPORT_KEY = reportKey('sync-report.json');

/** What a document's conversion in this run found of its title. */
export interface ExportedTitle {
  readonly source: SourceTitleFacts | null;
  readonly removedTitleHeading: boolean;
}

/**
 * The title report over the manifest's Google Docs (ADR-023, ADR-024). A
 * document this run exported reports what its source says now; any other
 * keeps what the report before recorded. Who last edited it comes from this
 * run's listing.
 */
export function storeTitleReport(input: {
  readonly manifest: PublishedManifest;
  readonly listed: InventorySelection;
  readonly exported: ReadonlyMap<string, ExportedTitle>;
  readonly recorded: ReadonlyMap<string, RecordedFacts>;
}): TitleReport {
  const items = new Map(
    input.listed.documents.map((document) => [document.item.id, document.item]),
  );
  return createTitleReport(
    Object.entries(input.manifest.documents)
      .filter(([, document]) => document.format === 'google-doc')
      .map(([fileId, document]) => {
        const exported = input.exported.get(fileId);
        const recorded = input.recorded.get(fileId);
        return {
          id: fileId,
          slug: document.address,
          name: document.googleName,
          title: document.title,
          folderPath: document.folderPath,
          lastEditedBy:
            items.get(fileId)?.lastModifyingUser?.displayName ??
            recorded?.lastEditedBy ??
            null,
          source: exported ? exported.source : (recorded?.source ?? null),
          removedTitleHeading: exported
            ? exported.removedTitleHeading
            : (recorded?.removedTitleHeading ?? null),
        };
      }),
  );
}

/** A store document as the unpublished list reads a published version. */
const versionOf = (
  document: PublishedManifest['documents'][string],
): PublishedPage => ({
  stableSlug: document.address,
  googleModifiedTime: document.googleModifiedTime,
  exportMode: document.exportMode,
  warnings: document.warnings,
});

/** Whether a store document's page changed between two manifests. */
function pageChanged(
  before: PublishedManifest['documents'][string],
  after: PublishedManifest['documents'][string],
): boolean {
  return (
    before.contentHash !== after.contentHash ||
    before.address !== after.address ||
    before.title !== after.title ||
    before.description !== after.description
  );
}

/**
 * The sync report of a run (ADR-028): what it exported, what the site
 * gained, changed and lost against the state it planned over, and what in
 * the published folders the site does not show as Drive holds it. Its notes
 * come with a later slice; until then it lists none.
 */
export function storeSyncReport(input: {
  /** When the run planned, as the sync's report dates its run. */
  readonly generatedAt: string;
  /** The state the run planned over. */
  readonly previous: PublishedManifest;
  /** The state current after its write. */
  readonly manifest: PublishedManifest;
  /** Drive as the run listed it, before it held anything back. */
  readonly listed: InventorySelection;
  readonly plan: StorePlan;
  /** Documents the run exported and converted. */
  readonly exported: number;
}): SyncReport {
  const { previous, manifest, listed, plan } = input;
  const before = previous.documents;
  const after = manifest.documents;
  const ids = Object.keys(after);
  const added = ids.filter((fileId) => !Object.hasOwn(before, fileId)).length;
  const changed = ids.filter((fileId) => {
    const was = Object.hasOwn(before, fileId) ? before[fileId] : undefined;
    const now = after[fileId];
    return was !== undefined && now !== undefined && pageChanged(was, now);
  }).length;
  const removed = Object.keys(before).filter(
    (fileId) => !Object.hasOwn(after, fileId),
  ).length;

  const incomplete = new Map<string, IncompleteDocument[]>();
  for (const [fileId, document] of Object.entries(after)) {
    const version = versionOf(document);
    const missing: IncompleteDocument[] = [
      ...incompleteParts(version),
      // A move that would widen its readers keeps the narrower ones until
      // a rule on its new place is confirmed (ADR-039).
      ...(document.readers.held === undefined
        ? []
        : [{ reason: 'readers-widened' as const, record: version }]),
    ];
    if (missing.length > 0) {
      incomplete.set(fileId, missing);
    }
  }
  const kept = new Map(
    [...plan.kept.keys()].flatMap((fileId) => {
      const document = Object.hasOwn(after, fileId) ? after[fileId] : undefined;
      return document ? [[fileId, versionOf(document)] as const] : [];
    }),
  );
  const unpublished = createUnpublishedItems(
    listed,
    plan.held,
    kept,
    incomplete,
  );

  const pages = Object.values(after);
  const count = (...formats: string[]) =>
    pages.filter((document) => formats.includes(document.format)).length;
  const pdfs = count('pdf');
  const sheets = count('sheet');
  const media = count('video', 'audio');
  const googleDocs = pages.length - pdfs - sheets - media;
  const markdown = pages.filter(
    (document) => document.exportMode === 'markdown',
  ).length;
  const status = (value: string) =>
    unpublished.filter((item) => item.status === value).length;
  return {
    schemaVersion: 3,
    generatedAt: input.generatedAt,
    dryRun: false,
    summary: {
      exported: input.exported,
      added,
      changed,
      unchanged: pages.length - added - changed,
      removed,
      folders: listed.folders.length,
      unsupported: listed.unsupported.length,
      warnings: listed.warnings.length,
      notPublished: status('not-published'),
      outOfDate: status('out-of-date'),
      incomplete: status('incomplete'),
      ignored: listed.ignoredItemCount,
      published: { googleDocs, pdfs, sheets, media },
      conversion: { markdown, html: googleDocs - markdown },
      notes: 0,
    },
    reasons: [...UNPUBLISHED_REASONS],
    unpublished,
    ignoredFolders: createIgnoredFolders(listed),
    noteKinds: [...NOTE_KINDS],
    notes: [],
  };
}
