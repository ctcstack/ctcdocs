import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import {
  probeScopeMismatches,
  readProbeScopeMismatches,
} from './probe-scope.js';

const SYNC = {
  GOOGLE_DRIVE_ID: 'drive-id',
  GOOGLE_ROOT_FOLDER_ID: 'root-id',
  GOOGLE_IGNORED_FOLDER_IDS: ['ignored-a', 'ignored-b'],
};

function directory(vars: Record<string, unknown> | undefined) {
  return { env: { production: { ...(vars ? { vars } : {}) } } };
}

describe("the probe's copy of the sync's Drive scope (ADR-057)", () => {
  it('agrees when the values match, in any order and spacing', () => {
    expect(
      probeScopeMismatches(
        directory({
          GOOGLE_DRIVE_ID: 'drive-id',
          GOOGLE_ROOT_FOLDER_ID: 'root-id',
          GOOGLE_IGNORED_FOLDER_IDS: ' ignored-b,ignored-a ',
        }),
        SYNC,
      ),
    ).toEqual([]);
  });

  it('has nothing to compare when the project runs no probe', () => {
    expect(probeScopeMismatches(directory(undefined), SYNC)).toEqual([]);
    expect(probeScopeMismatches(undefined, SYNC)).toEqual([]);
  });

  it('names each variable that differs, never its value', () => {
    expect(
      probeScopeMismatches(
        directory({
          GOOGLE_DRIVE_ID: 'drive-id',
          GOOGLE_ROOT_FOLDER_ID: 'old-root',
          GOOGLE_IGNORED_FOLDER_IDS: 'ignored-a',
        }),
        SYNC,
      ),
    ).toEqual(['GOOGLE_ROOT_FOLDER_ID', 'GOOGLE_IGNORED_FOLDER_IDS']);
  });

  it("reads the project's file, with comments, and tolerates its absence", async () => {
    const root = await mkdtemp(join(tmpdir(), 'probe-scope-'));
    expect(await readProbeScopeMismatches(root, SYNC)).toEqual([]);

    await writeFile(
      join(root, PROJECT_LAYOUT.directoryWranglerConfigurationFile),
      `// The directory Worker.
{
  "env": {
    "production": {
      "vars": {
        "GOOGLE_DRIVE_ID": "another-drive",
        "GOOGLE_ROOT_FOLDER_ID": "root-id",
        "GOOGLE_IGNORED_FOLDER_IDS": "ignored-a,ignored-b",
      },
    },
  },
}
`,
    );
    expect(await readProbeScopeMismatches(root, SYNC)).toEqual([
      'GOOGLE_DRIVE_ID',
    ]);
  });
});
