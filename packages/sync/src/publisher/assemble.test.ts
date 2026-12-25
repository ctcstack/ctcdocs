import type { ContentHealthConfiguration } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import {
  ACCESS,
  EMPTY,
  publishRun,
  RENDERED,
  type RenderedInput,
} from '../test-support/assemble-fixture.js';
import { BASE, item, T1 } from '../test-support/store-plan-fixture.js';
import type { DriveItem } from '../google/drive-types.js';
import { classId } from '../store/access.js';
import { sha256Hex } from '../store/canonical.js';
import { factsKey, htmlKey } from '../store/layout.js';
import { checkPublishedState } from '../store/check.js';
import { parseStoreMap } from '../store/map.js';
import {
  parsePublishedManifest,
  type PublishedManifest,
} from '../store/manifest.js';
import { isMdObject } from '../store/publish.js';
import {
  type AssembledPublish,
  RENDERER_VERSION,
  showsAddress,
} from './assemble.js';

/*
 * Alpha is everyone's, Beta the team's and Gamma under no rule, so admins'
 * alone. Only Beta's link to Alpha shows an address: whoever reads Beta may
 * read Alpha, while Alpha's readers may read neither Beta nor Gamma, and
 * Gamma's rules do not include Alpha's.
 */
const LINKS = {
  'doc-a': ['doc-b', 'doc-c'],
  'doc-b': ['doc-a'],
  'doc-c': ['doc-a'],
};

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
    const projection = (shortId: string) => {
      const found = md.put.find((entry) => entry.metadata.short_id === shortId);
      return found && text(found.bytes);
    };
    expect(projection(alpha.shortId)).toBe(
      [
        '# Alpha',
        '',
        'Text of doc-a.',
        '',
        `See [doc-b](/d/${beta.shortId}/).`,
        '',
        `See [doc-c](/d/${document(manifest, 'doc-c').shortId}/).`,
        '',
        'See [nothing](/missing/page/).',
        '',
      ].join('\n'),
    );
    expect(projection(beta.shortId)).toContain(
      `See [doc-a](/${alpha.address}/index.md).`,
    );
    expect(projection(document(manifest, 'doc-c').shortId)).toContain(
      `See [doc-a](/d/${alpha.shortId}/).`,
    );
    expect(alpha).toMatchObject({
      googleParentId: 'guides',
      order: null,
      folderPath: ['Guides'],
      readers: { groups: '*', chain: ['guides', 'root'] },
      links: {
        permanent: [beta.shortId, document(manifest, 'doc-c').shortId].sort(),
        addresses: ['missing/page'],
      },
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

  it('projects again the documents whose link shows an address that changed', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
    });
    const before = first.assembled.manifest;
    const items = changed(BASE, 'doc-a', { name: 'Alfa' });
    const second = await publishRun(
      { previous: before, items, links: LINKS },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { manifest, map, md } = second.assembled;
    const alfa = document(manifest, 'doc-a');
    const beta = document(manifest, 'doc-b');
    expect(alfa.address).not.toBe(document(before, 'doc-a').address);
    // Beta was not exported, but its link now shows Alfa's new address.
    expect(
      second.plan.documents.find(
        (planned) => planned.selected.item.id === 'doc-b',
      )?.needsExport,
    ).toBe(false);
    expect(second.read).toEqual([alfa.objects.text, beta.objects.text].sort());
    expect(md.put.map((entry) => entry.metadata.short_id).sort()).toEqual(
      [alfa.shortId, beta.shortId].sort(),
    );
    const projected = md.put.find(
      (entry) => entry.metadata.short_id === beta.shortId,
    );
    expect(projected && text(projected.bytes)).toContain(
      `(/${alfa.address}/index.md)`,
    );
    // Each projection's length is its text's, as the MCP server reports it.
    expect(beta.objects.characters).toBe(
      projected && text(projected.bytes).length,
    );
    expect(map.documents[beta.shortId]?.characters).toBe(
      beta.objects.characters,
    );
    // Gamma's link to Alfa stays its permanent link, so nothing changed.
    expect(document(manifest, 'doc-c').objects.md).toBe(
      document(before, 'doc-c').objects.md,
    );
    expect(document(manifest, 'doc-c').objects.characters).toBe(
      document(before, 'doc-c').objects.characters,
    );
    expect(document(manifest, 'doc-c').objects.characters).toBeGreaterThan(0);
    expect(map.redirects[document(before, 'doc-a').address]).toBe(alfa.shortId);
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

  it('writes again the md/ objects the bucket check found stale, and deletes the extra ones', async () => {
    const first = await publishRun({ previous: EMPTY, items: BASE });
    const before = first.assembled.manifest;
    const alpha = document(before, 'doc-a').shortId;
    // Nothing changed in Drive; a publish cut short left Alpha's md/ stale.
    const second = await publishRun(
      {
        previous: before,
        items: BASE,
        bucketMd: { stale: [alpha], extra: ['zz'] },
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    const { md } = second.assembled;
    expect(md.put.map((entry) => entry.metadata.short_id)).toEqual([alpha]);
    expect(md.delete).toContain('zz');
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

  it('files each document under a class of its own when Drive decides access', async () => {
    const drive = {
      source: 'drive' as const,
      admins: ACCESS.admins,
      rules: [],
    };
    const { assembled } = await publishRun({
      previous: EMPTY,
      items: BASE,
      access: drive,
    });
    await expectChecked(assembled, drive);
    expect(assembled.widened).toEqual([]);
    const documents = Object.values(assembled.manifest.documents);
    expect(
      Object.values(assembled.manifest.classes).sort((a, b) =>
        String(a.document).localeCompare(String(b.document)),
      ),
    ).toEqual(
      documents
        .map((entry) => ({ rules: [], document: entry.shortId }))
        .sort((a, b) => a.document.localeCompare(b.document)),
    );
    for (const entry of documents) {
      expect(assembled.manifest.classes[entry.class]).toEqual({
        rules: [],
        document: entry.shortId,
      });
      expect(entry.readers.groups).toBe('*');
      expect(entry.readers.held).toBeUndefined();
    }
    // What a deployed Worker and the next publish read back.
    expect(parseStoreMap(JSON.parse(JSON.stringify(assembled.map)))).toEqual(
      assembled.map,
    );
    expect(
      parsePublishedManifest(JSON.parse(JSON.stringify(assembled.manifest))),
    ).toEqual(assembled.manifest);
  });

  it("refuses a document filed under another document's Drive class", async () => {
    const drive = {
      source: 'drive' as const,
      admins: ACCESS.admins,
      rules: [],
    };
    const { assembled } = await publishRun({
      previous: EMPTY,
      items: BASE,
      access: drive,
    });
    const alpha = document(assembled.manifest, 'doc-a');
    const beta = document(assembled.manifest, 'doc-b');
    const problems = await checkPublishedState({
      manifest: {
        ...assembled.manifest,
        documents: {
          ...assembled.manifest.documents,
          'doc-b': { ...beta, class: alpha.class },
        },
      },
      map: {
        ...assembled.map,
        documents: {
          ...assembled.map.documents,
          [beta.shortId]: {
            ...(assembled.map.documents[beta.shortId] as NonNullable<
              (typeof assembled.map.documents)[string]
            >),
            class: alpha.class,
          },
        },
      },
      access: drive,
    });
    expect(problems).toContain(`document-readers:${beta.shortId}`);
  });

  it('holds nothing back when a project goes from Drive back to rules', async () => {
    const drive = {
      source: 'drive' as const,
      admins: ACCESS.admins,
      rules: [],
    };
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      access: drive,
    });
    const second = await publishRun(
      { previous: first.assembled.manifest, items: BASE },
      first.bucket,
    );
    expect(second.assembled.widened).toEqual([]);
    await expectChecked(second.assembled, ACCESS);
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
          items: changed(BASE, 'doc-a', { name: 'Alfa' }),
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

  it('keeps a link to a section page its permanent link', async () => {
    const links = { 'doc-c': ['team'] };
    const first = await publishRun({ previous: EMPTY, items: BASE, links });
    const before = first.assembled.manifest;
    const team = before.folders.team?.shortId;
    const projected = first.assembled.md.put.find(
      (entry) => entry.metadata.short_id === document(before, 'doc-c').shortId,
    );
    expect(projected && text(projected.bytes)).toContain(`(/d/${team}/)`);

    // A folder renamed leaves the document that links to it as it was.
    const second = await publishRun(
      {
        previous: before,
        items: changed(BASE, 'team', { name: 'Crew' }),
        links,
      },
      first.bucket,
    );
    await expectChecked(second.assembled, ACCESS);
    expect(second.assembled.manifest.folders.team?.address).not.toBe(
      before.folders.team?.address,
    );
    expect(second.read).not.toContain(document(before, 'doc-c').objects.text);
  });
});

/** What the test renderer was given for a document, from its parts. */
async function rendered(
  assembled: AssembledPublish,
  fileId: string,
): Promise<RenderedInput> {
  const key = document(assembled.manifest, fileId).objects.parts;
  const found = assembled.parts.find((entry) => entry.key === key);
  if (!found) {
    throw new Error('The test expected that document rendered.');
  }
  expect(found.key).toBe(
    htmlKey(
      document(assembled.manifest, fileId).shortId,
      await sha256Hex(found.bytes),
    ),
  );
  return JSON.parse(text(found.bytes)) as RenderedInput;
}

describe('assemblePublish with a renderer of parts', () => {
  it('renders every document of a first publish, with the links the rule shows', async () => {
    const { assembled, bucket } = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
      parts: RENDERED,
    });
    await expectChecked(assembled, ACCESS);
    const { manifest, map, parts } = assembled;
    expect(manifest.versions.renderer).toBe(`${RENDERER_VERSION} parts-test-1`);
    expect(parts.map((entry) => entry.key)).toEqual(
      Object.values(manifest.documents)
        .map((entry) => entry.objects.parts)
        .sort(),
    );
    const alpha = document(manifest, 'doc-a');
    const beta = document(manifest, 'doc-b');
    expect(map.documents[alpha.shortId]?.parts).toBe(alpha.objects.parts);

    const forBeta = await rendered(assembled, 'doc-b');
    expect(forBeta).toEqual({
      markdown: new TextDecoder().decode(bucket.get(beta.objects.text)),
      title: 'Beta',
      description: 'Text of doc-b.',
      links: { [`/d/${alpha.shortId}/`]: `/${alpha.address}/` },
    });
    expect((await rendered(assembled, 'doc-a')).links).toEqual({});
    expect((await rendered(assembled, 'doc-c')).links).toEqual({});
  });

  it('renders nothing again over unchanged Drive', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
      parts: RENDERED,
    });
    const second = await publishRun(
      {
        previous: first.assembled.manifest,
        items: BASE,
        links: LINKS,
        parts: RENDERED,
      },
      first.bucket,
    );
    expect(second.read).toEqual([]);
    expect(second.assembled.parts).toEqual([]);
    expect(second.assembled.manifest).toEqual(first.assembled.manifest);
  });

  it('renders a document again when a link of its may show its target', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      links: LINKS,
      parts: RENDERED,
    });
    // Beta moves up to the guides, where its move waits for a rule: Alpha's
    // link to it stays its permanent link. Once the guides' rule names the
    // team, the move settles, and Alpha's link shows Beta's address.
    const moved = changed(BASE, 'doc-b', { parents: ['guides'] });
    const waiting = await publishRun(
      {
        previous: first.assembled.manifest,
        items: moved,
        links: LINKS,
        parts: RENDERED,
      },
      first.bucket,
    );
    expect(waiting.assembled.widened).toEqual(['doc-b']);
    expect(document(waiting.assembled.manifest, 'doc-a').objects.parts).toBe(
      document(first.assembled.manifest, 'doc-a').objects.parts,
    );
    const confirmed = {
      ...ACCESS,
      rules: ACCESS.rules.map((rule) =>
        rule.folder === 'guides'
          ? { ...rule, readers: ['*', 'team@example.com'] }
          : rule,
      ),
    };
    const second = await publishRun(
      {
        previous: waiting.assembled.manifest,
        items: moved,
        links: LINKS,
        access: confirmed,
        parts: RENDERED,
      },
      waiting.bucket,
    );
    await expectChecked(second.assembled, confirmed);
    expect(second.assembled.widened).toEqual([]);
    const { manifest } = second.assembled;
    const alpha = document(manifest, 'doc-a');
    const beta = document(manifest, 'doc-b');
    expect(alpha.objects.text).toBe(
      document(first.assembled.manifest, 'doc-a').objects.text,
    );
    expect((await rendered(second.assembled, 'doc-a')).links).toEqual({
      [`/d/${beta.shortId}/`]: `/${beta.address}/`,
    });
    // Gamma links to Alpha, whose class and address did not change.
    expect(document(manifest, 'doc-c').objects.parts).toBe(
      document(first.assembled.manifest, 'doc-c').objects.parts,
    );
  });

  it('renders every document again under a new renderer', async () => {
    const first = await publishRun({
      previous: EMPTY,
      items: BASE,
      parts: RENDERED,
    });
    const second = await publishRun(
      {
        previous: first.assembled.manifest,
        items: BASE,
        parts: { ...RENDERED, version: 'test-2' },
      },
      first.bucket,
    );
    expect(second.read).toHaveLength(3);
    // The same bytes are written again, so a lost object comes back.
    expect(second.assembled.parts).toEqual(first.assembled.parts);
    expect(second.assembled.md.put).toEqual([]);
    expect(second.assembled.manifest.versions.renderer).toBe(
      `${RENDERER_VERSION} parts-test-2`,
    );

    // Without a renderer, no document names parts.
    const third = await publishRun(
      { previous: second.assembled.manifest, items: BASE },
      first.bucket,
    );
    expect(third.assembled.parts).toEqual([]);
    expect(
      Object.values(third.assembled.manifest.documents).map(
        (entry) => entry.objects.parts,
      ),
    ).toEqual([undefined, undefined, undefined]);
  });
});

