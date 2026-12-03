import { describe, expect, it } from 'vitest';

import { ACCESS, EMPTY, publishRun } from '../test-support/assemble-fixture.js';
import { BASE, item, T1 } from '../test-support/store-plan-fixture.js';
import type { DriveItem } from '../google/drive-types.js';
import { classId } from '../store/access.js';
import { htmlKey } from '../store/layout.js';
import { checkPublishedState } from '../store/check.js';
import {
  type PublishedManifest,
  storeIndexOfDocuments,
} from '../store/manifest.js';
import { isMdObject } from '../store/publish.js';
import type { AssembledPublish } from './assemble.js';

const LINKS = { 'doc-a': ['doc-b'], 'doc-c': ['doc-a'] };

function changed(
  items: readonly DriveItem[],
  id: string,
  change: Partial<DriveItem>,
): DriveItem[] {
  return items.map((entry) =>
    entry.id === id ? { ...entry, ...change } : entry,
  );
}

async function expectChecked(
  assembled: AssembledPublish,
  access: typeof ACCESS | undefined,
) {
  expect(
    await checkPublishedState({
      manifest: assembled.manifest,
      map: assembled.map,
      access,
    }),
  ).toEqual([]);
}

function document(manifest: PublishedManifest, fileId: string) {
  const found = manifest.documents[fileId];
  if (!found) {
    throw new Error('The test expected that document.');
  }
  return found;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('assemblePublish', () => {
  it('assembles a first publish the check accepts, and projects every document', async () => {
    const { assembled } = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    await expectChecked(assembled, ACCESS);
    const { manifest, md } = assembled;
    expect(Object.keys(manifest.documents).sort()).toEqual([
      'doc-a',
      'doc-b',
      'doc-c',
    ]);
    expect(md.put.map((entry) => entry.metadata.short_id)).toEqual(
      Object.values(manifest.documents)
        .map((entry) => entry.shortId)
        .sort(),
    );
    expect(md.delete).toEqual([]);
    for (const entry of md.put) {
      expect(await isMdObject(entry.bytes, entry.metadata)).toBe(true);
    }
    const alpha = document(manifest, 'doc-a');
    const beta = document(manifest, 'doc-b');
    const projected = md.put.find(
      (entry) => entry.metadata.short_id === alpha.shortId,
    );
    expect(projected && text(projected.bytes)).toBe(
      [
        '# Alpha',
        '',
        'Text of doc-a.',
        '',
        `See [doc-b](/${beta.address}/index.md).`,
        '',
        'See [nothing](/missing/page/).',
        '',
      ].join('\n'),
    );
    expect(alpha).toMatchObject({
      googleParentId: 'guides',
      order: null,
      folderPath: ['Guides'],
      readers: { groups: '*', chain: ['guides', 'root'] },
      links: { permanent: [beta.shortId], addresses: ['missing/page'] },
    });
    expect(manifest.classes[alpha.class]).toEqual({ rules: ['guides'] });
    expect(beta.readers).toEqual({
      groups: ['team@example.com'],
      chain: ['team', 'guides', 'root'],
    });
    expect(manifest.classes[beta.class]).toEqual({
      rules: ['guides', 'team'],
    });
    // A document under no rule is read by admins only.
    expect(document(manifest, 'doc-c').readers.groups).toEqual([]);
    expect(manifest.folders.guides).toMatchObject({
      label: 'Guides',
      order: 1,
      address: 'guides',
    });
  });

  it('reads nothing and writes the same state when nothing changed', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    const second = await publishRun(
      { previous: first.assembled.manifest, items: BASE, links: LINKS },
      first.bucket,
    );
    expect(second.read).toEqual([]);
    expect(second.assembled.md).toEqual({ put: [], delete: [] });
    expect(second.assembled.manifest).toEqual(first.assembled.manifest);
    expect(second.assembled.map).toEqual(first.assembled.map);
  });

  it('projects again the documents that link to one whose address changed', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    const before = first.assembled.manifest;
    const items = changed(BASE, 'doc-b', { name: 'Bravo' });
    const second = await publishRun(
      { previous: before, items, links: LINKS },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { manifest, map, md } = second.assembled;
    const alpha = document(manifest, 'doc-a');
    const bravo = document(manifest, 'doc-b');
    expect(bravo.address).not.toBe(document(before, 'doc-b').address);
    // Alpha was not exported, but its link now names Bravo's new address.
    expect(
      second.plan.documents.find(
        (planned) => planned.selected.item.id === 'doc-a',
      )?.needsExport,
    ).toBe(false);
    expect(second.read).toEqual(
      [alpha.objects.text, bravo.objects.text].sort(),
    );
    expect(md.put.map((entry) => entry.metadata.short_id).sort()).toEqual(
      [alpha.shortId, bravo.shortId].sort(),
    );
    const projected = md.put.find(
      (entry) => entry.metadata.short_id === alpha.shortId,
    );
    expect(projected && text(projected.bytes)).toContain(
      `(/${bravo.address}/index.md)`,
    );
    expect(alpha.objects.md).not.toBe(document(before, 'doc-a').objects.md);
    // Gamma links to Alpha, whose address did not change.
    expect(document(manifest, 'doc-c').objects.md).toBe(
      document(before, 'doc-c').objects.md,
    );
    expect(map.redirects[document(before, 'doc-b').address]).toBe(
      bravo.shortId,
    );
  });

  it('deletes the md/ object of a document that left, and the classes no one uses', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    const before = first.assembled.manifest;
    const second = await publishRun(
      {
        previous: before,
        items: BASE.filter((entry) => entry.id !== 'doc-b'),
        links: LINKS,
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { manifest, md } = second.assembled;
    expect(md.delete).toEqual([document(before, 'doc-b').shortId]);
    expect(Object.keys(manifest.classes)).toHaveLength(2);
    expect(Object.keys(manifest.classes)).not.toContain(
      document(before, 'doc-b').class,
    );
  });

  it('keeps the readers both places allow while a widening move waits for a rule', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    // Beta moves from the team's folder up to one every member reads.
    const moved = changed(BASE, 'doc-b', { parents: ['guides'] });
    const second = await publishRun(
      { previous: first.assembled.manifest, items: moved },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { manifest, widened } = second.assembled;
    const beta = document(manifest, 'doc-b');
    expect(widened).toEqual(['doc-b']);
    expect(beta.readers.groups).toEqual(['team@example.com']);
    expect(beta.readers.chain).toEqual(['team', 'guides', 'root']);
    expect(beta.readers.held?.chain).toEqual(['guides', 'root']);
    expect(manifest.classes[beta.class]).toEqual({
      rules: ['guides'],
      held: ['team@example.com'],
    });

    // It still waits on the next run, until a rule on its chain changes.
    const third = await publishRun(
      { previous: manifest, items: moved },
      second.bucket,
    );
    await expectChecked(third.assembled, ACCESS);
    expect(third.assembled.widened).toEqual(['doc-b']);
    expect(third.assembled.manifest).toEqual(manifest);

    const confirmed = {
      ...ACCESS,
      rules: ACCESS.rules.map((rule) =>
        rule.folder === 'guides'
          ? { ...rule, readers: ['*', 'team@example.com'] }
          : rule,
      ),
    };
    const fourth = await publishRun(
      { previous: manifest, items: moved, access: confirmed },
      third.bucket,
    );
    await expectChecked(fourth.assembled, confirmed);
    const settled = document(fourth.assembled.manifest, 'doc-b');
    expect(fourth.assembled.widened).toEqual([]);
    expect(settled.readers).toEqual({ groups: '*', chain: ['guides', 'root'] });
    expect(settled.class).toBe(await classId({ rules: ['guides'] }));
    // Only its class changed, so its md/ object is put again with it.
    expect(fourth.assembled.md.put.map((entry) => entry.metadata)).toEqual([
      expect.objectContaining({ short_id: settled.shortId }),
    ]);
  });

  it('records a held document at the version that failed, and keeps its last version', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    const edited = changed(BASE, 'doc-c', { modifiedTime: T1 });
    const second = await publishRun(
      {
        previous: first.assembled.manifest,
        items: edited,
        heldBefore: new Map([['doc-c', { reason: 'export-too-large' }]]),
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { manifest, md } = second.assembled;
    expect(manifest.held).toEqual({
      'doc-c': { reason: 'export-too-large', googleModifiedTime: T1 },
    });
    expect(document(manifest, 'doc-c')).toEqual(
      document(first.assembled.manifest, 'doc-c'),
    );
    expect(md).toEqual({ put: [], delete: [] });
  });

  it('files every document under every member without access rules', async () => {
    const { assembled } = await publishRun({
      previous: EMPTY,
      items: BASE,
      access: undefined,
    });
    await expectChecked(assembled, undefined);
    expect(Object.values(assembled.manifest.classes)).toEqual([{ rules: [] }]);
    expect(document(assembled.manifest, 'doc-b').readers).toEqual({
      groups: '*',
      chain: ['team', 'guides', 'root'],
    });
  });

  it('projects every document again under a new projection, and puts only what changed', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    const previous = {
      ...first.assembled.manifest,
      versions: { ...first.assembled.manifest.versions, renderer: 'md-0' },
    };
    const second = await publishRun({ previous, items: BASE }, first.bucket);
    expect(second.read).toHaveLength(3);
    expect(second.assembled.md.put).toEqual([]);
    expect(second.assembled.manifest).toEqual(first.assembled.manifest);
  });

  it('refuses a plan whose export did not come back, or a text the bucket lacks', async () => {
    await expect(
      publishRun({ previous: EMPTY, items: BASE, lose: 'doc-a' }),
    ).rejects.toThrow('A document the plan exports was not converted.');
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    await expect(
      publishRun(
        {
          previous: first.assembled.manifest,
          items: changed(BASE, 'doc-b', { name: 'Bravo' }),
          links: LINKS,
        },
        new Map(),
      ),
    ).rejects.toThrow("A document's text is not in the bucket.");
  });

  it('adds a document a run finds, and projects only it', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    const second = await publishRun(
      {
        previous: first.assembled.manifest,
        items: [...BASE, item('doc-d', '02 - Delta', 'team')],
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const delta = document(second.assembled.manifest, 'doc-d');
    expect(delta.order).toBe(2);
    expect(delta.title).toBe('02 - Delta');
    expect(second.read).toEqual([delta.objects.text]);
  });

  it('projects again a document whose link to a section page now leads elsewhere', async () => {
    const links = { 'doc-c': ['team'] };
    const first = await publishRun({ previous: EMPTY, items: BASE, links });
    const before = first.assembled.manifest;
    const second = await publishRun(
      {
        previous: before,
        items: changed(BASE, 'team', { name: 'Crew' }),
        links,
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const gamma = document(second.assembled.manifest, 'doc-c');
    expect(
      second.plan.documents.find(
        (planned) => planned.selected.item.id === 'doc-c',
      )?.needsExport,
    ).toBe(false);
    expect(second.read).toContain(gamma.objects.text);
    const crew = second.assembled.manifest.folders.team?.address;
    expect(crew).not.toBe(before.folders.team?.address);
    const projected = second.assembled.md.put.find(
      (entry) => entry.metadata.short_id === gamma.shortId,
    );
    expect(projected && text(projected.bytes)).toContain(`(/${crew}/)`);
  });

  it('keeps the rendered parts of a document it does not export', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    const gamma = document(first.assembled.manifest, 'doc-c');
    const parts = htmlKey(gamma.shortId, 'f'.repeat(64));
    const documents = {
      ...first.assembled.manifest.documents,
      'doc-c': { ...gamma, objects: { ...gamma.objects, parts } },
    };
    const previous = {
      ...first.assembled.manifest,
      documents,
      store: storeIndexOfDocuments(documents),
    };
    const second = await publishRun({ previous, items: BASE }, first.bucket);
    expect(document(second.assembled.manifest, 'doc-c').objects.parts).toBe(
      parts,
    );
    expect(second.assembled.map.documents[gamma.shortId]?.parts).toBe(parts);
    // Exported again, it is rendered anew and names no parts until then.
    const third = await publishRun(
      { previous, items: changed(BASE, 'doc-c', { modifiedTime: T1 }) },
      first.bucket,
    );
    expect(
      document(third.assembled.manifest, 'doc-c').objects.parts,
    ).toBeUndefined();
  });
});
