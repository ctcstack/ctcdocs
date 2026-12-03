import { inflateRawSync, inflateSync } from 'node:zlib';

/**
 * Inflates `input`, and refuses output longer than `limit` bytes.
 *
 * `maxOutputLength` cannot carry the limit itself. In `workerd`, Cloudflare's
 * runtime, `node:zlib` compares it with the buffer it has grown so far rather
 * than with the output, so output within the limit is refused at some sizes
 * ("Memory limit exceeded" for 70,000 bytes against a limit of 70,001, not
 * for 1,000,000 against 1,000,001). The library is held to twice the limit,
 * or to the limit and 64 KiB, which refused no size from one byte to 25 MB in
 * `workerd`, and the output is measured here. Node behaves the same either
 * way.
 */
export function inflateWithin(
  format: 'raw' | 'zlib',
  input: Uint8Array,
  limit: number,
): Uint8Array {
  const inflate = format === 'raw' ? inflateRawSync : inflateSync;
  const output = inflate(input, {
    maxOutputLength: Math.max(limit * 2, limit + 64 * 1024),
  });
  if (output.byteLength > limit) {
    throw new RangeError('Inflated data is longer than its limit.');
  }
  return output;
}
