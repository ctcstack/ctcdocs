/**
 * The steps of a publish (ADR-053), as the publisher's Workflow runs them:
 * plan, publish each changed document, confirm, then write.
 *
 * A step keeps what later steps need in the bucket, under `runs/<run ID>/`,
 * never in what it returns: the Drive listing it planned from, the state it
 * planned over, and each converted document's facts. It returns identifiers,
 * counts and codes, which is all a Workflow keeps. The plan itself is not
 * stored but made again from those inputs, which gives the same plan: it is a
 * pure function of them.
 *
 * Every step can run again after a failure and reach the same result. A
 * document's step writes content objects named by their hash, and the write
 * step's publish finds its own state in place when its pointer write landed.
 * Web-standard and `node:` modules `workerd` provides only.
 */
import type {
  AccessConfiguration,
  AddressPolicy,
  ContentHealthConfiguration,
} from '@ctcstack/ctcdocs-core';
import { z } from 'zod';

import {
  CompanyFactsError,
  companyFactsObject,
  parseCompanyFacts,
  type StoredCompanyFacts,
} from '../store/company-facts.js';
import { readCompanyFacts } from '../company-facts/read-company-facts.js';
import type { DocumentSources } from '../conversion/convert-document.js';
import { documentFailure } from '../conversion/convert-document.js';
import { type Drafts, listDrafts } from '../generation/drafts.js';
import { withHeldOwners } from '../generation/held-owners.js';
import type { HeldDocument } from '../generation/unpublished.js';
import {
  documentName,
  type DriveItem,
  GOOGLE_SHEETS_MIME_TYPE,
} from '../google/drive-types.js';
import {
  buildInventorySelection,
  InventoryGraphError,
  type InventorySelection,
} from '../inventory/inventory-graph.js';
import { IMAGE_FILE_EXTENSIONS } from '../assets/validate-asset.js';
import { mapWithConcurrency } from '../concurrency.js';
import {
  CONVERTER_VERSION,
  NORMALIZER_VERSION,
  type SyncManifest,
} from '../manifest.js';
import { findNameScriptIssues } from '../name-scripts.js';
import { parseOrderedLabel } from '../ordered-label.js';
import { changedSincePlan } from '../planning/confirm-plan.js';
import { planFromStore, type StorePlan } from '../planning/store-plan.js';
import type { StoreBucket } from '../store/bucket.js';
import { canonicalJson, sha256Hex } from '../store/canonical.js';
import { checkPublishedState } from '../store/check.js';
import { checkStore, collectGarbage } from '../store/maintain.js';
import {
  parsePublishedManifest,
  type PublishedDocument,
  type PublishedManifest,
  STORE_MANIFEST_SCHEMA_VERSION,
} from '../store/manifest.js';
import { publish } from '../store/publish.js';
import {
  parsePointer,
  readManifest,
  readPointer,
  type StorePointer,
} from '../store/state.js';
import { runKey, runPrefix, SEED_KEY } from '../store/layout.js';
import { serializeSyncReport } from '../generation/sync-report.js';
import {
  outdatedTitleFacts,
  recordedTitleFacts,
  serializeTitleReport,
} from '../titles/title-report.js';
import {
  assemblePublish,
  type PartsRenderer,
  RENDERER_VERSION,
} from './assemble.js';
import {
  type ConvertedFacts,
  storeDocument,
  type StoredDocument,
} from './document.js';
import {
  ACCESS_REVIEW_PAGE_KEY,
  CONTENT_HEALTH_PAGE_KEY,
  type ExportedTitle,
  type ReadPage,
  readPage,
  type ReportPages,
  storeSyncReport,
  storeTitleReport,
  SYNC_REPORT_KEY,
  TITLE_REPORT_KEY,
} from './report.js';
import type { DocumentScanInput, PublisherScan } from './scan.js';
import { checkSeeded, parseSeed, SeedError, seededReaders } from './seed.js';

/** What a publish reads of the project and its Drive. */
export interface PublisherSettings {
  readonly driveId: string;
  readonly rootFolderId: string;
  readonly ignoredFolderIds: readonly string[];
  readonly access: AccessConfiguration | undefined;
  readonly navigation: {
    readonly addresses: AddressPolicy;
    readonly sectionIndexPages: boolean;
    readonly nameScripts: readonly string[] | null;
  };
  /** Every environment's origin, which tells a link to the site. */
  readonly siteOrigins: readonly string[];
  /** The Drive file ID of the sheet of company facts (ADR-060), if any. */
  readonly companyFactsSheet?: string | undefined;
  /** The lines the sync report's notes are drawn at (ADR-043, ADR-049). */
  readonly notes: {
    readonly largeImageMegabytes: number;
    readonly largeDocumentCharacters: number;
    /** The characters an AI agent reads of a document. */
    readonly fetchCharacters: number;
    readonly staleAfterMonths: number;
    readonly staleFolders: readonly {
      readonly folder: string;
      readonly months: number;
    }[];
  };
  /** The project's own rules, which the reports check (ADR-061). */
  readonly contentHealth: {
    readonly rules: ContentHealthConfiguration;
    /** Titles that open a folder, which carry no label. */
    readonly landingTitles: readonly string[];
  };
}

/** Drive as a publish reads it. */
export interface PublisherDrive {
  /** Every item under the Shared Drive, its read scope checked first. */
  listItems(): Promise<DriveItem[]>;
  readonly sources: DocumentSources;
}

/** A document the plan exports, by the IDs a step is named and run by. */
export interface PlannedExport {
  readonly fileId: string;
  readonly shortId: string;
}

