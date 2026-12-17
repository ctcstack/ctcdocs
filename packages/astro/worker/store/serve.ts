/**
 * A store project's content, served by the gate (ADR-053).
 *
 * A path the build does not list is looked up in the store's map, decided
 * against the reader's groups as the build's files are (`decide.ts`), and
 * answered from the bucket. A document the reader may not read answers as
 * an unknown address does, so no response names it or the groups that may
 * read it. With no map, or one kept past its grace, the store admits no one.
 *
 * A document's page is the build's shell of its kind with the parts the
 * publish rendered (`page.ts`) and the navigation its reader may read
 * (`navigation.ts`); until they are rendered, its address answers as
 * unknown. A folder's page is its shell with the rows its reader may read
 * (`listing.ts`), and answers as unknown to a reader who may read none of
 * the documents below it. A file is sent by the one byte range a request
 * asks for. Web-standard only.
 */
import {
  driveReader,
  htmlKey,
  reportKey,
  sha256Hex,
} from '@ctcstack/ctcdocs-sync/store';

import {
  type PageShellKind,
  REPORT_SHELL_KINDS,
  type ReportShellKind,
  SITE_SHELL_ADDRESSES,
  type SiteShellKind,
  siteShellPath,
} from '../../lib/page-shell.js';
import type { AccessMapFile } from '../access-map.js';
import { mayRead } from '../decide.js';
import type { StoreContent, StoreRequest } from '../handler.js';
import { withPolicy } from '../headers.js';
import { unavailablePage } from '../pages.js';
import { sitePath } from '../paths.js';
import {
  drawNavigation,
  navigationTemplates,
  readerNavigation,
  type NavigationTemplates,
} from './navigation.js';
import { agentIndex } from './agent-index.js';
import { readerCorpus } from './corpus.js';
import {
  corpusFor,
  corpusTemplates,
  homeFor,
  homeTemplates,
  type CorpusTemplates,
  type HomeSettings,
  type HomeTemplates,
} from './home.js';
import {
  drawListing,
  listingTemplates,
  type ListingTemplates,
} from './listing.js';
import {
  documentPage,
  documentParts,
  folderPage,
  pageShell,
  siteFilled,
  siteShell,
  type DocumentParts,
  type PageShell,
  type SiteShell,
} from './page.js';
import {
  cachedObjectHeaders,
  cacheRequest,
  type ByteRange,
  type ContentObject,
  type ContentReader,
  type StoreCache,
} from './state.js';
import { storeCatalog } from './agents.js';
import type { StoreEntry, StoreView } from './view.js';

