/**
 * Each reader's Google refresh token for Drive's metadata, kept encrypted in
 * KV, when Drive decides who reads each document (ADR-059).
 *
 * One token per person, under a digest of their Google `sub`, so a second
 * sign-in asks for no consent and an assistant they connect reads with the
 * same token. It is sealed with AES-GCM under a key HKDF derives from the
 * environment's session secret for this purpose alone, with the record's
 * KV key as additional data, so a record moved to another person's key does
 * not open. The previous secret still opens a record while a new one rolls
 * out, and the record is sealed again under the new one when it is read; a
 * record neither opens is no token at all.
 *
 * Nothing here logs a token, a `sub` or an address. Web-standard only.
 */
import { base64url, fromBase64url } from './seal.js';

/** The one scope the sign-in adds: metadata of what the person can open. */
export const DRIVE_SCOPE =
  'https://www.googleapis.com/auth/drive.metadata.readonly';

/** Where the records live in the state namespace. */
export const DRIVE_TOKEN_PREFIX = 'drive-token:';

const SALT = 'ctcdocs-drive-token/v1';
const PURPOSE = 'drive-refresh-token';
const MINIMUM_SECRET_LENGTH = 32;
const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The part of a KV namespace the store uses. */
export interface TokenNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** A KV namespace as Workers bind it, read as text. */
export interface KeyValueNamespace {
  get(key: string, type: 'text'): Promise<unknown>;
  put?(key: string, value: string): Promise<void>;
  delete?(key: string): Promise<void>;
}

/** `kv` as the store uses it, or `undefined` when it cannot write. */
export function tokenNamespace(
  kv: KeyValueNamespace,
): TokenNamespace | undefined {
  const { put, delete: remove } = kv;
  if (put === undefined || remove === undefined) {
    return undefined;
  }
  return {
    get: async (key) => {
      const value = await kv.get(key, 'text');
      return typeof value === 'string' ? value : null;
    },
    put: (key, value) => put.call(kv, key, value),
    delete: (key) => remove.call(kv, key),
  };
}

export interface DriveTokenStore {
  /** The person's refresh token, or `undefined` when none opens. */
  get(sub: string): Promise<string | undefined>;
  put(sub: string, refreshToken: string): Promise<void>;
  delete(sub: string): Promise<void>;
}

interface TokenKey {
  readonly kid: string;
  readonly key: CryptoKey;
}

async function hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** The KV key of a person's record: a digest, never the `sub` itself. */
export async function driveTokenKey(sub: string): Promise<string> {
  return `${DRIVE_TOKEN_PREFIX}${await hex(`${PURPOSE}\n${sub}`)}`;
}

async function tokenKey(secret: string): Promise<TokenKey> {
  if (secret.length < MINIMUM_SECRET_LENGTH) {
    throw new Error(
      `A session secret must be at least ${MINIMUM_SECRET_LENGTH} characters.`,
    );
  }
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    'HKDF',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(SALT),
      info: encoder.encode(PURPOSE),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { kid: (await hex(`${SALT}\n${secret}`)).slice(0, 8), key };
}

interface Sealed {
  readonly kid: string;
  readonly iv: string;
  readonly data: string;
}

function parseSealed(value: string | null): Sealed | undefined {
  if (value === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as Sealed).kid === 'string' &&
      typeof (parsed as Sealed).iv === 'string' &&
      typeof (parsed as Sealed).data === 'string'
    ) {
      return parsed as Sealed;
    }
  } catch {
    // A record that is not JSON opens to nothing.
  }
  return undefined;
}

/**
 * The store over `namespace`, sealing with `secret` and still opening what
 * `previousSecret` sealed.
 */
export async function driveTokenStore(
  namespace: TokenNamespace,
  secret: string,
  previousSecret?: string,
): Promise<DriveTokenStore> {
  const current = await tokenKey(secret);
  const previous = previousSecret ? await tokenKey(previousSecret) : undefined;
  const store: DriveTokenStore = {
    async get(sub) {
      const name = await driveTokenKey(sub);
      const sealed = parseSealed(await namespace.get(name));
      const opener = [current, previous].find(
        (candidate) => candidate?.kid === sealed?.kid,
      );
      if (sealed === undefined || opener === undefined) {
        return undefined;
      }
      try {
        const plain = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: fromBase64url(sealed.iv),
            additionalData: encoder.encode(name),
          },
          opener.key,
          fromBase64url(sealed.data),
        );
        const token = decoder.decode(plain);
        if (token.length === 0) {
          return undefined;
        }
        if (opener !== current) {
          // Sealed under the previous secret: seal it under the current one,
          // so a second rotation does not lose it. A failed write is retried
          // on the next read.
          await store.put(sub, token).catch(() => undefined);
        }
        return token;
      } catch {
        return undefined;
      }
    },
    async put(sub, refreshToken) {
      const name = await driveTokenKey(sub);
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
        current.key,
        encoder.encode(refreshToken),
      );
      await namespace.put(
        name,
        JSON.stringify({
          kid: current.kid,
          iv: base64url(iv),
          data: base64url(data),
        } satisfies Sealed),
      );
    },
    async delete(sub) {
      await namespace.delete(await driveTokenKey(sub));
    },
  };
  return store;
}
