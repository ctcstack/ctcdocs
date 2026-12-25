/**
 * What a store's map means for the gate (ADR-053): every path the site
 * answers from the bucket, the class it is decided by, and what serves it.
 *
 * A document's class names rules; the configuration the Worker was deployed
 * with turns them into groups (`deployedAccess`), so a group it does not
 * name admits no one and a document whose class does not match its place is
 * read by admins only. The readers it finds are written as the classes the
 * gate already decides (`decide.ts`): every member is the members class,
 * no group is the admins class, and any other set of groups is a class of
 * its own, named by the store's class.
 *
 * A file shown by several documents takes all of their classes, and is
 * admitted for any of them, as an image shown on several pages is in a
 * Git project. So does a folder's page, by the documents below it that are
 * served: it is read by whoever may read one of them, and a folder without
 * one has no page. Web-standard only.
 */
import {
  deployedAccess,
  EVERY_MEMBER,
  mdKey,
  type AccessRules,
  type MapDocument,
  type Readers,
  type StoreMap,
} from '@ctcstack/ctcdocs-sync/store';

import {
  compareOrderedSiblings,
  isLandingTitle,
  type OrderedSibling,
  ROOT_FOLDER_LABEL,
} from '@ctcstack/ctcdocs-core/navigation';
import {
  agentDocumentFormat,
  DOCUMENT_FORMAT_BADGES,
} from '@ctcstack/ctcdocs-core/document-format';

import { normalizeFolderName } from '../../lib/folder-anchor.js';
import { oneLine } from '../../lib/text.js';
import {
  drivePlayerUrl,
  mediaShape,
  pdfFactsLabel,
  sourceLabel,
} from '../../lib/format-frames.js';
import {
  SITE_SHELL_ADDRESSES,
  type PageShellKind,
} from '../../lib/page-shell.js';
import type { CatalogDocument } from '../agents/documents.js';
import { storeCorpus, type StoreCorpus } from './corpus.js';
import type { FolderFacts, PageFacts, TrailFolder } from './page.js';
import {
  ADMINS_CLASS,
  MEMBERS_CLASS,
  PERMANENT_LINK_PREFIX,
  type FileClass,
} from '../access-map.js';

/** What answers a path the map names. */
type StoreTarget =
  /**
   * A document's page, assembled from its parts, while the publish has
   * rendered them, and the facts its header shows.
   */
  | {
      readonly kind: 'page';
      readonly parts: string | undefined;
      readonly facts: PageFacts;
    }
  /** A document's Markdown projection, served while it carries `hash`. */
  | {
      readonly kind: 'markdown';
      readonly key: string;
      readonly hash: string;
    }
  /** An image or file a document shows. */
  | { readonly kind: 'file'; readonly key: string }
  /**
   * An `llms.txt` index (ADR-033) of what the reader may read: the site's,
   * or a top-level folder's, which `path` names.
   */
  | { readonly kind: 'index'; readonly path: string }
  /** The home page or the full index, which list the reader's corpus. */
  | { readonly kind: 'home' }
  | { readonly kind: 'documents' }
  /** A folder's page, which lists what the folder holds (`listings`). */
  | {
      readonly kind: 'folder';
      readonly folder: string;
      readonly facts: FolderFacts;
    }
  /** A permanent link or an old address, to where the document is now. */
  | { readonly kind: 'redirect'; readonly location: string };

export interface StoreEntry {
  readonly class: FileClass;
  readonly target: StoreTarget;
}

/**
 * The navigation as the map draws it for every reader: each folder's
 * folders and documents in the navigation's order, each document with the
 * class it is decided by. A reader's is the part of it they may read
 * (`navigation.ts`).
 */
