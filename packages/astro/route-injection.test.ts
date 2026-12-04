import { describe, expect, it } from 'vitest';

import { ctcdocsRoutes } from './route-injection.js';

/** The patterns the integration injects for these options. */
function patterns(store: boolean, accessRules = false): string[] {
  const injected: string[] = [];
  const setup = ctcdocsRoutes({
    navigation: [],
    sidebar: [],
    accessRules,
    store,
  }).hooks['astro:config:setup'] as unknown as (options: {
    injectRoute: (route: { pattern: string }) => void;
    updateConfig: () => void;
  }) => void;
  setup({
    injectRoute: (route) => injected.push(route.pattern),
    updateConfig: () => undefined,
  });
  return injected;
}

describe('ctcdocsRoutes', () => {
  it('builds the pages that list the corpus in a Git project and none in a store project, whose Worker draws them for each reader', () => {
    const git = patterns(false);
    expect(git).toContain('/llms.txt');
    expect(git).toContain('/[...section]/llms.txt');
    expect(git.some((pattern) => pattern.includes('[...kind]'))).toBe(false);

    const store = patterns(true);
    expect(store.filter((pattern) => pattern.endsWith('llms.txt'))).toEqual([]);
    expect(store.some((pattern) => pattern.includes('[...kind]'))).toBe(true);
    // The home page and the full index are the reader's too.
    expect(git).toEqual(expect.arrayContaining(['/', '/documents']));
    expect(store).not.toContain('/');
    expect(store).not.toContain('/documents');
    expect(store).toEqual(
      expect.arrayContaining(['/_shell/home', '/_shell/documents']),
    );
  });

  it('builds the access review only for a project with access rules', () => {
    expect(patterns(true, true).length).toBe(patterns(true).length + 1);
    expect(patterns(false, true).length).toBe(patterns(false).length + 1);
  });
});
