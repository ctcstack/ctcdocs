/**
 * The publisher (ADR-053): a Worker whose Workflow publishes a store-mode
 * project from its Shared Drive into the content bucket, one step per
 * document. A project in Git mode never deploys it.
 *
 * Its probe (`probe.ts`) starts every run. Its Drive is passed in, so a
 * test runs the same Worker over a synthetic Drive. A step returns identifiers, counts and codes, which is all the
 * Workflow keeps; a failure is turned into a code before the Workflow records
 * it, and logged by step and code only, so no message quotes a document.
 */
import {
  type AccessConfiguration,
  fetchCharacterLimit,
  keepsContentInStore,
  parseSiteConfiguration,
} from '@ctcstack/ctcdocs-core';
import type { DriveFingerprint } from '@ctcstack/ctcdocs-sync/probe';
import {
  type PartsRenderer,
  type PublisherDrive,
  type PublisherSettings,
  type PublishSteps,
  type PublisherScan,
  type PublisherScanFiles,
  publisherScan,
  PublishStepError,
  runPublish,
} from '@ctcstack/ctcdocs-sync/publisher';
import { type R2BucketLike, r2StoreBucket } from '@ctcstack/ctcdocs-sync/store';
import {
  type WorkflowEvent,
  WorkflowEntrypoint,
  type WorkflowStep,
} from 'cloudflare:workers';
import { z } from 'zod';

import type { SnapshotNamespace } from '../directory/refresh-snapshot.js';
import {
  type DurableObjectStateLike,
  type IndexLike,
  publisherStatus,
  publisherTick,
  requestPublish,
  type PublisherProbeState,
  type WorkflowLike,
} from './probe.js';
import type { StateDatabase } from '../state/database.js';
import { publishRecords } from '../state/publish-records.js';
import { partsRenderer } from './render/parts.js';
import { reportPages } from './render/reports.js';

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: string, init?: RequestInit): Promise<Response>;
  };
}

/** The part of an AI Search instance binding the publisher uses. */
interface AiSearchLike {
  readonly jobs: { create(): Promise<unknown> };
}

export interface PublisherEnv {
  readonly CONTENT?: R2BucketLike;
  /**
   * The AI Search instance that indexes the bucket's `md/` objects. A
   * publish starts its sync; without it, the instance's own interval does.
   */
  readonly KB_SEARCH?: AiSearchLike;
  readonly PUBLISH?: WorkflowLike;
  /**
   * The database of operational state (ADR-050), where a publish records
   * what it changed (ADR-053, step 7); without it, nothing is recorded.
   */
  readonly KB_STATE_DB?: StateDatabase;
  /** The probe's one Durable Object, which starts every run. */
  readonly PROBE?: DurableObjectNamespaceLike;
  readonly CF_VERSION_METADATA?: { readonly id: string };
  /**
   * The KV namespace the site's Worker reads the directory snapshot from,
   * which a private environment's publisher keeps (ADR-040).
   */
  readonly KB_STATE?: SnapshotNamespace;
  readonly GOOGLE_DRIVE_ID?: string;
  readonly GOOGLE_ROOT_FOLDER_ID?: string;
  readonly GOOGLE_IGNORED_FOLDER_IDS?: string;
}

const driveIdentifier = z.string().regex(/^[A-Za-z0-9_-]+$/u);

/** The publisher's variables. A missing or malformed one stops it, by name. */
const publisherEnvironmentSchema = z.object({
  GOOGLE_DRIVE_ID: driveIdentifier,
  GOOGLE_ROOT_FOLDER_ID: driveIdentifier,
  GOOGLE_IGNORED_FOLDER_IDS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .pipe(z.array(driveIdentifier)),
});

/** The site's hostnames: a link to any other opens in a new tab. */
function siteHostnames(configuration: unknown): string[] {
  const { deployment } = parseSiteConfiguration(configuration);
  return [
    ...new Set(
      Object.values(deployment.environments).map(
        (environment) => environment.hostname,
      ),
    ),
  ].sort();
}

