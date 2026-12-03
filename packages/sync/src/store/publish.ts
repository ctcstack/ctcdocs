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
 * not give, and the next run writes it again. Web-standard only.
 */
import type { StoreBucket } from './bucket.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import {
  checkedStoreKey,
  manifestKey,
  mapKey,
  mdKey,
  POINTER_KEY,
} from './layout.js';
import {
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

/** Content objects are named by the hash of their bytes. */
const HASHED = /\/([0-9a-f]{64})\.[0-9a-z]+$/u;

async function checkPlan(plan: PublishPlan): Promise<void> {
  const index = storeIndexOf(plan.manifest);
  for (const object of plan.objects) {
    const key = checkedStoreKey(object.key);
    const hash = HASHED.exec(key)?.[1];
    if (!/^(?:text|html|files)\//u.test(key) || hash === undefined) {
      throw new StoreStateError('A content object has no hashed name.');
    }
    if ((await sha256Hex(object.bytes)) !== hash) {
      throw new StoreStateError('A content object does not match its name.');
    }
  }
  for (const { bytes, metadata } of plan.md.put) {
    const hash = await mdHash(bytes, {
      class: metadata.class,
      title: metadata.title,
      shortId: metadata.short_id,
    });
    if (metadata.hash !== hash) {
      throw new StoreStateError('An md/ object does not match its hash.');
    }
    if (index.md[metadata.short_id] !== metadata.hash) {
      throw new StoreStateError(
        'An md/ object carries a hash its manifest does not expect.',
      );
    }
  }
  for (const shortId of plan.md.delete) {
    if (shortId in index.md) {
      throw new StoreStateError('A document the manifest keeps is deleted.');
    }
  }
}

/**
 * Writes `plan` in the store's order and moves the pointer. Throws
 * `StorePreconditionError` if another publish moved it since `plan.from`.
 */
export async function publish(
  bucket: StoreBucket,
  plan: PublishPlan,
): Promise<PublishResult> {
  await checkPlan(plan);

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
  const current = from?.pointer.current;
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

  const pointer: StorePointer = {
    schemaVersion: 1,
    current: state,
    previous: current ?? null,
  };
  await bucket.put(POINTER_KEY, canonicalJson(pointer), {
    contentType: 'application/json',
    ...(plan.from ? { ifMatch: plan.from.etag } : { ifAbsent: true }),
  });
  return { pointer, committed: true };
}
