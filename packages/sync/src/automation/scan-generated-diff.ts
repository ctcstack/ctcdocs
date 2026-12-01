import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';

import {
  normalizeRepositoryPath,
  PROJECT_LAYOUT,
} from '@ctcstack/ctcdocs-core';

import { gitleaksExemptPatterns } from '../gitleaks-configuration.js';
import { plainTextView } from './plain-text-view.js';
import {
  createGoogleFileIdResolver,
  describeSecretFinding,
  GITLEAKS_FINDINGS_EXIT_CODE,
  gitleaksArguments,
  parseGitleaksReport,
  type SecretFinding,
  SecretFindingsError,
  SecretScanError,
} from './secret-scan.js';
import { listChangedPaths } from './validate-generated-diff.js';

/** Runs the scanner and resolves with its exit status. */
export type SecretScanner = (
  binary: string,
  arguments_: readonly string[],
  workingDirectory: string,
) => Promise<number>;

/*
 * The scanner's own output is discarded rather than relayed. Its report is the
 * result, and what it prints about a failure is not something this command
 * can vouch for — the same reason a Google error message is never printed.
 */
const spawnScanner: SecretScanner = (binary, arguments_, workingDirectory) =>
  new Promise((resolveStatus, reject) => {
    const child = spawn(binary, arguments_, {
      cwd: workingDirectory,
      stdio: 'ignore',
    });
    child.once('error', () => {
      reject(
        new SecretScanError(
          `The secret scanner could not be started: ${binary}`,
        ),
      );
    });
    child.once('close', (code, signal) => {
      if (code === null) {
        reject(
          new SecretScanError(`The secret scanner was stopped by ${signal}.`),
        );
        return;
      }
      resolveStatus(code);
    });
  });

async function readConfiguration(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new SecretScanError(
        `${PROJECT_LAYOUT.gitleaksConfigurationFile} is missing; secret scanning has no configuration.`,
      );
    }
    throw error;
  }
}

/**
 * The changed paths that still exist, which are the ones a commit adds or
 * changes. A deleted file has nothing left to scan. Anything that is not a
 * regular file cannot be scanned as one, and is refused rather than skipped.
 */
async function listScannableFiles(repositoryRoot: string): Promise<string[]> {
  const files: string[] = [];
  for (const changedPath of new Set(listChangedPaths(repositoryRoot))) {
    const path = normalizeRepositoryPath(changedPath);
    if (path === undefined) {
      throw new SecretScanError(
        `The generated diff has a path that cannot be scanned: ${changedPath}`,
      );
    }
    let isFile: boolean;
    try {
      isFile = (await lstat(resolve(repositoryRoot, path))).isFile();
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        continue;
      }
      throw error;
    }
    if (!isFile) {
      throw new SecretScanError(
        `The generated diff has a path that is not a regular file: ${path}`,
      );
    }
    files.push(path);
  }

  return files.sort();
}

/*
 * An exemption the scanner honors silently. `validate` refuses one that covers
 * a tracked file, but only after the file is committed; a generated folder
 * whose slug happens to match an unanchored pattern such as `(^|/)dist/` would
 * reach the site first.
 */
function assertNothingExempt(
  files: readonly string[],
  configuration: string,
): void {
  const patterns = gitleaksExemptPatterns(configuration).map((pattern) => {
    try {
      return new RegExp(pattern);
    } catch {
      throw new SecretScanError(
        `${PROJECT_LAYOUT.gitleaksConfigurationFile} exempts a path pattern that cannot be interpreted: ${pattern}`,
      );
    }
  });
  const exempt = files.filter((path) =>
    patterns.some((pattern) => pattern.test(path)),
  );
  if (exempt.length > 0) {
    throw new SecretScanError(
      `${PROJECT_LAYOUT.gitleaksConfigurationFile} exempts generated files from secret scanning: ${exempt.join(', ')}`,
    );
  }
}

async function loadGoogleFileIdResolver(
  repositoryRoot: string,
): Promise<(path: string) => string | undefined> {
  try {
    return createGoogleFileIdResolver(
      JSON.parse(
        await readFile(
          resolve(repositoryRoot, PROJECT_LAYOUT.manifestFile),
          'utf8',
        ),
      ),
    );
  } catch {
    // The file ID is a convenience; a finding is reported without one.
    return () => undefined;
  }
}

/** Generated Markdown, the files that get a plain-text view as well. */
const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx']);

/**
 * Runs the scanner over one snapshot and returns what it found. A run that did
 * not complete, or whose report contradicts its exit status, rejects with
 * `SecretScanError`.
 */
