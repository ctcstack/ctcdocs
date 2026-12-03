import { describe, expect, it } from 'vitest';

import { planFor } from '../test-support/store-plan.js';
import {
  memoryStoreBucket,
  type StoreBucket,
  StorePreconditionError,
} from './bucket.js';
import { mdKey, POINTER_KEY } from './layout.js';
import { checkStore } from './maintain.js';
import { publish } from './publish.js';
import {
  readManifest,
  readPointer,
  StoreStateError,
  type StorePointer,
} from './state.js';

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

/** What readers see: the pointer and every object its manifest names. */
async function served(bucket: StoreBucket) {
  const found = await readPointer(bucket);
  if (!found) {
    return undefined;
  }
  const { index } = await readManifest(bucket, found.pointer.current.manifest);
  return {
    pointer: found.pointer,
    check: await checkStore(bucket, index),
  };
}

describe('publish', () => {
  it('starts an empty store and names everything it wrote', async () => {
    const bucket = memoryStoreBucket();
    const result = await publish(bucket, await planFor(bucket, documents));
    expect(result.committed).toBe(true);
    expect(result.pointer.previous).toBeNull();
    expect((await served(bucket))?.check).toEqual({
      missing: [],
      staleMd: [],
      extraMd: [],
    });
    const md = await bucket.get(mdKey('b2'));
    expect(md?.metadata).toMatchObject({ class: 'hr', short_id: 'b2' });
  });

  it('keeps the state it replaces as the previous one', async () => {
    const bucket = memoryStoreBucket();
    const first = await publish(bucket, await planFor(bucket, documents));
    const second = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'First, edited' }], {
        remove: ['b2'],
      }),
    );
    expect(second.pointer.previous).toEqual(first.pointer.current);
    expect(await bucket.get(mdKey('b2'))).toBeUndefined();
  });

  it('writes nothing and keeps the pointer for the state in place', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents));
    const before = await bucket.get(POINTER_KEY);
    const again = await publish(bucket, await planFor(bucket, documents));
    expect(again.committed).toBe(false);
    expect((await bucket.get(POINTER_KEY))?.etag).toBe(before?.etag);
  });

  it('names a state by its content, whatever order it was built in', async () => {
    const left = memoryStoreBucket();
    const right = memoryStoreBucket();
    const a = await publish(left, await planFor(left, documents));
    const b = await publish(
      right,
      await planFor(right, [...documents].reverse()),
    );
    expect(a.pointer.current).toEqual(b.pointer.current);
  });

  it('refuses to move a pointer another publish moved first', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents));
    const stale = await planFor(bucket, [{ shortId: 'a1', text: 'One' }], {
      remove: ['b2'],
    });
    const winner = await publish(
      bucket,
      await planFor(bucket, [{ shortId: 'a1', text: 'Two' }], {
        remove: ['b2'],
      }),
    );
    await expect(publish(bucket, stale)).rejects.toBeInstanceOf(
      StorePreconditionError,
    );
    expect((await readPointer(bucket))?.pointer).toEqual(winner.pointer);
  });

  it('refuses a plan whose objects or projections do not match their names', async () => {
    const bucket = memoryStoreBucket();
    const plan = await planFor(bucket, documents);
    await expect(
      publish(bucket, {
        ...plan,
        objects: [{ ...defined(plan.objects[0]), bytes: new Uint8Array([1]) }],
      }),
    ).rejects.toBeInstanceOf(StoreStateError);
    await expect(
      publish(bucket, {
        ...plan,
        md: {
          put: [{ ...defined(plan.md.put[0]), bytes: new Uint8Array([1]) }],
          delete: [],
        },
      }),
    ).rejects.toBeInstanceOf(StoreStateError);
    await expect(
      publish(bucket, { ...plan, md: { put: [], delete: ['a1'] } }),
    ).rejects.toBeInstanceOf(StoreStateError);
    expect(await readPointer(bucket)).toBeUndefined();
  });

  it('cut short at any write, changes nothing readers see, and the next run completes', async () => {
    const bucket = memoryStoreBucket();
    await publish(bucket, await planFor(bucket, documents));
    const before = await served(bucket);
    const next = [
      { shortId: 'a1', text: 'First, edited', file: 'other image' },
      { shortId: 'c3', text: 'Third' },
    ];
    const writes = (await planFor(bucket, next, { remove: ['b2'] })).objects
      .length;
    // Content objects, two md/ puts, one delete, the manifest, the map, the pointer.
    for (let cut = 0; cut < writes + 6; cut += 1) {
      const plan = await planFor(bucket, next, { remove: ['b2'] });
      await expect(publish(failingAfter(bucket, cut), plan)).rejects.toThrow();
      const now = await served(bucket);
      expect(now?.pointer).toEqual(before?.pointer as StorePointer);
      expect(now?.check.missing).toEqual([]);
    }
    const done = await publish(
      bucket,
      await planFor(bucket, next, { remove: ['b2'] }),
    );
    expect(done.committed).toBe(true);
    expect((await served(bucket))?.check).toEqual({
      missing: [],
      staleMd: [],
      extraMd: [],
    });
  });
});
