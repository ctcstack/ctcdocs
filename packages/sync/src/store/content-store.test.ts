import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import {
  type ContentStoreTransport,
  ContentStorePreconditionError,
  packContent,
  pullContent,
  unpackContent,
  writeContent,
} from './content-store.js';
import { packTar, UnsafeTarError } from './tar.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function project(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(resolve(tmpdir(), 'kb-store-'));
  directories.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(resolve(root, path)), { recursive: true });
    await writeFile(resolve(root, path), text);
  }
  return root;
}

/** A bucket in memory that keeps R2's conditional writes. */
function memoryStore() {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  let version = 0;
  const transport: ContentStoreTransport = {
    get(key) {
      return Promise.resolve(objects.get(key));
    },
    put(key, bytes, conditions = {}) {
      const current = objects.get(key);
      if (
        (conditions.ifNoneMatch && current) ||
        (conditions.ifMatch !== undefined &&
          current?.etag !== conditions.ifMatch)
      ) {
        return Promise.reject(new ContentStorePreconditionError(key));
      }
      version += 1;
      objects.set(key, { bytes, etag: `"${version}"` });
      return Promise.resolve();
    },
    delete(key) {
      objects.delete(key);
      return Promise.resolve();
    },
  };
  return { transport, objects };
}

const CORPUS = {
  'src/content/docs/_generated/a.md': '# A\n',
  'src/assets/generated/a/image-001.png': 'png',
  'src/generated/sidebar.ts': 'export const generatedSidebar = [];\n',
  'data/sync-manifest.json': '{"documents":{}}\n',
  'data/docs-index.json': '{}\n',
  'data/latest-sync-report.json': '{}\n',
  'data/title-report.json': '{}\n',
};
const versions = { platformVersion: '0.31.0', codeVersion: 'image-1' };
const at = (time: string) => ({ ...versions, now: () => new Date(time) });

describe('the content archive', () => {
  it('holds every generated file and nothing else', async () => {
    const root = await project({
      ...CORPUS,
      'src/pages/index.astro': 'not generated',
      '.env': 'SECRET=1',
    });

    const files = unpackContent(await packContent(root));

    expect([...files.keys()].sort()).toEqual(Object.keys(CORPUS).sort());
    expect(
      new TextDecoder().decode(files.get('src/content/docs/_generated/a.md')),
    ).toBe('# A\n');
  });

  it('is the same bytes for the same files', async () => {
    expect(await packContent(await project(CORPUS))).toEqual(
      await packContent(await project(CORPUS)),
    );
  });

  it('refuses an archive that names a path the sync may not write', () => {
    const archive = zstdCompressSync(
      packTar([{ path: 'src/pages/index.astro', bytes: new Uint8Array([1]) }]),
    );

    expect(() => unpackContent(archive)).toThrow(UnsafeTarError);
  });
});

