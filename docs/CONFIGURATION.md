# Configuration

Everything that identifies one deployment of this platform lives in
`site.config.json`. No source file, test, or workflow carries a project
name of its own; they read this file. The rationale is recorded in
[ADR-012](ADR/012-project-configuration-layer.md).

## The configuration file

```json
{
  "signIn": {
    "workspaceDomains": ["example.com"]
  },
  "brand": {
    "name": "Example Corp",
    "siteTitle": "Example [DOCS]",
    "siteDescription": "Internal Example documentation",
    "faviconPath": "/favicon.svg"
  },
  "switcher": {
    "description": "Handbook, guides and reference",
    "sites": [
      {
        "name": "Example Status",
        "url": "https://status.example.com/",
        "description": "Whether every service is up",
        "iconPath": "/switcher/status.svg"
      }
    ]
  },
  "feedback": {
    "url": "https://forms.example.com/report?product=Example%20Docs&page={page}"
  },
  "deployment": {
    "workerName": "example-docs",
    "environments": {
      "development": { "url": "https://docs-dev.example.com" },
      "production": {
        "url": "https://docs.example.com",
        "visibility": "private"
      }
    }
  },
  "home": {
    "lede": "Every document here is published from Google Docs in the Example Shared Drive and is read-only. Each entry shows when its source was last edited.",
    "recentLimit": 6,
    "corpusIndex": true,
    "start": "about"
  },
  "navigation": {
    "landingDocumentTitles": ["Overview", "README", "About"],
    "sectionIndexPages": true
  },
  "sync": {
    "generatedBy": "CTCDOCS SYNC",
    "commitBotName": "ctcdocs-sync[bot]",
    "defaultLocale": "en",
    "largeImageMegabytes": 2,
    "largeDocumentCharacters": 40000,
    "staleAfterMonths": 12,
    "staleFolders": [
      {
        "folder": "1AbCdEfGhIjKlMnOpQrStUvWxYz",
        "label": "Archive",
        "months": 0
      }
    ]
  }
}
```

