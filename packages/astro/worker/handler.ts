/**
 * The gate of a private deployment (ADR-038, ADR-039, ADR-040).
 *
 * Every request passes through here before any file is served. The handler
 * uses web-standard APIs only; what is Cloudflare's — the asset store, the
 * key-value store, the secrets — is handed in, so the same gate runs on any
 * host that can serve files and keep one value.
 *
 * The order matters and is fixed: an unknown host is refused; a public
 * environment is served as it is; the sign-in routes answer; the reader is
 * identified by a machine key or a session the directory still vouches for;
 * an anonymous request is answered from the request alone; then the path is
 * made canonical, judged against the access map, and the one file it names is
 * fetched by that canonical path.
 */
import {
  ADMINS_CLASS,
  CLASSES_ROUTE,
  environmentOf,
  INSIGHTS_ROUTE,
  INSIGHTS_SEARCH_ROUTE,
  PLATFORM_FILE,
  READER_ROUTE,
  SITE_SEARCH_ROUTE,
  PUBLISHER_STATUS_ROUTE,
  SEARCH_STATUS_ROUTE,
  STATUS_ROUTE,
  type AccessMapFile,
} from './access-map.js';
import {
  AGENT_PATHS,
  answerConsent,
  finishConnection,
  showConsent,
  type AgentOAuth,
  type AuthorizeContext,
  type GrantProps,
} from './agents/authorize.js';
import type { DocumentCatalog, DocumentIndex } from './agents/documents.js';
import { serveMcp } from './agents/tools.js';
import { insightsAnswer } from './insights/route.js';
import { siteSearchAnswer } from './insights/search-route.js';
import { checkSearch } from './search/check.js';
import {
  storeSearchAnswer,
  type SiteSearchContext,
} from './search/site-search.js';
import {
  groupsFor,
  isAdmin,
  mayRead,
  readableBundles,
  type Reader,
} from './decide.js';
import {
  cachePolicyFor,
  withPolicy,
  withPublicPolicy,
  withTransportSecurity,
} from './headers.js';
import {
  findMachineKey,
  parseMachineKeys,
  presentedKey,
} from './machine-keys.js';
import {
  authorizationUrl,
  codeChallenge,
  exchangeCode,
  type CodeExchange,
  SignInError,
  verifyIdToken,
  type GoogleKeys,
} from './oidc.js';
import {
  DRIVE_TOKENS,
  sealedRecords,
  type DriveTokenStore,
  type RecordPurpose,
  type SealedRecords,
  type TokenNamespace,
} from './drive-tokens.js';
import {
  driveAccess,
  DRIVE_SETS,
  forgetDriveFailure,
  type DriveAccess,
  type DriveTrigger,
} from './drive-access.js';
import { driveReader } from '@ctcstack/ctcdocs-sync/store';
import {
  driveNotGrantedPage,
  driveNotFoundPage,
  notInDirectoryPage,
  refusalPage,
  signedOutPage,
  signInFailedPage,
  unavailablePage,
} from './pages.js';
import { canonicalPath, returnPath, sitePath } from './paths.js';
import { randomToken, seal, sealKeys, unseal, type SealKeys } from './seal.js';
import {
  groupsOf,
  isActive,
  isStale,
  type DirectorySnapshot,
} from './snapshot.js';
import type { StateDatabase } from './state/database.js';
import type { RecordLimit } from './state/limit.js';
import { mcpCallRecorder, type McpCallRecorder } from './state/mcp-calls.js';
import type { PublisherStatusAnswer } from './publisher-status.js';
import { directoryStatus } from './status.js';

export const SESSION_COOKIE = '__Host-kb-session';
const TRANSACTION_COOKIE = '__Host-kb-sign-in-';
const SESSION_SECONDS = 12 * 60 * 60;
const TRANSACTION_SECONDS = 10 * 60;
const NO_DIRECTORY =
  'The directory of groups has not been read yet. Try again in a few minutes.';

const NO_DOCUMENTS = 'The documents cannot be read right now. Try again soon.';

interface WorkerSecrets {
  readonly googleClientId: string | undefined;
  readonly googleClientSecret: string | undefined;
  readonly sessionSecret: string | undefined;
  readonly previousSessionSecret: string | undefined;
}

/**
 * What a call to the MCP server is judged by: the classes a reader is
 * decided by and the documents an assistant may be shown, with where their
 * text is.
 */
export interface AgentDocuments {
  readonly map: AccessMapFile;
  readonly catalog: DocumentCatalog;
}

/**
 * The MCP server's parts that are Cloudflare's (ADR-041): its OAuth library,
 * the documents in their bucket, and the AI Search index.
 */
export interface AgentContext {
  readonly oauth: (origin: string) => AgentOAuth;
  /**
   * The build's documents, or a store project's as its current map lists
   * them (ADR-053); `undefined` while that map cannot be read.
   */
  readonly documents: () => Promise<AgentDocuments | undefined>;
  readonly index: DocumentIndex;
}

/**
 * The database of operational state (ADR-050), when one is bound. What is
 * written to it, and when, is decided here, by the access map.
 */
export interface StateContext {
  readonly database: StateDatabase;
  /** Lets a write finish after the response, as `waitUntil` does. */
  readonly schedule: (write: Promise<void>) => void;
  /**
   * Bound the records one person writes, of MCP calls and of site
   * searches; one of each per isolate.
   */
  readonly limits: {
    readonly calls: RecordLimit;
    readonly searches: RecordLimit;
  };
}