export type NavigationNode =
  | {
      readonly kind: 'group';
      readonly label: string;
      readonly entries: readonly NavigationNode[];
      /**
       * The folder's page, which leads its group unless an entry the reader
       * sees stands in for it (ADR-035): `title` names its folder too.
       */
      readonly page?: {
        readonly href: string;
        readonly label: string;
        readonly title: string;
      };
      /** Whether its label is the page's, so it stands in for its parent's. */
      readonly namesake: boolean;
      /**
       * The folder page's address, whether or not it leads the group: a
       * top-level folder's own `llms.txt` is found beside it.
       */
      readonly folderPage?: string;
    }
  | {
      readonly kind: 'link';
      readonly href: string;
      readonly label: string;
      /** The mark of a page that is not a Google Doc, as its format names it. */
      readonly badge?: { readonly format: string; readonly text: string };
      readonly class: string;
      /** Whether its title is a landing title, so it stands in for its folder's page. */
      readonly landing: boolean;
    };

/** A row of a folder's listing, in the navigation's order. */
export type ListingEntry =
  | {
      readonly kind: 'folder';
      readonly href: string;
      readonly label: string;
      /** How many served documents below it each class decides. */
      readonly counts: ReadonlyMap<string, number>;
    }
  | {
      readonly kind: 'document';
      readonly href: string;
      readonly label: string;
      readonly format: MapDocument['format'];
      readonly description?: string;
      readonly modified: string;
      readonly class: string;
    };

/** A served document, as an `llms.txt` index lists it. */
interface IndexedEntry {
  readonly title: string;
  readonly description: string | undefined;
  readonly format: MapDocument['format'];
}

/** How the project draws its navigation: the build's copy of its settings. */
export interface ViewNavigation {
  /** The landing titles, which order a folder and name its page's link. */
  readonly landingTitles: readonly string[];
  /** Whether a folder has a page (`navigation.sectionIndexPages`). */
  readonly folderPages: boolean;
}

export interface StoreView {
  /** Whether Drive decides who reads each document (ADR-059). */
  readonly fromDrive: boolean;
  /**
   * When Drive decides: each document Drive is asked about, short ID to
   * Google file ID; only one whose class is its own (ADR-059).
   */
  readonly driveFiles: ReadonlyMap<string, string>;
  /** The readers of each class the entries name beyond members and admins. */
  readonly classes: Readonly<
    Record<string, { readonly id: string; readonly readers: Readers }>
  >;
  /** By canonical path, as `canonicalPath` gives it. */
  readonly entries: ReadonlyMap<string, StoreEntry>;
  /** The groups of the navigation, the root's documents first. */
  readonly navigation: readonly NavigationNode[];
  /** Every class a document of the navigation is decided by, sorted. */
  readonly navigationClasses: readonly string[];
  /** The rows of each folder's page, by the folder's ID. */
  readonly listings: ReadonlyMap<string, readonly ListingEntry[]>;
  /** Each served document, by its address, as an index lists it. */
  readonly indexed: ReadonlyMap<string, IndexedEntry>;
  /** The documents the home page and the full index list. */
  readonly corpus: StoreCorpus;
  /**
   * Every document as the MCP server lists it, by short ID: decided by the
   * class its page is, and indexed under the store class its `md/` object
   * carries (ADR-053).
   */
  readonly agents: ReadonlyMap<string, CatalogDocument>;
  /** The company facts the map names (ADR-060). */
  readonly companyFacts?: { readonly object: string; readonly sheet: string };
}

/** Where the site's `llms.txt` is served. */
const SITE_INDEX = '/llms.txt';

/** The class prefix that keeps a store class apart from a build's. */
const STORE_CLASS_PREFIX = 'store-';

/** The gate's class for a document read by `readers`. */
function gateClass(readers: Readers, storeClass: string): string {
  if (readers === EVERY_MEMBER) {
    return MEMBERS_CLASS;
  }
  return readers.length === 0
    ? ADMINS_CLASS
    : `${STORE_CLASS_PREFIX}${storeClass}`;
}

/**
 * What gives a folder and the folders above it, from the top, below the
 * root, each worked out once. A chain longer than the folders, which only
 * a broken map has, stops.
 */
