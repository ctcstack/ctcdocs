/**
 * The platform's Worker for a private deployment (ADR-038): the Cloudflare
 * side of the web-standard gate in `handler.ts`, which each mode's entry
 * point builds (`index.ts` for a Git project, `store/index.ts` for a store
 * project, ADR-053).
 *
 * Only this file knows it runs on Cloudflare: the asset binding, the KV
 * namespace holding the directory snapshot and the machine keys, and the
 * secrets; and, for the MCP server (ADR-041), the OAuth library, whose
 * records share that namespace, a Git project's bucket of documents and the
 * AI Search instance, which in a store project indexes its content bucket
 * (ADR-053); and, for insights (ADR-051), the database of operational state
 * (ADR-050). A Git project's schedule keeps that bucket in step with the
 * build, reports last week and deletes the records the database no longer
 * keeps; a store project has no schedule here, its publisher's cron does
 * that upkeep.
 */
import builtMap from 'ctcdocs-access-map';

import type { AccessMapFile } from './access-map.js';
import { tokenNamespace, type KeyValueNamespace } from './drive-tokens.js';
import { driveSetCache, type DriveSetCache } from './drive-access.js';
import { agentOAuth, type ExecutionContextLike } from './agents/oauth.js';
import {
  gitCatalog,
  type DocumentIndex,
  type DocumentStore,
} from './agents/documents.js';
import { searchFilter, type SearchFilter } from './agents/search-filter.js';
import { publishDocuments } from './agents/publish.js';
import { handle, type AgentContext, type StoreContent } from './handler.js';
import { maintainState } from './insights/schedule.js';
import {
  readPublisherStatus,
  type PublisherBinding,
} from './publisher-status.js';
import { MACHINE_KEYS_KEY } from './machine-keys.js';
import type { SiteSearchContext } from './search/site-search.js';
import { GoogleKeys } from './oidc.js';
import {
  isSnapshot,
  SNAPSHOT_KEY,
  type DirectorySnapshot,
} from './snapshot.js';
import type { StateDatabase } from './state/database.js';
import { RecordLimit, SITE_SEARCHES_PER_MINUTE } from './state/limit.js';

/** The part of an AI Search instance binding the Worker uses. */
interface AiSearch {
  search(request: {
    query: string;
    ai_search_options: {
      retrieval: {
        max_num_results: number;
        match_threshold: number;
        keyword_match_mode: 'and' | 'or';
        context_expansion: number;
        filters?: SearchFilter;
      };
      reranking: { enabled: boolean; model: string; match_threshold: number };
    };
  }): Promise<{
    chunks?: {
      text?: string;
      item: { key: string; metadata?: Record<string, unknown> };
      scoring_details?: { reranking_score?: number };
    }[];
  }>;
  readonly jobs: { create(): Promise<unknown> };
}

export interface SiteEnv {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
  readonly KB_STATE: {
    get(key: string, type: 'json' | 'text'): Promise<unknown>;
    /** Written to only for readers' Drive tokens (ADR-059). */
    put?(key: string, value: string): Promise<void>;
    delete?(key: string): Promise<void>;
  };
  /**
   * Bound only by a local run (`ctcdocs-store-dev`), whose state namespace
   * is the environment's own, read remotely: the OAuth library's records
   * and readers' Drive tokens then stay on the machine. A deployment binds none, and validation
   * refuses one.
   */
  readonly OAUTH_KV?: unknown;
  readonly KB_DOCUMENTS?: DocumentStore;
  readonly KB_SEARCH?: AiSearch;
  readonly KB_STATE_DB?: StateDatabase;
  /**
   * A store project's publisher (ADR-053), bound as a service: the status
   * route reports its probe's age.
   */
  readonly PUBLISHER?: PublisherBinding;
  /** A store project's limit on each reader's site searches (ADR-053). */
  readonly SEARCH_LIMIT?: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  readonly SESSION_SECRET?: string;
  readonly SESSION_SECRET_PREVIOUS?: string;
}

const accessMap: AccessMapFile = builtMap;