/** The metadata of the one protected resource, `/mcp` (RFC 9728). */
const MCP_METADATA = `${AGENT_PATHS.resourceMetadata}${AGENT_PATHS.mcp}`;

/**
 * The MCP server's routes and the methods each answers. They are answered
 * before a reader is identified: the OAuth flow and the bearer token decide
 * who is asking.
 */
const AGENT_ROUTES: Readonly<Record<string, readonly string[]>> = {
  [AGENT_PATHS.mcp]: ['POST', 'GET', 'DELETE', 'OPTIONS'],
  [AGENT_PATHS.authorize]: ['GET', 'POST'],
  [AGENT_PATHS.connect]: ['GET'],
  [AGENT_PATHS.token]: ['POST', 'OPTIONS'],
  [AGENT_PATHS.register]: ['POST', 'OPTIONS'],
  [AGENT_PATHS.serverMetadata]: ['GET', 'HEAD', 'OPTIONS'],
  [AGENT_PATHS.resourceMetadata]: ['GET', 'HEAD', 'OPTIONS'],
  [MCP_METADATA]: ['GET', 'HEAD', 'OPTIONS'],
};

/** A request the build does not list, handed to a store project's content. */
export interface StoreRequest {
  readonly request: Request;
  readonly url: URL;
  /** Canonical, as `canonicalPath` gives it. */
  readonly path: string;
  readonly reader: Reader;
  readonly stale: boolean;
  /** The site's answer to an unknown address. */
  readonly notFound: () => Promise<Response>;
  /** Lets a cache write finish after the response, as `waitUntil` does. */
  readonly schedule: (write: Promise<void>) => void;
}

/**
 * A store project's content (ADR-053): what answers a path the build does
 * not list, decided by the store's map. A Git project has none.
 */
export interface StoreContent {
  serve(request: StoreRequest): Promise<Response>;
  /**
   * The documents of the store's current map, for the MCP server;
   * `undefined` while the map cannot be read.
   */
  agentDocuments(): Promise<AgentDocuments | undefined>;
  /**
   * When Drive decides who reads (ADR-059): each document Drive is asked
   * about, short ID to Google file ID; `undefined` while the map cannot be
   * read.
   */
  driveFiles(): Promise<ReadonlyMap<string, string> | undefined>;
  /**
   * When Drive decides who reads: the short ID of the document whose
   * reader decides `path`, a canonical path, if Drive decides it.
   */
  driveDocumentAt(path: string): Promise<string | undefined>;
}

export interface WorkerContext {
  readonly map: AccessMapFile;
  readonly assets: { fetch(request: Request): Promise<Response> };
  readonly snapshot: () => Promise<DirectorySnapshot | undefined>;
  /** The stored list of machine key records, as JSON parsed from KV. */
  readonly machineKeys: () => Promise<unknown>;
  readonly secrets: WorkerSecrets;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly googleKeys: GoogleKeys;
  /** Structured events; never an address, a token or a document. */
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
  /**
   * Where readers' Drive tokens are kept, when Drive decides who reads each
   * document (ADR-059): the environment's state namespace.
   */
  readonly driveTokens?: TokenNamespace | undefined;
  /** Present when the deployment runs the MCP server and has its bindings. */
  readonly agents?: AgentContext | undefined;
  readonly state?: StateContext | undefined;
  /** Present in a store project. */
  readonly store?: StoreContent | undefined;
  /**
   * A store project's site search (ADR-053), when the deployment has the
   * index and the per-reader limit bound.
   */
  readonly siteSearch?: SiteSearchContext | undefined;
  /**
   * A store project's publisher's status (ADR-053), when the site Worker
   * binds the publisher: the status route reports the probe's age with it.
   */
  readonly publisherStatus?: (() => Promise<PublisherStatusAnswer>) | undefined;
  /**
   * Lets a write finish after the response, as `waitUntil` does. Without
   * it the write runs on, unawaited.
   */
  readonly schedule?: ((write: Promise<void>) => void) | undefined;
}

function cookies(request: Request): Map<string, string> {
  const jar = new Map<string, string>();
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) {
      jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
    }
  }
  return jar;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

/** A page a person navigates to, as opposed to a file a script fetches. */
function isNavigation(request: Request): boolean {
  const mode = request.headers.get('Sec-Fetch-Mode');
  if (mode) {
    return mode === 'navigate';
  }
  return (request.headers.get('Accept') ?? '').includes('text/html');
}

function redirect(location: string, status = 302, setCookie?: string[]) {
  const headers = new Headers({ Location: location });
  for (const value of setCookie ?? []) {
    headers.append('Set-Cookie', value);
  }
  return new Response(null, { status, headers });
}

interface Gate {
  readonly context: WorkerContext;
  readonly origin: string;
  readonly now: number;
  readonly session: SealKeys;
  readonly transaction: SealKeys;
  readonly clientId: string;
  readonly clientSecret: string;
  /**
   * Readers' Drive tokens, when Drive decides who reads (ADR-059) and the
   * deployment binds where they are kept; derived once an isolate.
   */
  readonly driveTokens: (() => Promise<DriveTokenStore>) | undefined;
  /** Readers' Drive sets, sealed in the same namespace (ADR-059). */
  readonly driveSets: (() => Promise<SealedRecords>) | undefined;
}

