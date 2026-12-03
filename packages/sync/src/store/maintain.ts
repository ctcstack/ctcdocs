/**
 * Keeping the store true to its pointer (ADR-053): what every run checks and
 * repairs, and what it may delete. Each prefix is listed once; no object is
 * fetched to learn whether it exists. Web-standard only.
 */
import type { ListedObject, StoreBucket } from './bucket.js';
import { mdKey, POINTER_KEY, shortIdOfMdKey } from './layout.js';
import {
  readManifest,
  type StoreIndex,
  type StorePointer,
  type StoreState,
} from './state.js';

export interface StoreCheck {
  /** Content objects the manifest names that the bucket does not hold. */
  missing: string[];
  /** Documents whose `md/` object is absent or carries another hash. */
  staleMd: string[];
  /** `md/` objects of documents the manifest does not keep. */
  extraMd: string[];
}

const keysUnder = async (bucket: StoreBucket, prefix: string) =>
  new Set((await bucket.list(prefix)).map((object) => object.key));

/** How the bucket differs from what `index` names. */
export async function checkStore(
  bucket: StoreBucket,
  index: StoreIndex,
): Promise<StoreCheck> {
  const held = new Set<string>();
  for (const prefix of ['text/', 'html/', 'files/']) {
    for (const key of await keysUnder(bucket, prefix)) {
      held.add(key);
    }
  }
  const md = new Map<string, string | undefined>();
  for (const object of await bucket.list('md/')) {
    const shortId = shortIdOfMdKey(object.key);
    if (shortId !== undefined) {
      md.set(shortId, object.metadata.hash);
    }
  }
  return {
    missing: index.objects.filter((key) => !held.has(key)).sort(),
    staleMd: Object.entries(index.md)
      .filter(([shortId, hash]) => md.get(shortId) !== hash)
      .map(([shortId]) => shortId)
      .sort(),
    extraMd: [...md.keys()].filter((shortId) => !(shortId in index.md)).sort(),
  };
}

/**
 * Rewrites every stale `md/` object with what `project` derives for it, from
 * the document's own text, and deletes every extra one. Returns how many it
 * wrote and deleted.
 */
export async function repairMd(
  bucket: StoreBucket,
  check: StoreCheck,
  project: (shortId: string) => Promise<{
    bytes: Uint8Array;
    metadata: Readonly<Record<string, string>>;
  }>,
): Promise<{ written: number; deleted: number }> {
  for (const shortId of check.staleMd) {
    const { bytes, metadata } = await project(shortId);
    await bucket.put(mdKey(shortId), bytes, {
      metadata,
      contentType: 'text/markdown; charset=utf-8',
    });
  }
  if (check.extraMd.length > 0) {
    await bucket.delete(check.extraMd.map(mdKey));
  }
  return { written: check.staleMd.length, deleted: check.extraMd.length };
}

/** How long what the pointer no longer needs is kept. */
export const RETENTION = Object.freeze({
  /** An unnamed content object or run file, from its upload. */
  contentMilliseconds: 24 * 60 * 60 * 1000,
  /**
   * The content of a manifest that stopped being current, from when the next
   * one was written: an isolate keeps a map for at most minutes.
   */
  retiredMilliseconds: 60 * 60 * 1000,
  /** A manifest or map, from its upload. */
  stateMilliseconds: 90 * 24 * 60 * 60 * 1000,
});

const age = (object: ListedObject, now: Date) =>
  now.getTime() - object.uploaded.getTime();

/**
 * The manifests whose content must stay: the pointer's two, and every one
 * that was current within `RETENTION.retiredMilliseconds`, which stopped
 * being current when the next manifest was written.
 */
function keptManifests(
  manifests: readonly ListedObject[],
  pointer: StorePointer,
  now: Date,
): string[] {
  const ordered = [...manifests].sort(
    (left, right) =>
      left.uploaded.getTime() - right.uploaded.getTime() ||
      (left.key < right.key ? -1 : 1),
  );
  const kept = new Set(
    [pointer.current, pointer.previous]
      .filter((state): state is StoreState => state !== null)
      .map((state) => state.manifest),
  );
  ordered.forEach((manifest, position) => {
    const next = ordered[position + 1];
    if (!next || age(next, now) <= RETENTION.retiredMilliseconds) {
      kept.add(manifest.key);
    }
  });
  return [...kept].sort();
}

/**
 * Deletes what the pointer no longer needs, after a publish has committed:
 *
 * - `text/`, `html/` and `files/` objects, and `runs/` files, uploaded more
 *   than a day ago and named by no manifest that is kept or was current
 *   within the last hour;
 * - manifests and maps other than the pointer's, once 90 days old.
 *
 * Never the pointer, and never anything the pointer names.
 */
export async function collectGarbage(
  bucket: StoreBucket,
  pointer: StorePointer,
  now: Date,
): Promise<{ deleted: number }> {
  const state = await bucket.list('state/');
  const named = new Set<string>([POINTER_KEY]);
  for (const kept of [pointer.current, pointer.previous]) {
    if (kept) {
      named.add(kept.manifest);
      named.add(kept.map);
    }
  }
  const manifests = state.filter((object) =>
    object.key.startsWith('state/manifest-'),
  );
  for (const key of keptManifests(manifests, pointer, now)) {
    for (const object of (await readManifest(bucket, key)).index.objects) {
      named.add(object);
    }
  }
  const doomed: string[] = [];
  for (const prefix of ['text/', 'html/', 'files/', 'runs/']) {
    for (const object of await bucket.list(prefix)) {
      if (
        !named.has(object.key) &&
        age(object, now) > RETENTION.contentMilliseconds
      ) {
        doomed.push(object.key);
      }
    }
  }
  for (const object of state) {
    if (
      !named.has(object.key) &&
      age(object, now) > RETENTION.stateMilliseconds
    ) {
      doomed.push(object.key);
    }
  }
  if (doomed.length > 0) {
    await bucket.delete(doomed);
  }
  return { deleted: doomed.length };
}
