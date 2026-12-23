/**
 * The project configuration layer.
 *
 * Everything that identifies one deployment of this platform — the product
 * name, the hostnames it is served from, the Worker it deploys to, the marker
 * stamped into generated files — lives in the project's `site.config.json` and
 * is read from here. Adapting the platform to another project is editing that
 * one file plus the environment variables in `.env.example`; no source file,
 * test, or workflow in the platform carries a project name of its own.
 *
 * The values are validated rather than trusted, because a typo in a hostname is
 * the difference between a protected deployment and a public one.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  isDriveFolderId,
  DRIVE_SOURCE,
  parseAccessConfiguration,
  type AccessConfiguration,
} from './access-configuration.js';
import {
  parseContentHealthConfiguration,
  type ContentHealthConfiguration,
} from './content-health-configuration.js';
import { PROJECT_LAYOUT } from './project-layout.js';

export interface BrandConfiguration {
  /** The organization or product the documentation belongs to. */
  readonly name: string;
  /** The site's own name: browser tab, header wordmark, home page heading. */
  readonly siteTitle: string;
  /** One sentence, used as the site-wide meta description. */
  readonly siteDescription: string;
  /**
   * Site-root-relative path of the favicon served from `public/`, which is
   * also the mark in the header.
   */
  readonly faviconPath: string;
  /**
   * The same mark drawn for a dark ground, when the light one would not show
   * on it: the header shows it under the dark theme, and a browser whose
   * interface is dark shows it in the tab.
   */
  readonly faviconDarkPath?: string;
}

/** Another site of the same organization, offered by the header's switcher. */
export interface SwitcherSite {
  /** Its own name, as its header shows it. */
  readonly name: string;
  /** Where it opens: an HTTPS address. */
  readonly url: string;
  /** One line on what it is for, under its name. */
  readonly description?: string;
  /** Its mark, served from this project's `public/` at a root-relative path. */
  readonly iconPath?: string;
  /** The same mark drawn for a dark ground. */
  readonly iconDarkPath?: string;
}

/**
 * The menu beside the site's name that moves a reader between the
 * organization's sites. Absent, the header offers no switcher.
 */
export interface SwitcherConfiguration {
  /** One line on what this site is for, under its own name in the menu. */
  readonly description?: string;
  /** The other sites, in the order the menu lists them. */
  readonly sites: readonly SwitcherSite[];
}

/**
 * Where a reader reports a problem with the site or asks for something it
 * lacks. Absent, the site offers no such link.
 */
export interface FeedbackConfiguration {
  /**
   * An HTTPS address, such as a form's pre-filled link. Every `{page}` in it
   * is replaced with the address of the page the reader is on.
   */
  readonly url: string;
}

/** The placeholder a feedback address takes for the reader's page. */
const FEEDBACK_PAGE_PLACEHOLDER = '{page}';

/**
 * The feedback address for one page: the configured address with every
 * `{page}` replaced by the page's address, encoded as a query value.
 */
export function feedbackHref(
  feedback: FeedbackConfiguration,
  pageUrl: string,
): string {
  return feedback.url
    .split(FEEDBACK_PAGE_PLACEHOLDER)
    .join(encodeURIComponent(pageUrl));
}

export interface HomeConfiguration {
  /**
   * The paragraph under the home page heading: where the documents come from
   * and what a reader may do with them. It is whole prose rather than a name
   * the platform assembles a sentence around, because the sentence itself is
   * an editorial choice — how the Drive is named, whether read-only is worth
   * saying, what a newcomer needs first.
   */
  readonly lede: string;
  /**
   * How many documents the "recently updated" band lists. The band answers
   * "what moved since I last looked", and how far back that reaches is a
   * property of the corpus: a wiki synchronizing a handful of documents a week
   * needs a shorter list than one where a dozen change a day. Defaults to 6.
   */
  readonly recentLimit: number;
  /**
   * Whether the home page ends with the full index of every document, grouped
   * by folder. Defaults to `true`. The index is published either way, at the
   * address in `PLATFORM_ROUTES.fullIndex`; this decides only whether the home
   * page carries a copy of it or links to it. A deployment whose corpus has
   * outgrown one page may prefer the home page to stay an entrance.
   */
  readonly corpusIndex: boolean;
  /**
   * The address of the hand-authored page the home page sends a newcomer to,
   * as a slug: `about` for `src/content/docs/about.md`. The link reads that
   * page's own title, so renaming the page renames the link. Without it the
   * home page offers no such link: the platform does not know what a
   * deployment calls its introduction, or whether it has one.
   */
  readonly start?: string;
}

/**
 * Who a deployment is for.
 *
 * `private` is a documentation site behind an identity boundary: crawlers are
 * refused, pages ask not to be indexed, responses are cached privately, and the
 * smoke test proves anonymous traffic is denied before anything is published.
 * `public` is a documentation portal anyone may read, and the same checks run
 * with their assertions inverted — a public site that has quietly become
 * unreachable is as much a defect as a private one that has quietly become
 * readable.
 *
 * It defaults to `private` because a wrong guess in that direction is
 * recoverable and a wrong guess in the other one is a disclosure.
 */
export type DeploymentVisibility = 'private' | 'public';

export interface DeploymentEnvironmentConfiguration {
  /** Origin the environment is served from, without a trailing path. */
  readonly url: string;
  /** Host of `url`, which is what a Wrangler custom-domain route binds. */
  readonly hostname: string;
  /** Who may read this environment. Defaults to `private`. */
  readonly visibility: DeploymentVisibility;
  /**
   * Where this environment's content is kept: the project's mode, or the
   * store for an environment a Git project moves first (ADR-053).
   */
  readonly content: ContentMode;
  /**
   * The R2 bucket the environment's content is kept in, for an environment
   * in the store only (ADR-053). Each environment has its own.
   */
  readonly bucket?: string;
}

