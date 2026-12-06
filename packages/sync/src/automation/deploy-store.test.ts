import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/*
 * The deploy workflow deploys an environment in the store (ADR-053) with
 * its publisher, from a store build. These checks read the workflow every
 * project calls, and run its reading of an environment's mode against the
 * fixture project, which moves its staging environment to the store.
 */
const workflowFile = new URL(
  '../../../../.github/workflows/project-deploy.yml',
  import.meta.url,
);
const fixtureConfiguration = fileURLToPath(
  new URL('../../../../fixtures/project/site.config.json', import.meta.url),
);

/** How the workflow reads an environment's mode from the configuration. */
const MODE = '.deployment.environments[$env].content // .content.mode // "git"';

interface Step {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
}

async function workflow() {
  const text = await readFile(workflowFile, 'utf8');
  const parsed = parse(text) as {
    jobs: Record<string, { steps: Step[] }>;
  };
  return { text, jobs: parsed.jobs };
}

const stepIndex = (steps: readonly Step[], name: string) => {
  const index = steps.findIndex((step) => step.name === name);
  expect(index, name).toBeGreaterThanOrEqual(0);
  return index;
};

describe('the deploy of an environment in the store', () => {
  it("reads each environment's mode as the configuration gives it", async () => {
    const { text } = await workflow();
    // Once to deploy without a corpus, once to choose the steps.
    expect(text.split(MODE).length - 1).toBe(2);

    const mode = (environment: string) =>
      execFileSync(
        'jq',
        ['-er', '--arg', 'env', environment, MODE, fixtureConfiguration],
        { encoding: 'utf8' },
      ).trim();
    expect(mode('production')).toBe('git');
    expect(mode('staging')).toBe('store');
  });

  it('builds for the environment it deploys', async () => {
    const { jobs } = await workflow();
    const steps = jobs.deploy?.steps ?? [];
    const build =
      steps[stepIndex(steps, 'Build static assets from the verified commit')];
    expect(build?.run).toBe('pnpm build');
    expect(build?.env?.CTCDOCS_ENVIRONMENT).toBe(
      '${{ inputs.wrangler_environment }}',
    );
  });

  it('deploys the publisher after the migrations and before the site Worker', async () => {
    const { jobs } = await workflow();
    const steps = jobs.deploy?.steps ?? [];
    const migrations = stepIndex(steps, 'Apply the state database migrations');
    const publisher = stepIndex(steps, 'Deploy the publisher');
    const site = stepIndex(steps, 'Deploy with Wrangler');

    expect(migrations).toBeLessThan(publisher);
    expect(publisher).toBeLessThan(site);
    expect(steps[publisher]?.if).toContain(
      "steps.target.outputs.content == 'store'",
    );
    expect(steps[publisher]?.run).toContain(
      'wrangler deploy --config wrangler.publisher.jsonc',
    );
  });
});
