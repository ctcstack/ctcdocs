/**
 * One document's publish into the store (ADR-053): the sync's own conversion,
 * then its text and files as the store keeps them.
 *
 * - `text/` holds the body as converted, without frontmatter: the facts
 *   frontmatter held go to the manifest. Links to other documents are
 *   already permanent links, as the sync writes them.
 * - An image is named in the text by its key in the store,
 *   `files/<document ID>/<hash>.<extension>`, so the text names exactly the
 *   bytes it shows and the renderer maps each key to the address it serves
 *   the file at. A PDF's file is listed in the document's objects, and its
 *   facts keep the name a download takes.
 *
 * A PDF or a spreadsheet Drive reports unchanged reuses its previous text and
 * file from the bucket, as the sync reuses its previous page. Nothing here
 * writes the bucket: the publish writes what this returns.
 */
import {
  type ConvertedDocument,
  convertDocument,
  type ConvertDocumentInput,
  type DocumentSources,
  type PreviousPage,
  sourceUrl,
} from '../conversion/convert-document.js';
import { documentLinks } from '../links/document-links.js';
import {
  computeGeneratedContentHash,
  pageFormat,
} from '../markdown/generated-document.js';
import { sha256Hex } from '../store/canonical.js';
import { fileKey, textKey } from '../store/layout.js';
import type { PublishedDocument } from '../store/manifest.js';

/** The media type of each extension a document's file is stored with. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  gif: 'image/gif',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

/** The facts of a document's record that its conversion decides. */
export type ConvertedFacts = Pick<
  PublishedDocument,
  | 'title'
  | 'description'
  | 'googleModifiedTime'
  | 'googleCreatedTime'
  | 'sourceUrl'
  | 'format'
  | 'exportMode'
  | 'contentHash'
  | 'sourceChecksum'
  | 'pdfTextVersion'
  | 'sheetVersion'
  | 'undescribedImages'
  | 'croppedImages'
  | 'imageVersion'
  | 'warnings'
  | 'pdf'
  | 'sheet'
  | 'media'
  | 'links'
> & {
  readonly objects: Pick<PublishedDocument['objects'], 'text' | 'files'>;
};

export interface StoredDocument {
  readonly text: { readonly key: string; readonly bytes: Uint8Array };
  /** Sorted by key, each once. */
  readonly files: readonly {
    readonly key: string;
    readonly bytes: Uint8Array;
    readonly contentType: string;
    /** Where a Git project writes it, which the secret scan reads it as. */
    readonly path: string;
  }[];
  readonly facts: ConvertedFacts;
  /** What the title report needs (ADR-030), as the sync reports it. */
  readonly titleFacts: ConvertedDocument['titleFacts'];
  readonly removedTitleHeading: boolean;
  /** A spreadsheet as it was read, when it was read rather than reused. */
  readonly workbook?: ConvertedDocument['workbook'];
}

/** The document as the current manifest holds it, and how to read its objects. */
export interface StoredPrevious {
  readonly document: PublishedDocument;
  /** An object's bytes, or `undefined` when the bucket does not hold it. */
  readonly read: (key: string) => Promise<Uint8Array | undefined>;
}

export interface StoreDocumentInput extends Omit<
  ConvertDocumentInput,
  'previous' | 'assetReference'
> {
  /** Given only while every object the manifest names for it is stored. */
  readonly previous?: StoredPrevious | undefined;
  /** The site's origins, which tell a link to the site from one outside it. */
  readonly siteOrigins: readonly string[];
}

const ascending = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

function extensionOf(path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1);
  if (CONTENT_TYPES[extension] === undefined) {
    throw new Error(
      'A converted file has an extension the store does not keep.',
    );
  }
  return extension;
}

