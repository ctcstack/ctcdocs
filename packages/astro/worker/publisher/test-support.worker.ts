/**
 * The publisher Worker over a synthetic Drive, for the test that runs a
 * whole publish in `workerd` with local R2 and Workflows. The project is
 * the fixture's, switched to store mode, and its secret scan has one rule
 * more, which one document breaks. `GET /inspect` reports what the bucket
 * holds, by counts and keys, so the test can check the publish, the
 * documents' rendered parts among them.
 * `GET /scan-check` runs the gitleaks port over a made-up page, so the test
 * knows the scan runs in `workerd` as it does in Node. `GET /render-check`
 * renders a document of every kind of block, so the test knows the
 * renderer runs in `workerd` as it does in Node.
 */
import { fingerprintInventory } from '@ctcstack/ctcdocs-sync/probe';
import { gitleaksScanner } from '@ctcstack/ctcdocs-sync/scan';
import {
  checkStore,
  r2StoreBucket,
  readManifest,
  readPointer,
  type R2BucketLike,
  STORE_PREFIXES,
} from '@ctcstack/ctcdocs-sync/store';

import fixture from '../../../../fixtures/project/site.config.json';
import type { DurableObjectStateLike } from './probe.js';
import {
  RENDER_CHECK,
  renderCheck,
} from './render/render-check.test-support.js';
import { type PublisherEnv, publisherWorker } from './worker.js';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';

const item = (id: string, name: string, parent: string, mimeType = DOC) => ({
  id,
  name,
  mimeType,
  parents: [parent],
  modifiedTime: '2026-11-01T10:00:00.000Z',
  createdTime: '2026-10-01T10:00:00.000Z',
  trashed: false,
});

const ITEMS = [
  { ...item('root', 'Published', 'drive', FOLDER) },
  item('folder-handbook', '01 - Handbook', 'root', FOLDER),
  item('folder-reference', 'Reference', 'root', FOLDER),
  item('doc-welcome', 'Welcome', 'folder-handbook'),
  item('doc-api', 'API', 'folder-reference'),
  item('doc-key', 'Key', 'folder-reference'),
];

/** A value the made-up scan rule finds, and no real one does. */
const FLAGGED = 'zebra-a1b2c3d4';

/** The default rules and the made-up one. */
const SCAN_CONFIGURATION = [
  '[extend]',
  'useDefault = true',
  '[[rules]]',
  'id = "zebra"',
  "regex = '''zebra-[a-z0-9]{8}'''",
  'keywords = ["zebra"]',
].join('\n');

const TEXTS: Record<string, string> = {
  'doc-welcome':
    '# Welcome\n\nSee [the API](https://docs.google.com/document/d/doc-api/edit).\n',
  'doc-api': '# API\n\nFor engineers.\n',
  'doc-key': `# Key\n\nThe key is ${FLAGGED}.\n`,
};

const configuration = {
  ...fixture,
  content: { mode: 'store' },
  deployment: {
    ...fixture.deployment,
    environments: {
      production: {
        ...fixture.deployment.environments.production,
        bucket: 'example-docs-content',
      },
    },
  },
};

/** Where the test's index counts the syncs it took. */
const SYNCS_KEY = 'test/index-syncs';
/** Set once the test's index has refused its first sync. */
const REFUSED_KEY = 'test/index-refused';

/** The syncs counted so far, read past the store's layout check. */
async function syncsOf(binding: R2BucketLike): Promise<number> {
  const found = await binding.get(SYNCS_KEY);
  return found
    ? Number(new TextDecoder().decode(await found.arrayBuffer()))
    : 0;
}

/**
 * The environment with an AI Search binding Wrangler cannot simulate: it
 * refuses its first sync, as an instance cooling down does, then counts
 * each one in the bucket, which every isolate shares.
 */