/**
 * Deployment environments, keyed by Wrangler environment name.
 *
 * A project decides how many it wants: one deployment may promote through a
 * development hostname, another may publish production only. `production` is
 * the one name the platform depends on — it is the canonical site address, the
 * origin the sync pipeline writes into generated links, and the target the
 * smoke tests default to — so it is required and every other name is the
 * project's own.
 */
export type DeploymentEnvironmentConfigurations = {
  readonly production: DeploymentEnvironmentConfiguration;
} & {
  readonly [environmentName: string]: DeploymentEnvironmentConfiguration;
};

export interface DeploymentConfiguration {
  /** Cloudflare Worker name; environments deploy as `<name>-<environment>`. */
  readonly workerName: string;
  readonly environments: DeploymentEnvironmentConfigurations;
}

/**
 * Where a project keeps its content (ADR-053). `git`: the sync commits it to
 * the repository and the site is built with it. `store`: the publisher keeps
 * it in an R2 bucket per environment. The build and the deploy read it once;
 * nothing that serves or publishes branches on it.
 */
export type ContentMode = 'git' | 'store';

export interface ContentConfiguration {
  /** Defaults to `git`. */
  readonly mode: ContentMode;
}

export interface SyncConfigurationDefaults {
  /**
   * Named in the ownership marker of every generated file. Changing it
   * rewrites the marker in the whole generated corpus, so it is a deliberate
   * one-time decision for a new project rather than a cosmetic setting.
   */
  readonly generatedBy: string;
  /** Git author the sync workflow commits generated output as. */
  readonly commitBotName: string;
  /** Locale assumed for documents whose language cannot be determined. */
  readonly defaultLocale: string;
  /**
   * The size, in megabytes of a million bytes, above which the sync report
   * notes a published image. What is too large is not settled yet, so a
   * project sets the line it wants numbers for. Defaults to 2.
   */
  readonly largeImageMegabytes: number;
  /**
   * The length, in characters of a document's Markdown body, above which the
   * sync report notes the document as worth splitting (ADR-043). No greater
   * than the characters an assistant reads of a document; defaults to 40,000,
   * or to that limit where it is lower.
   */
  readonly largeDocumentCharacters: number;
  /**
   * Months without an edit in Drive after which the content health page asks
   * for a document to be reviewed (ADR-049). Defaults to 12; 0 asks for none.
   */
  readonly staleAfterMonths: number;
  /** Folders that keep their own line, for everything below them. */
  readonly staleFolders: readonly StaleFolder[];
}

/** A folder whose documents are asked for review on a line of their own. */
export interface StaleFolder {
  /** The Drive folder, with everything below it. */
  readonly folder: string;
  /** The folder's name as the author knew it, for review. */
  readonly label: string;
  /** Months without an edit; 0 asks for no review below this folder. */
  readonly months: number;
}

export interface NavigationConfiguration {
  /**
   * Document titles that open the folder they sit in, most preferred first.
   * Matched case-insensitively against the title a reader sees, so the order
   * prefix is not part of it.
   */
  readonly landingDocumentTitles: readonly string[];
  /**
   * Whether each folder gets a generated page listing its contents. Folder
   * slugs are reserved either way, so turning this on or off moves no address.
   */
  readonly sectionIndexPages: boolean;
  /**
   * The Unicode scripts a letter in a Drive name may belong to, such as
   * `["Latin"]`, or `null` when any script is accepted. A name becomes a
   * heading, a sidebar label and, once, a permanent address, so a deployment
   * whose editors write in one alphabet can refuse a letter typed on the other
   * keyboard layout before it reaches any of them. Whatever this allows, a
   * single word never mixes Latin, Cyrillic and Greek letters (ADR-020).
   */
  readonly nameScripts: readonly string[] | null;
  /**
   * Whether an address stays where it was first given (`stable`, ADR-005) or
   * follows its item's current Drive path on every sync over the whole corpus
   * (`follow-names`, ADR-021). Either way a moved address leaves a redirect,
   * so a project can switch while its structure settles and back once people
   * share links. Defaults to `stable`.
   */
  readonly addresses: AddressPolicy;
}

export type AddressPolicy = 'stable' | 'follow-names';

/**
 * How a private deployment signs readers in (ADR-038): with Google, admitting
 * only accounts whose `hd` is one of these Workspace domains. An organization
 * with secondary domains lists each, since `hd` names the domain of a
 * reader's own primary address.
 */
export interface SignInConfiguration {
  readonly workspaceDomains: readonly string[];
}

/**
 * How the MCP server searches and how much a search returns (ADR-042). Every
 * value has a default, the starting point ADR-042 records, so that a project
 * tunes it against its own corpus without a new version of the platform.
 */
export interface McpSearchConfiguration {
  /** Chunks asked of AI Search for each query: 1 to 50. */
  readonly chunks: number;
  /**
   * The vector similarity below which AI Search drops a chunk, 0 to 1. It
   * drops only chunks vector search alone found, and AI Search ignores it
   * while reranking is on (ADR-042), so it acts only with reranking off.
   */
  readonly vectorThreshold: number;
  /** Whether a keyword match needs every word of the query, or any. */
  readonly keywordMatch: 'and' | 'or';
  /**
   * Neighbouring chunks AI Search joins to each side of a match: 0 to 3. A
   * chunk of AI Search's default size is already longer than a passage.
   */
  readonly contextChunks: number;
  readonly reranking: {
    readonly enabled: boolean;
    /** An AI Search reranking model. */
    readonly model: string;
    /** The reranking score below which a chunk is dropped, 0 to 1. */
    readonly threshold: number;
  };
  /** Documents a search returns at most; no more than `chunks`. */
  readonly results: number;
  /** Passages each document shows at most. */
  readonly passagesPerResult: number;
  /** Characters of passage text one search returns at most, in all. */
  readonly passageCharacters: number;
}

