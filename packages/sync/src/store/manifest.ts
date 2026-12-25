/**
 * The manifest a publish keeps in the store (ADR-053): the security state.
 *
 * It holds what Drive cannot give back: every document's address, short ID,
 * class and readers history, its outbound links and the names of its
 * objects; the folders, the redirects and the documents held back; the
 * classes; and the versions of the converter, the normalizer and the
 * renderer. It holds no time of the run, so equal states have equal bytes
 * and equal names.
 *
 * Its `store` index is derived from the documents when it is written and
 * checked against them when it is read, so the store's garbage collection
 * and repair, which read only that index, always see what the documents
 * name. Web-standard only.
 */
import { DOCUMENT_FORMATS } from '@ctcstack/ctcdocs-core/document-format';
import { z } from 'zod';

import { type StoreClass } from './access.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import { HASH, manifestKey } from './layout.js';
import {
  ADDRESS,
  CLASS_ID,
  classSchema,
  DRIVE_ID,
  GROUP,
  issueFields,
  keyedBy,
  PUBLISHED_SHORT_ID,
  sortedList,
  storeKey,
} from './schema-parts.js';
import {
  documentLabelsSchema,
  mediaFactsSchema,
  pdfFactsSchema,
  sheetFactsSchema,
} from './page-facts.js';
import { type StoreIndex } from './state.js';

/** The manifest schema this code writes. */
export const STORE_MANIFEST_SCHEMA_VERSION = 1;

const checksum = z.string().regex(/^sha256:[a-f0-9]{64}$/u);
const group = z.string().regex(GROUP);
const readers = z.union([z.literal('*'), sortedList(group)]);

/**
 * A redirect from an old address (ADR-022): the document behind it and when
 * the address was retired, which a run keeps once it is set.
 */
export const manifestRedirectSchema = z.object({
  googleFileId: z.string().min(1),
  targetSlug: z.string().min(1),
  createdAt: z.iso.datetime(),
});

/*
 * A document a run could not export for a reason of its own (ADR-026), and
 * the Drive version it failed at. The next run leaves it held, without
 * exporting it again, until Drive reports a newer version (ADR-053). A
 * document held for a secret scan finding also records the scan's setup, and
 * is tried again once that changes (ADR-056).
 */
export const manifestHeldSchema = z
  .object({
    reason: z.enum([
      'export-too-large',
      'download-restricted',
      'content-rejected',
      'secret-found',
    ]),
    detail: z.string().min(1).optional(),
    googleModifiedTime: z.iso.datetime(),
    scan: z
      .string()
      .regex(/^[a-f0-9]{16}$/u)
      .optional(),
  })
  .refine(
    (held) => (held.reason === 'secret-found') === (held.scan !== undefined),
    {
      message:
        'A hold records the scan setup exactly when a secret is the reason.',
    },
  );