describe('assemblePublish with rules for headers and titles', () => {
  const rules = (retired: readonly string[]): ContentHealthConfiguration => ({
    header: {
      fields: [{ name: 'Status', values: ['Draft', 'Old'] }, { name: 'Owner' }],
      owner: 'Owner',
      status: { field: 'Status', offSite: ['Draft'], review: [], retired },
    },
    titles: { labels: ['Alpha'], separator: '—', dates: true, avoid: [] },
    bankAccounts: false,
  });
  const openings = { 'doc-a': 'Status: Old\n\nOwner: Kim\n\n' };
  const input = { items: BASE, links: LINKS, parts: RENDERED, openings };

  it('records what each document says of itself, and describes it by its text', async () => {
    const { assembled } = await publishRun({
      ...input,
      previous: EMPTY,
      rules: rules(['Old']),
    });
    await expectChecked(assembled, ACCESS);
    const { manifest, map } = assembled;
    const alpha = document(manifest, 'doc-a');
    expect(alpha.labels).toEqual({
      type: 'Alpha',
      status: 'Old',
      mark: 'retired',
      owner: 'Kim',
    });
    expect(alpha.description).toBe('Text of doc-a.');
    expect((await rendered(assembled, 'doc-a')).description).toBe(
      'Text of doc-a.',
    );
    expect(map.documents[alpha.shortId]?.labels).toEqual(alpha.labels);
    expect(document(manifest, 'doc-b')).not.toHaveProperty('labels');
  });

  it('keeps them without reading a text, until the rules change', async () => {
    const first = await publishRun({
      ...input,
      previous: EMPTY,
      rules: rules(['Old']),
    });
    const again = await publishRun(
      {
        ...input,
        previous: first.assembled.manifest,
        rules: rules(['Old']),
      },
      first.bucket,
    );
    expect(again.read).toEqual([]);
    expect(again.assembled.manifest).toEqual(first.assembled.manifest);

    // Another rule reads every text the store holds, and exports nothing.
    const changedRules = await publishRun(
      { ...input, previous: first.assembled.manifest, rules: rules([]) },
      first.bucket,
    );
    expect(changedRules.read).toHaveLength(3);
    expect(
      changedRules.plan.documents.some((planned) => planned.needsExport),
    ).toBe(false);
    expect(document(changedRules.assembled.manifest, 'doc-a').labels).toEqual({
      type: 'Alpha',
      status: 'Old',
      owner: 'Kim',
    });

    // Without rules, a document says nothing and opens with its header.
    const none = await publishRun(
      { ...input, previous: first.assembled.manifest },
      first.bucket,
    );
    const alpha = document(none.assembled.manifest, 'doc-a');
    expect(alpha).not.toHaveProperty('labels');
    expect(alpha.description).toBe('Status: Old');
  });
});

