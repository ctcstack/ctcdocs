/**
 * A store project's document page (ADR-053): the build's shell with the
 * document's parts, which the publish rendered, and the facts the map holds
 * of it; and a folder's page, the folder's shell with its listing drawn for
 * the reader (`listing.ts`).
 *
 * Neither input is parsed as HTML. The shell is split at the slots the
 * build placed (lib/page-shell.ts), and the parts object at the end tags
 * the renderer writes between its parts, which no part holds. Facts are
 * written escaped, as text, and the parts as they are: the renderer made
 * them inert. Web-standard only.
 */
import type { DocumentLabels } from '@ctcstack/ctcdocs-sync/store';

import {
  editedDateLabel,
  PAGE_SHELL_KIND_VALUES,
  PAGE_SHELL_MARKERS,
  PAGE_SHELL_OPTIONAL_VALUES,
  PAGE_SHELL_VALUES,
  SITE_SHELL_KIND_MARKERS,
  SITE_SHELL_KIND_VALUES,
  SITE_SHELL_MARKERS,
  type PageShellKind,
  type PageShellMarker,
  type PageShellValue,
  type SiteShellKind,
  type SiteShellMarker,
} from '../../lib/page-shell.js';
import { pageStatusMark } from '../../lib/status-mark.js';
import { escaped } from '../../lib/text.js';
import { PERMANENT_LINK_PREFIX } from '../access-map.js';
import type { DrawnNavigation } from './navigation.js';

type Slot =
  | { readonly kind: 'marker'; readonly name: PageShellMarker }
  | { readonly kind: 'value'; readonly name: PageShellValue };

/** The shell, cut at its slots: one piece more than slots. */
export interface PageShell {
  readonly kind: PageShellKind;
  readonly pieces: readonly string[];
  readonly slots: readonly Slot[];
}

const SLOT = /<!--ctcdocs-slot:([a-z-]+)-->|ctcdocs-value:([a-z-]+)/gu;
const MARKERS: ReadonlySet<string> = new Set(PAGE_SHELL_MARKERS);
const VALUES: ReadonlySet<string> = new Set(PAGE_SHELL_VALUES);

/**
 * The shell of `kind` the build wrote, cut at its slots. A slot it does
 * not know, one its kind has no value for, or one missing, means the shell
 * and this Worker are not of one release.
 */
export function pageShell(html: string, kind: PageShellKind): PageShell {
  return {
    kind,
    ...cutShell(
      html,
      kind,
      MARKERS,
      PAGE_SHELL_MARKERS,
      PAGE_SHELL_KIND_VALUES[kind],
      PAGE_SHELL_OPTIONAL_VALUES,
    ),
  };
}

/** A site shell (lib/page-shell.ts), cut at its slots as a page's is. */
export interface SiteShell {
  readonly kind: SiteShellKind;
  readonly pieces: readonly string[];
  readonly slots: readonly SiteSlot[];
}

type SiteSlot =
  | { readonly kind: 'marker'; readonly name: SiteShellMarker }
  | { readonly kind: 'value'; readonly name: PageShellValue };

const SITE_MARKERS: ReadonlySet<string> = new Set(SITE_SHELL_MARKERS);

/** The site shell of `kind` the build wrote, cut at its slots. */
export function siteShell(html: string, kind: SiteShellKind): SiteShell {
  const cut = cutShell(
    html,
    kind,
    SITE_MARKERS,
    SITE_SHELL_KIND_MARKERS[kind],
    SITE_SHELL_KIND_VALUES[kind],
    // A site shell's head is its page's own: every value it holds is filled.
    new Set(),
  );
  const markers: ReadonlySet<string> = new Set(SITE_SHELL_KIND_MARKERS[kind]);
  for (const slot of cut.slots) {
    if (slot.kind === 'marker' && !markers.has(slot.name)) {
      throw new Error(
        `The ${kind} shell has a slot it takes none of: ${slot.name}.`,
      );
    }
  }
  return { kind, ...(cut as { pieces: string[]; slots: SiteSlot[] }) };
}

