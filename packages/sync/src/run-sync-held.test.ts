/**
 * A document that cannot be published for a reason of its own is held back,
 * and the rest of the corpus is published without it (ADR-026).
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createDocumentSecretScan } from './automation/scan-generated-diff.js';
import type { SyncReport } from './generation/sync-report.js';
import {
  GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  type DriveItem,
} from './google/drive-types.js';
import { GoogleApiError } from './google/google-api-error.js';
import { buildInventorySelection } from './inventory/inventory-graph.js';
import { createInventoryReport } from './inventory/inventory-report.js';
import type { SyncManifest } from './manifest.js';
import { createSyncContext, type SyncContext } from './project-context.js';
import type { RunSyncDependencies, RunSyncOptions } from './run-sync.js';
import {
  testSiteConfiguration,
  testSyncContext,
} from './test-support/project-fixture.js';
import {
  driveItem,
  firstTimestamp,
  runSync,
  secondTimestamp,
  temporaryRepositories,
  testSyncConfiguration,
} from './test-support/run-sync-harness.js';

const repository = temporaryRepositories('kb-sync-held-');
const configuration = testSyncConfiguration({
  GOOGLE_IGNORED_FOLDER_IDS: 'drafts',
});

/** Runs the sync with the drafts folder ignored, as every run here does. */
const sync = (
  context: SyncContext,
  dependencies: RunSyncDependencies,
  options: Partial<RunSyncOptions> = {},
) => runSync(context, dependencies, options, configuration);

const item = (
  id: string,
  name: string,
  mimeType: string,
  parent: string,
  modifiedTime = firstTimestamp,
) => driveItem(id, name, mimeType, parent, { modifiedTime });
const folder = (id: string, name: string, parent: string) =>
  item(id, name, GOOGLE_DRIVE_FOLDER_MIME_TYPE, parent);
const document = (
  id: string,
  name: string,
  parent = 'team',
  modifiedTime = firstTimestamp,
) => item(id, name, GOOGLE_DRIVE_DOCUMENT_MIME_TYPE, parent, modifiedTime);

function inventoryOf(extra: DriveItem[]) {
  const selection = buildInventorySelection(
    [
      folder('root', 'Published', 'drive'),
      folder('team', 'Team', 'root'),
      folder('drafts', 'Drafts', 'root'),
      ...extra,
    ],
    'root',
    ['drafts'],
    ['drive'],
  );
  return {
    selection,
    report: createInventoryReport(selection, 'drive', ['drafts']),
  };
}

const tooLarge = (fileId: string) =>
  new GoogleApiError(
    'Google Drive export exceeded the 10 MB limit.',
    'export_size_limit',
    403,
    'unavailable',
    { fileId },
  );

/** Exports each document's Markdown, or fails the way the map says. */
function exporterOf(
  bodies: Record<string, string | Error>,
  calls: string[] = [],
) {
  return {
    exportMarkdown(fileId: string) {
      calls.push(fileId);
      const body = bodies[fileId];
      if (body instanceof Error) {
        return Promise.reject(body);
      }
      return Promise.resolve(new TextEncoder().encode(body ?? 'Body.\n'));
    },
  };
}

