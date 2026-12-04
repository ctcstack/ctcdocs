/**
 * The readers the store suite signs in as, the directory snapshot that
 * places them in the fixture's groups, and the session secret the suite's
 * site Worker is given. All of it is made up for the run: the secret opens
 * this local Worker and nothing else.
 */

/** The origin the fixture's production environment declares. */
export const ORIGIN = 'https://docs.example.com';

/** The local site Worker's session secret; no deployment has it. */
export const SESSION_SECRET =
  'store-suite-session-secret-for-the-local-worker-only';

export interface Reader {
  readonly sub: string;
  /** The groups the snapshot places the reader in. */
  readonly groups: readonly string[];
}

export const READERS = {
  member: { sub: 'reader-member', groups: [] },
  engineer: { sub: 'reader-engineer', groups: ['engineering@example.com'] },
  designer: { sub: 'reader-designer', groups: ['designers@example.com'] },
  writer: { sub: 'reader-writer', groups: ['writers@example.com'] },
  admin: { sub: 'reader-admin', groups: ['docs-admins@example.com'] },
} as const satisfies Record<string, Reader>;

export type ReaderName = keyof typeof READERS;

/** The snapshot the gate reads: every reader a member, fresh at `now`. */
export function snapshot(now: number) {
  const readers = Object.values(READERS) as readonly Reader[];
  const groups: Record<string, { id: string; members: string[] }> = {};
  for (const reader of readers) {
    for (const group of reader.groups) {
      groups[group] ??= { id: `group-${group.split('@')[0]}`, members: [] };
      groups[group].members.push(reader.sub);
    }
  }
  return {
    schemaVersion: 1,
    takenAt: new Date(now).toISOString(),
    users: Object.fromEntries(readers.map(({ sub }) => [sub, true])),
    groups,
  };
}
