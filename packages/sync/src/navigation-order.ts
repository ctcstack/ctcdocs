/**
 * The order siblings take in the generated navigation, read from their
 * Drive names.
 *
 * Core decides it (`@ctcstack/ctcdocs-core/navigation`), for the generated
 * sidebar and the folder pages here and for a store project's navigation in
 * the site Worker (ADR-053): order is navigation, not content, so it reaches
 * no document frontmatter, no slug, and no content hash. Starlight's previous
 * and next links follow the sidebar, so they follow this too.
 *
 * See docs/ADR/013-editorial-navigation-order.md and
 * docs/ADR/019-folders-before-documents.md.
 */
import {
  compareOrderedSiblings,
  isLandingTitle,
  type OrderedSibling,
  siblingTier,
} from '@ctcstack/ctcdocs-core/navigation';

import type {
  InventoryIssue,
  InventorySelection,
} from './inventory/inventory-graph.js';
import {
  hasUnrecognizedOrderPrefix,
  parseOrderedLabel,
} from './ordered-label.js';

export { isLandingTitle };

export interface NavigationSibling {
  /** Google Drive identifier, which is the final tie-break. */
  id: string;
  /** The Drive name, order prefix included. */
  name: string;
  /** Only a document can be the page a folder opens with. */
  kind: 'folder' | 'document';
}

/** A sibling as core orders it: its number and label read from its name. */
function ordered(sibling: NavigationSibling): OrderedSibling {
  const { order, label } = parseOrderedLabel(sibling.name);
  return { id: sibling.id, kind: sibling.kind, order, label };
}

/**
 * A total order over Drive siblings, as core's order applies it to their
 * parsed names; see `@ctcstack/ctcdocs-core/navigation`.
 */
export function compareNavigationSiblings(
  left: NavigationSibling,
  right: NavigationSibling,
  landingTitles: readonly string[],
): number {
  return compareOrderedSiblings(ordered(left), ordered(right), landingTitles);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Reports the arrangements that leave the order undefined rather than merely
 * unusual. A folder mixing numbered and unnumbered siblings is not one of
 * them: the tiers define that case, and warning on a supported arrangement
 * would teach operators to ignore the channel.
 */
export function findNavigationOrderIssues(
  selection: InventorySelection,
  landingTitles: readonly string[],
): InventoryIssue[] {
  const siblingsById = new Map<string, NavigationSibling>([
    ...selection.folders.map(
      (node) =>
        [
          node.item.id,
          { id: node.item.id, name: node.item.name, kind: 'folder' },
        ] as const,
    ),
    ...selection.documents.map(
      (node) =>
        [
          node.item.id,
          { id: node.item.id, name: node.item.name, kind: 'document' },
        ] as const,
    ),
  ]);
  const issues: InventoryIssue[] = [];

  for (const parent of selection.folders) {
    const siblings = [...parent.childFolderIds, ...parent.documentIds]
      .map((itemId) => siblingsById.get(itemId))
      .filter((sibling): sibling is NavigationSibling => sibling !== undefined)
      .sort((left, right) =>
        compareNavigationSiblings(left, right, landingTitles),
      );

    const claimedOrders = new Map<number, string>();
    let landingHolder: string | undefined;
    let usesConvention = false;

    for (const sibling of siblings) {
      const parsed = ordered(sibling);
      const tier = siblingTier(parsed, landingTitles);
      if (tier !== 2) {
        usesConvention = true;
      }
      if (tier === 1 && parsed.order !== null) {
        const holder = claimedOrders.get(parsed.order);
        if (holder) {
          issues.push({
            code: 'duplicate_navigation_order',
            itemId: sibling.id,
            relatedId: holder,
          });
        } else {
          claimedOrders.set(parsed.order, sibling.id);
        }
      }
      if (tier === 0) {
        if (landingHolder) {
          issues.push({
            code: 'multiple_landing_documents',
            itemId: sibling.id,
            relatedId: landingHolder,
          });
        } else {
          landingHolder = sibling.id;
        }
      }
    }

    if (!usesConvention) {
      continue;
    }
    for (const sibling of siblings) {
      if (hasUnrecognizedOrderPrefix(sibling.name)) {
        issues.push({
          code: 'unrecognized_order_prefix',
          itemId: sibling.id,
        });
      }
    }
  }

  return issues.sort(
    (left, right) =>
      compareText(left.code, right.code) ||
      compareText(left.itemId, right.itemId),
  );
}
