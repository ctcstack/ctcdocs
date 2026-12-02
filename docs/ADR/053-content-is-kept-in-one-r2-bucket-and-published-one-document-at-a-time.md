# ADR-053: Content is kept in one R2 bucket and published one document at a time

- Status: Accepted. First written 2026-10-27; revised 2026-12-01 (a
  container that rebuilt and redeployed the site, started by the Drive
  probe); revised 2026-12-02: each changed document is published on its own
  by a Workflow into one bucket, which the Worker serves pages from and AI
  Search indexes. No container, and no site build or deploy for an edit.
- Date: 2026-12-02
- Owners: CTCStack
- Supersedes, as the slices that build it land:
  - ADR-002 and ADR-009 in full;
  - ADR-003 in part: the orchestration in GitHub Actions and the state kept
    in Git. Inventory reconciliation stays;
  - ADR-010 in part: the Markdown projection is the stored document, not a
    page Astro prerenders;
  - ADR-039 in part: search is no longer split into Pagefind bundles per
    class, and navigation and listings are drawn for the reader;
  - ADR-041 in part: the site Worker no longer publishes documents to R2 on
    a schedule;
  - ADR-042 in part: the bucket AI Search indexes is the store, not a copy.
- Amends ADR-057: the probe moves into the publisher and starts its
  Workflow; its pause between runs and its Actions budget go. ADR-040 is
  restored: the directory Worker keeps the directory snapshot only.

## Context

**The content sits outside the access boundary.** The sync commits the
generated Markdown, files, manifest and reports to the project repository
(ADR-002). A repository has no read control by path, keeps every removed
document in its history, and is read by every app installed on it.
Restricting folders to roles (ADR-039) means little while every reader of
the repository reads them all.

**A publish rebuilds the whole site for one edit.** A document changes; the
run converts it, builds every page with Astro, checks the whole build and
deploys both Workers. In GitHub a run costs about ten billed Actions
minutes, which is why the probe waits for a quiet period, pauses half an
hour between runs and keeps a monthly budget (ADR-057). A container
publisher measured 3.8 minutes for one document, 56% of it the build, and
7.4 minutes for a full re-export. Every deploy also keeps the content in the
Worker's last hundred versions.

**The content is kept twice.** The generated tree in Git is the store; the
site Worker copies each document's Markdown to an R2 bucket that AI Search
indexes (ADR-041, ADR-042).

**People and agents read the same document.** An agent reads its Markdown;
a person reads the HTML drawn from that Markdown inside the site's layout.
Nothing in either requires a second store.

**What Cloudflare offers, checked on 2026-12-02:**

- AI Search indexes only the R2 keys its `include_items` patterns match, so
  one bucket can hold files it must not index.
- A sync job can be started from a Worker at most every 30 seconds; files
  are reindexed when their object changes.
- A Workflow runs durable steps with retries; each step runs within a
  Worker's limits, 128 MB of memory among them. What a step returns is kept
  by Cloudflare as the Workflow's state.

**Constraints:**

- **The manifest holds state Drive cannot give back:** stable addresses,
  rename redirects, short IDs (ADR-005, ADR-021, ADR-022) and the readers
  history that keeps a move from widening readers (ADR-039).
- **A document that fails to convert keeps its previous version** (ADR-026).
- **Every Google identity is read-only.**
- **The Worker fails closed,** and decides every request against the access
  map.
- **Output is deterministic,** and a publish cut short changes nothing a
  reader sees.
- **A Worker runs no binary and no full Astro build:** no `gitleaks`, no
  `sharp`, no Vite.

## Decision

### One bucket, laid out by document

**The project's R2 bucket, named in `deployment.contentBucket`, is the
store.** Nothing generated is committed to Git. The bucket holds:

