/**
 * The order siblings take in the navigation, said once for the sync, which
 * writes a Git project's sidebar, and the site Worker, which draws a store
 * project's for each reader (ADR-053). Web-standard only.
 *
 * Order is navigation, not content: it reaches no document frontmatter, no
 * slug and no content hash. See docs/ADR/013-editorial-navigation-order.md
 * and docs/ADR/019-folders-before-documents.md.
 */
export { ROOT_FOLDER_LABEL } from './folder-trail.js';

/** A folder or a document, as its parent's navigation orders it. */
export interface OrderedSibling {
  /** Its Google Drive identifier, which is the final tie-break. */
  readonly id: string;
  /** Only a document can be the page a folder opens with. */
  readonly kind: 'folder' | 'document';
  /** The editor's order number in its Drive name (ADR-013), or `null`. */
  readonly order: number | null;
  /** Its name as a reader sees it, without the order number. */
  readonly label: string;
}

interface SortKey {
  /** 0 landing document, 1 numbered, 2 everything else. */
  tier: 0 | 1 | 2;
  /**
   * Position within the tier: the landing precedence, the number, or — among
   * the unnumbered rest — folders before documents.
   */
  rank: number;
  label: string;
}

/*
 * Among siblings nobody numbered, folders come first, the way a file browser
 * lists them: a reader scanning a folder sees its divisions before its pages.
 * An editor's number and the landing document still outrank this, because
 * both are decisions someone made and this is only a default. See
 * docs/ADR/019-folders-before-documents.md.
 */
const UNNUMBERED_KIND_RANK = { folder: 0, document: 1 } as const;

function landingRank(
  title: string,
  landingTitles: readonly string[],
): number | undefined {
  const wanted = title.toLocaleLowerCase('en');
  const rank = landingTitles.findIndex(
    (candidate) => candidate.toLocaleLowerCase('en') === wanted,
  );
  return rank === -1 ? undefined : rank;
}

/**
 * Whether a title is one of the project's landing titles, whatever its case.
 * A folder holding a document with such a title shows it in place of its own
 * page (ADR-035).
 */
export function isLandingTitle(
  title: string,
  landingTitles: readonly string[],
): boolean {
  return landingRank(title, landingTitles) !== undefined;
}

/** The tier of a sibling: 0 landing document, 1 numbered, 2 the rest. */
export function siblingTier(
  sibling: OrderedSibling,
  landingTitles: readonly string[],
): 0 | 1 | 2 {
  return sortKey(sibling, landingTitles).tier;
}

function sortKey(
  sibling: OrderedSibling,
  landingTitles: readonly string[],
): SortKey {
  const { order, label } = sibling;
  if (order !== null) {
    return { tier: 1, rank: order, label };
  }
  const landing =
    sibling.kind === 'document' ? landingRank(label, landingTitles) : undefined;
  return landing === undefined
    ? { tier: 2, rank: UNNUMBERED_KIND_RANK[sibling.kind], label }
    : { tier: 0, rank: landing, label };
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * A total order, so a set of siblings sorts the same however Drive happened to
 * list it. The label collation locale is pinned for the same reason: an
 * unqualified comparison follows the machine's locale, and these names are
 * multilingual.
 */
export function compareOrderedSiblings(
  left: OrderedSibling,
  right: OrderedSibling,
  landingTitles: readonly string[],
): number {
  const leftKey = sortKey(left, landingTitles);
  const rightKey = sortKey(right, landingTitles);
  return (
    leftKey.tier - rightKey.tier ||
    leftKey.rank - rightKey.rank ||
    leftKey.label.localeCompare(rightKey.label, 'en', {
      numeric: true,
      sensitivity: 'base',
    }) ||
    compareText(left.id, right.id)
  );
}
