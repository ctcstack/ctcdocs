/**
 * Which documents Google Drive lets a reader open (ADR-059).
 *
 * The reader's refresh token buys an access token, and Drive's batch
 * endpoint answers `files.get?fields=id` for each document's Google file
 * ID, 100 to a batch and up to six batches at a time: a `200` adds the
 * document to the reader's set, a `404` leaves it out, and any other answer
 * leaves it unsettled, so it is asked again.
 *
 * The set is kept in this isolate's memory and, sealed, in the state
 * namespace, by a digest of the reader's `sub`. It answers at once while it
 * is younger than a day; past its refresh time, 27 to 33 minutes after it
 * was asked whole, Drive is asked again in the background and the set
 * answers meanwhile. Only a reader with no set waits for Drive, and a
 * request for a document the set has not settled, such as one just
 * published, or a reader asking to be checked again. A day after the last
 * whole answer the set is no longer used: Drive unreachable that long
 * admits the reader to nothing.
 *
 * Web-standard only. Nothing here logs a token, a `sub`, an address or a
 * file ID.
 */
import { DRIVE_SET_SECONDS, type SealedRecords } from './drive-tokens.js';

export { DRIVE_SETS } from './drive-tokens.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const BATCH_URL = 'https://www.googleapis.com/batch/drive/v3';

/** The shortest time a set answers before Drive is asked again whole. */
export const DRIVE_REFRESH_MS = 27 * 60 * 1000;
/** Spread over this much more, so readers who signed in together do not refresh together. */
const REFRESH_SPREAD_MS = 6 * 60 * 1000;
/** How long a set answers at most, when Drive cannot be asked again. */
export const DRIVE_SET_KEPT_MS = DRIVE_SET_SECONDS * 1000;
/** How soon after asking a reader may ask to be checked again. */
export const DRIVE_RECHECK_MS = 60_000;
/**
 * A set older than this is not answered while Drive is asked: a reader back
 * after hours waits for Drive rather than read by what it said then. Past it
 * the set still answers if Drive cannot be asked, up to `DRIVE_SET_KEPT_MS`.
 */
export const DRIVE_SET_WAIT_MS = 2 * 60 * 60 * 1000;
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
/** How long one call to Google may take before it counts as failed. */
const GOOGLE_TIMEOUT_MS = 10_000;
/** How often an isolate reads a due set from KV while its refresh fails. */
const SHARED_READ_MS = 30_000;

/** Drive's reasons for a `403` that mean "slow down", not "no". */
const RATE_LIMITS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'RATE_LIMIT_EXCEEDED',
]);
/** Drive's reasons for a `403` that mean the token lost the scope. */
const SCOPE_GONE = new Set([
  'insufficientPermissions',
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
]);

/** A call to Google that gives up after `GOOGLE_TIMEOUT_MS`. */
function timed(init: RequestInit): RequestInit {
  return typeof AbortSignal.timeout === 'function'
    ? { ...init, signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS) }
    : init;
}

/** The reason of a Google API error body, if it names one. */
function errorReason(body: string): string | undefined {
  const start = body.indexOf('{');
  if (start === -1) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(body.slice(start)) as {
      error?: { errors?: { reason?: unknown }[]; status?: unknown };
    };
    const reason = parsed.error?.errors?.[0]?.reason ?? parsed.error?.status;
    return typeof reason === 'string' ? reason : undefined;
  } catch {
    return undefined;
  }
}

const encoder = new TextEncoder();

/** A reader's set: the documents Drive opens to them, as checked. */
interface DriveSet {
  /** When Drive last settled every document asked, in milliseconds. */
  readonly checkedAt: number;
  /** When, after `checkedAt`, Drive is asked again whole. */
  readonly refreshAfter: number;
  /**
   * Google file IDs Drive answered `200` for. Never short IDs: a short ID
   * names a file only within one map, while Drive's answer holds for the
   * file whatever the map.
   */
  readonly readable: readonly string[];
  /** Google file IDs Drive settled, either way. */
  readonly settled: readonly string[];
}

/** What the check found for a reader. */
export type DriveAccess =
  | { readonly kind: 'checked'; readonly readable: ReadonlySet<string> }
  /** No token is kept, or Google refused the one kept: sign in again. */
  | { readonly kind: 'no-token' }
  /** Google or Drive could not be asked, and no set is kept. */
  | { readonly kind: 'failed' };

/** What started a check, as the log names it. */
export type DriveTrigger = 'request' | 'agent' | 'sign-in' | 'recheck';

