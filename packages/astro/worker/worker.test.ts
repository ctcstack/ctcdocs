import {
  ACCESS_CLASSES_ROUTE,
  ACCESS_READER_ROUTE,
  ADMINS_CLASS as CORE_ADMINS,
  agentDocumentFormat,
  DOCUMENT_FORMATS,
  MEMBERS_CLASS as CORE_MEMBERS,
  permanentLinkPath,
} from '@ctcstack/ctcdocs-core';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  ADMINS_CLASS,
  AGENT_DOCUMENT_FORMATS,
  CLASSES_ROUTE,
  MEMBERS_CLASS,
  PERMANENT_LINK_PREFIX,
  PUBLISHER_STATUS_ROUTE,
  READER_ROUTE,
  type AccessMapFile,
} from './access-map.js';
import { handle, SESSION_COOKIE, type WorkerContext } from './handler.js';
import { MACHINE_KEY_PREFIX } from './machine-keys.js';
import { fakeGoogle, type FakeGoogle } from './google-test-support.js';
import { GoogleKeys, verifyIdToken } from './oidc.js';
import { canonicalPath, returnPath } from './paths.js';
import { base64url, seal, sealKeys, unseal } from './seal.js';
import type { DirectorySnapshot } from './snapshot.js';

const ORIGIN = 'https://docs.example.com';
const NOW = Date.parse('2026-10-03T12:00:00Z');
const SECRET = 'a-session-secret-long-enough-to-be-accepted-0123456789';
const CLIENT_ID = 'client-id.apps.googleusercontent.com';

const map: AccessMapFile = {
  schemaVersion: 1,
  site: {
    environments: {
      production: {
        origin: ORIGIN,
        hostname: 'docs.example.com',
        visibility: 'private',
      },
      portal: {
        origin: 'https://portal.example.com',
        hostname: 'portal.example.com',
        visibility: 'public',
      },
    },
    workspaceDomains: ['example.com', 'example.org'],
    title: 'Example [DOCS]',
    icons: [
      { path: '/icon-192.png', type: 'image/png', sizes: ['192x192'] },
      { path: '/brand.svg', type: 'image/svg+xml', sizes: ['any'] },
      { path: '/favicon.ico', type: 'image/x-icon', sizes: ['16x16'] },
    ],
    insights: { enabled: false, retentionDays: 90 },
  },
  csp: { scriptHashes: ['sha256-abc'] },
  enabled: true,
  admins: ['admins@example.com'],
  classes: {
    members: { id: 'members', readers: '*' },
    admins: { id: 'admins', readers: [] },
    team0001: { id: 'team0001', readers: ['team@example.com'] },
  },
  bundles: {
    members: '/pagefind/',
    admins: '/pagefind-admins/',
    team0001: '/pagefind-team0001/',
  },
  files: {
    '/': 'members',
    '/handbook/': 'members',
    '/handbook/index.md': 'members',
    '/team/plan/': 'team0001',
    '/team/plan/index.md': 'team0001',
    '/content-health/': 'admins',
    '/_astro/app.js': 'platform',
    '/icon-192.png': 'platform',
    '/brand.svg': 'platform',
    '/favicon.ico': 'platform',
    '/brand-dark.svg': 'platform',
    '/_astro/shared.webp': ['team0001', 'admins'],
    '/рабочие-заметки/': 'members',
    '/404.html': 'members',
  },
};

const snapshot = (
  overrides: Partial<DirectorySnapshot> = {},
): DirectorySnapshot => ({
  schemaVersion: 1,
  takenAt: new Date(NOW - 5 * 60 * 1000).toISOString(),
  users: { 'user-member': true, 'user-team': true, 'user-admin': true },
  groups: {
    'team@example.com': { id: 'g1', members: ['user-team'] },
    'admins@example.com': { id: 'g2', members: ['user-admin'] },
  },
  ...overrides,
});

let google: FakeGoogle;

beforeAll(async () => {
  google = await fakeGoogle();
});

const idToken = (claims: Record<string, unknown>, kid?: string) =>
  google.idToken(claims, kid);
const googleFetch = (
  token: () => Promise<string>,
  extra?: () => Record<string, unknown>,
) => google.fetch(token, extra);

function context(
  overrides: Partial<WorkerContext> = {},
): WorkerContext & { events: unknown[] } {
  const events: unknown[] = [];
  const fetcher =
    overrides.fetch ?? googleFetch(() => Promise.reject(new Error('no token')));
  return {
    map,
    assets: {
      fetch: async (request: Request) => {
        const path = decodeURIComponent(new URL(request.url).pathname);
        return new Response(`asset ${path}`, {
          status: 200,
          headers: {
            'Content-Type':
              path.endsWith('/') || path.endsWith('.html')
                ? 'text/html; charset=utf-8'
                : 'application/octet-stream',
          },
        });
      },
    },
    snapshot: async () => snapshot(),
    machineKeys: async () => null,
    secrets: {
      googleClientId: CLIENT_ID,
      googleClientSecret: 'client-secret',
      sessionSecret: SECRET,
      previousSessionSecret: undefined,
    },
    fetch: fetcher,
    now: () => NOW,
    googleKeys: new GoogleKeys(fetcher, () => NOW),
    log: (event) => events.push(event),
    events,
    ...overrides,
  };
}

async function sessionCookie(sub: string, aud = ORIGIN): Promise<string> {
  const keys = await sealKeys('session', SECRET);
  const value = await seal(keys, {
    aud,
    exp: Math.floor(NOW / 1000) + 3600,
    iat: Math.floor(NOW / 1000),
    sub,
    email: `${sub}@example.com`,
  });
  return `${SESSION_COOKIE}=${value}`;
}

function get(
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
) {
  return new Request(`${ORIGIN}${path}`, { method, headers });
}

const page = { 'Sec-Fetch-Mode': 'navigate' };

