import { describe, expect, it } from 'vitest';

import {
  ACCESS,
  publishedState,
  SEEDS,
} from '../test-support/published-state.js';
import { classId, type StoreClass } from './access.js';
import { checkPublishedState } from './check.js';
import { htmlKey } from './layout.js';
import type { PublishedManifest } from './manifest.js';
import type { MapDocument, StoreMap } from './map.js';

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };

async function state() {
  const built = await publishedState();
  // Cloned apart, so a change to the map is not also made to the manifest.
  return {
    manifest: structuredClone(built.manifest),
    map: structuredClone(built.map),
  } as unknown as {
    manifest: Mutable<PublishedManifest>;
    map: Mutable<StoreMap>;
  };
}

function check(built: { manifest: unknown; map: unknown }) {
  return checkPublishedState({
    manifest: built.manifest as PublishedManifest,
    map: built.map as StoreMap,
    access: ACCESS,
  });
}

function mapDocument(
  map: Mutable<StoreMap>,
  shortId: string,
): Mutable<MapDocument> {
  const document = map.documents[shortId];
  if (!document) {
    throw new Error('The test expected that document.');
  }
  return document;
}

/** Files `shortId` under `storeClass` in the map and the manifest alike. */
async function refile(
  built: { manifest: Mutable<PublishedManifest>; map: Mutable<StoreMap> },
  shortId: string,
  storeClass: StoreClass,
) {
  const id = await classId(storeClass);
  built.map.classes[id] = structuredClone(storeClass) as Mutable<StoreClass>;
  built.manifest.classes[id] = structuredClone(
    storeClass,
  ) as Mutable<StoreClass>;
  mapDocument(built.map, shortId).class = id;
  const document = Object.values(built.manifest.documents).find(
    (candidate) => candidate.shortId === shortId,
  );
  if (!document) {
    throw new Error('The test expected that document.');
  }
  document.class = id;
}

