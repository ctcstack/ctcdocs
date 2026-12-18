/**
 * GFM's literal autolinks (`www.example.com` becoming a link), found block by
 * block instead of over the whole tree.
 *
 * `mdast-util-gfm-autolink-literal` finds them with `mdast-util-find-and-replace`
 * over the root, which, for every text node, looks up the position of each of
 * its ancestors among that ancestor's siblings. The position of a paragraph
 * among the root's children is a scan of them, so a document of many blocks
 * takes time that grows with the square of their number. The same transform
 * applied to each block that holds text sees the same text nodes, under no
 * link, and makes the same links: no container of blocks can be a link.
 *
 * The transform is the one `remark-gfm` registered, found by what its
 * extension handles (the `literalAutolink` token), not by comparison with an
 * imported copy: a project whose install holds two versions of
 * `mdast-util-gfm-autolink-literal` registers the other one.
 */
import type { Nodes, Root } from 'mdast';
import type { Processor } from 'unified';

/** Nodes whose children are blocks; every other node is searched whole. */
const BLOCK_CONTAINERS = new Set<string>([
  'blockquote',
  'footnoteDefinition',
  'list',
  'listItem',
  'root',
  'table',
  'tableRow',
]);

type Transform = (tree: Root) => unknown;

/** The part of a `mdast-util-from-markdown` extension this plugin reads. */
interface Extension {
  enter?: Record<string, unknown>;
  transforms?: Transform[];
}

/** The micromark token GFM's literal autolinks are parsed into. */
const AUTOLINK_TOKEN = 'literalAutolink';

function isAutolinkExtension(extension: Extension): boolean {
  return (
    extension.enter !== undefined &&
    Object.hasOwn(extension.enter, AUTOLINK_TOKEN)
  );
}

function blockByBlock(transform: Transform): Transform {
  return (tree) => {
    const pending: Nodes[] = [tree];
    while (pending.length > 0) {
      const node = pending.pop() as Nodes;
      if (BLOCK_CONTAINERS.has(node.type) && 'children' in node) {
        // One by one: spreading tens of thousands of arguments overflows.
        for (const child of node.children) {
          pending.push(child);
        }
      } else {
        // The transform reads only the tree it is given.
        transform(node as unknown as Root);
      }
    }
    return undefined;
  };
}

/**
 * A unified plugin, used after `remark-gfm`, that replaces its autolink
 * transform with one applied block by block. It fails unless it finds exactly
 * one extension handling literal autolinks, holding exactly one transform, so
 * a changed dependency cannot drop it or replace the wrong one quietly.
 */
export function linearAutolinkLiterals(this: Processor): void {
  const extensions = (this.data('fromMarkdownExtensions') ?? []).flat();
  let replaced = 0;
  for (const extension of extensions as Extension[]) {
    if (!isAutolinkExtension(extension)) {
      continue;
    }
    const transforms = extension.transforms ?? [];
    if (transforms.length !== 1) {
      throw new Error(
        `Expected the GFM autolink extension to hold one transform, found ${transforms.length}.`,
      );
    }
    transforms[0] = blockByBlock(transforms[0] as Transform);
    replaced += 1;
  }
  if (replaced !== 1) {
    throw new Error(
      `Expected one GFM autolink transform to replace, found ${replaced}.`,
    );
  }
}
