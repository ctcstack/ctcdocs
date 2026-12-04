/**
 * The store project's site Worker as the store suite runs it (ADR-053): the
 * platform's own entry, gate and all, over the local bucket the suite's
 * publisher filled. Three things are made up, outside the gate:
 *
 * - The request is put at the fixture's production origin, since the gate
 *   answers only the hosts its map declares and only over HTTPS.
 * - The directory snapshot and the session secret come from `readers.ts`,
 *   the snapshot fresh on every read, in place of the namespace the
 *   directory Worker fills and the secret a deployment stores.
 * - The AI Search instance, which Wrangler cannot simulate, is a keyword
 *   search over the bucket's `md/` objects. It applies no filter and
 *   returns every match, whoever asks, so what a reader sees of it is what
 *   the Worker's own check lets through.
 */
import siteWorker from '../../worker/store/index.js';
import { SNAPSHOT_KEY } from '../../worker/snapshot.js';
import { ORIGIN, SESSION_SECRET, snapshot } from './readers.js';

type SiteFetch = (typeof siteWorker)['fetch'];
type StoreEnv = Parameters<SiteFetch>[1];

interface Env extends Omit<StoreEnv, 'KB_STATE' | 'KB_SEARCH'> {
  readonly CONTENT: StoreEnv['CONTENT'] & {
    list(options: {
      prefix: string;
      cursor?: string;
      include: 'customMetadata'[];
    }): Promise<{
      objects: { key: string; customMetadata?: Record<string, string> }[];
      truncated: boolean;
      cursor?: string;
    }>;
  };
}

/** Every `md/` object with its metadata and text. */
async function documents(bucket: Env['CONTENT']) {
  const found: { key: string; class?: string; title: string; text: string }[] =
    [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({
      prefix: 'md/',
      include: ['customMetadata'],
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const { key, customMetadata } of page.objects) {
      const object = await bucket.get(key);
      const text = object?.body ? await new Response(object.body).text() : '';
      found.push({
        key,
        ...(customMetadata?.class === undefined
          ? {}
          : { class: customMetadata.class }),
        title: customMetadata?.title ?? '',
        text,
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return found;
}

/**
 * Keyword search: the documents holding any of the query's words, a
 * document whose title is the query first, so a search for a title finds
 * that document however many others share its words.
 */
function keywordSearch(
  bucket: Env['CONTENT'],
): NonNullable<StoreEnv['KB_SEARCH']> {
  return {
    search: async ({ query, ai_search_options }) => {
      const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
      const scored = (await documents(bucket))
        .map((document) => ({
          document,
          score:
            (document.title.toLowerCase() === query.toLowerCase()
              ? words.length + 1
              : 0) +
            words.filter((word) => document.text.toLowerCase().includes(word))
              .length,
        }))
        .filter(({ score }) => score > 0)
        .sort(
          (left, right) =>
            right.score - left.score ||
            left.document.key.localeCompare(right.document.key),
        )
        .slice(0, ai_search_options.retrieval.max_num_results);
      return {
        chunks: scored.map(({ document }) => ({
          text: document.text.slice(0, 600),
          item: {
            key: document.key,
            metadata:
              document.class === undefined ? {} : { class: document.class },
          },
        })),
      };
    },
    jobs: { create: () => Promise.resolve({}) },
  };
}

const state: StoreEnv['KB_STATE'] = {
  get: (key) =>
    Promise.resolve(key === SNAPSHOT_KEY ? snapshot(Date.now()) : null),
};

export default {
  fetch(request: Request, env: Env, ctx: Parameters<SiteFetch>[2]) {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    // A browser's same-origin requests name the local address.
    if (headers.has('Origin')) {
      headers.set('Origin', ORIGIN);
    }
    return siteWorker.fetch(
      new Request(new URL(`${url.pathname}${url.search}`, ORIGIN), {
        method: request.method,
        headers,
        ...(request.body === null ? {} : { body: request.body }),
      }),
      {
        ...env,
        KB_STATE: state,
        KB_SEARCH: keywordSearch(env.CONTENT),
        SESSION_SECRET,
      },
      ctx,
    );
  },
};
