/**
 * A document's rendered parts (ADR-053): its stored Markdown through the
 * pipeline the site's build gives it, so the publisher stores the page the
 * build would make, without Astro.
 *
 * The pipeline is Astro's Markdown processor, step for step: GitHub-Flavored
 * Markdown and SmartyPants, the platform's remark plugins, Starlight's
 * directives and asides, then rehype with Starlight's heading IDs, `dir` on
 * code and heading links, Expressive Code's frames, the heading IDs Astro
 * collects, and raw HTML last, as Astro parses it. Raw HTML is then made
 * inert, which the build does not do. Images are not given Astro's image
 * pipeline: an image in the store is shown as stored.
 *
 * The parts carry the document's content alone. A frame around it, the
 * navigation, scripts and styles are the shell's, which the site's build
 * makes, so a part never names a class or asset of one build.
 */
import type { Element, Root as HastRoot } from 'hast';
import Slugger from 'github-slugger';
import { toHtml } from 'hast-util-to-html';
import rehypeExpressiveCode from 'rehype-expressive-code';
import rehypeRaw from 'rehype-raw';
import rehypeStringify from 'rehype-stringify';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import remarkSmartypants from 'remark-smartypants';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';

import { remarkEmptyHeadings } from '../../../lib/remark-empty-headings.js';
import { remarkExternalLinks } from '../../../lib/remark-external-links.js';
import { remarkMermaid } from '../../../lib/remark-mermaid.js';
import { remarkPermanentLinks } from '../../../lib/remark-permanent-links.js';
import { remarkTableScroll } from '../../../lib/remark-table-scroll.js';
import { codeFrameRenderer } from './code.js';
import {
  rehypeHeadingLinks,
  rehypeRtlCodeSupport,
  remarkAsides,
  remarkDirectivesRestoration,
} from './starlight.js';

/** A heading of the document, as the contents list it. */
interface RenderedHeading {
  readonly depth: number;
  readonly slug: string;
  readonly text: string;
}

interface RenderInput {
  /** The document's stored Markdown, without frontmatter. */
  readonly markdown: string;
  readonly title: string;
  readonly description?: string | undefined;
  /**
   * Where a permanent link leads today, by its path: the addresses the
   * document may link to by name. A permanent link not here stays one.
   */
  readonly redirects: Readonly<Record<string, string>>;
}

interface RenderedDocument {
  /** The document's body, as the main column shows it. */
  readonly main: string;
  /** Its headings, in order. */
  readonly headings: readonly RenderedHeading[];
  /** The parts as one stored object: `html/<short ID>/<hash>.html`. */
  readonly parts: string;
}

export interface DocumentRendererOptions {
  /** The site's own hostnames: a link to any other opens in a new tab. */
  readonly hostnames: readonly string[];
  /** The address the site serves a stored file at, from its store key. */
  readonly fileAddress: (key: string) => string;
}

export interface DocumentRenderer {
  render(input: RenderInput): Promise<RenderedDocument>;
  /** The hash of the code frames' stylesheet the parts expect. */
  readonly codeStylesheetHash: string;
}

/** The text nodes Astro's heading IDs read: text, and raw HTML's text. */
const TEXT_NODES = new Set(['text', 'raw']);

/**
 * Astro's heading IDs for Markdown: a GitHub slug of each heading's text,
 * unless it has an ID, and the headings it collects.
 */
function rehypeHeadingIds() {
  return (tree: HastRoot, file: { data: Record<string, unknown> }) => {
    const headings: RenderedHeading[] = [];
    const slugger = new Slugger();
    visit(tree, (node) => {
      if (node.type !== 'element' || !node.tagName.startsWith('h')) {
        return;
      }
      const level = /h([0-6])/u.exec(node.tagName)?.[1];
      if (!level) {
        return;
      }
      let text = '';
      visit(node, (child, _index, parent) => {
        if (child.type === 'element' || !parent) {
          return;
        }
        if (child.type === 'raw' && /^\n?<.*>\n?$/u.test(child.value)) {
          return;
        }
        if (TEXT_NODES.has(child.type) && 'value' in child) {
          text +=
            'tagName' in parent && ['code', 'pre'].includes(parent.tagName)
              ? child.value
              : child.value.replace(/\{/gu, '${');
        }
      });
      if (typeof node.properties.id !== 'string') {
        node.properties.id = slugger.slug(text);
      }
      headings.push({
        depth: Number.parseInt(level, 10),
        slug: node.properties.id,
        text,
      });
    });
    file.data.headings = headings;
  };
}

/** Each stored file an image names, at the address the site serves it. */
function rehypeStoredFiles(fileAddress: (key: string) => string) {
  return () => (tree: HastRoot) => {
    visit(tree, 'element', (node: Element) => {
      const src = node.properties.src;
      if (
        node.tagName === 'img' &&
        typeof src === 'string' &&
        src.startsWith('files/')
      ) {
        node.properties.src = fileAddress(src);
      }
    });
  };
}

/** Elements that run, load or submit something: never part of a page. */
const ACTIVE_ELEMENTS = new Set([
  'base',
  'embed',
  'form',
  'frame',
  'frameset',
  'iframe',
  'link',
  'meta',
  'object',
  'script',
  'style',
]);

/** The schemes a link or source in a part may name. */
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** The properties that hold an address. */
const ADDRESS_PROPERTIES = new Set([
  'action',
  'formAction',
  'href',
  'src',
  'xLinkHref',
]);

/** Whether an address is relative or names a safe scheme. */
function safeAddress(value: string): boolean {
  try {
    return SAFE_SCHEMES.has(new URL(value, 'https://part.invalid/').protocol);
  } catch {
    return false;
  }
}

/**
 * Raw HTML in a document's Markdown made inert: no active element, event
 * handler or unsafe address reaches a part, whatever the converter let
 * through. The site's pages serve parts on its own origin, so a part that
 * ran script could read whatever its reader may read.
 */
function rehypeInertHtml() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (ACTIVE_ELEMENTS.has(node.tagName) && parent && index !== undefined) {
        parent.children.splice(index, 1);
        return index;
      }
      node.properties = Object.fromEntries(
        Object.entries(node.properties).filter(
          ([name, value]) =>
            !/^on/iu.test(name) &&
            !(
              ADDRESS_PROPERTIES.has(name) &&
              typeof value === 'string' &&
              !safeAddress(value)
            ),
        ),
      );
      return undefined;
    });
  };
}

