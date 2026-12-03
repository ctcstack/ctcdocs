/**
 * One document's publish in `workerd`, where the publisher's Workflow runs
 * it (ADR-053): a Doc from either export, a PDF, spreadsheets and a
 * recording. The Worker is bundled by Wrangler as a deployment bundles it,
 * so a PDF or workbook reader that `workerd` cannot load, or a hash it
 * computes otherwise, fails here before it fails a publish.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import { CASES } from '../test-support/store-document-cases.js';
import {
  runStoreCase,
  type StoreCase,
} from '../test-support/store-document-fixture.js';

describe('one document published in workerd', () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    worker = await unstable_dev(
      fileURLToPath(
        new URL(
          '../test-support/workerd-store-document.worker.ts',
          import.meta.url,
        ),
      ),
      {
        compatibilityDate: '2026-09-01',
        compatibilityFlags: ['nodejs_compat'],
        logLevel: 'error',
        experimental: {
          disableExperimentalWarning: true,
          disableDevRegistry: true,
        },
      },
    );
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  async function inWorkerd(input: StoreCase): Promise<unknown> {
    const send = () =>
      worker.fetch('http://publisher/', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    // A transport error under load is retried once, as for the converter.
    let response: Awaited<ReturnType<typeof send>>;
    try {
      response = await send();
    } catch (error: unknown) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
      response = await send();
    }
    const body: unknown = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    return body;
  }

  it.each(Object.entries(CASES))(
    'publishes %s as Node does',
    async (_, input) => {
      const expected = await runStoreCase(input);
      expect(await inWorkerd(input)).toEqual(
        JSON.parse(JSON.stringify(expected)) as unknown,
      );
    },
    120_000,
  );
});
