/*
 * The parts of `cloudflare:workers` the publisher's Workflow uses, as
 * Cloudflare documents them. The package carries no Workers types of its own,
 * and the Worker needs only these.
 */
declare module 'cloudflare:workers' {
  export class WorkerEntrypoint<Env = unknown> {
    readonly env: Env;
  }

  export interface WorkflowEvent<Params> {
    readonly payload: Readonly<Params>;
    readonly timestamp: Date;
    readonly instanceId: string;
  }

  export interface WorkflowStep {
    do<T>(name: string, callback: () => Promise<T>): Promise<T>;
  }

  export abstract class WorkflowEntrypoint<Env = unknown, Params = unknown> {
    readonly env: Env;
    constructor(context: unknown, env: Env);
    abstract run(
      event: WorkflowEvent<Params>,
      step: WorkflowStep,
    ): Promise<unknown>;
  }
}
