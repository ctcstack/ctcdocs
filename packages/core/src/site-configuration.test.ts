import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  generatedMarkdownHeader,
  generatedSourceHeader,
} from './ownership-markers.js';
import { PROJECT_LAYOUT } from './project-layout.js';
import {
  contentModeOf,
  feedbackHref,
  fetchCharacterLimit,
  keepsContentInStore,
  loadSiteConfiguration,
  parseSiteConfiguration,
} from './site-configuration.js';

function validConfiguration(): Record<string, unknown> {
  return {
    brand: {
      name: 'Example',
      siteTitle: 'Example [DOCS]',
      siteDescription: 'Internal Example documentation',
      faviconPath: '/favicon.svg',
    },
    deployment: {
      workerName: 'example-docs',
      environments: {
        development: { url: 'https://docs-dev.example.com' },
        production: { url: 'https://docs.example.com' },
      },
    },
    home: {
      lede: 'Every document here is published from Google Docs and is read-only.',
    },
    navigation: {
      landingDocumentTitles: ['Overview', 'README'],
      sectionIndexPages: true,
    },
    sync: {
      generatedBy: 'EXAMPLE SYNC',
      commitBotName: 'example-sync[bot]',
      defaultLocale: 'en',
    },
  };
}

function environmentsOf(raw: Record<string, unknown>): Record<string, unknown> {
  return (raw.deployment as Record<string, unknown>).environments as Record<
    string,
    unknown
  >;
}

