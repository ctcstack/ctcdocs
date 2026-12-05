/**
 * A Git project's reports behind the content health page (ADR-024,
 * ADR-025): the sync writes `data/title-report.json` and
 * `data/latest-sync-report.json`, and the site only reads them, at build
 * time.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { findProjectRoot, PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';

import {
  asHealthReport,
  asSyncState,
  type HealthReport,
  type SyncState,
} from './content-health-data.js';

function readReport(file: string): unknown {
  try {
    return JSON.parse(readFileSync(resolve(findProjectRoot(), file), 'utf8'));
  } catch {
    return undefined;
  }
}

/** The report, or `undefined` before a sync has written one this page reads. */
export function loadHealthReport(): HealthReport | undefined {
  return asHealthReport(readReport(PROJECT_LAYOUT.titleReportFile));
}

/** The state, or `undefined` before a sync has written a report that has it. */
export function loadSyncState(): SyncState | undefined {
  return asSyncState(readReport(PROJECT_LAYOUT.syncReportFile));
}
