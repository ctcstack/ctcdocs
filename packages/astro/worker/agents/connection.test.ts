/**
 * Connecting an assistant end to end, through the gate and the real OAuth
 * library (ADR-041): discovery, registration, consent, Google, the token, the
 * MCP tools, and access that follows the directory on every request.
 */
import { createHash } from 'node:crypto';

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  handle,
  SESSION_COOKIE,
  type StateContext,
  type WorkerContext,
} from '../handler.js';
import { GoogleKeys } from '../oidc.js';
import {
  fakeGoogle,
  oneFileBatch,
  sessionCookie,
  type FakeGoogle,
} from '../google-test-support.js';
import type { DirectorySnapshot } from '../snapshot.js';
import type { StateDatabase } from '../state/database.js';
import { RecordLimit } from '../state/limit.js';
import { MemoryDatabase, rowsOf } from '../state/test-support.js';
import type { DocumentIndex } from './documents.js';
import { forgetDriveSets } from '../drive-access.js';
import {
  driveTokenStore,
  tokenNamespace,
  type KeyValueNamespace,
} from '../drive-tokens.js';
import { agentOAuth } from './oauth.js';
import {
  agentMap,
  chunkOf,
  FixedIndex,
  gitDocuments,
  ORIGIN,
} from './test-support.js';

const NOW = Date.now();
const SECRET = 'a-session-secret-long-enough-to-be-accepted-0123456789';
const CLIENT_ID = 'client-id.apps.googleusercontent.com';
const CALLBACK = 'https://assistant.example/callback';

/** Workers KV, in memory, as far as the OAuth library uses it. */
class MemoryKv {
  readonly values = new Map<string, { value: string; metadata?: unknown }>();

  async get(key: string, options?: 'json' | { type?: string }) {
    const entry = this.values.get(key);
    if (!entry) {
      return null;
    }
    const type = typeof options === 'string' ? options : options?.type;
    return type === 'json' ? JSON.parse(entry.value) : entry.value;
  }

  async put(key: string, value: string, options?: { metadata?: unknown }) {
    this.values.set(key, { value, metadata: options?.metadata });
  }

  async delete(key: string) {
    this.values.delete(key);
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string }) {
    const names = [...this.values.keys()]
      .filter((name) => name.startsWith(options.prefix ?? ''))
      .sort();
    const start = Number(options.cursor ?? 0);
    const limit = options.limit ?? 1000;
    const page = names.slice(start, start + limit);
    const complete = start + limit >= names.length;
    return {
      keys: page.map((name) => ({
        name,
        metadata: this.values.get(name)?.metadata,
      })),
      list_complete: complete,
      ...(complete ? {} : { cursor: String(start + limit) }),
    };
  }
}

let fake: FakeGoogle;

beforeAll(async () => {
  fake = await fakeGoogle();
});

/** Google, signing in whoever `person` names with the nonce it was sent. */
function google(person: () => { sub: string; nonce: string }): typeof fetch {
  return fake.fetch(() => {
    const { sub, nonce } = person();
    return fake.idToken({
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      exp: Math.floor(NOW / 1000) + 600,
      iat: Math.floor(NOW / 1000),
      nonce,
      email: `${sub}@example.com`,
      email_verified: true,
      hd: 'example.com',
      sub,
    });
  });
}

function snapshotWith(
  users: string[],
  team: string[] = [],
  age = 60_000,
): DirectorySnapshot {
  return {
    schemaVersion: 1,
    takenAt: new Date(NOW - age).toISOString(),
    users: Object.fromEntries(users.map((user) => [user, true])),
    groups: {
      'team@example.com': { id: 'g1', members: team },
      'admins@example.com': { id: 'g2', members: [] },
    },
  };
}

/** Cookies a browser would keep between the steps of a connection. */
class Jar {
  private readonly values = new Map<string, string>();

  take(response: Response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const index = pair?.indexOf('=') ?? -1;
      if (pair && index > 0) {
        this.values.set(pair.slice(0, index), pair.slice(index + 1));
      }
    }
  }

  header(): string {
    return [...this.values]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }
}

let kv: MemoryKv;
let snapshot: DirectorySnapshot | undefined;
let googlePerson: { sub: string; nonce: string };
let events: Record<string, unknown>[];
/** The database, when a test binds one, and whether insights are on. */
let state: StateContext | undefined;
let insights: boolean;
/** Milliseconds the clock has moved past `NOW`, for a test that times a call. */
let elapsed: number;
/** Whether the documents cannot be read, as a store project's map can be. */
let unreadable: boolean;
/** What a test adds to the Worker's context, such as Drive's parts. */
let extra: Partial<WorkerContext>;

function context(built = agentMap): WorkerContext {
  const map: typeof built = insights
    ? {
        ...built,
        site: { ...built.site, insights: { enabled: true, retentionDays: 90 } },
      }
    : built;
  const fetcher = google(() => googlePerson);
  return {
    map,
    assets: { fetch: async () => new Response('asset') },
    snapshot: async () => snapshot,
    machineKeys: async () => [],
    secrets: {
      googleClientId: CLIENT_ID,
      googleClientSecret: 'client-secret',
      sessionSecret: SECRET,
      previousSessionSecret: undefined,
    },
    fetch: fetcher,
    now: () => NOW + elapsed,
    googleKeys: new GoogleKeys(fetcher, () => NOW),
    log: (event) => events.push(event),
    state,
    agents: {
      oauth: (origin) =>
        agentOAuth({
          env: { OAUTH_KV: kv },
          ctx: {
            waitUntil: () => undefined,
            passThroughOnException: () => undefined,
          },
          origin,
          site: map.site.title,
          log: (event) => events.push(event),
        }),
      documents: () =>
        Promise.resolve(unreadable ? undefined : gitDocuments(map)),
      index,
    },
    ...extra,
  };
}

/** An index standing in for AI Search, swapped by a test that breaks it. */
let index: DocumentIndex;

const call = (request: Request, map = agentMap) =>
  handle(request, context(map));

