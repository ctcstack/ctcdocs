/**
 * The publish's check step (ADR-053): a manifest and the map derived from it
 * are checked before they count, apart from the code that assembled them.
 *
 * The readers each document gets are computed twice. Once as the site Worker
 * will, from the map's folder tree and classes through `deployedAccess`; once
 * here, from the manifest's own folders and readers history, walking each
 * chain without the map. A document whose two answers differ, or any map
 * that is not consistent with itself or with the manifest, is a problem, and
 * a publish with a problem writes nothing.
 *
 * A problem names a check and a short ID, class ID or Drive ID, never a title
 * or any other text from a document. Web-standard only.
 */
import {
  type AccessRules,
  classId,
  deployedAccess,
  driveReader,
  EVERY_MEMBER,
  intersectReaders,
  type Readers,
  rulesOnChain,
  type StoreClass,
} from './access.js';
import { hashOfContentKey, htmlKey } from './layout.js';
import { type PublishedManifest } from './manifest.js';
import { type StoreMap } from './map.js';

function sameList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameReaders(left: Readers, right: Readers): boolean {
  if (left === EVERY_MEMBER || right === EVERY_MEMBER) {
    return left === right;
  }
  return sameList(left, right);
}

function sameClass(left: StoreClass, right: StoreClass | undefined): boolean {
  return (
    right !== undefined &&
    sameList(left.rules, right.rules) &&
    sameList(left.held, right.held)
  );
}

/**
 * The readers the configuration gives each document, from the manifest
 * alone: the groups every rule on its chain names, narrowed by the groups it
 * had while a move waits, and only groups the configuration names. A chain
 * with no rule, or one that loops or leaves the corpus, is read by admins
 * only. Written apart from `deployedAccess`, and walking the manifest's
 * folders rather than the map's; each folder's chain is walked once.
 */
function manifestAccess(
  manifest: PublishedManifest,
  access: AccessRules,
): {
  /** The folders from `folder` up to the root; none if the chain is broken. */
  chain(folder: string): readonly string[] | undefined;
  /** What the rules on that chain give, before any waiting move narrows it. */
  chainReaders(folder: string): Readers;
  named: ReadonlySet<string>;
} {
  const rules = new Map<string, Readers>();
  for (const rule of access.rules) {
    rules.set(
      rule.folder,
      rule.readers.includes(EVERY_MEMBER)
        ? EVERY_MEMBER
        : [...new Set(rule.readers)].sort(),
    );
  }
  const named = new Set<string>(access.admins);
  for (const readers of rules.values()) {
    if (readers !== EVERY_MEMBER) {
      for (const group of readers) {
        named.add(group);
      }
    }
  }
  const chains = new Map<string, string[] | undefined>();
  const chain = (start: string): string[] | undefined => {
    if (chains.has(start)) {
      return chains.get(start);
    }
    const found: string[] = [];
    let folder = start;
    let result: string[] | undefined;
    for (;;) {
      if (found.includes(folder)) {
        break;
      }
      found.push(folder);
      if (folder === manifest.rootFolderId) {
        result = found;
        break;
      }
      const parent = Object.hasOwn(manifest.folders, folder)
        ? (manifest.folders[folder]?.googleParentId ?? undefined)
        : undefined;
      if (parent === undefined) {
        break;
      }
      folder = parent;
    }
    chains.set(start, result);
    return result;
  };
  const chainReaders = (folder: string): Readers => {
    const folders = chain(folder);
    if (folders === undefined) {
      return [];
    }
    let readers: Readers | undefined;
    for (const entry of folders) {
      const ruleReaders = rules.get(entry);
      if (ruleReaders !== undefined) {
        readers =
          readers === undefined
            ? ruleReaders
            : intersectReaders(readers, ruleReaders);
      }
    }
    return readers ?? [];
  };
  return { chain, chainReaders, named };
}

/** Whether every group `inner` admits, `outer` admits too. */
function within(inner: Readers, outer: Readers): boolean {
  if (outer === EVERY_MEMBER) {
    return true;
  }
  return (
    inner !== EVERY_MEMBER && inner.every((group) => outer.includes(group))
  );
}