/** A site shell with each marker's markup and each value's text, escaped. */
export function siteFilled(
  shell: SiteShell,
  markers: Readonly<Partial<Record<SiteShellMarker, string>>>,
  values: Readonly<Partial<Record<PageShellValue, string>>>,
): string {
  let page = shell.pieces[0] ?? '';
  shell.slots.forEach((slot, index) => {
    if (slot.kind === 'marker') {
      page += markers[slot.name] ?? '';
    } else {
      const value = values[slot.name];
      if (value === undefined) {
        throw new Error(`A page has no ${slot.name} for its shell.`);
      }
      page += escaped(value);
    }
    page += shell.pieces[index + 1] ?? '';
  });
  return page;
}

/**
 * `html` cut at its slots: markers among `known`, with every one of
 * `requiredMarkers`, and values among `required` and `optional`, with
 * every one of `required`.
 */
function cutShell(
  html: string,
  kind: string,
  known: ReadonlySet<string>,
  requiredMarkers: readonly string[],
  required: readonly PageShellValue[],
  optional: ReadonlySet<PageShellValue>,
): { pieces: string[]; slots: Slot[] } {
  const values: ReadonlySet<string> = new Set([...required, ...optional]);
  const pieces: string[] = [];
  const slots: Slot[] = [];
  let start = 0;
  for (const match of html.matchAll(SLOT)) {
    const [whole, marker, value] = match;
    if (marker !== undefined) {
      if (!known.has(marker)) {
        throw new Error(`The page shell has an unknown slot: ${marker}.`);
      }
      slots.push({ kind: 'marker', name: marker as PageShellMarker });
    } else {
      if (value === undefined || !VALUES.has(value)) {
        throw new Error(`The page shell has an unknown value: ${value}.`);
      }
      if (!values.has(value)) {
        throw new Error(
          `The ${kind} shell has a value it takes none of: ${value}.`,
        );
      }
      slots.push({ kind: 'value', name: value as PageShellValue });
    }
    pieces.push(html.slice(start, match.index));
    start = match.index + whole.length;
  }
  pieces.push(html.slice(start));
  for (const name of [...requiredMarkers, ...required]) {
    if (!slots.some((slot) => slot.name === name)) {
      throw new Error(`The page shell has no slot for ${name}.`);
    }
  }
  return { pieces, slots };
}

/** A document's parts, as the renderer wrote them. */
export interface DocumentParts {
  readonly main: string;
  readonly contents: string;
  readonly head: string;
}

const PARTS_START = '<template data-part="main">';
const CONTENTS_START = '</template>\n<template data-part="contents">';
const HEAD_START = '</template>\n<template data-part="head">';
const PARTS_END = '</template>\n';
const TEMPLATE_END = /<\/template/giu;

/**
 * The parts of a stored object, or `undefined` for one not shaped as the
 * renderer writes it. The object holds exactly three end tags of a template,
 * one ending each part, so each part's place is fixed.
 */
export function documentParts(text: string): DocumentParts | undefined {
  if (
    !text.startsWith(PARTS_START) ||
    !text.endsWith(PARTS_END) ||
    [...text.matchAll(TEMPLATE_END)].length !== 3
  ) {
    return undefined;
  }
  const contents = text.indexOf(CONTENTS_START);
  const head = text.indexOf(HEAD_START);
  const end = text.length - PARTS_END.length;
  if (contents < 0 || head < contents || end < head) {
    return undefined;
  }
  return {
    main: text.slice(PARTS_START.length, contents),
    contents: text.slice(contents + CONTENTS_START.length, head),
    head: text.slice(head + HEAD_START.length, end),
  };
}

/** A folder of a page's trail, with its page's address if it has one. */
export interface TrailFolder {
  readonly label: string;
  readonly href?: string;
}

/** What the map holds of a document that its page shows. */
export interface PageFacts {
  /** The shell its page is placed in, the one with its frame. */
  readonly kind: PageShellKind;
  readonly title: string;
  /** When it was last edited in Drive. */
  readonly modified: string;
  readonly address: string;
  readonly shortId: string;
  /** What it says of itself, whose status may ask for a mark (ADR-061). */
  readonly labels?: DocumentLabels;
  /** Its folders, from the top. */
  readonly trail: readonly TrailFolder[];
  /** Where it is in Drive, and the words of the link there. */
  readonly source: string;
  readonly sourceLabel: string;
  /** A PDF's address on the site, unless too large to serve, and its facts. */
  readonly pdfFile?: string;
  readonly pdfFacts?: string;
  /** A recording's player, unless a Google Vids video, and its shape. */
  readonly mediaPlayer?: string;
  readonly mediaShape?: string;
}

