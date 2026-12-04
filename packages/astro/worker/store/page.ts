/**
 * A store project's document page (ADR-053): the build's shell with the
 * document's parts, which the publish rendered, and the facts the map holds
 * of it.
 *
 * Neither input is parsed as HTML. The shell is split at the slots the
 * build placed (lib/page-shell.ts), and the parts object at the end tags
 * the renderer writes between its parts, which no part holds. Facts are
 * written escaped, as text, and the parts as they are: the renderer made
 * them inert. Web-standard only.
 */
import {
  editedDateLabel,
  PAGE_SHELL_MARKERS,
  PAGE_SHELL_OPTIONAL_VALUES,
  PAGE_SHELL_VALUES,
  type PageShellMarker,
  type PageShellValue,
} from '../../lib/page-shell.js';
import { PERMANENT_LINK_PREFIX } from '../access-map.js';

type Slot =
  | { readonly kind: 'marker'; readonly name: PageShellMarker }
  | { readonly kind: 'value'; readonly name: PageShellValue };

/** The shell, cut at its slots: one piece more than slots. */
export interface PageShell {
  readonly pieces: readonly string[];
  readonly slots: readonly Slot[];
}

const SLOT = /<!--ctcdocs-slot:([a-z-]+)-->|ctcdocs-value:([a-z-]+)/gu;
const MARKERS: ReadonlySet<string> = new Set(PAGE_SHELL_MARKERS);
const VALUES: ReadonlySet<string> = new Set(PAGE_SHELL_VALUES);

/**
 * The shell the build wrote, cut at its slots. A slot it does not know, or
 * one missing, means the shell and this Worker are not of one release.
 */
export function pageShell(html: string): PageShell {
  const pieces: string[] = [];
  const slots: Slot[] = [];
  let start = 0;
  for (const match of html.matchAll(SLOT)) {
    const [whole, marker, value] = match;
    if (marker !== undefined) {
      if (!MARKERS.has(marker)) {
        throw new Error(`The page shell has an unknown slot: ${marker}.`);
      }
      slots.push({ kind: 'marker', name: marker as PageShellMarker });
    } else {
      if (value === undefined || !VALUES.has(value)) {
        throw new Error(`The page shell has an unknown value: ${value}.`);
      }
      slots.push({ kind: 'value', name: value as PageShellValue });
    }
    pieces.push(html.slice(start, match.index));
    start = match.index + whole.length;
  }
  pieces.push(html.slice(start));
  const required = [
    ...PAGE_SHELL_MARKERS,
    ...PAGE_SHELL_VALUES.filter(
      (name) => !PAGE_SHELL_OPTIONAL_VALUES.has(name),
    ),
  ];
  for (const name of required) {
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

/** What the map holds of a document that its page shows. */
export interface PageFacts {
  readonly title: string;
  /** When it was last edited in Drive. */
  readonly modified: string;
  readonly address: string;
  readonly shortId: string;
  /** The labels of its folders, from the top. */
  readonly trail: readonly string[];
}

/** `text`, safe in an element and in a quoted attribute alike. */
function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * The document's page: the shell with every slot filled. The production
 * site's origin names the page where a reader reports a problem, as the
 * build names every page it makes.
 */
export function documentPage(
  shell: PageShell,
  parts: DocumentParts,
  facts: PageFacts,
  productionOrigin: string,
): string {
  const markers: Record<PageShellMarker, string> = {
    head: parts.head,
    // No folder has a page to lead to yet, so each is named alone.
    trail: facts.trail
      .map((label) => `<li><span>${escaped(label)}</span></li>`)
      .join(''),
    main: parts.main,
    contents: parts.contents,
  };
  const values: Record<PageShellValue, string> = {
    title: facts.title,
    modified: facts.modified,
    'modified-label': editedDateLabel(facts.modified),
    markdown: `/${facts.address}/index.md`,
    'permanent-link': `${PERMANENT_LINK_PREFIX}${facts.shortId}/`,
    'feedback-page': encodeURIComponent(
      new URL(`/${facts.address}/`, productionOrigin).href,
    ),
  };
  let page = shell.pieces[0] ?? '';
  shell.slots.forEach((slot, index) => {
    page +=
      slot.kind === 'marker' ? markers[slot.name] : escaped(values[slot.name]);
    page += shell.pieces[index + 1] ?? '';
  });
  return page;
}
