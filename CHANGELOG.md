# Changelog

All three packages share a version and are released together.

## 0.39.0

### Added

- **All documents is filtered by section, type, status and owner (ADR-017).**
  Several values of one filter widen the list, several filters narrow it, and
  beside each value stands how many documents it would show. The address keeps
  the choice, so a view can be shared. The type is the label a title starts
  with, and the status and owner are the header's, by the project's
  `contentHealth`; a filter no document has a value for is not shown. The
  search window links to the page.
- **A document that waits for a review or is out of use says so** beside its
  title: on its page, on All documents, in search and in what assistants are
  told. `contentHealth.header.status.retired` lists the statuses of a document
  no longer in use (ADR-061).
- **`contentHealth.header.owners`** lists the spellings of one owner's name,
  which the filters and content health read as that name.
- **Assistants list documents by type, status and owner** with `browse`
  (ADR-044).

### Changed

- **A document's description starts after its header.** It was the header's
  own lines in a document that opens with one. In a store project the
  publisher's first run renders every document again, as on any release.

### Fixed

- **An assistant's search kept to a large folder finds what is in it.** With
  more than 40 documents inside the folder and outside it, the folder's
  documents competed with all the others for a place, and few came back
  (ADR-044).

### Upgrading

- **No new secret and no migration.** A project whose documents are retired by
  a status names it in `retired`, and one whose owners are written in several
  ways lists them in `owners`. In a Git project a description changes when its
  document is next edited, or when a release exports every document again.
- **With `contentHealth.header` or `contentHealth.titles` set, a store project
  is not rolled back past this release as it is.** An older site refuses a map
  that says what documents say of themselves and turns readers away, and an
  older publisher cannot read the manifest and stops publishing. Remove both
  settings and let a publish write a map without them first; Operations gives
  the steps. The deployment itself sends out the publisher just before the
  site: when it stops between the two, choose **Re-run failed jobs** at once.
- **An assistant's search kept to a folder of more than 40 documents asks AI
  Search up to five times**, and each counts as a query in Cloudflare's bill.

## 0.38.2

### Added

- **The check after a deploy asks whether search works.** On a store site it
  fails the run when search does not find a document the site holds, or when
  the database refuses a record of use (ADR-053). It asks once per deploy, at
  the new `/_kb/status/search`, which answers an admin or a machine key and
  names no document.

### Fixed

- **Use by readers of a closed folder is recorded on a store site with folder
  rules.** The database refused the name of such a folder's class, so those
  readers' assistant calls were missing from the weekly report. Sites where
  Drive decides who reads were not affected.

## 0.38.1

### Added

- **A Google Doc the site could not publish names its owner on the content
  health page**, such as one over 10 MB, on a site with access rules. The
  owner's line is read from Google Docs and goes through the secret scan
  first (ADR-061).

## 0.38.0

### Added

