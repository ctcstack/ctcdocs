import { PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';
import { createHash } from 'node:crypto';

import { createDocument } from '@mixmark-io/domino';
import * as cheerio from 'cheerio';
import { type AnyNode, Element, hasChildren } from 'domhandler';
import TurndownService from 'turndown';

import type { ExtractedZipEntry } from '../archive/safe-zip.js';
import { cropPng, type CropFrame } from '../assets/crop-png.js';
import {
  UnsafeAssetError,
  validateImageAsset,
} from '../assets/validate-asset.js';
import { normalizeMarkdown } from '../markdown/normalize-markdown.js';
import { isAllowedLinkUrl, resolveArchiveAssetPath } from './url-policy.js';

const HTML_ALLOWED_ELEMENTS = new Set([
  'a',
  'blockquote',
  'br',
  'code',
  'del',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
]);
const HTML_REMOVE_WITH_CONTENT = new Set([
  'embed',
  'form',
  'iframe',
  'object',
  'script',
  'style',
  // Inert: a browser never shows it, so there is nothing to publish.
  'template',
]);

interface ConvertedArchiveAsset {
  bytes: Uint8Array;
  hash: string;
  markdownPath: string;
  mimeType: string;
  repositoryPath: string;
}

export interface HtmlArchiveConversion {
  assets: ConvertedArchiveAsset[];
  body: string;
  description?: string;
  hasComplexTables: boolean;
  sanitizedHtml: string;
  /** Images published with an empty alt, having no alt text in the source. */
  undescribedImages: number;
  /**
   * Images cropped in Google Docs: published cropped, or as they are where the
   * crop cannot be applied (ADR-031).
   */
  croppedImages: number;
  warnings: string[];
  removedTitleHeading: boolean;
}

export interface HtmlArchiveConversionOptions {
  documentId: string;
  documentTitle: string;
  /**
   * What the body names an image by, from its SHA-256 and extension. By
   * default its path beside the generated page; the publisher names it by
   * its key in the store (ADR-053).
   */
  assetReference?: (asset: {
    hash: string;
    extension: string;
    fileName: string;
  }) => string;
}

export class HtmlArchiveConversionError extends Error {
  override readonly name = 'HtmlArchiveConversionError';
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function selectHtmlEntry(
  entries: readonly ExtractedZipEntry[],
): ExtractedZipEntry {
  const htmlEntries = entries.filter((entry) => /\.html?$/iu.test(entry.path));
  if (htmlEntries.length !== 1) {
    throw new HtmlArchiveConversionError(
      'HTML ZIP must contain exactly one HTML document.',
    );
  }
  const htmlEntry = htmlEntries[0];
  if (!htmlEntry) {
    throw new HtmlArchiveConversionError('HTML ZIP document is unavailable.');
  }
  return htmlEntry;
}

interface DomElementLike {
  getAttribute(name: string): string | null;
  tagName: string;
  textContent: string | null;
  innerHTML: string;
}

interface DomRowLike {
  children: ArrayLike<DomElementLike>;
}

interface DomTableLike {
  outerHTML: string;
  querySelector(selector: string): unknown;
  querySelectorAll(selector: string): ArrayLike<DomRowLike>;
}

function isComplexDomTable(node: DomTableLike): boolean {
  if (node.querySelector('table table, img, ol, pre, ul')) {
    return true;
  }
  const rows = Array.from(node.querySelectorAll('tr'));
  const columnCounts = new Set<number>();
  for (const row of rows) {
    const cells = Array.from(row.children).filter((child) =>
      ['TD', 'TH'].includes(child.tagName),
    );
    columnCounts.add(cells.length);
    for (const cell of cells) {
      const colspan = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
      const rowspan = Number.parseInt(cell.getAttribute('rowspan') ?? '1', 10);
      if (colspan > 1 || rowspan > 1) {
        return true;
      }
    }
  }
  return rows.length === 0 || columnCounts.size > 1;
}

function isComplexCheerioTable(
  $: ReturnType<typeof cheerio.load>,
  table: Element,
): boolean {
  if ($(table).find('table, img, ol, pre, ul').length > 0) {
    return true;
  }
  const columnCounts = new Set<number>();
  let rowCount = 0;
  let complex = false;
  $(table)
    .find('tr')
    .each((_, row) => {
      if (!(row instanceof Element)) {
        complex = true;
        return;
      }
      rowCount += 1;
      const cells = $(row)
        .children('td, th')
        .toArray()
        .filter((cell): cell is Element => cell instanceof Element);
      columnCounts.add(cells.length);
      if (
        cells.some((cell) => {
          const colspan = Number.parseInt(cell.attribs.colspan ?? '1', 10);
          const rowspan = Number.parseInt(cell.attribs.rowspan ?? '1', 10);
          return colspan > 1 || rowspan > 1;
        })
      ) {
        complex = true;
      }
    });
  return complex || rowCount === 0 || columnCounts.size > 1;
}

/**
 * A cell as one line of Markdown: its marks, links and code as the rest of
 * the page writes them, and its paragraphs and line breaks, which the
 * conversion writes as a blank line and as two spaces before a newline, as
 * `<br>`, the one break a table cell can hold. A pipe is escaped, in code
 * too, so the row keeps its cells.
 */
function tableCellMarkdown(
  cell: DomElementLike,
  convert: (html: string) => string,
): string {
  return convert(cell.innerHTML)
    .split(/\n[^\S\n]*\n| {2}\n/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('<br>')
    .replaceAll('|', '\\|');
}

function simpleTableMarkdown(
  node: DomTableLike,
  convert: (html: string) => string,
): string {
  const rows = Array.from(node.querySelectorAll('tr')).map((row) =>
    Array.from(row.children)
      .filter((child) => ['TD', 'TH'].includes(child.tagName))
      .map((cell) => tableCellMarkdown(cell, convert)),
  );
  const firstRow = rows[0] ?? [];
  return [
    '',
    `| ${firstRow.join(' | ')} |`,
    `| ${firstRow.map(() => '---').join(' | ')} |`,
    ...rows.slice(1).map((row) => `| ${row.join(' | ')} |`),
    '',
  ].join('\n');
}

interface DomNodeLike {
  nodeName: string;
  textContent: string | null;
  previousSibling: DomNodeLike | null;
  nextSibling: DomNodeLike | null;
}

const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;
/** The character each mark's Markdown delimiters are made of. */
const DELIMITER_CHARACTERS: Readonly<Record<string, string>> = {
  B: '*',
  DEL: '~',
  EM: '*',
  I: '*',
  STRONG: '*',
};

/**
 * The character Markdown sees beside a mark, approximately: the edge of the
 * text next to it, a space when the mark's own text ends in one (the
 * conversion moves that space outside the delimiters), the delimiter of a
 * mark next to it, the punctuation another element's Markdown opens or
 * closes with, or none at the edge of a block.
 */
function besideMark(
  node: DomNodeLike,
  side: 'before' | 'after',
): string | undefined {
  const own = node.textContent ?? '';
  if (WHITESPACE.test((side === 'before' ? own.at(0) : own.at(-1)) ?? '')) {
    return ' ';
  }
  const sibling = side === 'before' ? node.previousSibling : node.nextSibling;
  if (!sibling) {
    return undefined;
  }
  if (sibling.nodeName === '#text' || sibling.nodeName === 'SPAN') {
    const text = sibling.textContent ?? '';
    return side === 'before' ? text.at(-1) : text.at(0);
  }
  if (sibling.nodeName === 'BR') {
    return '\n';
  }
  return DELIMITER_CHARACTERS[sibling.nodeName] ?? '.';
}

/**
 * A mark written with its delimiters where Markdown reads them as one, and
 * as its HTML element where it would not: punctuation at the edge of the
 * mark with a letter beyond it, as in `<strong>Note:</strong>text`, would
 * leave the delimiters as literal characters. So would the same delimiter
 * beyond it, the next mark's: `**Note:***text*` runs the asterisks of both
 * together, so the bold is written `<strong>Note:</strong>*text*`.
 */
function markReplacement(delimiter: string, element: string) {
  return (content: string, node: unknown): string => {
    if (content.trim() === '') {
      return content;
    }
    const mark = node as DomNodeLike;
    const own = delimiter.at(0);
    const loose = (character: string | undefined) =>
      character === undefined ||
      WHITESPACE.test(character) ||
      (PUNCTUATION.test(character) && character !== own);
    const first = content.at(0) ?? '';
    const last = content.at(-1) ?? '';
    const opens = !PUNCTUATION.test(first) || loose(besideMark(mark, 'before'));
    const closes = !PUNCTUATION.test(last) || loose(besideMark(mark, 'after'));
    return opens && closes
      ? `${delimiter}${content}${delimiter}`
      : `<${element}>${content}</${element}>`;
  };
}

/**
 * The body's children Turndown writes with a blank line on each side, which
 * a section around them keeps as it is. A list item or a table is written
 * with one line break or none, so a section's edge next to one would add a
 * blank line.
 */
const SECTIONED = new Set([
  'blockquote',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'ol',
  'p',
  'pre',
  'ul',
]);

/** Below this many children, the body is given to Turndown as it is. */
const GROUPED_FROM = 256;

/**
 * The body's HTML for Turndown, with runs of its block children gathered
 * into sections of about the square root of their number. Turndown joins
 * each child's text to all the text before it, and reading the end of that
 * text copies it whole, so a body with many children costs the square of
 * its length. A section is a block that adds the blank lines its first and
 * last blocks would add anyway, and collapses no whitespace they do not, so
 * the text is the same. The sections are written into the HTML, not moved
 * into a tree: moving a node in a parsed tree costs the length of the list
 * it leaves.
 */
function turndownHtml(
  $: ReturnType<typeof cheerio.load>,
  html: string,
): string {
  const children = $('body').get(0)?.children ?? [];
  if (children.length < GROUPED_FROM) {
    return html;
  }
  const size = Math.ceil(Math.sqrt(children.length));
  const pieces: string[] = [];
  let run: string[] = [];
  const close = () => {
    for (let start = 0; start < run.length; start += size) {
      const members = run.slice(start, start + size);
      pieces.push(
        members.length > 1
          ? `<section>${members.join('')}</section>`
          : members.join(''),
      );
    }
    run = [];
  };
  for (const child of children) {
    const piece = $.html(child);
    if (child instanceof Element && SECTIONED.has(child.name)) {
      run.push(piece);
    } else {
      close();
      pieces.push(piece);
    }
  }
  close();
  return pieces.join('').trim();
}

/**
 * Turndown's input, parsed here rather than by Turndown. A Worker's bundler
 * picks Turndown's browser build, which parses a string with `DOMParser`, and
 * `workerd` has none. Turndown in Node parses with domino and wraps the HTML
 * the same way, so either build converts the same tree.
 */
function turndownInput(html: string): TurndownService.Node {
  const root = createDocument(
    `<x-turndown id="turndown-root">${html}</x-turndown>`,
  ).getElementById('turndown-root');
  if (!root) {
    throw new HtmlArchiveConversionError('HTML could not be parsed.');
  }
  // Turndown copies a tree it is given, and keeps the copy, as it keeps the
  // tree it parses from a string: one tree, then, as in Node, not two.
  // domino's own `cloneNode` is read-only, so it is shadowed, not assigned.
  Object.defineProperty(root, 'cloneNode', { value: () => root });
  return root as unknown as TurndownService.Node;
}

/**
 * Every node under the body, in document order, in one walk of its tree.
 *
 * A selector over the body, such as `body *`, hands css-select each child of
 * the body as a context, and its check that no context holds another grows
 * with the square of their number; cheerio's `contents()` over many elements
 * copies the list it builds for each one. A long document has tens of
 * thousands of children in its body, so the converter walks the tree itself.
 */
function bodyNodes($: ReturnType<typeof cheerio.load>): AnyNode[] {
  const nodes: AnyNode[] = [];
  const pending: AnyNode[] = [...($('body').get(0)?.children ?? [])].reverse();
  while (pending.length > 0) {
    const current = pending.pop() as AnyNode;
    nodes.push(current);
    // Into every node that has children: a template's content is a document
    // fragment, not an element, and nothing under the body goes unchecked.
    if (hasChildren(current)) {
      for (let index = current.children.length - 1; index >= 0; index -= 1) {
        pending.push(current.children[index] as AnyNode);
      }
    }
  }
  return nodes;
}

/** The elements under the body in document order, named one of `names` if given. */
function bodyElements(
  $: ReturnType<typeof cheerio.load>,
  ...names: string[]
): Element[] {
  return bodyNodes($).filter(
    (node): node is Element =>
      node instanceof Element &&
      (names.length === 0 || names.includes(node.name)),
  );
}

/**
 * A CommonMark autolink, by its definition: an absolute URI or an email
 * address in angle brackets. Backslash escapes do not apply inside one.
 */
const AUTOLINK =
  /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>\p{Cc}]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/gu;

/**
 * Turndown escapes Markdown's punctuation in text but not HTML's, so a
 * document whose prose reads `<script>` would publish it as live HTML.
 * Every `<` and `&` in text is escaped too, except in an autolink to an
 * address the link policy allows, which keeps its text whole: escapes do
 * not apply inside one, so Turndown's would break the address.
 * Normalization then reserializes the Markdown, which keeps an escape only
 * where the character needs one.
 */
function escapeText(
  text: string,
  escapeMarkdown: (text: string) => string,
): string {
  const escape = (segment: string) =>
    escapeMarkdown(segment).replace(/[<&]/gu, '\\$&');
  let escaped = '';
  let last = 0;
  for (const match of text.matchAll(AUTOLINK)) {
    const address = match[0].slice(1, -1);
    if (address.includes(':') && !isAllowedLinkUrl(address)) {
      continue;
    }
    escaped += escape(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return escaped + escape(text.slice(last));
}

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    headingStyle: 'atx',
    strongDelimiter: '**',
  });
  const escapeMarkdown = service.escape.bind(service);
  service.escape = (text: string) => escapeText(text, escapeMarkdown);
  service.addRule('strong', {
    filter: ['strong', 'b'],
    replacement: markReplacement('**', 'strong'),
  });
  service.addRule('emphasis', {
    filter: ['em', 'i'],
    replacement: markReplacement('*', 'em'),
  });
  service.addRule('strikethrough', {
    filter: 'del',
    replacement: markReplacement('~~', 'del'),
  });
  service.addRule('tables', {
    filter: 'table',
    replacement: (_content, node) => {
      const table = node as unknown as DomTableLike;
      return isComplexDomTable(table)
        ? `\n\n${table.outerHTML}\n\n`
        : simpleTableMarkdown(table, (html) =>
            service.turndown(turndownInput(html)),
          );
    },
  });
  return service;
}

function allowedAttributes(elementName: string): ReadonlySet<string> {
  if (elementName === 'a') {
    return new Set(['href', 'title']);
  }
  if (elementName === 'img') {
    return new Set(['alt', 'src', 'title']);
  }
  if (elementName === 'td' || elementName === 'th') {
    return new Set(['colspan', 'rowspan']);
  }
  return new Set();
}

/** The declarations of an inline style, by property name. */
function styleDeclarations(style: string | undefined): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const declaration of (style ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon > 0) {
      declarations.set(
        declaration.slice(0, colon).trim().toLocaleLowerCase('en'),
        declaration.slice(colon + 1).trim(),
      );
    }
  }
  return declarations;
}

