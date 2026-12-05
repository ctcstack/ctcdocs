import type { AccessFinding } from '@ctcstack/ctcdocs-core';
import type { Element, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { toString as hastToString } from 'hast-util-to-string';
import { describe, expect, it } from 'vitest';

import type { HealthReport, SyncState } from './content-health-data.js';
import {
  contentHealthBody,
  type ContentHealthInput,
} from './content-health-page.js';
import { STARLIGHT_ICONS, starlightIcon } from './starlight-icons.js';

/** Closes a quoted attribute, then opens an element, if set as markup. */
const HOSTILE = '"><img src=x onerror=alert(1)>';

const report: HealthReport = {
  schemaVersion: 2,
  checks: [
    {
      code: 'empty-document',
      severity: 'fix',
      title: 'The document is empty',
      action: 'Write it, or move it out',
      instruction: 'Write the content.',
    },
  ],
  summary: {
    documents: 2,
    inspected: 1,
    conforming: 0,
    severity: { fix: 1, convention: 0, note: 0 },
    checks: {},
  },
  documents: [
    {
      id: 'doc-a',
      slug: 'handbook/alpha',
      name: 'Alpha',
      title: HOSTILE,
      // A section name is set in an attribute too.
      folderPath: [HOSTILE],
      lastEditedBy: 'Avery',
      source: null,
      issues: [{ check: 'empty-document' }],
    },
  ],
};

const state: SyncState = {
  generatedAt: '2026-02-10T06:00:00.000Z',
  summary: {
    published: { googleDocs: 1, pdfs: 0, sheets: 0, media: 0 },
    conversion: { markdown: 1, html: 0 },
    notPublished: 0,
    outOfDate: 0,
    incomplete: 0,
    notes: 0,
  },
  reasons: [],
  unpublished: [],
  ignoredFolders: [],
  noteKinds: [],
  notes: [],
};

const finding: AccessFinding = {
  code: 'folder-without-rule',
  folder: 'folder-1',
  name: 'Finance',
  trail: ['Finance'],
  documents: 2,
} as AccessFinding;

const input = (overrides: Partial<ContentHealthInput>): ContentHealthInput => ({
  report,
  state,
  insights: false,
  accessFindings: [],
  rootFolderId: 'root',
  ...overrides,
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

describe('contentHealthBody', () => {
  it('says the report comes with the next sync when there is none', () => {
    const tree = parse(
      contentHealthBody(input({ report: undefined, state: undefined })),
    );

    expect(hastToString(tree)).toContain(
      'The next sync writes the report this page is built from.',
    );
    expect(select(tree, (node) => node.tagName === 'insights-report')).toEqual(
      [],
    );
    const withInsights = parse(
      contentHealthBody(
        input({ report: undefined, state: undefined, insights: true }),
      ),
    );
    const [frame] = select(
      withInsights,
      (node) => node.properties.id === 'not-found',
    );
    expect(frame?.properties.hidden).toBe(true);
  });

  it('sets every text from the reports as text, never as markup', () => {
    const html = contentHealthBody(input({}));

    expect(html).not.toContain(HOSTILE);
    const tree = parse(html);
    expect(select(tree, (node) => node.tagName === 'img')).toEqual([]);
    expect(hastToString(tree)).toContain(HOSTILE);
  });

  it('leads with the most urgent task and links each file to its source', () => {
    const tree = parse(contentHealthBody(input({})));

    const [title] = select(
      tree,
      (node) => node.properties.id === 'health-overview-title',
    );
    expect(title && hastToString(title)).toBe('1 file to fix now');
    const [source] = select(tree, (node) =>
      String(node.properties.href).startsWith(
        'https://docs.google.com/document/d/doc-a/',
      ),
    );
    expect(source?.properties.rel).toEqual(['noopener', 'noreferrer']);
    expect(hastToString(tree)).toContain(
      '1 documents have not been inspected yet.',
    );
  });

  it('links a folder without a rule to its place in the access review', () => {
    const tree = parse(contentHealthBody(input({ accessFindings: [finding] })));

    const [link] = select(
      tree,
      (node) =>
        node.tagName === 'a' &&
        String(node.properties.href).endsWith('#folder-folder-1'),
    );
    expect(link && hastToString(link)).toBe('Finance');
  });
});

describe('starlightIcon', () => {
  it('draws every path of an icon side by side, as Starlight does', () => {
    const icon = starlightIcon('rocket', '1rem', 'extra');
    const paths = icon.children.filter(
      (child) => child.type === 'element' && child.tagName === 'path',
    );

    expect(STARLIGHT_ICONS.rocket.split('<path')).toHaveLength(3);
    expect(paths).toHaveLength(2);
    expect(icon.properties).toMatchObject({
      ariaHidden: 'true',
      className: ['sl-icon', 'extra'],
      style: '--kb-icon-size: 1rem;',
    });
  });
});
