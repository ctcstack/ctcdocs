/**
 * The tar format of the content store's archive (ADR-053).
 *
 * Written here rather than taken from a package: the archive holds only
 * regular files under paths the sync may write, so a writer needs a few
 * fields, and a reader that refuses everything else is shorter than one
 * that handles links, devices and extensions and must then be trusted not
 * to follow them. It is the plain POSIX ustar layout, so `tar` reads it too.
 *
 * The writer is deterministic: paths in order, and no time, owner or mode
 * that differs between machines, so the same files always make the same
 * bytes. The reader defends as `safe-zip` does: no path outside the archive,
 * no entry but a regular file, no path twice, and limits on files and bytes.
 */
import { posix, win32 } from 'node:path';

export interface TarSafetyLimits {
  readonly maxEntries: number;
  readonly maxEntryBytes: number;
  readonly maxTotalBytes: number;
}

export const TAR_SAFETY_LIMITS: TarSafetyLimits = Object.freeze({
  maxEntries: 100_000,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalBytes: 4 * 1024 * 1024 * 1024,
});

export interface TarEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export class UnsafeTarError extends Error {
  override readonly name = 'UnsafeTarError';
}

const BLOCK = 512;
const NAME_LENGTH = 100;
const PREFIX_LENGTH = 155;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** A relative path with forward slashes, inside the archive, or a refusal. */
function safePath(path: string): string {
  if (
    path.length === 0 ||
    path.includes('\0') ||
    path.includes('\\') ||
    path.includes('�') ||
    posix.isAbsolute(path) ||
    win32.isAbsolute(path) ||
    path.split('/').some((segment) => segment === '..' || segment === '')
  ) {
    throw new UnsafeTarError('The archive holds an unsafe path.');
  }
  const normalized = posix.normalize(path);
  if (normalized !== path || normalized === '.') {
    throw new UnsafeTarError('The archive holds a path that is not normal.');
  }
  return normalized;
}

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

/** The name and prefix fields of a ustar header, splitting a long path. */
function splitPath(path: string): { name: string; prefix: string } {
  const bytes = encoder.encode(path);
  if (bytes.length <= NAME_LENGTH) {
    return { name: path, prefix: '' };
  }
  for (
    let slash = path.indexOf('/');
    slash >= 0;
    slash = path.indexOf('/', slash + 1)
  ) {
    const prefix = path.slice(0, slash);
    const name = path.slice(slash + 1);
    if (
      encoder.encode(prefix).length <= PREFIX_LENGTH &&
      encoder.encode(name).length <= NAME_LENGTH
    ) {
      return { name, prefix };
    }
  }
  throw new UnsafeTarError('A path is too long for the archive.');
}

function writeHeader(path: string, size: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const put = (offset: number, value: string) => {
    block.set(encoder.encode(value), offset);
  };
  const { name, prefix } = splitPath(path);
  put(0, name);
  put(100, octal(0o644, 8));
  put(108, octal(0, 8));
  put(116, octal(0, 8));
  put(124, octal(size, 12));
  put(136, octal(0, 12));
  put(148, '        ');
  put(156, '0');
  put(257, 'ustar\0');
  put(263, '00');
  put(345, prefix);
  const sum = block.reduce((total, byte) => total + byte, 0);
  put(148, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

/** The archive of `entries`, in path order, with two zero blocks at its end. */
export function packTar(entries: readonly TarEntry[]): Uint8Array {
  const sorted = [...entries].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const blocks: Uint8Array[] = [];
  let length = 2 * BLOCK;
  for (const [index, entry] of sorted.entries()) {
    const path = safePath(entry.path);
    if (index > 0 && sorted[index - 1]?.path === path) {
      throw new UnsafeTarError('The archive would hold one path twice.');
    }
    blocks.push(writeHeader(path, entry.bytes.length), entry.bytes);
    length += BLOCK + Math.ceil(entry.bytes.length / BLOCK) * BLOCK;
  }
  const archive = new Uint8Array(length);
  let offset = 0;
  for (const block of blocks) {
    archive.set(block, offset);
    offset += Math.ceil(block.length / BLOCK) * BLOCK;
  }
  return archive;
}

function field(block: Uint8Array, offset: number, length: number): string {
  const bytes = block.subarray(offset, offset + length);
  const end = bytes.indexOf(0);
  try {
    return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
  } catch {
    throw new UnsafeTarError('The archive holds a header that is not UTF-8.');
  }
}

function readOctal(block: Uint8Array, offset: number, length: number): number {
  const text = field(block, offset, length).trim();
  if (!/^[0-7]{1,11}$/u.test(text)) {
    throw new UnsafeTarError('The archive holds a malformed number.');
  }
  return Number.parseInt(text, 8);
}

function checksumOf(block: Uint8Array): number {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
  }
  return sum;
}

const isZeroBlock = (block: Uint8Array) => block.every((byte) => byte === 0);

/** The regular files of a ustar archive, refusing anything else. */
export function readTar(
  bytes: Uint8Array,
  limits: TarSafetyLimits = TAR_SAFETY_LIMITS,
): TarEntry[] {
  const entries: TarEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let offset = 0;
  for (;;) {
    if (offset + BLOCK > bytes.length) {
      throw new UnsafeTarError('The archive ends before its end blocks.');
    }
    const block = bytes.subarray(offset, offset + BLOCK);
    if (isZeroBlock(block)) {
      const next = bytes.subarray(offset + BLOCK, offset + 2 * BLOCK);
      if (next.length !== BLOCK || !isZeroBlock(next)) {
        throw new UnsafeTarError('The archive ends without two zero blocks.');
      }
      return entries;
    }
    if (field(block, 257, 6) !== 'ustar') {
      throw new UnsafeTarError('The archive holds a header that is not ustar.');
    }
    if (readOctal(block, 148, 8) !== checksumOf(block)) {
      throw new UnsafeTarError(
        'The archive holds a header with a bad checksum.',
      );
    }
    const type = field(block, 156, 1);
    if (type !== '0' && type !== '') {
      throw new UnsafeTarError(
        'The archive holds an entry that is not a file.',
      );
    }
    const prefix = field(block, 345, PREFIX_LENGTH);
    const name = field(block, 0, NAME_LENGTH);
    const path = safePath(prefix ? `${prefix}/${name}` : name);
    if (seen.has(path)) {
      throw new UnsafeTarError('The archive holds one path twice.');
    }
    seen.add(path);
    const size = readOctal(block, 124, 12);
    total += size;
    if (
      entries.length + 1 > limits.maxEntries ||
      size > limits.maxEntryBytes ||
      total > limits.maxTotalBytes
    ) {
      throw new UnsafeTarError('The archive is larger than allowed.');
    }
    const start = offset + BLOCK;
    if (start + size > bytes.length) {
      throw new UnsafeTarError('The archive ends inside a file.');
    }
    entries.push({ path, bytes: bytes.slice(start, start + size) });
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
  }
}