/** The previous page, as the conversion reads one, from the store. */
function previousPage(previous: StoredPrevious): PreviousPage {
  const { document, read } = previous;
  return {
    exportMode: document.exportMode,
    title: document.title,
    description: document.description,
    warnings: document.warnings,
    sourceChecksum: document.sourceChecksum,
    pdfTextVersion: document.pdfTextVersion,
    sheetVersion: document.sheetVersion,
    page: async () => {
      const [text, ...files] = await Promise.all(
        [document.objects.text, ...document.objects.files].map(read),
      );
      if (text === undefined || files.some((file) => file === undefined)) {
        return undefined;
      }
      let body: string;
      try {
        body = new TextDecoder('utf-8', { fatal: true }).decode(text);
      } catch {
        // Not text it wrote: read Drive again rather than reuse it.
        return undefined;
      }
      return {
        body,
        pdf: document.pdf,
        sheet: document.sheet,
        files: files.filter((file) => file !== undefined),
      };
    },
  };
}

/** What a document's links point at, as the manifest records them. */
function recordedLinks(
  body: string,
  siteOrigins: readonly string[],
): PublishedDocument['links'] {
  const permanent = new Set<string>();
  const google = new Set<string>();
  const addresses = new Set<string>();
  for (const link of documentLinks(body, siteOrigins)) {
    if (link.kind === 'permanent') {
      permanent.add(link.shortId);
    } else if (link.kind === 'google') {
      google.add(link.fileId);
    } else if (link.kind === 'address' && link.path !== '') {
      // The site's root is its home page, never an item's address.
      addresses.add(link.path);
    }
  }
  return {
    permanent: [...permanent].sort(ascending),
    google: [...google].sort(ascending),
    addresses: [...addresses].sort(ascending),
  };
}

/** Converts one document and lays it out as the store keeps it. */
export async function storeDocument(
  input: StoreDocumentInput,
  sources: DocumentSources,
): Promise<StoredDocument> {
  const { previous, siteOrigins, ...conversion } = input;
  const { item } = input;
  const converted = await convertDocument(
    {
      ...conversion,
      previous: previous && previousPage(previous),
      assetReference: ({ hash, extension }) =>
        fileKey(item.id, hash, extension),
    },
    sources,
  );
  const files = new Map<
    string,
    { key: string; bytes: Uint8Array; contentType: string; path: string }
  >();
  for (const asset of converted.assets) {
    const extension = extensionOf(asset.repositoryPath);
    const key = fileKey(item.id, await sha256Hex(asset.bytes), extension);
    files.set(key, {
      key,
      bytes: asset.bytes,
      contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
      path: asset.repositoryPath,
    });
  }
  const sortedFiles = [...files.values()].sort((left, right) =>
    ascending(left.key, right.key),
  );
  const bytes = new TextEncoder().encode(converted.body);
  const text = { key: textKey(await sha256Hex(bytes)), bytes };
  const facts: ConvertedFacts = {
    title: input.title,
    ...(converted.description ? { description: converted.description } : {}),
    googleModifiedTime: item.modifiedTime,
    googleCreatedTime: item.createdTime,
    sourceUrl: sourceUrl(item.id, item.mimeType),
    format: pageFormat(converted),
    exportMode: converted.exportMode,
    contentHash: computeGeneratedContentHash(converted.body, converted.assets),
    ...(converted.sourceChecksum
      ? { sourceChecksum: converted.sourceChecksum }
      : {}),
    ...(converted.pdfTextVersion
      ? { pdfTextVersion: converted.pdfTextVersion }
      : {}),
    ...(converted.sheetVersion ? { sheetVersion: converted.sheetVersion } : {}),
    ...(converted.undescribedImages === undefined
      ? {}
      : { undescribedImages: converted.undescribedImages }),
    ...(converted.croppedImages === undefined
      ? {}
      : { croppedImages: converted.croppedImages }),
    ...(converted.imageVersion === undefined
      ? {}
      : { imageVersion: converted.imageVersion }),
    warnings: [...converted.warnings].sort(ascending),
    ...(converted.pdf ? { pdf: converted.pdf } : {}),
    ...(converted.sheet ? { sheet: converted.sheet } : {}),
    ...(converted.media ? { media: converted.media } : {}),
    links: recordedLinks(converted.body, siteOrigins),
    objects: { text: text.key, files: sortedFiles.map((file) => file.key) },
  };
  return {
    text,
    files: sortedFiles,
    facts,
    titleFacts: converted.titleFacts,
    removedTitleHeading: converted.removedTitleHeading,
    ...(converted.workbook ? { workbook: converted.workbook } : {}),
  };
}
