import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type {
  HealthDocument,
  HealthReport,
  SyncState,
  UnpublishedItem,
} from './content-health-data.js';
import {
  buildHealthView,
  describeStrayLetters,
  markStrayLetters,
  priorityOf,
  RANKED_CODES,
  strayLetters,
  type HealthView,
} from './content-health-view.js';

const document = (
  id: string,
  folderPath: string[],
  checks: string[],
): HealthDocument => ({
  id,
  slug: `docs/${id}`,
  name: `Name ${id}`,
  title: `Title ${id}`,
  folderPath,
  source: null,
  issues: checks.map((check) => ({ check })),
});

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
    {
      code: 'heading-from-another-document',
      severity: 'fix',
      title: "The document opens with another document's title",
      instruction: 'Replace it.',
    },
    {
      code: 'title-missing',
      severity: 'convention',
      title: 'The document has no title line',
      instruction: 'Add one.',
    },
    {
      code: 'file-name-underscores',
      severity: 'note',
      title: 'The file name uses underscores',
      instruction: 'Use spaces.',
    },
  ],
  summary: {
    documents: 3,
    inspected: 3,
    severity: { fix: 1, convention: 2, note: 1 },
    checks: {},
  },
  documents: [
    document(
      'a',
      ['Handbook', 'Onboarding'],
      ['empty-document', 'title-missing'],
    ),
    document('b', ['Runbooks'], ['file-name-underscores']),
    document('c', [], ['title-missing']),
  ],
};

const unpublishedItem = (
  id: string,
  reason: string,
  status: UnpublishedItem['status'],
): UnpublishedItem => ({
  id,
  name: `File ${id}`,
  folderPath: ['Runbooks'],
  type: 'Word document',
  status,
  reason,
  sourceUrl: `https://drive.google.com/file/d/${id}/view`,
});

const state: SyncState = {
  generatedAt: '2026-03-04T05:06:07.000Z',
  summary: {
    published: { googleDocs: 4, pdfs: 1 },
    conversion: { markdown: 2, html: 1 },
    notPublished: 1,
    outOfDate: 0,
    incomplete: 1,
    notes: 2,
  },
  reasons: [
    {
      code: 'download-restricted',
      title: 'Downloading is turned off for the file',
      action: 'Allow downloading',
      instruction: 'Turn it back on.',
    },
    {
      code: 'pdf-no-text',
      title: 'Search cannot read the PDF',
      action: 'Replace with a PDF with text',
      instruction: 'Replace it.',
    },
    {
      code: 'word-file',
      title: 'Word and text files',
      action: 'Save as Google Docs',
      instruction: 'Save each as a Google Doc.',
    },
  ],
  unpublished: [
    unpublishedItem('w', 'word-file', 'not-published'),
    unpublishedItem('p', 'pdf-no-text', 'incomplete'),
  ],
  ignoredFolders: [{ id: 'f', name: 'Archive', folderPath: ['Old'], items: 4 }],
  noteKinds: [
    {
      code: 'image-undescribed',
      title: 'An image has no description',
      action: 'Add alt text',
      instruction: 'Describe it.',
    },
    {
      code: 'a-note-from-a-newer-sync',
      title: 'Something new',
      action: 'Do the new thing',
      instruction: 'Do it.',
    },
  ],
  notes: [
    {
      id: 'b',
      name: 'Name b',
      folderPath: ['Runbooks'],
      type: 'Google Doc',
      sourceUrl: 'https://docs.google.com/document/d/b/edit',
      slug: 'docs/b',
      note: 'image-undescribed',
    },
    {
      id: 'c',
      name: 'Name c',
      folderPath: [],
      type: 'Google Doc',
      sourceUrl: 'https://docs.google.com/document/d/c/edit',
      slug: 'docs/c',
      note: 'a-note-from-a-newer-sync',
    },
  ],
};

const tier = (view: HealthView, id: string) =>
  view.tiers.find((candidate) => candidate.level.id === id);

