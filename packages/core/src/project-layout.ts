/**
 * Where a CTCDocs project keeps its files.
 *
 * The layout is a fixed convention rather than configuration, and deliberately
 * so: the generated-path allowlist below is a security control. Sync automation
 * fails when it writes outside it, and an allowlist a project can widen is an
 * allowlist an attacker can widen. A project that wants a different shape forks
 * the platform; it does not get a setting.
 *
 * Every path is repository-relative and POSIX-separated, because they are
 * compared against Git paths and written into the manifest.
 *
 * Web-standard only, with no imports: the site Worker reads the platform's
 * routes from it, and a Worker cannot load the Node modules the rest of the
 * package uses.
 */
export const PROJECT_LAYOUT = {
  /** Identifies a project root; `findProjectRoot` walks up looking for it. */
  configurationFile: 'site.config.json',
  /** Deployment target. Wrangler reads it itself, so it cannot be generated. */
  wranglerConfigurationFile: 'wrangler.jsonc',
  /**
   * The scheduled Worker that keeps the directory snapshot of a private
   * deployment (ADR-040), deployed beside the site's own Worker.
   */
  directoryWranglerConfigurationFile: 'wrangler.directory.jsonc',
  /**
   * The publisher Worker of a project that keeps an environment's content
   * in the store (ADR-053), one Wrangler environment for each such one.
   */
  publisherWranglerConfigurationFile: 'wrangler.publisher.jsonc',
  /** Secret-scanning configuration, whose exemptions `validate` checks. */
  gitleaksConfigurationFile: '.gitleaks.toml',
  /**
   * Fingerprints of findings the secret scan ignores. A store-mode project's
   * publisher is bundled with it, so that project keeps one (ADR-053).
   */
  gitleaksIgnoreFile: '.gitleaksignore',
  /** Served verbatim by the Worker. */
  publicDirectory: 'public',
  robotsFile: 'public/robots.txt',
  headersFile: 'public/_headers',
  /** The pages a project writes by hand; generated ones sit beneath, apart. */
  documentsDirectory: 'src/content/docs',
  /** Generated Markdown, one directory per Drive folder. */
  generatedDocumentsDirectory: 'src/content/docs/_generated',
  /** Original images, one directory per Google file identifier. */
  generatedAssetsDirectory: 'src/assets/generated',
  /** Generated TypeScript: the sidebar and the redirect map. */
  generatedSourceDirectory: 'src/generated',
  manifestFile: 'data/sync-manifest.json',
  documentIndexFile: 'data/docs-index.json',
  syncReportFile: 'data/latest-sync-report.json',
  /** What each document's opening says about its title (ADR-023). */
  titleReportFile: 'data/title-report.json',
  /**
   * Which access class every built file belongs to (ADR-039). Written by the
   * build outside `dist`, so it is never published, and read by the Worker.
   */
  accessMapFile: '.ctcdocs/access-map.json',
} as const;

/**
 * Addresses the platform serves itself.
 *
 * The corpus and the platform share one URL namespace, so a page the platform
 * injects is an address no document or folder may be allocated — a document
 * that claimed it would be silently shadowed by the route rather than fail
 * loudly. Slug allocation reserves these the way it reserves folder slugs (see
 * docs/ADR/014-section-index-pages.md) and validation refuses generated output
 * that claims one.
 *
 * The home page is not here: `/` is not a slug any document can be allocated.
 */
export const PLATFORM_ROUTES = {
  /** The whole corpus, grouped by folder. See docs/ADR/017-full-index-page.md. */
  fullIndex: 'documents',
  /**
   * Permanent links, `/d/<short ID>/`, one per document and section. See
   * docs/ADR/022-permanent-short-ids.md.
   */
  permanentLinks: 'd',
  /**
   * What editors have to fix, grouped by action. See
   * docs/ADR/024-content-health-page.md.
   */
  contentHealth: 'content-health',
  /**
   * Who may read each folder, for admins. See
   * docs/ADR/045-an-access-review-page-shows-admins-who-may-read-each-folder.md.
   */
  accessReview: 'access-review',
} as const;

