/**
 * A store project's content, served by the gate (ADR-053).
 *
 * A path the build does not list is looked up in the store's map, decided
 * against the reader's groups as the build's files are (`decide.ts`), and
 * answered from the bucket. A document the reader may not read answers as
 * an unknown address does, so no response names it or the groups that may
 * read it. With no map, or one kept past its grace, the store admits no one.
 *
 * A document's page is assembled from its parts by the shell, which is not
 * here yet: until then its address answers as unknown. Web-standard only.
 */
import type { AccessMapFile } from '../access-map.js';
import { mayRead } from '../decide.js';
import type { StoreContent, StoreRequest } from '../handler.js';
import { withPolicy } from '../headers.js';
import { unavailablePage } from '../pages.js';
import { sitePath } from '../paths.js';
import type { ContentObject, ContentReader } from './state.js';
import type { StoreEntry, StoreView } from './view.js';

export interface StoreContentOptions {
  /** The build's map: the site, its admins and the shell's own files. */
  readonly map: AccessMapFile;
  readonly view: () => Promise<StoreView | undefined>;
  readonly content: ContentReader;
  readonly log: (event: Readonly<Record<string, unknown>>) => void;
}

const UNAVAILABLE = 'The documents cannot be read right now. Try again soon.';

/** The build's map with the store's classes, for `mayRead`. */
const decisionMaps = new WeakMap<StoreView, AccessMapFile>();

function decisionMap(map: AccessMapFile, view: StoreView): AccessMapFile {
  let found = decisionMaps.get(view);
  if (found === undefined) {
    found = { ...map, classes: { ...map.classes, ...view.classes } };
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

function objectResponse(
  request: Request,
  object: ContentObject,
  contentType: string,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Length': String(object.size),
    ETag: object.etag,
  };
  if (contentType.split(';')[0]?.trim().toLowerCase() === 'image/svg+xml') {
    headers['Content-Security-Policy'] = SVG_POLICY;
  }
  if (request.method === 'HEAD') {
    void object.body.cancel();
    return new Response(null, { headers });
  }
  return new Response(object.body, { headers });
}

export function storeContent(options: StoreContentOptions): StoreContent {
  const { map, content, log } = options;
  const noStore = (path: string, response: Response) =>
    withPolicy(response, { path, policy: 'no-store', map });

  async function answer(
    { request, path, notFound }: StoreRequest,
    entry: StoreEntry,
  ): Promise<Response> {
    const { target } = entry;
    switch (target.kind) {
      case 'redirect': {
        const { search } = new URL(request.url);
        return noStore(
          path,
          redirect(`${sitePath(target.location)}${search}`, 302),
        );
      }
      case 'page':
        return notFound();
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
        const object = await content.read(target.key);
        if (object === undefined || object === 'unchanged') {
          return notFound();
        }
        return noStore(
          path,
          objectResponse(
            request,
            object,
            object.contentType ?? 'application/octet-stream',
          ),
        );
      }
    }
  }

  return {
    async serve(request) {
      const { url, path, reader, stale, notFound } = request;
      const view = await options.view();
      if (view === undefined) {
        return noStore(path, unavailablePage(map.site.title, UNAVAILABLE));
      }
      const decisions = decisionMap(map, view);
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
      return answer(request, entry);
    },
  };
}