async function readJson<T>(root: string, path: string): Promise<T> {
  return JSON.parse(await readFile(resolve(root, path), 'utf8')) as T;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/*
 * A stand-in for the scanner: it reports the marker wherever it is, on the
 * line it is on. The real scanner is exercised in scan-generated-diff.
 */
const MARKER = 'stand-in-secret';
function scannerOf(scanned: string[][] = []) {
  return async (
    files: readonly {
      path: string;
      content: () => Promise<string | Uint8Array>;
    }[],
  ) => {
    scanned.push(files.map((file) => file.path));
    const findings = [];
    for (const file of files) {
      const content = await file.content();
      const text =
        typeof content === 'string'
          ? content
          : new TextDecoder().decode(content);
      const index = text.split('\n').findIndex((line) => line.includes(MARKER));
      if (index >= 0) {
        findings.push({
          ruleId: 'generic-api-key',
          path: file.path,
          line: index + 1,
          plainTextOnly: false,
        });
      }
    }
    return findings;
  };
}

describe('documents held back', () => {
  it('publishes the rest when a new document is too large to export', async () => {
    const root = await repository();
    const calls: string[] = [];
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha'),
        document('doc-huge', 'Huge'),
      ]),
      markdownExporter: exporterOf({ 'doc-huge': tooLarge('doc-huge') }, calls),
      now: () => new Date(firstTimestamp),
    });

    expect(result.report.summary).toMatchObject({
      added: 1,
      notPublished: 1,
      outOfDate: 0,
    });
    expect(result.report.unpublished).toEqual([
      {
        id: 'doc-huge',
        name: 'Huge',
        folderPath: ['Team'],
        type: 'Google Docs',
        mimeType: GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
        status: 'not-published',
        reason: 'export-too-large',
        sourceUrl: 'https://drive.google.com/open?id=doc-huge',
      },
    ]);
    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(Object.keys(manifest.documents)).toEqual(['doc-alpha']);
    expect(
      await exists(resolve(root, 'src/content/docs/_generated/doc-huge.md')),
    ).toBe(false);
    // The second pass reuses the export the first pass already made.
    expect(calls.filter((fileId) => fileId === 'doc-alpha')).toHaveLength(1);
  });

  it.each([
    [
      'stops exporting',
      {
        reason: 'export-too-large',
        name: 'Beta renamed',
        body: tooLarge('doc-beta'),
        scan: false,
      },
    ],
    [
      'gains a finding',
      {
        reason: 'secret-found',
        name: 'Beta',
        body: `Password: ${MARKER}\n`,
        scan: true,
      },
    ],
  ] as const)(
    'keeps the published version of a document that %s',
    async (_what, { reason, name, body, scan }) => {
      const root = await repository();
      const context = testSyncContext(root);
      const scanning = () => (scan ? { secretScan: scannerOf() } : {});
      await sync(context, {
        inventoryResult: inventoryOf([
          document('doc-alpha', 'Alpha'),
          document('doc-beta', 'Beta'),
        ]),
        markdownExporter: exporterOf({}),
        now: () => new Date(firstTimestamp),
        ...scanning(),
      });
      const publishedPath = resolve(
        root,
        'src/content/docs/_generated/doc-beta.md',
      );
      const published = await readFile(publishedPath, 'utf8');
      const manifestBefore = await readJson<SyncManifest>(
        root,
        'data/sync-manifest.json',
      );

      const result = await sync(context, {
        inventoryResult: inventoryOf([
          document('doc-alpha', 'Alpha', 'team', secondTimestamp),
          document('doc-beta', name, 'team', secondTimestamp),
        ]),
        markdownExporter: exporterOf({
          'doc-alpha': 'Alpha, edited.\n',
          'doc-beta': body,
        }),
        now: () => new Date(secondTimestamp),
        ...scanning(),
      });

      expect(result.report.summary).toMatchObject({
        changed: 1,
        notPublished: 0,
        outOfDate: 1,
      });
      expect(result.report.unpublished).toEqual([
        expect.objectContaining({
          id: 'doc-beta',
          name,
          status: 'out-of-date',
          reason,
          slug: 'team/beta',
          publishedVersion: firstTimestamp,
        }),
      ]);
      await expect(readFile(publishedPath, 'utf8')).resolves.toBe(published);
      const manifest = await readJson<SyncManifest>(
        root,
        'data/sync-manifest.json',
      );
      expect(manifest.documents['doc-beta']).toEqual(
        manifestBefore.documents['doc-beta'],
      );
      await expect(
        readFile(
          resolve(root, 'src/content/docs/_generated/doc-alpha.md'),
          'utf8',
        ),
      ).resolves.toContain('Alpha, edited.');
    },
  );

  it('names the owner of a held document, only for admins and once scanned', async () => {
    const header = { fields: [{ name: 'Owner' }], owner: 'Owner' };
    const openings: Record<string, string> = {
      'doc-beta': 'Owner: Kim\n',
      'doc-gamma': `Owner: ${MARKER}\n`,
    };
    const ownersWith = async (access: boolean) => {
      const root = await repository();
      const read: string[] = [];
      const { report } = await sync(
        createSyncContext(root, {
          ...testSiteConfiguration,
          contentHealth: { ...testSiteConfiguration.contentHealth, header },
          ...(access
            ? {
                access: {
                  source: 'folders',
                  admins: 'admins@example.com',
                  rules: [],
                },
              }
            : {}),
        } as typeof testSiteConfiguration),
        {
          inventoryResult: inventoryOf([
            document('doc-beta', 'Beta'),
            document('doc-gamma', 'Gamma'),
          ]),
          markdownExporter: exporterOf({
            'doc-beta': tooLarge('doc-beta'),
            'doc-gamma': tooLarge('doc-gamma'),
          }),
          documentInspector: {
            inspectDocument: () =>
              Promise.resolve({
                hasEmbeddedDrawings: false,
                hasImages: false,
                inlineObjectCount: 0,
                positionedObjectCount: 0,
                tabCount: 1,
              }),
            readOpening: (fileId) => {
              read.push(fileId);
              const content = openings[fileId] ?? '';
              return Promise.resolve([
                { paragraph: { elements: [{ textRun: { content } }] } },
              ]);
            },
          },
          now: () => new Date(firstTimestamp),
          secretScan: scannerOf(),
        },
      );
      return {
        read,
        owners: report.unpublished.map(({ id, owner }) => [id, owner]),
      };
    };

    await expect(ownersWith(true)).resolves.toEqual({
      read: ['doc-beta', 'doc-gamma'],
      owners: [
        ['doc-beta', 'Kim'],
        ['doc-gamma', undefined],
      ],
    });
    // Without access rules every reader opens the page.
    await expect(ownersWith(false)).resolves.toEqual({
      read: [],
      owners: [
        ['doc-beta', undefined],
        ['doc-gamma', undefined],
      ],
    });
  });

  it('keeps the address of a held document whose name changed', async () => {
    const root = await repository();
    const context = createSyncContext(root, {
      ...testSiteConfiguration,
      navigation: {
        ...testSiteConfiguration.navigation,
        addresses: 'follow-names',
      },
    });
    const linking =
      '[Beta](https://docs.google.com/document/d/doc-beta/edit)\n';
    await sync(context, {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha'),
        document('doc-beta', 'Beta'),
      ]),
      markdownExporter: exporterOf({ 'doc-alpha': linking }),
      now: () => new Date(firstTimestamp),
    });

    const result = await sync(context, {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha', 'team', secondTimestamp),
        document('doc-beta', 'Gamma', 'team', secondTimestamp),
      ]),
      markdownExporter: exporterOf({
        'doc-alpha': linking,
        'doc-beta': tooLarge('doc-beta'),
      }),
      now: () => new Date(secondTimestamp),
    });

    expect(result.addressesMoved).toBe(0);
    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(manifest.documents['doc-beta']?.stableSlug).toBe('team/beta');
    expect(manifest.redirects).toEqual({});
    // The link still leads to the page, through its permanent short link.
    await expect(
      readFile(
        resolve(root, 'src/content/docs/_generated/doc-alpha.md'),
        'utf8',
      ),
    ).resolves.toContain(
      `[Beta](/d/${manifest.documents['doc-beta']?.shortId}/)`,
    );
  });

  it('keeps a held document at its address when its folder is renamed', async () => {
    const root = await repository();
    const context = createSyncContext(root, {
      ...testSiteConfiguration,
      navigation: {
        ...testSiteConfiguration.navigation,
        addresses: 'follow-names',
      },
    });
    const run = (folderName: string, exporter: ReturnType<typeof exporterOf>) =>
      sync(context, {
        inventoryResult: (() => {
          const selection = buildInventorySelection(
            [
              folder('root', 'Published', 'drive'),
              folder('team', folderName, 'root'),
              document('doc-alpha', 'Alpha'),
              document('doc-beta', 'Beta'),
            ],
            'root',
            [],
            ['drive'],
          );
          return {
            selection,
            report: createInventoryReport(selection, 'drive', []),
          };
        })(),
        markdownExporter: exporter,
        now: () => new Date(secondTimestamp),
      });

    await run('Team', exporterOf({}));
    const result = await run(
      'Crew',
      exporterOf({ 'doc-beta': tooLarge('doc-beta') }),
    );

    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(manifest.documents['doc-alpha']?.stableSlug).toBe('crew/alpha');
    expect(manifest.documents['doc-beta']?.stableSlug).toBe('team/beta');
    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-beta',
        status: 'out-of-date',
        slug: 'team/beta',
      }),
    ]);
  });

  it('holds back a document whose content conversion refuses', async () => {
    const root = await repository();
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha'),
        document('doc-images', 'Images'),
      ]),
      markdownExporter: {
        ...exporterOf({ 'doc-images': '![x](https://example.com/a.png)\n' }),
        exportHtmlZip: () =>
          Promise.resolve(new TextEncoder().encode('not a zip')),
      },
      now: () => new Date(firstTimestamp),
    });

    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-images',
        status: 'not-published',
        reason: 'content-rejected',
        detail: expect.stringMatching(/ZIP/u) as unknown,
      }),
    ]);
  });

  it('still stops the whole run on a failure that is not the document’s own', async () => {
    const root = await repository();
    const run = (error: Error, options = { full: false }) =>
      sync(
        testSyncContext(root),
        {
          inventoryResult: inventoryOf([
            document('doc-alpha', 'Alpha'),
            document('doc-beta', 'Beta'),
          ]),
          markdownExporter: exporterOf({ 'doc-beta': error }),
          now: () => new Date(firstTimestamp),
        },
        { ...options },
      );

    await expect(
      run(
        new GoogleApiError('denied', 'permission', 403, 'unavailable', {
          fileId: 'doc-beta',
        }),
      ),
    ).rejects.toThrow('denied');
    await expect(
      run(
        new GoogleApiError('busy', 'server', 503, 'unavailable', {
          fileId: 'doc-beta',
        }),
      ),
    ).rejects.toThrow('busy');
    expect(await exists(resolve(root, 'data/sync-manifest.json'))).toBe(false);
  });

  it('keeps listing held documents through a targeted run', async () => {
    const root = await repository();
    const items = [
      document('doc-alpha', 'Alpha'),
      document('doc-huge', 'Huge'),
    ];
    await sync(testSyncContext(root), {
      inventoryResult: inventoryOf(items),
      markdownExporter: exporterOf({ 'doc-huge': tooLarge('doc-huge') }),
      now: () => new Date(firstTimestamp),
    });

    const targeted = await sync(
      testSyncContext(root),
      {
        inventoryResult: inventoryOf(items),
        markdownExporter: exporterOf({ 'doc-alpha': 'Edited.\n' }),
        now: () => new Date(secondTimestamp),
      },
      { fileId: 'doc-alpha' },
    );

    expect(targeted.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-huge',
        status: 'not-published',
        reason: 'export-too-large',
      }),
    ]);
  });

  it('holds back a document named with a letter from another alphabet', async () => {
    const root = await repository();
    // "Сontacts" opens with a Cyrillic С.
    const items = [
      document('doc-alpha', 'Alpha'),
      document('doc-mixed', 'Сontacts'),
    ];
    const calls: string[] = [];
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf(items),
      markdownExporter: exporterOf({}, calls),
      now: () => new Date(firstTimestamp),
    });

    expect(calls).toEqual(['doc-alpha']);
    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-mixed',
        status: 'not-published',
        reason: 'name-script',
        detail: 'U+0421 Cyrillic at character 1',
      }),
    ]);
    await expect(
      sync(
        testSyncContext(root),
        {
          inventoryResult: inventoryOf(items),
          markdownExporter: exporterOf({}),
          now: () => new Date(secondTimestamp),
        },
        { fileId: 'doc-mixed' },
      ),
    ).rejects.toMatchObject({ issues: [{ code: 'mixed_script_name' }] });
  });

  it('stops a targeted run on the document it was asked for', async () => {
    const root = await repository();
    await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([document('doc-alpha', 'Alpha')]),
      markdownExporter: exporterOf({}),
      now: () => new Date(firstTimestamp),
    });
    await expect(
      sync(
        testSyncContext(root),
        {
          inventoryResult: inventoryOf([document('doc-alpha', 'Alpha')]),
          markdownExporter: exporterOf({ 'doc-alpha': tooLarge('doc-alpha') }),
          now: () => new Date(secondTimestamp),
        },
        { fileId: 'doc-alpha' },
      ),
    ).rejects.toThrow('10 MB');
  });
});

