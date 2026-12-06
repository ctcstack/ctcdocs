/**
 * What a project's two pipelines publish, compared while they run side by
 * side during its move to the store (ADR-053): the Git manifest and pages
 * against the store's manifest and texts, item by item.
 *
 * Each difference is a code and a Drive ID, or an address for a redirect:
 * never a title, a group or a line of text, so the result can be printed
 * and kept in a CI log.
 *
 * A document's text is the same when both record the same content hash,
 * which they do for a document without images. One with images names them
 * otherwise in each pipeline, so both texts are parsed and every image is
 * known by its bytes' hash before the trees are compared.
 */
import { createHash } from 'node:crypto';

import * as cheerio from 'cheerio';
import type { Nodes, Root } from 'mdast';

import type { SyncedDocumentRecord, SyncManifest } from '../manifest.js';
import { mapWithConcurrency } from '../concurrency.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import { hashOfContentKey } from '../store/layout.js';
import type {
  PublishedDocument,
  PublishedManifest,
} from '../store/manifest.js';

/** One way the two pipelines differ. */
export interface PipelineDifference {
  readonly code:
    | 'only-in-git'
    | 'only-in-store'
    | 'short-id'
    | 'address'
    | 'title'
    | 'format'
    | 'readers'
    | 'content'
    | 'redirect';
  /** A Drive ID, or the old address a redirect answers. */
  readonly id: string;
}

export interface GitSide {
  readonly manifest: SyncManifest;
  /** A document's page body, without its frontmatter and header. */
  readBody(record: SyncedDocumentRecord): Promise<string | undefined>;
  /** The bytes of an image a page names, by its URL in that page. */
  readImage(
    record: SyncedDocumentRecord,
    url: string,
  ): Promise<Uint8Array | undefined>;
}

export interface StoreSide {
  readonly manifest: PublishedManifest;
  /** A `text/` object's bytes. */
  readText(key: string): Promise<Uint8Array | undefined>;
}

/** How many documents' texts are read at once. */
const READS_AT_ONCE = 6;

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

