import { describe, expect, it } from 'vitest';

import {
  DRIVE_SETS,
  driveTokenKey,
  DRIVE_TOKEN_PREFIX,
  recordKey,
} from '../drive-tokens.js';
import { memoryKv } from '../state/test-support.js';
import {
  FORGET_PER_RUN,
  forgetDepartedTokens,
  type SnapshotNamespace,
} from './refresh-snapshot.js';

describe('forgetting departed readers’ Drive tokens (ADR-059)', () => {
  it('deletes the token of everyone the snapshot no longer lists as active, across pages', async () => {
    const state = memoryKv(2);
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
    const state = memoryKv(2);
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
    const state = memoryKv(1000);
    for (let index = 0; index < FORGET_PER_RUN + 3; index += 1) {
      state.values.set(await driveTokenKey(`gone-${index}`), 'sealed');
    }
    expect(await forgetDepartedTokens(state, {})).toBe(FORGET_PER_RUN);
    expect(await forgetDepartedTokens(state, {})).toBe(3);
    expect(state.values.size).toBe(0);
  });

  it('deletes nothing where the namespace cannot list', async () => {
    const state = memoryKv(10);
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
