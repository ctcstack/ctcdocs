/**
 * The Wrangler configuration of each environment that keeps its content in
 * the store (ADR-053): its site Worker's environment in `wrangler.jsonc`,
 * and its publisher's in `wrangler.publisher.jsonc`.
 *
 * A Git project moving an environment to the store first keeps one site
 * file: Wrangler lets an environment name its own `main`, so the moving
 * environment names the store's site Worker while the others inherit the
 * gate, and the deploy, the rollback and the local store site go on reading
 * the one file. `alias` is a key of the whole file, so it names the site
 * configuration for every environment; the gate does not import it.
 *
 * Every level is strict, so a key written into variables fails here: the
 * publisher's Drive key is a secret, never a variable.
 */
import {
  PLATFORM_WORKERS,
  PROJECT_LAYOUT,
  type SiteConfiguration,
} from '@ctcstack/ctcdocs-core';
import { parse as parseJsonWithComments } from 'jsonc-parser';
import { z } from 'zod';

import {
  agentEnvironmentSchema,
  directoryOperationalSchema,
  migratedClasses,
  migrationsSchema,
  stateDatabaseSchema,
  stateNamespaceSchema,
} from './wrangler-schemas.js';

/** The site file's aliases once an environment is in the store. */
export const storeSiteAliasSchema = z
  .object({
    [PLATFORM_WORKERS.accessMapAlias]: z.literal(
      `./${PROJECT_LAYOUT.accessMapFile}`,
    ),
    [PLATFORM_WORKERS.siteConfigurationAlias]: z.literal(
      `./${PROJECT_LAYOUT.configurationFile}`,
    ),
  })
  .strict();

const single = <T extends z.ZodTypeAny>(item: T) => z.array(item).length(1);

/**
 * A store environment of the site file. Its search asks the AI Search
 * instance over the bucket whether MCP is on or not, held to each reader's
 * limit; the publisher is bound as a service for the probe's age. With MCP
 * on the OAuth library keeps its records in the state namespace; with
 * insights on it records use in the database the gate's environments would.
 */
export function storeEnvironmentSchema(options: {
  readonly workerName: string;
  readonly name: string;
  readonly hostname: string;
  readonly bucket: string;
  /** Whether the file's own `main` is the gate's, in a moving project. */
  readonly ownMain: boolean;
  readonly insights: boolean;
}) {
  return z
    .object({
      ...(options.ownMain ? { main: z.literal(PLATFORM_WORKERS.store) } : {}),
      workers_dev: z.literal(false),
      preview_urls: z.literal(false),
      routes: single(
        z
          .object({
            pattern: z.literal(options.hostname),
            custom_domain: z.literal(true),
          })
          .strict(),
      ),
      vars: z.object({ GOOGLE_CLIENT_ID: z.string().min(1) }).strict(),
      kv_namespaces: stateNamespaceSchema,
      r2_buckets: single(
        z
          .object({
            binding: z.literal(PLATFORM_WORKERS.contentBinding),
            bucket_name: z.literal(options.bucket),
          })
          .strict(),
      ),
      ai_search: agentEnvironmentSchema.ai_search,
      services: single(
        z
          .object({
            binding: z.literal(PLATFORM_WORKERS.publisherBinding),
            service: z.literal(
              `${options.workerName}-publisher-${options.name}`,
            ),
          })
          .strict(),
      ),
      ratelimits: single(
        z
          .object({
            name: z.literal(PLATFORM_WORKERS.searchLimitBinding),
            namespace_id: z.string().regex(/^\d+$/u),
            simple: z
              .object({
                limit: z.number().int().positive(),
                period: z.union([z.literal(10), z.literal(60)]),
              })
              .strict(),
          })
          .strict(),
      ),
      d1_databases: options.insights
        ? stateDatabaseSchema
        : stateDatabaseSchema.optional(),
    })
    .strict();
}

/**
 * The publisher's aliases: the site configuration, the build's access map,
 * whose groups its directory refresh reads, and the secret scan's files it
 * is bundled with, and the grammars of the languages the renderer
 * highlights in place of Shiki's themes and its WebAssembly engine, which
 * would double the bundle.
 */
