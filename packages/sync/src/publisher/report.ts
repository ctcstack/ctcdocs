/**
 * A store project's reports (ADR-053): the title report and the sync report
 * a Git project's sync writes to `data/`, in the same shapes, written by the
 * publisher to the bucket's `reports/` after every run, so content health
 * reads what it reads in Git. They are made from the run's Drive listing,
 * its plan and the manifest that is current after its write.
 *
 * Pure: the step that reads the bucket and writes them is in `run.ts`.
 */
import type { ContentHealthConfiguration } from '@ctcstack/ctcdocs-core';
import { PUBLISHED_MARKDOWN_VERSION } from '@ctcstack/ctcdocs-core/published-markdown';
import type { StoredCompanyFacts } from '../store/company-facts.js';
import { companyFactsNotes } from '../company-facts/facts-notes.js';
import {
  fillCompanyFacts,
  type FilledCompanyFacts,
} from '../company-facts/fill-company-facts.js';
import { archiveLinksAmong } from '../generation/archive-links.js';
import {
  nearDuplicatesAmong,
  shingles,
} from '../generation/near-duplicates.js';
import {
  createIgnoredFolders,
  createUnpublishedItems,
  type IncompleteDocument,
  incompleteParts,
  type PublishedPage,
  UNPUBLISHED_REASONS,
  unsupportedFileReason,
} from '../generation/unpublished.js';
import {
  contentRuleNotes,
  documentOwners,
  readRuledPage,
  type RuledDocument,
  type RuledPage,
} from '../generation/content-rules.js';
import type { Drafts } from '../generation/drafts.js';
import {
  createNotes,
  NOTE_KINDS,
  type NotesManifest,
} from '../generation/notes.js';
import type { SyncReport } from '../generation/sync-report.js';
import type { InventorySelection } from '../inventory/inventory-graph.js';
import { type DocumentLink, documentLinks } from '../links/document-links.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import type { StorePlan } from '../planning/store-plan.js';
import { reportKey } from '../store/layout.js';
import type { PublishedManifest } from '../store/manifest.js';
import { factsView } from './assemble.js';
import type { PublisherSettings } from './run.js';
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
/** Where the content health page's body is kept, drawn from both reports. */
export const CONTENT_HEALTH_PAGE_KEY = reportKey('content-health.html');
/** Where the access review page's body is kept, drawn from the manifest. */
export const ACCESS_REVIEW_PAGE_KEY = reportKey('access-review.html');

/**
 * Draws the bodies of the report pages (ADR-053) a store project's site
 * Worker places in its shells for admins: content health from the two
 * reports, as their JSON reads, and the access review from the manifest.
 * The package that owns the pages' markup passes it in, so a Git project's
 * build and the publisher draw the same page from the same reports.
 */
export interface ReportPages {
  draw(input: {
    readonly titleReport: string;
    readonly syncReport: string;
    readonly manifest: PublishedManifest;
  }): { readonly contentHealth: string; readonly accessReview: string };
}

/** What a document's conversion in this run found of its title. */
export interface ExportedTitle {
  readonly source: SourceTitleFacts | null;
  readonly removedTitleHeading: boolean;
}

/**
 * The title report over the manifest's Google Docs (ADR-023, ADR-024). A
 * document this run exported reports what its source says now; any other
 * keeps what the report before recorded.
 */
export function storeTitleReport(input: {
  readonly manifest: PublishedManifest;
  readonly exported: ReadonlyMap<string, ExportedTitle>;
  readonly recorded: ReadonlyMap<string, RecordedFacts>;
}): TitleReport {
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
          source: exported ? exported.source : (recorded?.source ?? null),
          removedTitleHeading: exported
            ? exported.removedTitleHeading
            : (recorded?.removedTitleHeading ?? null),
        };
      }),
  );
}

/**
 * What the notes read of a published page's text: its shingles, for the
 * near duplicates (ADR-049), its links to Drive files, for the archives
 * it hands out (ADR-054), and what the project's own rules are about
 * (ADR-061). A page's tree is many times its text, so a run
 * keeps these and lets the tree go.
 */
export interface ReadPage {
  readonly shingles: ReadonlySet<number>;
  readonly links: readonly DocumentLink[];
  /** The company facts it names (ADR-060). */
  readonly facts: Pick<FilledCompanyFacts, 'references' | 'malformed'>;
  /** Its header and what else the project's rules read (ADR-061). */
  readonly ruled: RuledPage;
}

