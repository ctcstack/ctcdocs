/**
 * Whether a store project's search finds a document it holds, and whether
 * its database takes a record of use (ADR-053), asked once after a deploy.
 *
 * Both fail without a sound for a reader: a search whose passages are all
 * refused answers "nothing found", and a record the schema refuses is
 * dropped and logged. No reader's account is at hand after a deploy, and a
 * machine key opens no document where Drive decides who reads (ADR-059), so
 * the Worker asks its own search for the least recently changed Google Doc,
 * which the index should have had longest, as someone who may open it. The
 * answer says how it went and never names the document. Web-standard only.
 */
import type { AccessMapFile } from '../access-map.js';
import type { CatalogDocument } from '../agents/documents.js';
import { groupsFor, mayRead, recordedClasses, type Reader } from '../decide.js';
import type { AgentDocuments } from '../handler.js';
import type { StateDatabase } from '../state/database.js';
import { mcpCallStatement } from '../state/mcp-calls.js';
import { failureMessage, type StateLog } from '../state/record.js';
import { siteSearchStatement } from '../state/site-searches.js';
import {
  SITE_QUERY_CHARACTERS,
  storeSearchAnswer,
  type SiteSearchContext,
  type SiteSearchHit,
} from './site-search.js';

export interface SearchCheck {
  /** `none` when the site holds no Google Doc to look for. */
  readonly search: 'found' | 'missed' | 'unavailable' | 'none';
  /** `off` when the project records no use. */
  readonly records: 'taken' | 'refused' | 'off';
}

/** The name the check searches, is limited and records under. */
const CHECK = 'deploy-check';

interface Context {
  readonly map: AccessMapFile;
  readonly origin: string;
  /** Undefined when the index or the limit is not bound. */
  readonly search: SiteSearchContext | undefined;
  readonly documents: () => Promise<AgentDocuments | undefined>;
  readonly database: StateDatabase | undefined;
  readonly now: number;
  readonly log: StateLog;
}

/** A reader who may open what the document's own readers may, or no document. */
function readerOf(map: AccessMapFile, document?: CatalogDocument): Reader {
  return {
    kind: 'machine',
    name: CHECK,
    groups: document ? groupsFor(map, document.class) : [],
  };
}

/** The least recently changed Google Doc that anyone but admins may open. */
function oldestDocument({
  map,
  catalog,
}: AgentDocuments): CatalogDocument | undefined {
  let oldest: { document: CatalogDocument; modified: string } | undefined;
  for (const document of catalog.documents.values()) {
    const { modified } = document;
    if (
      document.format === 'doc' &&
      modified !== null &&
      (oldest === undefined || modified < oldest.modified) &&
      mayRead(map, readerOf(map, document), document.class, false)
    ) {
      oldest = { document, modified };
    }
  }
  return oldest?.document;
}

/**
 * Any document found will do: the reader may open one alone where Drive
 * decides, and where folder rules do, others of its class may well rank
 * above it.
 */
async function searchFinds(
  { map, origin, search, log }: Context,
  held: AgentDocuments | undefined,
  document: CatalogDocument | undefined,
): Promise<SearchCheck['search']> {
  if (!held || !search) {
    return 'unavailable';
  }
  if (!document) {
    return 'none';
  }
  const url = new URL(origin);
  url.searchParams.set('q', document.title.slice(0, SITE_QUERY_CHARACTERS));
  const answer = await storeSearchAnswer({
    url,
    map,
    reader: readerOf(held.map, document),
    stale: false,
    origin,
    search,
    documents: () => Promise.resolve(held),
    log,
  });
  if (!answer.ok) {
    return 'unavailable';
  }
  const { results } = (await answer.json()) as {
    results: readonly SiteSearchHit[];
  };
  return results.length > 0 ? 'found' : 'missed';
}

/**
 * Writes one record of each kind, naming the classes a real one would, and
 * deletes it in the same transaction, so no report ever counts one. An
 * assistant's call is recorded by the store's map, a site search by the
 * build's.
 */
async function recordsTaken(
  { map, database, now, log }: Context,
  held: AgentDocuments | undefined,
  document: CatalogDocument | undefined,
): Promise<SearchCheck['records']> {
  if (!map.site.insights.enabled) {
    return 'off';
  }
  if (!database) {
    return 'refused';
  }
  const at = new Date(now).toISOString();
  const store = held?.map ?? map;
  const reader = readerOf(store, document);
  try {
    await database.batch([
      mcpCallStatement(database, {
        at,
        tool: 'search',
        query: CHECK,
        narrowed: false,
        classes: recordedClasses(store, reader, false),
        client: CHECK,
        results: 0,
        topScore: null,
        documents: [],
        fetched: null,
        characters: 0,
        latencyMs: 0,
        stale: false,
      }),
      database
        .prepare('DELETE FROM mcp_calls WHERE at = ? AND client = ?')
        .bind(at, CHECK),
      siteSearchStatement(database, {
        at,
        query: CHECK,
        classes: recordedClasses(map, reader, false),
        results: 0,
        opened: null,
      }),
      database
        .prepare('DELETE FROM site_searches WHERE at = ? AND query = ?')
        .bind(at, CHECK),
    ]);
    return 'taken';
  } catch (error: unknown) {
    log({ event: 'state-check-failed', error: failureMessage(error) });
    return 'refused';
  }
}

export async function checkSearch(context: Context): Promise<SearchCheck> {
  const held = await context.documents().catch(() => undefined);
  const document = held && oldestDocument(held);
  const [search, records] = await Promise.all([
    searchFinds(context, held, document),
    recordsTaken(context, held, document),
  ]);
  return { search, records };
}
