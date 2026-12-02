#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';

import {
  GENERATED_DIRECTORY_ALLOWLIST,
  GENERATED_FILE_ALLOWLIST,
  PROJECT_LAYOUT,
} from '@ctcstack/ctcdocs-core';
import { ZodError } from 'zod';

import { UnsafeZipError } from './archive/safe-zip.js';
import { formatTitleReport } from './titles/format-title-report.js';
import { titleReportSchema, type TitleReport } from './titles/title-report.js';
import { GeneratedDiffValidationError } from './automation/generated-diff.js';
import { notifySyncFailure } from './automation/notify-failure.js';
import {
  createDocumentSecretScan,
  scanGeneratedDiff,
} from './automation/scan-generated-diff.js';
import {
  SecretFindingsError,
  SecretScanError,
} from './automation/secret-scan.js';
import { validateGeneratedDiff } from './automation/validate-generated-diff.js';
import {
  renderFailureSummary,
  renderRunSummary,
} from './automation/sync-summary.js';
import {
  SyncSummaryError,
  writeSyncSummary,
} from './automation/write-sync-summary.js';
import { CliUsageError, parseCliOptions } from './cli-options.js';
import { parseSyncConfiguration } from './config.js';
import { validateRepositoryContent } from './content-validation.js';
import { HtmlArchiveConversionError } from './conversion/html-archive-converter.js';
import {
  createEnvironmentGoogleAccessTokenProvider,
  GoogleAuthenticationConfigurationError,
} from './google/auth.js';
import {
  describeGoogleApiError,
  GoogleApiError,
} from './google/google-api-error.js';
import { InventoryGraphError } from './inventory/inventory-graph.js';
import { serializeInventoryReport } from './inventory/inventory-report.js';
import { runInventory } from './inventory/run-inventory.js';
import { MarkdownNormalizationError } from './markdown/normalize-markdown.js';
import { readProbeScopeMismatches } from './probe/probe-scope.js';
import { ManifestError } from './manifest.js';
import { AtomicWriteError } from './output/atomic-writer.js';
import {
  GeneratedOutputValidationError,
  validateGeneratedOutput,
} from './output/validate-generated-output.js';
import { loadSyncContext } from './project-context.js';
import { runBasicMarkdownSync, SyncSelectionError } from './run-sync.js';
import { formatTimings } from './phase-timer.js';
import {
  ContentStoreError,
  ContentStorePreconditionError,
  pullContent,
  writeContent,
} from './store/content-store.js';
import { UnsafeTarError } from './store/tar.js';
import { httpTransport, wranglerTransport } from './store/transports.js';

/*
 * The command runs inside the project it acts on, wherever that project keeps
 * this package. Everything below is resolved from the root that holds
 * site.config.json rather than from a path relative to this file.
 */
const context = loadSyncContext();
const { repositoryRoot } = context;

/** This package's version, which the content pointer records (ADR-053). */
const PLATFORM_VERSION = (
  JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { version: string }
).version;

function loadLocalEnvironment(): void {
  try {
    loadEnvFile(resolve(repositoryRoot, '.env'));
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
}

/**
 * Adds to the workflow's job summary, when there is one. A summary helps an
 * operator read the run; failing to write one must not fail the run.
 */
async function appendJobSummary(text: string): Promise<void> {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) {
    return;
  }
  try {
    await appendFile(summaryPath, text, 'utf8');
  } catch {
    console.error('The job summary could not be written.');
  }
}

