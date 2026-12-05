import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import {
  GENERATED_DIRECTORY_ALLOWLIST,
  GENERATED_FILE_ALLOWLIST,
  isGeneratedPathAllowed,
  keepsContentInStore,
  PLATFORM_WORKERS,
  PROJECT_LAYOUT,
  type DeploymentVisibility,
  type SiteConfiguration,
} from '@ctcstack/ctcdocs-core';
import { parse as parseJsonWithComments } from 'jsonc-parser';
import { z } from 'zod';

import {
  gitleaksExemptPatterns,
  pathAndFolders,
} from './gitleaks-configuration.js';
import { gitleaksScanner } from './scan/index.js';
import type { SyncContext } from './project-context.js';

const runCommand = promisify(execFile);

/** The KV namespace a private environment's Workers keep the snapshot in. */
const stateNamespaceSchema = z
  .array(
    z
      .object({
        binding: z.literal(PLATFORM_WORKERS.stateBinding),
        id: z.string().min(1),
      })
      .strict(),
  )
  .length(1);

/**
 * What a private environment needs for the MCP server (ADR-041): the OAuth
 * library's own KV namespace beside the state namespace, the bucket the Worker
 * publishes each document's Markdown to, and the AI Search instance that
 * indexes it.
 */
const agentEnvironmentSchema = {
  kv_namespaces: z
    .array(
      z
        .object({
          binding: z.enum([
            PLATFORM_WORKERS.stateBinding,
            PLATFORM_WORKERS.oauthBinding,
          ]),
          id: z.string().min(1),
        })
        .strict(),
    )
    .length(2)
    .refine(
      (namespaces) =>
        new Set(namespaces.map((namespace) => namespace.binding)).size === 2,
    ),
  r2_buckets: z
    .array(
      z
        .object({
          binding: z.literal(PLATFORM_WORKERS.documentsBinding),
          bucket_name: z.string().min(1),
        })
        .strict(),
    )
    .length(1),
  ai_search: z
    .array(
      z
        .object({
          binding: z.literal(PLATFORM_WORKERS.searchBinding),
          instance_name: z.string().min(1),
        })
        .strict(),
    )
    .length(1),
};

/**
 * The database of operational state (ADR-050), which insights need
 * (ADR-051). It names the platform's migrations, so that `wrangler d1
 * migrations apply` creates the tables the Worker writes to; without them
 * every write would fail, and be dropped.
 */
const stateDatabaseSchema = z
  .array(
    z
      .object({
        binding: z.literal(PLATFORM_WORKERS.stateDatabaseBinding),
        database_name: z.string().min(1),
        database_id: z.string().min(1),
        migrations_dir: z.literal(PLATFORM_WORKERS.stateMigrations),
      })
      .strict(),
  )
  .length(1);

/** An environment's MCP resources, once the schema above has accepted them. */
interface AgentResources {
  readonly kv_namespaces: readonly { binding: string; id: string }[];
  readonly r2_buckets: readonly { bucket_name: string }[];
  readonly ai_search: readonly { instance_name: string }[];
  readonly d1_databases?: readonly { database_id: string }[];
}

/**
 * Each environment publishes its own build and keeps its own grants
 * (ADR-041). Two environments sharing a bucket or an index would overwrite
 * each other's documents on every scheduled run, and OAuth state kept in the
 * namespace that holds the snapshot and the machine keys would mix records
 * any client can create with the ones that decide access. Two sharing a
 * database would report each other's use as their own.
 */
function agentResourceErrors(
  environments: Readonly<Record<string, AgentResources>>,
): string[] {
  const file = PROJECT_LAYOUT.wranglerConfigurationFile;
  const errors: string[] = [];
  const owners = new Map<string, string>();
  const sorted = Object.entries(environments).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [name, environment] of sorted) {
    const namespaces = new Map(
      environment.kv_namespaces.map((namespace) => [
        namespace.binding,
        namespace.id,
      ]),
    );
    const oauth = namespaces.get(PLATFORM_WORKERS.oauthBinding) ?? '';
    if (oauth === namespaces.get(PLATFORM_WORKERS.stateBinding)) {
      errors.push(
        `${file}: the ${name} environment's ${PLATFORM_WORKERS.oauthBinding} must be a KV namespace of its own, not the ${PLATFORM_WORKERS.stateBinding} namespace`,
      );
    }
    const resources: [string, string][] = [
      [
        `the ${PLATFORM_WORKERS.documentsBinding} bucket`,
        environment.r2_buckets[0]?.bucket_name ?? '',
      ],
      [
        `the ${PLATFORM_WORKERS.searchBinding} instance`,
        environment.ai_search[0]?.instance_name ?? '',
      ],
      [`the ${PLATFORM_WORKERS.oauthBinding} namespace`, oauth],
    ];
    if (environment.d1_databases) {
      resources.push([
        `the ${PLATFORM_WORKERS.stateDatabaseBinding} database`,
        environment.d1_databases[0]?.database_id ?? '',
      ]);
    }
    for (const [resource, value] of resources) {
      const key = JSON.stringify([resource, value]);
      const owner = owners.get(key);
      if (owner === undefined) {
        owners.set(key, name);
      } else {
        errors.push(
          `${file}: the ${owner} and ${name} environments share ${resource} ${value}; each environment needs its own`,
        );
      }
    }
  }
  return errors;
}

