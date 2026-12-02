import { describe, expect, it } from 'vitest';

import {
  ContentStoreError,
  ContentStorePreconditionError,
} from './content-store.js';
import { httpTransport, wranglerTransport } from './transports.js';

const bytes = new TextEncoder().encode('content');

/** A fetch that records its requests and answers with `status`. */
function fetchAnswering(status: number, body = '', etag = '"1"') {
  const requests: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
  }> = [];
  const implementation = ((url: URL, init: RequestInit = {}) => {
    requests.push({
      url: String(url),
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
    });
    return Promise.resolve(
      new Response(status === 204 || status === 412 ? null : body, {
        status,
        headers: { etag },
      }),
    );
  }) as typeof fetch;
  return { implementation, requests };
}

describe('the HTTP transport', () => {
  it('reads an object with its entity tag, and nothing for a missing one', async () => {
    const found = fetchAnswering(200, 'content', '"7"');
    expect(
      await httpTransport('http://state.r2', found.implementation).get(
        'current.json',
      ),
    ).toEqual({ bytes, etag: '"7"' });
    expect(found.requests[0]?.url).toBe('http://state.r2/current.json');

    const missing = fetchAnswering(404);
    expect(
      await httpTransport('http://state.r2', missing.implementation).get(
        'current.json',
      ),
    ).toBeUndefined();
  });

  it('writes conditionally and reports a refused condition', async () => {
    const accepted = fetchAnswering(201);
    await httpTransport('http://state.r2/', accepted.implementation).put(
      'current.json',
      bytes,
      { ifMatch: '"7"' },
    );
    expect(accepted.requests[0]).toMatchObject({
      method: 'PUT',
      headers: { 'if-match': '"7"' },
    });

    const created = fetchAnswering(201);
    await httpTransport('http://state.r2', created.implementation).put(
      'archives/a.tar.zst',
      bytes,
      { ifNoneMatch: true },
    );
    expect(created.requests[0]?.headers['if-none-match']).toBe('*');

    await expect(
      httpTransport('http://state.r2', fetchAnswering(412).implementation).put(
        'current.json',
        bytes,
        { ifMatch: '"6"' },
      ),
    ).rejects.toBeInstanceOf(ContentStorePreconditionError);
  });

  it('names only the store keys, on an HTTP endpoint', async () => {
    const transport = httpTransport(
      'http://state.r2',
      fetchAnswering(200).implementation,
    );

    await expect(transport.get('../secret')).rejects.toBeInstanceOf(
      ContentStoreError,
    );
    await expect(transport.get('reports/x.json')).rejects.toBeInstanceOf(
      ContentStoreError,
    );
    expect(() => httpTransport('file:///etc')).toThrow(ContentStoreError);
  });

  it('says the endpoint could not be reached, rather than failing obscurely', async () => {
    const refused = (() =>
      Promise.reject(new TypeError('fetch failed'))) as typeof fetch;

    await expect(
      httpTransport('http://state.r2', refused).get('current.json'),
    ).rejects.toThrow(/could not be reached/u);
  });

  it('fails on any other answer', async () => {
    await expect(
      httpTransport('http://state.r2', fetchAnswering(500).implementation).get(
        'current.json',
      ),
    ).rejects.toBeInstanceOf(ContentStoreError);
  });
});

describe('the Wrangler transport', () => {
  it('reads with the project Wrangler and the developer login', async () => {
    const calls: string[][] = [];
    const transport = wranglerTransport(
      'content-bucket',
      '/project',
      (command, args, cwd) => {
        calls.push([command, ...args, cwd]);
        return Promise.resolve({ code: 0, stdout: bytes, stderr: '' });
      },
    );

    expect(await transport.get('current.json')).toEqual({ bytes, etag: '' });
    expect(calls).toEqual([
      [
        'pnpm',
        'exec',
        'wrangler',
        'r2',
        'object',
        'get',
        'content-bucket/current.json',
        '--remote',
        '--pipe',
        '/project',
      ],
    ]);
  });

  it('answers nothing for a missing object and fails on anything else', async () => {
    const missing = wranglerTransport('b', '/p', () =>
      Promise.resolve({
        code: 1,
        stdout: new Uint8Array(),
        stderr: 'ERROR The specified key does not exist.',
      }),
    );
    expect(await missing.get('current.json')).toBeUndefined();

    const noWrangler = wranglerTransport('b', '/p', () =>
      Promise.resolve({
        code: 1,
        stdout: new Uint8Array(),
        stderr:
          'ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command "wrangler" not found',
      }),
    );
    await expect(noWrangler.get('current.json')).rejects.toBeInstanceOf(
      ContentStoreError,
    );

    const denied = wranglerTransport('b', '/p', () =>
      Promise.resolve({
        code: 1,
        stdout: new Uint8Array(),
        stderr: 'Authentication error',
      }),
    );
    await expect(denied.get('current.json')).rejects.toBeInstanceOf(
      ContentStoreError,
    );
  });

  it('writes nothing', async () => {
    const transport = wranglerTransport('b', '/p', () =>
      Promise.resolve({ code: 0, stdout: bytes, stderr: '' }),
    );

    await expect(transport.put('current.json', bytes)).rejects.toBeInstanceOf(
      ContentStoreError,
    );
    await expect(transport.delete('current.json')).rejects.toBeInstanceOf(
      ContentStoreError,
    );
  });
});