export interface DriveAccessOptions {
  readonly sub: string;
  /** Each document Drive decides, short ID to Google file ID. */
  readonly files: ReadonlyMap<string, string>;
  readonly tokens: SealedRecords;
  /** Where sets are kept between isolates, sealed. */
  readonly sets?: SealedRecords | undefined;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch: typeof fetch;
  readonly now: number;
  /** Lets a check finish after the response, as `waitUntil` does. */
  readonly schedule?: ((work: Promise<void>) => void) | undefined;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
  /** The document the request is for: waited for while unsettled. */
  readonly document?: string | undefined;
  /** The reader asks to be checked again: Drive is asked whole and waited for. */
  readonly trigger?: DriveTrigger | undefined;
  /** Picks the spread of the refresh time, in [0, 1): for tests. */
  readonly random?: (() => number) | undefined;
}

/** A Map that forgets its least recently used entry past `limit`. */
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
/**
 * Readers Google refused, until when an assistant's requests do not ask
 * again: one retrying would otherwise make a call to Google each time. A
 * page is not held back by it: its reader may have just allowed the site
 * again, through another isolate.
 */
let refusals = new Bounded<number>(READERS_KEPT);
/** When each reader last asked to be checked again. */
let rechecks = new Bounded<number>(READERS_KEPT);
/** When this isolate last read each reader's set from KV. */
let sharedReads = new Bounded<number>(READERS_KEPT);

/**
 * What a check leaves: the reader's new set; or `failed` with the set it
 * started from, which a request that did not ask may still be answered by;
 * or `no-token`.
 */
type Outcome =
  | { readonly kind: 'checked'; readonly set: DriveSet }
  | { readonly kind: 'failed'; readonly set: DriveSet | undefined }
  | { readonly kind: 'no-token' };

/** A check under way for a reader, shared by the requests it answers. */
interface Check {
  readonly outcome: Promise<Outcome>;
  readonly whole: boolean;
  readonly asked: ReadonlySet<string>;
}
const checking = new Map<string, Check>();

/**
 * Forgets that a reader's last check failed: they just signed in and kept
 * a token, so the next request asks Drive again.
 */
export async function forgetDriveFailure(sub: string): Promise<void> {
  const key = await readerKey(sub);
  failures.delete(key);
  refusals.delete(key);
}

/** Forgets every reader's set and token in this isolate: for tests. */
export function forgetDriveSets(): void {
  checking.clear();
  failures = new Bounded<number>(READERS_KEPT);
  refusals = new Bounded<number>(READERS_KEPT);
  rechecks = new Bounded<number>(READERS_KEPT);
  sharedReads = new Bounded<number>(READERS_KEPT);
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
    response = await options.fetch(
      TOKEN_URL,
      timed({
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: options.clientId,
          client_secret: options.clientSecret,
        }),
      }),
    );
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
    // A sign-in may have kept a new one meanwhile: that one stays.
    if (
      (await options.tokens.get(options.sub).catch(() => undefined)) ===
      refreshToken
    ) {
      await options.tokens.delete(options.sub).catch(() => undefined);
    }
    accessTokens.delete(key);
    throw new Refused();
  }
  if (body.error === 'admin_policy_enforced') {
    // The organization no longer lets the site use Drive: no answer will
    // come while it does not, so the reader reads nothing. The token stays,
    // and works again once an administrator allows the site.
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
  return new Map(
    [...batchAnswers(body, contentType)].map(([position, answer]) => [
      position,
      answer.status,
    ]),
  );
}

/** Each part's status, and the reason Drive gives for an error. */
function batchAnswers(
  body: string,
  contentType: string | null,
): Map<number, { status: number; reason?: string }> {
  const statuses = new Map<number, { status: number; reason?: string }>();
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
      const reason =
        code >= 400 ? errorReason(part.slice(part.indexOf(status))) : undefined;
      statuses.set(
        position,
        reason === undefined ? { status: code } : { status: code, reason },
      );
    }
  }
  return statuses;
}

