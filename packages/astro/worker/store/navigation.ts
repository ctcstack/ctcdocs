/**
 * A reader's navigation in a store project (ADR-053): the part of the
 * map's navigation they may read, kept for each set of classes until the
 * map changes, and drawn into the templates the build cut from Starlight's
 * own sidebar and previous and next links (lib/page-shell-build.ts).
 *
 * A folder appears only while it holds a document the reader may read, and
 * no title of one they may not read appears anywhere. A folder's page leads
 * its group, unless a document or folder the reader sees there carries its
 * name, as a Git project's sidebar has it (ADR-035). The templates are
 * filled, never parsed: labels and addresses are written escaped, as text.
 * Web-standard only.
 */
import { keep, recall } from './bounded.js';
import {
  NAVIGATION_TEMPLATE_TOKENS,
  navigationTemplate,
  type NavigationTemplate,
  type NavigationToken,
  type ShellNavigation,
} from '../../lib/page-shell.js';
import { escaped } from '../../lib/text.js';
import type { NavigationNode, StoreView } from './view.js';

/** A group or a link of a reader's navigation. */
type ReaderNode =
  | {
      readonly kind: 'group';
      readonly label: string;
      readonly entries: readonly ReaderNode[];
      /** Its folder's page, which a top-level folder's index is beside. */
      readonly folderPage?: string;
    }
  | ReaderLink;

/** A document's or a folder page's link. */
interface ReaderLink {
  readonly kind: 'link';
  readonly href: string;
  readonly label: string;
  /** What names it for screen readers and the previous and next links. */
  readonly title?: string;
  readonly badge?: { readonly format: string; readonly text: string };
}

/** The part of the navigation one set of classes may read. */
export interface ReaderNavigation {
  readonly nodes: readonly ReaderNode[];
  /** Its links, in the navigation's order. */
  readonly links: readonly ReaderLink[];
  /** What names this tree, for the browser's record of open groups. */
  readonly hash: string;
}

function filtered(
  nodes: readonly NavigationNode[],
  readable: ReadonlySet<string>,
): ReaderNode[] {
  return nodes.flatMap((node): ReaderNode[] => {
    if (node.kind === 'link') {
      return readable.has(node.class)
        ? [
            {
              kind: 'link',
              href: node.href,
              label: node.label,
              ...(node.badge === undefined ? {} : { badge: node.badge }),
            },
          ]
        : [];
    }
    const entries: ReaderNode[] = [];
    let standIn = false;
    for (const entry of node.entries) {
      const kept = filtered([entry], readable);
      if (kept.length > 0) {
        entries.push(...kept);
        standIn ||= entry.kind === 'link' ? entry.landing : entry.namesake;
      }
    }
    if (entries.length === 0) {
      return [];
    }
    const page: ReaderNode[] =
      node.page === undefined || standIn
        ? []
        : [{ kind: 'link', ...node.page }];
    return [
      {
        kind: 'group',
        label: node.label,
        entries: [...page, ...entries],
        ...(node.folderPage === undefined
          ? {}
          : { folderPage: node.folderPage }),
      },
    ];
  });
}

function linksOf(nodes: readonly ReaderNode[]): ReaderLink[] {
  return nodes.flatMap((node) =>
    node.kind === 'link' ? [node] : linksOf(node.entries),
  );
}

/**
 * A short name for a tree's labels and addresses, as Starlight names its
 * sidebar: a browser keeps the groups a reader opened under it, and
 * restores them only on a page with the same tree.
 */
function treeHash(nodes: readonly ReaderNode[]): string {
  let hash = 0;
  const identity = (list: readonly ReaderNode[]): string =>
    list
      .map((node) =>
        node.kind === 'link'
          ? `${node.label}${node.href}`
          : `${node.label}${identity(node.entries)}`,
      )
      .join('');
  const text = identity(nodes);
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash << 5) - hash + text.charCodeAt(index);
    hash |= 0;
  }
  return (hash >>> 0).toString(36).padStart(7, '0');
}

const kept = new WeakMap<StoreView, Map<string, ReaderNavigation>>();

/**
 * The navigation a reader who may read the classes `mayRead` admits is
 * shown, kept for that set of classes for as long as the view lives: a
 * new map makes a new view.
 */
