# CTCDocs

A documentation platform for teams whose writers live in Google Docs and whose
readers should not.

CTCDocs publishes a Google Shared Drive one way into standard Markdown and an
Astro/Starlight site on Cloudflare Workers. A publisher Worker converts each
changed document into a content bucket within minutes (store mode, ADR-053);
a project may instead commit the generated corpus to its repository and
build it into static assets (Git mode). A private deployment signs its readers
in with Google, and either lets Drive decide — a person reads what Drive lets
them open (ADR-059) — or serves each folder to the Google groups a rule
names (ADR-039). There is no editing surface: the Google Doc is the source of
truth.

> **Status: 0.x.** The packages are used in production by their first
> deployment, and the API is still allowed to move between minor versions: a
> minor release may break, and says how in the changelog. 1.0 comes with sign-in
> and per-folder access, the MCP server for agents, and the rest of the agent
> roadmap in place.

## Why it exists

Documentation platforms usually ask a company to choose between the editor
people actually use and the site people can actually read. This one refuses the
choice:

- **Writers keep Google Docs.** Comments, suggestions, sharing, and the editing
  habits a team already has.
- **Readers get a static site.** Fast, searchable (Pagefind in Git mode, AI Search
  in the store), keyboard- and
  screen-reader-accessible, and either private — Google sign-in, documents
  opened per Google group or as Drive opens them — or open to the world. One setting, and the
  checks follow it.
- **Machines get plain Markdown.** Every page is also served as `.md`, and
  `/llms.txt` lists every document in the reader's order, so an agent can find
  and read the documentation without scraping HTML. A private site can also
  serve an MCP server, through which people read it from claude.ai, ChatGPT,
  Claude Code or Cursor as themselves, seeing exactly what they may open.
- **Operators get a boring system.** Every publish is a manifest a pointer
  names, so a bad one is rolled back by moving the pointer. Two runs over
  unchanged input produce the same bytes.

Starlight on its own, GitBook, and Markdown-in-Git all assume the people who
write the documentation will work in the documentation tool. CTCDocs assumes
they will not. Confluence and Notion answer the same refusal with an editor and
a database; this answers it with plain Markdown you can read, diff and roll
back. Publishing a Doc to the web gives you a page; this gives you a corpus
with search, stable URLs, and one setting deciding who may read it.

## Before you start

CTCDocs is narrow on purpose. If any of these is not true for you, it is the
wrong tool, and it is cheaper to find that out now:

- Documents live in a Google **Shared Drive**. A personal Drive has no
  equivalent of the drive-wide read-only identity this depends on.
- The site deploys to **Cloudflare** as Workers Static Assets, on a zone you
  control.
- Deployment runs in **GitHub Actions**, through reusable workflows.
- The publisher reads Drive and the directory as one **read-only service
  account**, whose key lives only in the publisher's secret. (A Git project
  syncs with a short-lived token from GitHub OIDC instead.)
- A private deployment's readers sign in with **Google Workspace** accounts.
  Reading the directory needs a Workspace super administrator to create a
  read-only admin role, once.
- **Node 22.13 or newer** (below 23) and **pnpm 12**.

Standing a project up involves a Google Workspace administrator and a
Cloudflare account. Neither is fast to arrange, so start them early. Every step,
and where each key and ID goes, is in [Setting up a site](docs/NEW_PROJECT.md).

## Packages

| Package                  | What it is                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@ctcstack/ctcdocs`      | The site: an Astro configuration preset, Starlight component overrides, routes, styles, and the browser test suite a project runs.                                                                                                                                                                           |
| `@ctcstack/ctcdocs-sync` | The pipeline: Google Drive → Markdown, plus the `ctcdocs-sync` command line.                                                                                                                                                                                                                                 |
| `@ctcstack/ctcdocs-core` | Configuration schema, project layout, the generated-path allowlist, and the kinds of published page. A transitive dependency; projects do not install it directly. Its `document-format` and `published-markdown` subpaths import nothing that reads the file system, so components and the Worker use them. |

They live in `packages/astro`, `packages/sync` and `packages/core`, share one
version, and are released together.

## What a project looks like

A CTCDocs project is a private repository that holds its own identity, brand and
content, and nothing else:

```text
site.config.json          product name, hostnames, visibility, Worker, markers
astro.config.mjs          ~10 lines: a call to the preset
wrangler.jsonc            deployment target
public/favicon.svg        the brand mark
src/styles/brand.css      the brand accents
src/content/docs/         hand-authored pages
src/content/docs/_generated/   written by the pipeline
data/                     manifest, index, last report — written by the pipeline
```

Its whole Astro configuration is the preset call:

```js
import { defineConfig } from 'astro/config';
import { ctcdocsConfig } from '@ctcstack/ctcdocs/config';

import siteConfig from './site.config.json' with { type: 'json' };
import { generatedRedirects } from './src/generated/redirects.ts';
import { generatedSidebar } from './src/generated/sidebar.ts';

export default defineConfig(
  ctcdocsConfig({
    siteConfig,
    sidebar: generatedSidebar,
    redirects: generatedRedirects,
  }),
);
```

## Installing

```bash
pnpm add @ctcstack/ctcdocs @ctcstack/ctcdocs-sync
pnpm add astro @astrojs/starlight sharp @playwright/test
```

`astro`, `@astrojs/starlight`, `sharp` and `@playwright/test` are peer
dependencies, so the project owns their versions. `@ctcstack/ctcdocs-core`
arrives as a transitive dependency of both.

Every release is published from CI with provenance, so `npm audit signatures`
can tell you which commit and which workflow run produced what you installed.

## Documentation

In the order a new deployment needs them:

| Document                                                 | What it answers                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [Setting up a site](docs/NEW_PROJECT.md)                 | Every step from nothing to a live site, and where each key and ID goes         |
| [Setting up a site in Git](docs/NEW_PROJECT_GIT.md)      | The same for a site that keeps its content in its repository                   |
| [Configuration](docs/CONFIGURATION.md)                   | Every key of `site.config.json`, and what is deliberately not in it            |
| [Google Workspace setup](docs/GOOGLE_WORKSPACE_SETUP.md) | The read-only identities: synchronization, sign-in, and the directory reader   |
| [Cloudflare setup](docs/CLOUDFLARE_SETUP.md)             | The Workers, their secrets, custom domains, and the response headers           |
| [Deployment](docs/DEPLOYMENT.md)                         | Environments, secrets, and the workflows that publish a commit                 |
| [Operations](docs/OPERATIONS.md)                         | Running it: scheduled sync, rollback, and what to do when something fails      |
| [Secret scanning](docs/SECRET_SCANNING.md)               | The extra rules for credentials typed into documents, and how to adopt them    |
| [Design](docs/DESIGN.md)                                 | The reader interface, and the accessibility budget any visual change must meet |
| [Decisions](docs/ADR/README.md)                          | Why it is built this way, and what was rejected                                |

## Development

```bash
pnpm install
pnpm --filter ctcdocs-fixture-project exec playwright install --with-deps chromium
pnpm verify
```

`fixtures/project/` is a complete CTCDocs project with a synthetic corpus. It is
what the platform's own CI builds and tests, and the best place to see how the
pieces fit together. More in
[LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).

Real documentation content never enters this repository — not in fixtures, not
in test snapshots, not in issue reports. See [SECURITY.md](SECURITY.md).

Contributions, and how a release is cut: [CONTRIBUTING.md](CONTRIBUTING.md).
What changed between versions: [CHANGELOG.md](CHANGELOG.md).

## License

[Apache-2.0](LICENSE).