function printSyncSummary(
  result: Awaited<ReturnType<typeof runBasicMarkdownSync>>,
  dryRun: boolean,
): void {
  const { summary } = result.report;
  console.log(
    dryRun
      ? 'Google Drive Markdown sync dry-run passed.'
      : 'Google Drive Markdown sync passed.',
  );
  console.log(`Documents added: ${summary.added}`);
  console.log(`Documents changed: ${summary.changed}`);
  console.log(`Documents unchanged: ${summary.unchanged}`);
  console.log(`Documents removed: ${summary.removed}`);
  console.log(`Folders selected: ${summary.folders}`);
  console.log(`Unsupported items selected: ${summary.unsupported}`);
  console.log(`Not on the site: ${summary.notPublished}`);
  console.log(`Out of date on the site: ${summary.outOfDate}`);
  /*
   * Reasons as codes and counts. The files themselves are named in the job
   * summary and on the content health page, not in the log (ADR-025).
   */
  const reasonCounts = new Map<string, number>();
  for (const item of result.report.unpublished) {
    const key = `${item.status}/${item.reason}`;
    reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of [...reasonCounts].sort(([left], [right]) =>
    left < right ? -1 : 1,
  )) {
    console.log(`  ${key}: ${count}`);
  }
  console.log(
    `Ignored by configuration: ${summary.ignored} items in ${result.report.ignoredFolders.length} folders`,
  );
  console.log(`Warnings: ${summary.warnings}`);
  // How long each phase took: the log only, never the generated output.
  console.log(`Phase timings: ${formatTimings(result.timings)}`);
  console.log(
    dryRun
      ? `Generated output would change: ${result.outputChanged ? 'yes' : 'no'}`
      : `Generated output changed: ${result.outputChanged ? 'yes' : 'no'}`,
  );
  if (result.slugChange) {
    console.log(`Old URL: /${result.slugChange.oldSlug}/`);
    console.log(`New URL: /${result.slugChange.newSlug}/`);
  }
  if (result.addressesMoved > 0) {
    console.log(`Addresses moved (redirects kept): ${result.addressesMoved}`);
  }
  // A count only: headings are document content and stay out of the log.
  if (result.headingsMixingAlphabets > 0) {
    console.log(
      `Documents with a heading mixing alphabets: ${result.headingsMixingAlphabets} (see ${PROJECT_LAYOUT.titleReportFile})`,
    );
  }
}

function printInventorySummary(
  result: Awaited<ReturnType<typeof runInventory>>,
): void {
  const { summary } = result.report;
  console.log('Google Drive inventory dry-run passed.');
  console.log(`Items visible: ${summary.allItems}`);
  console.log(`Folders selected: ${summary.folders}`);
  console.log(
    `Documents selected (Google Docs, PDF files, spreadsheets and recordings): ${summary.documents}`,
  );
  console.log(`Unsupported items selected: ${summary.unsupported}`);
  console.log(`Ignored items: ${summary.ignored}`);
  console.log(`Warnings: ${summary.warnings}`);
  /*
   * A count alone does not say what to fix. The codes are safe to print here:
   * they name a kind of problem, while the identifiers that would name the
   * documents stay in the JSON report.
   */
  const warningCounts = new Map<string, number>();
  for (const warning of result.report.warnings) {
    warningCounts.set(warning.code, (warningCounts.get(warning.code) ?? 0) + 1);
  }
  for (const [code, count] of [...warningCounts].sort(([left], [right]) =>
    left < right ? -1 : 1,
  )) {
    console.log(`  ${code}: ${count}`);
  }
}

