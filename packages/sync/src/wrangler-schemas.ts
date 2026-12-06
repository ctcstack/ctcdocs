/**
 * The parts of a project's Wrangler files that the site Worker's checks and
 * the store's share (ADR-038, ADR-041, ADR-050, ADR-053).
 */
import { PLATFORM_WORKERS } from '@ctcstack/ctcdocs-core';
import { z } from 'zod';

/** The KV namespace a private environment's Workers keep the snapshot in. */
export const stateNamespaceSchema = z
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
export const agentEnvironmentSchema = {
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
export const stateDatabaseSchema = z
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
export const directoryOperationalSchema = {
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
export const migrationsSchema = z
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
export function migratedClasses(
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
