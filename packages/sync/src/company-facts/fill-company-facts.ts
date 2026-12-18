/**
 * Filling a document's references to company facts with their values
 * (ADR-060).
 *
 * A document names a fact as a link to `#fact:<key>` or as `{fact:<key>}` in
 * its text. Both are found in the parsed Markdown and in the HTML a complex
 * table is written as, never in code, where the syntax is shown rather than
 * used. A reference with a value is written as a link to `#fact:<key>` whose
 * text is the value, or as the plain value inside another link's text; one
 * without keeps what the document wrote.
 */
import * as cheerio from 'cheerio';
import { type AnyNode, isTag, isText } from 'domhandler';
import type { Html, Link, Parents, PhrasingContent, Root } from 'mdast';
import { publishedMarkdownProcessor as processor } from '@ctcstack/ctcdocs-core/published-markdown';

import { isCompanyFactKey } from './read-company-facts.js';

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

/** A run of text, or a placeholder filled with its value. */
type Segment = string | { readonly key: string; readonly value: string };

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
 * Fills each reference in `markdown` whose key has a value in `values`;
 * without `values`, fills none and still lists them.
 */
export function fillCompanyFacts(
  markdown: string,
  values: ReadonlyMap<string, string | null> | undefined,
): FilledCompanyFacts {
  const references: CompanyFactReference[] = [];
  const malformed: string[] = [];
  if (!markdown.includes('fact:')) {
    return { markdown, references, malformed };
  }
  let filled = false;
  const valueOf = (key: string) => {
    const value = values?.get(key);
    return typeof value === 'string' ? value : undefined;
  };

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
      const value = valueOf(key);
      if (value !== undefined) {
        segments.push(text.slice(last, match.index), { key, value });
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
                    : inLink
                      ? escapeHtml(segment.value)
                      : `<a href="${FACT_LINK_PREFIX}${segment.key}">${escapeHtml(segment.value)}</a>`,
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
          const value = key === undefined ? undefined : valueOf(key);
          if (value === undefined) {
            walk(child.children, inLink || child.name === 'a');
          } else {
            $(child).text(value);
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
              : inLink
                ? { type: 'text', value: segment.value }
                : {
                    type: 'link',
                    url: `${FACT_LINK_PREFIX}${segment.key}`,
                    children: [{ type: 'text', value: segment.value }],
                  },
          ),
        );
        continue;
      }
      if (child.type === 'html') {
        fillHtml(child);
      } else if (child.type === 'link') {
        fillLink(child);
      } else if ('children' in child) {
        visit(child, inLink || child.type === 'linkReference');
      }
      children.push(child);
    }
    parent.children = children as Parents['children'];
  };

  const fillLink = (link: Link): void => {
    const key = linkedKey(link.url, plainText(link.children));
    const value = key === undefined ? undefined : valueOf(key);
    if (value === undefined) {
      visit(link, true);
      return;
    }
    link.children = [{ type: 'text', value }];
    filled = true;
  };

  const tree = processor.parse(markdown) as Root;
  visit(tree, false);
  return {
    markdown: filled ? processor.stringify(tree) : markdown,
    references,
    malformed,
  };
}