describe('files not on the site', () => {
  const extra = [
    document('doc-alpha', 'Alpha'),
    item('sheet-budget', 'Budget.xls', 'application/vnd.ms-excel', 'team'),
    {
      ...item(
        'shortcut-plan',
        'Plan',
        'application/vnd.google-apps.shortcut',
        'root',
      ),
      shortcutDetails: {
        targetId: 'elsewhere',
        targetMimeType: GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
      },
    },
    document('doc-draft', 'Draft', 'drafts'),
    folder('drafts-old', 'Old', 'drafts'),
  ];

  it('lists unsupported files, shortcuts and ignored folders, and rewrites nothing when unchanged', async () => {
    const root = await repository();
    const run = (items: DriveItem[], timestamp: string) =>
      sync(testSyncContext(root), {
        inventoryResult: inventoryOf(items),
        markdownExporter: exporterOf({}),
        now: () => new Date(timestamp),
      });

    const first = await run(extra, firstTimestamp);
    expect(
      first.report.unpublished.map((entry) => [
        entry.id,
        entry.type,
        entry.reason,
        entry.folderPath,
      ]),
    ).toEqual([
      ['shortcut-plan', 'Shortcut to Google Docs', 'shortcut', []],
      ['sheet-budget', 'Excel 97–2003 workbook', 'spreadsheet-file', ['Team']],
    ]);
    expect(first.report.ignoredFolders).toEqual([
      { id: 'drafts', name: 'Drafts', folderPath: [], items: 2 },
    ]);
    expect(first.report.summary).toMatchObject({
      notPublished: 2,
      ignored: 3,
    });
    const report = await readFile(
      resolve(root, 'data/latest-sync-report.json'),
      'utf8',
    );

    const second = await run(extra, secondTimestamp);
    expect(second.outputChanged).toBe(false);
    await expect(
      readFile(resolve(root, 'data/latest-sync-report.json'), 'utf8'),
    ).resolves.toBe(report);

    // A new file that is not published changes no manifest, only the report.
    const third = await run(
      [
        ...extra,
        item('image-logo', 'Logo.png', 'image/png', 'team', secondTimestamp),
      ],
      secondTimestamp,
    );
    expect(third.outputChanged).toBe(true);
    const written = await readJson<SyncReport>(
      root,
      'data/latest-sync-report.json',
    );
    expect(written.unpublished.map((entry) => entry.id)).toContain(
      'image-logo',
    );
    expect(
      written.unpublished.find((entry) => entry.id === 'image-logo')?.type,
    ).toBe('Image (PNG)');
  });
});