/** What `recent` lists (ADR-044). */
export interface McpRecentConfiguration {
  /** Documents it lists when a call does not ask for a number. */
  readonly defaultResults: number;
  /** Documents a call may ask for at most. */
  readonly results: number;
}

/**
 * The MCP server through which AI assistants read the site as the person who
 * connected them (ADR-041). It needs the Worker's sign-in, so it is accepted
 * only on a deployment whose every environment is private.
 */
export interface McpConfiguration {
  readonly enabled: boolean;
  readonly search: McpSearchConfiguration;
  /** Characters `fetch` returns at most; a longer document is cut there. */
  readonly fetchCharacters: number;
  /** Characters of JSON a `browse` tree takes at most (ADR-044). */
  readonly browseCharacters: number;
  readonly recent: McpRecentConfiguration;
  /**
   * The language the documents are written in, as a language tag such as
   * `en`. The MCP server tells assistants to search in it; unset,
   * it says nothing of the language.
   */
  readonly language?: string;
}

/** What `mcp` holds when a project sets only `enabled` (ADR-042). */
export const MCP_DEFAULTS: Omit<McpConfiguration, 'enabled'> = Object.freeze({
  search: Object.freeze({
    chunks: 50,
    vectorThreshold: 0.2,
    keywordMatch: 'or',
    contextChunks: 0,
    reranking: Object.freeze({
      enabled: true,
      model: '@cf/baai/bge-reranker-base',
      threshold: 0,
    }),
    results: 15,
    passagesPerResult: 3,
    passageCharacters: 24_000,
  }),
  fetchCharacters: 100_000,
  browseCharacters: 24_000,
  recent: Object.freeze({ defaultResults: 20, results: 50 }),
});

/**
 * The characters an assistant reads of a document: the cut `fetch` makes
 * (ADR-042), or its default while the MCP server is off. The build writes
 * this value into the access map and the sync measures documents against it
 * (ADR-043), so the two never derive it apart.
 */
export function fetchCharacterLimit(mcp: McpConfiguration | undefined): number {
  return mcp?.enabled ? mcp.fetchCharacters : MCP_DEFAULTS.fetchCharacters;
}

/**
 * What people and assistants ask, recorded so editors see what the
 * documentation fails to answer (ADR-051). The records live in the Worker's
 * database (ADR-050), so it needs the MCP server, and with it a private
 * deployment.
 */
export interface InsightsConfiguration {
  readonly enabled: boolean;
  /** Days a record of use is kept before the Worker's schedule deletes it. */
  readonly retentionDays: number;
  /**
   * The reranker score, 0 to 1, below which a search's best result counts
   * as not found. Unset, the weekly report takes the week's lowest fifth.
   */
  readonly weakScore?: number;
  /** Whether searches on the site are recorded as well as MCP calls. */
  readonly siteSearch: boolean;
}

/** What `insights` holds when a project sets only `enabled` (ADR-051). */
export const INSIGHTS_DEFAULTS: Omit<
  InsightsConfiguration,
  'enabled' | 'weakScore'
> = Object.freeze({ retentionDays: 90, siteSearch: true });

/** About 10,000 tokens of English: a starting value, not a measured one. */
const LARGE_DOCUMENT_CHARACTERS = 40_000;

export interface SiteConfiguration {
  /** Required to serve a private environment through the platform's Worker. */
  readonly signIn?: SignInConfiguration;
  /** Absent or disabled, the Worker serves no MCP or OAuth route. */
  readonly mcp?: McpConfiguration;
  /** Absent or disabled, the Worker records nothing of what is asked. */
  readonly insights?: InsightsConfiguration;
  /**
   * Who may read which folder (ADR-039). Absent, every document is open to
   * every reader the deployment admits, as before access rules existed.
   */
  readonly access?: AccessConfiguration;
  readonly brand: BrandConfiguration;
  /** The header's menu of the organization's other sites. */
  readonly switcher?: SwitcherConfiguration;
  /** Where readers report problems and ask for improvements. */
  readonly feedback?: FeedbackConfiguration;
  readonly content: ContentConfiguration;
  /**
   * The Google Sheet the project keeps its company facts in (ADR-060), by
   * its Drive file ID; a store project only.
   */
  readonly facts?: { readonly sheet: string };
  readonly deployment: DeploymentConfiguration;
  readonly home: HomeConfiguration;
  readonly navigation: NavigationConfiguration;
  readonly sync: SyncConfigurationDefaults;
  /** The project's own rules, which content health checks (ADR-061). */
  readonly contentHealth: ContentHealthConfiguration;
}

export class SiteConfigurationError extends Error {
  override readonly name = 'SiteConfigurationError';
}

function fail(path: string, expectation: string): never {
  throw new SiteConfigurationError(
    `${PROJECT_LAYOUT.configurationFile}: ${path} ${expectation}.`,
  );
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'must be an object');
  }
  return value as Record<string, unknown>;
}

function text(
  source: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(path, 'must be a non-empty string');
  }
  return value.trim();
}

/**
 * Accepts only a bare HTTPS origin. A path, query, or embedded credential
 * would silently produce wrong canonical URLs, wrong Wrangler routes, and a
 * smoke test that probes the wrong address.
 */
function origin(
  source: Record<string, unknown>,
  key: string,
  path: string,
): URL {
  const value = text(source, key, path);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail(path, 'must be an absolute URL');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/'].includes(url.pathname)
  ) {
    fail(path, 'must be an HTTPS origin without credentials, path, or query');
  }
  return url;
}

/**
 * A list of distinct, non-empty titles. Two entries differing only in case
 * would make the precedence between them depend on which one a folder happens
 * to contain, so they are rejected rather than deduplicated.
 */
