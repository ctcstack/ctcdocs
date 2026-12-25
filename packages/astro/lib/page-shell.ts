/**
 * The page shells of a store project (ADR-053): pages the build makes with
 * Starlight's frame and the platform's components, one for each frame a
 * document's page has, in which the site Worker places each document's
 * parts and the facts the map holds of it.
 *
 * The shell holds two kinds of slot, neither of which any other markup of
 * the build writes:
 *
 * - a marker, an HTML comment, where markup goes: the document's parts, its
 *   folder trail, and the navigation and the previous and next links drawn
 *   for its reader;
 * - a value, a bare token, where text goes, in an element or an attribute:
 *   its title, its address and when it was edited. The Worker writes the
 *   text escaped, which is safe in either place.
 *
 * The Worker splits the shell at its slots and joins the pieces with what
 * each takes, so it parses no HTML. Shared by the components and the build
 * step that place the slots and the Worker that fills them. Web-standard
 * only.
 */

import { PLATFORM_ROUTE_HREFS } from '@ctcstack/ctcdocs-core/project-layout';

/** Where the build writes the shells; no document's address has `_`. */
export const PAGE_SHELL_PATH = '/_shell/';

/**
 * The shells, one for each frame a page has: a Google Doc's, a
 * spreadsheet's, a PDF's the site serves and one too large to serve, a
 * video's, an audio file's and a Google Vids video's, which has no player;
 * and a folder's page, which lists what the folder holds.
 */
