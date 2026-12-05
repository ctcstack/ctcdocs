/**
 * A project's move to the store (ADR-053): its first publish starts from the
 * manifest in Git rather than from nothing.
 *
 * The bucket's first manifest keeps every short ID, address and redirect the
 * Git manifest holds, and every document's readers history with the moves
 * that wait for a rule: a publisher that started from nothing would give
 * documents addresses of its own, drop every redirect and widen every
 * waiting move. The bucket holds none of Git's content, so every document is
 * exported again, and one the run cannot publish stops it: the store has no
 * earlier version to keep, and a document left out would get new
 * identifiers when it is published later.
 *
 * `checkSeeded` compares what the first publish assembled with the seed
 * before anything is written, and the publish stops on any difference.
 */
import type { PublishedReaders } from '@ctcstack/ctcdocs-core';

import { type SyncManifest, syncManifestSchema } from '../manifest.js';
import type { PublishedManifest } from '../store/manifest.js';
import { issueFields } from '../store/schema-parts.js';

export class SeedError extends Error {
  override readonly name = 'SeedError';
}

/**
 * The Git manifest in `value`, checked: the current schema, the publisher's
 * Drive and root folder, and a short ID for every document and every folder
 * with an address. The error names fields, never a value.
 */
export function parseSeed(
  value: unknown,
  scope: { readonly driveId: string; readonly rootFolderId: string },
): SyncManifest {
  const parsed = syncManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new SeedError(
      `The seed is not a Git manifest of the current schema (${issueFields(parsed.error)}).`,
    );
  }
  const seed = parsed.data;
  if (
    seed.driveId !== scope.driveId ||
    seed.rootFolderId !== scope.rootFolderId
  ) {
    throw new SeedError(
      "The seed's Drive or root folder is not the publisher's.",
    );
  }
  if (
    Object.values(seed.documents).some(
      (record) => record.shortId === undefined,
    ) ||
    Object.values(seed.folders).some(
      (folder) =>
        folder.stableSlug !== undefined && folder.shortId === undefined,
    )
  ) {
    throw new SeedError(
      'The seed has a document, or a folder with an address, without a short ID.',
    );
  }
  return seed;
}

/**
 * The readers each document was last published with, by Drive file ID, as
 * the Git sync reads them for its next run.
 */
export function seededReaders(
  seed: SyncManifest,
): Record<string, Partial<PublishedReaders>> {
  const readers: Record<string, Partial<PublishedReaders>> = {};
  for (const [fileId, record] of Object.entries(seed.documents)) {
    if (record.publishedReaders !== undefined) {
      readers[fileId] = {
        readers: record.publishedReaders,
        ...(record.publishedChain ? { chain: record.publishedChain } : {}),
        ...(record.readersHeld ? { held: record.readersHeld } : {}),
      };
    }
  }
  return readers;
}

const sameOrder = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const sameReaders = (
  left: readonly string[] | '*',
  right: readonly string[] | '*',
) =>
  left === '*' || right === '*'
    ? left === right
    : sameOrder([...left].sort(), [...right].sort());

const own = <T>(record: Readonly<Record<string, T>>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * What the first publish lost of the seed, as codes with Drive IDs and
 * never a name, a title or a group; none when it kept everything:
 *
 * - a short ID, which never changes (ADR-022);
 * - an address, unless the run moved it and redirects the old one there;
 * - a redirect whose target is still published;
 * - the readers of a document that is where the seed has it, the chain it
 *   was published from, and the move that waits for a rule there.
 *
 * An item Drive no longer lists is not in the publish, and nothing is
 * compared for it.
 */
export function checkSeeded(
  seed: SyncManifest,
  manifest: PublishedManifest,
): string[] {
  const problems: string[] = [];
  const movedHere = (address: string, id: string) =>
    own(manifest.redirects, address)?.googleFileId === id;

  for (const [fileId, record] of Object.entries(seed.documents)) {
    const document = own(manifest.documents, fileId);
    if (document === undefined) {
      continue;
    }
    if (document.shortId !== record.shortId) {
      problems.push(`short-id:${fileId}`);
    }
    if (
      document.address !== record.stableSlug &&
      !movedHere(record.stableSlug, fileId)
    ) {
      problems.push(`address:${fileId}`);
    }
    // Compared where the document still is: a move since starts a new wait.
    const { publishedReaders, publishedChain, readersHeld } = record;
    const { groups, chain, held } = document.readers;
    if (
      publishedReaders !== undefined &&
      publishedChain !== undefined &&
      sameOrder(held?.chain ?? chain, readersHeld?.chain ?? publishedChain) &&
      (!sameReaders(groups, publishedReaders) ||
        !sameOrder(chain, publishedChain) ||
        held?.rules !== readersHeld?.rules)
    ) {
      problems.push(`readers:${fileId}`);
    }
  }

  for (const [folderId, record] of Object.entries(seed.folders)) {
    const folder = own(manifest.folders, folderId);
    if (folder === undefined) {
      continue;
    }
    if (record.shortId !== undefined && folder.shortId !== record.shortId) {
      problems.push(`short-id:${folderId}`);
    }
    if (
      record.stableSlug !== undefined &&
      folder.address !== record.stableSlug &&
      !movedHere(record.stableSlug, folderId)
    ) {
      problems.push(`address:${folderId}`);
    }
  }

  // A redirect follows its target when it moves, and keeps when it was set.
  for (const [address, redirect] of Object.entries(seed.redirects)) {
    const id = redirect.googleFileId;
    const kept = own(manifest.redirects, address);
    if (
      (own(manifest.documents, id) !== undefined ||
        own(manifest.folders, id) !== undefined) &&
      (kept?.googleFileId !== id || kept.createdAt !== redirect.createdAt)
    ) {
      problems.push(`redirect:${id}`);
    }
  }
  return [...new Set(problems)].sort();
}