function titleList(
  source: Record<string, unknown>,
  key: string,
  path: string,
): readonly string[] {
  const value = source[key];
  if (!Array.isArray(value) || value.length === 0) {
    fail(path, 'must be a non-empty array of titles');
  }
  const titles = value.map((entry, index) => {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      fail(`${path}[${index}]`, 'must be a non-empty string');
    }
    return entry.trim();
  });
  const seen = new Set(titles.map((title) => title.toLocaleLowerCase('en')));
  if (seen.size !== titles.length) {
    fail(path, 'must not repeat a title');
  }
  return Object.freeze(titles);
}

function flag(
  source: Record<string, unknown>,
  key: string,
  path: string,
): boolean {
  const value = source[key];
  if (typeof value !== 'boolean') {
    fail(path, 'must be true or false');
  }
  return value;
}

function optionalFlag(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: boolean,
): boolean {
  return source[key] === undefined ? fallback : flag(source, key, path);
}

/**
 * A page's address as Starlight derives it from a file under
 * `src/content/docs`: lowercase segments joined by `/`, with no leading or
 * trailing slash, so it is the same string the content collection knows.
 */
function optionalPageSlug(
  source: Record<string, unknown>,
  key: string,
  path: string,
): Record<string, string> {
  if (source[key] === undefined) {
    return {};
  }
  const value = text(source, key, path);
  if (!/^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/u.test(value)) {
    fail(
      path,
      'must be a page address such as "about", without slashes at either end',
    );
  }
  return { [key]: value };
}

/**
 * A list of distinct Unicode script names, as a `\p{Script=…}` property
 * escape spells them. Each name is proved by compiling that escape, so a typo
 * fails here rather than letting every letter through, or none.
 */
function optionalScriptList(
  source: Record<string, unknown>,
  key: string,
  path: string,
): readonly string[] | null {
  const value = source[key];
  if (value === undefined) {
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) {
    fail(path, 'must be a non-empty array of Unicode script names');
  }
  const scripts = value.map((entry, index) => {
    if (typeof entry !== 'string' || !/^[A-Za-z_]+$/u.test(entry)) {
      fail(
        `${path}[${index}]`,
        'must be a Unicode script name such as "Latin"',
      );
    }
    try {
      new RegExp(`\\p{Script=${entry}}`, 'u');
    } catch {
      fail(
        `${path}[${index}]`,
        'must be a Unicode script name such as "Latin"',
      );
    }
    return entry;
  });
  if (new Set(scripts).size !== scripts.length) {
    fail(path, 'must not repeat a script');
  }
  return Object.freeze(scripts);
}

/**
 * A count of things shown on a page. Zero is rejected along with fractions and
 * negatives: a block configured to show nothing is hidden by the switch that
 * hides it, not by a limit that leaves an empty heading behind.
 */
function optionalCount(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: number,
): number {
  const value = source[key];
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    fail(path, 'must be a whole number of at least 1');
  }
  return value;
}

/** A size above zero, in megabytes; a fraction such as 1.5 is allowed. */
/** A number between `min` and `max`, whole when `whole`, or the fallback. */
function optionalNumber(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: number,
  { min, max, whole }: { min: number; max?: number; whole: boolean },
): number {
  const value = source[key];
  if (value === undefined) {
    return fallback;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (whole && !Number.isInteger(value)) ||
    value < min ||
    (max !== undefined && value > max)
  ) {
    const kind = whole ? 'a whole number' : 'a number';
    fail(
      path,
      max === undefined
        ? `must be ${kind} of at least ${min}`
        : `must be ${kind} from ${min} to ${max}`,
    );
  }
  return value;
}

/** Fails on a key the section does not define. */
function optionalText(
  source: Record<string, unknown>,
  key: string,
  path: string,
): string | undefined {
  return source[key] === undefined ? undefined : text(source, key, path);
}

/**
 * A path from the site root, such as `/favicon.svg`. A protocol-relative
 * `//host/x` also starts with a slash but names another host, so it is refused.
 */
function rootPath(
  source: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = text(source, key, path);
  if (!value.startsWith('/') || value.startsWith('//')) {
    fail(path, 'must be a site-root-relative path');
  }
  return value;
}

function optionalRootPath(
  source: Record<string, unknown>,
  key: string,
  path: string,
): string | undefined {
  return source[key] === undefined ? undefined : rootPath(source, key, path);
}

const SWITCHER_SITE_LIMIT = 8;

/**
 * The switcher's sites. Each opens over HTTPS, and none is this deployment
 * itself: the menu names this site already, from the brand.
 */
function optionalSwitcher(
  value: unknown,
  siteTitle: string,
  ownHosts: ReadonlySet<string>,
): SwitcherConfiguration | undefined {
  if (value === undefined) {
    return undefined;
  }
  const source = record(value, 'switcher');
  knownKeys(source, 'switcher', ['description', 'sites']);
  const list = source.sites;
  if (
    !Array.isArray(list) ||
    list.length === 0 ||
    list.length > SWITCHER_SITE_LIMIT
  ) {
    fail(
      'switcher.sites',
      `must list between 1 and ${SWITCHER_SITE_LIMIT} sites`,
    );
  }
  const names = new Set([siteTitle.toLowerCase()]);
  const sites = list.map((entry: unknown, index): SwitcherSite => {
    const path = `switcher.sites[${index}]`;
    const site = record(entry, path);
    knownKeys(site, path, [
      'name',
      'url',
      'description',
      'iconPath',
      'iconDarkPath',
    ]);
    const name = text(site, 'name', `${path}.name`);
    if (names.has(name.toLowerCase())) {
      fail(
        `${path}.name`,
        'must differ from the site title and every other site',
      );
    }
    names.add(name.toLowerCase());
    const address = text(site, 'url', `${path}.url`);
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return fail(`${path}.url`, 'must be an absolute URL');
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      fail(`${path}.url`, 'must be an HTTPS address without credentials');
    }
    if (ownHosts.has(url.host)) {
      fail(`${path}.url`, "must not be one of this deployment's own hosts");
    }
    const description = optionalText(
      site,
      'description',
      `${path}.description`,
    );
    const iconPath = optionalRootPath(site, 'iconPath', `${path}.iconPath`);
    const iconDarkPath = optionalRootPath(
      site,
      'iconDarkPath',
      `${path}.iconDarkPath`,
    );
    if (iconDarkPath !== undefined && iconPath === undefined) {
      fail(`${path}.iconDarkPath`, 'needs iconPath, the mark it stands in for');
    }
    return {
      name,
      url: url.href,
      ...(description === undefined ? {} : { description }),
      ...(iconPath === undefined ? {} : { iconPath }),
      ...(iconDarkPath === undefined ? {} : { iconDarkPath }),
    };
  });
  const description = optionalText(
    source,
    'description',
    'switcher.description',
  );
  return { ...(description === undefined ? {} : { description }), sites };
}

