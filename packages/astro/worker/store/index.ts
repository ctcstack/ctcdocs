/**
 * The site Worker of a store project (ADR-053): the gate of `index.ts`, with
 * the documents read from the project's bucket by the map its publisher
 * committed. Only this file knows the bucket is R2 and the cache
 * Cloudflare's.
 *
 * Its Wrangler configuration binds the bucket, read only in use, as
 * `CONTENT`, and aliases `ctcdocs-site-configuration` to the project's
 * `site.config.json`, whose `access` section turns the map's classes into
 * groups.
 */
import { parseAccessConfiguration } from '@ctcstack/ctcdocs-core/access-configuration';
import configuration from 'ctcdocs-site-configuration';

import {
  isSiteShellKind,
  pageShellPath,
  siteShellPath,
} from '../../lib/page-shell.js';
import { siteWorker, type SiteEnv } from '../site.js';
import { storeContent } from './serve.js';
import {
  storeState,
  type ByteRange,
  type ContentReader,
  type StoreCache,
} from './state.js';

/** The part of an R2 object the gate reads. */
interface R2ObjectLike {
  readonly etag: string;
  readonly httpEtag: string;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  readonly customMetadata?: Record<string, string>;
  readonly body?: ReadableStream<Uint8Array>;
}

interface StoreEnv extends SiteEnv {
  readonly CONTENT: {
    get(
      key: string,
      options?: {
        onlyIf?: { etagDoesNotMatch: string };
        range?: ByteRange;
      },
    ): Promise<R2ObjectLike | null>;
  };
}

/**
 * A configuration with no environment in the store, bundled with this
 * entry, would serve an empty store, 503 for every address the build does
 * not list; it fails at load instead, so the deploy that bundles it fails.
 * A Git project moving one environment first names it (ADR-053).
 */
const raw = configuration as {
  content?: { mode?: unknown };
  deployment?: { environments?: Record<string, { content?: unknown }> };
};
if (
  raw.content?.mode !== 'store' &&
  !Object.values(raw.deployment?.environments ?? {}).some(
    (environment) => environment.content === 'store',
  )
) {
  throw new Error(
    'The store site Worker serves a project that keeps an environment in the store.',
  );
}

/**
 * The configuration's `access` section, read with core's parser alone: the
 * rest of the configuration's parser reads files, which a Worker cannot,
 * and the deploy has already validated the whole of it.
 */
const accessSource = (configuration as { access?: unknown }).access;
const access =
  accessSource === undefined
    ? undefined
    : parseAccessConfiguration(accessSource, (path, expectation) => {
        throw new Error(`The configuration's ${path} ${expectation}.`);
      });

/** R2, read only: a failed condition answers an object without a body. */
function r2Reader(bucket: StoreEnv['CONTENT']): ContentReader {
  return {
    async read(key, options = {}) {
      const object = await bucket.get(key, {
        ...(options.ifNoneMatch === undefined
          ? {}
          : { onlyIf: { etagDoesNotMatch: options.ifNoneMatch } }),
        ...(options.range === undefined ? {} : { range: options.range }),
      });
      if (object === null) {
        return undefined;
      }
      if (object.body === undefined) {
        return 'unchanged';
      }
      return {
        body: object.body,
        etag: object.etag,
        httpEtag: object.httpEtag,
        size: object.size,
        ...(object.httpMetadata?.contentType === undefined
          ? {}
          : { contentType: object.httpMetadata.contentType }),
        metadata: object.customMetadata ?? {},
      };
    },
  };
}

const log = (event: Readonly<Record<string, unknown>>) =>
  console.log(JSON.stringify(event));

export default siteWorker<StoreEnv>({
  store: (env, map) => {
    const content = r2Reader(env.CONTENT);
    const cache = (globalThis as { caches?: { default?: StoreCache } }).caches
      ?.default;
    return storeContent({
      map,
      content,
      view: storeState({
        content,
        cache,
        access,
        // The build's own copy of the project's navigation settings.
        navigation: {
          landingTitles: map.shell?.landingTitles ?? [],
          folderPages: map.shell?.folderPages ?? false,
        },
        now: () => Date.now(),
        log,
      }),
      shell: async (kind) => {
        // The site's own files answer any host; this one names none.
        const response = await env.ASSETS.fetch(
          new Request(
            new URL(
              isSiteShellKind(kind) ? siteShellPath(kind) : pageShellPath(kind),
              'https://assets.invalid',
            ),
          ),
        );
        if (!response.ok) {
          throw new Error(`The page shell answered ${response.status}.`);
        }
        return response.text();
      },
      cache,
      log,
    });
  },
});
