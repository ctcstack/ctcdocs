import { deflateRawSync, deflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { inflateWithin } from './inflate.js';

const data = new Uint8Array(70_000).map((_, index) => (index * 7) % 251);

describe('inflateWithin', () => {
  it('returns output up to its limit, in both formats', () => {
    expect(
      new Uint8Array(inflateWithin('raw', deflateRawSync(data), 70_000)),
    ).toEqual(data);
    expect(
      new Uint8Array(inflateWithin('zlib', deflateSync(data), 70_001)),
    ).toEqual(data);
  });

  it('refuses output one byte longer than its limit', () => {
    expect(() => inflateWithin('raw', deflateRawSync(data), 69_999)).toThrow(
      RangeError,
    );
    expect(() => inflateWithin('zlib', deflateSync(data), 69_999)).toThrow(
      RangeError,
    );
  });

  it('stops a small input that inflates far beyond its limit', () => {
    const bomb = deflateRawSync(new Uint8Array(50 * 1024 * 1024));
    expect(bomb.byteLength).toBeLessThan(100 * 1024);
    expect(() => inflateWithin('raw', bomb, 1_000)).toThrow(RangeError);
  });
});
