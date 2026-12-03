/**
 * A Worker that plans a publish from the store and confirms it, for the test
 * that runs the publisher's planning in `workerd` (ADR-053). It answers with
 * what the test compares against Node's plan of the same input.
 */
import type { DriveItem } from '../google/drive-types.js';
import { changedSincePlan } from '../planning/confirm-plan.js';
import { planFromStore } from '../planning/store-plan.js';
import type { PublishedManifest } from '../store/manifest.js';
import { common, decisions, select } from './store-plan-fixture.js';

export interface PlannerRequest {
  manifest: PublishedManifest;
  items: DriveItem[];
  missing: string[];
  /** The listing the confirm step sees after the exports. */
  confirmed: DriveItem[];
}

/** The plan and the confirm step's answer, as the test compares them. */
export function plannedForComparison(request: PlannerRequest) {
  const plan = planFromStore({
    ...common(request.items),
    manifest: request.manifest,
    missing: request.missing,
  });
  const exported = plan.documents
    .filter((planned) => planned.needsExport)
    .map((planned) => planned.selected.item.id);
  return {
    decisions: decisions(plan),
    heldBack: changedSincePlan(
      plan.selection,
      select(request.confirmed),
      exported,
    ),
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const input = (await request.json()) as PlannerRequest;
      return Response.json(plannedForComparison(input));
    } catch (error: unknown) {
      return Response.json(
        {
          error:
            error instanceof Error ? `${error.name}: ${error.message}` : '',
        },
        { status: 500 },
      );
    }
  },
};
