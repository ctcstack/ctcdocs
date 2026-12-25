import { describe, expect, it, vi } from 'vitest';

import {
  BASE_CASE,
  caseDrive,
  directSteps,
  type PublishCase,
  SCAN_FILES,
  SETTINGS,
  TEXTS,
} from '../test-support/publisher-run-fixture.js';
import { createStoredZipFixture } from '../test-support/create-zip-fixture.js';
import { gridPng } from '../test-support/png-fixture.js';
import { GOOGLE_SHEETS_MIME_TYPE } from '../google/drive-types.js';
import { ACCESS } from '../test-support/assemble-fixture.js';
import { BASE, item, T0, T1 } from '../test-support/store-plan-fixture.js';
import { memoryStoreBucket, type StoreBucket } from '../store/bucket.js';
import { checkPublishedState } from '../store/check.js';
import { checkStore } from '../store/maintain.js';
import { parsePublishedManifest } from '../store/manifest.js';
import { parseStoreMap } from '../store/map.js';
import { readManifest, readPointer } from '../store/state.js';
import { mdKey, runKey } from '../store/layout.js';
import { syncReportSchema } from '../generation/sync-report.js';
import { readSourceTitle } from '../titles/source-title.js';
import { titleReportSchema } from '../titles/title-report.js';
import {
  ACCESS_REVIEW_PAGE_KEY,
  CONTENT_HEALTH_PAGE_KEY,
  type ReportPages,
  SYNC_REPORT_KEY,
  TITLE_REPORT_KEY,
} from './report.js';
import {
  confirmPublish,
  planPublish,
  publishDocument,
  type PublishedEdit,
  type PublishIndex,
  type PublishRecords,
  type PublisherSettings,
  PublishStepError,
  DOCUMENT_CONCURRENCY,
  runPublish,
  writePublish,
} from './run.js';
import {
  type PublisherScanFiles,
  publisherScan,
  ScanExemptionError,
} from './scan.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');

async function published(bucket: StoreBucket) {
  const found = await readPointer(bucket);
  if (!found) {
    throw new Error('Nothing is published.');
  }
  const { current } = found.pointer;
  const read = await readManifest(bucket, current.manifest);
  const mapBytes = (await bucket.get(current.map))?.bytes;
  return {
    key: current.manifest,
    manifest: parsePublishedManifest(read.manifest),
    map: parseStoreMap(
      JSON.parse(new TextDecoder().decode(mapBytes)) as unknown,
    ),
    index: read.index,
  };
}

const SCAN = await publisherScan(SCAN_FILES);

async function run(
  bucket: StoreBucket,
  input: PublishCase,
  runId = 'run-1',
  scanFiles: PublisherScanFiles = SCAN_FILES,
  settings = SETTINGS,
) {
  const drive = caseDrive(input);
  const steps = directSteps();
  const result = await runPublish(steps, {
    bucket,
    drive,
    settings,
    runId,
    scan: await publisherScan(scanFiles),
    now: () => NOW,
  });
  return { result, steps: steps.names, exported: drive.exported };
}

const shortIdOf = (
  manifest: Awaited<ReturnType<typeof published>>['manifest'],
  fileId: string,
) => manifest.documents[fileId]?.shortId;

