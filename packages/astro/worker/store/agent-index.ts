/**
 * A store project's `llms.txt` indexes (ADR-033, ADR-053): the site's and
 * each top-level folder's, of the documents a reader may read, written by
 * the same code that writes a Git project's (lib/agent-index.ts) from the
 * reader's navigation, so agents read the order readers see.
 *
 * An index is drawn from the reader's navigation and nothing else: it lists
 * the documents that navigation links, which are those the reader may read,
 * so each is described, and no title or description of another appears.
 * Since the navigation is kept per set of classes, so is the index.
 * Web-standard only.
 */
import { MEMBERS_CLASS } from '@ctcstack/ctcdocs-core/access-configuration';

import {
  buildAgentIndex,
  renderSectionIndex,
  renderSiteIndex,
  type AgentIndexSite,
  type IndexedDocument,
  type NavigationItem,
} from '../../lib/agent-index.js';
import type { ReaderNavigation } from './navigation.js';
import type { StoreView } from './view.js';

/** The reader's navigation, as the index builder reads a sidebar. */
function items(nodes: ReaderNavigation['nodes']): NavigationItem[] {
  return nodes.map((node) =>
    node.kind === 'group'
      ? { label: node.label, items: items(node.entries), page: node.folderPage }
      : { slug: node.href.slice(1, -1) },
  );
}

/** The indexes written for each reader's navigation, by path. */
const written = new WeakMap<
  ReaderNavigation,
  Map<string, string | undefined>
>();

/**
 * The index at `path`, `/llms.txt` or a top-level folder's, for the reader
 * whose navigation is `navigation`, or `undefined` when they may read
 * nothing in that folder.
 */
export function agentIndex(
  view: StoreView,
  navigation: ReaderNavigation,
  site: AgentIndexSite,
  path: string,
): string | undefined {
  let byPath = written.get(navigation);
  if (byPath === undefined) {
    byPath = new Map();
    written.set(navigation, byPath);
  }
  if (!byPath.has(path)) {
    byPath.set(path, write(view, navigation, site, path));
  }
  return byPath.get(path);
}

function write(
  view: StoreView,
  navigation: ReaderNavigation,
  site: AgentIndexSite,
  path: string,
): string | undefined {
  /*
   * Only the documents the navigation links: the builder files a document
   * it is given but finds in no group at the end, so giving it any other
   * would name it.
   */
  const documents = new Map<string, IndexedDocument>();
  for (const link of navigation.links) {
    const address = link.href.slice(1, -1);
    const entry = view.indexed.get(address);
    if (entry !== undefined) {
      documents.set(address, {
        title: entry.title,
        description: entry.description,
        format: entry.format,
        // Every listed document is one the reader reads: described.
        classId: MEMBERS_CLASS,
      });
    }
  }
  const sections = buildAgentIndex(
    items(navigation.nodes),
    documents,
    (trail, group) =>
      trail.length === 1 &&
      typeof group === 'object' &&
      typeof group.page === 'string'
        ? group.page
        : undefined,
  );
  if (path === '/llms.txt') {
    return renderSiteIndex(site, sections);
  }
  const section = sections.find((found) => found.indexPath === path);
  return section === undefined
    ? undefined
    : renderSectionIndex(site, section, MEMBERS_CLASS);
}
