/**
 * Builds the fixture project once more as a store project (ADR-053), so CI
 * cuts the shells the platform's own components draw: a document's page in
 * each frame, a folder's, the home page and the full index. A component
 * whose markup no longer matches what the cutters expect fails here, not
 * in a project's first build after a release. `pnpm fixtures:render` then
 * checks the site Worker can fill what this build wrote.
 *
 * The project is copied to `fixtures/.store-project/`, which Git and the
 * linters ignore, with its dependencies linked, so its own build and its
 * access map are left as they are; Vite builds a project only inside the
 * workspace its packages are in. Nothing is deployed.
 *
 * The copy keeps the Git corpus, as a project's repository does while it
 * moves to the store: a store build must leave it out, and the store suite
 * fails if a page built from it shadows a document in the bucket.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the store build is written; the render tests read it there. */
const STORE_FIXTURE = fileURLToPath(
  new URL('./.store-project/', import.meta.url),
);

const project = fileURLToPath(new URL('./project/', import.meta.url));

// What a build or a test run leaves, which the copy does without.
const LEFT_OUT = new Set([
  'node_modules',
  'dist',
  '.astro',
  '.ctcdocs',
  '.tmp',
  '.wrangler',
  'test-results',
  'playwright-report',
]);

rmSync(STORE_FIXTURE, { recursive: true, force: true });
mkdirSync(STORE_FIXTURE, { recursive: true });
for (const entry of readdirSync(project)) {
  if (!LEFT_OUT.has(entry)) {
    cpSync(join(project, entry), join(STORE_FIXTURE, entry), {
      recursive: true,
    });
  }
}
symlinkSync(
  join(project, 'node_modules'),
  join(STORE_FIXTURE, 'node_modules'),
  'dir',
);

const configuration = join(STORE_FIXTURE, 'site.config.json');
const site = JSON.parse(readFileSync(configuration, 'utf8'));
site.content = { mode: 'store' };
for (const [name, environment] of Object.entries(
  site.deployment.environments,
)) {
  environment.bucket = `fixture-store-${name}`;
}
writeFileSync(configuration, `${JSON.stringify(site, null, 2)}\n`);

// Run by Node itself, so it starts on every platform the same way.
execFileSync(
  process.execPath,
  [join(project, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'],
  { cwd: STORE_FIXTURE, stdio: 'inherit' },
);