export function readPage(
  text: string,
  siteOrigins: readonly string[],
  rules: ContentHealthConfiguration,
): ReadPage {
  const tree = parseMarkdown(text);
  const { references, malformed } = fillCompanyFacts(text, undefined);
  return {
    shingles: shingles(tree),
    links: documentLinks(tree, siteOrigins).filter(
      (link) => link.kind === 'google' || link.kind === 'download',
    ),
    facts: { references, malformed },
    ruled: readRuledPage(tree, rules),
  };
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

/** A store manifest under the names notes read a Git manifest by. */
function notesManifestOf(manifest: PublishedManifest): NotesManifest {
  return {
    documents: Object.fromEntries(
      Object.entries(manifest.documents).map(([fileId, document]) => [
        fileId,
        {
          googleFileId: fileId,
          googleName: document.googleName,
          googleModifiedTime: document.googleModifiedTime,
          stableSlug: document.address,
          exportMode: document.exportMode,
          warnings: document.warnings,
          ...(document.undescribedImages === undefined
            ? {}
            : { undescribedImages: document.undescribedImages }),
          ...(document.description === undefined
            ? {}
            : { description: document.description }),
        },
      ]),
    ),
    folders: Object.fromEntries(
      Object.entries(manifest.folders).map(([folderId, folder]) => [
        folderId,
        folder.address === undefined ? {} : { stableSlug: folder.address },
      ]),
    ),
  };
}

/**
 * The sync report of a run (ADR-028): what it exported, what the site
 * gained, changed and lost against the state it planned over, what in the
 * published folders the site does not show as Drive holds it, and the notes
 * on what it does show, measured from the published pages as the sync
 * measures its output.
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
  /** What each published page's text holds for the notes, by Drive ID. */
  readonly pages: ReadonlyMap<string, ReadPage>;
  /** The bytes of each image a page publishes, by Drive ID. */
  readonly imageBytes: ReadonlyMap<string, readonly number[]>;
  readonly settings: Pick<
    PublisherSettings,
    'notes' | 'companyFactsSheet' | 'contentHealth'
  >;
  /** What waits in the project's drafts folder, when it names one. */
  readonly drafts?: Drafts | undefined;
  /** What the manifest's facts object holds (ADR-060). */
  readonly companyFacts?: StoredCompanyFacts | undefined;
}): SyncReport {
  const { previous, manifest, listed, plan } = input;
  const lines = input.settings.notes;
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
  // Archives under the root, and the pages that hand them out (ADR-054).
  const archives = archiveLinksAmong(
    new Map([...input.pages].map(([fileId, page]) => [fileId, page.links])),
    new Set(
      listed.unsupported.flatMap((selected) =>
        unsupportedFileReason(selected.item.mimeType, selected.item.name) ===
        'archive-file'
          ? [selected.item.id]
          : [],
      ),
    ),
    // What the site links to, folders' pages included, as the sync passes.
    new Set(plan.linkTargets.shortIds.keys()),
  );
  const unpublished = createUnpublishedItems(
    listed,
    plan.held,
    kept,
    incomplete,
    archives.linked,
  );
  const documentLengths = {
    largeDocumentCharacters: lines.largeDocumentCharacters,
    fetchCharacters: lines.fetchCharacters,
    markdownVersion: PUBLISHED_MARKDOWN_VERSION,
  };
  const { rules, landingTitles } = input.settings.contentHealth;
  const ruled = {
    rules,
    documents: new Map(
      Object.entries(after).map(
        ([fileId, document]): [string, RuledDocument] => [
          fileId,
          {
            title: document.title,
            googleDoc: document.format === 'google-doc',
          },
        ],
      ),
    ),
    pages: new Map(
      [...input.pages].map(([fileId, page]) => [fileId, page.ruled]),
    ),
  };
  const owners = documentOwners(ruled);
  const notes = createNotes(
    plan.selection,
    notesManifestOf(manifest),
    {
      images: {
        largeImageMegabytes: lines.largeImageMegabytes,
        imageBytes: input.imageBytes,
      },
      documents: {
        ...documentLengths,
        // As `fetch` cuts each page's Markdown version (ADR-044).
        characters: new Map(
          Object.entries(after).map(([fileId, document]) => [
            fileId,
            document.objects.characters,
          ]),
        ),
      },
      nearDuplicates: nearDuplicatesAmong(
        new Map(
          [...input.pages].map(([fileId, page]) => [fileId, page.shingles]),
        ),
      ),
      linksOnlyToArchives: archives.onlyToArchives,
      contentRules: contentRuleNotes({ ...ruled, landingTitles }),
      ...(input.settings.companyFactsSheet === undefined
        ? {}
        : {
            companyFacts: companyFactsNotes({
              sheet: input.settings.companyFactsSheet,
              // A sheet that gave none: every reference shows what it wrote.
              stored: (manifest.companyFacts && input.companyFacts) ?? {
                facts: new Map(),
                problems: [],
              },
              references: new Map(
                [...input.pages].map(([fileId, page]) => [fileId, page.facts]),
              ),
              shown: factsView(
                manifest.companyFacts && input.companyFacts
                  ? {
                      ...manifest.companyFacts,
                      facts: input.companyFacts.facts,
                    }
                  : undefined,
                manifest.documents,
                manifest.classes,
              ),
            }),
          }),
    },
    {
      now: new Date(input.generatedAt),
      months: lines.staleAfterMonths,
      folders: new Map(
        lines.staleFolders.map(({ folder, months }) => [folder, months]),
      ),
    },
    landingTitles,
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
      notes: notes.length,
    },
    reasons: [...UNPUBLISHED_REASONS],
    unpublished,
    ignoredFolders: createIgnoredFolders(listed),
    documentLengths,
    noteKinds: [...NOTE_KINDS],
    notes,
    ...(owners ? { owners } : {}),
    ...(input.drafts ? { drafts: input.drafts } : {}),
  };
}