export const PAGE_SHELL_KINDS = [
  'document',
  'sheet',
  'pdf',
  'pdf-large',
  'video',
  'audio',
  'vids',
  'folder',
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
  /** The mark of a status its reader should know of (ADR-061), if any. */
  'mark',
  /** Its body; a folder's page, the rows of its listing. */
  'main',
  /** Its contents list, in the wide and the narrow layout alike. */
  'contents',
  /**
   * The folders and documents its reader may read, after the groups of the
   * pages the project writes.
   */
  'navigation',
  /** The links to the documents before and after it, in that order. */
  'previous',
  'next',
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
  /**
   * What names the navigation its reader has, so a browser restores the
   * groups a reader opened only in the same tree.
   */
  'navigation-hash',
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
  'navigation-hash',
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
  // A folder's page has no source, date or Markdown of its own.
  folder: ['title', 'permanent-link', 'navigation-hash'],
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

/**
 * The navigation's pieces as the build drew them, which the site Worker
 * fills for each reader: Starlight's own markup, cut from a sample tree the
 * shell is built with, so the two modes draw one sidebar. Each template
 * holds the tokens `NAVIGATION_TEMPLATE_TOKENS` names for it, and no others.
 */
export interface ShellNavigation {
  /**
   * A folder's group: `open`, `label` and `index`, then `entries`, where
   * its folders and documents go.
   */
  readonly group: string;
  /** A document's link: `href`, `attributes`, `label` and `badge`. */
  readonly link: string;
  /** A format's mark on a link: `format` and `text`. */
  readonly badge: string;
  /** The previous and the next link: `href` and `label`. */
  readonly previous: string;
  readonly next: string;
  /**
   * The index the first group the Worker draws takes: one after the groups
   * of the pages the project writes, which keep theirs.
   */
  readonly firstGroup: number;
  /**
   * The links to the pages the project writes, in the sidebar's order,
   * which come before the documents in the previous and next links.
   */
  readonly links: readonly { readonly href: string; readonly title: string }[];
}

/**
 * A folder's listing as the build drew it, which the site Worker fills
 * with the folders and documents a reader may read: the platform's own
 * markup, cut from sample rows the folder's shell is built with, so the two
 * modes draw one listing. Each template holds the tokens
 * `LISTING_TEMPLATE_TOKENS` names for it, and no others.
 */
export interface ShellListing {
  /** A folder's row: `href`, `label` and `count`, how much it holds. */
  readonly folder: string;
  /**
   * A document's row: `href`, `icon`, `label`, `modified` and `date`, when
   * it was edited, and `description`.
   */
  readonly document: string;
  /** A Google Doc's glyph, which has no token. */
  readonly page: string;
  /** Another format's glyph: `format`. */
  readonly format: string;
  /** A document's description under its row: `text`. */
  readonly description: string;
}

/**
 * The pages of a store project the site Worker draws without a document
 * (ADR-053): the home page and the full index (ADR-017), which the build
 * makes with the platform's own components over a sample corpus and the
 * Worker draws for each reader; and the report pages, content health and
 * the access review, whose bodies the publisher draws into the bucket and
 * the Worker places for the admins. They are not a document's shell: their
 * head is the page's own, so no component draws a document's slots in them.
 */
export const SITE_SHELL_KINDS = [
  'home',
  'documents',
  'content-health',
  'access-review',
] as const;

export type SiteShellKind = (typeof SITE_SHELL_KINDS)[number];

/** Whether `kind` is a site shell's rather than a document's. */
export function isSiteShellKind(
  kind: PageShellKind | SiteShellKind,
): kind is SiteShellKind {
  return (SITE_SHELL_KINDS as readonly string[]).includes(kind);
}

/** The report pages' shells, each filled with the body the publisher drew. */
export const REPORT_SHELL_KINDS = ['content-health', 'access-review'] as const;

export type ReportShellKind = (typeof REPORT_SHELL_KINDS)[number];

/**
 * The site shells a build may leave out: the access review, which a
 * project without access rules does not have (ADR-045).
 */
export const OPTIONAL_SITE_SHELL_KINDS: ReadonlySet<SiteShellKind> = new Set([
  'access-review',
]);

/** Where the build writes the site shell of `kind`. */
export function siteShellPath(kind: SiteShellKind): string {
  return `${PAGE_SHELL_PATH}${kind}/`;
}

/** Where the site Worker serves the page of each site shell. */
export const SITE_SHELL_ADDRESSES: Readonly<Record<SiteShellKind, string>> = {
  home: '/',
  documents: PLATFORM_ROUTE_HREFS.fullIndex,
  'content-health': PLATFORM_ROUTE_HREFS.contentHealth,
  'access-review': PLATFORM_ROUTE_HREFS.accessReview,
};

/** The kind of site shell the page being built is, if it is one. */
function siteShellKind(url: URL): SiteShellKind | undefined {
  return SITE_SHELL_KINDS.find((kind) => url.pathname === siteShellPath(kind));
}

/**
 * The address of the page the site shell being built is drawn into, which
 * names the page in its head and its links, or `undefined` for any other
 * page.
 */
export function siteShellAddress(url: URL): string | undefined {
  const kind = siteShellKind(url);
  return kind === undefined ? undefined : SITE_SHELL_ADDRESSES[kind];
}

/** The slots that take markup in a site shell. */
export const SITE_SHELL_MARKERS = [
  /** The home page's count of documents and when the latest was edited. */
  'stat',
  /** Its link to the page a newcomer starts with. */
  'start',
  /** Its folders' cards. */
  'categories',
  /** The documents edited last. */
  'recent',
  /** The full index, or the link to it. */
  'index',
  /** The address of a document's Markdown version, as an example. */
  'example',
  /** The full index's page: its index; a report page: its body. */
  'main',
  /** The full index's and a report page's: the reader's navigation. */
  'navigation',
] as const;

export type SiteShellMarker = (typeof SITE_SHELL_MARKERS)[number];

/** The markers each site shell holds. */
export const SITE_SHELL_KIND_MARKERS: Readonly<
  Record<SiteShellKind, readonly SiteShellMarker[]>
> = {
  home: ['stat', 'start', 'categories', 'recent', 'index', 'example'],
  documents: ['main', 'navigation'],
  'content-health': ['main', 'navigation'],
  'access-review': ['main', 'navigation'],
};

/** The values each site shell holds. */
export const SITE_SHELL_KIND_VALUES: Readonly<
  Record<SiteShellKind, readonly PageShellValue[]>
> = {
  home: [],
  documents: ['navigation-hash'],
  'content-health': ['navigation-hash'],
  'access-review': ['navigation-hash'],
};

/** The marker of a site shell's `slot`, written as a page shell's is. */
export function siteShellMarker(slot: SiteShellMarker): string {
  return `<!--ctcdocs-slot:${slot}-->`;
}

/**
 * A document's glyph, as one list draws it: its stylesheet's scope is the
 * list's, so each list has its own pair.
 */
export interface ShellIcons {
  /** A Google Doc's glyph, which has no token. */
  readonly page: string;
  /** Another format's glyph: `format`. */
  readonly format: string;
}

/**
 * The full index as the build drew it (components/CorpusIndex.astro),
 * which the site Worker fills with the documents a reader may read.
 */
export interface ShellCorpus {
  /** The index: `entries`, where its folders go. */
  readonly section: string;
  /** A folder's group: `id`, its heading's anchor, `label` and `entries`. */
  readonly group: string;
  /**
   * A document's row: `href`, `icon`, `label`, `qualifier`, its folders
   * below the group's, `modified` and `date`, when it was edited, and what
   * the index is filtered by: `subfolder`, the first of those folders,
   * `type`, `status` and `owner`, each empty where it has none, and `mark`,
   * its status where a reader should know of it.
   */
  readonly entry: string;
  /** A row's folders below its group's: `text`. */
  readonly qualifier: string;
  readonly icons: ShellIcons;
  /** The index of a reader who may read nothing, which has no token. */
  readonly empty: string;
}

/**
 * The home page's lists as the build drew them (components/home), which
 * the site Worker fills with what a reader may read.
 */
export interface ShellHome {
  /** The hero's count: `count`, then `text`, the rest of its sentence. */
  readonly stat: string;
  /** The link to the start page, when the project names one: `href`, `label`. */
  readonly start?: string;
  /** The folders' cards: `entries`. */
  readonly categories: string;
  /**
   * A folder's card: `href`, `count` and `foot`, its sentences, `modified`
   * and `date`, `label`, and `body`, its description or its preview.
   */
  readonly card: string;
  /** A card's description: `text`. */
  readonly description: string;
  /** A card's preview of its first documents: `entries`. */
  readonly preview: string;
  /** A document of the preview: `icon` and `label`. */
  readonly previewItem: string;
  readonly previewIcons: ShellIcons;
  /** The documents edited last: `entries`. */
  readonly recent: string;
  /**
   * One of them: `href`, `icon`, `label`, `folder`, its group's name, and
   * `modified` and `date`.
   */
  readonly recentItem: string;
  readonly recentIcons: ShellIcons;
  /**
   * The full index, when the home page carries it, or the link to its
   * page: `text`, the link's words.
   */
  readonly index: { readonly corpus: ShellCorpus } | { readonly link: string };
  /** A document's Markdown address as an example: `href` and `label`. */
  readonly example: string;
}

/** The tokens the navigation's and the listing's templates hold. */
const NAVIGATION_TOKENS = [
  'open',
  'label',
  'index',
  'entries',
  'href',
  'attributes',
  'badge',
  'format',
  'text',
  'count',
  'icon',
  'modified',
  'date',
  'description',
  'id',
  'qualifier',
  'folder',
  'body',
  'foot',
  'subfolder',
  'type',
  'status',
  'owner',
  'mark',
] as const;

export type NavigationToken = (typeof NAVIGATION_TOKENS)[number];

const TOKEN_START = 'ctcdocs-nav:';

/** The token of `name`, as a navigation or listing template holds it. */
export function navigationToken(name: NavigationToken): string {
  return `${TOKEN_START}${name}`;
}

/**
 * The address the sample tree's links and the sample listing's rows name,
 * which no document has.
 */
export const NAVIGATION_SAMPLE_HREF = '/_shell/ctcdocs-nav-href/';

/**
 * The sample tree a shell's sidebar ends with, which the build cuts into
 * the navigation's templates: a folder's group, holding a document's link
 * and one with a format's mark, as Starlight's sidebar configuration names
 * them.
 */
export function navigationSampleTree() {
  const label = navigationToken('label');
  const sample = { link: NAVIGATION_SAMPLE_HREF, label };
  return {
    sample,
    tree: {
      label,
      collapsed: true,
      items: [
        sample,
        {
          ...sample,
          badge: {
            text: navigationToken('text'),
            class: `kb-format kb-format-${navigationToken('format')}`,
          },
        },
      ],
    },
  };
}

/** A template cut at its tokens: one piece more than tokens. */
export interface NavigationTemplate {
  readonly pieces: readonly string[];
  readonly tokens: readonly NavigationToken[];
}

/*
 * A token can stand right before a letter, as a glyph's does before a
 * label, so it ends where one of the names ends, the longest tried first.
 */
const NAVIGATION_TOKEN = new RegExp(
  `${TOKEN_START}(${[...NAVIGATION_TOKENS]
    .sort((left, right) => right.length - left.length)
    .join('|')})`,
  'gu',
);

/**
 * `text` cut at its tokens, which must be `expected`, each once, but for
 * those `repeated` names, which may stand more than once: an anchor is both
 * an element's ID and what names it. A template that holds another, or
 * lacks one, was not cut from the markup this code knows.
 */
export function navigationTemplate(
  name: string,
  text: string,
  expected: readonly NavigationToken[],
  repeated: readonly NavigationToken[] = [],
): NavigationTemplate {
  const pieces: string[] = [];
  const tokens: NavigationToken[] = [];
  let start = 0;
  for (const match of text.matchAll(NAVIGATION_TOKEN)) {
    const token = match[1] as NavigationToken;
    if (
      !expected.includes(token) ||
      (tokens.includes(token) && !repeated.includes(token))
    ) {
      throw new Error(
        `The navigation's ${name} template has an unexpected token: ${match[1]}.`,
      );
    }
    tokens.push(token);
    pieces.push(text.slice(start, match.index));
    start = match.index + match[0].length;
  }
  pieces.push(text.slice(start));
  if (pieces.some((piece) => piece.includes(TOKEN_START))) {
    throw new Error(
      `The navigation's ${name} template has a token this code does not know.`,
    );
  }
  const missing = expected.find((token) => !tokens.includes(token));
  if (missing !== undefined) {
    throw new Error(
      `The navigation's ${name} template has no token for ${missing}.`,
    );
  }
  return { pieces, tokens };
}

/** The tokens each of the navigation's templates holds. */
export const NAVIGATION_TEMPLATE_TOKENS = {
  group: ['open', 'label', 'index', 'entries'],
  link: ['href', 'attributes', 'label', 'badge'],
  badge: ['format', 'text'],
  previous: ['href', 'label'],
  next: ['href', 'label'],
} as const satisfies Record<string, readonly NavigationToken[]>;

/** The tokens each of the listing's templates holds. */
export const LISTING_TEMPLATE_TOKENS = {
  folder: ['href', 'label', 'count'],
  document: ['href', 'icon', 'label', 'modified', 'date', 'description'],
  page: [],
  format: ['format'],
  description: ['text'],
} as const satisfies Record<keyof ShellListing, readonly NavigationToken[]>;

/** The tokens each of the full index's templates holds. */
export const CORPUS_TEMPLATE_TOKENS = {
  section: ['entries'],
  group: ['id', 'label', 'entries'],
  entry: [
    'subfolder',
    'type',
    'status',
    'owner',
    'href',
    'icon',
    'label',
    'mark',
    'qualifier',
    'modified',
    'date',
  ],
  qualifier: ['text'],
  empty: [],
} as const satisfies Record<
  Exclude<keyof ShellCorpus, 'icons'>,
  readonly NavigationToken[]
>;

/** The tokens the full index's templates may hold more than once. */
export const CORPUS_REPEATED_TOKENS: Readonly<
  Partial<
    Record<keyof typeof CORPUS_TEMPLATE_TOKENS, readonly NavigationToken[]>
  >
> = {
  // A folder's group is labelled by its heading, whose ID it names.
  group: ['id'],
};

/** The tokens a list's glyphs hold. */
export const ICON_TEMPLATE_TOKENS = {
  page: [],
  format: ['format'],
} as const satisfies Record<keyof ShellIcons, readonly NavigationToken[]>;

/** The tokens each of the home page's templates holds. */
export const HOME_TEMPLATE_TOKENS = {
  stat: ['count', 'text'],
  start: ['href', 'label'],
  categories: ['entries'],
  card: ['href', 'count', 'modified', 'date', 'label', 'body', 'foot'],
  description: ['text'],
  preview: ['entries'],
  previewItem: ['icon', 'label'],
  recent: ['entries'],
  recentItem: ['href', 'icon', 'label', 'folder', 'modified', 'date'],
  link: ['text'],
  example: ['href', 'label'],
} as const satisfies Record<string, readonly NavigationToken[]>;
