/**
 * The probe's only calls to GitHub (ADR-057): start the sync workflow, see
 * whether its run has ended, and count the minutes it was billed.
 *
 * Web-standard code: `fetch` and WebCrypto. The probe authenticates as a
 * GitHub App, and each token it asks for is limited to one repository and
 * to Actions. Its errors name a stage and a status, never a token.
 */
import { base64url } from '../seal.js';

const API = 'https://api.github.com';

export interface GitHubTarget {
  /** The App's client ID, which GitHub recommends as the JWT's issuer. */
  readonly appId: string;
  readonly installationId: string;
  /** `owner/name`. */
  readonly repository: string;
  /** The workflow's file name, such as `sync.yml`. */
  readonly workflow: string;
  readonly ref: string;
}

export class GitHubError extends Error {
  override readonly name = 'GitHubError';

  constructor(
    readonly stage: string,
    readonly status?: number,
  ) {
    super(`GitHub ${stage}${status === undefined ? '' : `: ${status}`}`);
  }
}

/** Reads the App's private key. GitHub issues PKCS#1; WebCrypto needs PKCS#8. */
export async function importAppKey(
  pem: string | undefined,
): Promise<CryptoKey> {
  if (!pem) {
    throw new GitHubError('key');
  }
  if (pem.includes('BEGIN RSA PRIVATE KEY')) {
    // Converted once with:
    // openssl pkcs8 -topk8 -nocrypt -in app.pem -out app.pkcs8.pem
    throw new GitHubError('key-format');
  }
  const body = pem.replace(/-----[^-]+-----|\s/gu, '');
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
  } catch {
    throw new GitHubError('key');
  }
  try {
    return await crypto.subtle.importKey(
      'pkcs8',
      der,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch {
    throw new GitHubError('key');
  }
}

/** The App's own JWT: issued a minute ago, valid for nine. */
async function appJwt(
  appId: string,
  key: CryptoKey,
  now: number,
): Promise<string> {
  const encoder = new TextEncoder();
  const seconds = Math.floor(now / 1000);
  const unsigned = `${base64url(
    encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
  )}.${base64url(
    encoder.encode(
      JSON.stringify({ iss: appId, iat: seconds - 60, exp: seconds + 540 }),
    ),
  )}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    encoder.encode(unsigned),
  );
  return `${unsigned}.${base64url(signature)}`;
}

function headers(token: string): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'user-agent': 'ctcdocs-probe',
    'x-github-api-version': '2022-11-28',
  };
}

async function call(
  fetchImplementation: typeof fetch,
  stage: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImplementation(url, init);
  } catch {
    throw new GitHubError(`${stage}: network`);
  }
  if (!response.ok) {
    throw new GitHubError(stage, response.status);
  }
  return response;
}

function repositoryPath(target: GitHubTarget): string {
  const [owner = '', name = ''] = target.repository.split('/');
  return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

/**
 * An installation token for the one repository, with Actions only. It lasts
 * an hour; the probe asks for one per tick that needs GitHub.
 */
export async function installationToken(
  target: GitHubTarget,
  key: CryptoKey,
  fetchImplementation: typeof fetch,
  now: number,
): Promise<string> {
  const response = await call(
    fetchImplementation,
    'token',
    `${API}/app/installations/${encodeURIComponent(target.installationId)}/access_tokens`,
    {
      method: 'POST',
      headers: {
        ...headers(await appJwt(target.appId, key, now)),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        repositories: [target.repository.split('/')[1]],
        permissions: { actions: 'write' },
      }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    token?: unknown;
  };
  if (typeof body.token !== 'string') {
    throw new GitHubError('token: body');
  }
  return body.token;
}

/**
 * Starts the workflow and returns its run's ID. GitHub names the run when
 * asked (`return_run_details`, since 2026-02-19); an older answer without
 * one returns `undefined`.
 */
export async function dispatchWorkflow(
  target: GitHubTarget,
  token: string,
  fetchImplementation: typeof fetch,
): Promise<number | undefined> {
  const response = await call(
    fetchImplementation,
    'dispatch',
    `${repositoryPath(target)}/actions/workflows/${encodeURIComponent(target.workflow)}/dispatches`,
    {
      method: 'POST',
      headers: { ...headers(token), 'content-type': 'application/json' },
      body: JSON.stringify({ ref: target.ref, return_run_details: true }),
    },
  );
  if (response.status === 204) {
    return undefined;
  }
  const body = (await response.json().catch(() => ({}))) as {
    workflow_run_id?: unknown;
  };
  return typeof body.workflow_run_id === 'number'
    ? body.workflow_run_id
    : undefined;
}

export interface RunOutcome {
  readonly succeeded: boolean;
  /** GitHub cancelled it, as it does a waiting run a newer one replaced. */
  readonly cancelled: boolean;
  /** Billed minutes: each job's time rounded up to a whole minute. */
  readonly minutes: number;
}

interface Job {
  readonly started_at?: string | null;
  readonly completed_at?: string | null;
}

/** What GitHub bills for a run's jobs: each rounded up to a whole minute. */
export function billedMinutes(jobs: readonly Job[]): number {
  return jobs.reduce((total, job) => {
    if (!job.started_at || !job.completed_at) {
      return total;
    }
    const milliseconds =
      Date.parse(job.completed_at) - Date.parse(job.started_at);
    return Number.isFinite(milliseconds) && milliseconds > 0
      ? total + Math.ceil(milliseconds / 60_000)
      : total;
  }, 0);
}

/** The run's outcome once it has ended, or `undefined` while it runs. */
export async function runOutcome(
  target: GitHubTarget,
  token: string,
  runId: number,
  fetchImplementation: typeof fetch,
): Promise<RunOutcome | undefined> {
  const runResponse = await call(
    fetchImplementation,
    'run',
    `${repositoryPath(target)}/actions/runs/${runId}`,
    { headers: headers(token) },
  );
  const run = (await runResponse.json().catch(() => ({}))) as {
    status?: unknown;
    conclusion?: unknown;
  };
  if (run.status !== 'completed') {
    return undefined;
  }
  const jobs: Job[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const response = await call(
      fetchImplementation,
      'jobs',
      `${repositoryPath(target)}/actions/runs/${runId}/jobs?filter=all&per_page=100&page=${page}`,
      { headers: headers(token) },
    );
    const body = (await response.json().catch(() => ({}))) as {
      jobs?: unknown;
    };
    const pageJobs = Array.isArray(body.jobs) ? (body.jobs as Job[]) : [];
    jobs.push(...pageJobs);
    if (pageJobs.length < 100) {
      break;
    }
  }
  return {
    succeeded: run.conclusion === 'success',
    cancelled: run.conclusion === 'cancelled',
    minutes: billedMinutes(jobs),
  };
}