async function scanSnapshot(
  snapshot: string,
  reportFile: string,
  configurationFile: string,
  repositoryRoot: string,
  environment: Record<string, string | undefined>,
  scanner: SecretScanner,
): Promise<SecretFinding[]> {
  const status = await scanner(
    environment.CTCDOCS_GITLEAKS_BINARY || 'gitleaks',
    gitleaksArguments({
      configurationFile,
      ignoreDirectory: repositoryRoot,
      reportFile,
    }),
    snapshot,
  );
  if (status !== 0 && status !== GITLEAKS_FINDINGS_EXIT_CODE) {
    throw new SecretScanError(
      `The secret scanner exited with status ${status} without completing the scan.`,
    );
  }

  let report: string;
  try {
    report = await readFile(reportFile, 'utf8');
  } catch {
    throw new SecretScanError('The secret scanner wrote no report.');
  }
  const findings = parseGitleaksReport(report);
  if (findings.length === 0 && status !== 0) {
    throw new SecretScanError(
      'The secret scanner reported findings its report does not list.',
    );
  }
  return findings;
}

const findingKey = (finding: SecretFinding) =>
  `${finding.path}\0${finding.ruleId}\0${finding.line}`;

/** A file to scan, under its repository path. */
interface ScanFile {
  readonly path: string;
  readonly content: () => Promise<string | Uint8Array>;
}

/** A finding, and whether only the plain-text view of Markdown shows it. */
export interface ScanFinding extends SecretFinding {
  readonly plainTextOnly: boolean;
}

/**
 * Scans files with the project's configuration, from a snapshot under their
 * repository paths, and generated Markdown a second time as plain text (see
 * `plainTextView`), from a second snapshot with the same paths and line
 * numbers. A finding at a place both views report is listed once. Resolves
 * with every finding, sorted; a scan that could not be trusted rejects with
 * `SecretScanError`. The snapshots and the reports are removed either way.
 */
