/**
 * The publisher's planning in `workerd`, where its Workflow runs it
 * (ADR-053). The Worker is bundled by Wrangler as a deployment bundles it,
 * so an import that `workerd` cannot load, or a hash it computes otherwise,
 * fails here before it fails a publish.
 */
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';

import type { DriveItem } from '../google/drive-types.js';
import {
  BASE,
  firstPublish,
  item,
  T1,
} from '../test-support/store-plan-fixture.js';
import {
  plannedForComparison,
  type PlannerRequest,
} from '../test-support/workerd-planner.worker.js';

const published = firstPublish(BASE, {
  'doc-c': { permanent: [], google: ['doc-new'], addresses: [] },
});

const rename = (
  items: readonly DriveItem[],
  id: string,
  name: string,
): DriveItem[] =>
  items.map((entry) => (entry.id === id ? { ...entry, name } : entry));

const CHANGED: DriveItem[] = [
  ...rename(BASE, 'doc-a', 'Alpha renamed').map((entry) =>
    entry.id === 'doc-b' ? { ...entry, modifiedTime: T1 } : entry,
  ),
  item('doc-new', 'Delta', 'root'),
];

/** Inputs that reach every kind of decision the plan makes. */
const REQUESTS: Record<string, PlannerRequest> = {
  unchanged: {
    manifest: published.store,
    items: [...BASE],
    missing: [],
    confirmed: [...BASE],
  },
  'edited, added and renamed': {
    manifest: published.store,
    items: CHANGED,
    missing: [published.store.documents['doc-c']?.objects.parts ?? ''],
    // A folder renamed while the run exported.
    confirmed: rename(CHANGED, 'team', 'Crew'),
  },
};

describe('the publisher plan in workerd', () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    worker = await unstable_dev(
      fileURLToPath(
        new URL('../test-support/workerd-planner.worker.ts', import.meta.url),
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

  it.each(Object.entries(REQUESTS))(
    'plans %s as Node does',
    async (_, request) => {
      const expected = plannedForComparison(request);
      const send = () =>
        worker.fetch('http://planner/', {
          method: 'POST',
          body: JSON.stringify(request),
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
    },
    120_000,
  );

  it('reaches decisions worth comparing', () => {
    const { decisions, heldBack } = plannedForComparison(
      REQUESTS['edited, added and renamed'] as PlannerRequest,
    );
    expect(
      decisions.documents
        .filter((entry) => entry.needsExport)
        .map((entry) => entry.id),
    ).toEqual(['doc-a', 'doc-b', 'doc-c', 'doc-new']);
    expect(Object.keys(decisions.redirects)).toHaveLength(1);
    expect(heldBack).toEqual(['doc-b']);
  });
});
