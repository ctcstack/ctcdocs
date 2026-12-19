import { readdir, readFile } from 'node:fs/promises';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  checkedStoreKey,
  factsKey,
  fileKey,
  htmlKey,
  isStoreKey,
  manifestKey,
  mapKey,
  mdKey,
  POINTER_KEY,
  reportKey,
  runKey,
  SEED_KEY,
  shortIdOfMdKey,
  STORE_PREFIXES,
  StoreKeyError,
  textKey,
} from './layout.js';

const hash = 'a'.repeat(64);

describe('the store layout', () => {
  it('builds a key under each prefix that the layout accepts', () => {
    const keys = [
      textKey(hash),
      mdKey('174a23'),
      htmlKey('174a23', hash),
      fileKey('1xjnMd-_FoygM5', hash, 'png'),
      factsKey(hash),
      manifestKey(hash),
      mapKey(hash),
      POINTER_KEY,
      SEED_KEY,
      runKey('run-1', 'plan.json'),
      reportKey('content-health.json'),
    ];
    expect(keys.every(isStoreKey)).toBe(true);
    expect(new Set(keys.map((key) => `${key.split('/')[0]}/`))).toEqual(
      new Set(STORE_PREFIXES),
    );
  });

  it('refuses parts that could leave their prefix or are not names', () => {
    for (const build of [
      () => textKey('../x'),
      () => mdKey('A'),
      () => htmlKey('174a23', 'abc'),
      () => fileKey('a/b', hash, 'png'),
      () => fileKey('id', hash, 'p.ng'),
      () => runKey('../x', 'plan.json'),
      () => reportKey('.hidden'),
    ]) {
      expect(build).toThrow(StoreKeyError);
    }
  });

  it('accepts no key outside the layout', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (key) => {
        if (isStoreKey(key)) {
          expect(key).not.toContain('..');
          expect(key).not.toMatch(/\/\//u);
          expect(STORE_PREFIXES.some((prefix) => key.startsWith(prefix))).toBe(
            true,
          );
        }
      }),
    );
    expect(() => checkedStoreKey('docs/174a23.md')).toThrow(StoreKeyError);
    expect(() => checkedStoreKey('state/other.json')).toThrow(StoreKeyError);
  });

  it('reads the short ID of an md/ key and of nothing else', () => {
    expect(shortIdOfMdKey(mdKey('174a23'))).toBe('174a23');
    expect(shortIdOfMdKey(textKey(hash))).toBeUndefined();
  });
});

/** Packages the store may import: each runs on web-standard APIs alone. */
const WEB_STANDARD_PACKAGES = new Set([
  '@ctcstack/ctcdocs-core/document-format',
  'zod',
]);

describe('the store module', () => {
  it('imports nothing from Node, so a Worker can run it', async () => {
    const directory = new URL('./', import.meta.url);
    const sources = (await readdir(directory)).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const name of sources) {
      const source = await readFile(new URL(name, directory), 'utf8');
      const specifiers = [
        ...source.matchAll(
          /^(?:import|export)\b[^;]*?\bfrom\s*['"`]([^'"`]+)['"`]/gmu,
        ),
        ...source.matchAll(/^import\s*['"`]([^'"`]+)['"`]/gmu),
        ...source.matchAll(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/gu),
      ].map((match) => match[1]);
      for (const specifier of specifiers) {
        if (!WEB_STANDARD_PACKAGES.has(specifier ?? '')) {
          expect(specifier, name).toMatch(/^\.\/[\w-]+\.js$/u);
        }
      }
      expect(source, name).not.toMatch(/\bBuffer\b|\brequire\(|\bprocess\./u);
    }
  });
});
