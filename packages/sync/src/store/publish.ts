/**
 * How a publish writes the store (ADR-053).
 *
 * 1. Content objects, named by their hash, written again even if they exist.
 * 2. The `md/` objects of changed documents, and the deletion of removed ones.
 * 3. The manifest and the map, then one conditional write of the pointer:
 *    the single commit point.
 *
 * A publish cut short before the pointer moves leaves the store as readers
 * see it: what it wrote is unnamed, or carries a hash the current map does
 * not give, and the next run writes it again. The plan's shape is checked
 * whole before the first write, and each object's bytes against its name as
 * it is written, so a plan need not hold every object in memory at once.
 * Runs are serialized by the probe; the conditional pointer write catches
 * one that is not. Web-standard only.
 */
import { type StoreBucket, StorePreconditionError } from './bucket.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import {
  CONTENT_PREFIXES,
  hashOfContentKey,
  manifestKey,
  mapKey,
  mdKey,
  POINTER_KEY,
  SHORT_ID,
} from './layout.js';
import {
  readManifest,
  readPointer,
  type RetiredState,
  type StoreManifest,
  type StorePointer,
  storeIndexOf,
  StoreStateError,
} from './state.js';

/** The custom metadata AI Search indexes an `md/` object with. */
export interface MdMetadata {
  class: string;
  title: string;
  short_id: string;
  hash: string;
}

export interface PublishPlan {
  /**
   * New `text/`, `html/` and `files/` objects. Their bytes may be read only
   * when each is written, so a large plan holds a few objects at a time.
   */
  objects: readonly {
    key: string;
    bytes: Uint8Array | (() => Promise<Uint8Array>);
    contentType?: string;
  }[];
  /**
   * Content objects earlier steps of the run already wrote, as a Workflow's
   * document steps do. Each is checked to be in the bucket before anything
   * is written, and none is written again.
   */
  written?: readonly string[];
  md: {
    put: readonly { bytes: Uint8Array; metadata: MdMetadata }[];
    delete: readonly string[];
  };
  manifest: StoreManifest;
  map: unknown;
  /** The pointer the plan was made from, with its ETag; none when empty. */
  from: { pointer: StorePointer; etag: string } | undefined;
}

export interface PublishResult {
  pointer: StorePointer;
  /** Whether the pointer moved; a plan for the state in place moves nothing. */
  committed: boolean;
}

/** How many objects a publish writes at once. */
const WRITES_AT_ONCE = 8;

/** Runs `task` on every item, at most `limit` at a time. */
async function eachAtMost<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    // After a failure the others take nothing more, so the run stops soon.
    while (!failed && next < items.length) {
      const item = items[next] as T;
      next += 1;
      try {
        await task(item);
      } catch (error: unknown) {
        failed = true;
        throw error;
      }
    }
  };
  // Every write in flight ends before the failure is reported, so a retry
  // never overlaps the run it replaces.
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) {
    throw failure.reason;
  }
}

/** How long the pointer remembers a state that stopped being current. */
export const RETIRED_MILLISECONDS = 60 * 60 * 1000;

/**
 * The hash an `md/` object is known by: its bytes with the metadata AI Search
 * filters and shows it by, so a rename, a move or a new projection each
 * change it, as ADR-041's copy did.
 */
export async function mdHash(
  bytes: Uint8Array,
  facts: { class: string; title: string; shortId: string },
): Promise<string> {
  return sha256Hex(
    canonicalJson({
      bytes: await sha256Hex(bytes),
      class: facts.class,
      short_id: facts.shortId,
      title: facts.title,
    }),
  );
}

/** Whether `metadata` is what an `md/` object of `bytes` must carry. */
export async function isMdObject(
  bytes: Uint8Array,
  metadata: MdMetadata,
): Promise<boolean> {
  return (
    SHORT_ID.test(metadata.short_id) &&
    metadata.hash ===
      (await mdHash(bytes, {
        class: metadata.class,
        title: metadata.title,
        shortId: metadata.short_id,
      }))
  );
}

