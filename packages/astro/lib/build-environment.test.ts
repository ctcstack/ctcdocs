import { parseSiteConfiguration } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import { buildContentMode } from './build-environment.js';

const site = parseSiteConfiguration({
  brand: {
    name: 'Example',
    siteTitle: 'Example',
    siteDescription: 'Example documentation',
    faviconPath: '/favicon.svg',
  },
  deployment: {
    workerName: 'example-docs',
    environments: {
      production: { url: 'https://docs.example.com' },
      staging: {
        url: 'https://docs-staging.example.com',
        content: 'store',
        bucket: 'example-docs-staging',
      },
    },
  },
  home: { lede: 'Example.' },
  navigation: { landingDocumentTitles: ['Overview'], sectionIndexPages: true },
  sync: {
    generatedBy: 'EXAMPLE SYNC',
    commitBotName: 'example-sync[bot]',
    defaultLocale: 'en',
  },
});

describe("a build's content mode", () => {
  it("is the project's when the build names no environment", () => {
    expect(buildContentMode(site, undefined)).toBe('git');
    expect(buildContentMode(site, '')).toBe('git');
  });

  it("is the named environment's while the project moves", () => {
    expect(buildContentMode(site, 'staging')).toBe('store');
    expect(buildContentMode(site, 'production')).toBe('git');
  });

  it('refuses an environment the project does not have', () => {
    expect(() => buildContentMode(site, 'preview')).toThrow(/preview/u);
  });
});
