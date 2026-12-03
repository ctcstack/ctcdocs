/**
 * The publisher's assembly in `workerd`, where its Workflow runs it
 * (ADR-053). The Worker is bundled by Wrangler as a deployment bundles it,
 * so an import that `workerd` cannot load, or a hash or a projection it
 * computes otherwise, fails here before it fails a publish.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import type { DriveItem } from '../google/drive-types.js';
import { BASE } from '../test-support/store-plan-fixture.js';
import {
  type AssembleRequest,
  assembledForComparison,
} from '../test-support/workerd-assemble.worker.js';

const moved: DriveItem[] = BASE.map((entry) =>
  entry.id === 'doc-b'
    ? { ...entry, name: 'Bravo', parents: ['guides'] }
    : entry,
);

/** A rename that changes an address, and a move that waits for a rule. */
const REQUEST: AssembleRequest = {
  first: [...BASE],
  second: moved,
  links: { 'doc-a': ['doc-b'], 'doc-c': ['doc-a'] },
};

describe('the publisher assembly in workerd', () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    worker = await unstable_dev(
      fileURLToPath(
        new URL('../test-support/workerd-assemble.worker.ts', import.meta.url),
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

  it('assembles as Node does', async () => {
    const expected = await assembledForComparison(REQUEST);
    const send = () =>
      worker.fetch('http://assembler/', {
        method: 'POST',
        body: JSON.stringify(REQUEST),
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
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      JSON.parse(JSON.stringify(expected)) as unknown,
    );
  }, 120_000);

  it('reaches results worth comparing', async () => {
    const [, second] = await assembledForComparison(REQUEST);
    expect(second?.widened).toEqual(['doc-b']);
    expect(second?.md.put.length).toBeGreaterThan(0);
    expect(Object.keys(second?.map.redirects ?? {})).toHaveLength(1);
  });
});
