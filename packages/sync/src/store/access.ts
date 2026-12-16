/**
 * Classes named by rules, and the readers a deployed configuration gives
 * them (ADR-053, ADR-039).
 *
 * A class names the access rules its readers come from, by the folders they
 * sit on, and, while a move waits for a rule, the groups the document had,
 * which only narrow it. It names no reader of its own: the site Worker turns
 * rules into groups from the configuration it was deployed with, so a change
 * to a rule's groups takes effect when the site deploys.
 *
 * Two guards keep a map from inventing readers:
 *
 * - a group the configuration does not name admits no one;
 * - a document whose class does not name exactly the rules the configuration
 *   places on its folder chain, as the map's folder tree draws it, is read by
 *   admins only. A rule added, removed or moved at a deploy narrows at once,
 *   and the next publish settles the class.
 *
 * With access from Drive (ADR-059) a class is one document's, and its one
 * reader is that document's Drive reader: a name no group address can take,
 * which the site Worker gives a reader for each document Drive lets them
 * read. Rules and held groups play no part.
 *
 * Web-standard only: the site Worker and the publisher both run it.
 */
import { canonicalJson, sha256Hex } from './canonical.js';

/** Every signed-in member of the organization. */
export const EVERY_MEMBER = '*';

/** `"*"`, or sorted group addresses; empty means admins only. */
export type Readers = typeof EVERY_MEMBER | readonly string[];

/**
 * The part of the project's `access` section this reads, as
 * `@ctcstack/ctcdocs-core` parses it: groups lowercased and sorted, and
 * `["*"]` alone for every member.
 */
export interface AccessRules {
  /** `"drive"` when Drive decides who reads each document (ADR-059). */
  readonly source?: 'drive';
  readonly admins: readonly string[];
  readonly rules: readonly {
    readonly folder: string;
    readonly readers: readonly string[];
  }[];
}

/** The rules a class's readers come from, and a waiting move's groups. */
export interface StoreClass {
  /** The folders of the rules on the documents' chain, sorted. */
  readonly rules: readonly string[];
  /** While a move waits: the groups the documents had, sorted. */
  readonly held?: readonly string[];
  /** With access from Drive: the short ID of its one document (ADR-059). */
  readonly document?: string;
}

/** What starts the reader name of a document Drive decides (ADR-059). */
const DRIVE_READER_PREFIX = 'drive:';

/**
 * The reader name a document's class admits with access from Drive: the
 * site Worker gives it to a reader Drive lets read the document. It has no
 * `@`, so no group address is ever equal to one.
 */
export function driveReader(shortId: string): string {
  return `${DRIVE_READER_PREFIX}${shortId}`;
}

/** A folder as the map's tree draws it. */
export interface TreeFolder {
  /** Its parent's Drive ID; the corpus root's children name the root. */
  readonly parent: string;
}

/** The folder tree a class is checked against. */
export interface FolderTree {
  /** The Drive folder the sync reads, which is in no `folders` entry. */
  readonly root: string;
  readonly folders: Readonly<Record<string, TreeFolder>>;
}

const CLASS_ID_LENGTH = 16;
const CLASS_DOMAIN = 'ctcdocs-store-class/v1';

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

/** A class with its lists sorted and unique, as it is named and stored. */
export function normalClass(storeClass: StoreClass): StoreClass {
  return {
    rules: sortedUnique(storeClass.rules),
    ...(storeClass.held === undefined
      ? {}
      : { held: sortedUnique(storeClass.held) }),
    ...(storeClass.document === undefined
      ? {}
      : { document: storeClass.document }),
  };
}

/**
 * A class's name: the start of a digest of its rules and held groups, so
 * equal classes have equal names in every run and every deployment.
 */
export async function classId(storeClass: StoreClass): Promise<string> {
  const normal = normalClass(storeClass);
  const digest = await sha256Hex(
    canonicalJson({ domain: CLASS_DOMAIN, ...normal }),
  );
  return digest.slice(0, CLASS_ID_LENGTH);
}

/**
 * The folders of the rules on a folder's chain, from the folder up to the
 * root, sorted; `undefined` for a chain that loops or names a folder the tree
 * does not have, which decides nothing and so admits admins only.
 */
export function rulesOnChain(
  folder: string,
  tree: FolderTree,
  ruled: ReadonlySet<string>,
): string[] | undefined {
  const found: string[] = [];
  const seen = new Set<string>();
  let current = folder;
  for (;;) {
    if (seen.has(current)) {
      return undefined;
    }
    seen.add(current);
    if (ruled.has(current)) {
      found.push(current);
    }
    if (current === tree.root) {
      return found.sort();
    }
    const entry = Object.hasOwn(tree.folders, current)
      ? tree.folders[current]
      : undefined;
    if (entry === undefined) {
      return undefined;
    }
    current = entry.parent;
  }
}

/** The groups both sets admit; `"*"` admits every group. */
export function intersectReaders(left: Readers, right: Readers): Readers {
  if (left === EVERY_MEMBER) {
    return right;
  }
  if (right === EVERY_MEMBER) {
    return left;
  }
  const keep = new Set(right);
  return left.filter((group) => keep.has(group));
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/** What a deployed configuration makes of a map's classes and folders. */
export interface DeployedAccess {
  /**
   * The readers of a document in `folder` filed under `storeClass`. A
   * document without a class, or whose class does not match its place, is
   * read by admins only.
   */
  readers(folder: string, storeClass: StoreClass | undefined): Readers;
}

/**
 * The readers the deployed configuration gives each class in each place.
 * Without an `access` section, every document is read by every member, as
 * before access rules existed (ADR-039). Results are kept per folder, so
 * resolving every document of a map walks each chain once.
 */
export function deployedAccess(
  tree: FolderTree,
  access: AccessRules | undefined,
): DeployedAccess {
  if (access === undefined) {
    return { readers: () => EVERY_MEMBER };
  }
  if (access.source === 'drive') {
    // A class of another kind decides nothing, so admits admins only.
    return {
      readers: (_folder, storeClass) =>
        storeClass?.document === undefined ||
        storeClass.rules.length > 0 ||
        storeClass.held !== undefined
          ? []
          : [driveReader(storeClass.document)],
    };
  }
  const rules = new Map<string, Readers>(
    access.rules.map((rule) => [
      rule.folder,
      rule.readers.includes(EVERY_MEMBER)
        ? EVERY_MEMBER
        : sortedUnique(rule.readers),
    ]),
  );
  const named = new Set<string>(access.admins);
  for (const readers of rules.values()) {
    if (readers !== EVERY_MEMBER) {
      for (const group of readers) {
        named.add(group);
      }
    }
  }
  const ruled = new Set(rules.keys());
  const chains = new Map<string, string[] | undefined>();
  const chainOf = (folder: string): string[] | undefined => {
    if (!chains.has(folder)) {
      chains.set(folder, rulesOnChain(folder, tree, ruled));
    }
    return chains.get(folder);
  };

  return {
    readers(folder, storeClass) {
      const chain = chainOf(folder);
      if (
        chain === undefined ||
        chain.length === 0 ||
        storeClass === undefined ||
        !sameList(chain, sortedUnique(storeClass.rules))
      ) {
        return [];
      }
      let readers: Readers = EVERY_MEMBER;
      for (const rule of chain) {
        readers = intersectReaders(readers, rules.get(rule) ?? []);
      }
      if (storeClass.held !== undefined) {
        readers = intersectReaders(
          readers,
          sortedUnique(storeClass.held).filter((group) => named.has(group)),
        );
      }
      return readers;
    },
  };
}
