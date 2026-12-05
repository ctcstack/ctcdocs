/**
 * Starlight's own Markdown transforms, as the publisher renders a document
 * with them (ADR-053): asides, the restoration of directives it does not
 * handle, `dir` on code, and heading anchor links.
 *
 * Starlight 0.41 does not export them, and they read its translations from
 * Vite's virtual modules, so they are ported here from its MIT-licensed
 * sources, with the strings of its root locale, English, which the
 * platform's sites use. `render.test.ts` checks the port against the
 * installed Starlight: its version, its icons and its strings, and the
 * fixture's pages as the build renders them.
 */
import type { Element, ElementContent, Nodes, Root as HastRoot } from 'hast';
import { toString as hastToString } from 'hast-util-to-string';
import { h as hastH, type Properties, s as hastS } from 'hastscript';
import type { Node, Paragraph, Parent, PhrasingContent, Root } from 'mdast';
import {
  type Directives,
  directiveToMarkdown,
  type LeafDirective,
  type TextDirective,
} from 'mdast-util-directive';
import { toMarkdown } from 'mdast-util-to-markdown';
import { toString as mdastToString } from 'mdast-util-to-string';
import { SKIP, visit } from 'unist-util-visit';

import { iconChildren, STARLIGHT_ICONS } from '../../../lib/starlight-icons.js';

/** The Starlight release these transforms are ported from. */
export const STARLIGHT_PORTED = '0.41.5';

/** Starlight's strings the transforms use, in its root locale. */
export const STARLIGHT_STRINGS = {
  'aside.note': 'Note',
  'aside.tip': 'Tip',
  'aside.caution': 'Caution',
  'aside.danger': 'Danger',
  'heading.anchorLabel': 'Section titled “{{title}}”',
} as const;

const ASIDE_ICONS = {
  note: 'information',
  tip: 'rocket',
  caution: 'warning',
  danger: 'error',
} as const;

type AsideVariant = keyof typeof ASIDE_ICONS;

const isAsideVariant = (name: string): name is AsideVariant =>
  Object.hasOwn(ASIDE_ICONS, name);

/** An mdast node rehype turns into the element given. */
function element(
  build: typeof hastH | typeof hastS,
  name: string,
  attributes: Properties,
  children: unknown[],
): Paragraph {
  const { tagName, properties } = build(name, attributes);
  return {
    type: 'paragraph',
    data: { hName: tagName, hProperties: properties },
    children: children as Paragraph['children'],
  };
}

function svgChildNodes(children: ElementContent[]): Paragraph[] {
  return children
    .filter((child): child is Element => child.type === 'element')
    .map((child) => ({
      type: 'paragraph',
      data: { hName: child.tagName, hProperties: child.properties },
      children: svgChildNodes(
        child.children,
      ) as unknown as Paragraph['children'],
    }));
}

const isDirective = (node: Node): node is Directives =>
  node.type === 'textDirective' ||
  node.type === 'leafDirective' ||
  node.type === 'containerDirective';

/** `:::note`, `:::tip`, `:::caution` and `:::danger` blocks as asides. */
export function remarkAsides() {
  const icons = Object.fromEntries(
    Object.entries(ASIDE_ICONS).map(([variant, icon]) => [
      variant,
      iconChildren(STARLIGHT_ICONS[icon]),
    ]),
  ) as Record<AsideVariant, ElementContent[]>;
  return () => (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (!parent || index === undefined || !isDirective(node)) {
        return;
      }
      if (node.type !== 'containerDirective' || !isAsideVariant(node.name)) {
        return;
      }
      const variant = node.name;
      let title: string = STARLIGHT_STRINGS[`aside.${variant}`];
      let titleNode: PhrasingContent[] = [{ type: 'text', value: title }];
      const first = node.children[0];
      if (
        first?.type === 'paragraph' &&
        first.data &&
        'directiveLabel' in first.data &&
        first.children.length > 0
      ) {
        titleNode = first.children;
        title = mdastToString(first.children);
        node.children.splice(0, 1);
      }
      // A custom icon names one of Starlight's icons; this port keeps the
      // default, which is what a converted Google Doc can ask for.
      parent.children[index] = element(
        hastH,
        'aside',
        {
          'aria-label': title,
          class: `starlight-aside starlight-aside--${variant}`,
        },
        [
          element(
            hastH,
            'p',
            { class: 'starlight-aside__title', 'aria-hidden': 'true' },
            [
              element(
                hastS,
                'svg',
                {
                  viewBox: '0 0 24 24',
                  width: 16,
                  height: 16,
                  fill: 'currentColor',
                  class: 'starlight-aside__icon',
                },
                svgChildNodes(icons[variant]),
              ),
              ...titleNode,
            ],
          ),
          element(
            hastH,
            'div',
            { class: 'starlight-aside__content' },
            node.children,
          ),
        ],
      );
    });
  };
}

function restoreDirective(
  node: TextDirective | LeafDirective,
  index: number,
  parent: Parent,
): void {
  let markdown = toMarkdown(node, { extensions: [directiveToMarkdown()] });
  if (markdown.at(-1) === '\n') {
    markdown = markdown.slice(0, -1);
  }
  const text = { type: 'text', value: markdown } as const;
  parent.children[index] =
    node.type === 'textDirective'
      ? text
      : { type: 'paragraph', children: [text] };
}

/** Text such as `x:y`, which the directive syntax took for one, as text. */
export function remarkDirectivesRestoration() {
  return () => (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (
        index !== undefined &&
        parent &&
        (node.type === 'textDirective' || node.type === 'leafDirective') &&
        node.data === undefined
      ) {
        restoreDirective(node, index, parent);
      }
    });
  };
}

/** `dir="ltr"` on a code block and `dir="auto"` on inline code. */
export function rehypeRtlCodeSupport() {
  return () => (tree: HastRoot) => {
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre' || node.tagName === 'code') {
        if (!('dir' in node.properties)) {
          node.properties.dir = node.tagName === 'pre' ? 'ltr' : 'auto';
        }
        return SKIP;
      }
      return undefined;
    });
  };
}

function headingRank(node: Nodes): number | undefined {
  const name = node.type === 'element' ? node.tagName.toLowerCase() : '';
  const code =
    name.length === 2 && name.startsWith('h') ? name.charCodeAt(1) : 0;
  return code > 48 && code < 55 ? code - 48 : undefined;
}

/** Each heading with an ID, wrapped with a link to itself. */
export function rehypeHeadingLinks() {
  const icon = hastH(
    'span',
    { ariaHidden: 'true', class: 'sl-anchor-icon' },
    hastS(
      'svg',
      { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor' },
      iconChildren(STARLIGHT_ICONS['link-alt']),
    ),
  );
  return () => (tree: HastRoot) => {
    visit(tree, 'element', (node, index, parent) => {
      if (
        !headingRank(node) ||
        !node.properties.id ||
        typeof index !== 'number' ||
        !parent
      ) {
        return undefined;
      }
      const label = STARLIGHT_STRINGS['heading.anchorLabel'].replace(
        '{{title}}',
        hastToString(node),
      );
      parent.children[index] = hastH(
        'div',
        { class: `sl-heading-wrapper level-${node.tagName}` },
        node,
        {
          type: 'element',
          tagName: 'a',
          properties: {
            class: 'sl-anchor-link',
            href: `#${String(node.properties.id)}`,
          },
          children: [
            structuredClone(icon),
            hastH(
              'span',
              { class: 'sr-only', 'data-pagefind-ignore': true },
              label,
            ),
          ],
        },
      );
      return SKIP;
    });
  };
}