| Key                            | What it is                                                       |
| ------------------------------ | ---------------------------------------------------------------- |
| `md/<short ID>.md`             | The document's Markdown, without front matter                    |
| `html/<short ID>/<hash>.html`  | Its rendered parts: the main column, the contents, head metadata |
| `files/<file ID>/<hash>.<ext>` | Its images and files                                             |
| `state/manifest-<hash>.json`   | The manifest, with the access map and the navigation tree        |
| `state/current.json`           | The pointer: the current and the previous manifest               |
| `reports/…`                    | Content health and the publish report                            |

- **`md/` is the canonical text and the only prefix AI Search indexes.**
  Its objects carry `class`, `title` and `short_id` as metadata, as ADR-041's
  copy does. MCP `fetch`, the Markdown projection and the renderer read the
  same object. The facts that front matter held today live in the manifest,
  so nothing indexed is bookkeeping.
- **`html/` and `files/` are immutable,** named by the hash of their bytes.
  A part never links the layout's styles or scripts, so a code release never
  leaves a stored page pointing at assets that are gone.
- **The manifest is the security state.** It records every document's
  address, short ID, class, readers history and the hashes of its objects;
  the access map (classes to groups, ADR-039) and the tree navigation is
  drawn from. It is serialized deterministically and named by its hash.

**How a publish writes:**

1. New `html/` and `files/` objects, under new names.
2. The new manifest, then one conditional write of `state/current.json`.
3. The `md/` objects of changed documents, and the deletion of removed ones.
4. An AI Search sync, tried again on the next run if one is in cooldown.
5. The deletion of every `html/`, `files/` and `state/` object that neither
   the current nor the previous manifest names.

The pointer moves before `md/` changes. Every view the Worker serves is
judged by the manifest, so a lagging `md/` object or index hides a document
for a while, never opens one: text a move has just narrowed is judged by
its new class at once. A publish over unchanged Drive writes nothing and
leaves the pointer where it is.

**There is no history beyond the previous manifest.** Rolling back is
pointing `current.json` at it. What a publish changed is computed from the
two manifests and shown on content health.

### The publisher

**Each deployment gets one more Worker, the publisher,** with no route. It
holds the synchronization identity's key and the bucket's binding, and runs
the probe and the publish Workflow. A public deployment, which has no
directory Worker (ADR-016), has the site and the publisher.

**Untrusted files are parsed away from the directory key.** The publish
reads ZIP archives, HTML, PDFs and workbooks someone uploaded to Drive. In
the directory Worker, a flaw in a parser would reach the key that reads the
Workspace's groups. In the publisher it reaches the Drive key, which the
publish holds anyway. The probe moves with the Drive key, so one Worker
holds it, and the directory Worker goes back to its one job (ADR-040).

**The probe starts a publish when Drive changes.** It reads Drive as ADR-057
says: every five minutes, the sync's own selection, a fingerprint, one run
at a time, a backoff for a run that keeps failing. The quiet period, the
pause between runs and the Actions budget go: they existed because a run
cost Actions minutes and rebuilt the site, and a publish now costs neither.
It also starts one when the deployed code version differs from the one the
manifest records, so a platform upgrade reaches every page without an edit.

**A publish is a Workflow:**

1. **Plan.** Read the current manifest, list Drive with the sync's
   inventory selection, and reconcile the two as the sync does today:
   added, changed, moved and removed documents and folders.
2. **Publish each changed document,** eight at a time, each in its own step:
   export it from Drive, convert it, scan it for secrets (ADR-056), and
   render its parts. A document that fails keeps its previous version.
3. **Assemble** the new manifest: addresses, short IDs, redirects, classes
   from the project's access rules, the readers history and the navigation
   tree.
4. **Check** the new manifest before it counts: every key in the allowlist,
   every document and file placed by the access map, every class known, no
   document readable by more than its folder's rules allow.
5. **Write** as above.
6. **Record** one row per changed document in D1 (ADR-050): its short ID,
   when it was edited in Drive, when it was published and when AI Search
   finished. No text, no reader.

**A step returns identifiers, hashes and counts only.** Content goes to the
bucket inside the step that produced it, because Cloudflare keeps what a
step returns as the Workflow's state.