| Value                                  | Where it shows up                                                                                                                                                                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brand.name`                           | Reserved for prose that names the organization rather than the site.                                                                                                                                                                                                                                                |
| `brand.siteTitle`                      | Browser tab, header wordmark, home page heading, and both browser test suites.                                                                                                                                                                                                                                      |
| `brand.siteDescription`                | Site-wide meta description and the home page's own description.                                                                                                                                                                                                                                                     |
| `brand.faviconPath`                    | The `<link rel="icon">` target and an asset the access smoke test probes. The build renders it as `/icon-192.png` and `/favicon.ico`; these and the favicon are served before sign-in and named by the MCP server (ADR-052).                                                                                        |
| `brand.faviconDarkPath`                | Optional. The same mark drawn for a dark ground: the header shows it under the site's dark theme, and a browser with a dark interface shows it in the tab.                                                                                                                                                          |
| `switcher`                             | Optional. The menu beside the site's name that moves a reader to the organization's other sites. See [Moving between the organization's sites](#moving-between-the-organizations-sites).                                                                                                                            |
| `feedback`                             | Optional. The address of "Report a problem" at the foot of every page and in the account menu. See [Where readers report a problem](#where-readers-report-a-problem).                                                                                                                                               |
| `content.mode`                         | Optional. Where the project keeps its content: `git` (default), committed by the sync and built into the site, or `store`, published by the publisher Worker into a bucket per environment. See [ADR-053](ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md).                        |
| `facts.sheet`                          | Optional, and only in the store mode. The Drive file ID of the Google Sheet that holds the project's company facts, which a document names as `{fact:<key>}` or as a link to `#fact:<key>`. See [Company facts](#company-facts).                                                                                    |
| `deployment.workerName`                | The Worker `wrangler.jsonc` must declare; environments deploy as `<name>-<environment>`.                                                                                                                                                                                                                            |
| `deployment.environments.*`            | Canonical site URL, Wrangler custom domains, deployment summaries, smoke-test defaults.                                                                                                                                                                                                                             |
| `deployment.environments.*.visibility` | Who may read that environment: `private` (default) or `public`. See below.                                                                                                                                                                                                                                          |
| `deployment.environments.*.content`    | Optional. `store` for an environment other than production that a Git project moves to the store first, to run it beside its Git site; production moves with `content.mode`. Defaults to `content.mode`. See [ADR-053](ADR/053-content-is-kept-in-one-r2-bucket-and-published-one-document-at-a-time.md#migration). |
| `deployment.environments.*.bucket`     | Required for an environment in the store and refused for one in Git: the R2 bucket that environment's content is published to, a name of its own for each environment.                                                                                                                                              |
| `home.lede`                            | The paragraph under the home page heading, in full: where documents come from and what a reader may do with them.                                                                                                                                                                                                   |
| `home.recentLimit`                     | How many documents the "recently updated" band lists. A whole number of at least 1; defaults to 6.                                                                                                                                                                                                                  |
| `home.corpusIndex`                     | Whether the home page carries the full index, which is published at `/documents/` either way. Defaults to `true`.                                                                                                                                                                                                   |
| `home.start`                           | Optional. The address of a hand-authored page, such as `about`; the opening links newcomers to it by its title.                                                                                                                                                                                                     |
| `navigation.landingDocumentTitles`     | Titles that open the folder they sit in, most preferred first. Also picks the description the home page shows for a folder.                                                                                                                                                                                         |
| `navigation.sectionIndexPages`         | Whether each folder gets a generated page listing its subfolders, then its documents, at `/<folder-slug>/`. In the store mode the site Worker draws it for each reader, from what they may read.                                                                                                                    |
| `navigation.nameScripts`               | Optional. The Unicode scripts a letter in a Drive name may belong to, such as `["Latin"]`. See below.                                                                                                                                                                                                               |
| `navigation.addresses`                 | Optional. `stable` (default) keeps an address through renames and moves; `follow-names` re-derives it from the Drive path on every sync.                                                                                                                                                                            |
| `sync.generatedBy`                     | The ownership marker stamped into every generated Markdown and TypeScript file.                                                                                                                                                                                                                                     |
| `sync.commitBotName`                   | Git author the sync workflow commits generated output as.                                                                                                                                                                                                                                                           |
| `sync.defaultLocale`                   | Fallback locale for documents whose language cannot be determined.                                                                                                                                                                                                                                                  |
| `sync.largeImageMegabytes`             | Optional. Megabytes (a million bytes each) above which the content health page notes an image. Above 0; defaults to 2.                                                                                                                                                                                              |
| `sync.largeDocumentCharacters`         | Optional. Characters of a document's text above which the content health page suggests splitting it. See below.                                                                                                                                                                                                     |
| `sync.staleAfterMonths`                | Optional. Months without an edit in Drive after which the content health page asks for a document's review. A whole number from 0 to 120; 0 asks for none. Defaults to 12. See below.                                                                                                                               |
| `sync.staleFolders`                    | Optional. Folders whose documents keep their own line: each a Drive folder ID, its name as a label, and its months. See below.                                                                                                                                                                                      |
| `contentHealth`                        | Optional. The project's own rules for its documents, which the content health page checks: the header, titles, bank accounts and the drafts folder. See [Rules for documents](#rules-for-documents).                                                                                                                |
| `signIn.workspaceDomains`              | The organization's Google Workspace domains, whose accounts may sign in. Required on a private deployment. See below.                                                                                                                                                                                               |
| `access`                               | Optional. Who may read which folder, by Google group. Only on a deployment whose every environment is private. See below.                                                                                                                                                                                           |

## Who may read the deployment

`visibility` decides what the platform asserts about an environment, and it
defaults to `private` — an omission fails in the recoverable direction.

|                                                                                    | `private`                                                              | `public`                                       |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `public/robots.txt`                                                                | must disallow every crawler                                            | must not disallow every crawler                |
| `public/_headers` on `/*.md`, `/llms.txt`, `/*/llms.txt` and `/assets/generated/*` | `Cache-Control: private` and an `X-Robots-Tag`                         | must not carry `noindex`                       |
| every page                                                                         | carries `<meta name="robots" content="noindex, nofollow, noarchive">`  | carries no robots meta                         |
| `wrangler.jsonc`                                                                   | serves the build through the platform's Worker, which signs readers in | serves the build directly                      |
| `ctcdocs-access-smoke`                                                             | anonymous requests must be denied and a machine key admitted           | anonymous requests must succeed; no key needed |

Two scoping rules:

- **The built site follows the production environment.** `robots.txt`, the
  response headers and the meta tag are one artifact deployed everywhere, so
  they take the posture of the environment an unauthenticated reader can reach.
  Behind the Worker, Cloudflare does not apply `_headers`; the Worker sets the
  same headers itself, and `_headers` is still checked so the two cannot
  disagree. See [Cloudflare setup](CLOUDFLARE_SETUP.md#response-headers).
- **A smoke run follows the environment it probes**, matched by hostname. An
  address the configuration does not know is treated as private.

What visibility does not change: `workers.dev` and preview URLs stay disabled,
an environment binds exactly one custom domain, and `wrangler.jsonc` is still
checked against this file. A public portal wants one predictable address as much
as a private wiki does.

The `/*.md` and `llms.txt` rules also declare
`Content-Type: text/markdown; charset=utf-8` and
`Content-Type: text/plain; charset=utf-8`, whatever the visibility: a static
build discards the type an endpoint sets, and without the charset a browser or
an agent decodes every non-ASCII title wrongly. The access smoke test checks
both after a deployment. See [ADR-033](ADR/033-publish-llms-txt-indexes.md).

See [ADR-016](ADR/016-deployment-visibility.md).

## Moving between the organization's sites

An organization with more than one internal site can give each a switcher
beside its name in the header, so a reader moves between them in one click:

```json
"switcher": {
  "description": "Handbook, guides and reference",
  "sites": [
    {
      "name": "Example Status",
      "url": "https://status.example.com/",
      "description": "Whether every service is up",
      "iconPath": "/switcher/status.svg",
      "iconDarkPath": "/switcher/status-dark.svg"
    }
  ]
}
```

The menu is headed by `brand.name` and lists this site first, with its mark,
`brand.siteTitle` and `description`, marked as the current one; then each of
`sites` in order. Each site needs `name` and an HTTPS `url`, and may have a
one-line `description` and a mark served from this project's `public/`,
`iconPath`, with `iconDarkPath` for a dark ground. A site without a mark is
shown by its first letter. The other sites open in a new tab, as every link
off the site does.

Between one and eight sites; a name may not repeat another or the site title,
and no site may be one of this deployment's own hosts. Without `switcher`, the
header has none. The other sites are not this platform's to change: each needs
its own link back.

## Where readers report a problem

A project can give its readers one place to report a problem with the site or
ask for something it lacks, such as a form:

```json
"feedback": {
  "url": "https://forms.example.com/report?product=Example%20Docs&page={page}"
}
```

Every page then ends with **Report a problem or suggest an improvement**,
and the account menu of a private deployment offers **Report a problem**.
Both open `url` in a new tab, with every `{page}` replaced by the canonical
address of the page the reader is on, encoded as a query value; the address
is written into the page when it is built. A form's pre-filled link encodes
a typed `{page}` as `%7Bpage%7D`, and that spelling is read the same way.

`url` must be an HTTPS address without credentials, and may hold no
placeholder but `{page}`. Without `feedback`, the site offers no such link.

## The header's right end

The header ends with a button that switches between the light and the dark
theme, and, on a private deployment, the reader's account: a round button with
their initials that opens a menu with the address they signed in with,
**Report a problem** when `feedback` is set, and **Sign out**. Both stay in the header at every width. The address comes from
the reader's own session through `/_kb/reader`, which the Worker answers to a
signed-in person only, `{ "email": "..." }`, with `no-store`; where nothing
answers it, the menu offers Sign out alone. Nothing here is configured.

## Signing in

A private deployment signs its readers in itself, with Google, in the
platform's Worker
([ADR-038](ADR/038-a-private-deployment-signs-readers-in-itself-with-google.md)):

```json
"signIn": {
  "workspaceDomains": ["example.com", "example.org"]
}
```

`workspaceDomains` lists every domain of the organization, the primary one and
any secondary ones. A Google account is admitted only when its ID token says
it belongs to one of them, and only while the directory snapshot lists it as
active. Domains are compared without regard to case; an empty list, a repeated
domain or an unknown key is an error. When there is exactly one domain, Google
is asked to offer only that domain's accounts.

`ctcdocs-sync validate` requires `signIn` on a deployment with any private
environment, and requires `wrangler.jsonc` and `wrangler.directory.jsonc` to
deploy the platform's two Workers — see
[Cloudflare setup](CLOUDFLARE_SETUP.md). A project whose environments are all
in the store deploys the site Worker and its publisher, from
`wrangler.publisher.jsonc`, instead, and validation refuses a
`wrangler.directory.jsonc`, which then lists no environment; in a project
moving to the store, the file lists only the environments in Git. The Worker is one artifact for every
environment, so a public environment of such a deployment is served through
it too, without sign-in. The Google client ID is
a variable in `wrangler.jsonc`; its secret and the rest are Worker secrets, not
configuration.

## AI assistants (MCP)

A private deployment can serve an MCP server through which people read the
site from their AI assistants — claude.ai, ChatGPT, Claude Code, Cursor and
others — as themselves
([ADR-041](ADR/041-agents-read-the-site-through-an-mcp-server-as-their-reader.md)):

```json
"mcp": {
  "enabled": true
}
```

A person adds `https://<host>/mcp` to their assistant, allows it once, and
signs in with Google as on the site. The assistant then finds and reads exactly
what that person may open, decided again on every request, so a change of
groups or a departure applies within the directory's refresh. Any client may
connect, from any account; the sign-in decides who reads.

`mcp` needs `signIn` and is refused while any environment is public. With it
on, `ctcdocs-sync validate` requires the bindings, compatibility flag and, in a
Git project, the schedule in
[Cloudflare setup](CLOUDFLARE_SETUP.md#the-mcp-server); the OAuth library
keeps its records in the `KB_STATE` namespace, and an `OAUTH_KV` binding is
refused. The build
lists every document in the access map for the Worker to publish. Turned off,
or absent, the Worker serves no MCP or OAuth route, and the bindings may stay
in `wrangler.jsonc` so that turning it on again is one change.

How the server searches and how much it returns can be tuned for the
project's corpus, without a new version of the platform
([ADR-042](ADR/042-an-assistants-search-returns-the-passages-that-match.md),
[ADR-044](ADR/044-assistants-list-a-folder-and-recent-changes-and-narrow-a-search.md)).
Every setting is optional, and the defaults are the values shown:

```json
"mcp": {
  "enabled": true,
  "search": {
    "chunks": 50,
    "vectorThreshold": 0.2,
    "keywordMatch": "or",
    "contextChunks": 0,
    "reranking": {
      "enabled": true,
      "model": "@cf/baai/bge-reranker-base",
      "threshold": 0
    },
    "results": 15,
    "passagesPerResult": 3,
    "passageCharacters": 24000
  },
  "fetchCharacters": 100000,
  "browseCharacters": 24000,
  "recent": {
    "defaultResults": 20,
    "results": 50
  }
}
```

| Setting                          | Meaning                                                                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp.search.chunks`              | Chunks asked of AI Search for each query, 1 to 50.                                                                                                                                                                                                                      |
| `mcp.search.vectorThreshold`     | Vector similarity, 0 to 1, below which AI Search drops a chunk vector search alone found; a keyword match stays. AI Search ignores it while reranking is on, so it acts only with `reranking.enabled` false.                                                            |
| `mcp.search.keywordMatch`        | `or`: a keyword match needs any word of the query; `and`: every word.                                                                                                                                                                                                   |
| `mcp.search.contextChunks`       | Neighbouring chunks joined to each side of a match, 0 to 3. A search shows chunks whole, so each neighbour makes every passage longer and fewer fit the budget, and two matching neighbours repeat each other's text; keep it at 0 unless a measurement says otherwise. |
| `mcp.search.reranking.enabled`   | Whether AI Search reranks the chunks before the Worker groups them. The reranker reads English best; it held one corpus's Russian questions up and cost another, in English, answers first (ADR-058), so measure both settings on the project's questions.              |
| `mcp.search.reranking.model`     | The reranking model.                                                                                                                                                                                                                                                    |
| `mcp.search.reranking.threshold` | Reranking score, 0 to 1, below which a chunk is dropped; 0 keeps every chunk. Needed documents can score near 0, those in another language than the question first, so a threshold cuts them with the noise.                                                            |
| `mcp.search.results`             | Documents a search lists at most, those whose chunks fit the budget with them and the rest by title: no more than `chunks`, which is also the default when it is under 15.                                                                                              |
| `mcp.search.passagesPerResult`   | Chunks each document shows at most.                                                                                                                                                                                                                                     |
| `mcp.search.passageCharacters`   | Characters of chunk text a search shows in all, 1,000 or more. Chunks are shown whole, never cut: one that does not fit is left out and counted, so the budget should hold several of the instance's chunks.                                                            |
| `mcp.fetchCharacters`            | Characters `fetch` returns at most, 1,000 or more; a longer document is cut there, and the content health page names it.                                                                                                                                                |
| `mcp.browseCharacters`           | Characters of JSON a `browse` tree takes at most, 1,000 or more: as many levels of folders are listed as fit, and the rest collapsed.                                                                                                                                   |
| `mcp.recent.defaultResults`      | Documents `recent` lists when a call does not ask for a number: no more than `recent.results`, which is also the default when it is under 20.                                                                                                                           |
| `mcp.recent.results`             | Documents a call to `recent` may ask for at most.                                                                                                                                                                                                                       |
| `mcp.language`                   | Optional. The language the documents are written in, a language tag such as `en`. The server tells assistants to search in it, which the index stems and reranks best; unset, it says nothing of the language.                                                          |

A store project's site search (ADR-053) asks AI Search with the same
`mcp.search` settings, whether `mcp.enabled` is on or not, and lists ten
documents at most, each with a short excerpt.

The build writes the resolved values into the access map, so a change takes
effect with the project's next deploy. ADR-042 records what each setting did
when the defaults were first measured, and what AI Search does with the
settings its documentation leaves unsaid; measure a change against the
project's own questions with `ctcdocs-eval-search` before keeping it
([operations](OPERATIONS.md)).

## What people and assistants could not find

A deployment with the MCP server can record what is asked of it, and show
admins every week what the documentation failed to answer
([ADR-051](ADR/051-content-health-shows-what-people-and-assistants-could-not-find.md)):

```json
"insights": {
  "enabled": true
}
```

What is recorded, in the Worker's own D1 database
([ADR-050](ADR/050-the-worker-keeps-operational-state-in-one-d1-database.md)):

- each MCP tool call: the tool, a search's query cut to 200 characters,
  whether it kept to a folder, a date or a format, the access classes the
  reader may read, the assistant's name, how many documents it returned and
  the first five of them, the reranker's best score, the characters of the
  answer and how long it took;
- each settled search on the site: its query, the classes, how many results
  it showed and the page opened from them.

A record names the classes a reader may read, never the reader: no address,
account or group. In a small organization a rare set of classes, with a time
and a query, can still point to a person, which is why only admins read the
report. Query text may hold a name or a sensitive word; it is kept for
`retentionDays` and 30 days more in D1's Time Travel on Workers Paid.

Every Monday, in UTC, the Worker reports the week before: what was not found, grouped
by its words, what is asked most, what is found and not opened, and how the
server is used. Admins see the latest report under **What people could not
find** on the content health page; maintainers print it with
`ctcdocs-insights` ([operations](OPERATIONS.md#insights)).

`insights` needs `mcp.enabled` and `access.admins`, since only admins read
the report. With it on, `ctcdocs-sync validate` requires the `KB_STATE_DB`
database in every environment, each its own, with the platform's migrations,
and the five-minute cron of the site Worker (in Git) or of the publisher (in
the store), as
[Cloudflare setup](CLOUDFLARE_SETUP.md#the-state-database) shows. The deploy
token then needs D1 Edit
([Deploy API token](CLOUDFLARE_SETUP.md#deploy-api-token)). Turned off with
`"enabled": false`, the Worker records nothing new, and still deletes what is
past its retention for as long as the database stays bound; keep the block,
since without it the retention falls back to 90 days.

```json
"insights": {
  "enabled": true,
  "retentionDays": 90,
  "weakScore": 0.2,
  "siteSearch": true
}
```

| Setting                  | Meaning                                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `insights.enabled`       | Whether the Worker records what is asked and reports it weekly.                                                                                                                                    |
| `insights.retentionDays` | Days a record is kept, 14 to 365, 90 unless set. A weekly report quotes queries, so it is kept a week less than the records: at least a week after it is made.                                     |
| `insights.weakScore`     | Optional. The reranker score, 0 to 1, below which a search's best result counts as not found. Unset, the weakest fifth of each week's searches is, which is a relative line until one is measured. |
| `insights.siteSearch`    | Whether searches on the site are recorded as well as MCP calls, `true` unless set.                                                                                                                 |

The build writes these into the access map, so a change takes effect with the
next deploy; the documents' language for grouping queries is `mcp.language`.

## Who may read which folder

A private deployment may close folders to everyone but named Google groups:

```json
"access": {
  "admins": ["docs-admins@example.com"],
  "rules": [
    { "folder": "<Drive folder ID>", "label": "Handbook", "readers": ["*"] },
    {
      "folder": "<Drive folder ID>",
      "label": "Finance",
      "readers": ["finance@example.com", "finance-leads@example.com"]
    }
  ]
}
```

- **A rule covers its folder and everything below it.** `folder` is the Drive
  folder's ID, so renaming or moving the folder does not move the rule.
  `label` is its name, for whoever reviews the configuration; when it no
  longer matches the folder's name in Drive or on the site, the content health
  page and the sync job summary say so.
- **`readers` is a list of group addresses, or `["*"]`** for every signed-in
  member. Addresses are compared without regard to case.
- **A document's readers are the groups every rule on its folder chain
  names.** A rule below another can only narrow it; a group it names that the
  rule above does not admits no one there, and is reported.
- **A folder with no rule on it or above it is closed** to everyone but the
  `admins` groups, who read everything. The reports list every such folder, so
  a new folder does not stay closed unnoticed. A rule may name the Drive root
  to open everything not otherwise ruled.
- **Without an `access` section** every document is open to every member, as
  before. The section is refused while any environment is public, and an
  unknown key in it is an error.

The deployment's Worker enforces the rules on every request. The build follows
them too: the `llms.txt` indexes describe a document only in an index of its
own class, and a home page folder card takes its description only from a
document every member may read. See
[ADR-039](ADR/039-open-a-folder-only-to-the-google-groups-its-rule-names.md).

**Admins see what the rules amount to** at `/access-review/`, which the build
writes only when the project has an `access` section: every folder with its
readers and how each group comes to read it, what needs attention, a view as a
set of groups, and, for a folder without a rule, the rule to paste here. The
address is reserved like the platform's other routes. See
[ADR-045](ADR/045-an-access-review-page-shows-admins-who-may-read-each-folder.md)
and [Who may read what](OPERATIONS.md#who-may-read-what).

**A move in Drive never widens a document's readers by itself.** A change to
these rules takes effect at once, wider or narrower: it is reviewed where this
file is. A document moved — or under a folder moved — to a place whose rules
would let more people read it is published to the readers both places allow,
and listed under Fix now on the content health page, until a rule on its new
folder or a folder above it is added or changed. Meanwhile its folder's page
lists it by title alone. A move back, or a move that narrows, takes effect at
once.

Every build writes `.ctcdocs/access-map.json`, outside `dist`, naming the
access class of every file it built, and one search bundle per class:
`/pagefind/` for every member and `/pagefind-<class>/` for each other class.
The search box merges the bundles the Worker lists for the reader at
`/_kb/classes`; where that route does not answer, it searches `/pagefind/`
alone. Once rules
exist, a built file the map cannot place fails the build, and so does a file
that repeats eight words or more of a document its readers may not open.
Add `.ctcdocs/` to the project's `.gitignore`.

### Letting Google Drive decide

A store project may leave the rules out and let Drive decide instead: a
person reads on the site what Drive lets them open, by whatever way an editor
shared it — with them, a group they are in, the organization, or by link.

```json
"access": {
  "source": "drive",
  "admins": ["docs-admins@example.com"]
}
```

- **`"source": "drive"` needs `content.mode` `"store"`** and refuses `rules`.
- **Each person allows the site, once,** to see their Drive's metadata — names
  and sharing, never contents — when they first sign in. Someone who refuses
  signs in and reads no document; the page they open says how to allow it.
- **Admins read the admin pages** and what Drive opens to them, not every
  document.
- **A share or an unshare needs no publish.** The site asks Drive again for
  each person every half hour, in the background; someone just given a
  document opens it at once with **Check my access again** on the page that
  refused it.
- **Machine keys read no document,** since they have no Google account to ask
  Drive as; the access smoke test checks the gate and the index without one.
  An assistant connected through the MCP server reads as its person.
- **Search finds less for someone who reads a small part of a large site.**
  Each document is a class of its own. Past 40 classes on both sides — those
  the reader may open and the rest — keyword matching gives way to meaning
  alone; past 100, AI Search cannot be told which ones the reader may open:
  it ranks passages from the whole site, and the Worker drops those the
  reader may not read.

[Google Workspace setup](GOOGLE_WORKSPACE_SETUP.md#when-drive-decides-who-reads)
lists what the organization has to allow, and
[Operations](OPERATIONS.md#when-drive-decides-who-reads) what to watch. See
[ADR-059](ADR/059-a-reader-reads-the-documents-google-drive-lets-them-read.md).

## Environments

`deployment.environments` is an open set, not a fixed pair. Name the
environments a project actually has: `production` is required, anything else is
optional, and a project that promotes through a development host simply declares
one. Each name becomes a Wrangler environment and, in the deployment workflow,
one call per environment.

A name is lowercase letters, digits and hyphens, and may not start or end with a
hyphen. Two environments may not share a hostname — a Worker that answers on an
address another environment claims makes every check afterwards ambiguous.

`hostname` is derived from `url`, not written down.

The file is validated when it is imported, so a mistake fails the build rather
than reaching a deployment:

- `visibility`, where present, must be `private` or `public`;
- every environment URL must be a bare HTTPS origin — no credentials, path, or
  query — and no two may be equal;
- `brand.faviconPath`, and `brand.faviconDarkPath` when set, must be root-relative paths beginning with `/`;
- `switcher`, when set, must list between one and eight sites, each with a
  distinct name and an HTTPS address that is not one of the deployment's own
  hosts, and marks at root-relative paths;
- `feedback.url`, when set, must be an HTTPS address without credentials
  holding no placeholder but `{page}`;
- `sync.defaultLocale` must be at least two characters;
- `deployment.workerName` must be a name Cloudflare accepts;
- `sync.generatedBy` must not contain `--` or `<`, which would terminate the
  HTML comment it is embedded in;
- `navigation.landingDocumentTitles` must be a non-empty list of distinct
  titles; two entries differing only in case are rejected rather than merged,
  because the precedence between them would otherwise depend on which one a
  folder happens to contain;
- `navigation.sectionIndexPages` must be present and boolean;
- `navigation.addresses`, where present, must be `stable` or `follow-names`;
- `navigation.nameScripts`, where present, must be a non-empty list of distinct
  Unicode script names that a `\p{Script=…}` escape accepts, such as `Latin`
  or `Cyrillic`;
- `sync.largeDocumentCharacters`, where present, must be a whole number from 1
  to the characters an assistant reads of a document (see below);
- `sync.staleAfterMonths`, where present, and each `months` in
  `sync.staleFolders` must be a whole number from 0 to 120; each
  `sync.staleFolders` entry needs a Drive folder ID listed once, a label and
  its months, and nothing else;
- `sync`, `mcp` and `contentHealth` accept only the settings this page lists;
- `contentHealth.header` must list at least one field, each name once and
  without a colon; its `owner` and `status.field` must be among them, and a
  status it lists must be one that field may have, in one of the three lists;
  `owners` needs `owner`, and lists each name and spelling once;
- `contentHealth.titles` needs its labels, and `contentHealth.drafts` a Drive
  folder ID, a label, and a project with `access`;
- no required value may be empty.

### Changing `sync.generatedBy`

This one is not cosmetic. The marker is written into every generated file, so
changing it rewrites the whole generated corpus. Do it deliberately, in its own
commit, by running a full sync (`ctcdocs-sync sync --full`) rather than by
editing generated files.

## Company facts

A store project can keep its company facts, such as an address, a price,
opening hours or a bank account, in one Google Sheet, and have every
document that names one show its current value
([ADR-060](ADR/060-company-facts-are-kept-in-one-sheet-and-filled-in-at-publish.md)):

```json
"facts": {
  "sheet": "1AbCdEfGhIjKlMnOpQrStUvWxYz"
}
```

The sheet is an ordinary document under the publication root: it has a page,
is searched and scanned for secrets, and its readers are its folder's, or,
with access from Google Drive, those Drive lets open it. Validation refuses
`facts` in a Git project.

**Setting the sheet up.** Each visible tab is a section. Its first row with
text is its header, naming its columns in any case:

| Column        | Required | Holds                                                                                                       |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `Key`         | Yes      | Lowercase letters, digits and `_`, in two or more parts joined by `.`, such as `shipping.spain.free_from`.  |
| `Value`       | Yes      | The value as the sheet shows it, on one line, at most 500 characters; empty when the fact has no value now. |
| `Type`        | No       | `text` (the default), `url`, `email` or `iban`, which the publish checks the value against.                 |
| `Description` | No       | What the fact is, for editors and assistants.                                                               |

Other columns are shown on the sheet's page and are not read as facts;
`Value (<language tag>)` is reserved for values in other languages. Hidden
tabs, rows and columns are not facts. Two settings in Google Sheets keep the
structure from drifting: protect each tab's header row (Data → Protect
sheets and ranges), and give the `Type` column a dropdown of the four types
(Data → Data validation), since a row with any other type gives no value.

**Naming a fact in a document.** Either of two ways:

- a link to `#fact:<key>`, typed as the address in the Google Docs link
  dialog: the link text is what Drive shows, and the site shows the value;
- `{fact:<key>}` in the text, which shows the key in Drive.

The page shows the value as text, and an address or an email address as a
link to it; the Markdown version, which search and assistants read, writes
`[<value>](#fact:<key>)`. A reference in code is left as written. One that
has no value keeps what the document wrote, and the content health page
says why.

**Who sees a value.** A document shows the sheet's values when it may show a
link to the sheet's address; with access from Drive, always. A reference is
a quote: it publishes the value to whoever reads the document. Keep in the
sheet only values every reader of a document that names them may see.

**When something is wrong.** A visible tab with anything on it whose header
lacks `Key` or `Value`, or names `Key`, `Value`, `Type` or `Description`
twice, or a sheet the site cuts short, leaves every fact as the last publish
had it: keep notes and other tables out of the facts sheet, or hide them. A
row with a malformed or repeated key, a type other than the four, an error, a
formula that changes at every export (`NOW`, `TODAY`, `RAND` and the like), or
a value too long or not of its type leaves that key as it was. The content
health page notes each such row on the sheet, and each reference that shows
no value on its document, by key; it never shows a value. A changed fact
renders again only the documents that name it, without exporting them from
Drive.

Assistants read the facts through the MCP server's `facts` tool, which
answers only a person who may read the sheet
([AI assistants](#ai-assistants-mcp)). Once a publish has written facts, do
not roll the site back past the release that added them
([Operations](OPERATIONS.md#rollback)).

## Documents too long to read whole

The content health page measures each document by the text `fetch` returns,
its Markdown version without the front matter, and names those over two lines
([ADR-043](ADR/043-content-health-names-documents-too-long-to-read-whole.md)):
`sync.largeDocumentCharacters`, worth splitting, and `mcp.fetchCharacters`,
which assistants read only the beginning of (100,000 with the MCP server
off). The first is 40,000 unless the project sets it, and never more than
the second: unset, it is the second where the second is lower; set above
it, the configuration fails. The sync reads both, so a change shows on the
page after the next sync, without exporting anything again.

## Stale and near-duplicate documents

The content health page asks for the review of a document nobody has edited
in Drive for longer than `sync.staleAfterMonths`, 12 unless the project sets
it, and names documents that hold nearly the same text as another, or whose
text stands whole inside a longer one
([ADR-049](ADR/049-content-health-names-stale-and-near-duplicate-documents.md)).
A folder in `sync.staleFolders` holds everything below it to its own line,
the nearest listed folder winning; `0` there exempts a folder, such as an
archive of decisions that are meant to stay as they were. Both are measured
on every sync from its own output, so a changed line shows after the next
sync.

## Rules for documents

`contentHealth` states what the project asks of its documents, and the content
health page lists what breaks it
([ADR-061](ADR/061-content-health-checks-a-projects-own-rules-for-its-documents.md)).
Every part is optional, and a rule that is not stated is not checked:

```json
"contentHealth": {
  "header": {
    "fields": [
      { "name": "Type", "values": ["Guide", "Policy"] },
      {
        "name": "Status",
        "values": ["Draft", "Active", "Needs review", "Superseded"]
      },
      { "name": "Owner" }
    ],
    "owner": "Owner",
    "owners": [{ "name": "Avery Example", "spellings": ["A. Example"] }],
    "status": {
      "field": "Status",
      "offSite": ["Draft"],
      "review": ["Needs review"],
      "retired": ["Superseded"]
    }
  },
  "titles": {
    "labels": ["Guide", "Policy"],
    "separator": "—",
    "dates": false,
    "avoid": ["Example Client"]
  },
  "bankAccounts": true,
  "drafts": { "folder": "<Drive folder ID>", "label": "Drafts" }
}
```

- **`header`**: the lines every Google Doc opens with, each `Name: value`. A
  document with a line missing or empty is listed under Fix next, and so is a
  value that is not among the field's `values`, where it has them. Case does
  not matter, and a remark may follow the value: "Draft (checked in May)" is a
  draft. `owner` names the line that says who answers for the document; the
  page then filters by owner and counts the documents without one. On a site
  with `access`, a Google Doc that could not be published is filed under its
  owner too. `owners` is optional: where one person or team is written in
  several ways, it gives the `name` to use and the other `spellings`, each as
  the whole line has it. The letter case does not matter, and a `name` alone,
  without `spellings`, makes one owner of those that differ in it only. A document
  whose `status` is in `offSite` is listed
  under Fix now, and one in `review` under Fix next. One in `retired` is no
  longer in use, and is not listed. None takes a document off the site.
- **`titles`**: every title starts with one of the `labels`, then the
  `separator` with a space on each side (an em dash unless set), then its
  subject. `dates: false` lists a title that holds a year or a date, and
  `avoid` lists words a title leaves out. A title in
  `navigation.landingDocumentTitles` needs no label.
- **`bankAccounts`**: `true` lists a page that holds an IBAN under Fix now.
  The page says how many, never the number. A number filled in from the
  [company facts](#company-facts) is there on purpose and is not listed.
- **`drafts`**: the Drive folder drafts wait in, and what to call it. It is in
  the same Shared Drive, outside the published folders. The page lists the
  files below it, the oldest first. It needs `access`: without access rules
  every reader opens the page. Admins see the names whatever Drive opens to
  them; the site reads no text of a draft.

Readers see what documents say of themselves, too
([ADR-017](ADR/017-full-index-page.md)). The All documents page
is filtered by section, by type, which is the label a title starts with, and
by the header's status and owner; a filter no document has a value for is not
shown. A status counts where the project lists it, among its field's `values`
or in one of the three lists: another one is as if there were none. A status in `review` or `retired` is marked beside the title: on the
document's page, on All documents, in search and in what assistants are told.
Assistants list documents by type, status and owner with `browse`.

A changed rule shows after the next sync, or, in the store mode, after the
publisher is deployed and has run. Nothing is exported again. In a Git project
a document's description, which starts after its header, follows a changed
header rule only once the document is edited or `ctcdocs-sync sync --full` has
run.

## What the home page shows

The page is composed of four blocks in a fixed order — the opening with search,
the folder cards, the recently updated band, and the full index — and two of
them are the project's to size.

`home.recentLimit` is how many rows the recent band lists. Six is a fortnight on
a slow corpus and an afternoon on a busy one, so the number belongs to the
deployment rather than to the platform. Documents with no recorded source
modification time are not in the band at all; they are still listed everywhere
else.

`home.start` names the page a newcomer reads first: the address of a page the
project writes by hand under `src/content/docs`, such as `about`. The opening
links to it with that page's own title, so renaming the page renames the link,
and an address with no page behind it fails the build. Without the setting the
opening carries no such link.

`home.corpusIndex` decides whether the home page ends with every document,
grouped by folder. Keeping it is right for a corpus a reader can take in at a
glance; dropping it suits a deployment where the home page is meant to be an
entrance rather than a table of contents.

**The index is published either way.** It has a page of its own at
`/documents/`, served on every deployment, and the home page either carries a
copy of it or links to it. Folder headings are addressable there —
`/documents/#<folder>` — which is where a folder card and a breadcrumb segment
land when that folder has no page of its own. See
[ADR-017](ADR/017-full-index-page.md).

**Search finds the home page by its title alone.** Everything below the title,
`home.lede` included, repeats what the documents hold or is interface text, so
it is kept out of the index. A folder with no page of its own is found by its
name at its heading in the full index. See
[ADR-036](ADR/036-index-the-home-page-by-its-title-and-a-folder-where-it-has-its-address.md).

Two consequences worth knowing:

- `documents` is a reserved address, as are `auth`, `pagefind` and `assets`,
  which the Worker, search and original files use. A new Drive folder or
  document named "Documents" is allocated a suffixed slug instead, and a corpus
  that claimed the address before it was reserved fails `ctcdocs-sync validate`
  until the source is renamed in Drive.
- A project that passes its own `sidebarPrefix` to `ctcdocsConfig` links the
  page itself. The platform default links it under "Documentation".

## What is not in the configuration file

**Secrets and per-environment addresses** are environment variables, listed in
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#environment), or Worker secrets,
listed in [CLOUDFLARE_SETUP.md](CLOUDFLARE_SETUP.md#the-site-worker).
`SYNC_SITE_BASE_URL`, `SYNC_DEFAULT_LOCALE` and `CTCDOCS_BASE_URL` fall back to
this file and only need a value when a run should target something else, such
as a separate test corpus.

**Brand artwork and color** are files, not values:

- `public/favicon.svg` — the mark, also shown beside the wordmark in
  the header.
- `src/styles/brand.css` — the accent triad for each theme.

They are files because the accent carries measured contrast ratios. The
accessibility suite runs axe against both themes and fails on a contrast
regression, so measure a replacement accent against the two grounds named in
`brand.css` before committing it. See [DESIGN.md](DESIGN.md).

**Editorial pages** — `src/content/docs/*.md` — are hand-written by the project
that owns the wiki, and sit alongside the generated corpus rather than inside
it.

**The deployment target itself** — `wrangler.jsonc`, and on a private
deployment `wrangler.directory.jsonc` (in Git) or `wrangler.publisher.jsonc`
(in the store) — is hand-written, because Wrangler reads
its own configuration file and cannot be handed values from elsewhere.
`ctcdocs-sync validate` fails when a Worker name or a custom domain disagrees
with `site.config.json`, or when a private deployment's files lack any part of
the gate, so the two cannot drift apart silently.

## Standing a project up

A project installs the packages; it does not fork this repository. What it owns
is its identity, its brand, its content and its workflows — the list in the
[README](../README.md#what-a-project-looks-like). The whole setup, step by
step, with every value and where it goes, is
[Setting up a CTCDocs site](NEW_PROJECT.md).

## Why the checks stay honest

The browser suites take their sample documents from `data/docs-index.json` and
the generated asset tree rather than naming a document, so they assert the
shape of a corpus and pass against any of them. A test that hardcodes a slug, a
hostname, or a product name is a bug; use `loadSiteConfiguration` from
`@ctcstack/ctcdocs-core` and the helpers in
`packages/astro/tests/support/corpus-fixtures.ts` instead.

This is the property that lets one platform serve deployments it has never
heard of, and it is the first thing a contribution is checked against.