describe('a publish run', () => {
  it('runs at most DOCUMENT_CONCURRENCY document steps at once', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    let running = 0;
    let most = 0;
    const steps = {
      do: async <T>(name: string, step: () => Promise<T>): Promise<T> => {
        if (!name.startsWith('document ')) {
          return step();
        }
        running += 1;
        most = Math.max(most, running);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return await step();
        } finally {
          running -= 1;
        }
      },
    };
    const result = await runPublish(steps, {
      bucket,
      drive: caseDrive(BASE_CASE),
      settings: SETTINGS,
      runId: 'run-1',
      scan: SCAN,
      now: () => NOW,
    });

    expect(result).toMatchObject({ committed: true, documents: 3 });
    expect(most).toBe(DOCUMENT_CONCURRENCY);
  });

  it('publishes every document into an empty bucket, one step each', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { result, steps, exported } = await run(bucket, BASE_CASE);

    expect(result).toMatchObject({ committed: true, documents: 3, held: 0 });
    expect(exported.sort()).toEqual(['doc-a', 'doc-b', 'doc-c']);
    expect(steps[0]).toBe('plan');
    expect(steps.filter((name) => name.startsWith('document '))).toHaveLength(
      3,
    );
    expect(steps.slice(-3)).toEqual(['write', 'report', 'finish']);
    // Steps are named by short ID, never by a title.
    expect(steps.join(' ')).not.toMatch(/Alpha|Beta|Gamma/u);

    const { manifest, map, index } = await published(bucket);
    expect(await checkStore(bucket, index)).toEqual({
      missing: [],
      staleMd: [],
      extraMd: [],
    });
    expect(
      await checkPublishedState({
        manifest,
        map,
        access: SETTINGS.access,
      }),
    ).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('runs/'))).toEqual([]);
  });

  it('exports nothing and keeps the state over an unchanged Drive', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    await run(bucket, BASE_CASE);
    const before = await published(bucket);

    const { result, steps, exported } = await run(bucket, BASE_CASE, 'run-2');

    expect(exported).toEqual([]);
    expect(steps).toEqual(['plan', 'confirm 1', 'write', 'report', 'finish']);
    expect(result.documents).toBe(3);
    expect((await published(bucket)).key).toBe(before.key);
  });

  it('holds a document Google will not export, and publishes the rest', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { result } = await run(bucket, { ...BASE_CASE, tooLarge: ['doc-b'] });

    expect(result).toMatchObject({ committed: true, documents: 2, held: 1 });
    const { manifest } = await published(bucket);
    expect(manifest.held['doc-b']).toMatchObject({
      reason: 'export-too-large',
    });
    expect(shortIdOf(manifest, 'doc-b')).toBeUndefined();
  });

  it('holds a document renamed during the run, and converts again what linked to it', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const renamed = BASE.map((entry) =>
      entry.id === 'doc-c'
        ? {
            ...entry,
            name: 'Gamma renamed',
            modifiedTime: '2026-12-03T09:00:00.000Z',
          }
        : entry,
    );
    const input: PublishCase = {
      listings: [BASE, renamed],
      texts: {
        ...TEXTS,
        'doc-a':
          '# Alpha\n\nSee [Gamma](https://docs.google.com/document/d/doc-c/edit).\n',
      },
    };

    const { result, steps } = await run(bucket, input);

    expect(result).toMatchObject({ committed: true, documents: 2, held: 1 });
    const { manifest } = await published(bucket);
    // Not recorded: the next run tries it again, whatever its version.
    expect(shortIdOf(manifest, 'doc-c')).toBeUndefined();
    expect(manifest.held['doc-c']).toBeUndefined();
    const alpha = shortIdOf(manifest, 'doc-a');
    expect(steps).toContain(`document ${alpha ?? ''} 2`);
    expect(steps).toContain('confirm 2');

    // The next run publishes it under its new name.
    const next = await run(bucket, { ...input, listings: [renamed] }, 'run-2');
    expect(next.result).toMatchObject({ documents: 3, held: 0 });
  });

  it('plans a retried plan step from what the first attempt recorded', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const added = [...BASE, item('doc-d', 'Delta', 'guides')];
    const drive = caseDrive({ listings: [BASE, added], texts: TEXTS });
    const common = {
      bucket,
      drive,
      settings: SETTINGS,
      runId: 'run-1',
      scan: SCAN,
    };

    const first = await planPublish({ ...common, now: NOW });
    const again = await planPublish({ ...common, now: new Date() });

    expect(again).toEqual(first);
    expect(again.exports.map((entry) => entry.fileId).sort()).toEqual([
      'doc-a',
      'doc-b',
      'doc-c',
    ]);
  });

  it('will not write a document no step converted', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    await planPublish({ ...common, drive, scan: SCAN, now: NOW });

    await expect(
      writePublish({ ...common, holds: {}, now: NOW }),
    ).rejects.toThrow(new PublishStepError('document-not-converted'));
    expect(await readPointer(bucket)).toBeUndefined();
  });

  it('reaches the same state when its write step runs again', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    const { exports } = await planPublish({
      ...common,
      drive,
      scan: SCAN,
      now: NOW,
    });
    for (const { fileId } of exports) {
      await publishDocument({
        ...common,
        drive,
        fileId,
        holds: {},
        scan: SCAN,
      });
    }
    const confirmed = await confirmPublish({ ...common, drive, holds: {} });
    expect(confirmed.exports).toEqual([]);

    await writePublish({ ...common, holds: confirmed.holds, now: NOW });
    const first = await published(bucket);
    await writePublish({ ...common, holds: confirmed.holds, now: NOW });

    expect((await published(bucket)).key).toBe(first.key);
  });

  it('writes facts an earlier version wrote, without their titles', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    const { exports } = await planPublish({
      ...common,
      drive,
      scan: SCAN,
      now: NOW,
    });
    for (const { fileId } of exports) {
      await publishDocument({
        ...common,
        drive,
        fileId,
        holds: {},
        scan: SCAN,
      });
      // As a document step of the version before the reports wrote it.
      const key = runKey('run-1', `facts-${fileId}.json`);
      const facts = JSON.parse(
        new TextDecoder().decode((await bucket.get(key))?.bytes),
      ) as Record<string, unknown>;
      delete facts.titles;
      await bucket.put(key, new TextEncoder().encode(JSON.stringify(facts)), {
        contentType: 'application/json',
      });
    }

    const { committed } = await writePublish({
      ...common,
      holds: {},
      now: NOW,
    });

    expect(committed).toBe(true);
  });
});

