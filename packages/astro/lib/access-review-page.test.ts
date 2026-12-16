import {
  accessFindings,
  type AccessConfiguration,
  computeAccessModel,
  parseCorpusStructure,
} from '@ctcstack/ctcdocs-core';
import type { Element, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { toString as hastToString } from 'hast-util-to-string';
import { describe, expect, it } from 'vitest';

import { accessReviewBody } from './access-review-page.js';
import { buildAccessReview } from './access-review-view.js';

/** Closes a quoted attribute, then opens an element, if set as markup. */
const HOSTILE = '"><img src=x onerror=alert(1)>';

const corpus = parseCorpusStructure({
  rootFolderId: 'root',
  folders: {
    root: {
      googleParentId: null,
      googleName: 'Shared',
      displayLabel: 'Shared',
    },
    reference: {
      googleParentId: 'root',
      googleName: 'Reference',
      displayLabel: 'Reference',
      stableSlug: 'reference',
    },
    loose: {
      googleParentId: 'root',
      googleName: HOSTILE,
      displayLabel: HOSTILE,
      stableSlug: 'loose',
    },
  },
  documents: {
    api: {
      googleParentId: 'reference',
      stableSlug: 'reference/api',
      displayTitle: 'API',
    },
    // Moved here from where writers alone read it: it keeps them.
    tone: {
      googleParentId: 'reference',
      stableSlug: 'reference/tone',
      displayTitle: 'Tone',
      publishedReaders: ['writers@example.com'],
      readersHeld: { chain: ['reference', 'root'], rules: '0123456789abcdef' },
    },
    notes: {
      googleParentId: 'loose',
      stableSlug: 'loose/notes',
      displayTitle: 'Notes',
    },
  },
});

const access: AccessConfiguration = {
  admins: ['admins@example.com'],
  rules: [
    {
      folder: 'reference',
      label: 'Reference',
      readers: ['engineering@example.com', 'writers@example.com'],
    },
  ],
};

const review = buildAccessReview({
  access,
  model: computeAccessModel(access, corpus),
  corpus,
  findings: accessFindings(access, corpus),
  order: new Map(),
  folderPages: new Set(['reference']),
});

const parse = (html: string): Root => fromHtml(html, { fragment: true });

function select(tree: Root | Element, test: (node: Element) => boolean) {
  const found: Element[] = [];
  const walk = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type === 'element') {
        if (test(child)) {
          found.push(child);
        }
        walk(child);
      }
    }
  };
  walk(tree);
  return found;
}

describe('accessReviewBody', () => {
  it('says every member reads everything when the site has no rules', () => {
    const tree = parse(accessReviewBody({ review: undefined, mcp: false }));

    expect(hastToString(tree)).toBe(
      'This site has no access rules: every signed-in member reads every document.',
    );
    const [root] = select(tree, (node) => node.tagName === 'access-review');
    expect(root?.properties.dataAdmins).toBeUndefined();
  });

  it('says Drive decides when access comes from Drive, and lists no rule', () => {
    const tree = parse(
      accessReviewBody({ review: undefined, mcp: false, fromDrive: true }),
    );

    expect(hastToString(tree)).toBe(
      'Google Drive decides who reads each document: a signed-in member reads here what Drive lets them open. Review who has access in Drive.',
    );
  });

  it('sets every name from Drive as text, never as markup', () => {
    // In a quoted attribute `<` is text; only a quote could end it.
    const tree = parse(accessReviewBody({ review, mcp: false }));
    expect(select(tree, (node) => node.tagName === 'img')).toEqual([]);
    expect(hastToString(tree)).toContain(HOSTILE);
  });

  it('names the admin groups, the narrower document and the rule to add', () => {
    const tree = parse(accessReviewBody({ review, mcp: false }));
    const text = hastToString(tree);

    const [root] = select(tree, (node) => node.tagName === 'access-review');
    expect(root?.properties.dataAdmins).toBe('admins@example.com');
    expect(text).toContain(
      'Tone has fewer readers than its folder. It moved here and keeps the readers it had, writers@example.com,',
    );
    const [snippet] = select(tree, (node) => node.tagName === 'pre');
    expect(snippet && hastToString(snippet)).toBe(
      `{ "folder": "loose", "label": ${JSON.stringify(HOSTILE)}, "readers": [] }`,
    );
    expect(text).toContain('Who may read each folder on this site, by Google');
  });

  it('says the rules decide the MCP server too when the site has one', () => {
    const text = hastToString(parse(accessReviewBody({ review, mcp: true })));

    expect(text).toContain(
      'Who may read each folder on this site, and through its MCP server, by Google group.',
    );
    expect(text).toContain(
      'These rules decide what this site and its MCP server serve.',
    );
  });
});
