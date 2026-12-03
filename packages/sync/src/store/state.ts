/**
 * The pointer and what the store reads from a manifest (ADR-053).
 *
 * The store does not know a manifest's schema: the publish defines it. It
 * reads only the manifest's `store` index, which names every content object
 * the manifest needs and the `md/` hash it expects for each document.
 * Web-standard only.
 */
import type { StoreBucket } from './bucket.js';
import { isStoreKey, POINTER_KEY } from './layout.js';

/** A published state: one manifest and the map derived from it. */
export interface StoreState {
  manifest: string;
  map: string;
}

export interface StorePointer {
  schemaVersion: 1;
  current: StoreState;
  previous: StoreState | null;
}

/** What a manifest tells the store. */
export interface StoreIndex {
  /** Every `text/`, `html/` and `files/` object the manifest names. */
  objects: readonly string[];
  /** The `md/` hash each document must carry, by short ID. */
  md: Readonly<Record<string, string>>;
}

/** A manifest as the store reads it: any fields, and its `store` index. */
export interface StoreManifest {
  store: StoreIndex;
  readonly [field: string]: unknown;
}

export class StoreStateError extends Error {
  override readonly name = 'StoreStateError';
}

const CONTENT_KEY = /^(?:text|html|files)\//u;
const SHORT_ID = /^[0-9a-z]{1,32}$/u;
const HASH = /^[0-9a-f]{64}$/u;
const MANIFEST = /^state\/manifest-[0-9a-f]{64}\.json$/u;
const MAP = /^state\/map-[0-9a-f]{64}\.json$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isState(value: unknown): value is StoreState {
  return (
    isRecord(value) &&
    typeof value.manifest === 'string' &&
    MANIFEST.test(value.manifest) &&
    typeof value.map === 'string' &&
    MAP.test(value.map)
  );
}

/** The pointer in `bytes`, or a `StoreStateError` for anything else. */
export function parsePointer(bytes: Uint8Array): StorePointer {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error: unknown) {
    throw new StoreStateError('The pointer is not JSON.', { cause: error });
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !isState(value.current) ||
    !(value.previous === null || isState(value.previous))
  ) {
    throw new StoreStateError('The pointer does not have the expected shape.');
  }
  return {
    schemaVersion: 1,
    current: { manifest: value.current.manifest, map: value.current.map },
    previous: value.previous
      ? { manifest: value.previous.manifest, map: value.previous.map }
      : null,
  };
}

/** The store index of a manifest's parsed JSON, checked. */
export function storeIndexOf(manifest: unknown): StoreIndex {
  const index = isRecord(manifest) ? manifest.store : undefined;
  if (
    !isRecord(index) ||
    !Array.isArray(index.objects) ||
    !index.objects.every(
      (key) =>
        typeof key === 'string' && CONTENT_KEY.test(key) && isStoreKey(key),
    ) ||
    !isRecord(index.md) ||
    !Object.entries(index.md).every(
      ([shortId, hash]) =>
        SHORT_ID.test(shortId) && typeof hash === 'string' && HASH.test(hash),
    )
  ) {
    throw new StoreStateError('A manifest has no valid store index.');
  }
  return {
    objects: index.objects as string[],
    md: index.md as Record<string, string>,
  };
}

/** The current pointer and its ETag, or `undefined` for an empty store. */
export async function readPointer(
  bucket: StoreBucket,
): Promise<{ pointer: StorePointer; etag: string } | undefined> {
  const object = await bucket.get(POINTER_KEY);
  return object
    ? { pointer: parsePointer(object.bytes), etag: object.etag }
    : undefined;
}

/** A manifest the pointer names, parsed, with its store index. */
export async function readManifest(
  bucket: StoreBucket,
  key: string,
): Promise<{ manifest: unknown; index: StoreIndex }> {
  const object = await bucket.get(key);
  if (!object) {
    throw new StoreStateError('A manifest the pointer names is missing.');
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(object.bytes));
  } catch (error: unknown) {
    throw new StoreStateError('A manifest is not JSON.', { cause: error });
  }
  return { manifest, index: storeIndexOf(manifest) };
}
