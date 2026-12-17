import { describe, expect, it } from 'vitest';

import {
  DRIVE_SETS,
  DRIVE_TOKEN_PREFIX,
  driveTokenKey,
  driveTokenStore,
  sealedRecords,
  tokenNamespace,
  type TokenNamespace,
} from './drive-tokens.js';

const SECRET = 'a-session-secret-of-at-least-thirty-two-characters';
const NEXT = 'another-session-secret-of-thirty-two-characters-or-more';

function memory(): TokenNamespace & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    put: async (key, value) => {
      values.set(key, value);
    },
    delete: async (key) => {
      values.delete(key);
    },
  };
}

describe('readers’ Drive tokens (ADR-059)', () => {
  it('keeps a token sealed under a digest of the person, and opens it again', async () => {
    const namespace = memory();
    const store = await driveTokenStore(namespace, SECRET);
    await store.put('sub-1', 'refresh-token-1');

    const [key, value] = [...namespace.values][0] ?? ['', ''];
    expect(key).toBe(await driveTokenKey('sub-1'));
    expect(key?.startsWith(DRIVE_TOKEN_PREFIX)).toBe(true);
    expect(key).not.toContain('sub-1');
    expect(value).not.toContain('refresh-token-1');
    expect(await store.get('sub-1')).toBe('refresh-token-1');
    expect(await store.get('sub-2')).toBeUndefined();
  });

  it('opens nothing a record moved to another person’s key', async () => {
    const namespace = memory();
    const store = await driveTokenStore(namespace, SECRET);
    await store.put('sub-1', 'refresh-token-1');
    namespace.values.set(
      await driveTokenKey('sub-2'),
      namespace.values.get(await driveTokenKey('sub-1')) ?? '',
    );
    expect(await store.get('sub-2')).toBeUndefined();
  });

  it('opens what the previous secret sealed while a new one rolls out, and nothing else', async () => {
    const namespace = memory();
    await (await driveTokenStore(namespace, SECRET)).put('sub-1', 'kept');

    expect(
      await (await driveTokenStore(namespace, NEXT, SECRET)).get('sub-1'),
    ).toBe('kept');
    expect(
      await (
        await driveTokenStore(
          namespace,
          'an-unrelated-secret-of-thirty-two-characters-or-more',
        )
      ).get('sub-1'),
    ).toBeUndefined();
  });

  it('opens nothing from a record that is not one, and forgets on delete', async () => {
    const namespace = memory();
    const store = await driveTokenStore(namespace, SECRET);
    namespace.values.set(await driveTokenKey('sub-1'), 'not json');
    expect(await store.get('sub-1')).toBeUndefined();
    await store.put('sub-1', 'token');
    await store.delete('sub-1');
    expect(namespace.values.size).toBe(0);
  });

  it('seals a record again under the current secret when the previous one opens it', async () => {
    const namespace = memory();
    await (await driveTokenStore(namespace, SECRET)).put('sub-1', 'kept');
    await (await driveTokenStore(namespace, NEXT, SECRET)).get('sub-1');
    // A second rotation: the old secret is gone, the record still opens.
    const third = 'a-third-session-secret-of-thirty-two-characters-or-more';
    expect(
      await (await driveTokenStore(namespace, third, NEXT)).get('sub-1'),
    ).toBe('kept');
  });

  it('reads a Workers KV binding as text, keeping its `this`, and refuses one that cannot write', async () => {
    const values = new Map<string, string>();
    const calls: string[] = [];
    const kv = {
      values,
      async get(
        this: { values: Map<string, string> },
        key: string,
        type: 'text',
      ) {
        calls.push(type);
        return this.values.get(key) ?? null;
      },
      async put(
        this: { values: Map<string, string> },
        key: string,
        value: string,
      ) {
        this.values.set(key, value);
      },
      async delete(this: { values: Map<string, string> }, key: string) {
        this.values.delete(key);
      },
    };
    const namespace = tokenNamespace(kv);
    expect(namespace).toBeDefined();
    const store = await driveTokenStore(namespace as TokenNamespace, SECRET);
    await store.put('sub-1', 'token');
    expect(await store.get('sub-1')).toBe('token');
    expect(calls).toEqual(['text']);
    await store.delete('sub-1');
    expect(values.size).toBe(0);

    expect(tokenNamespace({ get: async () => null })).toBeUndefined();
  });

  it('lets KV expire a set a day after it is written, and never a token', async () => {
    const options: unknown[] = [];
    const namespace: TokenNamespace = {
      ...memory(),
      put: async (_key, _value, given) => {
        options.push(given);
      },
    };
    await (await driveTokenStore(namespace, SECRET)).put('sub-1', 'token');
    await (
      await sealedRecords(namespace, DRIVE_SETS, SECRET)
    ).put('sub-1', '{}');
    expect(options).toEqual([undefined, { expirationTtl: 24 * 60 * 60 }]);
  });

  it('seals sets under a key of their own, which opens no token record', async () => {
    const namespace = memory();
    const sets = await sealedRecords(namespace, DRIVE_SETS, SECRET);
    await sets.put('sub-1', '{"readable":[]}');
    expect(await sets.get('sub-1')).toBe('{"readable":[]}');
    const [[key, value]] = [...namespace.values] as [[string, string]];
    expect(key.startsWith('drive-set:')).toBe(true);
    // Moved under the person's token key, it opens nothing.
    namespace.values.set(await driveTokenKey('sub-1'), value);
    expect(await (await driveTokenStore(namespace, SECRET)).get('sub-1')).toBe(
      undefined,
    );
  });

  it('names and seals a token as earlier releases did, so kept tokens still open', async () => {
    const hex = async (text: string) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
        ),
        (byte) => byte.toString(16).padStart(2, '0'),
      ).join('');
    expect(await driveTokenKey('sub-1')).toBe(
      `drive-token:${await hex('drive-refresh-token\nsub-1')}`,
    );
    const namespace = memory();
    await (await driveTokenStore(namespace, SECRET)).put('sub-1', 'token');
    const [record] = [...namespace.values.values()];
    expect(JSON.parse(record ?? '{}').kid).toBe(
      (await hex(`ctcdocs-drive-token/v1\n${SECRET}`)).slice(0, 8),
    );
  });

  it('refuses a guessable secret', async () => {
    await expect(driveTokenStore(memory(), 'short')).rejects.toThrow(
      /at least 32/u,
    );
  });
});
