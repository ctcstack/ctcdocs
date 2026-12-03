/**
 * A Worker that publishes one document into the store from in-memory Drive
 * answers, for the test that runs the publisher's conversion in `workerd`
 * (ADR-053). It answers with what the test compares against Node's.
 */
import { runStoreCase, type StoreCase } from './store-document-fixture.js';

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const input = (await request.json()) as StoreCase;
      return Response.json(await runStoreCase(input));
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