beforeEach(() => {
  index = new FixedIndex([
    'docs/aaaaaa.md',
    'docs/bbbbbb.md',
    'docs/cccccc.md',
  ]);
  kv = new MemoryKv();
  snapshot = snapshotWith(['user-member']);
  googlePerson = { sub: 'user-member', nonce: '' };
  events = [];
  state = undefined;
  insights = false;
  elapsed = 0;
  unreadable = false;
  extra = {};
});

async function register(
  redirectUri = CALLBACK,
  name: string | null = 'Example Assistant',
): Promise<string> {
  const response = await call(
    new Request(`${ORIGIN}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(name === null ? {} : { client_name: name }),
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

const VERIFIER = 'a-pkce-verifier-that-is-long-enough-for-the-rules-0123456789';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

function authorizeUrl(
  clientId: string,
  redirectUri = CALLBACK,
  scope = 'kb:read offline_access',
): string {
  return `${ORIGIN}/auth/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state: 'client-state',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/mcp`,
  })}`;
}

async function consent(
  jar: Jar,
  clientId: string,
  redirectUri = CALLBACK,
  scope?: string,
) {
  const page = await call(
    new Request(authorizeUrl(clientId, redirectUri, scope), {
      headers: { Cookie: jar.header() },
    }),
  );
  jar.take(page);
  const html = await page.text();
  const handle = /name="handle" value="([^"]+)"/u.exec(html)?.[1] ?? '';
  return { page, html, handle };
}

function answer(jar: Jar, handle: string, decision = 'approve') {
  return call(
    new Request(`${ORIGIN}/auth/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: jar.header(),
      },
      body: new URLSearchParams({ handle, decision }),
    }),
  );
}

/** Follows a redirect within the site, with the browser's cookies. */
async function follow(jar: Jar, response: Response): Promise<Response> {
  const next = await call(
    new Request(new URL(response.headers.get('Location') ?? '/', ORIGIN), {
      headers: { Cookie: jar.header() },
    }),
  );
  jar.take(next);
  return next;
}

/**
 * Connects an assistant for `sub`: consent, then the site's own sign-in with
 * Google, which returns to `/auth/connect`. Returns each step and the tokens.
 */
async function connect(
  sub: string,
  name: string | null = 'Example Assistant',
  scope?: string,
) {
  const clientId = await register(CALLBACK, name);
  const jar = new Jar();
  const { handle, html } = await consent(jar, clientId, CALLBACK, scope);
  const approved = await answer(jar, handle);
  jar.take(approved);
  const toGoogle = await follow(jar, approved);
  const googleUrl = new URL(toGoogle.headers.get('Location') ?? '');
  googlePerson = { sub, nonce: googleUrl.searchParams.get('nonce') ?? '' };
  const back = await call(
    new Request(
      `${ORIGIN}/auth/callback?code=google-code&state=${googleUrl.searchParams.get('state')}`,
      { headers: { Cookie: jar.header() } },
    ),
  );
  jar.take(back);
  const finished = back.status === 302 ? await follow(jar, back) : back;
  const redirect = new URL(finished.headers.get('Location') ?? 'https://x/');
  const token = await call(
    new Request(`${ORIGIN}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: redirect.searchParams.get('code') ?? '',
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: VERIFIER,
        resource: `${ORIGIN}/mcp`,
      }),
    }),
  );
  return {
    clientId,
    jar,
    html,
    approved,
    googleUrl,
    back,
    redirect,
    tokens: (await token.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    },
  };
}

/** Exchanges a refresh token for new tokens. */
async function refresh(clientId: string, refreshToken: string) {
  const response = await call(
    new Request(`${ORIGIN}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      }),
    }),
  );
  return (await response.json()) as { access_token: string; scope: string };
}

let rpc = 0;

async function mcp(token: string, method: string, params: object = {}) {
  const response = await call(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: (rpc += 1), method, params }),
    }),
  );
  const text = await response.text();
  // A 2025-era client is answered over SSE: one `data:` line per message.
  const data = text.startsWith('{')
    ? text
    : text
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length);
  return {
    status: response.status,
    body: (data ? JSON.parse(data) : {}) as {
      result?: {
        tools?: {
          name: string;
          description?: string;
          inputSchema?: {
            properties?: Record<string, { description?: string }>;
          };
          annotations?: { readOnlyHint?: boolean };
        }[];
        structuredContent?: Record<string, unknown>;
        content?: { type: string; text?: string }[];
        contents?: { uri: string; mimeType: string; text: string }[];
        resources?: { uri: string }[];
        isError?: boolean;
      };
      error?: { code: number };
    },
  };
}

const tool = (token: string, name: string, args: object) =>
  mcp(token, 'tools/call', { name, arguments: args });

describe('discovery', () => {
  it('points an anonymous MCP request at the resource metadata', async () => {
    const response = await call(
      new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{}' }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves the resource metadata, at its path and at the root', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const response = await call(new Request(`${ORIGIN}${path}`));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [ORIGIN],
        scopes_supported: ['kb:read'],
      });
    }
  });

  it('lets a browser client read the resource metadata at either path', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const response = await call(
        new Request(`${ORIGIN}${path}`, {
          headers: { Origin: 'https://inspector.example' },
        }),
      );
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
        'https://inspector.example',
      );
    }
  });

  it('serves the authorization server metadata', async () => {
    const response = await call(
      new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
    );
    expect(await response.json()).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/auth/authorize`,
      token_endpoint: `${ORIGIN}/auth/token`,
      registration_endpoint: `${ORIGIN}/auth/register`,
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['kb:read', 'offline_access', 'account:read'],
      authorization_response_iss_parameter_supported: true,
    });
  });

  it('takes only /mcp itself: a page named so is served at /mcp/', async () => {
    const withPage = {
      ...agentMap,
      files: { ...agentMap.files, '/mcp/': 'members' },
    };
    const session = await sessionCookie(SECRET, NOW, 'user-member');
    const response = await call(
      new Request(`${ORIGIN}/mcp/`, {
        headers: { Cookie: session },
      }),
      withPage,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('asset');
  });

  it('leaves every MCP route to the gate when the server is off', async () => {
    const off = { ...agentMap, site: { ...agentMap.site, mcp: false } };
    const response = await call(
      new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{}' }),
      off,
    );
    expect(response.status).toBe(405);
  });
});

