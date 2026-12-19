/**
 * Filling a document's references to company facts with their values
 * (ADR-060).
 *
 * A document names a fact as a link to `#fact:<key>` or as `{fact:<key>}` in
 * its text. Both are found in the parsed Markdown and in the HTML a complex
 * table is written as, never in code, where the syntax is shown rather than
 * used. A reference with a value shows the value: in the Markdown view as a
 * link to `#fact:<key>`, on the page as text, or as a link to the address an
 * address or email address names; inside another link's text, as plain
 * text. One without keeps what the document wrote.
 */
import * as cheerio from 'cheerio';
import { type AnyNode, isTag, isText } from 'domhandler';
import type { Html, Link, Parents, PhrasingContent, Root } from 'mdast';
import { publishedMarkdownProcessor as processor } from '@ctcstack/ctcdocs-core/published-markdown';

import { type CompanyFact, isCompanyFactKey } from '../store/company-fact.js';

const FACT_LINK_PREFIX = '#fact:';
/** `{fact:` with what follows it up to a space or `}`, and the `}`. */
const PLACEHOLDER = /\{fact:([^\s{}]*)(\})?/gu;
/** HTML elements whose text shows code rather than uses it. */
const CODE_ELEMENTS = new Set(['code', 'pre', 'kbd', 'samp']);

interface CompanyFactReference {
  readonly key: string;
  readonly form: 'link' | 'placeholder';
  /** A link's text as the document wrote it. */
  readonly text?: string;
}

export interface FilledCompanyFacts {
  /** The input itself when nothing was filled in. */
  readonly markdown: string;
  /** In the order the document names them. */
  readonly references: readonly CompanyFactReference[];
  /** References whose key is not a fact key, as the document wrote them. */
  readonly malformed: readonly string[];
}

/** A fact with a value, as a reference shows it. */
interface Shown {
  readonly value: string;
  /** Where the value links to; plain text without one. */
  readonly href: string | undefined;
}

/** A run of text, or a placeholder filled with its value. */
type Segment = string | Shown;

/**
 * Which view the references are filled for: the Markdown projection, or
 * the text the page is rendered from.
 */
export type CompanyFactsView = 'markdown' | 'page';

function plainText(nodes: readonly PhrasingContent[]): string {
  return nodes
    .map((node) =>
      'value' in node
        ? node.value
        : 'children' in node
          ? plainText(node.children)
          : '',
    )
    .join('');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Fills each reference in `markdown` whose key has a value in `facts`, for
 * `view`; without `facts`, fills none and still lists them.
 */
export function fillCompanyFacts(
  markdown: string,
  facts: ReadonlyMap<string, Pick<CompanyFact, 'value' | 'type'>> | undefined,
  view: CompanyFactsView = 'markdown',
): FilledCompanyFacts {
  const references: CompanyFactReference[] = [];
  const malformed: string[] = [];
  if (!markdown.includes('fact:')) {
    return { markdown, references, malformed };
  }
  let filled = false;
  const shownOf = (key: string): Shown | undefined => {
    const fact = facts?.get(key);
    if (typeof fact?.value !== 'string') {
      return undefined;
    }
    const { value, type } = fact;
    return {
      value,
      href:
        view === 'markdown'
          ? `${FACT_LINK_PREFIX}${key}`
          : type === 'url'
            ? value
            : type === 'email'
              ? `mailto:${value}`
              : undefined,
    };
  };
  /** A filled value as HTML. */
  const shownHtml = ({ value, href }: Shown, inLink: boolean) =>
    inLink || href === undefined
      ? escapeHtml(value)
      : `<a href="${escapeHtml(href)}">${escapeHtml(value)}</a>`;
  /** A filled value as Markdown. */
  const shownNode = (
    { value, href }: Shown,
    inLink: boolean,
  ): PhrasingContent =>
    inLink || href === undefined
      ? { type: 'text', value }
      : { type: 'link', url: href, children: [{ type: 'text', value }] };

  /** The text cut at each placeholder with a value; `undefined` if none. */
  const placeholders = (text: string): Segment[] | undefined => {
    const segments: Segment[] = [];
    let last = 0;
    for (const match of text.matchAll(PLACEHOLDER)) {
      const [whole, key = '', close] = match;
      if (!close || !isCompanyFactKey(key)) {
        malformed.push(whole);
        continue;
      }
      references.push({ key, form: 'placeholder' });
      const shown = shownOf(key);
      if (shown !== undefined) {
        segments.push(text.slice(last, match.index), shown);
        last = match.index + whole.length;
      }
    }
    if (segments.length === 0) {
      return undefined;
    }
    filled = true;
    segments.push(text.slice(last));
    return segments.filter((segment) => segment !== '');
  };

  /** A link's key when it names a fact, listed; `undefined` otherwise. */
  const linkedKey = (url: string, text: string): string | undefined => {
    if (!url.startsWith(FACT_LINK_PREFIX)) {
      return undefined;
    }
    const key = url.slice(FACT_LINK_PREFIX.length);
    if (!isCompanyFactKey(key)) {
      malformed.push(url);
      return undefined;
    }
    references.push({ key, form: 'link', text });
    return key;
  };

  const fillHtml = (node: Html): void => {
    const $ = cheerio.load(node.value, null, false);
    let changed = false;
    const walk = (nodes: readonly AnyNode[], inLink: boolean): void => {
      for (const child of nodes) {
        if (isText(child)) {
          const segments = placeholders(child.data);
          if (segments) {
            $(child).replaceWith(
              segments
                .map((segment) =>
                  typeof segment === 'string'
                    ? escapeHtml(segment)
                    : shownHtml(segment, inLink),
                )
                .join(''),
            );
            changed = true;
          }
        } else if (isTag(child) && !CODE_ELEMENTS.has(child.name)) {
          const key =
            child.name === 'a'
              ? linkedKey($(child).attr('href') ?? '', $(child).text())
              : undefined;
          const shown = key === undefined ? undefined : shownOf(key);
          if (shown === undefined) {
            walk(child.children, inLink || child.name === 'a');
          } else {
            $(child).replaceWith(shownHtml(shown, inLink));
            filled = changed = true;
          }
        }
      }
    };
    walk($.root().contents().toArray(), false);
    if (changed) {
      node.value = $.root().html() ?? node.value;
    }
  };

  const visit = (parent: Parents, inLink: boolean): void => {
    const children: Parents['children'][number][] = [];
    for (const child of parent.children) {
      const segments =
        child.type === 'text' ? placeholders(child.value) : undefined;
      if (segments) {
        children.push(
          ...segments.map((segment): PhrasingContent =>
            typeof segment === 'string'
              ? { type: 'text', value: segment }
              : shownNode(segment, inLink),
          ),
        );
        continue;
      }
      if (child.type === 'html') {
        fillHtml(child);
      } else if (child.type === 'link') {
        children.push(fillLink(child, inLink));
        continue;
      } else if ('children' in child) {
        visit(child, inLink || child.type === 'linkReference');
      }
      children.push(child);
    }
    parent.children = children as Parents['children'];
  };

  const fillLink = (link: Link, inLink: boolean): PhrasingContent => {
    const key = linkedKey(link.url, plainText(link.children));
    const shown = key === undefined ? undefined : shownOf(key);
    if (shown === undefined) {
      visit(link, true);
      return link;
    }
    filled = true;
    return shownNode(shown, inLink);
  };

  const tree = processor.parse(markdown) as Root;
  visit(tree, false);
  return {
    markdown: filled ? processor.stringify(tree) : markdown,
    references,
    malformed,
  };
}
