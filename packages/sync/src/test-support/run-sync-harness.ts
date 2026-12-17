/**
 * What the tests of a whole sync run share: the Drive items they list, the
 * configuration and token they run with, the temporary repositories they
 * write to, and the one call that runs the sync the way each test does.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { afterEach } from 'vitest';

import { parseSyncConfiguration, type SyncConfiguration } from '../config.js';
import { StaticGoogleAccessTokenProvider } from '../google/auth.js';
import {
  GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  type DriveItem,
} from '../google/drive-types.js';
import { buildInventorySelection } from '../inventory/inventory-graph.js';
import { createInventoryReport } from '../inventory/inventory-report.js';
import type { SyncManifest } from '../manifest.js';
import type { SyncContext } from '../project-context.js';
import {
  runBasicMarkdownSync,
  type RunSyncDependencies,
  type RunSyncOptions,
} from '../run-sync.js';
import { testSiteConfiguration } from './project-fixture.js';

export const firstTimestamp = '2026-01-01T00:00:00.000Z';
export const secondTimestamp = '2026-01-02T00:00:00.000Z';

/** The sync configuration of the synthetic project, with `environment` on top. */
export function testSyncConfiguration(
  environment: Record<string, string> = {},
): SyncConfiguration {
  return parseSyncConfiguration(
    {
      GOOGLE_DRIVE_ID: 'drive',
      GOOGLE_ROOT_FOLDER_ID: 'root',
      SYNC_SITE_BASE_URL: 'https://docs.example.com',
      SYNC_DEFAULT_LOCALE: 'en',
      ...environment,
    },
    testSiteConfiguration,
  );
}

/** A Drive item in one folder, last edited at the first timestamp. */
export function driveItem(
  id: string,
  name: string,
  mimeType: string,
  parent: string,
  extra: Partial<DriveItem> = {},
): DriveItem {
  return {
    id,
    name,
    mimeType,
    parents: [parent],
    modifiedTime: firstTimestamp,
    createdTime: firstTimestamp,
    trashed: false,
    ...extra,
  };
}

/**
 * Returns a maker of temporary repositories, each removed after the test
 * that made it. `prefix` names them unless a test names its own.
 */
export function temporaryRepositories(
  prefix: string,
): (name?: string) => Promise<string> {
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(
      directories
        .splice(0)
        .map((directory) => rm(directory, { force: true, recursive: true })),
    );
  });
  return async (name = prefix) => {
    const directory = await mkdtemp(resolve(tmpdir(), name));
    directories.push(directory);
    return directory;
  };
}

const tokenProvider = new StaticGoogleAccessTokenProvider('test-token');
const defaultConfiguration = testSyncConfiguration();

/**
 * Runs the sync as a test does: not a dry run, not full, with a test token,
 * unless `options` says otherwise.
 */
export function runSync(
  context: SyncContext,
  dependencies: RunSyncDependencies,
  options: Partial<RunSyncOptions> = {},
  configuration: SyncConfiguration = defaultConfiguration,
) {
  return runBasicMarkdownSync(
    context,
    configuration,
    tokenProvider,
    { dryRun: false, full: false, ...options },
    dependencies,
  );
}

/**
 * The inventory of a published root with one folder, Team, holding the
 * document Alpha and `extra`.
 */
export function teamInventory(extra: DriveItem[]) {
  const selection = buildInventorySelection(
    [
      driveItem('root', 'Published', GOOGLE_DRIVE_FOLDER_MIME_TYPE, 'drive'),
      driveItem('team', 'Team', GOOGLE_DRIVE_FOLDER_MIME_TYPE, 'root'),
      driveItem('doc-alpha', 'Alpha', GOOGLE_DRIVE_DOCUMENT_MIME_TYPE, 'team'),
      ...extra,
    ],
    'root',
    [],
    ['drive'],
  );
  return { selection, report: createInventoryReport(selection, 'drive', []) };
}

export async function readManifest(root: string): Promise<SyncManifest> {
  return JSON.parse(
    await readFile(resolve(root, 'data/sync-manifest.json'), 'utf8'),
  ) as SyncManifest;
}