async function scanFiles(
  files: readonly ScanFile[],
  configurationFile: string,
  repositoryRoot: string,
  environment: Record<string, string | undefined>,
  scanner: SecretScanner,
): Promise<ScanFinding[]> {
  const workspace = await mkdtemp(join(tmpdir(), 'ctcdocs-secret-scan-'));
  try {
    const snapshot = join(workspace, 'snapshot');
    const plainSnapshot = join(workspace, 'plain-text');
    let markdownFiles = 0;
    for (const file of files) {
      const content = await file.content();
      const target = join(snapshot, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
      if (MARKDOWN_EXTENSIONS.has(extname(file.path).toLowerCase())) {
        const plainTarget = join(plainSnapshot, file.path);
        await mkdir(dirname(plainTarget), { recursive: true });
        await writeFile(
          plainTarget,
          plainTextView(
            typeof content === 'string'
              ? content
              : new TextDecoder().decode(content),
          ),
        );
        markdownFiles += 1;
      }
    }

    const findings = await scanSnapshot(
      snapshot,
      join(workspace, 'report.json'),
      configurationFile,
      repositoryRoot,
      environment,
      scanner,
    );
    const plainFindings =
      markdownFiles === 0
        ? []
        : await scanSnapshot(
            plainSnapshot,
            join(workspace, 'plain-text-report.json'),
            configurationFile,
            repositoryRoot,
            environment,
            scanner,
          );

    // One line can match twice in the plain text, once in a URL and once in
    // its parameter; a place is reported once.
    const seen = new Set(findings.map(findingKey));
    const plainOnly = plainFindings.filter((finding) => {
      const key = findingKey(finding);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return [
      ...findings.map((finding) => ({ ...finding, plainTextOnly: false })),
      ...plainOnly.map((finding) => ({ ...finding, plainTextOnly: true })),
    ];
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

/** A finding as a log line, never the value. */
function describeScanFinding(
  finding: ScanFinding,
  googleFileId: string | undefined,
): string {
  const line = describeSecretFinding(finding, googleFileId);
  return finding.plainTextOnly ? `${line} view=plain-text` : line;
}

/**
 * Scans the files of the documents a sync pass exported, before anything is
 * written, so that a document with a finding can be held back on its own
 * (ADR-056). The files are given under the repository paths they would be
 * written to, and scanned with the project's own configuration, so a finding
 * and its fingerprint are the ones `scanGeneratedDiff` would report for them.
 */
export interface DocumentSecretScan {
  (files: readonly ScanFile[]): Promise<ScanFinding[]>;
  /**
   * What a finding depends on besides the files, as a short fingerprint: the
   * scanner's binary, the project's `.gitleaks.toml` and `.gitleaksignore`,
   * and this scan's own version. A document held for a finding is not
   * exported again while its Drive version and this are unchanged, so an
   * allowlist entry or a new scanner tries it again (ADR-056). Undefined when
   * the scanner cannot be read, and then the document is tried every run.
   */
  readonly setup?: () => Promise<string | undefined>;
}

/**
 * The version of what the scan reads besides the project's files, such as
 * the plain-text view (ADR-055). Raise it when a change could find less, so
 * every document held for a finding is scanned again.
 */
const DOCUMENT_SCAN_VERSION = 1;

/** The file gitleaks reads its fingerprints to ignore from, in the project. */
const GITLEAKS_IGNORE_FILE = '.gitleaksignore';

async function fileDigest(path: string): Promise<string> {
  try {
    return createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 'absent';
    }
    throw error;
  }
}

/** The fingerprint `DocumentSecretScan.setup` names. */
async function scanSetup(
  binary: string,
  configurationFile: string,
  ignoreFile: string,
): Promise<string | undefined> {
  if (!isAbsolute(binary)) {
    return undefined;
  }
  try {
    const parts = [
      `document-scan-${DOCUMENT_SCAN_VERSION}`,
      createHash('sha256')
        .update(await readFile(binary))
        .digest('hex'),
      await fileDigest(configurationFile),
      await fileDigest(ignoreFile),
    ];
    return createHash('sha256')
      .update(parts.join('\n'))
      .digest('hex')
      .slice(0, 16);
  } catch {
    return undefined;
  }
}

/**
 * The scan a sync run makes of each pass's documents, when the run has the
 * scanner: `CTCDOCS_GITLEAKS_BINARY` names it, as the sync workflow does. A
 * run without it, such as one on an editor's machine, holds nothing back for
 * a secret, and the scan before the commit still stops it. With the scanner,
 * it fails closed as that scan does: a missing configuration, an exemption
 * that covers a file, or a scan that cannot be trusted rejects.
 */
export function createDocumentSecretScan(
  repositoryRoot: string,
  environment: Record<string, string | undefined> = process.env,
  scanner: SecretScanner = spawnScanner,
): DocumentSecretScan | undefined {
  const binary = environment.CTCDOCS_GITLEAKS_BINARY;
  if (!binary) {
    return undefined;
  }
  const configurationFile = resolve(
    repositoryRoot,
    PROJECT_LAYOUT.gitleaksConfigurationFile,
  );
  const scan = async (files: readonly ScanFile[]) => {
    if (files.length === 0) {
      return [];
    }
    const configuration = await readConfiguration(configurationFile);
    assertNothingExempt(
      files.map((file) => file.path),
      configuration,
    );
    return scanFiles(
      files,
      configurationFile,
      repositoryRoot,
      environment,
      scanner,
    );
  };
  return Object.assign(scan, {
    setup: () =>
      scanSetup(
        binary,
        configurationFile,
        resolve(repositoryRoot, GITLEAKS_IGNORE_FILE),
      ),
  });
}

/**
 * Scans every file a sync run changed for secrets, before the run commits it.
 *
 * The commit the sync pushes is made with the workflow's own token, which
 * triggers no other workflow, so the project's CI never scans it. The files are
 * copied to a snapshot under their repository paths and scanned there with the
 * project's own `.gitleaks.toml` and `.gitleaksignore` — the configuration the
 * CI gate reads, so an allowlist entry means the same thing to both.
 *
 * Generated Markdown is scanned a second time as plain text (see
 * `plainTextView`), from a second snapshot with the same paths and line
 * numbers, so a value hidden from the scanner's rules by Markdown syntax is
 * found and an ignore entry covers both views alike. A finding only the plain
 * text shows is reported with `view=plain-text`.
 *
 * Resolves with the number of files scanned; a finding rejects with
 * `SecretFindingsError`, and a scan that could not be trusted with
 * `SecretScanError`. The snapshots and the reports are removed either way.
 */
export async function scanGeneratedDiff(
  repositoryRoot: string,
  environment: Record<string, string | undefined> = process.env,
  scanner: SecretScanner = spawnScanner,
): Promise<number> {
  const configurationFile = resolve(
    repositoryRoot,
    PROJECT_LAYOUT.gitleaksConfigurationFile,
  );
  const configuration = await readConfiguration(configurationFile);
  const files = await listScannableFiles(repositoryRoot);
  assertNothingExempt(files, configuration);
  if (files.length === 0) {
    console.log('Generated diff secret scan passed (0 files).');
    return 0;
  }

  const findings = await scanFiles(
    files.map((path) => ({
      path,
      content: () => readFile(resolve(repositoryRoot, path)),
    })),
    configurationFile,
    repositoryRoot,
    environment,
    scanner,
  );
  if (findings.length === 0) {
    console.log(`Generated diff secret scan passed (${files.length} files).`);
    return files.length;
  }

  const googleFileId = await loadGoogleFileIdResolver(repositoryRoot);
  throw new SecretFindingsError(
    findings.map((finding) =>
      describeScanFinding(finding, googleFileId(finding.path)),
    ),
  );
}