describe('what a run changed', () => {
  it('counts pages that changed, not documents it exported again', async () => {
    const root = await repository();
    const items = [
      document('doc-alpha', 'Alpha'),
      document('doc-beta', 'Beta'),
    ];
    const run = (
      bodies: Record<string, string>,
      full: boolean,
      timestamp: string,
      inventory = items,
    ) =>
      sync(
        testSyncContext(root),
        {
          inventoryResult: inventoryOf(inventory),
          markdownExporter: exporterOf(bodies),
          now: () => new Date(timestamp),
        },
        { full },
      );

    const first = await run({}, false, firstTimestamp);
    expect(first.changes.added.map((page) => page.slug)).toEqual([
      'team/alpha',
      'team/beta',
    ]);

    const again = await run({}, true, secondTimestamp);
    expect(again.report.summary).toMatchObject({
      exported: 2,
      added: 0,
      changed: 0,
      unchanged: 2,
    });
    expect(again.changes).toEqual({
      added: [],
      changed: [],
      removed: [],
      moved: [],
    });

    const edited = await run(
      { 'doc-beta': 'Beta, edited.\n' },
      false,
      secondTimestamp,
      [
        document('doc-alpha', 'Alpha'),
        document('doc-beta', 'Beta', 'team', secondTimestamp),
      ],
    );
    expect(edited.changes.changed).toEqual([
      {
        id: 'doc-beta',
        title: 'Beta',
        slug: 'team/beta',
        format: 'google-doc',
      },
    ]);
    expect(edited.report.summary).toMatchObject({ exported: 1, changed: 1 });
  });
});

