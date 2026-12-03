/**
 * The publisher Worker over a synthetic Drive, for the test that runs a
 * whole publish in `workerd` with local R2 and Workflows. The project is
 * the fixture's, switched to store mode. `GET /inspect` reports what the
 * bucket holds, by counts and keys, so the test can check the publish.
 * `GET /scan-check` runs the gitleaks port over a made-up page, so the test
 * knows the scan runs in `workerd` as it does in Node.
 */
import { fingerprintInventory } from '@ctcstack/ctcdocs-sync/probe';
import { gitleaksScanner } from '@ctcstack/ctcdocs-sync/scan';
import {
  checkStore,
  r2StoreBucket,
  readManifest,
  readPointer,
  type R2BucketLike,
} from '@ctcstack/ctcdocs-sync/store';

import fixture from '../../../../fixtures/project/site.config.json';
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
];

const TEXTS: Record<string, string> = {
  'doc-welcome':
    '# Welcome\n\nSee [the API](https://docs.google.com/document/d/doc-api/edit).\n',
  'doc-api': '# API\n\nFor engineers.\n',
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

const worker = publisherWorker({
  configuration,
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

export const Publish = worker.Publish;
export const PublisherProbe = worker.PublisherProbe;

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
  const { documents } = manifest as { documents: Record<string, unknown> };
  return Response.json({
    published: true,
    documents: Object.keys(documents).sort(),
    check: await checkStore(bucket, index),
    runs: (await bucket.list('runs/')).length,
  });
}

/** The default rules and one made up, over a page with a BOM and base64. */
function scanCheck(): Response {
  const scanner = gitleaksScanner({
    configuration: [
      '[extend]',
      'useDefault = true',
      '[[rules]]',
      'id = "zebra"',
      "regex = '''zebra-[a-z0-9]{8}'''",
      'keywords = ["zebra"]',
    ].join('\n'),
  });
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
    if (pathname === '/scan-check') {
      return Promise.resolve(scanCheck());
    }
    return worker.handler.fetch(request, env);
  },
};
