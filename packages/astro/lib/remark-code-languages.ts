import type { Root } from 'mdast';
import { visit } from 'unist-util-visit';

import { CODE_LANGUAGES, PLAIN_CODE_LANGUAGES } from './code-languages.js';

const KNOWN = new Set([
  ...Object.keys(CODE_LANGUAGES),
  ...PLAIN_CODE_LANGUAGES,
]);

/**
 * Shows a code block in a language the platform does not highlight as plain
 * text (`CODE_LANGUAGES`): its language is dropped, and its text and the
 * rest of its fence's line stay. The build and the publisher run it alike,
 * so a block looks the same whichever of them drew it.
 */
export function remarkCodeLanguages(): (tree: Root) => void {
  return (tree) => {
    visit(tree, 'code', (node) => {
      if (typeof node.lang === 'string' && !KNOWN.has(node.lang)) {
        node.lang = null;
      }
    });
  };
}