describe('a held document between runs', () => {
  /** Runs the sync over `items`, recording which documents it exported. */
  async function syncOnce(
    root: string,
    items: DriveItem[],
    bodies: Record<string, string | Error>,
    options: { full?: boolean; timestamp?: string } = {},
  ) {
    const calls: string[] = [];
    const result = await sync(
      testSyncContext(root),
      {
        inventoryResult: inventoryOf(items),
        markdownExporter: exporterOf(bodies, calls),
        now: () => new Date(options.timestamp ?? firstTimestamp),
      },
      { full: options.full ?? false },
    );
    return { result, calls };
  }

  it('records why it was held and the Drive version it was held at', async () => {
    const root = await repository();
    await syncOnce(
      root,
      [document('doc-alpha', 'Alpha'), document('doc-huge', 'Huge')],
      { 'doc-huge': tooLarge('doc-huge') },
    );

    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(manifest.held).toEqual({
      'doc-huge': {
        reason: 'export-too-large',
        googleModifiedTime: firstTimestamp,
      },
    });
  });

  it('does not export it again while its Drive file is unchanged', async () => {
    const root = await repository();
    const items = [
      document('doc-alpha', 'Alpha'),
      document('doc-huge', 'Huge'),
    ];
    await syncOnce(root, items, { 'doc-huge': tooLarge('doc-huge') });

    const { result, calls } = await syncOnce(
      root,
      items,
      { 'doc-huge': tooLarge('doc-huge') },
      { timestamp: secondTimestamp },
    );

    expect(calls).not.toContain('doc-huge');
    expect(result.outputChanged).toBe(false);
    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-huge',
        status: 'not-published',
        reason: 'export-too-large',
      }),
    ]);
  });

  it('tries it again once its Drive file changes', async () => {
    const root = await repository();
    await syncOnce(
      root,
      [document('doc-alpha', 'Alpha'), document('doc-huge', 'Huge')],
      { 'doc-huge': tooLarge('doc-huge') },
    );

    const { result, calls } = await syncOnce(
      root,
      [
        document('doc-alpha', 'Alpha'),
        document('doc-huge', 'Huge', 'team', secondTimestamp),
      ],
      { 'doc-huge': 'Smaller now.\n' },
      { timestamp: secondTimestamp },
    );

    expect(calls).toContain('doc-huge');
    expect(result.report.unpublished).toEqual([]);
    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(manifest.held).toBeUndefined();
    expect(Object.keys(manifest.documents)).toEqual(['doc-alpha', 'doc-huge']);
  });

  it('tries it again on a full run', async () => {
    const root = await repository();
    const items = [
      document('doc-alpha', 'Alpha'),
      document('doc-huge', 'Huge'),
    ];
    await syncOnce(root, items, { 'doc-huge': tooLarge('doc-huge') });

    const { calls } = await syncOnce(
      root,
      items,
      { 'doc-huge': tooLarge('doc-huge') },
      { full: true, timestamp: secondTimestamp },
    );

    expect(calls).toContain('doc-huge');
  });

  it('forgets it once it leaves Drive', async () => {
    const root = await repository();
    await syncOnce(
      root,
      [document('doc-alpha', 'Alpha'), document('doc-huge', 'Huge')],
      { 'doc-huge': tooLarge('doc-huge') },
    );

    await syncOnce(
      root,
      [document('doc-alpha', 'Alpha')],
      {},
      {
        timestamp: secondTimestamp,
      },
    );

    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(manifest.held).toBeUndefined();
  });

  it('keeps a published version held while its Drive file is unchanged', async () => {
    const root = await repository();
    await syncOnce(root, [document('doc-beta', 'Beta')], {});
    const heldItems = [document('doc-beta', 'Beta', 'team', secondTimestamp)];
    await syncOnce(
      root,
      heldItems,
      { 'doc-beta': tooLarge('doc-beta') },
      { timestamp: secondTimestamp },
    );

    const { result, calls } = await syncOnce(
      root,
      heldItems,
      { 'doc-beta': tooLarge('doc-beta') },
      { timestamp: '2026-01-03T00:00:00.000Z' },
    );

    expect(calls).not.toContain('doc-beta');
    expect(result.outputChanged).toBe(false);
    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-beta',
        status: 'out-of-date',
        reason: 'export-too-large',
      }),
    ]);
  });
});

