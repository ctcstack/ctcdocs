/**
 * Pieces the manifest's and the map's schemas share. Web-standard only.
 */
import { z } from 'zod';

import { isStoreKey } from './layout.js';

/** A class's name: 16 hexadecimal characters of a digest (`classId`). */
export const CLASS_ID = /^[0-9a-f]{16}$/u;
/** A document's short ID, as allocated (ADR-022) and as a store key holds it. */
export const PUBLISHED_SHORT_ID = /^[0-9a-f]{6,32}$/u;
/** A Drive file or folder ID. */
export const DRIVE_ID = /^[\w-]{1,128}$/u;
/**
 * An address: slug segments of letters and digits joined by hyphens, where
 * two hyphens set off the suffix a colliding name is given (ADR-022).
 */
export const ADDRESS =
  /^[\p{Letter}\p{Number}]+(?:--?[\p{Letter}\p{Number}]+)*(?:\/[\p{Letter}\p{Number}]+(?:--?[\p{Letter}\p{Number}]+)*)*$/u;
/** A group address, lowercased, as the configuration holds it. */
export const GROUP = /^[a-z0-9._%+-]+@[a-z0-9.-]+$/u;

/**
 * A record keyed by `pattern`. Zod leaves a `__proto__` key out of what it
 * returns, so a parsed record never reaches a prototype; lookups still use
 * `Object.hasOwn`.
 */
export function keyedBy<T extends z.ZodType>(pattern: RegExp, value: T) {
  return z.record(z.string().regex(pattern), value);
}

/** A list of unique strings in order, so equal content has equal bytes. */
export function sortedList(item: z.ZodString) {
  return z
    .array(item)
    .refine(
      (values) =>
        values.every(
          (value, index) =>
            index === 0 || (values[index - 1] as string) < value,
        ),
      { message: 'must be sorted and unique' },
    );
}

/** A key of the store layout under `prefix`. */
export function storeKey(prefix: 'files/' | 'html/' | 'text/' | 'facts/') {
  return z.string().refine((key) => key.startsWith(prefix) && isStoreKey(key), {
    message: `must be a ${prefix} key of the store layout`,
  });
}

/**
 * A class: the rules its readers come from, and a waiting move's groups; or,
 * with access from Drive, the one document Drive decides it for (ADR-059).
 */
export const classSchema = z
  .object({
    rules: sortedList(z.string().regex(DRIVE_ID)),
    held: sortedList(z.string().regex(GROUP)).optional(),
    document: z.string().regex(PUBLISHED_SHORT_ID).optional(),
  })
  .strict()
  .refine(
    (storeClass) =>
      storeClass.document === undefined ||
      (storeClass.rules.length === 0 && storeClass.held === undefined),
    { message: 'A class Drive decides names no rule and holds no group.' },
  );

/** The first field of each issue, never a value, which can be a title. */
export function issueFields(error: z.ZodError): string {
  const fields = [
    ...new Set(error.issues.map((issue) => String(issue.path[0] ?? 'root'))),
  ].sort();
  return fields.join(', ');
}
