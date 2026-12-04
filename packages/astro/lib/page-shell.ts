/**
 * The page shell of a store project (ADR-053): one page the build makes
 * with Starlight's frame and the platform's components, in which the site
 * Worker places each document's parts and the facts the map holds of it.
 *
 * The shell holds two kinds of slot, neither of which any other markup of
 * the build writes:
 *
 * - a marker, an HTML comment, where markup goes: the document's parts and
 *   its folder trail;
 * - a value, a bare token, where text goes, in an element or an attribute:
 *   its title, its address and when it was edited. The Worker writes the
 *   text escaped, which is safe in either place.
 *
 * The Worker splits the shell at its slots and joins the pieces with what
 * each takes, so it parses no HTML. Shared by the components and the build
 * step that place the slots and the Worker that fills them. Web-standard
 * only.
 */

/** Where the build writes the shell; no document's address has `_`. */
export const PAGE_SHELL_PATH = '/_shell/';

/** The slots that take markup. */
export const PAGE_SHELL_MARKERS = [
  /** The document's head lines: its title and description. */
  'head',
  /** Its folders, each a breadcrumb item. */
  'trail',
  /** Its body. */
  'main',
  /** Its contents list, in the wide and the narrow layout alike. */
  'contents',
] as const;

/** The slots that take text. */
export const PAGE_SHELL_VALUES = [
  /** Its title. */
  'title',
  /** When it was last edited in Drive, as an ISO date and time. */
  'modified',
  /** The same, as the page shows it. */
  'modified-label',
  /** The address of its Markdown projection. */
  'markdown',
  /** Its permanent link. */
  'permanent-link',
  /**
   * Its address on the production site, encoded for a query, as the link
   * to report a problem names it; only a project with that link has it.
   */
  'feedback-page',
] as const;

/** The values a project's shell may leave out. */
export const PAGE_SHELL_OPTIONAL_VALUES: ReadonlySet<PageShellValue> = new Set([
  'feedback-page',
]);

export type PageShellMarker = (typeof PAGE_SHELL_MARKERS)[number];
export type PageShellValue = (typeof PAGE_SHELL_VALUES)[number];

/** The marker of `slot`, as the shell holds it. */
export function pageShellMarker(slot: PageShellMarker): string {
  return `<!--ctcdocs-slot:${slot}-->`;
}

/** The token of `slot`, as the shell holds it. */
export function pageShellValue(slot: PageShellValue): string {
  return `ctcdocs-value:${slot}`;
}

/**
 * When a document was edited, as its header shows it: the day in UTC, the
 * same in the build and in the Worker.
 */
export function editedDateLabel(value: string): string {
  return new Date(value).toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  });
}

/** Whether the page being built is the shell. */
export function isPageShell(url: URL): boolean {
  return url.pathname === PAGE_SHELL_PATH;
}
