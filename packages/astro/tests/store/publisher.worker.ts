/**
 * The publisher Worker over the fixture's synthetic Drive (ADR-053), for the
 * store suite: it publishes the fixture corpus into the local bucket the
 * site Worker then serves. Only the Drive and the AI Search instance are
 * made up; the planner, the conversion, the secret scan, the renderer and
 * the store's writes are the publisher's own. `PUT /seed` seeds the empty
 * bucket with the fixture's Git manifest, as a project's move does, and
 * `GET /map` answers the map the publish made current, so the suite knows
 * every page and file there is and whose each one is.
 */
import { fingerprintInventory } from '@ctcstack/ctcdocs-sync/probe';
import {
  r2StoreBucket,
  readPointer,
  type R2BucketLike,
  SEED_KEY,
} from '@ctcstack/ctcdocs-sync/store';

import {
  renamedItems as items,
  syntheticSources,
} from '../../../../fixtures/synthetic-drive.ts';
import type { DurableObjectStateLike } from '../../worker/publisher/probe.js';
import {
  type PublisherEnv,
  publisherWorker,
} from '../../worker/publisher/worker.js';
import { storeConfiguration } from './store-project.js';

const worker = publisherWorker({
  configuration: storeConfiguration,
  // The default rules alone, as a project that adds none has them.
  scanFiles: { configuration: '[extend]\nuseDefault = true\n', ignore: '' },
  readFingerprint: (_env, settings) => fingerprintInventory(items, settings),
  drive: () => ({
    listItems: () => Promise.resolve(structuredClone(items)),
    sources: {
      exporter: syntheticSources.markdownExporter,
      inspector: syntheticSources.documentInspector,
      downloader: syntheticSources.fileDownloader,
    },
  }),
});

/** The site Worker's stub searches the bucket itself; no sync is needed. */
const withSearch = (env: PublisherEnv): PublisherEnv => ({
  ...env,
  KB_SEARCH: { jobs: { create: () => Promise.resolve({}) } },
});

export class Publish extends worker.Publish {
  constructor(context: unknown, env: PublisherEnv) {
    super(context, withSearch(env));
  }
}

export class PublisherProbe extends worker.PublisherProbe {
  constructor(state: DurableObjectStateLike, env: PublisherEnv) {
    super(state, withSearch(env));
  }
}

/** The map the pointer names, as the publisher wrote it. */
async function currentMap(binding: R2BucketLike): Promise<Response> {
  const bucket = r2StoreBucket(binding);
  const found = await readPointer(bucket);
  const map = found && (await bucket.get(found.pointer.current.map));
  return map
    ? new Response(map.bytes.slice(), {
        headers: { 'Content-Type': 'application/json' },
      })
    : new Response('Nothing is published.', { status: 404 });
}

export default {
  async fetch(request: Request, env: PublisherEnv) {
    const { pathname } = new URL(request.url);
    if (pathname === '/map' && env.CONTENT) {
      return currentMap(env.CONTENT);
    }
    if (pathname === '/seed' && request.method === 'PUT' && env.CONTENT) {
      await r2StoreBucket(env.CONTENT).put(
        SEED_KEY,
        new Uint8Array(await request.arrayBuffer()),
        { contentType: 'application/json' },
      );
      return new Response(null, { status: 204 });
    }
    return worker.handler.fetch(request, env);
  },
  scheduled: worker.handler.scheduled,
};