const documentSchema = z
  .object({
    shortId: z.string().regex(PUBLISHED_SHORT_ID),
    address: z.string().regex(ADDRESS),
    googleParentId: z.string().regex(DRIVE_ID),
    googleName: z.string(),
    title: z.string().min(1),
    /** The editor's order number in its name (ADR-013), or `null`. */
    order: z.number().int().nonnegative().nullable(),
    description: z.string().min(1).optional(),
    googleModifiedTime: z.iso.datetime(),
    googleCreatedTime: z.iso.datetime().optional(),
    sourceUrl: z.url(),
    format: z.enum(DOCUMENT_FORMATS),
    exportMode: z.enum([
      'markdown',
      'html-zip',
      'hybrid',
      'pdf',
      'sheet',
      'video',
      'audio',
    ]),
    /**
     * SHA-256 of its body and files as the store keeps them. The Git sync
     * records the same hash over its page, whose images are named otherwise,
     * so the two agree only for a document without images.
     */
    contentHash: checksum,
    sourceChecksum: checksum.optional(),
    pdfTextVersion: z.number().int().positive().optional(),
    sheetVersion: z.number().int().positive().optional(),
    undescribedImages: z.number().int().nonnegative().optional(),
    croppedImages: z.number().int().nonnegative().optional(),
    imageVersion: z.number().int().positive().optional(),
    warnings: sortedList(z.string().min(1)),
    /**
     * What its page says of a PDF, a spreadsheet or a recording, as a
     * generated page's frontmatter did (ADR-027, ADR-046, ADR-047).
     */
    pdf: pdfFactsSchema.optional(),
    sheet: sheetFactsSchema.optional(),
    media: mediaFactsSchema.optional(),
    /** What it says of itself by the project's rules (ADR-061). */
    labels: documentLabelsSchema.optional(),
    /**
     * The readers it was last published with (ADR-039) and the folder chain
     * it was published from; `held` is the chain it moved to, and the rules
     * on it then, while a move that would widen them waits.
     */
    readers: z
      .object({
        groups: readers,
        chain: z.array(z.string().regex(DRIVE_ID)).min(1),
        held: z
          .object({
            chain: z.array(z.string().regex(DRIVE_ID)).min(1),
            rules: z.string().regex(/^[a-f0-9]{16}$/u),
          })
          .strict()
          .optional(),
      })
      .strict(),
    class: z.string().regex(CLASS_ID),
    /** The folder labels its page names, from the root down (ADR-042). */
    folderPath: z.array(z.string().min(1)),
    /**
     * What its links point at, as the corpus could tell when it was
     * converted: published items by short ID, Drive files not published
     * then by ID, and site paths that named no item then. A run reads them
     * to tell which documents a change to the corpus reaches.
     */
    links: z
      .object({
        permanent: sortedList(z.string().regex(PUBLISHED_SHORT_ID)),
        google: sortedList(z.string().regex(DRIVE_ID)),
        addresses: sortedList(z.string().min(1)),
      })
      .strict(),
    objects: z
      .object({
        text: storeKey('text/'),
        md: z.string().regex(HASH),
        /**
         * The length of its `md/` object's text, as a JavaScript string
         * counts it, which the MCP server reports (ADR-044).
         */
        characters: z.number().int().nonnegative(),
        /** Its rendered parts, once the renderer writes them (slice 4). */
        parts: storeKey('html/').optional(),
        files: sortedList(storeKey('files/')),
        /**
         * The company facts its text names (ADR-060), and a digest of what
         * its last render filled them with; absent for one that names none.
         */
        companyFacts: z
          .object({
            keys: sortedList(z.string().min(1)),
            digest: z.string().regex(HASH),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (document) =>
      (document.format === 'pdf') === (document.pdf !== undefined) &&
      (document.format === 'sheet') === (document.sheet !== undefined) &&
      (document.media === undefined
        ? document.format !== 'video' && document.format !== 'audio'
        : document.media.kind === document.format),
    { message: 'A document records the facts its format has, and no others.' },
  );

const folderSchema = z
  .object({
    /** `null` for the root, which is in the record too. */
    googleParentId: z.string().regex(DRIVE_ID).nullable(),
    googleName: z.string(),
    label: z.string().min(1),
    order: z.number().int().nonnegative().nullable(),
    address: z.string().regex(ADDRESS).optional(),
    shortId: z.string().regex(PUBLISHED_SHORT_ID).optional(),
  })
  .strict();

const indexSchema = z
  .object({
    objects: z.array(z.string()),
    md: z.record(z.string(), z.string()),
  })
  .strict();

const manifestSchema = z
  .object({
    schemaVersion: z.literal(STORE_MANIFEST_SCHEMA_VERSION),
    versions: z
      .object({
        converter: z.string().min(1),
        normalizer: z.string().min(1),
        renderer: z.string().min(1),
      })
      .strict(),
    driveId: z.string().regex(DRIVE_ID),
    rootFolderId: z.string().regex(DRIVE_ID),
    /** Published documents, by Drive file ID. */
    documents: keyedBy(DRIVE_ID, documentSchema),
    folders: keyedBy(DRIVE_ID, folderSchema),
    redirects: keyedBy(ADDRESS, manifestRedirectSchema.strict()),
    /**
     * Documents a run could not export, by Drive file ID: each keeps the
     * version in `documents`, if it has one. A move that waits for a rule is
     * not held here but in its document's `readers.held`.
     */
    held: keyedBy(DRIVE_ID, manifestHeldSchema),
    classes: keyedBy(CLASS_ID, classSchema),
    /**
     * The company facts its documents were filled with (ADR-060), and the
     * sheet they were read from.
     */
    companyFacts: z
      .object({
        sheet: z.string().regex(DRIVE_ID),
        object: storeKey('facts/'),
      })
      .strict()
      .optional(),
    store: indexSchema,
  })
  .strict();

export type PublishedManifest = Omit<
  z.infer<typeof manifestSchema>,
  'classes' | 'store'
> & {
  readonly classes: Readonly<Record<string, StoreClass>>;
  readonly store: StoreIndex;
};
export type PublishedDocument = z.infer<typeof documentSchema>;
export type PublishedFolder = z.infer<typeof folderSchema>;
export type ManifestRedirect = z.infer<typeof manifestRedirectSchema>;
export type ManifestHeldDocument = z.infer<typeof manifestHeldSchema>;

export class PublishedManifestError extends Error {
  override readonly name = 'PublishedManifestError';
}

/**
 * The store index a manifest names: its documents' objects and `md/` hashes,
 * and its company facts.
 */
export function storeIndexOfDocuments(
  documents: PublishedManifest['documents'],
  companyFacts?: string,
): StoreIndex {
  const objects = new Set<string>(companyFacts ? [companyFacts] : []);
  const md: Record<string, string> = {};
  for (const document of Object.values(documents)) {
    objects.add(document.objects.text);
    if (document.objects.parts !== undefined) {
      objects.add(document.objects.parts);
    }
    for (const file of document.objects.files) {
      objects.add(file);
    }
    md[document.shortId] = document.objects.md;
  }
  return { objects: [...objects].sort(), md };
}

function sameIndex(left: StoreIndex, right: StoreIndex): boolean {
  const leftMd = Object.entries(left.md).sort(([a], [b]) => (a < b ? -1 : 1));
  const rightMd = Object.entries(right.md).sort(([a], [b]) => (a < b ? -1 : 1));
  return (
    left.objects.length === right.objects.length &&
    left.objects.every((key, index) => key === right.objects[index]) &&
    leftMd.length === rightMd.length &&
    leftMd.every(
      ([shortId, hash], index) =>
        shortId === rightMd[index]?.[0] && hash === rightMd[index][1],
    )
  );
}

/**
 * A manifest's parsed JSON, checked whole: its shape, a short ID and an
 * address used once, and a store index equal to what its documents name.
 * The error names fields, never a value.
 */
export function parsePublishedManifest(value: unknown): PublishedManifest {
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new PublishedManifestError(
      `The manifest does not have the expected shape (${issueFields(parsed.error)}).`,
    );
  }
  const manifest = parsed.data as PublishedManifest;
  const shortIds = new Set<string>();
  const addresses = new Set<string>();
  for (const document of Object.values(manifest.documents)) {
    if (shortIds.has(document.shortId) || addresses.has(document.address)) {
      throw new PublishedManifestError(
        'Two documents in the manifest share a short ID or an address.',
      );
    }
    shortIds.add(document.shortId);
    addresses.add(document.address);
  }
  for (const [id, folder] of Object.entries(manifest.folders)) {
    if ((folder.googleParentId === null) !== (id === manifest.rootFolderId)) {
      throw new PublishedManifestError(
        'A folder other than the root has no parent, or the root has one.',
      );
    }
  }
  if (
    !sameIndex(
      manifest.store,
      storeIndexOfDocuments(manifest.documents, manifest.companyFacts?.object),
    )
  ) {
    throw new PublishedManifestError(
      "The manifest's store index is not what its documents name.",
    );
  }
  return manifest;
}

/**
 * A manifest's bytes as the store keeps them, with its store index derived
 * from its documents, and the key they go under.
 */
export async function serializePublishedManifest(
  manifest: Omit<PublishedManifest, 'store'>,
): Promise<{
  key: string;
  bytes: Uint8Array;
  manifest: PublishedManifest;
}> {
  const complete = parsePublishedManifest({
    ...manifest,
    store: storeIndexOfDocuments(manifest.documents),
  });
  const bytes = canonicalJson(complete);
  return {
    key: manifestKey(await sha256Hex(bytes)),
    bytes,
    manifest: complete,
  };
}
