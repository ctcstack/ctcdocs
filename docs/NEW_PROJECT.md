# Setting up a CTCDocs site

Follow this page from top to bottom. At the end you have a private
documentation site built from a Google Shared Drive:

- people sign in with their Google Workspace account and read only what their
  groups may read;
- an edit in Drive reaches the site in about ten minutes, with nothing to run;
- AI assistants (Claude, ChatGPT, Cursor and others) can read the site as the
  person who connects them;
- admins see every Monday what people searched for and did not find.

The site keeps its content in the store
([ADR-053](ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md)):
documents go from Drive straight to a Cloudflare R2 bucket, and the repository
holds only configuration. A site that keeps its content in Git instead is set up
as [Setting up a site in Git](NEW_PROJECT_GIT.md) describes; choose the store
unless you have a reason not to.

Every value you collect is in [The values sheet](#the-values-sheet), with
where it goes.

Versions are never pinned here: install the platform's latest release, and the
packages it needs within the ranges that release declares (C.1). Before you
start, read the release's entry in the
[changelog](https://github.com/ctcstack/ctcdocs/blob/main/CHANGELOG.md): an
**Upgrade** note there overrides this page.

## Who and what you need

People, or one person with all of these:

| Role                                                                                | What they do here                                              |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Google Workspace super administrator**                                            | One custom admin role, and creating groups (A.5–A.7)           |
| **Someone who can create a Google Cloud project** inside the Workspace organization | The project, its service account, the sign-in client (A.2–A.4) |
| **Manager of the Shared Drive**                                                     | Adds one service account as a Viewer (A.3)                     |
| **Admin of the Cloudflare account**                                                 | Whose DNS serves the domain the site will live on (Part B)     |
| **Admin of the GitHub organization or account**                                     | A private repository and its environments (Part E)             |

On the computer that sets it up:

- Node.js 22 (22.12 or newer) with Corepack, which it ships;
- the `gcloud` command-line tool, signed in;
- `git` and `openssl`.

The Cloudflare account needs the **Workers Paid** plan: every request to the
site passes through the sign-in, and the free plan's daily limit is too small.

## The names

Choose three values; every other name is made from the Worker name.

| Decision     | Example            | Rules                                                     |
| ------------ | ------------------ | --------------------------------------------------------- |
| Site address | `docs.example.com` | A name on a domain in your Cloudflare account, not in use |
| Worker name  | `example-docs`     | Lowercase letters, digits and hyphens; short              |
| Repository   | `your-org/docs`    | Private                                                   |

With the Worker name `example-docs`, the names are:

| What                     | Name                                     |
| ------------------------ | ---------------------------------------- |
| Site Worker              | `example-docs-production`                |
| Publisher Worker         | `example-docs-publisher-production`      |
| Publishing Workflow      | `example-docs-publish-production`        |
| R2 bucket                | `example-docs-production-content`        |
| AI Search instance       | `example-docs-production-content-search` |
| KV namespace, site state | `example-docs-production-state`          |
| D1 database              | `example-docs-production-state`          |
| Google Cloud project     | `example-docs-platform`                  |
| Service account          | `docs-publisher`                         |
| Admin group              | `docs-admins@example.com`                |
| GitHub environments      | `production-deploy`, `production-smoke`  |

Wrangler adds `-production` to each Worker's name itself; the files name only
`example-docs` and `example-docs-publisher`.

## The values sheet

Fill it in as you go. Keep secret values in a password manager, never in the
repository, a chat or an email.

| #   | Value                   | Example                                       | Secret | Step  | It goes to                                                                                       |
| --- | ----------------------- | --------------------------------------------- | ------ | ----- | ------------------------------------------------------------------------------------------------ |
| 1   | Site address            | `docs.example.com`                            |        | Names | `site.config.json` (as `https://…`); `wrangler.jsonc` route; the redirect URI in A.4             |
| 2   | Worker name             | `example-docs`                                |        | Names | `site.config.json` → `deployment.workerName`; the names of both Workers                          |
| 3   | Workspace domains       | `example.com`                                 |        | A.1   | `site.config.json` → `signIn.workspaceDomains`                                                   |
| 4   | Google Cloud project ID | `example-docs-platform`                       |        | A.2   | the commands of Part A                                                                           |
| 5   | Shared Drive ID         | `0AbCdEfGhIjKlUk9PVA`                         |        | A.3   | `wrangler.publisher.jsonc` → `GOOGLE_DRIVE_ID`                                                   |
| 6   | Root folder ID          | `1aBcDeFgHiJkLmNoPqRsTuVwXyZ012345`           |        | A.3   | `wrangler.publisher.jsonc` → `GOOGLE_ROOT_FOLDER_ID`; `site.config.json` → the first access rule |
| 7   | Publisher key file      | `~/publisher-key.json`                        | yes    | A.3   | publisher secret `PUBLISHER_DRIVE_KEY` (D.3), then a password manager; delete the file           |
| 8   | OAuth client ID         | `123456789012-abc.apps.googleusercontent.com` |        | A.4   | `wrangler.jsonc` → `GOOGLE_CLIENT_ID`                                                            |
| 9   | OAuth client secret     | `GOCSPX-…`                                    | yes    | A.4   | site secret `GOOGLE_CLIENT_SECRET` (D.3)                                                         |
| 10  | Admin group             | `docs-admins@example.com`                     |        | A.6   | `site.config.json` → `access.admins`                                                             |
| 11  | Cloudflare account ID   | `0123456789abcdef0123456789abcdef`            |        | B.1   | GitHub `production-deploy` → variable `CLOUDFLARE_ACCOUNT_ID`; your `.env`                       |
| 12  | Cloudflare deploy token | `…`                                           | yes    | B.2   | GitHub `production-deploy` → secret `CLOUDFLARE_API_TOKEN`; your `.env`                          |
| 13  | State KV namespace ID   | 32 hex characters                             |        | B.3   | `wrangler.jsonc`, `wrangler.publisher.jsonc` → `KB_STATE`                                        |
| 14  | D1 database ID          | a UUID                                        |        | B.4   | `wrangler.jsonc`, `wrangler.publisher.jsonc` → `KB_STATE_DB`                                     |
| 15  | Session secret          | made by `openssl`                             | yes    | D.3   | site secret `SESSION_SECRET`; nowhere else                                                       |
| 16  | Smoke key               | `kbk_…`                                       | yes    | E.1   | GitHub `production-smoke` → secret `CTCDOCS_MACHINE_KEY`; your `.env`                            |
| 17  | Platform release        | the latest, installed in C.1                  |        | C.1   | `package.json`                                                                                   |
| 18  | Platform release commit | 40 hex characters                             |        | E.3   | every `uses: ctcstack/ctcdocs/…@` line in `.github/workflows/`                                   |

## Part A. Google

### A.1 Workspace domains (row 3)

In the **Admin console → Account → Domains → Manage domains**, note the primary
domain and every secondary domain people's addresses use. Someone whose
address is on a domain you leave out cannot sign in.

### A.2 The Google Cloud project (row 4)

Create a project **inside the Workspace organization** (the sign-in client in
A.4 can be Internal only there), then turn on the APIs the site uses:

```bash
gcloud projects create example-docs-platform --organization=ORGANIZATION_ID
gcloud config set project example-docs-platform
gcloud services enable drive.googleapis.com docs.googleapis.com \
  admin.googleapis.com groupssettings.googleapis.com
```

The organization ID is in the Cloud console under **IAM & Admin → Settings**,
or from `gcloud organizations list`.

The service account below has a key. If Google refuses to create it, the
organization forbids keys by default: an organization policy administrator
turns off **Disable service account key creation**
(`iam.disableServiceAccountKeyCreation`) for this project only, under
**IAM & Admin → Organization policies**.

### A.3 The Drive reader (rows 5, 6, 7)

The publisher reads the Shared Drive with this account and, once A.5 gives it
a role, who is in which group. It can read and nothing else.

1. Create the account and its key. The key is written outside the repository,
   so it can never be committed:

   ```bash
   gcloud iam service-accounts create docs-publisher \
     --display-name="Docs publisher (read-only Drive and groups)"
   gcloud iam service-accounts keys create ~/publisher-key.json \
     --iam-account=docs-publisher@example-docs-platform.iam.gserviceaccount.com
   ```

2. In Google Drive, open the Shared Drive → **Manage members** → add
   `docs-publisher@example-docs-platform.iam.gserviceaccount.com` as
   **Viewer**. Never more. If Drive refuses, the Workspace blocks sharing
   outside the organization: an admin allows it for this one address.
3. Open the Shared Drive in the browser: the part of the address after
   `/drive/folders/` is row 5. Open the folder whose contents become the site:
   the same part of its address is row 6. It can be the Drive's top level, or
   a folder such as `Published` inside it.

Give the account no project role and no domain-wide delegation.

### A.4 The sign-in client (rows 8, 9)

In the same project, open **Google Auth Platform**:

1. **Branding**: the app name people see when they sign in, and a support
   address.
2. **Audience**: **Internal**. If Internal is not offered, the project is not
   inside the organization: go back to A.2.
3. **Data access**: `openid` and `email`. Nothing else, unless Drive decides
   who reads: then see
   [Google Workspace setup](GOOGLE_WORKSPACE_SETUP.md#when-drive-decides-who-reads).
4. **Clients → Create client**: type **Web application**. Under **Authorized
   redirect URIs** add `https://docs.example.com/auth/callback` (row 1 with
   `/auth/callback`). No JavaScript origin is needed. Create it.
5. Copy the **Client ID** (row 8) and the **Client secret** (row 9).

### A.5 The directory reader role

Every five minutes the publisher reads who is in which group, with the account
of A.3.

1. The **super administrator** opens **Admin console → Account → Admin roles →
   Create new role**, names it `Docs directory reader`, and under **Admin API
   privileges** ticks only **Users → Read** and **Groups → Read**.
2. On that role: **Assign service accounts** → enter
   `docs-publisher@example-docs-platform.iam.gserviceaccount.com` → **Add** →
   **Assign role**.

No domain-wide delegation, no other role.

A project that keeps the directory reader in an account of its own sets that
account's key as the publisher's secret `DIRECTORY_KEY` instead
([Google Workspace setup](GOOGLE_WORKSPACE_SETUP.md#the-directory-reader)).

### A.6 The admin group (row 10)

In the **Admin console → Directory → Groups** (or Google Groups), create
`docs-admins@example.com` and add the people who run the site, **one by one**.
In its settings:

- **Who can join the group**: only invited users;
- **Allow members outside your organization**: off.

Its members read every document and the site's admin pages. A group that lets
anyone join, has outside members, or holds another group admits no one: the
site reads those settings and refuses rather than guesses.

### A.7 Groups for closed folders (optional)

Without them, everyone who can sign in reads every published document. To
close a folder to a group, create the group with the same settings as A.6 and
note the folder's ID (its Drive address after `/drive/folders/`). The rule
goes into `site.config.json` in C.2.

## Part B. Cloudflare

Before you start: the domain uses Cloudflare DNS, the site address has no DNS
record yet (the first deploy creates it), the account is on **Workers Paid**,
and **your domain → SSL/TLS → Edge Certificates → Always Use HTTPS** is on.

### B.1 The account ID (row 11)

It is on the right of the domain's **Overview** page.

### B.2 The deploy token (row 12)

**My Profile → API Tokens → Create Token → Edit Cloudflare Workers → Use
template**, then:

- **Account Resources**: your account; **Zone Resources**: your domain;
- **delete the Workers KV Storage line**: deploying does not need it, and
  without it the token cannot change who may read the site;
- **add Account → D1 → Edit**: each deployment applies the database's
  migrations with it.

Create it. The token is row 12. Keep it only in GitHub and your `.env`.

### B.3 The KV namespace (row 13)

The commands from here on run in the repository of Part C with your own
Wrangler login (`pnpm exec wrangler login`), which can create resources; the
deploy token cannot. Create the repository first (C.1) if you have not.

```bash
pnpm exec wrangler kv namespace create example-docs-production-state
```

It prints its ID: row 13. When Wrangler offers to add a binding to your
configuration, decline: the files of C.3 already hold it.

### B.4 The database (row 14)

```bash
pnpm exec wrangler d1 create example-docs-production-state
```

It prints the ID: row 14. Decline the offer to add the binding.

### B.5 The bucket and its search

```bash
pnpm exec wrangler r2 bucket create example-docs-production-content
```

AI Search reads the bucket with the account's AI Search service token. Once
per account, create it in the dashboard under **AI Search → API tokens**. Then
create the instance:

```bash
pnpm exec wrangler ai-search create example-docs-production-content-search \
  --type r2 --source example-docs-production-content --hybrid-search true \
  --custom-metadata class:text --custom-metadata title:text \
  --custom-metadata short_id:text --custom-metadata hash:text
```

In the dashboard, open the instance and set:

- **Path filter / include**: `md/**` only;
- **Sync interval**: 15 minutes (a backstop: the publisher starts a sync after
  every publish);
- the public endpoint, the MCP endpoint and any custom domain: **off**. The
  site Worker is the only way in, because only it knows who is asking.

## Part C. The repository

### C.1 Create it (row 17)

1. Create a **private** repository on GitHub and clone it.
2. Pin pnpm 12 (12.14 at least: older ones lack the settings below) and
   Node 22:

   ```bash
   npm init -y
   corepack use pnpm@12
   npm pkg set type=module
   npm pkg set private=true --json
   npm pkg set engines.node='>=22.12.0 <23' engines.pnpm='>=12.14.0 <13'
   printf '22\n' > .node-version
   ```

3. Create `pnpm-workspace.yaml`. Copy its `overrides` and `auditConfig` from
   the platform's own
   [`pnpm-workspace.yaml`](https://github.com/ctcstack/ctcdocs/blob/main/pnpm-workspace.yaml)
   at the release you install: they keep the dependency audit in CI green.

   ```yaml
   allowBuilds:
     esbuild: true
     sharp: true
     workerd: true

   saveExact: true
   engineStrict: true
   strictPeerDependencies: true

   # The platform's releases are installed as soon as they are out; everything
   # else waits out pnpm's minimum release age.
   minimumReleaseAgeExclude:
     - '@ctcstack/*'

   # overrides: and auditConfig: copied from the platform's pnpm-workspace.yaml
   ```

4. Install the platform's latest release (row 17), then Astro, Starlight,
   sharp, Playwright and Prettier within the ranges it declares as peers, and
   the latest tools:

   ```bash
   pnpm add @ctcstack/ctcdocs@latest @ctcstack/ctcdocs-sync@latest
   peers() { node -p "const p = require('./node_modules/@ctcstack/ctcdocs/package.json').peerDependencies; process.argv.slice(1).map((n) => n + '@' + p[n]).join(' ')" "$@"; }
   pnpm add $(peers astro @astrojs/starlight sharp)
   pnpm add -D $(peers @playwright/test prettier) @astrojs/check eslint typescript wrangler
   ```

   If pnpm refuses a peer, or a tool's new major version breaks the build,
   use the version the platform tests with: from
   [`fixtures/project/package.json`](https://github.com/ctcstack/ctcdocs/blob/main/fixtures/project/package.json)
   or the platform's root `package.json`, at the release's tag.

5. Copy these files from
   [`fixtures/project/`](https://github.com/ctcstack/ctcdocs/tree/main/fixtures/project)
   in the platform repository, unchanged:

   ```text
   eslint.config.js
   prettier.config.mjs
   tsconfig.json
   .prettierignore
   .gitleaks.toml
   public/robots.txt
   public/_headers
   src/content.config.ts
   src/styles/brand.css
   ```

   Then add the rules for credentials typed into documents to the end of
   `.gitleaks.toml`, as
   [Secret scanning](SECRET_SCANNING.md#adding-the-rules-to-a-project)
   describes, and add `pnpm-lock.yaml` as the last line of `.prettierignore`.

6. Create these files with exactly this content.

   `.gitignore`:

   ```text
   node_modules/
   .astro/
   dist/
   .ctcdocs/
   .wrangler/
   .env
   .dev.vars
   test-results/
   playwright-report/
   ```

   `.gitleaksignore`, which the publisher reads and which may stay empty:

   ```text
   # Findings the secret scan may ignore; see the platform's SECRET_SCANNING.md.
   ```

   `astro.config.mjs`:

   ```js
   import { ctcdocsConfig } from '@ctcstack/ctcdocs/config';
   import { defineConfig } from 'astro/config';

   import siteConfig from './site.config.json' with { type: 'json' };

   // The content is in the store: the site Worker draws the navigation and
   // answers the redirects from the bucket, so the build has neither.
   export default defineConfig(
     ctcdocsConfig({ siteConfig, sidebar: [], redirects: {} }),
   );
   ```

   `src/content/docs/about.md`, the one page the repository holds; edit it to
   say what the site is for:

   ```markdown
   ---
   title: About
   description: What this site holds and how to fix or add a document
   ---

   Every document here is published from our Google Shared Drive. To fix a
   document, edit it in Drive: the site follows within about ten minutes.
   ```

7. Add your logo as `public/favicon.svg` (and, if it needs one,
   `public/favicon-dark.svg` for dark mode, named in `brand.faviconDarkPath`),
   and set your accent colors in `src/styles/brand.css`.
8. Add these scripts to `package.json`. The platform's workflows call them by
   name:

   ```json
   "scripts": {
     "dev": "astro dev",
     "build": "astro check && astro build",
     "format:check": "prettier --check .",
     "lint": "eslint .",
     "validate": "ctcdocs-sync validate",
     "test:gate": "ctcdocs-verify-gate",
     "deploy:dry-run": "wrangler deploy --env production --dry-run && wrangler deploy --config wrangler.publisher.jsonc --env production --dry-run",
     "verify": "pnpm format:check && pnpm lint && pnpm validate && pnpm build && pnpm test:gate && pnpm deploy:dry-run"
   }
   ```

### C.2 `site.config.json` (rows 1, 2, 3, 6, 10)

```json
{
  "signIn": {
    "workspaceDomains": ["example.com"]
  },
  "mcp": {
    "enabled": true
  },
  "insights": {
    "enabled": true
  },
  "access": {
    "admins": ["docs-admins@example.com"],
    "rules": [
      {
        "folder": "ROW-6",
        "label": "Published",
        "readers": ["*"]
      }
    ]
  },
  "brand": {
    "name": "Example Corp",
    "siteTitle": "Example Docs",
    "siteDescription": "Example Corp's internal documentation",
    "faviconPath": "/favicon.svg"
  },
  "deployment": {
    "workerName": "example-docs",
    "environments": {
      "production": {
        "url": "https://docs.example.com",
        "visibility": "private",
        "bucket": "example-docs-production-content"
      }
    }
  },
  "home": {
    "lede": "Every document here is published from our Google Shared Drive and is read-only."
  },
  "navigation": {
    "landingDocumentTitles": ["Overview", "README", "About"],
    "sectionIndexPages": true
  },
  "sync": {
    "generatedBy": "EXAMPLE DOCS SYNC",
    "commitBotName": "example-docs-sync[bot]",
    "defaultLocale": "en"
  },
  "content": {
    "mode": "store"
  }
}
```

- `"readers": ["*"]` on the root folder means everyone who can sign in. A
  folder without a rule on it or above it is closed to all but the admin
  group, so this first rule opens everything a narrower rule does not close.
- To close a folder (A.7), add a rule after it:
  `{ "folder": "FOLDER-ID", "label": "Finance", "readers": ["finance@example.com"] }`.
  `label` is the folder's name, for you; the site warns when it no longer
  matches.
- `mcp` lets AI assistants read the site; `insights` records what people and
  assistants searched for, kept 90 days and shown only to admins. Read
  [what is recorded](CONFIGURATION.md#what-people-and-assistants-could-not-find)
  and turn it off with `"enabled": false` if you do not want it.

Every other key is in [Configuration](CONFIGURATION.md).

### C.3 The two Wrangler files (rows 1, 2, 5, 6, 8, 13, 14)

Replace every `ROW-…` with the sheet's value and every `example-docs` with
your Worker name.

`wrangler.jsonc`, the site:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "example-docs",
  "main": "node_modules/@ctcstack/ctcdocs/worker/store/index.ts",
  "compatibility_date": "2026-07-30",
  "compatibility_flags": ["global_fetch_strictly_public"],
  "workers_dev": false,
  "preview_urls": false,
  "alias": {
    "ctcdocs-access-map": "./.ctcdocs/access-map.json",
    "ctcdocs-site-configuration": "./site.config.json",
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
      "kv_namespaces": [{ "binding": "KB_STATE", "id": "ROW-13" }],
      "r2_buckets": [
        {
          "binding": "CONTENT",
          "bucket_name": "example-docs-production-content",
        },
      ],
      "ai_search": [
        {
          "binding": "KB_SEARCH",
          "instance_name": "example-docs-production-content-search",
        },
      ],
      "services": [
        {
          "binding": "PUBLISHER",
          "service": "example-docs-publisher-production",
        },
      ],
      "ratelimits": [
        {
          "name": "SEARCH_LIMIT",
          "namespace_id": "1001",
          "simple": { "limit": 30, "period": 60 },
        },
      ],
      "d1_databases": [
        {
          "binding": "KB_STATE_DB",
          "database_name": "example-docs-production-state",
          "database_id": "ROW-14",
          "migrations_dir": "node_modules/@ctcstack/ctcdocs/worker/state/migrations",
        },
      ],
      "vars": { "GOOGLE_CLIENT_ID": "ROW-8" },
    },
  },
}
```

`namespace_id` of the rate limit is a number of your choice, unused by any
other Worker in the account. The site has no cron: the publisher runs the
schedule.

`wrangler.publisher.jsonc`, the publisher:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "example-docs-publisher",
  "main": "node_modules/@ctcstack/ctcdocs/worker/publisher/index.ts",
  "compatibility_date": "2026-07-30",
  "compatibility_flags": ["nodejs_compat"],
  "workers_dev": false,
  "preview_urls": false,
  // A document's conversion may take more than the default 30 seconds of CPU.
  "limits": { "cpu_ms": 300000 },
  "alias": {
    "ctcdocs-access-map": "./.ctcdocs/access-map.json",
    "ctcdocs-site-configuration": "./site.config.json",
    "ctcdocs-gitleaks-configuration": "./.gitleaks.toml",
    "ctcdocs-gitleaks-ignore": "./.gitleaksignore",
    "shiki/langs": "./node_modules/@ctcstack/ctcdocs/worker/publisher/render/shiki-languages.ts",
    "shiki/themes": "./node_modules/@ctcstack/ctcdocs/worker/publisher/render/shiki-themes.ts",
    "shiki/engine/oniguruma": "./node_modules/@ctcstack/ctcdocs/worker/publisher/render/shiki-oniguruma.ts",
    "shiki/wasm": "./node_modules/@ctcstack/ctcdocs/worker/publisher/render/shiki-oniguruma.ts",
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["PublisherProbe"] }],
  "env": {
    "production": {
      "workers_dev": false,
      "preview_urls": false,
      // Every five minutes the probe looks at Drive and starts a publish,
      // the groups are read, and the database's expired records are deleted.
      "triggers": { "crons": ["*/5 * * * *"] },
      // The site's namespace, where the groups that were read are kept.
      "kv_namespaces": [{ "binding": "KB_STATE", "id": "ROW-13" }],
      "r2_buckets": [
        {
          "binding": "CONTENT",
          "bucket_name": "example-docs-production-content",
        },
      ],
      "ai_search": [
        {
          "binding": "KB_SEARCH",
          "instance_name": "example-docs-production-content-search",
        },
      ],
      "workflows": [
        {
          "name": "example-docs-publish-production",
          "binding": "PUBLISH",
          "class_name": "Publish",
        },
      ],
      "durable_objects": {
        "bindings": [{ "name": "PROBE", "class_name": "PublisherProbe" }],
      },
      "d1_databases": [
        {
          "binding": "KB_STATE_DB",
          "database_name": "example-docs-production-state",
          "database_id": "ROW-14",
        },
      ],
      "version_metadata": { "binding": "CF_VERSION_METADATA" },
      "vars": {
        "GOOGLE_DRIVE_ID": "ROW-5",
        "GOOGLE_ROOT_FOLDER_ID": "ROW-6",
        "GOOGLE_IGNORED_FOLDER_IDS": "",
      },
    },
  },
}
```

`GOOGLE_IGNORED_FOLDER_IDS` takes comma-separated IDs of folders under the
root to leave out, such as drafts. The cron, the `KB_STATE` namespace and the
database are required, and must be the site's own; `pnpm validate` says so if
they are not.

### C.4 Check and commit

```bash
pnpm exec prettier --write .
pnpm validate
pnpm build
pnpm test:gate
pnpm deploy:dry-run
git add -A && git commit -m "Set up the documentation site" && git push
```

`pnpm validate` names any value that does not match between
`site.config.json` and the Wrangler files. It says the project has never
synchronized: that is right for a store project, which keeps no documents in
the repository.

## Part D. The first deploy

The automatic deployment checks the live site before it deploys, so the first
deploy is made from your computer.

### D.1 `.env`

Create `.env` in the repository (Git ignores it):

```text
CLOUDFLARE_ACCOUNT_ID=ROW-11
CLOUDFLARE_API_TOKEN=ROW-12
```

### D.2 Deploy the two Workers

In this order: the site binds the publisher, and the database's tables must
exist before anything writes to them.

```bash
pnpm build
pnpm exec wrangler d1 migrations apply KB_STATE_DB --env production --remote
pnpm exec wrangler deploy --config wrangler.publisher.jsonc --env production
pnpm exec wrangler deploy --env production --tag ctcdocs-gate-v1
```

The site answers now, and says sign-in is not configured. That is expected.

### D.3 The secrets (rows 7, 9, 15)

The first command asks you to paste row 9:

```bash
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
openssl rand -base64 48 | pnpm exec wrangler secret put SESSION_SECRET --env production
pnpm exec wrangler secret put PUBLISHER_DRIVE_KEY --config wrangler.publisher.jsonc --env production < ~/publisher-key.json
```

Then put `~/publisher-key.json` into the password manager (a reinstall needs
it) and delete the file:

```bash
rm ~/publisher-key.json
```

### D.4 Watch the first runs

Follow the publisher with `pnpm exec wrangler tail
example-docs-publisher-production`:

- Within five minutes it reads the groups: it shows `directory-refreshed`.
- Within about ten minutes its probe starts the first publish: it shows
  `publish-requested`, then `probe` with `"action":"dispatch"`. The publish
  exports every document, so it takes about two seconds a document. Until it
  ends, the site answers 503 for a document.

## Part E. GitHub

### E.1 The smoke key (row 16)

After every deployment an automatic check reads the site with this key, as a
member with no group.

1. Run:

   ```bash
   pnpm exec ctcdocs-machine-key --name smoke --owner you@example.com --days 90
   ```

   It prints the key (row 16) once, then a record.

2. In Cloudflare, **Storage & databases → Workers KV →
   `example-docs-production-state` → KV Pairs**, add the key `machine-keys`
   with the record inside square brackets as its value:

   ```json
   [
     {
       "name": "smoke",
       "owner": "you@example.com",
       "hash": "…",
       "groups": [],
       "expires": "…"
     }
   ]
   ```

3. Add `CTCDOCS_MACHINE_KEY=ROW-16` to your `.env`, and check the site with
   it:

   ```bash
   node --env-file-if-exists=.env node_modules/.bin/ctcdocs-access-smoke --post-deploy
   ```

   It needs the first publish to have ended (D.4). When it says that search
   did not find a document, the index is still being filled: run it again in
   a few minutes.

The key expires after 90 days; renewing it is in
[Operations](OPERATIONS.md#machine-keys).

### E.2 Environments

**Settings → Environments**: create two. In each, under **Deployment
branches**, allow `main` only.

| Environment         | Variables               | Secrets                |
| ------------------- | ----------------------- | ---------------------- |
| `production-deploy` | `CLOUDFLARE_ACCOUNT_ID` | `CLOUDFLARE_API_TOKEN` |
| `production-smoke`  | none                    | `CTCDOCS_MACHINE_KEY`  |

If the repository is not in the `ctcstack` organization, GitHub passes it no
environment secret through `secrets: inherit`. Create the environments all
the same, for their branch rule, but put both secrets under **Settings →
Secrets and variables → Actions → Repository secrets** and
`CLOUDFLARE_ACCOUNT_ID` under **Repository variables**. Then, in
`deploy.yml` and `rollback.yml` below, replace `secrets: inherit` with the
secrets by name, as [Deployment](DEPLOYMENT.md#environments-are-a-projects-choice)
shows.

### E.3 Workflows (row 18)

The release commit of the version C.1 installed is row 18:

```bash
v=$(node -p "require('./node_modules/@ctcstack/ctcdocs/package.json').version")
git ls-remote https://github.com/ctcstack/ctcdocs "refs/tags/v$v^{}" | cut -f1
```

Create these four files with it in place of `ROW-18`.

`.github/workflows/ci.yml`, which checks every pull request:

```yaml
name: Verification
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
  schedule:
    - cron: '23 4 * * 1'
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: verification-${{ github.ref }}
  cancel-in-progress: true
jobs:
  verify:
    if: github.event_name != 'pull_request' || !github.event.pull_request.draft
    uses: ctcstack/ctcdocs/.github/workflows/project-ci.yml@ROW-18
    permissions:
      contents: read
```

`.github/workflows/deploy.yml`, which deploys every merge to `main`:

```yaml
name: Production deployment
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: production-deploy
  cancel-in-progress: false
jobs:
  verify:
    uses: ctcstack/ctcdocs/.github/workflows/project-ci.yml@ROW-18
    permissions:
      contents: read
  production:
    needs: verify
    uses: ctcstack/ctcdocs/.github/workflows/project-deploy.yml@ROW-18
    with:
      wrangler_environment: production
      deploy_environment: production-deploy
      smoke_environment: production-smoke
      candidate_sha: ${{ github.sha }}
      candidate_verified: true
    secrets: inherit # zizmor: ignore[secrets-inherit] The credentials come from the protected environments.
    permissions:
      contents: read
```

`.github/workflows/rollback.yml`:

```yaml
name: Production rollback
on:
  workflow_dispatch:
    inputs:
      version_id:
        description: Cloudflare Worker version ID to restore
        required: true
        type: string
      confirmation:
        description: Type ROLLBACK to confirm
        required: true
        type: string
      restore_older_secrets:
        description: Restore a version whose secrets were rotated since
        type: boolean
        default: false
permissions:
  contents: read
concurrency:
  group: production-deploy
  cancel-in-progress: false
jobs:
  rollback:
    uses: ctcstack/ctcdocs/.github/workflows/project-rollback.yml@ROW-18
    with:
      version_id: ${{ inputs.version_id }}
      confirmation: ${{ inputs.confirmation }}
      restore_older_secrets: ${{ inputs.restore_older_secrets }}
      wrangler_environment: production
      deploy_environment: production-deploy
      smoke_environment: production-smoke
    secrets: inherit # zizmor: ignore[secrets-inherit] The credentials come from the protected environments.
    permissions:
      contents: read
```

`.github/workflows/probe.yml`, which checks every morning that the site lets
no one in without signing in:

```yaml
name: Anonymous probe
on:
  schedule:
    - cron: '23 6 * * *'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  probe:
    uses: ctcstack/ctcdocs/.github/workflows/project-probe.yml@ROW-18
    permissions:
      contents: read
```

Commit and push them. The push starts **Production deployment**; a green run
means the site was checked, deployed and checked again.

## Part F. Check it

1. Open the site in a private window: you are sent to Google.
2. Sign in with a Workspace account: you see the home page. A personal Gmail
   account is refused by Google.
3. Open a document, search for a word in it, and use **Sign out** in the
   header.
4. As a member of the admin group, open **Content health** in the header (what
   editors have to fix) and `/access-review/` (who may read each folder, and when the
   directory was last read). `/_kb/status/publisher` answers the publisher's
   last run.
5. Edit a word in a document in Drive and leave it: within about ten minutes
   the site shows the change.
6. Optional: connect an assistant to `https://docs.example.com/mcp`, as
   [Operations](OPERATIONS.md#connecting-an-assistant) describes, and ask it
   something the site answers.

## Running the site

| What                      | How                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Publish a change          | Edit in Drive. The publisher looks every five minutes and publishes once Drive has been still five minutes                                  |
| A document did not appear | `/content-health/`, as an admin: every held document with the reason (a secret found, too large, …)                                         |
| Change who reads a folder | Edit `access` in `site.config.json` and merge; group membership changes apply within five minutes                                           |
| Update the platform       | Read the release's changelog entry, `pnpm up --latest '@ctcstack/*'`, set `ROW-18` to its commit (E.3), merge                               |
| Renew the smoke key       | Every 90 days; [Operations](OPERATIONS.md#machine-keys)                                                                                     |
| Rotate a Google key       | At least every 90 days; [Operations](OPERATIONS.md#credential-rotation)                                                                     |
| Roll back                 | **Actions → Production rollback**, with the version ID from the Worker's **Deployments** tab; read [Rollback](OPERATIONS.md#rollback) first |

## When something goes wrong

| What you see                                                 | What to do                                                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm validate` names a value                                | Make that value the same in `site.config.json` and the Wrangler files                                                              |
| A pnpm command says `packages field missing or empty`        | `package.json` has no `packageManager` pin: C.1.2                                                                                  |
| pnpm installs an older platform version than you asked for   | `minimumReleaseAgeExclude` is missing from `pnpm-workspace.yaml`: C.1.3                                                            |
| The CI dependency audit fails                                | `overrides` and `auditConfig` were not copied into `pnpm-workspace.yaml`: C.1.3                                                    |
| Images fail to build                                         | `allowBuilds` is missing from `pnpm-workspace.yaml`: C.1.3                                                                         |
| The format check fails on `pnpm-lock.yaml`                   | Add it to `.prettierignore`: C.1.5                                                                                                 |
| The publisher fails to deploy: a missing `.gitleaksignore`   | Create the file of C.1.6                                                                                                           |
| The site says sign-in is not configured                      | A secret of D.3 is missing, or row 8 is not in `wrangler.jsonc`                                                                    |
| The site says the directory has not been read yet            | Wait five minutes; if it stays, `wrangler tail` of the publisher shows `directory-refresh-failed`: usually A.5.2                   |
| A document answers 503                                       | The first publish has not ended yet (D.4)                                                                                          |
| No publish starts                                            | `wrangler tail` of the publisher: `probe-failed` means `PUBLISHER_DRIVE_KEY`, or A.3.2 (the account is not a Viewer of the Drive)  |
| The site's search answers 503                                | The AI Search instance or `SEARCH_LIMIT` is missing, or the instance does not index `md/**`: B.5                                   |
| A deployment fails at the end: search found no document      | Read `/_kb/status/search` as an admin: `unavailable` is the row above; `missed` means the index does not hold the site's documents |
| Google says `redirect_uri_mismatch`                          | The redirect URI in A.4.4 is not exactly `https://` + row 1 + `/auth/callback`                                                     |
| Sign-in failed its checks: Workspace domain                  | The address's domain is missing from row 3                                                                                         |
| Signed in, but told your account is not in the directory     | The account is new or was suspended: wait five minutes, then read the publisher's logs                                             |
| A folder's readers see nothing                               | A group of theirs breaks a rule of A.6 (joinable, outside members, a group inside); the content health page names it               |
| The deployment fails before deploying, at the boundary check | `CTCDOCS_MACHINE_KEY` in `production-smoke` does not match the record in `machine-keys`, or the key expired                        |
| The deployment fails applying migrations                     | The deploy token lacks D1 Edit: B.2                                                                                                |
| A deployment says a workflow script is missing               | A script of C.1.8 is missing from `package.json`                                                                                   |

Day-to-day running, renewing keys, rotating secrets and what the reports mean
are in [Operations](OPERATIONS.md).
