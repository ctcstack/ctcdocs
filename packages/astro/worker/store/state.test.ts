import { POINTER_KEY, serializeStoreMap } from '@ctcstack/ctcdocs-sync/store';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  MAP_GRACE_MS,
  POINTER_CHECK_MS,
  storeState,
  type StoreCache,
} from './state.js';
import {
  ACCESS,
  memoryContent,
  pointerTo,
  STORE_MAP,
  type StoredTestObject,
} from './test-support.js';

const { key: MAP, bytes: MAP_BYTES } = await serializeStoreMap(STORE_MAP);

function memoryCache(): StoreCache & { keys: string[] } {
  const kept = new Map<string, ArrayBuffer>();
  return {
    keys: [],
    async match(request) {
      const bytes = kept.get(request.url);
      return bytes === undefined ? undefined : new Response(bytes);
    },
    async put(request, response) {
      this.keys.push(request.url);
      kept.set(request.url, await response.arrayBuffer());
    },
  };
}

describe('storeState', () => {
  let objects: Map<string, StoredTestObject>;
  let now: number;
  let events: unknown[];

  beforeEach(() => {
    objects = new Map([
      [POINTER_KEY, { bytes: pointerTo(MAP), etag: 'p1' }],
      [MAP, { bytes: MAP_BYTES, etag: 'm1' }],
    ]);
    now = 1_000_000;
    events = [];
  });

  const state = (cache?: StoreCache) => {
    const bucket = memoryContent(objects);
    return {
      ...bucket,
      view: storeState({
        navigation: { landingTitles: [], folderPages: false },
        content: bucket.content,
        cache,
        access: ACCESS,
        now: () => now,
        log: (event) => events.push(event),
      }),
    };
  };

  it('reads the pointer at most every 30 seconds, and the map once', async () => {
    const { view, reads } = state();

    const first = await view();
    expect(first?.entries.get('/guides/alpha/')).toBeDefined();
    now += POINTER_CHECK_MS - 1;
    expect(await view()).toBe(first);
    expect(reads).toEqual([POINTER_KEY, MAP]);

    now += 1;
    expect(await view()).toBe(first);
    // Unchanged: the pointer's ETag matched, and the map was not read.
    expect(reads).toEqual([POINTER_KEY, MAP, POINTER_KEY]);
  });

  it('takes the map from the cache before the bucket', async () => {
    const cache = memoryCache();
    await state(cache).view();
    const { view, reads } = state(cache);

    expect(await view()).toBeDefined();
    expect(reads).toEqual([POINTER_KEY]);
    expect(cache.keys).toEqual([`https://store.invalid/${MAP}`]);
  });

  it("passes over a cached map without its hash, and caches the bucket's", async () => {
    const cache = memoryCache();
    await cache.put(
      new Request(`https://store.invalid/${MAP}`),
      new Response('{"schemaVersion":1}'),
    );
    cache.keys.length = 0;
    const { view, reads } = state(cache);

    expect(await view()).toBeDefined();
    expect(reads).toEqual([POINTER_KEY, MAP]);
    expect(events).toEqual([{ event: 'store-map-cache-mismatch' }]);
    expect(cache.keys).toEqual([`https://store.invalid/${MAP}`]);
    expect(await state(cache).view()).toBeDefined();
    expect(events).toEqual([{ event: 'store-map-cache-mismatch' }]);
  });

  it('never caches a map whose bytes do not have its hash', async () => {
    objects.set(MAP, {
      bytes: new TextEncoder().encode('{"schemaVersion":1}'),
      etag: 'm1',
    });
    const cache = memoryCache();

    expect(await state(cache).view()).toBeUndefined();
    expect(cache.keys).toEqual([]);
  });

  it('keeps the map when the cache write fails', async () => {
    const cache: StoreCache = {
      match: async () => undefined,
      put: async () => {
        throw new TypeError('refused');
      },
    };

    expect(await state(cache).view()).toBeDefined();
    expect(events).toEqual([
      { event: 'store-map-cache-failed', error: 'TypeError' },
    ]);
  });

  it('reads the bucket when the cache cannot be read', async () => {
    const cache: StoreCache = {
      match: async () => {
        throw new TypeError('refused');
      },
      put: async () => undefined,
    };
    const { view, reads } = state(cache);

    expect(await view()).toBeDefined();
    expect(reads).toEqual([POINTER_KEY, MAP]);
    expect(events).toEqual([
      { event: 'store-map-cache-failed', error: 'TypeError' },
    ]);
  });

  it('follows the pointer to a new map', async () => {
    const { view } = state();
    await view();
    const moved = {
      ...STORE_MAP,
      redirects: { ...STORE_MAP.redirects, 'older/alpha': 'aaaaaa' },
    };
    const { key, bytes } = await serializeStoreMap(moved);
    objects.set(key, { bytes, etag: 'm2' });
    objects.set(POINTER_KEY, { bytes: pointerTo(key), etag: 'p2' });
    now += POINTER_CHECK_MS;

    expect((await view())?.entries.get('/older/alpha/')).toBeDefined();
  });

  it('refuses a map whose bytes do not have the hash it is named by', async () => {
    objects.set(MAP, {
      bytes: new TextEncoder().encode('{"schemaVersion":1}'),
      etag: 'm1',
    });

    expect(await state().view()).toBeUndefined();
    expect(events).toEqual([{ event: 'store-map-failed', error: 'Error' }]);
  });

  it('keeps a map for 5 minutes after the last check that succeeded, then admits no one', async () => {
    const { view } = state();
    const first = await view();
    objects.delete(POINTER_KEY);
    objects.set(POINTER_KEY, {
      bytes: new TextEncoder().encode('not json'),
      etag: 'broken',
    });

    now += MAP_GRACE_MS;
    expect(await view()).toBe(first);
    now += POINTER_CHECK_MS;
    expect(await view()).toBeUndefined();
  });

  it('has no view of an empty store', async () => {
    objects.clear();

    expect(await state().view()).toBeUndefined();
    expect(events).toEqual([]);
  });
});