function withSearch(env: PublisherEnv): PublisherEnv {
  const binding = env.CONTENT;
  if (!binding) {
    return env;
  }
  const encode = (text: string) => new TextEncoder().encode(text);
  return {
    ...env,
    KB_SEARCH: {
      jobs: {
        create: async () => {
          if (!(await binding.get(REFUSED_KEY))) {
            await binding.put(REFUSED_KEY, encode('1'));
            throw new Error('A sync is running.');
          }
          await binding.put(
            SYNCS_KEY,
            encode(String((await syncsOf(binding)) + 1)),
          );
          return {};
        },
      },
    },
  };
}

const worker = publisherWorker({
  configuration,
  scanFiles: { configuration: SCAN_CONFIGURATION, ignore: '' },
  readFingerprint: (_env, settings) => fingerprintInventory(ITEMS, settings),
  drive: () => ({
    listItems: () => Promise.resolve(structuredClone(ITEMS)),
    sources: {
      exporter: {
        exportMarkdown: (fileId) => {
          const text = TEXTS[fileId];
          return text === undefined
            ? Promise.reject(new Error('No such document.'))
            : Promise.resolve(new TextEncoder().encode(text));
        },
      },
      inspector: {
        inspectDocument: () =>
          Promise.resolve({
            hasEmbeddedDrawings: false,
            hasImages: false,
            inlineObjectCount: 0,
            positionedObjectCount: 0,
            tabCount: 1,
          }),
      },
      downloader: {
        downloadFile: () => Promise.reject(new Error('No downloads.')),
      },
    },
  }),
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

async function inspect(binding: R2BucketLike): Promise<Response> {
  const bucket = r2StoreBucket(binding);
  const found = await readPointer(bucket);
  if (!found) {
    return Response.json({ published: false });
  }
  const { manifest, index } = await readManifest(
    bucket,
    found.pointer.current.manifest,
  );
  const { documents, held } = manifest as {
    documents: Record<string, { objects: { parts?: string } }>;
    held: Record<string, { reason: string; detail?: string }>;
  };
  // The documents whose parts the bucket holds, as the renderer writes them.
  let rendered = 0;
  for (const { objects } of Object.values(documents)) {
    const bytes = objects.parts && (await bucket.get(objects.parts))?.bytes;
    if (
      bytes &&
      new TextDecoder().decode(bytes).startsWith('<template data-part="main">')
    ) {
      rendered += 1;
    }
  }
  let holdingSecret = 0;
  for (const { key } of (
    await Promise.all(STORE_PREFIXES.map((prefix) => bucket.list(prefix)))
  ).flat()) {
    const bytes = (await bucket.get(key))?.bytes;
    if (bytes && new TextDecoder().decode(bytes).includes(FLAGGED)) {
      holdingSecret += 1;
    }
  }
  return Response.json({
    published: true,
    documents: Object.keys(documents).sort(),
    rendered,
    held,
    holdingSecret,
    check: await checkStore(bucket, index),
    runs: (await bucket.list('runs/')).length,
    syncs: await syncsOf(binding),
  });
}

/** The default rules and one made up, over a page with a BOM and base64. */
function scanCheck(): Response {
  const scanner = gitleaksScanner({ configuration: SCAN_CONFIGURATION });
  const page = `\uFEFFzebra-a1b2c3d4\nplain\n${btoa('zebra-e5f6g7h8')}\n`;
  return Response.json(
    scanner.scan('docs/page.md', new TextEncoder().encode(page)),
  );
}

export default {
  scheduled: worker.handler.scheduled,
  fetch(request: Request, env: PublisherEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/inspect' && env.CONTENT) {
      return inspect(env.CONTENT);
    }
    if (pathname === '/render-check') {
      return renderCheck(RENDER_CHECK).then((parts) => new Response(parts));
    }
    if (pathname === '/scan-check') {
      return Promise.resolve(scanCheck());
    }
    return worker.handler.fetch(request, env);
  },
};