/** Asks Drive about `fileIds`: the readable and the settled among them. */
async function askDrive(
  fileIds: readonly string[],
  token: string,
  options: DriveAccessOptions,
): Promise<{
  readable: string[];
  settled: string[];
  refused: boolean;
  limited: number;
  scopeGone: boolean;
}> {
  const chunks: string[][] = [];
  for (let start = 0; start < fileIds.length; start += BATCH_SIZE) {
    chunks.push(fileIds.slice(start, start + BATCH_SIZE));
  }
  const readable: string[] = [];
  const settled: string[] = [];
  let refused = false;
  /** Calls Drive answered with its rate limit, for the log. */
  let limited = 0;
  /** Drive said the token no longer carries the scope. */
  let scopeGone = false;
  const forbidden = (reason: string | undefined, calls: number) => {
    if (reason !== undefined && SCOPE_GONE.has(reason)) {
      scopeGone = true;
    } else if (reason === undefined || RATE_LIMITS.has(reason)) {
      limited += calls;
    }
  };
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
      response = await options.fetch(
        BATCH_URL,
        timed({
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/mixed; boundary=${boundary}`,
          },
          body,
        }),
      );
    } catch {
      return;
    }
    if (response.status === 401) {
      refused = true;
      return;
    }
    if (response.status === 429) {
      limited += chunk.length;
      return;
    }
    if (response.status === 403) {
      forbidden(
        errorReason(await response.text().catch(() => '')),
        chunk.length,
      );
      return;
    }
    if (!response.ok) {
      return;
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      return;
    }
    const answers = batchAnswers(text, response.headers.get('Content-Type'));
    chunk.forEach((fileId, position) => {
      const status = answers.get(position)?.status;
      if (status === 200) {
        readable.push(fileId);
        settled.push(fileId);
      } else if (status === 404) {
        settled.push(fileId);
      } else if (status === 401) {
        refused = true;
      } else if (status === 429) {
        limited += 1;
      } else if (status === 403) {
        forbidden(answers.get(position)?.reason, 1);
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
  return { readable, settled, refused, limited, scopeGone };
}

/** A set as read back from KV, or `undefined` when it is not one. */
function parseSet(text: string | undefined): DriveSet | undefined {
  if (text === undefined) {
    return undefined;
  }
  try {
    const set = JSON.parse(text) as Partial<DriveSet>;
    return typeof set.checkedAt === 'number' &&
      typeof set.refreshAfter === 'number' &&
      Array.isArray(set.readable) &&
      Array.isArray(set.settled)
      ? (set as DriveSet)
      : undefined;
  } catch {
    return undefined;
  }
}

function refreshDue(set: DriveSet, now: number): boolean {
  return now >= set.checkedAt + set.refreshAfter;
}

/**
 * The reader's set: this isolate's, or the shared one, which another
 * isolate may have refreshed, when this isolate has none, its own is due
 * (read at most every half minute then), or `shared` asks for it. A set a
 * day old is none.
 */
async function loadSet(
  key: string,
  options: DriveAccessOptions,
  shared: boolean,
): Promise<DriveSet | undefined> {
  const { now } = options;
  let set = sets.get(key);
  const lastRead = sharedReads.get(key);
  if (
    options.sets &&
    (set === undefined ||
      shared ||
      (refreshDue(set, now) &&
        (lastRead === undefined || now - lastRead >= SHARED_READ_MS)))
  ) {
    sharedReads.set(key, now);
    const stored = parseSet(
      await options.sets.get(options.sub).catch(() => undefined),
    );
    if (stored !== undefined && stored.checkedAt > (set?.checkedAt ?? -1)) {
      set = stored;
    }
  }
  if (set !== undefined && now - set.checkedAt >= DRIVE_SET_KEPT_MS) {
    sets.delete(key);
    return undefined;
  }
  if (set !== undefined) {
    sets.set(key, set);
  }
  return set;
}

function readableOf(
  files: ReadonlyMap<string, string>,
  readable: readonly string[],
): DriveAccess {
  const open = new Set(readable);
  return {
    kind: 'checked',
    readable: new Set(
      [...files].flatMap(([shortId, fileId]) =>
        open.has(fileId) ? [shortId] : [],
      ),
    ),
  };
}

/**
 * Asks Drive about `asked`, whole or only what the set has not settled, and
 * keeps what it answers. Never throws. The set holds Google file IDs: each
 * request maps them to short IDs by its own map.
 */
async function refresh(
  key: string,
  set: DriveSet | undefined,
  asked: readonly string[],
  whole: boolean,
  wanted: ReadonlySet<string>,
  options: DriveAccessOptions,
): Promise<Outcome> {
  const { now, log } = options;
  const trigger = options.trigger ?? 'request';
  const failed = (): Outcome => ({ kind: 'failed', set });
  let answer: Awaited<ReturnType<typeof askDrive>>;
  try {
    let token = await accessToken(key, options);
    answer = await askDrive(asked, token, options);
    if (answer.refused) {
      // The access token lapsed early: renew it once and ask again about
      // what is still unsettled.
      accessTokens.delete(key);
      token = await accessToken(key, options);
      const done = new Set(answer.settled);
      const again = await askDrive(
        asked.filter((fileId) => !done.has(fileId)),
        token,
        options,
      );
      answer = {
        readable: [...answer.readable, ...again.readable],
        settled: [...answer.settled, ...again.settled],
        refused: again.refused,
        limited: answer.limited + again.limited,
        scopeGone: answer.scopeGone || again.scopeGone,
      };
    }
    if (answer.scopeGone) {
      // The person took the permission back: no answer will come.
      throw new Refused();
    }
  } catch (error) {
    if (error instanceof Refused) {
      // Revoked, or never granted: the set goes with the token, and the
      // access token that lost its scope with them.
      sets.delete(key);
      accessTokens.delete(key);
      refusals.set(key, now + FAILED_MS);
      await options.sets?.delete(options.sub).catch(() => undefined);
      log({ event: 'drive-check', outcome: 'no-token', trigger });
      return { kind: 'no-token' };
    }
    failures.set(key, now + FAILED_MS);
    log({ event: 'drive-check', outcome: 'failed', trigger, whole });
    return failed();
  }
  const metrics = {
    trigger,
    whole,
    asked: asked.length,
    unsettled: asked.length - answer.settled.length,
    limited: answer.limited,
    ...(set === undefined
      ? {}
      : { age: Math.round((now - set.checkedAt) / 1000) }),
  };
  if (answer.settled.length === 0) {
    // Drive settled nothing it was asked: a failure, whatever the set.
    failures.set(key, now + FAILED_MS);
    log({ event: 'drive-check', outcome: 'failed', ...metrics });
    return failed();
  }
  if (answer.settled.length === asked.length) {
    failures.delete(key);
  } else {
    // Some left unsettled: asked again in half a minute, not on every request.
    failures.set(key, now + FAILED_MS);
  }

  /*
   * A whole check replaces the set: a file Drive did not settle this time
   * is unsettled again, read by no one until Drive answers for it, and then
   * asked about alone. So a grant is never older than the last whole check,
   * and a file Drive keeps failing costs one call, not a whole check, every
   * half minute. Any other check adds what Drive answered to the set. A
   * file the map no longer lists is no longer kept.
   */
  const answered = new Set(answer.settled);
  const kept = (fileIds: Iterable<string>) =>
    [...new Set(fileIds)].filter((fileId) => wanted.has(fileId)).sort();
  const next: DriveSet =
    whole || set === undefined
      ? {
          checkedAt: now,
          refreshAfter:
            DRIVE_REFRESH_MS +
            Math.floor((options.random ?? Math.random)() * REFRESH_SPREAD_MS),
          readable: kept(answer.readable),
          settled: kept(answer.settled),
        }
      : {
          checkedAt: set.checkedAt,
          refreshAfter: set.refreshAfter,
          readable: kept([
            ...set.readable.filter((fileId) => !answered.has(fileId)),
            ...answer.readable,
          ]),
          settled: kept([...set.settled, ...answer.settled]),
        };
  sets.set(key, next);
  if (options.sets !== undefined) {
    // Another isolate may have kept a newer whole check meanwhile: it is
    // not overwritten, and a check of new documents is added only to the
    // set it started from.
    const stored = parseSet(
      await options.sets.get(options.sub).catch(() => undefined),
    );
    const keep =
      stored === undefined ||
      (whole || set === undefined
        ? stored.checkedAt <= next.checkedAt
        : stored.checkedAt === next.checkedAt);
    if (keep) {
      await options.sets
        .put(options.sub, JSON.stringify(next))
        .catch(() => log({ event: 'drive-set-not-kept' }));
    } else if (stored.checkedAt > next.checkedAt) {
      sets.set(key, stored);
    }
  }
  // Drive answered as the reader: a refusal before this no longer holds.
  refusals.delete(key);
  log({ event: 'drive-check', outcome: 'checked', ...metrics });
  return { kind: 'checked', set: next };
}

/**
 * The documents Drive lets the reader open: from the set kept, refreshed in
 * the background when due, or from Drive when there is no set or one hours
 * old, the request is for a document the set has not settled, the reader
 * asked again, or they just signed in.
 */
export async function driveAccess(
  options: DriveAccessOptions,
): Promise<DriveAccess> {
  return access(options, undefined, 0);
}

/** Passes a request may make waiting for checks that do not cover it. */
const PASSES = 3;

/**
 * `asking` is decided once: on the first pass, or carried into the next,
 * which follows a wait for a check that did not cover the request.
 */
async function access(
  options: DriveAccessOptions,
  decided: boolean | undefined,
  pass: number,
): Promise<DriveAccess> {
  const { files, now } = options;
  // A document without a Google ID would make its call a listing.
  const wanted = new Set([...files.values()].filter((fileId) => fileId !== ''));
  if (wanted.size === 0) {
    // Nothing for Drive to decide: no need to ask Google anything.
    return { kind: 'checked', readable: new Set() };
  }
  const key = await readerKey(options.sub);
  const documentFile =
    options.document === undefined ? undefined : files.get(options.document);
  let set = await loadSet(key, options, false);
  if (
    set !== undefined &&
    documentFile !== undefined &&
    wanted.has(documentFile) &&
    set.settled.includes(documentFile) &&
    !set.readable.includes(documentFile)
  ) {
    // Refused by this isolate's copy: another isolate may have just asked
    // Drive again for the reader, as a recheck or a sign-in does.
    set = await loadSet(key, options, true);
  }
  // A reader's own request to ask again counts once a minute.
  let asking = decided ?? options.trigger === 'sign-in';
  if (options.trigger === 'recheck' && decided === undefined) {
    const last = rechecks.get(key);
    if (last === undefined || now - last >= DRIVE_RECHECK_MS) {
      rechecks.set(key, now);
      asking = true;
    }
  }
  const settled = new Set(set?.settled ?? []);
  const unsettled = [...wanted].filter((fileId) => !settled.has(fileId));
  const whole = set === undefined || refreshDue(set, now) || asking;
  if (!whole && unsettled.length === 0 && set !== undefined) {
    return readableOf(files, set.readable);
  }
  const needsDocument =
    documentFile !== undefined &&
    wanted.has(documentFile) &&
    !settled.has(documentFile);
  const wait =
    set === undefined ||
    now - set.checkedAt >= DRIVE_SET_WAIT_MS ||
    asking ||
    needsDocument;

  // Google just refused this reader: an assistant does not ask again until
  // they sign in or half a minute passes.
  const refusedUntil = refusals.get(key);
  if (
    options.trigger === 'agent' &&
    refusedUntil !== undefined &&
    refusedUntil > now
  ) {
    return { kind: 'no-token' };
  }

  // Drive just failed for this reader: do not ask again on every request,
  // and answer the set, if there is one, meanwhile. A reader who asked is
  // told it failed.
  const failedUntil = failures.get(key);
  if (failedUntil !== undefined && failedUntil > now) {
    return set === undefined || asking
      ? { kind: 'failed' }
      : readableOf(files, set.readable);
  }

  let running = checking.get(key);
  if (
    running !== undefined &&
    pass < PASSES - 1 &&
    wait &&
    ((whole && !running.whole) ||
      (needsDocument && !running.asked.has(documentFile)) ||
      // A check under way may have started with the token this sign-in
      // just replaced.
      options.trigger === 'sign-in')
  ) {
    // The check under way does not answer what this request waits for:
    // let it finish, then decide again from the set it left.
    await running.outcome;
    return access(options, asking, pass + 1);
  }
  if (running === undefined) {
    const asked = whole ? [...wanted] : unsettled;
    const check: Check = {
      outcome: refresh(key, set, asked, whole, wanted, options).finally(() => {
        if (checking.get(key) === check) {
          checking.delete(key);
        }
      }),
      whole,
      asked: new Set(asked),
    };
    checking.set(key, check);
    running = check;
    // The check must outlive this request: the reader may leave the page,
    // and other requests may wait for it.
    const work = check.outcome.then(() => undefined);
    if (options.schedule) {
      options.schedule(work);
    } else if (!wait) {
      await work;
    }
  }
  if (!wait && set !== undefined) {
    return readableOf(files, set.readable);
  }
  const outcome = await running.outcome;
  if (outcome.kind === 'checked') {
    return readableOf(files, outcome.set.readable);
  }
  // Drive failed: a reader who asked is told so; any other is answered by
  // the set it had, while it is younger than a day.
  return outcome.kind === 'failed' && !asking && outcome.set !== undefined
    ? readableOf(files, outcome.set.readable)
    : { kind: outcome.kind };
}