/** The Cache API, where readers' Drive sets are shared (ADR-059). */
function driveSets(): DriveSetCache | undefined {
  const cache = (
    globalThis as {
      caches?: { default?: Parameters<typeof driveSetCache>[0] };
    }
  ).caches?.default;
  return cache ? driveSetCache(cache) : undefined;
}

/** The snapshot and the machine keys are read at most once a minute per isolate. */
const STATE_CACHE_MS = 60_000;
let cached: { at: number; value: DirectorySnapshot | undefined } | undefined;
let cachedKeys: { at: number; value: unknown } | undefined;

/** Records of use one person writes a minute, in this isolate (ADR-051). */
const recordLimits = {
  calls: new RecordLimit(),
  searches: new RecordLimit(SITE_SEARCHES_PER_MINUTE),
};

const googleKeys = new GoogleKeys(
  (input, init) => fetch(input, init),
  () => Date.now(),
);

const log = (event: Readonly<Record<string, unknown>>) =>
  console.log(JSON.stringify(event));

/** A filter AI Search accepts: none rather than an empty one. */
const withFilter = (filters: SearchFilter) =>
  Object.keys(filters).length > 0 ? { filters } : {};

function documentIndex(search: AiSearch): DocumentIndex {
  return {
    // As the project's `mcp.search` says (ADR-042).
    search: async (query, classes, settings, restriction) => {
      const response = await search.search({
        query,
        ai_search_options: {
          retrieval: {
            max_num_results: settings.chunks,
            match_threshold: settings.vectorThreshold,
            keyword_match_mode: settings.keywordMatch,
            context_expansion: settings.contextChunks,
            // Within AI Search's limits; the Worker judges every chunk anyway.
            ...withFilter(
              searchFilter(classes.all, classes.readable, restriction),
            ),
          },
          reranking: {
            enabled: settings.reranking.enabled,
            model: settings.reranking.model,
            match_threshold: settings.reranking.threshold,
          },
        },
      });
      return (response.chunks ?? []).map((chunk) => {
        const cls = chunk.item.metadata?.class;
        const score = chunk.scoring_details?.reranking_score;
        return {
          key: chunk.item.key,
          text: chunk.text ?? '',
          class: typeof cls === 'string' ? cls : undefined,
          score: typeof score === 'number' ? score : undefined,
        };
      });
    },
    sync: async () => {
      await search.jobs.create();
    },
  };
}

/**
 * The MCP server's parts, when the deployment runs it and has its bindings:
 * a Git project reads its documents from the bucket the schedule fills, a
 * store project from its content bucket, by its map (ADR-053).
 */
function agentsFor(
  env: SiteEnv,
  ctx: ExecutionContextLike,
  store: StoreContent | undefined,
): AgentContext | undefined {
  const { KB_STATE, KB_DOCUMENTS, KB_SEARCH, OAUTH_KV } = env;
  if (accessMap.site.mcp !== true || !KB_SEARCH) {
    return undefined;
  }
  let documents: AgentContext['documents'];
  if (store) {
    documents = () => store.agentDocuments();
  } else if (KB_DOCUMENTS) {
    const catalog = gitCatalog(accessMap, KB_DOCUMENTS);
    documents = () => Promise.resolve({ map: accessMap, catalog });
  } else {
    return undefined;
  }
  return {
    oauth: (origin) =>
      agentOAuth({
        // The OAuth library's records share the state namespace: its keys
        // are its own prefixes, which name no key the gate reads.
        env: { OAUTH_KV: OAUTH_KV ?? KB_STATE },
        ctx,
        origin,
        site: accessMap.site.title,
        log,
      }),
    documents,
    index: documentIndex(KB_SEARCH),
  };
}

/**
 * A store project's site search, when it has the index and the limit bound:
 * the index is needed whether the MCP server runs or not (ADR-053).
 */
function siteSearchFor(env: SiteEnv): SiteSearchContext | undefined {
  const { KB_SEARCH, SEARCH_LIMIT } = env;
  if (!accessMap.siteSearch || !KB_SEARCH || !SEARCH_LIMIT) {
    return undefined;
  }
  return {
    index: documentIndex(KB_SEARCH),
    allow: async (key) => (await SEARCH_LIMIT.limit({ key })).success,
  };
}