function pixels(value: string | undefined): number | undefined {
  if (!value?.endsWith('px')) {
    return undefined;
  }
  const number = Number(value.slice(0, -2));
  return Number.isFinite(number) ? number : undefined;
}

/** Google writes sizes to a hundredth of a pixel, rounded on both sides. */
const CROP_TOLERANCE_PIXELS = 0.5;

/**
 * The angle of `rotate(<angle>rad)` in a transform, 0 when there is none, and
 * `NaN` when it is written in a unit this does not read.
 */
function rotation(transform: string | undefined): number {
  const start = transform?.indexOf('rotate(') ?? -1;
  if (transform === undefined || start < 0) {
    return 0;
  }
  const end = transform.indexOf(')', start);
  const angle = transform.slice(start + 'rotate('.length, end).trim();
  return angle.endsWith('rad') ? Number(angle.slice(0, -3)) : Number.NaN;
}

/** Inline elements that may stand between an image and the frame around it. */
const INLINE_WRAPPERS: ReadonlySet<string> = new Set([
  'a',
  'code',
  'del',
  'em',
  'span',
  'strong',
  'sub',
  'sup',
]);

/**
 * The span with overflow hidden that frames the image, through any inline
 * element that wraps it, such as a link.
 */
function frameAround(image: Element): Element | undefined {
  for (
    let ancestor = image.parent;
    ancestor instanceof Element &&
    INLINE_WRAPPERS.has(ancestor.name.toLocaleLowerCase('en'));
    ancestor = ancestor.parent
  ) {
    if (
      ancestor.name.toLocaleLowerCase('en') === 'span' &&
      styleDeclarations(ancestor.attribs.style).get('overflow') === 'hidden'
    ) {
      return ancestor;
    }
  }
  return undefined;
}

