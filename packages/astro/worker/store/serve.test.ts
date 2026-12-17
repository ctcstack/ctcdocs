import { MCP_DEFAULTS } from '@ctcstack/ctcdocs-core';
import {
  ACCESS_REVIEW_PAGE_KEY,
  CONTENT_HEALTH_PAGE_KEY,
} from '@ctcstack/ctcdocs-sync/publisher';
import type { MapDocument } from '@ctcstack/ctcdocs-sync/store';
import { beforeAll, describe, expect, it } from 'vitest';

import type { PageShellKind } from '../../lib/page-shell.js';
import { SITE_SEARCH_ROUTE, type AccessMapFile } from '../access-map.js';
import { FixedIndex } from '../agents/test-support.js';
import { fakeGoogle, type FakeGoogle } from '../google-test-support.js';
import { handle, SESSION_COOKIE, type WorkerContext } from '../handler.js';
import { GoogleKeys } from '../oidc.js';
import { seal, sealKeys } from '../seal.js';
import type { DirectorySnapshot } from '../snapshot.js';
import {
  reportPageKey,
  storeContent,
  type StoreContentOptions,
} from './serve.js';
import type { StoreCache } from './state.js';
import {
  ACCESS,
  ALPHA_IMAGE,
  CLASS,
  BETA_PARTS,
  BETA_PARTS_TEXT,
  DRAWING,
  GAMMA_PARTS,
  GAMMA_PARTS_TEXT,
  MD_HASH,
  LANDING_TITLES,
  TEST_LISTING,
  VIEW_NAVIGATION,
  memoryContent,
  PDF_FILE,
  PDF_PARTS,
  PDF_PARTS_TEXT,
  SHARED_IMAGE,
  SHORT_ID,
  STORE_MAP,
  TEST_NAVIGATION,
  testShell,
  TEST_CORPUS,
  TEST_HOME,
  VIDEO_PARTS,
  VIDEO_PARTS_TEXT,
  type StoredTestObject,
} from './test-support.js';
import { storeView, type StoreView } from './view.js';

const ORIGIN = 'https://docs.example.com';
const NOW = Date.parse('2026-12-04T12:00:00Z');
const SESSION_KEY = 'a-session-key-long-enough-to-be-accepted-0123456789';

const map: AccessMapFile = {
  schemaVersion: 1,
  site: {
    environments: {
      production: {
        origin: ORIGIN,
        hostname: 'docs.example.com',
        visibility: 'private',
      },
    },
    workspaceDomains: ['example.com'],
    title: 'Example',
    insights: { enabled: false, retentionDays: 90 },
  },
  csp: { scriptHashes: [] },
  shell: {
    siteDescription: 'Documents for testing the gate',
    landingTitles: LANDING_TITLES,
    folderPages: true,
    navigation: TEST_NAVIGATION,
    listing: TEST_LISTING,
    home: { ...TEST_HOME, recentLimit: 2, startPage: 'guides/handbook' },
    documents: TEST_CORPUS,
  },
  enabled: true,
  admins: ['admins@example.com'],
  classes: {
    members: { id: 'members', readers: '*' },
    admins: { id: 'admins', readers: [] },
  },
  bundles: {},
  files: {
    '/404.html': 'members',
    '/_astro/app.js': 'platform',
  },
};

const snapshot = (takenAt = NOW - 5 * 60_000): DirectorySnapshot => ({
  schemaVersion: 1,
  takenAt: new Date(takenAt).toISOString(),
  users: { 'user-member': true, 'user-team': true, 'user-admin': true },
  groups: {
    'team@example.com': { id: 'g1', members: ['user-team'] },
    'admins@example.com': { id: 'g2', members: ['user-admin'] },
  },
});

const text = (value: string) => new TextEncoder().encode(value);

