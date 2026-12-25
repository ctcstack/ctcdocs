/**
 * A store project behind its gate (ADR-053, ADR-038, ADR-039), as each
 * reader sees it: every document the publish made current, its page, its
 * Markdown version, its permanent link and its files, answered to its
 * readers and to no one else; the full index, `llms.txt` and the site's
 * search listing only what the reader may read; and each kind of page
 * passing the accessibility check.
 *
 * Who may read what is worked out here from the configuration's rules, not
 * with the platform's own code, so the suite fails if the two disagree.
 */
import { readFileSync } from 'node:fs';

import { AxeBuilder } from '@axe-core/playwright';
import {
  expect,
  request as requests,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

import { seal, sealKeys } from '../../worker/seal.js';
import {
  ORIGIN,
  READERS,
  SESSION_SECRET,
  type Reader,
  type ReaderName,
} from './readers.js';
import { COMPARISON_FILE, MAP_FILE } from './suite.ts';

const SESSION_COOKIE = '__Host-kb-session';

interface MapDocument {
  readonly address: string;
  readonly title: string;
  readonly format: string;
  readonly class: string;
  readonly files: readonly string[];
  readonly labels?: {
    readonly type?: string;
    readonly status?: string;
    readonly mark?: string;
    readonly owner?: string;
  };
}

interface StoreMap {
  readonly classes: Record<string, { rules: string[]; held?: string[] }>;
  readonly documents: Record<string, MapDocument>;
  readonly redirects: Record<string, string>;
}

/** What the store keeps of the fixture's Git manifest, which seeded it. */
interface GitManifest {
  readonly documents: Record<string, { stableSlug: string; shortId: string }>;
  readonly redirects: Record<string, { googleFileId: string }>;
}

interface Rule {
  readonly folder: string;
  readonly readers: readonly string[];
}

const configuration = JSON.parse(
  readFileSync(
    new URL(
      '../../../../fixtures/.store-project/site.config.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { access: { admins: string[]; rules: Rule[] } };

type Published = MapDocument & { readonly shortId: string };

let published: { map: StoreMap; documents: Published[] } | undefined;

/**
 * The map the suite's server wrote once the publish was done, read when a
 * test first runs, after the server has started.
 */
function current() {
  if (!published) {
    const map = JSON.parse(readFileSync(MAP_FILE, 'utf8')) as StoreMap;
    published = {
      map,
      documents: Object.entries(map.documents).map(([shortId, document]) => ({
        shortId,
        ...document,
      })),
    };
  }
  return published;
}

/**
 * Whether `reader` may read a document of `cls`: an admin reads all; a
 * class no rule covers is the admins' alone; otherwise every rule on the
 * chain must name the reader, `"*"` naming every member.
 */
function mayRead(reader: Reader, cls: string): boolean {
  if (
    reader.groups.some((group) => configuration.access.admins.includes(group))
  ) {
    return true;
  }
  const storeClass = current().map.classes[cls];
  if (!storeClass || storeClass.held || storeClass.rules.length === 0) {
    return false;
  }
  return storeClass.rules.every((folder) => {
    const rule = configuration.access.rules.find(
      (each) => each.folder === folder,
    );
    return (
      rule !== undefined &&
      (rule.readers.includes('*') ||
        rule.readers.some((group) => reader.groups.includes(group)))
    );
  });
}

/** The reader's session cookie, sealed as the gate seals one. */
async function cookie(reader: Reader): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const value = await seal(await sealKeys('session', SESSION_SECRET), {
    aud: ORIGIN,
    exp: now + 3600,
    iat: now,
    sub: reader.sub,
    email: `${reader.sub}@example.com`,
  });
  return `${SESSION_COOKIE}=${value}`;
}

async function signedIn(
  baseURL: string | undefined,
  reader: Reader,
): Promise<APIRequestContext> {
  return requests.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    extraHTTPHeaders: { Cookie: await cookie(reader) },
  });
}

/** The type a document's stored file is served with, by its extension. */
const FILE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/**
 * Whether an answer refused to `reader` shows anything of `document`: a
 * link to its page, or its title, unless a document the reader may read has
 * that title too, which the page's navigation may then rightly show.
 */
function showsDocument(
  body: string,
  document: Published,
  reader: Reader,
): boolean {
  const page = `/${document.address}/`;
  if (
    body.includes(`href="${page}"`) ||
    body.includes(`href="${encodeURI(page)}"`)
  ) {
    return true;
  }
  const titleShared = current().documents.some(
    (other) =>
      other.shortId !== document.shortId &&
      other.title === document.title &&
      mayRead(reader, other.class),
  );
  return !titleShared && body.includes(document.title);
}

/** Every address a document is served at, with what its answer must hold. */
function addresses(document: Published) {
  return [
    `/${document.address}/`,
    `/${document.address}/index.md`,
    `/d/${document.shortId}/`,
    ...document.files.map((file) => `/${file}`),
  ];
}

test('the publish made documents of every kind and class current', () => {
  const { documents } = current();
  expect(documents.length).toBeGreaterThan(10);
  // A held class's readers are the groups it had; this suite reads none.
  expect(
    Object.values(current().map.classes).filter((each) => each.held),
  ).toEqual([]);
  for (const format of ['google-doc', 'pdf', 'sheet', 'video', 'audio']) {
    expect(documents.map((document) => document.format)).toContain(format);
  }
  for (const name of Object.keys(READERS) as ReaderName[]) {
    const readable = documents.filter((document) =>
      mayRead(READERS[name], document.class),
    );
    // Each reader reads something, and only an admin reads everything.
    expect(readable.length, name).toBeGreaterThan(0);
    expect(readable.length === documents.length, name).toBe(name === 'admin');
  }
});

test('the publish kept the addresses, short IDs and redirects of the Git manifest it was seeded with', async ({
  baseURL,
}) => {
  const git = JSON.parse(
    readFileSync(
      new URL(
        '../../../../fixtures/project/data/sync-manifest.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as GitManifest;
  const { map } = current();
  const records = Object.values(git.documents);
  expect(records.length).toBeGreaterThan(10);
  for (const record of records) {
    expect(map.documents[record.shortId]?.address, record.shortId).toBe(
      record.stableSlug,
    );
  }
  const redirects = Object.entries(git.redirects);
  expect(redirects.length).toBeGreaterThan(0);
  const admin = await signedIn(baseURL, READERS.admin);
  for (const [address, redirect] of redirects) {
    const target = git.documents[redirect.googleFileId];
    expect(map.redirects[address], address).toBe(target?.shortId);
    const response = await admin.get(`/${address}/`, { maxRedirects: 0 });
    expect(response.headers().location, address).toBe(
      `/${target?.stableSlug ?? ''}/`,
    );
  }
});

test('the store publishes what the Git pipeline publishes from the same Drive', () => {
  // Codes and Drive IDs: each document's address, short ID, title, format,
  // readers and text, each folder's and each redirect.
  expect(JSON.parse(readFileSync(COMPARISON_FILE, 'utf8'))).toEqual([]);
});

test("the report pages show the publisher's bodies to admins alone", async ({
  baseURL,
}) => {
  for (const name of Object.keys(READERS) as ReaderName[]) {
    const context = await signedIn(baseURL, READERS[name]);
    for (const [path, element] of [
      ['/content-health/', '<content-health'],
      ['/access-review/', '<access-review'],
    ] as const) {
      const response = await context.get(path, { maxRedirects: 0 });
      expect(response.status(), `${name} ${path}`).toBe(
        name === 'admin' ? 200 : 404,
      );
      expect((await response.text()).includes(element), `${name} ${path}`).toBe(
        name === 'admin',
      );
    }
  }
});

test('anonymous traffic reads nothing', async ({ request }) => {
  const { documents } = current();
  for (const document of documents) {
    for (const path of addresses(document)) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect([302, 401, 403], path).toContain(response.status());
      expect(await response.text(), path).not.toContain(document.title);
    }
  }
  for (const path of ['/', '/documents/', '/llms.txt', '/_kb/search?q=guide']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect([302, 401, 403], path).toContain(response.status());
  }
});

for (const name of Object.keys(READERS) as ReaderName[]) {
  const reader = READERS[name];

  test(`${name} reads each document and file they may, and no other`, async ({
    baseURL,
  }) => {
    const { documents } = current();
    const context = await signedIn(baseURL, reader);
    for (const document of documents) {
      const allowed = mayRead(reader, document.class);
      for (const path of addresses(document)) {
        const response = await context.get(path, { maxRedirects: 0 });
        const status = response.status();
        if (!allowed) {
          expect(status, path).toBe(404);
          expect(
            showsDocument(await response.text(), document, reader),
            path,
          ).toBe(false);
        } else if (path.startsWith('/d/')) {
          expect(status, path).toBe(302);
          // A Location header carries the address percent-encoded.
          expect(decodeURI(response.headers().location ?? ''), path).toBe(
            `/${document.address}/`,
          );
        } else {
          expect(status, path).toBe(200);
          if (path.startsWith('/files/')) {
            const extension = path.split('.').at(-1) ?? '';
            expect(response.headers()['content-type'], path).toBe(
              FILE_TYPES[extension],
            );
            expect((await response.body()).byteLength, path).toBeGreaterThan(0);
          } else {
            expect(await response.text(), path).toContain(document.title);
          }
        }
      }
    }
    await context.dispose();
  });

  test(`${name}'s full index and llms.txt list only what they may read`, async ({
    baseURL,
  }) => {
    const { documents } = current();
    const context = await signedIn(baseURL, reader);
    const index = await (await context.get('/documents/')).text();
    const llms = await (await context.get('/llms.txt')).text();
    for (const document of documents) {
      const allowed = mayRead(reader, document.class);
      expect(
        index.includes(`href="/${document.address}/"`),
        document.address,
      ).toBe(allowed);
      expect(
        llms.includes(`(/${document.address}/index.md)`),
        document.address,
      ).toBe(allowed);
    }
    await context.dispose();
  });

  test(`${name}'s full index offers no value of a document they may not read`, async ({
    context,
    page,
  }) => {
    const { documents } = current();
    await context.setExtraHTTPHeaders({ Cookie: await cookie(reader) });
    await page.goto('/documents/');
    const readable = documents.filter((document) =>
      mayRead(reader, document.class),
    );
    const filters = page.locator('corpus-filters');
    await expect(filters.getByRole('status')).toHaveText(
      `${readable.length} ${readable.length === 1 ? 'document' : 'documents'}`,
    );
    for (const label of ['type', 'status', 'owner'] as const) {
      const offered = await filters
        .locator(`input[name="${label}"]`)
        .evaluateAll((boxes) =>
          boxes.map((box) => (box as HTMLInputElement).value),
        );
      expect(offered.filter((value) => value !== '').sort(), label).toEqual(
        [
          ...new Set(readable.flatMap(({ labels }) => labels?.[label] ?? [])),
        ].sort(),
      );
    }
    // Without any, what follows would hold of a map that names none.
    expect(documents.some(({ labels }) => labels?.status)).toBe(true);
    expect(documents.some(({ labels }) => labels?.owner)).toBe(true);
    // A mark stands on each row whose document has one, and on no other.
    await expect(page.locator('.corpus-list .kb-status')).toHaveCount(
      readable.filter(({ labels }) => labels?.mark !== undefined).length,
    );
  });

  test(`${name}'s search finds only what they may read`, async ({
    baseURL,
  }) => {
    const { documents } = current();
    const context = await signedIn(baseURL, reader);
    for (const document of documents) {
      const response = await context.get(
        `/_kb/search?q=${encodeURIComponent(document.title)}`,
      );
      expect(response.status(), document.title).toBe(200);
      const { results } = (await response.json()) as {
        results: { href: string }[];
      };
      const hrefs = results.map((result) => decodeURI(result.href));
      expect(hrefs.includes(`/${document.address}/`), document.address).toBe(
        mayRead(reader, document.class),
      );
      for (const href of hrefs) {
        const found = documents.find((each) => `/${each.address}/` === href);
        expect(found && mayRead(reader, found.class), href).toBe(true);
      }
    }
    await context.dispose();
  });
}

/** Waits for the page's finite animations, then runs axe over it. */
async function expectAccessible(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter(
            (animation) =>
              animation.playState === 'running' &&
              animation.effect?.getComputedTiming().endTime !== Infinity,
          )
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
      new Promise((settled) => setTimeout(settled, 2000)),
    ]),
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

const first = (format: string) => {
  const found = current().documents.find(
    (document) => document.format === format,
  );
  if (!found) {
    throw new Error(`The publish made no ${format} document.`);
  }
  return `/${found.address}/`;
};

test.describe('each kind of page, as an admin sees it', () => {
  test.beforeEach(async ({ context }) => {
    await context.setExtraHTTPHeaders({ Cookie: await cookie(READERS.admin) });
  });

  const pages: Record<string, () => string> = {
    home: () => '/',
    document: () => first('google-doc'),
    // The section the first nested document is filed in.
    folder: () => {
      const nested = current().documents.find((document) =>
        document.address.includes('/'),
      );
      return `/${nested?.address.split('/')[0]}/`;
    },
    pdf: () => first('pdf'),
    sheet: () => first('sheet'),
    video: () => first('video'),
    audio: () => first('audio'),
    'full index': () => '/documents/',
    'content health': () => '/content-health/',
    'access review': () => '/access-review/',
  };
  for (const [kind, pathOf] of Object.entries(pages)) {
    test(`the ${kind} page is accessible`, async ({ page }) => {
      const path = pathOf();
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expectAccessible(page);
    });
  }

  test('the search dialog is accessible with its results', async ({ page }) => {
    await page.goto('/');
    await page
      .locator('header')
      .getByRole('button', { name: 'Search', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page
      .getByPlaceholder('Search')
      .fill(current().documents[0]?.title ?? 'guide');
    await expect(page.locator('.pagefind-ui__result').first()).toBeVisible();
    await expectAccessible(page);
  });
});
