/**
 * What a manifest records of the documents a run held (ADR-053), so the next
 * run need not export them again. The sync and the publisher record them
 * alike.
 */
import type { HeldDocument } from '../generation/unpublished.js';
import type { InventorySelection } from '../inventory/inventory-graph.js';
import type { ManifestHeldDocument } from '../manifest.js';

/** Holds a run records, so the next one need not export them again. */
const RECORDED_HOLDS: ReadonlySet<string> = new Set([
  'export-too-large',
  'download-restricted',
  'content-rejected',
]);

/**
 * Why each held document was held, and at which Drive version, as Drive
 * lists it now; for a secret scan finding, also under which scan setup.
 * Without a setup such a hold is not recorded, and is tried every run, and a
 * hold for any other reason is not recorded either. A targeted run tried one
 * document and keeps the rest as an earlier run recorded them.
 */
export function heldRecords(input: {
  readonly recorded: Readonly<Record<string, ManifestHeldDocument>> | undefined;
  /** The documents as Drive lists them, before any is held back. */
  readonly selection: InventorySelection;
  readonly held: ReadonlyMap<string, HeldDocument>;
  readonly targetedFileId: string | undefined;
  readonly scanSetup: string | undefined;
}): Record<string, ManifestHeldDocument> | undefined {
  const { recorded, selection, held, targetedFileId, scanSetup } = input;
  if (targetedFileId) {
    const rest = Object.fromEntries(
      Object.entries(recorded ?? {}).filter(
        ([fileId]) => fileId !== targetedFileId,
      ),
    );
    return Object.keys(rest).length > 0 ? rest : undefined;
  }
  const modifiedTimes = new Map(
    selection.documents.map((document) => [
      document.item.id,
      document.item.modifiedTime,
    ]),
  );
  const records = Object.fromEntries(
    [...held].flatMap(([fileId, hold]) => {
      const modifiedTime = modifiedTimes.get(fileId);
      if (!modifiedTime) {
        return [];
      }
      const scan =
        hold.reason === 'secret-found' && scanSetup !== undefined
          ? { scan: scanSetup }
          : undefined;
      return RECORDED_HOLDS.has(hold.reason) || scan
        ? [
            [
              fileId,
              {
                reason: hold.reason as ManifestHeldDocument['reason'],
                ...(hold.detail ? { detail: hold.detail } : {}),
                googleModifiedTime: modifiedTime,
                ...scan,
              },
            ] as const,
          ]
        : [];
    }),
  );
  return Object.keys(records).length > 0 ? records : undefined;
}
