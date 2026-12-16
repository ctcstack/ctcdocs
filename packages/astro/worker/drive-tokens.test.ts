import { describe, expect, it } from 'vitest';

import {
  DRIVE_TOKEN_PREFIX,
  driveTokenKey,
  driveTokenStore,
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

  it('refuses a guessable secret', async () => {
    await expect(driveTokenStore(memory(), 'short')).rejects.toThrow(
      /at least 32/u,
    );
  });
});
