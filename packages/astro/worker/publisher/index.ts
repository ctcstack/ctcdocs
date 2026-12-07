/**
 * The publisher Worker a store-mode project deploys (ADR-053). It reads Drive
 * and the directory's groups and users as one service account, read-only,
 * with a key that lives only in this Worker's secret; a project that keeps
 * the directory reader apart sets its key as `DIRECTORY_KEY`, which the
 * directory refresh then reads instead. Its cron also keeps the directory
 * snapshot (ADR-040) and the database's upkeep (ADR-050), so a store
 * project runs no other scheduled Worker.
 */
import { readDriveFingerprint } from '@ctcstack/ctcdocs-sync/probe';
import { googlePublisherDrive } from '@ctcstack/ctcdocs-sync/publisher';
import gitleaksConfiguration from 'ctcdocs-gitleaks-configuration' with { type: 'text' };
import gitleaksIgnore from 'ctcdocs-gitleaks-ignore' with { type: 'text' };
import accessMap from 'ctcdocs-access-map';
import configuration from 'ctcdocs-site-configuration';

import type { AccessMapFile } from '../access-map.js';
import { refreshSnapshot } from '../directory/refresh-snapshot.js';
import { accessToken, parseServiceAccountKey } from '../directory/refresh.js';
import { maintainState } from '../insights/schedule.js';
import { type PublisherEnv, publisherWorker } from './worker.js';

/** Export reads content, so it needs more than the probe's metadata scope. */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const PROBE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';
/** Google's tokens last an hour; one is used for less than that. */
const TOKEN_MILLISECONDS = 45 * 60 * 1000;

interface Env extends PublisherEnv {
  readonly PUBLISHER_DRIVE_KEY?: string;
  readonly DIRECTORY_KEY?: string;
}

/** One token for the isolate's steps, asked for once however many wait. */
let token: { value: Promise<string>; until: number } | undefined;

const fetchImplementation: typeof fetch = (input, init) => fetch(input, init);

const map: AccessMapFile = accessMap;

const log = (event: Readonly<Record<string, unknown>>) =>
  console.log(JSON.stringify(event));

const worker = publisherWorker({
  configuration,
  scheduledTasks: [
    {
      name: 'directory',
      run: (env: Env, now) => {
        if (!env.KB_STATE) {
          // The snapshot ages until the gate admits members only to what
          // every member reads; the failure says why.
          throw new Error(
            "The publisher's KB_STATE namespace binding is missing.",
          );
        }
        return refreshSnapshot({
          state: env.KB_STATE,
          key: env.DIRECTORY_KEY ?? env.PUBLISHER_DRIVE_KEY,
          map,
          now,
        });
      },
    },
    {
      name: 'database',
      run: (env, now) =>
        maintainState({
          insights: map.site.insights,
          database: env.KB_STATE_DB,
          now,
          log,
        }),
    },
  ],
  scanFiles: { configuration: gitleaksConfiguration, ignore: gitleaksIgnore },
  readFingerprint: (env: Env, settings) => {
    const key = parseServiceAccountKey(
      env.PUBLISHER_DRIVE_KEY,
      'publisher Drive key',
    );
    return readDriveFingerprint({
      driveId: settings.driveId,
      rootFolderId: settings.rootFolderId,
      ignoredFolderIds: settings.ignoredFolderIds,
      fetchImplementation,
      accessTokenProvider: {
        getAccessToken: () =>
          accessToken(key, fetchImplementation, Date.now(), [PROBE_SCOPE]),
      },
    });
  },
  drive: (env: Env, settings) => {
    const key = parseServiceAccountKey(
      env.PUBLISHER_DRIVE_KEY,
      'publisher Drive key',
    );
    return googlePublisherDrive({
      driveId: settings.driveId,
      rootFolderId: settings.rootFolderId,
      fetchImplementation,
      accessTokenProvider: {
        getAccessToken: () => {
          const now = Date.now();
          if (!token || token.until <= now) {
            const value = accessToken(key, fetchImplementation, now, [
              DRIVE_SCOPE,
            ]);
            const entry = { value, until: now + TOKEN_MILLISECONDS };
            token = entry;
            value.catch(() => {
              if (token === entry) {
                token = undefined;
              }
            });
          }
          return token.value;
        },
      },
    });
  },
});

export const Publish = worker.Publish;
export const PublisherProbe = worker.PublisherProbe;
export default worker.handler;