async function main(): Promise<void> {
  loadLocalEnvironment();
  const options = parseCliOptions(process.argv.slice(2));

  if (options.command === 'validate:generated-diff') {
    validateGeneratedDiff(repositoryRoot);
    return;
  }

  if (options.command === 'scan:generated-diff') {
    await scanGeneratedDiff(repositoryRoot);
    return;
  }

  if (options.command === 'write:sync-summary') {
    await writeSyncSummary(repositoryRoot);
    return;
  }

  if (options.command === 'notify:failure') {
    await notifySyncFailure(process.env);
    return;
  }

  /*
   * The workflow stages exactly what a sync run may write, and asks the
   * pipeline what that is rather than repeating the list in YAML where it would
   * drift from the allowlist the run itself enforces.
   */
  if (options.command === 'generated-paths') {
    for (const generatedPath of [
      ...GENERATED_DIRECTORY_ALLOWLIST,
      ...GENERATED_FILE_ALLOWLIST,
    ]) {
      console.log(generatedPath);
    }
    return;
  }

  if (options.command === 'content:pull') {
    const bucket = context.site.deployment.contentBucket;
    if (!options.endpoint && !bucket) {
      throw new CliUsageError(
        'site.config.json names no deployment.contentBucket to pull from.',
      );
    }
    const transport = options.endpoint
      ? httpTransport(options.endpoint)
      : wranglerTransport(bucket as string, repositoryRoot);
    const result = await pullContent(repositoryRoot, transport, {
      validate: (stagedRoot) => validateGeneratedOutput(stagedRoot, context),
    });
    console.log(
      result.pulled
        ? `Pulled ${result.pointer.archive}: ${result.files} files, written ${result.pointer.time} by platform ${result.pointer.platformVersion}.`
        : 'The bucket holds no content yet; the working tree is left as it is.',
    );
    return;
  }

  if (options.command === 'content:write') {
    const result = await writeContent(
      repositoryRoot,
      httpTransport(options.endpoint),
      { platformVersion: PLATFORM_VERSION, codeVersion: options.codeVersion },
    );
    console.log(
      result.changed
        ? `Wrote ${result.archive}${result.previous ? `; kept ${result.previous}` : ''}.`
        : `The bucket already holds this content as ${result.archive}.`,
    );
    return;
  }

  if (options.command === 'titles') {
    const path = PROJECT_LAYOUT.titleReportFile;
    let content: string;
    try {
      content = await readFile(resolve(context.repositoryRoot, path), 'utf8');
    } catch {
      throw new CliUsageError(
        `${path} does not exist yet; it is written by the next sync.`,
      );
    }
    const report = titleReportSchema.parse(
      JSON.parse(content),
    ) as unknown as TitleReport;
    for (const line of formatTitleReport(report, {
      list: options.list,
      path,
    })) {
      console.log(line);
    }
    return;
  }

  if (options.command === 'validate') {
    const result = await validateRepositoryContent(context);
    if (result.errors.length > 0) {
      for (const error of result.errors) {
        console.error(`ERROR: ${error}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `Content validation passed (${result.checkedFiles} files checked).`,
    );
    if (!result.hasCorpus) {
      console.log(
        'This project has never synchronized: there is no generated corpus to check yet.',
      );
    }
    return;
  }

  const configuration = parseSyncConfiguration(process.env, context.site);
  /*
   * A probe that watches another scope than the sync misses changes. The run
   * goes on, and says which variable to align, never its value (ADR-057).
   */
  const probeMismatches = await readProbeScopeMismatches(
    repositoryRoot,
    configuration,
  );
  if (probeMismatches.length > 0) {
    console.log(
      `::warning::The Drive probe in ${PROJECT_LAYOUT.directoryWranglerConfigurationFile} watches another scope than this sync: ${probeMismatches.join(', ')} differ. Give its production variables the sync's values, or it misses changes.`,
    );
  }
  const accessTokenProvider = createEnvironmentGoogleAccessTokenProvider(
    process.env,
  );
  if (options.inventoryOnly) {
    const result = await runInventory(
      context,
      configuration,
      accessTokenProvider,
    );
    if (options.json) {
      process.stdout.write(serializeInventoryReport(result.report));
    } else {
      printInventorySummary(result);
    }
    return;
  }
  const dryRun = options.dryRun || configuration.SYNC_DRY_RUN;
  const secretScan = createDocumentSecretScan(repositoryRoot);
  const result = await runBasicMarkdownSync(
    context,
    configuration,
    accessTokenProvider,
    {
      dryRun,
      ...(options.fileId ? { fileId: options.fileId } : {}),
      full: options.full,
      ...(options.reseedSlugFileId
        ? { reseedSlugFileId: options.reseedSlugFileId }
        : {}),
    },
    secretScan ? { secretScan } : {},
  );

  if (options.json) {
    process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
  } else {
    printSyncSummary(result, dryRun);
  }
  // What this run changed, which only this step knows (ADR-028).
  await appendJobSummary(
    renderRunSummary(
      {
        changes: result.changes,
        exported: result.report.summary.exported,
        dryRun,
        full: options.full,
        outputChanged: result.outputChanged,
      },
      context.site.deployment.environments.production.url,
    ),
  );
}

try {
  await main();
} catch (error: unknown) {
  const reported: string[] = [];
  const report = (line: string) => {
    console.error(line);
    reported.push(line);
  };
  if (error instanceof GoogleAuthenticationConfigurationError) {
    report(`ERROR [AUTHENTICATION]: ${error.message}`);
    process.exitCode = 2;
  } else if (error instanceof GoogleApiError) {
    const exitCode =
      error.category === 'authentication'
        ? 2
        : error.category === 'permission' ||
            error.category === 'download_restricted'
          ? 3
          : 1;
    report(
      `ERROR [GOOGLE_${error.category.toUpperCase()}]: ${describeGoogleApiError(error)}`,
    );
    process.exitCode = exitCode;
  } else if (error instanceof InventoryGraphError) {
    report(
      `ERROR [INVENTORY_GRAPH]: ${error.issues.map((issue) => issue.code).join(',')}`,
    );
    for (const issue of error.issues) {
      if (issue.detail) {
        report(
          `ERROR [INVENTORY_GRAPH]: ${issue.code} itemId=${issue.itemId} ${issue.detail}`,
        );
      }
    }
    process.exitCode = 1;
  } else if (error instanceof MarkdownNormalizationError) {
    report(
      `ERROR [MARKDOWN_NORMALIZATION]: ${error.issues.map((issue) => issue.code).join(',')}`,
    );
    process.exitCode = 1;
  } else if (
    error instanceof UnsafeZipError ||
    error instanceof HtmlArchiveConversionError
  ) {
    report(`ERROR [CONTENT_CONVERSION]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof GeneratedOutputValidationError) {
    report(`ERROR [GENERATED_OUTPUT_VALIDATION]: ${error.message}`);
    process.exitCode = 4;
  } else if (error instanceof SyncSelectionError) {
    report(`ERROR [SYNC_SELECTION]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof ManifestError) {
    report(`ERROR [MANIFEST]: ${error.message}`);
    process.exitCode = 1;
  } else if (
    error instanceof ContentStoreError ||
    error instanceof ContentStorePreconditionError ||
    error instanceof UnsafeTarError
  ) {
    report(`ERROR [CONTENT_STORE]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof AtomicWriteError) {
    report(`ERROR [ATOMIC_WRITE]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof ZodError) {
    report(
      `ERROR [CONFIGURATION]: ${error.issues.map((issue) => issue.path.join('.') || 'environment').join(',')}`,
    );
    process.exitCode = 1;
  } else if (error instanceof GeneratedDiffValidationError) {
    report(`ERROR [GENERATED_DIFF]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof SecretFindingsError) {
    for (const finding of error.findings) {
      report(`ERROR [SECRET_SCAN]: ${finding}`);
    }
    process.exitCode = 5;
  } else if (error instanceof SecretScanError) {
    report(`ERROR [SECRET_SCAN]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof SyncSummaryError) {
    report(`ERROR [SYNC_SUMMARY]: ${error.message}`);
    process.exitCode = 1;
  } else if (error instanceof CliUsageError) {
    report(`ERROR [USAGE]: ${error.message}`);
    process.exitCode = 1;
  } else {
    // The kind of error only: its message may quote what it was reading.
    report(
      `ERROR [UNEXPECTED]: The sync command failed (${error instanceof Error ? error.name : typeof error}).`,
    );
    process.exitCode = 1;
  }
  /*
   * A sync that stops says why in the job summary too, where an operator
   * reads the run, with what it means and what to do (ADR-028).
   */
  if (process.argv[2] === 'sync' && reported.length > 0) {
    const label = /^ERROR \[([A-Z_]+)\]/u.exec(reported[0] ?? '')?.[1];
    await appendJobSummary(
      renderFailureSummary(label ?? 'UNEXPECTED', reported),
    );
  }
}