/** Starlight's contents: headings of the second and third level. */
const CONTENTS_DEPTHS = new Set([2, 3]);

/**
 * The contents as a plain nested list of links, which the shell styles:
 * a third-level heading is listed under the second-level one before it.
 */
function contentsList(headings: readonly RenderedHeading[]): HastRoot {
  const listed = headings.filter((heading) =>
    CONTENTS_DEPTHS.has(heading.depth),
  );
  const top: Element = {
    type: 'element',
    tagName: 'ul',
    properties: {},
    children: [],
  };
  let last: Element | undefined;
  for (const heading of listed) {
    const item: Element = {
      type: 'element',
      tagName: 'li',
      properties: {},
      children: [
        {
          type: 'element',
          tagName: 'a',
          properties: { href: `#${heading.slug}` },
          children: [{ type: 'text', value: heading.text }],
        },
      ],
    };
    if (heading.depth === 3 && last) {
      let nested = last.children.find(
        (child): child is Element =>
          child.type === 'element' && child.tagName === 'ul',
      );
      if (!nested) {
        nested = {
          type: 'element',
          tagName: 'ul',
          properties: {},
          children: [],
        };
        last.children.push(nested);
      }
      nested.children.push(item);
    } else {
      top.children.push(item);
      last = item;
    }
  }
  return { type: 'root', children: listed.length > 0 ? [top] : [] };
}

/** The head's own lines for the document: its title and description. */
function headPart(title: string, description: string | undefined): HastRoot {
  const meta = (name: string, content: string): Element => ({
    type: 'element',
    tagName: 'meta',
    properties: name.startsWith('og:')
      ? { property: name, content }
      : { name, content },
    children: [],
  });
  return {
    type: 'root',
    children: [
      {
        type: 'element',
        tagName: 'title',
        properties: {},
        children: [{ type: 'text', value: title }],
      },
      meta('og:title', title),
      ...(description
        ? [
            meta('description', description),
            meta('og:description', description),
          ]
        : []),
    ],
  };
}

/**
 * The stored object: each part in a `<template>`, which a parser keeps
 * inert, so the shell places them by name.
 */
function partsDocument(parts: {
  main: string;
  contents: HastRoot;
  head: HastRoot;
}): string {
  return [
    `<template data-part="main">${parts.main}</template>`,
    `<template data-part="contents">${toHtml(parts.contents)}</template>`,
    `<template data-part="head">${toHtml(parts.head)}</template>`,
    '',
  ].join('\n');
}

/** A renderer of documents for one site; build it once and reuse it. */
export async function documentRenderer(
  options: DocumentRendererOptions,
): Promise<DocumentRenderer> {
  const { renderer, stylesheetHash } = await codeFrameRenderer();
  return {
    codeStylesheetHash: stylesheetHash,
    async render(input) {
      const processor = unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(remarkSmartypants)
        .use(remarkEmptyHeadings)
        .use(remarkMermaid)
        .use(remarkTableScroll)
        .use(remarkPermanentLinks(input.redirects))
        .use(remarkExternalLinks(options.hostnames))
        .use(remarkDirective)
        .use(remarkAsides())
        .use(remarkDirectivesRestoration())
        .use(remarkRehype, { allowDangerousHtml: true, passThrough: [] })
        .use(rehypeHeadingIds)
        .use(rehypeRtlCodeSupport())
        .use(rehypeHeadingLinks())
        .use(rehypeExpressiveCode, {
          getBlockLocale: () => 'en',
          customCreateRenderer: () => renderer,
        })
        .use(rehypeHeadingIds)
        .use(rehypeRaw)
        .use(rehypeInertHtml)
        .use(rehypeStoredFiles(options.fileAddress))
        .use(rehypeStringify, { allowDangerousHtml: true });
      const file = await processor.process(input.markdown);
      const main = String(file.value);
      const headings = (file.data.headings ?? []) as RenderedHeading[];
      return {
        main,
        headings,
        parts: partsDocument({
          main,
          contents: contentsList(headings),
          head: headPart(input.title, input.description),
        }),
      };
    },
  };
}
