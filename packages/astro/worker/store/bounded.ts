/**
 * How many sets of classes a view keeps a drawing for. Under rules a
 * deployment has a handful; when Drive decides (ADR-059) each reader may
 * have a set of their own, so the oldest drawing is let go past the bound.
 */
const CLASS_SETS_KEPT = 100;

/** Keeps `value` under `key`, letting the oldest entry go past `limit`. */
export function keep<V>(
  entries: Map<string, V>,
  key: string,
  value: V,
  limit = CLASS_SETS_KEPT,
): void {
  entries.set(key, value);
  while (entries.size > limit) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    entries.delete(oldest);
  }
}

/** The entry under `key`, made the newest, so the most used stay kept. */
export function recall<V>(entries: Map<string, V>, key: string): V | undefined {
  const found = entries.get(key);
  if (found !== undefined) {
    entries.delete(key);
    entries.set(key, found);
  }
  return found;
}