function folderChains(map: StoreMap): (folder: string) => readonly string[] {
  const limit = Object.keys(map.folders).length;
  const chains = new Map<string, readonly string[]>();
  return (folder) => {
    let chain = chains.get(folder);
    if (chain === undefined) {
      const found: string[] = [];
      let id = folder;
      while (id !== map.root && found.length < limit) {
        const parent = Object.hasOwn(map.folders, id)
          ? map.folders[id]
          : undefined;
        if (parent === undefined) {
          break;
        }
        found.unshift(id);
        id = parent.parent;
      }
      chain = found;
      chains.set(folder, chain);
    }
    return chain;
  };
}

/** The shell a document's page is placed in: the one with its frame. */
function shellKind(document: MapDocument): PageShellKind {
  switch (document.format) {
    case 'google-doc':
      return 'document';
    case 'sheet':
      return 'sheet';
    case 'pdf':
      return document.pdf?.file === undefined ? 'pdf-large' : 'pdf';
    case 'video':
      return document.media?.vids ? 'vids' : 'video';
    case 'audio':
      return 'audio';
  }
}

/** What a document's frame shows, as the map holds it. */
function frameFacts(
  document: MapDocument,
): Pick<PageFacts, 'pdfFile' | 'pdfFacts' | 'mediaPlayer' | 'mediaShape'> {
  const { pdf, media } = document;
  return {
    ...(pdf === undefined
      ? {}
      : {
          // A stored file is served at its key, as the renderer links it.
          ...(pdf.file === undefined ? {} : { pdfFile: `/${pdf.file}` }),
          pdfFacts: pdfFactsLabel(pdf.bytes, pdf.pages),
        }),
    ...(media === undefined || media.vids
      ? {}
      : {
          mediaPlayer: drivePlayerUrl(document.googleFileId),
          mediaShape: mediaShape(media.width, media.height),
        }),
  };
}

/** A folder's or a served document's place among its siblings. */
type Child =
  | { readonly kind: 'folder'; readonly id: string }
  | { readonly kind: 'document'; readonly shortId: string };

/**
 * Each folder's folders and served documents, in the order the project's
 * landing titles and its editors' numbers give, as a Git project's sidebar
 * and folder pages have them.
 */
function orderedChildren(
  map: StoreMap,
  landingTitles: readonly string[],
): Map<string, Child[]> {
  const siblings = new Map<
    string,
    { child: Child; sibling: OrderedSibling }[]
  >();
  const add = (parent: string, child: Child, sibling: OrderedSibling) => {
    const found = siblings.get(parent) ?? [];
    found.push({ child, sibling });
    siblings.set(parent, found);
  };
  for (const [id, folder] of Object.entries(map.folders)) {
    add(
      folder.parent,
      { kind: 'folder', id },
      { id, kind: 'folder', order: folder.order, label: folder.label },
    );
  }
  for (const [shortId, document] of Object.entries(map.documents)) {
    if (document.parts !== undefined) {
      add(
        document.folder,
        { kind: 'document', shortId },
        {
          id: document.googleFileId,
          kind: 'document',
          order: document.order,
          label: document.title,
        },
      );
    }
  }
  return new Map(
    [...siblings].map(([parent, found]) => [
      parent,
      found
        .sort((left, right) =>
          compareOrderedSiblings(left.sibling, right.sibling, landingTitles),
        )
        .map(({ child }) => child),
    ]),
  );
}

/**
 * How many served documents below each folder each class decides: a
 * folder's page is read by these classes, and its row counts for a reader
 * the documents they may read.
 */
function folderCounts(
  map: StoreMap,
  chainOf: (folder: string) => readonly string[],
  classOf: ReadonlyMap<string, string>,
): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>();
  for (const [shortId, document] of Object.entries(map.documents)) {
    const cls = classOf.get(shortId);
    if (document.parts === undefined || cls === undefined) {
      continue;
    }
    // A folder a broken map lists twice in a chain counts once.
    for (const id of new Set(chainOf(document.folder))) {
      const found = counts.get(id) ?? new Map<string, number>();
      found.set(cls, (found.get(cls) ?? 0) + 1);
      counts.set(id, found);
    }
  }
  return counts;
}

/**
 * The navigation of `map`, as a Git project's generated sidebar has it: the
 * root's folders, each with its page, then its folders and documents in
 * their order, after a group of the root's own documents. A document is
 * listed once its page is served, and a folder while it holds one.
 */
