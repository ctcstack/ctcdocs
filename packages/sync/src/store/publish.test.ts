import { describe, expect, it } from 'vitest';

import { planFor } from '../test-support/store-plan.js';
import {
  memoryStoreBucket,
  type StoreBucket,
  StorePreconditionError,
} from './bucket.js';
import { mdKey, POINTER_KEY } from './layout.js';
import { checkStore, repairMd } from './maintain.js';
import { publish, RETIRED_MILLISECONDS } from './publish.js';
import { readManifest, readPointer, StoreStateError } from './state.js';

/** `value`, which the test has just made sure exists. */
function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('The test expected a value here.');
  }
  return value;
}

const documents = [
  { shortId: 'a1', text: 'First', file: 'image' },
  { shortId: 'b2', text: 'Second', class: 'hr' },
];
const at = (minutes: number) =>
  new Date(Date.parse('2026-12-01T00:00:00Z') + minutes * 60_000);

/** A bucket that fails the write after `writes` successful ones. */
function failingAfter(bucket: StoreBucket, writes: number): StoreBucket {
  let left = writes;
  const spend = () => {
    if (left === 0) {
      throw new Error('The run was cut short.');
    }
    left -= 1;
  };
  return {
    get: (key) => bucket.get(key),
    list: (prefix) => bucket.list(prefix),
    put: async (key, bytes, options) => {
      spend();
      return bucket.put(key, bytes, options);
    },
    delete: async (keys) => {
      spend();
      return bucket.delete(keys);
    },
  };
}

/** What readers see: the pointer and how the bucket matches its manifest. */
async function served(bucket: StoreBucket) {
  const { pointer } = defined(await readPointer(bucket));
  const { index } = await readManifest(bucket, pointer.current.manifest);
  return { pointer, index, check: await checkStore(bucket, index) };
}

const clean = { missing: [], staleMd: [], extraMd: [] };

