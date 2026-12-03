/**
 * A whole publish in `workerd` (ADR-053): the publisher Worker, bundled by
 * Wrangler as a deployment bundles it, runs its Workflow over a synthetic
 * Drive into a local R2 bucket, and the bucket is checked after.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

describe('the publisher Worker in workerd', () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    worker = await unstable_dev(here('./test-support.worker.ts'), {
      config: here('./test-support.wrangler.jsonc'),
      persist: false,
      logLevel: 'error',
      experimental: {
        disableExperimentalWarning: true,
        disableDevRegistry: true,
      },
    });
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  async function publishAndWait(): Promise<{ status: string }> {
    const started = await worker.fetch('http://publisher/publish', {
      method: 'POST',
    });
    expect(started.status).toBe(202);
    const { id } = (await started.json()) as { id: string };
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await worker.fetch(
        `http://publisher/publish?id=${encodeURIComponent(id)}`,
      );
      const status = (await response.json()) as { status: string };
      if (!['queued', 'running', 'waiting'].includes(status.status)) {
        return status;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('The publish did not finish.');
  }

  it('publishes every document and leaves a checked store', async () => {
    const status = await publishAndWait();

    expect(status).toMatchObject({
      status: 'complete',
      output: { committed: true, documents: 2, held: 0, widened: 0 },
    });
    const inspected = await (
      await worker.fetch('http://publisher/inspect')
    ).json();
    expect(inspected).toEqual({
      published: true,
      documents: ['doc-api', 'doc-welcome'],
      check: { missing: [], staleMd: [], extraMd: [] },
      runs: 0,
    });
  }, 120_000);

  it('publishes nothing new over an unchanged Drive', async () => {
    const status = await publishAndWait();

    expect(status).toMatchObject({
      status: 'complete',
      output: { documents: 2, held: 0 },
    });
  }, 120_000);
});
