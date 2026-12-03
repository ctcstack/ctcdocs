import { describe, expect, it } from 'vitest';

import {
  BASE,
  common,
  decisions,
  firstPublish,
  item,
  type Published,
  T1,
} from '../test-support/store-plan-fixture.js';
import type { DriveItem } from '../google/drive-types.js';
import type { PublishedDocument } from '../store/manifest.js';
import { type ExistingDocumentFacts, planRun } from './plan-run.js';
import { planFromStore } from './store-plan.js';

/** Plans `items` over a published state both ways, and checks they agree. */
function bothWays(
  published: Published,
  items: readonly DriveItem[],
  options: {
    missing?: readonly string[];
    links?: Record<string, PublishedDocument['links']>;
  } = {},
) {
  const missing = new Set(options.missing ?? []);
  const fromGit = planRun({
    ...common(items),
    manifest: published.git,
    existing: (fileId): ExistingDocumentFacts | undefined => {
      const document = published.store.documents[fileId];
      if (!document) {
        return undefined;
      }
      const incomplete = [
        document.objects.text,
        ...(document.objects.parts === undefined
          ? []
          : [document.objects.parts]),
        ...document.objects.files,
      ].some((key) => missing.has(key));
      return {
        published: !incomplete,
        folderPath: incomplete ? undefined : document.folderPath,
        links: incomplete
          ? undefined
          : () => [
              ...document.links.google.map((fileId) => ({
                kind: 'google' as const,
                fileId,
                typed: false,
              })),
            ],
        outputInvalid: incomplete,
        hasAssets: true,
      };
    },
  });
  const fromStore = planFromStore({
    ...common(items),
    manifest: published.store,
    missing: [...missing],
  });
  expect(decisions(fromStore)).toEqual(decisions(fromGit));
  return decisions(fromStore);
}

const exported = (plan: ReturnType<typeof decisions>) =>
  plan.documents.filter((entry) => entry.needsExport).map((entry) => entry.id);

describe('planRun', () => {
  it('reads no page links when nothing links could notice changed', () => {
    const published = firstPublish(BASE);
    let reads = 0;
    planRun({
      ...common(
        BASE.map((entry) =>
          entry.id === 'doc-a' ? { ...entry, modifiedTime: T1 } : entry,
        ),
      ),
      manifest: published.git,
      existing: () => ({
        published: true,
        folderPath: undefined,
        links: () => {
          reads += 1;
          return [];
        },
        outputInvalid: false,
        hasAssets: false,
      }),
    });
    expect(reads).toBe(0);
  });
});

describe('planFromStore', () => {
  it('exports nothing when Drive has not changed', () => {
    const plan = bothWays(firstPublish(BASE), BASE);
    expect(exported(plan)).toEqual([]);
    expect(plan.documents).toHaveLength(3);
  });

  it('exports a document edited in Drive, and no other', () => {
    const items = BASE.map((entry) =>
      entry.id === 'doc-a' ? { ...entry, modifiedTime: T1 } : entry,
    );
    expect(exported(bothWays(firstPublish(BASE), items))).toEqual(['doc-a']);
  });

  it('moves the address of a renamed document and keeps a redirect', () => {
    const published = firstPublish(BASE);
    const items = BASE.map((entry) =>
      entry.id === 'doc-a' ? { ...entry, name: 'Alpha renamed' } : entry,
    );
    const plan = bothWays(published, items);
    const before = published.store.documents['doc-a']?.address;
    const after = plan.documents.find((entry) => entry.id === 'doc-a');
    expect(after?.address).not.toBe(before);
    expect(after?.needsExport).toBe(true);
    expect(Object.keys(plan.redirects)).toEqual([before]);
  });

  it('exports the documents under a renamed folder, and only them', () => {
    const items = BASE.map((entry) =>
      entry.id === 'team' ? { ...entry, name: 'Crew' } : entry,
    );
    expect(exported(bothWays(firstPublish(BASE), items))).toEqual(['doc-b']);
  });

  it('exports a document whose objects the store lost', () => {
    const published = firstPublish(BASE);
    const parts = published.store.documents['doc-c']?.objects.parts ?? '';
    expect(exported(bothWays(published, BASE, { missing: [parts] }))).toEqual([
      'doc-c',
    ]);
  });

  it('exports a page whose link starts to name a published document', () => {
    const published = firstPublish(BASE, {
      'doc-c': { permanent: [], google: ['doc-new'], addresses: [] },
    });
    const items = [...BASE, item('doc-new', 'Delta', 'root')];
    expect(exported(bothWays(published, items))).toEqual(['doc-c', 'doc-new']);
  });

  it('exports everything under a new converter', () => {
    const published = firstPublish(BASE);
    const older: Published = {
      git: { ...published.git, converterVersion: 'older' },
      store: {
        ...published.store,
        versions: { ...published.store.versions, converter: 'older' },
      },
    };
    const plan = bothWays(older, BASE);
    expect(plan.versionChanged).toBe(true);
    expect(exported(plan)).toEqual(['doc-a', 'doc-b', 'doc-c']);
  });

  it('removes a document Drive no longer has', () => {
    const items = BASE.filter((entry) => entry.id !== 'doc-b');
    const plan = bothWays(firstPublish(BASE), items);
    expect(plan.documents.map((entry) => entry.id)).toEqual(['doc-a', 'doc-c']);
  });
});
