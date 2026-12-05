import { describe, expect, it } from 'vitest';

import {
  memoryStoreBucket,
  type R2BucketLike,
  r2StoreBucket,
  readOnlyStoreBucket,
  StorePreconditionError,
  StoreReadOnlyError,
} from './bucket.js';
import { StoreKeyError } from './layout.js';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('the memory bucket', () => {
  it('keeps conditional writes as R2 does', async () => {
    const bucket = memoryStoreBucket();
    const etag = await bucket.put('state/current.json', bytes('1'), {
      ifAbsent: true,
    });
    await expect(
      bucket.put('state/current.json', bytes('2'), { ifAbsent: true }),
    ).rejects.toBeInstanceOf(StorePreconditionError);
    await expect(
      bucket.put('state/current.json', bytes('2'), { ifMatch: 'other' }),
    ).rejects.toBeInstanceOf(StorePreconditionError);
    await bucket.put('state/current.json', bytes('2'), { ifMatch: etag });
    const object = await bucket.get('state/current.json');
    expect(new TextDecoder().decode(object?.bytes)).toBe('2');
  });

  it('refuses a key outside the layout', async () => {
    await expect(
      memoryStoreBucket().put('docs/x.md', bytes('x')),
    ).rejects.toBeInstanceOf(StoreKeyError);
  });
});

/** An R2 binding in memory, paging its lists two objects at a time. */
function fakeR2() {
  const objects = new Map<
    string,
    { bytes: Uint8Array; etag: string; customMetadata: Record<string, string> }
  >();
  const calls: { put: unknown[]; delete: string[][] } = { put: [], delete: [] };
  let version = 0;
  const binding: R2BucketLike = {
    async get(key) {
      const object = objects.get(key);
      return object
        ? {
            etag: object.etag,
            customMetadata: object.customMetadata,
            arrayBuffer: async () => object.bytes.slice().buffer,
          }
        : null;
    },
    async put(key, value, options) {
      calls.put.push(options);
      const onlyIf = options?.onlyIf;
      const existing = objects.get(key);
      if (onlyIf instanceof Headers) {
        if (onlyIf.get('if-none-match') === '*' && existing) {
          return null;
        }
      } else if (
        onlyIf?.etagMatches !== undefined &&
        existing?.etag !== onlyIf.etagMatches
      ) {
        return null;
      }
      version += 1;
      objects.set(key, {
        bytes: value.slice(),
        etag: `e${version}`,
        customMetadata: options?.customMetadata ?? {},
      });
      return { etag: `e${version}` };
    },
    async delete(keys) {
      const list = typeof keys === 'string' ? [keys] : keys;
      calls.delete.push(list);
      for (const key of list) {
        objects.delete(key);
      }
    },
    async list({ prefix, cursor, include }) {
      const keys = [...objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + 2);
      const truncated = start + 2 < keys.length;
      return {
        objects: page.map((key) => ({
          key,
          uploaded: new Date(0),
          size: 1,
          // R2 returns metadata only when the listing asks for it.
          ...(include?.includes('customMetadata')
            ? { customMetadata: objects.get(key)?.customMetadata ?? {} }
            : {}),
        })),
        truncated,
        ...(truncated ? { cursor: String(start + 2) } : {}),
      };
    },
  };
  return { binding, calls };
}

describe('the R2 bucket', () => {
  it('maps conditions to R2 and a refused write to an error', async () => {
    const { binding } = fakeR2();
    const bucket = r2StoreBucket(binding);
    const etag = await bucket.put('state/current.json', bytes('1'), {
      ifAbsent: true,
    });
    await expect(
      bucket.put('state/current.json', bytes('2'), { ifAbsent: true }),
    ).rejects.toBeInstanceOf(StorePreconditionError);
    await bucket.put('state/current.json', bytes('2'), { ifMatch: etag });
    expect((await bucket.get('state/current.json'))?.etag).not.toBe(etag);
  });

  it('lists every page with its metadata, and deletes in batches', async () => {
    const { binding, calls } = fakeR2();
    const bucket = r2StoreBucket(binding);
    for (const shortId of ['a1', 'a2', 'a3', 'a4', 'a5']) {
      await bucket.put(`md/${shortId}.md`, bytes(shortId), {
        metadata: { hash: shortId },
      });
    }
    expect(
      (await bucket.list('md/')).every(
        (object) => Object.keys(object.metadata).length === 0,
      ),
    ).toBe(true);
    const listed = await bucket.list('md/', { metadata: true });
    expect(listed.map((object) => object.metadata.hash)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
    const many = Array.from({ length: 2_500 }, (_, index) => `md/${index}.md`);
    await bucket.delete(many);
    expect(calls.delete.map((batch) => batch.length)).toEqual([
      1000, 1000, 500,
    ]);
  });
});

describe('listings', () => {
  it('refuse a prefix outside the layout, in every bucket', async () => {
    const memory = memoryStoreBucket();
    for (const bucket of [
      memory,
      readOnlyStoreBucket(memory),
      r2StoreBucket(fakeR2().binding),
    ]) {
      await expect(bucket.list('docs/')).rejects.toBeInstanceOf(StoreKeyError);
      await expect(bucket.list('md/../state/')).rejects.toBeInstanceOf(
        StoreKeyError,
      );
    }
  });
});

describe('the read-only bucket', () => {
  it('reads and refuses every write', async () => {
    const bucket = memoryStoreBucket();
    await bucket.put('md/a1.md', bytes('a'));
    const reader = readOnlyStoreBucket(bucket);
    expect(await reader.get('md/a1.md')).toBeDefined();
    expect(await reader.list('md/')).toHaveLength(1);
    await expect(reader.put('md/a1.md', bytes('b'))).rejects.toBeInstanceOf(
      StoreReadOnlyError,
    );
    await expect(reader.delete(['md/a1.md'])).rejects.toBeInstanceOf(
      StoreReadOnlyError,
    );
  });
});