/**
 * The feedback address. A form's pre-filled link encodes the placeholder
 * typed into it as `%7Bpage%7D`, so that spelling is read as `{page}`. Any
 * other `{…}` is a typo of it, and refused rather than sent to readers.
 */
function optionalFeedback(value: unknown): FeedbackConfiguration | undefined {
  if (value === undefined) {
    return undefined;
  }
  const source = record(value, 'feedback');
  knownKeys(source, 'feedback', ['url']);
  const url = text(source, 'url', 'feedback.url').replace(
    /%7Bpage%7D/giu,
    FEEDBACK_PAGE_PLACEHOLDER,
  );
  if (/\{(?!page\})[^}]*\}/u.test(url)) {
    fail('feedback.url', 'may hold no placeholder other than {page}');
  }
  let parsed: URL;
  try {
    parsed = new URL(feedbackHref({ url }, 'https://example.com/page/'));
  } catch {
    return fail('feedback.url', 'must be an absolute URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    fail('feedback.url', 'must be an HTTPS address without credentials');
  }
  return { url };
}

function knownKeys(
  source: Record<string, unknown>,
  path: string,
  keys: readonly string[],
): void {
  for (const key of Object.keys(source)) {
    if (!keys.includes(key)) {
      fail(`${path}.${key}`, 'is not a known setting');
    }
  }
}

function mcpSearch(value: unknown): McpSearchConfiguration {
  const defaults = MCP_DEFAULTS.search;
  if (value === undefined) {
    return defaults;
  }
  const source = record(value, 'mcp.search');
  knownKeys(source, 'mcp.search', Object.keys(defaults));
  const chunks = optionalNumber(
    source,
    'chunks',
    'mcp.search.chunks',
    defaults.chunks,
    {
      min: 1,
      max: 50,
      whole: true,
    },
  );
  const keywordMatch = source.keywordMatch ?? defaults.keywordMatch;
  if (keywordMatch !== 'and' && keywordMatch !== 'or') {
    fail('mcp.search.keywordMatch', 'must be "and" or "or"');
  }
  let reranking = defaults.reranking;
  if (source.reranking !== undefined) {
    const rerankingSource = record(source.reranking, 'mcp.search.reranking');
    knownKeys(rerankingSource, 'mcp.search.reranking', Object.keys(reranking));
    reranking = {
      enabled: optionalFlag(
        rerankingSource,
        'enabled',
        'mcp.search.reranking.enabled',
        reranking.enabled,
      ),
      model:
        rerankingSource.model === undefined
          ? reranking.model
          : text(rerankingSource, 'model', 'mcp.search.reranking.model'),
      threshold: optionalNumber(
        rerankingSource,
        'threshold',
        'mcp.search.reranking.threshold',
        reranking.threshold,
        { min: 0, max: 1, whole: false },
      ),
    };
  }
  // The default, like a set value, is no more than the chunks asked for.
  const results = optionalNumber(
    source,
    'results',
    'mcp.search.results',
    Math.min(defaults.results, chunks),
    { min: 1, max: chunks, whole: true },
  );
  return {
    chunks,
    vectorThreshold: optionalNumber(
      source,
      'vectorThreshold',
      'mcp.search.vectorThreshold',
      defaults.vectorThreshold,
      { min: 0, max: 1, whole: false },
    ),
    keywordMatch,
    contextChunks: optionalNumber(
      source,
      'contextChunks',
      'mcp.search.contextChunks',
      defaults.contextChunks,
      { min: 0, max: 3, whole: true },
    ),
    reranking,
    results,
    passagesPerResult: optionalNumber(
      source,
      'passagesPerResult',
      'mcp.search.passagesPerResult',
      defaults.passagesPerResult,
      { min: 1, whole: true },
    ),
    passageCharacters: optionalNumber(
      source,
      'passageCharacters',
      'mcp.search.passageCharacters',
      defaults.passageCharacters,
      // Chunks are shown whole, so the budget answers to the chunk size, not
      // to the results: those it cannot hold are listed without text.
      { min: 1_000, whole: true },
    ),
  };
}

function mcpRecent(value: unknown): McpRecentConfiguration {
  const defaults = MCP_DEFAULTS.recent;
  if (value === undefined) {
    return defaults;
  }
  const source = record(value, 'mcp.recent');
  knownKeys(source, 'mcp.recent', Object.keys(defaults));
  const results = optionalNumber(
    source,
    'results',
    'mcp.recent.results',
    defaults.results,
    { min: 1, whole: true },
  );
  // The default, like a set value, is no more than a call may ask for.
  return {
    defaultResults: optionalNumber(
      source,
      'defaultResults',
      'mcp.recent.defaultResults',
      Math.min(defaults.defaultResults, results),
      { min: 1, max: results, whole: true },
    ),
    results,
  };
}

function optionalMegabytes(
  source: Record<string, unknown>,
  key: string,
  path: string,
  fallback: number,
): number {
  const value = source[key];
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    fail(path, 'must be a number of megabytes above 0');
  }
  return value;
}