/** What the map holds of a folder that its page shows. */
export interface FolderFacts {
  readonly title: string;
  readonly address: string;
  readonly shortId: string;
  /** The folders above it, from the top. */
  readonly trail: readonly TrailFolder[];
}

/**
 * A trail's folders, each a breadcrumb item: a link to its page, or its
 * name alone when it has none.
 */
function trailItems(trail: readonly TrailFolder[]): string {
  return trail
    .map(({ label, href }) =>
      href === undefined
        ? `<li><span>${escaped(label)}</span></li>`
        : `<li><a href="${escaped(href)}">${escaped(label)}</a></li>`,
    )
    .join('');
}

/** Where a reader reports a problem with the page at `address`. */
const feedbackPage = (address: string, productionOrigin: string) =>
  encodeURIComponent(new URL(`/${address}/`, productionOrigin).href);

/**
 * The document's page: the shell of its kind with every slot filled, the
 * navigation drawn for its reader among them (`navigation.ts`). The
 * production site's origin names the page where a reader reports a
 * problem, as the build names every page it makes.
 */
export function documentPage(
  shell: PageShell,
  parts: DocumentParts,
  facts: PageFacts,
  navigation: DrawnNavigation,
  productionOrigin: string,
): string {
  if (shell.kind !== facts.kind) {
    throw new Error(`A ${facts.kind} page was given the ${shell.kind} shell.`);
  }
  return filled(
    shell,
    {
      head: parts.head,
      trail: trailItems(facts.trail),
      mark: pageStatusMark(facts.labels),
      main: parts.main,
      contents: parts.contents,
      navigation: navigation.tree,
      previous: navigation.previous,
      next: navigation.next,
    },
    {
      title: facts.title,
      modified: facts.modified,
      'modified-label': editedDateLabel(facts.modified),
      markdown: `/${facts.address}/index.md`,
      'permanent-link': `${PERMANENT_LINK_PREFIX}${facts.shortId}/`,
      'feedback-page': feedbackPage(facts.address, productionOrigin),
      source: facts.source,
      'source-label': facts.sourceLabel,
      'pdf-file': facts.pdfFile,
      'pdf-facts': facts.pdfFacts,
      'media-player': facts.mediaPlayer,
      'media-shape': facts.mediaShape,
      'navigation-hash': navigation.hash,
    },
  );
}

/**
 * A folder's page: the folder's shell with its listing drawn for the
 * reader, its head line, its trail and the reader's navigation. It has no
 * contents list, as a Git project's folder page has none.
 */
export function folderPage(
  shell: PageShell,
  facts: FolderFacts,
  listing: string,
  navigation: DrawnNavigation,
  productionOrigin: string,
): string {
  if (shell.kind !== 'folder') {
    throw new Error(`A folder's page was given the ${shell.kind} shell.`);
  }
  return filled(
    shell,
    {
      head: `<meta property="og:title" content="${escaped(facts.title)}">`,
      trail: trailItems(facts.trail),
      mark: '',
      main: listing,
      contents: '',
      navigation: navigation.tree,
      previous: navigation.previous,
      next: navigation.next,
    },
    {
      title: facts.title,
      'permanent-link': `${PERMANENT_LINK_PREFIX}${facts.shortId}/`,
      'feedback-page': feedbackPage(facts.address, productionOrigin),
      'navigation-hash': navigation.hash,
    },
  );
}

/**
 * `shell` with each marker's markup and each value's text, escaped. The
 * shell holds only the values its kind has (`pageShell`), so one it holds
 * that the page has no text for is a mistake here.
 */
function filled(
  shell: PageShell,
  markers: Readonly<Record<PageShellMarker, string>>,
  values: Readonly<Partial<Record<PageShellValue, string | undefined>>>,
): string {
  let page = shell.pieces[0] ?? '';
  shell.slots.forEach((slot, index) => {
    if (slot.kind === 'marker') {
      page += markers[slot.name];
    } else {
      const value = values[slot.name];
      if (value === undefined) {
        // The view gives each kind the facts its shell holds.
        throw new Error(`A page has no ${slot.name} for its shell.`);
      }
      page += escaped(value);
    }
    page += shell.pieces[index + 1] ?? '';
  });
  return page;
}
