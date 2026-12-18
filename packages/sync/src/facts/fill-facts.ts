/**
 * Filling a document's references to facts with their values (ADR-060).
 *
 * A document names a fact as a link to `#fact:<key>` or as `{fact:<key>}` in
 * its text. Both are found in the parsed Markdown, so code, where the syntax
 * is shown rather than used, is never touched. A reference with a value is
 * written `[<value>](#fact:<key>)`, or as the plain value inside another
 * link's text; one without keeps what the document wrote.
 */
import type { Link, Parents, PhrasingContent, Root, Text } from 'mdast';
import { publishedMarkdownProcessor as processor } from '@ctcstack/ctcdocs-core/published-markdown';

import { FACT_KEY } from './read-facts.js';

const FACT_LINK_PREFIX = '#fact:';
const PLACEHOLDER_OPEN = '{fact:';
/** `{fact:` with what follows it up to a space or `}`, and the `}`. */
const PLACEHOLDER = /\{fact:([^\s{}]*)(\})?/gu;

interface FactReference {
  readonly key: string;
  readonly form: 'link' | 'placeholder';
  /** A link's text as the document wrote it. */
  readonly text?: string;
}

export interface FilledFacts {
  /** The input itself when nothing was filled in. */
  readonly markdown: string;
  /** In the order the document names them. */
  readonly references: readonly FactReference[];
  /** References whose key is not a fact key, as the document wrote them. */
  readonly malformed: readonly string[];
}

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

/**
 * Fills each reference in `markdown` whose key has a value in `values`;
 * without `values`, fills none and still lists them.
 */
export function fillFacts(
  markdown: string,
  values: ReadonlyMap<string, string | null> | undefined,
): FilledFacts {
  const references: FactReference[] = [];
  const malformed: string[] = [];
  if (!markdown.includes('fact:')) {
    return { markdown, references, malformed };
  }
  let filled = false;
  const valueOf = (key: string) => {
    const value = values?.get(key);
    return typeof value === 'string' ? value : undefined;
  };

  const placeholders = (node: Text, inLink: boolean): PhrasingContent[] => {
    const parts: PhrasingContent[] = [];
    let text = '';
    let last = 0;
    for (const match of node.value.matchAll(PLACEHOLDER)) {
      const [whole, key = '', close] = match;
      if (!close || !FACT_KEY.test(key)) {
        malformed.push(whole);
        continue;
      }
      references.push({ key, form: 'placeholder' });
      const value = valueOf(key);
      if (value === undefined) {
        continue;
      }
      filled = true;
      text += node.value.slice(last, match.index);
      last = match.index + whole.length;
      if (inLink) {
        text += value;
        continue;
      }
      if (text !== '') {
        parts.push({ type: 'text', value: text });
        text = '';
      }
      parts.push({
        type: 'link',
        url: `${FACT_LINK_PREFIX}${key}`,
        children: [{ type: 'text', value }],
      });
    }
    text += node.value.slice(last);
    if (text !== '') {
      parts.push({ type: 'text', value: text });
    }
    return parts;
  };

  const visit = (parent: Parents, inLink: boolean): void => {
    const children: Parents['children'][number][] = [];
    for (const child of parent.children) {
      if (child.type === 'text' && child.value.includes(PLACEHOLDER_OPEN)) {
        children.push(...placeholders(child, inLink));
        continue;
      }
      if (child.type === 'link' && child.url.startsWith(FACT_LINK_PREFIX)) {
        fillLink(child);
      } else if ('children' in child) {
        visit(
          child,
          inLink || child.type === 'link' || child.type === 'linkReference',
        );
      }
      children.push(child);
    }
    parent.children = children as Parents['children'];
  };

  const fillLink = (link: Link): void => {
    const key = link.url.slice(FACT_LINK_PREFIX.length);
    if (!FACT_KEY.test(key)) {
      malformed.push(link.url);
      return;
    }
    references.push({ key, form: 'link', text: plainText(link.children) });
    const value = valueOf(key);
    if (value !== undefined) {
      link.children = [{ type: 'text', value }];
      filled = true;
    }
  };

  const tree = processor.parse(markdown) as Root;
  visit(tree, false);
  return {
    markdown: filled ? processor.stringify(tree) : markdown,
    references,
    malformed,
  };
}
