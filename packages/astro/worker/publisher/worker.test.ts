import { readFileSync } from 'node:fs';

import { PublishStepError } from '@ctcstack/ctcdocs-sync/publisher';
import { describe, expect, it } from 'vitest';

import { failureCode, publisherSettings } from './worker.js';

const fixture = JSON.parse(
  readFileSync(
    new URL('../../../../fixtures/project/site.config.json', import.meta.url),
    'utf8',
  ),
) as {
  deployment: { environments: { production: Record<string, unknown> } };
};

const store = {
  ...fixture,
  content: { mode: 'store' },
  deployment: {
    ...fixture.deployment,
    environments: {
      production: {
        ...fixture.deployment.environments.production,
        bucket: 'example-docs-content',
      },
    },
  },
};

const ENV = {
  GOOGLE_DRIVE_ID: 'drive',
  GOOGLE_ROOT_FOLDER_ID: 'root',
  GOOGLE_IGNORED_FOLDER_IDS: ' drafts , archive ',
};

describe('the publisher settings', () => {
  it('reads the Drive from the variables and the rest from the project', () => {
    expect(publisherSettings(store, ENV)).toMatchObject({
      driveId: 'drive',
      rootFolderId: 'root',
      ignoredFolderIds: ['drafts', 'archive'],
      navigation: { sectionIndexPages: true, nameScripts: null },
      siteOrigins: ['https://docs.example.com'],
    });
  });

  it('refuses a project that keeps its content in Git', () => {
    expect(() => publisherSettings(fixture, ENV)).toThrow(
      'The publisher runs only for content.mode "store".',
    );
  });

  it('names the invalid variables, never their values', () => {
    expect(() =>
      publisherSettings(store, { GOOGLE_ROOT_FOLDER_ID: 'a/b secret' }),
    ).toThrow(
      "The publisher's variables are invalid: GOOGLE_DRIVE_ID, GOOGLE_ROOT_FOLDER_ID.",
    );
  });
});

describe('a step failure as a code', () => {
  it('keeps a step code, a Google category or the kind of error', () => {
    const google = Object.assign(new Error('Quoted "document text".'), {
      name: 'GoogleApiError',
      category: 'rate_limited',
    });
    expect(failureCode(new PublishStepError('check-failed'))).toBe(
      'check-failed',
    );
    expect(failureCode(google)).toBe('google-rate_limited');
    expect(failureCode(new TypeError('Text of a document.'))).toBe('TypeError');
    expect(
      failureCode(Object.assign(new Error(), { name: 'Text with spaces' })),
    ).toBe('Error');
    expect(failureCode('a string')).toBe('unknown');
  });
});