/**
 * The platform's Workers, as a project's Wrangler configuration names them
 * (ADR-038, ADR-040), and the alias under which they import the build's
 * access map.
 */
export const PLATFORM_WORKERS = {
  gate: 'node_modules/@ctcstack/ctcdocs/worker/index.ts',
  directory: 'node_modules/@ctcstack/ctcdocs/worker/directory/index.ts',
  accessMapAlias: 'ctcdocs-access-map',
  stateBinding: 'KB_STATE',
  directorySchedule: '*/10 * * * *',
  /**
   * The Drive probe (ADR-057), which the directory Worker runs on a cron of
   * its own where a Git project configures it. A store project's publisher
   * runs its probe, the directory refresh and the database's upkeep on it.
   */
  probeSchedule: '*/5 * * * *',
  /** The Durable Object that holds the probe's state, and its class. */
  probeBinding: 'PROBE',
  probeClass: 'Probe',
  /** The R2 bucket the Worker publishes each document's Markdown to. */
  documentsBinding: 'KB_DOCUMENTS',
  /** The AI Search instance that indexes that bucket. */
  searchBinding: 'KB_SEARCH',
  /**
   * How often a Git project's site Worker checks that the bucket matches its
   * build, and deletes the records of use past their retention (ADR-050). A
   * store project's publisher does that upkeep on the probe's cron.
   */
  publishSchedule: '*/5 * * * *',
  /**
   * The database of operational state (ADR-050): records of use, and
   * editors' workflow state. Never content, access or a reader's identity.
   */
  stateDatabaseBinding: 'KB_STATE_DB',
  /**
   * The platform's migrations for that database, which the binding names so
   * that `wrangler d1 migrations apply` finds them.
   */
  stateMigrations: 'node_modules/@ctcstack/ctcdocs/worker/state/migrations',
  /** Lets the OAuth library fetch a client's metadata document safely. */
  oauthCompatibilityFlag: 'global_fetch_strictly_public',
  /**
   * The site Worker of an environment in the store (ADR-053), which reads
   * its documents from the environment's bucket, and the publisher that
   * writes them there.
   */
  store: 'node_modules/@ctcstack/ctcdocs/worker/store/index.ts',
  publisher: 'node_modules/@ctcstack/ctcdocs/worker/publisher/index.ts',
  /** The project's configuration, bundled with both store Workers. */
  siteConfigurationAlias: 'ctcdocs-site-configuration',
  /** The environment's content bucket, and the publisher as a service. */
  contentBinding: 'CONTENT',
  publisherBinding: 'PUBLISHER',
  /** Each reader's limit on site searches in the store. */
  searchLimitBinding: 'SEARCH_LIMIT',
  /** The publisher's Workflow, its probe's class and its version. */
  publishBinding: 'PUBLISH',
  publishClass: 'Publish',
  publisherProbeClass: 'PublisherProbe',
  versionMetadataBinding: 'CF_VERSION_METADATA',
  /** The secret scan's files, which the publisher is bundled with. */
  gitleaksConfigurationAlias: 'ctcdocs-gitleaks-configuration',
  gitleaksIgnoreAlias: 'ctcdocs-gitleaks-ignore',
} as const;

/**
 * Where the Worker tells a signed-in reader which search bundles, beyond the
 * members bundle, they may open (ADR-039). Answered `{ "bundles": [...] }`.
 */
export const ACCESS_CLASSES_ROUTE = '/_kb/classes';

/**
 * How every search of the site ranks its results: Starlight's default, which
 * its configuration would otherwise hand the search interface
 * (schemas/pagefind.ts in @astrojs/starlight 0.41.5). The search interface,
 * the missing-page suggestions and the search check all rank with it, each
 * index merged in included, so the check proves what readers see.
 *
 * Pagefind weighs a word by how rare it is within one index. A class bundle
 * of a few pages makes every word in it common, so with Pagefind's own
 * ranking a restricted page sinks below members pages that merely mention
 * the words; this ranking leans on title and length instead and keeps it
 * where its title puts it (ADR-039).
 */
