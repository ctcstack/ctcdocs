/**
 * A store project's site on the developer's machine (ADR-053): the site is
 * built once, then the project's own store site Worker serves it under
 * Wrangler's development server at `https://localhost:<port>`, reading the
 * environment's content bucket, AI Search instance and directory snapshot
 * through remote bindings, with the developer's own Cloudflare login. No copy
 * of the content lands on the machine, and the Worker only reads.
 *
 * Readers sign in with Google for real. The gate answers only on the
 * hostnames its build's access map names and builds its sign-in callback
 * from that origin, so the Worker is bundled with a copy of the map whose one
 * environment is this machine's address: the callback comes back here, never
 * to the deployment, and the copy admits no request addressed to any other
 * host. The Google client is a development client of the developer's own,
 * read from `CTCDOCS_DEV_GOOGLE_CLIENT_ID` and `CTCDOCS_DEV_GOOGLE_CLIENT_SECRET`;
 * the environment's own secrets stay in Cloudflare. The session secret is
 * drawn anew for every run. None of them is written to a file: Wrangler reads
 * them from this process's environment.
 *
 * Records of use are not written (the database is not bound), and the MCP
 * server's OAuth records and, when Drive decides who reads (ADR-059),
 * readers' Drive tokens are kept in a local namespace of their own, which a
 * deployment keeps in its state namespace, so nothing the developer does
 * here lands in the environment.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

import {
  contentModeOf,
  findProjectRoot,
  loadSiteConfiguration,
  PLATFORM_WORKERS,
  PROJECT_LAYOUT,
} from '@ctcstack/ctcdocs-core';

const USAGE =
  'Usage: ctcdocs-store-dev --env <environment> [--port <number>] [--config <wrangler file>]';

/** The port a development client's redirect URI names by default. */
export const DEFAULT_PORT = 4330;

/** Where the generated configuration, map copy and local state are kept. */
export const DEV_DIRECTORY = '.ctcdocs/store-dev';

/** The developer's own Google client, never the environment's. */
const CLIENT_ID_VARIABLE = 'CTCDOCS_DEV_GOOGLE_CLIENT_ID';
const CLIENT_SECRET_VARIABLE = 'CTCDOCS_DEV_GOOGLE_CLIENT_SECRET';

/** What Wrangler reads from this process's environment, never from a file. */
const LOCAL_SECRETS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'SESSION_SECRET',
];

/** The store site Worker's bindings this command reads remotely. */
const CONTENT_BINDING = 'CONTENT';
/**
 * The local namespace the site Worker keeps the OAuth library's records in
 * when it is bound, in place of the remote state namespace.
 */
const LOCAL_OAUTH_BINDING = 'OAUTH_KV';

export class StoreDevError extends Error {}
class StoreDevUsageError extends StoreDevError {}

export function parseStoreDevArguments(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        env: { type: 'string' },
        port: { type: 'string' },
        config: { type: 'string' },
      },
    }));
  } catch (error) {
    throw new StoreDevUsageError(`${error.message}\n${USAGE}`);
  }
  if (!values.env) {
    throw new StoreDevUsageError(
      `--env names the environment whose bucket is read.\n${USAGE}`,
    );
  }
  let port = DEFAULT_PORT;
  if (values.port !== undefined) {
    port = Number(values.port);
    if (
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535 ||
      String(port) !== values.port
    ) {
      throw new StoreDevUsageError(
        `--port takes a port number from 1 to 65535, not "${values.port}".\n${USAGE}`,
      );
    }
  }
  if (values.config === '') {
    throw new StoreDevUsageError(`--config needs a file.\n${USAGE}`);
  }
  return {
    env: values.env,
    port,
    config: values.config ?? 'wrangler.jsonc',
  };
}

/** The address the local site answers on, and Google returns readers to. */
export const localOrigin = (port) => `https://localhost:${port}`;

/**
 * The build's access map with its environments replaced by this machine's
 * address, under the environment's name and with its visibility: the gate
 * then answers `localhost` only, and signs readers in back to it.
 */