export interface SiteWorkerOptions<E extends SiteEnv> {
  /** A store project's content, built once an isolate from its bindings. */
  readonly store?: (env: E, map: AccessMapFile) => StoreContent;
}

/** The site Worker's handlers, for a project of either mode. */
export function siteWorker<E extends SiteEnv = SiteEnv>(
  options: SiteWorkerOptions<E> = {},
) {
  let store: StoreContent | undefined;
  return {
    async fetch(
      request: Request,
      env: E,
      ctx: ExecutionContextLike,
    ): Promise<Response> {
      if (options.store) {
        store ??= options.store(env, accessMap);
      }
      return handle(request, {
        map: accessMap,
        assets: env.ASSETS,
        snapshot: async () => {
          const now = Date.now();
          if (!cached || now - cached.at > STATE_CACHE_MS) {
            const value = await env.KB_STATE.get(SNAPSHOT_KEY, 'json');
            cached = { at: now, value: isSnapshot(value) ? value : undefined };
          }
          return cached.value;
        },
        machineKeys: async () => {
          const now = Date.now();
          if (!cachedKeys || now - cachedKeys.at > STATE_CACHE_MS) {
            cachedKeys = {
              at: now,
              value: await env.KB_STATE.get(MACHINE_KEYS_KEY, 'json'),
            };
          }
          return cachedKeys.value;
        },
        secrets: {
          googleClientId: env.GOOGLE_CLIENT_ID,
          googleClientSecret: env.GOOGLE_CLIENT_SECRET,
          sessionSecret: env.SESSION_SECRET,
          previousSessionSecret: env.SESSION_SECRET_PREVIOUS,
        },
        fetch: (input, init) => fetch(input, init),
        now: () => Date.now(),
        googleKeys,
        log,
        // A local run binds the environment's namespace remotely, and a
        // namespace of its own as OAUTH_KV: tokens it is given stay there.
        driveTokens: accessMap.site.driveAccess
          ? tokenNamespace(
              (env.OAUTH_KV as KeyValueNamespace | undefined) ?? env.KB_STATE,
            )
          : undefined,
        driveSets: accessMap.site.driveAccess ? driveSets() : undefined,
        agents: agentsFor(env, ctx, store),
        state: env.KB_STATE_DB
          ? {
              database: env.KB_STATE_DB,
              schedule: (write) => ctx.waitUntil(write),
              limits: recordLimits,
            }
          : undefined,
        store,
        siteSearch: store ? siteSearchFor(env) : undefined,
        publisherStatus:
          store && env.PUBLISHER
            ? () => readPublisherStatus(env.PUBLISHER as PublisherBinding)
            : undefined,
        schedule: (write) => ctx.waitUntil(write),
      });
    },

    /**
     * A Git project's schedule: reports last week, deletes the records of use
     * past their retention, and publishes the build's documents for the MCP
     * server when it has changed. A store project's publisher does the
     * upkeep, so a store site's cron, if one is left, does nothing.
     */
    async scheduled(
      _controller: unknown,
      env: SiteEnv,
      ctx: ExecutionContextLike,
    ): Promise<void> {
      if (options.store !== undefined) {
        return;
      }
      ctx.waitUntil(
        maintainState({
          insights: accessMap.site.insights,
          database: env.KB_STATE_DB,
          now: Date.now(),
          log,
        }),
      );
      const origin = Object.values(accessMap.site.environments)[0]?.origin;
      if (
        accessMap.site.mcp !== true ||
        !env.KB_DOCUMENTS ||
        !env.KB_SEARCH ||
        !origin
      ) {
        return;
      }
      ctx.waitUntil(
        publishDocuments({
          map: accessMap,
          assets: env.ASSETS,
          store: env.KB_DOCUMENTS,
          index: documentIndex(env.KB_SEARCH),
          origin,
          log,
        }).catch((error: unknown) => {
          log({
            event: 'agents-publish-failed',
            error: error instanceof Error ? error.name : 'unknown',
          });
        }),
      );
    },
  };
}
