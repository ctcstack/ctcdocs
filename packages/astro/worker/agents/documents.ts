/**
 * What an assistant may find and read through the MCP server (ADR-041).
 *
 * Documents live in R2, with their class, title and short ID as object
 * metadata, and AI Search indexes them: a Git project's as
 * `docs/<short ID>.md`, which the site Worker copies from its build, a store
 * project's as `md/<short ID>.md` in its content bucket, which its publisher
 * writes (ADR-053). Neither store decides access: the search is asked to
 * look only in the reader's classes, and every result, and every document
 * read, is judged again by the catalog, which lists the documents with the
 * class the gate decides each by: the build's own list, which the Worker is
 * bundled with, or the store's map as the gate reads it. A short ID the
 * catalog does not list does not exist, its class is the one the catalog
 * gives it, and an object is read only while it holds exactly the catalog's
 * text. A store or an index that lags a deploy or a publish, or runs ahead
 * of a rollback, can hide a document for a while, never open one.
 *
 * Search returns the passages that matched (ADR-042). A chunk counts only
 * when its document is one the reader may open and the class the chunk
 * carries in the index is one a document the reader may open carries in the
 * catalog: neither the index's filter
 * nor its cache is trusted with that. A document is found only through a
 * chunk that counts, so a match on text the reader may not read neither shows
 * the document nor takes its place among the results. A passage may come from
 * an earlier version of a document the reader may still open, until the index
 * syncs; it never reaches a reader outside the class of the text it was taken
 * from.
 *
 * A search shows the chunks that matched whole, never cut, in the order the
 * index ranked them while its budget lasts, and lists every other document it
 * found by its title, with how many of its chunks matched unshown. It may ask
 * for fewer documents, or for none of their text (ADR-044).
 *
 * A search may be kept to a folder, to documents changed since a date or to
 * one format, and `browse` and `recent` list documents without searching
 * (ADR-044). All three start from the documents the build lists and the
 * reader may open, so a folder no document the reader may open sits under is
 * never named, and a count by format counts only what the reader may open.
 *
 * Web-standard code only: the catalog's store and the index are handed in.
 */
import {
  AGENT_DOCUMENT_FORMATS,
  PERMANENT_LINK_PREFIX,
  type AccessMapFile,
  type AgentDocument,
  type AgentDocumentFormat,
  type AgentSearchSettings,
  type FileClass,
} from '../access-map.js';
import type { StoredCompanyFacts } from '@ctcstack/ctcdocs-sync/store';

import { mayRead, type Reader } from '../decide.js';
import { markedStatus } from '../../lib/status-mark.js';
import { mergedChunks, restrictionsFor } from './narrowed-search.js';

/** The part of an R2 bucket the server uses. */
export interface DocumentStore {
  get(key: string): Promise<{
    text(): Promise<string>;
    customMetadata?: Record<string, string>;
  } | null>;
  put(
    key: string,
    value: string,
    options: {
      httpMetadata: { contentType: string };
      customMetadata: Record<string, string>;
    },
  ): Promise<unknown>;
  list(options: {
    prefix: string;
    cursor?: string;
    include: ['customMetadata'];
  }): Promise<{
    objects: { key: string; customMetadata?: Record<string, string> }[];
    truncated: boolean;
    cursor?: string;
  }>;
  delete(keys: string[]): Promise<void>;
}

/** A chunk the index found: its object's key, its text and its class. */
export interface IndexedChunk {
  readonly key: string;
  readonly text: string;
  /** The class the chunk's object carried when it was indexed. */
  readonly class: string | undefined;
  /** The reranker's score, 0 to 1, when reranking is on. */
  readonly score?: number | undefined;
}

/**
 * The documents a narrowed search asks the index for, by short ID: only
 * these, or all but these (ADR-044).
 */
export type DocumentRestriction =
  { readonly in: readonly string[] } | { readonly notIn: readonly string[] };

/** What a search looks in, among everything the index holds. */
export interface SearchScope {
  /**
   * The field of the index the values are of: the documents' classes, or the
   * documents themselves when Drive decides who reads. The index keeps the
   * class an object had when its text last changed, since AI Search does not
   * reindex one whose metadata alone changed; a short ID never changes.
   */
  readonly by: 'class' | 'short_id';
  /** The values of the documents the reader may open, sorted. */
  readonly readable: readonly string[];
  /** The values of every document of the catalog, sorted. */
  readonly all: readonly string[];
}

/** The part of an AI Search instance the server uses. */
export interface DocumentIndex {
  /**
   * Chunks matching `query` among documents in the readable scope, and of
   * the restriction when there is one, best first, asked for as the
   * project's settings say.
   */
  search(
    query: string,
    scope: SearchScope,
    settings: AgentSearchSettings,
    restriction?: DocumentRestriction,
  ): Promise<readonly IndexedChunk[]>;
  /** Starts a sync of the bucket; throws when one cannot start now. */
  sync(): Promise<void>;
}

