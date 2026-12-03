import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, sha256Hex } from './canonical.js';

describe('canonicalJson', () => {
  it('gives equal bytes for equal values, whatever order keys were set in', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (value) => {
        const reversed = Object.fromEntries(Object.entries(value).reverse());
        expect(canonicalJson(reversed)).toEqual(canonicalJson(value));
      }),
    );
  });

  it('sorts nested keys and keeps array order', () => {
    expect(
      new TextDecoder().decode(canonicalJson({ b: [2, 1], a: { d: 1, c: 2 } })),
    ).toBe('{"a":{"c":2,"d":1},"b":[2,1]}\n');
  });
});

describe('sha256Hex', () => {
  it('names bytes by their SHA-256', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