describe('the index sync in a publish run', () => {
  async function indexed(
    bucket: StoreBucket,
    index: PublishIndex | undefined,
    runId: string,
  ) {
    const steps = directSteps();
    const result = await runPublish(steps, {
      bucket,
      drive: caseDrive(BASE_CASE),
      settings: SETTINGS,
      runId,
      scan: SCAN,
      index,
      now: () => NOW,
    });
    return { result, steps: steps.names };
  }

  it('starts a sync after a run that committed, in a step of its own', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    let syncs = 0;
    const index = {
      sync: () => {
        syncs += 1;
        return Promise.resolve();
      },
    };

    const { result, steps } = await indexed(bucket, index, 'run-1');

    expect(result).toMatchObject({ committed: true, index: 'started' });
    expect(steps.slice(-3)).toEqual(['index', 'report', 'finish']);
    expect(syncs).toBe(1);

    // Nothing written, nothing to index.
    const again = await indexed(bucket, index, 'run-2');
    expect(again.result).toMatchObject({
      committed: false,
      index: 'unchanged',
    });
    expect(again.steps).not.toContain('index');
    expect(syncs).toBe(1);
  });

  it('owes the sync the instance refused, and still finishes the run', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const { result } = await indexed(
      bucket,
      { sync: () => Promise.reject(new Error('A sync is running.')) },
      'run-1',
    );

    expect(result).toMatchObject({ committed: true, index: 'owed' });
    expect(logs).toHaveBeenCalledWith(
      JSON.stringify({ event: 'publish-index-owed' }),
    );
    expect(bucket.keys().filter((key) => key.startsWith('runs/'))).toEqual([]);
    logs.mockRestore();
  });

  it('starts none without an index', async () => {
    const bucket = memoryStoreBucket(() => NOW);

    const { result, steps } = await indexed(bucket, undefined, 'run-1');

    expect(result).toMatchObject({ committed: true, index: 'off' });
    expect(steps).not.toContain('index');
  });
});

describe('the publish record in a publish run', () => {
  const EDITED = '2026-12-03T09:00:00.000Z';
  const edited = BASE.map((entry) =>
    entry.id === 'doc-b' ? { ...entry, modifiedTime: EDITED } : entry,
  );

  function recorder() {
    const written: { edits: PublishedEdit[]; publishedAt: string }[] = [];
    const records: PublishRecords = {
      write: (edits, publishedAt) => {
        written.push({ edits: [...edits], publishedAt });
        return Promise.resolve();
      },
    };
    return { records, written };
  }

  async function recorded(
    bucket: StoreBucket,
    input: PublishCase,
    records: PublishRecords | undefined,
    runId: string,
  ) {
    const steps = directSteps();
    const result = await runPublish(steps, {
      bucket,
      drive: caseDrive(input),
      settings: SETTINGS,
      runId,
      scan: SCAN,
      records,
      now: () => NOW,
    });
    return { result, steps: steps.names };
  }

  it('records each document a committed run edited, in a step of its own', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { records, written } = recorder();

    // The store's first state replaced none: published, not edited.
    const first = await recorded(bucket, BASE_CASE, records, 'run-1');
    expect(first.result).toMatchObject({
      committed: true,
      recorded: 'unchanged',
    });
    expect(first.steps.slice(-3)).toEqual(['record', 'report', 'finish']);
    expect(written).toHaveLength(0);
    const { manifest } = await published(bucket);

    // Drive unchanged: nothing written, nothing recorded.
    const again = await recorded(bucket, BASE_CASE, records, 'run-2');
    expect(again.result).toMatchObject({
      committed: false,
      recorded: 'unchanged',
    });
    expect(again.steps).not.toContain('record');

    // One document edited: one row, with Drive's time of the edit.
    const third = await recorded(
      bucket,
      { ...BASE_CASE, listings: [edited] },
      records,
      'run-3',
    );
    expect(third.result).toMatchObject({ recorded: 'written' });
    expect(third.steps.slice(-3)).toEqual(['record', 'report', 'finish']);
    expect(written).toHaveLength(1);
    expect(written[0]?.publishedAt).toBe(NOW.toISOString());
    expect(written[0]?.edits).toEqual([
      { shortId: shortIdOf(manifest, 'doc-b'), editedAt: EDITED },
    ]);
    // A record holds short IDs and times, never a title.
    expect(JSON.stringify(written)).not.toMatch(/Alpha|Beta|Gamma/u);
  });

  it('drops a record the database refuses, and still finishes the run', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await recorded(bucket, BASE_CASE, undefined, 'run-1');
    const { result, steps } = await recorded(
      bucket,
      { ...BASE_CASE, listings: [edited] },
      { write: () => Promise.reject(new TypeError('no such table')) },
      'run-2',
    );

    expect(result).toMatchObject({ committed: true, recorded: 'dropped' });
    expect(steps.at(-1)).toBe('finish');
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({ event: 'publish-record-dropped', error: 'TypeError' }),
    );
    errors.mockRestore();
  });

  it('records nothing without a database', async () => {
    const bucket = memoryStoreBucket(() => NOW);

    const { result, steps } = await recorded(
      bucket,
      BASE_CASE,
      undefined,
      'run-1',
    );

    expect(result).toMatchObject({ committed: true, recorded: 'off' });
    expect(steps).not.toContain('record');
  });
});