/**
 * A bound database is emptied of expired records by the site Worker's
 * schedule (ADR-050), whether insights are on or not: one kept after
 * insights are turned off, or with the MCP server off, still needs the cron,
 * or its records would be kept for good.
 */
function stateScheduleErrors(wrangler: unknown): string[] {
  const { env, triggers } = (wrangler ?? {}) as {
    env?: Record<string, { d1_databases?: unknown } | undefined>;
    triggers?: { crons?: unknown };
  };
  const bound = Object.entries(env ?? {})
    .filter(([, environment]) => environment?.d1_databases !== undefined)
    .map(([name]) => name)
    .sort();
  const crons = Array.isArray(triggers?.crons) ? triggers.crons : [];
  if (bound.length === 0 || crons.includes(PLATFORM_WORKERS.publishSchedule)) {
    return [];
  }
  const environments =
    bound.length === 1
      ? `the environment ${bound.join(', ')} binds`
      : `the environments ${bound.join(', ')} bind`;
  return [
    `${PROJECT_LAYOUT.wranglerConfigurationFile}: ${environments} the ${PLATFORM_WORKERS.stateDatabaseBinding} database, which needs the cron ${PLATFORM_WORKERS.publishSchedule} to delete expired records`,
  ];
}

function protectedEnvironmentSchema(
  pattern: string,
  gated: boolean,
  agents: boolean,
  insights: boolean,
) {
  const base = {
    workers_dev: z.literal(false),
    preview_urls: z.literal(false),
    routes: z
      .array(
        z.object({
          pattern: z.literal(pattern),
          custom_domain: z.literal(true),
        }),
      )
      .length(1),
  };
  /*
   * With MCP off its bindings may stay, so that turning the server off is one
   * change to the site configuration, and turning it on again finds them.
   */
  const agentBindings = agents
    ? agentEnvironmentSchema
    : {
        kv_namespaces: z.union([
          stateNamespaceSchema,
          agentEnvironmentSchema.kv_namespaces,
        ]),
        r2_buckets: agentEnvironmentSchema.r2_buckets.optional(),
        ai_search: agentEnvironmentSchema.ai_search.optional(),
      };
  return gated
    ? z
        .object({
          ...base,
          vars: z.object({ GOOGLE_CLIENT_ID: z.string().min(1) }).strict(),
          ...agentBindings,
          // Off, the database may stay, as the MCP server's bindings may.
          d1_databases: insights
            ? stateDatabaseSchema
            : stateDatabaseSchema.optional(),
        })
        .strict()
    : z.object(base).strict();
}

const accessMapAliasSchema = z
  .object({
    [PLATFORM_WORKERS.accessMapAlias]: z.literal(
      `./${PROJECT_LAYOUT.accessMapFile}`,
    ),
  })
  .strict();

/*
 * Wrangler reads its own configuration file, so the deployment target cannot be
 * injected from site.config.json at deploy time. It is checked against it
 * instead: the Worker name and every custom domain have to be the ones the
 * project declares, the set of environments has to match exactly, and no
 * environment may fall back to a public workers.dev or preview hostname.
 */
/**
 * Whether the deployment is served through the platform's Worker: when any
 * environment is private, since the Worker is one artifact for them all.
 */
function isGated(site: SiteConfiguration): boolean {
  return Object.values(site.deployment.environments).some(
    (environment) => environment.visibility === 'private',
  );
}