async function checkPlan(
  bucket: StoreBucket,
  plan: PublishPlan,
): Promise<void> {
  const index = storeIndexOf(plan.manifest);
  const held = plan.from
    ? (await readManifest(bucket, plan.from.pointer.current.manifest)).index
    : { objects: [], md: {} as Readonly<Record<string, string>> };

  const written = new Set<string>();
  for (const object of plan.objects) {
    if (hashOfContentKey(object.key) === undefined) {
      throw new StoreStateError('A content object has no hashed name.');
    }
    written.add(object.key);
  }
  if (plan.written !== undefined && plan.written.length > 0) {
    const stored = new Set<string>();
    for (const prefix of CONTENT_PREFIXES) {
      if (plan.written.some((key) => key.startsWith(prefix))) {
        for (const object of await bucket.list(prefix)) {
          stored.add(object.key);
        }
      }
    }
    for (const key of plan.written) {
      if (hashOfContentKey(key) === undefined || !stored.has(key)) {
        throw new StoreStateError(
          'A content object the run wrote is not in the bucket.',
        );
      }
      written.add(key);
    }
  }
  const kept = new Set(held.objects);
  if (!index.objects.every((key) => written.has(key) || kept.has(key))) {
    throw new StoreStateError(
      'The manifest names content the plan neither writes nor already holds.',
    );
  }

  const put = new Set<string>();
  for (const { bytes, metadata } of plan.md.put) {
    if (!(await isMdObject(bytes, metadata))) {
      throw new StoreStateError('An md/ object does not match its hash.');
    }
    if (put.has(metadata.short_id)) {
      throw new StoreStateError('A document is projected twice.');
    }
    if (index.md[metadata.short_id] !== metadata.hash) {
      throw new StoreStateError(
        'An md/ object carries a hash its manifest does not expect.',
      );
    }
    put.add(metadata.short_id);
  }
  for (const [shortId, hash] of Object.entries(index.md)) {
    if (!put.has(shortId) && held.md[shortId] !== hash) {
      throw new StoreStateError(
        'The manifest expects an md/ object the plan neither writes nor holds.',
      );
    }
  }
  for (const shortId of plan.md.delete) {
    if (!SHORT_ID.test(shortId) || Object.hasOwn(index.md, shortId)) {
      throw new StoreStateError('A document the manifest keeps is deleted.');
    }
  }
}

/** The pointer after `state` becomes current at `now`. */
function nextPointer(
  from: StorePointer | undefined,
  state: { manifest: string; map: string },
  now: Date,
): StorePointer {
  const retired: RetiredState[] = [...(from?.retired ?? [])];
  if (from?.previous) {
    // It stopped being current when the current state took its place.
    retired.push({
      manifest: from.previous.manifest,
      map: from.previous.map,
      until: from.current.since,
    });
  }
  return {
    schemaVersion: 1,
    current: { ...state, since: now.toISOString() },
    previous: from?.current ?? null,
    retired: retired.filter(
      (entry) =>
        now.getTime() - Date.parse(entry.until) <= RETIRED_MILLISECONDS,
    ),
  };
}

/**
 * Writes `plan` in the store's order and moves the pointer, at `now` by the
 * publisher's clock. Throws `StorePreconditionError` if another publish moved
 * it since `plan.from`.
 */
export async function publish(
  bucket: StoreBucket,
  plan: PublishPlan,
  now: Date,
): Promise<PublishResult> {
  await checkPlan(bucket, plan);

  const manifestBytes = canonicalJson(plan.manifest);
  const mapBytes = canonicalJson(plan.map);
  const state = {
    manifest: manifestKey(await sha256Hex(manifestBytes)),
    map: mapKey(await sha256Hex(mapBytes)),
  };
  const from = plan.from;
  const isState = (pointer: StorePointer) =>
    pointer.current.manifest === state.manifest &&
    pointer.current.map === state.map;
  if (from && isState(from.pointer)) {
    return { pointer: from.pointer, committed: false };
  }
  // A retried step whose pointer write landed finds its state in place.
  const inPlace = await readPointer(bucket);
  if (inPlace && from?.etag !== inPlace.etag && isState(inPlace.pointer)) {
    return { pointer: inPlace.pointer, committed: true };
  }

  await eachAtMost(plan.objects, WRITES_AT_ONCE, async (object) => {
    const bytes =
      typeof object.bytes === 'function' ? await object.bytes() : object.bytes;
    if ((await sha256Hex(bytes)) !== hashOfContentKey(object.key)) {
      throw new StoreStateError('A content object does not match its name.');
    }
    await bucket.put(object.key, bytes, {
      ...(object.contentType ? { contentType: object.contentType } : {}),
    });
  });
  await eachAtMost(plan.md.put, WRITES_AT_ONCE, async ({ bytes, metadata }) => {
    await bucket.put(mdKey(metadata.short_id), bytes, {
      metadata: { ...metadata },
      contentType: 'text/markdown; charset=utf-8',
    });
  });
  if (plan.md.delete.length > 0) {
    await bucket.delete(plan.md.delete.map(mdKey));
  }
  await bucket.put(state.manifest, manifestBytes, {
    contentType: 'application/json',
  });
  await bucket.put(state.map, mapBytes, { contentType: 'application/json' });

  const pointer = nextPointer(from?.pointer, state, now);
  try {
    await bucket.put(POINTER_KEY, canonicalJson(pointer), {
      contentType: 'application/json',
      ...(from ? { ifMatch: from.etag } : { ifAbsent: true }),
    });
  } catch (error: unknown) {
    // A retry of a publish whose pointer write landed, unanswered, finds its
    // own state in place: that is its commit, not a rival's.
    const found =
      error instanceof StorePreconditionError
        ? await readPointer(bucket).catch(() => undefined)
        : undefined;
    if (found && isState(found.pointer)) {
      return { pointer: found.pointer, committed: true };
    }
    throw error;
  }
  return { pointer, committed: true };
}
