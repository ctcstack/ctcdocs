import { describe, expect, it } from 'vitest';

import { publishedState } from '../test-support/published-state.js';
import { sha256Hex } from './canonical.js';
import { mapKey } from './layout.js';
import {
  parsePublishedManifest,
  PublishedManifestError,
  serializePublishedManifest,
} from './manifest.js';
import {
  mapOfManifest,
  parseStoreMap,
  serializeStoreMap,
  StoreMapError,
} from './map.js';
import type { GeneratedPdfFacts } from './page-facts.js';

/** A copy of `value` as JSON would carry it, to change freely. */
function copy(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

/** `value` with every object's keys set in reverse order. */
function reversed(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reversed);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, entry]) => [key, reversed(entry)]),
    );
  }
  return value;
}

function record(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

describe('parseStoreMap', () => {
  it('reads a map as the publisher writes it', async () => {
    const { map } = await publishedState();
    expect(parseStoreMap(copy(map))).toEqual(map);
  });

  it.each([
    [
      'an unknown field',
      (map: Record<string, unknown>) => {
        map.readers = ['team@example.com'];
      },
    ],
    [
      'readers on a class',
      (map: Record<string, unknown>) => {
        const [first] = Object.values(record(map.classes));
        record(first).readers = '*';
      },
    ],
    [
      'an address that climbs out of the site',
      (map: Record<string, unknown>) => {
        record(record(map.documents).aaaaaa).address = '../admin';
      },
    ],
    [
      'parts outside html/',
      (map: Record<string, unknown>) => {
        record(record(map.documents).aaaaaa).parts =
          `text/${'f'.repeat(64)}.md`;
      },
    ],
    [
      'files out of order',
      (map: Record<string, unknown>) => {
        const document = record(record(map.documents).aaaaaa);
        document.files = [...(document.files as string[])].concat(
          `files/a/${'0'.repeat(64)}.png`,
        );
      },
    ],
    [
      'a class name that is not a digest',
      (map: Record<string, unknown>) => {
        record(record(map.documents).aaaaaa).class = 'members';
      },
    ],
    [
      'a source that is not https',
      (map: Record<string, unknown>) => {
        record(record(map.documents).aaaaaa).source = 'javascript:alert(1)';
      },
    ],
    [
      "a PDF's facts on a Google Doc",
      (map: Record<string, unknown>) => {
        record(record(map.documents).aaaaaa).pdf = { bytes: 1, pages: 1 };
      },
    ],
    [
      'a PDF file it does not serve',
      (map: Record<string, unknown>) => {
        const document = record(record(map.documents).aaaaaa);
        document.format = 'pdf';
        document.pdf = {
          file: `files/a/${'0'.repeat(64)}.pdf`,
          bytes: 1,
          pages: 1,
        };
      },
    ],
    [
      'a schema version it does not know',
      (map: Record<string, unknown>) => {
        map.schemaVersion = 2;
      },
    ],
  ])('refuses %s', async (_, change) => {
    const map = copy((await publishedState()).map);
    change(map);
    expect(() => parseStoreMap(map)).toThrow(StoreMapError);
  });

  it('never lets a key reach a prototype', async () => {
    const { map } = await publishedState();
    const text = JSON.stringify(map).replace(
      '"folders":{',
      '"folders":{"__proto__":{"parent":"root","label":"X","order":null},',
    );
    const parsed = parseStoreMap(JSON.parse(text));
    expect(Object.hasOwn(parsed.folders, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(parsed.folders)).toBe(Object.prototype);
    expect(Object.keys(parsed.folders)).toEqual(Object.keys(map.folders));
  });

  it('names fields in its error, never a value', async () => {
    const map = copy((await publishedState()).map);
    record(record(map.documents).aaaaaa).title = '';
    record(record(map.documents).aaaaaa).address = 'A secret/../path';
    expect(() => parseStoreMap(map)).toThrow(/\(documents\)/u);
    expect(() => parseStoreMap(map)).not.toThrow(/secret/u);
  });
});

describe('mapOfManifest', () => {
  it('gives the map the publisher writes', async () => {
    const { manifest, map } = await publishedState();
    expect(mapOfManifest(manifest)).toEqual(map);
  });

  it("names a PDF's file among its files, unless it is too large to serve", async () => {
    const { manifest } = await publishedState();
    const [fileId, document] = Object.entries(manifest.documents)[0] ?? [];
    if (fileId === undefined || document === undefined) {
      throw new Error('The test manifest has no document.');
    }
    const file = `files/${fileId}/${'0'.repeat(64)}.pdf`;
    const image = `files/${fileId}/${'1'.repeat(64)}.png`;
    const asPdf = (pdf: GeneratedPdfFacts, files: string[]) =>
      mapOfManifest({
        ...manifest,
        documents: {
          ...manifest.documents,
          [fileId]: {
            ...document,
            format: 'pdf',
            pdf,
            objects: { ...document.objects, files },
          },
        },
      }).documents[document.shortId];

    expect(
      asPdf(
        { file: 'handbook.pdf', bytes: 10, pages: 2 },
        [file, image].sort(),
      ),
    ).toMatchObject({
      googleFileId: fileId,
      pdf: { file, bytes: 10, pages: 2 },
    });
    expect(asPdf({ bytes: 10, pages: null }, [])?.pdf).toEqual({
      bytes: 10,
      pages: null,
    });
    expect(() =>
      asPdf({ file: 'handbook.pdf', bytes: 10, pages: 2 }, []),
    ).toThrow(StoreMapError);
  });
});

describe('serializeStoreMap', () => {
  it('names the same map alike whatever order its keys were set in', async () => {
    const { map } = await publishedState();
    const reordered = reversed(map);
    const first = await serializeStoreMap(map);
    const second = await serializeStoreMap(parseStoreMap(reordered));
    expect(second.bytes).toEqual(first.bytes);
    expect(first.key).toBe(mapKey(await sha256Hex(first.bytes)));
  });
});

describe('the published manifest', () => {
  it('derives its store index from its documents', async () => {
    const { manifest } = await publishedState();
    // A wrong index handed in is replaced by the one the documents name.
    const handed = { ...manifest, store: { objects: [], md: {} } };
    const written = await serializePublishedManifest(handed);
    expect(written.manifest.store).toEqual(manifest.store);
    expect(written.manifest.store.objects).toHaveLength(12);
    expect(
      parsePublishedManifest(
        JSON.parse(new TextDecoder().decode(written.bytes)),
      ),
    ).toEqual(written.manifest);
  });

  it('refuses a store index its documents do not name', async () => {
    const manifest = copy((await publishedState()).manifest);
    const store = record(manifest.store);
    store.objects = (store.objects as string[]).slice(1);
    expect(() => parsePublishedManifest(manifest)).toThrow(
      PublishedManifestError,
    );
  });

  it('refuses two documents with one short ID', async () => {
    const manifest = copy((await publishedState()).manifest);
    record(record(manifest.documents)['doc-team']).shortId = 'aaaaaa';
    expect(() => parsePublishedManifest(manifest)).toThrow(/short ID/u);
  });

  it('holds no time of the run', async () => {
    const manifest = copy((await publishedState()).manifest);
    manifest.generatedAt = '2026-12-01T00:00:00.000Z';
    expect(() => parsePublishedManifest(manifest)).toThrow(
      PublishedManifestError,
    );
  });
});
