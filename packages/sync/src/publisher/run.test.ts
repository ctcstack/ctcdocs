import { describe, expect, it } from 'vitest';

import {
  BASE_CASE,
  caseDrive,
  directSteps,
  type PublishCase,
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
  PublishStepError,
  runPublish,
  writePublish,
} from './run.js';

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

async function run(bucket: StoreBucket, input: PublishCase, runId = 'run-1') {
  const drive = caseDrive(input);
  const steps = directSteps();
  const result = await runPublish(steps, {
    bucket,
    drive,
    settings: SETTINGS,
    runId,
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
    const common = { bucket, drive, settings: SETTINGS, runId: 'run-1' };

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
    await planPublish({ ...common, drive, now: NOW });

    await expect(
      writePublish({ ...common, holds: {}, now: NOW }),
    ).rejects.toThrow(new PublishStepError('document-not-converted'));
    expect(await readPointer(bucket)).toBeUndefined();
  });

  it('reaches the same state when its write step runs again', async () => {
    const bucket = memoryStoreBucket(() => NOW);
    const drive = caseDrive(BASE_CASE);
    const common = { bucket, settings: SETTINGS, runId: 'run-1' };
    const { exports } = await planPublish({ ...common, drive, now: NOW });
    for (const { fileId } of exports) {
      await publishDocument({ ...common, drive, fileId, holds: {} });
    }
    const confirmed = await confirmPublish({ ...common, drive, holds: {} });
    expect(confirmed.exports).toEqual([]);

    await writePublish({ ...common, holds: confirmed.holds, now: NOW });
    const first = await published(bucket);
    await writePublish({ ...common, holds: confirmed.holds, now: NOW });

    expect((await published(bucket)).key).toBe(first.key);
  });
});
