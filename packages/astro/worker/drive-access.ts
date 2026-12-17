/**
 * Which documents Google Drive lets a reader open (ADR-059).
 *
 * The reader's refresh token buys an access token, and Drive's batch
 * endpoint answers `files.get?fields=id` for each document's Google file
 * ID, 100 to a batch and up to six batches at a time: a `200` adds the
 * document to the reader's set, a `404` leaves it out, and any other answer
 * leaves it out unsettled, so the next request asks again.
 *
 * The set is kept for ten minutes by a digest of the reader's `sub`, in this
 * isolate's memory and in a cache the deployment shares between isolates;
 * never in KV, D1 or a log. A document the set has not seen, such as one
 * just published, is asked about on its own; a set older than ten minutes
 * is asked again whole and never used.
 *
 * Web-standard only. Nothing here logs a token, a `sub`, an address or a
 * file ID.
 */
import type { DriveTokenStore } from './drive-tokens.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const BATCH_URL = 'https://www.googleapis.com/batch/drive/v3';

/** How long a reader's set is used before it is asked again whole. */
export const DRIVE_SET_MS = 10 * 60 * 1000;
/** Drive's limit on the calls in one batch. */
const BATCH_SIZE = 100;
/** Batches in flight at once: the connections a Worker may hold open. */
const BATCHES_AT_ONCE = 6;
/** Readers whose set and access token one isolate keeps. */
const READERS_KEPT = 100;
/** How long a check Drive failed is not tried again for a reader. */
const FAILED_MS = 30_000;
/** An access token is renewed this long before Google says it expires. */
const TOKEN_MARGIN_MS = 60_000;

const encoder = new TextEncoder();

/** A reader's set: the documents Drive opens to them, as checked. */
export interface DriveSet {
  /** When the set was last asked whole, in milliseconds. */
  readonly checkedAt: number;
  /**
   * Google file IDs Drive answered `200` for. Never short IDs: a short ID
   * names a file only within one map, and the cache is shared by every
   * Worker of the zone, while Drive's answer holds for the file anywhere.
   */
  readonly readable: readonly string[];
  /** Google file IDs Drive settled, either way. */
  readonly settled: readonly string[];
}

/** A cache shared between isolates, such as the Cache API. */
export interface DriveSetCache {
  get(key: string): Promise<DriveSet | undefined>;
  put(key: string, set: DriveSet, seconds: number): Promise<void>;
}

/** The Cache API, as the store's cache uses it. */
interface RequestCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

/** Readers' sets in the Cache API, under addresses no request can name. */
export function driveSetCache(cache: RequestCache): DriveSetCache {
  const request = (key: string) =>
    new Request(`https://drive-sets.invalid/${key}`);
  return {
    async get(key) {
      const found = await cache.match(request(key));
      if (found === undefined) {
        return undefined;
      }
      const set = (await found.json().catch(() => undefined)) as
        Partial<DriveSet> | undefined;
      return typeof set?.checkedAt === 'number' &&
        Array.isArray(set.readable) &&
        Array.isArray(set.settled)
        ? (set as DriveSet)
        : undefined;
    },
    async put(key, set, seconds) {
      await cache.put(
        request(key),
        Response.json(set, {
          // The Cache API stores nothing marked `private`; no client is
          // ever answered from this address.
          headers: { 'Cache-Control': `s-maxage=${seconds}` },
        }),
      );
    },
  };
}

/** What the check found for a reader. */
export type DriveAccess =
  | { readonly kind: 'checked'; readonly readable: ReadonlySet<string> }
  /** No token is kept, or Google refused the one kept: sign in again. */
  | { readonly kind: 'no-token' }
  /** Google or Drive could not be asked, and no fresh set is kept. */
  | { readonly kind: 'failed' };

export interface DriveAccessOptions {
  readonly sub: string;
  /** Each document Drive decides, short ID to Google file ID. */
  readonly files: ReadonlyMap<string, string>;
  readonly tokens: DriveTokenStore;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch: typeof fetch;
  readonly now: number;
  readonly cache?: DriveSetCache | undefined;
  /** Lets a cache write finish after the response, as `waitUntil` does. */
  readonly schedule?: ((write: Promise<void>) => void) | undefined;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

/** A Map that forgets its oldest entry past `limit`. */
class Bounded<V> {
  readonly #entries = new Map<string, V>();
  constructor(readonly limit: number) {}
  get(key: string): V | undefined {
    return this.#entries.get(key);
  }
  set(key: string, value: V): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size > this.limit) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) {
        this.#entries.delete(oldest);
      }
    }
  }
  delete(key: string): void {
    this.#entries.delete(key);
  }
}

let sets = new Bounded<DriveSet>(READERS_KEPT);
let accessTokens = new Bounded<{ token: string; until: number }>(READERS_KEPT);
/** Readers whose last check failed, until when it is not tried again. */
let failures = new Bounded<number>(READERS_KEPT);
/** A check under way for a reader, shared by the requests that wait for it. */
const checking = new Map<string, Promise<DriveAccess>>();

