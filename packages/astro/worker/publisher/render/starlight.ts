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
import { fromHtml } from 'hast-util-from-html';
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

/** The Starlight release these transforms are ported from. */
export const STARLIGHT_PORTED = '0.41.5';

/** Starlight's icons the transforms draw, by name. */
export const STARLIGHT_ICONS = {
  information:
    '<path d="M12 11a1 1 0 0 0-1 1v4a1 1 0 0 0 2 0v-4a1 1 0 0 0-1-1Zm.38-3.92a1 1 0 0 0-.76 0 1 1 0 0 0-.33.21 1.15 1.15 0 0 0-.21.33 1 1 0 0 0 .21 1.09c.097.088.209.16.33.21A1 1 0 0 0 13 8a1.05 1.05 0 0 0-.29-.71 1 1 0 0 0-.33-.21ZM12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16.001A8 8 0 0 1 12 20Z"/>',
  rocket:
    '<path fill-rule="evenodd" d="M1.44 8.855v-.001l3.527-3.516c.34-.344.802-.541 1.285-.548h6.649l.947-.947c3.07-3.07 6.207-3.072 7.62-2.868a1.821 1.821 0 0 1 1.557 1.557c.204 1.413.203 4.55-2.868 7.62l-.946.946v6.649a1.845 1.845 0 0 1-.549 1.286l-3.516 3.528a1.844 1.844 0 0 1-3.11-.944l-.858-4.275-4.52-4.52-2.31-.463-1.964-.394A1.847 1.847 0 0 1 .98 10.693a1.843 1.843 0 0 1 .46-1.838Zm5.379 2.017-3.873-.776L6.32 6.733h4.638l-4.14 4.14Zm8.403-5.655c2.459-2.46 4.856-2.463 5.89-2.33.134 1.035.13 3.432-2.329 5.891l-6.71 6.71-3.561-3.56 6.71-6.711Zm-1.318 15.837-.776-3.873 4.14-4.14v4.639l-3.364 3.374Z" clip-rule="evenodd"/><path d="M9.318 18.345a.972.972 0 0 0-1.86-.561c-.482 1.435-1.687 2.204-2.934 2.619a8.22 8.22 0 0 1-1.23.302c.062-.365.157-.79.303-1.229.415-1.247 1.184-2.452 2.62-2.935a.971.971 0 1 0-.62-1.842c-.12.04-.236.084-.35.13-2.02.828-3.012 2.588-3.493 4.033a10.383 10.383 0 0 0-.51 2.845l-.001.016v.063c0 .536.434.972.97.972H2.24a7.21 7.21 0 0 0 .878-.065c.527-.063 1.248-.19 2.02-.447 1.445-.48 3.205-1.472 4.033-3.494a5.828 5.828 0 0 0 .147-.407Z"/>',
  warning:
    '<path d="M12 16a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm10.67 1.47-8.05-14a3 3 0 0 0-5.24 0l-8 14A3 3 0 0 0 3.94 22h16.12a3 3 0 0 0 2.61-4.53Zm-1.73 2a1 1 0 0 1-.88.51H3.94a1 1 0 0 1-.88-.51 1 1 0 0 1 0-1l8-14a1 1 0 0 1 1.78 0l8.05 14a1 1 0 0 1 .05 1.02v-.02ZM12 8a1 1 0 0 0-1 1v4a1 1 0 0 0 2 0V9a1 1 0 0 0-1-1Z"/>',
  error:
    '<path d="M12 7a1 1 0 0 0-1 1v4a1 1 0 0 0 2 0V8a1 1 0 0 0-1-1Zm0 8a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm9.71-7.44-5.27-5.27a1.05 1.05 0 0 0-.71-.29H8.27a1.05 1.05 0 0 0-.71.29L2.29 7.56a1.05 1.05 0 0 0-.29.71v7.46c.004.265.107.518.29.71l5.27 5.27c.192.183.445.286.71.29h7.46a1.05 1.05 0 0 0 .71-.29l5.27-5.27a1.05 1.05 0 0 0 .29-.71V8.27a1.05 1.05 0 0 0-.29-.71ZM20 15.31 15.31 20H8.69L4 15.31V8.69L8.69 4h6.62L20 8.69v6.62Z"/>',
  'link-alt':
    '<path d="m12.11 15.39-3.88 3.88a2.52 2.52 0 0 1-3.5 0 2.47 2.47 0 0 1 0-3.5l3.88-3.88a1 1 0 1 0-1.42-1.42l-3.88 3.89a4.48 4.48 0 0 0 6.33 6.33l3.89-3.88a1 1 0 0 0-1.42-1.42m8.58-12.08a4.49 4.49 0 0 0-6.33 0l-3.89 3.88a1 1 0 1 0 1.42 1.42l3.88-3.88a2.52 2.52 0 0 1 3.5 0 2.47 2.47 0 0 1 0 3.5l-3.88 3.88a1 1 0 0 0 0 1.42 1 1 0 0 0 1.42 0l3.88-3.89a4.49 4.49 0 0 0 0-6.33M8.83 15.17a1 1 0 0 0 .71.29 1 1 0 0 0 .71-.29l4.92-4.92a1 1 0 1 0-1.42-1.42l-4.92 4.92a1 1 0 0 0 0 1.42"/>',
} as const;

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

function iconChildren(icon: string): ElementContent[] {
  const svg = fromHtml(`<svg>${icon}</svg>`, {
    fragment: true,
    space: 'svg',
  }).children[0] as Element;
  return svg.children;
}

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
