/**
 * The page shells of a store project (ADR-053): pages the build makes with
 * Starlight's frame and the platform's components, one for each frame a
 * document's page has, in which the site Worker places each document's
 * parts and the facts the map holds of it.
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

/** Where the build writes the shells; no document's address has `_`. */
export const PAGE_SHELL_PATH = '/_shell/';

/**
 * The shells, one for each frame a page has: a Google Doc's, a
 * spreadsheet's, a PDF's the site serves and one too large to serve, a
 * video's, an audio file's and a Google Vids video's, which has no player.
 */
export const PAGE_SHELL_KINDS = [
  'document',
  'sheet',
  'pdf',
  'pdf-large',
  'video',
  'audio',
  'vids',
] as const;

export type PageShellKind = (typeof PAGE_SHELL_KINDS)[number];

/** Where the build writes the shell of `kind`. */
export function pageShellPath(kind: PageShellKind): string {
  return kind === 'document' ? PAGE_SHELL_PATH : `${PAGE_SHELL_PATH}${kind}/`;
}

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
  /** Where it is in Drive, and the words of the link there. */
  'source',
  'source-label',
  /** A PDF's address on the site, and its length and size. */
  'pdf-file',
  'pdf-facts',
  /** Where Drive's player plays a recording, and a video's shape. */
  'media-player',
  'media-shape',
] as const;

/** The values a project's shell may leave out. */
export const PAGE_SHELL_OPTIONAL_VALUES: ReadonlySet<PageShellValue> = new Set([
  'feedback-page',
]);

/** The values every shell holds, apart from the optional ones. */
const COMMON_VALUES = [
  'title',
  'modified',
  'modified-label',
  'markdown',
  'permanent-link',
  'source',
  'source-label',
] as const satisfies readonly PageShellValue[];

/** The values each kind of shell holds, apart from the optional ones. */
export const PAGE_SHELL_KIND_VALUES: Readonly<
  Record<PageShellKind, readonly PageShellValue[]>
> = {
  document: COMMON_VALUES,
  sheet: COMMON_VALUES,
  pdf: [...COMMON_VALUES, 'pdf-file', 'pdf-facts'],
  'pdf-large': [...COMMON_VALUES, 'pdf-facts'],
  video: [...COMMON_VALUES, 'media-player', 'media-shape'],
  audio: [...COMMON_VALUES, 'media-player'],
  vids: COMMON_VALUES,
};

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

/** The kind of shell the page being built is, if it is one. */
export function pageShellKind(url: URL): PageShellKind | undefined {
  return PAGE_SHELL_KINDS.find((kind) => url.pathname === pageShellPath(kind));
}

/** Whether the page being built is a shell. */
export function isPageShell(url: URL): boolean {
  return pageShellKind(url) !== undefined;
}