/**
 * What a publish reads of the project: its configuration, which must be in
 * store mode, and the Drive its variables name.
 */
export function publisherSettings(
  configuration: unknown,
  env: PublisherEnv,
): PublisherSettings {
  const parsed = publisherEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    // Names the variables, never their values.
    const names = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0]))),
    ].sort();
    throw new Error(
      `The publisher's variables are invalid: ${names.join(', ')}.`,
    );
  }
  const site = parseSiteConfiguration(configuration);
  if (!keepsContentInStore(site)) {
    throw new Error(
      'The publisher runs only for a project that keeps an environment in the store.',
    );
  }
  const access: AccessConfiguration | undefined = site.access;
  return {
    driveId: parsed.data.GOOGLE_DRIVE_ID,
    rootFolderId: parsed.data.GOOGLE_ROOT_FOLDER_ID,
    ignoredFolderIds: parsed.data.GOOGLE_IGNORED_FOLDER_IDS,
    access,
    companyFactsSheet: site.facts?.sheet,
    navigation: {
      addresses: site.navigation.addresses,
      sectionIndexPages: site.navigation.sectionIndexPages,
      nameScripts: site.navigation.nameScripts,
    },
    siteOrigins: [
      ...new Set(
        Object.values(site.deployment.environments).map(
          (environment) => environment.url,
        ),
      ),
    ],
    notes: {
      largeImageMegabytes: site.sync.largeImageMegabytes,
      largeDocumentCharacters: site.sync.largeDocumentCharacters,
      fetchCharacters: fetchCharacterLimit(site.mcp),
      staleAfterMonths: site.sync.staleAfterMonths,
      staleFolders: site.sync.staleFolders.map(({ folder, months }) => ({
        folder,
        months,
      })),
    },
    contentHealth: {
      rules: site.contentHealth,
      landingTitles: site.navigation.landingDocumentTitles,
    },
  };
}

/**
 * How long a sync may take to start before it counts as refused: a hung
 * call would otherwise hold the run's last step, or the probe's tick.
 */
export const INDEX_SYNC_TIMEOUT_MILLISECONDS = 30_000;

/** The bound index, as a publish and the probe start its sync. */
export function indexOf(env: PublisherEnv): IndexLike | undefined {
  const search = env.KB_SEARCH;
  if (!search) {
    return undefined;
  }
  return {
    sync: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          search.jobs.create(),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error('The index did not answer in time.'));
            }, INDEX_SYNC_TIMEOUT_MILLISECONDS);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** A failure as a code: its own code, Google's category, or its kind. */
export function failureCode(error: unknown): string {
  if (error instanceof PublishStepError) {
    return error.code;
  }
  if (error instanceof Error) {
    const { category } = error as { category?: unknown };
    if (error.name === 'GoogleApiError' && typeof category === 'string') {
      return `google-${category}`;
    }
    return /^[A-Za-z]{1,64}$/u.test(error.name) ? error.name : 'Error';
  }
  return 'unknown';
}

/** A Workflow's steps, each failure recorded and logged as a code. */
function codedSteps(step: WorkflowStep): PublishSteps {
  return {
    do: (name, run) =>
      step.do(name, async () => {
        try {
          return await run();
        } catch (error: unknown) {
          const code = failureCode(error);
          console.error(
            JSON.stringify({ event: 'publish-step-failed', step: name, code }),
          );
          throw new PublishStepError(code);
        }
      }),
  };
}

export interface PublisherOptions {
  /** The configuration the Worker is bundled with. */
  readonly configuration: unknown;
  /**
   * The project's `.gitleaks.toml` and `.gitleaksignore`, bundled with it,
   * which each document's secret scan reads (ADR-056).
   */
  readonly scanFiles: PublisherScanFiles;
  /** Drive, as the Worker's identity reads it. */
  readonly drive: (
    env: PublisherEnv,
    settings: PublisherSettings,
  ) => PublisherDrive;
  /** The probe's reading of Drive: its metadata only. */
  readonly readFingerprint: (
    env: PublisherEnv,
    settings: PublisherSettings,
  ) => Promise<DriveFingerprint>;
  /**
   * What the cron does beside the probe's tick: in a store project, the
   * directory snapshot (ADR-040) and the database's upkeep (ADR-050), which
   * a Git project's directory and site Workers do.
   */
  readonly scheduledTasks?: readonly ScheduledTask[];
}