describe('shared constants', () => {
  it('match the core', () => {
    expect(CLASSES_ROUTE).toBe(ACCESS_CLASSES_ROUTE);
    expect(READER_ROUTE).toBe(ACCESS_READER_ROUTE);
    expect(MEMBERS_CLASS).toBe(CORE_MEMBERS);
    expect(ADMINS_CLASS).toBe(CORE_ADMINS);
    expect(`${PERMANENT_LINK_PREFIX}a1b2c3/`).toBe(permanentLinkPath('a1b2c3'));
    expect(AGENT_DOCUMENT_FORMATS).toEqual(
      DOCUMENT_FORMATS.map(agentDocumentFormat),
    );
  });
});

describe('canonicalPath and returnPath', () => {
  it.each([
    ['/a/b/', '/a/b/'],
    ['/a/b/index.html', '/a/b/'],
    ['/%D1%80%D0%B0/', '/ра/'],
    ['/a%2fb', undefined],
    ['/a%5Cb', undefined],
    // The URL parser resolves encoded dot segments before anyone sees the
    // path, so the file judged is the file fetched.
    ['/a/%2e%2e/b', '/b'],
    ['/a//b', undefined],
    ['/a%00', undefined],
    ['/%E0%A4%A', undefined],
  ])('%s → %s', (path, expected) => {
    expect(canonicalPath(new URL(`${ORIGIN}${path}`))).toBe(expected);
  });

  it.each([
    ['/team/plan/', '/team/plan/'],
    ['/a?b=1', '/a?b=1'],
    ['//evil.example/x', '/'],
    ['https://evil.example/', '/'],
    ['/a%2f..%2fb', '/'],
    [`/${'a'.repeat(1100)}`, '/'],
    [null, '/'],
  ])('return %s → %s', (value, expected) => {
    expect(returnPath(value)).toBe(expected);
  });
});

describe('sealed values', () => {
  it('bind a value to its purpose, environment and key', async () => {
    const session = await sealKeys('session', SECRET);
    const transaction = await sealKeys('sign-in', SECRET);
    const value = await seal(transaction, {
      aud: ORIGIN,
      exp: NOW / 1000 + 60,
      sub: 'x',
    });
    expect(
      await unseal(transaction, value, { aud: ORIGIN, now: NOW }),
    ).toBeTruthy();
    // A sign-in transaction is never a session.
    expect(await unseal(session, value, { aud: ORIGIN, now: NOW })).toBe(
      undefined,
    );
    expect(
      await unseal(transaction, value, {
        aud: 'https://other.example',
        now: NOW,
      }),
    ).toBe(undefined);
    expect(
      await unseal(transaction, value, { aud: ORIGIN, now: NOW + 120_000 }),
    ).toBe(undefined);
    expect(
      await unseal(transaction, `${value}x`, { aud: ORIGIN, now: NOW }),
    ).toBe(undefined);
  });

  it('accept the previous secret while a new one rolls out', async () => {
    const old = await sealKeys('session', SECRET);
    const value = await seal(old, { aud: ORIGIN, exp: NOW / 1000 + 60 });
    const rotated = await sealKeys('session', `${SECRET}-new`, SECRET);
    expect(
      await unseal(rotated, value, { aud: ORIGIN, now: NOW }),
    ).toBeTruthy();
    const replaced = await sealKeys('session', `${SECRET}-new`);
    expect(await unseal(replaced, value, { aud: ORIGIN, now: NOW })).toBe(
      undefined,
    );
  });

  it('refuse a short secret', async () => {
    await expect(sealKeys('session', 'short')).rejects.toThrow(/at least 32/u);
  });
});

describe('verifyIdToken', () => {
  const valid = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: 'user-member',
    email: 'member@example.com',
    email_verified: true,
    hd: 'example.org',
    nonce: 'n1',
    iat: Math.floor(NOW / 1000) - 10,
    exp: Math.floor(NOW / 1000) + 3600,
  };
  const verify = async (claims: Record<string, unknown>, kid?: string) =>
    verifyIdToken(await idToken(claims, kid), {
      keys: new GoogleKeys(
        googleFetch(async () => ''),
        () => NOW,
      ),
      clientId: CLIENT_ID,
      nonce: 'n1',
      domains: ['example.com', 'example.org'],
      now: NOW,
    });

  it('accepts a token of an accepted Workspace domain', async () => {
    expect(await verify(valid)).toEqual({
      sub: 'user-member',
      email: 'member@example.com',
      hd: 'example.org',
    });
  });

  it.each([
    [{ aud: 'someone-else' }, /audience/u],
    [{ iss: 'https://evil.example' }, /issuer/u],
    [{ hd: 'gmail.com' }, /Workspace domain/u],
    [{ hd: undefined }, /Workspace domain/u],
    [{ email_verified: false }, /verified address/u],
    [{ exp: Math.floor(NOW / 1000) - 120 }, /expiry/u],
    [{ nonce: 'other' }, /nonce/u],
  ])('refuses %j', async (change, message) => {
    await expect(verify({ ...valid, ...change })).rejects.toThrow(message);
  });

  it('refuses a key Google does not publish, and a forged signature', async () => {
    await expect(verify(valid, 'unknown')).rejects.toThrow(/does not publish/u);
    const token = await idToken(valid);
    const [header, payload] = token.split('.');
    const forged = `${header}.${payload}.${base64url(new Uint8Array(256))}`;
    await expect(
      verifyIdToken(forged, {
        keys: new GoogleKeys(
          googleFetch(async () => ''),
          () => NOW,
        ),
        clientId: CLIENT_ID,
        nonce: 'n1',
        domains: ['example.org'],
        now: NOW,
      }),
    ).rejects.toThrow(/does not verify/u);
  });
});

