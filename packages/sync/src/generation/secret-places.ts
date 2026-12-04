/**
 * Where a document's secret scan findings are, as its hold names them
 * (ADR-056): a rule and a line, never the value. The sync and the publisher
 * say it alike.
 */
import type { SecretFinding } from '../automation/secret-scan.js';

/** One finding's place: a line of the page, or of one of its files. */
export function findingPlace(
  finding: SecretFinding,
  markdownPath: string,
): string {
  const where =
    finding.path === markdownPath
      ? `line ${String(finding.line)}`
      : `line ${String(finding.line)} of ${finding.path.slice(finding.path.lastIndexOf('/') + 1)}`;
  return `${finding.ruleId} at ${where}`;
}

/** Places a report names before it counts the rest, as `3 more`. */
const PLACES_NAMED = 5;

/**
 * Where a document's findings are, short enough for a table row: a table
 * with a column of passwords would otherwise list every row.
 */
export function describePlaces(places: readonly string[]): string {
  const unique = [...new Set(places)];
  const named = unique.slice(0, PLACES_NAMED);
  const rest = unique.length - named.length;
  return [...named, ...(rest > 0 ? [`${String(rest)} more`] : [])].join(', ');
}
