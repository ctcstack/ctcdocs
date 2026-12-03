/**
 * gitleaks' detector (`detect/detect.go`) over one fragment of a file: every
 * rule its keywords call for, on the text and on each decoding of it, with
 * the same allowlists, entropy, secret groups, required rules and filter.
 *
 * A finding keeps the secret only while it is checked; what leaves the scan
 * is a rule, a file and a line.
 */
import type {
  Allowlist,
  RequiredRule,
  Rule,
  ScanConfiguration,
} from './configuration.js';
import {
  currentLine,
  decoder,
  overlaps,
  type Segment,
  toOriginal,
} from './decoder.js';
import { findAll, submatch, test } from './regex.js';

/** gitleaks' `--max-decode-depth` default. */
const MAX_DECODE_DEPTH = 5;

interface Fragment {
  readonly path: string;
  readonly text: string;
  /** The line the fragment starts on in its file, from 1. */
  readonly startLine: number;
  /** Set while a required rule is checked. */
  readonly inherited?: boolean;
}

export interface Finding {
  readonly ruleId: string;
  /** 0 for a rule that matched the path alone. */
  readonly startLine: number;
  readonly startColumn: number;
  readonly match: string;
  readonly secret: string;
}

interface Location {
  readonly startLine: number;
  readonly startColumn: number;
  readonly startLineIndex: number;
  readonly endLineIndex: number;
}

/** Where a match is, as gitleaks' `location` has it, quirks and all. */
function location(
  newlines: readonly number[],
  text: string,
  start: number,
  end: number,
): Location {
  const indices = newlines.length === 0 ? [text.length] : newlines;
  let previous = 0;
  let found: { line: number; column: number; index: number } | undefined;
  let endLineIndex = 0;
  let lastLine = 0;
  indices.forEach((newline, line) => {
    lastLine = line;
    if (previous <= start && start < newline) {
      found = {
        line,
        column: start - previous + 1,
        index: previous,
      };
      endLineIndex = newline;
    }
    if (previous < end && end <= newline) {
      endLineIndex = newline;
    }
    previous = newline;
  });
  if (found) {
    return {
      startLine: found.line,
      startColumn: found.column,
      startLineIndex: found.index,
      endLineIndex,
    };
  }
  let index = end;
  while (index < text.length && text[index] !== '\n' && text[index] !== '\r') {
    index += 1;
  }
  return {
    startLine: lastLine + 1,
    startColumn: start - previous + 1,
    startLineIndex: 0,
    endLineIndex: index,
  };
}

/**
 * Shannon entropy as gitleaks computes it: characters counted as code
 * points, frequencies taken over the UTF-8 length.
 */
function entropy(text: string): number {
  if (text === '') {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const character of text) {
    counts.set(character, (counts.get(character) ?? 0) + 1);
  }
  const length = new TextEncoder().encode(text).length;
  let sum = 0;
  for (const count of counts.values()) {
    const frequency = count / length;
    sum -= frequency * Math.log2(frequency);
  }
  return sum;
}

/**
 * Lowercase as Go's `strings.ToLower` does. JavaScript alone turns U+0130
 * into "i" and a combining dot, and a word's last Σ into ς; Go gives "i" and
 * σ, so a keyword or stopword gitleaks sees would be missed.
 */
function goLowerCase(text: string): string {
  return text
    .replaceAll('\u0130', 'i')
    .replaceAll('\u03a3', '\u03c3')
    .toLowerCase();
}

function pathAllowed(allowlist: Allowlist, path: string): boolean {
  return (
    path !== '' && allowlist.paths !== undefined && test(allowlist.paths, path)
  );
}

/** Whether an allowlist exempts the whole file. */
function fileAllowed(allowlists: readonly Allowlist[], path: string): boolean {
  return allowlists.some((allowlist) => {
    if (allowlist.condition === 'OR') {
      return pathAllowed(allowlist, path);
    }
    if (allowlist.regexes || allowlist.stopwords.length > 0) {
      return false;
    }
    return (
      !allowlist.commits && (!allowlist.paths || pathAllowed(allowlist, path))
    );
  });
}

function findingAllowed(
  allowlists: readonly Allowlist[],
  finding: Finding,
  path: string,
  line: string,
): boolean {
  return allowlists.some((allowlist) => {
    const target =
      allowlist.regexTarget === 'match'
        ? finding.match
        : allowlist.regexTarget === 'line'
          ? line
          : finding.secret;
    const regexAllowed =
      target !== '' &&
      allowlist.regexes !== undefined &&
      test(allowlist.regexes, target);
    const secret = goLowerCase(finding.secret);
    const stopword =
      secret !== '' &&
      allowlist.stopwords.some((word) => secret.includes(word));
    if (allowlist.condition === 'OR') {
      return regexAllowed || stopword;
    }
    return (
      !allowlist.commits &&
      (!allowlist.paths || pathAllowed(allowlist, path)) &&
      (!allowlist.regexes || regexAllowed) &&
      (allowlist.stopwords.length === 0 || stopword)
    );
  });
}

function withinProximity(
  primary: Finding,
  required: Finding,
  rule: RequiredRule,
): boolean {
  return (
    (rule.withinLines === undefined ||
      Math.abs(primary.startLine - required.startLine) <= rule.withinLines) &&
    (rule.withinColumns === undefined ||
      Math.abs(primary.startColumn - required.startColumn) <=
        rule.withinColumns)
  );
}

function newlinesOf(text: string): number[] {
  const indices: number[] = [];
  for (
    let index = text.indexOf('\n');
    index !== -1;
    index = text.indexOf('\n', index + 1)
  ) {
    indices.push(index);
  }
  return indices;
}