describe('the gate', () => {
  it('refuses a host it does not serve and serves a public environment', async () => {
    expect(
      (await handle(new Request('https://elsewhere.example/'), context()))
        .status,
    ).toBe(421);
    const open = await handle(
      new Request('https://portal.example.com/team/plan/index.md'),
      context(),
    );
    expect(open.status).toBe(200);
    expect(open.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8',
    );
    expect(open.headers.get('X-Robots-Tag')).toBeNull();
    expect(open.headers.get('Strict-Transport-Security')).toBe(
      'max-age=31536000',
    );
  });

  it('sends a page read over HTTP to HTTPS, and keeps every answer on it', async () => {
    const plain = await handle(
      new Request('http://docs.example.com/team/plan/?q=1', { headers: page }),
      context(),
    );
    expect(plain.status).toBe(308);
    expect(plain.headers.get('Location')).toBe(`${ORIGIN}/team/plan/?q=1`);
    const anonymous = await handle(get('/team/plan/'), context());
    expect(anonymous.headers.get('Strict-Transport-Security')).toBe(
      'max-age=31536000',
    );
  });

  it('serves the 404 page from its canonical address, without a redirect', async () => {
    const cookie = await sessionCookie('user-member');
    const store = context({
      assets: {
        fetch: async (request: Request) => {
          const path = new URL(request.url).pathname;
          // As `auto-trailing-slash` does: the `.html` address redirects.
          return path === '/404'
            ? new Response('<h1>Missing</h1>', {
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
              })
            : new Response(null, {
                status: 307,
                headers: { Location: '/404' },
              });
        },
      },
    });
    const response = await handle(
      get('/no-such-page', { ...page, Cookie: cookie }),
      store,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe(
      'text/html; charset=utf-8',
    );
    expect(await response.text()).toBe('<h1>Missing</h1>');
  });

  it('never follows a redirect from the asset store', async () => {
    const cookie = await sessionCookie('user-member');
    const redirecting = context({
      assets: {
        fetch: async (request: Request) => {
          expect(request.redirect).toBe('manual');
          return new Response(null, {
            status: 302,
            headers: { Location: '/team/plan/' },
          });
        },
      },
    });
    const response = await handle(
      get('/handbook/', { ...page, Cookie: cookie }),
      redirecting,
    );
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('asset');
  });

  it('is unavailable until sign-in is configured', async () => {
    const response = await handle(
      get('/', page),
      context({ secrets: { ...context().secrets, sessionSecret: undefined } }),
    );
    expect(response.status).toBe(503);
  });

  it('answers anonymous requests the same whether a path exists or not', async () => {
    const existing = await handle(get('/team/plan/index.md'), context());
    const missing = await handle(get('/no/such/file.md'), context());
    expect([existing.status, missing.status]).toEqual([401, 401]);
    expect(await existing.text()).toBe(await missing.text());
    const navigation = await handle(get('/team/plan/?q=1', page), context());
    expect(navigation.status).toBe(302);
    expect(navigation.headers.get('Location')).toBe(
      `/auth/sign-in?return=${encodeURIComponent('/team/plan/?q=1')}`,
    );
    expect(navigation.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves the brand icons to anyone, and nothing else', async () => {
    // No session, and no sign-in configured: the icons need neither.
    const unconfigured = context({
      secrets: { ...context().secrets, sessionSecret: undefined },
    });
    for (const icon of map.site.icons ?? []) {
      for (const method of ['GET', 'HEAD']) {
        const response = await handle(get(icon.path, {}, method), unconfigured);
        expect(response.status, `${method} ${icon.path}`).toBe(200);
        expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
        if (method === 'GET') {
          expect(await response.text()).toBe(`asset ${icon.path}`);
        }
      }
    }
    // Only these paths, spelled exactly, and only read.
    for (const path of [
      '/',
      '/handbook/index.md',
      '/_astro/app.js',
      '/brand-dark.svg',
      '/icon-192.png/',
      '/icon-192.png.map',
      '/ICON-192.PNG',
      '/%69con-192.png',
      '/favicon.svg',
    ]) {
      const response = await handle(get(path), context());
      expect(response.status, path).toBe(401);
    }
    const posted = await handle(get('/brand.svg', {}, 'POST'), context());
    expect(posted.status).toBe(405);
  });

  it('never takes a sign-in transaction for a session', async () => {
    const start = await handle(
      get('/auth/sign-in?return=/team/plan/'),
      context(),
    );
    const transaction = (start.headers.get('Set-Cookie') ?? '')
      .split(';')[0]
      ?.split('=')
      .slice(1)
      .join('=');
    const forged = await handle(
      get('/handbook/', {
        ...page,
        Cookie: `${SESSION_COOKIE}=${transaction}`,
      }),
      context(),
    );
    expect(forged.status).toBe(302);
  });

  it('signs a reader in with Google and returns them where they were', async () => {
    let nonce = '';
    const fetcher = googleFetch(() =>
      idToken({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'user-team',
        email: 'team-person@example.com',
        email_verified: true,
        hd: 'example.com',
        nonce,
        iat: Math.floor(NOW / 1000),
        exp: Math.floor(NOW / 1000) + 3600,
      }),
    );
    const gate = context({
      fetch: fetcher,
      googleKeys: new GoogleKeys(fetcher, () => NOW),
    });
    const start = await handle(get('/auth/sign-in?return=/team/plan/'), gate);
    const google = new URL(start.headers.get('Location') ?? '');
    expect(google.origin).toBe('https://accounts.google.com');
    expect(google.searchParams.get('code_challenge_method')).toBe('S256');
    expect(google.searchParams.get('redirect_uri')).toBe(
      `${ORIGIN}/auth/callback`,
    );
    expect(google.searchParams.has('hd')).toBe(false);
    nonce = google.searchParams.get('nonce') ?? '';
    const state = google.searchParams.get('state') ?? '';
    const transaction =
      (start.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    expect(transaction.startsWith('__Host-kb-sign-in-')).toBe(true);

    const callback = await handle(
      get(`/auth/callback?state=${state}&code=c1`, { Cookie: transaction }),
      gate,
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('Location')).toBe('/team/plan/');
    const setCookies = callback.headers.getSetCookie();
    expect(setCookies[0]).toMatch(
      /^__Host-kb-session=.+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200$/u,
    );
    expect(gate.events).toContainEqual({ event: 'signed-in' });
    expect(JSON.stringify(gate.events)).not.toContain('user-team');

    const session = setCookies[0]?.split(';')[0] ?? '';
    const plan = await handle(
      get('/team/plan/', { ...page, Cookie: session }),
      gate,
    );
    expect(plan.status).toBe(200);
    expect(await plan.text()).toBe('asset /team/plan/');
  });

  it('issues no session to someone the directory does not list', async () => {
    let nonce = '';
    const fetcher = googleFetch(() =>
      idToken({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'user-new',
        email: 'new-person@example.com',
        email_verified: true,
        hd: 'example.com',
        nonce,
        iat: Math.floor(NOW / 1000),
        exp: Math.floor(NOW / 1000) + 3600,
      }),
    );
    const gate = context({
      fetch: fetcher,
      googleKeys: new GoogleKeys(fetcher, () => NOW),
    });
    const start = await handle(get('/auth/sign-in?return=/handbook/'), gate);
    const google = new URL(start.headers.get('Location') ?? '');
    nonce = google.searchParams.get('nonce') ?? '';
    const state = google.searchParams.get('state') ?? '';
    const transaction =
      (start.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    const callback = await handle(
      get(`/auth/callback?state=${state}&code=c1`, { Cookie: transaction }),
      gate,
    );
    expect(callback.status).toBe(403);
    expect(await callback.text()).toContain('not in the directory');
    const setCookies = callback.headers.getSetCookie();
    expect(setCookies.some((value) => value.startsWith(SESSION_COOKIE))).toBe(
      false,
    );
    expect(setCookies).toEqual([
      expect.stringMatching(/^__Host-kb-sign-in-.+=; .*Max-Age=0$/u),
    ]);
  });

  it('refuses a callback whose state it did not start', async () => {
    const response = await handle(
      get('/auth/callback?state=forged&code=c1'),
      context(),
    );
    expect(response.status).toBe(403);
  });

  it('serves members and refuses other classes to a member', async () => {
    const cookie = await sessionCookie('user-member');
    const home = await handle(
      get('/handbook/', { ...page, Cookie: cookie }),
      context(),
    );
    expect(home.status).toBe(200);
    // A page is revalidated on every view, so it is not shown after sign-out.
    expect(home.headers.get('Cache-Control')).toBe('private, no-cache');
    const csp = home.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("'sha256-abc'");
    // Inlined fonts and a PDF's <object> are the site's own.
    expect(csp).toContain("font-src 'self' data:");
    expect(csp).toContain("object-src 'self'");
    /*
     * A PDF's <object> is framed from the site itself, and a recording plays
     * in Drive's player; nothing else is framed. Dropping 'self' blocked
     * every PDF in 0.22.0.
     */
    expect(csp).toContain("frame-src 'self' https://drive.google.com;");
    const markdown = await handle(
      get('/handbook/index.md', { Cookie: cookie }),
      context(),
    );
    expect(markdown.headers.get('Cache-Control')).toBe(
      'private, max-age=60, must-revalidate',
    );
    expect(home.headers.get('X-Robots-Tag')).toContain('noindex');

    const refused = await handle(
      get('/team/plan/', { ...page, Cookie: cookie }),
      context(),
    );
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('team@example.com');
    const file = await handle(
      get('/team/plan/index.md', { Cookie: cookie }),
      context(),
    );
    expect(file.status).toBe(403);
    expect(await file.text()).toBe('Forbidden');
  });

  it('gives a group its class, an admin everything, and names Markdown', async () => {
    const team = await sessionCookie('user-team');
    const markdown = await handle(
      get('/team/plan/index.md', { Cookie: team }),
      context(),
    );
    expect(markdown.status).toBe(200);
    expect(markdown.headers.get('Content-Type')).toBe(
      'text/markdown; charset=utf-8',
    );
    expect(
      (await handle(get('/_astro/shared.webp', { Cookie: team }), context()))
        .status,
    ).toBe(200);
    expect(
      (await handle(get('/content-health/', { Cookie: team }), context()))
        .status,
    ).toBe(403);

    const admin = await sessionCookie('user-admin');
    expect(
      (await handle(get('/content-health/', { Cookie: admin }), context()))
        .status,
    ).toBe(200);
    expect(
      (await handle(get('/team/plan/', { Cookie: admin }), context())).status,
    ).toBe(200);
  });

  it('serves only the members class from a stale snapshot, to admins too', async () => {
    const stale = context({
      snapshot: async () =>
        snapshot({ takenAt: new Date(NOW - 3 * 60 * 60 * 1000).toISOString() }),
    });
    const admin = await sessionCookie('user-admin');
    expect(
      (await handle(get('/team/plan/', { Cookie: admin }), stale)).status,
    ).toBe(403);
    expect(
      (await handle(get('/handbook/', { Cookie: admin }), stale)).status,
    ).toBe(200);
  });

  it('admits no session without a directory, and none for someone who left', async () => {
    const cookie = await sessionCookie('user-member');
    const none = await handle(
      get('/handbook/', { ...page, Cookie: cookie }),
      context({ snapshot: async () => undefined }),
    );
    expect(none.status).toBe(503);
    const gone = await sessionCookie('user-gone');
    const left = await handle(
      get('/handbook/', { ...page, Cookie: gone }),
      context(),
    );
    expect(left.status).toBe(403);
    expect(await left.text()).toContain('not in the directory');
    expect(
      (await handle(get('/handbook/index.md', { Cookie: gone }), context()))
        .status,
    ).toBe(403);
  });

  it('refuses a session from another environment', async () => {
    const cookie = await sessionCookie(
      'user-member',
      'https://staging.example.com',
    );
    expect(
      (await handle(get('/handbook/', { Cookie: cookie }), context())).status,
    ).toBe(401);
  });

  it('lists the bundles a reader may open and the status to admins', async () => {
    const team = await sessionCookie('user-team');
    const classes = await handle(
      get(CLASSES_ROUTE, { Cookie: team }),
      context(),
    );
    expect(await classes.json()).toEqual({ bundles: ['/pagefind-team0001/'] });
    expect(classes.headers.get('Cache-Control')).toBe('no-store');
    expect(
      (await handle(get('/_kb/status', { Cookie: team }), context())).status,
    ).toBe(403);
    const admin = await sessionCookie('user-admin');
    const status = await handle(
      get('/_kb/status', { Cookie: admin }),
      context(),
    );
    expect(await status.json()).toMatchObject({
      stale: false,
      activeUsers: 3,
      classes: { admins: 1, members: 3, team0001: 2 },
      machineKeys: [],
    });
    expect(status.headers.get('Cache-Control')).toBe('no-store');
  });

  it("answers a person their own address, and no one else's", async () => {
    const member = await sessionCookie('user-member');
    const own = await handle(get(READER_ROUTE, { Cookie: member }), context());
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ email: 'user-member@example.com' });
    expect(own.headers.get('Cache-Control')).toBe('no-store');

    // Signed out, or signed in for another environment: nothing to show.
    expect((await handle(get(READER_ROUTE), context())).status).toBe(401);
    const elsewhere = await sessionCookie(
      'user-member',
      'https://staging.example.com',
    );
    expect(
      (await handle(get(READER_ROUTE, { Cookie: elsewhere }), context()))
        .status,
    ).toBe(401);
  });

  it('gives the status to no machine key, whatever groups it holds', async () => {
    const key = `${MACHINE_KEY_PREFIX}${'B'.repeat(43)}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key),
    );
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const records = [
      {
        name: 'agent',
        owner: 'ops@example.com',
        hash,
        groups: ['admins@example.com', 'team@example.com'],
        expires: new Date(NOW + 24 * 60 * 60 * 1000).toISOString(),
      },
    ];
    const gate = context({ machineKeys: async () => records });
    const refused = await handle(
      get('/_kb/status', { Authorization: `Bearer ${key}` }),
      gate,
    );
    expect(refused.status).toBe(403);
    // A machine key has no account, so no address to answer.
    expect(
      (
        await handle(
          get(READER_ROUTE, { Authorization: `Bearer ${key}` }),
          gate,
        )
      ).status,
    ).toBe(403);

    // An admin sees the key as the groups it reads as, without its hash.
    const admin = await sessionCookie('user-admin');
    const status = await handle(get('/_kb/status', { Cookie: admin }), gate);
    const body = await status.text();
    expect(JSON.parse(body).machineKeys).toEqual([
      {
        name: 'agent',
        owner: 'ops@example.com',
        groups: ['team@example.com'],
        expires: records[0]?.expires,
      },
    ]);
    expect(body).not.toContain(hash);
    expect(body).not.toMatch(/user-/u);
  });

  it("reports a store project's publisher to an admin and a machine key, never a member", async () => {
    const key = `${MACHINE_KEY_PREFIX}${'C'.repeat(43)}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key),
    );
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const records = [
      {
        name: 'monitor',
        owner: 'ops@example.com',
        hash,
        groups: ['team@example.com'],
        expires: new Date(NOW + 24 * 60 * 60 * 1000).toISOString(),
      },
    ];
    const publisher = {
      checkedAt: '2026-10-12T09:55:00.000Z',
      checkedSecondsAgo: 300,
      publishedAt: '2026-10-12T09:40:00.000Z',
      publishedSecondsAgo: 1200,
      failures: 0,
      running: false,
    };
    const gate = context({
      machineKeys: async () => records,
      publisherStatus: async () => publisher,
    });
    const admin = await sessionCookie('user-admin');
    const member = await sessionCookie('user-member');

    const machine = await handle(
      get(PUBLISHER_STATUS_ROUTE, { Authorization: `Bearer ${key}` }),
      gate,
    );
    expect(machine.status).toBe(200);
    expect(await machine.json()).toEqual(publisher);
    expect(machine.headers.get('Cache-Control')).toBe('no-store');
    const own = await handle(
      get(PUBLISHER_STATUS_ROUTE, { Cookie: admin }),
      gate,
    );
    expect(await own.json()).toEqual(publisher);
    expect(
      (await handle(get(PUBLISHER_STATUS_ROUTE, { Cookie: member }), gate))
        .status,
    ).toBe(403);
    expect((await handle(get(PUBLISHER_STATUS_ROUTE), gate)).status).not.toBe(
      200,
    );
    // The admin's whole status carries it too.
    const status = await handle(get('/_kb/status', { Cookie: admin }), gate);
    expect((await status.json()).publisher).toEqual(publisher);

    // A Git project binds no publisher: neither route says anything of one.
    const git = context({ machineKeys: async () => records });
    expect(
      (
        await handle(
          get(PUBLISHER_STATUS_ROUTE, { Authorization: `Bearer ${key}` }),
          git,
        )
      ).status,
    ).not.toBe(200);
    const plain = await handle(get('/_kb/status', { Cookie: admin }), git);
    expect(await plain.json()).not.toHaveProperty('publisher');
  });

  it('refuses spellings that could slip past the map', async () => {
    const cookie = await sessionCookie('user-member');
    expect(
      (await handle(get('/team%2fplan/', { Cookie: cookie }), context()))
        .status,
    ).toBe(400);
    const missing = await handle(
      get('/nowhere/', { Cookie: cookie }),
      context(),
    );
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('asset /404');
    const directory = await handle(
      get('/handbook', { Cookie: cookie }),
      context(),
    );
    expect(directory.status).toBe(308);
    expect(directory.headers.get('Location')).toBe('/handbook/');
    const cyrillic = await handle(
      get(
        '/%D1%80%D0%B0%D0%B1%D0%BE%D1%87%D0%B8%D0%B5-%D0%B7%D0%B0%D0%BC%D0%B5%D1%82%D0%BA%D0%B8/',
        { Cookie: cookie },
      ),
      context(),
    );
    expect(cyrillic.status).toBe(200);
    expect(
      (await handle(get('/handbook/', { Cookie: cookie }, 'DELETE'), context()))
        .status,
    ).toBe(405);
  });

  it('admits a machine key as the groups it was issued, never as an admin', async () => {
    const key = `${MACHINE_KEY_PREFIX}${'A'.repeat(43)}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key),
    );
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const record = (expires: number) => [
      {
        name: 'smoke',
        owner: 'ops@example.com',
        hash,
        groups: ['team@example.com', 'admins@example.com'],
        expires: new Date(expires).toISOString(),
      },
    ];
    const day = 24 * 60 * 60 * 1000;
    const gate = context({ machineKeys: async () => record(NOW + 30 * day) });
    const auth = { Authorization: `Bearer ${key}` };
    expect((await handle(get('/team/plan/index.md', auth), gate)).status).toBe(
      200,
    );
    expect((await handle(get('/content-health/', auth), gate)).status).toBe(
      403,
    );
    const expired = context({ machineKeys: async () => record(NOW - day) });
    expect(
      (await handle(get('/handbook/index.md', auth), expired)).status,
    ).toBe(401);
    // A record that would outlive 90 days admits nothing.
    const tooLong = context({
      machineKeys: async () => record(NOW + 92 * day),
    });
    expect(
      (await handle(get('/handbook/index.md', auth), tooLong)).status,
    ).toBe(401);
    // Not over plain HTTP: the key is never read there.
    const plain = await handle(
      new Request('http://docs.example.com/handbook/index.md', {
        headers: auth,
      }),
      gate,
    );
    expect(plain.status).toBe(403);
  });

  it('signs out only from the site itself', async () => {
    const cookie = await sessionCookie('user-member');
    const crossSite = await handle(
      get(
        '/auth/sign-out',
        { Cookie: cookie, Origin: 'https://evil.example' },
        'POST',
      ),
      context(),
    );
    expect(crossSite.status).toBe(403);
    const signedOut = await handle(
      get('/auth/sign-out', { Cookie: cookie, Origin: ORIGIN }, 'POST'),
      context(),
    );
    expect(signedOut.status).toBe(303);
    expect(signedOut.headers.get('Set-Cookie')).toMatch(
      /^__Host-kb-session=; .*Max-Age=0$/u,
    );
    // Clear-Site-Data made Chrome hold the sign-out for seconds; pages are
    // revalidated instead.
    expect(signedOut.headers.get('Clear-Site-Data')).toBeNull();
    expect(
      (await handle(get('/auth/sign-out', { Cookie: cookie }), context()))
        .status,
    ).toBe(405);
  });
});

describe('signing in when Drive decides who reads (ADR-059)', () => {
  const DRIVE = 'https://www.googleapis.com/auth/drive.metadata.readonly';
  const driveMap: AccessMapFile = {
    ...map,
    site: { ...map.site, driveAccess: true },
  };

  function memory() {
    const values = new Map<string, string>();
    return {
      values,
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => {
        values.set(key, value);
      },
      delete: async (key: string) => {
        values.delete(key);
      },
    };
  }

  /** A sign-in from start to callback, Google answering with `extra`. */
  async function signInWith(
    extra: () => Record<string, unknown>,
    tokens = memory(),
    begin = '/auth/sign-in?return=/team/plan/',
    more: Partial<WorkerContext> = {},
  ) {
    const box = { nonce: '' };
    const fetcher = googleFetch(
      () =>
        idToken({
          iss: 'https://accounts.google.com',
          aud: CLIENT_ID,
          sub: 'user-team',
          email: 'team-person@example.com',
          email_verified: true,
          hd: 'example.com',
          nonce: box.nonce,
          iat: Math.floor(NOW / 1000),
          exp: Math.floor(NOW / 1000) + 3600,
        }),
      extra,
    );
    const gate = context({
      map: driveMap,
      fetch: fetcher,
      googleKeys: new GoogleKeys(fetcher, () => NOW),
      driveTokens: tokens,
      ...more,
    });
    const step = async (path: string) => {
      const start = await handle(get(path), gate);
      const at = new URL(start.headers.get('Location') ?? '');
      box.nonce = at.searchParams.get('nonce') ?? '';
      const transaction =
        (start.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
      return { at, transaction, state: at.searchParams.get('state') ?? '' };
    };
    const first = await step(begin);
    const callback = await handle(
      get(`/auth/callback?state=${first.state}&code=c1`, {
        Cookie: first.transaction,
      }),
      gate,
    );
    return { gate, tokens, first, callback, box };
  }

  it('asks Google for Drive metadata, offline, and keeps the token', async () => {
    const { first, callback, tokens, gate } = await signInWith(() => ({
      refresh_token: 'refresh-1',
      scope: `openid email ${DRIVE}`,
    }));
    expect(first.at.searchParams.get('scope')).toBe(`openid email ${DRIVE}`);
    expect(first.at.searchParams.get('access_type')).toBe('offline');
    expect(first.at.searchParams.get('prompt')).toBe('select_account');
    expect(callback.status).toBe(302);
    expect(callback.headers.get('Location')).toBe('/team/plan/');
    expect(callback.headers.getSetCookie()[0]).toMatch(/^__Host-kb-session=/u);
    expect(tokens.values.size).toBe(1);
    expect([...tokens.values.values()][0]).not.toContain('refresh-1');
    expect(JSON.stringify(gate.events)).not.toContain('refresh-1');
  });

  it('asks Drive in the background as the sign-in ends, so the first page finds the set', async () => {
    const work: Promise<void>[] = [];
    const tokens = memory();
    const { callback, gate } = await signInWith(
      () => ({ refresh_token: 'refresh-1', scope: `openid email ${DRIVE}` }),
      tokens,
      undefined,
      {
        schedule: (promise) => {
          work.push(promise);
        },
        store: {
          serve: async () => new Response('store', { status: 404 }),
          agentDocuments: async () => undefined,
          driveFiles: async () => new Map([['abc123', 'google-file']]),
          driveDocumentAt: async () => undefined,
        },
      },
    );
    expect(callback.status).toBe(302);
    expect(work.length).toBeGreaterThan(0);
    await Promise.all(work);
    expect(gate.events).toContainEqual(
      expect.objectContaining({ event: 'drive-check', trigger: 'sign-in' }),
    );
  });

  it('asks for consent once, for the same account, when Google gives no token and none is kept', async () => {
    const { callback, tokens } = await signInWith(() => ({
      scope: `openid email ${DRIVE}`,
    }));
    expect(tokens.values.size).toBe(0);
    expect(callback.status).toBe(302);
    const again = new URL(callback.headers.get('Location') ?? '');
    expect(again.origin).toBe('https://accounts.google.com');
    expect(again.searchParams.get('prompt')).toBe('consent');
    expect(again.searchParams.get('login_hint')).toBe(
      'team-person@example.com',
    );
    // No session yet: the second round trip issues it.
    expect(
      callback.headers
        .getSetCookie()
        .some((value) => value.startsWith(`${SESSION_COOKIE}=`)),
    ).toBe(false);
  });

  it('keeps the token the consent gives, or signs in without one, and never asks twice', async () => {
    for (const second of [
      { refresh_token: 'refresh-2', scope: `openid email ${DRIVE}` },
      { scope: `openid email ${DRIVE}` },
    ]) {
      let round = 0;
      const { callback, tokens, gate, box } = await signInWith(() =>
        round++ === 0 ? { scope: `openid email ${DRIVE}` } : second,
      );
      const again = new URL(callback.headers.get('Location') ?? '');
      const transaction =
        callback.headers
          .getSetCookie()
          .find((value) => value.startsWith('__Host-kb-sign-in-'))
          ?.split(';')[0] ?? '';
      expect(transaction).not.toBe('');
      // The ID token checks the nonce the consent leg asked with.
      box.nonce = again.searchParams.get('nonce') ?? '';
      const done = await handle(
        get(
          `/auth/callback?state=${again.searchParams.get('state') ?? ''}&code=c2`,
          { Cookie: transaction },
        ),
        gate,
      );
      expect(done.headers.get('Location')).toBe('/team/plan/');
      expect(tokens.values.size).toBe(second.refresh_token ? 1 : 0);
    }
  });

  it('clears the first transaction and keeps the return path safe through the consent leg', async () => {
    const { callback } = await signInWith(
      () => ({ scope: `openid email ${DRIVE}` }),
      memory(),
      '/auth/sign-in?return=//evil.example/x',
    );
    const cookies = callback.headers.getSetCookie();
    expect(
      cookies.filter((value) => value.startsWith('__Host-kb-sign-in-')),
    ).toHaveLength(2);
    expect(cookies.some((value) => /Max-Age=0/u.test(value))).toBe(true);
    expect(JSON.stringify(cookies)).not.toContain('evil.example');
    const again = new URL(callback.headers.get('Location') ?? '');
    expect(again.searchParams.get('prompt')).toBe('consent');
  });

  it('signs a reader in, keeping nothing, when the state namespace fails', async () => {
    const broken = {
      ...memory(),
      put: async () => {
        throw new Error('KV down');
      },
    };
    const { callback, gate } = await signInWith(
      () => ({ refresh_token: 'refresh-1', scope: `openid email ${DRIVE}` }),
      broken,
    );
    expect(callback.headers.get('Location')).toBe('/team/plan/');
    expect(callback.headers.getSetCookie()[0]).toMatch(/^__Host-kb-session=/u);
    expect(gate.events).toContainEqual({
      event: 'drive-token-not-kept',
      reason: 'state namespace failed',
    });
    expect(JSON.stringify(gate.events)).not.toContain('KV down');
  });

  it('signs in without asking again when a token is already kept', async () => {
    const tokens = memory();
    await signInWith(
      () => ({ refresh_token: 'refresh-1', scope: `openid email ${DRIVE}` }),
      tokens,
    );
    const { callback } = await signInWith(
      () => ({ scope: `openid email ${DRIVE}` }),
      tokens,
    );
    expect(callback.headers.get('Location')).toBe('/team/plan/');
    expect(tokens.values.size).toBe(1);
  });

  it('signs in a person who refused the Drive scope, keeping nothing', async () => {
    const { callback, tokens, gate } = await signInWith(() => ({
      refresh_token: 'refresh-1',
      scope: 'openid email',
    }));
    expect(callback.headers.get('Location')).toBe('/team/plan/');
    expect(tokens.values.size).toBe(0);
    expect(gate.events).toContainEqual({ event: 'drive-scope-refused' });
  });

  it('asks Google for no Drive scope where no token could be kept', async () => {
    const start = await handle(
      get('/auth/sign-in?return=/'),
      context({ map: driveMap }),
    );
    const at = new URL(start.headers.get('Location') ?? '');
    expect(at.searchParams.get('scope')).toBe('openid email');
  });

  it('asks Google for no Drive scope where rules decide', async () => {
    const start = await handle(get('/auth/sign-in?return=/'), context());
    const at = new URL(start.headers.get('Location') ?? '');
    expect(at.searchParams.get('scope')).toBe('openid email');
    expect(at.searchParams.has('access_type')).toBe(false);
  });
});

describe('reading what Drive lets a reader open (ADR-059)', () => {
  const docMap: AccessMapFile = {
    ...map,
    site: { ...map.site, driveAccess: true },
    fromDrive: true,
    classes: {
      ...map.classes,
      drivedoc: { id: 'drivedoc', readers: ['drive:abc123'] },
    },
    files: { ...map.files, '/doc/': 'drivedoc' },
  };

  function memory(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial));
    return {
      values,
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => {
        values.set(key, value);
      },
      delete: async (key: string) => {
        values.delete(key);
      },
    };
  }

  /** Google answering the token and a batch: `readable` gets 200. */
  function drive(readable: boolean, down = false): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'access', expires_in: 3600 });
      }
      if (down) {
        return new Response('down', { status: 503 });
      }
      const status = readable ? '200 OK' : '404 Not Found';
      return new Response(
        `--b\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 ${status}\r\n\r\n{}\r\n--b--\r\n`,
        { headers: { 'Content-Type': 'multipart/mixed; boundary=b' } },
      );
    }) as typeof fetch;
  }

  async function gateWith(fetcher: typeof fetch, withToken = true) {
    const { driveTokenStore } = await import('./drive-tokens.js');
    const { forgetDriveSets } = await import('./drive-access.js');
    forgetDriveSets();
    const tokens = memory();
    if (withToken) {
      await (await driveTokenStore(tokens, SECRET)).put('user-team', 'refresh');
    }
    return context({
      map: docMap,
      fetch: fetcher,
      driveTokens: tokens,
      store: {
        serve: async (request) => request.notFound(),
        agentDocuments: async () => undefined,
        driveFiles: async () => new Map([['abc123', 'google-file']]),
        driveDocumentAt: async (path) =>
          path === '/doc/' ? 'abc123' : undefined,
      },
    });
  }

  function recheck(headers: Record<string, string>, back = '/doc/') {
    return new Request(`${ORIGIN}/auth/drive-recheck`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams({ return: back }).toString(),
    });
  }

  it('serves a document Drive opens to the reader, and refuses one it does not', async () => {
    const session = await sessionCookie('user-team');
    const open = await handle(
      get('/doc/', { ...page, Cookie: session }),
      await gateWith(drive(true)),
    );
    expect(open.status).toBe(200);
    expect(await open.text()).toBe('asset /doc/');

    const closed = await handle(
      get('/doc/', { ...page, Cookie: session }),
      await gateWith(drive(false)),
    );
    expect(closed.status).not.toBe(200);
    expect(await closed.text()).not.toBe('asset /doc/');
  });

  it('asks a reader with no token kept to allow Drive, returning them where they were', async () => {
    const answer = await handle(
      get('/doc/', { ...page, Cookie: await sessionCookie('user-team') }),
      await gateWith(drive(true), false),
    );
    expect(answer.status).toBe(403);
    const body = await answer.text();
    expect(body).toContain('/auth/sign-in?return=%2Fdoc%2F');
  });

  it('fails closed, saying so, when Drive cannot be asked', async () => {
    const answer = await handle(
      get('/doc/', { ...page, Cookie: await sessionCookie('user-team') }),
      await gateWith(drive(true, true)),
    );
    expect(answer.status).toBe(503);
    expect(await answer.text()).not.toContain('asset /doc/');
  });

  it('serves no document to a request that is not a page while Drive cannot be asked', async () => {
    const answer = await handle(
      get('/doc/', { Cookie: await sessionCookie('user-team') }),
      await gateWith(drive(true, true)),
    );
    expect(answer.status).toBe(403);
    expect(await answer.text()).not.toContain('asset /doc/');
  });

  it('gives an admin no document Drive does not open to them', async () => {
    const answer = await handle(
      get('/doc/', { ...page, Cookie: await sessionCookie('user-admin') }),
      await gateWith(drive(false)),
    );
    expect(answer.status).toBe(403);
  });

  it('refuses a Drive document while the snapshot is stale, without asking Drive', async () => {
    let asked = 0;
    const counting = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked += 1;
      return drive(true)(input, init);
    }) as typeof fetch;
    const gate = {
      ...(await gateWith(counting)),
      snapshot: async () =>
        snapshot({
          takenAt: new Date(NOW - 48 * 60 * 60 * 1000).toISOString(),
        }),
    };
    const answer = await handle(
      get('/doc/', { ...page, Cookie: await sessionCookie('user-team') }),
      gate,
    );
    expect(answer.status).not.toBe(200);
    expect(asked).toBe(0);
  });

  it('still lets an admin open the admin pages while Drive cannot be asked', async () => {
    const answer = await handle(
      get('/content-health/', {
        ...page,
        Cookie: await sessionCookie('user-admin'),
      }),
      await gateWith(drive(true, true)),
    );
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe('asset /content-health/');
  });

  it('lets no machine key claim a Drive reader', async () => {
    const key = `${MACHINE_KEY_PREFIX}${'D'.repeat(43)}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key),
    );
    const hash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const gate = {
      ...(await gateWith(drive(true))),
      machineKeys: async () => [
        {
          name: 'agent',
          owner: 'ops@example.com',
          hash,
          groups: ['drive:abc123'],
          expires: new Date(NOW + 24 * 60 * 60 * 1000).toISOString(),
        },
      ],
    };
    const answer = await handle(
      get('/doc/', { Authorization: `Bearer ${key}` }),
      gate,
    );
    expect(answer.status).toBe(403);
  });

  it('keeps the reader’s set sealed in the state namespace, read by another isolate without Drive', async () => {
    const gate = await gateWith(drive(true));
    const session = await sessionCookie('user-team');
    expect(
      (await handle(get('/doc/', { ...page, Cookie: session }), gate)).status,
    ).toBe(200);
    const namespace = gate.driveTokens as ReturnType<typeof memory>;
    const kept = [...namespace.values].filter(([key]) =>
      key.startsWith('drive-set:'),
    );
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toMatch(/user-team|google-file|abc123/u);

    const { forgetDriveSets } = await import('./drive-access.js');
    forgetDriveSets();
    const asked = { count: 0 };
    const counting = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.count += 1;
      return drive(false)(input, init);
    }) as typeof fetch;
    const answer = await handle(get('/doc/', { ...page, Cookie: session }), {
      ...gate,
      fetch: counting,
    });
    expect(answer.status).toBe(200);
    expect(asked.count).toBe(0);
  });

  it('answers a page a person cannot open as not found, offering to ask Drive again', async () => {
    const answer = await handle(
      get('/missing/', { ...page, Cookie: await sessionCookie('user-team') }),
      await gateWith(drive(true)),
    );
    expect(answer.status).toBe(404);
    const body = await answer.text();
    expect(body).toContain('action="/auth/drive-recheck"');
    expect(body).toContain('value="/missing/"');
  });

  it('asks Drive again at the person’s request and goes back where they were', async () => {
    const gate = await gateWith(drive(true));
    const session = await sessionCookie('user-team');
    const answer = await handle(
      recheck({ Cookie: session, Origin: ORIGIN }),
      gate,
    );
    expect(answer.status).toBe(303);
    expect(answer.headers.get('Location')).toBe('/doc/');
    expect(gate.events).toContainEqual(
      expect.objectContaining({ event: 'drive-check', trigger: 'recheck' }),
    );
  });

  it('refuses a request to ask Drive again from another site, without a session, or not posted', async () => {
    const gate = await gateWith(drive(true));
    const session = await sessionCookie('user-team');
    expect(
      (
        await handle(
          recheck({ Cookie: session, Origin: 'https://elsewhere.example' }),
          gate,
        )
      ).status,
    ).toBe(403);
    expect((await handle(recheck({ Origin: ORIGIN }), gate)).status).not.toBe(
      303,
    );
    expect(
      (
        await handle(
          get('/auth/drive-recheck', { ...page, Cookie: session }),
          gate,
        )
      ).status,
    ).toBe(303);
    expect(
      (
        await handle(
          recheck({ Cookie: session, Origin: ORIGIN }, 'https://evil.example/'),
          gate,
        )
      ).headers.get('Location'),
    ).toBe('/');
  });
});