function mapNavigation(
  map: StoreMap,
  children: ReadonlyMap<string, readonly Child[]>,
  classOf: ReadonlyMap<string, string>,
  pages: ReadonlyMap<string, string>,
  landingTitles: readonly string[],
): NavigationNode[] {
  const [pageLabel] = landingTitles;
  const link = (shortId: string): NavigationNode => {
    const document = map.documents[shortId] as MapDocument;
    const badge = DOCUMENT_FORMAT_BADGES[document.format];
    return {
      kind: 'link',
      href: `/${document.address}/`,
      label: document.title,
      ...(badge === undefined
        ? {}
        : { badge: { format: document.format, text: badge } }),
      class: classOf.get(shortId) ?? ADMINS_CLASS,
      landing: isLandingTitle(document.title, landingTitles),
    };
  };
  const visited = new Set<string>();
  const group = (id: string): NavigationNode | undefined => {
    const folder = map.folders[id];
    // A folder met twice, which only a broken map has, is listed once.
    if (folder === undefined || visited.has(id)) {
      return undefined;
    }
    visited.add(id);
    const entries = (children.get(id) ?? []).flatMap(
      (child) =>
        (child.kind === 'folder' ? group(child.id) : link(child.shortId)) ?? [],
    );
    if (entries.length === 0) {
      return undefined;
    }
    const label = normalizeFolderName(folder.label);
    const href = pages.get(id);
    return {
      kind: 'group',
      label,
      entries,
      ...(href === undefined || pageLabel === undefined
        ? {}
        : {
            page: { href, label: pageLabel, title: `${label}: ${pageLabel}` },
          }),
      namesake:
        pageLabel !== undefined && isLandingTitle(folder.label, [pageLabel]),
      ...(href === undefined ? {} : { folderPage: href }),
    };
  };

  const rootChildren = children.get(map.root) ?? [];
  const groups = rootChildren.flatMap((child) =>
    child.kind === 'folder' ? (group(child.id) ?? []) : [],
  );
  const rootDocuments = rootChildren.flatMap((child) =>
    child.kind === 'document' ? [link(child.shortId)] : [],
  );
  return rootDocuments.length === 0
    ? groups
    : [
        {
          kind: 'group',
          label: ROOT_FOLDER_LABEL,
          entries: rootDocuments,
          namesake: false,
        },
        ...groups,
      ];
}

/**
 * The rows of each folder's page: its folders that have a page, and its
 * served documents, in their order.
 */
function folderListings(
  map: StoreMap,
  children: ReadonlyMap<string, readonly Child[]>,
  classOf: ReadonlyMap<string, string>,
  counts: ReadonlyMap<string, ReadonlyMap<string, number>>,
  pages: ReadonlyMap<string, string>,
): Map<string, ListingEntry[]> {
  const listings = new Map<string, ListingEntry[]>();
  for (const id of pages.keys()) {
    listings.set(
      id,
      (children.get(id) ?? []).flatMap((child): ListingEntry[] => {
        if (child.kind === 'folder') {
          const href = pages.get(child.id);
          const found = counts.get(child.id);
          return href === undefined || found === undefined
            ? []
            : [
                {
                  kind: 'folder',
                  href,
                  label: map.folders[child.id]?.label ?? '',
                  counts: found,
                },
              ];
        }
        const document = map.documents[child.shortId] as MapDocument;
        const description = oneLine(document.description);
        return [
          {
            kind: 'document',
            href: `/${document.address}/`,
            label: document.title,
            format: document.format,
            ...(description === undefined ? {} : { description }),
            modified: document.modified,
            class: classOf.get(child.shortId) ?? ADMINS_CLASS,
          },
        ];
      }),
    );
  }
  return listings;
}

/** A single class, or the sorted classes any of which admits a reader. */
function anyOf(classes: Iterable<string>): FileClass {
  const sorted = [...classes].sort();
  return sorted.length === 1 ? (sorted[0] ?? ADMINS_CLASS) : sorted;
}

