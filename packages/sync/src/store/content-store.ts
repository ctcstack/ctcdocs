/**
 * Generated content kept in an R2 bucket instead of Git (ADR-053).
 *
 * The bucket holds one archive of every path the sync may write, the
 * archive before it, and `current.json`, which names them. A write uploads
 * a new archive, moves the pointer with one conditional write, and only then
 * deletes the archive nothing names any more, so a write cut short changes
 * nothing. A pull unpacks the archive the pointer names into the working
 * tree through the atomic writer, so a pull cut short changes nothing either.
 *
 * The transport is the caller's: the publisher's container reaches the bucket
 * through an outbound handler, a developer through Wrangler and their own
 * login. This module never holds a credential.
 */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

import {
  GENERATED_DIRECTORY_ALLOWLIST,
  GENERATED_FILE_ALLOWLIST,
  isGeneratedPathAllowed,
} from '@ctcstack/ctcdocs-core';
import { z } from 'zod';

import { writeGeneratedOutputAtomically } from '../output/atomic-writer.js';
import { packTar, readTar, TAR_SAFETY_LIMITS, UnsafeTarError } from './tar.js';

/** What a bucket must do for the store: read, write conditionally, delete. */
export interface ContentStoreTransport {
  /** The object, with the entity tag a conditional write names, or none. */
  get(key: string): Promise<{ bytes: Uint8Array; etag: string } | undefined>;
  /**
   * Writes the object. `ifMatch` writes only over that version, `ifNoneMatch`
   * only where nothing is; either refused rejects with
   * `ContentStorePreconditionError`.
   */
  put(
    key: string,
    bytes: Uint8Array,
    conditions?: { ifMatch?: string; ifNoneMatch?: boolean },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export class ContentStorePreconditionError extends Error {
  override readonly name = 'ContentStorePreconditionError';
  constructor(key: string) {
    super(`${key} changed while it was being written; nothing was moved.`);
  }
}

export class ContentStoreError extends Error {
  override readonly name = 'ContentStoreError';
}

const POINTER_KEY = 'current.json';
const ARCHIVE_KEY = /^archives\/[\w.-]+\.tar\.zst$/u;

const pointerSchema = z
  .object({
    schemaVersion: z.literal(1),
    archive: z.string().regex(ARCHIVE_KEY),
    previous: z.string().regex(ARCHIVE_KEY).optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    platformVersion: z.string().min(1),
    codeVersion: z.string().min(1),
    time: z.iso.datetime(),
  })
  .strict();

type ContentPointer = z.infer<typeof pointerSchema>;

async function generatedFiles(
  root: string,
  path: string,
): Promise<Array<{ path: string; bytes: Uint8Array }>> {
  const absolute = resolve(root, path);
  let entry;
  try {
    entry = await lstat(absolute);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  if (entry.isSymbolicLink()) {
    throw new ContentStoreError(
      `${path} is a symbolic link; it is not packed.`,
    );
  }
  if (entry.isFile()) {
    return [{ path, bytes: await readFile(absolute) }];
  }
  if (!entry.isDirectory()) {
    return [];
  }
  const files = [];
  for (const name of (await readdir(absolute)).sort()) {
    files.push(
      ...(await generatedFiles(
        root,
        relative(root, resolve(absolute, name)).split(sep).join('/'),
      )),
    );
  }
  return files;
}

/** The zstd-compressed archive of every generated file in `root`. */
export async function packContent(root: string): Promise<Uint8Array> {
  const files = [];
  for (const path of [
    ...GENERATED_DIRECTORY_ALLOWLIST,
    ...GENERATED_FILE_ALLOWLIST,
  ]) {
    files.push(...(await generatedFiles(root, path)));
  }
  for (const file of files) {
    if (!isGeneratedPathAllowed(file.path)) {
      throw new ContentStoreError(`${file.path} is not a generated path.`);
    }
  }
  // A pull restores through the atomic writer, which needs every one of these.
  const packed = new Set(files.map((file) => file.path));
  for (const required of GENERATED_FILE_ALLOWLIST) {
    if (!packed.has(required)) {
      throw new ContentStoreError(
        `${required} is missing; a sync writes it before the content is stored.`,
      );
    }
  }
  return zstdCompressSync(packTar(files));
}

/** The files of an archive, each under a path the sync may write. */
export function unpackContent(archive: Uint8Array): Map<string, Uint8Array> {
  let tar: Uint8Array;
  try {
    tar = zstdDecompressSync(archive, {
      maxOutputLength: TAR_SAFETY_LIMITS.maxTotalBytes,
    });
  } catch {
    throw new UnsafeTarError(
      'The archive is not zstd, or is larger than allowed.',
    );
  }
  const files = new Map<string, Uint8Array>();
  for (const entry of readTar(tar)) {
    if (!isGeneratedPathAllowed(entry.path)) {
      throw new UnsafeTarError(
        'The archive holds a path the sync may not write.',
      );
    }
    files.set(entry.path, entry.bytes);
  }
  return files;
}

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

async function readPointer(
  transport: ContentStoreTransport,
): Promise<{ pointer: ContentPointer; etag: string } | undefined> {
  const object = await transport.get(POINTER_KEY);
  if (!object) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(object.bytes));
  } catch {
    throw new ContentStoreError(`${POINTER_KEY} is not JSON.`);
  }
  const result = pointerSchema.safeParse(parsed);
  if (!result.success) {
    throw new ContentStoreError(`${POINTER_KEY} is not a content pointer.`);
  }
  return { pointer: result.data, etag: object.etag };
}

export interface WriteContentOptions {
  /** The platform version that produced the content. */
  platformVersion: string;
  /** The project's code version, such as the image it ran in. */
  codeVersion: string;
  now?: () => Date;
}

export interface WriteContentResult {
  archive: string;
  previous?: string;
  changed: boolean;
}

/**
 * Stores the generated files of `root` as the current content. Content the
 * pointer already names is not written again.
 */
export async function writeContent(
  root: string,
  transport: ContentStoreTransport,
  options: WriteContentOptions,
): Promise<WriteContentResult> {
  const current = await readPointer(transport);
  const archive = await packContent(root);
  const digest = sha256(archive);
  if (current?.pointer.sha256 === digest) {
    return {
      archive: current.pointer.archive,
      ...(current.pointer.previous
        ? { previous: current.pointer.previous }
        : {}),
      changed: false,
    };
  }
  const time = (options.now ?? (() => new Date()))().toISOString();
  const key = `archives/${time.replace(/[:.]/gu, '-')}-${digest.slice(0, 12)}.tar.zst`;
  await transport.put(key, archive, { ifNoneMatch: true });
  const pointer: ContentPointer = {
    schemaVersion: 1,
    archive: key,
    ...(current ? { previous: current.pointer.archive } : {}),
    sha256: digest,
    platformVersion: options.platformVersion,
    codeVersion: options.codeVersion,
    time,
  };
  try {
    await transport.put(
      POINTER_KEY,
      new TextEncoder().encode(`${JSON.stringify(pointer, null, 2)}\n`),
      current ? { ifMatch: current.etag } : { ifNoneMatch: true },
    );
  } catch (error: unknown) {
    // Nothing names the new archive, and nothing ever would: remove it.
    await transport.delete(key).catch(() => undefined);
    throw error;
  }
  const stale = current?.pointer.previous;
  if (stale && stale !== key && stale !== current.pointer.archive) {
    await transport.delete(stale);
  }
  return {
    archive: key,
    ...(pointer.previous ? { previous: pointer.previous } : {}),
    changed: true,
  };
}

export type PullContentResult =
  { pulled: false } | { pulled: true; pointer: ContentPointer; files: number };

/**
 * Replaces the generated files of `root` with the current content. A bucket
 * that holds none yet leaves the working tree as it is: during a migration,
 * the content committed to Git is where the first publish starts.
 */
export async function pullContent(
  root: string,
  transport: ContentStoreTransport,
  options: { validate?: (stagedRoot: string) => Promise<void> } = {},
): Promise<PullContentResult> {
  const current = await readPointer(transport);
  if (!current) {
    return { pulled: false };
  }
  const object = await transport.get(current.pointer.archive);
  if (!object) {
    throw new ContentStoreError(
      `${current.pointer.archive}, which ${POINTER_KEY} names, is missing.`,
    );
  }
  if (sha256(object.bytes) !== current.pointer.sha256) {
    throw new ContentStoreError(
      `${current.pointer.archive} does not match the digest ${POINTER_KEY} records.`,
    );
  }
  const files = unpackContent(object.bytes);
  await writeGeneratedOutputAtomically(root, files, {
    ...(options.validate ? { validate: options.validate } : {}),
  });
  return { pulled: true, pointer: current.pointer, files: files.size };
}