/** How a sign-in asks Google about Drive, when Drive decides who reads. */
interface DriveRequest {
  readonly consent: boolean;
  readonly loginHint?: string;
}

async function startSignIn(
  gate: Gate,
  url: URL,
  // Without a place to keep the token, asking for consent would be in vain.
  drive: DriveRequest | undefined = gate.driveTokens
    ? { consent: false }
    : undefined,
): Promise<Response> {
  const { map } = gate.context;
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const back = returnPath(url.searchParams.get('return'));
  const sealed = await seal(gate.transaction, {
    aud: gate.origin,
    exp: Math.floor(gate.now / 1000) + TRANSACTION_SECONDS,
    state,
    nonce,
    verifier,
    back,
    ...(drive?.consent ? { consent: true } : {}),
  });
  const domains = map.site.workspaceDomains;
  return redirect(
    authorizationUrl({
      clientId: gate.clientId,
      redirectUri: `${gate.origin}/auth/callback`,
      state,
      nonce,
      challenge: await codeChallenge(verifier),
      domainHint: domains.length === 1 ? domains[0] : undefined,
      ...(drive ? { drive } : {}),
    }),
    302,
    [
      cookie(
        `${TRANSACTION_COOKIE}${state.slice(0, 12)}`,
        sealed,
        TRANSACTION_SECONDS,
      ),
    ],
  );
}

/**
 * Keeps the reader's Drive token when Drive decides who reads (ADR-059).
 * `consent` when Google gave no refresh token, none is kept for the person,
 * and the sign-in has not asked for consent yet: it is asked once. A
 * person who refused the scope, or a token that cannot be kept, still signs
 * in, and reads no document until a later sign-in keeps one.
 */
async function keepDriveToken(
  gate: Gate,
  sub: string,
  exchange: CodeExchange,
  consentAsked: boolean,
): Promise<'kept' | 'consent' | 'none'> {
  const { log } = gate.context;
  if (gate.driveTokens === undefined) {
    // The sign-in asked for no Drive scope: there is nowhere to keep it.
    log({ event: 'drive-token-not-kept', reason: 'no state namespace' });
    return 'none';
  }
  if (!exchange.driveGranted) {
    log({ event: 'drive-scope-refused' });
    return 'none';
  }
  try {
    const tokens = await gate.driveTokens();
    if (exchange.refreshToken !== undefined) {
      await tokens.put(sub, exchange.refreshToken);
      await forgetDriveFailure(sub);
      return 'kept';
    }
    if ((await tokens.get(sub)) !== undefined) {
      await forgetDriveFailure(sub);
      return 'kept';
    }
  } catch {
    log({ event: 'drive-token-not-kept', reason: 'state namespace failed' });
    return 'none';
  }
  if (consentAsked) {
    log({ event: 'drive-token-not-kept', reason: 'no refresh token' });
    return 'none';
  }
  return 'consent';
}

async function finishSignIn(
  gate: Gate,
  request: Request,
  url: URL,
): Promise<Response> {
  const { map, log } = gate.context;
  const site = map.site.title;
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const name = `${TRANSACTION_COOKIE}${state.slice(0, 12)}`;
  // A failed sign-in also clears its transaction, so none piles up.
  const ending = (response: Response) => {
    response.headers.append('Set-Cookie', cookie(name, '', 0));
    return response;
  };
  const transaction = await unseal(
    gate.transaction,
    cookies(request).get(name),
    {
      aud: gate.origin,
      now: gate.now,
    },
  );
  if (url.searchParams.get('error')) {
    /*
     * A sign-in started to connect an assistant goes back to finish the
     * connection, which, with no session, tells the assistant it was
     * refused rather than leaving it waiting.
     */
    const back =
      transaction?.state === state
        ? returnPath(String(transaction.back ?? '/'))
        : '/';
    if (back.startsWith(`${AGENT_PATHS.connect}?`)) {
      return redirect(back, 302, [cookie(name, '', 0)]);
    }
    return ending(signInFailedPage(site, 'Google did not sign you in.'));
  }
  if (
    !transaction ||
    transaction.state !== state ||
    !code ||
    typeof transaction.nonce !== 'string' ||
    typeof transaction.verifier !== 'string'
  ) {
    return ending(
      signInFailedPage(
        site,
        'This sign-in expired or was not started on this site.',
      ),
    );
  }
  try {
    const exchange = await exchangeCode({
      fetch: gate.context.fetch,
      clientId: gate.clientId,
      clientSecret: gate.clientSecret,
      redirectUri: `${gate.origin}/auth/callback`,
      code,
      verifier: transaction.verifier,
    });
    const who = await verifyIdToken(exchange.idToken, {
      keys: gate.context.googleKeys,
      clientId: gate.clientId,
      nonce: transaction.nonce,
      domains: map.site.workspaceDomains,
      now: gate.now,
    });
    // A session is only worth issuing to someone the directory admits.
    const person = personFrom(await gate.context.snapshot(), who.sub);
    if (person === 'no-directory') {
      return ending(unavailablePage(site, NO_DIRECTORY));
    }
    if (person === 'not-in-directory') {
      log({ event: 'sign-in-refused', reason: 'not in the directory' });
      return ending(notInDirectoryPage(site));
    }
    const drive =
      map.site.driveAccess === true
        ? await keepDriveToken(
            gate,
            who.sub,
            exchange,
            transaction.consent === true,
          )
        : 'none';
    if (drive === 'kept') {
      // Ask Drive while the browser follows the redirect: the first page
      // then finds the reader's set ready, or nearly.
      gate.context.schedule?.(
        readerDriveAccess(gate, who.sub, { trigger: 'sign-in' }).then(
          () => undefined,
        ),
      );
    }
    if (drive === 'consent') {
      // Google keeps one refresh token per grant: ask for consent once more,
      // for the account just verified, and come back to the same place.
      const again = new URL('/auth/sign-in', gate.origin);
      again.searchParams.set('return', String(transaction.back ?? '/'));
      return ending(
        await startSignIn(gate, again, {
          consent: true,
          loginHint: who.email,
        }),
      );
    }
    const seconds = Math.floor(gate.now / 1000);
    const session = await seal(gate.session, {
      aud: gate.origin,
      exp: seconds + SESSION_SECONDS,
      iat: seconds,
      sub: who.sub,
      email: who.email,
    });
    log({ event: 'signed-in' });
    return redirect(returnPath(String(transaction.back ?? '/')), 302, [
      cookie(SESSION_COOKIE, session, SESSION_SECONDS),
      cookie(name, '', 0),
    ]);
  } catch (error: unknown) {
    const reason =
      error instanceof SignInError ? error.message : 'Sign-in failed.';
    log({ event: 'sign-in-failed', reason });
    return ending(signInFailedPage(site, reason));
  }
}

