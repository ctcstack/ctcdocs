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
import { DRIVE_SETS, DRIVE_TOKENS, recordKey } from '../drive-tokens.js';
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
  /** KV's listing, used to forget departed readers' Drive tokens. */
  list?(options: { prefix: string; cursor?: string }): Promise<{
    keys: readonly { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

/**
 * Deletes one run makes at most, within KV's operations per invocation; the
 * rest go on the next runs.
 */
export const FORGET_PER_RUN = 500;

/**
 * Deletes the Drive token and set of every person the snapshot no longer
 * lists as active (ADR-059), at most `FORGET_PER_RUN` a run, and returns how
 * many it deleted. Records are kept under digests, so the active people's
 * keys are worked out and every other key under each prefix goes.
 */
export async function forgetDepartedTokens(
  state: SnapshotNamespace,
  users: Readonly<Record<string, boolean>>,
): Promise<number> {
  if (state.list === undefined) {
    return 0;
  }
  const active = Object.entries(users)
    .filter(([, isActive]) => isActive)
    .map(([sub]) => sub);
  let deleted = 0;
  for (const purpose of [DRIVE_TOKENS, DRIVE_SETS]) {
    const keep = new Set(
      await Promise.all(active.map((sub) => recordKey(purpose, sub))),
    );
    let cursor: string | undefined;
    while (deleted < FORGET_PER_RUN) {
      const page = await state.list({
        prefix: purpose.prefix,
        ...(cursor === undefined ? {} : { cursor }),
      });
      const departed = page.keys
        .map(({ name }) => name)
        .filter((name) => !keep.has(name))
        .slice(0, FORGET_PER_RUN - deleted);
      await Promise.all(departed.map((name) => state.delete(name)));
      deleted += departed.length;
      if (page.list_complete) {
        break;
      }
      cursor = page.cursor;
    }
  }
  return deleted;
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
    const written = snapshotOf(read, now);
    await state.put(SNAPSHOT_KEY, JSON.stringify(written));
    if (acceptNext) {
      await state.delete(ACCEPT_NEXT_KEY);
    }
    // Only after a reading the checks above accepted; a failure here is not
    // the refresh's, which has written its snapshot.
    let forgotten = 0;
    if (map.site.driveAccess === true) {
      try {
        forgotten = await forgetDepartedTokens(state, written.users);
      } catch {
        console.error(JSON.stringify({ event: 'drive-tokens-forget-failed' }));
      }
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
        ...(forgotten > 0 ? { driveTokensForgotten: forgotten } : {}),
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
