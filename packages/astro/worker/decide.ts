/**
 * Whether a reader may have a file (ADR-039, ADR-040).
 *
 * A file is admitted when it is a platform file or in the members class, when
 * the reader is in an admin group, or when one of the reader's groups is among
 * its class's readers. An optimized image shown on several pages takes their
 * classes, and is admitted for any of them. A stale snapshot serves the members
 * class and platform files only, to everyone, admins included. A machine key
 * reads as the groups it was issued and never as an admin. When Drive decides
 * who reads each document (ADR-059), an admin reads the admins class and,
 * like anyone, what Drive lets them read.
 */
import {
  ADMINS_CLASS,
  MEMBERS_CLASS,
  PLATFORM_FILE,
  type AccessMapFile,
  type FileClass,
} from './access-map.js';

export type Reader =
  | {
      readonly kind: 'person';
      readonly sub: string;
      readonly groups: readonly string[];
    }
  | {
      readonly kind: 'machine';
      readonly name: string;
      readonly groups: readonly string[];
    };

export function isAdmin(map: AccessMapFile, reader: Reader): boolean {
  return (
    reader.kind === 'person' &&
    reader.groups.some((group) => map.admins.includes(group))
  );
}

/**
 * Each reader's groups as a set, made once: when Drive decides, a person may
 * hold a group for every document they can open (ADR-059).
 */
const groupSets = new WeakMap<readonly string[], ReadonlySet<string>>();
function groupSet(groups: readonly string[]): ReadonlySet<string> {
  let found = groupSets.get(groups);
  if (found === undefined) {
    found = new Set(groups);
    groupSets.set(groups, found);
  }
  return found;
}

function mayReadClass(
  map: AccessMapFile,
  reader: Reader,
  cls: string,
  stale: boolean,
): boolean {
  if (cls === PLATFORM_FILE || cls === MEMBERS_CLASS) {
    return true;
  }
  if (stale) {
    return false;
  }
  if (
    isAdmin(map, reader) &&
    (map.fromDrive !== true || cls === ADMINS_CLASS)
  ) {
    return true;
  }
  if (cls === ADMINS_CLASS) {
    return false;
  }
  const readers = map.classes[cls]?.readers;
  if (readers === undefined) {
    return false;
  }
  if (readers === '*') {
    return true;
  }
  const groups = groupSet(reader.groups);
  return readers.some((group) => groups.has(group));
}

export function mayRead(
  map: AccessMapFile,
  reader: Reader,
  fileClass: FileClass,
  stale: boolean,
): boolean {
  const classes = typeof fileClass === 'string' ? [fileClass] : fileClass;
  return classes.some((cls) => mayReadClass(map, reader, cls, stale));
}

/** The classes whose documents the reader may open. */
export function readableClasses(
  map: AccessMapFile,
  reader: Reader,
  stale: boolean,
): string[] {
  return Object.keys(map.classes)
    .filter((cls) => mayRead(map, reader, cls, stale))
    .sort();
}

/**
 * What a record of use names in place of classes when Drive decides who
 * reads (ADR-059). Each document is then a class, so naming the reader's
 * would list their Drive access itself.
 */
const DRIVE_READERS = 'drive';

/**
 * The classes a record of use names (ADR-051): those the reader may read,
 * never none, which the schema refuses. An admin reads every class, and is
 * named by the admins class alone; while the snapshot is stale an admin reads
 * what every member reads, and is named as one. The schema takes lowercase
 * letters and digits alone, so a store's class loses its hyphen.
 */
export function recordedClasses(
  map: AccessMapFile,
  reader: Reader,
  stale: boolean,
): string[] {
  if (map.fromDrive === true || map.site.driveAccess === true) {
    return [DRIVE_READERS];
  }
  return !stale && isAdmin(map, reader)
    ? [ADMINS_CLASS]
    : readableClasses(map, reader, stale).map((cls) => cls.replaceAll('-', ''));
}

/** The search bundles beyond the members bundle that a reader may open. */
export function readableBundles(
  map: AccessMapFile,
  reader: Reader,
  stale: boolean,
): string[] {
  return Object.entries(map.bundles)
    .filter(
      ([cls]) => cls !== MEMBERS_CLASS && mayReadClass(map, reader, cls, stale),
    )
    .map(([, bundle]) => bundle)
    .sort();
}

/** The groups that may read a class, for a refusal page to name. */
export function groupsFor(map: AccessMapFile, fileClass: FileClass): string[] {
  const classes = typeof fileClass === 'string' ? [fileClass] : fileClass;
  const groups = new Set<string>();
  for (const cls of classes) {
    const readers = map.classes[cls]?.readers;
    if (Array.isArray(readers)) {
      for (const group of readers) {
        groups.add(group);
      }
    }
  }
  return [...groups].sort();
}
