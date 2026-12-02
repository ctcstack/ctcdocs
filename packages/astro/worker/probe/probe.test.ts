import { readFile } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  billedMinutes,
  dispatchWorkflow,
  GitHubError,
  importAppKey,
  installationToken,
  runOutcome,
  type GitHubTarget,
} from './github.js';
import { initialState, type ProbeState } from './governor.js';
import { probeConfiguration, tick } from './index.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 10, 30, 9, 0);

const TARGET: GitHubTarget = {
  appId: 'Iv23example',
  installationId: '123',
  repository: 'example-owner/example-docs',
  workflow: 'sync.yml',
  ref: 'main',
};

async function keyPair(): Promise<{ pem: string; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey('pkcs8', pair.privateKey),
  );
  const body = btoa(String.fromCharCode(...der));
  return {
    // A key made for this test; the label is assembled so no scanner flags it.
    pem: `-----BEGIN ${'PRIVATE'} KEY-----\n${body}\n-----END ${'PRIVATE'} KEY-----\n`,
    publicKey: pair.publicKey,
  };
}

function decodeSegment(segment: string): Record<string, unknown> {
  const base64 = segment.replace(/-/gu, '+').replace(/_/gu, '/');
  return JSON.parse(atob(base64)) as Record<string, unknown>;
}

async function inventory(): Promise<unknown[]> {
  return JSON.parse(
    await readFile(
      new URL('../../../sync/fixtures/inventory/basic.json', import.meta.url),
      'utf8',
    ),
  ) as unknown[];
}

interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

/** Google's token endpoint and Drive, and GitHub, as the probe meets them. */
function fakeServices(options: {
  files: unknown[];
  runStatus?: () => string;
  runConclusion?: string;
  dispatchStatus?: number;
  tokenStatus?: number;
  driveStatus?: number;
}) {
  const requests: Recorded[] = [];
  const fetchImplementation = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = String(input);
    const body =
      typeof init?.body === 'string'
        ? (() => {
            try {
              return JSON.parse(init.body);
            } catch {
              return init.body;
            }
          })()
        : init?.body instanceof URLSearchParams
          ? Object.fromEntries(init.body)
          : undefined;
    requests.push({
      method: init?.method ?? 'GET',
      url,
      authorization: new Headers(init?.headers).get('authorization'),
      body,
    });
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'google-token' });
    }
    if (url.startsWith('https://www.googleapis.com/drive/v3/files')) {
      return options.driveStatus
        ? new Response('{}', { status: options.driveStatus })
        : Response.json({ files: options.files });
    }
    if (url.endsWith('/access_tokens')) {
      if (options.tokenStatus) {
        return new Response('{}', { status: options.tokenStatus });
      }
      return Response.json({ token: 'github-token' }, { status: 201 });
    }
    if (url.endsWith('/dispatches')) {
      if (options.dispatchStatus === 204) {
        return new Response(null, { status: 204 });
      }
      return options.dispatchStatus
        ? new Response('{}', { status: options.dispatchStatus })
        : Response.json({ workflow_run_id: 4242 });
    }
    if (url.includes('/actions/runs/4242/jobs')) {
      return Response.json({
        jobs: [
          {
            started_at: '2026-11-30T09:05:00Z',
            completed_at: '2026-11-30T09:08:20Z',
          },
          {
            started_at: '2026-11-30T09:08:30Z',
            completed_at: '2026-11-30T09:09:00Z',
          },
        ],
      });
    }
    if (/\/actions\/runs\/\d+$/u.test(url) && !url.endsWith('/4242')) {
      return new Response('{}', { status: 404 });
    }
    if (url.endsWith('/actions/runs/4242')) {
      const status = options.runStatus?.() ?? 'in_progress';
      return Response.json({
        status,
        conclusion:
          status === 'completed' ? (options.runConclusion ?? 'success') : null,
      });
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;
  return { requests, fetch: fetchImplementation };
}

