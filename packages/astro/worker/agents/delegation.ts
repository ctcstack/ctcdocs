import { z } from 'zod';

import { base64url, fromBase64url } from '../seal.js';

export const DELEGATED_MCP_PATH = '/mcp/delegated';
export const DELEGATED_ACTORS_KEY = 'delegated-mcp-actors';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_CONTEXT_LENGTH = 2048;
const MAX_AGE_SECONDS = 30;
/** How far ahead of the Worker's clock the service's clock may run. */
const CLOCK_SKEW_SECONDS = 5;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const keyAlgorithm = { name: 'ECDSA', namedCurve: 'P-256' };
const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
const keyId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u);
const encodedDigest = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const publicKey = z.strictObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: encodedDigest,
  y: encodedDigest,
});

const configSchema = z.strictObject({
  audience: z.string().max(512),
  issuer: z.string().min(1).max(128),
  serviceTokenHash: encodedDigest,
  keys: z.record(keyId, publicKey),
});

const actorMapSchema = z.record(
  z.uuid(),
  z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u),
);

const headerSchema = z.strictObject({
  alg: z.literal('ES256'),
  kid: keyId,
  typ: z.literal('JWT').optional(),
});

const claimsSchema = z.strictObject({
  iss: z.string(),
  sub: z.uuid(),
  aud: z.string(),
  iat: z.int(),
  exp: z.int(),
  jti: z.uuid(),
  method: z.literal('POST'),
  digest: encodedDigest,
});

export interface Delegation {
  readonly config: string;
  readonly actors: () => Promise<unknown>;
  /** A host-provided constant-time comparison of two 32-byte hashes. */
  readonly sameDigest: (left: Uint8Array, right: Uint8Array) => boolean;
}

function readConfig(value: string) {
  try {
    const parsed = configSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Invalid operator configuration keeps the route unavailable.
    return undefined;
  }
}

function denied(status: number): Response {
  return new Response(null, { status });
}

async function verifiedClaims(
  token: string,
  config: z.infer<typeof configSchema>,
  now: number,
) {
  if (
    token.length > MAX_CONTEXT_LENGTH ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/u.test(token)
  ) {
    return undefined;
  }
  const [header, payload, signature] = token.split('.');
  if (!header || !payload || !signature) {
    return undefined;
  }
  try {
    const metadata = headerSchema.parse(
      JSON.parse(decoder.decode(fromBase64url(header))),
    );
    const claims = claimsSchema.parse(
      JSON.parse(decoder.decode(fromBase64url(payload))),
    );
    const issued = Math.floor(now / 1000);
    if (
      claims.iss !== config.issuer ||
      claims.aud !== config.audience ||
      claims.iat > issued + CLOCK_SKEW_SECONDS ||
      claims.exp <= issued ||
      claims.exp - claims.iat > MAX_AGE_SECONDS
    ) {
      return undefined;
    }
    const jwk = Object.hasOwn(config.keys, metadata.kid)
      ? config.keys[metadata.kid]
      : undefined;
    if (!jwk) {
      return undefined;
    }
    const key = await crypto.subtle.importKey('jwk', jwk, keyAlgorithm, false, [
      'verify',
    ]);
    return (await crypto.subtle.verify(
      signatureAlgorithm,
      key,
      fromBase64url(signature),
      encoder.encode(`${header}.${payload}`),
    ))
      ? claims
      : undefined;
  } catch {
    // Malformed tokens and unverifiable keys are credentials the route rejects.
    return undefined;
  }
}

async function readBody(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | Response> {
  const reader = request.body?.getReader();
  if (!reader) {
    return denied(400);
  }
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) {
        return buffer.subarray(0, length);
      }
      if (part.value.length > buffer.length - length) {
        await reader.cancel();
        return denied(413);
      }
      buffer.set(part.value, length);
      length += part.value.length;
    }
  } catch {
    // An interrupted body cannot be authenticated.
    return denied(400);
  } finally {
    reader.releaseLock();
  }
}

async function mappedActor(
  delegation: Delegation,
  actor: string,
): Promise<string | Response> {
  try {
    const value = await delegation.actors();
    if (value == null) {
      return denied(403);
    }
    const mapping = actorMapSchema.safeParse(value);
    if (!mapping.success) {
      return denied(503);
    }
    const sub = mapping.data[actor];
    return sub ?? denied(403);
  } catch {
    // A failed state read grants no actor identity.
    return denied(503);
  }
}

/** Authenticates the exact bytes that will reach the stateless MCP server. */
export async function authorizeDelegation(
  request: Request,
  {
    origin,
    delegation,
    now,
  }: {
    readonly origin: string;
    readonly delegation: Delegation;
    readonly now: () => number;
  },
): Promise<{ request: Request; sub: string; expiresAt: number } | Response> {
  const config = readConfig(delegation.config);
  if (
    !config ||
    config.audience !== `${origin}${DELEGATED_MCP_PATH}` ||
    request.url !== config.audience
  ) {
    return denied(404);
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  const browserOrigin = request.headers.get('Origin');
  if (browserOrigin !== null && browserOrigin !== origin) {
    return denied(403);
  }
  const credential = request.headers.get('Authorization') ?? '';
  const token = request.headers.get('X-User-Context') ?? '';
  if (!/^Bearer kbd_[A-Za-z0-9_-]{43}$/u.test(credential) || !token) {
    return denied(401);
  }
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(credential.slice(7))),
  );
  if (!delegation.sameDigest(digest, fromBase64url(config.serviceTokenHash))) {
    return denied(401);
  }
  const claims = await verifiedClaims(token, config, now());
  if (!claims) {
    return denied(401);
  }
  const body = await readBody(request);
  if (body instanceof Response) {
    return body;
  }
  const hash = base64url(await crypto.subtle.digest('SHA-256', body));
  const expiresAt = claims.exp * 1000;
  if (hash !== claims.digest || expiresAt <= now()) {
    return denied(401);
  }
  const sub = await mappedActor(delegation, claims.sub);
  if (sub instanceof Response) {
    return sub;
  }
  const headers = new Headers();
  for (const name of [
    'Accept',
    'Content-Type',
    'MCP-Protocol-Version',
    'Origin',
  ]) {
    const value = request.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return {
    request: new Request(request.url, { method: 'POST', headers, body }),
    sub,
    expiresAt,
  };
}
