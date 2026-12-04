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
 * Git project. Web-standard only.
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
  ROOT_FOLDER_LABEL,
} from '@ctcstack/ctcdocs-core/navigation';
import { DOCUMENT_FORMAT_BADGES } from '@ctcstack/ctcdocs-core/document-format';

import { normalizeFolderName } from '../../lib/folder-anchor.js';
import {
  drivePlayerUrl,
  mediaShape,
  pdfFactsLabel,
  sourceLabel,
} from '../../lib/format-frames.js';
import type { PageShellKind } from '../../lib/page-shell.js';
import type { PageFacts } from './page.js';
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
    }
  | {
      readonly kind: 'link';
      readonly href: string;
      readonly label: string;
      /** The mark of a page that is not a Google Doc, as its format names it. */
      readonly badge?: { readonly format: string; readonly text: string };
      readonly class: string;
    };

export interface StoreView {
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
}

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
 * The labels of `folder` and the folders above it, from the top, below the
 * root. A chain longer than the folders, which only a broken map has, stops.
 */
function folderTrail(map: StoreMap, folder: string): string[] {
  const labels: string[] = [];
  const limit = Object.keys(map.folders).length;
  let id = folder;
  while (id !== map.root && labels.length < limit) {
    const found = Object.hasOwn(map.folders, id) ? map.folders[id] : undefined;
    if (found === undefined) {
      break;
    }
    labels.unshift(found.label);
    id = found.parent;
  }
  return labels;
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

/**
 * The navigation of `map`, as a Git project's generated sidebar has it: the
 * root's folders, each with its folders and documents in the order the
 * project's landing titles and its editors' numbers give, after a group of
 * the root's own documents. A document is listed once its page is served,
 * and a folder while it holds one.
 */
function mapNavigation(
  map: StoreMap,
  classOf: ReadonlyMap<string, string>,
  landingTitles: readonly string[],
): NavigationNode[] {
  const folders = new Map<string, string[]>();
  for (const [id, folder] of Object.entries(map.folders)) {
    const siblings = folders.get(folder.parent) ?? [];
    siblings.push(id);
    folders.set(folder.parent, siblings);
  }
  const documents = new Map<string, string[]>();
  for (const [shortId, document] of Object.entries(map.documents)) {
    if (document.parts !== undefined) {
      const siblings = documents.get(document.folder) ?? [];
      siblings.push(shortId);
      documents.set(document.folder, siblings);
    }
  }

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
    };
  };
  const documentSibling = (shortId: string) => {
    const document = map.documents[shortId] as MapDocument;
    return {
      sibling: {
        id: document.googleFileId,
        kind: 'document' as const,
        order: document.order,
        label: document.title,
      },
      node: () => link(shortId),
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
    const entries = [
      ...(folders.get(id) ?? []).map((child) => ({
        sibling: {
          id: child,
          kind: 'folder' as const,
          order: map.folders[child]?.order ?? null,
          label: map.folders[child]?.label ?? '',
        },
        node: () => group(child),
      })),
      ...(documents.get(id) ?? []).map(documentSibling),
    ]
      .sort((left, right) =>
        compareOrderedSiblings(left.sibling, right.sibling, landingTitles),
      )
      .flatMap((entry) => entry.node() ?? []);
    return entries.length === 0
      ? undefined
      : { kind: 'group', label: normalizeFolderName(folder.label), entries };
  };

  const groups = (folders.get(map.root) ?? [])
    .map((id) => ({
      sibling: {
        id,
        kind: 'folder' as const,
        order: map.folders[id]?.order ?? null,
        label: map.folders[id]?.label ?? '',
      },
      id,
    }))
    .sort((left, right) =>
      compareOrderedSiblings(left.sibling, right.sibling, landingTitles),
    )
    .flatMap(({ id }) => group(id) ?? []);
  const rootDocuments = (documents.get(map.root) ?? [])
    .map(documentSibling)
    .sort((left, right) =>
      compareOrderedSiblings(left.sibling, right.sibling, landingTitles),
    )
    .map((entry) => entry.node());
  return rootDocuments.length === 0
    ? groups
    : [
        { kind: 'group', label: ROOT_FOLDER_LABEL, entries: rootDocuments },
        ...groups,
      ];
}

/**
 * The view of `map` under the deployed `access` section, its navigation
 * ordered by the project's landing titles.
 */
export function storeView(
  map: StoreMap,
  access: AccessRules | undefined,
  landingTitles: readonly string[],
): StoreView {
  const deployed = deployedAccess(
    { root: map.root, folders: map.folders },
    access,
  );
  const classes: Record<string, { id: string; readers: Readers }> = {};
  const entries = new Map<string, StoreEntry>();
  const fileClasses = new Map<string, Set<string>>();
  const pageClass = new Map<string, { address: string; class: string }>();

  for (const [shortId, document] of Object.entries(map.documents)) {
    const storeClass = Object.hasOwn(map.classes, document.class)
      ? map.classes[document.class]
      : undefined;
    const readers = deployed.readers(document.folder, storeClass);
    const cls = gateClass(readers, document.class);
    if (cls.startsWith(STORE_CLASS_PREFIX)) {
      // Every document of a class that matches its place has its readers.
      classes[cls] = { id: cls, readers };
    }
    pageClass.set(shortId, { address: document.address, class: cls });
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
          trail: folderTrail(map, document.folder),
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
    const sorted = [...found].sort();
    entries.set(`/${key}`, {
      class: sorted.length === 1 ? (sorted[0] ?? ADMINS_CLASS) : sorted,
      target: { kind: 'file', key },
    });
  }

  const redirect = (path: string, shortId: string) => {
    const page = pageClass.get(shortId);
    // A path a document answers is never taken over by a redirect.
    if (page !== undefined && !entries.has(path)) {
      entries.set(path, {
        class: page.class,
        target: { kind: 'redirect', location: `/${page.address}/` },
      });
    }
  };
  for (const shortId of pageClass.keys()) {
    redirect(`${PERMANENT_LINK_PREFIX}${shortId}/`, shortId);
  }
  for (const [address, shortId] of Object.entries(map.redirects)) {
    redirect(`/${address}/`, shortId);
  }

  const classOf = new Map(
    [...pageClass].map(([shortId, page]) => [shortId, page.class] as const),
  );
  const navigation = mapNavigation(map, classOf, landingTitles);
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
  collect(navigation);
  return {
    classes,
    entries,
    navigation,
    navigationClasses: [...navigationClasses].sort(),
  };
}
