/**
 * The mark of a document whose status tells its reader something (ADR-061):
 * it waits for a review, or is no longer in use. Its words are the status as
 * the project spells it. One piece of markup for the full index and the
 * document's own page, which a Git project's components and a store
 * project's site Worker write alike; `styles.css` draws it. Web-standard
 * only.
 */
import type { DocumentLabels } from '@ctcstack/ctcdocs-sync/labels';

import { escaped } from './text.js';

/** The class of the mark, wherever it is drawn. */
export const STATUS_MARK_CLASS = 'kb-status';

/** The status a mark shows, or nothing for a document without a mark. */
export function markedStatus(
  labels: DocumentLabels | undefined,
): string | undefined {
  return labels?.mark === undefined ? undefined : labels.status;
}

/** The mark's markup, or nothing. */
function statusMark(labels: DocumentLabels | undefined): string {
  const status = markedStatus(labels);
  return status === undefined
    ? ''
    : `<span class="${STATUS_MARK_CLASS}" data-mark="${escaped(labels?.mark ?? '')}">${escaped(status)}</span>`;
}

/** The mark as it follows a title in a list: a word of its own. */
export function rowStatusMark(labels: DocumentLabels | undefined): string {
  const mark = statusMark(labels);
  return mark === '' ? '' : ` ${mark}`;
}

/**
 * The mark as a document's page shows it, under its title. Pagefind keeps
 * its words as the page's `status`, which a search result shows.
 */
export function pageStatusMark(labels: DocumentLabels | undefined): string {
  const mark = statusMark(labels);
  return mark === ''
    ? ''
    : `<div class="doc-status" data-ctcdocs-unindexed="document-status" data-pagefind-ignore data-pagefind-meta="status">${mark}</div>`;
}