/** Problems with the map on its own: names, places and addresses. */
async function mapProblems(map: StoreMap): Promise<string[]> {
  const problems: string[] = [];
  for (const [id, storeClass] of Object.entries(map.classes)) {
    if ((await classId(storeClass)) !== id) {
      problems.push(`class-name:${id}`);
    }
  }
  for (const id of Object.keys(map.folders)) {
    const visited = new Set<string>();
    let current: string | undefined = id;
    while (current !== undefined && current !== map.root) {
      if (visited.has(current)) {
        problems.push(`folder-loop:${id}`);
        break;
      }
      visited.add(current);
      current = Object.hasOwn(map.folders, current)
        ? map.folders[current]?.parent
        : undefined;
    }
    if (current === undefined) {
      problems.push(`folder-orphan:${id}`);
    }
  }
  if (Object.hasOwn(map.folders, map.root)) {
    problems.push(`folder-root:${map.root}`);
  }

  const addresses = new Map<string, string>();
  const claim = (address: string, owner: string) => {
    if (addresses.has(address)) {
      problems.push(`address-twice:${owner}`);
    } else {
      addresses.set(address, owner);
    }
  };
  for (const [id, folder] of Object.entries(map.folders)) {
    if (folder.address !== undefined) {
      claim(folder.address, id);
    }
  }
  for (const [shortId, document] of Object.entries(map.documents)) {
    claim(document.address, shortId);
    if (!Object.hasOwn(map.classes, document.class)) {
      problems.push(`document-class:${shortId}`);
    }
    if (
      document.folder !== map.root &&
      !Object.hasOwn(map.folders, document.folder)
    ) {
      problems.push(`document-folder:${shortId}`);
    }
    if (document.parts !== undefined) {
      const partsHash = hashOfContentKey(document.parts);
      if (
        partsHash === undefined ||
        document.parts !== htmlKey(shortId, partsHash)
      ) {
        problems.push(`document-parts:${shortId}`);
      }
    }
  }
  for (const [address, shortId] of Object.entries(map.redirects)) {
    if (!Object.hasOwn(map.documents, shortId)) {
      problems.push(`redirect-target:${shortId}`);
    }
    if (addresses.has(address)) {
      problems.push(`redirect-shadows:${shortId}`);
    }
  }
  return problems;
}

const LABELS = ['type', 'status', 'mark', 'owner'] as const;

/** Problems where the map does not say what the manifest says. */
function agreementProblems(
  manifest: PublishedManifest,
  map: StoreMap,
): string[] {
  const problems: string[] = [];
  if (map.root !== manifest.rootFolderId) {
    problems.push('root');
  }
  const byShortId = new Map<string, PublishedManifest['documents'][string]>();
  const shortIdOf = new Map<string, string>();
  for (const [fileId, document] of Object.entries(manifest.documents)) {
    byShortId.set(document.shortId, document);
    shortIdOf.set(fileId, document.shortId);
  }
  for (const shortId of Object.keys(map.documents)) {
    if (!byShortId.has(shortId)) {
      problems.push(`document-unknown:${shortId}`);
    }
  }
  for (const [shortId, document] of byShortId) {
    const entry = Object.hasOwn(map.documents, shortId)
      ? map.documents[shortId]
      : undefined;
    if (entry === undefined) {
      problems.push(`document-missing:${shortId}`);
      continue;
    }
    if (
      entry.address !== document.address ||
      entry.title !== document.title ||
      entry.description !== document.description ||
      entry.modified !== document.googleModifiedTime ||
      entry.format !== document.format ||
      entry.folder !== document.googleParentId ||
      entry.order !== document.order ||
      entry.md !== document.objects.md ||
      entry.parts !== document.objects.parts ||
      LABELS.some(
        (label) => entry.labels?.[label] !== document.labels?.[label],
      ) ||
      !sameList(entry.files, document.objects.files)
    ) {
      problems.push(`document-differs:${shortId}`);
    }
    if (entry.class !== document.class) {
      problems.push(`document-class-differs:${shortId}`);
    }
  }
  for (const [id, storeClass] of Object.entries(manifest.classes)) {
    if (!sameClass(storeClass, map.classes[id])) {
      problems.push(`class-differs:${id}`);
    }
  }
  for (const id of Object.keys(map.classes)) {
    if (!Object.hasOwn(manifest.classes, id)) {
      problems.push(`class-unknown:${id}`);
    }
  }
  for (const [id, folder] of Object.entries(manifest.folders)) {
    // The map names the root as `root`, not among its folders.
    if (id === manifest.rootFolderId) {
      continue;
    }
    const entry = Object.hasOwn(map.folders, id) ? map.folders[id] : undefined;
    if (
      entry === undefined ||
      entry.parent !== folder.googleParentId ||
      entry.label !== folder.label ||
      entry.order !== folder.order ||
      entry.address !== folder.address ||
      entry.shortId !== folder.shortId
    ) {
      problems.push(`folder-differs:${id}`);
    }
  }
  for (const id of Object.keys(map.folders)) {
    if (!Object.hasOwn(manifest.folders, id)) {
      problems.push(`folder-unknown:${id}`);
    }
  }
  const redirects = new Map<string, string>();
  for (const [address, redirect] of Object.entries(manifest.redirects)) {
    const shortId = shortIdOf.get(redirect.googleFileId);
    if (shortId !== undefined) {
      redirects.set(address, shortId);
    }
  }
  for (const [address, shortId] of redirects) {
    if (map.redirects[address] !== shortId) {
      problems.push(`redirect-differs:${shortId}`);
    }
  }
  for (const [address, shortId] of Object.entries(map.redirects)) {
    if (!redirects.has(address)) {
      problems.push(`redirect-unknown:${shortId}`);
    }
  }
  return problems;
}

