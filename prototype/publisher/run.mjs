// The container's job in the publisher prototype (ADR-053): one scenario per
// start, every phase timed, and a report written to the state bucket. Logs
// carry phase names, times, sizes and exit codes, never a document or a token.
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const STATE = 'http://state.r2';
const APP = '/app';
const WORK = '/tmp/publisher';
const ASTRO_CACHE = 'node_modules/.astro/assets';

const scenario = process.env.SCENARIO ?? 'boot';
const requestedAt = Number(process.env.REQUESTED_AT);
const startedAt = new Date();
const report = {
  scenario,
  startedAt: startedAt.toISOString(),
  sinceRequestMs: Number.isFinite(requestedAt)
    ? startedAt.getTime() - requestedAt
    : null,
  processUptimeMs: Math.round(process.uptime() * 1000),
  phases: [],
  facts: {},
};

function log(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

async function phase(name, action) {
  const started = performance.now();
  try {
    const result = await action();
    const ms = Math.round(performance.now() - started);
    report.phases.push({ name, ms });
    log('phase', { name, ms });
    return result;
  } catch (error) {
    const ms = Math.round(performance.now() - started);
    report.phases.push({ name, ms, failed: true });
    log('phase', { name, ms, failed: true });
    throw error;
  }
}

// Runs a command in the project. Its output goes to the log as it comes, the
// way the same commands log in GitHub Actions today.
function run(command, args, { env = {}, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: APP,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (!quiet) process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (!quiet) process.stderr.write(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve(stdout)
        : reject(new Error(`${command} ${args[0]} exited with ${code}`)),
    );
  });
}

async function fetchState(key, init) {
  const response = await fetch(`${STATE}/${key}`, init);
  if (!response.ok && response.status !== 404) {
    throw new Error(
      `state ${init?.method ?? 'GET'} ${key}: ${response.status}`,
    );
  }
  return response;
}

async function getJson(key) {
  const response = await fetchState(key);
  if (response.status === 404) return undefined;
  return { value: await response.json(), etag: response.headers.get('etag') };
}

async function putJson(key, value, ifMatch) {
  const response = await fetch(`${STATE}/${key}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      ...(ifMatch ? { 'if-match': ifMatch } : {}),
    },
    body: JSON.stringify(value, null, 2),
  });
  if (!response.ok) throw new Error(`state PUT ${key}: ${response.status}`);
  return response.headers.get('etag');
}

// Streams an object from the bucket into `tar`, so the archive never lands on
// disk whole.
async function extract(key, directory) {
  const response = await fetchState(key);
  if (response.status === 404) return 0;
  const bytes = Number(response.headers.get('content-length') ?? 0);
  const tar = spawn(
    'tar',
    ['-I', 'zstd -d -T0', '-x', '-f', '-', '-C', directory],
    {
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );
  const exited = new Promise((resolve, reject) =>
    tar.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`)),
    ),
  );
  await pipeline(Readable.fromWeb(response.body), tar.stdin);
  await exited;
  return bytes;
}

async function pack(file, paths) {
  const present = paths.filter((path) => existsSync(`${APP}/${path}`));
  await run('tar', ['-I', 'zstd -T0 -3', '-c', '-f', file, ...present], {
    quiet: true,
  });
  return (await stat(file)).size;
}

async function upload(key, file) {
  const { size } = await stat(file);
  const response = await fetch(`${STATE}/${key}`, {
    method: 'PUT',
    headers: { 'content-length': String(size) },
    body: Readable.toWeb(createReadStream(file)),
    duplex: 'half',
  });
  if (!response.ok) throw new Error(`state PUT ${key}: ${response.status}`);
  return size;
}

async function generatedPaths() {
  const output = await run(
    'pnpm',
    ['exec', 'ctcdocs-sync', 'generated-paths'],
    { quiet: true },
  );
  return output.split('\n').filter(Boolean);
}

async function pullState() {
  const pointer = await phase('pointer', () => getJson('current.json'));
  if (pointer === undefined)
    throw new Error('no current.json in the state bucket');
  report.facts.archiveBytes = await phase('pull-archive', () =>
    extract(pointer.value.archive, APP),
  );
  report.facts.cacheBytes = await phase('pull-astro-cache', async () => {
    await mkdir(`${APP}/${ASTRO_CACHE}`, { recursive: true });
    return extract('cache/astro-assets.tar.zst', APP);
  });
  return pointer;
}

// The content gate's diff checks compare with Git. The prototype gives them a
// baseline commit of the state it pulled, rather than rewriting them.
async function baseline() {
  await phase('git-baseline', async () => {
    await run('git', ['init', '-q'], { quiet: true });
    await run('git', ['add', '-A'], { quiet: true });
    await run(
      'git',
      [
        '-c',
        'user.name=publisher',
        '-c',
        'user.email=publisher@invalid',
        'commit',
        '-q',
        '-m',
        'baseline',
      ],
      {
        quiet: true,
      },
    );
  });
}

async function changed() {
  const status = await run('git', ['status', '--porcelain'], { quiet: true });
  return status.split('\n').filter(Boolean).length;
}

