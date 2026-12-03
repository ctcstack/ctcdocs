/**
 * Stands in for the `cloudflare:workers` module in Node tests. The OAuth
 * library imports `WorkerEntrypoint` for its RPC entry, and the publisher
 * `WorkflowEntrypoint` for its Workflow, which these tests do not run.
 */
export class WorkerEntrypoint {
  readonly stub = true;
}

export class WorkflowEntrypoint {
  readonly stub = true;
}