/**
 * How Google's HTML export crops the image, if it does (ADR-030, ADR-031).
 * The file is whole: the export frames it in a span with overflow hidden,
 * draws it larger than the frame or moves it with a negative margin, and the
 * part outside the frame is what the editor cropped away. `rotated` when the
 * image is also turned, which the crop's frame then does not describe;
 * `unreadable` when the sizes are not in pixels, so whether it is cropped
 * cannot be told.
 */
function readCrop(
  image: Element,
): CropFrame | 'rotated' | 'unreadable' | undefined {
  const frame = frameAround(image);
  if (!frame) {
    return undefined;
  }
  const frameStyle = styleDeclarations(frame.attribs.style);
  const imageStyle = styleDeclarations(image.attribs.style);
  const frameWidth = pixels(frameStyle.get('width'));
  const frameHeight = pixels(frameStyle.get('height'));
  const imageWidth = pixels(imageStyle.get('width'));
  const imageHeight = pixels(imageStyle.get('height'));
  const left = pixels(imageStyle.get('margin-left')) ?? 0;
  const top = pixels(imageStyle.get('margin-top')) ?? 0;
  if (
    frameWidth === undefined ||
    frameHeight === undefined ||
    imageWidth === undefined ||
    imageHeight === undefined
  ) {
    return 'unreadable';
  }
  const cropped =
    left < -CROP_TOLERANCE_PIXELS ||
    top < -CROP_TOLERANCE_PIXELS ||
    left + imageWidth > frameWidth + CROP_TOLERANCE_PIXELS ||
    top + imageHeight > frameHeight + CROP_TOLERANCE_PIXELS;
  if (!cropped) {
    return undefined;
  }
  const turned = [imageStyle, frameStyle].some(
    (style) => rotation(style.get('transform')) !== 0,
  );
  return turned
    ? 'rotated'
    : { frameWidth, frameHeight, imageWidth, imageHeight, left, top };
}