const objects = new Map<string, StoredTestObject>([
  [
    `md/${SHORT_ID.alpha}.md`,
    { bytes: text('# Alpha\n'), etag: 'a', metadata: { hash: MD_HASH.alpha } },
  ],
  [
    `md/${SHORT_ID.beta}.md`,
    { bytes: text('# Beta\n'), etag: 'b', metadata: { hash: MD_HASH.beta } },
  ],
  // An object the publish has not caught up with yet.
  [
    `md/${SHORT_ID.gamma}.md`,
    { bytes: text('# Old\n'), etag: 'c', metadata: { hash: '0'.repeat(64) } },
  ],
  [SHARED_IMAGE, { bytes: text('png'), etag: 's', contentType: 'image/png' }],
  [ALPHA_IMAGE, { bytes: text('png'), etag: 'i', contentType: 'image/png' }],
  [DRAWING, { bytes: text('<svg/>'), etag: 'd', contentType: 'image/svg+xml' }],
  [BETA_PARTS, { bytes: text(BETA_PARTS_TEXT), etag: 'h' }],
  [GAMMA_PARTS, { bytes: text(GAMMA_PARTS_TEXT), etag: 'g' }],
  [PDF_PARTS, { bytes: text(PDF_PARTS_TEXT), etag: 'p' }],
  [VIDEO_PARTS, { bytes: text(VIDEO_PARTS_TEXT), etag: 'v' }],
  [
    PDF_FILE,
    { bytes: text('%PDF-1.7'), etag: 'f', contentType: 'application/pdf' },
  ],
]);

let google: FakeGoogle;

beforeAll(async () => {
  google = await fakeGoogle();
});

