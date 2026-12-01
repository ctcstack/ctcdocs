/**
 * A page's Markdown is parsed once and its tree handed to every step that
 * reads it. Each reader must find in the tree what it finds in the text, and
 * none may change the tree the next reader gets.
 */
import { describe, expect, it } from 'vitest';

import { archiveLinks } from '../generation/archive-links.js';
import { findNearDuplicates, shingles } from '../generation/near-duplicates.js';
import { documentLinks } from '../links/document-links.js';
import { findBrokenInternalLinks } from '../links/validate-internal-links.js';
import {
  collectMarkdownImageUrls,
  collectMarkdownLinkUrls,
} from './analyze-markdown.js';
import { parseMarkdown } from './parse-markdown.js';

const SITE = ['https://docs.example.com'];

const body = `<!-- Generated from Google Drive. -->

# Plan

The quarterly plan links [the budget](../budget/), a
[reference][ref] and <https://docs.example.com/team/roles/>.

![A chart](../_assets/doc-plan/image-001.png)
![A diagram][diagram]

<table><tr><td><a href="https://drive.google.com/file/d/archive-1/view">Archive</a>
<img src="../_assets/doc-plan/image-002.png" alt="Inline"></td></tr></table>

| Step | Owner |
| ---- | ----- |
| Draft the plan with every team lead in the first week | Finance |

[ref]: https://docs.google.com/document/d/doc-other/edit
[diagram]: ../_assets/doc-plan/image-003.png
`;

const other = `# Copy

Draft the plan with every team lead in the first week of the quarter, then
review the plan with every team lead in the second week of the quarter.
`;

describe('a parsed body', () => {
  it('reads as its Markdown in every reader', () => {
    const tree = parseMarkdown(body);

    expect(collectMarkdownImageUrls(tree)).toEqual(
      collectMarkdownImageUrls(body),
    );
    expect(collectMarkdownLinkUrls(tree)).toEqual(
      collectMarkdownLinkUrls(body),
    );
    expect(documentLinks(tree, SITE)).toEqual(documentLinks(body, SITE));
    expect(shingles(tree)).toEqual(shingles(body));
    expect(
      findNearDuplicates(
        new Map([
          ['a', parseMarkdown(other)],
          ['b', parseMarkdown(`${other}\nOne more line.\n`)],
        ]),
      ),
    ).toEqual(
      findNearDuplicates(
        new Map([
          ['a', other],
          ['b', `${other}\nOne more line.\n`],
        ]),
      ),
    );
    expect(
      archiveLinks(
        new Map([['doc-plan', tree]]),
        new Set(['archive-1']),
        new Set(),
        SITE,
      ),
    ).toEqual(
      archiveLinks(
        new Map([['doc-plan', body]]),
        new Set(['archive-1']),
        new Set(),
        SITE,
      ),
    );
    expect(
      findBrokenInternalLinks([{ body: tree, stableSlug: 'team/plan' }]),
    ).toEqual(findBrokenInternalLinks([{ body, stableSlug: 'team/plan' }]));
  });

  it('is left as it was by every reader', () => {
    const tree = parseMarkdown(body);
    const before = structuredClone(tree);

    collectMarkdownImageUrls(tree);
    collectMarkdownLinkUrls(tree);
    documentLinks(tree, SITE);
    shingles(tree);
    findNearDuplicates(new Map([['doc-plan', tree]]));
    archiveLinks(
      new Map([['doc-plan', tree]]),
      new Set(['archive-1']),
      new Set(),
      SITE,
    );
    findBrokenInternalLinks([{ body: tree, stableSlug: 'team/plan' }]);

    expect(tree).toEqual(before);
  });
});