/** Whether a request was sent by a page of this site, not another's. */
function isSameOrigin(request: Request, origin: string): boolean {
  return (
    request.headers.get('Origin') === origin ||
    request.headers.get('Sec-Fetch-Site') === 'same-origin'
  );
}

function signOut(gate: Gate, request: Request): Response {
  if (!isSameOrigin(request, gate.origin)) {
    return new Response('Forbidden', { status: 403 });
  }
  return redirect('/auth/signed-out', 303, [cookie(SESSION_COOKIE, '', 0)]);
}

function authorizeContext(gate: Gate, oauth: AgentOAuth, request: Request) {
  const { context } = gate;
  return {
    oauth,
    site: context.map.site.title,
    signedIn: async () => {
      const reader = await identify(gate, request, await context.snapshot());
      return typeof reader === 'object' && reader.kind === 'person'
        ? { sub: reader.sub }
        : undefined;
    },
    log: context.log,
  } satisfies AuthorizeContext;
}

/**
 * What records a person's tool calls (ADR-051): nothing unless insights are
 * on and the database bound. Past the limit a call is answered as ever and
 * not recorded, and the first such call of a minute is logged.
 */
function callRecorder(
  context: WorkerContext,
  sub: string,
): McpCallRecorder | undefined {
  const { state, map, log } = context;
  if (!state || !map.site.insights.enabled) {
    return undefined;
  }
  const write = mcpCallRecorder({
    database: state.database,
    schedule: state.schedule,
    log,
  });
  return (call) => {
    const { record, dropped } = state.limits.calls.take(sub, context.now());
    if (record) {
      write(call);
    } else if (dropped === 1) {
      log({ event: 'state-record-limited', table: 'mcp_calls' });
    }
  };
}

/** The MCP server for the person a token belongs to. */
async function serveAgent(
  gate: Gate,
  agents: AgentContext,
  request: Request,
  { sub, client, accountAccess }: GrantProps & { accountAccess: boolean },
): Promise<Response> {
  const { context } = gate;
  const snapshot = await context.snapshot();
  const reader = personFrom(snapshot, sub);
  if (reader === 'no-directory') {
    return new Response(NO_DIRECTORY, { status: 503 });
  }
  if (reader === 'not-in-directory') {
    context.log({ event: 'refused', reader: 'assistant' });
    return new Response('Your account is not in the directory.', {
      status: 403,
    });
  }
  const documents = await agents.documents();
  if (documents === undefined) {
    return new Response(NO_DOCUMENTS, { status: 503 });
  }
  const stale = !snapshot || isStale(snapshot, gate.now);
  let person: Reader = reader;
  if (context.map.site.driveAccess === true && !stale) {
    // An assistant reads as its person (ADR-059): what Drive lets them open,
    // asked with their token. A stale snapshot refuses every Drive class.
    const drive = await readerDriveAccess(gate, sub, { trigger: 'agent' });
    if (drive.kind === 'no-token') {
      context.log({ event: 'refused', reader: 'assistant', reason: 'drive' });
      return new Response(DRIVE_NOT_GRANTED, { status: 403 });
    }
    if (drive.kind === 'failed') {
      return new Response(DRIVE_UNREACHABLE, { status: 503 });
    }
    person = {
      ...reader,
      groups: [...reader.groups, ...[...drive.readable].map(driveGroup)],
    };
  }
  return serveMcp(request, {
    map: documents.map,
    catalog: documents.catalog,
    reader: person,
    accountAccess,
    stale,
    origin: gate.origin,
    index: agents.index,
    log: context.log,
    now: context.now,
    client,
    record: callRecorder(context, sub),
  });
}

