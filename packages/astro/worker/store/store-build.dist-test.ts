/**
 * The site Worker against the fixture built as a store project (ADR-053):
 * the templates and shells that build cut from the platform's own
 * components must be the ones this Worker fills, for the home page and the
 * full index, leaving none of the sample behind.
 *
 * It reads the store build, so it runs after it: `pnpm fixtures:store`,
 * then `pnpm fixtures:render`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  REPORT_SHELL_KINDS,
  SITE_SHELL_ADDRESSES,
  siteShellPath,
  type SiteShellKind,
} from '../../lib/page-shell.js';
import {
  ADMINS_CLASS,
  MEMBERS_CLASS,
  type AccessMapFile,
} from '../access-map.js';
import { readerCorpus } from './corpus.js';
import {
  corpusTemplates,
  drawCorpus,
  drawHome,
  homeTemplates,
} from './home.js';
import {
  drawNavigation,
  navigationTemplates,
  readerNavigation,
} from './navigation.js';
import { siteFilled, siteShell } from './page.js';
import { ACCESS, STORE_MAP, VIEW_NAVIGATION } from './test-support.js';
import { storeView } from './view.js';

const project = new URL(
  '../../../../fixtures/.store-project/',
  import.meta.url,
);
const read = (path: string) => readFileSync(new URL(path, project), 'utf8');

const map = JSON.parse(read('.ctcdocs/access-map.json')) as AccessMapFile;
const shell = (kind: SiteShellKind) =>
  siteShell(read(`dist${siteShellPath(kind)}index.html`), kind);

const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
const member = (cls: string) => cls === MEMBERS_CLASS;
const origin = map.site.environments.production?.origin ?? '';

describe('a store build', () => {
  it('builds no page of its own that lists the corpus', () => {
    for (const path of ['/', '/documents/', '/llms.txt', '/404.html']) {
      expect(Object.hasOwn(map.files, path)).toBe(path === '/404.html');
    }
    expect(map.shell?.home.recentLimit).toBeGreaterThan(0);
  });

  it("carries the MCP server's settings and none of the build's documents", () => {
    // Its server reads the store's map; a document the build saw is not one.
    expect(map.site.mcp).toBe(true);
    expect(map.agents?.documents).toEqual([]);
    expect(map.agents?.fetchCharacters).toBeGreaterThan(0);
    expect(map.agents?.search.results).toBeGreaterThan(0);
  });

  it('searches through the Worker, with no Pagefind bundle of its own', () => {
    // The site's search asks AI Search with the MCP server's settings.
    expect(map.siteSearch).toEqual(map.agents?.search);
    expect(
      readdirSync(new URL('dist/', project)).filter((entry) =>
        entry.startsWith('pagefind'),
      ),
    ).toEqual([]);
    expect(existsSync(new URL('dist/pagefind/', project))).toBe(false);
    // The search component knows to ask the Worker.
    expect(read('dist/404.html')).toContain('data-store-search');
  });

  it("gives the home page's shell and templates the Worker fills for each reader", () => {
    const home = map.shell?.home;
    expect(home).toBeDefined();
    if (home === undefined) {
      return;
    }
    const templates = homeTemplates(home);
    const settings = {
      recentLimit: home.recentLimit,
      ...(home.startPage === undefined ? {} : { start: home.startPage }),
    };
    for (const mayRead of [member, () => false]) {
      const page = siteFilled(
        shell('home'),
        drawHome(templates, readerCorpus(view.corpus, mayRead), settings),
        {},
      );
      expect(page).not.toMatch(/ctcdocs-(?:sample|nav|slot|value)/u);
      expect(page).not.toContain('/_shell/');
      expect(page).toContain(`<link rel="canonical" href="${origin}/"`);
    }
    const drawn = siteFilled(
      shell('home'),
      drawHome(templates, readerCorpus(view.corpus, member), settings),
      {},
    );
    expect(drawn).toContain('href="/guides/handbook/"');
    expect(drawn).toMatch(/<strong[^>]*>2<\/strong>\s*documents/u);
  });

  it("gives the full index's shell and templates the Worker fills for each reader", () => {
    const documents = map.shell?.documents;
    const navigation = map.shell?.navigation;
    expect(documents && navigation).toBeDefined();
    if (documents === undefined || navigation === undefined) {
      return;
    }
    const tree = drawNavigation(
      navigationTemplates(navigation),
      readerNavigation(view, member),
      '/documents/',
    );
    const page = siteFilled(
      shell('documents'),
      {
        main: drawCorpus(
          corpusTemplates(documents),
          readerCorpus(view.corpus, member),
        ),
        navigation: tree.tree,
      },
      { 'navigation-hash': tree.hash },
    );
    expect(page).not.toMatch(/ctcdocs-(?:sample|nav|slot|value)/u);
    expect(page).not.toContain('/_shell/');
    expect(page).toContain(`<link rel="canonical" href="${origin}/documents/"`);
    expect(page).toContain('href="/guides/talk/"');
  });

  it("gives the report pages' shells, for admins, the Worker fills with the publisher's bodies", () => {
    const navigation = map.shell?.navigation;
    expect(navigation).toBeDefined();
    if (navigation === undefined) {
      return;
    }
    for (const kind of REPORT_SHELL_KINDS) {
      const address = SITE_SHELL_ADDRESSES[kind];
      // The build has the shell, not the page: the Worker serves it.
      expect(Object.hasOwn(map.files, address)).toBe(false);
      expect(map.files[siteShellPath(kind)]).toBe(ADMINS_CLASS);
      const tree = drawNavigation(
        navigationTemplates(navigation),
        readerNavigation(view, member),
        address,
      );
      const page = siteFilled(
        shell(kind),
        { main: `<${kind}>Drawn</${kind}>`, navigation: tree.tree },
        { 'navigation-hash': tree.hash },
      );
      expect(page).not.toMatch(/ctcdocs-(?:sample|nav|slot|value)/u);
      expect(page).not.toContain('/_shell/');
      expect(page).toContain(
        `<link rel="canonical" href="${origin}${address}"`,
      );
      expect(page).toContain(`<${kind}>Drawn</${kind}>`);
      expect(page).toContain('href="/guides/talk/"');
    }
  });
});
