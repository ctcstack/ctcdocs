/**
 * The secret scan the sync runs with gitleaks 8.30.1 (`gitleaks dir
 * --ignore-gitleaks-allow`), ported to run in the publisher: same rules, same
 * findings, same fingerprints. ADR-053 says why; the parity test runs both
 * over one corpus.
 *
 * Where it parts from gitleaks, it scans more, never less: it reads a file
 * gitleaks would take for binary by its first bytes, and a pattern that
 * matches the scanned folder itself does not exempt everything in it.
 * Text is read as UTF-8 chunk by chunk, so a character a chunk boundary
 * cuts in two reads as U+FFFD, where gitleaks sees its bytes; no rule's
 * match hangs on that.
 *
 * A finding names its rule, file and line, never the secret.
 */
import type { SecretFinding } from '../automation/secret-scan.js';
import {
  parseScanConfiguration,
  type ScanConfiguration,
} from './configuration.js';
import { detectFragment, type Finding } from './detect.js';
import { test } from './regex.js';

export type { SecretFinding } from '../automation/secret-scan.js';

export interface GitleaksScanner {
  /** The findings in one file, by its path relative to the scanned folder. */
  scan(path: string, content: Uint8Array): SecretFinding[];
  /**
   * Whether the project's own allowlists name the file or a folder above
   * it, so that it, or some rule, would not read it. The default rules'
   * allowlists do not count: they are the same for every project.
   */
  exempts(path: string): boolean;
}

/** gitleaks reads a file 100 kB at a time, through a 4 KiB buffer. */
const CHUNK_BYTES = 100_000;
const BUFFER_BYTES = 4096;
/** How far it reads past a chunk looking for a blank line. */
const PEEK_BYTES = 25_000;

const NEWLINE = 0x0a;
const WHITESPACE = new Set([0x20, 0x09, 0x0a, 0x0d]);

/**
 * The chunks gitleaks reads a file in: 100 kB, run on to a blank line if one
 * comes within 25 kB. Its buffered reader hands a read only what it holds, so
 * the chunk after one that ran on starts with what was left in the buffer.
 */
export function chunks(content: Uint8Array): Uint8Array[] {
  let position = 0;
  let buffered: Uint8Array = new Uint8Array(0);
  const read = (): Uint8Array => {
    if (buffered.length > 0) {
      const held = buffered;
      buffered = new Uint8Array(0);
      return held;
    }
    const direct = content.subarray(position, position + CHUNK_BYTES);
    position += direct.length;
    return direct;
  };
  const readByte = (): number | undefined => {
    if (buffered.length === 0) {
      buffered = content.subarray(position, position + BUFFER_BYTES);
      position += buffered.length;
    }
    const byte = buffered[0];
    buffered = buffered.subarray(1);
    return byte;
  };

  const result: Uint8Array[] = [];
  for (let first = read(); first.length > 0; first = read()) {
    const peeked: number[] = [];
    if (!endsInBlankLine(first)) {
      let newlines = 0;
      for (;;) {
        const last = peeked.at(-1) ?? first.at(-1) ?? 0;
        if (last === NEWLINE) {
          newlines += 1;
          if (newlines >= 2) {
            break;
          }
        } else if (!WHITESPACE.has(last)) {
          newlines = 0;
        }
        if (peeked.length >= PEEK_BYTES) {
          break;
        }
        const byte = readByte();
        if (byte === undefined) {
          break;
        }
        peeked.push(byte);
      }
    }
    const chunk = new Uint8Array(first.length + peeked.length);
    chunk.set(first);
    chunk.set(peeked, first.length);
    result.push(chunk);
  }
  return result;
}

/** Whether the bytes end in two newlines, with only whitespace between. */
function endsInBlankLine(bytes: Uint8Array): boolean {
  let newlines = 0;
  for (let index = bytes.length - 1; index >= 0; index -= 1) {
    const byte = bytes[index] ?? 0;
    if (byte === NEWLINE) {
      newlines += 1;
      if (newlines >= 2) {
        return true;
      }
    } else if (!WHITESPACE.has(byte)) {
      return false;
    }
  }
  return false;
}

/**
 * The fingerprints a `.gitleaksignore` lists, normalized as gitleaks does.
 * Only `file:rule:line` entries match a file; one that names a commit never
 * does.
 */
export function parseGitleaksIgnore(text: string): Set<string> {
  const fingerprints = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const parts = line.split(':');
    const pathIndex = parts.length === 3 ? 0 : parts.length === 4 ? 1 : -1;
    if (pathIndex >= 0) {
      parts[pathIndex] = (parts[pathIndex] ?? '').replaceAll('\\', '/');
    }
    fingerprints.add(parts.join(':'));
  }
  return fingerprints;
}

/** The file and every folder above it, as gitleaks' walk meets them. */
function walkedPaths(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * A scanner for one configuration: the project's `.gitleaks.toml` and its
 * `.gitleaksignore`. A configuration gitleaks would refuse, or one this port
 * does not follow, throws here, before anything is scanned.
 */
export function gitleaksScanner(input: {
  readonly configuration: string;
  readonly ignore?: string;
}): GitleaksScanner {
  const configuration: ScanConfiguration = parseScanConfiguration(
    input.configuration,
  );
  const ignored = parseGitleaksIgnore(input.ignore ?? '');
  const skipped = (path: string) =>
    walkedPaths(path).some((walked) =>
      configuration.allowlists.some(
        (allowlist) =>
          allowlist.paths !== undefined && test(allowlist.paths, walked),
      ),
    );
  const exempts = (path: string) =>
    walkedPaths(path).some((walked) =>
      configuration.exemptions.some((pattern) => test(pattern, walked)),
    );
  // A byte order mark stays, as it does in the text gitleaks scans.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

  return {
    exempts,
    scan(path, content) {
      if (path === '') {
        throw new Error('A file to scan needs its path.');
      }
      if (skipped(path)) {
        return [];
      }
      const findings: SecretFinding[] = [];
      let startLine = 1;
      for (const chunk of chunks(content)) {
        const text = decoder.decode(chunk);
        const found: Finding[] = detectFragment(configuration, {
          path,
          text,
          startLine,
        });
        for (const finding of found) {
          if (
            !ignored.has(
              `${path}:${finding.ruleId}:${String(finding.startLine)}`,
            )
          ) {
            findings.push({
              ruleId: finding.ruleId,
              path,
              line: finding.startLine,
            });
          }
        }
        startLine += chunk.reduce(
          (count, byte) => (byte === NEWLINE ? count + 1 : count),
          0,
        );
      }
      return findings.sort(
        (a, b) =>
          a.line - b.line ||
          (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0),
      );
    },
  };
}