export function localAccessMap(map, { env, port }) {
  const environment = map.site?.environments?.[env];
  if (!environment) {
    throw new StoreDevError(
      `The build's access map has no environment "${env}".`,
    );
  }
  return {
    ...map,
    site: {
      ...map.site,
      environments: {
        [env]: {
          origin: localOrigin(port),
          hostname: 'localhost',
          visibility: environment.visibility,
        },
      },
    },
  };
}

/**
 * The Wrangler configuration the local site runs under, made from the
 * project's own, as Wrangler read it for the environment. The bucket, the
 * index and the snapshot's namespace are read remotely; a local namespace
 * for the OAuth library's records and the rate limit stay local; the database, the publisher,
 * the routes and the schedule are left out. The secrets are named, never given.
 */
export function localWranglerConfig(config, { projectRoot, mapFile }) {
  const fromProject = (path) => resolve(projectRoot, path);
  const kv = config.kv_namespaces ?? [];
  if (
    !kv.some((namespace) => namespace.binding === PLATFORM_WORKERS.stateBinding)
  ) {
    throw new StoreDevError(
      `The environment binds no ${PLATFORM_WORKERS.stateBinding} namespace, which holds the directory snapshot.`,
    );
  }
  const buckets = config.r2_buckets ?? [];
  if (!buckets.some((bucket) => bucket.binding === CONTENT_BINDING)) {
    throw new StoreDevError(
      `The environment binds no ${CONTENT_BINDING} bucket; is this a store project's site Worker?`,
    );
  }
  const alias = Object.fromEntries(
    Object.entries(config.alias ?? {}).map(([name, path]) => [
      name,
      fromProject(path),
    ]),
  );
  return {
    name: `${config.topLevelName ?? config.name}-local`,
    main: fromProject(config.main),
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags ?? [],
    workers_dev: false,
    preview_urls: false,
    alias: { ...alias, [PLATFORM_WORKERS.accessMapAlias]: mapFile },
    ...(config.assets
      ? {
          assets: {
            ...config.assets,
            directory: fromProject(config.assets.directory),
          },
        }
      : {}),
    kv_namespaces: [
      ...kv
        .filter(
          (namespace) => namespace.binding === PLATFORM_WORKERS.stateBinding,
        )
        .map((namespace) => ({
          binding: namespace.binding,
          id: namespace.id,
          remote: true,
        })),
      { binding: LOCAL_OAUTH_BINDING, id: LOCAL_OAUTH_BINDING.toLowerCase() },
    ],
    r2_buckets: buckets.map((bucket) =>
      bucket.binding === CONTENT_BINDING
        ? {
            binding: bucket.binding,
            bucket_name: bucket.bucket_name,
            remote: true,
          }
        : { binding: bucket.binding, bucket_name: bucket.bucket_name },
    ),
    ai_search: (config.ai_search ?? []).map((instance) => ({
      ...instance,
      remote: true,
    })),
    ratelimits: config.ratelimits ?? [],
    // The environment's client ID is a variable; the development client's replaces it.
    vars: Object.fromEntries(
      Object.entries(config.vars ?? {}).filter(
        ([name]) => !LOCAL_SECRETS.includes(name),
      ),
    ),
    secrets: { required: [...LOCAL_SECRETS] },
  };
}