describe('publish', () => {
  it('starts an empty store and names everything it wrote', async () => {
    const bucket = memoryStoreBucket();
    const result = await publish(
      bucket,
      await planFor(bucket, documents),
      at(0),
    );
    expect(result.committed).toBe(true);
    expect(result.pointer.previous).toBeNull();
    expect(result.pointer.current.since).toBe(at(0).toISOString());
    expect((await served(bucket)).check).toEqual(clean);
    expect((await bucket.get(mdKey('b2')))?.metadata).toMatchObject({
      class: 'hr',
      short_id: 'b2',
    });
  });

  it('keeps the state it replaces as previous, and remembers older ones for an hour', async () => {
    const bucket = memoryStoreBucket();
    const first = await publish(
      bucket,
      await planFor(bucket, documents),
      at(0),
    );
    const second = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v2' }], {
        remove: ['b2'],
      }),
      at(10),
    );
    expect(second.pointer.previous?.manifest).toBe(
      first.pointer.current.manifest,
    );
    expect(await bucket.get(mdKey('b2'))).toBeUndefined();

    const third = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v3' }]),
      at(20),
    );
    // The first stopped being current when the second was committed.
    expect(third.pointer.retired).toEqual([
      {
        manifest: first.pointer.current.manifest,
        map: first.pointer.current.map,
        until: at(10).toISOString(),
      },
    ]);

    const later = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'v4' }]),
      at(10 + RETIRED_MILLISECONDS / 60_000 + 1),
    );
    expect(later.pointer.retired.map((entry) => entry.manifest)).toEqual([
      second.pointer.current.manifest,
    ]);
  });

  it('writes nothing and keeps the pointer for the state in place', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    const before = await bucket.get(POINTER_KEY);
    const again = await publish(
      bucket,
      await planFor(bucket, documents),
      at(5),
    );
    expect(again.committed).toBe(false);
    expect((await bucket.get(POINTER_KEY))?.etag).toBe(before?.etag);
  });

  it('writes nothing at all for the state in place', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    let writes = 0;
    const counting: StoreBucket = {
      ...bucket,
      put: async (key, bytes, options) => {
        writes += 1;
        return bucket.put(key, bytes, options);
      },
    };
    await publish(counting, await planFor(bucket, documents), at(5));
    expect(writes).toBe(0);
  });

  it('reads the bytes of each object only when it writes it', async () => {
    const bucket = memoryStoreBucket();
    const plan = await planFor(bucket, documents);
    const read: string[] = [];
    const lazy = {
      ...plan,
      objects: plan.objects.map((object) => ({
        key: object.key,
        bytes: async () => {
          read.push(object.key);
          return object.bytes as Uint8Array;
        },
      })),
    };
    await publish(bucket, lazy, at(0));
    expect(read.sort()).toEqual(
      plan.objects.map((object) => object.key).sort(),
    );
    const wrong = {
      ...lazy,
      from: await readPointer(bucket),
      manifest: { ...plan.manifest, revision: 2 },
      objects: [
        {
          key: defined(plan.objects[0]).key,
          bytes: async () => new Uint8Array([9]),
        },
      ],
    };
    await expect(publish(bucket, wrong, at(1))).rejects.toBeInstanceOf(
      StoreStateError,
    );
  });

  it('counts its own pointer write as committed when retried', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    const plan = await planFor(bucket, [{ shortId: 'a1', text: 'Again' }], {
      remove: ['b2'],
    });
    const first = await publish(bucket, plan, at(1));
    // The same plan once more, as a retried step sends it.
    const retried = await publish(bucket, plan, at(1));
    expect(retried.committed).toBe(true);
    expect(retried.pointer).toEqual(first.pointer);
  });

  it('names a state by its content, whatever order it was built in', async () => {
    const left = memoryStoreBucket();
    const right = memoryStoreBucket();
    const a = await publish(left, await planFor(left, documents), at(0));
    const b = await publish(
      right,
      await planFor(right, [...documents].reverse()),
      at(0),
    );
    expect(a.pointer.current).toEqual(b.pointer.current);
  });

  it('refuses to move a pointer another publish moved first', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    const stale = await planFor(bucket, [{ shortId: 'a1', text: 'One' }], {
      remove: ['b2'],
    });
    const winner = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'Two' }], {
        remove: ['b2'],
      }),
      at(1),
    );
    await expect(publish(bucket, stale, at(2))).rejects.toBeInstanceOf(
      StorePreconditionError,
    );
    expect(defined(await readPointer(bucket)).pointer).toEqual(winner.pointer);
  });

  it('refuses a plan that does not hold together, before writing anything', async () => {
    const bucket = memoryStoreBucket();
    const plan = await planFor(bucket, documents);
    const first = defined(plan.objects[0]);
    const md = defined(plan.md.put[0]);
    const bad = [
      // A content object whose bytes are not its name.
      {
        ...plan,
        objects: [
          { ...first, bytes: new Uint8Array([1]) },
          ...plan.objects.slice(1),
        ],
      },
      // A key that is not content.
      {
        ...plan,
        objects: [
          ...plan.objects,
          { key: POINTER_KEY, bytes: new Uint8Array() },
        ],
      },
      // Content the manifest names that nothing provides.
      { ...plan, objects: plan.objects.slice(1) },
      // A projection whose bytes are not its hash.
      {
        ...plan,
        md: {
          put: [{ ...md, bytes: new Uint8Array([1]) }, ...plan.md.put.slice(1)],
          delete: [],
        },
      },
      // A projection the manifest expects that nothing provides.
      { ...plan, md: { put: plan.md.put.slice(1), delete: [] } },
      // A document the manifest keeps, deleted.
      { ...plan, md: { put: plan.md.put, delete: ['a1'] } },
      // An index not sorted.
      {
        ...plan,
        manifest: {
          ...plan.manifest,
          store: {
            ...plan.manifest.store,
            objects: [...plan.manifest.store.objects].reverse(),
          },
        },
      },
    ];
    for (const candidate of bad) {
      await expect(publish(bucket, candidate, at(0))).rejects.toBeInstanceOf(
        StoreStateError,
      );
    }
    expect(memoryStoreBucket().keys()).toEqual([]);
    expect(await readPointer(bucket)).toBeUndefined();
  });

  it('accepts a plan that keeps content and projections already held', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    const plan = await planFor(bucket, [
      ...documents,
      { shortId: 'c3', text: 'Third' },
    ]);
    const added = await publish(
      bucket,
      {
        ...plan,
        objects: plan.objects.filter(
          (object) =>
            object.key.includes('c3') || !object.key.startsWith('html/'),
        ),
        md: {
          put: plan.md.put.filter((md) => md.metadata.short_id === 'c3'),
          delete: [],
        },
      },
      at(5),
    );
    expect(added.committed).toBe(true);
    expect((await served(bucket)).check).toEqual(clean);
  });

  it('cut short at any write, changes nothing readers see, and the next run completes it', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents), at(0));
    const before = await served(bucket);
    const next = [
      { shortId: 'a1', text: 'First, edited', file: 'other image' },
      { shortId: 'c3', text: 'Third' },
    ];
    const writes = (await planFor(bucket, next, { remove: ['b2'] })).objects
      .length;
    // Content, two md/ puts, one delete, the manifest, the map, the pointer.
    for (let cut = 0; cut < writes + 6; cut += 1) {
      const plan = await planFor(bucket, next, { remove: ['b2'] });
      await expect(
        publish(failingAfter(bucket, cut), plan, at(1)),
      ).rejects.toThrow();
      const now = await served(bucket);
      expect(now.pointer).toEqual(before.pointer);
      expect(now.check.missing).toEqual([]);
    }
    const done = await publish(
      bucket,
      await planFor(bucket, next, { remove: ['b2'] }),
      at(2),
    );
    expect(done.committed).toBe(true);
    expect((await served(bucket)).check).toEqual(clean);
  });

  it('cut short after its md/ writes, is repaired by the next check', async () => {
    const bucket = memoryStoreBucket();
    const original = await planFor(bucket, documents);
    await publish(bucket, original, at(0));
    const next = await planFor(bucket, [{ shortId: 'a1', text: 'Edited' }], {
      remove: ['b2'],
    });
    // Content and the md/ writes land; the manifest does not.
    await expect(
      publish(failingAfter(bucket, next.objects.length + 2), next, at(1)),
    ).rejects.toThrow();
    const { index, check } = await served(bucket);
    expect(check.staleMd).toEqual(['a1', 'b2']);
    const projections = new Map(
      original.md.put.map((md) => [md.metadata.short_id, md]),
    );
    await repairMd(bucket, check, index, async (shortId) =>
      defined(projections.get(shortId)),
    );
    expect((await served(bucket)).check).toEqual(clean);
  });
});