export function readerNavigation(
  view: StoreView,
  mayRead: (cls: string) => boolean,
): ReaderNavigation {
  const readable = view.navigationClasses.filter(mayRead);
  const key = readable.join('\n');
  let byClasses = kept.get(view);
  if (byClasses === undefined) {
    byClasses = new Map();
    kept.set(view, byClasses);
  }
  let found = recall(byClasses, key);
  if (found === undefined) {
    const nodes = filtered(view.navigation, new Set(readable));
    found = { nodes, links: linksOf(nodes), hash: treeHash(nodes) };
    keep(byClasses, key, found);
  }
  return found;
}

/** The templates, each cut at its tokens. */
export interface NavigationTemplates {
  readonly group: NavigationTemplate;
  readonly link: NavigationTemplate;
  readonly badge: NavigationTemplate;
  readonly previous: NavigationTemplate;
  readonly next: NavigationTemplate;
  readonly firstGroup: number;
  readonly links: ShellNavigation['links'];
}

/**
 * The build's templates, each cut at its tokens. A template that holds a
 * token it should not, or lacks one, means the build and this Worker are
 * not of one release.
 */
export function navigationTemplates(
  navigation: ShellNavigation,
): NavigationTemplates {
  const cut = (name: keyof typeof NAVIGATION_TEMPLATE_TOKENS) =>
    navigationTemplate(
      name,
      navigation[name],
      NAVIGATION_TEMPLATE_TOKENS[name],
    );
  if (
    !Number.isSafeInteger(navigation.firstGroup) ||
    navigation.firstGroup < 0
  ) {
    throw new Error("The navigation's first group has no index.");
  }
  return {
    group: cut('group'),
    link: cut('link'),
    badge: cut('badge'),
    previous: cut('previous'),
    next: cut('next'),
    firstGroup: navigation.firstGroup,
    links: navigation.links,
  };
}

/** `template` with each token's value, written as it is given. */
export function fill(
  template: NavigationTemplate,
  values: Readonly<Partial<Record<NavigationToken, string>>>,
): string {
  let text = template.pieces[0] ?? '';
  template.tokens.forEach((token, index) => {
    text += (values[token] ?? '') + (template.pieces[index + 1] ?? '');
  });
  return text;
}

/** A page's navigation, drawn: its tree and its previous and next links. */
export interface DrawnNavigation {
  readonly tree: string;
  readonly previous: string;
  readonly next: string;
  readonly hash: string;
}

/**
 * `navigation` drawn for the page at `current`: its link marked as the
 * current page and the groups that hold it open, as Starlight draws them,
 * with the links to the pages on either side of it.
 */
export function drawNavigation(
  templates: NavigationTemplates,
  navigation: ReaderNavigation,
  current: string,
): DrawnNavigation {
  let index = templates.firstGroup;
  const draw = (
    nodes: readonly ReaderNode[],
  ): { html: string; current: boolean } => {
    let html = '';
    let holdsCurrent = false;
    for (const node of nodes) {
      if (node.kind === 'link') {
        const isCurrent = node.href === current;
        holdsCurrent ||= isCurrent;
        html += fill(templates.link, {
          href: escaped(node.href),
          attributes:
            (isCurrent ? ' aria-current="page"' : '') +
            (node.title === undefined
              ? ''
              : ` aria-label="${escaped(node.title)}"`),
          label: escaped(node.label),
          badge:
            node.badge === undefined
              ? ''
              : fill(templates.badge, {
                  format: escaped(node.badge.format),
                  text: escaped(node.badge.text),
                }),
        });
      } else {
        // A group takes its index before the groups it holds, as in Starlight.
        const own = index;
        index += 1;
        const entries = draw(node.entries);
        holdsCurrent ||= entries.current;
        html += fill(templates.group, {
          open: entries.current ? ' open' : '',
          label: escaped(node.label),
          index: String(own),
          entries: entries.html,
        });
      }
    }
    return { html, current: holdsCurrent };
  };
  const tree = draw(navigation.nodes).html;

  const position = navigation.links.findIndex((link) => link.href === current);
  const sequence = [
    ...templates.links,
    ...navigation.links.map((link) => ({
      href: link.href,
      title: link.title ?? link.label,
    })),
  ];
  const at = position === -1 ? -1 : templates.links.length + position;
  const side = (template: NavigationTemplate, offset: number) => {
    const target = at === -1 ? undefined : sequence[at + offset];
    return target === undefined
      ? ''
      : fill(template, {
          href: escaped(target.href),
          label: escaped(target.title),
        });
  };
  return {
    tree,
    previous: side(templates.previous, -1),
    next: side(templates.next, 1),
    hash: navigation.hash,
  };
}