/** A task the publisher's cron runs on its own: one failing stops no other. */
interface ScheduledTask {
  /** Names the task in a failure, never anything it read. */
  readonly name: string;
  readonly run: (env: PublisherEnv, now: number) => Promise<void>;
}

const STATE_KEY = 'state';

/** The probe's Durable Object, by its one name. */
function probeOf(env: PublisherEnv) {
  if (!env.PROBE) {
    throw new Error("The publisher's PROBE Durable Object binding is missing.");
  }
  return env.PROBE.get(env.PROBE.idFromName('probe'));
}

/** What the publisher's entry exports. */
export interface PublisherWorker {
  readonly Publish: new (
    context: unknown,
    env: PublisherEnv,
  ) => WorkflowEntrypoint<PublisherEnv, unknown> & {
    run(event: WorkflowEvent<unknown>, step: WorkflowStep): Promise<unknown>;
  };
  readonly PublisherProbe: new (
    state: DurableObjectStateLike,
    env: PublisherEnv,
  ) => { fetch(request: Request): Promise<Response> };
  readonly handler: {
    fetch(request: Request, env: PublisherEnv): Promise<Response>;
    scheduled(controller: unknown, env: PublisherEnv): Promise<void>;
  };
}

/** The publisher Worker: its Workflow, its probe and its handlers. */
export function publisherWorker(options: PublisherOptions): PublisherWorker {
  /*
   * Read once an isolate. The files are bundled, so a configuration the
   * port refuses is refused by every run, which stops before planning.
   */
  let scan: Promise<PublisherScan> | undefined;
  /**
   * Built once an isolate, so its code frames' highlighter loads once; a
   * build that failed is tried again by the next run.
   */
  let parts: Promise<PartsRenderer> | undefined;

  class Publish extends WorkflowEntrypoint<PublisherEnv, unknown> {
    async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
      const settings = publisherSettings(options.configuration, this.env);
      if (!this.env.CONTENT) {
        throw new Error("The publisher's CONTENT bucket binding is missing.");
      }
      scan ??= publisherScan(options.scanFiles);
      parts ??= partsRenderer(siteHostnames(options.configuration)).catch(
        (error: unknown) => {
          parts = undefined;
          throw error;
        },
      );
      const result = await runPublish(codedSteps(step), {
        bucket: r2StoreBucket(this.env.CONTENT),
        drive: options.drive(this.env, settings),
        settings,
        runId: event.instanceId,
        scan: await scan,
        index: indexOf(this.env),
        now: () => new Date(),
        parts: await parts,
        pages: reportPages(options.configuration),
        records: this.env.KB_STATE_DB
          ? publishRecords(this.env.KB_STATE_DB, () => Date.now())
          : undefined,
      });
      console.log(JSON.stringify({ event: 'publish', ...result }));
      return result;
    }
  }

  /**
   * The probe's one Durable Object. It does one thing at a time, so a tick
   * and "Sync now" never start two runs; a tick that finds another waiting
   * or going is skipped, as the next comes five minutes later.
   */
  class PublisherProbe {
    private queue: Promise<unknown> = Promise.resolve();
    private tickWaiting = false;

    constructor(
      private readonly state: DurableObjectStateLike,
      private readonly env: PublisherEnv,
    ) {}

    private serially<T>(work: () => Promise<T>): Promise<T> {
      const result = this.queue.then(work);
      this.queue = result.catch(() => undefined);
      return result;
    }

    private workflow(): WorkflowLike {
      if (!this.env.PUBLISH) {
        throw new Error("The publisher's PUBLISH Workflow binding is missing.");
      }
      return this.env.PUBLISH;
    }

    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (pathname === '/status' && request.method === 'GET') {
        const state =
          await this.state.storage.get<PublisherProbeState>(STATE_KEY);
        return Response.json(publisherStatus(state, Date.now()));
      }
      if (request.method !== 'POST') {
        return new Response(null, { status: 405 });
      }
      if (pathname === '/tick') {
        if (this.tickWaiting) {
          console.log(JSON.stringify({ event: 'probe-skipped' }));
          return new Response(null, { status: 204 });
        }
        this.tickWaiting = true;
        await this.serially(async () => {
          try {
            const settings = publisherSettings(options.configuration, this.env);
            const previous =
              await this.state.storage.get<PublisherProbeState>(STATE_KEY);
            const next = await publisherTick(previous, {
              workflow: this.workflow(),
              readFingerprint: () =>
                options.readFingerprint(this.env, settings),
              now: () => Date.now(),
              version: this.env.CF_VERSION_METADATA?.id,
              index: indexOf(this.env),
            });
            await this.state.storage.put(STATE_KEY, next);
          } finally {
            this.tickWaiting = false;
          }
        });
        return new Response(null, { status: 204 });
      }
      if (pathname === '/request') {
        const { request: answer } = await this.serially(async () => {
          const previous =
            await this.state.storage.get<PublisherProbeState>(STATE_KEY);
          const result = await requestPublish(previous, {
            workflow: this.workflow(),
            now: () => Date.now(),
          });
          await this.state.storage.put(STATE_KEY, result.state);
          return result;
        });
        const status = answer.started
          ? 202
          : answer.reason === 'running'
            ? 409
            : 429;
        return Response.json(answer, { status });
      }
      return new Response(null, { status: 404 });
    }
  }

  /**
   * `POST /publish` asks the probe for a run ("Sync now") and answers its
   * instance; `GET /publish?id=` answers an instance's status; `GET
   * /status` answers the probe's age. The Worker has no route: only a
   * binding or local development reaches it.
   */
  async function fetch(request: Request, env: PublisherEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/status') {
      return request.method === 'GET'
        ? probeOf(env).fetch('https://probe/status')
        : new Response(null, { status: 405, headers: { allow: 'GET' } });
    }
    if (url.pathname !== '/publish') {
      return new Response(null, { status: 404 });
    }
    if (request.method === 'POST') {
      return probeOf(env).fetch('https://probe/request', { method: 'POST' });
    }
    if (request.method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (!env.PUBLISH) {
        return new Response(null, { status: 503 });
      }
      if (!/^[\w-]{1,64}$/u.test(id)) {
        return new Response(null, { status: 400 });
      }
      const instance = await env.PUBLISH.get(id);
      return Response.json(await instance.status());
    }
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
  }

  /**
   * The cron fired: hand the tick to the probe's Durable Object, and run
   * each scheduled task beside it. One failing stops none of the others; the
   * invocation fails, by name, once all have finished.
   */
  async function scheduled(_controller: unknown, env: PublisherEnv) {
    const now = Date.now();
    const tasks: ScheduledTask[] = [
      {
        name: 'probe',
        run: async () => {
          const response = await probeOf(env).fetch('https://probe/tick', {
            method: 'POST',
          });
          if (!response.ok) {
            throw new Error(
              `The probe's tick failed (${String(response.status)}).`,
            );
          }
        },
      },
      ...(options.scheduledTasks ?? []),
    ];
    // A task that throws before it returns a promise fails alone too.
    const results = await Promise.allSettled(
      tasks.map(async (task) => task.run(env, now)),
    );
    const failed = tasks.filter(
      (_task, index) => results[index]?.status === 'rejected',
    );
    if (failed.length > 0) {
      throw new Error(
        `The scheduled ${failed.map((task) => task.name).join(', ')} failed.`,
      );
    }
  }

  return { Publish, PublisherProbe, handler: { fetch, scheduled } };
}