**A new code version re-renders every document from `md/`** and the
manifest, without reading Drive. A converter change exports again only the
documents it affects, as the sync does today.

**The renderer is the site's own Markdown pipeline:** Astro's Markdown
processor with the platform's remark plugins and Starlight's asides and
heading links, run per document in the Workflow. The spike below found its
output identical to the build's.

**The secret scan is the platform's own port of the rules** the project
scans with, since no binary runs in a Worker. CI checks the port against
`gitleaks` on the fixture corpus, and `scan` in ADR-056's hold digests the
port instead of the binary.

**Images are stored as the sync converts them,** cropped as ADR-031 says.
Resizing and WebP through the Images binding is a slice of its own,
measured against today's page weight.

**No second pipeline.** A failed publish leaves the site and the pointer as
they were, and the probe tries again; "Sync now" on content health starts a
run through a service binding, at most once a minute. A GitHub workflow that
could publish instead would be a second implementation to keep working, and
would put the content on GitHub's runners again.

### Serving

**CI builds the shell once per code release.** Astro builds a page template
with slots for a document's parts, the navigation and the head metadata;
the hand-authored pages; and the styles, scripts and fonts. They are the
site Worker's static assets. Content is never part of a deploy.

**The site Worker assembles each page:**

- it reads the manifest from the bucket at most once every 30 seconds per
  isolate, by its ETag. A manifest it cannot read admits no one;
- it resolves the address, a redirect or a short link through the manifest,
  and decides the request against the reader's groups (ADR-040) and the
  document's class;
- it streams the shell with the document's parts and the navigation drawn
  for the reader's classes, as `private, no-store`.

**Everything listed is listed for the reader.** The navigation, the
previous and next links, folder pages, the home page's lists, the full
index and `llms.txt` are drawn from the manifest for the reader's classes,
and kept per set of classes until the manifest changes. A reader no longer
sees the titles of documents they cannot open, which ADR-039 left for later.
No response carries another document's text beyond the titles and
descriptions its reader may read, so ADR-039's check of body text across
classes has nothing left to check.

**The Worker renders no Markdown and transforms no content per request.**
It places parts the publish rendered into a template the build produced,
and draws lists from the manifest.

**Files** are served from `files/` after the decision for the document that
owns them. The **Markdown projection** is the `md/` object, decided the same
way. **MCP** keeps its tools (ADR-041, ADR-042, ADR-044): `fetch` reads
`md/`, and returns an object only while its hash is the manifest's.

**Search is AI Search, for people as for agents.** The site's search asks
the same instance with the reader's classes as a filter, and judges every
result by the manifest, as MCP does. Pagefind and its bundles per class go.

**The index follows the bucket.** One AI Search instance per environment
indexes the bucket with `include_items: ["md/**"]` and `class`, `title` and
`short_id` as its metadata fields.

### Checks

- **Code checks run in CI:** formatting, lint, types and unit tests; the
  fixture corpus published into a local bucket; the denial suite, the search
  check and the browser and accessibility suites run against the site
  Worker serving it; the rendered parts, navigation and listings compared
  with Starlight's own markup for the fixture.
- **Content checks run on every publish,** in step 4, on the manifest that
  is about to count.
- **A weekly layout check against the real content** is not kept: what
  breaks a layout is code, which CI meets on the fixture. Revisit if a
  document's content breaks a page in practice.

### Local development

**`content pull` copies the bucket's current state into the local bucket**
`wrangler dev` serves, with the developer's own Cloudflare login, and writes
nothing to the real bucket. Only the publisher writes.

### What the spike measured

A spike on 2026-12-02 ran the parts of this design against one deployment's
real content: 309 documents in 105 folders, 415 Markdown pages. Its
Cloudflare resources and every copy of the content were deleted afterwards.

