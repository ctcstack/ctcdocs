/**
 * The publisher's report pages (ADR-053): the bodies of content health and
 * the access review, drawn by the functions a Git project's routes draw
 * them with, from the reports a run writes and the manifest after its
 * write. The site Worker places them in the build's shells for admins.
 *
 * A Git project reads its corpus from the sync manifest and its order from
 * the generated sidebar; a store project has neither, so both come from
 * the published manifest here, read as the site Worker reads the map: the
 * folder chain from each document's folder, and the order the navigation
 * takes. Web-standard only.
 */
import {
  accessFindings,
  computeAccessModel,
  DRIVE_SOURCE,
  parseCorpusStructure,
  parseSiteConfiguration,
  type CorpusStructure,
} from '@ctcstack/ctcdocs-core';
import {
  compareOrderedSiblings,
  type OrderedSibling,
} from '@ctcstack/ctcdocs-core/navigation';
import type { ReportPages } from '@ctcstack/ctcdocs-sync/publisher';
import type { PublishedManifest } from '@ctcstack/ctcdocs-sync/store';

import { accessReviewBody } from '../../../lib/access-review-page.js';
import { buildAccessReview } from '../../../lib/access-review-view.js';
import {
  asHealthReport,
  asSyncState,
} from '../../../lib/content-health-data.js';
import { contentHealthBody } from '../../../lib/content-health-page.js';

/** The manifest's folders and documents, as the sync manifest names them. */
export function publishedCorpus(manifest: PublishedManifest): CorpusStructure {
  return parseCorpusStructure({
    rootFolderId: manifest.rootFolderId,
    folders: Object.fromEntries(
      Object.entries(manifest.folders).map(([id, folder]) => [
        id,
        {
          googleParentId: folder.googleParentId,
          googleName: folder.googleName,
          displayLabel: folder.label,
          stableSlug: folder.address,
        },
      ]),
    ),
    documents: Object.fromEntries(
      Object.entries(manifest.documents).map(([id, document]) => [
        id,
        {
          googleParentId: document.googleParentId,
          stableSlug: document.address,
          shortId: document.shortId,
          displayTitle: document.title,
          googleModifiedTime: document.googleModifiedTime,
          sourceUrl: document.sourceUrl,
          publishedReaders: document.readers.groups,
          readersHeld: document.readers.held,
        },
      ]),
    ),
  });
}

/**
 * Each folder's and document's place in the navigation's order, by its
 * address: depth first from the root, siblings as the navigation orders
 * them.
 */
export function publishedOrder(
  manifest: PublishedManifest,
  landingTitles: readonly string[],
): Map<string, number> {
  const children = new Map<
    string,
    { id: string; address?: string | undefined; sibling: OrderedSibling }[]
  >();
  const add = (
    parent: string,
    id: string,
    address: string | undefined,
    sibling: OrderedSibling,
  ) => {
    const found = children.get(parent) ?? [];
    found.push({ id, address, sibling });
    children.set(parent, found);
  };
  for (const [id, folder] of Object.entries(manifest.folders)) {
    if (folder.googleParentId !== null) {
      add(folder.googleParentId, id, folder.address, {
        id,
        kind: 'folder',
        order: folder.order,
        label: folder.label,
      });
    }
  }
  for (const [id, document] of Object.entries(manifest.documents)) {
    add(document.googleParentId, id, document.address, {
      id,
      kind: 'document',
      order: document.order,
      label: document.title,
    });
  }
  const order = new Map<string, number>();
  const seen = new Set<string>();
  const walk = (parent: string) => {
    // A folder is walked once, however its record names its parent.
    if (seen.has(parent)) {
      return;
    }
    seen.add(parent);
    const sorted = (children.get(parent) ?? []).sort((left, right) =>
      compareOrderedSiblings(left.sibling, right.sibling, landingTitles),
    );
    for (const child of sorted) {
      if (child.address !== undefined && !order.has(child.address)) {
        order.set(child.address, order.size);
      }
      if (child.sibling.kind === 'folder') {
        walk(child.id);
      }
    }
  };
  walk(manifest.rootFolderId);
  return order;
}

/**
 * The folders with a page, as the site Worker serves them: while the
 * project draws them, each with an address and a short ID that holds a
 * served document below it.
 */
export function publishedFolderPages(
  manifest: PublishedManifest,
  sectionIndexPages: boolean,
): Set<string> {
  const pages = new Set<string>();
  if (!sectionIndexPages) {
    return pages;
  }
  const holding = new Set<string>();
  for (const document of Object.values(manifest.documents)) {
    if (document.objects.parts === undefined) {
      continue;
    }
    for (
      let id: string | null = document.googleParentId;
      id !== null && !holding.has(id);
      id = manifest.folders[id]?.googleParentId ?? null
    ) {
      holding.add(id);
    }
  }
  for (const [id, folder] of Object.entries(manifest.folders)) {
    if (
      folder.address !== undefined &&
      folder.shortId !== undefined &&
      holding.has(id)
    ) {
      pages.add(folder.address);
    }
  }
  return pages;
}

/** A report's JSON, or nothing when it is not JSON. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The report pages of a project with this configuration. */
export function reportPages(configuration: unknown): ReportPages {
  const site = parseSiteConfiguration(configuration);
  const { access } = site;
  // With access from Drive there are no rules to find fault with or review.
  const fromDrive = access?.source === DRIVE_SOURCE;
  const ruled = fromDrive ? undefined : access;
  // The section on what people could not find is drawn only with insights on.
  const insights =
    site.mcp?.enabled === true && site.insights?.enabled === true;
  const mcp = site.mcp?.enabled === true;
  return {
    draw({ titleReport, syncReport, manifest }) {
      const corpus = publishedCorpus(manifest);
      const findings = ruled ? accessFindings(ruled, corpus) : [];
      return {
        contentHealth: contentHealthBody({
          report: asHealthReport(parsed(titleReport)),
          state: asSyncState(parsed(syncReport)),
          insights,
          accessFindings: findings,
          rootFolderId: corpus.rootFolderId,
        }),
        accessReview: accessReviewBody({
          review: ruled
            ? buildAccessReview({
                access: ruled,
                model: computeAccessModel(ruled, corpus),
                corpus,
                findings,
                order: publishedOrder(
                  manifest,
                  site.navigation.landingDocumentTitles,
                ),
                folderPages: publishedFolderPages(
                  manifest,
                  site.navigation.sectionIndexPages,
                ),
              })
            : undefined,
          mcp,
          fromDrive,
        }),
      };
    },
  };
}
