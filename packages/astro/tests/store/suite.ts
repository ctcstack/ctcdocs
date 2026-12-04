/** Where the store suite's server keeps its state, and where it listens. */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Wrangler's local state, in the store build's ignored copy. */
export const STATE_DIRECTORY = fileURLToPath(
  new URL('../../../../fixtures/.store-project/.store-suite/', import.meta.url),
);

/** The map the publish made current. */
export const MAP_FILE = join(STATE_DIRECTORY, 'map.json');

export const PORT = 4325;