function optionalAddressPolicy(
  source: Record<string, unknown>,
  key: string,
  path: string,
): AddressPolicy {
  const value = source[key];
  if (value === undefined) {
    return 'stable';
  }
  if (value !== 'stable' && value !== 'follow-names') {
    fail(path, 'must be "stable" or "follow-names"');
  }
  return value;
}

function optionalVisibility(
  source: Record<string, unknown>,
  path: string,
): DeploymentVisibility {
  const value = source.visibility;
  if (value === undefined) {
    return 'private';
  }
  if (value !== 'private' && value !== 'public') {
    fail(`${path}.visibility`, 'must be "private" or "public"');
  }
  return value;
}

/**
 * Environment names become Wrangler environment keys and appear in Worker
 * names as `<worker>-<environment>`, so they are held to the same shape as the
 * Worker name itself.
 */
/** An R2 bucket's name, as Cloudflare allows one. */
const BUCKET_NAME = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/u;

/**
 * Where an environment's content is kept. A store project keeps every
 * environment's there. A Git project may move environments other than
 * production first, to run the store beside its Git site until the project
 * moves (ADR-053); production moves with `content.mode`.
 */
function environmentContent(
  source: Record<string, unknown>,
  path: string,
  name: string,
  mode: ContentMode,
): ContentMode {
  const value = source.content;
  if (value === undefined) {
    return mode;
  }
  if (value !== 'git' && value !== 'store') {
    fail(`${path}.content`, 'must be "git" or "store"');
  }
  if (mode === 'store' && value === 'git') {
    fail(`${path}.content`, 'must be "store" when content.mode is "store"');
  }
  if (name === 'production' && value !== mode) {
    fail(
      `${path}.content`,
      'follows content.mode: production moves to the store with the project',
    );
  }
  return value;
}

/**
 * Where the content of a build or deploy for `environment` is kept, or the
 * project's mode when it names none, as a project's own checks build.
 */
export function contentModeOf(
  site: SiteConfiguration,
  environment: string | undefined,
): ContentMode {
  if (environment === undefined) {
    return site.content.mode;
  }
  const environments = site.deployment.environments;
  const configured = Object.hasOwn(environments, environment)
    ? environments[environment]
    : undefined;
  if (configured === undefined) {
    throw new SiteConfigurationError(
      `No environment ${JSON.stringify(environment)} in ${PROJECT_LAYOUT.configurationFile}: ${Object.keys(environments).sort().join(', ')}.`,
    );
  }
  return configured.content;
}

/** Whether any environment keeps its content in the store. */
export function keepsContentInStore(site: SiteConfiguration): boolean {
  return Object.values(site.deployment.environments).some(
    (environment) => environment.content === 'store',
  );
}

function environments(
  source: Record<string, unknown>,
  mode: ContentMode,
): DeploymentEnvironmentConfigurations {
  const raw = record(source.environments, 'deployment.environments');
  const names = Object.keys(raw);
  if (!names.includes('production')) {
    fail('deployment.environments', 'must define a production environment');
  }

  const parsed: Record<string, DeploymentEnvironmentConfiguration> = {};
  const hostnames = new Map<string, string>();
  const buckets = new Map<string, string>();

  for (const name of names) {
    const path = `deployment.environments.${name}`;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(name)) {
      fail(path, 'must be named with lowercase letters, digits, and hyphens');
    }
    const environmentSource = record(raw[name], path);
    const url = origin(environmentSource, 'url', `${path}.url`);
    const visibility = optionalVisibility(environmentSource, path);
    const previous = hostnames.get(url.host);
    if (previous !== undefined) {
      fail(
        path,
        `must not reuse the hostname already bound by the ${previous} environment`,
      );
    }
    hostnames.set(url.host, name);
    const content = environmentContent(environmentSource, path, name, mode);
    const bucket = environmentSource.bucket;
    if (content === 'git') {
      if (bucket !== undefined) {
        fail(
          `${path}.bucket`,
          'is set only for an environment whose content is in the store',
        );
      }
    } else {
      if (typeof bucket !== 'string' || !BUCKET_NAME.test(bucket)) {
        fail(
          `${path}.bucket`,
          'must name an R2 bucket: 3 to 63 lowercase letters, digits and hyphens',
        );
      }
      const owner = buckets.get(bucket);
      if (owner !== undefined) {
        fail(
          `${path}.bucket`,
          `must not reuse the bucket of the ${owner} environment`,
        );
      }
      buckets.set(bucket, name);
    }
    parsed[name] = {
      hostname: url.host,
      url: url.origin,
      visibility,
      content,
      ...(typeof bucket === 'string' ? { bucket } : {}),
    };
  }

  return Object.freeze(parsed) as DeploymentEnvironmentConfigurations;
}

function contentConfiguration(value: unknown): ContentConfiguration {
  if (value === undefined) {
    return { mode: 'git' };
  }
  const source = record(value, 'content');
  knownKeys(source, 'content', ['mode']);
  const mode = source.mode ?? 'git';
  if (mode !== 'git' && mode !== 'store') {
    fail('content.mode', 'must be "git" or "store"');
  }
  return { mode };
}

