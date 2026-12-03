/**
 * Bytes that depend only on content: JSON with its keys in order, and the
 * SHA-256 names objects are stored under (ADR-053). Web-standard only.
 */

/** A JSON value whose object keys are written in code-point order. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(ordered);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, ordered((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * `value` as JSON with sorted keys and a final newline, so equal values give
 * equal bytes whatever order their keys were set in.
 */
export function canonicalJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(ordered(value))}\n`);
}

/** The lowercase hexadecimal SHA-256 of `bytes`. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
