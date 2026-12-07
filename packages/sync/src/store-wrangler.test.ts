import { readFileSync } from 'node:fs';

import { parseSiteConfiguration } from '@ctcstack/ctcdocs-core';
import { parse as parseJsonWithComments } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';

import {
  publisherWranglerErrors,
  storeEnvironmentSchema,
} from './store-wrangler.js';

/** The fixture project, which moves its staging environment to the store. */
const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../fixtures/project/${name}`, import.meta.url),
    'utf8',
  );

const site = parseSiteConfiguration(JSON.parse(fixture('site.config.json')));
const siteFile = parseJsonWithComments(fixture('wrangler.jsonc')) as {
  env: Record<string, Record<string, unknown>>;
};
const publisherFile = parseJsonWithComments(
  fixture('wrangler.publisher.jsonc'),
) as { env: Record<string, Record<string, unknown>> } & Record<string, unknown>;

const staging = () => structuredClone(siteFile.env.staging ?? {});
const stagingSchema = (ownMain = true) =>
  storeEnvironmentSchema({
    workerName: 'example-docs',
    name: 'staging',
    hostname: 'docs-staging.example.com',
    bucket: 'example-docs-staging-content',
    ownMain,
    insights: true,
  });

/** The publisher file with `change` made to a copy of it. */
function publisherErrors(
  change: (file: typeof publisherFile) => void,
): string[] {
  const file = structuredClone(publisherFile);
  change(file);
  return publisherWranglerErrors(site, siteFile, JSON.stringify(file));
}

describe("a store environment's site Worker", () => {
  it("accepts the fixture's staging environment", () => {
    expect(stagingSchema().safeParse(staging()).success).toBe(true);
  });

  it.each([
    [
      'another bucket than the configured one',
      (environment: Record<string, unknown>) => {
        environment.r2_buckets = [
          { binding: 'CONTENT', bucket_name: 'example-docs-other' },
        ];
      },
    ],
    [
      "the gate's documents bucket",
      (environment: Record<string, unknown>) => {
        environment.r2_buckets = [
          {
            binding: 'KB_DOCUMENTS',
            bucket_name: 'example-docs-staging-content',
          },
        ];
      },
    ],
    [
      'no publisher',
      (environment: Record<string, unknown>) => {
        delete environment.services;
      },
    ],
    [
      "another environment's publisher",
      (environment: Record<string, unknown>) => {
        environment.services = [
          {
            binding: 'PUBLISHER',
            service: 'example-docs-publisher-production',
          },
        ];
      },
    ],
    [
      'no search limit',
      (environment: Record<string, unknown>) => {
        delete environment.ratelimits;
      },
    ],
    [
      'a key in its variables',
      (environment: Record<string, unknown>) => {
        environment.vars = {
          GOOGLE_CLIENT_ID: 'id',
          GOOGLE_CLIENT_SECRET: 's',
        };
      },
    ],
  ])('refuses %s', (_, change) => {
    const environment = staging();
    change(environment);
    expect(stagingSchema().safeParse(environment).success).toBe(false);
  });

  it('names its own main only while the project is in Git', () => {
    const environment = staging();
    expect(stagingSchema(false).safeParse(environment).success).toBe(false);
    delete environment.main;
    expect(stagingSchema(false).safeParse(environment).success).toBe(true);
    expect(stagingSchema(true).safeParse(environment).success).toBe(false);
  });
});

describe("a store environment's publisher", () => {
  it("accepts the fixture's publisher", () => {
    expect(publisherErrors(() => undefined)).toEqual([]);
  });

  it('is required while an environment is in the store', () => {
    expect(publisherWranglerErrors(site, siteFile, undefined)).toEqual([
      expect.stringContaining('wrangler.publisher.jsonc is missing'),
    ]);
  });

  it.each([
    [
      'an environment the site keeps in Git',
      (file: typeof publisherFile) => {
        file.env.production = file.env.staging ?? {};
      },
    ],
    [
      'no environment in the store',
      (file: typeof publisherFile) => {
        delete file.env.staging;
      },
    ],
    [
      'an AI Search instance the site does not search',
      (file: typeof publisherFile) => {
        const environment = file.env.staging ?? {};
        environment.ai_search = [
          { binding: 'KB_SEARCH', instance_name: 'example-docs-search' },
        ];
      },
    ],
    [
      "a database other than the site's",
      (file: typeof publisherFile) => {
        const environment = file.env.staging ?? {};
        environment.d1_databases = [
          {
            binding: 'KB_STATE_DB',
            database_name: 'example-docs-state',
            database_id: '22222222-2222-2222-2222-222222222222',
          },
        ];
      },
    ],
    [
      'a Workflow name another environment would share',
      (file: typeof publisherFile) => {
        const environment = file.env.staging ?? {};
        environment.workflows = [
          {
            name: 'example-docs-publish',
            binding: 'PUBLISH',
            class_name: 'Publish',
          },
        ];
      },
    ],
    [
      "the Drive's key in its variables",
      (file: typeof publisherFile) => {
        const environment = file.env.staging ?? {};
        environment.vars = {
          GOOGLE_DRIVE_ID: 'example-drive',
          GOOGLE_ROOT_FOLDER_ID: 'example-root',
          PUBLISHER_DRIVE_KEY: '{}',
        };
      },
    ],
    [
      "no migration creating the probe's class",
      (file: typeof publisherFile) => {
        file.migrations = [];
      },
    ],
    [
      'no Shiki aliases',
      (file: typeof publisherFile) => {
        file.alias = {
          'ctcdocs-site-configuration': './site.config.json',
          'ctcdocs-gitleaks-configuration': './.gitleaks.toml',
          'ctcdocs-gitleaks-ignore': './.gitleaksignore',
        };
      },
    ],
    [
      'no cron, which keeps the directory snapshot and the database',
      (file: typeof publisherFile) => {
        delete file.env.staging?.triggers;
      },
    ],
    [
      'no state namespace for the directory snapshot',
      (file: typeof publisherFile) => {
        delete file.env.staging?.kv_namespaces;
      },
    ],
    [
      "a state namespace other than the site's",
      (file: typeof publisherFile) => {
        const environment = file.env.staging ?? {};
        environment.kv_namespaces = [
          { binding: 'KB_STATE', id: '00000000000000000000000000000000' },
        ];
      },
    ],
    [
      'no database while the site binds one, whose records the cron deletes',
      (file: typeof publisherFile) => {
        delete file.env.staging?.d1_databases;
      },
    ],
    [
      'no access map, whose groups the directory refresh reads',
      (file: typeof publisherFile) => {
        const alias = { ...(file.alias as Record<string, string>) };
        delete alias['ctcdocs-access-map'];
        file.alias = alias;
      },
    ],
  ])('refuses %s', (_, change) => {
    expect(publisherErrors(change)).toEqual([
      expect.stringContaining('wrangler.publisher.jsonc must deploy'),
    ]);
  });
});
