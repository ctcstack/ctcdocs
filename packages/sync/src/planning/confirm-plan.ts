/**
 * The publish's confirm step (ADR-053): Drive is listed once more after the
 * documents are exported, and every exported document whose place changed
 * since the plan is held back. It keeps its previous version, and the next
 * run publishes it under its new place.
 *
 * A place is the document's own name and its chain of folders, by ID and by
 * name: each of them goes into its address, its folder path and its class.
 * An edit alone changes none of them, so an edited document is never held.
 */
import type {
  InventorySelection,
  SelectedInventoryItem,
} from '../inventory/inventory-graph.js';

/**
 * A document's name and its folders up to the root, by ID and by name. The
 * root is named by ID alone: its name is in no address, folder path or
 * class, so renaming it moves nothing.
 */
function placeOf(
  document: SelectedInventoryItem,
  selection: InventorySelection,
  folders: ReadonlyMap<string, SelectedInventoryItem>,
): string[] {
  const place = [document.item.name];
  const seen = new Set<string>();
  let parent = document.parentId;
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent);
    place.push(parent);
    const folder =
      parent === selection.rootFolderId ? undefined : folders.get(parent);
    if (folder === undefined) {
      // The root, or a folder the selection does not hold: by ID alone.
      break;
    }
    place.push(folder.item.name);
    parent = folder.parentId;
  }
  return place;
}

/** The place of one document in a listing, found when it is asked for. */
function placesIn(
  selection: InventorySelection,
): (fileId: string) => readonly string[] | undefined {
  const folders = new Map(
    selection.folders.map((folder) => [folder.item.id, folder] as const),
  );
  const documents = new Map(
    selection.documents.map(
      (document) => [document.item.id, document] as const,
    ),
  );
  return (fileId) => {
    const document = documents.get(fileId);
    return document && placeOf(document, selection, folders);
  };
}

/**
 * The exported documents to hold back, sorted: those the current listing no
 * longer selects, or selects in another place than the plan did. A rename
 * elsewhere that changes the suffix an address takes to stay unique is not
 * seen here; the next run moves that address and keeps a redirect.
 */
export function changedSincePlan(
  planned: InventorySelection,
  current: InventorySelection,
  exported: Iterable<string>,
): string[] {
  const before = placesIn(planned);
  const now = placesIn(current);
  const held: string[] = [];
  for (const fileId of new Set(exported)) {
    const was = before(fileId);
    const is = now(fileId);
    if (
      was === undefined ||
      is === undefined ||
      was.length !== is.length ||
      was.some((part, index) => part !== is[index])
    ) {
      held.push(fileId);
    }
  }
  return held.sort();
}
