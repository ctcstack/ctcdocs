/**
 * The bucket the content store is kept in (ADR-053), as the store sees it:
 * a few operations R2 offers, behind an interface a test can hold in memory.
 * Every key is checked against the store's layout before it is used.
 * Web-standard only.
 */
import { checkedStoreKey, STORE_PREFIXES, StoreKeyError } from './layout.js';

export interface StoredObject {
  bytes: Uint8Array;
  etag: string;
  metadata: Readonly<Record<string, string>>;
}

export interface ListedObject {
  key: string;
  uploaded: Date;
  /** Its length in bytes. */
  size: number;
  metadata: Readonly<Record<string, string>>;
}

export interface PutOptions {
  metadata?: Readonly<Record<string, string>>;
  contentType?: string;
  /** Write only if the object's ETag is this one. */
  ifMatch?: string;
  /** Write only if there is no object under the key. */
  ifAbsent?: boolean;
}

export interface StoreBucket {
  get(key: string): Promise<StoredObject | undefined>;
  /** Throws `StorePreconditionError` when a condition fails. */
  put(key: string, bytes: Uint8Array, options?: PutOptions): Promise<string>;
  delete(keys: readonly string[]): Promise<void>;
  /**
   * Every object under `prefix`, one of the store's prefixes or a path within
   * one. Custom metadata comes only when asked for: R2 lists fewer objects a
   * page with it.
   */
  list(
    prefix: string,
    options?: { metadata?: boolean },
  ): Promise<ListedObject[]>;
}

export class StorePreconditionError extends Error {
  override readonly name = 'StorePreconditionError';
}

export class StoreReadOnlyError extends Error {
  override readonly name = 'StoreReadOnlyError';
}

/** The part of a Worker's R2 binding the store uses. */
export interface R2BucketLike {
  get(key: string): Promise<{
    etag: string;
    customMetadata?: Record<string, string>;
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;
  put(
    key: string,
    value: Uint8Array,
    options?: {
      customMetadata?: Record<string, string>;
      httpMetadata?: { contentType?: string };
      onlyIf?: { etagMatches?: string } | Headers;
    },
  ): Promise<{ etag: string } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options: {
    prefix: string;
    cursor?: string;
    include?: ('customMetadata' | 'httpMetadata')[];
  }): Promise<{
    objects: {
      key: string;
      uploaded: Date;
      size: number;
      customMetadata?: Record<string, string>;
    }[];
    truncated: boolean;
    cursor?: string;
  }>;
}

/** `prefix`, or a `StoreKeyError` if it is not within the store's layout. */
export function checkedStorePrefix(prefix: string): string {
  if (
    !STORE_PREFIXES.some((allowed) => prefix.startsWith(allowed)) ||
    prefix.includes('..')
  ) {
    throw new StoreKeyError('A listing is outside the store layout.');
  }
  return prefix;
}

/** R2 deletes at most this many keys in one call. */
const DELETE_BATCH = 1_000;

/** The store's bucket over a Worker's R2 binding. */
export function r2StoreBucket(binding: R2BucketLike): StoreBucket {
  return {
    async get(key) {
      const object = await binding.get(checkedStoreKey(key));
      if (!object) {
        return undefined;
      }
      return {
        bytes: new Uint8Array(await object.arrayBuffer()),
        etag: object.etag,
        metadata: object.customMetadata ?? {},
      };
    },
    async put(key, bytes, options = {}) {
      const onlyIf =
        options.ifMatch !== undefined
          ? { etagMatches: options.ifMatch }
          : options.ifAbsent
            ? new Headers({ 'if-none-match': '*' })
            : undefined;
      const written = await binding.put(checkedStoreKey(key), bytes, {
        ...(options.metadata
          ? { customMetadata: { ...options.metadata } }
          : {}),
        ...(options.contentType
          ? { httpMetadata: { contentType: options.contentType } }
          : {}),
        ...(onlyIf ? { onlyIf } : {}),
      });
      if (!written) {
        throw new StorePreconditionError('A conditional write was refused.');
      }
      return written.etag;
    },
    async delete(keys) {
      const checked = keys.map(checkedStoreKey);
      for (let start = 0; start < checked.length; start += DELETE_BATCH) {
        await binding.delete(checked.slice(start, start + DELETE_BATCH));
      }
    },
    async list(prefix, options = {}) {
      const objects: ListedObject[] = [];
      let cursor: string | undefined;
      do {
        const page = await binding.list({
          prefix: checkedStorePrefix(prefix),
          ...(options.metadata ? { include: ['customMetadata' as const] } : {}),
          ...(cursor ? { cursor } : {}),
        });
        for (const object of page.objects) {
          objects.push({
            key: object.key,
            uploaded: object.uploaded,
            size: object.size,
            metadata: object.customMetadata ?? {},
          });
        }
        // `truncated`, not the count, says whether more follow: a page with
        // metadata may hold fewer objects than its limit.
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return objects;
    },
  };
}

/**
 * The same bucket, refusing every write: what the site Worker and local
 * tools reach it through, since an R2 binding cannot be made read-only.
 */
export function readOnlyStoreBucket(bucket: StoreBucket): StoreBucket {
  const refuse = () =>
    Promise.reject(new StoreReadOnlyError('This bucket is read-only.'));
  return {
    get: (key) => bucket.get(key),
    list: async (prefix, options) =>
      bucket.list(checkedStorePrefix(prefix), options),
    put: refuse,
    delete: refuse,
  };
}

/**
 * A bucket held in memory, for tests and local tools. `clock` gives each
 * write its upload time.
 */
export function memoryStoreBucket(
  clock: () => Date = () => new Date(),
): StoreBucket & { readonly keys: () => string[] } {
  const objects = new Map<
    string,
    {
      bytes: Uint8Array;
      etag: string;
      metadata: Record<string, string>;
      uploaded: Date;
    }
  >();
  let version = 0;
  return {
    keys: () => [...objects.keys()].sort(),
    async get(key) {
      const object = objects.get(checkedStoreKey(key));
      return object
        ? {
            bytes: object.bytes.slice(),
            etag: object.etag,
            metadata: { ...object.metadata },
          }
        : undefined;
    },
    async put(key, bytes, options = {}) {
      const existing = objects.get(checkedStoreKey(key));
      if (
        (options.ifMatch !== undefined && existing?.etag !== options.ifMatch) ||
        (options.ifAbsent && existing)
      ) {
        throw new StorePreconditionError('A conditional write was refused.');
      }
      version += 1;
      const etag = `v${version}`;
      objects.set(key, {
        bytes: bytes.slice(),
        etag,
        metadata: { ...(options.metadata ?? {}) },
        uploaded: clock(),
      });
      return etag;
    },
    async delete(keys) {
      // Every key is checked before any is deleted, as R2's adapter does.
      for (const key of keys.map(checkedStoreKey)) {
        objects.delete(key);
      }
    },
    async list(prefix, options = {}) {
      checkedStorePrefix(prefix);
      return [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .map(([key, object]) => ({
          key,
          uploaded: object.uploaded,
          size: object.bytes.byteLength,
          // As R2 does, metadata only when the listing asks for it.
          metadata: options.metadata ? { ...object.metadata } : {},
        }));
    },
  };
}
