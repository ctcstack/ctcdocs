/**
 * The files that wait in the project's drafts folder (ADR-061), from the
 * listing a run already has: Drive lists the whole Shared Drive, and the
 * publication root is chosen from it afterwards. Names, kinds and dates
 * only; no draft is exported or read.
 */
import type { DraftsRule } from '@ctcstack/ctcdocs-core';

import {
  type DriveItem,
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
} from '../google/drive-types.js';
import { describeFileType, driveUrl, folderLabels } from './unpublished.js';

interface DraftFile {
  id: string;
  name: string;
  /** Display labels of the folders between the drafts folder and the file. */
  folderPath: string[];
  type: string;
  sourceUrl: string;
  createdTime: string;
}

export interface Drafts {
  /** What the project calls the folder. */
  label: string;
  /** Whether the listing holds the folder: moved or closed, it does not. */
  found: boolean;
  /** Oldest first. */
  files: DraftFile[];
}

const compareText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/** Every file below the drafts folder, at any depth. */
export function listDrafts(
  items: readonly DriveItem[],
  rule: DraftsRule,
): Drafts {
  const childrenOf = new Map<string, DriveItem[]>();
  for (const item of items) {
    const parent = item.parents[0];
    if (parent !== undefined) {
      const children = childrenOf.get(parent);
      if (children) children.push(item);
      else childrenOf.set(parent, [item]);
    }
  }
  const root = items.find(
    (item) =>
      item.id === rule.folder &&
      item.mimeType === GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  );
  const files: DraftFile[] = [];
  const pending = root ? [{ id: root.id, path: [root.name] }] : [];
  const seen = new Set<string>();
  for (const folder of pending) {
    // Drive allows no loop of folders; a listing that held one would hang.
    if (seen.has(folder.id)) {
      continue;
    }
    seen.add(folder.id);
    for (const item of childrenOf.get(folder.id) ?? []) {
      const path = [...folder.path, item.name];
      if (item.mimeType === GOOGLE_DRIVE_FOLDER_MIME_TYPE) {
        pending.push({ id: item.id, path });
        continue;
      }
      const selected = { item, parentId: folder.id, path };
      files.push({
        id: item.id,
        name: item.name,
        folderPath: folderLabels(selected),
        type: describeFileType(
          item.mimeType,
          item.shortcutDetails?.targetMimeType,
        ),
        sourceUrl: driveUrl(selected),
        createdTime: item.createdTime,
      });
    }
  }
  return {
    label: rule.label,
    found: root !== undefined,
    files: files.sort(
      (left, right) =>
        compareText(left.createdTime, right.createdTime) ||
        compareText(left.name, right.name) ||
        compareText(left.id, right.id),
    ),
  };
}
