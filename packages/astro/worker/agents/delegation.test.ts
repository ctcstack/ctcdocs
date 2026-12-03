import { timingSafeEqual } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { handle, type WorkerContext } from '../handler.js';
import { GoogleKeys } from '../oidc.js';
import { base64url, randomToken } from '../seal.js';
import type { DirectorySnapshot } from '../snapshot.js';
import { DELEGATED_MCP_PATH } from './delegation.js';
import {
  agentMap,
  FixedIndex,
  ORIGIN,
  publishedStore,
} from './test-support.js';

const staging = 'https://docs-stage.example.com';
const endpoint = staging + DELEGATED_MCP_PATH;
const stagingMap = {
  ...agentMap,
  site: {
    ...agentMap.site,
    environments: {
      ...agentMap.site.environments,
      staging: {
        origin: staging,
        hostname: new URL(staging).hostname,
        visibility: 'private' as const,
      },
    },
  },
};
const actor = crypto.randomUUID();
const administrator = crypto.randomUUID();
const serviceToken = 'kbd_' + randomToken();
const encoder = new TextEncoder();
const ecdsa = { name: 'ECDSA', hash: 'SHA-256' };
const keyAlgorithm = { name: 'ECDSA', namedCurve: 'P-256' };
const now = Date.now();
const issued = Math.floor(now / 1000);

let key: CryptoKey;
let foreignKey: CryptoKey;
let publishedConfig: string;
let config: string | undefined;
let actors: Record<string, string>;
let snapshot: DirectorySnapshot | undefined;
let clock: number;
const oauth = vi.fn(() => {
  throw new Error('Delegated requests must not enter the OAuth handler');
});
const snapshotRead = vi.fn(async () => snapshot);
const actorRead = vi.fn(async () => actors);
const logged = vi.fn();

beforeAll(async () => {
  const keys = await crypto.subtle.generateKey(keyAlgorithm, true, [
    'sign',
    'verify',
  ]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey(
    'jwk',
    keys.publicKey,
  );
  key = keys.privateKey;
  foreignKey = (
    await crypto.subtle.generateKey(keyAlgorithm, false, ['sign', 'verify'])
  ).privateKey;
  publishedConfig = JSON.stringify({
    audience: endpoint,
    issuer: 'example-platform',
    serviceTokenHash: base64url(
      await crypto.subtle.digest('SHA-256', encoder.encode(serviceToken)),
    ),
    keys: { active: { kty, crv, x, y } },
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  config = publishedConfig;
  clock = now;
  actors = { [actor]: 'reader', [administrator]: 'manager' };
  snapshot = activeSnapshot();
});

function activeSnapshot(): DirectorySnapshot {
  return {
    schemaVersion: 1,
    takenAt: new Date(clock - 60_000).toISOString(),
    users: { reader: true, manager: true },
    groups: {
      'admins@example.com': { id: 'admins', members: ['manager'] },
      'team@example.com': { id: 'team', members: ['manager'] },
    },
  };
}

function context(map = stagingMap): WorkerContext {
  return {
    map,
    assets: { fetch: async () => new Response(null, { status: 404 }) },
    snapshot: snapshotRead,
    machineKeys: async () => [],
    secrets: {
      googleClientId: undefined,
      googleClientSecret: undefined,
      sessionSecret: undefined,
      previousSessionSecret: undefined,
    },
    fetch,
    now: () => clock,
    googleKeys: new GoogleKeys(fetch, () => clock),
    log: logged,
    agents: {
      oauth,
      store: publishedStore(),
      index: new FixedIndex([]),
      delegation: config
        ? { config, actors: actorRead, sameDigest: timingSafeEqual }
        : undefined,
    },
  };
}

function rpc(method: string, params: object = {}) {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
}

function document(id: string) {
  return rpc('tools/call', { name: 'fetch', arguments: { id } });
}

async function signedRequest({
  body = document('aaaaaa'),
  claims = {},
  signer = key,
  kid = 'active',
  url = endpoint,
}: {
  body?: string;
  claims?: object;
  signer?: CryptoKey;
  kid?: string;
  url?: string;
} = {}) {
  const signedBody = base64url(
    await crypto.subtle.digest('SHA-256', encoder.encode(body)),
  );
  const assertion = {
    iss: 'example-platform',
    sub: actor,
    aud: url,
    iat: issued,
    exp: issued + 30,
    jti: crypto.randomUUID(),
    method: 'POST',
    digest: signedBody,
    ...claims,
  };
  const encode = (value: object) =>
    base64url(encoder.encode(JSON.stringify(value)));
  const input = encode({ alg: 'ES256', kid }) + '.' + encode(assertion);
  const signature = await crypto.subtle.sign(
    ecdsa,
    signer,
    encoder.encode(input),
  );
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + serviceToken,
      'X-User-Context': input + '.' + base64url(signature),
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body,
  });
}

async function answer(request: Request) {
  const response = await handle(request, context());
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  const body = await response.text();
  const data = body.startsWith('{')
    ? body
    : body
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6);
  return JSON.parse(data ?? '{}').result;
}