export interface StoreContentOptions {
  /** The build's map: the site, its admins and the shell's own files. */
  readonly map: AccessMapFile;
  readonly view: () => Promise<StoreView | undefined>;
  readonly content: ContentReader;
  /**
   * The page or site shell of a kind the build wrote, from the site's own
   * files.
   */
  readonly shell: (kind: PageShellKind | SiteShellKind) => Promise<string>;
  /** Where a document's parts are kept once a request for them is decided. */
  readonly cache?: StoreCache | undefined;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

const UNAVAILABLE = 'The documents cannot be read right now. Try again soon.';

/** A report page's body before the publisher first draws it. */
const REPORT_NOT_YET = '<p>The next publish draws this page.</p>';

/** Where the publisher writes the body of the report page of `kind`. */
export const reportPageKey = (kind: ReportShellKind) =>
  reportKey(`${kind}.html`);

/** The report page whose address is `path`, if it is one. */
function reportAt(path: string): ReportShellKind | undefined {
  return REPORT_SHELL_KINDS.find((kind) => SITE_SHELL_ADDRESSES[kind] === path);
}

/** The prefix of a Drive document's reader (ADR-059). */
const DRIVE_GROUP = driveReader('');

/** The build's map with the store's classes, for `mayRead`. */
const decisionMaps = new WeakMap<StoreView, AccessMapFile>();

function decisionMap(map: AccessMapFile, view: StoreView): AccessMapFile {
  let found = decisionMaps.get(view);
  if (found === undefined) {
    found = {
      ...map,
      classes: { ...map.classes, ...view.classes },
      ...(view.fromDrive ? { fromDrive: true } : {}),
    };
    decisionMaps.set(view, found);
  }
  return found;
}

function redirect(location: string, status: number): Response {
  return new Response(null, { status, headers: { Location: location } });
}

/**
 * A drawing opened on its own runs nothing and loads nothing, whatever the
 * converter's sanitizer let through.
 */
const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/**
 * The one byte range a `GET` for a file asks for, as RFC 9110 writes it.
 * Anything else, several ranges included, is ignored and the whole file
 * sent, as the RFC allows; so is a range with `If-Range`, since every
 * response is `no-store` and no client holds a part to resume.
 */
function requestedRange(request: Request): ByteRange | undefined {
  const header = request.headers.get('Range');
  if (
    request.method !== 'GET' ||
    header === null ||
    request.headers.has('If-Range')
  ) {
    return undefined;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) {
    return undefined;
  }
  const [, first = '', last = ''] = match;
  if (first === '') {
    const suffix = Number(last);
    return last === '' || suffix === 0 ? undefined : { suffix };
  }
  const offset = Number(first);
  if (last === '') {
    return Number.isSafeInteger(offset) ? { offset } : undefined;
  }
  const end = Number(last);
  return Number.isSafeInteger(end) && end >= offset
    ? { offset, length: end - offset + 1 }
    : undefined;
}

/** The first and last byte `range` covers of `size` bytes, if any. */
function rangeBounds(
  range: ByteRange,
  size: number,
): { start: number; end: number } | undefined {
  if ('suffix' in range) {
    return size === 0
      ? undefined
      : { start: Math.max(0, size - range.suffix), end: size - 1 };
  }
  if (range.offset >= size) {
    return undefined;
  }
  return {
    start: range.offset,
    end:
      range.length === undefined
        ? size - 1
        : Math.min(range.offset + range.length, size) - 1,
  };
}

function objectResponse(
  request: Request,
  object: ContentObject,
  contentType: string,
  range?: { readonly start: number; readonly end: number },
): Response {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Length': String(
      range === undefined ? object.size : range.end - range.start + 1,
    ),
    ETag: object.httpEtag,
  };
  if (range !== undefined) {
    headers['Content-Range'] =
      `bytes ${range.start}-${range.end}/${object.size}`;
  }
  if (contentType.split(';')[0]?.trim().toLowerCase() === 'image/svg+xml') {
    headers['Content-Security-Policy'] = SVG_POLICY;
  }
  if (request.method === 'HEAD') {
    void object.body.cancel();
    return new Response(null, { headers });
  }
  return new Response(object.body, {
    status: range === undefined ? 200 : 206,
    headers,
  });
}

function unsatisfiable(size: number): Response {
  return new Response(null, {
    status: 416,
    headers: { 'Content-Range': `bytes */${size}` },
  });
}

const errorName = (error: unknown) =>
  error instanceof Error ? error.name : 'unknown';

