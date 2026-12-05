/**
 * Compares what a project's two pipelines publish while it moves to the
 * store (ADR-053): the Git manifest and pages in the repository against the
 * current state of a content bucket, read through a remote binding with the
 * developer's own Cloudflare login, or `CLOUDFLARE_API_TOKEN` in CI. It only
 * reads, and no content lands on the machine.
 *
 * It prints each difference as a code and a Drive ID, or the old address of
 * a redirect, never a title or a line of text, and exits 1 when there is
 * one. `--local` reads a bucket Wrangler keeps on this machine instead.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { findProjectRoot, loadSiteConfiguration } from '@ctcstack/ctcdocs-core';
import { comparePipelines, gitSide, storeSide } from '@ctcstack/ctcdocs-sync';
import { r2StoreBucket } from '@ctcstack/ctcdocs-sync/store';

const USAGE =
  'Usage: ctcdocs-compare-store --bucket <name> [--local <Wrangler state directory>]';

/** Where the generated Wrangler configuration is kept. */
export const COMPARE_DIRECTORY = '.ctcdocs/compare-store';

/** An R2 bucket's name, as Cloudflare allows one. */
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;

export class CompareStoreError extends Error {}
class CompareStoreUsageError extends CompareStoreError {}

export function parseCompareStoreArguments(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: { bucket: { type: 'string' }, local: { type: 'string' } },
    }));
  } catch (error) {
    throw new CompareStoreUsageError(`${error.message}\n${USAGE}`);
  }
  if (!values.bucket || !BUCKET_NAME.test(values.bucket)) {
    throw new CompareStoreUsageError(`Name an R2 bucket.\n${USAGE}`);
  }
  return { bucket: values.bucket, local: values.local };
}

/** The Wrangler configuration that binds the bucket, remotely unless local. */
export function compareWranglerConfig(bucket, local) {
  return {
    name: 'ctcdocs-compare-store',
    compatibility_date: '2026-09-01',
    r2_buckets: [
      {
        binding: 'CONTENT',
        bucket_name: bucket,
        ...(local ? {} : { remote: true }),
      },
    ],
  };
}

/**
 * The differences between the Git side of `projectRoot` and the bucket, as
 * `comparePipelines` sorts them.
 */
export async function compareStore({ projectRoot, bucket, local }) {
  const site = loadSiteConfiguration(projectRoot);
  const git = await gitSide(projectRoot, site);
  const directory = join(projectRoot, COMPARE_DIRECTORY);
  await mkdir(directory, { recursive: true });
  const configPath = join(directory, 'wrangler.json');
  await writeFile(
    configPath,
    `${JSON.stringify(compareWranglerConfig(bucket, local), null, 2)}\n`,
  );
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy({
    configPath,
    envFiles: [],
    persist: local ? { path: local } : false,
    remoteBindings: !local,
  });
  try {
    const store = await storeSide(r2StoreBucket(proxy.env.CONTENT));
    return await comparePipelines(git, store);
  } finally {
    await proxy.dispose();
  }
}

export async function runCompareStore(args, cwd = process.cwd()) {
  const options = parseCompareStoreArguments(args);
  const differences = await compareStore({
    projectRoot: findProjectRoot(cwd),
    ...options,
  });
  for (const { code, id } of differences) {
    console.log(`${code} ${id}`);
  }
  console.log(
    differences.length === 0
      ? 'The pipelines publish the same.'
      : `${String(differences.length)} differences.`,
  );
  return differences.length === 0 ? 0 : 1;
}

/**
 * Whether this module is the program being run, through the symlink a
 * package manager installs a bin as.
 */
function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    process.exitCode = await runCompareStore(process.argv.slice(2));
  } catch (error) {
    console.error(
      `ERROR [COMPARE-STORE]: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = error instanceof CompareStoreUsageError ? 2 : 1;
  }
}
