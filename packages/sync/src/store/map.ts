/**
 * The access map the site Worker reads from the store (ADR-053).
 *
 * It is what serving needs and nothing more: every document's address, short
 * ID, class, the objects it is served from and the facts its listings show;
 * the folder tree, which draws the navigation and against which each class
 * is checked; the classes; and the redirects of old addresses. It names no
 * reader: classes name rules, which the deployed configuration turns into
 * groups (see `access.ts`).
 *
 * The publisher writes it under the hash of its canonical bytes, and the
 * Worker parses it whole before it trusts any of it: a map that does not
 * parse admits no one. Web-standard only.
 */
import {
  DOCUMENT_FORMATS,
  type DocumentFormat,
} from '@ctcstack/ctcdocs-core/document-format';
import { z } from 'zod';

import { type StoreClass } from './access.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import { HASH, mapKey } from './layout.js';
import { type PublishedManifest } from './manifest.js';
import {
  ADDRESS,
  CLASS_ID,
  classSchema,
  DRIVE_ID,
  issueFields,
  keyedBy,
  PUBLISHED_SHORT_ID,
  sortedList,
  storeKey,
} from './schema-parts.js';

/** The map schema this code writes. */
export const MAP_SCHEMA_VERSION = 1;

const folderSchema = z
  .object({
    parent: z.string().regex(DRIVE_ID),
    /** The name the site shows, without its order number. */
    label: z.string().min(1),
    /** The editor's order number (ADR-013), or `null`. */
    order: z.number().int().nonnegative().nullable(),
    address: z.string().regex(ADDRESS).optional(),
    shortId: z.string().regex(PUBLISHED_SHORT_ID).optional(),
  })
  .strict();

const documentSchema = z
  .object({
    address: z.string().regex(ADDRESS),
    title: z.string().min(1),
    description: z.string().min(1).optional(),
    /** When it was last edited in Drive. */
    modified: z.iso.datetime(),
    format: z.enum(DOCUMENT_FORMATS),
    /** The Drive folder it sits in: the root, or one of `folders`. */
    folder: z.string().regex(DRIVE_ID),
    order: z.number().int().nonnegative().nullable(),
    class: z.string().regex(CLASS_ID),
    /** The hash its `md/` object must carry to be served or searched. */
    md: z.string().regex(HASH),
    /** Its rendered parts, once the renderer writes them (slice 4). */
    parts: storeKey('html/').optional(),
    /** Its images and files, sorted. */
    files: sortedList(storeKey('files/')),
  })
  .strict();

const mapSchema = z
  .object({
    schemaVersion: z.literal(MAP_SCHEMA_VERSION),
    root: z.string().regex(DRIVE_ID),
    classes: keyedBy(CLASS_ID, classSchema),
    folders: keyedBy(DRIVE_ID, folderSchema),
    /** Documents by short ID. */
    documents: keyedBy(PUBLISHED_SHORT_ID, documentSchema),
    /** An old address, and the short ID of the document now behind it. */
    redirects: keyedBy(ADDRESS, z.string().regex(PUBLISHED_SHORT_ID)),
  })
  .strict();

export interface MapFolder {
  readonly parent: string;
  readonly label: string;
  readonly order: number | null;
  readonly address?: string;
  readonly shortId?: string;
}

export interface MapDocument {
  readonly address: string;
  readonly title: string;
  readonly description?: string;
  readonly modified: string;
  readonly format: DocumentFormat;
  readonly folder: string;
  readonly order: number | null;
  readonly class: string;
  readonly md: string;
  readonly parts?: string;
  readonly files: readonly string[];
}

export interface StoreMap {
  readonly schemaVersion: typeof MAP_SCHEMA_VERSION;
  readonly root: string;
  readonly classes: Readonly<Record<string, StoreClass>>;
  readonly folders: Readonly<Record<string, MapFolder>>;
  readonly documents: Readonly<Record<string, MapDocument>>;
  readonly redirects: Readonly<Record<string, string>>;
}

export class StoreMapError extends Error {
  override readonly name = 'StoreMapError';
}

/**
 * A map's parsed JSON, checked whole. It refuses an unknown field, a key or
 * value outside its pattern and an unsorted list, and never says which
 * value, since a value can be a title.
 */
export function parseStoreMap(value: unknown): StoreMap {
  const parsed = mapSchema.safeParse(value);
  if (!parsed.success) {
    throw new StoreMapError(
      `The access map does not have the expected shape (${issueFields(parsed.error)}).`,
    );
  }
  return parsed.data as StoreMap;
}

/** A map's bytes as the store keeps them, and the key they go under. */
export async function serializeStoreMap(
  map: StoreMap,
): Promise<{ key: string; bytes: Uint8Array }> {
  const bytes = canonicalJson(parseStoreMap(map));
  return { key: mapKey(await sha256Hex(bytes)), bytes };
}

/**
 * The map a manifest gives: each document by short ID with what serving
 * needs, the folders below the root, the classes, and each redirect whose
 * target is a published document. The check step compares the two apart
 * from this, so a mistake here is caught before it is written.
 */
export function mapOfManifest(manifest: PublishedManifest): StoreMap {
  const shortIds = new Map<string, string>();
  const documents: Record<string, MapDocument> = {};
  for (const [fileId, document] of Object.entries(manifest.documents)) {
    shortIds.set(fileId, document.shortId);
    documents[document.shortId] = {
      address: document.address,
      title: document.title,
      ...(document.description === undefined
        ? {}
        : { description: document.description }),
      modified: document.googleModifiedTime,
      format: document.format,
      folder: document.googleParentId,
      order: document.order,
      class: document.class,
      md: document.objects.md,
      ...(document.objects.parts === undefined
        ? {}
        : { parts: document.objects.parts }),
      files: document.objects.files,
    };
  }
  const folders: Record<string, MapFolder> = {};
  for (const [id, folder] of Object.entries(manifest.folders)) {
    if (id === manifest.rootFolderId || folder.googleParentId === null) {
      continue;
    }
    folders[id] = {
      parent: folder.googleParentId,
      label: folder.label,
      order: folder.order,
      ...(folder.address === undefined ? {} : { address: folder.address }),
      ...(folder.shortId === undefined ? {} : { shortId: folder.shortId }),
    };
  }
  const redirects: Record<string, string> = {};
  for (const [address, redirect] of Object.entries(manifest.redirects)) {
    const shortId = shortIds.get(redirect.googleFileId);
    if (shortId !== undefined) {
      redirects[address] = shortId;
    }
  }
  return {
    schemaVersion: MAP_SCHEMA_VERSION,
    root: manifest.rootFolderId,
    classes: manifest.classes,
    folders,
    documents,
    redirects,
  };
}
