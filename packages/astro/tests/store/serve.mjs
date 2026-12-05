/**
 * The store suite's server: the publisher publishes the fixture corpus from
 * its synthetic Drive into a local bucket, and the store site Worker then
 * serves the fixture's store build over that bucket, until it is stopped.
 * Both run in Wrangler's development server, whose local state they share.
 *
 * The publish starts from the fixture's Git manifest, as a project's move
 * does (ADR-053), so the store keeps the Git corpus's addresses, short IDs
 * and redirects. It needs `pnpm fixtures:store` first, for the build and
 * its access map.
 * It writes the map the publish made current next to that state, where the
 * suite reads which pages and files there are and whose each one is, and
 * how the store differs from the fixture's Git corpus.
 * Node runs it, and `suite.ts`, as they are.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { unstable_dev } from 'wrangler';

import { compareStore } from '../../bin/compare-store.mjs';
import { COMPARISON_FILE, MAP_FILE, PORT, STATE_DIRECTORY } from './suite.ts';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

// The configurations' aliases resolve from the repository's root.
process.chdir(here('../../../../'));

const experimental = {
  disableExperimentalWarning: true,
  disableDevRegistry: true,
};

rmSync(STATE_DIRECTORY, { recursive: true, force: true });
mkdirSync(STATE_DIRECTORY, { recursive: true });

const publisher = await unstable_dev(here('./publisher.worker.ts'), {
  config: here('./publisher.wrangler.jsonc'),
  persistTo: STATE_DIRECTORY,
  /*
   * The local Workflows engine logs "code had hung" once a step returns
   * an object, even a bare `{ a: 1 }` in an otherwise empty Worker, and
   * still completes the instance: the line is the simulator's, not the
   * publisher's.
   */
  logLevel: 'error',
  experimental,
});
try {
  const seeded = await publisher.fetch('http://publisher/seed', {
    method: 'PUT',
    body: readFileSync(
      here('../../../../fixtures/project/data/sync-manifest.json'),
    ),
  });
  if (seeded.status !== 204) {
    throw new Error(`The seed was refused: ${seeded.status}.`);
  }
  const started = await publisher.fetch('http://publisher/publish', {
    method: 'POST',
  });
  if (started.status !== 202) {
    throw new Error(`The publish was refused: ${started.status}.`);
  }
  const { instance } = await started.json();
  let status;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const response = await publisher.fetch(
      `http://publisher/publish?id=${encodeURIComponent(instance)}`,
    );
    status = await response.json();
    if (!['queued', 'running', 'waiting'].includes(status.status)) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (status?.status !== 'complete') {
    throw new Error(`The publish ended ${JSON.stringify(status)}.`);
  }
  const map = await publisher.fetch('http://publisher/map');
  if (!map.ok) {
    throw new Error(`The map could not be read: ${map.status}.`);
  }
  writeFileSync(MAP_FILE, await map.text());
} finally {
  await publisher.stop();
}

// The two pipelines compared over the same Drive, as during a move.
writeFileSync(
  COMPARISON_FILE,
  JSON.stringify(
    await compareStore({
      projectRoot: here('../../../../fixtures/project/'),
      bucket: 'fixture-store-production',
      local: join(STATE_DIRECTORY, 'v3'),
    }),
  ),
);

const site = await unstable_dev(here('./site.worker.ts'), {
  config: here('./site.wrangler.jsonc'),
  persistTo: STATE_DIRECTORY,
  ip: '127.0.0.1',
  port: PORT,
  localProtocol: 'http',
  logLevel: 'error',
  experimental,
});
console.log(`The store site is served at http://127.0.0.1:${PORT}/.`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void site.stop().finally(() => process.exit(0));
  });
}
