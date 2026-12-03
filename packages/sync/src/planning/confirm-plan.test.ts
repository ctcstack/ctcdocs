import { describe, expect, it } from 'vitest';

import type { DriveItem } from '../google/drive-types.js';
import { buildInventorySelection } from '../inventory/inventory-graph.js';
import { changedSincePlan } from './confirm-plan.js';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';

function item(
  id: string,
  name: string,
  parent: string | null,
  mimeType = DOC,
  modifiedTime = '2026-11-01T10:00:00.000Z',
): DriveItem {
  return {
    id,
    name,
    mimeType,
    parents: parent === null ? [] : [parent],
    modifiedTime,
    createdTime: '2026-10-01T10:00:00.000Z',
    trashed: false,
  };
}

const BASE: readonly DriveItem[] = [
  item('root', 'Published', null, FOLDER),
  item('guides', 'Guides', 'root', FOLDER),
  item('team', 'Team', 'guides', FOLDER),
  item('doc-a', 'Alpha', 'guides'),
  item('doc-b', 'Beta', 'team'),
  item('doc-c', 'Gamma', 'root'),
];

const select = (items: readonly DriveItem[]) =>
  buildInventorySelection(items, 'root', []);

function changed(items: readonly DriveItem[], exported = ['doc-a', 'doc-b']) {
  return changedSincePlan(select(BASE), select(items), exported);
}

const replace = (id: string, change: Partial<DriveItem>) =>
  BASE.map((entry) => (entry.id === id ? { ...entry, ...change } : entry));

describe('changedSincePlan', () => {
  it('holds nothing back when no place changed', () => {
    expect(changed(BASE)).toEqual([]);
  });

  it('never holds back an edit alone', () => {
    expect(
      changed(replace('doc-a', { modifiedTime: '2026-11-02T00:00:00.000Z' })),
    ).toEqual([]);
  });

  it('holds back a document renamed since the plan', () => {
    expect(changed(replace('doc-a', { name: 'Alpha 2' }))).toEqual(['doc-a']);
  });

  it('holds back a document moved since the plan', () => {
    expect(changed(replace('doc-b', { parents: ['guides'] }))).toEqual([
      'doc-b',
    ]);
  });

  it('holds back the documents under a folder renamed or moved', () => {
    expect(changed(replace('team', { name: 'Crew' }))).toEqual(['doc-b']);
    expect(changed(replace('team', { parents: ['root'] }))).toEqual(['doc-b']);
    expect(changed(replace('guides', { name: 'Handbook' }))).toEqual([
      'doc-a',
      'doc-b',
    ]);
  });

  it('holds nothing back for a renamed root, which moves no address', () => {
    expect(changed(replace('root', { name: 'Published 2' }))).toEqual([]);
  });

  it('holds back a document no longer selected', () => {
    expect(changed(BASE.filter((entry) => entry.id !== 'doc-a'))).toEqual([
      'doc-a',
    ]);
  });

  it('looks only at the documents the run exported', () => {
    expect(changed(replace('doc-c', { name: 'Gamma 2' }))).toEqual([]);
    expect(
      changed(replace('doc-c', { name: 'Gamma 2' }), ['doc-c', 'doc-c']),
    ).toEqual(['doc-c']);
  });
});