interface ClassRule {
  readonly className: string;
  readonly declarations: ReadonlyMap<string, string>;
}

/**
 * The rules of Google's stylesheet that name one class, in source order.
 * The export writes a flat list of rules, `.c1{font-weight:700}`, after an
 * optional `@import`; a rule for anything other than one class, such as the
 * markers of a list, styles no text and is skipped.
 */
function classRules(stylesheet: string): ClassRule[] {
  const rules: ClassRule[] = [];
  for (const block of stylesheet.split('}')) {
    const open = block.indexOf('{');
    if (open < 0) {
      continue;
    }
    // An at-rule before the first rule ends at its semicolon.
    const selectors = block.slice(0, open).split(';').at(-1) ?? '';
    const declarations = styleDeclarations(block.slice(open + 1));
    for (const selector of selectors.split(',')) {
      const name = selector.trim();
      if (/^\.[\w-]+$/u.test(name)) {
        rules.push({ className: name.slice(1), declarations });
      }
    }
  }
  return rules;
}

type Mark = 'strong' | 'em' | 'del';

/** The marks a span's style draws, in the order they nest. */
function marksOf(declarations: ReadonlyMap<string, string>): Mark[] {
  const marks: Mark[] = [];
  const weight = declarations.get('font-weight')?.toLocaleLowerCase('en');
  if (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600) {
    marks.push('strong');
  }
  const style = declarations.get('font-style')?.toLocaleLowerCase('en');
  if (style === 'italic' || style === 'oblique') {
    marks.push('em');
  }
  const decoration =
    declarations.get('text-decoration-line') ??
    declarations.get('text-decoration');
  if (
    decoration?.toLocaleLowerCase('en').split(/\s+/u).includes('line-through')
  ) {
    marks.push('del');
  }
  return marks;
}

