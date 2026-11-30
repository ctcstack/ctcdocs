/**
 * The Drive probe (ADR-057) reads Drive with a copy of the sync's scope: the
 * Drive, the root folder and the ignored folders, set as variables of the
 * directory Worker, while the sync reads them from its own environment.
 * Nothing else ties the two copies together, and a probe that watches less
 * than the sync publishes misses changes. Every sync run compares them.
 *
 * Node-only: it reads the project's file. It is not part of the module the
 * Worker imports.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';
import { parse as parseJsonWithComments } from 'jsonc-parser';

import type { SyncConfiguration } from '../config.js';

type SyncScope = Pick<
  SyncConfiguration,
  'GOOGLE_DRIVE_ID' | 'GOOGLE_ROOT_FOLDER_ID' | 'GOOGLE_IGNORED_FOLDER_IDS'
>;

function identifiers(value: unknown): string {
  return [
    ...new Set(
      String(value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ]
    .sort()
    .join(',');
}

/**
 * The names of the scope variables the probe holds with another value than
 * the sync, in a parsed `wrangler.directory.jsonc`. Empty when the file runs
 * no probe. Names only: the values stay out of the log.
 */
export function probeScopeMismatches(
  directory: unknown,
  configuration: SyncScope,
): string[] {
  const vars = (
    directory as { env?: { production?: { vars?: Record<string, unknown> } } }
  )?.env?.production?.vars;
  if (vars === undefined || vars === null || typeof vars !== 'object') {
    return [];
  }
  const mismatches: string[] = [];
  if (String(vars.GOOGLE_DRIVE_ID ?? '') !== configuration.GOOGLE_DRIVE_ID) {
    mismatches.push('GOOGLE_DRIVE_ID');
  }
  if (
    String(vars.GOOGLE_ROOT_FOLDER_ID ?? '') !==
    configuration.GOOGLE_ROOT_FOLDER_ID
  ) {
    mismatches.push('GOOGLE_ROOT_FOLDER_ID');
  }
  if (
    identifiers(vars.GOOGLE_IGNORED_FOLDER_IDS) !==
    identifiers(configuration.GOOGLE_IGNORED_FOLDER_IDS.join(','))
  ) {
    mismatches.push('GOOGLE_IGNORED_FOLDER_IDS');
  }
  return mismatches;
}

/** Reads the project's directory file, if it has one, and compares. */
export async function readProbeScopeMismatches(
  repositoryRoot: string,
  configuration: SyncScope,
): Promise<string[]> {
  let content: string;
  try {
    content = await readFile(
      resolve(
        repositoryRoot,
        PROJECT_LAYOUT.directoryWranglerConfigurationFile,
      ),
      'utf8',
    );
  } catch {
    return [];
  }
  return probeScopeMismatches(parseJsonWithComments(content), configuration);
}