/**
 * Every problem with a manifest and its map under the configuration about to
 * be deployed, sorted; none means the publish may write them.
 */
export async function checkPublishedState(input: {
  readonly manifest: PublishedManifest;
  readonly map: StoreMap;
  readonly access: AccessRules | undefined;
}): Promise<string[]> {
  const { manifest, map, access } = input;
  const problems = [
    ...(await mapProblems(map)),
    ...agreementProblems(manifest, map),
  ];
  const deployed = deployedAccess(map, access);
  const ruleFolders = access?.rules.map((rule) => rule.folder) ?? [];
  if (new Set(ruleFolders).size !== ruleFolders.length) {
    problems.push('rule-folder-twice');
  }
  const ruled = new Set(ruleFolders);
  const expected =
    access === undefined ? undefined : manifestAccess(manifest, access);
  for (const document of Object.values(manifest.documents)) {
    const entry = Object.hasOwn(map.documents, document.shortId)
      ? map.documents[document.shortId]
      : undefined;
    if (entry === undefined) {
      continue;
    }
    const storeClass = map.classes[entry.class];
    // The site would read it as admins only; a publish never writes that.
    if (
      access !== undefined &&
      storeClass !== undefined &&
      !sameList(rulesOnChain(entry.folder, map, ruled), storeClass.rules)
    ) {
      problems.push(`document-place:${document.shortId}`);
    }
    let readers: Readers = EVERY_MEMBER;
    if (access?.source === 'drive') {
      // Drive decides each document alone (ADR-059): its own class, every
      // member as its history from its place, and no move waiting.
      readers = [driveReader(document.shortId)];
      if (
        document.readers.groups !== EVERY_MEMBER ||
        document.readers.held !== undefined ||
        (expected !== undefined &&
          !sameList(
            document.readers.chain,
            expected.chain(document.googleParentId),
          ))
      ) {
        problems.push(`document-history:${document.shortId}`);
      }
    } else if (expected !== undefined) {
      const place = document.googleParentId;
      const chain = expected.chain(place);
      const ruleReaders = expected.chainReaders(place);
      const { groups, held } = document.readers;
      readers = ruleReaders;
      if (held === undefined) {
        // The readers history the next run judges a move by: exactly what
        // the rules give, from exactly this place.
        if (
          !sameReaders(groups, ruleReaders) ||
          !sameList(document.readers.chain, chain)
        ) {
          problems.push(`document-history:${document.shortId}`);
        }
      } else {
        // A waiting move: arrived at this place, and no wider than its rules.
        if (!within(groups, ruleReaders) || !sameList(held.chain, chain)) {
          problems.push(`document-history:${document.shortId}`);
        }
        if (groups !== EVERY_MEMBER) {
          readers = intersectReaders(
            readers,
            groups.filter((group) => expected.named.has(group)),
          );
        }
      }
    }
    const served = deployed.readers(entry.folder, storeClass);
    if (!sameReaders(served, readers)) {
      problems.push(`document-readers:${document.shortId}`);
    }
  }
  return [...new Set(problems)].sort();
}