/**
 * Forgets that a reader's last check failed: they just signed in and kept
 * a token, so the next request asks Drive again.
 */
export async function forgetDriveFailure(sub: string): Promise<void> {
  failures.delete(await readerKey(sub));
}

/** Forgets every reader's set and token: for tests. */
export function forgetDriveSets(): void {
  checking.clear();
  failures = new Bounded<number>(READERS_KEPT);
  sets = new Bounded<DriveSet>(READERS_KEPT);
  accessTokens = new Bounded(READERS_KEPT);
}

async function readerKey(sub: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`drive-set\n${sub}`),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

class Refused extends Error {}
class Unreachable extends Error {}

/** An access token for the reader; `Refused` when Google refuses theirs. */
async function accessToken(
  key: string,
  options: DriveAccessOptions,
): Promise<string> {
  const kept = accessTokens.get(key);
  if (kept !== undefined && kept.until > options.now) {
    return kept.token;
  }
  const refreshToken = await options.tokens.get(options.sub);
  if (refreshToken === undefined) {
    throw new Refused();
  }
  let response: Response;
  try {
    response = await options.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: options.clientId,
        client_secret: options.clientSecret,
      }),
    });
  } catch {
    throw new Unreachable();
  }
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: unknown;
    expires_in?: unknown;
    error?: unknown;
  };
  if (body.error === 'invalid_grant') {
    // Revoked, expired or the account gone: the token will never work again.
    await options.tokens.delete(options.sub).catch(() => undefined);
    accessTokens.delete(key);
    throw new Refused();
  }
  if (!response.ok || typeof body.access_token !== 'string') {
    throw new Unreachable();
  }
  const seconds = typeof body.expires_in === 'number' ? body.expires_in : 0;
  accessTokens.set(key, {
    token: body.access_token,
    until: options.now + seconds * 1000 - TOKEN_MARGIN_MS,
  });
  return body.access_token;
}

/**
 * The status of each part of a `multipart/mixed` batch answer, by the
 * position its `Content-ID` names. A part this cannot read is left out.
 */
export function batchStatuses(
  body: string,
  contentType: string | null,
): Map<number, number> {
  const statuses = new Map<number, number>();
  const boundary = contentType
    ?.split(';')
    .map((parameter) => parameter.trim())
    .find((parameter) => parameter.toLowerCase().startsWith('boundary='))
    ?.slice('boundary='.length)
    .replaceAll('"', '');
  if (!boundary) {
    return statuses;
  }
  for (const part of body.split(`--${boundary}`)) {
    const lines = part.split(/\r?\n/u);
    const contentId = lines
      .find((line) => line.toLowerCase().startsWith('content-id:'))
      ?.slice('content-id:'.length)
      .trim();
    const status = lines.find((line) => line.startsWith('HTTP/'));
    if (contentId === undefined || status === undefined) {
      continue;
    }
    const prefix = '<response-';
    if (!contentId.startsWith(prefix) || !contentId.endsWith('>')) {
      continue;
    }
    const position = Number(contentId.slice(prefix.length, -1));
    const code = Number(status.split(' ')[1]);
    if (Number.isInteger(position) && Number.isInteger(code)) {
      statuses.set(position, code);
    }
  }
  return statuses;
}

