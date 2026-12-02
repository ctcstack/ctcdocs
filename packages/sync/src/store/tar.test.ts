import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { packTar, readTar, TAR_SAFETY_LIMITS, UnsafeTarError } from './tar.js';

const encoder = new TextEncoder();
const file = (path: string, text: string) => ({
  path,
  bytes: encoder.encode(text),
});

/** A ustar header block for `path`, with the fields a test chooses. */
function header(
  path: string,
  size: number,
  options: { type?: string; checksum?: number; prefix?: string } = {},
): Uint8Array {
  const block = new Uint8Array(512);
  const put = (offset: number, length: number, value: string) => {
    block.set(encoder.encode(value).subarray(0, length), offset);
  };
  put(0, 100, path);
  put(100, 8, '0000644\0');
  put(108, 8, '0000000\0');
  put(116, 8, '0000000\0');
  put(124, 12, `${size.toString(8).padStart(11, '0')}\0`);
  put(136, 12, '00000000000\0');
  put(148, 8, '        ');
  put(156, 1, options.type ?? '0');
  put(257, 6, 'ustar\0');
  put(263, 2, '00');
  put(345, 155, options.prefix ?? '');
  const sum = block.reduce((total, byte) => total + byte, 0);
  put(148, 8, `${(options.checksum ?? sum).toString(8).padStart(6, '0')}\0 `);
  return block;
}

function archiveOf(...blocks: Uint8Array[]): Uint8Array {
  const all = [...blocks, new Uint8Array(1024)];
  const bytes = new Uint8Array(all.reduce((total, b) => total + b.length, 0));
  let offset = 0;
  for (const block of all) {
    bytes.set(block, offset);
    offset += block.length;
  }
  return bytes;
}

function padded(text: string): Uint8Array {
  const bytes = encoder.encode(text);
  const block = new Uint8Array(Math.ceil(bytes.length / 512) * 512);
  block.set(bytes);
  return block;
}

describe('packTar', () => {
  it('reads back what it wrote, in path order', () => {
    const entries = [
      file('data/sync-manifest.json', '{}\n'),
      file('src/content/docs/_generated/a.md', '# A\n'),
      file('public/_assets/generated/a/image-001.png', 'png'),
    ];

    expect(readTar(packTar(entries))).toEqual(
      [...entries].sort((left, right) => (left.path < right.path ? -1 : 1)),
    );
  });

  it('writes the same bytes for the same files in any order', () => {
    const a = file('data/a.json', 'a');
    const b = file('data/b.json', 'b');

    expect(packTar([b, a])).toEqual(packTar([a, b]));
  });

  it('keeps a path longer than a header name through the ustar prefix', () => {
    const path = `src/content/docs/_generated/${'folder/'.repeat(20)}page.md`;

    expect(readTar(packTar([file(path, 'x')]))).toEqual([file(path, 'x')]);
  });

  it('round-trips any set of safe files', () => {
    const segment = fc.stringMatching(/^[a-z0-9][a-z0-9._-]{0,20}$/u);
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.tuple(
            fc.array(segment, { minLength: 1, maxLength: 6 }),
            fc.uint8Array({ maxLength: 2000 }),
          ),
          { selector: ([segments]) => segments.join('/'), maxLength: 20 },
        ),
        (files) => {
          const entries = files
            .map(([segments, bytes]) => ({ path: segments.join('/'), bytes }))
            .filter(
              (entry, index, all) =>
                // A path that is a directory of another cannot be a file too.
                !all.some(
                  (other, otherIndex) =>
                    otherIndex !== index &&
                    other.path.startsWith(`${entry.path}/`),
                ),
            );
          expect(readTar(packTar(entries))).toEqual(
            [...entries].sort((left, right) =>
              left.path < right.path ? -1 : 1,
            ),
          );
        },
      ),
    );
  });

  it('refuses an unsafe path or the same path twice', () => {
    expect(() => packTar([file('../outside', 'x')])).toThrow(UnsafeTarError);
    expect(() => packTar([file('/absolute', 'x')])).toThrow(UnsafeTarError);
    expect(() =>
      packTar([file('data/a.json', 'x'), file('data/a.json', 'y')]),
    ).toThrow(UnsafeTarError);
  });
});

describe('readTar', () => {
  it('reads a regular file another tool wrote', () => {
    expect(readTar(archiveOf(header('data/a.json', 2), padded('{}')))).toEqual([
      file('data/a.json', '{}'),
    ]);
  });

  it.each<[string, ...Uint8Array[]]>([
    ['a path that climbs out', header('../escape', 1), padded('x')],
    ['an absolute path', header('/etc/passwd', 1), padded('x')],
    ['a backslash path', header('data\\a.json', 1), padded('x')],
    ['a symbolic link', header('data/link', 0, { type: '2' })],
    ['a hard link', header('data/link', 0, { type: '1' })],
    ['a directory', header('data/', 0, { type: '5' })],
    ['a PAX header', header('PaxHeader', 0, { type: 'x' })],
    ['a bad checksum', header('data/a.json', 1, { checksum: 1 }), padded('x')],
    ['a body cut short', header('data/a.json', 1000), padded('x')],
  ])('refuses %s', (_name, ...blocks) => {
    expect(() => readTar(archiveOf(...blocks))).toThrow(UnsafeTarError);
  });

  it('refuses the same path twice', () => {
    expect(() =>
      readTar(
        archiveOf(
          header('data/a.json', 1),
          padded('x'),
          header('data/a.json', 1),
          padded('y'),
        ),
      ),
    ).toThrow(UnsafeTarError);
  });

  it('refuses more files or bytes than its limits', () => {
    const bytes = packTar([
      file('data/a.json', 'aa'),
      file('data/b.json', 'bb'),
    ]);

    expect(() =>
      readTar(bytes, { ...TAR_SAFETY_LIMITS, maxEntries: 1 }),
    ).toThrow(UnsafeTarError);
    expect(() =>
      readTar(bytes, { ...TAR_SAFETY_LIMITS, maxTotalBytes: 3 }),
    ).toThrow(UnsafeTarError);
    expect(() =>
      readTar(bytes, { ...TAR_SAFETY_LIMITS, maxEntryBytes: 1 }),
    ).toThrow(UnsafeTarError);
  });

  it('refuses an archive without its end', () => {
    const bytes = packTar([file('data/a.json', 'x')]);

    expect(() => readTar(bytes.subarray(0, 1024))).toThrow(UnsafeTarError);
  });

  it('never accepts a path outside the archive, whatever the bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 4096 }), (bytes) => {
        try {
          for (const entry of readTar(bytes)) {
            expect(entry.path.split('/')).not.toContain('..');
            expect(entry.path.startsWith('/')).toBe(false);
          }
        } catch (error) {
          expect(error).toBeInstanceOf(UnsafeTarError);
        }
      }),
    );
  });
});
