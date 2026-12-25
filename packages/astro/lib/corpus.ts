/**
 * The synchronized corpus, shaped for the home page.
 *
 * Every block on the home page reads the same structure, so the card grid, the
 * recent band, and the full index can never disagree about what exists or how
 * fresh it is.
 *
 * Freshness always comes from `googleModifiedTime` — when a person last edited
 * the Google Doc — never from `syncedAt`, which changes on every pipeline run
 * and would report the whole corpus as fresh after any sync.
 */
import { isOpenToMembers } from './access-source.js';
import { siteConfiguration } from './project.js';
import { getCollection } from 'astro:content';
import navigation from 'virtual:ctcdocs/navigation';
import { ROOT_FOLDER_LABEL } from '@ctcstack/ctcdocs-core';
import {
  documentFormatOf,
  isDocumentSourceType,
} from '@ctcstack/ctcdocs-core/document-format';

import type { NavigationItem } from './agent-index.js';
import type { Corpus, CorpusDocument, CorpusGroup } from './corpus-types.js';
import { folderAnchorHref, folderAnchorId, folderTrail } from './folder-anchor';
import { pageLabels } from './page-labels.js';
import { loadSectionHrefs, sectionHref } from './sections';
import { inSidebarOrder, sidebarPositions } from './sidebar-order.js';

export type { Corpus, CorpusDocument, CorpusGroup };

/**
 * The document that speaks for its folder is the one the sidebar opens the
 * folder with, so both read the same configured list rather than each keeping
 * an idea of what a landing document is called. A folder gets a description by
 * having such a document in it, which keeps editors in Google Docs rather than
 * asking them to edit this repository.
 */
const DESCRIPTION_DOC_TITLES =
  siteConfiguration.navigation.landingDocumentTitles.map((title) =>
    title.toLowerCase(),
  );

/**
 * Most recently edited first. A document with no recorded source modification
 * time sorts last rather than being dropped: an unknown date is still a
 * document someone may need.
 *
 * The collation locale is pinned. An unqualified `localeCompare` follows the
 * build machine's default locale, which would make the emitted order depend on
 * where the site was built; titles here are multilingual, so that is not a
 * theoretical concern.
 */
function byRecency(a: CorpusDocument, b: CorpusDocument): number {
  if (!a.modified && !b.modified) return a.title.localeCompare(b.title, 'en');
  if (!a.modified) return 1;
  if (!b.modified) return -1;
  return b.modified.getTime() - a.modified.getTime();
}

/**
 * Picks the description a folder publishes about itself, when it has one. The
 * home page is read by every member, so a description is taken only from a
 * document every member may read (ADR-039).
 */
function folderDescription(
  label: string,
  documents: CorpusDocument[],
): string | undefined {
  const wanted = new Set([...DESCRIPTION_DOC_TITLES, label.toLowerCase()]);
  const marker = documents.find(
    (entry) =>
      entry.openToMembers && wanted.has(entry.title.trim().toLowerCase()),
  );
  const description = marker?.description?.trim();
  return description ? description : undefined;
}

export async function loadCorpus(): Promise<Corpus> {
  const docs = await getCollection('docs');
  const synced = docs.filter((doc) =>
    isDocumentSourceType(doc.data.sourceType),
  );
  const sections = await loadSectionHrefs();

  const groups = new Map<string, CorpusGroup>();
  const all: CorpusDocument[] = [];

  for (const doc of synced) {
    const trail = folderTrail(doc.data.folderPath);
    const label = trail[0] ?? ROOT_FOLDER_LABEL;
    const modifiedRaw = doc.data.googleModifiedTime;
    const description = doc.data.description?.trim();

    const openToMembers = isOpenToMembers(doc.data.googleFileId);
    const format =
      documentFormatOf(doc.data.sourceType, doc.data.media?.kind) ??
      'google-doc';

    const entry: CorpusDocument = {
      description: description ? description : undefined,
      openToMembers,
      folder: label,
      format,
      href: `/${doc.id}/`,
      labels: pageLabels(
        {
          title: doc.data.title,
          googleDoc: format === 'google-doc',
          body: doc.body,
          // One page for every member lists them all.
          open: openToMembers,
        },
        siteConfiguration.contentHealth,
      ),
      modified: modifiedRaw ? new Date(modifiedRaw) : undefined,
      // Deeper folders are shown on the row rather than as their own group,
      // which would fragment the index at this corpus size.
      qualifier: trail.length > 1 ? trail.slice(1).join(' / ') : undefined,
      slug: doc.id,
      subfolder: trail[1],
      title: doc.data.title,
    };

    all.push(entry);

    const anchor = folderAnchorId(label);
    const sectionPage =
      trail.length > 0 ? sectionHref(sections, [label]) : undefined;
    const group = groups.get(label) ?? {
      addressedInIndex: trail.length > 0 && sectionPage === undefined,
      description: undefined,
      documents: [],
      id: anchor,
      label,
      /*
       * Documents at the Drive root are grouped under a heading that is not a
       * folder, so that group never has a page of its own — it points at its
       * heading in the full index, which is served whether or not the home
       * page carries a copy of that index.
       */
      href: sectionPage ?? folderAnchorHref(label),
    };
    group.documents.push(entry);
    groups.set(label, group);
  }

  for (const group of groups.values()) {
    group.documents.sort(byRecency);
    group.description = folderDescription(group.label, group.documents);
  }

  /*
   * Folders stand in the order the sidebar gives them, the numbered order
   * editors set in Drive, so a reader finds a folder where they left it; the
   * documents inside stay most recent first.
   */
  const ordered = inSidebarOrder(
    [...groups.values()],
    sidebarPositions(navigation as readonly NavigationItem[]),
  );

  const recent = [...all].sort(byRecency);

  return {
    documentCount: synced.length,
    groups: ordered,
    latestChange: recent.find((entry) => entry.modified)?.modified,
    recent,
  };
}

/** Absolute date in UTC, so the emitted bytes never depend on the clock. */
export function formatDate(value: Date): string {
  return value.toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  });
}
