import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CODE_LANGUAGES } from '../../../lib/code-languages.js';
import { bundledLanguages } from './shiki-languages.js';

/** The Shiki that Expressive Code loads, wherever pnpm put it. */
const shikiRoot = path.dirname(
  createRequire(
    createRequire(
      createRequire(import.meta.url).resolve('rehype-expressive-code'),
    ).resolve('@expressive-code/plugin-shiki'),
  ).resolve('shiki/package.json'),
);
const shiki = (await import(
  pathToFileURL(path.join(shikiRoot, 'dist/langs.mjs')).href
)) as {
  bundledLanguagesInfo: { id: string; aliases?: string[] }[];
};
const version = (file: string) =>
  (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;

describe("the publisher's grammars", () => {
  it('come from the release of Shiki that Expressive Code loads', () => {
    // A grammar sits in the package's `dist`, which does not export its
    // manifest.
    const grammar = createRequire(import.meta.url).resolve(
      '@shikijs/langs/sql',
    );
    expect(
      version(path.join(path.dirname(grammar), '..', 'package.json')),
    ).toBe(version(path.join(shikiRoot, 'package.json')));
  });

  it('answer to every name Shiki gives each language, and to no other', () => {
    const ids = new Set(Object.values(CODE_LANGUAGES));
    const names = Object.fromEntries(
      shiki.bundledLanguagesInfo
        .filter(({ id }) => ids.has(id))
        .flatMap(({ id, aliases = [] }) =>
          [id, ...aliases].map((name) => [name, id]),
        ),
    );

    expect(CODE_LANGUAGES).toEqual(names);
    expect(Object.keys(bundledLanguages).sort()).toEqual(
      Object.keys(names).sort(),
    );
  });

  it('load the grammar each name stands for', async () => {
    for (const [name, id] of Object.entries(CODE_LANGUAGES)) {
      const grammar = bundledLanguages[name];
      const registrations = (await grammar?.())?.default as {
        name: string;
      }[];
      expect(registrations.map((registration) => registration.name)).toContain(
        id,
      );
    }
  });
});
