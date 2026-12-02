/**
 * How the content store reaches its bucket (ADR-053).
 *
 * - Over HTTP, to the publisher's outbound handler: the container sends plain
 *   requests to a host the publisher intercepts and answers from its R2
 *   binding, so the image holds no bucket credential.
 * - Through Wrangler, with the developer's own Cloudflare login, to read the
 *   current content for local work. It writes nothing.
 */
import { spawn } from 'node:child_process';

import {
  type ContentStoreTransport,
  ContentStoreError,
  ContentStorePreconditionError,
} from './content-store.js';

const KEY = /^(?:current\.json|archives\/[\w.-]+\.tar\.zst)$/u;

function checkedKey(key: string): string {
  if (!KEY.test(key)) {
    throw new ContentStoreError(`${key} is not a content store key.`);
  }
  return key;
}

/** The bucket behind an HTTP endpoint that keeps R2's conditional writes. */
export function httpTransport(
  endpoint: string,
  fetchImplementation: typeof fetch = fetch,
): ContentStoreTransport {
  const base = new URL(endpoint);
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new ContentStoreError('The content endpoint must be an HTTP URL.');
  }
  const url = (key: string) =>
    new URL(checkedKey(key), `${base.href.replace(/\/?$/u, '/')}`);
  const failed = (method: string, key: string, status: number) =>
    new ContentStoreError(`${method} ${key} answered ${status}.`);
  // A refused connection is the endpoint missing, not a bug: say which.
  const request = async (target: URL, init?: RequestInit) => {
    try {
      return await fetchImplementation(target, init);
    } catch {
      throw new ContentStoreError(
        `The content endpoint ${base.origin} could not be reached.`,
      );
    }
  };
  return {
    async get(key) {
      const response = await request(url(key));
      if (response.status === 404) {
        return undefined;
      }
      if (!response.ok) {
        throw failed('GET', key, response.status);
      }
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        etag: response.headers.get('etag') ?? '',
      };
    },
    async put(key, bytes, conditions = {}) {
      const headers: Record<string, string> = {
        'content-length': String(bytes.byteLength),
      };
      if (conditions.ifMatch !== undefined) {
        headers['if-match'] = conditions.ifMatch;
      }
      if (conditions.ifNoneMatch) {
        headers['if-none-match'] = '*';
      }
      const response = await request(url(key), {
        method: 'PUT',
        headers,
        body: bytes,
      });
      if (response.status === 412) {
        throw new ContentStorePreconditionError(key);
      }
      if (!response.ok) {
        throw failed('PUT', key, response.status);
      }
    },
    async delete(key) {
      const response = await request(url(key), { method: 'DELETE' });
      if (!response.ok && response.status !== 404) {
        throw failed('DELETE', key, response.status);
      }
    },
  };
}

/** Runs a command and resolves with its exit code, stdout and stderr. */
export type CommandRunner = (
  command: string,
  arguments_: readonly string[],
  workingDirectory: string,
) => Promise<{ code: number; stdout: Uint8Array; stderr: string }>;

const runCommand: CommandRunner = (command, arguments_, workingDirectory) =>
  new Promise((resolveRun, reject) => {
    const child = spawn(command, arguments_, {
      cwd: workingDirectory,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('error', () =>
      reject(new ContentStoreError(`${command} could not be started.`)),
    );
    child.once('close', (code) =>
      resolveRun({
        code: code ?? 1,
        stdout: new Uint8Array(Buffer.concat(stdout)),
        stderr,
      }),
    );
  });

/**
 * The bucket read through the project's Wrangler, with the login of whoever
 * runs it. It answers reads only.
 */
export function wranglerTransport(
  bucket: string,
  projectRoot: string,
  run: CommandRunner = runCommand,
): ContentStoreTransport {
  const readOnly = () =>
    Promise.reject(
      new ContentStoreError('Content is written only by a publish.'),
    );
  return {
    async get(key) {
      const result = await run(
        'pnpm',
        [
          'exec',
          'wrangler',
          'r2',
          'object',
          'get',
          `${bucket}/${checkedKey(key)}`,
          '--remote',
          '--pipe',
        ],
        projectRoot,
      );
      if (result.code === 0) {
        return { bytes: result.stdout, etag: '' };
      }
      // R2's own answer only: pnpm also says `not found` for a missing command.
      if (/The specified key does not exist|NoSuchKey/u.test(result.stderr)) {
        return undefined;
      }
      throw new ContentStoreError(
        `Wrangler could not read ${key} from ${bucket}; run \`pnpm exec wrangler login\` and check the bucket name.`,
      );
    },
    put: readOnly,
    delete: readOnly,
  };
}