/** A failure a step reports by code, so no message quotes content. */
export class PublishStepError extends Error {
  override readonly name = 'PublishStepError';
  constructor(readonly code: string) {
    super(`The publish stopped: ${code}.`);
  }
}

const runStateSchema = z
  .object({
    runTimestamp: z.iso.datetime(),
    /** The pointer the run planned from; `null` for an empty store. */
    from: z
      .object({ pointer: z.unknown(), etag: z.string() })
      .strict()
      .nullable(),
    /** Content objects the manifest names that the bucket lacks. */
    missing: z.array(z.string()),
    staleMd: z.array(z.string()),
    extraMd: z.array(z.string()),
    /** The scan's setup the run planned with (ADR-056). */
    scanSetup: z.string(),
    /**
     * Documents exported again once, whatever Drive reports: those whose
     * title facts the title report holds in an earlier shape (ADR-034),
     * and a sheet of company facts not read yet (ADR-060).
     */
    outdatedFacts: z.array(z.string()).default([]),
    /**
     * Whether the run plans an empty store from the Git manifest a move
     * seeds it with (ADR-053), which the run keeps a copy of.
     */
    seeded: z.boolean().default(false),
  })
  .strict();
type RunState = z.infer<typeof runStateSchema>;

const factsFileSchema = z
  .object({
    /** The link targets the document was converted against. */
    targets: z.string(),
    modifiedTime: z.string(),
    facts: z.record(z.string(), z.unknown()),
    /**
     * What its conversion found of its title, for the title report; absent
     * from facts an earlier version wrote, whose document then keeps what
     * the report before recorded.
     */
    titles: z
      .object({
        source: z.custom<ExportedTitle['source']>(
          (value) => typeof value === 'object',
        ),
        removedTitleHeading: z.boolean(),
      })
      .strict()
      .optional(),
    /** The object of the company facts the sheet gave (ADR-060). */
    companyFacts: z.object({ object: z.string() }).strict().optional(),
  })
  .strict();

/**
 * How many of a run's files a step reads at once: a Worker keeps six
 * connections open, and a full publish has a facts file per document.
 */
const READ_CONCURRENCY = 6;

const STATE = 'state.json';
const LISTING = 'listing.json';
const SEED = 'seed.json';
const factsName = (fileId: string) => `facts-${fileId}.json`;

const empty = (driveId: string, rootFolderId: string): PublishedManifest => ({
  schemaVersion: STORE_MANIFEST_SCHEMA_VERSION,
  versions: {
    converter: CONVERTER_VERSION,
    normalizer: NORMALIZER_VERSION,
    renderer: RENDERER_VERSION,
  },
  driveId,
  rootFolderId,
  documents: {},
  folders: {},
  redirects: {},
  held: {},
  classes: {},
  store: { objects: [], md: {} },
});

function json(value: unknown): Uint8Array {
  return canonicalJson(value);
}

async function readJson(
  bucket: StoreBucket,
  key: string,
): Promise<unknown | undefined> {
  const object = await bucket.get(key);
  if (object === undefined) {
    return undefined;
  }
  return JSON.parse(new TextDecoder().decode(object.bytes)) as unknown;
}

/** Each planned export's facts file as a step recorded it, in order. */
function readFacts(
  bucket: StoreBucket,
  runId: string,
  exports: readonly PlannedExport[],
) {
  return mapWithConcurrency(exports, READ_CONCURRENCY, async (entry) => ({
    entry,
    done: factsFileSchema.safeParse(
      await readJson(bucket, runKey(runId, factsName(entry.fileId))),
    ),
  }));
}

/**
 * The object of the facts the state holds of `sheet` (ADR-060): none of
 * another sheet, whose values may be meant for other readers.
 */
function storedFactsObject(
  manifest: PublishedManifest,
  sheet: string | undefined,
): string | undefined {
  return manifest.companyFacts?.sheet === sheet
    ? manifest.companyFacts?.object
    : undefined;
}

/**
 * The company facts an object holds, by key; none without an object, or
 * when the bucket does not hold it or it cannot be read, which has the
 * sheet read again (ADR-060).
 */