const RENDER = 'node_modules/@ctcstack/ctcdocs/worker/publisher/render';
const publisherAliasSchema = z
  .object({
    [PLATFORM_WORKERS.accessMapAlias]: z.literal(
      `./${PROJECT_LAYOUT.accessMapFile}`,
    ),
    [PLATFORM_WORKERS.siteConfigurationAlias]: z.literal(
      `./${PROJECT_LAYOUT.configurationFile}`,
    ),
    [PLATFORM_WORKERS.gitleaksConfigurationAlias]: z.literal(
      `./${PROJECT_LAYOUT.gitleaksConfigurationFile}`,
    ),
    [PLATFORM_WORKERS.gitleaksIgnoreAlias]: z.literal(
      `./${PROJECT_LAYOUT.gitleaksIgnoreFile}`,
    ),
    'shiki/langs': z.literal(`./${RENDER}/shiki-languages.ts`),
    'shiki/themes': z.literal(`./${RENDER}/shiki-themes.ts`),
    'shiki/engine/oniguruma': z.literal(`./${RENDER}/shiki-oniguruma.ts`),
    'shiki/wasm': z.literal(`./${RENDER}/shiki-oniguruma.ts`),
  })
  .strict();

const driveIdentifier = z.string().regex(/^[A-Za-z0-9_-]+$/u);

/** What the store site's environment binds, which its publisher must match. */
interface StoreSiteFacts {
  readonly instance: string;
  readonly namespace: string;
  readonly database?: string;
}

function publisherEnvironmentSchema(
  site: SiteConfiguration,
  name: string,
  bucket: string,
  facts: StoreSiteFacts,
) {
  return z
    .object({
      workers_dev: z.literal(false),
      preview_urls: z.literal(false),
      // The probe, which starts the environment's runs, the directory
      // refresh and the database's upkeep (ADR-040, ADR-050, ADR-057).
      triggers: z
        .object({
          crons: z.tuple([z.literal(PLATFORM_WORKERS.probeSchedule)]),
        })
        .strict(),
      // The site's state namespace, where the directory snapshot is kept.
      kv_namespaces: single(
        z
          .object({
            binding: z.literal(PLATFORM_WORKERS.stateBinding),
            id: z.literal(facts.namespace),
          })
          .strict(),
      ),
      r2_buckets: single(
        z
          .object({
            binding: z.literal(PLATFORM_WORKERS.contentBinding),
            bucket_name: z.literal(bucket),
          })
          .strict(),
      ),
      ai_search: single(
        z
          .object({
            binding: z.literal(PLATFORM_WORKERS.searchBinding),
            instance_name: z.literal(facts.instance),
          })
          .strict(),
      ),
      // Workflow names are the account's, so each environment has its own.
      workflows: single(
        z
          .object({
            name: z.literal(`${site.deployment.workerName}-publish-${name}`),
            binding: z.literal(PLATFORM_WORKERS.publishBinding),
            class_name: z.literal(PLATFORM_WORKERS.publishClass),
          })
          .strict(),
      ),
      durable_objects: z
        .object({
          bindings: single(
            z
              .object({
                name: z.literal(PLATFORM_WORKERS.probeBinding),
                class_name: z.literal(PLATFORM_WORKERS.publisherProbeClass),
              })
              .strict(),
          ),
        })
        .strict(),
      // The site's own database, where each publish is recorded and whose
      // expired records the cron deletes.
      ...(facts.database === undefined
        ? {}
        : {
            d1_databases: single(
              z
                .object({
                  binding: z.literal(PLATFORM_WORKERS.stateDatabaseBinding),
                  database_name: z.string().min(1),
                  database_id: z.literal(facts.database),
                })
                .strict(),
            ),
          }),
      version_metadata: z
        .object({
          binding: z.literal(PLATFORM_WORKERS.versionMetadataBinding),
        })
        .strict(),
      vars: z
        .object({
          GOOGLE_DRIVE_ID: driveIdentifier,
          GOOGLE_ROOT_FOLDER_ID: driveIdentifier,
          GOOGLE_IGNORED_FOLDER_IDS: z
            .string()
            .regex(/^[A-Za-z0-9_,\s-]*$/u)
            .optional(),
        })
        .strict(),
    })
    .strict();
}

