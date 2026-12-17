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
 * record neither opens is no token at all. Each reader's Drive set
 * (`drive-access.ts`) is sealed the same way, under a key of its own.
 *
 * Nothing here logs a token, a `sub` or an address. Web-standard only.
 */
import { base64url, fromBase64url } from './seal.js';

/** The one scope the sign-in adds: metadata of what the person can open. */
export const DRIVE_SCOPE =
  'https://www.googleapis.com/auth/drive.metadata.readonly';

/** Where the records live in the state namespace. */
export const DRIVE_TOKEN_PREFIX = 'drive-token:';

/** What one kind of record is sealed for, and where it lives. */
export interface RecordPurpose {
  /** The KV prefix of its records. */
  readonly prefix: string;
  /** HKDF salt and info, and the digest that names each record. */
  readonly salt: string;
  readonly info: string;
  /** How long KV keeps a record after it is written, when it should lapse. */
  readonly ttlSeconds?: number;
}

/** Readers' refresh tokens: kept until the reader leaves or Google refuses. */
export const DRIVE_TOKENS: RecordPurpose = {
  prefix: DRIVE_TOKEN_PREFIX,
  salt: 'ctcdocs-drive-token/v1',
  info: 'drive-refresh-token',
};

/** How long a reader's Drive set is kept after it is written: a day. */
export const DRIVE_SET_SECONDS = 24 * 60 * 60;

/**
 * Readers' Drive sets (`drive-access.ts`): KV lets one lapse a day after it
 * was last written.
 */
export const DRIVE_SETS: RecordPurpose = {
  prefix: 'drive-set:',
  salt: 'ctcdocs-drive-set/v1',
  info: 'drive-reader-set',
  ttlSeconds: DRIVE_SET_SECONDS,
};

const MINIMUM_SECRET_LENGTH = 32;
const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The part of a KV namespace the store uses. */
export interface TokenNamespace {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

/** A KV namespace as Workers bind it, read as text. */
export interface KeyValueNamespace {
  get(key: string, type: 'text'): Promise<unknown>;
  put?(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  delete?(key: string): Promise<void>;
}

const namespaces = new WeakMap<KeyValueNamespace, TokenNamespace>();

/**
 * `kv` as the store uses it, or `undefined` when it cannot write; the same
 * object for the same binding, so what is derived for it can be kept.
 */
export function tokenNamespace(
  kv: KeyValueNamespace,
): TokenNamespace | undefined {
  const { put, delete: remove } = kv;
  if (put === undefined || remove === undefined) {
    return undefined;
  }
  const known = namespaces.get(kv);
  if (known !== undefined) {
    return known;
  }
  const namespace: TokenNamespace = {
    get: async (key) => {
      const value = await kv.get(key, 'text');
      return typeof value === 'string' ? value : null;
    },
    put: (key, value, options) =>
      options === undefined
        ? put.call(kv, key, value)
        : put.call(kv, key, value, options),
    delete: (key) => remove.call(kv, key),
  };
  namespaces.set(kv, namespace);
  return namespace;
}

/** A person's sealed records of one purpose, by their `sub`. */
export interface SealedRecords {
  /** The person's record, or `undefined` when none opens. */
  get(sub: string): Promise<string | undefined>;
  put(sub: string, value: string): Promise<void>;
  delete(sub: string): Promise<void>;
}

export type DriveTokenStore = SealedRecords;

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
export async function recordKey(
  purpose: RecordPurpose,
  sub: string,
): Promise<string> {
  return `${purpose.prefix}${await hex(`${purpose.info}\n${sub}`)}`;
}

/** The KV key of a person's token record. */
export function driveTokenKey(sub: string): Promise<string> {
  return recordKey(DRIVE_TOKENS, sub);
}

async function tokenKey(
  purpose: RecordPurpose,
  secret: string,
): Promise<TokenKey> {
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
      salt: encoder.encode(purpose.salt),
      info: encoder.encode(purpose.info),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { kid: (await hex(`${purpose.salt}\n${secret}`)).slice(0, 8), key };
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
 * Records of `purpose` in `namespace`, sealing with `secret` and still
 * opening what `previousSecret` sealed.
 */
export async function sealedRecords(
  namespace: TokenNamespace,
  purpose: RecordPurpose,
  secret: string,
  previousSecret?: string,
): Promise<SealedRecords> {
  const current = await tokenKey(purpose, secret);
  const previous = previousSecret
    ? await tokenKey(purpose, previousSecret)
    : undefined;
  const store: SealedRecords = {
    async get(sub) {
      const name = await recordKey(purpose, sub);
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
    async put(sub, value) {
      const name = await recordKey(purpose, sub);
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
        current.key,
        encoder.encode(value),
      );
      const record = JSON.stringify({
        kid: current.kid,
        iv: base64url(iv),
        data: base64url(data),
      } satisfies Sealed);
      await (purpose.ttlSeconds === undefined
        ? namespace.put(name, record)
        : namespace.put(name, record, { expirationTtl: purpose.ttlSeconds }));
    },
    async delete(sub) {
      await namespace.delete(await recordKey(purpose, sub));
    },
  };
  return store;
}

/** Readers' refresh tokens in `namespace` (ADR-059). */
export function driveTokenStore(
  namespace: TokenNamespace,
  secret: string,
  previousSecret?: string,
): Promise<DriveTokenStore> {
  return sealedRecords(namespace, DRIVE_TOKENS, secret, previousSecret);
}