async function companyFactsIn(
  bucket: StoreBucket,
  object: string | undefined,
): Promise<StoredCompanyFacts | undefined> {
  try {
    const value =
      object === undefined ? undefined : await readJson(bucket, object);
    return value === undefined ? undefined : parseCompanyFacts(value);
  } catch (error: unknown) {
    if (error instanceof SyntaxError || error instanceof CompanyFactsError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * What each published page's text holds for the notes, by Drive ID, each
 * page parsed once and its tree let go. A page whose text the bucket lacks
 * is left out, as the sync leaves out a page it cannot read.
 */
async function publishedPages(
  bucket: StoreBucket,
  manifest: PublishedManifest,
  settings: Pick<PublisherSettings, 'siteOrigins' | 'contentHealth'>,
): Promise<Map<string, ReadPage>> {
  const decoder = new TextDecoder();
  const entries = await mapWithConcurrency(
    Object.entries(manifest.documents),
    READ_CONCURRENCY,
    async ([fileId, document]) => {
      const object = await bucket.get(document.objects.text);
      return object
        ? ([
            fileId,
            readPage(
              decoder.decode(object.bytes),
              settings.siteOrigins,
              settings.contentHealth.rules,
            ),
          ] as const)
        : undefined;
    },
  );
  return new Map(entries.filter((entry) => entry !== undefined));
}

/**
 * The bytes of each image file a page publishes, by Drive ID, from one
 * listing of the files the bucket holds.
 */
async function publishedImageBytes(
  bucket: StoreBucket,
  manifest: PublishedManifest,
): Promise<Map<string, number[]>> {
  const sizes = new Map(
    (await bucket.list('files/')).map((object) => [object.key, object.size]),
  );
  const imageBytes = new Map<string, number[]>();
  for (const [fileId, document] of Object.entries(manifest.documents)) {
    const bytes = document.objects.files.flatMap((key) => {
      const extension = key.slice(key.lastIndexOf('.'));
      const size = sizes.get(key);
      return IMAGE_FILE_EXTENSIONS.has(extension) && size !== undefined
        ? [size]
        : [];
    });
    if (bytes.length > 0) {
      imageBytes.set(fileId, bytes);
    }
  }
  return imageBytes;
}

/** The title facts the store's title report recorded, by document. */
async function recordedTitles(bucket: StoreBucket) {
  const object = await bucket.get(TITLE_REPORT_KEY);
  return recordedTitleFacts(
    object ? new TextDecoder().decode(object.bytes) : undefined,
  );
}

/** The selection the sync would make of `items`, and the holds it starts with. */
function selectionOf(
  items: readonly DriveItem[],
  settings: PublisherSettings,
): { selection: InventorySelection; nameHolds: Map<string, HeldDocument> } {
  const selection = buildInventorySelection(
    items,
    settings.rootFolderId,
    settings.ignoredFolderIds,
    [settings.driveId],
  );
  const documentIds = new Set(
    selection.documents.map((document) => document.item.id),
  );
  const issues = findNameScriptIssues(
    selection,
    settings.navigation.nameScripts,
  );
  // A folder's name is part of every address below it: it stops the run.
  const folderIssues = issues.filter((issue) => !documentIds.has(issue.itemId));
  if (folderIssues.length > 0) {
    throw new InventoryGraphError(folderIssues);
  }
  return {
    selection,
    nameHolds: new Map(
      issues.map((issue) => [
        issue.itemId,
        {
          reason: 'name-script' as const,
          ...(issue.detail ? { detail: issue.detail } : {}),
        },
      ]),
    ),
  };
}

/** What a run planned from and over, read back from the bucket. */
interface RunContext {
  readonly state: RunState;
  readonly previous: PublishedManifest;
  /** The Git manifest the run plans from in place of the empty `previous`. */
  readonly seed: SyncManifest | undefined;
  readonly listed: InventorySelection;
  readonly nameHolds: ReadonlyMap<string, HeldDocument>;
  /** What waits in the project's drafts folder, when it names one. */
  readonly drafts: Drafts | undefined;
}

/** The context of the run each isolate last read, so steps share one read. */
let cached: { key: string; context: Promise<RunContext> } | undefined;

function runContext(
  bucket: StoreBucket,
  runId: string,
  settings: PublisherSettings,
): Promise<RunContext> {
  if (cached?.key !== runId) {
    const context = readRunContext(bucket, runId, settings);
    cached = { key: runId, context };
    context.catch(() => {
      if (cached?.context === context) {
        cached = undefined;
      }
    });
  }
  return cached.context;
}

async function readRunContext(
  bucket: StoreBucket,
  runId: string,
  settings: PublisherSettings,
): Promise<RunContext> {
  const state = runStateSchema.parse(
    await readJson(bucket, runKey(runId, STATE)),
  );
  const items = z
    .array(z.custom<DriveItem>((value) => typeof value === 'object'))
    .parse(await readJson(bucket, runKey(runId, LISTING)));
  const previous = state.from
    ? parsePublishedManifest(
        (await readManifest(bucket, pointerOf(state).current.manifest))
          .manifest,
      )
    : empty(settings.driveId, settings.rootFolderId);
  const seed = state.seeded
    ? readSeed((await bucket.get(runKey(runId, SEED)))?.bytes, settings)
    : undefined;
  const { selection, nameHolds } = selectionOf(items, settings);
  const { drafts } = settings.contentHealth.rules;
  return {
    state,
    previous,
    seed,
    listed: selection,
    nameHolds,
    drafts: drafts && listDrafts(items, drafts),
  };
}

/** A seed's bytes, parsed and checked, or the code that stops the run. */
function readSeed(
  bytes: Uint8Array | undefined,
  settings: PublisherSettings,
): SyncManifest {
  try {
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new SeedError('The seed is not JSON.');
    }
    return parseSeed(value, settings);
  } catch (error: unknown) {
    if (error instanceof SeedError) {
      // The message names fields, never a value.
      console.error(
        JSON.stringify({ event: 'publish-seed', problem: error.message }),
      );
      throw new PublishStepError('seed-invalid');
    }
    throw error;
  }
}

/** The pointer the run planned from, checked as it was read. */
function pointerOf(state: RunState): StorePointer {
  return parsePointer(json(state.from?.pointer ?? never()));
}

/** The run's plan, with `holds` added to the ones it starts with. */
function planOf(
  context: RunContext,
  settings: PublisherSettings,
  holds: ReadonlyMap<string, HeldDocument>,
): StorePlan {
  return planFromStore({
    manifest: context.previous,
    seed: context.seed,
    missing: context.state.missing,
    selection: context.listed,
    heldBefore: new Map([...context.nameHolds, ...holds]),
    scanSetup: context.state.scanSetup,
    outdatedFacts: new Set(context.state.outdatedFacts),
    options: {},
    navigation: settings.navigation,
    runTimestamp: context.state.runTimestamp,
    siteOrigins: settings.siteOrigins,
  });
}

function exportsOf(plan: StorePlan): PlannedExport[] {
  return plan.documents
    .filter((planned) => planned.needsExport)
    .map((planned) => ({
      fileId: planned.selected.item.id,
      shortId: planned.shortId,
    }));
}

/** A digest of what a document's links are resolved against. */
async function targetsOf(plan: StorePlan): Promise<string> {
  const sorted = (entries: Iterable<readonly [string, string]>) =>
    [...entries].sort(([left], [right]) => (left < right ? -1 : 1));
  return sha256Hex(
    json({
      shortIds: sorted(plan.linkTargets.shortIds),
      addresses: sorted(plan.linkTargets.addressOwners),
      published: [...plan.publishedPermanentLinks].sort(),
    }),
  );
}

/** Holds as JSON carries them between steps: by file ID, sorted. */
export type Holds = Readonly<Record<string, HeldDocument>>;

const holdsMap = (holds: Holds) => new Map(Object.entries(holds));

/**
 * Step 1: read the store and Drive, and record what the run plans from.
 * Returns the documents to publish. A retried step plans from what an earlier
 * attempt recorded, so every isolate of the run plans alike.
 */
export async function planPublish(input: {
  readonly bucket: StoreBucket;
  readonly drive: PublisherDrive;
  readonly settings: PublisherSettings;
  readonly runId: string;
  readonly scan: PublisherScan;
  readonly now: Date;
}): Promise<{ exports: PlannedExport[] }> {
  const { bucket, drive, settings, runId } = input;
  if ((await bucket.get(runKey(runId, STATE))) === undefined) {
    await recordPlanInputs(bucket, drive, settings, runId, {
      now: input.now,
      scanSetup: input.scan.setup,
    });
  }
  const context = await runContext(bucket, runId, settings);
  /*
   * A folder's name is part of every address below it and of the navigation,
   * which no document's step owns: a finding in a new or changed one stops
   * the run, as the sync's scan before the commit does (ADR-056).
   */
  const renamed = context.listed.folders
    .map(({ item }) => ({ id: item.id, name: item.name }))
    .filter(
      ({ id, name }) => context.previous.folders[id]?.googleName !== name,
    );
  if (input.scan.scanFolderNames(renamed).length > 0) {
    throw new PublishStepError('secret-in-folder-name');
  }
  return { exports: exportsOf(planOf(context, settings, new Map())) };
}

/** Writes the listing, then the state, which marks the inputs complete. */
async function recordPlanInputs(
  bucket: StoreBucket,
  drive: PublisherDrive,
  settings: PublisherSettings,
  runId: string,
  run: { readonly now: Date; readonly scanSetup: string },
): Promise<void> {
  const found = await readPointer(bucket);
  let previous = empty(settings.driveId, settings.rootFolderId);
  if (found) {
    previous = parsePublishedManifest(
      (await readManifest(bucket, found.pointer.current.manifest)).manifest,
    );
  }
  const check = await checkStore(bucket, previous.store);
  const items = await drive.listItems();
  selectionOf(items, settings);
  const outdated = outdatedTitleFacts(await recordedTitles(bucket));
  // Facts are read from their sheet's export (ADR-060): a Google Sheet
  // whose facts the store does not hold, or cannot read, is exported.
  const sheet = settings.companyFactsSheet;
  if (
    sheet !== undefined &&
    items.some(
      (entry) =>
        entry.id === sheet && entry.mimeType === GOOGLE_SHEETS_MIME_TYPE,
    ) &&
    (await companyFactsIn(bucket, storedFactsObject(previous, sheet))) ===
      undefined
  ) {
    outdated.add(sheet);
  }
  /*
   * Only an empty store is seeded: once a publish committed, the bucket's
   * own manifest is the state, and a seed left in it is never read again.
   */
  const seed = found ? undefined : await bucket.get(SEED_KEY);
  if (seed !== undefined) {
    await bucket.put(
      runKey(runId, SEED),
      json(readSeed(seed.bytes, settings)),
      {
        contentType: 'application/json',
      },
    );
  }
  const state: RunState = {
    runTimestamp: run.now.toISOString(),
    from: found ? { pointer: found.pointer, etag: found.etag } : null,
    missing: check.missing,
    staleMd: check.staleMd,
    extraMd: check.extraMd,
    scanSetup: run.scanSetup,
    outdatedFacts: [...outdated].sort(),
    seeded: seed !== undefined,
  };
  await bucket.put(runKey(runId, LISTING), json(items), {
    contentType: 'application/json',
  });
  await bucket.put(runKey(runId, STATE), json(state), {
    contentType: 'application/json',
  });
}

/**
 * Step 2, once per document: export and convert it, scan what it would add
 * for secrets, and write its content and facts to the bucket. A document
 * that fails for a reason of its own, or whose new output has a secret scan
 * finding, is returned held, writes nothing and keeps its previous version;
 * any other failure throws.
 */
export async function publishDocument(input: {
  readonly bucket: StoreBucket;
  readonly drive: PublisherDrive;
  readonly settings: PublisherSettings;
  readonly runId: string;
  readonly fileId: string;
  readonly holds: Holds;
  readonly scan: PublisherScan;
}): Promise<{ held?: HeldDocument }> {
  const { bucket, drive, settings, runId, fileId, scan } = input;
  const context = await runContext(bucket, runId, settings);
  if (scan.setup !== context.state.scanSetup) {
    // A new version of the Worker: the run planned with another scan.
    throw new PublishStepError('scan-setup-changed');
  }
  const plan = planOf(context, settings, holdsMap(input.holds));
  const planned = plan.documents.find(
    (entry) => entry.selected.item.id === fileId,
  );
  if (!planned?.needsExport) {
    throw new PublishStepError('document-not-planned');
  }
  const { item } = planned.selected;
  const targets = await targetsOf(plan);
  const key = runKey(runId, factsName(fileId));
  const done = factsFileSchema.safeParse(await readJson(bucket, key));
  if (
    done.success &&
    done.data.targets === targets &&
    done.data.modifiedTime === item.modifiedTime
  ) {
    return {};
  }
  const published = planned.existingRecord?.published;
  try {
    const stored = await storeDocument(
      {
        item,
        title: parseOrderedLabel(documentName(item)).label,
        linkTargets: plan.linkTargets,
        publishedPermanentLinks: plan.publishedPermanentLinks,
        previous:
          published && !planned.existingOutputInvalid
            ? {
                document: published,
                read: async (objectKey) => (await bucket.get(objectKey))?.bytes,
              }
            : undefined,
        siteOrigins: settings.siteOrigins,
        headerFields: settings.contentHealth.rules.header?.fields,
      },
      drive.sources,
    );
    const secret = scan.scanDocument(newOutput(fileId, stored, published));
    if (secret) {
      return { held: secret };
    }
    const companyFacts =
      fileId === settings.companyFactsSheet &&
      item.mimeType === GOOGLE_SHEETS_MIME_TYPE &&
      stored.workbook !== undefined
        ? await companyFactsObject(
            readCompanyFacts(
              stored.workbook,
              (
                await companyFactsIn(
                  bucket,
                  storedFactsObject(context.previous, fileId),
                )
              )?.facts ?? new Map(),
            ),
          )
        : undefined;
    if (companyFacts) {
      await bucket.put(companyFacts.key, companyFacts.bytes, {
        contentType: 'application/json',
      });
    }
    for (const file of stored.files) {
      await bucket.put(file.key, file.bytes, { contentType: file.contentType });
    }
    await bucket.put(stored.text.key, stored.text.bytes, {
      contentType: 'text/markdown; charset=utf-8',
    });
    await bucket.put(
      key,
      json({
        targets,
        modifiedTime: item.modifiedTime,
        facts: stored.facts,
        titles: {
          source: stored.titleFacts,
          removedTitleHeading: stored.removedTitleHeading,
        },
        ...(companyFacts ? { companyFacts: { object: companyFacts.key } } : {}),
      }),
      { contentType: 'application/json' },
    );
    return {};
  } catch (error: unknown) {
    const held = documentFailure(error, fileId);
    if (held) {
      return { held };
    }
    throw error;
  }
}

/**
 * What a document's step would write that its published version does not
 * hold. Objects are named by their hash, so an unchanged one keeps its key.
 * A value already published is not held back for (ADR-056).
 */
function newOutput(
  fileId: string,
  stored: StoredDocument,
  published: PublishedDocument | undefined,
): DocumentScanInput {
  const { title, description } = stored.facts;
  const known = new Set(published?.objects.files);
  return {
    fileId,
    text:
      published?.objects.text === stored.text.key
        ? undefined
        : stored.text.bytes,
    facts:
      published?.title === title && published.description === description
        ? undefined
        : { title, description },
    files: stored.files
      .filter((file) => !known.has(file.key))
      .map((file) => ({ path: file.path, bytes: file.bytes })),
  };
}

/**
 * Step 3: list Drive again, and hold back every exported document renamed,
 * moved or removed since the plan. Returns the documents the plan with every
 * hold so far exports and that are not yet converted against it: none when
 * the run may write.
 */
export async function confirmPublish(input: {
  readonly bucket: StoreBucket;
  readonly drive: PublisherDrive;
  readonly settings: PublisherSettings;
  readonly runId: string;
  readonly holds: Holds;
}): Promise<{ holds: Holds; exports: PlannedExport[] }> {
  const { bucket, drive, settings, runId } = input;
  const context = await runContext(bucket, runId, settings);
  const before = planOf(context, settings, holdsMap(input.holds));
  const current = buildInventorySelection(
    await drive.listItems(),
    settings.rootFolderId,
    settings.ignoredFolderIds,
    [settings.driveId],
  );
  const holds: Record<string, HeldDocument> = { ...input.holds };
  for (const fileId of changedSincePlan(
    before.selection,
    current,
    exportsOf(before).map((entry) => entry.fileId),
  )) {
    holds[fileId] ??= { reason: 'changed-during-run' };
  }
  const plan = planOf(context, settings, holdsMap(holds));
  const targets = await targetsOf(plan);
  const pending: PlannedExport[] = [];
  for (const { entry, done } of await readFacts(
    bucket,
    runId,
    exportsOf(plan),
  )) {
    if (!done.success || done.data.targets !== targets) {
      pending.push(entry);
    }
  }
  return { holds: sortedHolds(holds), exports: pending };
}

function sortedHolds(holds: Record<string, HeldDocument>): Holds {
  return Object.fromEntries(
    Object.entries(holds).sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}

/** A document a publish changed: its short ID, and its edit in Drive. */
export interface PublishedEdit {
  readonly shortId: string;
  /** When Drive says it was last edited, as `toISOString` writes it. */
  readonly editedAt: string;
}

/**
 * The documents the new manifest holds at a Drive version the previous did
 * not: new ones and edited ones, by short ID. A document rendered again for
 * a new renderer, or moved, was not edited, so it is not one.
 */
export function publishedEdits(
  previous: PublishedManifest['documents'],
  next: PublishedManifest['documents'],
): PublishedEdit[] {
  return Object.entries(next)
    .filter(
      ([fileId, document]) =>
        previous[fileId]?.googleModifiedTime !== document.googleModifiedTime,
    )
    .map(([, document]) => ({
      shortId: document.shortId,
      editedAt: new Date(document.googleModifiedTime).toISOString(),
    }))
    .sort((a, b) => a.shortId.localeCompare(b.shortId));
}

/**
 * Steps 4 to 6: assemble the manifest, the map and `md/`, check them apart
 * from the assembly, and write them, moving the pointer. The run's files stay
 * until `finishPublish`, so this step can run again after a failure.
 */
export async function writePublish(input: {
  readonly bucket: StoreBucket;
  readonly settings: PublisherSettings;
  readonly runId: string;
  readonly holds: Holds;
  readonly now: Date;
  /** Renders each document's parts; without it, no document has parts. */
  readonly parts?: PartsRenderer | undefined;
}): Promise<{ committed: boolean; documents: number; widened: number }> {
  const { bucket, settings, runId } = input;
  const context = await runContext(bucket, runId, settings);
  const plan = planOf(context, settings, holdsMap(input.holds));
  const targets = await targetsOf(plan);
  const converted = new Map<string, ConvertedFacts>();
  const sheet = settings.companyFactsSheet;
  let readFactsObject: string | undefined;
  for (const { entry, done } of await readFacts(
    bucket,
    runId,
    exportsOf(plan),
  )) {
    if (!done.success || done.data.targets !== targets) {
      throw new PublishStepError('document-not-converted');
    }
    converted.set(entry.fileId, done.data.facts as unknown as ConvertedFacts);
    if (entry.fileId === sheet) {
      readFactsObject = done.data.companyFacts?.object;
    }
  }
  // The facts this run read, or else those the state holds (ADR-060).
  const factsObject =
    readFactsObject ?? storedFactsObject(context.previous, sheet);
  const factsByKey = await companyFactsIn(bucket, factsObject);
  if (context.seed !== undefined && plan.kept.size > 0) {
    /*
     * A document held back keeps its version, and a seeded store has none:
     * left out, it would get new identifiers when it is published later.
     */
    console.error(
      JSON.stringify({
        event: 'publish-seed',
        held: [...plan.kept.keys()].sort(),
      }),
    );
    throw new PublishStepError('seed-held');
  }
  const assembled = await assemblePublish({
    previous: context.state.from ? context.previous : undefined,
    ...(context.seed ? { seededReaders: seededReaders(context.seed) } : {}),
    plan,
    listed: context.listed,
    converted,
    access: settings.access,
    rules: settings.contentHealth.rules,
    driveId: settings.driveId,
    scanSetup: context.state.scanSetup,
    readText: async (key) => (await bucket.get(key))?.bytes,
    bucketMd: { stale: context.state.staleMd, extra: context.state.extraMd },
    parts: input.parts,
    companyFacts:
      sheet !== undefined && factsObject !== undefined && factsByKey
        ? { sheet, object: factsObject, facts: factsByKey.facts }
        : undefined,
  });
  const problems = await checkPublishedState({
    manifest: assembled.manifest,
    map: assembled.map,
    access: settings.access,
  });
  if (problems.length > 0) {
    // Problems name checks and IDs, never text.
    console.error(JSON.stringify({ event: 'publish-check', problems }));
    throw new PublishStepError('check-failed');
  }
  const lost = context.seed
    ? checkSeeded(context.seed, assembled.manifest)
    : [];
  if (lost.length > 0) {
    // Codes and Drive IDs, never a name or a group.
    console.error(JSON.stringify({ event: 'publish-seed', lost }));
    throw new PublishStepError('seed-mismatch');
  }
  const written = [...converted.values()].flatMap((facts) => [
    facts.objects.text,
    ...facts.objects.files,
  ]);
  if (readFactsObject !== undefined) {
    written.push(readFactsObject);
  }
  const { committed } = await publish(
    bucket,
    {
      objects: assembled.parts.map(({ key, bytes }) => ({
        key,
        bytes,
        contentType: 'text/html; charset=utf-8',
      })),
      written: [...new Set(written)].sort(),
      md: assembled.md,
      manifest: assembled.manifest,
      map: assembled.map,
      from: context.state.from
        ? { pointer: pointerOf(context.state), etag: context.state.from.etag }
        : undefined,
    },
    input.now,
  );
  return {
    committed,
    documents: Object.keys(assembled.manifest.documents).length,
    widened: assembled.widened.length,
  };
}

/**
 * The last step: remove the run's files, and every object the pointer no
 * longer names once it is old enough. Run after a written run and after one
 * that stopped, since neither needs its files again.
 */
export async function finishPublish(input: {
  readonly bucket: StoreBucket;
  readonly runId: string;
  readonly now: Date;
}): Promise<{ deleted: number }> {
  const { bucket, runId } = input;
  if (cached?.key === runId) {
    cached = undefined;
  }
  const runFiles = (await bucket.list(runPrefix(runId))).map(
    (object) => object.key,
  );
  if (runFiles.length > 0) {
    await bucket.delete(runFiles);
  }
  return collectGarbage(bucket, input.now);
}

function never(): never {
  throw new PublishStepError('pointer-missing');
}

/** The AI Search instance that indexes the bucket's `md/` objects. */
export interface PublishIndex {
  /** Starts a sync; refused while one runs or the instance cools down. */
  sync(): Promise<void>;
}

/**
 * What a run did about the index: started a sync after it committed, owes
 * one because the instance refused it, had nothing new to index, or has no
 * index bound.
 */
export type IndexOutcome = 'started' | 'owed' | 'unchanged' | 'off';

/** How a run's steps are run: a Workflow's `step`, or a direct call. */
export interface PublishSteps {
  do<T>(name: string, run: () => Promise<T>): Promise<T>;
}

/**
 * Rounds of document steps a run takes before it gives up. A confirmation
 * hold changes the plan only for documents that link to the held one, so a
 * second round is rare and a third rarer.
 */
export const MAX_ROUNDS = 3;

/**
 * How many document steps run at once. Every step of a Workflow runs in the
 * one isolate, so its CPU time and its 128 MB are shared: a full publish that
 * started all of its documents together ran out of both. Two keep one
 * document's Drive export overlapping another's conversion, and stay within
 * the memory the largest document needs alone.
 */
export const DOCUMENT_CONCURRENCY = 2;

/**
 * A whole publish: plan, then rounds of document steps, one step per
 * document and all of a round at once, each round confirmed against Drive;
 * then write, start the index's sync and record the edits when the run
 * committed, write the reports, and finish.
 * Each step is named by what it does and the short ID it does it to, never
 * by a title.
 */
export async function runPublish(
  steps: PublishSteps,
  input: {
    readonly bucket: StoreBucket;
    readonly drive: PublisherDrive;
    readonly settings: PublisherSettings;
    readonly runId: string;
    readonly scan: PublisherScan;
    /** The instance that indexes the bucket, when one is bound. */
    readonly index?: PublishIndex | undefined;
    /** Read inside a step, so a replayed step keeps its first answer. */
    readonly now: () => Date;
    /** Renders each document's parts; without it, no document has parts. */
    readonly parts?: PartsRenderer | undefined;
    /** Draws the report pages; without it, the run writes none. */
    readonly pages?: ReportPages | undefined;
    /** Where the publish record is kept, when a database is bound. */
    readonly records?: PublishRecords | undefined;
  },
): Promise<{
  committed: boolean;
  documents: number;
  held: number;
  widened: number;
  index: IndexOutcome;
  recorded: RecordOutcome;
  reported: ReportOutcome;
  deleted: number;
}> {
  const { bucket, drive, settings, runId, scan, now } = input;
  const planned = await steps.do('plan', () =>
    planPublish({ bucket, drive, settings, runId, scan, now: now() }),
  );
  let pending = planned.exports;
  let holds: Holds = {};
  for (let round = 1; ; round += 1) {
    const roundHolds = holds;
    const results = await mapWithConcurrency(
      pending,
      DOCUMENT_CONCURRENCY,
      ({ fileId, shortId }) =>
        steps.do(`document ${shortId} ${String(round)}`, async () => {
          const { held } = await publishDocument({
            bucket,
            drive,
            settings,
            runId,
            fileId,
            holds: roundHolds,
            scan,
          });
          return held ? { fileId, held } : { fileId };
        }),
    );
    const added: Record<string, HeldDocument> = { ...holds };
    for (const result of results) {
      if (result.held) {
        added[result.fileId] = result.held;
      }
    }
    const confirmed = await steps.do(`confirm ${String(round)}`, () =>
      confirmPublish({ bucket, drive, settings, runId, holds: added }),
    );
    holds = confirmed.holds;
    pending = confirmed.exports;
    if (pending.length === 0) {
      break;
    }
    if (round === MAX_ROUNDS) {
      throw new PublishStepError('plan-unsettled');
    }
  }
  const written = await steps.do('write', () =>
    writePublish({
      bucket,
      settings,
      runId,
      holds,
      now: now(),
      parts: input.parts,
    }),
  );
  const index = await indexPublish(steps, input.index, written.committed);
  const recorded = await recordPublish(
    steps,
    bucket,
    input.records,
    written.committed,
  );
  const reported = await steps.do('report', () =>
    reportPublish({
      bucket,
      drive,
      settings,
      runId,
      holds,
      scan,
      pages: input.pages,
    }),
  );
  const finished = await steps.do('finish', () =>
    finishPublish({ bucket, runId, now: now() }),
  );
  return {
    committed: written.committed,
    documents: written.documents,
    widened: written.widened,
    held: Object.keys(holds).length,
    index,
    recorded,
    reported,
    deleted: finished.deleted,
  };
}

/**
 * What a run did about its reports: wrote both, dropped them because a read
 * or a write failed, or found nothing ever published to report on.
 */
export type ReportOutcome = 'written' | 'dropped' | 'empty';

/**
 * After the write, whether or not it committed, a step that writes the
 * title report and the sync report to `reports/` (ADR-053), and the report
 * pages drawn from them, so content health is as fresh as the last run,
 * the daily one included. It reads the run's facts, so it runs before
 * `finishPublish` removes them. The reports are not the publish: a failure
 * is logged by its kind and dropped, and never fails the run.
 */
async function reportPublish(input: {
  readonly bucket: StoreBucket;
  readonly drive: PublisherDrive;
  readonly settings: PublisherSettings;
  readonly runId: string;
  readonly holds: Holds;
  readonly scan: PublisherScan;
  readonly pages?: ReportPages | undefined;
}): Promise<ReportOutcome> {
  const { bucket, settings, runId } = input;
  try {
    const found = await readPointer(bucket);
    if (!found) {
      // Nothing was ever published, so there is nothing to report on.
      return 'empty';
    }
    const manifest = parsePublishedManifest(
      (await readManifest(bucket, found.pointer.current.manifest)).manifest,
    );
    const context = await runContext(bucket, runId, settings);
    const plan = planOf(context, settings, holdsMap(input.holds));
    const exported = new Map<string, ExportedTitle>();
    let converted = 0;
    for (const { entry, done } of await readFacts(
      bucket,
      runId,
      exportsOf(plan),
    )) {
      if (done.success) {
        converted += 1;
        if (done.data.titles) {
          exported.set(entry.fileId, done.data.titles);
        }
      }
    }
    const titleReport = storeTitleReport({
      manifest,
      exported,
      recorded: await recordedTitles(bucket),
    });
    const [pages, imageBytes, companyFacts] = await Promise.all([
      publishedPages(bucket, manifest, settings),
      publishedImageBytes(bucket, manifest),
      companyFactsIn(bucket, manifest.companyFacts?.object),
    ]);
    const syncReport = storeSyncReport({
      generatedAt: context.state.runTimestamp,
      previous: context.previous,
      manifest,
      listed: context.listed,
      plan,
      exported: converted,
      pages,
      imageBytes,
      settings,
      companyFacts,
      drafts: context.drafts,
    });
    const encoder = new TextEncoder();
    const titleJson = serializeTitleReport(titleReport);
    const syncJson = serializeSyncReport({
      ...syncReport,
      unpublished: await withHeldOwners({
        items: syncReport.unpublished,
        rule: settings.contentHealth.rules.header,
        access: settings.access,
        inspector: input.drive.sources.inspector,
        hasSecret: (fileId, line) =>
          input.scan.scanDocument({
            fileId,
            text: encoder.encode(`${line}\n`),
            files: [],
          }) !== undefined,
      }),
    });
    /*
     * The sync report dates both on the page, so it goes last: if a write
     * fails between them, the date shown is never newer than what either
     * report holds, and the next run writes both again.
     */
    await bucket.put(TITLE_REPORT_KEY, encoder.encode(titleJson), {
      contentType: 'application/json',
    });
    await bucket.put(SYNC_REPORT_KEY, encoder.encode(syncJson), {
      contentType: 'application/json',
    });
    /*
     * Then the pages drawn from them, after the reports the next run reads,
     * so a page that cannot be drawn never keeps those from being written.
     * The access review shows no date, so a page this run cannot draw is
     * removed rather than left to show readers an earlier run saw.
     */
    if (input.pages !== undefined) {
      let drawn: ReturnType<ReportPages['draw']>;
      try {
        drawn = input.pages.draw({
          titleReport: titleJson,
          syncReport: syncJson,
          manifest,
        });
      } catch (error: unknown) {
        await bucket.delete([CONTENT_HEALTH_PAGE_KEY, ACCESS_REVIEW_PAGE_KEY]);
        throw error;
      }
      const html = { contentType: 'text/html; charset=utf-8' };
      await bucket.put(
        CONTENT_HEALTH_PAGE_KEY,
        encoder.encode(drawn.contentHealth),
        html,
      );
      await bucket.put(
        ACCESS_REVIEW_PAGE_KEY,
        encoder.encode(drawn.accessReview),
        html,
      );
    }
    return 'written';
  } catch (error: unknown) {
    console.error(
      JSON.stringify({
        event: 'publish-report-dropped',
        error: error instanceof Error ? error.name : 'unknown',
      }),
    );
    return 'dropped';
  }
}

/**
 * Where a publish records what it changed (ADR-053, step 7): the database of
 * operational state, outside the bucket. A write a replayed step repeats
 * keeps one row per document and commit.
 */
export interface PublishRecords {
  write(edits: readonly PublishedEdit[], publishedAt: string): Promise<void>;
}

/**
 * What a run did about its record: wrote it, dropped it because the database
 * failed, had no edit to record, or has no database bound.
 */
export type RecordOutcome = 'written' | 'dropped' | 'unchanged' | 'off';

/**
 * The edits the committed state carries over the one it replaced, and when
 * it was committed, or nothing for a store's first state: both read from the pointer, so a step's output stays
 * a count whatever the number of documents.
 */
async function committedEdits(
  bucket: StoreBucket,
): Promise<{ edits: PublishedEdit[]; publishedAt: string } | undefined> {
  const found = await readPointer(bucket);
  // A store's first state replaced none: its documents were published, not
  // edited, and recording them all would read as the whole corpus edited.
  if (!found?.pointer.previous) {
    return undefined;
  }
  const { current, previous } = found.pointer;
  const documentsOf = async (key: string) =>
    parsePublishedManifest((await readManifest(bucket, key)).manifest)
      .documents;
  return {
    edits: publishedEdits(
      await documentsOf(previous.manifest),
      await documentsOf(current.manifest),
    ),
    publishedAt: current.since,
  };
}

/**
 * After a committed write, a step that records each edit it published. The
 * record is not the publish: a failure is logged by its kind and dropped,
 * and never fails the run, whose content is already out.
 */
async function recordPublish(
  steps: PublishSteps,
  bucket: StoreBucket,
  records: PublishRecords | undefined,
  committed: boolean,
): Promise<RecordOutcome> {
  if (!records) {
    return 'off';
  }
  if (!committed) {
    return 'unchanged';
  }
  return steps.do('record', async () => {
    try {
      const committedState = await committedEdits(bucket);
      if (!committedState || committedState.edits.length === 0) {
        return 'unchanged';
      }
      await records.write(committedState.edits, committedState.publishedAt);
      return 'written';
    } catch (error: unknown) {
      console.error(
        JSON.stringify({
          event: 'publish-record-dropped',
          error: error instanceof Error ? error.name : 'unknown',
        }),
      );
      return 'dropped';
    }
  });
}

/**
 * After a committed write, a step that starts the index's sync, so AI Search
 * reads the new `md/` objects within the minute rather than at its interval.
 * A refusal is no failure: the run owes the sync, and the probe starts it at
 * a later tick (ADR-053).
 */
async function indexPublish(
  steps: PublishSteps,
  index: PublishIndex | undefined,
  committed: boolean,
): Promise<IndexOutcome> {
  if (!index) {
    return 'off';
  }
  if (!committed) {
    return 'unchanged';
  }
  return steps.do('index', async () => {
    try {
      await index.sync();
      return 'started';
    } catch {
      console.log(JSON.stringify({ event: 'publish-index-owed' }));
      return 'owed';
    }
  });
}
