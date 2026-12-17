import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createEmptyManifest,
  loadManifest,
  ManifestError,
  serializeManifest,
} from './manifest.js';

const temporaryDirectories: string[] = [];
const timestamp = '2026-01-01T00:00:00.000Z';

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

describe('sync manifest', () => {
  it('creates an empty manifest when no file exists', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'kb-manifest-'));
    temporaryDirectories.push(directory);

    await expect(
      loadManifest(
        resolve(directory, 'missing.json'),
        'drive',
        'root',
        timestamp,
      ),
    ).resolves.toEqual(createEmptyManifest('drive', 'root', timestamp));
  });

  it('serializes record keys deterministically', () => {
    const manifest = createEmptyManifest('drive', 'root', timestamp);
    manifest.folders = {
      z: {
        googleFolderId: 'z',
        googleParentId: null,
        googleName: 'Z',
        displayLabel: 'Z',
        sortOrder: null,
      },
      a: {
        googleFolderId: 'a',
        googleParentId: null,
        googleName: 'A',
        displayLabel: 'A',
        sortOrder: null,
      },
    };

    expect(serializeManifest(manifest).indexOf('"a"')).toBeLessThan(
      serializeManifest(manifest).indexOf('"z"'),
    );
  });

  it('refuses a manifest written before schema v3', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'kb-manifest-'));
    temporaryDirectories.push(directory);
    const path = resolve(directory, 'manifest.json');
    const legacy = {
      ...createEmptyManifest('drive', 'root', timestamp),
      schemaVersion: 2,
    };
    await writeFile(path, `${JSON.stringify(legacy)}\n`);

    await expect(
      loadManifest(path, 'drive', 'root', timestamp),
    ).rejects.toThrow('does not match schema v3');
  });

  it('rejects malformed JSON, invalid schema, and a mismatched scope', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'kb-manifest-'));
    temporaryDirectories.push(directory);
    const path = resolve(directory, 'manifest.json');

    await writeFile(path, '{');
    await expect(
      loadManifest(path, 'drive', 'root', timestamp),
    ).rejects.toBeInstanceOf(ManifestError);

    await writeFile(path, '{}');
    await expect(
      loadManifest(path, 'drive', 'root', timestamp),
    ).rejects.toBeInstanceOf(ManifestError);

    await writeFile(
      path,
      serializeManifest(createEmptyManifest('other', 'root', timestamp)),
    );
    await expect(
      loadManifest(path, 'drive', 'root', timestamp),
    ).rejects.toThrow('scope');
  });
});