describe('content health priorities', () => {
  it('ranks a code by its own entry before its severity', () => {
    expect(priorityOf('export-too-large')).toBe('fix-now');
    expect(priorityOf('heading-skips-level', 'note')).toBe('improve');
    expect(priorityOf('file-name-spaces', 'note')).toBe('tidy-up');
  });

  it('puts a document held back for a secret first, under "Fix now" (ADR-056)', () => {
    const held = {
      ...unpublishedItem('k', 'secret-found', 'out-of-date'),
      detail: 'generic-api-key at line 12',
    };
    const view = buildHealthView(undefined, {
      ...state,
      reasons: [
        ...state.reasons,
        {
          code: 'secret-found',
          title: 'The document holds what looks like a password or key',
          action: 'Remove it, and change it if real',
          instruction: 'Remove it.',
        },
      ],
      unpublished: [...state.unpublished, held],
    });

    expect(view.tiers[0]?.level.id).toBe('fix-now');
    const group = tier(view, 'fix-now')?.groups.find(
      (candidate) => candidate.code === 'secret-found',
    );
    expect(group?.entries).toEqual([
      expect.objectContaining({ kind: 'unpublished', item: held }),
    ]);
  });

  it('ranks an unknown check by its severity, and anything else as an improvement', () => {
    expect(priorityOf('a-new-fix', 'fix')).toBe('fix-now');
    expect(priorityOf('a-new-note')).toBe('improve');
  });

  it('ranks every code the fixture reports list in their catalogs', () => {
    const read = (file: string) =>
      JSON.parse(
        readFileSync(
          fileURLToPath(
            new URL(`../../../fixtures/project/data/${file}`, import.meta.url),
          ),
          'utf8',
        ),
      ) as {
        checks?: Array<{ code: string }>;
        reasons?: Array<{ code: string }>;
        noteKinds?: Array<{ code: string }>;
      };
    const titles = read('title-report.json');
    const sync = read('latest-sync-report.json');
    const codes = [
      ...(titles.checks ?? []),
      ...(sync.reasons ?? []),
      ...(sync.noteKinds ?? []),
    ].map((entry) => entry.code);

    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((code) => !RANKED_CODES.includes(code))).toEqual([]);
  });
});

describe('content health view', () => {
  const view = buildHealthView(report, state);

  it('puts each group under its priority, files off the site first', () => {
    expect(
      view.tiers.map((entry) => [
        entry.level.id,
        entry.groups.map((group) => group.id),
        entry.tasks,
      ]),
    ).toEqual([
      ['fix-now', ['check-empty-document'], 1],
      [
        'fix-next',
        ['not-on-the-site-pdf-no-text', 'not-on-the-site-word-file'],
        2,
      ],
      [
        'improve',
        ['notes-image-undescribed', 'notes-a-note-from-a-newer-sync'],
        2,
      ],
      ['tidy-up', ['check-file-name-underscores'], 1],
    ]);
  });

  it('leaves out an archive a document links to, as no work', () => {
    const linked = buildHealthView(report, {
      ...state,
      reasons: [
        ...state.reasons,
        {
          code: 'archive-linked',
          title: 'Archives a document links to',
          action: 'Nothing to do',
          instruction: 'Nothing needs fixing.',
        },
      ],
      unpublished: [
        ...state.unpublished,
        unpublishedItem('z', 'archive-linked', 'not-published'),
      ],
    });

    expect(linked.tiers).toEqual(view.tiers);
    expect(linked.files).toEqual(view.files);
  });

  it('lists the checks that found nothing under their priority', () => {
    expect(tier(view, 'fix-now')?.clear).toEqual([
      {
        code: 'download-restricted',
        title: 'Downloading is turned off for the file',
      },
      {
        code: 'heading-from-another-document',
        title: "The document opens with another document's title",
      },
    ]);
    expect(tier(view, 'fix-next')?.clear).toEqual([]);
  });

  it('keeps the short action a group has, and leaves it out when it has none', () => {
    const [empty] = tier(view, 'fix-now')?.groups ?? [];
    expect(empty?.action).toBe('Write it, or move it out');
    const [underscores] = tier(view, 'tidy-up')?.groups ?? [];
    expect(underscores).not.toHaveProperty('action');
  });

  it('counts files by their most urgent task', () => {
    // Published: 4 Google Docs and a PDF; the Word file is not on the site,
    // and the incomplete PDF already counts among the published.
    expect(view.files).toEqual({
      total: 6,
      byPriority: { 'fix-now': 1, 'fix-next': 2, improve: 2, 'tidy-up': 0 },
      good: 1,
    });
    expect(view.onSite).toEqual({ published: 5, total: 6 });
  });

  it('leaves out the convention an earlier version checked, which no project took up', () => {
    const codes = view.tiers.flatMap((entry) => [
      ...entry.groups.map((group) => group.code),
      ...entry.clear.map((check) => check.code),
    ]);
    expect(codes).not.toContain('title-missing');
  });

  it('offers every section as a filter, and no owner a project does not ask for', () => {
    expect(view.sections).toEqual(['General', 'Handbook', 'Old', 'Runbooks']);
    expect(view.owners).toEqual([]);
    expect(view.owned).toBeUndefined();
    expect(view.ignoredFolders).toHaveLength(1);
    expect(tier(view, 'fix-now')?.groups[0]?.entries[0]).not.toHaveProperty(
      'owner',
    );
  });

  it('files each task under who answers for its document', () => {
    const owned = buildHealthView(report, {
      ...state,
      owners: { a: 'Kim', b: null, c: 'Alex', d: null },
    });

    // Everyone with a task is a choice; the count is of every document.
    expect(owned.owners).toEqual(['Alex', 'Kim']);
    expect(owned.owned).toEqual({ documents: 4, withoutOwner: 2 });
    const owners = owned.tiers.flatMap((entry) =>
      entry.groups.flatMap((group) =>
        group.entries.map((item) => [item.fileId, item.owner]),
      ),
    );
    expect(owners).toEqual([
      ['a', 'Kim'],
      // A PDF and a Word file have no header to name one in.
      ['p', undefined],
      ['w', undefined],
      ['b', null],
      ['c', 'Alex'],
      ['b', null],
    ]);
  });

  it('files a document the site does not show under the owner its list names', () => {
    const listed = state.unpublished.map((item, index) => ({
      ...item,
      owner: index === 0 ? 'Sam' : null,
    }));
    const owned = buildHealthView(undefined, {
      ...state,
      owners: { a: 'Kim' },
      unpublished: listed,
      notes: [],
    });

    expect(owned.owners).toContain('Sam');
    expect(owned.unowned).toBe(true);
    // They are not on the site, so they are not counted among its documents.
    expect(owned.owned).toEqual({ documents: 1, withoutOwner: 0 });
  });

  it('counts a group of duplicates as one task, and each of its files', () => {
    const duplicates = buildHealthView(undefined, {
      ...state,
      owners: { x: 'Kim', y: null },
      reasons: [],
      unpublished: [],
      noteKinds: [
        {
          code: 'document-near-duplicate',
          title: 'Documents hold the same text',
          action: 'Keep one, link to it',
          instruction: 'Keep one.',
        },
      ],
      notes: [
        {
          id: 'x',
          name: 'Plan',
          folderPath: ['Handbook'],
          type: 'Google Docs',
          sourceUrl: 'https://docs.google.com/document/d/x/edit',
          note: 'document-near-duplicate',
          others: [
            {
              id: 'y',
              name: 'Plan again',
              folderPath: ['Sales'],
              sourceUrl: 'https://docs.google.com/document/d/y/edit',
            },
          ],
        },
      ],
    });

    expect(tier(duplicates, 'fix-now')?.tasks).toBe(1);
    expect(duplicates.files?.byPriority['fix-now']).toBe(2);
    expect(duplicates.sections).toEqual(['Handbook', 'Old', 'Sales']);
    expect(tier(duplicates, 'fix-now')?.groups[0]?.entries[0]).toMatchObject({
      owner: 'Kim',
      others: [{ fileId: 'y', section: 'Sales', owner: null }],
    });
  });

  it('reads either report alone, and neither', () => {
    const titlesOnly = buildHealthView(report, undefined);
    expect(titlesOnly.files?.total).toBe(3);
    expect(titlesOnly.onSite).toBeUndefined();

    const syncOnly = buildHealthView(undefined, state);
    expect(syncOnly.files?.good).toBe(6 - 4);

    const none = buildHealthView(undefined, undefined);
    expect(none.files).toBeUndefined();
    expect(none.tiers.every((entry) => entry.tasks === 0)).toBe(true);
  });
});

