import { describe, expect, it } from 'vitest';

import { planFor } from '../test-support/store-plan.js';
import { memoryStoreBucket } from './bucket.js';
import { mdKey, POINTER_KEY, runKey } from './layout.js';
import { checkStore, collectGarbage, repairMd, RETENTION } from './maintain.js';
import { publish } from './publish.js';
import { readManifest, readPointer } from './state.js';

/** `value`, which the test has just made sure exists. */
function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('The test expected a value here.');
  }
  return value;
}

const day = RETENTION.contentMilliseconds;

/** A bucket whose clock the test moves. */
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

describe('checkStore and repairMd', () => {
  it('finds missing objects and stale or extra md/, and repairs md/', async () => {
    const bucket = memoryStoreBucket();
    const plan = await planFor(bucket, [
      { shortId: 'a1', text: 'First' },
      { shortId: 'b2', text: 'Second' },
    ]);
    await publish(bucket, plan);
    const { index } = await readManifest(
      bucket,
      defined(await readPointer(bucket)).pointer.current.manifest,
    );
    await bucket.delete([defined(index.objects[0])]);
    await bucket.put(mdKey('a1'), new TextEncoder().encode('old'), {
      metadata: { hash: '0'.repeat(64) },
    });
    await bucket.delete([mdKey('b2')]);
    await bucket.put(mdKey('zz'), new TextEncoder().encode('gone'));

    const check = await checkStore(bucket, index);
    expect(check).toEqual({
      missing: [index.objects[0]],
      staleMd: ['a1', 'b2'],
      extraMd: ['zz'],
    });

    const byShortId = new Map(
      plan.md.put.map((md) => [md.metadata.short_id, md]),
    );
    const repaired = await repairMd(bucket, check, async (shortId) => {
      const md = defined(byShortId.get(shortId));
      return { bytes: md.bytes, metadata: { ...md.metadata } };
    });
    expect(repaired).toEqual({ written: 2, deleted: 1 });
    expect((await checkStore(bucket, index)).staleMd).toEqual([]);
  });
});

describe('collectGarbage', () => {
  const hour = RETENTION.retiredMilliseconds;
  const textOf = async (
    bucket: ReturnType<typeof memoryStoreBucket>,
    manifest: string,
  ) =>
    (await readManifest(bucket, manifest)).index.objects.filter((key) =>
      key.startsWith('text/'),
    );

  it('keeps content a recent map may still name, and deletes it later', async () => {
    const { bucket, now, advance } = clockedBucket();
    const first = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
    );
    advance(2 * day);
    await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v2' }]),
    );
    advance(60 * 1000);
    const third = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v3' }]),
    );
    await bucket.put(runKey('run-1', 'plan.json'), new Uint8Array([1]));
    const firstText = await textOf(bucket, first.pointer.current.manifest);

    // The first state was current a minute ago, and the run is young.
    expect((await collectGarbage(bucket, third.pointer, now())).deleted).toBe(
      0,
    );

    advance(2 * hour);
    await collectGarbage(bucket, third.pointer, now());
    let keys = bucket.keys();
    for (const key of firstText) {
      expect(keys).not.toContain(key);
    }
    for (const manifest of [
      third.pointer.current.manifest,
      defined(third.pointer.previous).manifest,
    ]) {
      for (const key of (await readManifest(bucket, manifest)).index.objects) {
        expect(keys).toContain(key);
      }
    }
    expect(keys).toContain(runKey('run-1', 'plan.json'));

    advance(day);
    await collectGarbage(bucket, third.pointer, now());
    keys = bucket.keys();
    expect(keys).not.toContain(runKey('run-1', 'plan.json'));
    expect(keys).toContain(POINTER_KEY);

    // The first manifest outlives its content, then goes after 90 days.
    const manifests = () =>
      bucket.keys().filter((key) => key.startsWith('state/manifest-'));
    expect(manifests()).toHaveLength(3);
    advance(RETENTION.stateMilliseconds);
    await collectGarbage(bucket, third.pointer, now());
    expect(manifests()).toEqual(
      [
        third.pointer.current.manifest,
        defined(third.pointer.previous).manifest,
      ].sort(),
    );
  });

  it('never deletes an unnamed object a run wrote in the last day', async () => {
    const { bucket, now, advance } = clockedBucket();
    const result = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v1' }]),
    );
    advance(2 * day);
    const pending = await planFor(bucket, [{ shortId: 'a1', text: 'pending' }]);
    for (const object of pending.objects) {
      await bucket.put(object.key, object.bytes);
    }
    await collectGarbage(bucket, result.pointer, now());
    for (const object of pending.objects) {
      expect(bucket.keys()).toContain(object.key);
    }
  });
});