describe('parseSiteConfiguration', () => {
  it('derives the hostname a Wrangler route has to bind', () => {
    const parsed = parseSiteConfiguration(validConfiguration());

    expect(parsed.deployment.environments.production).toEqual({
      hostname: 'docs.example.com',
      url: 'https://docs.example.com',
      visibility: 'private',
      content: 'git',
    });
  });

  it('keeps content in Git unless a project chooses the store', () => {
    expect(parseSiteConfiguration(validConfiguration()).content).toEqual({
      mode: 'git',
    });
  });

  it("names the sheet of a store project's facts", () => {
    const raw = validConfiguration();
    raw.facts = { sheet: '1FactsSheet_ID-a' };
    expect(() => parseSiteConfiguration(raw)).toThrow(
      'facts needs content.mode "store"',
    );

    raw.content = { mode: 'store' };
    environmentsOf(raw).development = {
      url: 'https://docs-dev.example.com',
      bucket: 'example-docs-dev',
    };
    environmentsOf(raw).production = {
      url: 'https://docs.example.com',
      bucket: 'example-docs',
    };
    expect(parseSiteConfiguration(raw).facts).toEqual({
      sheet: '1FactsSheet_ID-a',
    });
    for (const facts of [{ sheet: 'not/an/id' }, { sheet: 'a', tab: 'b' }]) {
      raw.facts = facts;
      expect(() => parseSiteConfiguration(raw)).toThrow(
        /site.config.json: facts\./u,
      );
    }
  });

  it('names a bucket for each environment of a store project', () => {
    const raw = validConfiguration();
    raw.content = { mode: 'store' };
    environmentsOf(raw).development = {
      url: 'https://docs-dev.example.com',
      bucket: 'example-docs-dev',
    };
    environmentsOf(raw).production = {
      url: 'https://docs.example.com',
      bucket: 'example-docs',
    };
    const parsed = parseSiteConfiguration(raw);
    expect(parsed.content).toEqual({ mode: 'store' });
    expect(parsed.deployment.environments.production.bucket).toBe(
      'example-docs',
    );
    expect(parsed.deployment.environments.development?.bucket).toBe(
      'example-docs-dev',
    );
  });

  it.each([
    ['a store environment without a bucket', 'store', undefined, undefined],
    ['a bucket name R2 refuses', 'store', 'Example_Docs', 'example-docs'],
    ['two environments in one bucket', 'store', 'example-docs', 'example-docs'],
    ['a bucket in a Git project', 'git', 'example-docs-dev', 'example-docs'],
  ])('rejects %s', (_, mode, development, production) => {
    const raw = validConfiguration();
    raw.content = { mode };
    environmentsOf(raw).development = {
      url: 'https://docs-dev.example.com',
      ...(development === undefined ? {} : { bucket: development }),
    };
    environmentsOf(raw).production = {
      url: 'https://docs.example.com',
      ...(production === undefined ? {} : { bucket: production }),
    };
    expect(() => parseSiteConfiguration(raw)).toThrow(/\.bucket/u);
  });

  it('moves one environment of a Git project to the store first', () => {
    const raw = validConfiguration();
    environmentsOf(raw).development = {
      url: 'https://docs-dev.example.com',
      content: 'store',
      bucket: 'example-docs-dev',
    };
    const parsed = parseSiteConfiguration(raw);

    expect(parsed.content).toEqual({ mode: 'git' });
    expect(parsed.deployment.environments.development).toMatchObject({
      content: 'store',
      bucket: 'example-docs-dev',
    });
    expect(parsed.deployment.environments.production.content).toBe('git');
    expect(keepsContentInStore(parsed)).toBe(true);
    expect(
      keepsContentInStore(parseSiteConfiguration(validConfiguration())),
    ).toBe(false);
    expect(contentModeOf(parsed, undefined)).toBe('git');
    expect(contentModeOf(parsed, 'production')).toBe('git');
    expect(contentModeOf(parsed, 'development')).toBe('store');
    expect(() => contentModeOf(parsed, 'staging')).toThrow(
      /development, production/u,
    );
    expect(() => contentModeOf(parsed, 'constructor')).toThrow(
      /No environment/u,
    );
  });

  it.each([
    [
      'production in the store before the project',
      'git',
      'production',
      'store',
    ],
    ['an environment back in Git', 'store', 'development', 'git'],
    ['a mode it does not know', 'git', 'development', 'r2'],
  ])('rejects %s', (_, mode, name, content) => {
    const raw = validConfiguration();
    raw.content = { mode };
    for (const [environment, url] of [
      ['development', 'https://docs-dev.example.com'],
      ['production', 'https://docs.example.com'],
    ] as const) {
      const own = environment === name ? content : undefined;
      environmentsOf(raw)[environment] = {
        url,
        ...(own === undefined ? {} : { content: own }),
        ...(mode === 'store' || own === 'store'
          ? { bucket: `example-docs-${environment}` }
          : {}),
      };
    }
    expect(() => parseSiteConfiguration(raw)).toThrow(
      new RegExp(`environments\\.${name}\\.content`, 'u'),
    );
  });

  it.each([[{ mode: 'r2' }], [{ mode: 'git', bucket: 'x' }], ['store']])(
    'rejects content it does not know: %j',
    (content) => {
      const raw = validConfiguration();
      raw.content = content;
      expect(() => parseSiteConfiguration(raw)).toThrow(/content/u);
    },
  );

  it('reads a portal anyone may open', () => {
    const raw = validConfiguration();
    environmentsOf(raw).production = {
      url: 'https://docs.example.com',
      visibility: 'public',
    };

    expect(
      parseSiteConfiguration(raw).deployment.environments.production,
    ).toEqual({
      hostname: 'docs.example.com',
      url: 'https://docs.example.com',
      visibility: 'public',
      content: 'git',
    });
  });

  it('lets environments differ in who may read them', () => {
    const raw = validConfiguration();
    environmentsOf(raw).development = {
      url: 'https://docs-dev.example.com',
      visibility: 'private',
    };
    environmentsOf(raw).production = {
      url: 'https://docs.example.com',
      visibility: 'public',
    };

    const { environments } = parseSiteConfiguration(raw).deployment;

    expect(environments.development?.visibility).toBe('private');
    expect(environments.production.visibility).toBe('public');
  });

  it.each([['internal'], [true], [null]])(
    'rejects %s as a visibility',
    (visibility) => {
      const raw = validConfiguration();
      environmentsOf(raw).production = {
        url: 'https://docs.example.com',
        visibility,
      };

      expect(() => parseSiteConfiguration(raw)).toThrow(
        /visibility must be "private" or "public"/u,
      );
    },
  );

  it('trims surrounding whitespace out of every value', () => {
    const raw = validConfiguration();
    (raw.brand as Record<string, unknown>).siteTitle = '  Example [DOCS]  ';

    expect(parseSiteConfiguration(raw).brand.siteTitle).toBe('Example [DOCS]');
  });

  it.each([
    ['http://docs.example.com', 'a plaintext origin'],
    ['https://user:pass@docs.example.com', 'embedded credentials'],
    ['https://docs.example.com/docs', 'a path'],
    ['https://docs.example.com/?token=secret', 'a query'],
    ['docs.example.com', 'no scheme'],
  ])('rejects %s (%s)', (url) => {
    const raw = validConfiguration();
    environmentsOf(raw).production = { url };

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /deployment\.environments\.production\.url/u,
    );
  });

  it('accepts a deployment that publishes production only', () => {
    const raw = validConfiguration();
    delete environmentsOf(raw).development;

    const parsed = parseSiteConfiguration(raw);

    expect(Object.keys(parsed.deployment.environments)).toEqual(['production']);
  });

  it('accepts environments a project invents for itself', () => {
    const raw = validConfiguration();
    environmentsOf(raw).staging = { url: 'https://docs-staging.example.com' };

    const parsed = parseSiteConfiguration(raw);

    expect(parsed.deployment.environments.staging?.hostname).toBe(
      'docs-staging.example.com',
    );
  });

  it('rejects a deployment with no production environment', () => {
    const raw = validConfiguration();
    delete environmentsOf(raw).production;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /must define a production environment/u,
    );
  });

  it('rejects one hostname serving two environments', () => {
    const raw = validConfiguration();
    environmentsOf(raw).development = { url: 'https://docs.example.com' };

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /must not reuse the hostname/u,
    );
  });

  it('rejects an environment name Wrangler would not accept', () => {
    const raw = validConfiguration();
    environmentsOf(raw)['Pre Production'] = {
      url: 'https://docs-pre.example.com',
    };

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /deployment\.environments\.Pre Production/u,
    );
  });

  it('rejects a Worker name Cloudflare would not accept', () => {
    const raw = validConfiguration();
    (raw.deployment as Record<string, unknown>).workerName = 'Example Docs';

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /deployment\.workerName/u,
    );
  });

  it('keeps the landing titles in the order they are configured', () => {
    const raw = validConfiguration();
    (raw.navigation as Record<string, unknown>).landingDocumentTitles = [
      ' About ',
      'Overview',
    ];

    expect(
      parseSiteConfiguration(raw).navigation.landingDocumentTitles,
    ).toEqual(['About', 'Overview']);
  });

  it.each<[unknown, string]>([
    [[], 'an empty list'],
    [['Overview', ''], 'an empty title'],
    [['Overview', 'overview'], 'a title repeated in another case'],
    ['Overview', 'a bare string'],
  ])('rejects %s as landing titles (%s)', (titles) => {
    const raw = validConfiguration();
    (raw.navigation as Record<string, unknown>).landingDocumentTitles = titles;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /navigation\.landingDocumentTitles/u,
    );
  });

  it.each<[unknown]>([['true'], [1], [undefined]])(
    'rejects %s as the section index switch',
    (value) => {
      const raw = validConfiguration();
      (raw.navigation as Record<string, unknown>).sectionIndexPages = value;

      expect(() => parseSiteConfiguration(raw)).toThrow(
        /navigation\.sectionIndexPages must be true or false/u,
      );
    },
  );

  it('accepts any script in Drive names unless told otherwise', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).navigation.nameScripts,
    ).toBeNull();
  });

  it('keeps the scripts a project allows in Drive names', () => {
    const raw = validConfiguration();
    (raw.navigation as Record<string, unknown>).nameScripts = [
      'Latin',
      'Cyrillic',
    ];

    expect(parseSiteConfiguration(raw).navigation.nameScripts).toEqual([
      'Latin',
      'Cyrillic',
    ]);
  });

  it.each<[unknown, string]>([
    [[], 'an empty list'],
    [['Latinish'], 'a script Unicode does not know by that name'],
    [['Latin}|.'], 'a name that is not a bare word'],
    [['Latin', 'Latin'], 'a repeated script'],
    ['Latin', 'a bare string'],
  ])('rejects %s as name scripts (%s)', (scripts) => {
    const raw = validConfiguration();
    (raw.navigation as Record<string, unknown>).nameScripts = scripts;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /navigation\.nameScripts/u,
    );
  });

  it('keeps addresses stable unless told otherwise', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).navigation.addresses,
    ).toBe('stable');
  });

  it('lets addresses follow Drive names', () => {
    const raw = validConfiguration();
    (raw.navigation as Record<string, unknown>).addresses = 'follow-names';

    expect(parseSiteConfiguration(raw).navigation.addresses).toBe(
      'follow-names',
    );
  });

  it.each<[unknown]>([['follow'], [true], [null]])(
    'rejects %s as the address policy',
    (value) => {
      const raw = validConfiguration();
      (raw.navigation as Record<string, unknown>).addresses = value;

      expect(() => parseSiteConfiguration(raw)).toThrow(
        /navigation\.addresses must be "stable" or "follow-names"/u,
      );
    },
  );

  it('rejects a home page that opens with nothing', () => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).lede = '   ';

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /home\.lede must be a non-empty string/u,
    );
  });

  it('composes the home page the way it did before these options existed', () => {
    expect(parseSiteConfiguration(validConfiguration()).home).toEqual({
      lede: 'Every document here is published from Google Docs and is read-only.',
      recentLimit: 6,
      corpusIndex: true,
    });
  });

  it('sends a newcomer to the page the project names', () => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).start = 'about';

    expect(parseSiteConfiguration(raw).home.start).toBe('about');
  });

  it.each<[unknown, string]>([
    ['/about/', 'slashes at either end'],
    ['About', 'capitals Starlight would not keep'],
    ['about page', 'a space'],
    [3, 'a number'],
  ])('rejects %s as the newcomer page (%s)', (value) => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).start = value;

    expect(() => parseSiteConfiguration(raw)).toThrow(/home\.start must/u);
  });

  it('lets a project decide how far the recent band reaches', () => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).recentLimit = 10;

    expect(parseSiteConfiguration(raw).home.recentLimit).toBe(10);
  });

  it.each<[unknown, string]>([
    [0, 'a band that would show nothing'],
    [-1, 'a negative count'],
    [2.5, 'a fraction'],
    ['10', 'a numeral written as text'],
  ])('rejects %s as a recent limit (%s)', (value) => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).recentLimit = value;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /home\.recentLimit must be a whole number of at least 1/u,
    );
  });

  it('notes images over 2 MB unless a project sets its own limit', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).sync.largeImageMegabytes,
    ).toBe(2);

    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).largeImageMegabytes = 1.5;
    expect(parseSiteConfiguration(raw).sync.largeImageMegabytes).toBe(1.5);
  });

  it.each<[unknown, string]>([
    [0, 'a limit every image is over'],
    [-1, 'a negative size'],
    ['2', 'a number written as text'],
    [Number.POSITIVE_INFINITY, 'no limit at all'],
  ])('rejects %s as a large image limit (%s)', (value) => {
    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).largeImageMegabytes = value;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /sync\.largeImageMegabytes must be a number of megabytes above 0/u,
    );
  });

  it('notes documents over 40,000 characters unless a project sets its own line', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).sync.largeDocumentCharacters,
    ).toBe(40_000);

    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).largeDocumentCharacters = 25_000;
    expect(parseSiteConfiguration(raw).sync.largeDocumentCharacters).toBe(
      25_000,
    );
  });

  it.each<[unknown, string]>([
    [0, 'a line every document is over'],
    [1500.5, 'a part of a character'],
    ['25000', 'a number written as text'],
    [100_001, 'a line past what an assistant reads'],
  ])('rejects %s as a large document line (%s)', (value) => {
    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).largeDocumentCharacters = value;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /sync\.largeDocumentCharacters must be a whole number from 1 to 100000/u,
    );
  });

  it('asks for review after 12 months without an edit unless a project sets its own line', () => {
    const defaults = parseSiteConfiguration(validConfiguration()).sync;
    expect(defaults.staleAfterMonths).toBe(12);
    expect(defaults.staleFolders).toEqual([]);

    const raw = validConfiguration();
    Object.assign(raw.sync as Record<string, unknown>, {
      staleAfterMonths: 0,
      staleFolders: [
        { folder: 'folder-policies', label: 'Policies', months: 6 },
        { folder: 'folder-archive', label: 'Archive', months: 0 },
      ],
    });
    const sync = parseSiteConfiguration(raw).sync;
    expect(sync.staleAfterMonths).toBe(0);
    expect(sync.staleFolders).toEqual([
      { folder: 'folder-policies', label: 'Policies', months: 6 },
      { folder: 'folder-archive', label: 'Archive', months: 0 },
    ]);
  });

  it.each<[string, unknown, RegExp]>([
    [
      'a part of a month',
      { staleAfterMonths: 1.5 },
      /sync\.staleAfterMonths must be a whole number from 0 to 120/u,
    ],
    [
      'a folder that is not a Drive ID',
      { staleFolders: [{ folder: 'a/b', label: 'A', months: 3 }] },
      /sync\.staleFolders\[0\]\.folder must be a Drive folder ID/u,
    ],
    [
      'a folder listed twice',
      {
        staleFolders: [
          { folder: 'f1', label: 'A', months: 3 },
          { folder: 'f1', label: 'A', months: 4 },
        ],
      },
      /sync\.staleFolders\[1\]\.folder must not be listed twice/u,
    ],
    [
      'a folder without its months',
      { staleFolders: [{ folder: 'f1', label: 'A' }] },
      /sync\.staleFolders\[0\]\.months must be a whole number from 0 to 120/u,
    ],
    [
      'a folder setting it does not know',
      { staleFolders: [{ folder: 'f1', label: 'A', months: 3, days: 4 }] },
      /sync\.staleFolders\[0\]/u,
    ],
    [
      'folders not in a list',
      { staleFolders: { folder: 'f1' } },
      /sync\.staleFolders must be a list/u,
    ],
  ])('rejects %s as a review line', (_case, settings, message) => {
    const raw = validConfiguration();
    Object.assign(raw.sync as Record<string, unknown>, settings);

    expect(() => parseSiteConfiguration(raw)).toThrow(message);
  });

  it('refuses a sync setting it does not know, such as a misspelled line', () => {
    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).largeDocumentCharacter = 500;

    expect(() => parseSiteConfiguration(raw)).toThrow(
      /sync\.largeDocumentCharacter is not a known setting/u,
    );
  });

  it('keeps the large document line within the cut fetch makes', () => {
    const raw: Record<string, unknown> = {
      ...validConfiguration(),
      signIn: { workspaceDomains: ['example.com'] },
      mcp: { enabled: true, fetchCharacters: 30_000 },
    };
    // Unset, the line is the cut, where the cut is lower than 40,000.
    expect(parseSiteConfiguration(raw).sync.largeDocumentCharacters).toBe(
      30_000,
    );

    (raw.sync as Record<string, unknown>).largeDocumentCharacters = 30_001;
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /sync\.largeDocumentCharacters must be a whole number from 1 to 30000/u,
    );
  });

  it('measures a document against the default cut while the MCP server is off', () => {
    const raw: Record<string, unknown> = {
      ...validConfiguration(),
      mcp: { enabled: false, fetchCharacters: 30_000 },
    };
    (raw.sync as Record<string, unknown>).largeDocumentCharacters = 60_000;

    const parsed = parseSiteConfiguration(raw);
    expect(parsed.sync.largeDocumentCharacters).toBe(60_000);
    expect(fetchCharacterLimit(parsed.mcp)).toBe(100_000);
  });

  it('lists drafts only where access rules keep the page to admins', () => {
    const raw: Record<string, unknown> = {
      ...validConfiguration(),
      signIn: { workspaceDomains: ['example.com'] },
      contentHealth: {
        bankAccounts: true,
        drafts: { folder: 'folder-drafts', label: 'Drafts' },
      },
    };
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /contentHealth\.drafts needs access/u,
    );
    raw.access = { admins: ['admins@example.com'], rules: [] };
    expect(parseSiteConfiguration(raw).contentHealth.drafts?.label).toBe(
      'Drafts',
    );
    delete raw.access;
    raw.contentHealth = { bankAccounts: true };
    expect(parseSiteConfiguration(raw).contentHealth.bankAccounts).toBe(true);
  });

  it('records what is asked only beside the MCP server, for a bounded time', () => {
    const raw: Record<string, unknown> = {
      ...validConfiguration(),
      signIn: { workspaceDomains: ['example.com'] },
      mcp: { enabled: true },
      access: { admins: ['admins@example.com'], rules: [] },
      insights: { enabled: true },
    };
    expect(parseSiteConfiguration(raw).insights).toEqual({
      enabled: true,
      retentionDays: 90,
      siteSearch: true,
    });
    raw.insights = { enabled: true, siteSearch: false };
    expect(parseSiteConfiguration(raw).insights?.siteSearch).toBe(false);
    raw.insights = { enabled: true, siteSearch: 'yes' };
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /insights\.siteSearch must be true or false/u,
    );

    raw.insights = { enabled: true, retentionDays: 30 };
    expect(parseSiteConfiguration(raw).insights?.retentionDays).toBe(30);

    for (const retentionDays of [7, 13, 366, 30.5, '90']) {
      raw.insights = { enabled: true, retentionDays };
      expect(() => parseSiteConfiguration(raw)).toThrow(
        /insights\.retentionDays must be a whole number from 14 to 365/u,
      );
    }

    raw.insights = { enabled: true, weakScore: 0.25 };
    expect(parseSiteConfiguration(raw).insights).toEqual({
      enabled: true,
      retentionDays: 90,
      siteSearch: true,
      weakScore: 0.25,
    });
    for (const weakScore of [-0.1, 1.5, '0.2']) {
      raw.insights = { enabled: true, weakScore };
      expect(() => parseSiteConfiguration(raw)).toThrow(
        /insights\.weakScore must be a number from 0 to 1/u,
      );
    }

    raw.insights = { enabled: true, siteSearches: true };
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /insights\.siteSearches is not a known setting/u,
    );

    raw.insights = { enabled: true };
    const { access } = raw;
    delete raw.access;
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /insights needs access\.admins/u,
    );
    raw.access = access;
    raw.mcp = { enabled: false };
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /insights needs mcp\.enabled/u,
    );
    delete raw.mcp;
    expect(() => parseSiteConfiguration(raw)).toThrow(
      /insights needs mcp\.enabled/u,
    );

    // Off, it may stay configured without the server.
    raw.insights = { enabled: false };
    expect(parseSiteConfiguration(raw).insights?.enabled).toBe(false);
  });

  it("names the documents' language only when the project does", () => {
    const raw: Record<string, unknown> = {
      ...validConfiguration(),
      signIn: { workspaceDomains: ['example.com'] },
      mcp: { enabled: true },
    };
    expect(parseSiteConfiguration(raw).mcp).not.toHaveProperty('language');

    raw.mcp = { enabled: true, language: 'en-gb' };
    expect(parseSiteConfiguration(raw).mcp?.language).toBe('en-GB');

    for (const language of ['', 'not a tag', 7]) {
      raw.mcp = { enabled: true, language };
      expect(() => parseSiteConfiguration(raw)).toThrow(
        /mcp\.language must be a language tag such as "en"/u,
      );
    }
  });

  it('lets a project keep the index off its home page', () => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).corpusIndex = false;

    expect(parseSiteConfiguration(raw).home.corpusIndex).toBe(false);
  });

  it('takes the index off the home page of a corpus without folder pages', () => {
    const raw = validConfiguration();
    (raw.home as Record<string, unknown>).corpusIndex = false;
    (raw.navigation as Record<string, unknown>).sectionIndexPages = false;

    const parsed = parseSiteConfiguration(raw);

    expect(parsed.home.corpusIndex).toBe(false);
    expect(parsed.navigation.sectionIndexPages).toBe(false);
  });

  it.each<[unknown]>([['false'], [0], [null]])(
    'rejects %s as the home index switch',
    (value) => {
      const raw = validConfiguration();
      (raw.home as Record<string, unknown>).corpusIndex = value;

      expect(() => parseSiteConfiguration(raw)).toThrow(
        /home\.corpusIndex must be true or false/u,
      );
    },
  );

  it('rejects a generated-by marker that would close its own HTML comment', () => {
    const raw = validConfiguration();
    (raw.sync as Record<string, unknown>).generatedBy = 'EXAMPLE --> SYNC';

    expect(() => parseSiteConfiguration(raw)).toThrow(/sync\.generatedBy/u);
  });

  it.each(['brand', 'deployment', 'home', 'navigation', 'sync'])(
    'rejects a missing %s section',
    (section) => {
      const raw = validConfiguration();
      raw[section] = undefined;

      expect(() => parseSiteConfiguration(raw)).toThrow(
        new RegExp(`${section} must be an object`, 'u'),
      );
    },
  );

  it('rejects an empty required string', () => {
    const raw = validConfiguration();
    (raw.brand as Record<string, unknown>).siteTitle = '   ';

    expect(() => parseSiteConfiguration(raw)).toThrow(/brand\.siteTitle/u);
  });
});