export function parseSiteConfiguration(input: unknown): SiteConfiguration {
  const root = record(input, 'the configuration');

  const brandSource = record(root.brand, 'brand');
  const faviconPath = rootPath(brandSource, 'faviconPath', 'brand.faviconPath');
  const faviconDarkPath = optionalRootPath(
    brandSource,
    'faviconDarkPath',
    'brand.faviconDarkPath',
  );
  const brand: BrandConfiguration = {
    faviconPath,
    ...(faviconDarkPath === undefined ? {} : { faviconDarkPath }),
    name: text(brandSource, 'name', 'brand.name'),
    siteDescription: text(
      brandSource,
      'siteDescription',
      'brand.siteDescription',
    ),
    siteTitle: text(brandSource, 'siteTitle', 'brand.siteTitle'),
  };

  const deploymentSource = record(root.deployment, 'deployment');
  const workerName = text(
    deploymentSource,
    'workerName',
    'deployment.workerName',
  );
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(workerName)) {
    fail(
      'deployment.workerName',
      'must be lowercase letters, digits, and hyphens',
    );
  }

  const syncSource = record(root.sync, 'sync');
  // A misspelled optional line would otherwise fall back to its default.
  knownKeys(syncSource, 'sync', [
    'generatedBy',
    'commitBotName',
    'defaultLocale',
    'largeImageMegabytes',
    'largeDocumentCharacters',
    'staleAfterMonths',
    'staleFolders',
  ]);
  const generatedBy = text(syncSource, 'generatedBy', 'sync.generatedBy');
  // The marker is embedded in an HTML comment in every generated Markdown
  // file. A comment delimiter inside it would terminate that comment early and
  // publish the rest of the marker as document text.
  if (generatedBy.includes('--') || generatedBy.includes('<')) {
    fail('sync.generatedBy', 'must not contain "--" or "<"');
  }
  const defaultLocale = text(syncSource, 'defaultLocale', 'sync.defaultLocale');
  if (defaultLocale.length < 2) {
    fail('sync.defaultLocale', 'must be a language tag such as "en"');
  }

  const navigationSource = record(root.navigation, 'navigation');
  const homeSource = record(root.home, 'home');
  const content = contentConfiguration(root.content);
  const deployment: DeploymentConfiguration = {
    environments: environments(deploymentSource, content.mode),
    workerName,
  };

  const feedback = optionalFeedback(root.feedback);
  const switcher = optionalSwitcher(
    root.switcher,
    brand.siteTitle,
    new Set(
      Object.values(deployment.environments).map(
        (environment) => environment.hostname,
      ),
    ),
  );

  const publicEnvironment = Object.entries(deployment.environments).find(
    ([, environment]) => environment.visibility === 'public',
  );

  /*
   * Rules close folders to some readers, which a public environment cannot
   * do: everyone may read it. Accepting rules there would promise a boundary
   * that does not exist.
   */
  let access: AccessConfiguration | undefined;
  if (root.access !== undefined) {
    if (publicEnvironment) {
      fail(
        'access',
        `must not be set while the ${publicEnvironment[0]} environment is public`,
      );
    }
    access = parseAccessConfiguration(root.access, fail);
    /*
     * Drive decides per reader (ADR-059), which a Git project's search,
     * split into a Pagefind bundle per class at build time, cannot follow.
     */
    if (access.source === DRIVE_SOURCE && content.mode !== 'store') {
      fail('access.source', 'needs content.mode "store"');
    }
  }

  const contentHealth = parseContentHealthConfiguration(
    root.contentHealth,
    fail,
  );
  /*
   * Without access rules everyone who may open the site opens the content
   * health page, and the names of drafts are not theirs to read.
   */
  if (contentHealth.drafts && !access) {
    fail('contentHealth.drafts', 'needs access: only admins read the list');
  }

  let facts: SiteConfiguration['facts'];
  if (root.facts !== undefined) {
    const source = record(root.facts, 'facts');
    knownKeys(source, 'facts', ['sheet']);
    if (!isDriveFolderId(source.sheet)) {
      fail('facts.sheet', 'must be the Drive file ID of a Google Sheet');
    }
    // The publisher fills facts in (ADR-060); a Git project's sync does not.
    if (content.mode !== 'store') {
      fail('facts', 'needs content.mode "store"');
    }
    facts = { sheet: source.sheet };
  }

  let signIn: SignInConfiguration | undefined;
  if (root.signIn !== undefined) {
    const source = record(root.signIn, 'signIn');
    for (const key of Object.keys(source)) {
      if (key !== 'workspaceDomains') {
        fail(`signIn.${key}`, 'is not a known setting');
      }
    }
    const domains = source.workspaceDomains;
    if (!Array.isArray(domains) || domains.length === 0) {
      fail('signIn.workspaceDomains', 'must be a non-empty array of domains');
    }
    const parsed = domains.map((domain: unknown, index: number) => {
      const value =
        typeof domain === 'string' ? domain.trim().toLowerCase() : '';
      if (
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u.test(
          value,
        )
      ) {
        fail(
          `signIn.workspaceDomains[${index}]`,
          'must be a domain such as "example.com"',
        );
      }
      return value;
    });
    if (new Set(parsed).size !== parsed.length) {
      fail('signIn.workspaceDomains', 'must not repeat a domain');
    }
    signIn = { workspaceDomains: Object.freeze(parsed) };
  }

  let mcp: McpConfiguration | undefined;
  if (root.mcp !== undefined) {
    const source = record(root.mcp, 'mcp');
    knownKeys(source, 'mcp', [
      'enabled',
      'search',
      'fetchCharacters',
      'browseCharacters',
      'recent',
      'language',
    ]);
    const enabled = flag(source, 'enabled', 'mcp.enabled');
    const language = optionalLanguage(source.language);
    if (enabled) {
      if (!signIn) {
        fail('mcp', 'needs signIn: assistants sign in as the site does');
      }
      if (publicEnvironment) {
        fail(
          'mcp',
          `must not be enabled while the ${publicEnvironment[0]} environment is public`,
        );
      }
    }
    mcp = {
      enabled,
      search: mcpSearch(source.search),
      fetchCharacters: optionalNumber(
        source,
        'fetchCharacters',
        'mcp.fetchCharacters',
        MCP_DEFAULTS.fetchCharacters,
        { min: 1_000, whole: true },
      ),
      browseCharacters: optionalNumber(
        source,
        'browseCharacters',
        'mcp.browseCharacters',
        MCP_DEFAULTS.browseCharacters,
        { min: 1_000, whole: true },
      ),
      recent: mcpRecent(source.recent),
      ...(language ? { language } : {}),
    };
  }
  const fetchLimit = fetchCharacterLimit(mcp);

  let insights: InsightsConfiguration | undefined;
  if (root.insights !== undefined) {
    const source = record(root.insights, 'insights');
    knownKeys(source, 'insights', [
      'enabled',
      'retentionDays',
      'weakScore',
      'siteSearch',
    ]);
    const enabled = flag(source, 'enabled', 'insights.enabled');
    if (enabled && mcp?.enabled !== true) {
      fail('insights', 'needs mcp.enabled: it records what assistants ask');
    }
    if (enabled && !access) {
      fail('insights', 'needs access.admins: only admins read the report');
    }
    insights = {
      enabled,
      /*
       * A weekly report goes when the first day it aggregates does, a week
       * after it is made (ADR-051): two weeks keep it readable for one.
       */
      retentionDays: optionalNumber(
        source,
        'retentionDays',
        'insights.retentionDays',
        INSIGHTS_DEFAULTS.retentionDays,
        { min: 14, max: 365, whole: true },
      ),
      siteSearch: optionalFlag(
        source,
        'siteSearch',
        'insights.siteSearch',
        INSIGHTS_DEFAULTS.siteSearch,
      ),
      ...(source.weakScore === undefined
        ? {}
        : {
            weakScore: optionalNumber(
              source,
              'weakScore',
              'insights.weakScore',
              0,
              { min: 0, max: 1, whole: false },
            ),
          }),
    };
  }

  return {
    ...(signIn ? { signIn } : {}),
    ...(mcp ? { mcp } : {}),
    ...(insights ? { insights } : {}),
    ...(access ? { access } : {}),
    brand,
    ...(switcher ? { switcher } : {}),
    ...(feedback ? { feedback } : {}),
    content,
    ...(facts ? { facts } : {}),
    deployment,
    home: {
      corpusIndex: optionalFlag(
        homeSource,
        'corpusIndex',
        'home.corpusIndex',
        true,
      ),
      lede: text(homeSource, 'lede', 'home.lede'),
      recentLimit: optionalCount(
        homeSource,
        'recentLimit',
        'home.recentLimit',
        6,
      ),
      ...optionalPageSlug(homeSource, 'start', 'home.start'),
    },
    navigation: {
      landingDocumentTitles: titleList(
        navigationSource,
        'landingDocumentTitles',
        'navigation.landingDocumentTitles',
      ),
      sectionIndexPages: flag(
        navigationSource,
        'sectionIndexPages',
        'navigation.sectionIndexPages',
      ),
      nameScripts: optionalScriptList(
        navigationSource,
        'nameScripts',
        'navigation.nameScripts',
      ),
      addresses: optionalAddressPolicy(
        navigationSource,
        'addresses',
        'navigation.addresses',
      ),
    },
    sync: {
      commitBotName: text(syncSource, 'commitBotName', 'sync.commitBotName'),
      defaultLocale,
      generatedBy,
      largeImageMegabytes: optionalMegabytes(
        syncSource,
        'largeImageMegabytes',
        'sync.largeImageMegabytes',
        2,
      ),
      largeDocumentCharacters: optionalNumber(
        syncSource,
        'largeDocumentCharacters',
        'sync.largeDocumentCharacters',
        Math.min(LARGE_DOCUMENT_CHARACTERS, fetchLimit),
        { min: 1, max: fetchLimit, whole: true },
      ),
      staleAfterMonths: optionalNumber(
        syncSource,
        'staleAfterMonths',
        'sync.staleAfterMonths',
        12,
        STALE_MONTHS,
      ),
      staleFolders: optionalStaleFolders(syncSource.staleFolders),
    },
    contentHealth,
  };
}