async function agentRoute(
  gate: Gate,
  agents: AgentContext,
  request: Request,
  url: URL,
): Promise<Response> {
  const oauth = agents.oauth(gate.origin);
  switch (url.pathname) {
    case AGENT_PATHS.authorize:
      return request.method === 'POST'
        ? answerConsent(request, authorizeContext(gate, oauth, request))
        : showConsent(request, authorizeContext(gate, oauth, request));
    case AGENT_PATHS.connect:
      return finishConnection(request, authorizeContext(gate, oauth, request));
    case AGENT_PATHS.mcp:
    case MCP_METADATA:
      return oauth.protect(request, (props, accountAccess) =>
        serveAgent(gate, agents, request, { ...props, accountAccess }),
      );
    case AGENT_PATHS.resourceMetadata:
      // Some clients look at the root; the one resource is `/mcp`. The
      // request's headers go along, so a browser client gets its CORS.
      return oauth.protect(
        new Request(`${gate.origin}${MCP_METADATA}`, {
          method: request.method,
          headers: request.headers,
        }),
        () => Promise.resolve(new Response(null, { status: 404 })),
      );
    default:
      return oauth.serve(request);
  }
}

type Identified = Reader | 'no-directory' | 'not-in-directory' | undefined;

/**
 * The reader of a document Drive decides (ADR-059), as the publisher names
 * it: a group no directory or machine key can hold.
 */
const DRIVE_GROUP = driveReader('');
const driveGroup = driveReader;

/** Whether this isolate has said its deployment keeps no Drive tokens. */
let notConfiguredLogged = false;

const DRIVE_UNREACHABLE =
  'Google Drive could not be asked which documents you can open. Try again in a minute.';
const DRIVE_NOT_GRANTED =
  'The site cannot see your Google Drive, so it shows you no document. Sign in to the site and allow it; if Google does not offer to, ask an administrator to allow the site.';

/**
 * The documents Drive lets a signed-in person open (ADR-059), or why none:
 * no token kept, or Drive unreachable. Fails closed.
 */
async function readerDriveAccess(
  gate: Gate,
  sub: string,
  how: { document?: string | undefined; trigger?: DriveTrigger } = {},
): Promise<DriveAccess> {
  const { context } = gate;
  if (gate.driveTokens === undefined || context.store === undefined) {
    // A deployment that cannot keep tokens: signing in again would not help.
    if (!notConfiguredLogged) {
      notConfiguredLogged = true;
      context.log({ event: 'drive-check', outcome: 'not-configured' });
    }
    return { kind: 'failed' };
  }
  try {
    const files = await context.store.driveFiles();
    if (files === undefined) {
      context.log({ event: 'drive-check', outcome: 'store-unavailable' });
      return { kind: 'failed' };
    }
    return await driveAccess({
      sub,
      files,
      tokens: await gate.driveTokens(),
      sets: await gate.driveSets?.().catch(() => undefined),
      clientId: gate.clientId,
      clientSecret: gate.clientSecret,
      fetch: context.fetch,
      now: gate.now,
      schedule: context.schedule,
      log: context.log,
      document: how.document,
      trigger: how.trigger,
    });
  } catch {
    context.log({ event: 'drive-check', outcome: 'failed' });
    return { kind: 'failed' };
  }
}

/**
 * Readers' sealed records, derived once per namespace, purpose and secret
 * in an isolate rather than on every request: HKDF is not free.
 */
const sealedStores = new WeakMap<
  TokenNamespace,
  Map<string, Promise<SealedRecords>>
>();

function sealedFor(
  namespace: TokenNamespace,
  purpose: RecordPurpose,
  secret: string,
  previousSecret: string | undefined,
): Promise<SealedRecords> {
  let byKey = sealedStores.get(namespace);
  if (byKey === undefined) {
    byKey = new Map();
    sealedStores.set(namespace, byKey);
  }
  const name = `${purpose.prefix}\n${secret}\n${previousSecret ?? ''}`;
  let found = byKey.get(name);
  if (found === undefined) {
    found = sealedRecords(namespace, purpose, secret, previousSecret);
    // A secret too short is refused again on the next request, not kept.
    found.catch(() => byKey.delete(name));
    byKey.set(name, found);
  }
  return found;
}

/** Where a person asks Drive again which documents they can open. */
const DRIVE_RECHECK_PATH = '/auth/drive-recheck';

/**
 * Asks Drive again, at a person's request, which documents they can open,
 * and goes back to the page they were on. A form of this site's pages sends
 * it; Drive is asked at most once a minute for each reader.
 */
async function recheckDrive(
  gate: Gate,
  request: Request,
  reader: Reader,
): Promise<Response> {
  const site = gate.context.map.site.title;
  if (request.method !== 'POST') {
    // A sign-in that began at the form comes back here: home, not a dead end.
    return redirect('/', 303);
  }
  if (reader.kind !== 'person' || !isSameOrigin(request, gate.origin)) {
    return new Response('Forbidden', { status: 403 });
  }
  const form = await request.formData().catch(() => undefined);
  const back = returnPath(String(form?.get('return') ?? '/'));
  const drive = await readerDriveAccess(gate, reader.sub, {
    trigger: 'recheck',
  });
  if (drive.kind === 'no-token') {
    return driveNotGrantedPage(site, back);
  }
  if (drive.kind === 'failed') {
    return unavailablePage(site, DRIVE_UNREACHABLE);
  }
  return redirect(back, 303);
}

