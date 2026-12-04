/**
 * The store's current map, as the site Worker keeps it (ADR-053).
 *
 * - The pointer is read at most once every 30 seconds per isolate, by its
 *   ETag, so an unchanged pointer costs a read without a body.
 * - The map it names is read by its hashed name, through the Cache API
 *   first, and trusted only when its bytes have that hash and it parses
 *   whole.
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

import { storeView, type StoreView } from './view.js';

/** How often an isolate asks whether the pointer moved. */
export const POINTER_CHECK_MS = 30_000;
/** How long a map is kept after the last check that succeeded. */
export const MAP_GRACE_MS = 5 * 60_000;

/** One object of the bucket, as the gate reads it. */
export interface ContentObject {
  readonly body: ReadableStream<Uint8Array>;
  readonly etag: string;
  readonly size: number;
  readonly contentType?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * The bucket, read only. `read` answers `"unchanged"` when `ifNoneMatch`
 * is the object's ETag, and `undefined` for a missing object.
 */
export interface ContentReader {
  read(
    key: string,
    options?: { readonly ifNoneMatch?: string },
  ): Promise<ContentObject | 'unchanged' | undefined>;
}

/** The part of the Cache API the loader uses. */
export interface MapCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface StoreStateOptions {
  readonly content: ContentReader;
  readonly cache?: MapCache | undefined;
  /** The deployed configuration's `access` section. */
  readonly access: AccessRules | undefined;
  readonly now: () => number;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

/** Where a map is kept in the Cache API: its hashed name, on no real host. */
const cacheRequest = (key: string) =>
  new Request(`https://store.invalid/${key}`);

/** The current view, kept for the isolate. */
export function storeState(
  options: StoreStateOptions,
): () => Promise<StoreView | undefined> {
  const { content, cache, now, log } = options;
  let kept:
    { etag: string; map: string; view: StoreView; checked: number } | undefined;
  let attempted = Number.NEGATIVE_INFINITY;
  let loading: Promise<void> | undefined;

  async function mapBytes(key: string): Promise<Uint8Array> {
    const cached = await cache?.match(cacheRequest(key));
    if (cached?.ok) {
      return new Uint8Array(await cached.arrayBuffer());
    }
    const object = await content.read(key);
    if (object === undefined || object === 'unchanged') {
      throw new Error('The map the pointer names is missing.');
    }
    const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
    await cache?.put(
      cacheRequest(key),
      new Response(bytes, {
        headers: {
          'Content-Type': 'application/json',
          // A map never changes under its name.
          'Cache-Control': 'public, max-age=86400, immutable',
        },
      }),
    );
    return bytes;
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
    const bytes = await mapBytes(key);
    if (mapKey(await sha256Hex(bytes)) !== key) {
      throw new Error('The map does not have the hash it is named by.');
    }
    const map = parseStoreMap(JSON.parse(new TextDecoder().decode(bytes)));
    kept = {
      etag: pointer.etag,
      map: key,
      view: storeView(map, options.access),
      checked: now(),
    };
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
