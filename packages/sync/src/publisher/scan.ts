/**
 * The secret scan in a document's publish step (ADR-053, ADR-056): the
 * platform's port of the rules, with the project's `.gitleaks.toml` and
 * `.gitleaksignore`, over what the step would write that the published
 * version does not already hold.
 *
 * A file is scanned under the path a Git project writes it to, so an
 * allowlist and a `.gitleaksignore` fingerprint mean the same in both modes:
 * the text as `src/content/docs/_generated/<file ID>.md`, a second time as
 * plain text (ADR-055), and each file under its asset path. Lines count in
 * the text the store keeps, which has no frontmatter. The title and the
 * description, which the manifest keeps, are scanned as lines 1 and 2 of
 * `<file ID>.title.txt` beside it, and a finding there is named by what it
 * is in. A folder's new or changed name is scanned as `<folder ID>.name.txt`.
 *
 * It fails closed as the sync's scan does: a configuration the port does not
 * follow stops the run before anything is scanned, and so does one whose
 * allowlist paths cover a file it would scan.
 */
import { PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';

import { plainTextView } from '../automation/plain-text-view.js';
import type { SecretFinding } from '../automation/secret-scan.js';
import { describePlaces, findingPlace } from '../generation/secret-places.js';
import type { HeldDocument } from '../generation/unpublished.js';
import { GITLEAKS_VERSION, gitleaksScanner } from '../scan/index.js';
import { sha256Hex } from '../store/canonical.js';

/**
 * The version of the scan besides the project's files: the port and what
 * it is given to read. Raise it when a change could find less, so every
 * document held for a finding is scanned again.
 */
const PUBLISHER_SCAN_VERSION = 1;

/** The project's gitleaks files, as the publisher is bundled with them. */
export interface PublisherScanFiles {
  /** `.gitleaks.toml`. */
  readonly configuration: string;
  /** `.gitleaksignore`. */
  readonly ignore: string;
}

/** What a document's step would write that its published version lacks. */
export interface DocumentScanInput {
  readonly fileId: string;
  /** Its text, when new or changed. */
  readonly text?: Uint8Array | undefined;
  /** Its title and description, when either is new or changed. */
  readonly facts?:
    | { readonly title: string; readonly description?: string | undefined }
    | undefined;
  /** Its new files, each under its asset path. */
  readonly files: readonly {
    readonly path: string;
    readonly bytes: Uint8Array;
  }[];
}

export interface PublisherScan {
  /**
   * A fingerprint of what a finding depends on besides the document: the
   * port's version and rules, and the project's two files. A document held
   * for a finding is held again without export while its Drive version and
   * this are unchanged (ADR-056).
   */
  readonly setup: string;
  /** The document's hold when its new output has a finding. */
  scanDocument(input: DocumentScanInput): HeldDocument | undefined;
  /** The folders, by ID, whose names have a finding. */
  scanFolderNames(
    folders: readonly { readonly id: string; readonly name: string }[],
  ): string[];
}

/** A file to scan is one the project's allowlist paths cover. */
export class ScanExemptionError extends Error {
  override readonly name = 'ScanExemptionError';
  constructor() {
    super('The gitleaks configuration exempts a file the publish would scan.');
  }
}

const markdownPath = (fileId: string) =>
  `${PROJECT_LAYOUT.generatedDocumentsDirectory}/${fileId}.md`;
const factsPath = (fileId: string) =>
  `${PROJECT_LAYOUT.generatedDocumentsDirectory}/${fileId}.title.txt`;
const folderNamePath = (folderId: string) =>
  `${PROJECT_LAYOUT.generatedDocumentsDirectory}/${folderId}.name.txt`;

const findingKey = (finding: SecretFinding) =>
  `${finding.ruleId}\0${String(finding.line)}`;

/**
 * The scan a publisher runs. A configuration the port refuses throws here,
 * naming the rule or table, so a run stops before its first document.
 */
export async function publisherScan(
  files: PublisherScanFiles,
): Promise<PublisherScan> {
  const scanner = gitleaksScanner(files);
  const encoder = new TextEncoder();
  const setup = (
    await sha256Hex(
      encoder.encode(
        [
          `publisher-scan-${String(PUBLISHER_SCAN_VERSION)}`,
          `gitleaks-${GITLEAKS_VERSION}`,
          await sha256Hex(encoder.encode(files.configuration)),
          await sha256Hex(encoder.encode(files.ignore)),
        ].join('\n'),
      ),
    )
  ).slice(0, 16);

  const scan = (path: string, bytes: Uint8Array) => {
    if (scanner.exempts(path)) {
      throw new ScanExemptionError();
    }
    return scanner.scan(path, bytes);
  };

  return {
    setup,
    scanFolderNames(folders) {
      return folders
        .filter(
          ({ id, name }) =>
            scan(folderNamePath(id), encoder.encode(`${name}\n`)).length > 0,
        )
        .map(({ id }) => id);
    },
    scanDocument(input) {
      const page = markdownPath(input.fileId);
      const places: string[] = [];
      if (input.text) {
        const found = scan(page, input.text);
        // A place both views show is named once.
        const seen = new Set(found.map(findingKey));
        const plain = scan(
          page,
          encoder.encode(plainTextView(new TextDecoder().decode(input.text))),
        ).filter((finding) => !seen.has(findingKey(finding)));
        for (const finding of [...found, ...plain].sort(
          (left, right) => left.line - right.line,
        )) {
          places.push(findingPlace(finding, page));
        }
      }
      if (input.facts) {
        const lines = [input.facts.title, input.facts.description ?? ''];
        for (const finding of scan(
          factsPath(input.fileId),
          encoder.encode(`${lines.join('\n')}\n`),
        )) {
          places.push(
            finding.line === 1
              ? `${finding.ruleId} in the title`
              : finding.line > 1
                ? `${finding.ruleId} in the description`
                : findingPlace(finding, page),
          );
        }
      }
      for (const file of input.files) {
        for (const finding of scan(file.path, file.bytes)) {
          places.push(findingPlace(finding, page));
        }
      }
      return places.length === 0
        ? undefined
        : { reason: 'secret-found', detail: describePlaces(places) };
    },
  };
}
