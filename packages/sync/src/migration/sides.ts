/**
 * Where the comparison of a project's two pipelines reads each side
 * (ADR-053): the Git side from the project's repository, the store side
 * from its content bucket's current state. Both only read.
 */
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

import {
  generatedMarkdownHeader,
  PROJECT_LAYOUT,
  type SiteConfiguration,
} from '@ctcstack/ctcdocs-core';

import { syncManifestSchema } from '../manifest.js';
import { extractGeneratedDocumentBody } from '../markdown/generated-document.js';
import type { StoreBucket } from '../store/bucket.js';
import { parsePublishedManifest } from '../store/manifest.js';
import { readManifest, readPointer } from '../store/state.js';
import type { GitSide, StoreSide } from './compare.js';

export class ComparisonSideError extends Error {
  override readonly name = 'ComparisonSideError';
}

/** Whether `path` is `directory` or inside it. */
function within(directory: string, path: string): boolean {
  const relation = relative(directory, path);
  return (
    relation === '' || (!relation.startsWith('..') && !isAbsolute(relation))
  );
}

async function readIfPresent(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(path);
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** The Git side: the repository's manifest, pages and images. */
export async function gitSide(
  projectRoot: string,
  site: SiteConfiguration,
): Promise<GitSide> {
  const manifestPath = resolve(projectRoot, PROJECT_LAYOUT.manifestFile);
  const parsed = syncManifestSchema.safeParse(
    JSON.parse(await readFile(manifestPath, 'utf8')) as unknown,
  );
  if (!parsed.success) {
    throw new ComparisonSideError(
      'The Git manifest is not of the current schema.',
    );
  }
  const header = generatedMarkdownHeader(site);
  return {
    manifest: parsed.data,
    readBody: async (record) => {
      const bytes = await readIfPresent(
        resolve(projectRoot, record.generatedMarkdownPath),
      );
      return bytes === undefined
        ? undefined
        : extractGeneratedDocumentBody(new TextDecoder().decode(bytes), header);
    },
    readImage: async (record, url) => {
      // Only a file in the document's own assets folder, never beyond it.
      const assets = resolve(projectRoot, record.generatedAssetsDirectory);
      const page = resolve(projectRoot, record.generatedMarkdownPath);
      let path: string;
      try {
        path = resolve(dirname(page), decodeURI(url));
      } catch {
        return undefined;
      }
      return within(assets, path) && path !== assets
        ? readIfPresent(path)
        : undefined;
    },
  };
}

/** The store side: the manifest the bucket's pointer names, and its texts. */
export async function storeSide(bucket: StoreBucket): Promise<StoreSide> {
  const found = await readPointer(bucket);
  if (!found) {
    throw new ComparisonSideError('The bucket has nothing published.');
  }
  const manifest = parsePublishedManifest(
    (await readManifest(bucket, found.pointer.current.manifest)).manifest,
  );
  return {
    manifest,
    readText: async (key) => (await bucket.get(key))?.bytes,
  };
}