async function environment(overrides: Record<string, string> = {}) {
  const drive = await keyPair();
  const app = await keyPair();
  return {
    env: {
      PROBE: {
        idFromName: () => 'id',
        get: () => ({ fetch: async () => new Response(null) }),
      },
      PROBE_DRIVE_KEY: JSON.stringify({
        client_email: 'probe@example.iam.gserviceaccount.com',
        private_key: drive.pem,
      }),
      PROBE_GITHUB_KEY: app.pem,
      GOOGLE_DRIVE_ID: 'drive-root',
      GOOGLE_ROOT_FOLDER_ID: 'published',
      GOOGLE_IGNORED_FOLDER_IDS: 'archive',
      PROBE_GITHUB_APP_ID: TARGET.appId,
      PROBE_GITHUB_INSTALLATION_ID: TARGET.installationId,
      PROBE_REPOSITORY: TARGET.repository,
      PROBE_WORKFLOW: TARGET.workflow,
      PROBE_MONTHLY_MINUTES: '600',
      ...overrides,
    },
    appPublicKey: app.publicKey,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the probe talks to GitHub', () => {
  it('refuses a key in the PKCS#1 format GitHub issues, naming the fix', async () => {
    // Only the header matters; it is assembled so no scanner takes it for a key.
    const pkcs1 = `-----BEGIN RSA ${'PRIVATE'} KEY-----\nAAAA\n-----END RSA ${'PRIVATE'} KEY-----`;
    await expect(importAppKey(pkcs1)).rejects.toMatchObject({
      stage: 'key-format',
    });
    await expect(importAppKey(undefined)).rejects.toBeInstanceOf(GitHubError);
  });

  it('asks for a token limited to one repository and to Actions, signed by the App', async () => {
    const { pem, publicKey } = await keyPair();
    const services = fakeServices({ files: [] });

    const token = await installationToken(
      TARGET,
      await importAppKey(pem),
      services.fetch,
      START,
    );

    expect(token).toBe('github-token');
    const [request] = services.requests;
    expect(request?.url).toBe(
      'https://api.github.com/app/installations/123/access_tokens',
    );
    expect(request?.body).toEqual({
      repositories: ['example-docs'],
      permissions: { actions: 'write' },
    });
    const jwt = request?.authorization?.replace(/^Bearer /u, '') ?? '';
    const [header = '', claims = '', signature = ''] = jwt.split('.');
    expect(decodeSegment(header)).toEqual({ alg: 'RS256', typ: 'JWT' });
    const payload = decodeSegment(claims);
    expect(payload.iss).toBe(TARGET.appId);
    expect(Number(payload.iat)).toBe(START / 1000 - 60);
    expect(Number(payload.exp) - Number(payload.iat)).toBeLessThanOrEqual(600);
    const signatureBytes = Uint8Array.from(
      atob(signature.replace(/-/gu, '+').replace(/_/gu, '/')),
      (character) => character.charCodeAt(0),
    );
    await expect(
      crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        publicKey,
        signatureBytes,
        new TextEncoder().encode(`${header}.${claims}`),
      ),
    ).resolves.toBe(true);
  });

  it('dispatches the workflow on its branch and reads back the run', async () => {
    const services = fakeServices({ files: [] });

    await expect(
      dispatchWorkflow(TARGET, 'github-token', services.fetch),
    ).resolves.toBe(4242);
    const [request] = services.requests;
    expect(request?.url).toBe(
      'https://api.github.com/repos/example-owner/example-docs/actions/workflows/sync.yml/dispatches',
    );
    expect(request?.body).toEqual({ ref: 'main', return_run_details: true });
    expect(request?.authorization).toBe('Bearer github-token');
  });

  it('names the stage and status when GitHub refuses', async () => {
    const services = fakeServices({ files: [], dispatchStatus: 403 });

    await expect(
      dispatchWorkflow(TARGET, 'github-token', services.fetch),
    ).rejects.toMatchObject({ stage: 'dispatch', status: 403 });
  });

  it('counts each job rounded up to a whole minute, as GitHub bills', () => {
    expect(
      billedMinutes([
        {
          started_at: '2026-11-30T09:00:00Z',
          completed_at: '2026-11-30T09:00:01Z',
        },
        {
          started_at: '2026-11-30T09:00:00Z',
          completed_at: '2026-11-30T09:02:00Z',
        },
        {
          started_at: '2026-11-30T09:00:00Z',
          completed_at: '2026-11-30T09:00:00Z',
        },
        { started_at: '2026-11-30T09:00:00Z', completed_at: null },
      ]),
    ).toBe(3);
  });

  it('reads no jobs while the run is going', async () => {
    const services = fakeServices({ files: [] });

    await expect(
      runOutcome(TARGET, 'github-token', 4242, services.fetch),
    ).resolves.toBeUndefined();
    expect(services.requests).toHaveLength(1);
  });
});