function publisherWranglerSchema(
  site: SiteConfiguration,
  facts: Readonly<Record<string, StoreSiteFacts>>,
) {
  const environments = Object.fromEntries(
    Object.entries(site.deployment.environments)
      .filter(([, environment]) => environment.content === 'store')
      .map(([name, environment]) => [
        name,
        publisherEnvironmentSchema(
          site,
          name,
          environment.bucket ?? '',
          facts[name] ?? { instance: '', namespace: '' },
        ),
      ]),
  );
  return z
    .object({
      ...directoryOperationalSchema,
      name: z.literal(`${site.deployment.workerName}-publisher`),
      main: z.literal(PLATFORM_WORKERS.publisher),
      compatibility_flags: z
        .array(z.string())
        .refine((flags) => flags.includes('nodejs_compat')),
      route: z.never().optional(),
      routes: z.never().optional(),
      workers_dev: z.literal(false),
      preview_urls: z.literal(false),
      alias: publisherAliasSchema,
      migrations: migrationsSchema.refine((migrations) =>
        migratedClasses(migrations).has(PLATFORM_WORKERS.publisherProbeClass),
      ),
      env: z.object(environments).strict(),
    })
    .strict();
}

/** What each store environment of a site file that passed its check binds. */
function storeSiteFacts(
  site: SiteConfiguration,
  wrangler: unknown,
): Record<string, StoreSiteFacts> {
  const env = ((wrangler as { env?: unknown }).env ?? {}) as Record<
    string,
    {
      ai_search?: { instance_name?: string }[];
      d1_databases?: { database_id?: string }[];
      kv_namespaces?: { binding?: string; id?: string }[];
    }
  >;
  return Object.fromEntries(
    Object.entries(site.deployment.environments)
      .filter(([, environment]) => environment.content === 'store')
      .map(([name]) => {
        const database = env[name]?.d1_databases?.[0]?.database_id;
        return [
          name,
          {
            instance: env[name]?.ai_search?.[0]?.instance_name ?? '',
            namespace:
              env[name]?.kv_namespaces?.find(
                (namespace) =>
                  namespace.binding === PLATFORM_WORKERS.stateBinding,
              )?.id ?? '',
            ...(database === undefined ? {} : { database }),
          },
        ];
      }),
  );
}

/**
 * The publisher file's errors, against the site file's store environments:
 * the same bucket, the same AI Search instance, the same state namespace and
 * the same database.
 */
export function publisherWranglerErrors(
  site: SiteConfiguration,
  wrangler: unknown,
  content: string | undefined,
): string[] {
  const file = PROJECT_LAYOUT.publisherWranglerConfigurationFile;
  const stores = Object.entries(site.deployment.environments)
    .filter(([, environment]) => environment.content === 'store')
    .map(([name]) => name)
    .sort()
    .join(', ');
  if (content === undefined) {
    return [
      `${file} is missing; the publisher of each environment in the store is deployed with it: ${stores}`,
    ];
  }
  const parsed = publisherWranglerSchema(
    site,
    storeSiteFacts(site, wrangler),
  ).safeParse(parseJsonWithComments(content));
  return parsed.success
    ? []
    : [
        `${file} must deploy Worker ${site.deployment.workerName}-publisher with main ${PLATFORM_WORKERS.publisher}, the nodejs_compat flag, the ${PLATFORM_WORKERS.accessMapAlias}, ${PLATFORM_WORKERS.siteConfigurationAlias}, ${PLATFORM_WORKERS.gitleaksConfigurationAlias}, ${PLATFORM_WORKERS.gitleaksIgnoreAlias} and Shiki aliases, a migration creating ${PLATFORM_WORKERS.publisherProbeClass}, no route or public URL, and in exactly each environment in the store its ${PLATFORM_WORKERS.contentBinding} bucket, the site's ${PLATFORM_WORKERS.searchBinding} instance, ${PLATFORM_WORKERS.stateBinding} namespace and database, the cron ${PLATFORM_WORKERS.probeSchedule}, the Workflow ${site.deployment.workerName}-publish-<environment> as ${PLATFORM_WORKERS.publishBinding}, the ${PLATFORM_WORKERS.probeBinding} Durable Object, the ${PLATFORM_WORKERS.versionMetadataBinding} version metadata and the Drive's variables; its key is a secret, never a variable: ${stores}`,
      ];
}