function wranglerConfigurationSchema(site: SiteConfiguration) {
  const { deployment } = site;
  const gated = isGated(site);
  const agents = gated && site.mcp?.enabled === true;
  const insights = agents && site.insights?.enabled === true;
  const environments = Object.fromEntries(
    Object.entries(deployment.environments).map(([name, environment]) => [
      name,
      protectedEnvironmentSchema(environment.hostname, gated, agents, insights),
    ]),
  );
  const assets = {
    directory: z.literal('./dist'),
    not_found_handling: z.literal('404-page'),
    html_handling: z.literal('auto-trailing-slash'),
  };

  /*
   * A private deployment is served through the platform's Worker, which runs
   * before every asset and is bundled with the build's access map (ADR-038).
   */
  return gated
    ? z.object({
        name: z.literal(deployment.workerName),
        main: z.literal(PLATFORM_WORKERS.gate),
        workers_dev: z.literal(false),
        preview_urls: z.literal(false),
        alias: accessMapAliasSchema,
        assets: z.object({
          ...assets,
          binding: z.literal('ASSETS'),
          run_worker_first: z.literal(true),
        }),
        env: z.object(environments).strict(),
        /*
         * The MCP server's Worker publishes the build's documents to R2 on a
         * schedule, and its OAuth library fetches client metadata documents
         * only under this flag (ADR-041).
         */
        ...(agents
          ? {
              compatibility_flags: z
                .array(z.string())
                .refine((flags) =>
                  flags.includes(PLATFORM_WORKERS.oauthCompatibilityFlag),
                ),
              triggers: z
                .object({
                  crons: z.tuple([z.literal(PLATFORM_WORKERS.publishSchedule)]),
                })
                .strict(),
            }
          : {}),
      })
    : z.object({
        name: z.literal(deployment.workerName),
        workers_dev: z.literal(false),
        preview_urls: z.literal(false),
        assets: z.object(assets),
        env: z.object(environments).strict(),
      });
}

const probeDriveIdentifier = z.string().regex(/^[A-Za-z0-9_-]+$/u);

/**
 * The Drive probe's variables (ADR-057): the Drive it reads and the workflow
 * it starts. Strict, so a key written into them fails here instead of being
 * committed: its keys are secrets.
 */
const probeVariablesSchema = z
  .object({
    GOOGLE_DRIVE_ID: probeDriveIdentifier,
    GOOGLE_ROOT_FOLDER_ID: probeDriveIdentifier,
    GOOGLE_IGNORED_FOLDER_IDS: z
      .string()
      .regex(/^[A-Za-z0-9_,\s-]*$/u)
      .optional(),
    PROBE_GITHUB_APP_ID: z.string().regex(/^[A-Za-z0-9.]+$/u),
    PROBE_GITHUB_INSTALLATION_ID: z.string().regex(/^\d+$/u),
    PROBE_REPOSITORY: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u),
    PROBE_WORKFLOW: z.string().regex(/^[A-Za-z0-9_.-]+\.ya?ml$/u),
    PROBE_REF: z.string().min(1).optional(),
    PROBE_MONTHLY_MINUTES: z.coerce.number().int().positive(),
  })
  .strict();

