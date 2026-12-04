/**
 * A store project's `llms.txt` indexes (ADR-033, ADR-053): the site's and
 * each top-level folder's, of the documents a reader may read, written by
 * the same code that writes a Git project's (lib/agent-index.ts) from the
 * reader's navigation, so agents read the order readers see.
 *
 * Every document listed is one the reader may read, so each is described.
 * No title or description of one they may not read appears. Web-standard
 * only.
 */
import { MEMBERS_CLASS } from '@ctcstack/ctcdocs-core';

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
      ? { label: node.label, items: items(node.entries) }
      : { slug: node.href.slice(1, -1) },
  );
}

/**
 * The indexes written for each reader's navigation, which is kept per set
 * of classes until the map changes, by path: they are the same text for
 * every reader of that set.
 */
const written = new WeakMap<
  ReaderNavigation,
  Map<string, string | undefined>
>();

/**
 * The index at `path`, `/llms.txt` or a top-level folder's, for the reader
 * whose navigation is `navigation`, or `undefined` when they may read
 * nothing in that folder. `mayRead` must be the test that navigation was
 * drawn with.
 */
export function agentIndex(
  view: StoreView,
  navigation: ReaderNavigation,
  mayRead: (cls: string) => boolean,
  site: AgentIndexSite,
  path: string,
): string | undefined {
  let byPath = written.get(navigation);
  if (byPath === undefined) {
    byPath = new Map();
    written.set(navigation, byPath);
  }
  if (!byPath.has(path)) {
    byPath.set(path, write(view, navigation, mayRead, site, path));
  }
  return byPath.get(path);
}

function write(
  view: StoreView,
  navigation: ReaderNavigation,
  mayRead: (cls: string) => boolean,
  site: AgentIndexSite,
  path: string,
): string | undefined {
  // Every listed document is one the reader reads, so the index's class.
  const documents = new Map<string, IndexedDocument>();
  for (const [address, entry] of view.indexed) {
    if (mayRead(entry.class)) {
      documents.set(address, {
        title: entry.title,
        description: entry.description,
        format: entry.format,
        classId: MEMBERS_CLASS,
      });
    }
  }
  const sections = buildAgentIndex(
    items(navigation.nodes),
    documents,
    (trail) =>
      trail.length === 1 ? view.sections.get(trail[0] ?? '') : undefined,
  );
  if (path === '/llms.txt') {
    return renderSiteIndex(site, sections);
  }
  const section = sections.find((found) => found.indexPath === path);
  return section === undefined
    ? undefined
    : renderSectionIndex(site, section, MEMBERS_CLASS);
}
