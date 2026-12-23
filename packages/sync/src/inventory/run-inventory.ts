import type { SyncConfiguration } from '../config.js';
import type { GoogleAccessTokenProvider } from '../google/auth.js';
import type { SyncContext } from '../project-context.js';
import { type Drafts, listDrafts } from '../generation/drafts.js';
import { GoogleDriveClient } from '../google/drive-client.js';
import { findNameScriptIssues } from '../name-scripts.js';
import { findNavigationOrderIssues } from '../navigation-order.js';
import {
  buildInventorySelection,
  InventoryGraphError,
  type InventorySelection,
} from './inventory-graph.js';
import {
  createInventoryReport,
  type InventoryReport,
} from './inventory-report.js';

export interface InventoryRunResult {
  selection: InventorySelection;
  report: InventoryReport;
  /** What waits in the project's drafts folder, when it names one. */
  drafts?: Drafts;
}

export interface InventoryRunDependencies {
  fetchImplementation?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
  baseUrl?: string;
}

export async function runInventory(
  context: SyncContext,
  configuration: SyncConfiguration,
  accessTokenProvider: GoogleAccessTokenProvider,
  dependencies: InventoryRunDependencies = {},
): Promise<InventoryRunResult> {
  const driveClient = new GoogleDriveClient({
    driveId: configuration.GOOGLE_DRIVE_ID,
    accessTokenProvider,
    maxRetries: configuration.SYNC_MAX_RETRIES,
    timeoutMilliseconds: configuration.SYNC_EXPORT_TIMEOUT_MS,
    ...dependencies,
  });

  await driveClient.validateReadScope(configuration.GOOGLE_ROOT_FOLDER_ID);
  const items = await driveClient.listInventory();
  const graph = buildInventorySelection(
    items,
    configuration.GOOGLE_ROOT_FOLDER_ID,
    configuration.GOOGLE_IGNORED_FOLDER_IDS,
    [configuration.GOOGLE_DRIVE_ID],
  );
  /*
   * A letter from the wrong alphabet is not a warning. A folder's name is part
   * of the address of everything in it, and an address outlives the rename
   * that corrects it, so a folder named so stops the run before anything is
   * exported, whatever SYNC_FAIL_ON_WARNING says. A document named so is held
   * back by the sync instead, and listed with its letters (ADR-027).
   */
  const folderIds = new Set(graph.folders.map((folder) => folder.item.id));
  const folderNameIssues = findNameScriptIssues(
    graph,
    context.site.navigation.nameScripts,
  ).filter((issue) => folderIds.has(issue.itemId));
  if (folderNameIssues.length > 0) {
    throw new InventoryGraphError(folderNameIssues);
  }
  /*
   * How the corpus is named is reported on the same channel as how it is
   * shaped: both are things an editor did in Drive that an operator has to see,
   * and both answer to SYNC_FAIL_ON_WARNING.
   */
  const selection: InventorySelection = {
    ...graph,
    warnings: [
      ...graph.warnings,
      ...findNavigationOrderIssues(
        graph,
        context.site.navigation.landingDocumentTitles,
      ),
    ],
  };
  if (configuration.SYNC_FAIL_ON_WARNING && selection.warnings.length > 0) {
    throw new InventoryGraphError(selection.warnings);
  }
  const report = createInventoryReport(
    selection,
    configuration.GOOGLE_DRIVE_ID,
    configuration.GOOGLE_IGNORED_FOLDER_IDS,
  );

  const { drafts } = context.site.contentHealth;
  return {
    selection,
    report,
    ...(drafts ? { drafts: listDrafts(items, drafts) } : {}),
  };
}
