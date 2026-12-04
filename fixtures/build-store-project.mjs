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
 * The copy is a store project's repository: the corpus the sync generates
 * stays out, since a store project's documents are in its bucket, and its
 * sidebar and redirects modules are empty. Pages built from the Git corpus
 * would otherwise stand at documents' addresses and shadow the bucket's.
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

import {
  GENERATED_DIRECTORY_ALLOWLIST,
  GENERATED_FILE_ALLOWLIST,
} from '@ctcstack/ctcdocs-core';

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

for (const generated of [
  ...GENERATED_DIRECTORY_ALLOWLIST,
  ...GENERATED_FILE_ALLOWLIST,
]) {
  rmSync(join(STORE_FIXTURE, generated), { recursive: true, force: true });
}
mkdirSync(join(STORE_FIXTURE, 'src', 'generated'), { recursive: true });
writeFileSync(
  join(STORE_FIXTURE, 'src', 'generated', 'sidebar.ts'),
  'export const generatedSidebar = [];\n',
);
writeFileSync(
  join(STORE_FIXTURE, 'src', 'generated', 'redirects.ts'),
  'export const generatedRedirects = {};\n',
);

// Run by Node itself, so it starts on every platform the same way.
execFileSync(
  process.execPath,
  [join(project, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'],
  { cwd: STORE_FIXTURE, stdio: 'inherit' },
);