/**
 * A person signed in with Google, as the directory has them: the one place
 * the site, its sign-in and the MCP server decide who a `sub` is.
 */
function personFrom(
  snapshot: DirectorySnapshot | undefined,
  sub: string,
): Reader | 'no-directory' | 'not-in-directory' {
  if (!snapshot) {
    return 'no-directory';
  }
  if (!isActive(snapshot, sub)) {
    return 'not-in-directory';
  }
  return { kind: 'person', sub, groups: groupsOf(snapshot, sub) };
}

async function identify(
  gate: Gate,
  request: Request,
  snapshot: DirectorySnapshot | undefined,
): Promise<Identified> {
  const { map } = gate.context;
  const key = presentedKey(request);
  if (key) {
    const record = await findMachineKey(
      key,
      parseMachineKeys(await gate.context.machineKeys()),
      gate.now,
    );
    return record
      ? {
          kind: 'machine',
          name: record.name,
          // Neither an admin group nor a Drive reader, which only Drive names.
          groups: record.groups.filter(
            (group) =>
              !map.admins.includes(group) && !group.startsWith(DRIVE_GROUP),
          ),
        }
      : undefined;
  }
  const claims = await unseal(
    gate.session,
    cookies(request).get(SESSION_COOKIE),
    {
      aud: gate.origin,
      now: gate.now,
    },
  );
  if (!claims || typeof claims.sub !== 'string' || claims.sub.length === 0) {
    return undefined;
  }
  return personFrom(snapshot, claims.sub);
}

/**
 * The address a person signed in with, read back from their own session. The
 * directory holds no addresses (ADR-040), so the session is the one place it
 * is kept; it is answered to that person and never logged.
 */
async function sessionEmail(
  gate: Gate,
  request: Request,
): Promise<string | undefined> {
  const claims = await unseal(
    gate.session,
    cookies(request).get(SESSION_COOKIE),
    { aud: gate.origin, now: gate.now },
  );
  return typeof claims?.email === 'string' && claims.email.length > 0
    ? claims.email
    : undefined;
}

export async function handle(
  request: Request,
  context: WorkerContext,
): Promise<Response> {
  return withTransportSecurity(await route(request, context));
}

