/**
 * Builds the fixture project's corpus by running the real pipeline.
 *
 * The corpus is converter output, not hand-written Markdown. A hand-written
 * fixture drifts the first time conversion changes and nobody notices; this one
 * cannot, because CI regenerates it and fails on any diff — the same
 * idempotence the pipeline already guarantees, used as a staleness check.
 *
 * The Drive is synthetic (`synthetic-drive.ts`): the bytes Google would
 * return, and no network call is made. Real documentation content must
 * never reach this repository.
 *
 * Run it with `pnpm fixtures:generate`.
 */
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GENERATED_DIRECTORY_ALLOWLIST,
  GENERATED_FILE_ALLOWLIST,
  loadSiteConfiguration,
} from '@ctcstack/ctcdocs-core';
import {
  buildInventorySelection,
  createInventoryReport,
  createSyncContext,
  listDrafts,
  parseSyncConfiguration,
  runBasicMarkdownSync,
  StaticGoogleAccessTokenProvider,
  type DriveItem,
  type InventoryRunResult,
} from '@ctcstack/ctcdocs-sync';

import {
  DRIVE_ID,
  IGNORED_FOLDER_ID,
  items,
  renamedItems,
  ROOT_ID,
  RUN_AT,
  syntheticSources,
} from './synthetic-drive.ts';

const projectRoot = fileURLToPath(new URL('./project/', import.meta.url));

const site = loadSiteConfiguration(projectRoot);
const { drafts } = site.contentHealth;

function inventory(driveItems: readonly DriveItem[]): InventoryRunResult {
  const selection = buildInventorySelection(
    [...driveItems],
    ROOT_ID,
    [IGNORED_FOLDER_ID],
    [DRIVE_ID],
  );
  return {
    selection,
    report: createInventoryReport(selection, DRIVE_ID, [IGNORED_FOLDER_ID]),
    ...(drafts ? { drafts: listDrafts(driveItems, drafts) } : {}),
  };
}

const dependencies = {
  inventoryResult: inventory(items),
  ...syntheticSources,
  now: () => RUN_AT,
};

/*
 * Every run starts from nothing. The corpus records a slug reseed, and a reseed
 * cannot be replayed against a manifest that already carries its result — so
 * regeneration has to mean regeneration, not a second sync on top of the first.
 * Clearing only the allowlisted paths keeps the rule the pipeline itself obeys.
 */
for (const generatedPath of [
  ...GENERATED_DIRECTORY_ALLOWLIST,
  ...GENERATED_FILE_ALLOWLIST,
]) {
  await rm(resolve(projectRoot, generatedPath), {
    force: true,
    recursive: true,
  });
}

const context = createSyncContext(projectRoot, site);
const configuration = parseSyncConfiguration(
  {
    GOOGLE_DRIVE_ID: DRIVE_ID,
    GOOGLE_ROOT_FOLDER_ID: ROOT_ID,
    GOOGLE_IGNORED_FOLDER_IDS: IGNORED_FOLDER_ID,
    SYNC_CONCURRENCY: '1',
  },
  site,
);
const tokenProvider = new StaticGoogleAccessTokenProvider('synthetic-token');

const first = await runBasicMarkdownSync(
  context,
  configuration,
  tokenProvider,
  { dryRun: false, full: true },
  dependencies,
);

/*
 * A second run reseeds one document's slug. Stable slugs survive a rename, so a
 * retired address only appears when an operator asks for one — and the
 * generated redirect map is only exercised when it does.
 */
const reseeded = await runBasicMarkdownSync(
  context,
  configuration,
  tokenProvider,
  { dryRun: false, full: true, reseedSlugFileId: 'doc-getting-started' },
  { ...dependencies, inventoryResult: inventory(renamedItems) },
);

console.log(
  `Fixture corpus written: ${first.report.summary.added} documents, redirect ${
    reseeded.slugChange
      ? `/${reseeded.slugChange.oldSlug}/ → /${reseeded.slugChange.newSlug}/`
      : 'missing'
  }.`,
);

if (!reseeded.slugChange) {
  throw new Error(
    'The reseed run produced no redirect; the corpus is incomplete.',
  );
}