describe('writing and pulling the content', () => {
  it('writes an archive and a pointer that names it, and pulls them back', async () => {
    const { transport, objects } = memoryStore();
    const written = await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );

    const pointer = JSON.parse(
      new TextDecoder().decode(objects.get('current.json')?.bytes),
    );
    expect(pointer).toEqual({
      schemaVersion: 1,
      archive: written.archive,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      platformVersion: '0.31.0',
      codeVersion: 'image-1',
      time: '2026-12-02T10:00:00.000Z',
    });
    expect(written.archive).toMatch(/^archives\/[\w.-]+\.tar\.zst$/u);

    const target = await project({
      'src/content/docs/_generated/old.md': 'gone',
    });
    const pulled = await pullContent(target, transport);

    expect(pulled).toEqual({
      pulled: true,
      pointer,
      files: Object.keys(CORPUS).length,
    });
    for (const [path, text] of Object.entries(CORPUS)) {
      expect(await readFile(resolve(target, path), 'utf8')).toBe(text);
    }
    await expect(
      readFile(resolve(target, 'src/content/docs/_generated/old.md')),
    ).rejects.toThrow();
  });

  it('keeps the previous archive and deletes the one before it', async () => {
    const { transport, objects } = memoryStore();
    const first = await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );
    const second = await writeContent(
      await project({ ...CORPUS, 'src/content/docs/_generated/b.md': '# B\n' }),
      transport,
      at('2026-12-02T11:00:00.000Z'),
    );
    const third = await writeContent(
      await project({ ...CORPUS, 'src/content/docs/_generated/c.md': '# C\n' }),
      transport,
      at('2026-12-02T12:00:00.000Z'),
    );

    expect(second.previous).toBe(first.archive);
    expect(third.previous).toBe(second.archive);
    expect([...objects.keys()].sort()).toEqual(
      ['current.json', second.archive, third.archive].sort(),
    );
  });

  it('writes nothing when the content is what the pointer already names', async () => {
    const { transport, objects } = memoryStore();
    const first = await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );
    const before = objects.get('current.json');

    const again = await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T11:00:00.000Z'),
    );

    expect(again).toEqual({ ...first, changed: false });
    expect(objects.get('current.json')).toBe(before);
  });

  it('moves the pointer only from the state the write started from', async () => {
    const { transport, objects } = memoryStore();
    await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );
    const racing: ContentStoreTransport = {
      ...transport,
      async put(key, bytes, conditions) {
        if (key === 'current.json') {
          // Another publish moves the pointer first.
          const current = objects.get('current.json');
          if (current) {
            objects.set('current.json', { ...current, etag: '"other"' });
          }
        }
        return transport.put(key, bytes, conditions);
      },
    };

    await expect(
      writeContent(
        await project({ ...CORPUS, 'data/sync-manifest.json': '{"x":1}\n' }),
        racing,
        at('2026-12-02T11:00:00.000Z'),
      ),
    ).rejects.toBeInstanceOf(ContentStorePreconditionError);
    // The archive it uploaded is removed: nothing would ever name it.
    expect(
      [...objects.keys()].filter((key) => key.startsWith('archives/')),
    ).toHaveLength(1);
  });

  it('refuses to store a tree a pull could not restore', async () => {
    const { transport, objects } = memoryStore();
    const incomplete: Record<string, string> = { ...CORPUS };
    delete incomplete['data/title-report.json'];

    await expect(
      writeContent(
        await project(incomplete),
        transport,
        at('2026-12-02T10:00:00.000Z'),
      ),
    ).rejects.toThrow(/data\/title-report\.json/u);
    expect(objects.size).toBe(0);
  });

  it('leaves the working tree as it is when the bucket holds nothing yet', async () => {
    const root = await project(CORPUS);

    expect(await pullContent(root, memoryStore().transport)).toEqual({
      pulled: false,
    });
    expect(
      await readFile(resolve(root, 'src/content/docs/_generated/a.md'), 'utf8'),
    ).toBe('# A\n');
  });

  it('refuses an archive whose bytes are not the ones the pointer names', async () => {
    const { transport, objects } = memoryStore();
    const written = await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );
    const tampered = zstdCompressSync(
      packTar([
        {
          path: 'data/sync-manifest.json',
          bytes: new TextEncoder().encode('{}'),
        },
      ]),
    );
    objects.set(written.archive, { bytes: tampered, etag: '"t"' });
    const root = await project(CORPUS);

    await expect(pullContent(root, transport)).rejects.toThrow(
      /does not match/u,
    );
    expect(
      await readFile(resolve(root, 'data/sync-manifest.json'), 'utf8'),
    ).toBe(CORPUS['data/sync-manifest.json']);
  });

  it('refuses a pointer that names a key outside the archives', async () => {
    const { transport } = memoryStore();
    const pointer = {
      schemaVersion: 1,
      archive: 'current.json',
      sha256: createHash('sha256').update('x').digest('hex'),
      platformVersion: '0.31.0',
      codeVersion: 'image-1',
      time: '2026-12-02T10:00:00.000Z',
    };
    await transport.put(
      'current.json',
      new TextEncoder().encode(JSON.stringify(pointer)),
    );

    await expect(pullContent(await project(), transport)).rejects.toThrow();
  });

  it('leaves the working tree as it was when validation refuses the pulled files', async () => {
    const { transport } = memoryStore();
    await writeContent(
      await project(CORPUS),
      transport,
      at('2026-12-02T10:00:00.000Z'),
    );
    const root = await project({
      'src/content/docs/_generated/kept.md': 'kept',
    });

    await expect(
      pullContent(root, transport, {
        validate: () => Promise.reject(new Error('invalid')),
      }),
    ).rejects.toThrow('invalid');
    expect(
      await readFile(
        resolve(root, 'src/content/docs/_generated/kept.md'),
        'utf8',
      ),
    ).toBe('kept');
  });
});