describe('the reports of a publish run', () => {
  const heading = (text: string) => ({
    paragraph: {
      paragraphStyle: { namedStyleType: 'HEADING_1' },
      elements: [{ textRun: { content: `${text}\n` } }],
    },
  });

  /** Drive as the case answers it, with Alpha's title read from Docs. */
  function titledDrive(input: PublishCase) {
    const drive = caseDrive(input);
    return {
      ...drive,
      sources: {
        ...drive.sources,
        inspector: {
          inspectDocument: async (fileId: string) => ({
            ...(await drive.sources.inspector.inspectDocument(fileId)),
            ...(fileId === 'doc-a'
              ? { titleFacts: readSourceTitle([heading('Alpha')]) }
              : {}),
          }),
        },
      },
    };
  }

  async function reported(
    bucket: StoreBucket,
    drive: ReturnType<typeof caseDrive>,
    runId: string,
    settings: PublisherSettings = SETTINGS,
  ) {
    const steps = directSteps();
    const result = await runPublish(steps, {
      bucket,
      drive,
      settings,
      runId,
      scan: SCAN,
      now: () => NOW,
    });
    const read = async (key: string) => {
      const object = await bucket.get(key);
      return object
        ? (JSON.parse(new TextDecoder().decode(object.bytes)) as unknown)
        : undefined;
    };
    return {
      result,
      steps: steps.names,
      exported: drive.exported,
      titles: titleReportSchema.parse(await read(TITLE_REPORT_KEY)),
      sync: syncReportSchema.parse(await read(SYNC_REPORT_KEY)),
    };
  }

  const edited = (fileId: string, modifiedTime: string) =>
    BASE.map((entry) =>
      entry.id === fileId
        ? {
            ...entry,
            modifiedTime,
            lastModifyingUser: { displayName: 'Editor One' },
          }
        : entry,
    );

  it('writes the title and sync reports after every run, the unchanged one too', async () => {
    const bucket = memoryStoreBucket(() => NOW);

    const first = await reported(bucket, titledDrive(BASE_CASE), 'run-1');
    expect(first.result).toMatchObject({ reported: 'written' });
    expect(first.steps.slice(-2)).toEqual(['report', 'finish']);
    const { manifest } = await published(bucket);
    expect(
      first.titles.documents.map((document) => document.id).sort(),
    ).toEqual(['doc-a', 'doc-b', 'doc-c']);
    const alpha = first.titles.documents.find(
      (document) => document.id === 'doc-a',
    );
    expect(alpha?.slug).toBe(manifest.documents['doc-a']?.address);
    expect(alpha?.source?.candidate?.text).toBe('Alpha');
    expect(first.sync).toMatchObject({
      generatedAt: NOW.toISOString(),
      dryRun: false,
      unpublished: [],
      notes: [],
    });
    expect(first.sync.summary).toMatchObject({
      exported: 3,
      added: 3,
      changed: 0,
      unchanged: 0,
      removed: 0,
      published: { googleDocs: 3, pdfs: 0, sheets: 0, media: 0 },
    });

    // Nothing changed in Drive: nothing exported, Alpha's facts carried over.
    const second = await reported(bucket, caseDrive(BASE_CASE), 'run-2');
    expect(second.result).toMatchObject({
      committed: false,
      reported: 'written',
    });
    expect(second.exported).toEqual([]);
    expect(
      second.titles.documents.find((document) => document.id === 'doc-a')
        ?.source,
    ).toEqual(alpha?.source);
    expect(second.sync.summary).toMatchObject({
      exported: 0,
      added: 0,
      changed: 0,
      unchanged: 3,
    });

    const third = await reported(
      bucket,
      caseDrive({
        ...BASE_CASE,
        listings: [edited('doc-b', '2026-12-03T09:00:00.000Z')],
        texts: { ...TEXTS, 'doc-b': '# Beta\n\nFor the whole team.\n' },
      }),
      'run-3',
    );
    expect(third.sync.summary).toMatchObject({ exported: 1, changed: 1 });
  });

  it('lists a document held back as out of date, at the version the site keeps', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    await reported(bucket, caseDrive(BASE_CASE), 'run-1');
    const before = (await published(bucket)).manifest.documents['doc-b'];

    const { sync } = await reported(
      bucket,
      caseDrive({
        ...BASE_CASE,
        listings: [edited('doc-b', '2026-12-03T09:00:00.000Z')],
        tooLarge: ['doc-b'],
      }),
      'run-2',
    );

    expect(sync.summary).toMatchObject({ outOfDate: 1, notPublished: 0 });
    expect(sync.unpublished).toEqual([
      expect.objectContaining({
        id: 'doc-b',
        status: 'out-of-date',
        reason: 'export-too-large',
        slug: before?.address,
        publishedVersion: before?.googleModifiedTime,
      }),
    ]);
  });

  it.each([
    ['names', ACCESS, 'Kim'],
    ['without access rules never reads', undefined, undefined],
  ])(
    '%s the owner of a document the site has no version of',
    async (_what, access, owner) => {
      const bucket = memoryStoreBucket(() => NOW);
      const settings = {
        ...SETTINGS,
        access,
        contentHealth: {
          ...SETTINGS.contentHealth,
          rules: {
            ...SETTINGS.contentHealth.rules,
            header: { fields: [{ name: 'Owner' }], owner: 'Owner' },
          },
        },
      };
      const drive = caseDrive({
        ...BASE_CASE,
        tooLarge: ['doc-a', 'doc-b', 'doc-c'],
        openings: {
          'doc-a': ['Owner: Kim\n'],
          // What nothing scanned before goes through the scan here.
          'doc-b': ['Owner: zebra-abcd1234\n'],
        },
      });
      // One document publishes, so there is a state to report on.
      const extra = item('doc-d', 'Delta', 'guides');
      const { sync } = await reported(
        bucket,
        {
          ...drive,
          listItems: async () => [...(await drive.listItems()), extra],
          sources: {
            ...drive.sources,
            exporter: {
              exportMarkdown: (fileId: string) =>
                fileId === 'doc-d'
                  ? Promise.resolve(new TextEncoder().encode('Owner: Alex\n'))
                  : drive.sources.exporter.exportMarkdown(fileId),
            },
          },
        },
        'run-1',
        settings,
      );

      expect(
        Object.fromEntries(
          sync.unpublished.map(({ id, owner }) => [id, owner]),
        ),
      ).toEqual({ 'doc-a': owner, 'doc-b': undefined, 'doc-c': undefined });
      // The count of owners stays that of the documents on the site.
      expect(sync.owners).toEqual({ 'doc-d': 'Alex' });
    },
  );

  it('notes what the published pages show, read from the bucket', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const shared = Array.from(
      { length: 80 },
      (_, index) => `word${String(index)}`,
    ).join(' ');
    const drive = caseDrive({
      ...BASE_CASE,
      texts: {
        ...TEXTS,
        'doc-a': `# Alpha\n\n${shared}\n`,
        'doc-b': `# Beta\n\n${shared}\n`,
      },
    });
    // Gamma holds an image, which its HTML export carries.
    const illustrated = {
      ...drive,
      sources: {
        ...drive.sources,
        exporter: {
          ...drive.sources.exporter,
          exportHtmlZip: () =>
            Promise.resolve(
              createStoredZipFixture([
                {
                  path: 'Gamma.html',
                  bytes:
                    '<html><body><p>At the root.</p><p><img src="images/image1.png" alt="A grid"></p></body></html>',
                },
                { path: 'images/image1.png', bytes: gridPng(4, 4) },
              ]),
            ),
        },
        inspector: {
          inspectDocument: async (fileId: string) => ({
            ...(await drive.sources.inspector.inspectDocument(fileId)),
            hasImages: fileId === 'doc-c',
          }),
        },
      },
    };

    const { sync } = await reported(bucket, illustrated, 'run-1', {
      ...SETTINGS,
      // Any image is over a line this low.
      notes: { ...SETTINGS.notes, largeImageMegabytes: 0.000_001 },
    });

    const notes = sync.notes.map((note) => `${note.id} ${note.note}`);
    expect(notes).toEqual(
      expect.arrayContaining([
        'doc-a document-near-duplicate',
        'doc-c image-large',
      ]),
    );
  });

  it('exports again a document whose title facts an earlier shape recorded', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { titles } = await reported(bucket, titledDrive(BASE_CASE), 'run-1');
    const older = {
      ...titles,
      documents: titles.documents.map((document) =>
        document.id === 'doc-a' && document.source
          ? {
              ...document,
              source: {
                ...document.source,
                version: document.source.version - 1,
              },
            }
          : document,
      ),
    };
    await bucket.put(
      TITLE_REPORT_KEY,
      new TextEncoder().encode(JSON.stringify(older)),
      { contentType: 'application/json' },
    );

    const again = await reported(bucket, titledDrive(BASE_CASE), 'run-2');

    expect(again.exported).toEqual(['doc-a']);
    expect(
      again.titles.documents.find((document) => document.id === 'doc-a')
        ?.source,
    ).toEqual(
      titles.documents.find((document) => document.id === 'doc-a')?.source,
    );
  });

  it('fills the company facts of the sheet the project names', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    let settings = { ...SETTINGS, companyFactsSheet: 'sheet-f' };
    const sheet = (value: string, type = 'text') => ({
      sheets: [
        {
          name: 'Shop',
          cells: {
            A1: 'Key',
            B1: 'Value',
            C1: 'Type',
            A2: 'shop.free_from',
            B2: value,
            C2: type,
          },
        },
      ],
    });
    const listing = (modifiedTime: string) => [
      ...BASE,
      item('sheet-f', 'Facts', 'guides', GOOGLE_SHEETS_MIME_TYPE, modifiedTime),
      item('sheet-g', 'More', 'guides', GOOGLE_SHEETS_MIME_TYPE),
    ];
    const factsCase = (modifiedTime: string, value: string): PublishCase => ({
      listings: [listing(modifiedTime)],
      texts: {
        ...TEXTS,
        'doc-b':
          '# Beta\n\nFree from {fact:shop.free_from}.\n\nOpen {fact:shop.hours}.\n',
      },
      sheets: { 'sheet-f': sheet(value), 'sheet-g': sheet('90 €', 'email') },
    });
    const publishCase = async (input: PublishCase, runId: string) => {
      const drive = caseDrive(input);
      await runPublish(directSteps(), {
        bucket,
        drive,
        settings,
        runId,
        scan: SCAN,
        now: () => NOW,
      });
      const { manifest } = await published(bucket);
      const beta = manifest.documents['doc-b']?.shortId ?? '';
      const md = (await bucket.get(mdKey(beta)))?.bytes;
      const report = syncReportSchema.parse(
        JSON.parse(
          new TextDecoder().decode((await bucket.get(SYNC_REPORT_KEY))?.bytes),
        ),
      );
      return {
        exported: drive.exported.sort(),
        manifest,
        md: new TextDecoder().decode(md),
        notes: report.notes
          .filter((note) => note.note.startsWith('fact'))
          .map(({ id, note, detail }) => ({ id, note, detail })),
      };
    };

    const first = await publishCase(factsCase(T0, '100 €'), 'run-1');
    expect(first.md).toContain('Free from [100 €](#fact:shop.free_from).');
    // Listings and the assistants' catalog show the value too.
    expect(first.manifest.documents['doc-b']?.description).toBe(
      'Free from 100 €.',
    );
    expect(first.notes).toEqual([
      { id: 'doc-b', note: 'fact-unknown', detail: 'shop.hours' },
    ]);
    const object = first.manifest.companyFacts?.object ?? '';
    expect(first.manifest.companyFacts?.sheet).toBe('sheet-f');
    expect(await bucket.get(object)).toBeDefined();

    // An edit of the sheet alone exports the sheet and fills Beta again.
    const edited = await publishCase(factsCase(T1, '90 €'), 'run-2');
    expect(edited.exported).toEqual(['sheet-f']);
    expect(edited.md).toContain('Free from [90 €](#fact:shop.free_from).');
    expect(edited.manifest.documents['doc-b']?.description).toBe(
      'Free from 90 €.',
    );

    // A facts object it cannot read has the sheet read again, and only it.
    await bucket.put(
      edited.manifest.companyFacts?.object ?? '',
      new TextEncoder().encode('{}'),
      { contentType: 'application/json' },
    );
    const restored = await publishCase(factsCase(T1, '90 €'), 'run-3');
    expect(restored.exported).toEqual(['sheet-f']);
    expect(restored.manifest).toEqual(edited.manifest);

    // Another sheet keeps no value of the first: its failed row has none.
    settings = { ...settings, companyFactsSheet: 'sheet-g' };
    const moved = await publishCase(factsCase(T1, '90 €'), 'run-4');
    expect(moved.exported).toEqual(['sheet-g']);
    expect(moved.md).toContain('Free from {fact:shop.free_from}.');
    expect(moved.manifest.documents['doc-b']?.description).toBe(
      'Free from {fact:shop.free_from}.',
    );
    const unknown = {
      id: 'doc-b',
      note: 'fact-unknown',
      detail: 'shop.free_from; shop.hours',
    };
    const movedNotes = [
      {
        id: 'sheet-g',
        note: 'fact-row-failed',
        detail:
          '“Shop” row 2 (shop.free_from): a value that is not of its type',
      },
      unknown,
    ];
    expect(moved.notes).toEqual(movedNotes);
    // The sheet is not read again, and its problems still show.
    const unchanged = await publishCase(factsCase(T1, '90 €'), 'run-5');
    expect(unchanged.exported).toEqual([]);
    expect(unchanged.notes).toEqual(movedNotes);

    // A sheet that is not on the site gives no facts, and says so.
    settings = { ...settings, companyFactsSheet: 'sheet-none' };
    const missing = await publishCase(factsCase(T1, '90 €'), 'run-6');
    expect(missing.notes).toEqual([unknown]);
  });

  it('writes the report pages drawn from the reports it writes', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drawn: Parameters<ReportPages['draw']>[0][] = [];
    const pages: ReportPages = {
      draw: (input) => {
        drawn.push(input);
        return {
          contentHealth: '<p>health</p>',
          accessReview: '<p>review</p>',
        };
      },
    };

    const result = await runPublish(directSteps(), {
      bucket,
      drive: titledDrive(BASE_CASE),
      settings: SETTINGS,
      runId: 'run-1',
      scan: SCAN,
      now: () => NOW,
      pages,
    });

    expect(result).toMatchObject({ reported: 'written' });
    const text = async (key: string) => {
      const object = await bucket.get(key);
      return object && new TextDecoder().decode(object.bytes);
    };
    const { manifest } = await published(bucket);
    expect(drawn).toEqual([
      {
        titleReport: await text(TITLE_REPORT_KEY),
        syncReport: await text(SYNC_REPORT_KEY),
        manifest,
      },
    ]);
    expect(await text(CONTENT_HEALTH_PAGE_KEY)).toBe('<p>health</p>');
    expect(await text(ACCESS_REVIEW_PAGE_KEY)).toBe('<p>review</p>');
  });

  it('writes the reports when a page cannot be drawn, and removes the last pages', async () => {
    const memory = memoryStoreBucket(() => NOW);
    await memory.put(
      ACCESS_REVIEW_PAGE_KEY,
      new TextEncoder().encode('<p>an earlier review</p>'),
      { contentType: 'text/html; charset=utf-8' },
    );
    const written: string[] = [];
    const bucket: StoreBucket = {
      ...memory,
      get: (key) => memory.get(key),
      list: (prefix) => memory.list(prefix),
      delete: (keys) => memory.delete(keys),
      put: (key, bytes, options) => {
        written.push(key);
        return memory.put(key, bytes, options);
      },
    };
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const result = await runPublish(directSteps(), {
      bucket,
      drive: titledDrive(BASE_CASE),
      settings: SETTINGS,
      runId: 'run-1',
      scan: SCAN,
      now: () => NOW,
      pages: {
        draw: () => {
          throw new RangeError('cannot draw');
        },
      },
    });

    expect(result).toMatchObject({ committed: true, reported: 'dropped' });
    expect(written.filter((key) => key.startsWith('reports/'))).toEqual([
      TITLE_REPORT_KEY,
      SYNC_REPORT_KEY,
    ]);
    expect(await memory.get(ACCESS_REVIEW_PAGE_KEY)).toBeUndefined();
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({ event: 'publish-report-dropped', error: 'RangeError' }),
    );
    errors.mockRestore();
  });

  it('drops reports the bucket refuses, and still finishes the run', async () => {
    const memory = memoryStoreBucket(() => NOW);
    const bucket: StoreBucket = {
      ...memory,
      get: (key) => memory.get(key),
      list: (prefix) => memory.list(prefix),
      delete: (keys) => memory.delete(keys),
      put: (key, bytes, options) =>
        key.startsWith('reports/')
          ? Promise.reject(new TypeError('refused'))
          : memory.put(key, bytes, options),
    };
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const steps = directSteps();
    const result = await runPublish(steps, {
      bucket,
      drive: caseDrive(BASE_CASE),
      settings: SETTINGS,
      runId: 'run-1',
      scan: SCAN,
      now: () => NOW,
    });

    expect(result).toMatchObject({ committed: true, reported: 'dropped' });
    expect(steps.names.at(-1)).toBe('finish');
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({ event: 'publish-report-dropped', error: 'TypeError' }),
    );
    errors.mockRestore();
  });
});