describe('connecting an assistant', () => {
  it('asks once, names the assistant, and allows the form to go on', async () => {
    const jar = new Jar();
    const { page, html, handle } = await consent(jar, await register());
    expect(page.status).toBe(200);
    expect(html).toContain('Connect Example Assistant?');
    expect(html).toContain('assistant.example');
    expect(handle).not.toBe('');
    const policy = page.headers.get('Content-Security-Policy') ?? '';
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain(
      "form-action 'self' https://accounts.google.com https://assistant.example",
    );
  });

  it('lets the form lead to an app on this computer, IPv6 included', async () => {
    for (const [redirectUri, target] of [
      ['http://127.0.0.1:3000/callback', 'http://127.0.0.1:3000'],
      // A policy cannot name an IPv6 address; the scheme stands in.
      ['http://[::1]:3000/callback', 'http:'],
    ] as const) {
      const { page, html } = await consent(
        new Jar(),
        await register(redirectUri),
        redirectUri,
      );
      expect(html).toContain('Access goes to an app on this computer');
      expect(page.headers.get('Content-Security-Policy')).toContain(
        `form-action 'self' https://accounts.google.com ${target}`,
      );
    }
  });

  it('signs the person in as the site does, then hands the assistant a code', async () => {
    const { approved, googleUrl, back, redirect, tokens } =
      await connect('user-member');
    const signIn = new URL(approved.headers.get('Location') ?? '', ORIGIN);
    expect(signIn.pathname).toBe('/auth/sign-in');
    expect(signIn.searchParams.get('return')).toMatch(
      /^\/auth\/connect\?state=[\w-]+$/u,
    );
    expect(googleUrl.origin).toBe('https://accounts.google.com');
    expect(googleUrl.searchParams.get('redirect_uri')).toBe(
      `${ORIGIN}/auth/callback`,
    );
    expect(back.status).toBe(302);
    expect(back.headers.get('Location')).toBe(
      signIn.searchParams.get('return'),
    );
    expect(`${redirect.origin}${redirect.pathname}`).toBe(CALLBACK);
    expect(redirect.searchParams.get('state')).toBe('client-state');
    expect(redirect.searchParams.get('iss')).toBe(ORIGIN);
    // Connecting signs the person in to the site as well.
    expect(back.headers.getSetCookie().join(';')).toContain(
      `${SESSION_COOKIE}=`,
    );
    expect(tokens.access_token).toBeTruthy();
    expect(tokens.refresh_token).toBeTruthy();
    expect(tokens.scope).toContain('kb:read');
  });

  it('skips Google for a person whose site session holds', async () => {
    const clientId = await register();
    const jar = new Jar();
    const session = await sessionCookie(SECRET, NOW, 'user-member');
    const { handle } = await consent(jar, clientId);
    const response = await call(
      new Request(`${ORIGIN}/auth/authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: `${jar.header()}; ${session}`,
        },
        body: new URLSearchParams({ handle, decision: 'approve' }),
      }),
    );
    const location = new URL(response.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(CALLBACK);
    expect(location.searchParams.get('code')).toBeTruthy();
  });

  it('tells the assistant when the person cancels', async () => {
    const jar = new Jar();
    const { handle } = await consent(jar, await register());
    const response = await answer(jar, handle, 'deny');
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('state')).toBe('client-state');
  });

  it('answers a request it cannot read with a page, not an exception', async () => {
    const response = await call(
      new Request(`${ORIGIN}/auth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Strict-Transport-Security')).toBeTruthy();
    expect(await response.text()).toContain('could not be completed');
    expect(events).toContainEqual({
      event: 'authorize-failed',
      error: 'TypeError',
    });
  });

  it('refuses an answer posted without the browser that saw the page', async () => {
    const { handle } = await consent(new Jar(), await register());
    const response = await answer(new Jar(), handle);
    expect(response.status).toBe(400);
    expect(response.headers.get('Location')).toBe(null);
  });

  it('refuses a person the directory does not list', async () => {
    snapshot = snapshotWith(['someone-else']);
    const { back } = await connect('user-member');
    expect(back.status).toBe(403);
    expect(await back.text()).toContain('not in the directory');
  });

  it('leaves every Google callback to the site’s sign-in', async () => {
    const tampered = await call(
      new Request(`${ORIGIN}/auth/callback?code=x&state=site-state-123`, {
        headers: { Cookie: '__Host-kb-sign-in-site-state-1=tampered' },
      }),
    );
    expect(await tampered.text()).toContain('Sign-in did not work');
    // A site sign-in whose transaction expired is still the site's.
    const expired = await call(
      new Request(`${ORIGIN}/auth/callback?code=x&state=site-state-123`),
    );
    expect(await expired.text()).toContain('This sign-in expired');
  });

  it('tells the assistant when the person cancels at Google', async () => {
    const clientId = await register();
    const jar = new Jar();
    const { handle } = await consent(jar, clientId);
    const approved = await answer(jar, handle);
    jar.take(approved);
    const toGoogle = await follow(jar, approved);
    const googleUrl = new URL(toGoogle.headers.get('Location') ?? '');
    const back = await call(
      new Request(
        `${ORIGIN}/auth/callback?error=access_denied&state=${googleUrl.searchParams.get('state')}`,
        { headers: { Cookie: jar.header() } },
      ),
    );
    jar.take(back);
    expect(back.headers.get('Location')).toMatch(/^\/auth\/connect\?state=/u);
    const told = await follow(jar, back);
    const location = new URL(told.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(CALLBACK);
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('state')).toBe('client-state');
  });

  it('leaves a site sign-in Google refused on the site', async () => {
    const jar = new Jar();
    const start = await call(
      new Request(`${ORIGIN}/auth/sign-in?return=%2Fhandbook%2F`),
    );
    jar.take(start);
    const state = new URL(start.headers.get('Location') ?? '').searchParams.get(
      'state',
    );
    const back = await call(
      new Request(
        `${ORIGIN}/auth/callback?error=access_denied&state=${state}`,
        {
          headers: { Cookie: jar.header() },
        },
      ),
    );
    expect(back.headers.get('Location')).toBe(null);
    expect(await back.text()).toContain('Google did not sign you in');
  });

  it('finishes a connection only in the browser that started it', async () => {
    const clientId = await register();
    const jar = new Jar();
    const { handle } = await consent(jar, clientId);
    const approved = await answer(jar, handle);
    jar.take(approved);
    const back = new URL(
      approved.headers.get('Location') ?? '',
      ORIGIN,
    ).searchParams.get('return');
    const elsewhere = await call(new Request(`${ORIGIN}${back}`));
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.headers.get('Location')).toBe(null);
    // In that browser, without a site session, the assistant is refused.
    const unsigned = await call(
      new Request(`${ORIGIN}${back}`, { headers: { Cookie: jar.header() } }),
    );
    const location = new URL(unsigned.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(CALLBACK);
    expect(location.searchParams.get('error')).toBe('access_denied');
  });
});

describe('an assistant reading', () => {
  it('identifies only the active reader named by its OAuth grant', async () => {
    const uri = 'ctcdocs://account';
    const scope = 'kb:read offline_access account:read';
    snapshot = snapshotWith(['user-member', 'user-other']);
    const unscoped = await connect('user-member');
    expect(unscoped.html).not.toContain('using your account ID');
    expect(unscoped.tokens.scope).not.toContain('account:read');
    expect(
      (await mcp(unscoped.tokens.access_token, 'resources/read', { uri })).body
        .error,
    ).toBeDefined();
    for (const [subject, other] of [
      ['user-member', 'user-other'],
      ['user-other', 'user-member'],
    ] as const) {
      const { tokens, html } = await connect(subject, undefined, scope);
      expect(html).toContain('using your account ID');
      expect(tokens.scope).toContain('account:read');
      const answer = await mcp(tokens.access_token, 'resources/read', {
        uri,
        subject: other,
      });
      expect(answer.status).toBe(200);
      expect(answer.body.result?.contents).toEqual([
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ subject }),
        },
      ]);
    }
    expect((await mcp('invalid', 'resources/read', { uri })).status).toBe(401);

    // Listed only for a grant with the scope, which a refresh neither adds
    // nor drops.
    const listed = async (token: string) =>
      ((await mcp(token, 'resources/list')).body.result?.resources ?? []).map(
        (resource) => resource.uri,
      );
    const unscopedRefresh = await refresh(
      unscoped.clientId,
      unscoped.tokens.refresh_token,
    );
    expect(unscopedRefresh.scope).not.toContain('account:read');
    expect(await listed(unscoped.tokens.access_token)).toEqual([]);
    expect(await listed(unscopedRefresh.access_token)).toEqual([]);
    const { clientId, tokens } = await connect('user-member', undefined, scope);
    expect(await listed(tokens.access_token)).toEqual([uri]);
    const refreshed = await refresh(clientId, tokens.refresh_token);
    expect(refreshed.scope).toContain('account:read');
    expect(await listed(refreshed.access_token)).toEqual([uri]);

    // A stale snapshot still names the reader; a departed one is refused.
    snapshot = snapshotWith(['user-member'], [], 3 * 60 * 60_000);
    expect(
      (await mcp(tokens.access_token, 'resources/read', { uri })).body.result
        ?.contents?.[0]?.text,
    ).toBe(JSON.stringify({ subject: 'user-member' }));
    snapshot = snapshotWith([]);
    expect(
      (await mcp(tokens.access_token, 'resources/read', { uri })).status,
    ).toBe(403);
  });

  it('lists four read-only tools', async () => {
    const { tokens } = await connect('user-member');
    const listed = await mcp(tokens.access_token, 'tools/list');
    expect(listed.body.result?.tools?.map((entry) => entry.name)).toEqual([
      'search',
      'fetch',
      'browse',
      'recent',
    ]);
    expect(
      listed.body.result?.tools?.every(
        (entry) => entry.annotations?.readOnlyHint === true,
      ),
    ).toBe(true);
  });

  it("tells assistants to search in the documents' language", async () => {
    const { tokens } = await connect('user-member');
    const listed = await mcp(tokens.access_token, 'tools/list');
    const search = listed.body.result?.tools?.find(
      (entry) => entry.name === 'search',
    );
    expect(search?.description).toContain(
      'Documents are written in English: search in English',
    );
    expect(search?.inputSchema?.properties?.query?.description).toBe(
      "What to look for, best in English, the documents' language",
    );
  });

  it('finds and reads only what the person may open, decided per request', async () => {
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;

    const found = await tool(token, 'search', { query: 'plan' });
    expect(found.body.result?.structuredContent).toEqual({
      results: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          url: `${ORIGIN}/d/aaaaaa/`,
          text: 'A passage of Handbook.',
          path: [],
          format: 'doc',
          modified: '2026-10-01',
          characters: 11,
        },
      ],
    });
    expect(
      (await tool(token, 'fetch', { id: 'bbbbbb' })).body.result?.isError,
    ).toBe(true);

    // A folder holding nothing the person may open is not named, and an
    // explicit request for it reads as one that does not exist.
    const top = await tool(token, 'browse', {});
    // The whole tree, which passes the tool's declared output schema.
    // Counted by format, the team's PDF not among them.
    expect(top.body.result?.structuredContent).toEqual({
      folder: [],
      count: 1,
      formats: { doc: 1 },
      links: `${ORIGIN}/d/{id}/`,
      documents: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          modified: '2026-10-01',
          characters: 11,
        },
      ],
      folders: [],
    });
    expect(
      (await tool(token, 'browse', { format: 'pdf' })).body.result
        ?.structuredContent,
    ).toMatchObject({ count: 0, formats: {}, documents: [], folders: [] });
    const team = await tool(token, 'browse', { folder: 'Team' });
    const missing = await tool(token, 'browse', { folder: 'No such folder' });
    expect(team.body.result).toEqual(missing.body.result);
    expect(
      (await tool(token, 'browse', { folder: 'Team', format: 'pdf' })).body
        .result,
    ).toEqual(missing.body.result);
    expect(
      (await tool(token, 'recent', {})).body.result?.structuredContent,
    ).toEqual({
      results: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          url: `${ORIGIN}/d/aaaaaa/`,
          path: [],
          format: 'doc',
          modified: '2026-10-01T00:00Z',
          characters: 11,
        },
      ],
    });
    // A search kept to that folder finds nothing either.
    expect(
      (await tool(token, 'search', { query: 'plan', folder: 'Team' })).body
        .result?.structuredContent,
    ).toMatchObject({ results: [] });

    // Joining the team opens its document to the same connection.
    snapshot = snapshotWith(['user-member'], ['user-member']);
    expect(
      (await tool(token, 'browse', {})).body.result?.structuredContent,
    ).toMatchObject({
      folders: [
        {
          name: 'Team',
          count: 1,
          documents: [{ id: 'bbbbbb', title: 'Team plan' }],
        },
      ],
    });
    // A level asked for leaves the folders in it collapsed, and says so in
    // the answer itself, which some clients give the model alone.
    const level = await tool(token, 'browse', { depth: 1 });
    expect(level.body.result?.structuredContent).toMatchObject({
      folders: [{ name: 'Team', count: 1, collapsed: true }],
      note: expect.stringContaining('1 folder is collapsed'),
    });
    expect(level.body.result?.content).toHaveLength(1);
    expect(
      (await tool(token, 'browse', { folder: ' team ' })).body.result
        ?.structuredContent,
    ).toMatchObject({
      folder: ['Team'],
      documents: [{ id: 'bbbbbb', title: 'Team plan' }],
    });
    // A path as results return it, a list of folder names, reads the same.
    expect(
      (await tool(token, 'browse', { folder: ['Team'] })).body.result
        ?.structuredContent,
    ).toMatchObject({ folder: ['Team'] });
    expect(
      (await tool(token, 'search', { query: 'plan', folder: ['Team'] })).body
        .result?.isError,
    ).not.toBe(true);
    expect(
      (await tool(token, 'recent', { changedSince: '2026-02-30' })).body.result
        ?.isError,
    ).toBe(true);
    const read = await tool(token, 'fetch', { id: 'bbbbbb' });
    expect(read.body.result?.structuredContent).toMatchObject({
      id: 'bbbbbb',
      title: 'Team plan',
      url: `${ORIGIN}/d/bbbbbb/`,
    });
    // The folders, as a list, pass the tool's declared output schema.
    expect(
      (await tool(token, 'fetch', { id: 'aaaaaa' })).body.result
        ?.structuredContent,
    ).toMatchObject({
      metadata: {
        modified: '2026-10-01',
        path: [],
        source: 'https://docs.google.com/document/d/handbook/edit',
        format: 'doc',
        characters: 11,
      },
    });

    // Leaving the directory ends it.
    snapshot = snapshotWith([]);
    expect((await mcp(token, 'tools/list')).status).toBe(403);
  });

  it('shapes a search as asked, within the project’s limit', async () => {
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;
    // Compact, the results pass the tool's declared output schema.
    const compact = await tool(token, 'search', {
      query: 'plan',
      limit: 1,
      compact: true,
    });
    expect(compact.body.result?.structuredContent).toEqual({
      results: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          url: `${ORIGIN}/d/aaaaaa/`,
          path: [],
          format: 'doc',
          modified: '2026-10-01',
          characters: 11,
        },
      ],
    });
    expect(
      (await tool(token, 'search', { query: 'plan', limit: 16 })).body.result
        ?.isError,
    ).toBe(true);
  });

  it('reads only what every member reads while the directory is stale', async () => {
    snapshot = snapshotWith(['user-member'], ['user-member']);
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;
    expect(
      (await tool(token, 'fetch', { id: 'bbbbbb' })).body.result
        ?.structuredContent,
    ).toMatchObject({ id: 'bbbbbb' });

    // Three hours without a refresh: the team's document closes.
    snapshot = snapshotWith(['user-member'], ['user-member'], 3 * 60 * 60_000);
    expect(
      (await tool(token, 'fetch', { id: 'bbbbbb' })).body.result?.isError,
    ).toBe(true);
    expect(
      (await tool(token, 'search', { query: 'plan' })).body.result
        ?.structuredContent,
    ).toEqual({
      results: [
        {
          id: 'aaaaaa',
          title: 'Handbook',
          url: `${ORIGIN}/d/aaaaaa/`,
          text: 'A passage of Handbook.',
          path: [],
          format: 'doc',
          modified: '2026-10-01',
          characters: 11,
        },
      ],
    });

    // No directory at all: nobody is served.
    snapshot = undefined;
    expect((await mcp(token, 'tools/list')).status).toBe(503);
  });

  it('serves nobody while the documents cannot be read', async () => {
    const { tokens } = await connect('user-member');
    unreadable = true;
    const response = await call(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(
      'The documents cannot be read right now. Try again soon.',
    );
  });

  it('keeps reading after a refresh, with a rotated refresh token', async () => {
    const { clientId, tokens } = await connect('user-member');
    const response = await call(
      new Request(`${ORIGIN}/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: clientId,
        }),
      }),
    );
    const refreshed = (await response.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    const read = await tool(refreshed.access_token, 'fetch', { id: 'aaaaaa' });
    expect(read.body.result?.structuredContent).toMatchObject({ id: 'aaaaaa' });
  });

  it('keeps a grant in use past 30 days and ends one idle for 30', async () => {
    const day = 24 * 60 * 60_000;
    const { clientId, tokens } = await connect('user-member');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const exchange = (refreshToken: string) =>
        call(
          new Request(`${ORIGIN}/auth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              refresh_token: refreshToken,
              client_id: clientId,
            }),
          }),
        );
      // Refreshed every 20 days, the grant outlives its first 30.
      let refreshToken = tokens.refresh_token;
      for (let refreshes = 0; refreshes < 3; refreshes += 1) {
        vi.setSystemTime(Date.now() + 20 * day);
        const response = await exchange(refreshToken);
        expect(response.status).toBe(200);
        refreshToken = ((await response.json()) as { refresh_token: string })
          .refresh_token;
      }
      // Thirty-one days without a refresh: the person connects again.
      vi.setSystemTime(Date.now() + 31 * day);
      const idle = await exchange(refreshToken);
      expect(idle.status).toBe(400);
      expect(await idle.json()).toMatchObject({ error: 'invalid_grant' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a token without the read scope', async () => {
    const { clientId, tokens } = await connect('user-member');
    const response = await call(
      new Request(`${ORIGIN}/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: clientId,
          scope: 'offline_access',
        }),
      }),
    );
    const narrowed = (await response.json()) as { access_token: string };
    const listed = await call(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${narrowed.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    expect(listed.status).toBe(403);
    expect(listed.headers.get('WWW-Authenticate')).toContain(
      'error="insufficient_scope"',
    );
  });

  it('reads no more than 4 MiB of a request', async () => {
    const { tokens } = await connect('user-member');
    const response = await call(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'search',
            arguments: { query: 'x'.repeat(4 * 1024 * 1024) },
          },
        }),
      }),
    );
    expect(response.status).toBe(413);
  });

  it('accepts no other bearer: not a machine key, not a made-up token', async () => {
    for (const token of ['kbk_not-for-mcp', 'made-up']) {
      expect((await mcp(token, 'tools/list')).status).toBe(401);
    }
  });

  it('says what to do when nothing matches, inside the answer', async () => {
    const { tokens } = await connect('user-member');
    index = new FixedIndex([]);
    const found = await tool(tokens.access_token, 'search', { query: 'x' });
    expect(found.body.result?.isError).not.toBe(true);
    // The note is in the answer, as text and as structured content alike.
    const answer = found.body.result?.structuredContent;
    expect(answer).toEqual({
      results: [],
      note: expect.stringContaining('No document this person may open matches'),
    });
    const [json, ...rest] = found.body.result?.content ?? [];
    expect(JSON.parse(json?.text ?? '')).toEqual(answer);
    expect(rest).toEqual([]);
  });

  it('answers a failing index plainly, and logs it by name', async () => {
    const { tokens } = await connect('user-member');
    index = {
      search: () =>
        Promise.reject(new RangeError('instance example-search: filter')),
      sync: () => Promise.resolve(),
    };
    const found = await tool(tokens.access_token, 'search', { query: 'x' });
    expect(found.body.result?.isError).toBe(true);
    expect(JSON.stringify(found.body)).not.toContain('example-search');
    expect(events).toContainEqual({
      event: 'tool-failed',
      tool: 'search',
      error: 'RangeError',
    });
  });

  it('logs tool calls without the query, the person or the document', async () => {
    const { tokens } = await connect('user-member');
    await tool(tokens.access_token, 'search', { query: 'secret plans' });
    const logged = JSON.stringify(events);
    expect(logged).toContain('"tool":"search"');
    expect(logged).not.toContain('secret plans');
    expect(logged).not.toContain('user-member');
    expect(logged).not.toContain('Handbook');
  });
});

describe('recording what assistants ask', () => {
  /**
   * Binds `database` and, unless told otherwise, turns insights on; returns
   * the writes to wait for.
   */
  function recordInto(
    database: StateDatabase,
    { on = true, limit = new RecordLimit() } = {},
  ): Promise<void>[] {
    const writes: Promise<void>[] = [];
    state = {
      database,
      schedule: (write) => writes.push(write),
      limits: { calls: limit, searches: new RecordLimit() },
    };
    insights = on;
    return writes;
  }

  it('records each answered call by the classes read, never the person', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database);
    // The team's document scores best, but this reader may not read it.
    index = new FixedIndex([
      chunkOf('docs/bbbbbb.md', { score: 0.93 }),
      chunkOf('docs/aaaaaa.md', { score: 0.42 }),
    ]);
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;

    await tool(token, 'search', { query: 'secret plans' });
    await tool(token, 'fetch', { id: 'aaaaaa' });
    await tool(token, 'fetch', { id: 'zzzzzz' });
    await tool(token, 'browse', {});
    await tool(token, 'recent', {});
    await Promise.all(writes);

    const rows = rowsOf(database, 'mcp_calls');
    expect(
      rows.map((row) => {
        const kept: Record<string, unknown> = { ...row };
        delete kept.id;
        delete kept.at;
        delete kept.characters;
        return { ...kept, answered: (row.characters as number) > 0 };
      }),
    ).toEqual([
      {
        tool: 'search',
        query: 'secret plans',
        narrowed: 0,
        classes: '["members"]',
        client: 'Example Assistant',
        results: 1,
        top_score: 0.42,
        documents: '["aaaaaa"]',
        fetched: null,
        latency_ms: 0,
        stale: 0,
        answered: true,
      },
      {
        tool: 'fetch',
        query: null,
        narrowed: 0,
        classes: '["members"]',
        client: 'Example Assistant',
        results: 1,
        top_score: null,
        documents: '["aaaaaa"]',
        fetched: 'aaaaaa',
        latency_ms: 0,
        stale: 0,
        answered: true,
      },
      {
        tool: 'fetch',
        query: null,
        narrowed: 0,
        classes: '["members"]',
        client: 'Example Assistant',
        results: 0,
        top_score: null,
        documents: '[]',
        fetched: null,
        latency_ms: 0,
        stale: 0,
        answered: false,
      },
      {
        tool: 'browse',
        query: null,
        narrowed: 0,
        classes: '["members"]',
        client: 'Example Assistant',
        results: 1,
        top_score: null,
        documents: '["aaaaaa"]',
        fetched: null,
        latency_ms: 0,
        stale: 0,
        answered: true,
      },
      {
        tool: 'recent',
        query: null,
        narrowed: 0,
        classes: '["members"]',
        client: 'Example Assistant',
        results: 1,
        top_score: null,
        documents: '["aaaaaa"]',
        fetched: null,
        latency_ms: 0,
        stale: 0,
        answered: true,
      },
    ]);
    expect(rows.every((row) => row.at === new Date(NOW).toISOString())).toBe(
      true,
    );
    const recorded = JSON.stringify(rows);
    for (const identity of [
      'user-member',
      '@example.com',
      'team@example.com',
      'zzzzzz',
      'Handbook',
      'bbbbbb',
    ]) {
      expect(recorded).not.toContain(identity);
    }
  });

  it('takes the classes from the access decision of each request', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database);
    snapshot = snapshotWith(['user-member'], ['user-member']);
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;

    await tool(token, 'search', { query: 'plan' });
    // Out of the team: the next call reads, and is named, as a member.
    snapshot = snapshotWith(['user-member']);
    await tool(token, 'search', { query: 'plan' });
    // Back in the team, but the directory is three hours old.
    snapshot = snapshotWith(['user-member'], ['user-member'], 3 * 60 * 60_000);
    await tool(token, 'search', { query: 'plan' });
    await Promise.all(writes);

    expect(
      rowsOf(database, 'mcp_calls').map(({ classes, documents, stale }) => ({
        classes,
        documents,
        stale,
      })),
    ).toEqual([
      {
        classes: '["members","team0001"]',
        documents: '["aaaaaa","bbbbbb"]',
        stale: 0,
      },
      { classes: '["members"]', documents: '["aaaaaa"]', stale: 0 },
      { classes: '["members"]', documents: '["aaaaaa"]', stale: 1 },
    ]);
  });

  it('answers the same whether the write succeeds, fails or never ends', async () => {
    const { tokens } = await connect('user-member');
    const token = tokens.access_token;
    const ask = async () => {
      const answer = await tool(token, 'search', { query: 'plan' });
      return { status: answer.status, result: answer.body.result };
    };
    const expected = await ask();
    expect(expected.result?.structuredContent).toMatchObject({
      results: [{ id: 'aaaaaa' }],
    });

    const working = new MemoryDatabase();
    const writes = recordInto(working);
    expect(await ask()).toEqual(expected);
    await Promise.all(writes);
    expect(rowsOf(working, 'mcp_calls')).toHaveLength(1);

    const failing: StateDatabase = {
      prepare: () => {
        throw new Error('D1_ERROR: no such table: mcp_calls');
      },
      batch: () => Promise.reject(new Error('unused')),
    };
    const failed = recordInto(failing);
    expect(await ask()).toEqual(expected);
    await Promise.all(failed);
    expect(events).toContainEqual({
      event: 'state-write-failed',
      table: 'mcp_calls',
      error: 'D1_ERROR: no such table: mcp_calls',
    });

    // A write that never ends neither holds the answer nor changes it.
    const hanging: StateDatabase = {
      prepare: () => ({
        bind() {
          return this;
        },
        run: () => new Promise(() => undefined),
        all: () => new Promise(() => undefined),
      }),
      batch: () => new Promise(() => undefined),
    };
    const pending = recordInto(hanging);
    expect(await ask()).toEqual(expected);
    expect(pending).toHaveLength(1);
  });

  it('labels a client by its name, and one that gave none by nothing', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database);
    for (const name of ['Claude <Desktop>', null, '😀']) {
      const { tokens } = await connect('user-member', name);
      await tool(tokens.access_token, 'recent', {});
    }
    await Promise.all(writes);
    expect(rowsOf(database, 'mcp_calls').map((row) => row.client)).toEqual([
      'Claude Desktop',
      null,
      null,
    ]);
  });

  it('times a call from its start to its answer', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database);
    const { tokens } = await connect('user-member');
    const fixed = index;
    index = {
      search: async (...args) => {
        elapsed += 250;
        return fixed.search(...args);
      },
      sync: () => fixed.sync(),
    };
    await tool(tokens.access_token, 'search', { query: 'plan' });
    await Promise.all(writes);
    expect(
      rowsOf(database, 'mcp_calls').map((row) => [row.at, row.latency_ms]),
    ).toEqual([[new Date(NOW).toISOString(), 250]]);
  });

  it('names an admin by the admins class, and says what a call narrowed', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database);
    snapshot = {
      ...snapshotWith(['user-admin']),
      groups: {
        ...snapshotWith(['user-admin']).groups,
        'admins@example.com': { id: 'g2', members: ['user-admin'] },
      },
    };
    const { tokens } = await connect('user-admin');
    const token = tokens.access_token;
    await tool(token, 'search', { query: 'plan' });
    await tool(token, 'search', { query: 'plan', folder: 'Team' });
    await tool(token, 'recent', { format: 'pdf' });
    await tool(token, 'browse', { folder: 'Team' });
    // A blank folder is the top level: it keeps to nothing.
    await tool(token, 'browse', { folder: ' / ' });
    await tool(token, 'recent', { changedSince: '2026-01-01' });
    await Promise.all(writes);
    expect(
      rowsOf(database, 'mcp_calls').map(({ tool: name, classes, narrowed }) => [
        name,
        classes,
        narrowed,
      ]),
    ).toEqual([
      ['search', '["admins"]', 0],
      ['search', '["admins"]', 1],
      ['recent', '["admins"]', 1],
      ['browse', '["admins"]', 1],
      ['browse', '["admins"]', 0],
      ['recent', '["admins"]', 1],
    ]);
  });

  it('records no more than the limit a minute for one person, answering all', async () => {
    const database = new MemoryDatabase();
    const writes = recordInto(database, { limit: new RecordLimit(2) });
    const { tokens } = await connect('user-member');
    const answers = [];
    for (let index = 0; index < 4; index += 1) {
      answers.push(
        (await tool(tokens.access_token, 'search', { query: 'plan' })).body
          .result,
      );
    }
    await Promise.all(writes);
    expect(rowsOf(database, 'mcp_calls')).toHaveLength(2);
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(
      1,
    );
    // Logged once, without the person.
    expect(
      events.filter((event) => event.event === 'state-record-limited'),
    ).toEqual([{ event: 'state-record-limited', table: 'mcp_calls' }]);

    // A minute on, the person is recorded again.
    elapsed += 60_000;
    await tool(tokens.access_token, 'search', { query: 'plan' });
    await Promise.all(writes);
    expect(rowsOf(database, 'mcp_calls')).toHaveLength(3);
  });

  it('records nothing while insights are off, the database bound or not', async () => {
    const { tokens } = await connect('user-member');
    const answer = await tool(tokens.access_token, 'search', { query: 'x' });
    expect(answer.status).toBe(200);

    const database = new MemoryDatabase();
    const writes = recordInto(database, { on: false });
    await tool(tokens.access_token, 'search', { query: 'x' });
    await Promise.all(writes);
    expect(writes).toEqual([]);
    expect(rowsOf(database, 'mcp_calls')).toEqual([]);
    expect(JSON.stringify(events)).not.toContain('state-');
  });
});

describe('an assistant reading when Drive decides who reads (ADR-059)', () => {
  // The team's plan is decided by Drive; the handbook stays open to members.
  const driveMap = {
    ...agentMap,
    site: { ...agentMap.site, driveAccess: true as const },
    fromDrive: true as const,
    classes: {
      ...agentMap.classes,
      plan0001: { id: 'plan0001', readers: ['drive:bbbbbb'] },
    },
    files: { ...agentMap.files, '/team/plan/index.md': 'plan0001' },
  };

  /** Drive as the person meets it: whether it opens the plan to them. */
  /** Calls the Worker made to Drive's batch endpoint. */
  let driveCalls = 0;

  function withDrive(open: boolean | 'down', token = true) {
    // A new answer from Drive: no set kept anywhere from the last one.
    forgetDriveSets();
    for (const key of [...kv.values.keys()]) {
      if (key.startsWith('drive-set:')) {
        kv.values.delete(key);
      }
    }
    const namespace = tokenNamespace(kv as unknown as KeyValueNamespace);
    const base = google(() => googlePerson);
    extra = {
      driveTokens: namespace,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (
          url === 'https://oauth2.googleapis.com/token' &&
          String(init?.body).includes('grant_type=refresh_token')
        ) {
          // Each person's access token names whose refresh token bought it.
          const refresh = new URLSearchParams(String(init?.body)).get(
            'refresh_token',
          );
          return Response.json({
            access_token: `access-for-${refresh}`,
            expires_in: 3600,
          });
        }
        if (url === 'https://www.googleapis.com/batch/drive/v3') {
          driveCalls += 1;
          if (open === 'down') {
            return new Response('down', { status: 503 });
          }
          // Drive opens the plan to user-member alone.
          const asMember = new Headers(init?.headers)
            .get('Authorization')
            ?.endsWith('drive-refresh-user-member');
          return oneFileBatch(open && asMember ? '200 OK' : '404 Not Found');
        }
        return base(input, init);
      }) as typeof fetch,
      store: {
        serve: async () => new Response('store', { status: 404 }),
        agentDocuments: async () => undefined,
        driveFiles: async () => new Map([['bbbbbb', 'google-plan']]),
        driveDocumentAt: async () => undefined,
      },
    };
    return token && namespace
      ? driveTokenStore(namespace, SECRET).then(async (tokens) => {
          for (const sub of ['user-member', 'user-other']) {
            await tokens.put(sub, `drive-refresh-${sub}`);
          }
        })
      : Promise.resolve();
  }

  /** The plan, as the assistant's `fetch` gets it: status and body. */
  async function fetched(token: string) {
    const response = await call(
      new Request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: (rpc += 1),
          method: 'tools/call',
          params: { name: 'fetch', arguments: { id: 'bbbbbb' } },
        }),
      }),
      driveMap,
    );
    return { status: response.status, text: await response.text() };
  }

  it('reads what Drive opens to its person, and nothing Drive does not', async () => {
    await withDrive(true);
    const { tokens } = await connect('user-member');
    expect((await fetched(tokens.access_token)).text).toContain('Team plan');

    await withDrive(false);
    const closed = await fetched(tokens.access_token);
    expect(closed.text).not.toContain('Team plan');
    expect(closed.text).toContain('isError');
  });

  it('is recorded as read by what Drive opens, never by the documents', async () => {
    const database = new MemoryDatabase();
    const writes: Promise<void>[] = [];
    state = {
      database,
      schedule: (write) => writes.push(write),
      limits: { calls: new RecordLimit(), searches: new RecordLimit() },
    };
    insights = true;
    await withDrive(true);
    const { tokens } = await connect('user-member');
    await fetched(tokens.access_token);
    await Promise.all(writes);
    // The schema refuses a record that names no class, and drops the write.
    expect(
      rowsOf(database, 'mcp_calls').map((row) => [row.tool, row.classes]),
    ).toEqual([['fetch', '["drive"]']]);
    expect(JSON.stringify(events)).not.toContain('state-write-failed');
  });

  it('reads with its own person’s token and set, never another’s', async () => {
    snapshot = snapshotWith(['user-member', 'user-other']);
    // Both have allowed Drive; Drive opens the plan to user-member alone.
    await withDrive(true);
    const member = await connect('user-member');
    const other = await connect('user-other');
    expect((await fetched(member.tokens.access_token)).text).toContain(
      'Team plan',
    );
    const refused = await fetched(other.tokens.access_token);
    expect(refused.status).toBe(200);
    expect(refused.text).not.toContain('Team plan');
    expect((await fetched(member.tokens.access_token)).text).toContain(
      'Team plan',
    );
  });

  it('asks Drive nothing while the directory is stale, and reads no Drive document', async () => {
    await withDrive(true);
    const { tokens } = await connect('user-member');
    snapshot = snapshotWith(['user-member'], [], 3 * 60 * 60_000);
    driveCalls = 0;
    const answer = await fetched(tokens.access_token);
    expect(answer.text).not.toContain('Team plan');
    expect(driveCalls).toBe(0);
  });

  it('refuses an assistant whose person has not allowed Drive, and fails closed when Drive is down', async () => {
    await withDrive(true, false);
    const { tokens } = await connect('user-member');
    expect((await fetched(tokens.access_token)).status).toBe(403);
    await withDrive('down');
    expect((await fetched(tokens.access_token)).status).toBe(503);
  });
});
