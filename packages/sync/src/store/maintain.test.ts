import { describe, expect, it } from 'vitest';

import { planFor } from '../test-support/store-plan.js';
import { memoryStoreBucket, type StoreBucket } from './bucket.js';
import { mdKey, POINTER_KEY, runKey } from './layout.js';
import { checkStore, collectGarbage, repairMd, RETENTION } from './maintain.js';
import { publish } from './publish.js';
import { readManifest, readPointer, StoreStateError } from './state.js';

/** `value`, which the test has just made sure exists. */
function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('The test expected a value here.');
  }
  return value;
}

const minute = 60_000;
const day = RETENTION.contentMilliseconds;

/** A bucket whose clock the test moves, the publisher's and R2's alike. */
function clockedBucket() {
  let now = new Date('2026-12-01T00:00:00Z');
  const bucket = memoryStoreBucket(() => now);
  return {
    bucket,
    now: () => now,
    advance: (milliseconds: number) => {
      now = new Date(now.getTime() + milliseconds);
    },
  };
}

const textOf = async (bucket: StoreBucket, manifest: string) =>
  (await readManifest(bucket, manifest)).index.objects.filter((key) =>
    key.startsWith('text/'),
  );

describe('checkStore and repairMd', () => {
  it('finds missing objects and stale or extra md/, and repairs md/', async () => {
    const bucket = memoryStoreBucket();
    const plan = await planFor(bucket, [
      { shortId: 'a1', text: 'First' },
      { shortId: 'b2', text: 'Second' },
    ]);
    await publish(bucket, plan, new Date());
    const { index } = await readManifest(
      bucket,
      defined(await readPointer(bucket)).pointer.current.manifest,
    );
    const lost = defined(index.objects[0]);
    await bucket.delete([lost]);
    await bucket.put(mdKey('a1'), new TextEncoder().encode('old'), {
      metadata: { hash: '0'.repeat(64) },
    });
    await bucket.delete([mdKey('b2')]);
    await bucket.put(mdKey('zz'), new TextEncoder().encode('gone'));
    await bucket.put(mdKey('constructor'), new TextEncoder().encode('gone'));

    const check = await checkStore(bucket, index);
    expect(check).toEqual({
      missing: [lost],
      staleMd: ['a1', 'b2'],
      extraMd: ['constructor', 'zz'],
    });

    const projections = new Map(
      plan.md.put.map((md) => [md.metadata.short_id, md]),
    );
    await expect(
      repairMd(bucket, check, index, async () => ({
        bytes: new TextEncoder().encode('wrong'),
        metadata: defined(projections.get('a1')).metadata,
      })),
    ).rejects.toBeInstanceOf(StoreStateError);
    const repaired = await repairMd(bucket, check, index, async (shortId) =>
      defined(projections.get(shortId)),
    );
    expect(repaired).toEqual({ written: 2, deleted: 2 });
    expect((await checkStore(bucket, index)).staleMd).toEqual([]);
  });
});

