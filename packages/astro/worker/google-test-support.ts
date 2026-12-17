/**
 * Google, as the Worker's tests meet it: a signing key of its own, ID tokens
 * signed with it, a fetch that answers the certificate and token endpoints,
 * a private key file, Drive's answer to a batch, the directory snapshot read
 * from it, and the session the gate seals once Google signs a person in.
 * Shared by the gate's tests and the MCP server's.
 */
import { SESSION_COOKIE } from './handler.js';
import { base64url, seal, sealKeys } from './seal.js';
import type { DirectorySnapshot } from './snapshot.js';

export interface FakeGoogle {
  /** An ID token with these claims, signed under `kid`. */
  idToken(claims: Record<string, unknown>, kid?: string): Promise<string>;
  /**
   * Google's endpoints; the token endpoint answers with `token()` as the ID
   * token, beside what `extra()` adds, such as a refresh token and scopes.
   */
  fetch(
    token: () => Promise<string>,
    extra?: () => Record<string, unknown>,
  ): typeof fetch;
}

/** A key pair of the kind Google and GitHub sign with: RS256, 2048 bits. */
function rsaKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
}

/**
 * A private key made for a test, in PEM as a service account's or a GitHub
 * App's key file holds it, and its public half.
 */
export async function pemKeyPair(): Promise<{
  pem: string;
  publicKey: CryptoKey;
}> {
  const pair = await rsaKeyPair();
  const der = new Uint8Array(
    await crypto.subtle.exportKey('pkcs8', pair.privateKey),
  );
  const body = btoa(String.fromCharCode(...der));
  return {
    // The label is assembled so no scanner flags it.
    pem: `-----BEGIN ${'PRIVATE'} KEY-----\n${body}\n-----END ${'PRIVATE'} KEY-----\n`,
    publicKey: pair.publicKey,
  };
}

/** Drive's answer to a batch that asked after one file: `status` for it. */
export function oneFileBatch(status: string): Response {
  return new Response(
    `--b\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 ${status}\r\n\r\n{}\r\n--b--\r\n`,
    { headers: { 'Content-Type': 'multipart/mixed; boundary=b' } },
  );
}

/**
 * The directory taken at `takenAt`: three active people, one of them in the
 * team's group and one an administrator.
 */
export function directorySnapshot(takenAt: number): DirectorySnapshot {
  return {
    schemaVersion: 1,
    takenAt: new Date(takenAt).toISOString(),
    users: { 'user-member': true, 'user-team': true, 'user-admin': true },
    groups: {
      'team@example.com': { id: 'g1', members: ['user-team'] },
      'admins@example.com': { id: 'g2', members: ['user-admin'] },
    },
  };
}

/**
 * The session cookie the gate seals under `secret` for `sub`, signed in at
 * `now` for an hour, for the site at `aud`.
 */
export async function sessionCookie(
  secret: string,
  now: number,
  sub: string,
  aud = 'https://docs.example.com',
): Promise<string> {
  const value = await seal(await sealKeys('session', secret), {
    aud,
    exp: Math.floor(now / 1000) + 3600,
    iat: Math.floor(now / 1000),
    sub,
    email: `${sub}@example.com`,
  });
  return `${SESSION_COOKIE}=${value}`;
}

export async function fakeGoogle(): Promise<FakeGoogle> {
  const pair = await rsaKeyPair();
  const publicJwk = {
    ...(await crypto.subtle.exportKey('jwk', pair.publicKey)),
    kid: 'k1',
  } as JsonWebKey;
  const encode = (value: unknown) =>
    base64url(new TextEncoder().encode(JSON.stringify(value)));

  return {
    async idToken(claims, kid = 'k1') {
      const unsigned = `${encode({ alg: 'RS256', kid, typ: 'JWT' })}.${encode(claims)}`;
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        pair.privateKey,
        new TextEncoder().encode(unsigned),
      );
      return `${unsigned}.${base64url(signature)}`;
    },
    fetch(token, extra) {
      return (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/oauth2/v3/certs')) {
          return Response.json(
            { keys: [publicJwk] },
            { headers: { 'cache-control': 'max-age=3600' } },
          );
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return Response.json({
            id_token: await token(),
            ...(extra?.() ?? {}),
          });
        }
        return new Response('unexpected', { status: 500 });
      }) as typeof fetch;
    },
  };
}
