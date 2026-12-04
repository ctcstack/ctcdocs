/**
 * The store's current map, as the site Worker keeps it (ADR-053).
 *
 * - The pointer is read at most once every 30 seconds per isolate, by its
 *   ETag, so an unchanged pointer costs a read without a body.
 * - The map it names is read by its hashed name, through the Cache API
 *   first, and trusted only when its bytes have that hash and it parses
 *   whole. Only bytes that have the hash are cached, and a cached copy that
 *   does not is passed over for the bucket.
 * - When a check fails, the map in hand is kept for at most 5 minutes after
 *   the last check that succeeded; past that, or with no map, there is no
 *   view, and the gate admits no one to the store.
 *
 * Web-standard only: the bucket and the cache are handed in.
 */
import {
  mapKey,
  parsePointer,
  parseStoreMap,
  POINTER_KEY,
  sha256Hex,
  type AccessRules,
} from '@ctcstack/ctcdocs-sync/store';

import { storeView, type StoreView, type ViewNavigation } from './view.js';

/** How often an isolate asks whether the pointer moved. */
export const POINTER_CHECK_MS = 30_000;
/** How long a map is kept after the last check that succeeded. */
export const MAP_GRACE_MS = 5 * 60_000;

/** Part of an object: from `offset`, `length` bytes or to its end, or its last `suffix` bytes. */
export type ByteRange =
  | { readonly offset: number; readonly length?: number }
  | { readonly suffix: number };

/** One object of the bucket, as the gate reads it. */
export interface ContentObject {
  /** The object's bytes, or the range asked for. */
  readonly body: ReadableStream<Uint8Array>;
  /** The bare ETag, as `ifNoneMatch` takes it. */
  readonly etag: string;
  /** The ETag quoted, as an `ETag` header carries it. */
  readonly httpEtag: string;
  /** The whole object's size, whatever range was read. */
  readonly size: number;
  readonly contentType?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * The bucket, read only. `read` answers `"unchanged"` when `ifNoneMatch`
 * is the object's ETag, and `undefined` for a missing object. With `range`
 * the body is that part of the object; a range the object cannot satisfy
 * may throw.
 */
export interface ContentReader {
  read(
    key: string,
    options?: { readonly ifNoneMatch?: string; readonly range?: ByteRange },
  ): Promise<ContentObject | 'unchanged' | undefined>;
}

/** The part of the Cache API the store uses, for maps and parts. */
export interface StoreCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface StoreStateOptions {
  readonly content: ContentReader;
  readonly cache?: StoreCache | undefined;
  /** The deployed configuration's `access` section. */
  readonly access: AccessRules | undefined;
  /** How the project draws its navigation, which the build records. */
  readonly navigation: ViewNavigation;
  readonly now: () => number;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

/**
 * Where an object named by its hash is kept in the Cache API: its name, on
 * no real host.
 */
export const cacheRequest = (key: string) =>
  new Request(`https://store.invalid/${key}`);

/** The headers an object kept in the Cache API carries. */
export const cachedObjectHeaders = (contentType: string) => ({
  'Content-Type': contentType,
  // An object never changes under its name.
  'Cache-Control': 'public, max-age=86400, immutable',
});

/** The current view, kept for the isolate. */
export function storeState(
  options: StoreStateOptions,
): () => Promise<StoreView | undefined> {
  const { content, cache, now, log } = options;
  let kept:
    { etag: string; map: string; view: StoreView; checked: number } | undefined;
  let attempted = Number.NEGATIVE_INFINITY;
  let loading: Promise<void> | undefined;

  /** Whether `bytes` have the hash the map `key` is named by. */
  async function named(bytes: Uint8Array, key: string): Promise<boolean> {
    return mapKey(await sha256Hex(bytes)) === key;
  }

  /** The cached copy of `key`, or `undefined`, as when the cache fails. */
  async function cachedBytes(key: string): Promise<Uint8Array | undefined> {
    try {
      const cached = await cache?.match(cacheRequest(key));
      return cached?.ok
        ? new Uint8Array(await cached.arrayBuffer())
        : undefined;
    } catch (error) {
      log({
        event: 'store-map-cache-failed',
        error: error instanceof Error ? error.name : 'unknown',
      });
      return undefined;
    }
  }

  /**
   * The map's bytes, checked against its name, and the cache write that
   * keeps them, which runs while the map is parsed. A cached copy that does
   * not have the hash is passed over for the bucket, whose copy replaces it.
   */
  async function mapBytes(
    key: string,
  ): Promise<{ bytes: Uint8Array; stored: Promise<void> }> {
    const cached = await cachedBytes(key);
    if (cached !== undefined) {
      if (await named(cached, key)) {
        return { bytes: cached, stored: Promise.resolve() };
      }
      log({ event: 'store-map-cache-mismatch' });
    }
    const object = await content.read(key);
    if (object === undefined || object === 'unchanged') {
      throw new Error('The map the pointer names is missing.');
    }
    const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
    if (!(await named(bytes, key))) {
      throw new Error('The map does not have the hash it is named by.');
    }
    const stored = (async () => {
      await cache?.put(
        cacheRequest(key),
        new Response(bytes, {
          headers: cachedObjectHeaders('application/json'),
        }),
      );
    })().catch((error: unknown) => {
      // The next isolate reads the bucket instead; the map is still good.
      log({
        event: 'store-map-cache-failed',
        error: error instanceof Error ? error.name : 'unknown',
      });
    });
    return { bytes, stored };
  }

  async function check(): Promise<void> {
    const pointer = await content.read(POINTER_KEY, {
      ...(kept === undefined ? {} : { ifNoneMatch: kept.etag }),
    });
    if (pointer === 'unchanged' && kept !== undefined) {
      kept = { ...kept, checked: now() };
      return;
    }
    if (pointer === undefined || pointer === 'unchanged') {
      // An empty store has no map, and nothing to keep.
      kept = undefined;
      return;
    }
    const key = parsePointer(
      new Uint8Array(await new Response(pointer.body).arrayBuffer()),
    ).current.map;
    if (kept !== undefined && kept.map === key) {
      kept = { ...kept, etag: pointer.etag, checked: now() };
      return;
    }
    const { bytes, stored } = await mapBytes(key);
    try {
      const map = parseStoreMap(JSON.parse(new TextDecoder().decode(bytes)));
      kept = {
        etag: pointer.etag,
        map: key,
        view: storeView(map, options.access, options.navigation),
        checked: now(),
      };
    } finally {
      await stored;
    }
  }

  return async () => {
    if (now() - attempted >= POINTER_CHECK_MS) {
      attempted = now();
      loading ??= check()
        .catch((error: unknown) => {
          log({
            event: 'store-map-failed',
            error: error instanceof Error ? error.name : 'unknown',
          });
        })
        .finally(() => {
          loading = undefined;
        });
    }
    await loading;
    if (kept !== undefined && now() - kept.checked > MAP_GRACE_MS) {
      kept = undefined;
    }
    return kept?.view;
  };
}
