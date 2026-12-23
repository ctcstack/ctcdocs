/**
 * The reports behind the content health page (ADR-024, ADR-025), as the
 * page reads them: a Git project's sync writes them to `data/`, a store
 * project's publisher to its bucket's `reports/` (ADR-053). The page needs
 * a handful of their fields, typed here rather than imported, so the site
 * does not depend on the sync package.
 *
 * Pure: `content-health.ts` reads a Git project's files.
 */
import { ROOT_FOLDER_LABEL } from '@ctcstack/ctcdocs-core';

/** `convention` is only in a report written before ADR-061 retired it. */
export type HealthSeverity = 'fix' | 'convention' | 'note';

interface HealthCheck {
  code: string;
  severity: HealthSeverity;
  title: string;
  /** Absent from a report written before checks carried one. */
  action?: string;
  instruction: string;
}

export interface HealthIssue {
  check: string;
  text?: string;
  detail?: string;
  headingId?: string;
  tabId?: string;
  related?: { slug: string; title: string };
}

export interface HealthDocument {
  id: string;
  slug: string;
  name: string;
  title: string;
  folderPath: string[];
  source: unknown;
  issues: HealthIssue[];
}

export interface HealthReport {
  schemaVersion: 2;
  checks: HealthCheck[];
  summary: {
    documents: number;
    inspected: number;
    severity: Partial<Record<HealthSeverity, number>>;
    checks: Record<string, number>;
  };
  documents: HealthDocument[];
}

/** A parsed title report, or `undefined` for any other shape. */
export function asHealthReport(parsed: unknown): HealthReport | undefined {
  return typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as { schemaVersion?: unknown }).schemaVersion === 2
    ? (parsed as HealthReport)
    : undefined;
}

/**
 * Opens the document in Google Docs: in the tab and at the paragraph an issue
 * names, when it names them.
 */
export function googleDocsUrl(
  id: string,
  issue?: { headingId?: string; tabId?: string },
): string {
  const tab = issue?.tabId ? `?tab=${encodeURIComponent(issue.tabId)}` : '';
  const heading = issue?.headingId
    ? `#heading=${encodeURIComponent(issue.headingId)}`
    : '';
  return `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit${tab}${heading}`;
}

/** The top-level folder an item is filed under, for the section filter. */
export function sectionOf(item: { folderPath: readonly string[] }): string {
  return item.folderPath[0] ?? ROOT_FOLDER_LABEL;
}

type UnpublishedStatus = 'not-published' | 'out-of-date' | 'incomplete';

/** A reason or a note kind: what it is, and what to do about it. */
interface CatalogEntry {
  code: string;
  title: string;
  action: string;
  instruction: string;
}

export interface UnpublishedItem {
  id: string;
  name: string;
  folderPath: string[];
  type: string;
  status: UnpublishedStatus;
  reason: string;
  detail?: string;
  sourceUrl: string;
  slug?: string;
  publishedVersion?: string;
  /** Of a Google Doc the site shows no version of; `null` for no one. */
  owner?: string | null;
}

export interface ReportNote {
  id: string;
  name: string;
  folderPath: string[];
  type: string;
  sourceUrl: string;
  slug?: string;
  note: string;
  detail?: string;
  /** The rest of a group of duplicates, which is one task (ADR-061). */
  others?: NotedDocument[];
}

/** Another document a note is about, beside the one it is filed under. */
export interface NotedDocument {
  id: string;
  name: string;
  folderPath: string[];
  sourceUrl: string;
  slug?: string;
  detail?: string;
}

/** What waits in the folder the project keeps its drafts in (ADR-061). */
export interface Drafts {
  label: string;
  /** Whether Drive still lists the folder. */
  found: boolean;
  files: {
    id: string;
    name: string;
    folderPath: string[];
    type: string;
    sourceUrl: string;
    createdTime: string;
  }[];
}

export interface IgnoredFolder {
  id: string;
  name: string;
  folderPath: string[];
  items: number;
}

/**
 * What the last sync that changed the site recorded about it: what is on it,
 * what is not and why, and what to know (ADR-025, ADR-028).
 */
export interface SyncState {
  generatedAt: string;
  summary: {
    /**
     * `sheets` is absent from a report written before ADR-046, and `media`
     * from one written before ADR-047.
     */
    published: {
      googleDocs: number;
      pdfs: number;
      sheets?: number;
      media?: number;
    };
    conversion: { markdown: number; html: number };
    notPublished: number;
    outOfDate: number;
    incomplete: number;
    notes: number;
  };
  reasons: CatalogEntry[];
  unpublished: UnpublishedItem[];
  ignoredFolders: IgnoredFolder[];
  noteKinds: CatalogEntry[];
  notes: ReportNote[];
  /**
   * Who answers for each Google Doc on the site, by Drive file ID, `null`
   * where its header names no one. Absent when the project names no owner
   * line, and from a report written before ADR-061.
   */
  owners?: Record<string, string | null>;
  drafts?: Drafts;
}

/**
 * Where a group's items are, by top-level section, most first, two named:
 * `Handbook 4 · General 1 · +2 more`.
 */
export function whereOf(
  items: ReadonlyArray<{ folderPath: readonly string[] }>,
): string {
  const counts = new Map<string, number>();
  for (const item of items) {
    const section = sectionOf(item);
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  const sections = [...counts]
    .sort(
      ([leftName, left], [rightName, right]) =>
        right - left || leftName.localeCompare(rightName, 'en'),
    )
    .map(([name, count]) => `${name} ${count}`);
  return sections.length > 2
    ? `${sections.slice(0, 2).join(' · ')} · +${sections.length - 2} more`
    : sections.join(' · ');
}

/** A parsed sync report, or `undefined` for any other shape. */
export function asSyncState(parsed: unknown): SyncState | undefined {
  return typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as { schemaVersion?: unknown }).schemaVersion === 3
    ? (parsed as SyncState)
    : undefined;
}
