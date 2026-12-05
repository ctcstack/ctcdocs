/**
 * A whole publish in `workerd` (ADR-053): the publisher Worker, bundled by
 * Wrangler as a deployment bundles it, runs its Workflow over a synthetic
 * Drive into a local R2 bucket, started by its probe's Durable Object, and
 * the bucket is checked after.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import {
  RENDER_CHECK,
  renderCheck,
} from './render/render-check.test-support.js';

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
        testScheduled: true,
      },
    });
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  it("answers the probe's age, before any tick, in times and counts", async () => {
    const response = await worker.fetch('http://publisher/status');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checkedAt: null,
      checkedSecondsAgo: null,
      publishedAt: null,
      publishedSecondsAgo: null,
      failures: 0,
      running: false,
    });
    expect(
      (await worker.fetch('http://publisher/status', { method: 'POST' }))
        .status,
    ).toBe(405);
  });

  async function publishAndWait(): Promise<{ status: string }> {
    const started = await worker.fetch('http://publisher/publish', {
      method: 'POST',
    });
    expect(started.status).toBe(202);
    const { instance: id } = (await started.json()) as { instance: string };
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

  it('publishes every document, holds the one with a secret, and leaves a checked store', async () => {
    const status = await publishAndWait();

    expect(status).toMatchObject({
      status: 'complete',
      output: {
        committed: true,
        documents: 2,
        held: 1,
        widened: 0,
        index: 'owed',
        // No database is bound here; the record's own tests run its SQL.
        recorded: 'off',
        // The reports are written in workerd as in Node.
        reported: 'written',
      },
    });
    const inspected = await (
      await worker.fetch('http://publisher/inspect')
    ).json();
    expect(inspected).toEqual({
      published: true,
      documents: ['doc-api', 'doc-welcome'],
      rendered: 2,
      held: {
        'doc-key': expect.objectContaining({
          reason: 'secret-found',
          detail: 'zebra at line 1, zebra in the description',
        }) as unknown,
      },
      holdingSecret: 0,
      check: { missing: [], staleMd: [], extraMd: [] },
      runs: 0,
      syncs: 0,
    });
  }, 120_000);

  it('runs the gitleaks port as Node does', async () => {
    const response = await worker.fetch('http://publisher/scan-check');

    expect(await response.json()).toEqual([
      { ruleId: 'zebra', path: 'docs/page.md', line: 1 },
      { ruleId: 'zebra', path: 'docs/page.md', line: 3 },
    ]);
  });

  it('renders a document as Node does', async () => {
    const response = await worker.fetch('http://publisher/render-check');

    expect(await response.text()).toBe(await renderCheck(RENDER_CHECK));
  });

  it('starts no second run within a minute of the last', async () => {
    const again = await worker.fetch('http://publisher/publish', {
      method: 'POST',
    });

    expect(again.status).toBe(429);
    expect(await again.json()).toEqual({ started: false, reason: 'too-soon' });
  });

  it('runs the probe on its cron, which starts the sync the publish owes', async () => {
    const response = await worker.fetch('http://publisher/__scheduled');

    expect(response.status).toBe(200);
    const inspected = (await (
      await worker.fetch('http://publisher/inspect')
    ).json()) as { syncs: number };
    expect(inspected.syncs).toBe(1);
  });
});