**The converter runs in a Worker.** The sync's conversion of 274 documents
(201 Google Docs through their HTML export, 51 through Markdown, 17
spreadsheets, 5 PDFs; the 35 videos have only metadata) gave byte for byte
the output it gives in Node:

| Kind             | Conversion, median / p95 / max | Export from Drive, median |
| ---------------- | ------------------------------ | ------------------------- |
| Doc, HTML export | 45 / 257 / 1,183 ms            | 3.3 s                     |
| Doc, Markdown    | 9 / 24 / 48 ms                 | 2.0 s                     |
| Spreadsheet      | 13 / 222 / 222 ms              | 1.0 s                     |
| PDF              | 116 / 217 / 217 ms             | 3.7 s                     |

- The 48 heaviest documents, up to a 20.8 MB PDF and a 9.2 MB HTML export,
  converted within the runtime's limits in a Cloudflare remote preview.
- Two changes are needed. `inflateRawSync` from `node:zlib` with
  `maxOutputLength` throws "Memory limit exceeded" in `workerd` for output
  within the limit, which the ZIP reader relies on. And a Worker bundle
  picks Turndown's browser build, which needs `DOMParser`; the Node build
  with its own DOM works.
- **A document's whole way through the publish is a few seconds,** most of
  it Drive's export.

**The renderer runs in a Worker.** The platform's and Starlight's Markdown
plugins, run per document in `workerd`, rendered all 415 pages in about
4 seconds, 4 to 6 ms each at the median. Against the content of the pages
the build makes:

- 260 identical, 100 of them except the image tags Astro's image pipeline
  rewrites;
- 153 differing only by a platform component around the body: the frames
  of 35 videos, 17 spreadsheets and 5 PDFs, which contain the body whole,
  and the listings of 96 folder pages, which become lists drawn for the
  reader;
- 3 differing by Expressive Code's frames around code blocks, which the
  spike left out.

It needed a stub for the virtual module Astro's Cloudflare adapter gives
Prism, which the site does not use.

**One shell serves every page.** With the navigation, the contents, the main
column and the head metadata taken out, all 413 document pages left one
template of about 14 KB, apart from optional head tags by kind of source.
The navigation is 157 KB of an average 199 KB page.

**Starlight cannot render from R2.** Starlight 0.41 reads documents only
from the build-time `docs` collection, so on-demand rendering would still
bake the content into a build.

**One bucket serves AI Search.** An instance over a bucket laid out as
above, with 60 documents of which 10 in a second class:

- indexed only `md/`: HTML, images, the manifest and a Markdown file under
  `state/` were not;
- with the first class as its filter, returned none of the second class's
  documents; with both, found them;
- found an edit 38 seconds after its object was written and a sync started;
- dropped a deleted document from its results about 7 minutes after;
- took about 25 minutes to index the 60 documents the first time, retrying
  files refused as `vectorize_rate_limited`.

### What was not chosen

- **The container publisher** this record chose on 2026-12-01: an image, a
  third Worker, three credentials and a fallback workflow, to rebuild and
  redeploy the whole site for each edit.
- **The sync as a Workflow and the build in one GitHub job:** the content
  would pass through GitHub's runners and each edit would still build and
  deploy the site, at Actions minutes each.
- **Rendering Markdown in the Worker per request:** the pipeline runs there,
  but rendering at publish keeps the request path to a lookup and an
  assembly, and lets the publish check what readers will get.
- **A bucket for the store and another for the index:** path filtering makes
  the second one a copy with nothing to gain.

### The invariants this changes

These lines of `AGENTS.md` change as the slices land:

- **"Technical source of truth"** becomes the Markdown, files, rendered
  parts and manifest in the project's R2 bucket.
- **"The Worker … serves pages and files as built and never changes one"**
  becomes: the Worker places the parts a publish rendered into the shell the
  build produced, and draws navigation and listings from the manifest for
  the reader. It renders no Markdown and transforms no content.
- **The site Worker's R2 copy** is gone: the bucket is the store, and only
  the publisher writes it.