- **Content health checks a project's own rules (ADR-061).** The new optional
  setting `contentHealth` in `site.config.json` states the header lines a
  document opens with, the statuses that keep it off the site or ask for a
  review, how a title starts, whether a bank account number may stand on a
  page, and the folder drafts wait in. A rule a project does not state is not
  checked. See
  [Rules for documents](docs/CONFIGURATION.md#rules-for-documents).
- **The header links admins to content health.** On a phone the link is in
  the account's menu.
- **Tasks filter by owner**, as the document's header names them, and the page
  counts the Google Docs that name none.
- The page lists the files that wait in the drafts folder, the oldest first.

### Changed

- **Copies are one task under Fix now.** Documents with the same text, or
  files of one format with one name, are one entry that names them all. Names
  are compared across the whole site, not within a folder.
- A name that starts with "Copy of" moves from Tidy up to Fix next.

### Removed

- The proposed convention of one Title line, with its four checks, and "Where
  the work is".
- Who last edited a file: Drive is no longer asked for it, and the reports,
  the job summary and the page no longer name anyone from it. The filter's
  address changes from `?editor=` to `?owner=`.

### Upgrading

- **No new secret and no migration.** Add `contentHealth` when the project has
  rules to check. A Git project's first sync rewrites its two reports.
- **`pnpm audit` reports three new high advisories** in packages a project
  installs through the platform and Astro, and the project gate stops a
  deploy until each is settled in the project's `pnpm-workspace.yaml`.
  `es-toolkit` (GHSA-mc5p-3gj7-h877) needs an override that takes any
  version before 1.53.1 to 1.53.2. `domutils` (GHSA-42h4-gpjh-8xhf,
  GHSA-67qx-9g9r-35qr) has no fix that Cheerio 1.2.0 and svgo 4.1.0 can take:
  until they do, name both under `auditConfig.ignoreGhsas`. The first costs
  time on a document with tens of thousands of tables, and nothing calls the
  function of the second.

## 0.37.1

### Fixed

- **Search finds every document again where Drive decides who reads
  (ADR-059).** AI Search does not reindex an object whose metadata alone
  changed, so a project that moved from folder rules to Drive access kept
  its old classes in the index. The site's search and the MCP server then
  dropped those documents for every reader; no document was shown to
  someone who may not open it. A search there now asks for the reader's
  documents by short ID and judges each passage by its document.
- **Assistants' calls are recorded again where Drive decides who reads.** A
  record named no access class there, which the database refuses. It now
  names `drive`, which says nothing of the reader's documents.
- A store project's site search records the page opened from it.
- `ctcdocs-eval-search` measures a project with access from Drive as a
  reader Drive opens every document to; it found no document before.

### Upgrading

- **No reindexing and no migration.** Search is complete as soon as the site
  Worker is deployed.
- **`pnpm audit` reports two new high advisories** in packages a project
  installs through the platform and Astro, and the project gate stops a
  deploy until they are patched. `parse5` (GHSA-wp8c-jm64-5g84) needs an
  override in the project's `pnpm-workspace.yaml`, since Cheerio still asks
  for 7.x:

  ```yaml
  overrides:
    'parse5@>=7.0.0 <8.1.1': 8.1.1
  ```

  `http-cache-semantics` (GHSA-f27v-pv5m-c5g6) needs 4.3.0 in the lockfile,
  which Astro's range takes. An exception for GHSA-ch52-4w7c-c8xp can go:
  that advisory was withdrawn.

## 0.37.0

### Added

- **Company facts kept in one Google Sheet (ADR-060).** A store project may
  name a sheet as `"facts": { "sheet": "<Drive file ID>" }`: each visible
  tab is a section whose header names `Key` and `Value`, and optionally
  `Type` (`text`, `url`, `email`, `iban`) and `Description`. A document
  names a fact as a link to `#fact:<key>` or as `{fact:<key>}`. The page
  shows the value, an address or an email address as a link, and the
  Markdown version writes `[<value>](#fact:<key>)`. A Google Doc's
  description shows it too. Only a document that may show a link to the
  sheet's address takes its values; with access from Drive, every
  document does. A reference is a quote: the sheet holds only values every
  reader of a document that names them may see. A changed fact renders
  again only the documents that name it, without exporting them.
  - A broken header, or a sheet the site cuts short, keeps every fact as it
    was; a failed row keeps that key's last good value.
  - Content health notes each of these on the sheet, and each reference
    that shows no value on its document, by key and never by value.
  - The MCP server offers a `facts` tool to a person who may read the
    sheet: each fact's value and the documents naming it that person may
    read.

  See [Company facts](docs/CONFIGURATION.md#company-facts).

### Upgrading

- **Every document renders again once**, as on any release, which records
  the facts each one names.
- **A rollback of the publisher past this release stops publishing** once
  a document that names a fact has been published by this one: an older
  publisher cannot read the manifest. The site stays up; publishing
  resumes when this version is back.
- **With `facts.sheet` set, do not roll the site Worker back past this
  release:** an older site refuses a map that names facts, and admits no
  one once its five minutes of grace pass. Remove `facts.sheet` and let a
  publish write a map without them first
  ([Operations](docs/OPERATIONS.md#rollback)).

## 0.36.4

### Fixed

- **A project whose repository is outside the platform's organization can
  deploy from GitHub.** GitHub passes nothing across owners with
  `secrets: inherit`, environment secrets included, so its deployment
  stopped at the first access check without a machine key. The deploy,
  rollback and sync workflows now declare every secret they read, all
  optional, so such a project keeps them as repository secrets and passes
  each by name ([Deployment](docs/DEPLOYMENT.md#environments-are-a-projects-choice)).
  Callers that inherit are unchanged.

## 0.36.3

### Fixed

- **A project whose install holds two versions of
  `mdast-util-gfm-autolink-literal` converts its documents again.** The core
  pinned 2.0.1 and found `remark-gfm`'s autolink transform by comparing it
  with its own copy; where `mdast-util-gfm` resolved a later 2.x, nothing
  matched and every document failed with "Expected one GFM autolink transform
  to replace, found 0". The transform is now found by the extension that
  handles the `literalAutolink` token, and the core no longer depends on that
  package. A project that added an override for it can drop it.

## 0.36.2

### Changed

- **An assistant in use stays connected (ADR-041).** A grant lasted 30
  days from the sign-in, so an assistant was cut off every month however
  often it read; it now lasts 30 days from its last refresh. Grants issued
  before keep their date until their next refresh moves it.

## 0.36.1

### Fixed

- **The access smoke test no longer fails every deployment where Drive
  decides (ADR-059).** After deploy it refused the home page for the text
  `/<document>/index.md` that shows the pattern of Markdown addresses; it
  now refuses only a link whose address ends in `index.md`.

## 0.36.0

### Added

- **Drive can decide who reads (ADR-059).** A store project may set
  `"access": { "source": "drive" }` instead of folder rules: each person
  reads what Drive lets them open, asked as them with their own
  `drive.metadata.readonly` grant, and no one, administrators included,
  reads what Drive does not open to them. Each document is a class of its
  own. The Worker keeps each reader's refresh token and Drive set encrypted
  in KV, serves the set and refreshes it in the background about every half
  hour, uses it for a day while Drive cannot be reached, and asks again at
  sign-in, on a page that needs a document not yet checked, and from the
  recheck button on the not-found page. An assistant through the MCP server
  reads as its person. The publisher's directory refresh deletes the tokens
  and sets of people who left. Setting it up: the sign-in project enables
  the Drive API and the scope, and the Admin console trusts the client
  ([Google Workspace setup](docs/GOOGLE_WORKSPACE_SETUP.md#when-drive-decides-who-reads)).

- **`ctcdocs-eval-search` measures a store project (ADR-053, ADR-058).** It
  reads the documents of the map the publisher last wrote to the content
  bucket, or a bucket's `md/` objects before any publish, and its token then
  needs Workers R2 Storage Read. `--runs` repeats every search and compares
  each variant with the built settings question by question; `--variants`
  picks the variants to run; four new variants change how AI Search
  retrieves (`keyword-only`, `vector-only`, `fusion-max`,
  `keyword-only-no-reranking`), and `reranking-on` measures a project that
  turned reranking off; a variant that would repeat the built settings is
  left out. A question may name the `section` that
  answers it, and a run reports whether the first five chunks show it;
  `--propose-sections` suggests one from the question's answer words. A
  store project's run adds an offline BM25 ranking of sections as a
  reference.

### Removed

- **Exports nothing used.** `categorizeGoogleApiStatus` and
  `isRetryableGoogleApiStatus` from `@ctcstack/ctcdocs-sync`: call
  `categorizeGoogleApiFailure(status, [])` and
  `isRetryableGoogleApiFailure(status, [])`. `readOnlyStoreBucket`,
  `StoreReadOnlyError` and `repairMd` from `@ctcstack/ctcdocs-sync/store`: a
  publish writes stale `md/` objects again and deletes extra ones itself.
- **A sync manifest older than schema v3 is refused** instead of migrated.
  Schema v3 has been written since 0.1.0.

## 0.35.0

### Changed

- **A store project runs on two Workers (ADR-053, ADR-040).** The
  publisher's cron, which runs the probe, now also refreshes the directory
  snapshot and deletes the database's expired records, so a store project
  deploys no directory Worker and its site Worker has no schedule. One
  service account, given the directory's read-only admin role beside its
  Drive access, reads both with the publisher's `PUBLISHER_DRIVE_KEY`; a
  project that keeps the directory reader apart sets its key as the
  publisher's `DIRECTORY_KEY`. Validation requires the publisher's cron,
  the site's `KB_STATE` namespace and database and the access map alias,
  refuses a cron in a store project's `wrangler.jsonc`, and refuses a
  `wrangler.directory.jsonc` that covers an environment in the store.
  `project-deploy.yml` deploys the directory Worker only for an
  environment in Git. Every environment in the store now runs its probe.
- **The MCP server's OAuth records live in `KB_STATE` (ADR-041).** The
  library keeps its clients, grants and tokens under prefixes of its own in
  the state namespace, so no project binds `OAUTH_KV`, and validation
  refuses it. With MCP on, two environments may not share a `KB_STATE`
  namespace.

- **Setting up a site starts in the store (ADR-053).** `docs/NEW_PROJECT.md`
  now sets up a private store project from nothing: one table of names drawn
  from the Worker name, a values sheet that says where each ID and key goes,
  the Google identities, the Cloudflare resources, the three Wrangler files,
  the first deploy in order, the GitHub environments and workflows, and what
  to do when a step fails. The Git guide moved to `docs/NEW_PROJECT_GIT.md`.

### Upgrade note

Every project with MCP on: remove the `OAUTH_KV` binding from each
environment in `wrangler.jsonc`. Assistants then connect again, unless the
old namespace's `client:`, `grant:` and `token:` records are copied into
`KB_STATE` first, keeping each record's expiry. Delete the old namespace
afterwards. `PLATFORM_WORKERS.oauthBinding` is gone from
`@ctcstack/ctcdocs-core`.

A project in the store, in `wrangler.publisher.jsonc`: add the alias
`"ctcdocs-access-map": "./.ctcdocs/access-map.json"`, and in each
environment the cron `*/5 * * * *`, the site environment's `KB_STATE`
namespace and, when the site binds one, its `KB_STATE_DB` database, as
`fixtures/project` does. Remove `triggers` from `wrangler.jsonc`. Then
either assign the directory reader's admin role to the service account of
`PUBLISHER_DRIVE_KEY` in the Google Admin console, or set the old directory
key as the publisher's `DIRECTORY_KEY`. Right after the first deploy,
delete the directory Worker: until then it goes on writing the snapshot
with the previous access map beside the publisher. Then delete
`wrangler.directory.jsonc` and, once nothing reads it, the old directory
service account's key. A Git project moving an
environment removes that environment from `wrangler.directory.jsonc`.

## 0.34.4

### Fixed

- **The access smoke check needs no corpus for a store environment
  (ADR-053).** It read the Markdown address to check from the repository's
  `data/docs-index.json`, which a store project does not keep, so removing
  the Git corpus failed every deployment. For an environment in the store it
  now takes the first document the site's own `/llms.txt` lists to the
  smoke check's reader.

## 0.34.3

### Fixed

- **`project-ci.yml` checks a store project (ADR-053).** It ran the
  Pagefind and browser checks on every build, and a store project's build
  holds no documents and no Pagefind index, so its gate always failed. A
  store project is now built, asked of the gate and dry-run deployed
  without a corpus, and the search and browser checks are left to the
  platform's store suite.

## 0.34.2

### Fixed

- **The post-deploy smoke check passes for an environment in the store
  (ADR-053).** It required Pagefind, which a store environment does not
  build, Markdown cached privately where the store's Worker serves it with
  `no-store`, and the Git page's front matter, which a store's Markdown does
  not have. It now checks a store environment for its title instead, and
  accepts `no-store` as stricter than `private`.
- **`ctcdocs-compare-store` knows an image in a complex table by its bytes
  (ADR-053).** It mapped each pipeline's image URLs only in Markdown images,
  so a document whose raw HTML table held an `img` was reported as a content
  difference on every run. It now maps an `img` element's source in raw
  HTML the same way.

## 0.34.1

### Fixed

- **A full publish no longer runs out of the publisher's CPU time and
  memory (ADR-053).** Every step of a Workflow runs in one isolate, and the
  publisher started all of a run's document steps at once: a first publish
  of a few hundred documents exceeded the Worker's CPU time and then its
  128 MB. It now runs two at a time. `fixtures/project`'s
  `wrangler.publisher.jsonc` also raises the publisher's CPU time to five
  minutes with a top-level `limits`, which every environment inherits.

- **A link to the site's root no longer stops a store project's publish
  (ADR-053).** The publisher recorded it among a document's links to
  addresses as an empty address, which the manifest refuses, so a document
  linking to the home page stopped the run's write. The root is never an
  item's address, and is no longer recorded.

- **A new publisher version publishes at once after failed runs
  (ADR-057).** After three failed runs in a row the probe waited an hour,
  doubling each time, before trying the same Drive again, and a newly
  deployed version, which may be the fix, waited with it. A requested run,
  for a new version or the daily backstop, now starts as a new change does.

- **An address typed as an autolink keeps its punctuation.** Turndown
  escaped Markdown's punctuation inside text such as
  `<https://example.com/?utm_source=a&b=*c*>`, where escapes do not apply,
  so the published link pointed elsewhere. The converter's version is now
  `hybrid-v5`: 0.33.0 changed its output without one, so a Git project kept
  the earlier output for every document not edited since, and the next sync
  converts the whole corpus again.

### Upgrade note

A project in the store: bump the packages and the workflow pins, and add
`"limits": { "cpu_ms": 300000 }` at the top level of
`wrangler.publisher.jsonc`, as `fixtures/project` does.

## 0.34.0

### Added

- **The deploy workflow deploys an environment in the store (ADR-053).**
  `project-deploy.yml` builds for the environment it deploys, naming it in
  `CTCDOCS_ENVIRONMENT`, so an environment in the store gets a store build;
  deploys that environment's publisher from `wrangler.publisher.jsonc`
  after the database migrations and before the site Worker, which binds it;
  and deploys it without a corpus in the repository. A Git project moving
  to the store calls it for its moving environment as for any other.

- **Validation checks an environment in the store (ADR-053).** Its site
  Worker is configured in `wrangler.jsonc`, where a Git project's moving
  environment names the store's site Worker as its own `main` and the file
  aliases the site configuration; validation requires its configured bucket
  as `CONTENT`, the AI Search instance, its publisher as the `PUBLISHER`
  service and the `SEARCH_LIMIT` rate limit. `wrangler.publisher.jsonc` is
  required and checked: an environment for exactly each one in the store,
  with the site's bucket, instance and database, a Workflow named for the
  environment, the probe's Durable Object and migration, and no key in its
  variables. Two environments may not share an R2 bucket of either kind.
  The fixture project now moves its staging environment to the store, and
  CI dry-runs its deploy.

- **A Git project moves one environment to the store first (ADR-053).** An
  environment other than production may say `"content": "store"` and name
  its bucket while the project stays in Git, so the store runs beside the
  Git site until production moves with `content.mode`. A build for that
  environment, named in `CTCDOCS_ENVIRONMENT`, is a store build;
  `ctcdocs-store-dev` builds for the environment it serves; the publisher,
  the store site Worker and the publisher scan's checks accept a project
  that keeps any environment in the store.

- **A project's move to the store starts from its Git manifest (ADR-053).**
  The repository's `data/sync-manifest.json`, written to the empty content
  bucket as `state/seed.json`, is what the first publish plans from: every
  document keeps its address and short ID, every redirect stays, and a move
  that waits for a rule in Git waits in the store. Every document is
  exported again; one the run cannot publish stops it with `seed-held`, and
  a publish that lost an identity of the seed stops with `seed-mismatch`
  before it writes anything. A seed is read only while the bucket has no
  pointer. The store suite now publishes the fixture from its Git manifest
  and asserts its addresses, short IDs and redirects.
- **`ctcdocs-compare-store` (ADR-053).** During a move, it compares the
  repository's Git manifest and pages with a content bucket's current
  state, read through a remote binding with the operator's Cloudflare
  login: each document's short ID, address, title, format, readers and
  text, with images known by their bytes' hash, then each folder and each
  redirect. Each difference is printed as a code and a Drive ID, and the
  command exits 1 when there is one. `--local` reads a bucket Wrangler
  keeps on the machine; the store suite runs it over the fixture and
  expects none. The library functions are `comparePipelines`, `gitSide`
  and `storeSide` in `@ctcstack/ctcdocs-sync`.

### Upgrade note

A Git project: bump the packages and the workflow pins, and deploy; nothing
else changes. To move an environment to the store first, give it
`"content": "store"` and its `bucket`, add its environment to
`wrangler.jsonc` and `wrangler.publisher.jsonc` as `fixtures/project` does,
and follow "Bootstrap an environment in the store" in DEPLOYMENT.md.

## 0.33.0

### Added

- **A store project's reports (ADR-053).** After every run, whether it
  committed or not, the publisher writes `reports/title-report.json` and
  `reports/sync-report.json` to the content bucket, in the shapes a Git
  sync writes to `data/` and made by the same functions. A document the
  run did not convert keeps the title facts the report before recorded,
  and one whose facts an earlier shape recorded is converted again once.
  The sync report's notes are measured from the bucket: each page's text,
  read and parsed once a run for near duplicates and the archives pages
  hand out, its length as the manifest records it, and each image's size
  from one listing; bucket listings now carry each object's size. A failed
  write is logged and dropped without failing the run.
- **A store project's report pages (ADR-053).** The publisher's report
  step also writes `reports/content-health.html` and
  `reports/access-review.html`: the pages' bodies, drawn by the functions
  a Git project's routes use, from the reports it writes and from the
  manifest, read as the sync manifest's corpus, in the order of the site
  Worker's navigation. They are written after the reports, so a page
  that cannot be drawn is logged and the reports are still written; the
  pages an earlier run wrote are then removed, since the access review
  shows no date.
- **A store project serves its report pages (ADR-053).** A store build
  renders `/_shell/content-health/` and, with access rules,
  `/_shell/access-review/` in place of the two pages, from the same
  routes, classed as the pages are. The site Worker serves
  `/content-health/` and `/access-review/` to the readers those classes
  admit, with the body the publisher drew and the reader's navigation, and
  as unknown to anyone else.
- **The publish record and the probe's age (ADR-053).** After a committed
  publish, the publisher's Workflow records one row per document it
  edited in the `publish_records` table of `KB_STATE_DB` (migration
  `0002_publish_records.sql`): the short ID, when Drive says it was edited
  and when the publish committed; a store's first publish records
  nothing. Rows expire after 90 days with each
  write, and a failed write is logged and dropped without failing the run.
  The publisher answers its probe's age at `/status`, and a store
  project's site Worker, binding it as the `PUBLISHER` service, answers it
  at `/_kb/status/publisher` to an admin or a machine key and inside the
  admins' `/_kb/status`; an unanswering publisher is reported unavailable.
- **A store project's local site (ADR-053).** `ctcdocs-store-dev --env
<environment>` builds a store project once and serves it with its store
  site Worker under Wrangler at `https://localhost:4330/`, reading the
  environment's content bucket, AI Search instance and directory snapshot
  through remote bindings with the developer's own Cloudflare login. The
  reader signs in with Google for real, through a development client read
  from `CTCDOCS_DEV_GOOGLE_CLIENT_ID` and `CTCDOCS_DEV_GOOGLE_CLIENT_SECRET`
  whose redirect URI is the local address; the Worker is bundled with a
  copy of the access map that names only that address, the session secret
  is drawn for each run, no secret is written to a file, and the database
  is not bound.
- **The store suite (ADR-053).** `pnpm fixtures:store-site`, part of
  `pnpm verify`, publishes the fixture corpus from its synthetic Drive into
  a local bucket with the real publisher Worker, serves the fixture's store
  build over it with the store site Worker under Wrangler, and signs in as
  made-up readers through the real gate. Each reader is asked for every
  document's page, Markdown version, permanent link and files; the full
  index, `llms.txt` and search list only what they may read; and each kind
  of page and the search dialog pass the accessibility check. It runs in
  this repository's CI alone and is not in the package.
- **A store project's site search goes through AI Search (ADR-053).** A
  store project's site Worker answers `GET /_kb/search?q=` for a signed-in
  reader with at most ten documents they may open, judged by the store's
  map as MCP judges them, each with its page's path and an excerpt cut
  around the query's first word. It asks with `mcp.search`, which a store
  build writes into the access map as `siteSearch` whether MCP is on or
  not, so a store project binds `KB_SEARCH` either way, and holds each
  reader to `SEARCH_LIMIT`, a Rate Limiting binding, answering 429 past
  it and 503 without its bindings; it takes GET only. The search component
  keeps Starlight's dialog and draws its results in Pagefind's classes,
  with Pagefind's labels for the page's language; it searches on Enter
  and when typing pauses. A store build writes no Pagefind bundle.
- **A store project's MCP server reads its content bucket (ADR-053).** A
  store project's site Worker serves `/mcp` from the map: each document is
  judged by the class its page is, `fetch` reads its `md/` object while
  that holds the map's hash, and a search passage counts only when the
  store class its object carries is one of a document its reader may
  open. The site Worker copies nothing to R2, so a store project binds
  `OAUTH_KV` and `KB_SEARCH`, an AI Search instance over the content
  bucket's `md/**`, and no `KB_DOCUMENTS`. While the map cannot be read,
  `/mcp` answers 503. The store's manifest and map carry each document's
  `characters`, which the publisher measures. A store build lists no
  documents in its access map's `agents`, only the settings.
- **A store project's home page and full index, drawn for each reader
  (ADR-053).** A store project's site Worker draws the home page's count,
  start link, folder cards, recently updated documents, full index or its
  link, and Markdown example, and the full index at `/documents/`, from
  the map for the reader's classes: a folder appears only while it holds a
  document its reader may read, and is counted, dated and described by
  those alone. A store build injects neither page; it renders both over a
  sample corpus into site shells and cuts their lists into templates the
  access map carries.
- **A store project's `llms.txt`, written for each reader (ADR-053).** A
  store project's site Worker writes the site's `llms.txt` and each
  top-level section's from the map's tree, listing only the documents
  its reader may read, each with its description, in the navigation's
  order; a section's index answers as unknown to anyone who reads nothing
  there. A store build writes neither. `inlineMarkdown` moves to
  `@ctcstack/ctcdocs-core`'s root, so the Worker escapes text without a
  Markdown parser.
- **A store project's folder pages, drawn for each reader (ADR-053).** With
  `navigation.sectionIndexPages` on, a store project's folder answers at its
  address and its permanent link with a page that lists the folders and
  documents below it its reader may read, each folder with how many it
  holds for them, as a Git project's folder page does. A folder's page is
  read by whoever may read a document below it, and answers as unknown to
  anyone else; a folder with no published document has none. The trail of
  every page links its folders, and the navigation leads each folder's
  group with its page, unless a document or folder the reader sees there
  carries its name. The build makes a folder's shell and cuts its sample
  rows into templates the access map carries.
- **A store project's navigation, drawn for each reader (ADR-053).** A
  store project's document page shows, after the project's own pages, the
  folders and documents its reader may read, in the order a Git project's
  sidebar has, with its own link marked and its folders open, and links to
  the documents before and after it. The build cuts Starlight's sidebar and
  previous and next links into templates, which the access map carries with
  the project's landing titles; the site Worker fills them and keeps each
  set of classes' tree until the map changes. No title of a document the
  reader may not read appears, and a folder appears only while it holds one
  they may. The navigation's order moves to `@ctcstack/ctcdocs-core/navigation`,
  shared by the sync and the Worker.

- **The publisher's renderer (ADR-053).** A document's stored Markdown
  rendered as the site's build renders it, without Astro: Astro's Markdown
  pipeline step for step, the platform's remark plugins, Starlight's asides,
  directives and heading links, and Expressive Code's frames with no
  stylesheet or script of their own. Its parts are one object of three
  `<template>` elements: the body, its contents and its title and
  description. Raw HTML keeps only what the converter writes, and no
  element keeps an event handler or an unsafe address.
  `pnpm fixtures:render`, part of `pnpm verify`, renders each of the
  fixture's Google Docs and compares it with the built page.

- **A store project's PDF, spreadsheet and recording pages (ADR-053).**
  The build of a store project makes a shell for each frame a page has:
  a spreadsheet's, a PDF's the site serves and one too large to serve, a
  video's, an audio file's and a Google Vids video's, beside the Google
  Doc's. The site Worker places each document in the shell of its format,
  with its PDF, its player and its link to Drive filled from the map, which
  gains each document's Drive file, its source link and the facts its frame
  shows. A recording's card now reads its link and its note apart when its
  text is copied, and the leak check allows the frames' own sentences.

- **A store project's document pages (ADR-053).** The build of a store
  project makes one page shell, `/_shell/`, with slots for a document's
  head lines, folder trail, title, body, contents and facts; the site
  Worker fills it from the parts the publish rendered and the map, for a
  reader the document's class admits, and keeps the parts in the Cache API
  by name. The renderer's head part leaves the page's `<title>` to the
  shell, which frames it with the site's title as the build does.

- **The site Worker reads a store project's bucket (ADR-053).** A store
  project deploys `worker/store/index.ts`, the gate a Git project runs,
  binding its bucket as `CONTENT` and aliasing `ctcdocs-site-configuration`
  to its `site.config.json`. A path the build does not list is looked up
  in the map the publisher committed, whose pointer is checked at most
  every 30 seconds and kept for 5 minutes past a failed check, and decided
  by the deployed `access` section. A reader is served a document's
  Markdown projection while it carries the hash the map names, and the
  files it shows; a permanent link or an old address leads to the
  document. A document the reader may not read answers as an unknown
  address. `@ctcstack/ctcdocs-core` gains
  the web-standard entry `@ctcstack/ctcdocs-core/access-configuration`.

- **The publish writes each document's parts (ADR-053).** The write step
  renders a changed document's parts with its `md/` projection, writes them
  to `html/<short ID>/<hash>.html` and names them in the manifest and the
  map. A link to another document shows its address only when the target's
  rules are among the linking document's and no move of the target waits;
  any other link, and a link to a folder, stays its permanent link, in the
  parts and in `md/`. A document is rendered again when what a link of its
  shows changes, and every document when the platform's release or the code
  frames' stylesheet does. A stored image is served at its key,
  `/files/<file ID>/<hash>.<ext>`. The publisher Worker grows to 1.8 MB
  compressed with the renderer.

- **The secret scan, ported from gitleaks (ADR-053).**
  `@ctcstack/ctcdocs-sync/scan`, web-standard, scans a file as
  `gitleaks dir --ignore-gitleaks-allow` 8.30.1 does, so the publisher can
  scan each document it publishes without a binary: the default rules,
  `[extend] useDefault`, allowlists, entropy, secret groups, required rules,
  the decoder and `.gitleaksignore`, on `re2js`, which keeps RE2's syntax and
  linear time. A finding names its rule, file and line, never the secret, and
  a configuration the port does not follow is refused. CI compares it with
  the gitleaks binary over a generated corpus.
- **The secret scan in the publisher (ADR-053, ADR-056).** Each document's
  publish step scans what it would add, before it writes anything: its text,
  a second time as plain text, its title and description, and its new files,
  under the paths a Git project writes them to, so allowlists and
  `.gitleaksignore` fingerprints mean the same in both modes. A finding in a
  new or changed folder name stops the run, as it does in the sync. A finding holds
  the document back as `secret-found`: the published version stays, a new
  one is left out, and the hold is kept without export until Drive or the
  scan's setup changes. A store-mode project's `wrangler.publisher.jsonc`
  aliases `ctcdocs-gitleaks-configuration` to `./.gitleaks.toml` and
  `ctcdocs-gitleaks-ignore` to `./.gitleaksignore`, which it must keep, empty
  if it ignores nothing; `validate` reports a missing one, and a
  configuration the port refuses, before a deploy.
- **The publisher starts the index (ADR-053).** A publish run that committed
  starts the sync of the AI Search instance bound as `KB_SEARCH`, in a step
  of its own, and its output says `started`, `owed`, `unchanged` or `off`.
  A sync the instance refuses, because one is running or it is cooling
  down, or that does not start within 30 seconds, is owed, as is one after
  a run that failed: in production the probe starts it on each tick after
  the run until the instance takes it. A store-mode project's
  `wrangler.publisher.jsonc` binds the instance it set to index `md/**`
  with the `class`, `title`, `short_id` and `hash` metadata fields; without
  the binding, or in an environment without the probe, the instance's own
  interval keeps the index.
- **The probe in the publisher (ADR-053, ADR-057).** A store-mode
  project's publisher runs the Drive probe on its own five-minute cron, in
  one Durable Object, and starts the publish Workflow when what the sync
  would select changes, at the first tick of a new deployed version, and
  once a day without a change. It keeps the Git probe's quiet period and
  backoff through the same governor, without the pause between runs or the
  Actions budget, terminates a run still going after an hour, and counts it
  as failed. "Sync now" (`POST /publish`) asks the same object, so a request
  and a tick never start two runs; it starts at most one a minute. A Git
  project's probe stays in its directory Worker.
- **The content store, laid out by document (ADR-053).**
  `@ctcstack/ctcdocs-sync/store`, web-standard, is the bucket the publisher
  will write and the site Worker read: each document's own Markdown under
  `text/` and its rendered parts under `html/`, both named by their hash, its
  files under `files/`, its projection for agents under `md/`, and the
  manifest and the map behind one pointer, `state/current.json`. A publish
  writes content first, then `md/`, then the manifest and the map, and moves
  the pointer with one conditional write, so a publish cut short at any write
  opens nothing to anyone, may hide a changed projection until the next run,
  and is completed by it; a retry that finds its own state in place counts
  as committed. Every run can
  check the bucket against the manifest by listing each prefix once, rewrite
  stale `md/` objects, and delete what the pointer no longer names: the
  pointer remembers for at least an hour the states that stopped being current, so an
  isolate still holding one finds its pages. Keys outside a fixed layout are
  refused, and the site Worker will reach the bucket through a wrapper that
  only reads.
- **The published manifest and the access map, with classes named by rules
  (ADR-053).** The store gains the schemas of the manifest a publish keeps,
  which holds no time of the run and whose store index is derived from its
  documents, and of the map the site Worker reads. A class names the access
  rules its readers come from, and a waiting move's groups, never readers of
  its own: `deployedAccess` turns it into groups from the configuration the
  site was deployed with, drops a group that configuration does not name,
  and admits admins only to a document whose class does not name the rules
  on its folder chain. `checkPublishedState`, the publish's check step,
  computes each document's readers again from the manifest alone and refuses
  a map that disagrees with it or with itself. Nothing uses them yet.
- **The publisher plans a publish from the store (ADR-053).**
  `@ctcstack/ctcdocs-sync/publisher` plans over the manifest the publisher
  keeps in the store, and confirms the plan against a second Drive listing,
  holding back an exported document whose name or folders changed meanwhile.
  The sync and the publisher plan with one function, `planRun`, which reads
  nothing itself: the sync gives it the facts it reads from each published
  page, the publisher the same facts from its manifest, so the two cannot
  drift apart while they run side by side. Both run in `workerd`, checked
  against Node. The store manifest also records each document's folder path,
  what its links point at, and the root folder.
- **The publisher converts a document as the sync does (ADR-053).** One
  function, `convertDocument`, turns what Drive exports into a page's body,
  files and facts for the sync and the publisher alike: a Doc from its
  Markdown or HTML export, a PDF, a spreadsheet and a recording, reusing an
  unchanged PDF or spreadsheet's previous page. `storeDocument` lays the
  result out as the store keeps it: the body under `text/`, named by its
  hash, with each image named by its key in the store, and each file under
  `files/`. The store manifest records the facts a page's frontmatter held
  for a PDF, a spreadsheet or a recording. It runs in `workerd`, checked
  against Node for every kind of document.
- **The publisher assembles what a publish writes (ADR-053).**
  `assemblePublish` turns a plan and the documents it converted into the
  manifest, the map and the `md/` objects to write. Readers follow the rules
  the sync records them by, now one function both share, so a move that
  would widen a document's readers waits for a rule in either pipeline. A
  document's `md/` object is projected again only when its text, title,
  class or short ID changed, a document it links to moved, or the projection
  did; any other document's text is not read. `mapOfManifest` derives the
  map, which the check step still compares apart. A document's rendered
  parts are optional in the manifest and the map until the renderer writes
  them, and `publishedMarkdownBody` projects a body without an ownership
  marker when given an empty one. It runs in `workerd`, checked against
  Node.
- **The publisher Worker and its Workflow (ADR-053).** A store-mode project
  deploys `worker/publisher/index.ts`, whose Workflow plans over the bucket
  and Drive, publishes each changed document in a step of its own, all at
  once, confirms the plan against Drive, assembles, checks and writes, then
  removes its working files. A document renamed or moved during a run is
  held back as `changed-during-run` and published by the next one, and the
  documents linking to it are converted again before the run writes. Steps
  keep their inputs and each document's facts in the bucket under
  `runs/<run ID>/` and return only identifiers, counts and codes; a failure
  is recorded and logged as a code. A run also rewrites stale `md/` objects
  and deletes stray ones the bucket check found. It reads Drive with the
  sync's own clients, read-only, under a key only its secret holds. The
  fixture dry-runs its Wrangler configuration, and a test runs a whole
  publish in `workerd` with local R2 and Workflows.
- **`content.mode` and a bucket per environment.** The configuration names
  where a project keeps its content, `git` by default or `store`; in the
  store mode each environment names its own bucket, and in the Git mode
  none may.

### Changed

- **The access review page's body is a pure function** (ADR-053):
  `accessReviewBody` draws it from the review, as `contentHealthBody`
  draws content health, and the route keeps the page's script and styles.
  Its built markup matches the previous build's, element for element, but
  for each icon's class and size variable. Both bodies build their trees
  with `lib/html-tree.ts`.
- **The content health page's body is a pure function** (ADR-053):
  `contentHealthBody` draws it from the two reports, with `hastscript`, so
  a store project's publisher can draw the same page. The Git page is
  unchanged: its built markup matches the previous build's, element for
  element, but for each icon's class and size variable, which the route's
  own rule now reads in place of Starlight's scoped one. `HealthGroup.astro` and `HealthBreakdown.astro` are gone, their
  styles moved into the route; `InsightsReport.astro` keeps only its
  script. The Starlight icons the platform draws are in
  `lib/starlight-icons.ts`, shared with the publisher's renderer.
- **Web-standard parts of `@ctcstack/ctcdocs-core` have entry points of
  their own:** `./project-layout` and `./inline-markdown`, and
  `MEMBERS_CLASS` and `ADMINS_CLASS` are exported from
  `./access-configuration` as well. The site Worker imports them there.
- **`@ctcstack/ctcdocs-sync/publisher` exports `GoogleApiError` and
  `readSourceTitle`,** which a made-up Drive needs to behave as Google does.

- **The MCP server reads documents through a catalog.** `DocumentAccess`
  takes a `catalog` in place of a `store`, built by `gitCatalog` for a Git
  project, and `DocumentIndex.search` takes the reader's classes beside
  every class the catalog indexes, so the filter no longer reads the
  build's classes. A search asks for the classes of the documents its
  reader may open.
- **`PdfFile.astro` and `MediaFile.astro` take what they show from their
  caller.** `PdfFile` takes `title`, `href`, `facts` and `sourceUrl` in
  place of `googleFileId`, `file`, `bytes` and `pages`; `MediaFile` takes
  `playerUrl` and `shape` in place of `googleFileId`, `width` and `height`.
  `lib/format-frames.ts` gives each, so a store project's shell draws the
  same frames (ADR-053).

- **Code is highlighted in a short list of languages.** Shell, CSS, CSV,
  diff, Dockerfile, Go, GraphQL, HTML, HTTP, INI, Java, JavaScript, JSON,
  JSX, Markdown, PHP, PowerShell, Python, Ruby, SQL, TOML, TSX, TypeScript,
  XML and YAML, by every name Shiki gives them; the site's build and the
  publisher show a block in any other language as plain text. A store-mode
  project's `wrangler.publisher.jsonc` aliases, under
  `node_modules/@ctcstack/ctcdocs/worker/publisher/render/`, `shiki/langs`
  to `shiki-languages.ts`, `shiki/themes` to `shiki-themes.ts`, and
  `shiki/engine/oniguruma` and `shiki/wasm` to `shiki-oniguruma.ts`, which
  keeps the other grammars, Shiki's themes and its WebAssembly engine out
  of its bundle.

- **Code blocks are highlighted by Shiki's JavaScript engine,** not its
  WebAssembly one, in the site's build as in the publisher's renderer, so
  the two never tokenize a block differently. The site's Expressive Code
  options now live in one module both read.
- **The converter runs in `workerd` too (ADR-053),** with the same output as
  in Node. ZIP entries and PNG image data are inflated with 64 KiB of room,
  which `workerd`'s `node:zlib` needs because it refused some outputs within a
  limit set at their own size, and the output is measured against the limit
  itself.
  Turndown is given HTML parsed with domino, as it parses it itself in Node,
  so a Worker bundle that picks its browser build, which needs `DOMParser`,
  converts the same, from one tree as in Node. A crop decodes at most
  2048 × 2048 pixels, down from 4096 × 4096, and image data no larger than
  that of an 8-bit RGBA image of that size, so a decode fits a Worker's
  memory; Google's exports stay under 2,000 pixels a side. The decoder is
  given only the chunks that draw the pixels, so an embedded color profile is
  copied as it is and never inflated (ADR-031). A test bundles the
  converter with Wrangler and compares its output and its refusals of hostile
  archives in `workerd` with Node's.
- **A long document converts in time that grows with its length,** with
  the same output byte for byte. The HTML-export converter walks the tree
  itself instead of running selectors over the body, gives Turndown the
  body's blocks in sections, and GFM's literal autolinks are found block by
  block wherever the platform parses Markdown (`linearAutolinkLiterals` in
  `@ctcstack/ctcdocs-core`). An export of 4 MB of HTML converts in about
  5 seconds in Node, down from about 30. Its cheerio tree is collected before
  Turndown parses the HTML, and the parse that restores code fences is
  skipped when no line of the Markdown is a fence, so a long document fits
  a Worker's memory.
- **A `<template>` in an export is removed with its content,** which a
  browser never shows, and the sanitizer checks every node under the body,
  a template's content included. Such an export used to fail conversion.

### Fixed

- **A store publish accepts a colliding name's address.** Two documents
  whose names give the same address get a suffix after two hyphens
  (ADR-022), which the store's manifest and map refused, stopping the
  publish of any project with such a pair.
- **A store project's site Worker loads on Cloudflare.** It imported
  `@ctcstack/ctcdocs-core` whole, and with it `node:fs` and `node:path`,
  which a Worker without `nodejs_compat` cannot load; a dry run only warns
  of it.
- **A table too wide for its frame scrolls from the keyboard.** Its
  scroller takes the focus while the table overflows it, and only then, in
  both modes.
- **A store build leaves out a generated corpus its repository still
  holds,** as one does while a project moves. The docs collection skips
  the generated folder and the generated sidebar and redirects are not
  read, so no built page shadows a document in the bucket.
- **A store project's search field has a name assistive technology
  reads,** not only a placeholder and a title.

- **Text that looks like markup stays text.** A Google Doc converted from
  its HTML export, as one with an image or a table is, published prose such
  as `<script>` or `<img onerror=…>` as live HTML, because Turndown escapes
  Markdown's punctuation but not HTML's. Every `<` and `&` in text is now
  escaped, except an autolink to an address the link policy allows, and
  normalization keeps an escape only where one is needed, so `a < b` stays
  as written. An autolink to a refused address is text too, where it used to
  fail the document.

- **A secret scan exemption of a folder is caught.** gitleaks skips a folder
  an allowlist path matches, with every file in it. The sync's scan before
  the commit and `validate` checked only each file's own path, so a pattern
  such as `^src/content$` exempted generated pages without a word; both now
  check the folders above a file as well.

### Upgrade note

A Git project: bump the packages and the workflow pins, and deploy. Its site
is built and served as before, and with `KB_STATE_DB` bound the next
deployment applies the new migration, `0002_publish_records.sql`, whose
table only a store project writes.

`content.mode: store` is new and opt-in: a project keeps `git` unless it
sets it, and a store project follows
[ADR-053](docs/ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md)
for its bucket, publisher Worker and site Worker.

## 0.32.2

### Fixed

- **An older commit no longer replaces a newer deployment.** A merge and a
  sync start their deployments from different workflows, which ran side by
  side: a merge's deployment of the commit before a sync's content commit
  finished a minute and a half after the sync's own and put back the site
  without the new document. The deployment job now shares one concurrency
  group per Wrangler environment, and its first step drops a commit the branch
  has strictly moved past, since that newer commit is deployed by its own run.
  Such a run passes with a notice naming the newer commit.

Upgrade: bump the packages and the workflow pins. Nothing else changes.

## 0.32.1

### Fixed

- **A search finds a restricted document where its title puts it** (ADR-039).
  The search check and the missing-page suggestions merged a class's search
  bundle with Pagefind's default ranking, while the search interface ranks
  with Starlight's. Pagefind weighs a word by its rarity within one index, so
  a class of one page made every word in it common: a deployment's first
  admins-only document sank below members pages that merely mention its
  title's words, and the sync failed on a ranking no reader sees. Every merged
  search now ranks as the search interface does.

Upgrade: bump the packages and the workflow pins. Nothing else changes.

## 0.32.0

### Changed

- **The Drive probe pauses thirty minutes between runs and waits five
  minutes of quiet** (ADR-057, revised). On its first busy day it started
  eight runs in four hours, mostly the same few documents republished at each
  pause an editor took, at about ten Actions minutes each. A run now starts at
  least thirty minutes after the last one that succeeded, whether or not it
  changed the site, and only once Drive has been still for five minutes
  instead of three; a single edit still goes out at the next still tick. A run
  that failed or was cancelled is followed by no pause. Each tick counts
  time from the minute its cron fired, so ticks are exactly five minutes apart.

## 0.31.0

### Changed

- **The step after the Astro build parses each page once.** It read every
  built page with an HTML parser up to six times: for the access map, the
  leak check's bodies, titles, navigation and blocks, and the inline script
  hashes. It now parses each page once and reads all of these from it. On a
  corpus of about a thousand pages the build takes 15 seconds instead of 27,
  and its output, the access map included, is byte for byte the same.
- **A document held for a secret scan finding is no longer exported again on
  every run.** The manifest records the hold under `held` with the Drive
  version and `scan`, a fingerprint of the scanner and of the project's
  `.gitleaks.toml` and `.gitleaksignore` (ADR-056, revised). Later syncs keep
  it held without exporting or scanning it, and without planning the corpus a
  second time, until Drive, the fingerprint, a full sync or the converter
  changes; an allowlist entry still tries it again on the next run. A run
  whose scanner path is not absolute or cannot be read records no such hold. The sync of 0.30.0
  and earlier cannot read a manifest that records one, so a project that
  moves the platform back to such a version removes the `held` entries with
  the reason `secret-found` first.
- **The sync parses each page's Markdown once per step.** Assembling the
  corpus parsed every body twice, for the archive links and the near
  duplicates, and validating the output twice, for its images and its links.
  Each now parses a body once and hands the tree to both. On a corpus of
  about three hundred documents, assembling takes 3.4 seconds instead of 4.4
  and validating 1.6 instead of 2.6, with the same output byte for byte.

## 0.30.0

### Changed

- **`ctcdocs-sync validate` checks `wrangler.directory.jsonc` strictly at
  every level.** A key that does not belong to the directory Worker's
  configuration, such as `vars` at the top level, now fails validation, so a
  key written there cannot be committed. Wrangler's operational settings
  stay allowed at the top level (`$schema`, `account_id`,
  `compatibility_date`, `compatibility_flags`, `keep_vars`, `limits`,
  `logpush`, `observability`, `placement`, `tail_consumers`,
  `upload_source_maps`), and so do Durable Object migrations of every kind.

### Added

- **A Drive probe starts the sync when Drive changes.** The directory Worker
  can run it on a cron of its own, in production, configured in
  `wrangler.directory.jsonc`. Every five minutes it lists the Shared Drive
  with a metadata-only token and the sync's own inventory rules. When what
  the sync would select has changed and Drive is still at the next tick, or
  a change has waited twenty minutes, it dispatches the sync workflow through
  a GitHub App limited to Actions on one repository. A Durable Object
  keeps one run at a time and a monthly budget of Actions minutes, and waits
  ever longer, up to a day, before retrying an input that keeps failing; the
  schedule stays as the backstop. It is deployed with the directory Worker,
  and `ctcdocs-sync validate` checks that it comes whole or not at all
  (ADR-057). An edit reaches the site in about 15 to 20 minutes.
  [Cloudflare setup](docs/CLOUDFLARE_SETUP.md#the-drive-probe) says how to
  create its key and App. Every sync run warns, naming the variable, when the
  probe's Drive scope differs from its own.

### Upgrade note

Bump the packages and the workflow pins. The probe is optional: a project
that does not configure it keeps the schedule only. Validation now fails a
key in `wrangler.directory.jsonc` that the directory Worker does not use, so
move or remove any such key before upgrading. To turn the probe on, follow
[Cloudflare setup](docs/CLOUDFLARE_SETUP.md#the-drive-probe).

## 0.29.0

### Added

- **Secret-scan rules for credentials typed into documents.**
  `docs/examples/gitleaks-content-rules.toml` holds tested gitleaks rules for
  the shapes people write in prose: labelled keys, tokens, passwords and PINs,
  basic auth given to curl, passwords in connection strings, credential-named
  URL parameters, secret share links, Zapier and Make webhooks, Turnstile keys
  and truncated hex keys. Every project should add them to its
  `.gitleaks.toml`; [Secret scanning](docs/SECRET_SCANNING.md) says how. Once they are in, the
  CI history scan reports values earlier syncs committed: rotate those first,
  then record their fingerprints.

### Changed

- **A secret scan finding holds back its document, not the sync.** The sync
  scans each document it exports before writing anything, with the scanner
  and configuration the scan before the commit uses. A document whose new
  text has a finding keeps its published version, or stays off the site if
  it is new, and the rest of the corpus is published. The sync report, the
  job summary and content health list it under the new reason `secret-found`,
  with the rule and line, never the value. It is tried again on every run.
  A finding in a file no document owns, a targeted run, or a run without the
  scanner still stops the sync before the commit (ADR-056). The sync workflow
  now passes `CTCDOCS_GITLEAKS_BINARY` to the sync step; a project that calls
  its own workflow should do the same.
- **The browser suite installs Chromium's headless shell, without apt.** The
  project CI, deploy and release workflows download only the headless shell
  Playwright launches for a headless suite, and install system packages only
  when the dynamic linker reports a missing library. The step took from 25 s
  to several minutes, nearly all of it apt; it now takes seconds. A project
  test that needs the full browser fails in those workflows
  ([New project](docs/NEW_PROJECT.md)).
- **Scanner downloads are retried.** The sync, project CI and platform CI
  workflows retry the gitleaks, actionlint and zizmor downloads three times on
  a transient network error instead of failing the run.
- **The secret scan reads Markdown as plain text too.** `scan:generated-diff`
  scans each generated Markdown file a second time as plain text, with the same
  paths and line numbers, so a value hidden from gitleaks by emphasis, escapes,
  autolinks, table cells or URL query strings is found before commit. A
  finding only the plain text shows is logged with `view=plain-text`
  (ADR-055). Links copied from Drive, Dropbox, OneDrive, Zoom or an old Google
  Sheets address keep their access parameter out of the plain text, so they
  hold nothing back. The view also writes the parameters after a `#` and a
  password inside a URL, such as a database connection string, which
  gitleaks' default rules missed in any form. Projects should still expect
  the first syncs after the upgrade to hold back documents for values the
  Markdown used to hide, in documents edited since.

## 0.28.0

### Added

- **A switcher between the organization's sites.** A project that lists its
  other internal sites under the new `switcher` key gets a framed button
  beside its name in the header. It opens a menu with this site, marked as
  current, and each other site with its mark and one line on what it is for.
  The other sites open in a new tab, as every link off the site does. Until
  a reader first opens it, a small dot says it is new. See
  docs/CONFIGURATION.md.
- **An account menu.** On a private deployment the header ends with a round
  button showing the reader's initials. It opens a menu with the address they
  signed in with and Sign out. The Worker answers that address from the
  reader's own session at `/_kb/reader`, to a signed-in person only.
- **A link to report a problem.** A project that sets `feedback.url`, such as
  a form's pre-filled link, gets "Report a problem or suggest an
  improvement" at the foot of every page and "Report a problem" in the
  account menu. Both open in a new tab. Every `{page}` in the address becomes
  the address of the page the reader is on, so the form arrives filled in.

### Changed

- **The theme is a button.** Starlight's Dark/Light/Auto select is replaced by
  a sun-or-moon button that switches between the two themes. A reader who
  never presses it still follows their system's setting.
- **The header keeps its controls on a phone.** The theme and account buttons
  stay in the header at every width, so the sidebar's menu no longer repeats
  them at its foot. Sign out moved from the header's row into the account
  menu.

### Upgrade note

Bump the packages and the workflow pins. To offer the switcher, add
`switcher` to `site.config.json` and put each site's mark in `public/`. To
offer the feedback link, add `feedback.url`. Nothing else changes for a
project.

## 0.27.2

### Fixed

- **The interface tests audit the platform's controls, not a project's
  writing.** The tests for the sidebar toggle, the filter, image zoom and
  Back to top open a page chosen by its content, such as the document with
  the most headings. They now run the accessibility audit on the control
  they test, so a heading level a document's author skipped no longer fails
  a project's `pnpm verify`.

### Added

- **`pnpm release:check`.** Before a tag, the platform proves the candidate on
  real deployments: it packs the packages, clones each deployment named,
  installs the tarballs there and runs that deployment's `pnpm verify`.
  Nothing is published. See CONTRIBUTING.md.

### Upgrade note

Bump the packages and the workflow pins. Nothing else changes for a
project.

## 0.27.1

### Fixed

- **Empty headings are left out.** A Google Doc keeps a line styled as a
  heading after its text is deleted, and the page drew it as an empty
  heading with an empty entry in the contents list, which screen readers
  announce and axe reports. Such a heading is now dropped when the page is
  built; the generated Markdown keeps the document as exported.

### Upgrade note

Bump the packages and the workflow pins. Nothing else changes for a
project.

## 0.27.0

### Changed

- **Sidebar folders start closed.** Every folder of the generated sidebar is
  collapsed by default; Starlight still opens the folders that hold the
  current page and remembers what a reader opened during the session. There
  is no setting to keep them open.

### Added

- **Hide the sidebar.** On a wide screen a button before the mark in the
  header hides and shows the sidebar, and the content recentres in the room
  it leaves. The choice is kept in the reader's browser and applied before
  the page paints. Phones keep Starlight's menu unchanged.
- **Filter the sidebar.** A field above the tree keeps the documents whose
  title, or whose folders' names, hold every word typed, and opens the
  folders that hold them. `/` reaches it from anywhere on the page, Enter
  opens the first match, and Escape clears it and puts the folders back as
  they were.
- **Reading aids for long pages.** The sidebar opens scrolled to the current
  page when it would be out of view, and again when it is shown; the
  contents list follows the heading being read; a screenshot drawn smaller
  than its file opens full size on click, and closes on Escape or a click; a
  page more than two screens long offers a Back to top button once the
  reader has scrolled down.

### Upgrade note

Bump the packages and the workflow pins. Nothing else changes for a
project.

## 0.26.0

### Changed

- **pnpm 12.** The platform is built with pnpm 12.14.0, and the reusable
  workflows install it unless a project passes `pnpm_version`. The packages
  ask nothing new of a project's pnpm.

### Upgrade note

Pin the project to the same pnpm when bumping the workflow pins: set
`packageManager` to `pnpm@12.14.0` and `engines.pnpm` to
`>=12.14.0 <13`, then run `pnpm install`. `pnpm/action-setup` fails when
its version and `packageManager` disagree, so a project that stays on
pnpm 11 passes `pnpm_version: 11.9.0` to every workflow it calls instead.

## 0.25.0

### Changed

- **Folder cards follow the sidebar.** The home page shows the folders in
  the order the sidebar does, the numbered order set in Drive, instead of
  the folder edited last first. The documents inside a card stay most
  recent first.
- **Formats may share a name.** "Files in one folder share a name" notes
  two files of one format only: a Google Doc beside its PDF or its
  recording is no longer a copy to remove (ADR-054).
- **An archive a document links to is not work.** It gets the reason
  `archive-linked`, "Archives a document links to": the sync report and the
  job summary list it, and the content health page leaves it out. Links by
  a Drive download address count. A document whose only links off the site
  lead to such archives gets no "A link leads to a Google file that is not
  on this site" note (ADR-054).
- **Where the other copy is.** A near duplicate names the folders of the
  document it shares its text with, and a shortcut where its original is.
- `@ctcstack/ctcdocs-core` exports `ROOT_FOLDER_LABEL` and
  `folderTrailText`, which the sync and the site use to write where an item
  lives.

## 0.24.0

### Changed

- **A sync exports only what a change reaches.** Adding, removing or moving
  a document no longer exports the whole corpus again, nor does renaming a
  folder. A document is exported again when its own file changed, when a
  folder above it was renamed or moved, or when an item it links to
  started or stopped being published; a full sync and a converter upgrade
  still export everything. A narrow run produces the same bytes a full
  run would, which a property test checks over random corpora and changes
  (ADR-053).
- **A sync runs the content gate, not the project's full gate.** When
  anything changed, it validates the output, builds once, and runs the
  denial suite and the search check; with nothing changed it checks
  nothing. Formatting, lint, types, unit tests and the browser suite are
  code checks and no longer run on every sync, nor does the denial suite
  run twice (ADR-053).
- **Callers: drafts wait, merges are verified once.** The `NEW_PROJECT.md`
  templates run `ci.yml` on pull requests that are not drafts and weekly,
  and verify a merge in `deploy.yml` before deploying it, instead of
  verifying it in both. The platform's own CI skips drafts too.
- **Eight exports at a time.** `SYNC_CONCURRENCY` defaults to 8 instead of
  4: most of a full export is waiting on Google, so this about halves it.

### Upgrade note

Replace `.github/workflows/ci.yml` and `deploy.yml` with the templates in
`docs/NEW_PROJECT.md`. Until then, a merge is still verified twice.

## 0.23.2

### Added

- **Phase timings.** `ctcdocs-sync sync` prints how long the inventory,
  planning, export, assembly, validation and write took, and how many
  times it planned the corpus. They go to the log only; nothing generated
  carries them.

### Changed

- **A held document is not exported again until it changes.** A document
  the sync could not export for a reason of its own (too large, download
  restricted, content refused) is recorded in the manifest under `held`,
  with the Drive version it failed at. Later syncs keep it held without
  exporting it again until Drive reports a newer version; a full sync, or
  a converter upgrade, tries it again. Before, every sync exported it again
  and planned the corpus twice (ADR-053).

### Security

- **Dependencies past new advisories.** `zod` 4.6.6 in the sync and site
  packages; the lockfile takes patched `undici`, `vite`, `dompurify`,
  `fast-uri` and `postcss-selector-parser`, and the override for
  Miniflare's pinned `undici` moves to 7.30.1. `vitest` is 4.1.12.
  `katex` stays at 0.16 with one low advisory: its fix is a new minor line.

### Upgrade note

The first sync after the upgrade records any held document in
`data/sync-manifest.json`, so it changes that file once.

## 0.23.1

### Added

- **Connectors show the site's mark.** The MCP server names the brand icons
  in its implementation info, and a private deployment serves them before
  sign-in, so Claude, ChatGPT and other clients show the mark beside the
  connector. The build renders the favicon as `/icon-192.png` and
  `/favicon.ico` unless `public/` holds its own; those, the favicon and its
  dark variant are the only paths an anonymous request is answered with
  (ADR-052).

### Upgrade note

Bump the packages and the workflow pins, and deploy. A connector added
before the upgrade may keep showing no icon until it is added again, since
assistants cache what they fetched.

## 0.23.0

### Added

- **Assistants search in the documents' language.** A project that sets
  `mcp.language`, such as `en`, has the MCP server's instructions, the
  `search` description and its query field tell an assistant that the
  documents are written in it and that a query in it finds more.
- **Content health names near-duplicate documents.** A document whose text is
  at least 80% the same as another's, or stands 95% inside a longer one, is
  noted under Fix next with the other named (ADR-049).
- **What people and assistants could not find.** With `insights.enabled`,
  the Worker records each MCP call and each settled search on the site in a
  D1 database of its own, by the access classes the reader may read and
  never the reader, and every Monday, in UTC, reports the week before: what was not
  found, grouped by its words, what is asked most, what is found and not
  opened, and how the server is used. Admins read it on the content health
  page, under What people could not find; `ctcdocs-insights` prints it for
  maintainers and writes the week's misses as candidate evaluation
  questions. Records are kept `insights.retentionDays`, 90 unless set
  (ADR-050, ADR-051).
- **The deploy workflow migrates the state database.** With insights on,
  `project-deploy.yml` applies the platform's migrations to the
  environment's database before it deploys the Worker.
- **Content health asks for the review of stale documents.** A document not
  edited in Drive for `sync.staleAfterMonths`, 12 by default, is noted under
  Improve with the day of its last edit; `sync.staleFolders` gives a folder
  its own line, 0 for none (ADR-049).

### Upgrade note

Bump the packages and the workflow pins, set `mcp.language` if the documents
are in one language, and deploy. Nothing in R2 or the search index changes.
The two notes appear after the next sync.

Insights are off unless a project turns them on, and need nothing until
then. To turn them on: add D1 Edit to each environment's deploy token, create
each environment's database and bind it as `KB_STATE_DB` with the platform's
`migrations_dir`, then set `insights.enabled`; it needs `mcp.enabled` and
`access.admins`. The next deployment applies the migrations
([Cloudflare setup](docs/CLOUDFLARE_SETUP.md#the-state-database)). Running
the platform's tests now needs Node 22.13 or newer.

## 0.22.3

### Added

- **Documents by format, for assistants.** The MCP server's `search` and
  `recent` give each document its `format` — `doc`, `pdf`, `sheet`, `video`
  or `audio`, the value `fetch` reports — and `browse` gives it to each
  document that is not a Google Doc. Every folder of a `browse` tree, and the
  answer itself, counts its documents by format in `formats` beside `count`,
  collapsed folders included, so one `browse` without a folder says how many
  documents of each format a reader may open, without reading any. All three
  tools take an optional `format` to keep to one, and the descriptions and
  the server's instructions say so (ADR-044).

### Fixed

- **A `browse` tree that leaves documents out keeps to its budget.** The
  `omitted` count was added after the budget was spent, and could take the
  answer a few dozen characters past `mcp.browseCharacters`.

### Upgrade note

Bump the packages and the workflow pins, and deploy. No sync is needed: the
build already records each document's format.

## 0.22.2

### Fixed

- **A PDF shows on its page again.** 0.22.0 gave the private deployment's
  Content Security Policy a `frame-src` for Google Drive's player, which
  replaced the default for frames rather than adding to it, and browsers
  frame a PDF's `<object>`: every PDF was blocked. `frame-src` now admits the
  site's own files beside Drive, and the Worker's test asserts both.

### Upgrade note

Bump the packages and the workflow pins. No sync is needed.

## 0.22.1

A calmer reading interface, and one statement of the kinds of published page.

### Changed

- **The sidebar.** Folders are named at the size of the documents in them,
  at weight 600 in the muted ink; the folders that hold the current page take
  the strong ink. Rows are taller, with 0.4rem of inline padding, a thin
  chevron and clearer hover and current-page fills. The sidebar is 20.75rem
  wide.
- **Format icons.** A PDF, spreadsheet, video or audio page carries a colored
  tile of its format — the letters PDF, a grid, a play button, sound bars —
  after its title in the sidebar, and before it in the section listing, the
  full index, the recency band and the home page's folder cards, in place of
  a badge or the outline of a page. The file-type colors are the one
  exemption from the reserved accent in `DESIGN.md`.
- **Breadcrumbs** are set at 0.8125rem and weight 500 with chevron
  separators, and the title sits 1rem below them.
- **Headings.** The sync drops bold that covers a whole heading, as editors
  add it in Google Docs, and the page draws bold inside a heading at 700.
- **A spreadsheet's page** records whether it is a Google Sheet, which the
  source link's label reads instead of the address.
- **The header's mark** is the project's `brand.faviconPath`, not a fixed
  `/favicon.svg`, and keeps the file's own shape.

### Added

- **`brand.faviconDarkPath`**, optional: the mark drawn for a dark ground. The
  header shows it under the dark theme the reader chose on the site, whatever
  the system's setting, and a browser with a dark interface shows it in the
  tab.

### Internal

- `@ctcstack/ctcdocs-core/document-format` names the kinds of page, their
  `sourceType`, badges, nouns and MCP formats once. The sync, the site and
  the Worker read them from there, and the PDF, spreadsheet and recording
  facts a page records are one zod schema each.

### Upgrade note

Bump the packages and the workflow pins, then run a sync. `NORMALIZER_VERSION`
and `SHEET_VERSION` moved, so that sync exports every Google Doc and reads
every spreadsheet again once, and the MCP server stores every document again
on its next schedule. Until it runs, headings keep their bold and a Google
Sheet's label is read from its address, as before.

## 0.22.0

Video and audio files get pages
([ADR-047](docs/ADR/047-publish-a-page-for-each-video-and-audio-file.md),
proposed): every video or audio file, and every Google Vids video, in a
published folder gets a page written from its Drive metadata, and an uploaded
one plays on it in Google Drive's own player. Nothing is downloaded, hosted
or transcribed.

### Added

- **Recording pages.** `sourceType: drive-media`, marked `Video` or `Audio` in
  the sidebar, `video` or `audio` in `data/docs-index.json`, `llms.txt` and the
  MCP server's `format`. The title is the Drive name without its extension.
  The page opens with a sentence of facts, its length and frame size when
  Drive reports them, then the description written in Drive, whose first line
  is its summary; its web and mail addresses become links.
- **Drive's player on the page.** An uploaded recording's card frames
  `drive.google.com/file/d/<id>/preview` in the video's own shape, with a link
  to it in Drive below. Drive's sharing decides who may play it. Google Vids
  has no player to frame, so its card has the link alone.
- **Content health** notes a recording with no description in Drive
  (`media-undescribed`). The sync report's `summary.published` gains `media`.
- **The manifest** records `exportMode: video` or `audio`, and for a recording
  a `sourceChecksum` of the metadata its page is written from, so a page is
  written again when its description or length changes.
- The inventory asks Drive for each file's `description` and
  `videoMediaMetadata`.

### Changed

- **The private deployment's Content Security Policy** admits frames from
  `https://drive.google.com`, and from nowhere else.
- **A link to a recording**, by its Drive or Google Vids address, leads to its
  page, as a link to a published PDF does.
- **Video and audio are no longer listed as not on the site.** The
  `media-file` reason is retired; a report that names it still validates until
  the next sync replaces it.

### Upgrade note

Bump the packages and the workflow pins, then run a sync: every recording in
the published folders gets a page on it. No existing page changes. In Safari,
or any browser that blocks third-party cookies, Drive's player cannot use the
reader's Google sign-in and shows an error or a sign-in request; the link
below it always opens the recording in Drive.

## 0.21.4

### Fixed

- **A deployment no longer fails between a platform upgrade and the next
  sync.** The sync report records the version of the Markdown its lengths
  were measured on, `documentLengths.markdownVersion`, and the gate compares
  the content health page's length notes with what the MCP server returns
  only when that version is the one the build writes. After 0.21.0 changed
  the Markdown, every deployment before the first sync failed on notes the
  last sync had measured on the old text.

`PUBLISHED_MARKDOWN_VERSION` in `@ctcstack/ctcdocs-core/published-markdown`
moves whenever the Markdown version of a page changes.

## 0.21.3

### Fixed

Spreadsheet pages read the way a model is laid out:

- **A note beside an input stays with it.** A column of text beside a
  block, on rows the block fills, joins it even across an empty column, and
  a label and value with notes reads `Label: value — note`. It used to be cut
  off into a list of its own after the inputs.
- **A table split by empty rows keeps its header.** A table whose first row
  is data, written with a currency, a percent, a fraction or more than four
  digits, takes the header of the table above it on the same columns, and
  its formulas are named by that header. It used to take its first row of
  data for a header. A header of years is still a header.
- **A sentence on its own line is a paragraph.** A caption is a heading when
  it is at most 80 characters and does not end like a sentence.
- An empty column a block spans is no column of its table.

`sheetVersion` moves to 2, so the next sync reads every spreadsheet again
once, unchanged uploaded files included.

## 0.21.2

### Fixed

- **The browser suite's spreadsheet test reads a real corpus.** It opens the
  spreadsheet with the fewest table rows among those it can filter, rather
  than the first, and audits accessibility with the first fifty rows of each
  table left on the page: on a page of thousands of rows the audit outlasted
  the test's thirty seconds and stopped a sync's build.

## 0.21.1

### Fixed

- **A column of single values is a list again.** Its first line was taken
  for a caption over the rest, line after line, so every value became a
  heading, and a column of a few thousand values, a list of keywords,
  overflowed the stack and stopped the sync. A caption is now a line on its
  own above a table, or above a single note.
- **One spreadsheet no longer stops a sync.** Whatever stops a
  spreadsheet's conversion holds back that spreadsheet (ADR-026), with the
  kind of error as its detail, and the rest of the site is published.
- **An unexpected sync failure names the kind of error**, such as
  `RangeError`, and still never its message.

## 0.21.0

Spreadsheets are published
([ADR-046](docs/ADR/046-publish-spreadsheets-as-tables.md), proposed): a
Google Sheet, an Excel workbook or a CSV file in a published folder gets a
page with each visible sheet as tables, and a sheet with formulas says how it
calculates.

### Added

- **Spreadsheet pages.** `sourceType: drive-sheet`, marked `Sheet` in the
  sidebar, `sheet` in `data/docs-index.json`, `llms.txt` and the MCP server's
  `format`. A Google Sheet is exported as `.xlsx`; an uploaded `.xlsx`,
  `.xlsm`, `.csv` or `.tsv` file is downloaded, and not again while Drive's
  checksum is unchanged. Hidden sheets, rows and columns are left out, and
  the page never names a hidden sheet. A CSV file may be UTF-8, UTF-16 or
  Windows-1251.
- **"How it is calculated"** under a sheet with formulas: each distinct
  formula once, the cells it uses named by their row and column labels or the
  workbook's defined names, then its inputs and results.
- **A spreadsheet's tables hold their header, filter and sort** on its page.
- **Content health** lists a spreadsheet cut short (`sheet-truncated`), one
  with charts or images the page does not show (`sheet-not-shown`), and a long
  one (`sheet-long`). The sync report's `summary.published` gains `sheets`.
- **The manifest** records `exportMode: sheet` and `sheetVersion`.
- **`numfmt`** 3.2.6 is a dependency of the sync package, for Excel's number
  formats.

### Changed

- **The Markdown version writes tables without padding, and splits a table
  longer than about 3,000 characters** into parts that each repeat its header,
  so a passage an assistant reads still says what each column is. Every
  page's Markdown, and so each document's stored copy and its measured length,
  changes once.
- **A link to a Google Sheet** in the corpus leads to its page, and one
  outside it is noted like a link to a Google Doc outside it.
- **`.xls` and `.ods` files** are listed as "Spreadsheets in an older format",
  with the advice to save them as Google Sheets.

### Upgrade note

Bump the packages and the workflow pins, then run a sync. Every spreadsheet
in the published folders gets a page on that sync, and every page's Markdown
version is rewritten once for its tables, so the MCP server stores every
document again on its next schedule.

Spreadsheets are published to everyone their folder's rule names. Before the
first sync, tell editors that a spreadsheet in a published folder is now on
the site, and that hiding a sheet, a row or a column, or moving the file out
of the published folders, keeps it off.

A platform older than this cannot read a manifest that records a spreadsheet.

## 0.20.0

An assistant's search shows the chunks that match whole, never cut, and lists
the other documents it found, fifteen in all; `browse` lists a folder as a
tree within a budget; and every tool gives a document's date, length and
format the same way
([ADR-044](docs/ADR/044-assistants-list-a-folder-and-recent-changes-and-narrow-a-search.md),
still proposed). A project measures its search with the platform's own code.

### Added

- **`search` takes `limit` and `compact`**: fewer documents, or titles,
  links, folders and dates alone.
- **`characters` on every document a tool lists**, the length of the text
  `fetch` returns, so an assistant knows what reading one costs; `fetch`
  gives the whole document's length however much it returned.
- **`fetch` names its `format`**, `doc` or `pdf`, and a PDF's `pages`, which
  the build reads from a new `ctcdocs:pdf-pages` meta on the document's page.
- **`browse` takes `depth`**, to cap the levels of its tree.
- **`mcp.browseCharacters`**, the budget of a `browse` tree, 24,000 unless a
  project sets another, and **`mcp.recent.defaultResults`** and
  **`mcp.recent.results`**, twenty and fifty: the numbers `browse` and
  `recent` used to fix.
- **`ctcdocs-eval-search`** runs a project's own questions,
  `evaluation/search-questions.json`, through the Worker's `searchDocuments`
  against its AI Search instance, under variants that change one setting
  each, and writes each run to `evaluation/results/<date>-<label>/`: rank,
  recall, and whether the passages of the documents a question needs show the
  words its answer holds. It writes no document text.

### Changed

- **`search` no longer cuts a passage.** It takes the chunks that count in
  the index's order, across documents, and shows each whole while the budget
  holds, at most `passagesPerResult` of one document; a chunk that does not
  fit is left out and counted in `morePassages`, and a chunk a shown one of
  its document already holds is shown once. The other documents found are
  listed without `text`. Measured on one deployment's corpus, the answers
  shown rose from 23 to 25 of 32 and the recall of the list from 0.859 to
  0.916.
- **`mcp.search.results` lists 15 documents unless set**, not ten.
  `mcp.search.passageCharacters` takes 1,000 or more, no longer 100 for each
  result, so every configuration 0.19.0 accepted is still accepted.
- **`browse` returns a nested tree**: what is directly in the folder, then its
  folders level by level, those taking the fewest characters first, each
  listed whole or collapsed with its name and count. A document is listed
  with its id, title, day and length, and one `links` pattern replaces a URL
  on each entry. Without a folder it lists the whole knowledge base, as far as
  the budget holds.
- **Dates are `YYYY-MM-DD`** in `search`, `browse` and `fetch`, and to the
  minute in UTC in `recent`, instead of Drive's time to the millisecond.
- **`fetch` puts `metadata` before `text`**, and an unknown id says to find
  one with `search`, `browse` or `recent`.
- **A note for the assistant is a `note` field of the answer**, not a text
  item beside the JSON: Claude Code gives the model only a result's structured
  content, so it never saw the notes `search` and `browse` sent.

### Upgrade note

Bump the packages and the workflow pins. Assistants see the new shapes after
their next tool listing; a script that parsed the old ones, `search` results
always carrying `text` or `browse`'s flat lists, needs updating.

Every passage is now a whole chunk, so the instance's chunk size decides how
many fit the budget: about seven of AI Search's default 1,024 tokens. Measure
an instance of smaller chunks over the same bucket with
`ctcdocs-eval-search --instance <name>` before binding it; on the corpus
measured, 800 tokens ranked best in both of its languages. Keep
`mcp.search.contextChunks` at 0: neighbouring chunks now lengthen every
passage instead of being cut away.

## 0.19.0

Assistants can list a folder and the latest changes, and keep a search to a
folder or a date
([ADR-044](docs/ADR/044-assistants-list-a-folder-and-recent-changes-and-narrow-a-search.md)).
Admins get an access review page that shows who may read each folder
([ADR-045](docs/ADR/045-an-access-review-page-shows-admins-who-may-read-each-folder.md)).
Both records are proposed.

### Added

- **`browse` and `recent`**, two more read-only MCP tools. `browse` lists a
  folder by its path, as results return it: its folders, each with how many
  documents under it the reader may open, and its documents. `recent` lists
  the documents changed last in Drive, newest first. Both read the build's
  catalog, judged per reader as `fetch` is, and name no folder the reader may
  open nothing in.
- **`search` takes `folder` and `changedSince`.** The Worker asks AI Search
  only for the matching documents, or excludes the rest, by short ID, and
  keeps only matching documents in any case. Nothing is reindexed.
- **An access review page for admins**, at `/access-review/`, built for a
  project with access rules. Folders are rows and the groups the rules name
  are columns; it lists what needs attention (folders without a rule,
  documents with fewer readers than their folder, drifted rules), reads the
  site as a set of groups or a machine key, and lays over the rules what holds
  now: each group's size, a group that admits no one, a stale directory. It
  names no person. The admin-only status route also answers how many people
  read each class, and the machine keys, as counts.
- **`home.start`** names the hand-authored page a newcomer reads first; the
  home page links to it by its title.

### Changed

- **Every search's filter stays within AI Search's limits**, which it does
  not document: keyword search takes at most 40 values in one list, and a
  hybrid search with more silently ranks by meaning alone; past 100 the
  search fails; and a filter's JSON is under 2,048 bytes. A reader of more
  than 40 classes lost keyword search on every search; their classes now go
  as `$nin` of the others when those fit.
- **Links that leave the site open in a new tab**, with
  `rel="noopener noreferrer"`; links to any of the site's own hostnames stay.
- The home page no longer links every deployment to `/about-wiki/`: it links
  to `home.start`, or to nothing.
- The sync accepts links to any hand-authored page, not only the home page
  and `/about-wiki/`.
- The search check accepts the full stop Pagefind ends a home page title
  with.
- On the access review page, what a reader cannot open is labelled and set
  in the secondary ink rather than faded.

### Upgrade note

Bump the packages and the workflow pins. A project whose home page linked to
`/about-wiki/` sets `"home": { "start": "about-wiki" }`, or the address of its
own page, to keep the link. Assistants see the new tools after their next
connection or tool listing; nothing else changes for them.

## 0.18.0

Every document converted from Google's HTML export, which is every document
with an image, keeps its bold, italic and struck text, its tables' marks and
links, and loses Google's wrappers in a merged table. The MCP server stores and
returns a document without its front matter, `fetch` names its folders and its
source, and the first measurement of search sets its defaults; see
[ADR-042](docs/ADR/042-an-assistants-search-returns-the-passages-that-match.md),
still proposed.

### Changed

- **Bold, italic and struck text from Google's HTML export.** Google draws
  them with classes of its stylesheet, which the converter removed without
  reading, so every document with an image lost every mark. The rules that
  name one class are read first, and a span that draws a mark becomes
  `**`, `*` or `~~`. A heading's bold is not repeated, marks Google splits
  over several spans are joined, and where Markdown would not read the
  delimiters (punctuation inside the mark and a letter or another mark beyond
  it) the mark is written as its HTML element.
- **Markdown tables keep their cells' marks, links and paragraphs.** A cell
  was its plain text: marks and links were lost, and paragraphs ran together.
  A cell's paragraphs and line breaks are now `<br>`, and a pipe is escaped.
- **Tables with merged cells** keep their cells without Google's paragraph
  and span wrappers, its no-break spaces and its default `colspan="1"
rowspan="1"`.
- The converter version is `hybrid-v4`, so the next sync exports every
  document again, once.
- **The MCP server keeps each document without its front matter.** The copy
  in R2, and so the index, no longer holds the sync's bookkeeping; the
  catalog hashes that text, so a sync that changes only the front matter
  rewrites nothing. The content health page measures the same text.
- **`fetch`** adds `path`, the folders as a list, and `source`, the Google Doc
  or PDF in Drive, to its `metadata`. A document cut at `mcp.fetchCharacters`
  ends with a line saying it continues and where the whole of it is, and is
  never cut inside a character.
- **`search`** cuts a passage with no sentence end between words, not inside
  a word or a tag.
- **`mcp.search.contextChunks` defaults to 0.** With AI Search's default
  1,024-token chunks, neighbouring chunks changed no ranking and only added
  text the Worker cut away.
- `mcp.search.vectorThreshold` is described as it behaves: AI Search ignores
  it while reranking is on.
- ADR-042 records the first measurement of search: 34 questions in English
  and Russian, one setting varied at a time, and 512-token chunks on a second
  instance. ADR-043 measures the text `fetch` returns. The runbook says how
  to see documents an index left in error or running.

### Upgrade note

Bump the packages and the workflow pins. The next sync is a full export
(`hybrid-v4`), and a targeted sync is refused until it has run. After the
deploy that follows, the MCP server rewrites every document in its bucket
once and AI Search reindexes them. A project that set
`mcp.search.contextChunks` to 0 may drop the line.

## 0.17.0

AI assistants can read a private deployment as the person who connected
them, through an MCP server the site's Worker serves; it is off unless a
project turns it on. Search returns the passages that match, and the content
health page names documents too long for an assistant to read whole. See
[ADR-041](docs/ADR/041-agents-read-the-site-through-an-mcp-server-as-their-reader.md),
[ADR-042](docs/ADR/042-an-assistants-search-returns-the-passages-that-match.md)
and
[ADR-043](docs/ADR/043-content-health-names-documents-too-long-to-read-whole.md);
the last two are proposed, and their numbers are starting points, each a
setting.

### Breaking

- The `sync` section of `site.config.json` refuses a setting it does not
  know, as `mcp` does, so a misspelled line fails instead of falling back to
  its default. Remove any stray key from it.

### Added

- **An MCP server**, with `"mcp": { "enabled": true }` in `site.config.json`,
  on a deployment whose every environment is private and has `signIn`.
  - Any assistant connects at `https://<host>/mcp` — claude.ai, ChatGPT,
    Claude Code, Cursor — by CIMD or dynamic registration, through one
    consent page and the site's own Google sign-in. The grant keeps the
    person's Google ID only, and every request needs the `kb:read` scope.
  - `search` and `fetch` read the person's groups from the directory snapshot
    on every request, so an assistant sees exactly what its person may open
    on the site, and a stale snapshot opens only what every member reads. A
    document is judged by the build's own list, never by the bucket.
  - `search` returns up to ten documents, each with up to three passages that
    matched, its folders and when it changed. A passage counts only when the
    reader may read the class it came from. `fetch` returns a document's
    Markdown, cut at `mcp.fetchCharacters`.
  - Every five minutes the Worker publishes the build's Markdown to an R2
    bucket and asks AI Search to index it; a rollback publishes its own build.
  - `mcp.search` and `mcp.fetchCharacters` tune the search per project, each
    optional and checked against the range AI Search accepts.
  - `ctcdocs-sync validate` requires, with the server on, each environment's
    own `OAUTH_KV` namespace, `KB_DOCUMENTS` bucket and `KB_SEARCH` instance,
    the `global_fetch_strictly_public` flag and the five-minute cron. With it
    off, the bindings may stay.
  - The access smoke test checks that `/mcp` asks for a token after a deploy;
    after a rollback, which may restore a version without the server, it does
    not require it.
  - The denial suite publishes the fixture build and asks both tools for
    every document as each reader.
- **Long documents on the content health page.** The sync measures every
  page's Markdown version, the text `fetch` returns, and notes a Google Doc
  over `sync.largeDocumentCharacters` (40,000 characters unless the project
  sets it) under Improve, as worth splitting, and one over
  `mcp.fetchCharacters` (100,000 with the server off) under Fix next, since
  assistants read only its beginning. A long PDF is noted, not told to split.
  The sync report records the lines it measured against, and the denial suite
  requires the documents `fetch` cuts to be the ones the report names.
- `@ctcstack/ctcdocs-core/published-markdown`, the one serializer of a
  page's Markdown version, which the site serves and the sync measures.

### Changed

- The Pagefind check searches for the first document of each format before
  the rest, so a PDF's page is always among its cases.
- The rollback workflow tells the smoke test that it restores an older
  version.

### Upgrade note

Bump the packages and the workflow pins. Check that the `sync` section holds
only `generatedBy`, `commitBotName`, `defaultLocale`, `largeImageMegabytes`
and `largeDocumentCharacters`. The next sync writes the length notes.

To turn the MCP server on, follow
[Step 16](docs/NEW_PROJECT.md#step-16-let-ai-assistants-read-the-site-optional)
and [Cloudflare setup](docs/CLOUDFLARE_SETUP.md#the-mcp-server): per
environment, an OAuth namespace, a documents bucket and an AI Search instance,
and the account's AI Search token once.

## 0.16.2

### Fixed

- **Sign out** took about 25 seconds in Chrome: the `Clear-Site-Data: "cache"`
  header it sent makes Chrome clear the whole cache before it moves on. The
  header is gone; instead a page is served `private, no-cache`, so it is
  checked with the Worker every time it is shown and none read before signing
  out is shown from the cache afterwards. Markdown, images and search data keep
  their minute.
- The Content Security Policy blocked a font the build inlines as `data:`,
  and a PDF's page, which shows the file in an `<object>`. It now allows
  `font-src 'self' data:` and `object-src 'self'`.

## 0.16.1

### Fixed

- A signed-in reader who asks for a missing address gets the 404 page again,
  not a plain "Not found". The Worker asked the asset store for `/404.html`,
  which `auto-trailing-slash` answers with a redirect the Worker does not
  follow; it now asks for `/404`, and fetches any `.html` file by the address
  the store serves it at. The denial suite's asset store now redirects as the
  real one does, and checks that a missing page is the 404 page.

## 0.16.0

A private deployment now signs its readers in itself and opens each folder
only to the Google groups allowed to read it. Cloudflare Access is no longer
part of the platform. See
[ADR-038](docs/ADR/038-a-private-deployment-signs-readers-in-itself-with-google.md),
[ADR-039](docs/ADR/039-open-a-folder-only-to-the-google-groups-its-rule-names.md)
and
[ADR-040](docs/ADR/040-a-worker-cron-keeps-a-snapshot-of-group-membership.md),
which supersede ADR-004.

### Breaking

- A deployment with any private environment must be served through the
  platform's Worker: `ctcdocs-sync validate` fails until `site.config.json`
  has `signIn`, `wrangler.jsonc` deploys the gate, and
  `wrangler.directory.jsonc` exists. Move off Cloudflare Access as the
  upgrade note below describes; a rollback refuses any version deployed
  before the gate.
- `.ctcdocs/` must be ignored by Git on every deployment, and a private one
  may not have `public/_redirects`.
- `auth`, `pagefind` and `assets` are reserved addresses; a corpus already
  holding one fails validation until the source is renamed in Drive.
- The smoke environments take `CTCDOCS_MACHINE_KEY`, and the rollback caller
  passes a `restore_older_secrets` input.
- The manifest gains `publishedReaders`, `publishedChain` and `readersHeld`
  when an `access` section exists; older manifests still load.

### Changed

- **A deployment with any private environment is served through the
  platform's Worker**, `@ctcstack/ctcdocs/worker`, which runs before every
  asset. Readers sign in with Google — an OAuth client of the organization's
  own, with an Internal consent screen — and are identified by their Google
  user ID; a session lasts twelve hours and is honored only while the directory
  lists the reader as active. Every file is served only to the readers its
  access class names, over HTTPS only, with the response headers `_headers`
  used to set, `Strict-Transport-Security` and a Content Security Policy; the
  Worker follows no redirect from the asset store. The Worker uses
  web-standard APIs only, with Cloudflare confined to its entry points.
- `ctcdocs-sync validate` requires of such a deployment a `signIn` section, a
  `wrangler.jsonc` that deploys the platform's Worker with `run_worker_first`,
  the access map alias, a `KB_STATE` namespace and a `GOOGLE_CLIENT_ID`
  variable in each environment, and a `wrangler.directory.jsonc` with no route;
  it refuses `public/_redirects` there. Every project must keep
  `.ctcdocs/` out of Git.
- `ctcdocs-access-smoke` proves admission with a machine key
  (`CTCDOCS_MACHINE_KEY`), and also sends an Access service token while one is
  configured; a redirect to sign-in counts as a denial. It picks a document
  every member may read from the configuration and the manifest, reads the
  project's `.env` without overriding the environment, and `--anonymous` runs
  on a project that has not synchronized yet. The Playwright access suite
  takes either credential.
- The deployment workflow runs the denial suite, deploys the directory Worker
  before the site, with retries, and tags every version of a gated deployment
  `ctcdocs-gate-v1`. The rollback workflow refuses a version without that tag,
  passes the smoke key to its boundary check, and refuses a version older than
  a change to the Worker's secrets — which a rollback restores — unless called
  with `restore_older_secrets`. The reusable CI and sync workflows run the
  denial suite too.
- `auth`, `pagefind` and `assets` are reserved addresses.

### Added

- `signIn.workspaceDomains` in `site.config.json`: the organization's domains,
  whose accounts may sign in.
- A directory Worker, `@ctcstack/ctcdocs/worker/directory`, which reads the
  members of every group the rules name, and the users of each domain, every
  ten minutes through the Directory and Groups Settings APIs, and writes one
  snapshot to KV. Groups are pinned to their Google IDs. A group that is
  nested, holds the organization, lets people join themselves, admits
  outsiders, was recreated, or whose members or settings cannot be read admits
  no one, and the rest is still written. A failure that may pass stops the run
  and keeps the last snapshot, and so does a result that loses more than a
  fifth, and at least five, of the users or of a group's members beyond those
  listed as suspended or archived — unless an operator sets
  `directory-accept-next`. With no snapshot no session is admitted; with one
  older than two hours a reader reads only what every member reads. Failures
  are logged by stage and status, never by address.
- Machine keys for the smoke test and for agents: `ctcdocs-machine-key`
  issues one, valid for at most 90 days, and prints the record the
  environment's `machine-keys` list in KV keeps — a hash, a name, an owner,
  groups and an expiry. A key is never an administrator.
- `/auth/sign-in`, `/auth/callback`, `/auth/sign-out` and `/auth/signed-out`;
  **Sign out** in the header and the mobile menu, which also clears the
  browser's cache of the site; a page for someone the directory does not list,
  who gets no session; `/_kb/classes`, which lists a reader's search bundles;
  and `/_kb/status`, where an administrator reads the snapshot's age and
  counts.
- `ctcdocs-verify-gate`, the denial suite: the real gate in front of the real
  build, asked for every file as nobody, a members-only key, a key per
  restricted class and an administrator, without a network.
- `project-probe.yml`, a reusable workflow that asks production anonymously
  for a page, a Markdown file, the agent index and the search runtime, on the
  caller's schedule, and fails when any is admitted.
- An optional `access` section in `site.config.json` names who may read each
  Drive folder: admin groups, and per folder the Google groups that may read
  it, or `"*"` for every member. A document's readers are the groups every
  rule on its folder chain names; a folder with no rule is closed to all but
  the admins.
- A move in Drive never widens a document's readers by itself. A rule change
  takes effect at once; a document moved to a place whose rules would let more
  people read it is published to the readers both places allow, listed under
  Fix now ("More people would read the document than before") and shown by
  title alone on its folder's page, until a rule on its new chain is added or
  changed. The manifest records `publishedReaders`, `publishedChain` and, while
  a move waits, `readersHeld`.
- The content health page and the sync job summary list folders closed for
  want of a rule, rules whose label no longer matches the folder, rules for a
  folder the corpus does not have, and groups a rule names that the rule above
  does not. With an `access` section, the content health page is readable by
  administrators only.
- The `llms.txt` indexes describe a document only in an index of its own
  access class and list the rest by title and address, and a home page folder
  card takes its description only from a document every member may read.
- Every build writes an access map, `.ctcdocs/access-map.json`, outside
  `dist`: the access class of every built file, which the Worker is bundled
  with. Once rules exist, a file the map cannot place fails the build, and so
  does a listing that shows an image of a document with fewer readers.
- Search is split by access class: Starlight's own Pagefind run is off, and
  the platform writes `/pagefind/` for every member and `/pagefind-<class>/`
  for each other class. The search box and the 404 page merge the bundles the
  Worker lists for the reader at `/_kb/classes`, and search `/pagefind/` alone
  where that route does not answer. `ctcdocs-verify-search` searches each
  document in its own class's bundle and checks that no narrower document is
  found in `/pagefind/`.
- Once rules exist, the build fails when a file readable by a wider class
  repeats a run of eight words found only in documents of a narrower class —
  an index description, a listing excerpt, a quoted heading. Titles, folder
  names, navigation and addresses are not counted, line breaks and alt text
  stay inside their paragraph, and the failure names the file, the document
  and the word offset, never the words.

### Upgrade note

A private deployment fails validation on this release until it is moved off
Cloudflare Access. Follow
[Cloudflare setup](docs/CLOUDFLARE_SETUP.md#moving-a-deployment-off-cloudflare-access),
which keeps Access in front until the Worker is proven. In short:

- In Google: per environment, an OAuth client with an Internal consent screen
  and its redirect URI; a directory-reader service account with a JSON key per
  environment, a custom admin role granting Users → Read and Groups → Read
  assigned by a super administrator, the Admin SDK and Groups Settings APIs
  enabled; an administrators group. See
  [Google Workspace setup](docs/GOOGLE_WORKSPACE_SETUP.md#sign-in).
- In Cloudflare: Workers Paid; Always Use HTTPS; a KV namespace per
  environment; the secrets `GOOGLE_CLIENT_SECRET` and `SESSION_SECRET` on the
  site Worker and `DIRECTORY_KEY` on the directory Worker; the smoke key's
  record in `machine-keys`; a deploy token without Workers KV permissions.
- In the project: `signIn` and, if folders are to be closed, `access` in
  `site.config.json`; `wrangler.jsonc` and a new `wrangler.directory.jsonc`
  following the fixture project; `.ctcdocs/` and `.dev.vars` in `.gitignore`;
  no `public/_redirects`; `deploy:dry-run` covering both Workers.
- In GitHub: `CTCDOCS_MACHINE_KEY` in each smoke environment; the rollback
  caller passing a `restore_older_secrets` input; a caller of
  `project-probe.yml` on a schedule; and, once Access is gone,
  `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` removed.
- A public deployment needs only `.ctcdocs/` in `.gitignore`.

## 0.15.0

### Changed

- The content health page is ordered by priority: **Fix now**, **Fix next**,
  **Improve**, **Tidy up**, and the proposed title convention last, which is
  not required yet. Every group of findings, whether a check, a reason a file
  is not on the site or a note, sits under one of them, each in its own color
  with an icon and a label, quieter as the priority falls. See
  [ADR-037](docs/ADR/037-rank-the-content-health-page-by-priority.md), which
  supersedes ADR-024 and ADR-028 in part, and ADR-011 in part for status
  colors on this page.
- The page opens on the whole knowledge base: the number of files in the most
  urgent state, with a link to them, how many files are on the site, and a bar
  of every file by its most urgent task, its states named apart from the
  priorities. "Where the work is" follows: tasks by section and by last
  editor, and choosing a row filters the page to it.
- A group is folded to one line, what it is, what to do, how many files and
  where, except under Fix now; within a priority, files not on the site come
  first under their own heading, and the largest group first. A file leads with
  "Open in Google Docs" or "Open in Google Drive"; its page is a quieter link.
  A letter typed in the other alphabet is named in words and marked in its
  heading. The checks that were all clear are listed under their priority.
- The section and editor filters sit in a toolbar that stays at the top of a
  wide screen, with a chip per priority, and narrow every task list and count.
  The address keeps the filter, a filtered view offers to copy its link, and
  such a link opens on the tasks, unfolded when there are 15 or fewer.
- The old section anchors `#not-on-the-site`, `#notes`, `#fix`, `#convention`
  and `#note` are replaced by `#fix-now`, `#fix-next`, `#improve`, `#tidy-up`
  and `#proposal`. A group keeps its own anchor.
- Each title check carries a short action, as reasons and notes do, written to
  `data/title-report.json`. The page leaves it out for a report written before.

### Added

- `--kb-red`, `--kb-orange`, `--kb-blue`, `--kb-green` and `--kb-purple`, with
  a `-low` step each, read in the adapter from Starlight's aside palette, which
  sets them per theme. Only the content health page uses them.

### Removed

- `HealthSummaryTable.astro`: a group's folded line replaces its row.

## 0.14.0

### Added

- `/llms.txt` lists every document that has a Markdown version, once, in the
  order the sidebar shows it: a heading per folder, and per document its
  title, the address of its Markdown version and its description. A PDF says
  so in its link text. A top-level folder with a page of its own also gets
  `/<its page>/llms.txt`, which the site index links to first. There is no
  `llms-full.txt`. See
  [ADR-033](docs/ADR/033-publish-llms-txt-indexes.md), which supersedes
  ADR-010 in part.
- Every page's head links to `/llms.txt`, a document's head to its Markdown
  version, and the home page, documents and folder pages describe themselves
  in JSON-LD: a document with its edit date, its source and its Markdown
  version. The home page's "For AI agents" block starts at `/llms.txt`.
- The fixture project's `typecheck` also type-checks the platform's
  build-time routes and modules that read generated types, through
  `tsconfig.platform.json`: the Markdown and asset routes, the `llms.txt`
  routes, the corpus and section helpers, and the content configuration.
  Nothing type-checked them before.
- The content health page checks a Google Doc's headings: "A heading skips a
  level", judged as the page shows it, and "Two headings say the same", both
  under "Worth a look", with a link to the line in Google Docs. See
  [ADR-034](docs/ADR/034-check-headings-summaries-and-outside-links.md).
- Two notes: "The page has no summary", for a Google Doc with no paragraph of
  plain text, and "A link leads to a Google file that is not on this site",
  for a link to a Google Doc or Drive file outside the published folders.
  Spreadsheets, slides, folders and `open?id=` links, whose address does not
  say what the file is, are not counted.

### Changed

- **Upgrade step:** a project's `public/_headers` needs rules for `/llms.txt`
  and `/*/llms.txt`, with the policy of its `/*.md` rule and
  `Content-Type: text/plain; charset=utf-8`; the fixture project's file shows
  them. `ctcdocs-sync validate` requires both on a private deployment.
- `ctcdocs-access-smoke` probes `/llms.txt`: denied to an anonymous request,
  and served with its charset, listing the document it reads as Markdown, to
  an admitted one. It reads the index up to 25 MiB, the largest file Workers
  Static Assets serves.
- The interface stylesheet and every component read the platform's own
  `--kb-*` design tokens instead of Starlight's `--sl-*` ones. One adapter
  block in `styles.css` assigns Starlight's tokens from the platform's, and
  reads back the few Starlight owns, such as its type steps, so the design
  language no longer depends on Starlight's names. A unit test keeps
  Starlight's token names out of components, routes, scripts and `lib`, and
  their reads out of `styles.css` outside the adapter. A project's
  `brand.css` is unchanged and keeps writing the accent triad under
  Starlight's names, and the Expressive Code overrides in the preset keep
  Starlight's names too, so the code stylesheet and its address do not
  change. Compared before and after on the fixture, 35 computed properties of
  every element were identical on all 20 pages, the permanent-link redirects
  aside, in both themes at desktop and
  phone widths, with the search dialog and its backdrop open, with the mobile
  menu open, across the first 25 keyboard focus stops, under the pointer on
  the first 20 links and controls of two pages, and in print.
- A link to a Google Doc copied from a signed-in account
  (`/document/u/<n>/d/…`), to a Google Doc's other views (none, `preview`,
  `mobilebasic`, `pub`) and to a Drive file (`/file/d/…`) now opens the site's
  page when the file is published, such as a PDF. A link asking for a copy or
  a download stays as it is.
- The source facts in `data/title-report.json` are version 4. The first normal
  sync after upgrading exports every Google Doc once more to read them: it
  takes as long as a full sync, and, like one, rewrites a page wherever
  Google's export or the link handling now differ from when the page was last
  written.
- A folder's page now opens its sidebar group, as "Overview", when the folder
  holds no document with a landing title, numbered or not, and no subfolder
  labeled like it, so a group never lists two entries with one name. The
  label is the first of `navigation.landingDocumentTitles`. The item names its
  folder in `aria-label`, "Reference: Overview", which the previous and next
  links now show in place of the sidebar label. The page is highlighted in
  the sidebar when open, and takes its place in previous and next. See
  [ADR-035](docs/ADR/035-open-a-folder-with-its-page-when-it-has-no-landing-document.md),
  which supersedes ADR-014 in part. The sidebar changes on the next sync.
- The browser suite runs its accessibility audits once the page's running
  animations have finished, waiting two seconds at most. Switching the theme
  fades a sidebar link's background over 150 ms while its text changes at
  once, and an audit in between failed on a frame no reader stops on.

### Fixed

- The home page is found in search by its title alone. Its folder cards,
  recent documents and interface text were indexed, so it came back beside
  nearly every document a search found, and the 404 page could offer it in
  place of the page a stale address named. A folder with no page of its own is
  now found by its name at its heading in the full index, which was the only
  text naming it that the home page's exclusion would otherwise take away. See
  [ADR-036](docs/ADR/036-index-the-home-page-by-its-title-and-a-folder-where-it-has-its-address.md),
  which supersedes ADR-017 in part.
- `ctcdocs-verify-search` checks again that interface text stays out of the
  search index. It searched for a sentence no component renders any more, so
  the check passed on every build without testing anything. Elements whose
  text must stay out of the index are now marked `data-ctcdocs-unindexed`; the
  check fails when a build marks nothing, and when any marked element on any
  page lacks `data-pagefind-ignore`. Pagefind itself then confirms that a
  marked page indexes the same as the page without its marked elements, and
  that the home page indexes only its title. A project that replaces the
  platform's components keeps the marks.

## 0.13.1

### Fixed

- The 404 page offers the page a missing address named when that page is in
  a folder. It searched the whole address first, and the words of the folders
  are not indexed on a page but are on the home page, which names every
  folder: the home page was offered instead, and the browser suite failed for
  a project whose first document sits two folders deep. The page now searches
  the last segment of the address, then each of its words, and the folders
  only when the last segment has no word to search for. See
  [ADR-032](docs/ADR/032-search-a-missing-address-by-its-name.md).
- The browser suite checks the 404 page with the document deepest in folders
  instead of the first document of the corpus.

## 0.13.0

### Changed

- An image cropped in Google Docs is published cropped, as Docs shows it,
  instead of whole with the part cropped away. The crop is applied to the
  file without loss, with the image's color profile and none of its
  metadata, by `fast-png`, a new dependency of the sync. See
  [ADR-031](docs/ADR/031-apply-the-crop-google-docs-makes.md).
- A cropped image the site cannot crop, a file other than a PNG or an image
  also rotated, is published as it is, with the note "A cropped image is
  shown whole". It replaces the note "An image is cropped in Google Docs",
  which a crop applied no longer needs.
- The first sync after upgrading exports once more every document whose
  cropped images 0.12.0 published whole, and rewrites them cropped. The
  manifest records the image processing as `imageVersion`.
- Every dependency moves to its latest release within its major version, and
  the lockfile is resolved again from nothing. The sync takes `smol-toml`
  1.9.0, `yaml` 2.9.1 and `zod` 4.6.5. The site package takes
  `@astrojs/markdown-remark` 7.3.1, `@axe-core/playwright` 4.13.0, whose
  axe-core 4.13 runs the accessibility checks of the browser suite,
  `eslint-plugin-astro` 3.2.1, `globals` 17.12.0 and `typescript-eslint`
  8.70.1. The fixture project moves to `astro` 7.3.5, `sharp` 0.35.5,
  `@playwright/test` 1.63.0 and `wrangler` 4.142.0, and the workspace to
  `eslint` 10.11.0, `knip` 6.38.0 and `prettier` 3.9.9. Major releases are
  left for changes of their own: TypeScript 7, which `typescript-eslint` does
  not support yet, Vitest 5, Mermaid 12, Starlight 0.42, which the site
  package takes as a peer, `prettier-plugin-astro` 1 and `domhandler` 6.
- The site package now requires `astro` ^7.2.10. `astro` names the
  `@astrojs/markdown-remark` it works with as a peer, exactly 7.2.4 up to
  7.2.9 and ^7.3.0 from 7.2.10, and the site package builds its Markdown
  processor with the same one. A project on `astro` 7.2.9 or earlier raises
  it; the fixture is tested on 7.3.5.
- The refresh takes the `undici` releases that fix GHSA-3wwx-pv8p-q78v, a
  crash of its WebSocket client on a malformed compressed message (moderate):
  7.30.0 under `cheerio`, which the sync and the site package use, and 8.11.2
  under the font loader of `astro`. Neither path uses the WebSocket client,
  and both already allowed the fixed releases, so a project clears the
  advisories by refreshing `undici` in its own lockfile, with
  `pnpm update undici`. With pnpm 11.9.0 such an update can leave a
  package's platform binaries out of the lockfile, as it did here with
  Rolldown's, and the build then fails; `pnpm install --fix-lockfile` puts
  them back.
- `undici` under the fixture project's `wrangler` is raised to 7.29.1 by a
  workspace override. Miniflare pins 7.29.0 exactly in every `wrangler` up to
  4.143.0. The override applies only while that pin stands and does not reach
  projects. `pnpm audit` reports nothing at any severity.
- The override that held `astro-eslint-parser` at 3.0.0 is removed: 3.2.0
  parses every `.astro` component in this repository again.

## 0.12.0

### Added

- Notes: a page with images that have no alt text, and how many, with the
  instruction to add alt text in Google Docs. See
  [ADR-029](docs/ADR/029-say-when-an-image-has-no-alt-text.md).
- Notes: a page with images cropped in Google Docs, and how many. The site
  shows such an image whole, the part cropped away included; the note says to
  check that part and to crop an image before inserting it. Publication is
  unchanged. The manifest records the count as `croppedImages`. See
  [ADR-030](docs/ADR/030-note-images-cropped-in-google-docs.md).
- Notes: a page with images larger than a size the project sets, how many,
  and the largest. The size is `sync.largeImageMegabytes` in
  `site.config.json`, 2 MB unless set, read from the published files on
  every sync, so changing it needs no export. Nothing about the images
  changes.

### Changed

- An image without alt text is published with an empty alt instead of
  "Image from" and the document's title, which read as a description to AI
  agents and screen readers. A page that opens with such an image takes its
  summary from its first words instead.
- A heading that holds only an image is published as a paragraph, instead of
  a heading with no words in the table of contents.
- An image with a title and no alt text takes its title as its alt text,
  and a blank title is no longer carried into the page.
- The first sync after upgrading exports every document with images
  converted through the HTML export once more, to count them, and rewrites
  the pages the changes above reach: an image without alt text or with only a
  title, a heading that holds only an image, an image inside a table, which
  loses the blank title Google gives every image, and the section pages whose
  summaries change. Other pages are left as they are; the manifest records
  the count as `undescribedImages`.
- A page that comes out the same keeps its page, and its manifest record now
  follows what the conversion found: the export it came through and its
  warnings, as well as the count.

## 0.11.1

### Fixed

- A PDF whose page was written by an earlier text extraction is read again
  by a normal sync, as 0.11.0 said, and not only by a full one.
- Links to files in Drive no longer carry the `ouid` and `usp` parameters
  Drive adds, which name the account that owns a file and how the link was
  made, in the sync report, the job summary and the content health page.

## 0.11.0

### Added

- The content health page opens with an overview: pages on the site by kind,
  files not on it, notes and documents to fix, each linking to its section,
  and when the site last changed. "Not on the site" opens with a table of its
  groups — what, how many, where, what to do — before the lists. See
  [ADR-028](docs/ADR/028-legible-sync.md).
- Files the site does not publish are grouped by what to do with them: Word
  and text files (save as Google Docs), presentations (export as PDF),
  archives, images, diagrams, spreadsheets, video and audio, other files.
- Notes: pages that are on the site with something to know — an image or a
  link conversion left out, a link to a heading that now opens the top of a
  page, a merged cell split, a code block never closed, files in one folder
  with the same name, an order number used twice, an ignored folder that is
  not there.
- The job summary of a sync says what the run changed, page by page with
  links, and what stopped a run that failed, with what it means and what to
  do. The state of the site follows in the same grouped tables as the page.

### Changed

- The sync report moves to schema version 3: both catalogs, the notes, pages
  by kind, and how the pages were made. A run counts pages it added, changed
  and removed by their output, and documents it exported separately, so a
  full sync over unchanged documents reports nothing changed.

### Fixed

- The text of a PDF no longer runs words together where a slide or a table
  draws them as separate pieces, and a line in capitals is a paragraph of its
  own instead of running into the sentence before it. Every published PDF is
  read again once on the next sync.

## 0.10.0

### Added

- Every file in the published folders that is not on the site is named, with
  the reason and what to do: a kind of file the site does not publish, a
  shortcut, or a document the sync could not export. The content health page
  lists them first under "Not on the site", with a link to each in Drive, and
  the folders the configuration ignores with how much each holds. The job
  summary lists the same files by folder, name, type and reason. See
  [ADR-025](docs/ADR/025-name-every-file-left-off-the-site.md).

- PDF files in the published folders are published. Each gets a page like a
  Google Doc: an address from its name without `.pdf`, a permanent link, a
  `PDF` mark in the sidebar. The page shows the file in the browser's viewer,
  with links to open and download it, and its text, which search indexes and
  `index.md` serves. A PDF over 25 MB, the most the site can serve, is
  published as its text with a link to Drive; one over 100 MB is only linked.
  An unchanged PDF is not downloaded again. The content health page lists a
  PDF with no readable text, or too large for the site, as incomplete. See
  [ADR-027](docs/ADR/027-publish-pdf-files.md).
- `data/docs-index.json` gives each document a `format`: `google-doc` or
  `pdf`.

### Changed

- A document named with a letter from another alphabet is held back and
  listed with the letters to retype, instead of stopping the sync. A folder
  named so still stops it. ADR-027 supersedes ADR-020 in this.
- `@ctcstack/ctcdocs-sync` depends on `unpdf` to read the text of a PDF.
- A document that cannot be exported for a reason of its own — over Google's
  10 MB export limit, downloading turned off, or content conversion refuses —
  no longer stops the sync. It is held back: a document already published
  keeps that version and its address, a new one stays off the site, and the
  rest of the corpus is published. It is tried again on every sync. Failures
  that are not the document's own, and a targeted `--file` run, still stop the
  run. See [ADR-026](docs/ADR/026-hold-back-a-document-that-cannot-be-exported.md).
- `data/latest-sync-report.json` moves to schema version 2. It lists the files
  not on the site, the reasons and the ignored folders, and counts them. The
  first sync after upgrading rewrites it.
- The inventory report lists the ignored folders with their paths and item
  counts.

## 0.9.1

### Fixed

- A heading that mixes alphabets is found in every tab of a document and
  inside table cells, not only among the first tab's top-level paragraphs.
  Google's export flattens a one-cell table used as a frame into the page, so
  a heading inside one is published like any other and was missed. Its link
  opens the tab it is in. The source facts move to version 3, so a full sync
  after upgrading inspects every document again.

## 0.9.0

### Added

- The content health page at `/content-health/`. It groups what editors have
  to fix by the action that fixes it, with an instruction for each check.
  Each document links to its page and to Google Docs, at the line concerned
  when there is one. Filters narrow the list to one section or to whoever last
  edited the document. It is not in the sidebar or in search. See
  [ADR-024](docs/ADR/024-content-health-page.md).
- Checks in the title report:
  - a heading that mixes alphabets, now read from the source with a link to
    it;
  - a document that opens with another document's title;
  - an empty document;
  - the proposed one-Title-line convention (title styled as Heading 1, no
    title line, title not first, Title style on a section);
  - Drive names with "Copy of", a file extension, underscores or extra spaces.
- The sync's job summary lists the checks as counts, with a link to the page.
- Who last edited each document, from Drive's `lastModifyingUser` display
  name.
- `ctcdocs-sync validate` fails when the project's Prettier configuration
  would format a generated path, and names each one to add to
  `.prettierignore`. It asks Prettier itself, reading `.gitignore` and
  `.prettierignore` the way `prettier --check .` does, and it checks every
  path the allowlist names whether or not the sync has written it yet. A
  project that listed generated files one by one did not ignore
  `data/title-report.json` after 0.8.0, and learned so only when a full sync
  had exported everything and then failed its format check.

### Changed

- `content-health` is a platform route.
- The title report moves to schema version 2. It lists its checks, and each
  document lists its issues, section and last editor. Facts recorded by 0.8.0
  count as not inspected: run a full sync once after upgrading.
- Title similarity takes the better of character edit similarity and shared
  words, and a reordered title is classified as `reordered`.
- The Docs API request also reads each paragraph's heading ID.
- `@ctcstack/ctcdocs-sync` declares `prettier` 3 as a peer dependency. Every
  project already installs it for its format check; validation now uses the
  same copy, so the answer is the one the format check would give.
- `@ctcstack/ctcdocs` declares `prettier` 3 as a peer dependency as well. It
  ships the shared Prettier configuration, so it always needed one; the
  requirement is now stated rather than assumed.

## 0.8.0

### Added

- The title report. Every sync writes `data/title-report.json`: how each
  document opens (Title, Heading 1 or text), its title candidate and how that
  compares with the Drive name, whether a leading Heading 1 was dropped as a
  copy, and what the Drive name carries besides a title. It observes and
  changes nothing, so a title convention can be decided from numbers.
  `ctcdocs-sync titles` summarizes it, and `--list` names the documents. See
  [ADR-023](docs/ADR/023-title-report.md).
- Headings that mix alphabets inside a word are listed in the title report,
  and the sync summary counts the documents. They do not stop a sync.

### Changed

- The Docs API request made for each exported document also reads the named
  style and text of body paragraphs. Formatting is not requested.
- `data/title-report.json` is a generated file. A project's rules that list
  generated paths should include it.

## 0.7.1

### Fixed

- A deployment started by a sync runs its post-deployment check again. Since
  0.5.0 such a deployment skips the candidate verification it no longer
  needs, and the check after the deployment inherited that skip. The assets
  were deployed, the protected surface was never verified, and the run failed
  at `deployment did not complete: deploy=success, smoke=skipped`. The check
  now runs whenever the deployment succeeded.

## 0.7.0

### Added

- `navigation.addresses` in `site.config.json`. `stable`, the default, keeps
  an address through every rename and move, as before. `follow-names` gives
  every folder and document the address its current Drive path yields, on
  every sync over the whole corpus. Each item keeps one earlier address as a
  redirect, so redirects never outnumber pages. An address an item leaves is
  free for the next item named that way. Folders get redirects as documents
  do. See [ADR-021](docs/ADR/021-addresses-may-follow-names.md).
- Permanent links. Every document and section page has a short ID recorded in
  the manifest, and answers at `/d/<short ID>/` whatever it is renamed to. A
  page offers to copy it. `d` is now a platform route. See
  [ADR-022](docs/ADR/022-permanent-short-ids.md).
- The 404 page searches the site for the words of the missing address, and
  lists what it finds. It replaces Starlight's 404 page.

### Changed

- A link between documents is stored as the target's permanent link, and
  resolved to the target's current address when the site builds. A pasted
  address of this site becomes a permanent link as well. A renamed target no
  longer changes the documents that link to it. The converter version is now
  `hybrid-v3`, so the first sync after upgrading exports every document again.
- Generated documents and section pages carry `shortId` in their frontmatter,
  and manifest records carry it too.

### Fixed

- A redirect is removed when the folder or document it points at leaves the
  corpus. Until now it stayed in the manifest, and output validation rejected
  every later sync.

## 0.6.0

### Added

- A word in a Drive name has to use letters of one alphabet. A name with a
  Cyrillic letter typed into a Latin word, or the reverse, stops the sync at
  inventory with `mixed_script_name`, before the stray letter becomes part of
  a permanent address. The log names the item ID, the code point and its
  position, never the name. Latin, Cyrillic and Greek are checked against each
  other; a name in any one script is unaffected. See
  [ADR-020](docs/ADR/020-letters-from-one-alphabet.md).
- `navigation.nameScripts` in `site.config.json` lists the scripts a letter in
  a Drive name may belong to, such as `["Latin"]`. A letter of any other script
  stops the sync with `disallowed_name_script`. Without it, any script is
  accepted.

### Changed

- A sync that stops on a name-level inventory issue prints one line per
  finding after the list of codes.

## 0.5.2

### Fixed

- The search check finds a document whose slug leaves ASCII. Pagefind returns
  a result's address percent-encoded, and the check compared it with the slug
  as the corpus records it, so a document search returned first was reported
  missing and the sync failed. A Drive title typed with one Cyrillic letter was
  enough. Result paths are now decoded before they are compared, and a
  document with such a slug is always among the ones searched for, so the
  fixture corpus's Cyrillic document now exercises the case.

## 0.5.1

### Fixed

- The browser suite passes on a project that has just taken 0.5.0. The
  section-page check drew its sample from the manifest and always expected the
  new listing, but section pages generated before 0.5.0 record no entries and,
  as intended, keep their Markdown list until the next sync rewrites them, so
  the upgrade's own pull request failed until a sync had run. The check now
  reads the sample page's frontmatter: a page without entries must show its
  Markdown list, linking the subfolder, and no listing.

## 0.5.0

### Changed

- Among siblings nobody numbered, folders now come before documents: in the
  sidebar, and on section pages. A landing document still opens its folder, and
  a number in a Drive name still places an item exactly where it was numbered.
  The first full sync after upgrading reorders the sidebar of any folder mixing
  unnumbered subfolders and documents. See
  [ADR-019](docs/ADR/019-folders-before-documents.md).
- The Access preflight in `project-deploy.yml` runs beside the candidate
  verification instead of after it. It reads only the live hostname, and the
  deployment still waits for both.

### Added

- A section page tells folders from documents. Its frontmatter records each
  entry's kind, and for a folder, how many documents sit anywhere below it. The
  site draws a folder glyph and the count ("Empty" when there are none) for a
  folder, and a document glyph, the date its source was last edited and its
  description for a document. Each row's kind also reaches a screen reader as
  text. A page generated before this release keeps its plain list until the
  next full sync rewrites it.
- `project-deploy.yml` takes `candidate_verified`. A caller deploying a commit
  `project-sync.yml` produced passes it as `true` with `candidate_sha`, and the
  candidate verification job, a second `pnpm verify` of the tree the sync job
  had just verified, is skipped. The input fails the run without a SHA. A
  project opts in by adding `candidate_verified: true` to the deployment job
  of its sync workflow; without it nothing changes.
- The workflows cache the images Astro optimizes, in `project-sync.yml`,
  `project-deploy.yml` and `project-ci.yml`, keyed by the lockfile and the
  images under `src/assets/`. Encoding them was most of every build, and a sync
  that deploys builds the site three times.

### Fixed

- Dependencies are downloaded once per lockfile rather than in every job. The
  workflows cached the pnpm store through `actions/setup-node`, whose key
  names only the lockfile, and the dependency audit in `project-ci.yml`, which
  installs nothing, usually saved its near-empty store under that key first;
  every job after it restored that and fetched every package again. Each
  workflow now caches the store and pnpm's cache directory itself, under a key
  of its own, and the audit restores and saves nothing. Keeping the cache
  directory also keeps pnpm's record that the lockfile passed its supply-chain
  check. Entries under the old key are no longer read and expire on their own.

## 0.4.0

### Added

- The sync workflow scans every generated file a run added or changed for
  secrets before it commits, and a finding fails the run: nothing is committed,
  pushed or deployed. The scan runs `ctcdocs-sync scan:generated-diff` with the
  gitleaks release `project-ci.yml` pins, and the project's own `.gitleaks.toml`
  and `.gitleaksignore`. It logs each finding as
  `ERROR [SECRET_SCAN]: rule=<id> path=<file> line=<n> fileId=<id>`, never the
  value, and exits with 5. A `gitleaks:allow` written into a document is
  ignored, and a path exemption covering a changed generated file fails the run.
  The failure notification reports the new stage `secret-scan` and nothing else.
  The pushes a sync makes start no other workflow, so until now the project's
  CI never scanned them. See
  [ADR-018](docs/ADR/018-secret-scan-before-sync-commit.md) and
  [Operations](docs/OPERATIONS.md#secret-scan-findings).
- A project that moves its `project-sync.yml` reference to this release has to
  take this release of `@ctcstack/ctcdocs-sync` with it; the workflow calls the
  new command, and the scan step fails without it.

### Fixed

- The browser suite runs the same under an AI agent as without one, and
  `ASTRO_PREVIEW_BACKGROUND=1`, which 0.3.0 suggested for agents, is no longer
  needed. On macOS and Linux, `astro preview` from 7.2 onwards moves itself to
  the background when it detects an agent, so `test:ux` run by one either
  failed because the web server exited early, or passed and left the preview
  holding the port for the next run to reuse. `defineUxConfig()` now serves the
  build with `ctcdocs-preview`, a new binary of `@ctcstack/ctcdocs` that starts
  the same server through Astro's programmatic `preview()`, which detects no
  agent and keeps no lock file, and stays in the foreground for Playwright to
  stop. The suite no longer runs the project's `preview` script;
  `previewCommand` still replaces the command. A preview an earlier run left in
  the background still holds its port and is reused outside CI: stop it once
  with `pnpm exec astro preview stop`.

## 0.3.0

### Added

- `GoogleApiError` carries `reasons` and `fileId`. `categorizeGoogleApiFailure`
  and `isRetryableGoogleApiFailure` take the reasons into account;
  `categorizeGoogleApiStatus` and `isRetryableGoogleApiStatus` still judge the
  status alone.

### Changed

- The dependencies carrying advisories published since 0.2.3 are updated.
  `smol-toml` goes to 1.7.2 in `@ctcstack/ctcdocs-sync`, which reaches every
  project. The site package now requires `astro` ^7.2.8, the first release
  without a critical remote code execution through AVIF image optimization,
  and `sharp` ^0.35.4, the first without libheif's vulnerabilities. Its
  `@astrojs/markdown-remark` goes to 7.2.4, the version those `astro` releases
  expect. The fixture project moves to `astro` 7.2.9, `sharp` 0.35.4 and
  `wrangler` 4.131.2, whose Miniflare takes the patched `sharp`, and the
  workspace to `vitest` 4.1.11. `pnpm audit` reports nothing at any severity.
- A project that takes this release has to raise its own `astro` and `sharp`
  to those versions. On macOS and Linux, `astro preview` from 7.2 onwards starts
  in the background when it detects an AI agent, and the browser suite's web
  server then exits as soon as it starts. CI is unaffected. Under an agent,
  run the suite with `ASTRO_PREVIEW_BACKGROUND=1` until the platform handles it.

### Fixed

- A Drive or Docs request refused with 403 for a rate limit
  (`rateLimitExceeded`, `userRateLimitExceeded`) is retried with the same
  backoff as a 429, as Google directs, instead of failing the run as a
  permission error.
- A failed Google request says why and on what. The sync error line carries
  the reason codes Google returned and the ID of the file being exported or
  inspected, for example
  `ERROR [GOOGLE_EXPORT_SIZE_LIMIT]: status=403 reason=exportSizeLimitExceeded fileId=<id> requestId=<id>`.
  Only reason codes are kept from the response body, read up to 64 KiB; its
  messages are discarded. A document over the 10 MB export limit is reported
  as `GOOGLE_EXPORT_SIZE_LIMIT` (exit 1), whether Google or the pipeline
  refused it, and one that stops viewers from downloading as
  `GOOGLE_DOWNLOAD_RESTRICTED` (exit 3); both were a bare `GOOGLE_PERMISSION`
  or `GOOGLE_INVALID_RESPONSE`. What each category asks of an operator is in
  [Operations](docs/OPERATIONS.md#failure-handling).

## 0.2.3

### Changed

- The dependencies carrying published advisories are updated: `mermaid` to
  11.16.1, `smol-toml` to 1.6.1, and the fixture project's `wrangler` to
  4.129.0, whose Miniflare takes the patched `undici`. Refreshing the lockfile
  within the existing ranges clears the rest. A project that takes this release
  clears the two advisories it inherits from these packages.
- `astro-eslint-parser` is held at 3.0.0 by a workspace override. 3.1.0 fails
  to parse every `.astro` component in this repository, with or without the
  matching plugin release, so the lint step reports thirteen parsing errors
  instead of linting. The override is a stopgap and says so.

## 0.2.2

### Fixed

- The mobile check in the browser suite accepts a table that is wider than its
  frame. It required the table's width to match the wrapper's exactly, which no
  table with more than about three columns can do on a phone — the case the
  wrapper's horizontal scroller exists for. The suite now asserts what the
  layout owes a reader: the table is never narrower than its frame, an
  oversized one scrolls inside the wrapper rather than dragging the page
  sideways. The fixture corpus carries a six-column table so the scrolling case
  is exercised rather than assumed.

## 0.2.1

### Fixed

- `ctcdocs-verify-search` splits a document title into search terms on
  punctuation rather than deleting it. A title an editor is free to write, such
  as `Team_Roles_2026 Handbook`, became the single term `TeamRoles2026`, which
  no index holds: the check reported the document as unfindable while the
  search interface returned it first for the same words. A corpus whose titles
  carry underscores, ampersands or dots no longer fails synchronization.

## 0.2.0

### Added

- The full index of the corpus is published at `/documents/` on every
  deployment, as a route the platform injects. It is the address a folder
  heading has (`/documents/#<folder>`), which is where a folder card or a
  breadcrumb segment lands when that folder has no page of its own. See
  [ADR-017](docs/ADR/017-full-index-page.md).
- `home.recentLimit` and `home.corpusIndex` in `site.config.json`. The first
  sets how many documents the "recently updated" band lists; the second decides
  whether the home page carries a copy of the full index or links to the page.
  Both are optional and default to what the home page did before — six rows and
  an index — so an existing configuration keeps its home page unchanged.

### Changed

- `documents` is a reserved slug. A new Drive folder or document whose name
  yields it is allocated a suffixed address instead of one the new route would
  shadow. A corpus that already publishes `/documents/` keeps its address and
  `ctcdocs-sync validate` reports the clash, which is fixed by renaming the
  source in Drive.
- Folder anchors address `/documents/` rather than the home page. Where the
  home page keeps the index, a folder card without a folder page now opens that
  page instead of scrolling within the home page; the content is the same.
- The default `sidebarPrefix` links "All documents" beside "Home". A project
  that passes its own prefix links the page itself.

### Fixed

- `ctcdocs-verify-search` no longer fails on a search index it has just built.
  Pagefind's `writeFiles` resolves while the backend's buffered writes are
  still in flight, so the check could serve an empty `pagefind-entry.json` and
  report it as unparseable JSON — a failure with nothing behind it. The check
  now writes the bundle itself, and serves no bundle before every file the
  search runtime starts from is on disk and non-empty.

## 0.1.1

### Changed

- `@ctcstack/ctcdocs-sync` starts its command line from `bin/ctcdocs-sync.mjs`
  rather than from the compiled `dist/cli.js`. Nothing changes for a project:
  the command is still `ctcdocs-sync`, and it still runs the same code. The
  entry point moved because a package manager creates the executable link at
  install time and skips one whose target does not exist yet.

### Internal

- Compiled output is built by `prepack` instead of being committed. It was in
  the repository only for as long as projects installed the packages from Git,
  where an install runs no build script.

## 0.1.0

First release. Extracted from the internal deployment that had been running the
same code, so the packages arrive with a production corpus behind them rather
than a fixture.

- `@ctcstack/ctcdocs` — an Astro/Starlight configuration preset, Starlight
  component overrides, the routes a documentation deployment needs, the
  interface stylesheet, and the accessibility and access suites a project runs
  against its own corpus.
- `@ctcstack/ctcdocs-sync` — one-way Google Drive to Markdown synchronization
  and the `ctcdocs-sync` command line. A run twice over unchanged input produces
  no diff.
- `@ctcstack/ctcdocs-core` — the configuration schema, the project layout, and
  the compile-time allowlist of paths the pipeline may write.
