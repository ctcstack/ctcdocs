# Cloudflare environment setup

## The boundary

A private deployment is served through the platform's Worker, which runs
before every asset and decides every request itself (ADR-038): readers sign in
with Google, machines present a key, and each file is served only to the
readers its access class names (ADR-039). There is no Cloudflare Access
application in front of it, and no public origin behind it.

The wiki, static assets, Pagefind bundles, `robots.txt`, the 404 page,
generated Markdown at `/<slug>/index.md`, originals under `/assets/generated/`
and the `llms.txt` indexes all sit behind that one Worker. None may be exposed
through a second hostname, a `workers.dev` address or a version preview URL.

A deployment in Git is two Workers per environment and one KV namespace:

| Piece                    | Configuration              | What it holds                                                                                                  |
| ------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The site Worker          | `wrangler.jsonc`           | The build, the access map, the Google client, the session secret                                               |
| The directory Worker     | `wrangler.directory.jsonc` | The directory reader's key; a schedule; no route                                                               |
| The `KB_STATE` namespace | both files                 | The directory snapshot, the groups' pinned IDs, the machine keys and, with MCP on, the OAuth library's records |

A project that keeps its content in the store has a publisher Worker in
place of the directory Worker; its cron keeps the snapshot. See
[An environment in the store](#an-environment-in-the-store).

The directory Worker may also run the Drive probe, which starts the sync when
Drive changes, on a cron of its own; see [The Drive probe](#the-drive-probe).
Its keys then sit beside the directory reader's: the site Worker, which
answers readers, holds no Google service account key.

With the MCP server on, the site Worker also has a bucket of documents and an
AI Search instance, and keeps the OAuth library's records in its `KB_STATE`
namespace; see [The MCP server](#the-mcp-server).

A deployment is gated — served through the Worker — when any of its
environments is private. A wholly public deployment is a plain Workers Static
Assets site with neither Worker nor namespace; most of this page does not apply
to it.

Turn on **SSL/TLS → Edge Certificates → Always Use HTTPS** for the zone. The
Worker also sends a page asked for over HTTP to HTTPS, refuses anything else
there before it reads a cookie or a key, and sends `Strict-Transport-Security`.

The hostnames and the Worker name come from `site.config.json`; see
[Configuration](CONFIGURATION.md) before pointing this platform at a different
zone.

## Plan

Use **Workers Paid**. Behind the Worker every request — each page, script,
image and search fragment — is a Worker request, and the free plan stops at
100,000 a day. The directory refresh also makes a few requests per group, and
the free plan allows 50 per run.

## The site Worker

`wrangler.jsonc` is hand-written, because Wrangler reads it itself.
`ctcdocs-sync validate` fails when it disagrees with `site.config.json` or
lacks any part of the gate:

```jsonc
{
  "name": "example-docs",
  "main": "node_modules/@ctcstack/ctcdocs/worker/index.ts",
  "compatibility_date": "2026-07-30",
  "workers_dev": false,
  "preview_urls": false,
  "alias": {
    "ctcdocs-access-map": "./.ctcdocs/access-map.json",
  },
  "assets": {
    "directory": "./dist",
    "not_found_handling": "404-page",
    "html_handling": "auto-trailing-slash",
    "binding": "ASSETS",
    "run_worker_first": true,
  },
  "env": {
    "production": {
      "workers_dev": false,
      "preview_urls": false,
      "routes": [{ "pattern": "docs.example.com", "custom_domain": true }],
      "kv_namespaces": [{ "binding": "KB_STATE", "id": "<namespace ID>" }],
      "vars": { "GOOGLE_CLIENT_ID": "<client ID>.apps.googleusercontent.com" },
    },
  },
}
```

- `main` and the `ctcdocs-access-map` alias bundle the platform's Worker with
  the access map of the build it serves, so the two deploy and roll back
  together.
- `run_worker_first` sends every request to the Worker, including requests for
  files that exist.
- `workers_dev: false` and `preview_urls: false` leave the custom domain as the
  only address. Validation refuses anything else.
- `GOOGLE_CLIENT_ID` is not a secret, so it is a variable.

Each environment's secrets are set once, with the environment named:

```bash
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
```

| Secret                    | Value                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_SECRET`    | The OAuth client's secret, from [Google Workspace setup](GOOGLE_WORKSPACE_SETUP.md)         |
| `SESSION_SECRET`          | At least 32 random characters, for example `openssl rand -base64 48`; one per environment   |
| `SESSION_SECRET_PREVIOUS` | Optional. The secret being rotated out; see [Operations](OPERATIONS.md#credential-rotation) |

Machine keys are not secrets of the Worker but records in the KV namespace; see
[Machine keys](#machine-keys).

Without the client or the session secret the Worker admits no one and says the
site is not configured; it never falls open.

## The MCP server

With `mcp.enabled` in `site.config.json`
([ADR-041](ADR/041-agents-read-the-site-through-an-mcp-server-as-their-reader.md)),
the site Worker also serves `/mcp` and its OAuth routes, publishes each
document's Markdown to an R2 bucket, and searches it through AI Search. Each
environment needs two more resources:

| Piece                 | Binding        | What it holds                                                          |
| --------------------- | -------------- | ---------------------------------------------------------------------- |
| An R2 bucket          | `KB_DOCUMENTS` | `docs/<short ID>.md` per document, with its class as metadata; private |
| An AI Search instance | `KB_SEARCH`    | The index of that bucket                                               |

A store project (ADR-053) binds no `KB_DOCUMENTS`: its `KB_SEARCH` instance
indexes the content bucket's `md/**`, and the site's search needs it whether
MCP is on or not, with a Rate Limiting binding `SEARCH_LIMIT` that holds
each reader to a number of searches a minute; without either, the site's
search answers 503. See [An environment in the store](#an-environment-in-the-store).

The OAuth library keeps registered clients, grants and tokens, hashed, in the
environment's `KB_STATE` namespace, under prefixes of its own (`client:`,
`grant:`, `token:`). There is no separate namespace for it: validation refuses
an `OAUTH_KV` binding.

Create them once per environment. Validation refuses two environments that
share a bucket or an instance, since each one publishes its own build, and,
with MCP on, two that share a `KB_STATE` namespace, since each would honour
the other's tokens:

```bash
pnpm exec wrangler r2 bucket create example-docs-production-documents
```

The AI Search instance reads R2 with the account's AI Search service token.
Create it once per account under **AI Search → API tokens** in the dashboard,
then the instance:

```bash
pnpm exec wrangler ai-search create example-docs-production-search \
  --type r2 --source example-docs-production-documents --hybrid-search true \
  --custom-metadata class:text --custom-metadata title:text \
  --custom-metadata short_id:text
```

Then set its **Sync interval** to 15 minutes in the dashboard: a backstop for
a sync the Worker could not start. Do not enable the instance's public
endpoint, its MCP endpoint or a custom domain for it: the Worker is the only
way in, because only the Worker knows who is asking.

Add to `wrangler.jsonc`:

```jsonc
{
  "compatibility_flags": ["global_fetch_strictly_public"],
  "triggers": { "crons": ["*/5 * * * *"] },
  "env": {
    "production": {
      "kv_namespaces": [
        { "binding": "KB_STATE", "id": "<state namespace ID>" },
      ],
      "r2_buckets": [
        {
          "binding": "KB_DOCUMENTS",
          "bucket_name": "example-docs-production-documents",
        },
      ],
      "ai_search": [
        {
          "binding": "KB_SEARCH",
          "instance_name": "example-docs-production-search",
        },
      ],
    },
  },
}
```

- `global_fetch_strictly_public` lets the OAuth library read an assistant's
  client metadata document safely.
- The cron runs the Worker's publishing: every five minutes it compares the
  build's list of documents with what it last published and, when they
  differ, rewrites what changed and starts a sync. A deploy or a rollback
  reaches the bucket within five minutes, and search follows once the sync
  ends.
- A store project's site Worker has no cron, and validation refuses one: its
  publisher's cron keeps its bucket, its snapshot and its database.
- The directory Worker takes none of these.

The Google client needs nothing new: a connection signs in through the
existing `/auth/callback`. The deploy token needs nothing new either: deploying
a Worker with these bindings needs only the Worker permission it has.

## The state database

With `insights.enabled` in `site.config.json`
([ADR-051](ADR/051-content-health-shows-what-people-and-assistants-could-not-find.md)),
the site Worker records what is asked in a D1 database of its own
([ADR-050](ADR/050-the-worker-keeps-operational-state-in-one-d1-database.md)).
It holds records of use and the weekly reports, never a document, an access
decision or a reader's identity. Each environment needs its own:

```bash
pnpm exec wrangler d1 create example-docs-production-state
```

If Wrangler offers to add the binding for you, decline: add it to that
environment in `wrangler.jsonc` by hand, naming the platform's migrations, so
that `wrangler d1 migrations apply` finds them:

```jsonc
{
  "env": {
    "production": {
      "d1_databases": [
        {
          "binding": "KB_STATE_DB",
          "database_name": "example-docs-production-state",
          "database_id": "<ID wrangler d1 create printed>",
          "migrations_dir": "node_modules/@ctcstack/ctcdocs/worker/state/migrations",
        },
      ],
    },
  },
}
```

- Validation refuses insights without the database in every environment,
  two environments that share one, a binding that names other migrations,
  and, in an environment in Git, a bound database without the site Worker's
  five-minute cron, which deletes what is past its retention and makes the
  weekly report. In an environment in the store, the publisher's cron does
  both.
- The deploy workflow applies the migrations to the environment's database
  before it deploys the Worker, so the tables exist before anything writes
  to them. The deploy token needs D1 Edit for it
  ([below](#deploy-api-token)). Migrations are append-only: a rollback of
  the Worker runs on the newer schema.
- Without the migrations every record is dropped, and the Worker logs
  `state-write-failed` with "no such table". To apply them by hand:

  ```bash
  pnpm exec wrangler d1 migrations apply KB_STATE_DB --env production --remote
  ```

- D1 keeps deleted rows 30 days in Time Travel on Workers Paid; the
  documented retention of a record is `insights.retentionDays` plus those 30
  days.

Nothing else reads the database: the Worker writes it and answers admins from
it, and `ctcdocs-insights` reads it with a maintainer's own Wrangler login.

## An environment in the store

An environment whose content is in the store
([ADR-053](ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md))
is served by the store's site Worker, which reads its documents from a
content bucket, and the publisher writes them there. A Git project moving to
the store gives one environment other than production `"content": "store"`
and its `bucket` in `site.config.json` first; `fixtures/project` moves its
`staging` environment this way, and its files are the reference.

Each such environment needs, beside the site Worker's KV namespace and, with
insights on, its database:

| Piece                 | Where                                   | What it holds                                                                     |
| --------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| An R2 bucket          | `CONTENT` in both files                 | The environment's content, as the configured `bucket`; private                    |
| An AI Search instance | `KB_SEARCH` in both files               | The index of that bucket's `md/**`; the site searches it whether MCP is on or not |
| A Rate Limiting entry | `SEARCH_LIMIT` in `wrangler.jsonc`      | Each reader's site searches a minute                                              |
| The publisher Worker  | `wrangler.publisher.jsonc`, `PUBLISHER` | `<worker>-publisher-<environment>`, bound to the site as a service; no route      |
| A Workflow            | `PUBLISH` in `wrangler.publisher.jsonc` | `<worker>-publish-<environment>`, created by the publisher's deploy               |

```bash
pnpm exec wrangler r2 bucket create example-docs-staging-content
pnpm exec wrangler ai-search create example-docs-staging-content-search \
  --type r2 --source example-docs-staging-content --hybrid-search true \
  --custom-metadata class:text --custom-metadata title:text \
  --custom-metadata short_id:text --custom-metadata hash:text
```

Set the instance to index `md/**` only and its **Sync interval** to 15
minutes, and enable none of its public endpoints, as above.

In `wrangler.jsonc`, the environment binds the bucket as `CONTENT`, the
instance, its publisher as the `PUBLISHER` service and the `SEARCH_LIMIT`
rate limit, and binds no `KB_DOCUMENTS` bucket. In a Git project it also
names `"main": "node_modules/@ctcstack/ctcdocs/worker/store/index.ts"`: an
environment's `main` replaces the file's, so the others go on running the
gate. `alias` belongs to the whole file, so it names
`"ctcdocs-site-configuration": "./site.config.json"` beside the access map;
the gate does not read it. The site Worker has no cron.

`wrangler.publisher.jsonc` has an environment for exactly each environment in
the store, with the same bucket, instance, `KB_STATE` namespace and database
as the site, and the cron `*/5 * * * *`, which every such environment
requires. The cron runs the probe, which starts the environment's runs, the
directory refresh, which keeps the snapshot in `KB_STATE` (ADR-040), and the
database's upkeep: deleting expired records and the weekly report. The file
names `"ctcdocs-access-map": "./.ctcdocs/access-map.json"` among its
aliases, because the refresh reads the build's groups. Validation checks both
files against the configuration.

The directory Worker has no environment for it: `wrangler.directory.jsonc`
lists only the environments in Git, and a project with every environment in
the store has no such file, which validation refuses if it is there.

The publisher's one secret is the key of the service account that reads
Drive and, through the read-only admin role of
[Google Workspace setup](GOOGLE_WORKSPACE_SETUP.md#the-directory-reader), the
directory. It stays in Cloudflare:

```bash
pnpm exec wrangler secret put PUBLISHER_DRIVE_KEY \
  --config wrangler.publisher.jsonc --env staging
```

A project that keeps the directory reader apart puts that account's key into
the publisher's `DIRECTORY_KEY` secret too, and the refresh reads it instead:

```bash
pnpm exec wrangler secret put DIRECTORY_KEY \
  --config wrangler.publisher.jsonc --env staging < directory-reader.json
```

A moving environment's empty bucket is seeded from the repository's Git
manifest before its first publish, as
[ADR-053](ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md#migration)
describes:

```bash
pnpm exec wrangler r2 object put \
  example-docs-staging-content/state/seed.json \
  --file data/sync-manifest.json --content-type application/json --remote
```

## The directory Worker

`wrangler.directory.jsonc` deploys the scheduled Worker that keeps the
directory snapshot (ADR-040) of each environment in Git. It has no route, so the one credential it holds
is never in the Worker that parses readers' requests:

```jsonc
{
  "name": "example-docs-directory",
  "main": "node_modules/@ctcstack/ctcdocs/worker/directory/index.ts",
  "compatibility_date": "2026-07-30",
  "workers_dev": false,
  "preview_urls": false,
  "alias": {
    "ctcdocs-access-map": "./.ctcdocs/access-map.json",
  },
  "triggers": { "crons": ["*/10 * * * *"] },
  "env": {
    "production": {
      "workers_dev": false,
      "preview_urls": false,
      "kv_namespaces": [{ "binding": "KB_STATE", "id": "<namespace ID>" }],
    },
  },
}
```

Its name is the site Worker's with `-directory` appended, it binds the same
namespace in each environment in Git, and validation checks both. Its only secret is
the directory reader's service account key, as the JSON file Google issued:

```bash
pnpm exec wrangler secret put DIRECTORY_KEY --config wrangler.directory.jsonc --env production < directory-reader.json
```

Delete the file afterwards. The key exists in the secret and nowhere else.

## The Drive probe

In a project in Git, the directory Worker can also run the Drive probe, which
starts the sync when Drive changes (ADR-057). An environment in the store has
the publisher's probe instead. It is optional: without it, the sync runs on its
schedule only. With it, an edit reaches the site in about 15 to 20 minutes
instead of waiting for the next scheduled run.

Every five minutes it lists the Shared Drive the way the sync does, with a
token that can read metadata only, and fingerprints what the sync would
select. When the fingerprint has changed and Drive is still at the next tick,
or a change has waited twenty minutes, it dispatches the project's sync
workflow through a GitHub App, no sooner than thirty minutes after the last
run that succeeded, so a long editing session publishes in batches. It runs
one run at a time, adds up the Actions minutes each run is billed, and waits
longer, then stops, as the month's budget runs out. The schedule stays as the
backstop.

It runs in production only. Add to `wrangler.directory.jsonc` a migration for
its Durable Object and, in the production environment, its cron after the
directory's, the object's binding and its variables:

```jsonc
{
  // ...the directory Worker as above...
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Probe"] }],
  "env": {
    "production": {
      // ...workers_dev, preview_urls and kv_namespaces as above...
      "triggers": { "crons": ["*/10 * * * *", "*/5 * * * *"] },
      "durable_objects": {
        "bindings": [{ "name": "PROBE", "class_name": "Probe" }],
      },
      "vars": {
        "GOOGLE_DRIVE_ID": "<Shared Drive ID>",
        "GOOGLE_ROOT_FOLDER_ID": "<root folder ID>",
        "GOOGLE_IGNORED_FOLDER_IDS": "<the sync's ignored folder IDs, comma-separated>",
        "PROBE_GITHUB_APP_ID": "<the App's client ID>",
        "PROBE_GITHUB_INSTALLATION_ID": "<installation ID>",
        "PROBE_REPOSITORY": "<owner>/<project repository>",
        "PROBE_WORKFLOW": "sync.yml",
        "PROBE_REF": "main",
        "PROBE_MONTHLY_MINUTES": "600",
      },
    },
  },
}
```

The three Drive variables are the ones the sync workflow reads from its
environment, with the same values. Every sync run compares them and warns,
naming the variable, when the probe's differ: a probe that watches less than
the sync publishes misses changes. `PROBE_MONTHLY_MINUTES` is the share of the
organisation's Actions budget the probe may spend on syncs it starts; a sync
that publishes costs about twelve billed minutes. Validation checks that the
probe comes whole or not at all, and that no key is written into variables.
The probe runs only in the directory Worker, so a public deployment, which
has none, cannot run it yet.

**The Drive key.** The probe reads Drive as the service account the sync
uses, with a key of its own: the sync borrows the account in GitHub without
one. It asks Google only for
`https://www.googleapis.com/auth/drive.metadata.readonly`, but the key itself
can do whatever the account's membership allows, so treat it like the
directory key:

```bash
pnpm exec wrangler secret put PROBE_DRIVE_KEY --config wrangler.directory.jsonc --env production < drive-reader.json
```

**The GitHub App.** In the organisation's settings, create a GitHub App with
no webhook and one repository permission, **Actions: Read and write**. Install
it on the project repository only. Note its client ID and the installation's
ID (the number at the end of the installation's settings URL), and generate a
private key. GitHub issues PKCS#1; the Worker reads PKCS#8:

```bash
openssl pkcs8 -topk8 -nocrypt -in app.private-key.pem -out app.pkcs8.pem
pnpm exec wrangler secret put PROBE_GITHUB_KEY --config wrangler.directory.jsonc --env production < app.pkcs8.pem
```

Delete both key files afterwards. Each token the probe asks for is limited to
the one repository and to Actions, and lasts an hour.

**What it logs:** `probe` with the decision and its reason, the number of
items it read, the minutes spent this month and the run it started;
`probe-run-ended` with the run's billed minutes, and `cancelled` when GitHub
cancelled it, which is not counted as a failure; `probe-failed` with the stage
and HTTP status; `probe-run-released` when a run GitHub no longer knows, or one
not ended after six hours, is counted as failed at a run's usual twelve
minutes; `probe-run-unnamed` and
`probe-run-assumed` when GitHub accepted a dispatch without naming its run.
Never a file's name or a token. After three failures in a row, the decision's
reason is `backoff` until the wait ends or Drive changes.

## The KV namespace

Create one namespace per environment and put its ID in both files:

```bash
pnpm exec wrangler kv namespace create example-docs-production-state
```

The directory Worker, or in the store the publisher, writes the snapshot and
the pins; with MCP on, the site Worker writes the OAuth library's records; an
operator writes the machine keys. The deploy token below can do neither, so these commands, and
the KV commands in [Operations](OPERATIONS.md), run with a login or a token of
their own that has **Workers KV Storage** permission.

## Response headers

Cloudflare does not apply `_headers` to a response a Worker returns, so behind
the Worker the policy lives in the Worker:

| Response                                                       | `Cache-Control`                        |
| -------------------------------------------------------------- | -------------------------------------- |
| Fingerprinted scripts, styles and fonts under `/_astro/`       | `public, max-age=31556952, immutable`  |
| Pages                                                          | `private, no-cache`                    |
| Everything else the build holds: Markdown, images, search data | `private, max-age=60, must-revalidate` |
| Anything that depends on who asks: sign-in, `/_kb/*`, refusals | `no-store`                             |

Every response also carries `X-Robots-Tag: noindex, nofollow, noarchive`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and
`Strict-Transport-Security: max-age=31536000`. Markdown
is served as `text/markdown; charset=utf-8` and `llms.txt` as
`text/plain; charset=utf-8`, because a static build discards the type an
endpoint set and a browser without a charset corrupts every non-ASCII
character. Every HTML page carries a Content Security Policy admitting the
site's own scripts, the inline scripts the build hashed, fonts inlined as
`data:`, the PDF `<object>` of the site's own files, frames from Google Drive's
player for recordings (ADR-047), and nothing else.

A page is checked with the Worker every time it is shown — usually a short
`304` — so a page read before signing out is not shown from the browser's cache
after it. Other content keeps a short private lifetime, so back-and-forth
navigation reuses it while a revoked reader or an updated document is stale for
a minute at most. Generated images and search data are never immutable, because they can
contain internal content.

`public/_headers` is still validated against the declared visibility, and still
governs a wholly public deployment, which has no Worker; a public environment
of a gated deployment gets the charset, `nosniff` and fingerprinted-asset
headers from the Worker. A gated deployment has no `public/_redirects`:
validation refuses one, because the asset store would apply it before the
Worker's decision, and the Worker refuses any redirect the store answers with.

Starlight prefetches internal links; the preset changes the strategy from
`hover` to `tap`, so a pointer crossing the sidebar does not fetch pages.
Keep **Disable cache** cleared when inspecting caching in browser developer
tools.

## Machine keys

The smoke test, and any agent a team runs, read the site with a machine key
rather than a browser session. A key belongs to the environment that issued
it, has a name, an owner, the groups it reads as and an expiry of at most 90
days, and is never an administrator. Issue one with:

```bash
pnpm exec ctcdocs-machine-key --name smoke --owner ops@example.com --days 90
```

The command prints the key once and a record. The deployment keeps only the
records, which hold the keys' hashes, as one JSON list under the key
`machine-keys` in the environment's KV namespace; adding, listing and revoking
them is in [Operations](OPERATIONS.md#machine-keys). They live in KV rather
than in a Worker secret because a rollback restores a version's secrets, and
would bring a revoked key back. A smoke key needs no group: it reads what
every member reads.

Never put a key in the Astro bundle, Wrangler configuration, repository
variables, workflow artifacts or documentation.

## Deploy API token

Create a dedicated Cloudflare API token for each deployment environment. Start
from the **Edit Cloudflare Workers** template, then:

- restrict it to the project's account and zone;
- keep Worker script deployment and the Worker route or custom-domain
  permission the committed route needs;
- **remove Workers KV Storage**. Deploying a Worker with a KV binding does not
  need it, and without it the token cannot write the snapshot or mint a
  machine key.
- **with insights on (ADR-051), add Account → D1 → Edit**. The deploy
  workflow applies the state database's migrations with this token before it
  deploys the Worker, and a token without it stops every deployment there.
  Without insights, leave it out.

D1 Edit cannot be kept to one database: it reaches every D1 database in the
account, and with it the records of use, query text included, that only
admins read on the site. Keep the token where the deploy credentials already
are, in its `<environment>-deploy` environment, and give it to nothing else.

**Before turning insights on in a deployment that already has tokens**, edit
each environment's deploy token in the Cloudflare dashboard (**My Profile → API
Tokens → Edit**) and add the D1 permission. The token's value does not change,
so the GitHub secret stays as it is. Then create and bind the database, and
turn insights on: the next deployment migrates it.

Do not grant Access, broad DNS administration, account administration, or
access to unrelated accounts and zones. Store each token only as
`CLOUDFLARE_API_TOKEN` in its matching `<environment>-deploy` GitHub
environment, with the non-secret account ID as a variable.

## Moving a deployment off Cloudflare Access

A deployment that stood behind an Access application moves in this order, so
there is no moment when content is served unprotected:

1. Set up the Google client, the directory reader, the namespace, both Workers'
   configuration, every secret above and the smoke key's record. Add
   `CTCDOCS_MACHINE_KEY` to the smoke environment beside the Access service
   token; the smoke test sends both.
2. Deploy the directory Worker, put its key, and wait for its first refresh:
   `pnpm exec wrangler tail example-docs-directory-production` shows
   `directory-refreshed`. With no snapshot the site Worker admits no session.
3. Deploy the site normally. Access still stands in front; readers sign in
   twice for a moment, once to Access and once to the site.
4. Sign in as a member, as a member of a restricted group and as an admin;
   check `/_kb/status` as the admin.
5. Delete the Access application and its service token, and remove
   `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from the smoke
   environment.
6. Run the deployment again, so the smoke test proves the boundary with the
   Worker alone, and add the scheduled anonymous probe.

Never roll back to a version deployed before step 3 once Access is gone: it
serves everything to everyone. The rollback workflow refuses any version
without the gate's mark.

## Verification

Before and after a deployment the smoke test requires, of a private
environment:

- anonymous denial — 401, or a redirect to `/auth/sign-in` — for the home
  page, raw Markdown, the Pagefind runtime, the agent index and a missing
  route; the brand icons alone are served to anyone (ADR-052);
- machine-key admission to the home page and to the Markdown of a document
  every member may read, with `noindex` metadata, the private cache policy and
  the Markdown content type;
- the Pagefind runtime, the agent index, the favicon, a restrictive
  `robots.txt` and the custom 404 page, read with the key.

`ctcdocs-verify-gate` checks every built file against its class before the
deployment, without a network. `project-probe.yml` repeats the anonymous
checks on a schedule.

In the Cloudflare dashboard, also verify:

- the only wiki domains are the configured ones;
- `workers.dev` routes and Preview URLs are disabled for every Worker;
- in Git, the directory Worker has no route and a ten-minute cron trigger; in
  the store, the publisher has no route and a five-minute cron trigger, and
  the site Worker has none;
- there is no public Pages project, GitHub Pages site, or legacy Worker route.

## Official references

- [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/)
- [Static Assets: run the Worker first](https://developers.cloudflare.com/workers/static-assets/binding/#run_worker_first)
- [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Workers authorization and bindings](https://developers.cloudflare.com/workers/authorization/workers/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Workers Preview URLs](https://developers.cloudflare.com/workers/versions-and-deployments/preview-urls/)
