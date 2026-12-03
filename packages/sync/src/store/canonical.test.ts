import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CanonicalJsonError, canonicalJson, sha256Hex } from './canonical.js';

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

describe('canonicalJson ordering and refusals', () => {
  const text = (value: unknown) =>
    new TextDecoder().decode(canonicalJson(value));

  it('orders keys by code point, numeric and astral ones included', () => {
    expect(text({ a: 1, '10': 2, '9': 3 })).toBe('{"10":2,"9":3,"a":1}\n');
    expect(text({ '\u{FF01}': 1, '\u{1F600}': 2 })).toBe(
      '{"\u{FF01}":1,"\u{1F600}":2}\n',
    );
  });

  it('refuses what JSON would change rather than keep', () => {
    for (const value of [
      { at: new Date(0) },
      { size: Number.NaN },
      { big: 1n },
      new Map(),
    ]) {
      expect(() => canonicalJson(value)).toThrow(CanonicalJsonError);
    }
    expect(text({ gone: undefined, list: [undefined] })).toBe(
      '{"list":[null]}\n',
    );
  });
});

describe('sha256Hex', () => {
  it('names bytes by their SHA-256', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