async function route(
  request: Request,
  context: WorkerContext,
): Promise<Response> {
  const { map } = context;
  const url = new URL(request.url);
  const environment = environmentOf(map, url.hostname);
  if (!environment) {
    return new Response('Misdirected request', { status: 421 });
  }
  // Nothing is read, a key included, before the connection is private.
  if (url.protocol !== 'https:') {
    return isNavigation(request)
      ? redirect(`${environment.origin}${url.pathname}${url.search}`, 308)
      : new Response('HTTPS required', { status: 403 });
  }
  if (environment.visibility === 'public') {
    return withPublicPolicy(
      await context.assets.fetch(new Request(request, { redirect: 'manual' })),
      url.pathname,
    );
  }

  const site = map.site.title;
  const noStore = (response: Response) =>
    withPolicy(response, { path: url.pathname, policy: 'no-store', map });

  /*
   * The brand icons are the one exception to sign-in (ADR-052): an
   * assistant's connector list fetches them without a session. Each is
   * matched by its exact path, as the build listed it.
   */
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    map.site.icons?.some((icon) => icon.path === url.pathname)
  ) {
    return serveFile(context, environment.origin, request, url.pathname);
  }

  const agents = map.site.mcp === true ? context.agents : undefined;
  const agentMethods = agents ? AGENT_ROUTES[url.pathname] : undefined;
  const isSignOut = url.pathname === '/auth/sign-out';
  const isSearchReport = url.pathname === INSIGHTS_SEARCH_ROUTE;
  const isDriveRecheck =
    map.site.driveAccess === true && url.pathname === DRIVE_RECHECK_PATH;
  if (agentMethods) {
    if (!agentMethods.includes(request.method)) {
      return noStore(
        new Response('Method not allowed', {
          status: 405,
          headers: { Allow: agentMethods.join(', ') },
        }),
      );
    }
  } else if (
    !(request.method === 'GET' || request.method === 'HEAD') &&
    !(
      request.method === 'POST' &&
      (isSignOut || isSearchReport || isDriveRecheck)
    )
  ) {
    return noStore(
      new Response('Method not allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      }),
    );
  }

  const { sessionSecret, googleClientId, googleClientSecret } = context.secrets;
  if (
    !sessionSecret ||
    !googleClientId ||
    !googleClientSecret ||
    map.site.workspaceDomains.length === 0
  ) {
    return noStore(
      unavailablePage(site, 'Sign-in is not configured for this site yet.'),
    );
  }
  const now = context.now();
  const gate: Gate = {
    context,
    origin: environment.origin,
    now,
    session: await sealKeys(
      'session',
      sessionSecret,
      context.secrets.previousSessionSecret,
    ),
    transaction: await sealKeys(
      'sign-in',
      sessionSecret,
      context.secrets.previousSessionSecret,
    ),
    clientId: googleClientId,
    clientSecret: googleClientSecret,
    driveTokens:
      map.site.driveAccess === true && context.driveTokens !== undefined
        ? () =>
            sealedFor(
              context.driveTokens as TokenNamespace,
              DRIVE_TOKENS,
              sessionSecret,
              context.secrets.previousSessionSecret,
            )
        : undefined,
    driveSets:
      map.site.driveAccess === true && context.driveTokens !== undefined
        ? () =>
            sealedFor(
              context.driveTokens as TokenNamespace,
              DRIVE_SETS,
              sessionSecret,
              context.secrets.previousSessionSecret,
            )
        : undefined,
  };

  if (agents && agentMethods) {
    return withPolicy(await agentRoute(gate, agents, request, url), {
      path: url.pathname,
      policy: 'no-store',
      map,
      // Only the consent page writes its own policy, for where its form leads.
      ownPolicy: url.pathname === AGENT_PATHS.authorize,
    });
  }

  switch (url.pathname) {
    case '/auth/sign-in':
      return noStore(await startSignIn(gate, url));
    case '/auth/callback':
      return noStore(await finishSignIn(gate, request, url));
    case '/auth/sign-out':
      if (request.method !== 'POST') {
        return noStore(new Response('Method not allowed', { status: 405 }));
      }
      return noStore(signOut(gate, request));
    case '/auth/signed-out':
      return noStore(signedOutPage(site));
  }

  const snapshot = await context.snapshot();
  const identified = await identify(gate, request, snapshot);
  if (identified === 'no-directory') {
    return noStore(unavailablePage(site, NO_DIRECTORY));
  }
  if (identified === 'not-in-directory') {
    return noStore(
      isNavigation(request)
        ? notInDirectoryPage(site)
        : new Response('Your account is not in the directory.', {
            status: 403,
          }),
    );
  }
  if (!identified) {
    if (isNavigation(request)) {
      const back = encodeURIComponent(`${url.pathname}${url.search}`);
      return noStore(redirect(`/auth/sign-in?return=${back}`));
    }
    return noStore(
      new Response('Sign in to read this site.', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Bearer' },
      }),
    );
  }
  let reader: Reader = identified;
  if (isDriveRecheck) {
    return noStore(await recheckDrive(gate, request, reader));
  }
  const stale = !snapshot || isStale(snapshot, now);
  const checked = canonicalPath(url);
  if (
    reader.kind === 'person' &&
    map.site.driveAccess === true &&
    // A stale snapshot refuses every Drive class; the site's own assets
    // need no Drive.
    !stale &&
    // A path that is not one answers 400 below, without Drive.
    checked !== undefined &&
    map.files[checked] !== PLATFORM_FILE
  ) {
    // A request for a document the reader's set has not settled waits
    // for Drive's answer about it; any other is answered from the set.
    const document = await context.store
      ?.driveDocumentAt(checked)
      .catch(() => undefined);
    const drive = await readerDriveAccess(gate, reader.sub, { document });
    if (drive.kind === 'checked') {
      reader = {
        ...reader,
        groups: [...reader.groups, ...[...drive.readable].map(driveGroup)],
      };
    } else if (isNavigation(request) && !isAdmin(map, reader)) {
      // The reader reads no document: say why rather than list nothing. An
      // admin still opens the admin pages, which need no Drive.
      return noStore(
        drive.kind === 'no-token'
          ? driveNotGrantedPage(site, `${url.pathname}${url.search}`)
          : unavailablePage(site, DRIVE_UNREACHABLE),
      );
    }
  }

  if (isSearchReport) {
    // Sent by a person's page on this site: never by a machine, or another site.
    if (request.method !== 'POST') {
      return noStore(
        new Response('Method not allowed', {
          status: 405,
          headers: { Allow: 'POST' },
        }),
      );
    }
    if (reader.kind !== 'person' || !isSameOrigin(request, gate.origin)) {
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    return noStore(
      await siteSearchAnswer({
        request,
        map,
        reader,
        stale,
        origin: gate.origin,
        documents: async () => context.store?.agentDocuments(),
        state: context.state,
        now,
        log: context.log,
      }),
    );
  }

  if (url.pathname === CLASSES_ROUTE) {
    return noStore(
      Response.json({ bundles: readableBundles(map, reader, stale) }),
    );
  }
  if (url.pathname === READER_ROUTE) {
    // The header: a person's own address, and whether the admins' pages, such
    // as content health, open for them. It decides nothing: they do.
    if (reader.kind !== 'person') {
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    return noStore(
      Response.json({
        email: (await sessionEmail(gate, request)) ?? null,
        admin: mayRead(map, reader, ADMINS_CLASS, stale),
      }),
    );
  }
  if (url.pathname === PUBLISHER_STATUS_ROUTE && context.publisherStatus) {
    // Times and counts only: an admin, or a machine key a monitor holds.
    if (!(reader.kind === 'machine' || isAdmin(map, reader))) {
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    return noStore(Response.json(await context.publisherStatus()));
  }
  if (url.pathname === SEARCH_STATUS_ROUTE && context.store && map.siteSearch) {
    // Two words, never a document: an admin, or the key a deploy checks with.
    if (!(reader.kind === 'machine' || isAdmin(map, reader))) {
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    // It costs a search, as the route below does: GET only.
    if (request.method !== 'GET') {
      return noStore(
        new Response(null, { status: 405, headers: { Allow: 'GET' } }),
      );
    }
    const { store } = context;
    return noStore(
      Response.json(
        await checkSearch({
          map,
          origin: gate.origin,
          search: context.siteSearch,
          documents: () => store.agentDocuments(),
          database: context.state?.database,
          now,
          log: context.log,
        }),
      ),
    );
  }
  if (url.pathname === STATUS_ROUTE) {
    if (!isAdmin(map, reader)) {
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    // The publisher may take its whole timeout: ask it beside the keys.
    const [keys, publisher] = await Promise.all([
      context.machineKeys(),
      context.publisherStatus?.(),
    ]);
    const directory = directoryStatus(
      map,
      snapshot,
      parseMachineKeys(keys),
      now,
    );
    return noStore(
      Response.json(publisher ? { ...directory, publisher } : directory),
    );
  }

  if (url.pathname === INSIGHTS_ROUTE) {
    // Decided as an admins page is: never while the snapshot is stale.
    if (!mayRead(map, reader, ADMINS_CLASS, stale)) {
      context.log({ event: 'refused', reader: reader.kind, stale });
      return noStore(new Response('Forbidden', { status: 403 }));
    }
    return noStore(
      await insightsAnswer({
        map,
        database: context.state?.database,
        log: context.log,
      }),
    );
  }

  if (url.pathname === SITE_SEARCH_ROUTE && context.store && map.siteSearch) {
    // A search costs the reader's limit and the index's budget: GET only.
    if (request.method !== 'GET') {
      return noStore(
        new Response(null, { status: 405, headers: { Allow: 'GET' } }),
      );
    }
    const { store } = context;
    return noStore(
      context.siteSearch
        ? await storeSearchAnswer({
            url,
            map,
            reader,
            stale,
            origin: gate.origin,
            search: context.siteSearch,
            documents: () => store.agentDocuments(),
            log: context.log,
          })
        : new Response('Search is not configured for this site yet.', {
            status: 503,
          }),
    );
  }

  const path = canonicalPath(url);
  if (path === undefined) {
    return noStore(new Response('Bad request', { status: 400 }));
  }
  const fileClass = map.files[path];
  if (fileClass === undefined && !path.endsWith('/')) {
    const directory = map.files[`${path}/`];
    if (directory !== undefined && mayRead(map, reader, directory, stale)) {
      return noStore(redirect(`${sitePath(path)}/${url.search}`, 308));
    }
  }
  if (fileClass === undefined) {
    // When Drive decides, a page a person cannot open is one they may just
    // have been given: say so, and offer to ask Drive again. The same page
    // answers an address that names nothing, so it tells nothing.
    const notFound =
      map.site.driveAccess === true &&
      reader.kind === 'person' &&
      isNavigation(request)
        ? () =>
            Promise.resolve(
              noStore(driveNotFoundPage(site, `${url.pathname}${url.search}`)),
            )
        : () => notFoundPage(context, environment.origin);
    return context.store
      ? context.store.serve({
          request,
          url,
          path,
          reader,
          stale,
          notFound,
          schedule: context.schedule ?? (() => undefined),
        })
      : notFound();
  }
  if (!mayRead(map, reader, fileClass, stale)) {
    context.log({ event: 'refused', reader: reader.kind, stale });
    return noStore(
      isNavigation(request)
        ? refusalPage(site, groupsFor(map, fileClass))
        : new Response('Forbidden', { status: 403 }),
    );
  }

  return serveFile(context, environment.origin, request, path);
}

/**
 * The site's 404 page, asked for by its canonical address: with
 * `auto-trailing-slash`, `/404.html` answers a redirect to `/404`, which the
 * gate does not follow. A store without that handling answers `/404` with
 * the same page through its 404 handling.
 */
async function notFoundPage(
  context: WorkerContext,
  origin: string,
): Promise<Response> {
  const missing = await context.assets.fetch(
    new Request(new URL('/404', origin), { redirect: 'manual' }),
  );
  const page = missing.ok || missing.status === 404;
  return withPolicy(
    page
      ? new Response(missing.body, { status: 404, headers: missing.headers })
      : new Response('Not found', { status: 404 }),
    { path: '/404.html', policy: 'content', map: context.map },
  );
}

/**
 * The one file a canonical path names, once it has been judged: by that
 * path, never by forwarding the incoming request.
 */
async function serveFile(
  context: WorkerContext,
  origin: string,
  request: Request,
  path: string,
): Promise<Response> {
  const { map } = context;
  const headers = new Headers();
  for (const name of ['If-None-Match', 'If-Modified-Since', 'Range']) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  /*
   * The file judged is the file served: a redirect from the asset store —
   * a `_redirects` rule, say — would hand over another file's bytes under
   * this path's class, so it is never followed.
   */
  // With `auto-trailing-slash` the store serves `x.html` at `/x` and answers
  // `/x.html` with a redirect, so a file is fetched by its canonical address.
  const stored = /[^/]\.html$/u.test(path)
    ? path.slice(0, -'.html'.length)
    : path;
  const response = await context.assets.fetch(
    new Request(new URL(sitePath(stored), origin), {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'manual',
    }),
  );
  if (
    response.status >= 300 &&
    response.status < 400 &&
    response.status !== 304
  ) {
    context.log({ event: 'asset-redirect-refused' });
    return withPolicy(
      new Response('The file could not be served.', { status: 500 }),
      { path, policy: 'no-store', map },
    );
  }
  return withPolicy(response, { path, policy: cachePolicyFor(path), map });
}