describe('a probe tick', () => {
  it('reads Drive with a metadata-only token, then dispatches once Drive is still', async () => {
    const { env } = await environment();
    const files = await inventory();
    let runStatus = 'in_progress';
    const services = fakeServices({ files, runStatus: () => runStatus });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let now = START;
    const dependencies = { fetch: services.fetch, now: () => now };

    let state: ProbeState = await tick(env, undefined, dependencies);
    expect(state.seen).toMatch(/^[a-f0-9]{64}$/u);
    expect(
      services.requests.some((request) => request.url.endsWith('/dispatches')),
    ).toBe(false);
    const tokenRequest = services.requests.find((request) =>
      request.url.startsWith('https://oauth2.googleapis.com/token'),
    );
    const assertion = String(
      (tokenRequest?.body as Record<string, string>).assertion,
    );
    expect(decodeSegment(assertion.split('.')[1] ?? '').scope).toBe(
      'https://www.googleapis.com/auth/drive.metadata.readonly',
    );

    now = START + 5 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run?.id).toBe(4242);
    expect(state.started).toBe(state.seen);

    now = START + 6 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run?.id).toBe(4242);

    runStatus = 'completed';
    now = START + 10 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run).toBeUndefined();
    expect(state.minutes).toBe(5);
    expect(
      services.requests.filter((request) =>
        request.url.endsWith('/dispatches'),
      ),
    ).toHaveLength(1);
  });

  it('counts time from the minute its cron fired, so ticks are five minutes apart however late they run', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      runStatus: () => 'in_progress',
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    // A tick that ran late in its minute, then one that ran on time.
    const first = await tick(env, undefined, {
      fetch: services.fetch,
      now: () => START + 59_000,
    });
    expect(first.seenAt).toBe(START);
    const second = await tick(env, first, {
      fetch: services.fetch,
      now: () => START + 5 * MINUTE + 1_000,
    });

    expect(second.run?.dispatchedAt).toBe(START + 5 * MINUTE);
  });

  it('keeps its state and logs only a stage when Drive fails', async () => {
    const { env } = await environment();
    const services = fakeServices({ files: [], driveStatus: 403 });
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const previous: ProbeState = {
      ...initialState(START),
      seen: 'a',
      started: 'a',
    };

    const state = await tick(env, previous, {
      fetch: services.fetch,
      now: () => START,
    });

    expect(state).toEqual(previous);
    const logged = errors.mock.calls.map((call) => String(call[0])).join('\n');
    expect(logged).toContain('probe-failed');
    expect(logged).not.toContain('google-token');
    expect(logged).not.toContain('PRIVATE KEY');
  });

  it('counts a refused dispatch as a failure and keeps the change pending', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      dispatchStatus: 404,
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const dependencies = { fetch: services.fetch, now: () => START };
    const first = await tick(env, undefined, dependencies);

    const state = await tick(env, first, {
      ...dependencies,
      now: () => START + 5 * MINUTE,
    });

    expect(state.failures).toBe(1);
    expect(state.started).toBeUndefined();
    expect(state.run).toBeUndefined();
  });

  it('lets go of a run GitHub no longer knows, and reads Drive again', async () => {
    const { env } = await environment();
    const services = fakeServices({ files: await inventory() });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const previous: ProbeState = {
      ...initialState(START),
      seen: 'a',
      started: 'a',
      run: { id: 999, dispatchedAt: START },
    };

    const state = await tick(env, previous, {
      fetch: services.fetch,
      now: () => START + MINUTE,
    });

    expect(state.run).toBeUndefined();
    expect(state.failures).toBe(1);
    // It may still have been billed: counted at a run's usual cost.
    expect(state.minutes).toBe(12);
    expect(state.seen).not.toBe('a');
  });

  it('keeps a run while the App cannot get a token, rather than taking it for gone', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      tokenStatus: 404,
    });
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const previous: ProbeState = {
      ...initialState(START),
      seen: 'a',
      started: 'a',
      run: { id: 4242, dispatchedAt: START },
    };

    const state = await tick(env, previous, {
      fetch: services.fetch,
      now: () => START + 10 * MINUTE,
    });

    expect(state.run).toEqual({ id: 4242, dispatchedAt: START });
    expect(state.failures).toBe(0);
    expect(
      services.requests.filter((request) =>
        request.url.endsWith('/dispatches'),
      ),
    ).toHaveLength(0);
    expect(errors.mock.calls.map((call) => String(call[0]))).toContain(
      JSON.stringify({
        event: 'probe-failed',
        stage: 'github-token',
        status: 404,
      }),
    );
  });

  it('counts no failure for a run GitHub cancelled, and dispatches what it carried', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      runStatus: () => 'completed',
      runConclusion: 'cancelled',
    });
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = await tick(env, undefined, {
      fetch: services.fetch,
      now: () => START,
    });
    const previous: ProbeState = {
      ...first,
      started: first.seen ?? '',
      run: { id: 4242, dispatchedAt: START },
    };

    const state = await tick(env, previous, {
      fetch: services.fetch,
      now: () => START + 10 * MINUTE,
    });

    expect(state.failures).toBe(0);
    expect(state.failedOn).toBeUndefined();
    expect(state.minutes).toBe(5);
    expect(state.run?.dispatchedAt).toBe(START + 10 * MINUTE);
    expect(logs.mock.calls.map((call) => String(call[0]))).toContain(
      JSON.stringify({
        event: 'probe-run-ended',
        run: 4242,
        succeeded: false,
        cancelled: true,
        minutes: 5,
      }),
    );
  });

  it('keeps waiting for a run while GitHub cannot be reached for a while', async () => {
    const { env } = await environment();
    const services = fakeServices({ files: await inventory() });
    const failing = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/actions/runs/')
        ? new Response('{}', { status: 502 })
        : services.fetch(input, init)) as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const previous: ProbeState = {
      ...initialState(START),
      seen: 'a',
      started: 'a',
      run: { id: 4242, dispatchedAt: START },
    };

    const soon = await tick(env, previous, {
      fetch: failing,
      now: () => START + 10 * MINUTE,
    });
    expect(soon.run?.id).toBe(4242);

    const late = await tick(env, soon, {
      fetch: failing,
      now: () => START + 7 * 60 * MINUTE,
    });
    // Counted as failed, and the change it carried dispatched again.
    expect(late.failures).toBe(1);
    expect(late.run?.dispatchedAt).toBe(START + 7 * 60 * MINUTE);
  });

  it('lets go of a run still queued after hours, and dispatches what it carried', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      runStatus: () => 'queued',
    });
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const previous: ProbeState = {
      ...initialState(START),
      seen: 'a',
      started: 'a',
      run: { id: 4242, dispatchedAt: START },
    };

    const soon = await tick(env, previous, {
      fetch: services.fetch,
      now: () => START + 10 * MINUTE,
    });
    expect(soon.run?.id).toBe(4242);
    expect(errors).not.toHaveBeenCalled();

    const late = await tick(env, soon, {
      fetch: services.fetch,
      now: () => START + 7 * 60 * MINUTE,
    });
    expect(late.failures).toBe(1);
    expect(late.minutes).toBe(12);
    expect(late.run?.dispatchedAt).toBe(START + 7 * 60 * MINUTE);
    expect(errors.mock.calls.map((call) => String(call[0]))).toContain(
      JSON.stringify({
        event: 'probe-run-released',
        run: 4242,
        reason: 'overdue',
      }),
    );
  });

  it('holds a run GitHub did not name, then counts its usual cost', async () => {
    const { env } = await environment();
    const services = fakeServices({
      files: await inventory(),
      dispatchStatus: 204,
    });
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let now = START;
    const dependencies = { fetch: services.fetch, now: () => now };

    let state = await tick(env, undefined, dependencies);
    now = START + 5 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run).toEqual({ dispatchedAt: START + 5 * MINUTE });
    expect(errors.mock.calls.map((call) => String(call[0]))).toContain(
      JSON.stringify({ event: 'probe-run-unnamed' }),
    );

    now = START + 10 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run).toBeDefined();
    expect(
      services.requests.some((request) =>
        request.url.includes('/actions/runs/'),
      ),
    ).toBe(false);

    now = START + 20 * MINUTE;
    state = await tick(env, state, dependencies);
    expect(state.run).toBeUndefined();
    expect(state.minutes).toBe(12);
    expect(
      services.requests.filter((request) =>
        request.url.endsWith('/dispatches'),
      ),
    ).toHaveLength(1);
  });

  it('names invalid variables without their values', async () => {
    const { env } = await environment({
      PROBE_REPOSITORY: 'not a repository',
      PROBE_MONTHLY_MINUTES: 'many',
    });

    expect(() => probeConfiguration(env)).toThrow(
      "The probe's variables are invalid: PROBE_MONTHLY_MINUTES, PROBE_REPOSITORY.",
    );
  });
});