export function storeContent(options: StoreContentOptions): StoreContent {
  const { map, content, cache, log } = options;
  const noStore = (path: string, response: Response) =>
    withPolicy(response, { path, policy: 'no-store', map });
  const unavailable = (path: string) =>
    noStore(path, unavailablePage(map.site.title, UNAVAILABLE));

  /**
   * The shells, each cut once an isolate: a deploy replaces them and this
   * code together. A read is shared by the requests that wait for it, and
   * one that fails is dropped, so the next request reads it again.
   */
  const shells = new Map<PageShellKind, Promise<PageShell>>();
  async function frame(kind: PageShellKind): Promise<PageShell | undefined> {
    let reading = shells.get(kind);
    if (reading === undefined) {
      reading = options.shell(kind).then((html) => pageShell(html, kind));
      shells.set(kind, reading);
    }
    try {
      return await reading;
    } catch (error) {
      if (shells.get(kind) === reading) {
        shells.delete(kind);
      }
      log({ event: 'store-shell-failed', kind, error: errorName(error) });
      return undefined;
    }
  }

  /** The site shells, each cut once an isolate, as the page shells are. */
  const siteShells = new Map<SiteShellKind, Promise<SiteShell>>();
  async function siteFrame(
    kind: SiteShellKind,
  ): Promise<SiteShell | undefined> {
    let reading = siteShells.get(kind);
    if (reading === undefined) {
      reading = options.shell(kind).then((html) => siteShell(html, kind));
      siteShells.set(kind, reading);
    }
    try {
      return await reading;
    } catch (error) {
      if (siteShells.get(kind) === reading) {
        siteShells.delete(kind);
      }
      log({ event: 'store-shell-failed', kind, error: errorName(error) });
      return undefined;
    }
  }

  /**
   * The navigation's, the listing's, the home page's and the full index's
   * templates the build wrote, cut once: they come with this code. A build
   * without them, or with templates this code cannot fill, serves no page.
   */
  let templates:
    | {
        navigation: NavigationTemplates;
        listing: ListingTemplates;
        home: HomeTemplates;
        documents: CorpusTemplates;
        settings: HomeSettings;
      }
    | 'failed'
    | undefined;
  function templatesOf() {
    if (templates === undefined) {
      try {
        if (map.shell === undefined) {
          throw new Error('The build wrote no navigation.');
        }
        const { home } = map.shell;
        templates = {
          navigation: navigationTemplates(map.shell.navigation),
          listing: listingTemplates(map.shell.listing),
          home: homeTemplates(home),
          documents: corpusTemplates(map.shell.documents),
          settings:
            home.startPage === undefined
              ? { recentLimit: home.recentLimit }
              : { recentLimit: home.recentLimit, start: home.startPage },
        };
      } catch (error) {
        templates = 'failed';
        log({ event: 'store-navigation-failed', error: errorName(error) });
      }
    }
    return templates === 'failed' ? undefined : templates;
  }

  /** The cached copy of `key`, or `undefined`, as when the cache fails. */
  async function cachedText(key: string): Promise<string | undefined> {
    try {
      const cached = await cache?.match(cacheRequest(key));
      return cached?.ok ? await cached.text() : undefined;
    } catch (error) {
      log({ event: 'store-parts-cache-failed', error: errorName(error) });
      return undefined;
    }
  }

  /**
   * A document's parts, from the cache or the bucket, and the cache write
   * that keeps them, which runs on after the response. Parts not shaped as
   * the renderer writes them, or whose bytes do not have the hash their key
   * names, are never shown or kept; only checked parts are cached.
   */
  async function partsOf(
    key: string,
    shortId: string,
  ): Promise<{ parts: DocumentParts; stored: Promise<void> } | undefined> {
    const cached = await cachedText(key);
    const parts = cached === undefined ? undefined : documentParts(cached);
    if (parts !== undefined) {
      return { parts, stored: Promise.resolve() };
    }
    const object = await content.read(key);
    if (object === undefined || object === 'unchanged') {
      return undefined;
    }
    const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
    if (htmlKey(shortId, await sha256Hex(bytes)) !== key) {
      log({ event: 'store-parts-mismatch' });
      return undefined;
    }
    const text = new TextDecoder().decode(bytes);
    const read = documentParts(text);
    if (read === undefined) {
      log({ event: 'store-parts-malformed' });
      return undefined;
    }
    const stored = (async () => {
      await cache?.put(
        cacheRequest(key),
        new Response(text, {
          headers: cachedObjectHeaders('text/html; charset=utf-8'),
        }),
      );
    })().catch((error: unknown) => {
      log({ event: 'store-parts-cache-failed', error: errorName(error) });
    });
    return { parts: read, stored };
  }

  async function answer(
    { request, url, path, reader, stale, notFound, schedule }: StoreRequest,
    entry: StoreEntry,
    view: StoreView,
    decisions: AccessMapFile,
  ): Promise<Response> {
    const { target } = entry;
    const reads = (cls: string) => mayRead(decisions, reader, cls, stale);
    const headers = { 'Content-Type': 'text/html; charset=utf-8' };
    switch (target.kind) {
      case 'redirect': {
        const { search } = new URL(request.url);
        return noStore(
          path,
          redirect(`${sitePath(target.location)}${search}`, 302),
        );
      }
      case 'page': {
        // Until the publish renders them, the page answers as unknown.
        if (target.parts === undefined) {
          return notFound();
        }
        const [found, built] = await Promise.all([
          partsOf(target.parts, target.facts.shortId),
          frame(target.facts.kind),
        ]);
        if (found === undefined) {
          return notFound();
        }
        schedule(found.stored);
        const drawing = templatesOf();
        if (built === undefined || drawing === undefined) {
          return unavailable(path);
        }
        // A HEAD answers with the headers alone: nothing is drawn for it.
        if (request.method === 'HEAD') {
          return noStore(path, new Response(null, { headers }));
        }
        const navigation = drawNavigation(
          drawing.navigation,
          readerNavigation(view, reads),
          path,
        );
        const page = documentPage(
          built,
          found.parts,
          target.facts,
          navigation,
          map.site.environments.production?.origin ?? url.origin,
        );
        return noStore(path, new Response(page, { headers }));
      }
      case 'folder': {
        const built = await frame('folder');
        const drawing = templatesOf();
        if (built === undefined || drawing === undefined) {
          return unavailable(path);
        }
        if (request.method === 'HEAD') {
          return noStore(path, new Response(null, { headers }));
        }
        const page = folderPage(
          built,
          target.facts,
          drawListing(
            drawing.listing,
            view.listings.get(target.folder) ?? [],
            reads,
          ),
          drawNavigation(
            drawing.navigation,
            readerNavigation(view, reads),
            path,
          ),
          map.site.environments.production?.origin ?? url.origin,
        );
        return noStore(path, new Response(page, { headers }));
      }
      case 'index': {
        const text = agentIndex(
          view,
          readerNavigation(view, reads),
          { title: map.site.title, description: map.shell?.siteDescription },
          target.path,
        );
        if (text === undefined) {
          return notFound();
        }
        return noStore(
          path,
          new Response(request.method === 'HEAD' ? null : text, {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }),
        );
      }
      case 'home':
      case 'documents': {
        const built = await siteFrame(target.kind);
        const drawing = templatesOf();
        if (built === undefined || drawing === undefined) {
          return unavailable(path);
        }
        if (request.method === 'HEAD') {
          return noStore(path, new Response(null, { headers }));
        }
        const corpus = readerCorpus(view.corpus, reads);
        if (target.kind === 'home') {
          return noStore(
            path,
            new Response(
              siteFilled(
                built,
                homeFor(drawing.home, corpus, drawing.settings),
                {},
              ),
              { headers },
            ),
          );
        }
        const navigation = drawNavigation(
          drawing.navigation,
          readerNavigation(view, reads),
          path,
        );
        return noStore(
          path,
          new Response(
            siteFilled(
              built,
              {
                main: corpusFor(drawing.documents, corpus),
                navigation: navigation.tree,
              },
              { 'navigation-hash': navigation.hash },
            ),
            { headers },
          ),
        );
      }
      case 'markdown': {
        const object = await content.read(target.key);
        // An object that lags the map hides the document; it never opens one.
        if (
          object === undefined ||
          object === 'unchanged' ||
          object.metadata.hash !== target.hash
        ) {
          if (object !== undefined && object !== 'unchanged') {
            void object.body.cancel();
          }
          return notFound();
        }
        return noStore(
          path,
          objectResponse(request, object, 'text/markdown; charset=utf-8'),
        );
      }
      case 'file': {
        const range = requestedRange(request);
        let object: Awaited<ReturnType<ContentReader['read']>>;
        let ranged = range !== undefined;
        try {
          object = await content.read(
            target.key,
            range === undefined ? undefined : { range },
          );
        } catch (error) {
          if (range === undefined) {
            throw error;
          }
          // The bucket may refuse a range it cannot satisfy: read the
          // whole object, to answer 416 or send it all.
          object = await content.read(target.key);
          ranged = false;
        }
        if (object === undefined || object === 'unchanged') {
          return notFound();
        }
        const bounds =
          range === undefined ? undefined : rangeBounds(range, object.size);
        if (range !== undefined && bounds === undefined) {
          void object.body.cancel();
          return noStore(path, unsatisfiable(object.size));
        }
        const response = objectResponse(
          request,
          object,
          object.contentType ?? 'application/octet-stream',
          ranged ? bounds : undefined,
        );
        response.headers.set('Accept-Ranges', 'bytes');
        return noStore(path, response);
      }
    }
  }

  /**
   * A report page (ADR-053): its shell, classed by the build as a Git
   * project's page is, with the body the publisher drew and the reader's
   * navigation. The build writes no access review without access rules, so
   * there is then no such page. The body is read on every request: only
   * admins read it, and seldom.
   */
  async function reportPage(
    { request, url, path, reader, stale, notFound }: StoreRequest,
    kind: ReportShellKind,
    view: StoreView,
    decisions: AccessMapFile,
  ): Promise<Response> {
    const cls = map.files[siteShellPath(kind)];
    if (cls === undefined) {
      return notFound();
    }
    if (!mayRead(decisions, reader, cls, stale)) {
      log({ event: 'refused', reader: reader.kind, stale });
      return notFound();
    }
    if (!path.endsWith('/')) {
      return noStore(path, redirect(`${sitePath(path)}/${url.search}`, 308));
    }
    // A HEAD answers with the headers alone: no body is read for it.
    const head = request.method === 'HEAD';
    const [built, object] = await Promise.all([
      siteFrame(kind),
      head ? undefined : content.read(reportPageKey(kind)),
    ]);
    const found = object === 'unchanged' ? undefined : object;
    const drawing = templatesOf();
    if (built === undefined || drawing === undefined) {
      void found?.body.cancel();
      return unavailable(path);
    }
    const headers = { 'Content-Type': 'text/html; charset=utf-8' };
    if (head) {
      return noStore(path, new Response(null, { headers }));
    }
    const body =
      found === undefined
        ? REPORT_NOT_YET
        : await new Response(found.body).text();
    const navigation = drawNavigation(
      drawing.navigation,
      readerNavigation(view, (c) => mayRead(decisions, reader, c, stale)),
      path,
    );
    return noStore(
      path,
      new Response(
        siteFilled(
          built,
          { main: body, navigation: navigation.tree },
          { 'navigation-hash': navigation.hash },
        ),
        { headers },
      ),
    );
  }

  return {
    async driveFiles() {
      return (await options.view())?.driveFiles;
    },

    async driveDocumentAt(path) {
      const view = await options.view();
      const entry = view?.entries.get(path);
      if (view === undefined || entry === undefined) {
        return undefined;
      }
      const classes =
        typeof entry.class === 'string' ? [entry.class] : entry.class;
      for (const cls of classes) {
        const readers = view.classes[cls]?.readers;
        const reader = Array.isArray(readers)
          ? readers.find((name: string) => name.startsWith(DRIVE_GROUP))
          : undefined;
        if (reader !== undefined) {
          return reader.slice(DRIVE_GROUP.length);
        }
      }
      return undefined;
    },

    async agentDocuments() {
      const view = await options.view();
      return view === undefined
        ? undefined
        : {
            map: decisionMap(map, view),
            catalog: storeCatalog(view, content),
          };
    },

    async serve(request) {
      const { url, path, reader, stale, notFound } = request;
      const view = await options.view();
      if (view === undefined) {
        return unavailable(path);
      }
      const decisions = decisionMap(map, view);
      const report = reportAt(path) ?? reportAt(`${path}/`);
      if (report !== undefined) {
        return reportPage(request, report, view, decisions);
      }
      const entry = view.entries.get(path);
      if (entry === undefined && !path.endsWith('/')) {
        const directory = view.entries.get(`${path}/`);
        if (
          directory !== undefined &&
          mayRead(decisions, reader, directory.class, stale)
        ) {
          return noStore(
            path,
            redirect(`${sitePath(path)}/${url.search}`, 308),
          );
        }
      }
      if (entry === undefined) {
        return notFound();
      }
      if (!mayRead(decisions, reader, entry.class, stale)) {
        log({ event: 'refused', reader: reader.kind, stale });
        return notFound();
      }
      return answer(request, entry, view, decisions);
    },
  };
}