describe('delegated MCP', () => {
  it('initializes and advertises only the existing document reader', async () => {
    const initialized = await answer(
      await signedRequest({
        body: rpc('initialize', {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'fixture', version: '1' },
        }),
      }),
    );
    expect(initialized.serverInfo.name).toBe(agentMap.site.title);
    const listed = await answer(
      await signedRequest({ body: rpc('tools/list') }),
    );
    expect(listed.tools.map(({ name }: { name: string }) => name)).toEqual([
      'fetch',
    ]);
    const get = await handle(new Request(endpoint), context());
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
    expect(oauth).not.toHaveBeenCalled();
  });

  it('applies the same document ACL to each reader', async () => {
    for (const sub of [actor, administrator]) {
      const overview = await answer(await signedRequest({ claims: { sub } }));
      expect(overview.structuredContent.id).toBe('aaaaaa');
    }
    const body = document('bbbbbb');
    const denied = await answer(await signedRequest({ body }));
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).not.toContain('Team plan');
    const allowed = await answer(
      await signedRequest({ body, claims: { sub: administrator } }),
    );
    expect(allowed.structuredContent.id).toBe('bbbbbb');
  });

  it('never gives a delegated read administrator rights', async () => {
    const refused = await answer(
      await signedRequest({
        body: document('cccccc'),
        claims: { sub: administrator },
      }),
    );
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).not.toContain('Unruled notes');
    expect(JSON.stringify(refused)).not.toContain('search');
  });

  it('accepts a service clock a few seconds ahead', async () => {
    const ahead = await signedRequest({
      claims: { iat: issued + 5, exp: issued + 30 },
    });
    expect((await answer(ahead)).structuredContent.id).toBe('aaaaaa');
  });

  it.each([
    ['issuer', { iss: 'other-platform' }],
    ['audience', { aud: ORIGIN + '/mcp' }],
    ['expiry', { iat: issued - 30, exp: issued }],
    ['lifetime', { exp: issued + 31 }],
    ['issue time', { iat: issued + 6 }],
    ['method', { method: 'GET' }],
    ['role claims', { role: 'admin' }],
  ])(
    'refuses the wrong %s before touching source state',
    async (_label, claims) => {
      expect(
        (await handle(await signedRequest({ claims }), context())).status,
      ).toBe(401);
      expect(actorRead).not.toHaveBeenCalled();
      expect(snapshotRead).not.toHaveBeenCalled();
    },
  );

  it('requires both credentials and binds them to the submitted bytes', async () => {
    const original = await signedRequest();
    const wrongBody = new Request(endpoint, {
      method: 'POST',
      headers: original.headers,
      body: document('cccccc'),
    });
    const missingService = original.clone();
    missingService.headers.delete('Authorization');
    const missingActor = original.clone();
    missingActor.headers.delete('X-User-Context');
    const wrongService = original.clone();
    wrongService.headers.set('Authorization', 'Bearer kbd_' + randomToken());
    for (const request of [
      wrongBody,
      missingService,
      missingActor,
      wrongService,
      await signedRequest({ signer: foreignKey }),
      await signedRequest({ kid: 'retired' }),
    ]) {
      expect((await handle(request, context())).status).toBe(401);
    }
    expect(actorRead).not.toHaveBeenCalled();
  });

  it('checks mapping and group removals again even with the same assertion', async () => {
    const body = document('bbbbbb');
    const read = await signedRequest({ body, claims: { sub: administrator } });
    expect((await answer(read.clone())).structuredContent.id).toBe('bbbbbb');
    snapshot = { ...activeSnapshot(), groups: {} };
    expect((await answer(read.clone())).isError).toBe(true);
    actors = { [actor]: 'reader' };
    expect((await handle(read, context())).status).toBe(403);
  });

  it('denies inactive people and missing or stale directory state', async () => {
    snapshot = { ...activeSnapshot(), users: {} };
    expect((await handle(await signedRequest(), context())).status).toBe(403);
    snapshot = {
      ...activeSnapshot(),
      takenAt: new Date(now - 3 * 3600_000).toISOString(),
    };
    expect((await handle(await signedRequest(), context())).status).toBe(503);
    snapshot = undefined;
    expect((await handle(await signedRequest(), context())).status).toBe(503);
  });

  it('keeps the production endpoint disabled even if given a production audience', async () => {
    const production = ORIGIN + DELEGATED_MCP_PATH;
    config = publishedConfig.replace(endpoint, production);
    const response = await handle(
      await signedRequest({ url: production }),
      context(),
    );
    expect(response.status).toBe(405);
    expect(actorRead).not.toHaveBeenCalled();
  });

  it('denies oversized bodies, browser origins and a disabled endpoint', async () => {
    const large = await signedRequest({ body: 'x'.repeat(16 * 1024 + 1) });
    expect((await handle(large, context())).status).toBe(413);
    const crossOrigin = await signedRequest();
    crossOrigin.headers.set('Origin', 'https://other.example');
    expect((await handle(crossOrigin, context())).status).toBe(403);
    config = undefined;
    expect((await handle(await signedRequest(), context())).status).toBe(405);
    expect(actorRead).not.toHaveBeenCalled();
  });

  it('logs a refusal by its status alone', async () => {
    const forged = await signedRequest({ signer: foreignKey });
    expect((await handle(forged, context())).status).toBe(401);
    actors = {};
    expect((await handle(await signedRequest(), context())).status).toBe(403);
    expect(logged).toHaveBeenCalledWith({
      event: 'refused',
      reader: 'delegated',
      status: 401,
    });
    expect(logged).toHaveBeenCalledWith({
      event: 'refused',
      reader: 'delegated',
      status: 403,
    });
    for (const [entry] of logged.mock.calls) {
      expect(Object.keys(entry).sort()).toEqual(['event', 'reader', 'status']);
    }
  });
});