/** Writes beside the target, then renames, so a failed run leaves the last file. */
async function writeAtomically(path, text) {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** The project root's `.env`, without overriding what the environment holds. */
async function loadProjectEnv(projectRoot) {
  const text = await readFile(resolve(projectRoot, '.env'), 'utf8').catch(
    () => undefined,
  );
  for (const [name, value] of Object.entries(text ? parseEnv(text) : {})) {
    if (process.env[name] === undefined) {
      process.env[name] = value;
    }
  }
}

/**
 * The project's own Astro builds the site, as its build script does, for
 * the environment named, so a Git project moving that environment to the
 * store first gets its store build (ADR-053).
 */
function buildSite(projectRoot, environment) {
  const require = createRequire(join(projectRoot, 'package.json'));
  let astro;
  try {
    astro = join(
      dirname(require.resolve('astro/package.json')),
      'bin',
      'astro.mjs',
    );
  } catch {
    throw new StoreDevError(
      'Astro is not installed in this project: it builds the site.',
    );
  }
  execFileSync(process.execPath, [astro, 'build'], {
    cwd: projectRoot,
    env: { ...process.env, CTCDOCS_ENVIRONMENT: environment },
    stdio: 'inherit',
  });
}

function projectWrangler(projectRoot) {
  const require = createRequire(join(projectRoot, 'package.json'));
  try {
    return {
      module: require.resolve('wrangler'),
      bin: join(
        dirname(require.resolve('wrangler/package.json')),
        'bin',
        'wrangler.js',
      ),
    };
  } catch {
    throw new StoreDevError(
      'Wrangler is not installed in this project: it runs the local site.',
    );
  }
}

export async function runStoreDev(argv, { cwd = process.cwd() } = {}) {
  const options = parseStoreDevArguments(argv);
  const projectRoot = findProjectRoot(cwd);
  await loadProjectEnv(projectRoot);
  const site = loadSiteConfiguration(projectRoot);
  if (!Object.hasOwn(site.deployment.environments, options.env)) {
    throw new StoreDevError(
      `--env names an environment of ${PROJECT_LAYOUT.configurationFile}: ${Object.keys(site.deployment.environments).sort().join(', ')}`,
    );
  }
  if (contentModeOf(site, options.env) !== 'store') {
    throw new StoreDevError(
      `${PROJECT_LAYOUT.configurationFile} keeps the content of ${options.env} in Git; serve it with astro dev.`,
    );
  }
  const clientId = process.env[CLIENT_ID_VARIABLE];
  const clientSecret = process.env[CLIENT_SECRET_VARIABLE];
  if (!clientId || !clientSecret) {
    throw new StoreDevError(
      `Set ${CLIENT_ID_VARIABLE} and ${CLIENT_SECRET_VARIABLE} to a development Google client whose redirect URI is ${localOrigin(options.port)}/auth/callback.`,
    );
  }
  const wrangler = projectWrangler(projectRoot);
  const { unstable_readConfig: readConfig } = await import(
    pathToFileURL(wrangler.module).href
  );
  const config = readConfig({
    config: resolve(projectRoot, options.config),
    env: options.env,
  });

  // Built once; a change to the project's components needs a restart.
  buildSite(projectRoot, options.env);

  const directory = resolve(projectRoot, DEV_DIRECTORY);
  await mkdir(directory, { recursive: true });
  const mapFile = join(directory, 'access-map.json');
  const configFile = join(directory, 'wrangler.json');
  const map = JSON.parse(
    await readFile(resolve(projectRoot, PROJECT_LAYOUT.accessMapFile), 'utf8'),
  );
  await writeAtomically(
    mapFile,
    JSON.stringify(localAccessMap(map, options), null, 2),
  );
  await writeAtomically(
    configFile,
    JSON.stringify(
      localWranglerConfig(config, {
        projectRoot,
        mapFile,
      }),
      null,
      2,
    ),
  );

  const child = spawn(
    process.execPath,
    [
      wrangler.bin,
      'dev',
      '--config',
      configFile,
      '--local-protocol',
      'https',
      '--ip',
      'localhost',
      '--port',
      String(options.port),
      '--persist-to',
      join(directory, 'state'),
    ],
    {
      cwd: projectRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        GOOGLE_CLIENT_ID: clientId,
        GOOGLE_CLIENT_SECRET: clientSecret,
        SESSION_SECRET: randomBytes(32).toString('base64url'),
      },
    },
  );
  return new Promise((resolveExit, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => resolveExit(signal ? 1 : (code ?? 1)));
  });
}

/**
 * Whether this module is the program being run, through the symlink a
 * package manager installs a bin as.
 */
function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    process.exitCode = await runStoreDev(process.argv.slice(2));
  } catch (error) {
    console.error(
      `ERROR [STORE-DEV]: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = error instanceof StoreDevUsageError ? 2 : 1;
  }
}