/** Asks Drive about `fileIds`: the readable and the settled among them. */
async function askDrive(
  fileIds: readonly string[],
  token: string,
  options: DriveAccessOptions,
): Promise<{ readable: string[]; settled: string[]; refused: boolean }> {
  const chunks: string[][] = [];
  for (let start = 0; start < fileIds.length; start += BATCH_SIZE) {
    chunks.push(fileIds.slice(start, start + BATCH_SIZE));
  }
  const readable: string[] = [];
  const settled: string[] = [];
  let refused = false;
  const askChunk = async (chunk: readonly string[]) => {
    const boundary = `ctcdocs-${crypto.randomUUID()}`;
    const body = `${chunk
      .map(
        (fileId, position) =>
          `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <${position}>\r\n\r\nGET /drive/v3/files/${encodeURIComponent(fileId)}?fields=id&supportsAllDrives=true\r\n\r\n`,
      )
      .join('')}--${boundary}--\r\n`;
    let response: Response;
    try {
      response = await options.fetch(BATCH_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/mixed; boundary=${boundary}`,
        },
        body,
      });
    } catch {
      return;
    }
    if (response.status === 401) {
      refused = true;
      return;
    }
    if (!response.ok) {
      return;
    }
    const statuses = batchStatuses(
      await response.text(),
      response.headers.get('Content-Type'),
    );
    chunk.forEach((fileId, position) => {
      const status = statuses.get(position);
      if (status === 200) {
        readable.push(fileId);
        settled.push(fileId);
      } else if (status === 404) {
        settled.push(fileId);
      } else if (status === 401) {
        refused = true;
      }
    });
  };
  // A pool: the next batch starts as soon as one finishes.
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next];
      next += 1;
      if (chunk !== undefined) {
        await askChunk(chunk);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(BATCHES_AT_ONCE, chunks.length) }, worker),
  );
  return { readable, settled, refused };
}

async function check(
  key: string,
  options: DriveAccessOptions,
): Promise<DriveAccess> {
  const { now, files } = options;
  // A document without a Google ID would make its call a listing.
  const wanted = new Set([...files.values()].filter((fileId) => fileId !== ''));
  if (wanted.size === 0) {
    // Nothing for Drive to decide: no need to ask Google anything.
    return { kind: 'checked', readable: new Set() };
  }
  const readableOf = (readable: readonly string[]): DriveAccess => {
    const open = new Set(readable);
    return {
      kind: 'checked',
      readable: new Set(
        [...files].flatMap(([shortId, fileId]) =>
          open.has(fileId) ? [shortId] : [],
        ),
      ),
    };
  };
  let set =
    sets.get(key) ?? (await options.cache?.get(key).catch(() => undefined));
  if (set !== undefined && now - set.checkedAt >= DRIVE_SET_MS) {
    set = undefined;
  }
  // Drive just failed for this reader: do not ask again on every request,
  // and answer the fresh set, if there is one, meanwhile.
  const failedUntil = failures.get(key);
  if (failedUntil !== undefined && failedUntil > now) {
    return set === undefined ? { kind: 'failed' } : readableOf(set.readable);
  }
  const settled = new Set(set?.settled ?? []);
  const unsettled = [...wanted].filter((fileId) => !settled.has(fileId));
  if (set !== undefined && unsettled.length === 0) {
    sets.set(key, set);
    return readableOf(set.readable);
  }

  let answer: Awaited<ReturnType<typeof askDrive>>;
  try {
    let token = await accessToken(key, options);
    answer = await askDrive(unsettled, token, options);
    if (answer.refused) {
      // The access token lapsed early: renew it once and ask again about
      // what is still unsettled.
      accessTokens.delete(key);
      token = await accessToken(key, options);
      const done = new Set(answer.settled);
      const again = await askDrive(
        unsettled.filter((fileId) => !done.has(fileId)),
        token,
        options,
      );
      answer = {
        readable: [...answer.readable, ...again.readable],
        settled: [...answer.settled, ...again.settled],
        refused: again.refused,
      };
    }
  } catch (error) {
    if (error instanceof Refused) {
      sets.delete(key);
      options.log({ event: 'drive-check', outcome: 'no-token' });
      return { kind: 'no-token' };
    }
    options.log({ event: 'drive-check', outcome: 'failed' });
    failures.set(key, now + FAILED_MS);
    return set === undefined ? { kind: 'failed' } : readableOf(set.readable);
  }
  if (answer.settled.length === 0) {
    // Drive settled nothing it was asked: a failure, whatever the set.
    options.log({ event: 'drive-check', outcome: 'failed' });
    failures.set(key, now + FAILED_MS);
    return set === undefined ? { kind: 'failed' } : readableOf(set.readable);
  }
  if (answer.settled.length < unsettled.length) {
    // Some left unsettled: asked again in half a minute, not on every request.
    failures.set(key, now + FAILED_MS);
  } else {
    failures.delete(key);
  }

  const next: DriveSet = {
    checkedAt: set?.checkedAt ?? now,
    readable: [...new Set([...(set?.readable ?? []), ...answer.readable])]
      // A file the map no longer lists is no longer kept.
      .filter((fileId) => wanted.has(fileId))
      .sort(),
    settled: [...new Set([...settled, ...answer.settled])]
      .filter((fileId) => wanted.has(fileId))
      .sort(),
  };
  sets.set(key, next);
  const seconds = Math.ceil((next.checkedAt + DRIVE_SET_MS - now) / 1000);
  if (seconds > 0 && options.cache !== undefined) {
    const write = options.cache.put(key, next, seconds).catch(() => undefined);
    if (options.schedule) {
      options.schedule(write);
    } else {
      await write;
    }
  }
  options.log({
    event: 'drive-check',
    outcome: 'checked',
    asked: unsettled.length,
    unsettled: unsettled.length - answer.settled.length,
  });
  return readableOf(next.readable);
}

/** The documents Drive lets the reader open, as fresh as ten minutes. */
export async function driveAccess(
  options: DriveAccessOptions,
): Promise<DriveAccess> {
  const key = await readerKey(options.sub);
  const under = checking.get(key);
  if (under !== undefined) {
    return under;
  }
  const running = check(key, options).finally(() => {
    checking.delete(key);
  });
  checking.set(key, running);
  // Other requests may wait for this check: it must outlive this request,
  // which the reader may cancel by leaving the page.
  options.schedule?.(running.then(() => undefined));
  return running;
}