describe('stray letters', () => {
  it('reads the letters the sync names, and how many it left out', () => {
    expect(
      strayLetters(
        'U+0421 Cyrillic at character 1, U+043E Cyrillic at character 4, 2 more',
      ),
    ).toEqual({
      letters: [
        { position: 1, character: 'С', script: 'Cyrillic' },
        { position: 4, character: 'о', script: 'Cyrillic' },
      ],
      more: 2,
    });
  });

  it('leaves text in any other form alone', () => {
    expect(strayLetters('Something else entirely')).toBeUndefined();
    expect(strayLetters('2 more')).toBeUndefined();
    expect(
      strayLetters(
        'U+0421 Cyrillic at character 1, 2 more, U+0421 Cyrillic at character 3',
      ),
    ).toBeUndefined();
  });

  it('says which letters, in words', () => {
    expect(
      describeStrayLetters({
        letters: [{ position: 1, character: 'С', script: 'Cyrillic' }],
        more: 0,
      }),
    ).toBe('Letter 1, “С”, is Cyrillic.');
    expect(
      describeStrayLetters({
        letters: [
          { position: 2, character: 't', script: 'Latin' },
          { position: 5, character: 'о', script: 'Cyrillic' },
        ],
        more: 3,
      }),
    ).toBe('Letter 2, “t”, is Latin; letter 5, “о”, is Cyrillic; and 3 more.');
  });

  it('marks a letter only where the line has it', () => {
    // The Cyrillic С opens the line; the Latin C in "Cab" is left alone.
    expect(
      markStrayLetters('Сity Cab', [
        { position: 1, character: 'С', script: 'Cyrillic' },
        { position: 6, character: 'С', script: 'Cyrillic' },
      ]),
    ).toEqual([
      { text: 'С', stray: true },
      { text: 'ity Cab', stray: false },
    ]);
  });
});