export const DOCUMENT_PREFIX = 'docs/';
const DOCUMENT_SUFFIX = '.md';
/** Between two passages of one document. */
export const PASSAGE_SEPARATOR = '\n\n…\n\n';

export function documentKey(id: string): string {
  return `${DOCUMENT_PREFIX}${id}${DOCUMENT_SUFFIX}`;
}

/** A document of the catalog, with the classes it is judged by. */
export interface CatalogDocument extends AgentDocument {
  /** The class the gate decides a read of it by, as it decides its page. */
  readonly class: FileClass;
  /** The class its object carries in the index. */
  readonly indexClass: string;
  /** The company facts its text names (ADR-060). */
  readonly facts?: readonly string[];
}

/**
 * The documents an assistant may be shown, and where their text is: a Git
 * project's build, or a store project's map (ADR-053).
 */
export interface DocumentCatalog {
  /** By short ID. */
  readonly documents: ReadonlyMap<string, CatalogDocument>;
  /** Every class a document carries in the index, sorted. */
  readonly indexClasses: readonly string[];
  /** The short ID an index key names, if it names a document's object. */
  idOf(key: string): string | undefined;
  /**
   * The document's text, while its object holds exactly the text the
   * catalog lists; `undefined` otherwise.
   */
  text(document: CatalogDocument): Promise<string | undefined>;
  /**
   * A store project's company facts (ADR-060): the sheet, by short ID,
   * whose readers alone may read them, and the facts, while their object
   * holds what the map names.
   */
  readonly companyFacts?: {
    readonly sheet: string;
    read(): Promise<StoredCompanyFacts | undefined>;
  };
}

/** Each class once, sorted. */
export function sortedClasses(classes: Iterable<string>): string[] {
  return [...new Set(classes)].sort();
}

/** The short ID between a prefix and `.md`, if the key is one's. */
function idBetween(key: string, prefix: string): string | undefined {
  return key.startsWith(prefix) &&
    key.endsWith(DOCUMENT_SUFFIX) &&
    key.length > prefix.length + DOCUMENT_SUFFIX.length
    ? key.slice(prefix.length, -DOCUMENT_SUFFIX.length)
    : undefined;
}

/** A Git build's documents by short ID, built once per map. */
const gitDocuments = new WeakMap<
  AccessMapFile,
  {
    documents: ReadonlyMap<string, CatalogDocument>;
    indexClasses: readonly string[];
  }
>();

/**
 * A Git project's catalog: the documents its build lists, each judged by
 * the class the build gives its Markdown address, which is also the class
 * the site Worker writes beside its copy in the bucket.
 */
export function gitCatalog(
  map: AccessMapFile,
  store: DocumentStore,
): DocumentCatalog {
  let built = gitDocuments.get(map);
  if (!built) {
    const documents = new Map<string, CatalogDocument>();
    for (const document of map.agents?.documents ?? []) {
      const fileClass = map.files[document.markdown];
      // The build lists only a document of one class; any other is closed.
      if (typeof fileClass === 'string') {
        documents.set(document.id, {
          ...document,
          class: fileClass,
          indexClass: fileClass,
        });
      }
    }
    built = {
      documents,
      indexClasses: sortedClasses(
        [...documents.values()].map((document) => document.indexClass),
      ),
    };
    gitDocuments.set(map, built);
  }
  return {
    ...built,
    idOf: (key) => idBetween(key, DOCUMENT_PREFIX),
    async text(document) {
      const object = await store.get(documentKey(document.id));
      // Another build's text, until the schedule publishes this one.
      return object && object.customMetadata?.hash === document.hash
        ? object.text()
        : undefined;
    },
  };
}

/** The permanent link a citation uses, which survives a rename (ADR-022). */
function permanentLink(origin: string, id: string): string {
  return `${origin}${PERMANENT_LINK_PREFIX}${id}/`;
}

/** Every permanent link, with `{id}` in place of the short ID. */
export function linkPattern(origin: string): string {
  return permanentLink(origin, '{id}');
}

export interface DocumentAccess {
  /**
   * The project's settings, and the classes a reader is decided by: the
   * build's, with a store project's own beside them.
   */
  readonly map: AccessMapFile;
  readonly catalog: DocumentCatalog;
  readonly reader: Reader;
  readonly stale: boolean;
  readonly origin: string;
  readonly index: DocumentIndex;
}

/** The catalog's entry for a short ID, when it lists one the reader may open. */
function readableDocument(
  { map, catalog, reader, stale }: DocumentAccess,
  id: string,
): CatalogDocument | undefined {
  const document = catalog.documents.get(id);
  return document && mayRead(map, reader, document.class, stale)
    ? document
    : undefined;
}