/**
 * Google marks bold, italic and struck text with classes its stylesheet
 * defines, or now and then with a style of the span's own, and both are
 * removed with the rest of the export's styling. Read first, they become
 * the elements the Markdown conversion writes as marks. A heading is bold
 * already, so its bold is not repeated; a span of spaces or around an image
 * marks nothing. Google splits a run of one style over several spans, so
 * marks that touch are joined into one.
 */
function markEmphasis(
  $: ReturnType<typeof cheerio.load>,
  rules: readonly ClassRule[],
): void {
  bodyElements($, 'span')
    .reverse()
    .forEach((span) => {
      if (!(span instanceof Element)) {
        return;
      }
      const classes = new Set((span.attribs.class ?? '').split(/\s+/u));
      const declarations = new Map<string, string>();
      for (const rule of rules) {
        if (classes.has(rule.className)) {
          for (const [property, value] of rule.declarations) {
            declarations.set(property, value);
          }
        }
      }
      for (const [property, value] of styleDeclarations(span.attribs.style)) {
        declarations.set(property, value);
      }
      const inHeading = $(span).closest('h1, h2, h3, h4, h5, h6').length > 0;
      const marks = marksOf(declarations).filter(
        (mark) => !(inHeading && mark === 'strong'),
      );
      if (
        marks.length === 0 ||
        $(span).text().trim() === '' ||
        $(span).find('img').length > 0
      ) {
        return;
      }
      const outer = $(`<${marks[0]}></${marks[0]}>`);
      let inner = outer;
      for (const mark of marks.slice(1)) {
        const next = $(`<${mark}></${mark}>`);
        inner.append(next);
        inner = next;
      }
      inner.append($(span).contents());
      $(span).replaceWith(outer);
    });
  for (const mark of ['strong', 'em', 'del']) {
    $(`body ${mark}`).each((_, element) => {
      const previous = element.prev;
      if (previous instanceof Element && previous.name === mark) {
        $(previous).append($(element).contents());
        $(element).remove();
      }
    });
  }
}