describe('checkPublishedState', () => {
  it('finds nothing wrong with a state assembled as a publish would', async () => {
    expect(await check(await state())).toEqual([]);
  });

  it('refuses a map that files a closed document under an open class', async () => {
    const built = await state();
    // The loose document has no rule; give it the open folder's class.
    await refile(built, 'dddddd', { rules: ['open'] });
    // Served to admins only either way; the publish still refuses it.
    const problems = await check(built);
    expect(problems).toContain('document-place:dddddd');
    expect(problems).not.toContain('document-readers:dddddd');
  });

  it('refuses a class that drops the rule that narrows it', async () => {
    const built = await state();
    await refile(built, 'bbbbbb', { rules: ['open'] });
    const problems = await check(built);
    expect(problems).toContain('document-place:bbbbbb');
  });

  it('refuses a waiting move published without its narrowing', async () => {
    const seeds = SEEDS.map((seed) =>
      seed.shortId === 'bbbbbb'
        ? { ...seed, groups: ['team@example.com'], held: ['team@example.com'] }
        : seed,
    );
    const waiting = await publishedState(seeds);
    const built = {
      manifest: structuredClone(waiting.manifest),
      map: structuredClone(waiting.map),
    } as unknown as {
      manifest: Mutable<PublishedManifest>;
      map: Mutable<StoreMap>;
    };
    expect(await check(built)).toEqual([]);
    await refile(built, 'bbbbbb', { rules: ['open', 'team'] });
    expect(await check(built)).toContain('document-readers:bbbbbb');
  });

  it('refuses a map that moves a document the manifest did not move', async () => {
    const built = await state();
    mapDocument(built.map, 'bbbbbb').folder = 'open';
    const problems = await check(built);
    expect(problems).toContain('document-differs:bbbbbb');
    expect(problems).toContain('document-readers:bbbbbb');
  });

  it('refuses a class whose name is not its content', async () => {
    const built = await state();
    const id = mapDocument(built.map, 'bbbbbb').class;
    const storeClass = built.map.classes[id];
    if (!storeClass) {
      throw new Error('The test expected that class.');
    }
    storeClass.rules = ['open'];
    const problems = await check(built);
    expect(problems).toContain(`class-name:${id}`);
    expect(problems).toContain(`class-differs:${id}`);
  });

  it('refuses a folder tree that loops or leaves the root', async () => {
    const built = await state();
    const team = built.map.folders.team;
    if (!team) {
      throw new Error('The test expected that folder.');
    }
    team.parent = 'deep';
    const problems = await check(built);
    expect(problems).toContain('folder-loop:team');
    expect(problems).toContain('document-readers:bbbbbb');
  });

  it('refuses a document missing from the map, or one it does not know', async () => {
    const built = await state();
    const team = mapDocument(built.map, 'bbbbbb');
    delete built.map.documents.bbbbbb;
    built.map.documents.eeeeee = team;
    const problems = await check(built);
    expect(problems).toContain('document-missing:bbbbbb');
    expect(problems).toContain('document-unknown:eeeeee');
  });

  it("refuses a document served from another document's parts", async () => {
    const built = await state();
    const parts = htmlKey('aaaaaa', 'f'.repeat(64));
    mapDocument(built.map, 'bbbbbb').parts = parts;
    const document = built.manifest.documents['doc-team'];
    if (!document) {
      throw new Error('The test expected that document.');
    }
    document.objects.parts = parts;
    expect(await check(built)).toContain('document-parts:bbbbbb');
  });

  it('accepts a document without parts until the renderer writes them, in both or neither', async () => {
    const built = await state();
    const document = built.manifest.documents['doc-team'];
    if (!document) {
      throw new Error('The test expected that document.');
    }
    const parts = document.objects.parts ?? '';
    delete document.objects.parts;
    delete mapDocument(built.map, 'bbbbbb').parts;
    expect(await check(built)).toEqual([]);
    mapDocument(built.map, 'bbbbbb').parts = parts;
    expect(await check(built)).toContain('document-differs:bbbbbb');
  });

  it('refuses a map whose labels are not the ones the manifest records', async () => {
    const built = await state();
    mapDocument(built.map, 'bbbbbb').labels = { status: 'Active' };
    expect(await check(built)).toContain('document-differs:bbbbbb');
    const document = built.manifest.documents['doc-team'];
    if (!document) {
      throw new Error('The test expected that document.');
    }
    document.labels = { status: 'Active' };
    expect(await check(built)).toEqual([]);
  });

  it('refuses a redirect that shadows a live address or names no document', async () => {
    const built = await state();
    built.map.redirects['open/doc-open'] = 'bbbbbb';
    built.map.redirects['old/gone'] = 'ffffff';
    const problems = await check(built);
    expect(problems).toContain('redirect-shadows:bbbbbb');
    expect(problems).toContain('redirect-target:ffffff');
    expect(problems).toContain('redirect-unknown:bbbbbb');
  });

  it('refuses a readers history wider than the rules', async () => {
    const built = await state();
    const document = built.manifest.documents['doc-loose'];
    if (!document) {
      throw new Error('The test expected that document.');
    }
    // A closed document recorded as read by every member would let its next
    // move to an open folder pass as one that widens nothing.
    document.readers.groups = '*';
    expect(await check(built)).toEqual(['document-history:dddddd']);
  });

  it('refuses a readers history from another place', async () => {
    const built = await state();
    const document = built.manifest.documents['doc-deep'];
    if (!document) {
      throw new Error('The test expected that document.');
    }
    document.readers.chain = ['team', 'open', 'root'];
    expect(await check(built)).toEqual(['document-history:cccccc']);
  });

  it('refuses a waiting move that holds more than its rules give', async () => {
    const seeds = SEEDS.map((seed) =>
      seed.shortId === 'bbbbbb'
        ? {
            ...seed,
            groups: ['other@example.com'],
            held: ['other@example.com'],
          }
        : seed,
    );
    const waiting = await publishedState(seeds);
    expect(await check(waiting)).toContain('document-history:bbbbbb');
  });

  it('refuses a configuration with two rules on one folder', async () => {
    const built = await state();
    const problems = await checkPublishedState({
      manifest: built.manifest as PublishedManifest,
      map: built.map as StoreMap,
      access: {
        admins: ACCESS.admins,
        rules: [
          ...ACCESS.rules,
          { folder: 'open', readers: ['x@example.com'] },
        ],
      },
    });
    expect(problems).toContain('rule-folder-twice');
  });

  it('names checks and identifiers, never a title', async () => {
    const built = await state();
    mapDocument(built.map, 'aaaaaa').title = 'A secret title';
    const problems = await check(built);
    expect(problems).toEqual(['document-differs:aaaaaa']);
    expect(problems.join()).not.toContain('secret');
  });
});
