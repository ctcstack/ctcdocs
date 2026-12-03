/**
 * A Worker that publishes twice over the assembly fixture, for the test that
 * runs the publisher's assembly in `workerd` (ADR-053). It answers with what
 * the test compares against Node's runs of the same input.
 */
import type { DriveItem } from '../google/drive-types.js';
import { EMPTY, publishRun } from './assemble-fixture.js';

export interface AssembleRequest {
  first: DriveItem[];
  second: DriveItem[];
  links: Record<string, string[]>;
}

/** Both runs' manifests, maps and `md/` objects, as JSON can carry them. */
export async function assembledForComparison(request: AssembleRequest) {
  const first = await publishRun({
    previous: EMPTY,
    items: request.first,
    links: request.links,
  });
  const second = await publishRun(
    {
      previous: first.assembled.manifest,
      items: request.second,
      links: request.links,
    },
    first.bucket,
  );
  return [first, second].map(({ assembled, read }) => ({
    manifest: assembled.manifest,
    map: assembled.map,
    md: {
      put: assembled.md.put.map(({ bytes, metadata }) => ({
        text: new TextDecoder().decode(bytes),
        metadata,
      })),
      delete: assembled.md.delete,
    },
    widened: assembled.widened,
    read,
  }));
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const input = (await request.json()) as AssembleRequest;
      return Response.json(await assembledForComparison(input));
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