/**
 * The view of `map` under the deployed `access` section, its navigation
 * drawn as the project's `navigation` settings say.
 */
export function storeView(
  map: StoreMap,
  access: AccessRules | undefined,
  navigation: ViewNavigation,
): StoreView {
  const deployed = deployedAccess(
    { root: map.root, folders: map.folders },
    access,
  );
  const classes: Record<string, { id: string; readers: Readers }> = {};
  const entries = new Map<string, StoreEntry>();
  const fileClasses = new Map<string, Set<string>>();
  const pageClass = new Map<string, { address: string; class: string }>();
  const classOf = new Map<string, string>();
  const driveFiles = new Map<string, string>();

  for (const [shortId, document] of Object.entries(map.documents)) {
    const storeClass = Object.hasOwn(map.classes, document.class)
      ? map.classes[document.class]
      : undefined;
    // A Drive class admits its own document's reader, so filed under
    // another document it would invent readers: admins only (ADR-059).
    const readers =
      access?.source === 'drive' && storeClass?.document !== shortId
        ? []
        : deployed.readers(document.folder, storeClass);
    if (access?.source === 'drive' && storeClass?.document === shortId) {
      driveFiles.set(shortId, document.googleFileId);
    }
    const cls = gateClass(readers, document.class);
    if (cls.startsWith(STORE_CLASS_PREFIX)) {
      // Every document of a class that matches its place has its readers.
      classes[cls] = { id: cls, readers };
    }
    classOf.set(shortId, cls);
    pageClass.set(shortId, { address: document.address, class: cls });
  }

  /*
   * A folder has a page while the project draws them and it holds a served
   * document, so a reader of a document may open every folder above it.
   */
  const chainOf = folderChains(map);
  const counts = folderCounts(map, chainOf, classOf);
  const pages = new Map<string, string>();
  if (navigation.folderPages) {
    for (const [id, folder] of Object.entries(map.folders)) {
      if (
        folder.address !== undefined &&
        folder.shortId !== undefined &&
        counts.has(id)
      ) {
        pages.set(id, `/${folder.address}/`);
      }
    }
  }
  const trail = (folder: string): TrailFolder[] =>
    chainOf(folder).map((id) => {
      const href = pages.get(id);
      // As a Git project's trail names it, without a trailing slash.
      const label = normalizeFolderName(map.folders[id]?.label ?? '');
      return href === undefined ? { label } : { label, href };
    });

  const agents = new Map<string, CatalogDocument>();
  for (const [shortId, document] of Object.entries(map.documents)) {
    const cls = classOf.get(shortId) ?? ADMINS_CLASS;
    const pdfPages = document.pdf?.pages;
    agents.set(shortId, {
      id: shortId,
      title: document.title,
      markdown: `/${document.address}/index.md`,
      modified: document.modified,
      // As a Git project's catalog names them: each folder's own label.
      path: chainOf(document.folder).map((id) => map.folders[id]?.label ?? ''),
      source: document.source === '' ? null : document.source,
      format: agentDocumentFormat(document.format),
      ...(document.format === 'pdf' && typeof pdfPages === 'number'
        ? { pages: pdfPages }
        : {}),
      characters: document.characters,
      hash: document.md,
      class: cls,
      indexClass: document.class,
      ...(document.labels === undefined ? {} : { labels: document.labels }),
      ...(document.facts === undefined ? {} : { facts: document.facts }),
    });
    entries.set(`/${document.address}/`, {
      class: cls,
      target: {
        kind: 'page',
        parts: document.parts,
        facts: {
          kind: shellKind(document),
          title: document.title,
          modified: document.modified,
          address: document.address,
          shortId,
          ...(document.labels === undefined ? {} : { labels: document.labels }),
          trail: trail(document.folder),
          source: document.source,
          sourceLabel: sourceLabel(document.format, {
            // A spreadsheet that records no fact: its address says, as the
            // build reads it.
            googleSheet:
              document.sheet?.googleSheet ??
              document.source.startsWith(
                'https://docs.google.com/spreadsheets/',
              ),
            vids: document.media?.vids,
          }),
          ...frameFacts(document),
        },
      },
    });
    entries.set(`/${document.address}/index.md`, {
      class: cls,
      target: { kind: 'markdown', key: mdKey(shortId), hash: document.md },
    });
    for (const key of document.files) {
      const found = fileClasses.get(key) ?? new Set<string>();
      found.add(cls);
      fileClasses.set(key, found);
    }
  }

  for (const [key, found] of fileClasses) {
    entries.set(`/${key}`, {
      class: anyOf(found),
      target: { kind: 'file', key },
    });
  }

  const redirect = (path: string, location: string, cls: FileClass) => {
    // A path a document answers is never taken over by a redirect.
    if (!entries.has(path)) {
      entries.set(path, { class: cls, target: { kind: 'redirect', location } });
    }
  };
  for (const [shortId, page] of pageClass) {
    redirect(
      `${PERMANENT_LINK_PREFIX}${shortId}/`,
      `/${page.address}/`,
      page.class,
    );
  }
  for (const [address, shortId] of Object.entries(map.redirects)) {
    const page = pageClass.get(shortId);
    if (page !== undefined) {
      redirect(`/${address}/`, `/${page.address}/`, page.class);
    }
  }

  for (const [id, href] of pages) {
    const folder = map.folders[id];
    if (folder?.address === undefined || folder.shortId === undefined) {
      continue;
    }
    const cls = anyOf(counts.get(id)?.keys() ?? []);
    if (!entries.has(href)) {
      entries.set(href, {
        class: cls,
        target: {
          kind: 'folder',
          folder: id,
          facts: {
            title: folder.label,
            address: folder.address,
            shortId: folder.shortId,
            trail: trail(folder.parent),
          },
        },
      });
    }
    redirect(`${PERMANENT_LINK_PREFIX}${folder.shortId}/`, href, cls);
  }

  const children = orderedChildren(map, navigation.landingTitles);

  /*
   * The site's index is read by every member, and lists for each reader
   * what they may read. A top-level folder with a page has one of its own
   * beside it, read as its page is, found by that page's address.
   */
  entries.set(SITE_INDEX, {
    class: MEMBERS_CLASS,
    target: { kind: 'index', path: SITE_INDEX },
  });
  for (const child of children.get(map.root) ?? []) {
    const href = child.kind === 'folder' ? pages.get(child.id) : undefined;
    const page = href === undefined ? undefined : entries.get(href);
    if (href === undefined || page === undefined) {
      continue;
    }
    const path = `${href}llms.txt`;
    if (!entries.has(path)) {
      entries.set(path, { class: page.class, target: { kind: 'index', path } });
    }
  }
  const indexed = new Map<string, IndexedEntry>();
  for (const document of Object.values(map.documents)) {
    if (document.parts !== undefined) {
      indexed.set(document.address, {
        title: document.title,
        description: document.description,
        format: document.format,
      });
    }
  }
  const tree = mapNavigation(
    map,
    children,
    classOf,
    pages,
    navigation.landingTitles,
  );
  const navigationClasses = new Set<string>();
  const collect = (nodes: readonly NavigationNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'group') {
        collect(node.entries);
      } else {
        navigationClasses.add(node.class);
      }
    }
  };
  collect(tree);

  /*
   * The home page and the full index are read by every member and list
   * for each reader what they may read, as the site's index does.
   */
  for (const [kind, path] of [
    ['home', SITE_SHELL_ADDRESSES.home],
    ['documents', SITE_SHELL_ADDRESSES.documents],
  ] as const) {
    if (!entries.has(path)) {
      entries.set(path, { class: MEMBERS_CLASS, target: { kind } });
    }
  }
  return {
    fromDrive: access?.source === 'drive',
    driveFiles,
    classes,
    entries,
    navigation: tree,
    navigationClasses: [...navigationClasses].sort(),
    listings: folderListings(map, children, classOf, counts, pages),
    indexed,
    corpus: storeCorpus(map, tree, navigation.landingTitles),
    agents,
    ...(map.companyFacts === undefined
      ? {}
      : { companyFacts: map.companyFacts }),
  };
}
