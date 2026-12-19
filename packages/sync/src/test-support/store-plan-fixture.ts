/**
 * A synthetic corpus for the publisher's planning tests: Drive items, and the
 * state a first publish of them leaves in Git and in the store.
 */
import {
  buildInventorySelection,
  type InventorySelection,
} from '../inventory/inventory-graph.js';
import type { DriveItem } from '../google/drive-types.js';
import {
  CONVERTER_VERSION,
  NORMALIZER_VERSION,
  type PlanDocumentRecord,
  type PlanManifest,
} from '../manifest.js';
import { parseOrderedLabel } from '../ordered-label.js';
import { planRun } from '../planning/plan-run.js';
import { fileKey, htmlKey, textKey } from '../store/layout.js';
import {
  type PublishedDocument,
  type PublishedManifest,
  storeIndexOfDocuments,
} from '../store/manifest.js';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';
export const T0 = '2026-11-01T10:00:00.000Z';
export const T1 = '2026-11-02T10:00:00.000Z';
const NOW = '2026-12-03T00:00:00.000Z';
const ORIGINS = ['https://docs.example.com'];
const CLASS = '0123456789abcdef';

export function item(
  id: string,
  name: string,
  parent: string | null,
  mimeType = DOC,
  modifiedTime = T0,
): DriveItem {
  return {
    id,
    name,
    mimeType,
    parents: parent === null ? [] : [parent],
    modifiedTime,
    createdTime: '2026-10-01T10:00:00.000Z',
    trashed: false,
  };
}

export const BASE: readonly DriveItem[] = [
  item('root', 'Published', null, FOLDER),
  item('guides', '01 - Guides', 'root', FOLDER),
  item('team', 'Team', 'guides', FOLDER),
  item('doc-a', 'Alpha', 'guides'),
  item('doc-b', 'Beta', 'team'),
  item('doc-c', 'Gamma', 'root'),
];

export function select(items: readonly DriveItem[]): InventorySelection {
  return buildInventorySelection(items, 'root', []);
}

const hash = (seed: string) => seed.repeat(64).slice(0, 64);

export interface Published {
  git: PlanManifest;
  store: PublishedManifest;
}

/**
 * The state after a first publish of `items`: the manifest the sync would
 * keep in Git and the one the publisher would keep in the store.
 */
export function firstPublish(
  items: readonly DriveItem[],
  links: Record<string, PublishedDocument['links']> = {},
): Published {
  const empty: PlanManifest = {
    converterVersion: CONVERTER_VERSION,
    normalizerVersion: NORMALIZER_VERSION,
    documents: {},
    folders: {},
    redirects: {},
  };
  const plan = planRun({
    ...common(items),
    manifest: empty,
    existing: () => undefined,
  });
  const gitDocuments: Record<string, PlanDocumentRecord> = {};
  const storeDocuments: Record<string, PublishedDocument> = {};
  for (const planned of plan.documents) {
    const { item: drive, parentId, path } = planned.selected;
    gitDocuments[drive.id] = {
      googleFileId: drive.id,
      googleParentId: parentId,
      googleName: drive.name,
      googleModifiedTime: drive.modifiedTime,
      stableSlug: planned.stableSlug,
      shortId: planned.shortId,
      exportMode: 'markdown',
    };
    storeDocuments[drive.id] = {
      shortId: planned.shortId,
      address: planned.stableSlug,
      googleParentId: parentId ?? 'root',
      googleName: drive.name,
      title: drive.name,
      order: null,
      googleModifiedTime: drive.modifiedTime,
      sourceUrl: `https://docs.google.com/document/d/${drive.id}/edit`,
      format: 'google-doc',
      exportMode: 'markdown',
      contentHash: `sha256:${hash('1')}`,
      warnings: [],
      readers: { groups: '*', chain: ['root'] },
      class: CLASS,
      folderPath: path
        .slice(1, -1)
        .map((segment) => parseOrderedLabel(segment).label),
      links: links[drive.id] ?? { permanent: [], google: [], addresses: [] },
      objects: {
        text: textKey(hash(drive.id.at(-1) ?? '0')),
        md: hash('e'),
        characters: 120,
        parts: htmlKey(planned.shortId, hash('f')),
        files: [fileKey(drive.id, hash('9'), 'png')],
      },
    };
  }
  const storeFolders: PublishedManifest['folders'] = {};
  for (const [id, folder] of Object.entries(plan.folders)) {
    storeFolders[id] = {
      googleParentId: folder.googleParentId,
      googleName: folder.googleName,
      label: folder.displayLabel,
      order: folder.sortOrder,
      ...(folder.stableSlug ? { address: folder.stableSlug } : {}),
      ...(folder.shortId ? { shortId: folder.shortId } : {}),
    };
  }
  return {
    git: { ...empty, documents: gitDocuments, folders: plan.folders },
    store: {
      schemaVersion: 1,
      versions: {
        converter: CONVERTER_VERSION,
        normalizer: NORMALIZER_VERSION,
        renderer: 'r1',
      },
      driveId: 'drive',
      rootFolderId: 'root',
      documents: storeDocuments,
      folders: storeFolders,
      redirects: {},
      held: {},
      classes: { [CLASS]: { rules: [] } },
      store: storeIndexOfDocuments(storeDocuments),
    },
  };
}

export function common(items: readonly DriveItem[]) {
  return {
    selection: select(items),
    heldBefore: new Map(),
    scanSetup: undefined,
    options: {},
    navigation: { addresses: 'follow-names' as const, sectionIndexPages: true },
    runTimestamp: NOW,
    siteOrigins: ORIGINS,
    outdatedFacts: new Set<string>(),
  };
}

/** What a plan decided, without the records it was decided from. */
export function decisions(plan: ReturnType<typeof planRun>) {
  return {
    documents: plan.documents.map((planned) => ({
      id: planned.selected.item.id,
      address: planned.stableSlug,
      shortId: planned.shortId,
      needsExport: planned.needsExport,
      added: planned.added,
    })),
    folders: plan.folders,
    redirects: plan.redirects,
    held: [...plan.held.keys()],
    versionChanged: plan.versionChanged,
  };
}
