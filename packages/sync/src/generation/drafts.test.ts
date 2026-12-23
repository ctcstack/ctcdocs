import { describe, expect, it } from 'vitest';

import {
  GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  type DriveItem,
} from '../google/drive-types.js';
import { listDrafts } from './drafts.js';

const item = (
  id: string,
  name: string,
  parent: string,
  createdTime = '2026-01-01T00:00:00.000Z',
  mimeType = GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
): DriveItem => ({
  id,
  name,
  mimeType,
  parents: [parent],
  createdTime,
  modifiedTime: '2026-06-01T00:00:00.000Z',
  trashed: false,
});
const folder = (id: string, name: string, parent: string) =>
  item(id, name, parent, undefined, GOOGLE_DRIVE_FOLDER_MIME_TYPE);

const RULE = { folder: 'drafts', label: 'Waiting' };

describe('listDrafts', () => {
  it('lists every file below the folder, the longest waiting first', () => {
    const drafts = listDrafts(
      [
        folder('drafts', 'Drafts', 'drive'),
        folder('kim', '02 - Kim', 'drafts'),
        folder('deep', 'Later', 'kim'),
        item('new', 'New plan', 'drafts', '2026-05-01T00:00:00.000Z'),
        item('old', 'Old plan', 'deep', '2026-02-01T00:00:00.000Z'),
        item('published', 'Guide', 'root'),
      ],
      RULE,
    );

    expect(drafts).toMatchObject({ label: 'Waiting', found: true });
    expect(
      drafts.files.map(({ id, folderPath, type, createdTime }) => [
        id,
        folderPath,
        type,
        createdTime,
      ]),
    ).toEqual([
      ['old', ['Kim', 'Later'], 'Google Docs', '2026-02-01T00:00:00.000Z'],
      ['new', [], 'Google Docs', '2026-05-01T00:00:00.000Z'],
    ]);
  });

  it('says so when the listing does not hold the folder', () => {
    expect(listDrafts([item('published', 'Guide', 'root')], RULE)).toEqual({
      label: 'Waiting',
      found: false,
      files: [],
    });
  });

  it('ends on folders that hold each other', () => {
    const drafts = listDrafts(
      [
        folder('drafts', 'Drafts', 'loop'),
        folder('loop', 'Loop', 'drafts'),
        item('doc', 'Plan', 'loop'),
      ],
      RULE,
    );
    expect(drafts.files.map(({ id }) => id)).toEqual(['doc']);
  });
});
