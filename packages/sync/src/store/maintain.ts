/**
 * Keeping the store true to its pointer (ADR-053): what every run checks and
 * repairs, and what it may delete. Each prefix is listed once; no object is
 * fetched to learn whether it exists. Runs are serialized by the probe: a
 * repair or a collection racing a publish could only hide a document until
 * the next run, never open one. Web-standard only.
 */
import type { ListedObject, StoreBucket } from './bucket.js';
import { isStoreKey, mdKey, POINTER_KEY, shortIdOfMdKey } from './layout.js';
import { isMdObject, type MdMetadata } from './publish.js';
import {
  readManifest,
  readPointer,
  type StoreIndex,
  StoreStateError,
} from './state.js';

export interface StoreCheck {
  /** Content objects the manifest names that the bucket does not hold. */
  missing: string[];
  /** Documents whose `md/` object is absent or carries another hash. */
  staleMd: string[];
  /** `md/` objects of documents the manifest does not keep. */
  extraMd: string[];
}

/** How the bucket differs from what `index` names. */
export async function checkStore(
  bucket: StoreBucket,
  index: StoreIndex,
): Promise<StoreCheck> {
  const held = new Set<string>();
  for (const prefix of ['text/', 'html/', 'files/']) {
    for (const object of await bucket.list(prefix)) {
      held.add(object.key);
    }
  }
  const md = new Map<string, string | undefined>();
  for (const object of await bucket.list('md/', { metadata: true })) {
    const shortId = shortIdOfMdKey(object.key);
    if (shortId !== undefined) {
      md.set(shortId, object.metadata.hash);
    }
  }
  return {
    missing: index.objects.filter((key) => !held.has(key)),
    staleMd: Object.entries(index.md)
      .filter(([shortId, hash]) => md.get(shortId) !== hash)
      .map(([shortId]) => shortId)
      .sort(),
    extraMd: [...md.keys()]
      .filter((shortId) => !Object.hasOwn(index.md, shortId))
      .sort(),
  };
}

/**
 * Rewrites every stale `md/` object with what `project` derives for it from
 * the document's own text, and deletes every extra one. A projection whose
 * hash is not the one `index` expects is refused, as a publish refuses it.
 */
export async function repairMd(
  bucket: StoreBucket,
  check: StoreCheck,
  index: StoreIndex,
  project: (
    shortId: string,
  ) => Promise<{ bytes: Uint8Array; metadata: MdMetadata }>,
): Promise<{ written: number; deleted: number }> {
  for (const shortId of check.staleMd) {
    const { bytes, metadata } = await project(shortId);
    if (
      metadata.short_id !== shortId ||
      index.md[shortId] !== metadata.hash ||
      !(await isMdObject(bytes, metadata))
    ) {
      throw new StoreStateError('A repaired md/ object does not match.');
    }
    await bucket.put(mdKey(shortId), bytes, {
      metadata: { ...metadata },
      contentType: 'text/markdown; charset=utf-8',
    });
  }
  if (check.extraMd.length > 0) {
    await bucket.delete(check.extraMd.map(mdKey));
  }
  return { written: check.staleMd.length, deleted: check.extraMd.length };
}

/** How long what the pointer no longer names is kept, from its upload. */
export const RETENTION = Object.freeze({
  /** An unnamed content object or run file. */
  contentMilliseconds: 24 * 60 * 60 * 1000,
  /** A manifest or map. */
  stateMilliseconds: 90 * 24 * 60 * 60 * 1000,
});

const older = (object: ListedObject, now: Date, milliseconds: number) =>
  now.getTime() - object.uploaded.getTime() > milliseconds;

/**
 * Deletes what the pointer no longer needs, by the publisher's clock `now`:
 *
 * - `text/`, `html/` and `files/` objects, and `runs/` files, uploaded more
 *   than a day ago and named by none of the pointer's states: the current,
 *   the previous, and those it remembers as current within the hour;
 * - manifests and maps the pointer does not name, once 90 days old.
 *
 * Never the pointer, and never anything it names. A key outside the layout,
 * which only a hand could have put there, is left alone and counted.
 */
export async function collectGarbage(
  bucket: StoreBucket,
  now: Date,
): Promise<{ deleted: number; foreign: number }> {
  const found = await readPointer(bucket);
  if (!found) {
    return { deleted: 0, foreign: 0 };
  }
  const { pointer } = found;
  const states = [pointer.current, pointer.previous, ...pointer.retired].filter(
    (state) => state !== null,
  );
  const named = new Set<string>([POINTER_KEY]);
  for (const state of states) {
    named.add(state.manifest);
    named.add(state.map);
    for (const key of (await readManifest(bucket, state.manifest)).index
      .objects) {
      named.add(key);
    }
  }
  const doomed: string[] = [];
  let foreign = 0;
  const consider = (object: ListedObject, milliseconds: number) => {
    if (!isStoreKey(object.key)) {
      foreign += 1;
    } else if (!named.has(object.key) && older(object, now, milliseconds)) {
      doomed.push(object.key);
    }
  };
  for (const prefix of ['text/', 'html/', 'files/', 'runs/']) {
    for (const object of await bucket.list(prefix)) {
      consider(object, RETENTION.contentMilliseconds);
    }
  }
  for (const object of await bucket.list('state/')) {
    consider(object, RETENTION.stateMilliseconds);
  }
  if (doomed.length > 0) {
    await bucket.delete(doomed);
  }
  return { deleted: doomed.length, foreign };
}