describe('the secret scan in a publish run', () => {
  const FLAGGED = 'zebra-a1b2c3d4';
  const withSecret: PublishCase = {
    ...BASE_CASE,
    texts: {
      ...TEXTS,
      'doc-b': `# Beta\n\nFor the team.\n\nKey ${FLAGGED}.\n`,
    },
  };
  const bumped = (fileId: string, modifiedTime: string) =>
    BASE.map((entry) =>
      entry.id === fileId ? { ...entry, modifiedTime } : entry,
    );
  const objectsHolding = (bucket: StoreBucket & { keys(): string[] }) =>
    Promise.all(
      bucket.keys().map(async (key) => {
        const bytes = (await bucket.get(key))?.bytes;
        return bytes && new TextDecoder().decode(bytes).includes(FLAGGED)
          ? key
          : undefined;
      }),
    ).then((keys) => keys.filter((key) => key !== undefined));

  it('holds a document with a finding, writes none of it, and publishes the rest', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { result } = await run(bucket, withSecret);

    expect(result).toMatchObject({ committed: true, documents: 2, held: 1 });
    const { manifest } = await published(bucket);
    expect(manifest.held['doc-b']).toEqual({
      reason: 'secret-found',
      // Lines count in the stored text, which has no title heading.
      detail: 'zebra at line 3',
      googleModifiedTime: BASE.find((entry) => entry.id === 'doc-b')
        ?.modifiedTime,
      scan: SCAN.setup,
    });
    expect(shortIdOf(manifest, 'doc-b')).toBeUndefined();
    expect(await objectsHolding(bucket)).toEqual([]);
  });

  it('keeps it held without export while Drive and the scan are unchanged', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    await run(bucket, withSecret);

    const again = await run(bucket, withSecret, 'run-2');

    expect(again.exported).toEqual([]);
    // Held by the plan, from the manifest: no step of this run held it.
    expect(again.result).toMatchObject({ documents: 2, held: 0 });
    expect((await published(bucket)).manifest.held['doc-b']).toMatchObject({
      reason: 'secret-found',
      scan: SCAN.setup,
    });
  });

  it('tries it again when the project ignores the finding, and publishes it', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    await run(bucket, withSecret);

    const ignored = {
      ...SCAN_FILES,
      ignore: 'src/content/docs/_generated/doc-b.md:zebra:3\n',
    };
    const again = await run(bucket, withSecret, 'run-2', ignored);

    expect(again.exported).toEqual(['doc-b']);
    expect(again.result).toMatchObject({ documents: 3, held: 0 });
    expect((await published(bucket)).manifest.held).toEqual({});
  });

  it('names a finding in the title by where it is', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const listing = BASE.map((entry) =>
      entry.id === 'doc-c' ? { ...entry, name: `Gamma ${FLAGGED}` } : entry,
    );

    await run(bucket, { ...BASE_CASE, listings: [listing] });

    expect((await published(bucket)).manifest.held['doc-c']?.detail).toBe(
      'zebra in the title',
    );
  });

  it('does not hold a document back for a value it already published', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const noRule = {
      configuration: '[extend]\nuseDefault = true\n',
      ignore: '',
    };
    await run(bucket, withSecret, 'run-1', noRule);

    // Edited in Drive to the same text: nothing new to scan.
    const edited = bumped('doc-b', '2026-12-03T09:00:00.000Z');
    const same = await run(
      bucket,
      { ...withSecret, listings: [edited] },
      'run-2',
    );
    expect(same.exported).toEqual(['doc-b']);
    expect(same.result).toMatchObject({ documents: 3, held: 0 });

    // A new text with the value is held, and the published version stays.
    const before = (await published(bucket)).manifest.documents['doc-b'];
    const changed = await run(
      bucket,
      {
        listings: [bumped('doc-b', '2026-12-03T09:30:00.000Z')],
        texts: { ...withSecret.texts, 'doc-b': `# Beta\n\nNew ${FLAGGED}.\n` },
      },
      'run-3',
    );
    expect(changed.result).toMatchObject({ documents: 3, held: 1 });
    const after = await published(bucket);
    expect(after.manifest.documents['doc-b']?.objects.text).toBe(
      before?.objects.text,
    );
    // The first paragraph is the description as well.
    expect(after.manifest.held['doc-b']?.detail).toBe(
      'zebra at line 1, zebra in the description',
    );
  });

  it('knows a published title again under a description that starts after a header', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const settings = {
      ...SETTINGS,
      contentHealth: {
        ...SETTINGS.contentHealth,
        rules: { bankAccounts: false, header: { fields: [{ name: 'Type' }] } },
      },
    };
    const named = (modifiedTime: string) =>
      BASE.map((entry) =>
        entry.id === 'doc-b'
          ? { ...entry, name: `Beta ${FLAGGED}`, modifiedTime }
          : entry,
      );
    const input = (modifiedTime: string, text: string) => ({
      ...BASE_CASE,
      listings: [named(modifiedTime)],
      texts: {
        ...BASE_CASE.texts,
        'doc-b': `# Beta\n\nType: Guide\n\n${text}`,
      },
    });
    await run(
      bucket,
      input('2026-12-02T09:00:00.000Z', 'What it is.\n'),
      'run-1',
      { configuration: '[extend]\nuseDefault = true\n', ignore: '' },
      settings,
    );
    const { manifest } = await published(bucket);
    expect(manifest.documents['doc-b']?.description).toBe('What it is.');

    const edited = await run(
      bucket,
      input('2026-12-03T09:00:00.000Z', 'What it is.\n\nMore.\n'),
      'run-2',
      SCAN_FILES,
      settings,
    );
    expect(edited.exported).toEqual(['doc-b']);
    expect(edited.result).toMatchObject({ documents: 3, held: 0 });
  });

  it('stops the run for a finding in a new or changed folder name', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const named = (name: string) =>
      BASE.map((entry) => (entry.id === 'team' ? { ...entry, name } : entry));
    const noRule = {
      configuration: '[extend]\nuseDefault = true\n',
      ignore: '',
    };
    // Published before the rule existed: an unchanged name is not scanned.
    await run(
      bucket,
      { ...BASE_CASE, listings: [named(`Team ${FLAGGED}`)] },
      'run-1',
      noRule,
    );
    const again = await run(
      bucket,
      { ...BASE_CASE, listings: [named(`Team ${FLAGGED}`)] },
      'run-2',
    );
    expect(again.exported).toEqual([]);

    const before = (await published(bucket)).key;
    await expect(
      run(
        bucket,
        { ...BASE_CASE, listings: [named(`Crew ${FLAGGED}`)] },
        'run-3',
      ),
    ).rejects.toThrow(new PublishStepError('secret-in-folder-name'));
    expect((await published(bucket)).key).toBe(before);
  });

  it('stops when the project exempts a file it would scan', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    const exempting = await publisherScan({
      configuration: `${SCAN_FILES.configuration}\n[[allowlists]]\npaths = ['''_generated/doc-a\\.md$''']\n`,
      ignore: '',
    });
    await planPublish({ ...common, drive, scan: exempting, now: NOW });

    await expect(
      publishDocument({
        ...common,
        drive,
        fileId: 'doc-a',
        holds: {},
        scan: exempting,
      }),
    ).rejects.toThrow(ScanExemptionError);
  });

  it('stops a document step whose scan is not the one the run planned with', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    const { exports } = await planPublish({
      ...common,
      drive,
      scan: SCAN,
      now: NOW,
    });
    const other = await publisherScan({ ...SCAN_FILES, ignore: '# new\n' });

    await expect(
      publishDocument({
        ...common,
        drive,
        fileId: exports[0]?.fileId ?? '',
        holds: {},
        scan: other,
      }),
    ).rejects.toThrow(new PublishStepError('scan-setup-changed'));
  });
});