export const SEARCH_RANKING = {
  pageLength: 0.1,
  termFrequency: 0.1,
  termSaturation: 2,
  termSimilarity: 9,
  diacriticSimilarity: 0.8,
} as const;

/**
 * Where the Worker tells a signed-in person the address they signed in with,
 * for the header's account menu. Answered `{ "email": "..." }`, and only to a
 * person: a machine key has no account to show.
 */
export const ACCESS_READER_ROUTE = '/_kb/reader';

/** Each platform route as the href a link uses. */
export const PLATFORM_ROUTE_HREFS = {
  fullIndex: `/${PLATFORM_ROUTES.fullIndex}/`,
  contentHealth: `/${PLATFORM_ROUTES.contentHealth}/`,
  accessReview: `/${PLATFORM_ROUTES.accessReview}/`,
} as const;

/**
 * Top-level addresses the platform serves beside the corpus: the Worker's
 * sign-in and OAuth routes (ADR-038, ADR-041), the search bundles,
 * `/pagefind/` and `/pagefind-<class>/` (ADR-039), and the original files
 * under `/assets/`. The MCP server needs none: it answers `/mcp` exactly
 * (ADR-041), and a page is always served under its trailing slash.
 */
const SERVED_ADDRESSES = ['auth', 'pagefind', 'assets'] as const;

export const RESERVED_SLUGS: readonly string[] = Object.freeze([
  ...Object.values(PLATFORM_ROUTES),
  ...SERVED_ADDRESSES,
]);

/**
 * A short ID: lowercase hexadecimal, six characters unless six collided with
 * another item's, in which case it is longer. It is recorded once per item and
 * never changes, so a permanent link keeps working through every rename.
 */
export const SHORT_ID_PATTERN = /^[0-9a-f]{6,64}$/u;

/** The site-relative permanent link of an item with this short ID. */
export function permanentLinkPath(shortId: string): string {
  return `/${PLATFORM_ROUTES.permanentLinks}/${shortId}/`;
}

/**
 * Renders a permanent link as the address it currently leads to.
 *
 * The sync writes a link between two documents as the target's permanent
 * link, `/d/<short ID>/`, so the document holding it never changes when the
 * target is renamed or moved (ADR-022). The redirect map says where each one
 * leads today. Resolving it while the site builds sends a reader straight to
 * the page instead of through a redirect page on every click.
 *
 * A permanent link the map does not know is left as it is: it is either a
 * hand-written link to nothing, which the sync already refuses for generated
 * pages, or one a later build will know.
 */
export function resolvePermanentLink(
  value: string,
  redirects: Readonly<Record<string, string>>,
): string | undefined {
  const prefix = `/${PLATFORM_ROUTES.permanentLinks}/`;
  if (!value.startsWith(prefix)) {
    return undefined;
  }
  const suffixStart = value.search(/[?#]/u);
  const path = suffixStart < 0 ? value : value.slice(0, suffixStart);
  const suffix = suffixStart < 0 ? '' : value.slice(suffixStart);
  const target = redirects[path.endsWith('/') ? path : `${path}/`];
  return target === undefined ? undefined : `${target}${suffix}`;
}

/**
 * The site path of a page's Markdown version, from its route ID (ADR-010):
 * the one definition, shared by the route that serves it, the pages that link
 * it and the sync that measures it.
 */
export function markdownProjectionPath(slug: string): string {
  return `/${slug}/index.md`;
}

export const GENERATED_DIRECTORY_ALLOWLIST = [
  PROJECT_LAYOUT.generatedDocumentsDirectory,
  PROJECT_LAYOUT.generatedAssetsDirectory,
  PROJECT_LAYOUT.generatedSourceDirectory,
] as const;

export const GENERATED_FILE_ALLOWLIST = [
  PROJECT_LAYOUT.manifestFile,
  PROJECT_LAYOUT.documentIndexFile,
  PROJECT_LAYOUT.syncReportFile,
  PROJECT_LAYOUT.titleReportFile,
] as const;
