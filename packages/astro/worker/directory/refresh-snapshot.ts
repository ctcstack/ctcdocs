/**
 * One refresh of the directory snapshot (ADR-040): read the groups the access
 * map names and the active users, and write one snapshot to the KV namespace
 * the site's Worker reads, or leave the last one in place and say why. It
 * logs counts and durations, never an address, an ID or a membership.
 *
 * A Git project's directory Worker runs it on its cron; a store project's
 * publisher runs it on the probe's (ADR-053). Either holds the key, and
 * neither answers readers.
 */
import type { AccessMapFile } from '../access-map.js';
import {
  isSnapshot,
  SNAPSHOT_KEY,
  type DirectorySnapshot,
} from '../snapshot.js';
import {
  accessToken,
  DirectoryError,
  namedGroups,
  parsePins,
  parseServiceAccountKey,
  plausible,
  readDirectory,
  snapshotOf,
} from './refresh.js';

/** The part of the state namespace (`KB_STATE`) a refresh reads and writes. */
export interface SnapshotNamespace {
  get(key: string, type: 'json'): Promise<unknown>;
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Where the Google ID first seen for each named group is kept. */
const PINS_KEY = 'directory-pins';
/**
 * Set by an operator to accept the next reading whatever it lost — a large
 * departure the plausibility check would otherwise refuse. Cleared once used.
 */
const ACCEPT_NEXT_KEY = 'directory-accept-next';

export async function refreshSnapshot({
  state,
  key,
  map,
  now,
}: {
  readonly state: SnapshotNamespace;
  /** The service account key that reads the directory. */
  readonly key: string | undefined;
  readonly map: AccessMapFile;
  readonly now: number;
}): Promise<void> {
  const started = Date.now();
  try {
    const previousValue = await state.get(SNAPSHOT_KEY, 'json');
    const previous: DirectorySnapshot | undefined = isSnapshot(previousValue)
      ? previousValue
      : undefined;
    const pins = parsePins(await state.get(PINS_KEY, 'json'));
    const acceptNext = (await state.get(ACCEPT_NEXT_KEY)) !== null;
    const token = await accessToken(
      parseServiceAccountKey(key),
      (input, init) => fetch(input, init),
      now,
    );
    const groups = namedGroups(map);
    const { read, pins: nextPins } = await readDirectory({
      fetch: (input, init) => fetch(input, init),
      token,
      groups,
      domains: map.site.workspaceDomains,
      pins,
    });
    const problem = plausible(read, acceptNext ? undefined : previous);
    if (problem) {
      console.error(
        JSON.stringify({ event: 'directory-refresh-refused', problem }),
      );
      return;
    }
    await state.put(PINS_KEY, JSON.stringify(nextPins));
    await state.put(SNAPSHOT_KEY, JSON.stringify(snapshotOf(read, now)));
    if (acceptNext) {
      await state.delete(ACCEPT_NEXT_KEY);
    }
    console.log(
      JSON.stringify({
        event: 'directory-refreshed',
        users: Object.keys(read.users).length,
        groups: groups.length,
        // Groups by their place in the sorted list, never by address.
        closed: groups.flatMap((address, index) => {
          const reason = read.groups[address]?.admitsNoOne;
          return reason ? [{ group: index, reason }] : [];
        }),
        ...(acceptNext ? { accepted: true } : {}),
        milliseconds: Date.now() - started,
      }),
    );
  } catch (error: unknown) {
    console.error(
      JSON.stringify({
        event: 'directory-refresh-failed',
        stage: error instanceof DirectoryError ? error.stage : 'unknown',
        ...(error instanceof DirectoryError && error.status !== undefined
          ? { status: error.status }
          : {}),
      }),
    );
    // Its messages name a stage and a status, never an address.
    throw new Error('The directory refresh failed; see the event above.', {
      cause: error,
    });
  }
}
