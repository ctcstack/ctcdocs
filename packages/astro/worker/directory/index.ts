/**
 * The scheduled Worker that keeps the directory snapshot (ADR-040) and, where
 * a project runs it, the Drive probe (ADR-057), each on its own cron.
 *
 * A Git project deploys it; a store project's publisher keeps the snapshot
 * itself (ADR-053). It has no route: the service account keys it holds never
 * sit in the Worker that parses readers' requests.
 */
import accessMap from 'ctcdocs-access-map';

import { refreshSnapshot, type SnapshotNamespace } from './refresh-snapshot.js';
import { PROBE_SCHEDULE, runProbe, type ProbeEnv } from '../probe/index.js';

export { Probe } from '../probe/index.js';

interface Env extends ProbeEnv {
  readonly KB_STATE: SnapshotNamespace;
  readonly DIRECTORY_KEY?: string;
}

export default {
  async scheduled(
    controller: { readonly cron?: string },
    env: Env,
  ): Promise<void> {
    if (controller.cron === PROBE_SCHEDULE) {
      await runProbe(env);
      return;
    }
    await refreshSnapshot({
      state: env.KB_STATE,
      key: env.DIRECTORY_KEY,
      map: accessMap,
      now: Date.now(),
    });
  },
};
