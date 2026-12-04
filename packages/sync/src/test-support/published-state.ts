/**
 * A synthetic published state for the store's tests: a manifest and the map
 * derived from it, consistent with one access configuration. Each test
 * changes one thing in it and expects the check to name that change.
 */
import { type AccessRules, classId, type StoreClass } from '../store/access.js';
import { fileKey, htmlKey, textKey } from '../store/layout.js';
import {
  type PublishedDocument,
  type PublishedManifest,
  storeIndexOfDocuments,
} from '../store/manifest.js';
import { MAP_SCHEMA_VERSION, type StoreMap } from '../store/map.js';

const hash = (seed: string) => seed.repeat(64).slice(0, 64);

/**
 * root
 * ├── open          rule: every member
 * │   └── team      rule: team@, writers@
 * │       └── deep  (no rule)
 * └── loose         (no rule)
 */
export const ACCESS: AccessRules = {
  admins: ['admins@example.com'],
  rules: [
    { folder: 'open', readers: ['*'] },
    { folder: 'team', readers: ['team@example.com', 'writers@example.com'] },
  ],
};

const FOLDERS = {
  open: { googleParentId: 'root', label: 'Open', order: 1, address: 'open' },
  team: {
    googleParentId: 'open',
    label: 'Team',
    order: null,
    address: 'open/team',
  },
  deep: {
    googleParentId: 'team',
    label: 'Deep',
    order: null,
    address: 'open/team/deep',
  },
  loose: { googleParentId: 'root', label: 'Loose', order: 2 },
} as const;

interface Seed {
  readonly fileId: string;
  readonly shortId: string;
  readonly folder: string;
  readonly rules: readonly string[];
  readonly chain: readonly string[];
  readonly groups: '*' | readonly string[];
  readonly held?: readonly string[];
}

/**
 * Four documents: one every member reads, one the team reads, one deeper
 * under the team's rule, and one in a folder without a rule.
 */
export const SEEDS: readonly Seed[] = [
  {
    fileId: 'doc-open',
    shortId: 'aaaaaa',
    folder: 'open',
    rules: ['open'],
    chain: ['open', 'root'],
    groups: '*',
  },
  {
    fileId: 'doc-team',
    shortId: 'bbbbbb',
    folder: 'team',
    rules: ['open', 'team'],
    chain: ['team', 'open', 'root'],
    groups: ['team@example.com', 'writers@example.com'],
  },
  {
    fileId: 'doc-deep',
    shortId: 'cccccc',
    folder: 'deep',
    rules: ['open', 'team'],
    chain: ['deep', 'team', 'open', 'root'],
    groups: ['team@example.com', 'writers@example.com'],
  },
  {
    fileId: 'doc-loose',
    shortId: 'dddddd',
    folder: 'loose',
    rules: [],
    chain: ['loose', 'root'],
    groups: [],
  },
];

export interface PublishedState {
  manifest: PublishedManifest;
  map: StoreMap;
}

/** A manifest and a map built from `seeds`, as a publish would assemble them. */
export async function publishedState(
  seeds: readonly Seed[] = SEEDS,
): Promise<PublishedState> {
  const classes: Record<string, StoreClass> = {};
  const documents: Record<string, PublishedDocument> = {};
  for (const seed of seeds) {
    const storeClass: StoreClass = {
      rules: [...seed.rules].sort(),
      ...(seed.held === undefined ? {} : { held: [...seed.held].sort() }),
    };
    const id = await classId(storeClass);
    classes[id] = storeClass;
    documents[seed.fileId] = {
      shortId: seed.shortId,
      address: `${seed.folder}/${seed.fileId}`,
      googleParentId: seed.folder,
      googleName: seed.fileId,
      title: `Title of ${seed.fileId}`,
      order: null,
      googleModifiedTime: '2026-12-01T10:00:00.000Z',
      sourceUrl: `https://docs.google.com/document/d/${seed.fileId}/edit`,
      format: 'google-doc',
      exportMode: 'hybrid',
      contentHash: `sha256:${hash('1')}`,
      warnings: [],
      readers: {
        groups: seed.groups === '*' ? '*' : [...seed.groups],
        chain: [...seed.chain],
        ...(seed.held === undefined
          ? {}
          : { held: { chain: [...seed.chain], rules: '0123456789abcdef' } }),
      },
      class: id,
      folderPath: [],
      links: { permanent: [], google: [], addresses: [] },
      objects: {
        text: textKey(hash(seed.shortId[0] ?? '0')),
        md: hash('e'),
        characters: 120,
        parts: htmlKey(seed.shortId, hash('f')),
        files: [fileKey(`img-${seed.fileId}`, hash('9'), 'png')],
      },
    };
  }
  const manifestWithoutIndex = {
    schemaVersion: 1 as const,
    versions: { converter: 'c1', normalizer: 'n1', renderer: 'r1' },
    driveId: 'drive',
    rootFolderId: 'root',
    documents,
    folders: {
      root: {
        googleParentId: null,
        googleName: 'Published',
        label: 'Published',
        order: null,
      },
      ...Object.fromEntries(
        Object.entries(FOLDERS).map(([id, folder]) => [
          id,
          { ...folder, googleName: folder.label },
        ]),
      ),
    },
    redirects: {
      'old/team-page': {
        googleFileId: 'doc-team',
        targetSlug: 'team/doc-team',
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    },
    held: {},
    classes,
  };
  const manifest: PublishedManifest = {
    ...manifestWithoutIndex,
    store: storeIndexOfDocuments(documents),
  };
  const map: StoreMap = {
    schemaVersion: MAP_SCHEMA_VERSION,
    root: 'root',
    classes,
    folders: Object.fromEntries(
      Object.entries(FOLDERS).map(([id, folder]) => [
        id,
        {
          parent: folder.googleParentId,
          label: folder.label,
          order: folder.order,
          ...('address' in folder ? { address: folder.address } : {}),
        },
      ]),
    ),
    documents: Object.fromEntries(
      Object.entries(documents).map(([fileId, document]) => [
        document.shortId,
        {
          address: document.address,
          title: document.title,
          modified: document.googleModifiedTime,
          format: document.format,
          googleFileId: fileId,
          source: document.sourceUrl,
          folder: document.googleParentId,
          order: document.order,
          class: document.class,
          md: document.objects.md,
          characters: document.objects.characters,
          ...(document.objects.parts === undefined
            ? {}
            : { parts: document.objects.parts }),
          files: document.objects.files,
        },
      ]),
    ),
    redirects: { 'old/team-page': 'bbbbbb' },
  };
  return { manifest, map };
}
