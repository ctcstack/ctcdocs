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

import { siteWorker, type SiteEnv } from '../site.js';
import { storeContent } from './serve.js';
import { storeState, type ContentReader, type MapCache } from './state.js';

/** The part of an R2 object the gate reads. */
interface R2ObjectLike {
  readonly etag: string;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  readonly customMetadata?: Record<string, string>;
  readonly body?: ReadableStream<Uint8Array>;
}

interface StoreEnv extends SiteEnv {
  readonly CONTENT: {
    get(
      key: string,
      options?: { onlyIf: { etagDoesNotMatch: string } },
    ): Promise<R2ObjectLike | null>;
  };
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
      const object = await bucket.get(
        key,
        options.ifNoneMatch === undefined
          ? undefined
          : { onlyIf: { etagDoesNotMatch: options.ifNoneMatch } },
      );
      if (object === null) {
        return undefined;
      }
      if (object.body === undefined) {
        return 'unchanged';
      }
      return {
        body: object.body,
        etag: object.etag,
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
    const cache = (globalThis as { caches?: { default?: MapCache } }).caches
      ?.default;
    return storeContent({
      map,
      content,
      view: storeState({
        content,
        cache,
        access,
        now: () => Date.now(),
        log,
      }),
      log,
    });
  },
});