describe('phase timings', () => {
  it('reports how long each phase took, and writes none of it', async () => {
    const root = await repository();
    let tick = 0;
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha'),
        document('doc-huge', 'Huge'),
      ]),
      markdownExporter: exporterOf({ 'doc-huge': tooLarge('doc-huge') }),
      now: () => new Date(firstTimestamp),
      clock: () => (tick += 10),
    });

    expect(result.timings.phases.map((phase) => phase.phase)).toEqual([
      'inventory',
      'plan',
      'export',
      'secret-scan',
      'assemble',
      'validate',
      'write',
    ]);
    for (const phase of result.timings.phases) {
      expect(phase.milliseconds).toBeGreaterThanOrEqual(0);
    }
    // The held document made the run plan the corpus a second time.
    expect(result.timings.passes).toBe(2);
    const report = await readFile(
      resolve(root, 'data/latest-sync-report.json'),
      'utf8',
    );
    expect(report).not.toContain('milliseconds');
    const manifest = await readFile(
      resolve(root, 'data/sync-manifest.json'),
      'utf8',
    );
    expect(manifest).not.toContain('milliseconds');
  });
});

describe('documents held back for a secret scan finding (ADR-056)', () => {
  it('publishes the rest and leaves out a new document with a finding', async () => {
    const root = await repository();
    const scanned: string[][] = [];
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([
        document('doc-alpha', 'Alpha'),
        document('doc-keys', 'Keys'),
      ]),
      markdownExporter: exporterOf({
        'doc-keys': `Intro.\n\nKey: ${MARKER}\n`,
      }),
      now: () => new Date(firstTimestamp),
      secretScan: scannerOf(scanned),
    });

    expect(result.report.summary).toMatchObject({ added: 1, notPublished: 1 });
    expect(result.report.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-keys',
        status: 'not-published',
        reason: 'secret-found',
        detail: expect.stringMatching(/^generic-api-key at line \d+$/),
      }),
    ]);
    const manifest = await readJson<SyncManifest>(
      root,
      'data/sync-manifest.json',
    );
    expect(Object.keys(manifest.documents)).toEqual(['doc-alpha']);
    expect(manifest.held).toBeUndefined();
    expect(
      await exists(resolve(root, 'src/content/docs/_generated/doc-keys.md')),
    ).toBe(false);
    // Both documents were scanned, then only the one published.
    expect(scanned).toEqual([
      [
        'src/content/docs/_generated/doc-alpha.md',
        'src/content/docs/_generated/doc-keys.md',
      ].sort(),
      ['src/content/docs/_generated/doc-alpha.md'],
    ]);
  });

  it('tries a held document again on the next run, and publishes it once clean', async () => {
    const root = await repository();
    const context = testSyncContext(root);
    const inventory = inventoryOf([document('doc-keys', 'Keys')]);
    await sync(context, {
      inventoryResult: inventory,
      markdownExporter: exporterOf({ 'doc-keys': `Key: ${MARKER}\n` }),
      now: () => new Date(firstTimestamp),
      secretScan: scannerOf(),
    });

    // Drive reports the same version: an allowlist entry in the project, not
    // an edit, can be what clears it, so it is exported and scanned again.
    const calls: string[] = [];
    const result = await sync(context, {
      inventoryResult: inventory,
      markdownExporter: exporterOf({ 'doc-keys': 'Clean now.\n' }, calls),
      now: () => new Date(secondTimestamp),
      secretScan: scannerOf(),
    });

    expect(calls).toContain('doc-keys');
    expect(result.report.unpublished).toEqual([]);
    expect(result.report.summary).toMatchObject({ added: 1 });
  });

  describe('when the scan names its setup', () => {
    const SETUP_A = 'aaaaaaaaaaaaaaaa';
    const SETUP_B = 'bbbbbbbbbbbbbbbb';
    /** The stand-in scanner, saying which setup its findings depend on. */
    const scannerWith = (setup: string, scanned: string[][] = []) =>
      Object.assign(scannerOf(scanned), {
        setup: () => Promise.resolve(setup),
      });
    /** A scanner under a setup that allowlists the marker. */
    const allowlisting = (setup: string) =>
      Object.assign(() => Promise.resolve([]), {
        setup: () => Promise.resolve(setup),
      });

    async function syncKeys(
      root: string,
      options: {
        modifiedTime?: string;
        secretScan?: ReturnType<typeof scannerWith>;
        timestamp?: string;
      },
    ) {
      const calls: string[] = [];
      const result = await sync(testSyncContext(root), {
        inventoryResult: inventoryOf([
          document('doc-alpha', 'Alpha'),
          document(
            'doc-keys',
            'Keys',
            'team',
            options.modifiedTime ?? firstTimestamp,
          ),
        ]),
        markdownExporter: exporterOf({ 'doc-keys': `Key: ${MARKER}\n` }, calls),
        now: () => new Date(options.timestamp ?? firstTimestamp),
        ...(options.secretScan ? { secretScan: options.secretScan } : {}),
      });
      return { result, calls };
    }

    it('records the hold with the Drive version and the setup it was found under', async () => {
      const root = await repository();
      await syncKeys(root, { secretScan: scannerWith(SETUP_A) });

      const manifest = await readJson<SyncManifest>(
        root,
        'data/sync-manifest.json',
      );
      expect(manifest.held).toEqual({
        'doc-keys': {
          reason: 'secret-found',
          detail: expect.stringMatching(/^generic-api-key at line \d+$/),
          googleModifiedTime: firstTimestamp,
          scan: SETUP_A,
        },
      });
    });

    it('does not export or scan it again while Drive and the setup are unchanged', async () => {
      const root = await repository();
      await syncKeys(root, { secretScan: scannerWith(SETUP_A) });

      const scanned: string[][] = [];
      const { result, calls } = await syncKeys(root, {
        secretScan: scannerWith(SETUP_A, scanned),
        timestamp: secondTimestamp,
      });

      expect(calls).not.toContain('doc-keys');
      expect(scanned.flat()).not.toContain(
        'src/content/docs/_generated/doc-keys.md',
      );
      expect(result.timings.passes).toBe(1);
      expect(result.outputChanged).toBe(false);
      expect(result.report.unpublished).toEqual([
        expect.objectContaining({
          id: 'doc-keys',
          status: 'not-published',
          reason: 'secret-found',
          detail: expect.stringMatching(/^generic-api-key at line \d+$/),
        }),
      ]);
    });

    it('tries it again once the setup changes, and publishes it once allowlisted', async () => {
      const root = await repository();
      await syncKeys(root, { secretScan: scannerWith(SETUP_A) });

      const { result, calls } = await syncKeys(root, {
        secretScan: allowlisting(SETUP_B),
        timestamp: secondTimestamp,
      });

      expect(calls).toContain('doc-keys');
      expect(result.report.unpublished).toEqual([]);
      const manifest = await readJson<SyncManifest>(
        root,
        'data/sync-manifest.json',
      );
      expect(manifest.held).toBeUndefined();
      expect(Object.keys(manifest.documents).sort()).toEqual([
        'doc-alpha',
        'doc-keys',
      ]);
    });

    it('tries it again once its Drive file changes', async () => {
      const root = await repository();
      await syncKeys(root, { secretScan: scannerWith(SETUP_A) });

      const { calls } = await syncKeys(root, {
        secretScan: scannerWith(SETUP_A),
        modifiedTime: secondTimestamp,
        timestamp: secondTimestamp,
      });

      expect(calls).toContain('doc-keys');
    });

    it('tries it again in a run without the scanner, which the scan before the commit guards', async () => {
      const root = await repository();
      await syncKeys(root, { secretScan: scannerWith(SETUP_A) });

      const { calls } = await syncKeys(root, { timestamp: secondTimestamp });

      expect(calls).toContain('doc-keys');
    });

    it('keeps the published version of a document that gained a finding', async () => {
      const root = await repository();
      const context = testSyncContext(root);
      const publishedPath = resolve(
        root,
        'src/content/docs/_generated/doc-keys.md',
      );
      await sync(context, {
        inventoryResult: inventoryOf([document('doc-keys', 'Keys')]),
        markdownExporter: exporterOf({ 'doc-keys': 'Clean.\n' }),
        now: () => new Date(firstTimestamp),
        secretScan: scannerWith(SETUP_A),
      });
      const published = await readFile(publishedPath, 'utf8');
      await syncKeys(root, {
        secretScan: scannerWith(SETUP_A),
        modifiedTime: secondTimestamp,
        timestamp: secondTimestamp,
      });

      const { result, calls } = await syncKeys(root, {
        secretScan: scannerWith(SETUP_A),
        modifiedTime: secondTimestamp,
        timestamp: secondTimestamp,
      });

      expect(calls).not.toContain('doc-keys');
      expect(result.timings.passes).toBe(1);
      expect(await readFile(publishedPath, 'utf8')).toBe(published);
      expect(result.report.unpublished).toEqual([
        expect.objectContaining({
          id: 'doc-keys',
          status: 'out-of-date',
          reason: 'secret-found',
        }),
      ]);
    });
  });

  it('names the first places of many findings and counts the rest', async () => {
    const root = await repository();
    const rows = Array.from(
      { length: 8 },
      (_, index) => `User ${index}: ${MARKER}`,
    );
    const result = await sync(testSyncContext(root), {
      inventoryResult: inventoryOf([document('doc-logins', 'Logins')]),
      markdownExporter: exporterOf({
        'doc-logins': `${rows.join('\n\n')}\n`,
      }),
      now: () => new Date(firstTimestamp),
      secretScan: (files) =>
        Promise.resolve(
          files.flatMap((file) =>
            Array.from({ length: 8 }, (_, index) => ({
              ruleId: 'generic-api-key',
              path: file.path,
              line: 10 + index,
              plainTextOnly: false,
            })),
          ),
        ),
    });

    expect(result.report.unpublished[0]?.detail).toBe(
      [10, 11, 12, 13, 14]
        .map((line) => `generic-api-key at line ${line}`)
        .concat('3 more')
        .join(', '),
    );
  });

  it('scans only output that would change', async () => {
    const root = await repository();
    const context = testSyncContext(root);
    const inventory = inventoryOf([document('doc-alpha', 'Alpha')]);
    await sync(context, {
      inventoryResult: inventory,
      markdownExporter: exporterOf({}),
      now: () => new Date(firstTimestamp),
    });

    const scanned: string[][] = [];
    await sync(
      context,
      {
        inventoryResult: inventory,
        markdownExporter: exporterOf({}),
        now: () => new Date(secondTimestamp),
        secretScan: scannerOf(scanned),
      },
      { full: true },
    );

    expect(scanned).toEqual([[]]);
  });

  it('leaves a targeted run to the scan before the commit', async () => {
    const root = await repository();
    const context = testSyncContext(root);
    const inventory = inventoryOf([document('doc-keys', 'Keys')]);
    await sync(context, {
      inventoryResult: inventory,
      markdownExporter: exporterOf({}),
      now: () => new Date(firstTimestamp),
    });

    const scanned: string[][] = [];
    await sync(
      context,
      {
        inventoryResult: inventory,
        markdownExporter: exporterOf({ 'doc-keys': `Key: ${MARKER}\n` }),
        now: () => new Date(secondTimestamp),
        secretScan: scannerOf(scanned),
      },
      { fileId: 'doc-keys' },
    );

    expect(scanned).toEqual([]);
  });

  it.runIf(process.env.CTCDOCS_GITLEAKS_BINARY)(
    'holds back the document gitleaks finds a value in',
    async () => {
      const root = await repository();
      await writeFile(
        resolve(root, '.gitleaks.toml'),
        '[extend]\nuseDefault = true\n',
      );
      // Synthetic, and assembled so that this file does not match.
      const token = ['XRbTq', 'LmV7cWd'].join('');
      const secretScan = createDocumentSecretScan(root, process.env);
      if (!secretScan) {
        throw new Error('The scanner is installed, so the scan is on.');
      }
      const result = await sync(testSyncContext(root), {
        inventoryResult: inventoryOf([
          document('doc-alpha', 'Alpha'),
          document('doc-cron', 'Cron'),
        ]),
        markdownExporter: exporterOf({
          'doc-cron': `Nightly:\n\n<https://leads.example.test/api/restore.php?token=${token}>\n`,
        }),
        now: () => new Date(firstTimestamp),
        secretScan,
      });

      expect(result.report.unpublished).toEqual([
        expect.objectContaining({
          id: 'doc-cron',
          reason: 'secret-found',
          detail: expect.stringMatching(/^generic-api-key at line \d+$/),
        }),
      ]);
      expect(JSON.stringify(result.report)).not.toContain(token);
      const manifest = await readJson<SyncManifest>(
        root,
        'data/sync-manifest.json',
      );
      expect(Object.keys(manifest.documents)).toEqual(['doc-alpha']);
    },
  );

  it('fails closed when the scan reports a file it was not given', async () => {
    const root = await repository();
    await expect(
      sync(testSyncContext(root), {
        inventoryResult: inventoryOf([document('doc-alpha', 'Alpha')]),
        markdownExporter: exporterOf({}),
        now: () => new Date(firstTimestamp),
        secretScan: () =>
          Promise.resolve([
            {
              ruleId: 'generic-api-key',
              path: 'data/sidebar.json',
              line: 1,
              plainTextOnly: false,
            },
          ]),
      }),
    ).rejects.toThrow('The secret scanner reported a file it was not given.');
  });
});
