import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_PORT,
  localAccessMap,
  localWranglerConfig,
  parseStoreDevArguments,
  runStoreDev,
  StoreDevError,
} from './store-dev.mjs';

const GIT_PROJECT = fileURLToPath(
  new URL('../../../fixtures/project/', import.meta.url),
);

/** The store site Worker's configuration, as Wrangler reads it for an environment. */
const CONFIG = {
  name: 'example-docs-production',
  topLevelName: 'example-docs',
  main: '/project/node_modules/@ctcstack/ctcdocs/worker/store/index.ts',
  compatibility_date: '2026-07-30',
  compatibility_flags: ['global_fetch_strictly_public'],
  alias: {
    'ctcdocs-access-map': './.ctcdocs/access-map.json',
    'ctcdocs-site-configuration': './site.config.json',
  },
  assets: { directory: './dist', binding: 'ASSETS', run_worker_first: true },
  kv_namespaces: [
    { binding: 'KB_STATE', id: '0'.repeat(32) },
    { binding: 'OAUTH_KV', id: '1'.repeat(32) },
  ],
  r2_buckets: [{ binding: 'CONTENT', bucket_name: 'example-docs-content' }],
  ai_search: [{ binding: 'KB_SEARCH', instance_name: 'example-docs-search' }],
  ratelimits: [
    {
      name: 'SEARCH_LIMIT',
      namespace_id: '1001',
      simple: { limit: 30, period: 60 },
    },
  ],
  d1_databases: [{ binding: 'KB_STATE_DB', database_id: 'x' }],
  services: [
    { binding: 'PUBLISHER', service: 'example-docs-publisher-production' },
  ],
  routes: [{ pattern: 'docs.example.com', custom_domain: true }],
  triggers: { crons: ['*/5 * * * *'] },
  vars: { GOOGLE_CLIENT_ID: 'deployment-client', SITE_NOTE: 'kept' },
};

const MAP = {
  site: {
    title: 'Example',
    environments: {
      production: {
        origin: 'https://docs.example.com',
        hostname: 'docs.example.com',
        visibility: 'private',
      },
      staging: {
        origin: 'https://staging.example.com',
        hostname: 'staging.example.com',
        visibility: 'public',
      },
    },
  },
  files: { '/': 'members' },
};

test('the arguments name an environment and, optionally, a port and a file', () => {
  assert.deepEqual(parseStoreDevArguments(['--env', 'production']), {
    env: 'production',
    port: DEFAULT_PORT,
    config: 'wrangler.jsonc',
  });
  assert.deepEqual(
    parseStoreDevArguments([
      '--env',
      'staging',
      '--port',
      '8443',
      '--config',
      'wrangler.store.jsonc',
    ]),
    { env: 'staging', port: 8443, config: 'wrangler.store.jsonc' },
  );
  for (const args of [
    [],
    ['--env', ''],
    ['--env', 'production', '--port', '0'],
    ['--env', 'production', '--port', '80.5'],
    ['--env', 'production', '--port', '070'],
    ['--env', 'production', '--config', ''],
    ['--env', 'production', '--remote'],
  ]) {
    assert.throws(() => parseStoreDevArguments(args), StoreDevError);
  }
});

test('the local map answers this machine alone, and signs readers in back to it', () => {
  const local = localAccessMap(MAP, { env: 'staging', port: 4330 });
  assert.deepEqual(local.site.environments, {
    staging: {
      origin: 'https://localhost:4330',
      hostname: 'localhost',
      visibility: 'public',
    },
  });
  // The deployment's hostnames are gone, so the copy admits no request to them.
  assert.ok(!JSON.stringify(local.site.environments).includes('example.com'));
  assert.equal(local.site.title, MAP.site.title);
  assert.deepEqual(local.files, MAP.files);
  // The build's own map is left as it was.
  assert.equal(MAP.site.environments.production.hostname, 'docs.example.com');
  assert.throws(
    () => localAccessMap(MAP, { env: 'preview', port: 4330 }),
    StoreDevError,
  );
});

test('the local configuration reads the environment remotely and writes nothing to it', () => {
  const local = localWranglerConfig(CONFIG, {
    projectRoot: '/project',
    mapFile: '/project/.ctcdocs/store-dev/access-map.json',
  });
  assert.equal(local.name, 'example-docs-local');
  assert.equal(local.main, CONFIG.main);
  assert.deepEqual(local.alias, {
    'ctcdocs-access-map': '/project/.ctcdocs/store-dev/access-map.json',
    'ctcdocs-site-configuration': '/project/site.config.json',
  });
  assert.equal(local.assets.directory, '/project/dist');
  assert.deepEqual(local.kv_namespaces, [
    { binding: 'KB_STATE', id: '0'.repeat(32), remote: true },
    { binding: 'OAUTH_KV', id: '1'.repeat(32) },
  ]);
  assert.deepEqual(local.r2_buckets, [
    { binding: 'CONTENT', bucket_name: 'example-docs-content', remote: true },
  ]);
  assert.deepEqual(local.ai_search, [
    {
      binding: 'KB_SEARCH',
      instance_name: 'example-docs-search',
      remote: true,
    },
  ]);
  assert.deepEqual(local.ratelimits, CONFIG.ratelimits);
  // The deployment's client gives way to the development client.
  assert.deepEqual(local.vars, { SITE_NOTE: 'kept' });
  // No records of use, no publisher, no address and no schedule of the
  // deployment's.
  for (const field of ['d1_databases', 'services', 'routes', 'triggers']) {
    assert.equal(local[field], undefined, field);
  }
  assert.equal(local.workers_dev, false);
  // The secrets are named for Wrangler to read from the environment, never given.
  assert.deepEqual(local.secrets, {
    required: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET'],
  });
});

test('the local configuration needs the snapshot namespace and the content bucket', () => {
  const options = { projectRoot: '/project', mapFile: '/map.json' };
  assert.throws(
    () =>
      localWranglerConfig(
        { ...CONFIG, kv_namespaces: [CONFIG.kv_namespaces[1]] },
        options,
      ),
    /KB_STATE/,
  );
  assert.throws(
    () => localWranglerConfig({ ...CONFIG, r2_buckets: [] }, options),
    /CONTENT/,
  );
});

test('a Git project is refused before anything is built', async () => {
  await assert.rejects(
    runStoreDev(['--env', 'production'], { cwd: GIT_PROJECT }),
    (error) =>
      error instanceof StoreDevError && /astro dev/.test(error.message),
  );
});
