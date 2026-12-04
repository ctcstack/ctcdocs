/**
 * A store project's corpus as its home page and full index list it
 * (ADR-053, ADR-017): the documents of the navigation, grouped by their
 * top-level folder, most recently edited first, as a Git project's
 * `lib/corpus.ts` reads them from its build.
 *
 * It is drawn from the map's navigation alone, which lists exactly the
 * documents the site serves, in their order, each with the class that
 * decides it. A reader's corpus is the part of it they may read, kept for
 * each set of classes until the map changes: a group appears only while it
 * holds a document they may read, and is counted, dated, described and
 * ordered by those alone. Web-standard only.
 */
import { ROOT_FOLDER_LABEL } from '@ctcstack/ctcdocs-core';
import type { MapDocument, StoreMap } from '@ctcstack/ctcdocs-sync/store';

import { folderAnchorHref, folderAnchorId } from '../../lib/folder-anchor.js';
import { oneLine } from '../../lib/text.js';
import type { NavigationNode } from './view.js';

/** A served document, as the corpus lists it. */
export interface CorpusRow {
  readonly href: string;
  readonly title: string;
  readonly format: MapDocument['format'];
  /** When it was last edited in Drive, as an ISO date and time. */
  readonly modified: string;
  readonly description?: string;
  readonly class: string;
  /** Its group, an index of `StoreCorpus.groups`, and the group's name. */
  readonly group: number;
  readonly folder: string;
  /** Its folders below its group's, as the full index names them. */
  readonly qualifier?: string;
  /** Whether it speaks for its group: it has a landing title or its name. */
  readonly landing: boolean;
  /** Where the navigation lists it, which orders the groups. */
  readonly position: number;
}

/** A top-level folder's group, or the root's documents'. */
interface CorpusGroupFacts {
  readonly label: string;
  /** Its heading's anchor in the full index. */
  readonly id: string;
  /** Its folder's page, or its heading in the full index. */
  readonly href: string;
}

export interface StoreCorpus {
  readonly groups: readonly CorpusGroupFacts[];
  /** Every row, most recently edited first. */
  readonly rows: readonly CorpusRow[];
  /** Every class a row is decided by, sorted. */
  readonly classes: readonly string[];
}

/**
 * Most recently edited first, then by title and address, so the order
 * depends on nothing but the map. The collation locale is pinned.
 */
function byRecency(left: CorpusRow, right: CorpusRow): number {
  const edited =
    new Date(right.modified).getTime() - new Date(left.modified).getTime();
  return (
    edited ||
    left.title.localeCompare(right.title, 'en') ||
    (left.href < right.href ? -1 : left.href > right.href ? 1 : 0)
  );
}

/** The corpus of a map, from the navigation it draws. */
export function storeCorpus(
  map: StoreMap,
  navigation: readonly NavigationNode[],
  landingTitles: readonly string[],
): StoreCorpus {
  const byHref = new Map<string, MapDocument>(
    Object.values(map.documents).map((document) => [
      `/${document.address}/`,
      document,
    ]),
  );
  const landing = landingTitles.map((title) => title.toLowerCase());
  const groups: CorpusGroupFacts[] = [];
  const groupOf = new Map<string, number>();
  const rows: CorpusRow[] = [];
  let position = 0;

  const collect = (
    nodes: readonly NavigationNode[],
    group: number,
    label: string,
    below: readonly string[],
  ) => {
    for (const node of nodes) {
      if (node.kind === 'group') {
        collect(node.entries, group, label, [...below, node.label]);
        continue;
      }
      const document = byHref.get(node.href);
      if (document === undefined) {
        continue;
      }
      const description = oneLine(document.description);
      const title = document.title.trim().toLowerCase();
      rows.push({
        href: node.href,
        title: document.title,
        format: document.format,
        modified: new Date(document.modified).toISOString(),
        ...(description === undefined ? {} : { description }),
        class: node.class,
        group,
        folder: label,
        ...(below.length === 0 ? {} : { qualifier: below.join(' / ') }),
        landing: landing.includes(title) || title === label.toLowerCase(),
        position: position++,
      });
    }
  };

  /*
   * Groups are named as a Git project names them, so two top-level folders
   * of one name are one group, led by the first one's page, and the
   * documents at the Drive root are one group under a heading that is no
   * folder's, which points at its place in the full index.
   */
  const groupNamed = (label: string, page: string | undefined): number => {
    let group = groupOf.get(label);
    if (group === undefined) {
      group = groups.length;
      groupOf.set(label, group);
      groups.push({
        label,
        id: folderAnchorId(label),
        href: page ?? folderAnchorHref(label),
      });
    } else if (page !== undefined) {
      const found = groups[group];
      if (found !== undefined && found.href === folderAnchorHref(found.label)) {
        groups[group] = { ...found, href: page };
      }
    }
    return group;
  };
  for (const node of navigation) {
    if (node.kind === 'group') {
      collect(
        node.entries,
        groupNamed(node.label, node.folderPage),
        node.label,
        [],
      );
    } else {
      collect(
        [node],
        groupNamed(ROOT_FOLDER_LABEL, undefined),
        ROOT_FOLDER_LABEL,
        [],
      );
    }
  }
  rows.sort(byRecency);
  return {
    groups,
    rows,
    classes: [...new Set(rows.map((row) => row.class))].sort(),
  };
}

/** A group of a reader's corpus. */
interface ReaderGroup {
  readonly facts: CorpusGroupFacts;
  /** The rows the reader may read, most recently edited first. */
  readonly rows: readonly CorpusRow[];
  /** What the group says of itself, from a row the reader may read. */
  readonly description?: string;
}

/** The part of the corpus a reader may read. */
export interface ReaderCorpus {
  /** Their rows, most recently edited first. */
  readonly rows: readonly CorpusRow[];
  /** Their groups, in the navigation's order of the rows they may read. */
  readonly groups: readonly ReaderGroup[];
}

const kept = new WeakMap<StoreCorpus, Map<string, ReaderCorpus>>();

/**
 * The corpus a reader who may read the classes `mayRead` admits is shown,
 * kept for that set of classes for as long as the corpus lives: a new map
 * makes a new one.
 */
export function readerCorpus(
  corpus: StoreCorpus,
  mayRead: (cls: string) => boolean,
): ReaderCorpus {
  const readable = corpus.classes.filter(mayRead);
  const key = readable.join('\n');
  let byClasses = kept.get(corpus);
  if (byClasses === undefined) {
    byClasses = new Map();
    kept.set(corpus, byClasses);
  }
  let found = byClasses.get(key);
  if (found === undefined) {
    const classes = new Set(readable);
    const rows = corpus.rows.filter((row) => classes.has(row.class));
    // Each group's rows, and where the first of them stands in the navigation.
    const grouped = new Map<number, { rows: CorpusRow[]; first: number }>();
    for (const row of rows) {
      const group = grouped.get(row.group);
      if (group === undefined) {
        grouped.set(row.group, { rows: [row], first: row.position });
      } else {
        group.rows.push(row);
        group.first = Math.min(group.first, row.position);
      }
    }
    const groups = [...grouped.entries()]
      .sort(([, left], [, right]) => left.first - right.first)
      .map(([index, { rows: list }]): ReaderGroup => {
        const facts = corpus.groups[index] as CorpusGroupFacts;
        // The newest landing row the reader may read speaks for the group.
        const description = list.find((row) => row.landing)?.description;
        return description === undefined
          ? { facts, rows: list }
          : { facts, rows: list, description };
      });
    found = { rows, groups };
    byClasses.set(key, found);
  }
  return found;
}