/** What a table cell may hold besides text that a paragraph break sits beside. */
const CELL_BLOCKS = 'p, ul, ol, pre, blockquote, table, div';

/**
 * Google writes every table cell's text as a paragraph of styled spans,
 * spaced with no-break spaces. Once the styles are gone the spans say
 * nothing, and a table kept as HTML (one with merged cells, a list or an
 * image) would carry them into the page, the search index and the text an
 * assistant reads. Each cell keeps its text, links, marks, images and lists,
 * and its paragraphs only when it has more than one. A span or a merge of one
 * cell is the default and is dropped.
 */
function simplifyTables($: ReturnType<typeof cheerio.load>): void {
  const tables = $(bodyElements($, 'table'));
  tables
    .find('span')
    .toArray()
    .reverse()
    .forEach((span) => {
      $(span).replaceWith($(span).contents());
    });
  tables.find('*').each((_, element) => {
    if (
      !(element instanceof Element) ||
      $(element).closest('pre, code').length > 0
    ) {
      return;
    }
    for (const node of element.children) {
      if (node.type === 'text') {
        // `\s` includes the no-break space.
        node.data = node.data.replace(/\s+/gu, ' ');
      }
    }
  });
  tables.find('p').each((_, paragraph) => {
    if (
      $(paragraph).text().trim() === '' &&
      $(paragraph).find('img, br').length === 0
    ) {
      $(paragraph).remove();
    }
  });
  tables.find('td, th, li').each((_, cell) => {
    const blocks = $(cell).children(CELL_BLOCKS);
    const loose = $(cell)
      .contents()
      .toArray()
      .some(
        (node) =>
          (node.type === 'text' && node.data.trim() !== '') ||
          (node instanceof Element && !$(node).is(CELL_BLOCKS)),
      );
    if (blocks.length === 1 && blocks.is('p') && !loose) {
      blocks.replaceWith(blocks.contents());
    }
  });
  tables.find('td, th').each((_, cell) => {
    for (const name of ['colspan', 'rowspan']) {
      if ($(cell).attr(name) === '1') {
        $(cell).removeAttr(name);
      }
    }
  });
}

function sortAttributes($: ReturnType<typeof cheerio.load>): void {
  $(bodyElements($)).each((_, element) => {
    if (!(element instanceof Element)) {
      return;
    }
    element.attribs = Object.fromEntries(
      Object.entries(element.attribs).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    );
  });
}

