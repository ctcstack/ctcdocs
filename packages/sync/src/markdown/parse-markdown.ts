/**
 * A page's Markdown parsed the way the sync writes it: GitHub-flavoured.
 *
 * A run reads one body several ways — its links, its images, its words — and
 * parsing is most of that time, so a step parses each body once and hands the
 * tree to every reader. The readers only read: none changes the tree it is
 * given, so the next one sees what the text says.
 */
import type { Root } from 'mdast';
import { linearAutolinkLiterals } from '@ctcstack/ctcdocs-core';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(linearAutolinkLiterals);

export function parseMarkdown(source: string): Root {
  return processor.parse(source) as Root;
}

/** The tree of `markdown`, parsing it unless it already is one. */
export function markdownTree(markdown: string | Root): Root {
  return typeof markdown === 'string' ? parseMarkdown(markdown) : markdown;
}
