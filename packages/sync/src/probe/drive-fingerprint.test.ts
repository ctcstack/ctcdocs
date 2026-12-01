import { readFile } from 'node:fs/promises';

import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { driveItemSchema, type DriveItem } from '../google/drive-types.js';
import {
  fingerprintInventory,
  readDriveFingerprint,
  type DriveScope,
} from './drive-fingerprint.js';

const fixturePath = new URL(
  '../../fixtures/inventory/basic.json',
  import.meta.url,
);

async function loadFixture(): Promise<DriveItem[]> {
  return z
    .array(driveItemSchema)
    .parse(JSON.parse(await readFile(fixturePath, 'utf8')));
}

const SCOPE: DriveScope = {
  driveId: 'drive-root',
  rootFolderId: 'published',
  ignoredFolderIds: ['archive'],
};

function changed(
  items: readonly DriveItem[],
  id: string,
  change: Partial<DriveItem>,
): DriveItem[] {
  return items.map((item) => (item.id === id ? { ...item, ...change } : item));
}

describe('the probe fingerprint of a Drive listing', () => {
  it('covers what the sync selects, and names no file', async () => {
    const result = await fingerprintInventory(await loadFixture(), SCOPE);

    // published, engineering, root-document, engineering-document,
    // unsupported-docx, and the ignored folder itself.
    expect(result).toMatchObject({ items: 6, scope: 'selection' });
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('does not depend on the order Drive lists files in', async () => {
    const items = await loadFixture();
    const expected = (await fingerprintInventory(items, SCOPE)).fingerprint;

    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(items, { minLength: items.length }),
        async (shuffled) => {
          expect(
            (await fingerprintInventory(shuffled, SCOPE)).fingerprint,
          ).toBe(expected);
        },
      ),
    );
  });

  it.each<[string, string, Partial<DriveItem>]>([
    [
      'an edit',
      'engineering-document',
      { modifiedTime: '2026-02-01T00:00:00.000Z' },
    ],
    ['a rename', 'root-document', { name: 'Renamed' }],
    ['a folder rename', 'engineering', { name: '02 - Engineering' }],
    [
      'a move out of the root',
      'root-document',
      { parents: ['outside-folder'] },
    ],
    ['a move into the root', 'outside-document', { parents: ['published'] }],
    ['a description change', 'root-document', { description: 'New words' }],
    ['a change to an unsupported file', 'unsupported-docx', { size: '42' }],
  ])('changes with %s', async (_label, id, change) => {
    const items = await loadFixture();
    const before = await fingerprintInventory(items, SCOPE);
    const after = await fingerprintInventory(changed(items, id, change), SCOPE);

    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it('changes when a file leaves the listing', async () => {
    const items = await loadFixture();
    const before = await fingerprintInventory(items, SCOPE);
    const after = await fingerprintInventory(
      items.filter((item) => item.id !== 'engineering-document'),
      SCOPE,
    );

    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it.each([
    ['outside the root', 'outside-document'],
    ['in an ignored folder', 'archived-document'],
  ])('ignores a change %s', async (_label, id) => {
    const items = await loadFixture();
    const before = await fingerprintInventory(items, SCOPE);
    const after = await fingerprintInventory(
      changed(items, id, {
        modifiedTime: '2026-02-01T00:00:00.000Z',
        name: 'Elsewhere',
      }),
      SCOPE,
    );

    expect(after.fingerprint).toBe(before.fingerprint);
  });

  it('covers the whole listing when the selection fails', async () => {
    const items = await loadFixture();
    const scope = { ...SCOPE, rootFolderId: 'missing' };
    const before = await fingerprintInventory(items, scope);
    const after = await fingerprintInventory(
      changed(items, 'outside-document', { name: 'Elsewhere' }),
      scope,
    );

    expect(before).toMatchObject({ scope: 'drive', items: items.length });
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it('lists the Shared Drive with the token it is given', async () => {
    const items = await loadFixture();
    const requests: { url: string; authorization: string | null }[] = [];
    const fetchImplementation = (async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit,
    ) => {
      requests.push({
        url: String(input),
        authorization: new Headers(init?.headers).get('authorization'),
      });
      return Response.json({ files: items });
    }) as typeof fetch;

    const result = await readDriveFingerprint({
      ...SCOPE,
      accessTokenProvider: { getAccessToken: async () => 'token-1' },
      fetchImplementation,
    });

    expect(result).toEqual(await fingerprintInventory(items, SCOPE));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.authorization).toBe('Bearer token-1');
    const url = new URL(requests[0]?.url ?? '');
    expect(url.pathname).toBe('/drive/v3/files');
    expect(url.searchParams.get('driveId')).toBe('drive-root');
    expect(url.searchParams.get('corpora')).toBe('drive');
  });

  it('reads Drive with the global fetch the way a Worker allows it', async () => {
    const items = await loadFixture();
    // A Worker's fetch refuses to be called with any other `this`.
    vi.stubGlobal('fetch', function (this: unknown) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve(Response.json({ files: items }));
    });

    const result = await readDriveFingerprint({
      ...SCOPE,
      accessTokenProvider: { getAccessToken: async () => 'token-1' },
    });

    expect(result).toEqual(await fingerprintInventory(items, SCOPE));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
