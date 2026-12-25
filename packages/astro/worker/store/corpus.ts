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
import { keep, recall } from './bounded.js';
import { ROOT_FOLDER_LABEL } from '@ctcstack/ctcdocs-core/navigation';
import type {
  DocumentLabels,
  MapDocument,
  StoreMap,
} from '@ctcstack/ctcdocs-sync/store';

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
  /** The first of those folders, which the full index is filtered by. */
  readonly subfolder?: string;
  /** What it says of itself (ADR-061), which the index is filtered by too. */
  readonly labels?: DocumentLabels;
  /** Whether it speaks for its group: it has a landing title or its name. */
  readonly landing: boolean;
  /** Where the navigation lists it, which orders the groups. */
  readonly position: number;
  /**
   * Its top-level folder's page, which every reader of the row may open:
   * a folder's page is read by the readers of the documents below it.
   */
  readonly page?: string;
}

/** A top-level folder's group, or the root's documents'. */
interface CorpusGroupFacts {
  readonly label: string;
  /** Its heading's anchor in the full index. */
  readonly id: string;
  /** Its heading in the full index, where a group without a page leads. */
  readonly anchor: string;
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
    page: string | undefined,
    below: readonly string[],
  ) => {
    for (const node of nodes) {
      if (node.kind === 'group') {
        collect(node.entries, group, label, page, [...below, node.label]);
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
        ...(below[0] === undefined
          ? {}
          : { qualifier: below.join(' / '), subfolder: below[0] }),
        ...(document.labels === undefined ? {} : { labels: document.labels }),
        landing: landing.includes(title) || title === label.toLowerCase(),
        position: position++,
        ...(page === undefined ? {} : { page }),
      });
    }
  };

  /*
   * Groups are named as a Git project names them, so two top-level folders
   * of one name are one group, and the documents at the Drive root are one
   * group under a heading that is no folder's. Which folder's page a group
   * leads to is the reader's (`readerCorpus`).
   */
  const groupNamed = (label: string): number => {
    let group = groupOf.get(label);
    if (group === undefined) {
      group = groups.length;
      groupOf.set(label, group);
      groups.push({
        label,
        id: folderAnchorId(label),
        anchor: folderAnchorHref(label),
      });
    }
    return group;
  };
  for (const node of navigation) {
    if (node.kind === 'group') {
      collect(
        node.entries,
        groupNamed(node.label),
        node.label,
        node.folderPage,
        [],
      );
    } else {
      collect(
        [node],
        groupNamed(ROOT_FOLDER_LABEL),
        ROOT_FOLDER_LABEL,
        undefined,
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
  /**
   * Where its card leads: the page of the first of its folders the reader
   * may open, in the navigation's order, or its heading in the full index.
   */
  readonly href: string;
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
  let found = recall(byClasses, key);
  if (found === undefined) {
    const classes = new Set(readable);
    const rows = corpus.rows.filter((row) => classes.has(row.class));
    // Each group's rows, where the first of them stands in the navigation,
    // and the page of the first of them that has one.
    interface Grouped {
      rows: CorpusRow[];
      first: number;
      paged: number;
      page?: string;
    }
    const grouped = new Map<number, Grouped>();
    for (const row of rows) {
      let group = grouped.get(row.group);
      if (group === undefined) {
        group = { rows: [], first: Infinity, paged: Infinity };
        grouped.set(row.group, group);
      }
      group.rows.push(row);
      group.first = Math.min(group.first, row.position);
      if (row.page !== undefined && row.position < group.paged) {
        group.paged = row.position;
        group.page = row.page;
      }
    }
    const groups = [...grouped.entries()]
      .sort(([, left], [, right]) => left.first - right.first)
      .map(([index, group]): ReaderGroup => {
        const facts = corpus.groups[index] as CorpusGroupFacts;
        const list = group.rows;
        const href = group.page ?? facts.anchor;
        // The newest landing row the reader may read speaks for the group.
        const description = list.find((row) => row.landing)?.description;
        return description === undefined
          ? { facts, href, rows: list }
          : { facts, href, rows: list, description };
      });
    found = { rows, groups };
    keep(byClasses, key, found);
  }
  return found;
}