/** The archive's HTML, sanitized, and what the sanitizing found. */
interface SanitizedArchive {
  assets: ConvertedArchiveAsset[];
  croppedImages: number;
  hasComplexTables: boolean;
  sanitizedHtml: string;
  /** The sanitized HTML as Turndown is given it. */
  turndownHtml: string;
  undescribedImages: number;
  warnings: Set<string>;
}

/**
 * Converts an HTML export in three steps, each in its own function so that
 * the tree one builds can be collected before the next builds its own: a
 * long document's cheerio tree, Turndown's domino tree and the Markdown's
 * syntax tree each take tens of megabytes, and a Worker has 128 MB.
 */
export function convertHtmlArchive(
  entries: readonly ExtractedZipEntry[],
  options: HtmlArchiveConversionOptions,
): HtmlArchiveConversion {
  const sanitized = sanitizeArchive(entries, options);
  const markdown = createTurndownService().turndown(
    turndownInput(sanitized.turndownHtml),
  );
  // An image may name only a file this conversion wrote, as it named it.
  const written = new Set(sanitized.assets.map((asset) => asset.markdownPath));
  const normalized = normalizeMarkdown(markdown, options.documentTitle, {
    allowHtml: true,
    allowImages: true,
    isImageUrl: (url) => written.has(url),
  });

  return {
    assets: sanitized.assets,
    body: normalized.body,
    ...(normalized.description ? { description: normalized.description } : {}),
    hasComplexTables: sanitized.hasComplexTables,
    sanitizedHtml: sanitized.sanitizedHtml,
    undescribedImages: sanitized.undescribedImages,
    croppedImages: sanitized.croppedImages,
    warnings: [
      ...new Set([...sanitized.warnings, ...normalized.warnings]),
    ].sort(),
    removedTitleHeading: normalized.removedTitleHeading,
  };
}