describe('collectGarbage', () => {
  it('keeps what the pointer names or remembers, and deletes the rest later', async () => {
    const { bucket, now, advance } = clockedBucket();
    const first = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
      now(),
    );
    advance(2 * day);
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v2' }]),
      now(),
    );
    advance(minute);
    const third = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v3' }]),
      now(),
    );
    await bucket.put(runKey('run-1', 'plan.json'), new Uint8Array([1]));
    const firstText = await textOf(bucket, first.pointer.current.manifest);

    // The first state was current a minute ago, and the run is young.
    expect(third.pointer.retired.map((state) => state.manifest)).toEqual([
      first.pointer.current.manifest,
    ]);
    expect(await collectGarbage(bucket, now())).toEqual({
      deleted: 0,
      foreign: 0,
    });

    advance(2 * 60 * minute);
    // The pointer forgets the first state at its next commit.
    const fourth = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v4' }]),
      now(),
    );
    expect(fourth.pointer.retired).toEqual([]);
    await collectGarbage(bucket, now());
    let keys = bucket.keys();
    for (const key of firstText) {
      expect(keys).not.toContain(key);
    }
    for (const state of [
      fourth.pointer.current,
      defined(fourth.pointer.previous),
    ]) {
      for (const key of (await readManifest(bucket, state.manifest)).index
        .objects) {
        expect(keys).toContain(key);
      }
    }
    expect(keys).toContain(runKey('run-1', 'plan.json'));

    advance(day);
    await collectGarbage(bucket, now());
    keys = bucket.keys();
    expect(keys).not.toContain(runKey('run-1', 'plan.json'));
    expect(keys).toContain(POINTER_KEY);

    // The first manifest outlives its content, then goes after 90 days.
    const manifests = () =>
      bucket.keys().filter((key) => key.startsWith('state/manifest-'));
    expect(manifests()).toHaveLength(4);
    advance(RETENTION.stateMilliseconds);
    await collectGarbage(bucket, now());
    expect(manifests()).toEqual(
      [
        fourth.pointer.current.manifest,
        defined(fourth.pointer.previous).manifest,
      ].sort(),
    );
  });

  it('judges by the pointer, not by an uncommitted manifest', async () => {
    const { bucket, now, advance } = clockedBucket();
    const first = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
      now(),
    );
    advance(2 * day);
    // A run writes its content and dies before the pointer moves.
    const stray = await planFor(bucket, [{ shortId: 'a1', text: 'stray' }]);
    for (const object of stray.objects) {
      await bucket.put(object.key, object.bytes);
    }
    advance(2 * 60 * minute);
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v2' }]),
      now(),
    );
    advance(5 * minute);
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v3' }]),
      now(),
    );
    await collectGarbage(bucket, now());
    // The first stopped being current five minutes ago: its content stays.
    for (const key of await textOf(bucket, first.pointer.current.manifest)) {
      expect(bucket.keys()).toContain(key);
    }
  });

  it('keeps what a pointer set back by hand names', async () => {
    const { bucket, now, advance } = clockedBucket();
    const first = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
      now(),
    );
    advance(minute);
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v2' }]),
      now(),
    );
    const pointer = defined(await bucket.get(POINTER_KEY));
    await bucket.put(
      POINTER_KEY,
      new TextEncoder().encode(
        JSON.stringify({
          schemaVersion: 1,
          current: first.pointer.current,
          previous: null,
          retired: [],
        }),
      ),
      { ifMatch: pointer.etag },
    );
    advance(3 * day);
    await collectGarbage(bucket, now());
    for (const key of await textOf(bucket, first.pointer.current.manifest)) {
      expect(bucket.keys()).toContain(key);
    }
  });

  it('leaves a key outside the layout alone, and counts it', async () => {
    const { bucket, now, advance } = clockedBucket();
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
      now(),
    );
    const old = new Date(now().getTime() - 10 * day);
    // R2 lists whatever a hand put under a prefix.
    const listing: StoreBucket = {
      ...bucket,
      list: async (prefix) => [
        ...(await bucket.list(prefix)),
        ...(prefix === 'text/'
          ? [{ key: 'text/notes.txt', uploaded: old, size: 5, metadata: {} }]
          : []),
      ],
    };
    advance(2 * day);
    expect(await collectGarbage(listing, now())).toEqual({
      deleted: 0,
      foreign: 1,
    });
  });

  it('never deletes an unnamed object a run wrote in the last day', async () => {
    const { bucket, now, advance } = clockedBucket();
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
      now(),
    );
    advance(2 * day);
    const pending = await planFor(bucket, [{ shortId: 'a1', text: 'pending' }]);
    for (const object of pending.objects) {
      await bucket.put(object.key, object.bytes);
    }
    await collectGarbage(bucket, now());
    for (const object of pending.objects) {
      expect(bucket.keys()).toContain(object.key);
    }
  });

  it('does nothing in an empty store', async () => {
    expect(await collectGarbage(memoryStoreBucket(), new Date())).toEqual({
      deleted: 0,
      foreign: 0,
    });
  });
});
