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

Plan on two to three hours, most of it waiting for people with the right
access. Every value you collect is in [The values sheet](#the-values-sheet),
with where it goes. Keep the sheet open.

## Contents

1. [Who and what you need](#who-and-what-you-need)
2. [The names](#the-names)
3. [The values sheet](#the-values-sheet)
4. [Part A. Google](#part-a-google)
5. [Part B. Cloudflare](#part-b-cloudflare)
6. [Part C. The repository](#part-c-the-repository)
7. [Part D. The first deploy](#part-d-the-first-deploy)
8. [Part E. GitHub](#part-e-github)
9. [Part F. Check it](#part-f-check-it)
10. [Running the site](#running-the-site)
11. [When something goes wrong](#when-something-goes-wrong)

## Who and what you need

People, or one person with all of these:

| Role                                                                                | What they do here                                               |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Google Workspace super administrator**                                            | One custom admin role, and creating groups (A.6, A.7)           |
| **Someone who can create a Google Cloud project** inside the Workspace organization | The project, two service accounts, the sign-in client (A.2–A.6) |
| **Manager of the Shared Drive**                                                     | Adds one service account as a Viewer (A.3)                      |
| **Admin of the Cloudflare account**                                                 | Whose DNS serves the domain the site will live on (Part B)      |
| **Admin of the GitHub organization or account**                                     | A private repository and its environments (Part E)              |

On the computer that sets it up:

- Node.js 22.12 or newer, below 23, and pnpm (any recent version: the project
  pins the one it needs);
- the `gcloud` command-line tool, signed in;
- `git` and `openssl`.

The Cloudflare account needs the **Workers Paid** plan: every request to the
site passes through the sign-in, and the free plan's daily limit is too small.

## The names

Choose three values; every other name is made from the Worker name. Write the
results into the sheet now, so every later step can be copied as it is.

| Decision     | Example            | Rules                                                     |
| ------------ | ------------------ | --------------------------------------------------------- |
| Site address | `docs.example.com` | A name on a domain in your Cloudflare account, not in use |
| Worker name  | `example-docs`     | Lowercase letters, digits and hyphens; short              |
| Repository   | `your-org/docs`    | Private                                                   |

With the Worker name `example-docs`, the names are:

| What                          | Name                                     |
| ----------------------------- | ---------------------------------------- |
| Site Worker                   | `example-docs-production`                |
| Publisher Worker              | `example-docs-publisher-production`      |
| Directory Worker              | `example-docs-directory-production`      |
| Publishing Workflow           | `example-docs-publish-production`        |
| R2 bucket                     | `example-docs-production-content`        |
| AI Search instance            | `example-docs-production-content-search` |
| KV namespace, site state      | `example-docs-production-state`          |
| KV namespace, assistants      | `example-docs-production-oauth`          |
| D1 database                   | `example-docs-production-state`          |
| Google Cloud project          | `example-docs-platform`                  |
| Service account, Drive reader | `docs-publisher`                         |
| Service account, groups       | `docs-directory`                         |
| Admin group                   | `docs-admins@example.com`                |
| GitHub environments           | `production-deploy`, `production-smoke`  |

Wrangler adds `-production` to each Worker's name itself; the files name only
`example-docs`, `example-docs-publisher` and `example-docs-directory`.

## The values sheet

Fill it in as you go. Keep secret values in a password manager, never in the
repository, a chat or an email.

| #   | Value                      | Example                                       | Secret | Step  | It goes to                                                                                       |
| --- | -------------------------- | --------------------------------------------- | ------ | ----- | ------------------------------------------------------------------------------------------------ |
| 1   | Site address               | `docs.example.com`                            |        | Names | `site.config.json` (as `https://…`); `wrangler.jsonc` route; the redirect URI in A.4             |
| 2   | Worker name                | `example-docs`                                |        | Names | `site.config.json` → `deployment.workerName`; the names of all three Workers                     |
| 3   | Workspace domains          | `example.com`                                 |        | A.1   | `site.config.json` → `signIn.workspaceDomains`                                                   |
| 4   | Google Cloud project ID    | `example-docs-platform`                       |        | A.2   | the commands of Part A                                                                           |
| 5   | Shared Drive ID            | `0AbCdEfGhIjKlUk9PVA`                         |        | A.3   | `wrangler.publisher.jsonc` → `GOOGLE_DRIVE_ID`                                                   |
| 6   | Root folder ID             | `1aBcDeFgHiJkLmNoPqRsTuVwXyZ012345`           |        | A.3   | `wrangler.publisher.jsonc` → `GOOGLE_ROOT_FOLDER_ID`; `site.config.json` → the first access rule |
| 7   | Publisher key file         | `~/publisher-key.json`                        | yes    | A.3   | publisher secret `PUBLISHER_DRIVE_KEY` (D.3), then a password manager; delete the file           |
| 8   | OAuth client ID            | `123456789012-abc.apps.googleusercontent.com` |        | A.4   | `wrangler.jsonc` → `GOOGLE_CLIENT_ID`                                                            |
| 9   | OAuth client secret        | `GOCSPX-…`                                    | yes    | A.4   | site secret `GOOGLE_CLIENT_SECRET` (D.3)                                                         |
| 10  | Directory key file         | `~/directory-key.json`                        | yes    | A.5   | directory secret `DIRECTORY_KEY` (D.3); delete the file                                          |
| 11  | Admin group                | `docs-admins@example.com`                     |        | A.6   | `site.config.json` → `access.admins`                                                             |
| 12  | Cloudflare account ID      | `0123456789abcdef0123456789abcdef`            |        | B.1   | GitHub `production-deploy` → variable `CLOUDFLARE_ACCOUNT_ID`; your `.env`                       |
| 13  | Cloudflare deploy token    | `…`                                           | yes    | B.2   | GitHub `production-deploy` → secret `CLOUDFLARE_API_TOKEN`; your `.env`                          |
| 14  | State KV namespace ID      | 32 hex characters                             |        | B.3   | `wrangler.jsonc`, `wrangler.directory.jsonc` → `KB_STATE`                                        |
| 15  | Assistants KV namespace ID | 32 hex characters                             |        | B.3   | `wrangler.jsonc` → `OAUTH_KV`                                                                    |
| 16  | D1 database ID             | a UUID                                        |        | B.4   | `wrangler.jsonc`, `wrangler.publisher.jsonc` → `KB_STATE_DB`                                     |
| 17  | Session secret             | made by `openssl`                             | yes    | D.3   | site secret `SESSION_SECRET`; nowhere else                                                       |
| 18  | Smoke key                  | `kbk_…`                                       | yes    | E.1   | GitHub `production-smoke` → secret `CTCDOCS_MACHINE_KEY`; your `.env`                            |
| 19  | Platform release           | `0.34.4`                                      |        | C.1   | `package.json`                                                                                   |
| 20  | Platform release commit    | `d56072b02470f3eb365488db9034cd54e219d13e`    |        | E.3   | every `uses: ctcstack/ctcdocs/…@` line in `.github/workflows/`                                   |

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

Both service accounts below have a key. If Google refuses to create one, the
organization forbids keys by default: an organization policy administrator
turns off **Disable service account key creation**
(`iam.disableServiceAccountKeyCreation`) for this project only, under
**IAM & Admin → Organization policies**.

### A.3 The Drive reader (rows 5, 6, 7)

The publisher reads the Shared Drive with this account. It can read and nothing
else.

1. Create the account and its key. The key is written outside the repository,
   so it can never be committed:

   ```bash
   gcloud iam service-accounts create docs-publisher \
     --display-name="Docs publisher (read-only Drive)"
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
3. **Data access**: `openid` and `email`. Nothing else.
4. **Clients → Create client**: type **Web application**. Under **Authorized
   redirect URIs** add `https://docs.example.com/auth/callback` (row 1 with
   `/auth/callback`). No JavaScript origin is needed. Create it.
5. Copy the **Client ID** (row 8) and the **Client secret** (row 9).

### A.5 The groups reader (row 10)

Every ten minutes the site reads who is in which group with this account.

1. Create the account and its key:

   ```bash
   gcloud iam service-accounts create docs-directory \
     --display-name="Docs directory reader (read-only)"
   gcloud iam service-accounts keys create ~/directory-key.json \
     --iam-account=docs-directory@example-docs-platform.iam.gserviceaccount.com
   ```

2. The **super administrator** opens **Admin console → Account → Admin roles →
   Create new role**, names it `Docs directory reader`, and under **Admin API
   privileges** ticks only **Users → Read** and **Groups → Read**.
3. On that role: **Assign service accounts** → enter
   `docs-directory@example-docs-platform.iam.gserviceaccount.com` → **Add** →
   **Assign role**.

No domain-wide delegation, no Drive access, no other role.

### A.6 The admin group (row 11)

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
goes into `site.config.json` in C.3.

## Part B. Cloudflare

Before you start: the domain uses Cloudflare DNS, the site address has no DNS
record yet (the first deploy creates it), the account is on **Workers Paid**,
and **your domain → SSL/TLS → Edge Certificates → Always Use HTTPS** is on.

### B.1 The account ID (row 12)

It is on the right of the domain's **Overview** page.

### B.2 The deploy token (row 13)

**My Profile → API Tokens → Create Token → Edit Cloudflare Workers → Use
template**, then:

- **Account Resources**: your account; **Zone Resources**: your domain;
- **delete the Workers KV Storage line**: deploying does not need it, and
  without it the token cannot change who may read the site;
- **add Account → D1 → Edit**: each deployment applies the database's
  migrations with it.

Create it. The token is row 13. Keep it only in GitHub and your `.env`.

### B.3 The two KV namespaces (rows 14, 15)

The commands from here on run in the repository of Part C with your own
Wrangler login (`pnpm exec wrangler login`), which can create resources; the
deploy token cannot. Create the repository first (C.1) if you have not.

```bash
pnpm exec wrangler kv namespace create example-docs-production-state
pnpm exec wrangler kv namespace create example-docs-production-oauth
```

Each prints its ID: rows 14 and 15. When Wrangler offers to add a binding to
your configuration, decline: the files of C.4 already hold them.

### B.4 The database (row 16)

```bash
pnpm exec wrangler d1 create example-docs-production-state
```

It prints the ID: row 16. Decline the offer to add the binding.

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

### C.1 Create it (row 19)

1. Create a **private** repository on GitHub and clone it.
2. Pin pnpm and Node:

   ```bash
   pnpm init
   npm pkg set packageManager=pnpm@12.14.0 type=module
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

4. Install the platform (row 19) and the versions its release is tested with.
   These are for `0.34.4`; for a later release take the numbers from
   [`fixtures/project/package.json`](https://github.com/ctcstack/ctcdocs/blob/main/fixtures/project/package.json)
   and the platform's root `package.json` at that release:

   ```bash
   pnpm add @ctcstack/ctcdocs@0.34.4 @ctcstack/ctcdocs-sync@0.34.4 \
     astro@7.3.5 @astrojs/starlight@0.41.5 sharp@0.35.5
   pnpm add -D @astrojs/check@0.9.10 @playwright/test@1.63.0 eslint@10.11.0 \
     prettier@3.9.9 typescript@6.0.3 wrangler@4.142.0
   ```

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
     "deploy:dry-run": "wrangler deploy --env production --dry-run && wrangler deploy --config wrangler.directory.jsonc --env production --dry-run && wrangler deploy --config wrangler.publisher.jsonc --env production --dry-run",
     "verify": "pnpm format:check && pnpm lint && pnpm validate && pnpm build && pnpm test:gate && pnpm deploy:dry-run"
   }
   ```

### C.2 Sign in to Wrangler and create the resources

If you skipped Part B.3–B.5 to create the repository first, do them now, from
the repository.

### C.3 `site.config.json` (rows 1, 2, 3, 6, 11)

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

### C.4 The three Wrangler files (rows 1, 2, 5, 6, 8, 14, 15, 16)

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
  "triggers": { "crons": ["*/5 * * * *"] },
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
      "kv_namespaces": [
        { "binding": "KB_STATE", "id": "ROW-14" },
        { "binding": "OAUTH_KV", "id": "ROW-15" },
      ],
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
          "database_id": "ROW-16",
          "migrations_dir": "node_modules/@ctcstack/ctcdocs/worker/state/migrations",
        },
      ],
      "vars": { "GOOGLE_CLIENT_ID": "ROW-8" },
    },
  },
}
```

`namespace_id` of the rate limit is a number of your choice, unused by any
other Worker in the account.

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
      // Every five minutes the probe looks at Drive and starts a publish.
      "triggers": { "crons": ["*/5 * * * *"] },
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
          "database_id": "ROW-16",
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
root to leave out, such as drafts.

`wrangler.directory.jsonc`, the groups reader:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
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
      "kv_namespaces": [{ "binding": "KB_STATE", "id": "ROW-14" }],
    },
  },
}
```

### C.5 Check and commit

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
CLOUDFLARE_ACCOUNT_ID=ROW-12
CLOUDFLARE_API_TOKEN=ROW-13
```

### D.2 Deploy the three Workers

In this order: the site binds the publisher, and the database's tables must
exist before anything writes to them.

```bash
pnpm build
pnpm exec wrangler deploy --config wrangler.directory.jsonc --env production
pnpm exec wrangler d1 migrations apply KB_STATE_DB --env production --remote
pnpm exec wrangler deploy --config wrangler.publisher.jsonc --env production
pnpm exec wrangler deploy --env production --tag ctcdocs-gate-v1
```

The site answers now, and says sign-in is not configured. That is expected.

### D.3 The secrets (rows 7, 9, 10, 17)

The first command asks you to paste row 9:

```bash
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
openssl rand -base64 48 | pnpm exec wrangler secret put SESSION_SECRET --env production
pnpm exec wrangler secret put DIRECTORY_KEY --config wrangler.directory.jsonc --env production < ~/directory-key.json
pnpm exec wrangler secret put PUBLISHER_DRIVE_KEY --config wrangler.publisher.jsonc --env production < ~/publisher-key.json
```

Then put `~/publisher-key.json` into the password manager (a reinstall needs
it) and delete both files:

```bash
rm ~/directory-key.json ~/publisher-key.json
```

### D.4 Watch the first runs

- Within ten minutes the directory Worker reads the groups: `pnpm exec
wrangler tail example-docs-directory-production` shows
  `directory-refreshed`.
- Within about ten minutes the publisher's probe starts the first publish: it
  exports every document, so it takes about two seconds a document. Until it
  ends, the site answers 503 for a document. `pnpm exec wrangler tail
example-docs-publisher-production` shows `publish-requested`, then
  `probe` with `"action":"dispatch"`.

## Part E. GitHub

### E.1 The smoke key (row 18)

After every deployment an automatic check reads the site with this key, as a
member with no group.

1. Run:

   ```bash
   pnpm exec ctcdocs-machine-key --name smoke --owner you@example.com --days 90
   ```

   It prints the key (row 18) once, then a record.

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

3. Add `CTCDOCS_MACHINE_KEY=ROW-18` to your `.env`, and check the site with
   it:

   ```bash
   node --env-file-if-exists=.env node_modules/.bin/ctcdocs-access-smoke --post-deploy
   ```

   It needs the first publish to have ended (D.4).

The key expires after 90 days; renewing it is in
[Operations](OPERATIONS.md#machine-keys).

### E.2 Environments

**Settings → Environments**: create two. In each, under **Deployment
branches**, allow `main` only.

| Environment         | Variables               | Secrets                |
| ------------------- | ----------------------- | ---------------------- |
| `production-deploy` | `CLOUDFLARE_ACCOUNT_ID` | `CLOUDFLARE_API_TOKEN` |
| `production-smoke`  | none                    | `CTCDOCS_MACHINE_KEY`  |

### E.3 Workflows (row 20)

Find the release commit of the version you installed:

```bash
git ls-remote https://github.com/ctcstack/ctcdocs 'refs/tags/v0.34.4*'
```

Take the line ending in `^{}` if there is one, otherwise the only line; the
long hex string at its start is row 20. Create these four files with it in
place of `ROW-20`.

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
    uses: ctcstack/ctcdocs/.github/workflows/project-ci.yml@ROW-20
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
    uses: ctcstack/ctcdocs/.github/workflows/project-ci.yml@ROW-20
    permissions:
      contents: read
  production:
    needs: verify
    uses: ctcstack/ctcdocs/.github/workflows/project-deploy.yml@ROW-20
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
    uses: ctcstack/ctcdocs/.github/workflows/project-rollback.yml@ROW-20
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
    uses: ctcstack/ctcdocs/.github/workflows/project-probe.yml@ROW-20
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
4. As a member of the admin group, open `/content-health/` (what editors have
   to fix) and `/access-review/` (who may read each folder, and when the
   directory was last read). `/_kb/status/publisher` answers the publisher's
   last run.
5. Edit a word in a document in Drive and leave it: within about ten minutes
   the site shows the change.
6. Optional: connect an assistant to `https://docs.example.com/mcp`, as
   [Operations](OPERATIONS.md#connecting-an-assistant) describes, and ask it
   something the site answers.

## Running the site

| What                      | How                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Publish a change          | Edit in Drive. The publisher looks every five minutes and publishes once Drive has been still five minutes |
| A document did not appear | `/content-health/`, as an admin: every held document with the reason (a secret found, too large, …)        |
| Change who reads a folder | Edit `access` in `site.config.json` and merge; group membership changes apply within ten minutes           |
| Update the platform       | Raise the versions (C.1.4) and `ROW-20` in the workflows to a new release, and merge                       |
| Renew the smoke key       | Every 90 days; [Operations](OPERATIONS.md#machine-keys)                                                    |
| Rotate a Google key       | At least every 90 days; [Operations](OPERATIONS.md#credential-rotation)                                    |
| Roll back                 | **Actions → Production rollback**, with the version ID from the Worker's **Deployments** tab               |

## When something goes wrong

| What you see                                                 | What to do                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm validate` names a value                                | Make that value the same in `site.config.json` and the Wrangler files                                                             |
| A pnpm command says `packages field missing or empty`        | `package.json` has no `packageManager` pin: C.1.2                                                                                 |
| pnpm installs an older platform version than you asked for   | `minimumReleaseAgeExclude` is missing from `pnpm-workspace.yaml`: C.1.3                                                           |
| The CI dependency audit fails                                | `overrides` and `auditConfig` were not copied into `pnpm-workspace.yaml`: C.1.3                                                   |
| Images fail to build                                         | `allowBuilds` is missing from `pnpm-workspace.yaml`: C.1.3                                                                        |
| The format check fails on `pnpm-lock.yaml`                   | Add it to `.prettierignore`: C.1.5                                                                                                |
| The publisher fails to deploy: a missing `.gitleaksignore`   | Create the file of C.1.6                                                                                                          |
| The site says sign-in is not configured                      | A secret of D.3 is missing, or row 8 is not in `wrangler.jsonc`                                                                   |
| The site says the directory has not been read yet            | Wait ten minutes; if it stays, read `wrangler tail` of the directory Worker: usually A.5.2–A.5.3 or `DIRECTORY_KEY`               |
| A document answers 503                                       | The first publish has not ended yet (D.4)                                                                                         |
| No publish starts                                            | `wrangler tail` of the publisher: `probe-failed` means `PUBLISHER_DRIVE_KEY`, or A.3.2 (the account is not a Viewer of the Drive) |
| The site's search answers 503                                | The AI Search instance or `SEARCH_LIMIT` is missing, or the instance does not index `md/**`: B.5                                  |
| Google says `redirect_uri_mismatch`                          | The redirect URI in A.4.4 is not exactly `https://` + row 1 + `/auth/callback`                                                    |
| Google says the app is for your organization only            | The account is outside the organization: that is the point                                                                        |
| Sign-in failed its checks: Workspace domain                  | The address's domain is missing from row 3                                                                                        |
| Signed in, but told your account is not in the directory     | The account is new or was suspended: wait ten minutes, then read the directory Worker's logs                                      |
| A folder's readers see nothing                               | A group of theirs breaks a rule of A.6 (joinable, outside members, a group inside); the content health page names it              |
| The deployment fails before deploying, at the boundary check | `CTCDOCS_MACHINE_KEY` in `production-smoke` does not match the record in `machine-keys`, or the key expired                       |
| The deployment fails applying migrations                     | The deploy token lacks D1 Edit: B.2                                                                                               |
| A deployment says a workflow script is missing               | A script of C.1.8 is missing from `package.json`                                                                                  |

Day-to-day running, renewing keys, rotating secrets and what the reports mean
are in [Operations](OPERATIONS.md).