function sanitizeArchive(
  entries: readonly ExtractedZipEntry[],
  options: HtmlArchiveConversionOptions,
): SanitizedArchive {
  const htmlEntry = selectHtmlEntry(entries);
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(htmlEntry.bytes);
  } catch (error: unknown) {
    throw new HtmlArchiveConversionError('HTML document is not valid UTF-8.', {
      cause: error,
    });
  }

  const entriesByPath = new Map(entries.map((entry) => [entry.path, entry]));
  const $ = cheerio.load(source);
  const warnings = new Set<string>();
  // Read before the styles that tell it are removed.
  const crops = new Map(
    bodyElements($, 'img').flatMap((image) => {
      const crop = readCrop(image);
      return crop ? [[image, crop] as const] : [];
    }),
  );

  // Read before the classes and styles that draw them are removed.
  markEmphasis(
    $,
    classRules(
      $('style')
        .toArray()
        .map((style) => $(style).text())
        .join('\n'),
    ),
  );

  bodyElements($)
    .reverse()
    .forEach((element) => {
      if (!(element instanceof Element)) {
        return;
      }
      const elementName = element.name.toLocaleLowerCase('en');
      if (HTML_ALLOWED_ELEMENTS.has(elementName)) {
        return;
      }
      if (HTML_REMOVE_WITH_CONTENT.has(elementName)) {
        $(element).remove();
      } else {
        $(element).replaceWith($(element).contents());
      }
      warnings.add('removed_unsupported_html');
    });
  $(bodyNodes($).filter((node) => node.type === 'comment')).remove();

  $(bodyElements($)).each((_, element) => {
    if (!(element instanceof Element)) {
      return;
    }
    const elementName = element.name.toLocaleLowerCase('en');
    const allowed = allowedAttributes(elementName);
    for (const [attributeName, value] of Object.entries(element.attribs)) {
      const normalizedName = attributeName.toLocaleLowerCase('en');
      if (!allowed.has(normalizedName)) {
        $(element).removeAttr(attributeName);
        warnings.add('removed_unsafe_html_attribute');
        continue;
      }
      if (normalizedName === 'href' && !isAllowedLinkUrl(value)) {
        $(element).removeAttr(attributeName);
        warnings.add('removed_unsafe_link');
      } else if (
        (normalizedName === 'colspan' || normalizedName === 'rowspan') &&
        !/^[1-9]\d{0,2}$/u.test(value)
      ) {
        $(element).removeAttr(attributeName);
        warnings.add('removed_invalid_table_span');
      }
    }
  });

  const assets: ConvertedArchiveAsset[] = [];
  const assetsByHash = new Map<string, ConvertedArchiveAsset>();
  let undescribedImages = 0;
  let croppedImages = 0;
  $(bodyElements($, 'img')).each((_, element) => {
    if (!(element instanceof Element)) {
      return;
    }
    const sourcePath = $(element).attr('src');
    const archivePath = sourcePath
      ? resolveArchiveAssetPath(htmlEntry.path, sourcePath)
      : undefined;
    if (!archivePath) {
      $(element).remove();
      warnings.add('removed_unsafe_image');
      return;
    }
    const archiveAsset = entriesByPath.get(archivePath);
    if (!archiveAsset) {
      throw new HtmlArchiveConversionError(
        'HTML references a missing archive asset.',
      );
    }

    let validated;
    try {
      validated = validateImageAsset(archivePath, archiveAsset.bytes);
    } catch (error: unknown) {
      if (error instanceof UnsafeAssetError) {
        throw new HtmlArchiveConversionError(error.message, { cause: error });
      }
      throw error;
    }
    /*
     * A crop is applied to the file, so no pixel cropped away is published
     * (ADR-031). One the site cannot reproduce, on a file other than a PNG or
     * an image also rotated, or a frame it cannot read, publishes the image as
     * it is and says so: an image left out would be information lost.
     */
    const crop = crops.get(element);
    if (crop === 'unreadable') {
      warnings.add('image_crop_not_applied');
    } else if (crop) {
      croppedImages += 1;
      const bytes =
        crop !== 'rotated' && validated.extension === 'png'
          ? cropPng(validated.bytes, crop)
          : undefined;
      if (bytes) {
        validated = { ...validated, bytes };
      } else {
        warnings.add('image_crop_not_applied');
      }
    }
    // Named by what is published: one image cropped two ways is two files.
    const hash = sha256(validated.bytes);
    let asset = assetsByHash.get(hash);
    if (!asset) {
      const fileName = `image-${String(assets.length + 1).padStart(3, '0')}.${validated.extension}`;
      asset = {
        bytes: validated.bytes,
        hash: `sha256:${hash}`,
        markdownPath: options.assetReference
          ? options.assetReference({
              hash,
              extension: validated.extension,
              fileName,
            })
          : `../../../assets/generated/${options.documentId}/${fileName}`,
        mimeType: validated.mimeType,
        repositoryPath: `${PROJECT_LAYOUT.generatedAssetsDirectory}/${options.documentId}/${fileName}`,
      };
      assets.push(asset);
      assetsByHash.set(hash, asset);
    }
    $(element).attr('src', asset.markdownPath);
    /*
     * Google writes the Description in the Alt text dialog as alt and its
     * Title as title, each empty when left blank. A title alone is the
     * description an editor gave, so it becomes the alt, said once.
     */
    const title = $(element).attr('title')?.trim() ?? '';
    if (!title) {
      $(element).removeAttr('title');
    } else if (!$(element).attr('alt')?.trim()) {
      $(element).attr('alt', title).removeAttr('title');
    }
    /*
     * An empty alt says there is no description. Text made up in its place
     * would read as one, to an agent deciding whether to open the image and
     * to the summary taken from the first words of a page (ADR-029).
     */
    if (!$(element).attr('alt')?.trim()) {
      $(element).attr('alt', '');
      undescribedImages += 1;
    }
  });

  /*
   * A heading style applied to a line that holds only a picture leaves a
   * heading with no words, nothing to show in the table of contents or to link
   * to. It is published as a paragraph with the picture.
   */
  $(bodyElements($, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6')).each((_, heading) => {
    if (
      $(heading).find('img').length > 0 &&
      $(heading).text().trim().length === 0
    ) {
      $(heading).replaceWith($('<p></p>').append($(heading).contents()));
    }
  });

  simplifyTables($);
  sortAttributes($);
  const sanitizedHtml = $('body').html()?.trim() ?? '';
  const hasComplexTables = bodyElements($, 'table').some((table) =>
    isComplexCheerioTable($, table),
  );
  return {
    assets,
    croppedImages,
    hasComplexTables,
    sanitizedHtml,
    turndownHtml: turndownHtml($, sanitizedHtml),
    undescribedImages,
    warnings,
  };
}