/** A language tag Intl can read, such as `en` or `uk`. */
function optionalLanguage(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    if (typeof value === 'string') {
      return new Intl.Locale(value).toString();
    }
  } catch {
    // Reported below.
  }
  return fail('mcp.language', 'must be a language tag such as "en"');
}

/** The range a line of months without an edit may take. */
const STALE_MONTHS = { min: 0, max: 120, whole: true } as const;

function optionalStaleFolders(value: unknown): StaleFolder[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    fail('sync.staleFolders', 'must be a list');
  }
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const path = `sync.staleFolders[${index}]`;
    const source = record(entry, path);
    knownKeys(source, path, ['folder', 'label', 'months']);
    if (!isDriveFolderId(source.folder)) {
      fail(`${path}.folder`, 'must be a Drive folder ID');
    }
    if (seen.has(source.folder)) {
      fail(`${path}.folder`, 'must not be listed twice');
    }
    seen.add(source.folder);
    if (source.months === undefined) {
      fail(`${path}.months`, 'must be a whole number from 0 to 120');
    }
    return {
      folder: source.folder,
      label: text(source, 'label', `${path}.label`),
      months: optionalNumber(
        source,
        'months',
        `${path}.months`,
        0,
        STALE_MONTHS,
      ),
    };
  });
}

/**
 * Parsed configurations, keyed by absolute project root.
 *
 * The configuration is read by the Astro build, by every component that renders
 * during it, and by the sync CLI. Reading and validating the same file dozens of
 * times per build would be wasted work, and — more importantly — two components
 * disagreeing about the configuration because one of them read a half-written
 * file is a class of bug worth designing out.
 */
const loaded = new Map<string, SiteConfiguration>();

export function loadSiteConfiguration(projectRoot: string): SiteConfiguration {
  const root = resolve(projectRoot);
  const cached = loaded.get(root);
  if (cached) {
    return cached;
  }

  const configurationPath = resolve(root, PROJECT_LAYOUT.configurationFile);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configurationPath, 'utf8'));
  } catch (error: unknown) {
    throw new SiteConfigurationError(
      `${configurationPath} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const configuration = parseSiteConfiguration(raw);
  loaded.set(root, configuration);
  return configuration;
}