async function contentGate() {
  await phase('validate-generated-diff', () =>
    run('pnpm', ['exec', 'ctcdocs-sync', 'validate:generated-diff']),
  );
  await phase('validate', () =>
    run('pnpm', ['exec', 'ctcdocs-sync', 'validate']),
  );
  await phase('build', () => run('pnpm', ['exec', 'astro', 'build']));
  await phase('verify-gate', () =>
    run('pnpm', ['exec', 'ctcdocs-verify-gate']),
  );
  await phase('verify-search', () =>
    run('pnpm', ['exec', 'ctcdocs-verify-search']),
  );
  await phase('scan-generated-diff', () =>
    run('pnpm', ['exec', 'ctcdocs-sync', 'scan:generated-diff'], {
      env: { CTCDOCS_GITLEAKS_BINARY: '/usr/local/bin/gitleaks' },
    }),
  );
}

// The directory Worker goes first, so the site is never ahead of the groups
// it names.
async function deploy() {
  if (!process.env.CLOUDFLARE_API_TOKEN) throw new Error('no deploy token');
  await phase('deploy-directory', () =>
    run('pnpm', [
      'exec',
      'wrangler',
      'deploy',
      '--config',
      'wrangler.proto-directory.jsonc',
    ]),
  );
  await phase('deploy-site', () =>
    run('pnpm', [
      'exec',
      'wrangler',
      'deploy',
      '--config',
      'wrangler.proto-site.jsonc',
      '--tag',
      'ctcdocs-gate-v1',
    ]),
  );
}

// Upload under a new name, switch the pointer with one conditional write,
// then delete what the pointer no longer names.
async function writeState(pointer) {
  const paths = await generatedPaths();
  const name = `archives/${startedAt.toISOString().replace(/[:.]/g, '-')}.tar.zst`;
  const file = `${WORK}/state.tar.zst`;
  report.facts.newArchiveBytes = await phase('pack-archive', () =>
    pack(file, paths),
  );
  await phase('upload-archive', () => upload(name, file));
  await phase('upload-manifest', async () => {
    await putJson(
      'manifest.json',
      JSON.parse(await readFile(`${APP}/data/sync-manifest.json`, 'utf8')),
    );
  });
  const next = {
    archive: name,
    previous: pointer.value.archive,
    platformVersion: pointer.value.platformVersion,
    codeVersion: process.env.IMAGE_VERSION ?? 'prototype',
    time: new Date().toISOString(),
  };
  await phase('switch-pointer', () =>
    putJson('current.json', next, pointer.etag),
  );
  if (pointer.value.previous && pointer.value.previous !== name) {
    await phase('delete-old-archive', () =>
      fetchState(pointer.value.previous, { method: 'DELETE' }),
    );
  }
  const cache = `${WORK}/astro-assets.tar.zst`;
  report.facts.newCacheBytes = await phase('pack-astro-cache', () =>
    pack(cache, [ASTRO_CACHE]),
  );
  await phase('upload-astro-cache', () =>
    upload('cache/astro-assets.tar.zst', cache),
  );
}

const scenarios = {
  async boot() {},

  async r2() {
    const pointer = await pullState();
    const file = `${WORK}/copy.tar.zst`;
    const response = await fetchState(pointer.value.archive);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
    const key = `prototype/upload-test.tar.zst`;
    report.facts.uploadBytes = await phase('upload-copy', () =>
      upload(key, file),
    );
    await phase('delete-copy', () => fetchState(key, { method: 'DELETE' }));
  },

  async probe() {
    await phase('pull-manifest', async () => {
      const manifest = await getJson('manifest.json');
      if (manifest === undefined)
        throw new Error('no manifest.json in the state bucket');
      await mkdir(`${APP}/data`, { recursive: true });
      await writeFile(
        `${APP}/data/sync-manifest.json`,
        `${JSON.stringify(manifest.value, null, 2)}\n`,
      );
    });
    await phase('inventory', () =>
      run('pnpm', [
        'exec',
        'ctcdocs-sync',
        'sync',
        '--dry-run',
        '--inventory-only',
      ]),
    );
  },

  async publish() {
    const pointer = await pullState();
    await baseline();
    const full = process.env.SYNC_FULL === 'true';
    await phase(full ? 'sync-full' : 'sync', () =>
      run('pnpm', [
        'exec',
        'ctcdocs-sync',
        'sync',
        ...(full ? ['--full'] : []),
      ]),
    );
    report.facts.changedPaths = await changed();
    if (report.facts.changedPaths === 0 && !full) {
      log('unchanged');
      return;
    }
    await contentGate();
    if (process.env.DEPLOY === 'true') await deploy();
    if (process.env.WRITE_STATE === 'true') await writeState(pointer);
  },

  async deploy() {
    await pullState();
    await phase('build', () => run('pnpm', ['exec', 'astro', 'build']));
    await deploy();
  },
};

async function main() {
  log('started', {
    scenario,
    imageVersion: process.env.IMAGE_VERSION,
    sinceRequestMs: report.sinceRequestMs,
    processUptimeMs: report.processUptimeMs,
  });
  await rm(WORK, { recursive: true, force: true });
  await mkdir(WORK, { recursive: true });
  const job = scenarios[scenario];
  if (job === undefined) throw new Error(`unknown scenario ${scenario}`);
  const started = performance.now();
  try {
    await job();
    report.ok = true;
  } catch (error) {
    report.ok = false;
    report.error = String(error?.message ?? error).slice(0, 300);
    process.exitCode = 1;
  } finally {
    report.totalMs = Math.round(performance.now() - started);
    log('report', report);
    if (scenario !== 'boot') {
      const key = `reports/${report.startedAt.replace(/[:.]/g, '-')}-${scenario}.json`;
      await putJson(key, report).catch((error) =>
        log('report-upload-failed', { error: String(error?.message) }),
      );
    }
  }
}

await main();
