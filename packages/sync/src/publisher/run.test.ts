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
import { BASE, item } from '../test-support/store-plan-fixture.js';
import { memoryStoreBucket, type StoreBucket } from '../store/bucket.js';
import { checkPublishedState } from '../store/check.js';
import { checkStore } from '../store/maintain.js';
import { parsePublishedManifest } from '../store/manifest.js';
import { parseStoreMap } from '../store/map.js';
import { readManifest, readPointer } from '../store/state.js';
import {
  confirmPublish,
  planPublish,
  publishDocument,
  type PublishedEdit,
  type PublishIndex,
  type PublishRecords,
  PublishStepError,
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
) {
  const drive = caseDrive(input);
  const steps = directSteps();
  const result = await runPublish(steps, {
    bucket,
    drive,
    settings: SETTINGS,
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
  it('publishes every document into an empty bucket, one step each', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const { result, steps, exported } = await run(bucket, BASE_CASE);

    expect(result).toMatchObject({ committed: true, documents: 3, held: 0 });
    expect(exported.sort()).toEqual(['doc-a', 'doc-b', 'doc-c']);
    expect(steps[0]).toBe('plan');
    expect(steps.filter((name) => name.startsWith('document '))).toHaveLength(
      3,
    );
    expect(steps.slice(-3)).toEqual(['confirm 1', 'write', 'finish']);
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
    expect(steps).toEqual(['plan', 'confirm 1', 'write', 'finish']);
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
    expect(steps.slice(-2)).toEqual(['index', 'finish']);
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
    expect(first.steps.slice(-2)).toEqual(['record', 'finish']);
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
    expect(third.steps.slice(-2)).toEqual(['record', 'finish']);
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
