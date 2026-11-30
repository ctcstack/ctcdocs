/**
 * What the probe Worker asks Drive every five minutes (ADR-057): would a sync see
 * anything new? It reads Drive with the sync's own client and selects with
 * the sync's own inventory rules, so the two cannot disagree about what is in
 * scope, and reduces the selection to one SHA-256 fingerprint.
 *
 * Web-standard code: `fetch` and WebCrypto, nothing from Node, so the same
 * module runs in a Worker and in the sync's tests. The fingerprint names no
 * file: it is safe to keep and to log.
 */
import type { GoogleAccessTokenProvider } from '../google/auth.js';
import { GoogleDriveClient } from '../google/drive-client.js';
import type { DriveItem } from '../google/drive-types.js';
import {
  buildInventorySelection,
  InventoryGraphError,
} from '../inventory/inventory-graph.js';

export interface DriveScope {
  readonly driveId: string;
  readonly rootFolderId: string;
  readonly ignoredFolderIds: readonly string[];
}

export interface DriveFingerprint {
  /** SHA-256 of every file and folder in scope, as Drive lists it, in hex. */
  readonly fingerprint: string;
  /** How many items it covers. */
  readonly items: number;
  /**
   * `selection` when it covers what the sync would select. `drive` when the
   * selection failed and it covers the whole listing instead, so that a
   * change still starts the sync, which reports why its selection fails.
   */
  readonly scope: 'selection' | 'drive';
}

/** JSON with keys in a fixed order, so equal items hash equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function inScope(items: readonly DriveItem[], scope: DriveScope): DriveItem[] {
  const selection = buildInventorySelection(
    items,
    scope.rootFolderId,
    scope.ignoredFolderIds,
    [scope.driveId],
  );
  return [
    ...selection.folders.map((folder) => folder.item),
    ...selection.documents.map((document) => document.item),
    ...selection.unsupported.map((file) => file.item),
    // Whether a configured folder is ignored is part of the shape; what is
    // inside it is not.
    ...selection.ignoredFolders.map((folder) => folder.item),
  ];
}

/** The fingerprint of a listing, without asking Drive. */
export async function fingerprintInventory(
  items: readonly DriveItem[],
  scope: DriveScope,
): Promise<DriveFingerprint> {
  let selected: DriveItem[];
  let kind: DriveFingerprint['scope'] = 'selection';
  try {
    selected = inScope(items, scope);
  } catch (error: unknown) {
    if (!(error instanceof InventoryGraphError)) {
      throw error;
    }
    selected = [...items];
    kind = 'drive';
  }
  const ordered = [...new Map(selected.map((item) => [item.id, item]))]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, item]) => item);
  return {
    fingerprint: await sha256(canonical(ordered)),
    items: ordered.length,
    scope: kind,
  };
}

export interface ReadDriveFingerprintOptions extends DriveScope {
  readonly accessTokenProvider: GoogleAccessTokenProvider;
  readonly fetchImplementation?: typeof fetch;
  readonly maxRetries?: number;
  readonly timeoutMilliseconds?: number;
}

/**
 * Lists the Shared Drive the way the sync does and fingerprints what it would
 * select. The listing needs only
 * `https://www.googleapis.com/auth/drive.metadata.readonly`.
 */
export async function readDriveFingerprint(
  options: ReadDriveFingerprintOptions,
): Promise<DriveFingerprint> {
  const client = new GoogleDriveClient({
    driveId: options.driveId,
    accessTokenProvider: options.accessTokenProvider,
    maxRetries: options.maxRetries ?? 2,
    timeoutMilliseconds: options.timeoutMilliseconds ?? 20_000,
    ...(options.fetchImplementation
      ? { fetchImplementation: options.fetchImplementation }
      : {}),
  });
  return fingerprintInventory(await client.listInventory(), options);
}
