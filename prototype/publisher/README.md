# Publisher prototype

A throwaway prototype for ADR-053. It is not part of any package, is not
published, and is not merged: it exists to measure what the ADR's follow-up
asks before the decision is accepted.

- the image's cold start, without and with Chromium;
- moving the state archive through the container's outbound handler to R2;
- the time of each publish phase inside Cloudflare;
- whether a token with the _Editor_ role on two Workers can deploy them,
  static assets included.

## Pieces

- `worker.ts`: the publisher Worker. No routes; its cron starts one
  container through a Durable Object, and an outbound handler serves
  `http://state.r2/<key>` from the state bucket.
- `run.mjs`: the container's job, one scenario per start, timing every phase
  and writing a report to the bucket.
- `Dockerfile`: the image, built from a project checkout with its generated
  paths left out (`Dockerfile.dockerignore`). Two more build contexts are
  passed in: `publisher` (this directory) and `deployment` (the Wrangler
  configurations the job deploys with).

Every value that names a deployment is in the local Wrangler configurations,
which are not committed.

## Scenarios

`SCENARIO` on the Worker selects what the next tick runs:

| Scenario  | What it does                                                        |
| --------- | ------------------------------------------------------------------- |
| `off`     | nothing                                                             |
| `boot`    | starts and exits: the cold start alone                              |
| `r2`      | pulls the state, then uploads and deletes a copy of the archive     |
| `probe`   | pulls the manifest and runs the sync's inventory, dry               |
| `publish` | pulls, syncs, builds, runs the content gate, and optionally deploys |
|           | (`DEPLOY=true`) and writes the state (`WRITE_STATE=true`)           |
| `deploy`  | pulls, builds and deploys, without a sync                           |
