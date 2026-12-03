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
 * not give, and the next run writes it again. The plan is checked whole
 * before the first write. Runs are serialized by the probe; the conditional
 * pointer write catches one that is not. Web-standard only.
 */
import type { StoreBucket } from './bucket.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import {
  hashOfContentKey,
  manifestKey,
  mapKey,
  mdKey,
  POINTER_KEY,
  SHORT_ID,
} from './layout.js';
import {
  readManifest,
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
  /** New `text/`, `html/` and `files/` objects. */
  objects: readonly {
    key: string;
    bytes: Uint8Array;
    contentType?: string;
  }[];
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
    const hash = hashOfContentKey(object.key);
    if (hash === undefined) {
      throw new StoreStateError('A content object has no hashed name.');
    }
    if ((await sha256Hex(object.bytes)) !== hash) {
      throw new StoreStateError('A content object does not match its name.');
    }
    written.add(object.key);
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

  for (const object of plan.objects) {
    await bucket.put(object.key, object.bytes, {
      ...(object.contentType ? { contentType: object.contentType } : {}),
    });
  }
  for (const { bytes, metadata } of plan.md.put) {
    await bucket.put(mdKey(metadata.short_id), bytes, {
      metadata: { ...metadata },
      contentType: 'text/markdown; charset=utf-8',
    });
  }
  if (plan.md.delete.length > 0) {
    await bucket.delete(plan.md.delete.map(mdKey));
  }

  const manifestBytes = canonicalJson(plan.manifest);
  const mapBytes = canonicalJson(plan.map);
  const state = {
    manifest: manifestKey(await sha256Hex(manifestBytes)),
    map: mapKey(await sha256Hex(mapBytes)),
  };
  const from = plan.from;
  if (
    from &&
    from.pointer.current.manifest === state.manifest &&
    from.pointer.current.map === state.map
  ) {
    return { pointer: from.pointer, committed: false };
  }
  await bucket.put(state.manifest, manifestBytes, {
    contentType: 'application/json',
  });
  await bucket.put(state.map, mapBytes, { contentType: 'application/json' });

  const pointer = nextPointer(from?.pointer, state, now);
  await bucket.put(POINTER_KEY, canonicalJson(pointer), {
    contentType: 'application/json',
    ...(from ? { ifMatch: from.etag } : { ifAbsent: true }),
  });
  return { pointer, committed: true };
}
