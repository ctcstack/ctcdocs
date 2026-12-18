import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/*
 * GitHub passes nothing across owners with `secrets: inherit`, so a project
 * whose repository is not in this repository's organization or enterprise
 * names each secret it passes, and a called workflow accepts only the secrets
 * it declares. Every secret a project workflow reads is therefore declared,
 * and optional, so callers that inherit are unchanged.
 */
const WORKFLOWS = ['project-deploy', 'project-rollback', 'project-sync'];

async function read(name: string) {
  const text = await readFile(
    new URL(`../../../../.github/workflows/${name}.yml`, import.meta.url),
    'utf8',
  );
  const parsed = parse(text) as {
    on: {
      workflow_call: {
        secrets?: Record<string, { required?: boolean }>;
      };
    };
  };
  return { text, declared: parsed.on.workflow_call.secrets ?? {} };
}

describe('the secrets a project workflow reads', () => {
  it.each(WORKFLOWS)('are declared optional in %s', async (name) => {
    const { text, declared } = await read(name);
    const read_ = [
      ...new Set(
        [...text.matchAll(/\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}/gu)].map(
          (match) => match[1],
        ),
      ),
    ].sort();
    expect(read_.length).toBeGreaterThan(0);
    expect(Object.keys(declared).sort()).toEqual(read_);
    for (const secret of Object.values(declared)) {
      expect(secret.required).toBe(false);
    }
  });

  it('are read nowhere else among the project workflows', async () => {
    for (const name of ['project-ci', 'project-probe']) {
      const { text } = await read(name);
      expect(text).not.toMatch(/\$\{\{\s*secrets\./u);
    }
  });
});