describe('assemblePublish with company facts', () => {
  const facts = (value: string) => ({
    sheet: 'doc-a',
    object: factsKey(value === '100 €' ? 'a'.repeat(64) : 'b'.repeat(64)),
    facts: new Map([
      [
        'shop.free_from',
        { key: 'shop.free_from', value, type: 'text' as const, section: 'S' },
      ],
    ]),
  });
  const run = (
    previous: PublishedManifest,
    companyFacts: ReturnType<typeof facts>,
    bucket?: Map<string, Uint8Array>,
  ) =>
    publishRun(
      {
        previous,
        items: BASE,
        links: LINKS,
        parts: RENDERED,
        line: 'Free from {fact:shop.free_from}.\n',
        companyFacts,
      },
      bucket,
    );

  it('takes the values back from a document once the sheet is out of its reach', async () => {
    // Beta links nothing, so only what its references show renders it again.
    const run = (
      previous: PublishedManifest,
      items: readonly DriveItem[],
      bucket?: Map<string, Uint8Array>,
    ) =>
      publishRun(
        {
          previous,
          items,
          parts: RENDERED,
          line: 'Free from {fact:shop.free_from}.\n',
          companyFacts: facts('100 €'),
        },
        bucket,
      );
    const first = await run(EMPTY, BASE);
    expect((await rendered(first.assembled, 'doc-b')).markdown).toContain(
      'Free from 100 €.',
    );

    // Under no rule, the sheet is read by admins alone: not Beta's readers.
    const moved = await run(
      first.assembled.manifest,
      changed(BASE, 'doc-a', { parents: ['root'] }),
      first.bucket,
    );
    const beta = document(moved.assembled.manifest, 'doc-b');
    expect(moved.read).toContain(beta.objects.text);
    expect((await rendered(moved.assembled, 'doc-b')).markdown).toContain(
      'Free from {fact:shop.free_from}.',
    );
  });

  it('fills what the link rule shows, and renders again only what changed', async () => {
    // Alpha is the sheet. Beta may show its address, Gamma may not.
    const first = await run(EMPTY, facts('100 €'));
    await expectChecked(first.assembled, ACCESS);
    const { manifest } = first.assembled;
    expect(manifest.companyFacts).toEqual({
      sheet: 'doc-a',
      object: facts('100 €').object,
    });
    expect(manifest.store.objects).toContain(facts('100 €').object);
    const md = (fileId: string) =>
      text(
        first.assembled.md.put.find(
          (entry) =>
            entry.metadata.short_id === document(manifest, fileId).shortId,
        )?.bytes ?? new Uint8Array(),
      );
    expect(md('doc-b')).toContain('Free from [100 €](#fact:shop.free_from).');
    expect((await rendered(first.assembled, 'doc-b')).markdown).toContain(
      'Free from 100 €.',
    );
    for (const unfilled of ['doc-a', 'doc-c']) {
      expect(md(unfilled)).toContain('Free from {fact:shop.free_from}.');
      expect((await rendered(first.assembled, unfilled)).markdown).toContain(
        'Free from {fact:shop.free_from}.',
      );
    }
    expect(document(manifest, 'doc-b').objects.companyFacts?.keys).toEqual([
      'shop.free_from',
    ]);
    // The map names the object, the sheet and what each document names.
    const { map } = first.assembled;
    expect(map.companyFacts).toEqual({
      object: facts('100 €').object,
      sheet: document(manifest, 'doc-a').shortId,
    });
    expect(map.documents[document(manifest, 'doc-b').shortId]?.facts).toEqual([
      'shop.free_from',
    ]);

    const second = await run(manifest, facts('90 €'), first.bucket);
    const beta = document(second.assembled.manifest, 'doc-b');
    expect(second.read).toEqual([beta.objects.text]);
    expect(
      second.assembled.md.put.map((entry) => entry.metadata.short_id),
    ).toEqual([beta.shortId]);
    expect((await rendered(second.assembled, 'doc-b')).markdown).toContain(
      'Free from 90 €.',
    );

    const third = await run(
      second.assembled.manifest,
      facts('90 €'),
      first.bucket,
    );
    expect(third.read).toEqual([]);
    expect(third.assembled.manifest).toEqual(second.assembled.manifest);

    // A sheet that leaves the site takes its values with it.
    const gone = await publishRun(
      {
        previous: second.assembled.manifest,
        items: BASE.filter((entry) => entry.id !== 'doc-a'),
        links: LINKS,
        parts: RENDERED,
        line: 'Free from {fact:shop.free_from}.\n',
        companyFacts: facts('90 €'),
      },
      first.bucket,
    );
    expect(gone.assembled.manifest.companyFacts).toBeUndefined();
    expect(gone.assembled.map.companyFacts).toBeUndefined();
    expect(
      Object.values(gone.assembled.map.documents).some(
        (entry) => entry.facts !== undefined,
      ),
    ).toBe(false);
    expect((await rendered(gone.assembled, 'doc-b')).markdown).toContain(
      'Free from {fact:shop.free_from}.',
    );
  });
});

describe('showsAddress', () => {
  it("shows a target whose rules are among the linking document's and whose move does not wait", () => {
    expect(showsAddress({ rules: ['a', 'b'] }, { rules: ['a'] })).toBe(true);
    expect(showsAddress({ rules: ['a'] }, { rules: ['a'] })).toBe(true);
    expect(showsAddress({ rules: [] }, { rules: [] })).toBe(true);
    expect(showsAddress({ rules: ['a'] }, { rules: ['a', 'b'] })).toBe(false);
    expect(showsAddress({ rules: [] }, { rules: ['a'] })).toBe(false);
    // Under no rule, a document is read by admins alone.
    expect(showsAddress({ rules: ['a'] }, { rules: [] })).toBe(false);
    expect(
      showsAddress({ rules: ['a'] }, { rules: ['a'], held: ['g@example.com'] }),
    ).toBe(false);
  });
});