function trimNewlines(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '\n') {
    start += 1;
  }
  while (end > start && text[end - 1] === '\n') {
    end -= 1;
  }
  return text.slice(start, end);
}

/** The secret a rule's groups pick out of its match. */
function secretOf(rule: Rule, match: string): string | undefined {
  if (!rule.regex) {
    return match;
  }
  const groups = submatch(rule.regex, match);
  if (!groups || groups.length < 2) {
    return match;
  }
  if (rule.secretGroup > 0) {
    return groups[rule.secretGroup];
  }
  return groups.slice(1).find((group) => group.length > 0) ?? match;
}

function detectRule(
  configuration: ScanConfiguration,
  fragment: Fragment,
  current: string,
  rule: Rule,
  segments: readonly Segment[],
  newlines: () => number[],
): Finding[] {
  if (rule.skipReport && !fragment.inherited) {
    return [];
  }
  if (fileAllowed(rule.allowlists, fragment.path)) {
    return [];
  }
  if (rule.path) {
    const pathMatches = test(rule.path, fragment.path);
    if (!rule.regex && segments.length === 0) {
      return pathMatches
        ? [
            {
              ruleId: rule.id,
              startLine: 0,
              startColumn: 0,
              match: `file detected: ${fragment.path}`,
              secret: '',
            },
          ]
        : [];
    }
    if (!pathMatches) {
      return [];
    }
  }
  if (!rule.regex) {
    return [];
  }

  const findings: Finding[] = [];
  for (const [matchStart, matchEnd] of findAll(rule.regex, current)) {
    const match = trimNewlines(current.slice(matchStart, matchEnd));
    let start = matchStart;
    let end: number;
    let line: string | undefined;
    if (segments.length > 0) {
      const range = { start: matchStart, end: matchEnd };
      const touched = segments.filter((segment) =>
        overlaps(segment.decoded, range),
      );
      if (touched.length === 0) {
        // Found already, in a pass before.
        continue;
      }
      ({ start, end } = toOriginal(touched, range));
      line = currentLine(touched, current);
    } else {
      end = matchStart + match.length;
    }

    const where = location(newlines(), fragment.text, start, end);
    const lineEnd = Math.max(where.endLineIndex, end);
    const secret = secretOf(rule, match);
    if (secret === undefined) {
      continue;
    }
    const finding: Finding = {
      ruleId: rule.id,
      startLine: fragment.startLine + where.startLine,
      startColumn: where.startColumn,
      match,
      secret,
    };
    if (rule.entropy !== 0 && entropy(secret) <= rule.entropy) {
      continue;
    }
    if (!line) {
      line = fragment.text.slice(where.startLineIndex, lineEnd);
    }
    if (
      findingAllowed(configuration.allowlists, finding, fragment.path, line) ||
      findingAllowed(rule.allowlists, finding, fragment.path, line)
    ) {
      continue;
    }
    findings.push(finding);
  }

  if (
    fragment.inherited ||
    rule.required.length === 0 ||
    findings.length === 0
  ) {
    return findings;
  }
  const inherited = { ...fragment, inherited: true };
  const found = new Map<string, Finding[]>();
  for (const required of rule.required) {
    const other = configuration.rules.get(required.id);
    if (other) {
      found.set(
        required.id,
        detectRule(
          configuration,
          inherited,
          current,
          other,
          segments,
          newlines,
        ),
      );
    }
  }
  return findings.filter((primary) => {
    const near = new Set<string>();
    for (const required of rule.required) {
      for (const candidate of found.get(required.id) ?? []) {
        if (withinProximity(primary, candidate, required)) {
          near.add(candidate.ruleId);
        }
      }
    }
    return (
      near.size > 0 && rule.required.every((required) => near.has(required.id))
    );
  });
}

/**
 * gitleaks' `filter`: a finding of a generic rule gives way to another
 * rule's on the same line whose secret contains it.
 */
function filter(findings: readonly Finding[]): Finding[] {
  const generic = (finding: Finding) =>
    finding.ruleId.toLowerCase().includes('generic');
  return findings.filter(
    (finding) =>
      !generic(finding) ||
      !findings.some(
        (other) =>
          other.startLine === finding.startLine &&
          other.ruleId !== finding.ruleId &&
          other.secret.includes(finding.secret) &&
          !generic(other),
      ),
  );
}

/** Every finding in one fragment, after the global allowlists' path check. */
export function detectFragment(
  configuration: ScanConfiguration,
  fragment: Fragment,
): Finding[] {
  if (fileAllowed(configuration.allowlists, fragment.path)) {
    return [];
  }
  let newlineIndices: number[] | undefined;
  const newlines = () => (newlineIndices ??= newlinesOf(fragment.text));
  const decode = decoder();
  const findings: Finding[] = [];
  let current = fragment.text;
  let segments: readonly Segment[] = [];
  for (let depth = 0; ;) {
    const lowered = goLowerCase(current);
    for (const rule of configuration.rules.values()) {
      if (
        rule.keywords.length === 0 ||
        rule.keywords.some((keyword) => lowered.includes(keyword))
      ) {
        for (const finding of detectRule(
          configuration,
          fragment,
          current,
          rule,
          segments,
          newlines,
        )) {
          findings.push(finding);
        }
      }
    }
    depth += 1;
    if (depth > MAX_DECODE_DEPTH) {
      break;
    }
    const next = decode(current, segments);
    if (next.segments.length === 0) {
      break;
    }
    current = next.text;
    segments = next.segments;
  }
  return filter(findings);
}