function gate(
  overrides: Partial<WorkerContext> = {},
  /** `null`: the store has no map. */
  view: StoreView | null = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION),
  store: Partial<StoreContentOptions> = {},
): WorkerContext & { events: unknown[] } {
  const events: unknown[] = [];
  const fetcher = google.fetch(() => Promise.reject(new Error('no token')));
  const log = (event: Readonly<Record<string, unknown>>) => events.push(event);
  return {
    map,
    assets: {
      fetch: async (request: Request) =>
        new Response(`asset ${new URL(request.url).pathname}`, {
          status: new URL(request.url).pathname === '/404' ? 404 : 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    },
    snapshot: async () => snapshot(),
    machineKeys: async () => null,
    secrets: {
      googleClientId: 'client-id.apps.googleusercontent.com',
      googleClientSecret: 'client-secret',
      sessionSecret: SESSION_KEY,
      previousSessionSecret: undefined,
    },
    fetch: fetcher,
    now: () => NOW,
    googleKeys: new GoogleKeys(fetcher, () => NOW),
    log,
    events,
    store: storeContent({
      map,
      view: async () => view ?? undefined,
      content: memoryContent(objects).content,
      shell: async (kind) => testShell(kind),
      log,
      ...store,
    }),
    ...overrides,
  };
}

async function as(sub: string): Promise<Record<string, string>> {
  const keys = await sealKeys('session', SESSION_KEY);
  const value = await seal(keys, {
    aud: ORIGIN,
    exp: Math.floor(NOW / 1000) + 3600,
    iat: Math.floor(NOW / 1000),
    sub,
    email: `${sub}@example.com`,
  });
  return { Cookie: `${SESSION_COOKIE}=${value}` };
}

async function get(
  path: string,
  sub: string,
  context = gate(),
  method = 'GET',
): Promise<Response> {
  return handle(
    new Request(`${ORIGIN}${path}`, { method, headers: await as(sub) }),
    context,
  );
}

const NOT_FOUND = 'asset /404';

describe('a store project behind the gate', () => {
  it('serves a projection to its readers, and answers anyone else as an unknown address', async () => {
    const team = await get('/guides/team/beta/index.md', 'user-team');
    expect(team.status).toBe(200);
    expect(team.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8',
    );
    expect(team.headers.get('Cache-Control')).toBe('no-store');
    expect(await team.text()).toBe('# Beta\n');

    const member = await get('/guides/team/beta/index.md', 'user-member');
    const unknown = await get('/guides/team/nothing/index.md', 'user-member');
    expect(member.status).toBe(404);
    expect(await member.text()).toBe(NOT_FOUND);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe(NOT_FOUND);
  });

  it('opens a misplaced document to admins alone', async () => {
    // Gamma's projection lags the map, so even an admin is not given it.
    expect((await get('/guides/team/gamma/index.md', 'user-team')).status).toBe(
      404,
    );
    expect(
      (await get('/guides/team/gamma/index.md', 'user-admin')).status,
    ).toBe(404);
    expect(
      (await get(`/d/${SHORT_ID.gamma}/`, 'user-admin')).headers.get(
        'Location',
      ),
    ).toBe('/guides/team/gamma/');
    expect((await get(`/d/${SHORT_ID.gamma}/`, 'user-team')).status).toBe(404);
  });

  it('serves a file to a reader of any document that shows it', async () => {
    const shared = await get(`/${SHARED_IMAGE}`, 'user-member');
    expect(shared.status).toBe(200);
    expect(shared.headers.get('Content-Type')).toBe('image/png');
    expect(shared.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const head = await get(`/${ALPHA_IMAGE}`, 'user-team', gate(), 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe('3');
    expect(await head.text()).toBe('');
  });

  it('serves the one byte range a reader asks for, and the whole file otherwise', async () => {
    const ranged = async (range: string, more: Record<string, string> = {}) =>
      handle(
        new Request(`${ORIGIN}/${SHARED_IMAGE}`, {
          headers: { ...(await as('user-member')), Range: range, ...more },
        }),
        gate(),
      );

    const middle = await ranged('bytes=1-1');
    expect(middle.status).toBe(206);
    expect(middle.headers.get('Content-Range')).toBe('bytes 1-1/3');
    expect(middle.headers.get('Content-Length')).toBe('1');
    expect(middle.headers.get('ETag')).toBe('"s"');
    expect(middle.headers.get('Accept-Ranges')).toBe('bytes');
    expect(middle.headers.get('Cache-Control')).toBe('no-store');
    expect(await middle.text()).toBe('n');

    const suffix = await ranged('bytes=-2');
    expect(suffix.headers.get('Content-Range')).toBe('bytes 1-2/3');
    expect(await suffix.text()).toBe('ng');
    const open = await ranged('bytes=1-');
    expect(open.headers.get('Content-Range')).toBe('bytes 1-2/3');
    expect(await open.text()).toBe('ng');
    const past = await ranged('bytes=1-99');
    expect(past.headers.get('Content-Range')).toBe('bytes 1-2/3');

    const beyond = await ranged('bytes=5-');
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get('Content-Range')).toBe('bytes */3');

    for (const whole of [
      await ranged('bytes=0-0,2-2'),
      await ranged('bytes=2-1'),
      await ranged('bytes=1-1', { 'If-Range': '"s"' }),
    ]) {
      expect(whole.status).toBe(200);
      expect(await whole.text()).toBe('png');
    }
  });

  it('leads a permanent link, an old address and a missing slash for readers only', async () => {
    const link = await get(`/d/${SHORT_ID.beta}/?q=1`, 'user-team');
    expect(link.status).toBe(302);
    expect(link.headers.get('Location')).toBe('/guides/team/beta/?q=1');
    expect((await get(`/d/${SHORT_ID.beta}/`, 'user-member')).status).toBe(404);

    expect(
      (await get('/old/alpha/', 'user-member')).headers.get('Location'),
    ).toBe('/guides/alpha/');
    const slash = await get('/guides/team/beta', 'user-team');
    expect(slash.status).toBe(308);
    expect(slash.headers.get('Location')).toBe('/guides/team/beta/');
    expect((await get('/guides/team/beta', 'user-member')).status).toBe(404);
  });

  it('leads to an address in any script, encoded', async () => {
    const link = await get(`/d/${SHORT_ID.notes}/`, 'user-member');
    expect(link.headers.get('Location')).toBe(
      `/guides/${encodeURIComponent('заметки')}/`,
    );
  });

  it('serves a drawing that can run and load nothing', async () => {
    const drawing = await get(`/${DRAWING}`, 'user-member');
    expect(drawing.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
  });

  it('admits members only to what every member reads while the directory is stale', async () => {
    const context = gate({
      snapshot: async () => snapshot(NOW - 7 * 24 * 60 * 60_000),
    });
    expect(
      (await get('/guides/alpha/index.md', 'user-team', context)).status,
    ).toBe(200);
    expect(
      (await get('/guides/team/beta/index.md', 'user-team', context)).status,
    ).toBe(404);
  });

  it('serves the build’s own files as before', async () => {
    const script = await get('/_astro/app.js', 'user-member');
    expect(await script.text()).toBe('asset /_astro/app.js');
  });

  it('admits no one to the store without a map', async () => {
    const response = await get(
      '/guides/alpha/index.md',
      'user-admin',
      gate({}, null),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves a document’s page to its readers, with its parts and facts', async () => {
    const page = await get('/guides/team/beta/', 'user-team');
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(page.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'",
    );
    const html = await page.text();
    expect(html).toContain('<title>Beta | Site</title>');
    expect(html).toContain('<main><p>Beta body</p></main>');
    expect(html).toContain(
      '<li><a href="/guides/">Guides</a></li><li><a href="/guides/team/">Team</a></li>',
    );
    expect(html).toContain(`data-path="/d/${SHORT_ID.beta}/"`);

    const head = await get('/guides/team/beta/', 'user-team', gate(), 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(await head.text()).toBe('');
  });

  it('draws no navigation for a HEAD', async () => {
    const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
    let drawn = 0;
    const counted: StoreView = {
      ...view,
      get navigationClasses() {
        drawn += 1;
        return view.navigationClasses;
      },
    };
    const context = gate({}, counted);
    expect(
      (await get('/guides/team/beta/', 'user-team', context, 'HEAD')).status,
    ).toBe(200);
    expect(drawn).toBe(0);
    expect((await get('/guides/team/beta/', 'user-team', context)).status).toBe(
      200,
    );
    expect(drawn).toBe(1);
  });

  it('draws the navigation each reader may read, and names no document they may not', async () => {
    const member = await (await get('/guides/handbook/', 'user-member')).text();
    expect(member).toContain(
      '<a href="/guides/handbook/" class="l" aria-current="page"><span>Handbook</span>',
    );
    expect(member).toContain('<span>Talk</span>');
    expect(member).not.toMatch(/Beta|Gamma|Team/u);
    expect(member).toContain(
      '<a href="/guides/" rel="prev"><span class="link-title">Guides: Overview</span></a>',
    );
    expect(member).toContain(
      '<a href="/guides/talk/" rel="next"><span class="link-title">Talk</span></a>',
    );

    const team = await (await get('/guides/team/beta/', 'user-team')).text();
    expect(team).toContain(
      '<details class="g" open><summary><span class="large">Team</span>',
    );
    expect(team).toContain(
      '<a href="/guides/team/beta/" class="l" aria-current="page"><span>Beta</span>',
    );
    expect(team).not.toContain('Gamma');
    expect(team).toContain(
      '<a href="/guides/handbook/" rel="next"><span class="link-title">Handbook</span></a>',
    );
    // Two readers, two trees, each named apart.
    const hash = (html: string) => /data-hash="([^"]+)"/u.exec(html)?.[1];
    expect(hash(member)).not.toBe(hash(team));

    const admin = await (await get('/guides/handbook/', 'user-admin')).text();
    expect(admin).toContain('<span>Gamma</span>');
  });

  it('draws only what every member reads while the directory is stale', async () => {
    const stale = gate({
      snapshot: async () => snapshot(NOW - 7 * 24 * 60 * 60_000),
    });
    const page = await (
      await get('/guides/handbook/', 'user-team', stale)
    ).text();
    expect(page).toContain('<span>Handbook</span>');
    expect(page).not.toContain('Beta');
  });

  it("serves a folder's page to a reader of a document below it, listing what they may read", async () => {
    const member = await get('/guides/', 'user-member');
    expect(member.status).toBe(200);
    expect(member.headers.get('Cache-Control')).toBe('no-store');
    const memberPage = await member.text();
    expect(memberPage).toContain('<h1 id="_top">Guides</h1>');
    expect(memberPage).toContain(
      '<a href="/guides/handbook/"><span><span class="icon kb-format kb-format-pdf"></span>Handbook</span>',
    );
    expect(memberPage).toContain(
      '<a href="/guides/" class="l" aria-current="page" aria-label="Guides: Overview">',
    );
    expect(memberPage).toContain(`data-path="/d/${SHORT_ID.guides}/"`);
    expect(memberPage).not.toMatch(/Beta|Gamma|Team/u);

    const team = await (await get('/guides/', 'user-team')).text();
    expect(team).toContain(
      '<a href="/guides/team/"><span>Team</span><span class="meta">1 document</span></a>',
    );
    const admin = await (await get('/guides/', 'user-admin')).text();
    expect(admin).toContain('<span class="meta">2 documents</span>');

    const teamPage = await get('/guides/team/', 'user-team');
    expect(teamPage.status).toBe(200);
    const teamHtml = await teamPage.text();
    expect(teamHtml).toContain(
      '<li><a href="/">Home</a></li><li><a href="/guides/">Guides</a></li></ol>',
    );
    expect(teamHtml).toContain('Beta');
    expect(teamHtml).not.toContain('Gamma');
    // A member reads nothing below it, so it is unknown to them.
    expect(await (await get('/guides/team/', 'user-member')).text()).toBe(
      NOT_FOUND,
    );
  });

  it("leads a folder's permanent link and missing slash for its readers only, and draws nothing for a HEAD", async () => {
    const link = await get(`/d/${SHORT_ID.team}/`, 'user-team');
    expect(link.status).toBe(302);
    expect(link.headers.get('Location')).toBe('/guides/team/');
    expect((await get(`/d/${SHORT_ID.team}/`, 'user-member')).status).toBe(404);
    expect((await get('/guides/team', 'user-team')).status).toBe(308);
    expect((await get('/guides/team', 'user-member')).status).toBe(404);

    const head = await get('/guides/', 'user-member', gate(), 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(await head.text()).toBe('');
  });

  it("lists in a folder's page only what every member reads while the directory is stale", async () => {
    const context = gate({
      snapshot: async () => snapshot(NOW - 7 * 24 * 60 * 60_000),
    });
    const guides = await (await get('/guides/', 'user-team', context)).text();
    expect(guides).toContain('Handbook');
    expect(guides).not.toMatch(/Beta|Team/u);
    expect((await get('/guides/team/', 'user-team', context)).status).toBe(404);
  });

  it('writes the agent indexes each reader may read, and names no document they may not', async () => {
    const member = await get('/llms.txt', 'user-member');
    expect(member.status).toBe(200);
    expect(member.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(member.headers.get('Cache-Control')).toBe('no-store');
    const text = await member.text();
    expect(text).toMatch(/^# .+\n\n> Documents for testing the gate\n/u);
    expect(text).toContain('(/guides/llms.txt)');
    expect(text).toContain('(/guides/handbook/index.md)');
    expect(text).not.toMatch(/Beta|Gamma|Team/u);

    const team = await (await get('/llms.txt', 'user-team')).text();
    expect(team).toContain('(/guides/team/beta/index.md)');

    const section = await get('/guides/llms.txt', 'user-member');
    expect(section.status).toBe(200);
    expect(await section.text()).toMatch(/^# Guides\n/u);
    expect(await (await get('/guides/team/llms.txt', 'user-team')).text()).toBe(
      NOT_FOUND,
    );

    const head = await get('/llms.txt', 'user-member', gate(), 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('draws the home page and the full index of what each reader may read', async () => {
    const member = await get('/', 'user-member');
    expect(member.status).toBe(200);
    expect(member.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(member.headers.get('Cache-Control')).toBe('no-store');
    const home = await member.text();
    expect(home).toContain('<strong>2</strong> documents');
    expect(home).toContain(
      '<p class="start">Start with <a href="/guides/handbook/">Handbook</a>.</p>',
    );
    expect(home).toContain('Browse all 2 documents');
    expect(home).not.toMatch(/Beta|Gamma|Team|ctcdocs-/u);

    const team = await (await get('/', 'user-team')).text();
    expect(team).toContain('<strong>3</strong> documents');
    expect(team).toContain('Beta');

    const index = await get('/documents/', 'user-member');
    expect(index.status).toBe(200);
    const listed = await index.text();
    expect(listed).toContain('<title>All documents | Site</title>');
    expect(listed).toContain('<a href="/guides/handbook/">');
    expect(listed).toContain('data-hash="');
    expect(listed).not.toMatch(/Beta|Gamma|Team|ctcdocs-/u);
    expect(await (await get('/documents/', 'user-team')).text()).toContain(
      '<span class="qualifier">Team</span>',
    );

    for (const path of ['/', '/documents/']) {
      const head = await get(path, 'user-member', gate(), 'HEAD');
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
    }
  });

  it('places the report pages the publisher drew for the readers their shells name', async () => {
    const withReports: AccessMapFile = {
      ...map,
      files: { ...map.files, '/_shell/content-health/': 'admins' },
    };
    const reports = new Map(objects);
    reports.set(reportPageKey('content-health'), {
      bytes: text('<content-health>Drawn</content-health>'),
      etag: 'r',
    });
    const context = (content = reports) =>
      gate({ map: withReports }, undefined, {
        map: withReports,
        content: memoryContent(content).content,
      });

    const admin = await get('/content-health/', 'user-admin', context());
    expect(admin.status).toBe(200);
    expect(admin.headers.get('Cache-Control')).toBe('no-store');
    const page = await admin.text();
    expect(page).toContain('<title>content-health | Site</title>');
    expect(page).toContain(
      '<main><content-health>Drawn</content-health></main>',
    );
    expect(page).toContain('Handbook');
    expect(page).not.toContain('ctcdocs-');

    expect(
      await (await get('/content-health/', 'user-member', context())).text(),
    ).toBe(NOT_FOUND);
    const bare = await get('/content-health', 'user-admin', context());
    expect(bare.status).toBe(308);
    expect(bare.headers.get('Location')).toBe('/content-health/');
    // Without access rules the build writes no access review's shell.
    expect(
      await (await get('/access-review/', 'user-admin', context())).text(),
    ).toBe(NOT_FOUND);

    const before = await (
      await get('/content-health/', 'user-admin', context(objects))
    ).text();
    expect(before).toContain(
      '<main><p>The next publish draws this page.</p></main>',
    );
    const head = await get('/content-health/', 'user-admin', context(), 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('reads the report pages where the publisher writes them', () => {
    expect(reportPageKey('content-health')).toBe(CONTENT_HEALTH_PAGE_KEY);
    expect(reportPageKey('access-review')).toBe(ACCESS_REVIEW_PAGE_KEY);
  });

  it('lists on the home page and the full index only what every member reads while the directory is stale', async () => {
    const context = gate({
      snapshot: async () => snapshot(NOW - 7 * 24 * 60 * 60_000),
    });
    for (const path of ['/', '/documents/']) {
      const page = await (await get(path, 'user-team', context)).text();
      expect(page).toContain('Handbook');
      expect(page).not.toMatch(/Beta|Team/u);
    }
  });

  it('admits no one to a page when the build wrote no navigation it can draw', async () => {
    const withoutShell = Object.fromEntries(
      Object.entries(map).filter(([key]) => key !== 'shell'),
    ) as unknown as AccessMapFile;
    for (const broken of [
      withoutShell,
      {
        ...map,
        shell: {
          siteDescription: '',
          landingTitles: [],
          folderPages: true,
          navigation: { ...TEST_NAVIGATION, link: '<li></li>' },
          listing: TEST_LISTING,
          home: { ...TEST_HOME, recentLimit: 2 },
          documents: TEST_CORPUS,
        },
      },
      {
        ...map,
        shell: {
          siteDescription: '',
          landingTitles: [],
          folderPages: true,
          navigation: TEST_NAVIGATION,
          listing: { ...TEST_LISTING, folder: '<li></li>' },
          home: { ...TEST_HOME, recentLimit: 2 },
          documents: TEST_CORPUS,
        },
      },
      {
        ...map,
        shell: {
          siteDescription: '',
          landingTitles: [],
          folderPages: true,
          navigation: TEST_NAVIGATION,
          listing: TEST_LISTING,
          home: { ...TEST_HOME, card: '<li></li>', recentLimit: 2 },
          documents: TEST_CORPUS,
        },
      },
    ]) {
      const context = gate({}, undefined, { map: broken });
      const pages = [
        await get('/guides/handbook/', 'user-member', context),
        await get('/guides/talk/', 'user-member', context),
        await get('/guides/', 'user-member', context),
        await get('/', 'user-member', context),
        await get('/documents/', 'user-member', context),
      ];
      expect(pages.map((page) => page.status)).toEqual([
        503, 503, 503, 503, 503,
      ]);
      expect(
        context.events.filter(
          (event) =>
            (event as { event?: string }).event === 'store-navigation-failed',
        ),
      ).toHaveLength(1);
    }
  });

  it('places a PDF and a recording in the shell of their frame', async () => {
    const shells: string[] = [];
    const context = gate({}, undefined, {
      shell: async (kind) => {
        shells.push(kind);
        return testShell(kind);
      },
    });

    const pdf = await (
      await get('/guides/handbook/', 'user-member', context)
    ).text();
    expect(pdf).toContain(`<object data="/${PDF_FILE}"></object>`);
    expect(pdf).toContain('<span>PDF · 12 pages · 1.5 MB</span>');
    expect(pdf).toContain(
      '<a class="source" href="https://drive.google.com/file/d/pdf-1/view">Open in Google Drive</a>',
    );
    expect((await get(`/${PDF_FILE}`, 'user-member', context)).status).toBe(
      200,
    );

    const video = await (
      await get('/guides/talk/', 'user-member', context)
    ).text();
    expect(video).toContain(
      '<iframe src="https://drive.google.com/file/d/video-1/preview" style="aspect-ratio: 1080 / 1920"></iframe>',
    );
    expect(shells).toEqual(['pdf', 'video']);
  });

  it('places a document of every format in its shell, with no slot left', async () => {
    const talk = STORE_MAP.documents[SHORT_ID.video];
    if (talk?.media === undefined) {
      throw new Error('The test map has no recording.');
    }
    const { media, ...plain } = talk;
    const formats: readonly [PageShellKind, MapDocument][] = [
      ['document', { ...plain, format: 'google-doc' }],
      [
        'sheet',
        {
          ...plain,
          format: 'sheet',
          sheet: { sheets: 1, formulas: 0, googleSheet: true },
        },
      ],
      [
        'pdf',
        {
          ...plain,
          format: 'pdf',
          files: [PDF_FILE],
          pdf: { file: PDF_FILE, bytes: 2048, pages: 1 },
        },
      ],
      [
        'pdf-large',
        { ...plain, format: 'pdf', pdf: { bytes: 2048, pages: null } },
      ],
      ['video', talk],
      [
        'audio',
        { ...talk, format: 'audio', media: { ...media, kind: 'audio' } },
      ],
      ['vids', { ...talk, media: { ...media, vids: true } }],
    ];
    for (const [kind, document] of formats) {
      const shells: string[] = [];
      const context = gate(
        {},
        storeView(
          {
            ...STORE_MAP,
            documents: { ...STORE_MAP.documents, [SHORT_ID.video]: document },
          },
          ACCESS,
          VIEW_NAVIGATION,
        ),
        {
          shell: async (asked) => {
            shells.push(asked);
            return testShell(asked);
          },
        },
      );
      const page = await get('/guides/talk/', 'user-member', context);
      const html = await page.text();
      expect([kind, page.status]).toEqual([kind, 200]);
      expect(shells).toEqual([kind]);
      expect(html).toContain('<main><p>A recording</p></main>');
      expect(html).not.toContain('ctcdocs-');
    }
  });

  it('answers a page as unknown to anyone else, before it is rendered, and when its parts are not whole', async () => {
    const refused = await get('/guides/team/beta/', 'user-member');
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(NOT_FOUND);

    expect((await get('/guides/alpha/', 'user-member')).status).toBe(404);

    const context = gate();
    expect(
      (await get('/guides/team/gamma/', 'user-admin', context)).status,
    ).toBe(404);
    expect(context.events).toContainEqual({ event: 'store-parts-malformed' });
  });

  it('admits no one to a page while the shell cannot be read, and reads it again', async () => {
    let shell = async (): Promise<string> => {
      throw new TypeError('no shell');
    };
    const context = gate({}, undefined, { shell: () => shell() });

    const first = await get('/guides/team/beta/', 'user-team', context);
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(context.events).toContainEqual({
      event: 'store-shell-failed',
      kind: 'document',
      error: 'TypeError',
    });

    shell = async () => testShell('document');
    expect((await get('/guides/team/beta/', 'user-team', context)).status).toBe(
      200,
    );
  });

  it('reads the shell once for the requests that wait for it', async () => {
    let reads = 0;
    const context = gate({}, undefined, {
      shell: async () => {
        reads += 1;
        return testShell('document');
      },
    });
    const pages = await Promise.all(
      [1, 2, 3].map(() => get('/guides/team/beta/', 'user-team', context)),
    );
    expect(pages.map((page) => page.status)).toEqual([200, 200, 200]);
    expect(reads).toBe(1);
  });

  it('never shows parts whose bytes do not have the hash their key names', async () => {
    const swapped = new Map(objects);
    swapped.set(BETA_PARTS, {
      bytes: text(BETA_PARTS_TEXT.replace('Beta body', 'Other body')),
      etag: 'x',
    });
    const context = gate({}, undefined, {
      content: memoryContent(swapped).content,
    });
    expect((await get('/guides/team/beta/', 'user-team', context)).status).toBe(
      404,
    );
    expect(context.events).toContainEqual({ event: 'store-parts-mismatch' });
  });

  it('reads the bucket when the cache fails', async () => {
    const cache: StoreCache = {
      match: async () => {
        throw new TypeError('cache down');
      },
      put: async () => {
        throw new TypeError('cache down');
      },
    };
    const context = gate({}, undefined, { cache });
    expect((await get('/guides/team/beta/', 'user-team', context)).status).toBe(
      200,
    );
    expect(context.events).toContainEqual({
      event: 'store-parts-cache-failed',
      error: 'TypeError',
    });
  });

  it('keeps a page’s parts in the cache by their name, once the request is decided, after the response', async () => {
    const kept = new Map<string, string>();
    const cache: StoreCache = {
      match: async (request) => {
        const value = kept.get(request.url);
        return value === undefined ? undefined : new Response(value);
      },
      put: async (request, response) => {
        kept.set(request.url, await response.text());
      },
    };
    const writes: Promise<void>[] = [];
    const bucket = memoryContent(objects);
    const context = gate(
      { schedule: (write) => writes.push(write) },
      undefined,
      { content: bucket.content, cache },
    );

    await get('/guides/team/beta/', 'user-member', context);
    await Promise.all(writes);
    expect(kept.size).toBe(0);

    await get('/guides/team/beta/', 'user-team', context);
    expect(writes).toHaveLength(1);
    await Promise.all(writes);
    await get('/guides/team/beta/', 'user-team', context);
    await Promise.all(writes);
    expect([...kept.keys()]).toEqual([`https://store.invalid/${BETA_PARTS}`]);
    expect(bucket.reads.filter((key) => key === BETA_PARTS)).toHaveLength(1);
  });
});

describe("a store project's site search behind the gate", () => {
  const searchMap: AccessMapFile = { ...map, siteSearch: MCP_DEFAULTS.search };
  const index = () =>
    new FixedIndex(
      [SHORT_ID.alpha, SHORT_ID.beta].map((id) => ({
        key: `md/${id}.md`,
        text: `About the plan in ${id}.`,
        class: id === SHORT_ID.alpha ? CLASS.guides : CLASS.team,
      })),
    );
  const searching = (overrides: Partial<WorkerContext> = {}) =>
    gate({
      map: searchMap,
      siteSearch: { index: index(), allow: async () => true },
      ...overrides,
    });
  const route = `${SITE_SEARCH_ROUTE}?q=plan`;

  it('answers a reader with the pages they may open, never stored', async () => {
    const titles = async (sub: string) => {
      const response = await get(route, sub, searching());
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const { results } = (await response.json()) as {
        results: { title: string }[];
      };
      return results.map((result) => result.title);
    };
    expect(await titles('user-member')).toEqual(['Alpha']);
    expect(await titles('user-team')).toEqual(['Alpha', 'Beta']);
  });

  it('asks a request without a reader to sign in', async () => {
    const response = await handle(
      new Request(`${ORIGIN}${route}`),
      searching(),
    );
    expect(response.status).toBe(401);
  });

  it('is unavailable without its bindings, and absent from a build without it', async () => {
    expect(
      (await get(route, 'user-member', searching({ siteSearch: undefined })))
        .status,
    ).toBe(503);
    const absent = await get(route, 'user-member', gate());
    expect(absent.status).toBe(404);
    expect(await absent.text()).toBe(NOT_FOUND);
  });

  it('takes only GET, and searches for no HEAD', async () => {
    let asked = 0;
    const counting = searching({
      siteSearch: {
        index: index(),
        allow: async () => {
          asked += 1;
          return true;
        },
      },
    });
    expect((await get(route, 'user-member', counting, 'POST')).status).toBe(
      405,
    );
    const head = await get(route, 'user-member', counting, 'HEAD');
    expect(head.status).toBe(405);
    expect(head.headers.get('Allow')).toBe('GET');
    expect(asked).toBe(0);
  });
});

describe('the document Drive decides a path by (ADR-059)', () => {
  it('names the document of a page, and none for a path Drive does not decide', async () => {
    const ids = Object.keys(STORE_MAP.documents).sort();
    const classOf = (shortId: string) =>
      (ids.indexOf(shortId) + 1).toString(16).padStart(16, '0');
    const driveMap = {
      ...STORE_MAP,
      classes: Object.fromEntries(
        ids.map((id) => [classOf(id), { rules: [], document: id }]),
      ),
      documents: Object.fromEntries(
        Object.entries(STORE_MAP.documents).map(([id, entry]) => [
          id,
          { ...entry, class: classOf(id) },
        ]),
      ),
    };
    const view = storeView(
      driveMap,
      { source: 'drive', admins: ACCESS.admins, rules: [] },
      VIEW_NAVIGATION,
    );
    const address = `/${STORE_MAP.documents[SHORT_ID.alpha]?.address}/`;
    const drive = gate({}, view).store;
    expect(await drive?.driveDocumentAt(address)).toBe(SHORT_ID.alpha);
    expect(await drive?.driveDocumentAt('/nothing-here/')).toBeUndefined();
    // Where rules decide, no path has a Drive document.
    expect(await gate().store?.driveDocumentAt(address)).toBeUndefined();
  });
});
