import { describe, expect, it } from 'vitest';

import {
  DRIVE_SETS,
  driveTokenKey,
  DRIVE_TOKEN_PREFIX,
  recordKey,
} from '../drive-tokens.js';
import {
  FORGET_PER_RUN,
  forgetDepartedTokens,
  type SnapshotNamespace,
} from './refresh-snapshot.js';

function memory(pageSize: number) {
  const values = new Map<string, string>();
  const state = {
    values,
    get: async (key: string) => values.get(key) ?? null,
    put: async (key: string, value: string) => {
      values.set(key, value);
    },
    delete: async (key: string) => {
      values.delete(key);
    },
    list: async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      const names = [...values.keys()]
        .filter((name) => name.startsWith(prefix))
        .sort();
      const start = cursor === undefined ? 0 : Number(cursor);
      const keys = names
        .slice(start, start + pageSize)
        .map((name) => ({ name }));
      const next = start + pageSize;
      return next < names.length
        ? { keys, list_complete: false, cursor: String(next) }
        : { keys, list_complete: true };
    },
  };
  return state as typeof state & SnapshotNamespace;
}

describe('forgetting departed readers’ Drive tokens (ADR-059)', () => {
  it('deletes the token of everyone the snapshot no longer lists as active, across pages', async () => {
    const state = memory(2);
    for (const sub of ['active-1', 'active-2', 'suspended', 'gone']) {
      state.values.set(await driveTokenKey(sub), 'sealed');
    }
    state.values.set('directory-snapshot', '{}');

    const forgotten = await forgetDepartedTokens(state, {
      'active-1': true,
      'active-2': true,
      suspended: false,
    });

    expect(forgotten).toBe(2);
    expect(
      [...state.values.keys()]
        .filter((key) => key.startsWith(DRIVE_TOKEN_PREFIX))
        .sort(),
    ).toEqual(
      [await driveTokenKey('active-1'), await driveTokenKey('active-2')].sort(),
    );
    expect(state.values.has('directory-snapshot')).toBe(true);
  });

  it('deletes the Drive set of everyone no longer active, with their token', async () => {
    const state = memory(2);
    for (const sub of ['active-1', 'gone']) {
      state.values.set(await driveTokenKey(sub), 'sealed');
      state.values.set(await recordKey(DRIVE_SETS, sub), 'sealed');
    }
    expect(await forgetDepartedTokens(state, { 'active-1': true })).toBe(2);
    expect([...state.values.keys()].sort()).toEqual(
      [
        await driveTokenKey('active-1'),
        await recordKey(DRIVE_SETS, 'active-1'),
      ].sort(),
    );
  });

  it('deletes at most its share a run, and the rest on the next', async () => {
    const state = memory(1000);
    for (let index = 0; index < FORGET_PER_RUN + 3; index += 1) {
      state.values.set(await driveTokenKey(`gone-${index}`), 'sealed');
    }
    expect(await forgetDepartedTokens(state, {})).toBe(FORGET_PER_RUN);
    expect(await forgetDepartedTokens(state, {})).toBe(3);
    expect(state.values.size).toBe(0);
  });

  it('deletes nothing where the namespace cannot list', async () => {
    const state = memory(10);
    state.values.set(await driveTokenKey('gone'), 'sealed');
    const unlisted: SnapshotNamespace = {
      get: state.get as SnapshotNamespace['get'],
      put: state.put,
      delete: state.delete,
    };
    expect(await forgetDepartedTokens(unlisted, {})).toBe(0);
    expect(state.values.size).toBe(1);
  });
});
