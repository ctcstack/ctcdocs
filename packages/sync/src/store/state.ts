/**
 * The pointer and what the store reads from a manifest (ADR-053).
 *
 * The store does not know a manifest's schema: the publish defines it. It
 * reads only the manifest's `store` index, which names every content object
 * the manifest needs and the `md/` hash it expects for each document.
 *
 * The pointer also remembers, for an hour, the states that stopped being
 * current, and when: garbage collection keeps their content for an isolate
 * that still holds their map, and trusts nothing but the pointer for it.
 * Web-standard only.
 */
import type { StoreBucket } from './bucket.js';
import {
  HASH,
  hashOfContentKey,
  MANIFEST_KEY,
  MAP_KEY,
  POINTER_KEY,
  SHORT_ID,
} from './layout.js';

/** A published state: one manifest and the map derived from it. */
export interface StoreState {
  manifest: string;
  map: string;
}

/** A state that stopped being current, and when, in ISO 8601. */
export interface RetiredState extends StoreState {
  until: string;
}

export interface StorePointer {
  schemaVersion: 1;
  current: StoreState & { since: string };
  previous: (StoreState & { since: string }) | null;
  /** States no longer current or previous that were current within the hour. */
  retired: readonly RetiredState[];
}

/** What a manifest tells the store. */
export interface StoreIndex {
  /** Every `text/`, `html/` and `files/` object the manifest names, sorted. */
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const isTime = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

function isState(value: unknown): value is StoreState {
  return (
    isRecord(value) &&
    typeof value.manifest === 'string' &&
    MANIFEST_KEY.test(value.manifest) &&
    typeof value.map === 'string' &&
    MAP_KEY.test(value.map)
  );
}

const isStateSince = (
  value: unknown,
): value is StoreState & { since: string } =>
  isState(value) && isTime((value as { since?: unknown }).since);

const isRetired = (value: unknown): value is RetiredState =>
  isState(value) && isTime((value as { until?: unknown }).until);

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
    !isStateSince(value.current) ||
    !(value.previous === null || isStateSince(value.previous)) ||
    !Array.isArray(value.retired) ||
    !value.retired.every(isRetired)
  ) {
    throw new StoreStateError('The pointer does not have the expected shape.');
  }
  const { current, previous, retired } = value as {
    current: StoreState & { since: string };
    previous: (StoreState & { since: string }) | null;
    retired: RetiredState[];
  };
  return {
    schemaVersion: 1,
    current: {
      manifest: current.manifest,
      map: current.map,
      since: current.since,
    },
    previous: previous
      ? {
          manifest: previous.manifest,
          map: previous.map,
          since: previous.since,
        }
      : null,
    retired: retired.map((entry) => ({
      manifest: entry.manifest,
      map: entry.map,
      until: entry.until,
    })),
  };
}

/** The store index of a manifest's parsed JSON, checked. */
export function storeIndexOf(manifest: unknown): StoreIndex {
  const index = isRecord(manifest) ? manifest.store : undefined;
  if (
    !isRecord(index) ||
    !Array.isArray(index.objects) ||
    !isRecord(index.md)
  ) {
    throw new StoreStateError('A manifest has no valid store index.');
  }
  const objects = index.objects as unknown[];
  if (
    !objects.every(
      (key, position) =>
        typeof key === 'string' &&
        hashOfContentKey(key) !== undefined &&
        (position === 0 || (objects[position - 1] as string) < key),
    )
  ) {
    throw new StoreStateError(
      'A manifest names content outside the layout, or not sorted and unique.',
    );
  }
  if (
    !Object.entries(index.md).every(
      ([shortId, hash]) =>
        SHORT_ID.test(shortId) && typeof hash === 'string' && HASH.test(hash),
    )
  ) {
    throw new StoreStateError('A manifest expects an md/ hash it cannot have.');
  }
  return {
    objects: objects as string[],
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