const own = <T>(record: Readonly<Record<string, T>>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const sortedOr = (value: readonly string[] | '*') =>
  value === '*' ? ['*'] : [...value].sort();

/** The format a Git record's page publishes, as the store records it. */
function gitFormat(record: SyncedDocumentRecord): string {
  switch (record.exportMode) {
    case 'pdf':
    case 'sheet':
    case 'video':
    case 'audio':
      return record.exportMode;
    default:
      return 'google-doc';
  }
}

function sameReaders(
  record: SyncedDocumentRecord,
  document: PublishedDocument,
): boolean {
  if (record.publishedReaders === undefined) {
    return true;
  }
  const { groups, chain, held } = document.readers;
  return (
    sameList(sortedOr(groups), sortedOr(record.publishedReaders)) &&
    sameList(chain, record.publishedChain ?? chain) &&
    held?.rules === record.readersHeld?.rules &&
    sameList(held?.chain ?? [], record.readersHeld?.chain ?? [])
  );
}

/**
 * The tree of `markdown` with positions dropped and each image's URL, in
 * Markdown or in raw HTML, replaced by what `image` makes of it, or
 * `undefined` when one is unknown.
 */
async function canonicalTree(
  markdown: string,
  image: (url: string) => Promise<string | undefined>,
): Promise<string | undefined> {
  const tree: Root = parseMarkdown(markdown);
  let unknown = false;
  const visit = async (node: Nodes): Promise<unknown> => {
    const copy: Record<string, unknown> = { ...node };
    delete copy.position;
    if (node.type === 'image' || node.type === 'definition') {
      const known = await image(node.url);
      if (node.type === 'image' && known === undefined) {
        unknown = true;
      }
      copy.url = known ?? node.url;
    }
    if (node.type === 'html') {
      // A complex table is raw HTML, and its images are `img` elements.
      const $ = cheerio.load(node.value, null, false);
      for (const element of $('img[src]').toArray()) {
        const known = await image($(element).attr('src') ?? '');
        if (known === undefined) {
          unknown = true;
        }
        $(element).attr('src', known ?? '');
      }
      copy.value = $.html();
    }
    if ('children' in node) {
      const children: unknown[] = [];
      for (const child of node.children) {
        children.push(await visit(child as Nodes));
      }
      copy.children = children;
    }
    return copy;
  };
  const canonical = JSON.stringify(await visit(tree));
  return unknown ? undefined : canonical;
}

async function sameContent(
  fileId: string,
  record: SyncedDocumentRecord,
  document: PublishedDocument,
  git: GitSide,
  store: StoreSide,
): Promise<boolean> {
  if (record.contentHash === document.contentHash) {
    return true;
  }
  if (document.objects.files.length === 0) {
    return false;
  }
  const [body, text] = await Promise.all([
    git.readBody(record),
    store.readText(document.objects.text),
  ]);
  if (body === undefined || text === undefined) {
    return false;
  }
  const decoded = new TextDecoder().decode(text);
  const [left, right] = await Promise.all([
    canonicalTree(body, async (url) => {
      const bytes = await git.readImage(record, url);
      return bytes && `image:${sha256(bytes)}`;
    }),
    canonicalTree(decoded, (url) => {
      const key = url.startsWith('/') ? url.slice(1) : url;
      const hash = hashOfContentKey(key);
      return Promise.resolve(
        hash !== undefined && key.startsWith(`files/${fileId}/`)
          ? `image:${hash}`
          : undefined,
      );
    }),
  ]);
  return left !== undefined && left === right;
}

/** How the two pipelines differ, sorted by code and ID; none when alike. */
export async function comparePipelines(
  git: GitSide,
  store: StoreSide,
): Promise<PipelineDifference[]> {
  const differences: PipelineDifference[] = [];
  const add = (code: PipelineDifference['code'], id: string) => {
    differences.push({ code, id });
  };
  const gitDocuments = git.manifest.documents;
  const storeDocuments = store.manifest.documents;

  const both: [string, SyncedDocumentRecord, PublishedDocument][] = [];
  for (const [fileId, record] of Object.entries(gitDocuments)) {
    const document = own(storeDocuments, fileId);
    if (document === undefined) {
      add('only-in-git', fileId);
      continue;
    }
    both.push([fileId, record, document]);
    if (document.shortId !== record.shortId) add('short-id', fileId);
    if (document.address !== record.stableSlug) add('address', fileId);
    if (document.title !== record.displayTitle) add('title', fileId);
    if (document.format !== gitFormat(record)) add('format', fileId);
    if (!sameReaders(record, document)) add('readers', fileId);
  }
  const contents = await mapWithConcurrency(
    both,
    READS_AT_ONCE,
    async ([fileId, record, document]) =>
      (await sameContent(fileId, record, document, git, store))
        ? undefined
        : fileId,
  );
  for (const fileId of contents) {
    if (fileId !== undefined) add('content', fileId);
  }
  for (const fileId of Object.keys(storeDocuments)) {
    if (!Object.hasOwn(gitDocuments, fileId)) add('only-in-store', fileId);
  }

  const gitFolders = git.manifest.folders;
  const storeFolders = store.manifest.folders;
  for (const [folderId, record] of Object.entries(gitFolders)) {
    const folder = own(storeFolders, folderId);
    if (folder === undefined) {
      if (record.stableSlug !== undefined) add('only-in-git', folderId);
      continue;
    }
    if (folder.shortId !== record.shortId) add('short-id', folderId);
    if (folder.address !== record.stableSlug) add('address', folderId);
  }
  for (const [folderId, folder] of Object.entries(storeFolders)) {
    if (!Object.hasOwn(gitFolders, folderId) && folder.address !== undefined) {
      add('only-in-store', folderId);
    }
  }

  const addresses = new Set([
    ...Object.keys(git.manifest.redirects),
    ...Object.keys(store.manifest.redirects),
  ]);
  for (const address of addresses) {
    const left = own(git.manifest.redirects, address);
    const right = own(store.manifest.redirects, address);
    // Each pipeline dates a redirect by its own run, so the date may differ.
    if (
      left?.googleFileId !== right?.googleFileId ||
      left?.targetSlug !== right?.targetSlug
    ) {
      add('redirect', address);
    }
  }

  return differences.sort((a, b) =>
    a.code === b.code
      ? a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0
      : a.code < b.code
        ? -1
        : 1,
  );
}