describe('loadSiteConfiguration', () => {
  function writeProject(configuration: unknown): string {
    const root = mkdtempSync(resolve(tmpdir(), 'ctcdocs-core-'));
    writeFileSync(
      resolve(root, PROJECT_LAYOUT.configurationFile),
      JSON.stringify(configuration),
      'utf8',
    );
    return root;
  }

  it('reads and validates the configuration of the project it is given', () => {
    const root = writeProject(validConfiguration());

    expect(loadSiteConfiguration(root).brand.name).toBe('Example');
  });

  it('reports the file it could not read rather than the value it wanted', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'ctcdocs-core-'));

    expect(() => loadSiteConfiguration(root)).toThrow(
      new RegExp(`${PROJECT_LAYOUT.configurationFile} could not be read`, 'u'),
    );
  });

  it('rejects an invalid configuration at load time, not at first use', () => {
    const raw = validConfiguration();
    (raw.brand as Record<string, unknown>).faviconPath = 'favicon.svg';
    const root = writeProject(raw);

    expect(() => loadSiteConfiguration(root)).toThrow(/brand\.faviconPath/u);
  });

  it('offers no feedback link unless one is configured', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).feedback,
    ).toBeUndefined();
  });

  it('reads the feedback address, with the page placeholder a form encodes', () => {
    const raw = validConfiguration();
    raw.feedback = {
      url: 'https://forms.example.net/f/abc/viewform?usp=pp_url&entry.1=Docs&entry.2=%7Bpage%7D',
    };
    const feedback = parseSiteConfiguration(raw).feedback;
    expect(feedback).toEqual({
      url: 'https://forms.example.net/f/abc/viewform?usp=pp_url&entry.1=Docs&entry.2={page}',
    });
    expect(
      feedback && feedbackHref(feedback, 'https://docs.example.com/a b/?q=1'),
    ).toBe(
      'https://forms.example.net/f/abc/viewform?usp=pp_url&entry.1=Docs&entry.2=https%3A%2F%2Fdocs.example.com%2Fa%20b%2F%3Fq%3D1',
    );
    expect(
      feedbackHref({ url: 'https://forms.example.net/new' }, 'https://x.y/'),
    ).toBe('https://forms.example.net/new');
  });

  it.each([
    ['a plain HTTP address', 'http://forms.example.net/?page={page}'],
    ['credentials', 'https://a:b@forms.example.net/?page={page}'],
    ['a relative address', '/feedback/?page={page}'],
    ['a mistyped placeholder', 'https://forms.example.net/?page={pages}'],
    ['an unknown key', undefined],
  ])('rejects a feedback address with %s', (_, url) => {
    const raw = validConfiguration();
    raw.feedback =
      url === undefined
        ? { url: 'https://a.example.net', label: 'x' }
        : { url };
    expect(() => parseSiteConfiguration(raw)).toThrow(/feedback/u);
  });

  it('offers no switcher unless one is configured', () => {
    expect(
      parseSiteConfiguration(validConfiguration()).switcher,
    ).toBeUndefined();
  });

  it('reads the sites the header switcher offers, in order', () => {
    const raw = validConfiguration();
    raw.switcher = {
      description: 'Handbook and how-tos',
      sites: [
        {
          name: 'Example Status',
          url: 'https://status.example.com',
          description: 'Whether every service is up',
          iconPath: '/switcher/status.svg',
          iconDarkPath: '/switcher/status-dark.svg',
        },
        { name: 'Example CRM', url: 'https://crm.example.com/app/' },
      ],
    };

    expect(parseSiteConfiguration(raw).switcher).toEqual({
      description: 'Handbook and how-tos',
      sites: [
        {
          name: 'Example Status',
          url: 'https://status.example.com/',
          description: 'Whether every service is up',
          iconPath: '/switcher/status.svg',
          iconDarkPath: '/switcher/status-dark.svg',
        },
        { name: 'Example CRM', url: 'https://crm.example.com/app/' },
      ],
    });
  });

  it.each([
    ['no sites', { sites: [] }, /switcher\.sites/u],
    ['an unknown key', { sites: [], colour: 'red' }, /switcher/u],
    [
      'a plain HTTP address',
      { sites: [{ name: 'Status', url: 'http://status.example.com' }] },
      /switcher\.sites\[0\]\.url/u,
    ],
    [
      'an address with credentials',
      { sites: [{ name: 'Status', url: 'https://a:b@status.example.com' }] },
      /switcher\.sites\[0\]\.url/u,
    ],
    [
      "this deployment's own host",
      { sites: [{ name: 'Mirror', url: 'https://docs-dev.example.com/x' }] },
      /switcher\.sites\[0\]\.url/u,
    ],
    [
      'the site title again',
      { sites: [{ name: 'example [docs]', url: 'https://a.example.net' }] },
      /switcher\.sites\[0\]\.name/u,
    ],
    [
      'two sites of one name',
      {
        sites: [
          { name: 'Status', url: 'https://a.example.net' },
          { name: 'STATUS', url: 'https://b.example.net' },
        ],
      },
      /switcher\.sites\[1\]\.name/u,
    ],
    [
      'a mark at a relative path',
      {
        sites: [
          { name: 'Status', url: 'https://a.example.net', iconPath: 'a.svg' },
        ],
      },
      /switcher\.sites\[0\]\.iconPath/u,
    ],
    [
      'a dark mark with no light one',
      {
        sites: [
          {
            name: 'Status',
            url: 'https://a.example.net',
            iconDarkPath: '/a-dark.svg',
          },
        ],
      },
      /switcher\.sites\[0\]\.iconDarkPath/u,
    ],
  ])('rejects a switcher with %s', (_, switcher, message) => {
    const raw = validConfiguration();
    raw.switcher = switcher;
    expect(() => parseSiteConfiguration(raw)).toThrow(message);
  });

  it('takes an optional mark for a dark ground', () => {
    const plain = validConfiguration();
    expect(
      loadSiteConfiguration(writeProject(plain)).brand.faviconDarkPath,
    ).toBeUndefined();

    const dark = validConfiguration();
    (dark.brand as Record<string, unknown>).faviconDarkPath =
      '/favicon-dark.svg';
    expect(
      loadSiteConfiguration(writeProject(dark)).brand.faviconDarkPath,
    ).toBe('/favicon-dark.svg');

    const relative = validConfiguration();
    (relative.brand as Record<string, unknown>).faviconDarkPath =
      'favicon-dark.svg';
    expect(() => loadSiteConfiguration(writeProject(relative))).toThrow(
      /brand\.faviconDarkPath/u,
    );

    const otherHost = validConfiguration();
    (otherHost.brand as Record<string, unknown>).faviconDarkPath =
      '//cdn.example.net/mark.svg';
    expect(() => loadSiteConfiguration(writeProject(otherHost))).toThrow(
      /brand\.faviconDarkPath/u,
    );
  });
});

describe('ownership markers', () => {
  it('derives both forms from one configured name', () => {
    const configuration = parseSiteConfiguration(validConfiguration());
    const { generatedBy } = configuration.sync;

    expect(generatedMarkdownHeader(configuration)).toBe(
      `<!-- AUTO-GENERATED BY ${generatedBy}. DO NOT EDIT. -->`,
    );
    expect(generatedSourceHeader(configuration)).toBe(
      `// AUTO-GENERATED BY ${generatedBy}. DO NOT EDIT.`,
    );
  });
});