/** Every document the catalog lists that the reader may open, by short ID. */
function readableDocuments(access: DocumentAccess): CatalogDocument[] {
  return [...access.catalog.documents.values()]
    .filter((document) => readableDocument(access, document.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A narrowing an assistant asked for that the server cannot read. */
export class NarrowingError extends Error {
  override readonly name = 'NarrowingError';
}

/** What a search or a list is kept to (ADR-044). */
export interface Narrowing {
  /** A folder path, its labels from the corpus root joined by ` / `. */
  readonly folder?: FolderName | undefined;
  /** `YYYY-MM-DD`, or a date and time in UTC. */
  readonly changedSince?: string | undefined;
  /** What the documents are published from: a Google Doc, a PDF, ... */
  readonly format?: AgentDocumentFormat | undefined;
}

/** What documents say of themselves that a tree can be kept to (ADR-061). */
export const LABEL_NAMES = ['type', 'status', 'owner'] as const;
export type LabelName = (typeof LABEL_NAMES)[number];

/** What documents a tree lists; of several values, a document has any. */
export type DocumentKind = Pick<Narrowing, 'format'> & {
  readonly [name in LabelName]?: string | readonly string[] | undefined;
};

/** A folder an assistant names: a path string, or its labels. */
export type FolderName = string | readonly string[];

/**
 * The labels a folder name may mean, in the order they are tried. A list of
 * labels, as results return a path, means exactly that. A string is a path
 * joined by a spaced slash, as results print it; a folder's own name may
 * hold a slash, bare or spaced, so a string is also tried split on a bare
 * slash, and whole, when a reading before names nothing.
 */
function folderReadings(folder: FolderName | undefined): string[][] {
  const clean = (labels: readonly string[]) =>
    labels.map((label) => label.trim()).filter((label) => label.length > 0);
  if (folder === undefined) {
    return [[]];
  }
  if (typeof folder !== 'string') {
    return [clean(folder)];
  }
  const readings = [
    clean(folder.split(' / ')),
    clean(folder.split('/')),
    clean([folder]),
  ];
  return readings.filter(
    (reading, index) =>
      readings.findIndex(
        (other) => JSON.stringify(other) === JSON.stringify(reading),
      ) === index,
  );
}

/** Labels compare without case or surrounding space. */
const fold = (label: string) => label.normalize('NFC').trim().toLowerCase();

function isUnder(
  path: readonly string[],
  segments: readonly string[],
): boolean {
  return (
    segments.length <= path.length &&
    segments.every(
      (segment, index) => fold(path[index] ?? '') === fold(segment),
    )
  );
}

const DATE_OR_TIME =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z?)?$/u;

/**
 * `changedSince` as milliseconds, read as UTC. A date the calendar does not
 * have, which `Date.parse` would roll into the next month, is refused.
 */
function sinceTime(value: string): number {
  const text = value.trim();
  const given = text.endsWith('Z') ? text.slice(0, -1) : text;
  const time = DATE_OR_TIME.test(text)
    ? Date.parse(given.length === 10 ? `${given}T00:00:00Z` : `${given}Z`)
    : Number.NaN;
  if (Number.isNaN(time) || !new Date(time).toISOString().startsWith(given)) {
    throw new NarrowingError(
      'changedSince must be a date, YYYY-MM-DD, or a date and time in UTC.',
    );
  }
  return time;
}

/**
 * The folder's labels among these documents: the first reading of the name
 * that holds one of them, none for the root, `undefined` when none does.
 */
function resolveFolder(
  documents: readonly AgentDocument[],
  folder: FolderName | undefined,
): string[] | undefined {
  return folderReadings(folder).find(
    (segments) =>
      segments.length === 0 ||
      documents.some((document) => isUnder(document.path, segments)),
  );
}

/**
 * Whether a folder name keeps a call to a folder, read as the tools read it:
 * one that resolves to the top level keeps to nothing, and one that names
 * no folder the reader may open keeps to none.
 */
export function keepsToFolder(
  access: DocumentAccess,
  folder: FolderName | undefined,
): boolean {
  if (folder === undefined) {
    return false;
  }
  const segments = resolveFolder(readableDocuments(access), folder);
  return segments === undefined || segments.length > 0;
}

/**
 * The reader's documents as narrowed: all of them when nothing narrows.
 * Checking the date first, so a date the server cannot read is refused
 * whatever the folder.
 */
function narrowed(
  readable: readonly AgentDocument[],
  narrowing: Narrowing,
): readonly AgentDocument[] {
  const since =
    narrowing.changedSince === undefined
      ? undefined
      : sinceTime(narrowing.changedSince);
  const segments = resolveFolder(readable, narrowing.folder);
  if (segments === undefined) {
    return [];
  }
  return readable.filter(
    (document) =>
      isUnder(document.path, segments) &&
      (since === undefined ||
        (document.modified !== null &&
          Date.parse(document.modified) >= since)) &&
      ofFormat(document, narrowing.format),
  );
}

/** Whether a document is of the format asked for, or none was. */
const ofFormat = (
  document: AgentDocument,
  format: AgentDocumentFormat | undefined,
) => format === undefined || document.format === format;

/** Whether a document is of the kind asked for, its labels in any case. */
const ofKind = (document: AgentDocument, kind: DocumentKind) =>
  ofFormat(document, kind.format) &&
  LABEL_NAMES.every((name) => {
    const asked = kind[name];
    const label = document.labels?.[name];
    return (
      asked === undefined ||
      (label !== undefined &&
        [asked].flat().some((value) => fold(value) === fold(label)))
    );
  });

/**
 * Every type, status and owner the documents under a folder name, of those
 * the reader may open, by name.
 */
export function labelValues(
  access: DocumentAccess,
  folder?: FolderName,
): Readonly<Record<LabelName, readonly string[]>> {
  const documents = narrowed(readableDocuments(access), { folder });
  const values = (name: LabelName) =>
    [...new Set(documents.flatMap(({ labels }) => labels?.[name] ?? []))].sort(
      collator.compare,
    );
  return {
    type: values('type'),
    status: values('status'),
    owner: values('owner'),
  };
}

/** A status its reader should know of, for a list of documents. */
const statusOf = ({ labels }: AgentDocument) => {
  const status = markedStatus(labels);
  return status === undefined ? {} : { status };
};

/** Whether a narrowing asks for anything. */
const narrows = (narrowing: Narrowing) =>
  narrowing.changedSince !== undefined ||
  narrowing.format !== undefined ||
  folderReadings(narrowing.folder)[0]?.length !== 0;

/** A Drive time in UTC, whatever offset it was written with. */
function utc(time: string): string | undefined {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
/** A Drive time as the day it falls on in UTC, `YYYY-MM-DD` (ADR-044). */
const dayOf = (time: string) => utc(time)?.slice(0, 10);
/** A Drive time to the minute, `YYYY-MM-DDTHH:MMZ`, as `recent` lists it. */
const minuteOf = (time: string) => {
  const iso = utc(time);
  return iso && `${iso.slice(0, 16)}Z`;
};
/** `modified` as `when` writes it, or nothing when it has no time. */
const modifiedAs = (
  document: AgentDocument,
  when: (time: string) => string | undefined,
) => {
  const time = document.modified === null ? undefined : when(document.modified);
  return time ? { modified: time } : {};
};

/** A document as `search` and `recent` list it. */
export interface ListedDocument {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly path: readonly string[];
  /** What it is published from, as `fetch` reports it. */
  readonly format: AgentDocumentFormat;
  /** Its status, when it waits for a review or is out of use (ADR-061). */
  readonly status?: string;
  readonly modified?: string;
  /** Characters of its text, which `fetch` returns (ADR-044). */
  readonly characters: number;
}

function listed(
  origin: string,
  document: AgentDocument,
  when: (time: string) => string | undefined = dayOf,
): ListedDocument {
  return {
    id: document.id,
    title: document.title,
    url: permanentLink(origin, document.id),
    path: document.path,
    format: document.format,
    ...statusOf(document),
    ...modifiedAs(document, when),
    characters: document.characters,
  };
}

const collator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * A document as `browse` lists it: its link follows the tree's pattern, and
 * its format is said only when it is not a Google Doc, which most are, so the
 * tree keeps its budget for documents and folders.
 */
interface BrowsedDocument {
  readonly id: string;
  readonly title: string;
  readonly format?: Exclude<AgentDocumentFormat, 'doc'>;
  /** Its status, when it waits for a review or is out of use (ADR-061). */
  readonly status?: string;
  /** The day it last changed in Drive, `YYYY-MM-DD`, when known. */
  readonly modified?: string;
  /** Characters of its text, which `fetch` returns. */
  readonly characters: number;
}

/** Documents by format, the formats none is of left out. */
type FormatCounts = Readonly<Partial<Record<AgentDocumentFormat, number>>>;

/**
 * A folder in a tree: listed, with its documents and folders, or collapsed,
 * with only its name and counts.
 */
export interface BrowsedFolder {
  readonly name: string;
  /** Documents under it the reader may open, at any depth. */
  readonly count: number;
  /** The same documents by format. */
  readonly formats: FormatCounts;
  readonly collapsed?: true;
  readonly documents?: readonly BrowsedDocument[];
  readonly folders?: readonly BrowsedFolder[];
}

export interface FolderTree {
  /** The folder's labels, as its documents carry them; none for the root. */
  readonly folder: readonly string[];
  /** Documents under it the reader may open, at any depth, listed or not. */
  readonly count: number;
  /** The same documents by format. */
  readonly formats: FormatCounts;
  /** The documents directly in it, by title. */
  readonly documents: readonly BrowsedDocument[];
  /** The folders directly in it, by name, listed as deep as the budget allows. */
  readonly folders: readonly BrowsedFolder[];
  /** Every document's link, with its id in place of `{id}`. */
  readonly links: string;
  /** What is directly in it that the budget left out, when anything is. */
  readonly omitted?: { readonly documents: number; readonly folders: number };
}

/** A folder of the reader's documents, as the tree is built from them. */
interface FolderNode {
  readonly name: string;
  readonly path: readonly string[];
  readonly documents: AgentDocument[];
  readonly folders: Map<string, FolderNode>;
  /** Documents under it by format; their sum is its count. */
  readonly formats: Map<AgentDocumentFormat, number>;
}

const length = (value: unknown) => JSON.stringify(value).length;

/** The folders in a node, by name. */
const foldersOf = (node: FolderNode) =>
  [...node.folders.values()].sort((a, b) => collator.compare(a.name, b.name));

/** Documents under a node, of every format. */
const countOf = (node: FolderNode) =>
  [...node.formats.values()].reduce((sum, count) => sum + count, 0);

/** Counts by format, in the order the formats are named. */
function formatCounts(
  counts: ReadonlyMap<AgentDocumentFormat, number>,
): FormatCounts {
  return Object.fromEntries(
    AGENT_DOCUMENT_FORMATS.flatMap((format) => {
      const count = counts.get(format) ?? 0;
      return count > 0 ? [[format, count]] : [];
    }),
  );
}

function browsed(document: AgentDocument): BrowsedDocument {
  return {
    id: document.id,
    title: document.title,
    ...(document.format === 'doc' ? {} : { format: document.format }),
    ...statusOf(document),
    ...modifiedAs(document, dayOf),
    characters: document.characters,
  };
}

/** The documents in a node, by title. */
const documentsOf = (node: FolderNode) =>
  [...node.documents]
    .sort(
      (a, b) => collator.compare(a.title, b.title) || (a.id < b.id ? -1 : 1),
    )
    .map(browsed);

/** The tree of folders under `segments`, from the reader's documents. */
function folderTree(
  documents: readonly AgentDocument[],
  segments: readonly string[],
): FolderNode {
  const root: FolderNode = {
    name: '',
    path: [],
    documents: [],
    folders: new Map(),
    formats: new Map(),
  };
  const tally = (node: FolderNode, format: AgentDocumentFormat) => {
    node.formats.set(format, (node.formats.get(format) ?? 0) + 1);
  };
  for (const document of documents) {
    let node = root;
    tally(node, document.format);
    for (
      let level = segments.length;
      level < document.path.length;
      level += 1
    ) {
      const label = document.path[level] ?? '';
      let next = node.folders.get(fold(label));
      if (!next) {
        next = {
          name: label,
          path: document.path.slice(0, level + 1),
          documents: [],
          folders: new Map(),
          formats: new Map(),
        };
        node.folders.set(fold(label), next);
      }
      tally(next, document.format);
      node = next;
    }
    node.documents.push(document);
  }
  return root;
}

/** A folder's name and counts, which every folder of a tree carries. */
const counted = (node: FolderNode) => ({
  name: node.name,
  count: countOf(node),
  formats: formatCounts(node.formats),
});

/** A folder with only its name and counts. */
const collapsed = (node: FolderNode): BrowsedFolder => ({
  ...counted(node),
  collapsed: true,
});

/** A folder with its documents, and its own folders collapsed. */
function opened(node: FolderNode): BrowsedFolder {
  const documents = documentsOf(node);
  const folders = foldersOf(node).map(collapsed);
  return {
    ...counted(node),
    ...(documents.length > 0 ? { documents } : {}),
    ...(folders.length > 0 ? { folders } : {}),
  };
}

/** A folder as the tree shows it: listed when it is open, else collapsed. */
function rendered(
  node: FolderNode,
  open: ReadonlySet<FolderNode>,
): BrowsedFolder {
  if (!open.has(node)) {
    return collapsed(node);
  }
  const documents = documentsOf(node);
  const folders = foldersOf(node).map((child) => rendered(child, open));
  return {
    ...counted(node),
    ...(documents.length > 0 ? { documents } : {}),
    ...(folders.length > 0 ? { folders } : {}),
  };
}

/**
 * A folder as a tree, listed level by level, as deep as `depth` and the
 * project's `browseCharacters` allow (ADR-044). One level lists what is
 * directly in the folder, with its folders collapsed. Each level after lists
 * more of the folders the level before listed, those taking the fewest
 * characters first, each whole or not at all; a folder left out stays
 * collapsed, with its name and counts. When what is directly in the folder
 * does not fit, its folders are listed first, then as many documents as fit,
 * and the rest are counted. The tree and each of its folders count the
 * documents under them, in all and by format, whatever is listed.
 *
 * With a format, a type, a status or an owner, only documents of that kind
 * are listed and counted; a folder holding none of them is an empty tree,
 * not a missing folder.
 *
 * `undefined` when no document the reader may open sits under the folder,
 * which a folder that does not exist shares.
 */
export function browseFolder(
  access: DocumentAccess,
  folder?: FolderName,
  depth = Number.POSITIVE_INFINITY,
  kind: DocumentKind = {},
): FolderTree | undefined {
  const readable = readableDocuments(access);
  const segments = resolveFolder(readable, folder);
  if (segments === undefined) {
    return undefined;
  }
  const inFolder = readable.filter((document) =>
    isUnder(document.path, segments),
  );
  const links = linkPattern(access.origin);
  const [first] = inFolder;
  if (!first && segments.length > 0) {
    return undefined;
  }
  const labels = first ? first.path.slice(0, segments.length) : [];
  const under = inFolder.filter((document) => ofKind(document, kind));
  const root = folderTree(under, segments);
  const head = {
    folder: labels,
    count: countOf(root),
    formats: formatCounts(root.formats),
    links,
  };
  if (under.length === 0) {
    return { ...head, documents: [], folders: [] };
  }
  // The project's budget (ADR-044); a map without one lists nothing.
  const budget = access.map.agents?.browseCharacters ?? 0;

  // What is directly in the folder: its folders first, then its documents,
  // each while it fits after `reserved` characters.
  const children = foldersOf(root);
  const here = documentsOf(root);
  const empty = length({ ...head, documents: [], folders: [] });
  const listing = (reserved: number) => {
    let used = empty + reserved;
    const fitting = <T>(items: readonly T[]): T[] => {
      const kept: T[] = [];
      for (const item of items) {
        const cost = length(item) + (kept.length > 0 ? 1 : 0);
        if (used + cost > budget) {
          break;
        }
        kept.push(item);
        used += cost;
      }
      return kept;
    };
    const folders = fitting(children.map(collapsed));
    const documents = fitting(here);
    const complete =
      folders.length === children.length && documents.length === here.length;
    return { folders, documents, complete, used };
  };
  const whole = listing(0);
  if (!whole.complete) {
    // What is left out is counted, so the count takes room of its own: as
    // much as the largest it could be, less the braces a field does not have.
    const shown = listing(
      length({
        omitted: { documents: here.length, folders: children.length },
      }) - 1,
    );
    return {
      ...head,
      documents: shown.documents,
      folders: shown.folders,
      omitted: {
        documents: here.length - shown.documents.length,
        folders: children.length - shown.folders.length,
      },
    };
  }
  let { used } = whole;

  // Then level by level, the folders that take the fewest characters first:
  // opening one replaces its collapsed entry with its listing.
  const open = new Set<FolderNode>();
  let frontier = children;
  for (let level = 1; level < depth && frontier.length > 0; level += 1) {
    const costs = frontier
      .map((node, order) => ({
        node,
        order,
        cost: length(opened(node)) - length(collapsed(node)),
      }))
      .sort((a, b) => a.cost - b.cost || a.order - b.order);
    for (const { node, cost } of costs) {
      if (used + cost <= budget) {
        open.add(node);
        used += cost;
      }
    }
    frontier = frontier
      .filter((node) => open.has(node))
      .flatMap((node) => foldersOf(node));
  }
  return {
    ...head,
    documents: here,
    folders: children.map((node) => rendered(node, open)),
  };
}

/** The folders a tree leaves collapsed. */
export function collapsedFolders(folders: readonly BrowsedFolder[]): number {
  return folders.reduce(
    (sum, folder) =>
      sum + (folder.collapsed ? 1 : collapsedFolders(folder.folders ?? [])),
    0,
  );
}

/**
 * The documents the reader may open that changed last in Drive, newest
 * first, as narrowed; a document without a Drive time is not listed. As many
 * as the project lists unless asked, and never more than it allows (ADR-044).
 */
export function recentDocuments(
  access: DocumentAccess,
  narrowing: Narrowing = {},
  limit?: number,
): ListedDocument[] {
  const settings = access.map.agents?.recent;
  if (!settings) {
    return [];
  }
  const count = Math.min(
    Math.max(Math.trunc(limit ?? settings.defaultResults), 1),
    settings.results,
  );
  return narrowed(readableDocuments(access), narrowing)
    .filter((document) => document.modified !== null)
    .map((document) => ({
      document,
      time: Date.parse(document.modified ?? ''),
    }))
    .sort((a, b) => b.time - a.time || (a.document.id < b.document.id ? -1 : 1))
    .slice(0, count)
    .map(({ document }) => listed(access.origin, document, minuteOf));
}

/** A document a search found: as `recent` lists one, with what matched. */
export interface SearchResult extends ListedDocument {
  /**
   * The chunks that matched, whole, best first; none for a document listed
   * without them, or in a compact search.
   */
  readonly text?: string;
  /** Chunks of it that matched beyond those shown, when any did. */
  readonly morePassages?: number;
}

/** How much a search returns: fewer documents, or no passages. */
export interface SearchShape {
  /** Documents at most, up to the project's `results`. */
  readonly limit?: number | undefined;
  /** Titles, links, folders and times only, without passages. */
  readonly compact?: boolean | undefined;
  /**
   * How the index is asked, in place of the project's MCP settings: the
   * site's search asks with them whether MCP is on or not (ADR-053).
   */
  readonly settings?: AgentSearchSettings | undefined;
}

export async function searchDocuments(
  access: DocumentAccess,
  query: string,
  narrowing: Narrowing = {},
  shape: SearchShape = {},
): Promise<SearchResult[]> {
  return (await scoredSearch(access, query, narrowing, shape)).results;
}

/**
 * A search, with the best reranker score among the chunks that counted: a
 * chunk the reader may not read, or of a document past the results, never
 * lends it its score (ADR-051).
 */
export async function scoredSearch(
  access: DocumentAccess,
  query: string,
  narrowing: Narrowing = {},
  shape: SearchShape = {},
): Promise<{ results: SearchResult[]; topScore: number | undefined }> {
  const { map, catalog, origin, index } = access;
  // Read first, so a date the server cannot read is refused before searching.
  const readable = readableDocuments(access);
  const openable = narrows(narrowing) ? readable : undefined;
  const matching = openable && narrowed(openable, narrowing);
  const settings = shape.settings ?? map.agents?.search;
  // When Drive decides, a document is a class of its own (ADR-059), so the
  // index is asked for the documents and each chunk judged by its document.
  const fromDrive = map.fromDrive === true;
  const scope: SearchScope = fromDrive
    ? {
        by: 'short_id',
        readable: readable.map((document) => document.id),
        all: [...catalog.documents.keys()].sort(),
      }
    : {
        by: 'class',
        // The classes the reader's documents carry in the index, no other.
        readable: sortedClasses(readable.map((entry) => entry.indexClass)),
        all: catalog.indexClasses,
      };
  const none = { results: [], topScore: undefined };
  if (!settings || readable.length === 0 || query.trim().length === 0) {
    return none;
  }
  // Kept to what the reader may open that matches; the index is asked for
  // those, at once or in parts, or for all but the rest.
  let kept: ReadonlySet<string> | undefined;
  let restrictions: readonly DocumentRestriction[] = [];
  if (openable && matching) {
    const inside = matching.map((document) => document.id);
    if (inside.length === 0) {
      return none;
    }
    kept = new Set(inside);
    // By document, the restriction takes the scope's place in the filter, so
    // it leaves out what the reader may not open too.
    const outside = (
      fromDrive ? scope.all : openable.map((document) => document.id)
    ).filter((id) => !kept?.has(id));
    restrictions = restrictionsFor(inside, outside);
  }
  const { passagesPerResult, passageCharacters } = settings;
  const maxResults = Math.min(
    Math.max(Math.trunc(shape.limit ?? settings.results), 1),
    settings.results,
  );
  const compact = shape.compact === true;
  // The class a chunk was indexed with may be one its document has left, and
  // its text from then: it counts while the reader reads that class too.
  const readableClasses = fromDrive ? undefined : new Set(scope.readable);

  // The documents found through chunks that count, in rank order, and every
  // such chunk, in the order the index ranked them.
  const found = new Map<string, CatalogDocument>();
  const ranked: { readonly id: string; readonly text: string }[] = [];
  let topScore: number | undefined;
  const answers = await Promise.all(
    (restrictions.length === 0 ? [undefined] : restrictions).map(
      (restriction) => index.search(query, scope, settings, restriction),
    ),
  );
  for (const chunk of mergedChunks(answers, settings.chunks)) {
    const id = catalog.idOf(chunk.key);
    // Judged before the chunk's document takes a place among the results.
    if (
      id === undefined ||
      (kept !== undefined && !kept.has(id)) ||
      (readableClasses !== undefined &&
        (chunk.class === undefined || !readableClasses.has(chunk.class))) ||
      chunk.text.trim().length === 0
    ) {
      continue;
    }
    if (!found.has(id)) {
      const document =
        found.size < maxResults ? readableDocument(access, id) : undefined;
      if (!document) {
        continue;
      }
      found.set(id, document);
    }
    if (
      chunk.score !== undefined &&
      Number.isFinite(chunk.score) &&
      (topScore === undefined || chunk.score > topScore)
    ) {
      topScore = chunk.score;
    }
    if (!compact) {
      ranked.push({ id, text: chunk.text.trim() });
    }
  }

  if (compact) {
    return {
      results: [...found.values()].map((document) => listed(origin, document)),
      topScore,
    };
  }

  // Whole chunks in the index's order, never cut, while the budget lasts: a
  // chunk that does not fit is left out and counted, and a document none of
  // whose chunks fit is listed without them. A chunk whose text a shown one
  // of its document already holds, as neighbouring chunks joined to a match
  // can, is shown once.
  const shown = new Map<string, string[]>();
  const matched = new Map<string, number>();
  let budget = passageCharacters;
  for (const { id, text } of ranked) {
    const passages = shown.get(id) ?? [];
    if (passages.some((passage) => passage.includes(text))) {
      continue;
    }
    matched.set(id, (matched.get(id) ?? 0) + 1);
    if (passages.length < passagesPerResult && text.length <= budget) {
      shown.set(id, [...passages, text]);
      budget -= text.length;
    }
  }

  const results = [...found].map(([id, document]) => {
    const passages = shown.get(id) ?? [];
    const more = (matched.get(id) ?? 0) - passages.length;
    return {
      ...listed(origin, document),
      ...(passages.length > 0
        ? { text: passages.join(PASSAGE_SEPARATOR) }
        : {}),
      ...(more > 0 ? { morePassages: more } : {}),
    };
  });
  return { results, topScore };
}

export interface FetchedDocument {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  /**
   * The day it last changed, the folders it sits in, the source it is
   * published from, whether that is a Google Doc, a PDF, a spreadsheet, a
   * video or audio, and a PDF's pages, its whole length in characters, and
   * whether its text was cut (ADR-042, ADR-044, ADR-047). Before the text, so
   * an assistant reads it first.
   */
  readonly metadata: Readonly<
    Record<string, string | number | boolean | readonly string[]>
  >;
  readonly text: string;
}

/**
 * The first `limit` characters of a document too long to read whole, and a
 * line that says it continues and where the whole of it is (ADR-042).
 */
function cut(text: string, limit: number, url: string): string {
  // Never half of a character outside the Basic Multilingual Plane.
  const last = text.charCodeAt(limit - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
  return `${text.slice(0, end)}\n\n…\n\nThe document continues: this is its first ${end} characters. The whole of it is on its page, ${url}\n`;
}

/** The document, or `undefined` when it does not exist for this reader. */
export async function fetchDocument(
  access: DocumentAccess,
  id: string,
): Promise<FetchedDocument | undefined> {
  const document = readableDocument(access, id);
  const limit = access.map.agents?.fetchCharacters;
  if (!document || limit === undefined) {
    return undefined;
  }
  const text = await access.catalog.text(document);
  if (text === undefined) {
    return undefined;
  }
  const url = permanentLink(access.origin, id);
  const truncated = text.length > limit;
  return {
    id,
    title: document.title,
    url,
    metadata: {
      ...modifiedAs(document, dayOf),
      path: document.path,
      ...(document.source ? { source: document.source } : {}),
      format: document.format,
      ...(document.pages !== undefined ? { pages: document.pages } : {}),
      characters: text.length,
      ...(truncated ? { truncated: true } : {}),
    },
    text: truncated ? cut(text, limit, url) : text,
  };
}

/** How many facts and naming documents one answer lists at most. */
export const FACTS_LIMITS = Object.freeze({ facts: 200, documents: 20 });

export interface FactsAnswer {
  readonly sheet: {
    readonly id: string;
    readonly title: string;
    readonly url: string;
  };
  readonly facts: readonly {
    readonly key: string;
    readonly value: string | null;
    readonly type: string;
    readonly section: string;
    readonly description?: string;
    /** Documents the reader may read that name it, by short ID. */
    readonly documents: readonly string[];
    readonly moreDocuments?: number;
  }[];
  /** Keys asked for that the sheet does not have. */
  readonly unknown?: readonly string[];
  readonly omitted?: number;
}

/** Whether the reader may read the company facts: those of the sheet's readers. */
export function mayReadFacts(access: DocumentAccess): boolean {
  const source = access.catalog.companyFacts;
  return (
    source !== undefined && readableDocument(access, source.sheet) !== undefined
  );
}

/**
 * The company facts the reader may read (ADR-060): only a reader who may
 * read the sheet, the facts' source, reads them, and each fact names only
 * documents that reader may read. Optionally only `keys`, or one section.
 */
export async function companyFacts(
  access: DocumentAccess,
  ask: { readonly keys?: readonly string[]; readonly section?: string },
): Promise<FactsAnswer | undefined> {
  const source = access.catalog.companyFacts;
  const sheet = source && readableDocument(access, source.sheet);
  const stored = sheet && (await source.read());
  if (sheet === undefined || stored === undefined) {
    return undefined;
  }
  const naming = new Map<string, string[]>();
  for (const document of readableDocuments(access)) {
    for (const key of document.facts ?? []) {
      const ids = naming.get(key) ?? [];
      ids.push(document.id);
      naming.set(key, ids);
    }
  }
  const asked = ask.keys === undefined ? undefined : new Set(ask.keys);
  const found = [...stored.facts.values()].filter(
    (fact) =>
      (asked === undefined || asked.has(fact.key)) &&
      (ask.section === undefined || fact.section === ask.section),
  );
  const unknown = [...(asked ?? [])]
    .filter((key) => !stored.facts.has(key))
    .sort();
  const listed = found.slice(0, FACTS_LIMITS.facts);
  return {
    sheet: {
      id: sheet.id,
      title: sheet.title,
      url: permanentLink(access.origin, sheet.id),
    },
    facts: listed.map((fact) => {
      const documents = naming.get(fact.key) ?? [];
      const more = documents.length - FACTS_LIMITS.documents;
      return {
        key: fact.key,
        value: fact.value,
        type: fact.type,
        section: fact.section,
        ...(fact.description ? { description: fact.description } : {}),
        documents: documents.slice(0, FACTS_LIMITS.documents),
        ...(more > 0 ? { moreDocuments: more } : {}),
      };
    }),
    ...(unknown.length > 0 ? { unknown } : {}),
    ...(found.length > listed.length
      ? { omitted: found.length - listed.length }
      : {}),
  };
}