/** Wrangler's logging settings, the one optional block the file may add. */
const observabilitySchema = z
  .object({
    enabled: z.boolean().optional(),
    head_sampling_rate: z.number().optional(),
    logs: z
      .object({
        enabled: z.boolean().optional(),
        head_sampling_rate: z.number().optional(),
        invocation_logs: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Wrangler's operational settings a project may add to the directory
 * Worker's file. None of them can hold a variable or a binding.
 */
const directoryOperationalSchema = {
  $schema: z.string().optional(),
  account_id: z
    .string()
    .regex(/^[0-9a-f]{32}$/u)
    .optional(),
  compatibility_date: z.string().optional(),
  compatibility_flags: z.array(z.string()).optional(),
  keep_vars: z.boolean().optional(),
  limits: z
    .object({
      cpu_ms: z.number().int().positive().optional(),
      subrequests: z.number().int().positive().optional(),
    })
    .strict()
    .optional(),
  logpush: z.boolean().optional(),
  observability: observabilitySchema.optional(),
  placement: z
    .object({
      mode: z.enum(['smart', 'off']).optional(),
      hint: z
        .string()
        .regex(/^[a-z0-9-]+$/u)
        .optional(),
    })
    .strict()
    .optional(),
  tail_consumers: z
    .array(
      z
        .object({
          service: z.string().regex(/^[A-Za-z0-9_-]+$/u),
          environment: z
            .string()
            .regex(/^[A-Za-z0-9_-]+$/u)
            .optional(),
        })
        .strict(),
    )
    .optional(),
  upload_source_maps: z.boolean().optional(),
};

const durableObjectClasses = z.array(z.string().min(1)).optional();

/** Wrangler's Durable Object migrations, applied in order. */
const migrationsSchema = z
  .array(
    z
      .object({
        tag: z.string().min(1),
        new_classes: durableObjectClasses,
        new_sqlite_classes: durableObjectClasses,
        deleted_classes: durableObjectClasses,
        renamed_classes: z
          .array(
            z
              .object({ from: z.string().min(1), to: z.string().min(1) })
              .strict(),
          )
          .optional(),
      })
      .strict(),
  )
  .optional();

/** The Durable Object classes the migrations leave in place. */
function migratedClasses(
  migrations: z.infer<typeof migrationsSchema>,
): ReadonlySet<string> {
  const classes = new Set<string>();
  for (const migration of migrations ?? []) {
    for (const name of [
      ...(migration.new_classes ?? []),
      ...(migration.new_sqlite_classes ?? []),
    ]) {
      classes.add(name);
    }
    for (const { from, to } of migration.renamed_classes ?? []) {
      classes.delete(from);
      classes.add(to);
    }
    for (const name of migration.deleted_classes ?? []) {
      classes.delete(name);
    }
  }
  return classes;
}

/**
 * The scheduled Worker that refreshes the directory snapshot (ADR-040): no
 * route and no public URL, the platform's entry, the same access map and the
 * same KV namespace as the site's Worker in each environment.
 *
 * Where a project runs the Drive probe (ADR-057), the same Worker runs it on
 * a cron of its own, in production only: the production environment adds
 * that cron beside the directory's, the probe's Durable Object and its
 * variables, and the file a migration creating the object's class. Every
 * level is strict, so a key written into variables anywhere fails here;
 * Wrangler's operational settings are allowed at the top level.
 */
function directoryWranglerSchema(
  site: SiteConfiguration,
  namespaces: Readonly<Record<string, string>>,
) {
  const environments = Object.fromEntries(
    Object.keys(site.deployment.environments).map((name) => {
      const base = {
        workers_dev: z.literal(false),
        preview_urls: z.literal(false),
        kv_namespaces: z
          .array(
            z
              .object({
                binding: z.literal(PLATFORM_WORKERS.stateBinding),
                id: z.literal(namespaces[name] ?? ''),
              })
              .strict(),
          )
          .length(1),
      };
      if (name !== 'production') {
        return [name, z.object(base).strict()];
      }
      return [
        name,
        z
          .object({
            ...base,
            triggers: z
              .object({
                crons: z.tuple([
                  z.literal(PLATFORM_WORKERS.directorySchedule),
                  z.literal(PLATFORM_WORKERS.probeSchedule),
                ]),
              })
              .strict()
              .optional(),
            durable_objects: z
              .object({
                bindings: z.tuple([
                  z
                    .object({
                      name: z.literal(PLATFORM_WORKERS.probeBinding),
                      class_name: z.literal(PLATFORM_WORKERS.probeClass),
                    })
                    .strict(),
                ]),
              })
              .strict()
              .optional(),
            vars: probeVariablesSchema.optional(),
          })
          .strict()
          // The probe comes whole or not at all.
          .refine(
            (environment) =>
              new Set([
                environment.triggers === undefined,
                environment.durable_objects === undefined,
                environment.vars === undefined,
              ]).size === 1,
          ),
      ];
    }),
  );
  return z
    .object({
      ...directoryOperationalSchema,
      name: z.literal(`${site.deployment.workerName}-directory`),
      main: z.literal(PLATFORM_WORKERS.directory),
      // Environments inherit a top-level route; this Worker has none.
      route: z.never().optional(),
      routes: z.never().optional(),
      workers_dev: z.literal(false),
      preview_urls: z.literal(false),
      alias: accessMapAliasSchema,
      triggers: z
        .object({
          crons: z.tuple([z.literal(PLATFORM_WORKERS.directorySchedule)]),
        })
        .strict(),
      migrations: migrationsSchema,
      env: z.object(environments).strict(),
    })
    .strict()
    .refine((file) => {
      const production = (
        file.env as Record<string, { durable_objects?: unknown } | undefined>
      ).production;
      return (
        production?.durable_objects === undefined ||
        migratedClasses(file.migrations).has(PLATFORM_WORKERS.probeClass)
      );
    });
}

/**
 * The two surfaces that serve document content outside an HTML page: the
 * Markdown projection and the original images. Neither is covered by the meta
 * tag on a rendered page, so whatever a deployment claims about who may read it
 * has to be true of these as well.
 *
 * On a private deployment they must be cached privately and kept out of
 * indexes. On a public one the same rules would be a defect — a portal nobody
 * can index is a portal nobody finds — so the check inverts rather than
 * disappearing.
 */
/**
 * Paths that serve document content. The `llms.txt` indexes carry every
 * document's title and description (ADR-033), so they are content too.
 */
const CONTENT_SURFACES = [
  '/*.md',
  '/llms.txt',
  '/*/llms.txt',
  '/assets/generated/*',
] as const;

export interface ValidationResult {
  errors: string[];
  checkedFiles: number;
  /**
   * Whether the project has a generated corpus at all. A repository that has
   * never synced is valid — it just has nothing to build yet — and the caller
   * decides whether that is expected.
   */
  hasCorpus: boolean;
}

/**
 * Whether Git ignores a path in the repository, or `undefined` where Git
 * cannot say: not installed, or not a repository.
 */
async function gitIgnores(
  repositoryRoot: string,
  path: string,
): Promise<boolean | undefined> {
  try {
    await runCommand('git', ['check-ignore', '--quiet', '--no-index', path], {
      cwd: repositoryRoot,
    });
    return true;
  } catch (error: unknown) {
    return (error as { code?: unknown }).code === 1 ? false : undefined;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function listFilesRecursively(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nestedFiles = await Promise.all(
    entries.map(async (entry) => {
      const absolutePath = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        return listFilesRecursively(absolutePath);
      }
      return entry.isFile() ? [absolutePath] : [];
    }),
  );

  return nestedFiles.flat().sort();
}

/**
 * A Cloudflare `_headers` file, read as rules rather than as text: a line that
 * begins in column one opens a rule, and the indented lines under it are its
 * headers. Matching the file with a regular expression would accept a directive
 * that belongs to the wrong pattern.
 */
function parseHeaderRules(content: string): Map<string, string[]> {
  const rules = new Map<string, string[]>();
  let current: string[] | undefined;

  for (const line of content.split(/\r?\n/u)) {
    const withoutComment = line.split('#')[0] ?? '';
    if (withoutComment.trim().length === 0) {
      continue;
    }
    if (/^\s/u.test(withoutComment)) {
      current?.push(withoutComment.trim().toLowerCase());
      continue;
    }
    current = [];
    rules.set(withoutComment.trim(), current);
  }

  return rules;
}

async function validateHeaders(
  repositoryRoot: string,
  visibility: DeploymentVisibility,
): Promise<string[]> {
  const errors: string[] = [];
  const content = await readFile(
    resolve(repositoryRoot, PROJECT_LAYOUT.headersFile),
    'utf8',
  );
  const rules = parseHeaderRules(content);

  for (const pattern of CONTENT_SURFACES) {
    const headers = rules.get(pattern);
    if (visibility === 'public') {
      if (headers?.some((header) => header.includes('noindex'))) {
        errors.push(
          `${PROJECT_LAYOUT.headersFile} rule ${pattern} keeps a public deployment out of search indexes`,
        );
      }
      continue;
    }
    if (!headers) {
      errors.push(
        `${PROJECT_LAYOUT.headersFile} must carry a rule for ${pattern}`,
      );
      continue;
    }
    for (const directive of ['cache-control: private', 'x-robots-tag']) {
      if (!headers.some((header) => header.startsWith(directive))) {
        errors.push(
          `${PROJECT_LAYOUT.headersFile} rule ${pattern} must set ${directive}`,
        );
      }
    }
  }

  return errors;
}

/**
 * A store-mode project's publisher scans each document with the platform's
 * port of the gitleaks rules, bundled with the project's `.gitleaks.toml` and
 * `.gitleaksignore` (ADR-053). A configuration the port refuses would stop
 * every publish once deployed, and a missing ignore file would stop the
 * bundle, so both are reported here first.
 */
async function validatePublisherScanFiles(
  repositoryRoot: string,
): Promise<string[]> {
  const configurationPath = resolve(
    repositoryRoot,
    PROJECT_LAYOUT.gitleaksConfigurationFile,
  );
  const ignorePath = resolve(repositoryRoot, PROJECT_LAYOUT.gitleaksIgnoreFile);
  if (!(await pathExists(ignorePath))) {
    return [
      `${PROJECT_LAYOUT.gitleaksIgnoreFile} is missing; the publisher is bundled with it, so a store-mode project keeps one, empty if it ignores nothing`,
    ];
  }
  if (!(await pathExists(configurationPath))) {
    // Reported as missing already.
    return [];
  }
  try {
    gitleaksScanner({
      configuration: await readFile(configurationPath, 'utf8'),
      ignore: await readFile(ignorePath, 'utf8'),
    });
  } catch (error: unknown) {
    return [
      `${PROJECT_LAYOUT.gitleaksConfigurationFile} is refused by the publisher's secret scan: ${error instanceof Error ? error.message : 'it cannot be read'}`,
    ];
  }
  return [];
}

/**
 * The secret scanner's path allowlist applies to history as well as to the
 * working directory, so an exempt path that Git tracks is a file secrets could
 * hide in. This is the check that keeps the exemption honest, and it replaces
 * the shell script every project used to carry a copy of.
 */
async function validateSecretScanExemptions(
  repositoryRoot: string,
): Promise<string[]> {
  const configurationPath = resolve(
    repositoryRoot,
    PROJECT_LAYOUT.gitleaksConfigurationFile,
  );
  if (!(await pathExists(configurationPath))) {
    return [
      `${PROJECT_LAYOUT.gitleaksConfigurationFile} is missing; secret scanning has no configuration`,
    ];
  }

  const patterns: RegExp[] = [];
  const errors: string[] = [];
  for (const pattern of gitleaksExemptPatterns(
    await readFile(configurationPath, 'utf8'),
  )) {
    try {
      patterns.push(new RegExp(pattern));
    } catch {
      errors.push(
        `${PROJECT_LAYOUT.gitleaksConfigurationFile} exempts a path pattern that cannot be interpreted: ${pattern}`,
      );
    }
  }
  if (patterns.length === 0) {
    return errors;
  }

  let tracked: string[];
  try {
    const { stdout } = await runCommand('git', ['ls-files', '-z'], {
      cwd: repositoryRoot,
      maxBuffer: 64 * 1024 * 1024,
    });
    tracked = stdout.split('\0').filter((path) => path.length > 0);
  } catch {
    // Outside a Git working tree — a released tarball, a container build —
    // there is nothing to be tracked, and nothing to check.
    return errors;
  }

  for (const path of tracked) {
    if (
      pathAndFolders(path).some((walked) =>
        patterns.some((pattern) => pattern.test(walked)),
      )
    ) {
      errors.push(
        `Git tracks ${path}, which the secret scanner is configured to ignore. Remove it from the index and rotate anything it exposed.`,
      );
    }
  }

  return errors;
}

/**
 * A file each generated directory holds, standing in for all of them. The sync
 * writes nested paths — a folder per Drive folder, a directory per image — so
 * the stand-in is nested too, and a rule that only matches the top level of a
 * directory does not pass for one that covers it. The asset stands in as SVG
 * because that is the one image format a Prettier plugin can format.
 */
const REPRESENTATIVE_GENERATED_FILES: Record<
  (typeof GENERATED_DIRECTORY_ALLOWLIST)[number],
  string
> = {
  [PROJECT_LAYOUT.generatedDocumentsDirectory]: 'folder/document.md',
  [PROJECT_LAYOUT.generatedAssetsDirectory]: 'file/image.svg',
  [PROJECT_LAYOUT.generatedSourceDirectory]: 'module.ts',
};

/** The ignore files `prettier --check .` reads from the directory it runs in. */
const PRETTIER_IGNORE_FILES = ['.gitignore', '.prettierignore'] as const;

/**
 * The sync writes generated output byte for byte, and a project's verification
 * runs `prettier --check .` over the whole repository. A generated path the
 * formatter does not ignore fails that check the first time the sync writes it
 * — after a complete export, and with nothing a project could have run locally
 * to see it coming, since the file does not exist yet. So the question is put
 * to Prettier itself, for every path the allowlist names, before any of them
 * exists.
 *
 * Prettier is imported here rather than at the top of the module so that the
 * commands that never ask it anything do not load it.
 */
async function validateFormatterIgnoresGeneratedPaths(
  repositoryRoot: string,
): Promise<string[]> {
  const { getFileInfo } = await import('prettier');
  const ignorePath = PRETTIER_IGNORE_FILES.map((file) =>
    resolve(repositoryRoot, file),
  );

  const candidates = [
    ...GENERATED_DIRECTORY_ALLOWLIST.map((directory) => ({
      reported: `${directory}/`,
      probe: `${directory}/${REPRESENTATIVE_GENERATED_FILES[directory]}`,
    })),
    ...GENERATED_FILE_ALLOWLIST.map((file) => ({
      reported: file,
      probe: file,
    })),
  ];

  const formatted: string[] = [];
  for (const { reported, probe } of candidates) {
    const { ignored, inferredParser } = await getFileInfo(
      resolve(repositoryRoot, probe),
      { ignorePath },
    );
    if (!ignored && inferredParser !== null) {
      formatted.push(reported);
    }
  }

  if (formatted.length === 0) {
    return [];
  }
  return [
    `Prettier would format generated paths that the sync writes byte for byte, so \`prettier --check .\` fails once they are written: ${formatted.join(', ')}. Add them to .prettierignore.`,
  ];
}

export async function validateRepositoryContent(
  context: SyncContext,
): Promise<ValidationResult> {
  const { markdownHeader, repositoryRoot, site } = context;
  const errors: string[] = [];
  let checkedFiles = 0;

  /*
   * The built site is one artifact deployed to every environment, so the two
   * files that describe it to crawlers follow the production environment. The
   * per-environment setting still decides what the smoke test asserts about
   * each hostname.
   */
  const visibility = site.deployment.environments.production.visibility;

  // A switcher mark that is not in public/ would ship as a broken image.
  for (const [index, entry] of (site.switcher?.sites ?? []).entries()) {
    for (const [key, mark] of [
      ['iconPath', entry.iconPath],
      ['iconDarkPath', entry.iconDarkPath],
    ] as const) {
      if (
        mark !== undefined &&
        !(await pathExists(resolve(repositoryRoot, 'public', `.${mark}`)))
      ) {
        errors.push(
          `${PROJECT_LAYOUT.configurationFile} switcher.sites[${index}].${key} names ${mark}, which is not in public/`,
        );
      }
    }
  }

  const robotsContent = await readFile(
    resolve(repositoryRoot, PROJECT_LAYOUT.robotsFile),
    'utf8',
  );
  checkedFiles += 1;
  const disallowsEverything = /^\s*Disallow:\s*\/\s*$/mu.test(robotsContent);
  if (visibility === 'private' && !disallowsEverything) {
    errors.push('robots.txt must disallow all crawlers');
  }
  if (visibility === 'public' && disallowsEverything) {
    errors.push(
      'robots.txt disallows every crawler, which hides a public deployment',
    );
  }

  errors.push(...(await validateHeaders(repositoryRoot, visibility)));
  checkedFiles += 1;

  const wranglerContent = await readFile(
    resolve(repositoryRoot, PROJECT_LAYOUT.wranglerConfigurationFile),
    'utf8',
  );
  checkedFiles += 1;
  const wrangler: unknown = parseJsonWithComments(wranglerContent);
  const names = Object.keys(site.deployment.environments).sort().join(', ');
  const gated = isGated(site);
  try {
    wranglerConfigurationSchema(site).parse(wrangler);
    if (gated && site.mcp?.enabled === true) {
      errors.push(
        ...agentResourceErrors(
          (wrangler as { env: Record<string, AgentResources> }).env,
        ),
      );
    }
  } catch {
    errors.push(
      gated
        ? `${PROJECT_LAYOUT.wranglerConfigurationFile} must deploy Worker ${site.deployment.workerName} with main ${PLATFORM_WORKERS.gate}, the ASSETS binding, run_worker_first, the ${PLATFORM_WORKERS.accessMapAlias} alias, and in each environment its configured hostname, public Worker URLs disabled, the ${PLATFORM_WORKERS.stateBinding} KV namespace and a GOOGLE_CLIENT_ID var${site.mcp?.enabled ? `; with MCP on, also the ${PLATFORM_WORKERS.oauthCompatibilityFlag} compatibility flag, the cron ${PLATFORM_WORKERS.publishSchedule}, and in each environment the ${PLATFORM_WORKERS.oauthBinding} KV namespace, the ${PLATFORM_WORKERS.documentsBinding} R2 bucket and the ${PLATFORM_WORKERS.searchBinding} AI Search instance` : ''}${site.insights?.enabled ? `; with insights on, also in each environment the ${PLATFORM_WORKERS.stateDatabaseBinding} D1 database with migrations_dir ${PLATFORM_WORKERS.stateMigrations}` : ''}: ${names}`
        : `${PROJECT_LAYOUT.wranglerConfigurationFile} must deploy Worker ${site.deployment.workerName} to exactly these environments and their configured hostnames, with public Worker URLs disabled: ${names}`,
    );
  }

  if (gated) {
    errors.push(...stateScheduleErrors(wrangler));
    /*
     * The asset store applies `_redirects` before it serves a file, so a rule
     * there could answer one path with another file's bytes; the Worker
     * refuses such answers, and validation keeps them from being written.
     */
    if (await pathExists(resolve(repositoryRoot, 'public', '_redirects'))) {
      errors.push(
        'public/_redirects is not allowed on a private deployment: the Worker serves only the file it judged, and the platform writes its own redirects',
      );
    }
    if (!site.signIn) {
      errors.push(
        `${PROJECT_LAYOUT.configurationFile} must name the Workspace domains readers sign in with (signIn.workspaceDomains) for a private deployment`,
      );
    }
    const namespaces = Object.fromEntries(
      Object.entries(
        ((wrangler as { env?: Record<string, unknown> }).env ?? {}) as Record<
          string,
          { kv_namespaces?: Array<{ binding?: string; id?: string }> }
        >,
      ).map(([name, environment]) => [
        name,
        environment.kv_namespaces?.find(
          (namespace) => namespace.binding === PLATFORM_WORKERS.stateBinding,
        )?.id ?? '',
      ]),
    );
    const directoryPath = resolve(
      repositoryRoot,
      PROJECT_LAYOUT.directoryWranglerConfigurationFile,
    );
    const directoryContent = await readFile(directoryPath, 'utf8').catch(
      () => undefined,
    );
    checkedFiles += 1;
    if (directoryContent === undefined) {
      errors.push(
        `${PROJECT_LAYOUT.directoryWranglerConfigurationFile} is missing; a private deployment refreshes its directory snapshot with it`,
      );
    } else {
      try {
        directoryWranglerSchema(site, namespaces).parse(
          parseJsonWithComments(directoryContent),
        );
      } catch {
        errors.push(
          `${PROJECT_LAYOUT.directoryWranglerConfigurationFile} must deploy Worker ${site.deployment.workerName}-directory with main ${PLATFORM_WORKERS.directory}, the ${PLATFORM_WORKERS.accessMapAlias} alias, the cron ${PLATFORM_WORKERS.directorySchedule}, no route or public URL, and in each environment the site Worker's ${PLATFORM_WORKERS.stateBinding} namespace: ${names}. To run the Drive probe (ADR-057), its production environment adds the crons ${PLATFORM_WORKERS.directorySchedule} and ${PLATFORM_WORKERS.probeSchedule}, the ${PLATFORM_WORKERS.probeBinding} Durable Object and the probe's variables, and the file a migration creating ${PLATFORM_WORKERS.probeClass}; its keys are secrets, never variables`,
        );
      }
    }
  }

  errors.push(...(await validateSecretScanExemptions(repositoryRoot)));
  if (keepsContentInStore(site)) {
    errors.push(...(await validatePublisherScanFiles(repositoryRoot)));
  }
  checkedFiles += 1;

  if (
    (await gitIgnores(repositoryRoot, PROJECT_LAYOUT.accessMapFile)) === false
  ) {
    errors.push(
      `${PROJECT_LAYOUT.accessMapFile} is not ignored by Git; add ${PROJECT_LAYOUT.accessMapFile.split('/')[0]}/ to .gitignore, or every build leaves a change outside the generated paths`,
    );
  }

  errors.push(
    ...(await validateFormatterIgnoresGeneratedPaths(repositoryRoot)),
  );
  checkedFiles += 1;

  const hasCorpus = await pathExists(
    resolve(repositoryRoot, PROJECT_LAYOUT.manifestFile),
  );

  for (const allowedDirectory of GENERATED_DIRECTORY_ALLOWLIST) {
    const absoluteDirectory = resolve(repositoryRoot, allowedDirectory);
    if (!(await pathExists(absoluteDirectory))) {
      continue;
    }

    for (const absolutePath of await listFilesRecursively(absoluteDirectory)) {
      const repositoryPath = relative(repositoryRoot, absolutePath);
      checkedFiles += 1;

      if (!isGeneratedPathAllowed(repositoryPath)) {
        errors.push(
          `Generated file is outside the allowlist: ${repositoryPath}`,
        );
        continue;
      }

      if (
        allowedDirectory === PROJECT_LAYOUT.generatedDocumentsDirectory &&
        !repositoryPath.endsWith('.md')
      ) {
        errors.push(`Generated content must use .md: ${repositoryPath}`);
        continue;
      }

      if (repositoryPath.endsWith('.md')) {
        const content = await readFile(absolutePath, 'utf8');
        if (!content.includes(markdownHeader)) {
          errors.push(
            `Generated Markdown has no ownership header: ${repositoryPath}`,
          );
        }
      }
    }
  }

  return { checkedFiles, errors, hasCorpus };
}