- **The Drive probe** runs in the publisher, and its state, with the
  Workflow's, holds no name, path or text.
- **The synchronization identity's key** lives only in the publisher's
  secret, and GitHub no longer borrows the identity.

## Consequences

### Positive

- **The content leaves GitHub,** and with it the history, the clones and the
  apps that read the repository.
- **Access by role holds everywhere from one manifest:** pages, files,
  listings, search, MCP. Readers stop seeing the titles of documents they
  cannot open.
- **One store.** AI Search, MCP, the projection and the site read the same
  objects.
- **An edit reaches readers within one tick and a few seconds,** about five
  minutes at most, and search about 40 seconds later, against 15 to 20
  minutes today and more during a long editing session.
- **A publish touches only what changed:** no build, no deploy, no Actions
  minutes, no container. The probe's pause and budget go with them.
- **A removed document is gone** from the store, the index and every serving
  path once the next publish runs and the previous manifest moves on. No
  Worker version keeps it.
- **Fewer credentials:** no deploy token and no GitHub App once a deployment
  has moved; the publisher holds only the Drive key.

### Negative

- **The platform draws its own pages around Starlight's markup.** The shell
  is Starlight's, but the navigation, the listings and the assembly are the
  platform's, and a Starlight upgrade that changes its markup must be
  followed. CI compares them with Starlight's output.
- **Pages depend on R2 at request time.** Today's static assets would
  survive an R2 outage; the assembled pages would not, and each page adds a
  bucket read to its response time.
- **The site's search depends on AI Search,** its availability and its
  price: queries beyond the month's included ones are billed. Pagefind's
  search in the browser goes.
- **A Worker's limits bound the publish.** A document must convert and
  render within 128 MB and a step's CPU time. The spike's heaviest fit; a
  larger one is held back as ADR-026 holds a document that fails.
- **The secret scan becomes a port of the rules,** which can drift from
  `gitleaks`; CI compares them.
- **Images lose Astro's resizing and WebP** until the Images slice.
- **Expressive Code must be ported** to the renderer.
- **An R2 binding cannot be read-only,** so only code review keeps the site
  Worker from writing the bucket.
- **Indexing a new instance is slow,** about 25 minutes for 60 documents in
  the spike, so a migration or a change of chunking needs time planned.
- **Git's diff, log and blame no longer cover content.** The publish report
  replaces them.
- **Local development needs `content pull` first.**
- **The astro package changes most:** page assembly, listings drawn per
  reader, search, and the build split into a shell. The archive store merged
  for this record's previous revision is replaced before it is released.

### Follow-up

- **Slices, each one reviewable:**
  1. The converter runs in `workerd`: the ZIP reader's output limit and the
     Turndown build, with the sync's tests run in `workerd` too.
  2. The store laid out by document, the manifest pointer and
     `content pull`, replacing the archive.
  3. The publisher: the probe moved from the directory Worker, and the
     Workflow writing `md/`, `files/` and the manifest. The site Worker's
     publishing schedule goes, and AI Search indexes the bucket.
  4. The renderer and the shell: parts rendered at publish, pages assembled
     by the site Worker, navigation and listings per reader, search through
     AI Search.
  5. Content health and the reports from the bucket, after each publish and
     daily, never in a publish's way.
  6. A deployment's migration: both pipelines side by side and compared,
     the switch, then a repository without content or its history, and the
     GitHub App and the federated login removed.
- **Measure** the time a page takes with its bucket read, and the cost of
  AI Search with people searching too, after a month.
- **As the slices land:** mark ADR-002 and ADR-009 superseded, ADR-003,
  ADR-010, ADR-039, ADR-041 and ADR-042 in part, and revise ADR-057; update
  `AGENTS.md`, `README.md`, `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`,
  `docs/NEW_PROJECT.md`, `docs/CONFIGURATION.md`,
  `docs/CLOUDFLARE_SETUP.md` and `docs/LOCAL_DEVELOPMENT.md`.
