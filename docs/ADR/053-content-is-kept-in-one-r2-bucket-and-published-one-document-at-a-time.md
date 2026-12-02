# ADR-053: Content is kept in one R2 bucket and published one document at a time

- Status: Accepted. First written 2026-10-27; revised 2026-12-01 (a
  container that rebuilt and redeployed the site, started by the Drive
  probe); revised 2026-12-02: each changed document is published on its own
  by a Workflow into one bucket, which the Worker serves pages from and AI
  Search indexes. No container, and no site build or deploy for an edit.
- Date: 2026-12-02
- Owners: CTCStack
- Supersedes, as the slices that build it land:
  - ADR-002 and ADR-009 in full: no schedule is left; the publisher's daily
    run is the backstop;
  - ADR-003 in part: the orchestration in GitHub Actions and the state kept
    in Git. Inventory reconciliation stays;
  - ADR-010 in part: the Markdown projection is a stored object without front
    matter, not a page Astro prerenders;
  - ADR-039 in part: the access map is kept by the publish, not bundled into
    the Worker; search is no longer split into Pagefind bundles per class;
    navigation and listings are drawn for the reader;
  - ADR-041 in part: the site Worker no longer copies documents to R2;
  - ADR-042 in part: the objects AI Search indexes are written by the publish.
- Amends:
  - ADR-057: the probe moves into the publisher and starts its Workflow. The
    pause between runs and the Actions budget go; the quiet period and the
    longest wait stay;
  - ADR-056: the scan in a Workflow is a port of the rules, and `scan`
    digests the port;
  - ADR-050: a publish record joins the kinds of record.
- Restores ADR-040: the directory Worker keeps the directory snapshot only.

## Context

**The content sits outside the access boundary.** The sync commits the
generated Markdown, files, manifest and reports to the project repository
(ADR-002). A repository has no read control by path, keeps every removed
document in its history, and is read by every app installed on it.
Restricting folders to Google groups (ADR-039) means little while every
reader of the repository reads them all.

**A publish rebuilds the whole site for one edit.** A document changes; the
run converts it, builds every page with Astro, checks the whole build and
deploys both Workers. In GitHub a run costs 10 to 12 billed Actions minutes,
which is why the probe pauses half an hour between runs and keeps a monthly
budget (ADR-057). A container publisher measured 3.8 minutes for one
document, 56% of it the build, and 7.4 minutes for a full re-export. Every
deploy also keeps the content in the Worker's last hundred versions.

**The content is kept twice.** The generated tree in Git is the store; the
site Worker copies each document's Markdown projection to an R2 bucket that
AI Search indexes (ADR-041, ADR-042).

**People and agents read one document in two forms.** An agent reads its
Markdown projection: a title heading, links to other documents' Markdown,
long tables in parts (ADR-042, ADR-046). A person reads the page rendered
from the document's own Markdown inside the site's layout. Both derive from
the same converted text.

**What Cloudflare offers, checked on 2026-12-02:**

- AI Search indexes only the R2 keys its `include_items` patterns match, so
  one bucket can hold files it must not index. A sync job, started at most
  every 30 seconds, reindexes the objects that changed and drops deleted
  ones. An instance has at most five metadata fields.
- A Workflow runs durable steps with retries, each within a step's CPU time.
  Its steps share one isolate's 128 MB. Cloudflare keeps what a step returns,
  up to 1 MiB, with step names and errors, as the Workflow's state.
- An R2 binding cannot be made read-only.

**Constraints:**

- **The manifest holds state Drive cannot give back:** stable addresses,
  rename redirects, short IDs (ADR-005, ADR-021, ADR-022) and the readers
  history that keeps a move from widening readers (ADR-039).
- **A document that fails for a reason of its own keeps its previous
  version** (ADR-026); any other failure stops the run.
- **Every Google identity is read-only.**
- **The Worker fails closed,** and decides every request against the access
  map.
- **Output is deterministic,** and a publish cut short changes nothing a
  reader sees.
- **A Worker runs no binary and no full Astro build:** no `gitleaks`, no
  `sharp`, no Vite.

## Decision

### One bucket, one text, two views

**The project's R2 bucket, named in `deployment.contentBucket`, is the
store.** Nothing generated is committed to Git. Each environment has its own
bucket, publisher and AI Search instance, as it has its own Workers, all
reading the same Drive. The bucket holds:

| Key                            | What it is                                                      |
| ------------------------------ | --------------------------------------------------------------- |
| `text/<hash>.md`               | The document's own Markdown, as converted: the renderer's input |
| `md/<short ID>.md`             | Its Markdown projection for agents; the only indexed prefix     |
| `html/<short ID>/<hash>.html`  | Its rendered parts: main column, contents, head metadata        |
| `files/<file ID>/<hash>.<ext>` | Its images and files                                            |
| `state/manifest-<hash>.json`   | The manifest                                                    |
| `state/map-<hash>.json`        | The access map the site Worker reads                            |
| `state/current.json`           | The pointer to the current and the previous manifest and map    |
| `runs/<run ID>/…`              | A run's working files, deleted when it ends                     |
| `reports/…`                    | Content health and the latest publish report                    |

- **`text/` is the canonical text.** It is named by its hash and never
  changes, so a re-render, a re-projection or a recovery needs no Drive. It
  has no front matter: the facts front matter held live in the manifest.
- **`md/` is derived from `text/`** by the projection ADR-042 and ADR-046
  define, without front matter. AI Search indexes it with `class`, `title`,
  `short_id` and `hash` as metadata. MCP `fetch` and the Markdown projection
  serve it.
- **`html/` and `files/` never change,** named by the hash of their bytes. A
  part carries no script or style and links no layout asset, so a code
  release never leaves a stored page pointing at assets that are gone, and
  the page's content security policy stays the shell's.
- **The manifest is the security state:** every document's address, short
  ID, class, readers history, outbound links and the hashes of its objects,
  and the versions of the converter, the renderer and the schema. It holds no
  time of the run, so equal states have equal names.
- **The map is what serving needs and nothing more:** addresses, redirects,
  short IDs, classes and their groups, each document's hashes, the navigation
  tree and the facts its listings show.
- **A class is named by the rules its readers come from,** not by the
  readers. Changing a rule's groups rewrites the map, not `md/` or the index,
  so search for its documents does not go blank while they are reindexed.

**Every view is judged by the map.** A page's parts, a file, the projection,
`fetch` and every search passage are served only while the object's hash is
the one the map gives its document and the reader may read its class. An
object or an index entry that lags a publish therefore hides a document for
a while, and never opens one.

**How a publish writes:**

1. `text/`, `html/` and `files/` objects, under new names.
2. The `md/` objects of changed documents, and the deletion of removed ones.
3. The manifest and the map, then one conditional write of
   `state/current.json`: the publish's single commit point.
4. An AI Search sync, or at the next tick if one is in cooldown.
5. The deletion of `runs/<run ID>/`.

A publish cut short before step 3 leaves the map where it was: what it wrote
is either unnamed or refused by its hash, and the next run, which still sees
the change in Drive, does the work again. A publish over unchanged Drive
writes nothing.

**Every run makes `md/` match the current manifest.** It lists `md/` with
its metadata, and rewrites from `text/` or deletes every object whose hash
differs. A run that died between steps 2 and 3 is repaired by the next.

**What is kept:**

- **Manifests and maps for 90 days,** whatever else is deleted: they are
  small, and they keep the state Drive cannot give back.
- **Content objects while the current or the previous manifest names
  them.** Each run deletes `text/`, `html/` and `files/` objects neither
  names that were uploaded more than a day ago, and never a `state/` object
  younger than 90 days or the pointer. The day covers an isolate still
  holding the previous map, and a run that was counted dead while still
  writing.
- **Reports:** the latest, replaced by each run.

**Recovery is a code rollback.** A deployed version that differs from the
manifest's re-renders every document from `text/`, and a converter change
exports again only the documents it affects. A manifest that is wrong is
replaced by pointing `current.json` at a kept one, by hand; the next run
then publishes Drive's state from there with the code deployed.

### The publisher

**Each deployment gets one more Worker, the publisher,** with no route. It
holds the synchronization identity's key, and binds the bucket, the AI Search
instance and the D1 database. It runs the probe and the publish Workflow. A
public deployment, which has no directory Worker (ADR-057), has the site
and the publisher.

**Untrusted files are parsed away from the directory key.** The publish
reads ZIP archives, HTML, PDFs and workbooks someone uploaded to Drive. In
the directory Worker, a flaw in a parser would reach the key that reads the
Workspace's groups. In the publisher it reaches the Drive key, which the
publish holds anyway. The probe moves with the Drive key, so one Worker
holds it.

**The directory Worker goes back to its one job (ADR-040).** It reads the
groups its deployed configuration names: the admins and the groups of the
access rules. A group named only in a readers history is not read, so its
members lose that access until a rule names it again: the snapshot fails
closed.

**The probe starts a publish when Drive changes.** It reads Drive as ADR-057
says: every five minutes, the sync's own selection, a fingerprint, Drive
still for five minutes or a change waiting twenty, one run at a time, a
backoff for a run that keeps failing. The quiet period stays because every
title a publish sees becomes an address and a redirect for good, and a
rename typed over several minutes would leave one for each step. The pause
between runs and the Actions budget go: a publish costs no Actions minutes
and touches only what changed. The probe also starts a run:

- **at the first tick of a new deployed version,** to re-render;
- **once a day without a change,** the backstop the schedule was: it
  reconciles everything the manifest names and records the run on content
  health;
- **from "Sync now"** on content health, through a service binding, at most
  once a minute.

**A publish is a Workflow:**

1. **Plan.** Read the current manifest, list Drive with the sync's inventory
   selection, and reconcile the two as the sync does today: added, changed,
   moved and removed documents and folders. Allocate the addresses and short
   IDs of new and moved documents before anything is converted, since links
   are resolved against them. Write the plan to `runs/<run ID>/`.
2. **Publish each changed document:** export it from Drive, convert it,
   scan it for secrets (ADR-056), render its parts, and write its objects.
   The documents that link to a renamed or moved one, known from the
   manifest's outbound links, are rendered and projected again from
   `text/`, without Drive. Documents
   are published several at a time within one isolate's memory, a large file
   alone. A document that fails for a reason of its own keeps its previous
   version; any other failure stops the run, which then changes nothing.
3. **Assemble** the manifest and the map: classes from the project's access
   rules, the readers history, the navigation tree, outbound links, versions.
4. **Check** them before they count: every key under an allowlisted prefix,
   a compile-time constant; every document and file placed by the map; every
   class's groups named by the rules or the admins; no document readable by
   more than its folder's rules and its readers history allow.
5. **Write** as above, and reconcile `md/`.
6. **Record** one row per changed document in D1: its short ID, when it was
   edited in Drive and when it was published. The next tick adds when AI
   Search finished, so the run does not wait for indexing. This is a kind of
   record ADR-050 does not list, written after the commit, never in a
   request's path, holding no text and no reader, and kept 90 days.

**A Workflow keeps nothing it should not.** A step returns identifiers,
hashes and counts; steps are named by short ID; a step catches its errors
and returns a code, since an exception's message can quote the content.
Content goes to the bucket inside the step that produced it.

**The renderer is the site's own Markdown pipeline:** Astro's Markdown
processor with the platform's remark plugins and Starlight's asides and
heading links, run per document in the Workflow on `text/`. Expressive
Code's frames for code blocks are ported to it.

**The secret scan is the platform's own port of the rules** the project
scans with, since no binary runs in a Worker. It runs on a linear-time
regular expression engine, as `gitleaks` does, so a large export cannot
spend a step's CPU time on backtracking. CI checks the port against
`gitleaks` on the fixture corpus, and `scan` in ADR-056's hold digests the
port instead of the binary.

**Images are stored as the sync converts them,** cropped as ADR-031 says.
Resizing and WebP through the Images binding is a slice of its own,
measured against today's page weight.

**No second pipeline.** A failed publish leaves the site and the pointer as
they were, and the probe tries again. A GitHub workflow that could publish
instead would be a second implementation to keep working, and would put the
content on GitHub's runners again.

### Serving

**CI builds the shell once per code release.** Astro builds a page template
with slots for a document's parts, the navigation and the head metadata;
the hand-authored pages; and the styles, scripts and fonts. They are the
site Worker's static assets. Content is never part of a deploy.

**Versions overlap by one.** The map and the parts carry a schema version.
The site Worker accepts the current one and the one before it, and CI
deploys the publisher before the site, so a release never leaves the site
facing a map it cannot read.

**The site Worker assembles each page:**

- it reads the map from the bucket at most once every 30 seconds per
  isolate, by its ETag, and keeps its bytes in the Cache API by name, so a
  new isolate does not fetch it from the bucket;
- when a check fails, it keeps the map it has for at most 5 minutes after
  its last successful check; past that, or with no map, it admits no one;
- it refuses a map whose classes name a group the deployed configuration
  does not, and admits no one;
- it reaches the bucket only through a wrapper that reads;
- it resolves the address, a redirect or a short link through the map, and
  decides the request against the reader's groups (ADR-040) and the
  document's class;
- it streams the shell with the document's parts and the navigation drawn
  for the reader's classes, as `private, no-store`. Parts are kept in the
  Cache API by their name once the request is decided.

**Everything listed is listed for the reader.** The navigation, the
previous and next links, folder pages, the home page's lists, the full
index and `llms.txt` are drawn from the map for the reader's classes, and
kept per set of classes until the map changes. Nothing names a document the
reader cannot open:

- its title appears in no list;
- a folder appears only when it holds something the reader may read;
- a redirect or a short link to it answers as an unknown address does;
- the refusal page names no title.

No response carries another document's text beyond the titles and
descriptions its reader may read, so ADR-039's check of body text across
classes has nothing left to check.

**The Worker renders no Markdown and transforms no content per request.**
It places parts the publish rendered into a template the build produced,
and draws lists from the map.

**Files** are served from `files/` after the decision for the document that
owns them. **MCP** keeps its tools (ADR-041, ADR-042, ADR-044).

**Search is AI Search, for people as for agents.** The site's search asks
the same instance with the reader's classes as a filter, and judges every
passage by the map, as MCP does. It searches when the reader submits or
pauses typing, within the per-reader limit the Worker already keeps (ADR-051),
and a public deployment's within a limit per client address. Pagefind and
its bundles per class go.

**The index follows the bucket.** One AI Search instance per environment
indexes it with `include_items: ["md/**"]`, `class`, `title`, `short_id`
and `hash` as metadata fields, and a 15-minute sync interval as the backstop
for a sync that was not started.

### Checks

- **Code checks run in CI:** formatting, lint, types and unit tests; the
  fixture corpus published into a local bucket; the denial suite, the search
  check and the browser and accessibility suites run against the site
  Worker serving it; the rendered parts, navigation and listings compared
  with Starlight's own markup for the fixture; the scan's port compared with
  `gitleaks`.
- **The content gate runs on every publish,** in step 4, on the manifest and
  the map about to count.
- **Content health** is computed after a publish and daily, from the bucket,
  and never holds one back.
- **A weekly layout check against the real content** is not kept: running it
  would put the content outside Cloudflare, and what a document's content
  does to a page, such as a table too wide to read, belongs on content
  health.

### Local development

**`content pull` copies the bucket's current state into the local bucket**
`wrangler dev` serves, with the developer's own Cloudflare login. It reads
only; the publisher alone writes.

### Kept from the previous revision

These decisions, already built and cited as ADR-053 in code and runbooks,
stand:

- CI runs on every push to a pull request that is not a draft, cancelling
  the previous run, and once on a merge to `main`.
- The sync records how long each phase takes.
- The sync records an unpublished file with its modification time and tries
  it again only when that changes; a file held for a secret scan finding is
  also tried again when the scan's setup changes (ADR-056).
- Until a deployment moves, its GitHub sync exports eight documents at a
  time and runs the content gate on the tree it commits.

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
  converted one at a time within the runtime's limits in a Cloudflare remote
  preview.
- Two changes are needed. `inflateRawSync` from `node:zlib` with
  `maxOutputLength` throws "Memory limit exceeded" in `workerd` for output
  within the limit, which the ZIP reader relies on. And a Worker bundle
  picks Turndown's browser build, which needs `DOMParser`; the Node build
  with its own DOM works.
- **A document's whole way through the publish is a few seconds,** most of
  it Drive's export.

**The renderer runs in a Worker.** The platform's and Starlight's Markdown
plugins, run per document in `workerd` on each document's own Markdown,
rendered all 415 pages in about 4 seconds, 4 to 6 ms each at the median.
Against the content of the pages the build makes:

- 257 identical, about 100 of them except the image tags Astro's image
  pipeline rewrites;
- 153 differing only by a platform component around the body: the frames
  of 35 videos, 17 spreadsheets and 5 PDFs, which contain the body whole,
  and the listings of 96 folder pages, which become lists drawn for the
  reader;
- 3 differing by Expressive Code's frames around code blocks, which the
  spike left out;
- 2 with no built page at their address to compare.

It needed a stub for the virtual module Astro's Cloudflare adapter gives
Prism, which the site does not use.

**One shell serves every page.** With the navigation, the contents, the main
column and the head metadata taken out, all 413 document pages left one
template of about 14 KB, apart from optional head tags by kind of source.
The navigation is 157 KB of an average 199 KB page.

**Starlight cannot render from R2.** Starlight 0.41 reads documents only
from the build-time `docs` collection, so on-demand rendering would still
bake the content into a build.

**One bucket serves AI Search.** An instance over a bucket laid out by
document, with 60 documents of which 10 in a second class:

- indexed only `md/`: HTML, images, the manifest and a Markdown file outside
  `md/` were not;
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
- **One Markdown object for agents and pages:** the projection ADR-042 and
  ADR-046 measured for agents is not what the page renders from.
- **A signature on the map:** the writer that matters, the publisher, would
  hold the key, and members of the Cloudflare account can deploy code
  anyway.
- **Publishing at every tick without a quiet period:** titles typed over
  several minutes would leave addresses and redirects for good.

### The invariants this changes

These lines of `AGENTS.md` change as the slices land:

- **"Technical source of truth"** becomes the text, projections, rendered
  parts, files, manifest and map in the project's R2 bucket.
- **"Astro + Starlight + Pagefind on Cloudflare Workers Static Assets"**
  becomes an Astro and Starlight shell on Workers Static Assets, content
  served from R2 and search through AI Search.
- **"against the build's access map"** becomes against the access map the
  publish keeps in the bucket, checked against the deployed configuration.
  The map no longer deploys and rolls back with the Worker; whoever can
  write the bucket can change it, which bounds access at rest by membership
  of the Cloudflare account, as the R2 copy and KV are today.
- **"Do not add server-side rendering … serves pages and files as built and
  never changes one"** becomes: the Worker places the parts a publish
  rendered into the shell the build produced, and draws navigation and
  listings from the map for the reader. It renders no Markdown and
  transforms no content.
- **"a copy of each document's Markdown in R2 … Neither the bucket nor the
  index decides access"** becomes: R2 is the store, written by the publisher
  alone, and holds the map; the Worker decides with the map, and nothing
  else in the bucket or the index decides.
- **The kinds of D1 record** gain the publish record.
- **The Drive probe** runs in the publisher. Its state and the Workflow's
  hold no name, path or text.
- **The synchronization identity's key** lives only in the publisher's
  secret, and GitHub no longer borrows the identity.

## Consequences

### Positive

- **The content leaves GitHub,** and with it the history, the clones and the
  apps that read the repository.
- **Access by group holds everywhere from one map:** pages, files, listings,
  search, MCP. Readers stop seeing the titles of documents they cannot open.
- **One store, one text.** The page and the agent's projection derive from
  the same object, and AI Search, MCP and the site read the same bucket.
- **An edit reaches readers within about ten minutes,** a quiet tick and a
  few seconds, and search about 40 seconds later, against 15 to 20 minutes
  today and more during a long editing session.
- **A publish touches only what changed:** no build, no deploy, no Actions
  minutes, no container. The probe's pause and budget go with them.
- **Crash-safe by construction:** one commit point, every view checked by
  hash, and every run repairs `md/`.
- **A removed document leaves every serving path** at the next publish, the
  index after its sync, and the bucket within about two days. No Worker
  version keeps it.
- **Fewer credentials:** the publisher holds no deploy token and no GitHub
  App key; once a deployment has moved, neither the App nor the federated
  login is needed for content.

### Negative

- **The platform draws its own pages around Starlight's markup.** The shell
  is Starlight's, but the navigation, the listings and the assembly are the
  platform's, and a Starlight upgrade that changes its markup must be
  followed. CI compares them with Starlight's output.
- **The access map lives in a bucket the Workers can write.** Code keeps the
  site Worker to reads and checks the map against the deployed rules, but
  the boundary at rest is the Cloudflare account.
- **A rule change takes effect at the next tick after its deploy,** within
  five minutes, not at the deploy.
- **Pages depend on R2 at request time.** Today's static assets would
  survive an R2 outage; the assembled pages survive one for at most 5
  minutes per isolate, and a page reads its parts from the bucket or the
  cache.
- **The site's search depends on AI Search,** its availability and its
  price: queries beyond the month's included ones are billed, shared by
  people, agents and every environment. Pagefind's search in the browser
  goes.
- **A Worker's limits bound the publish.** A document must convert and
  render within a step's CPU time and, with the others in flight, one
  isolate's 128 MB. A document that does not is held back as ADR-026 holds a
  document that fails.
- **The secret scan becomes a port of the rules,** which can drift from
  `gitleaks`; CI compares them.
- **Images lose Astro's resizing and WebP** until the Images slice.
- **Each environment reads Drive and fills its own index,** and indexing a
  new instance is slow: about 25 minutes for 60 documents in the spike, so a
  migration or a change of chunking needs time planned.
- **Git's diff, log and blame no longer cover content.** The publish report
  replaces them.
- **Local development needs `content pull` first.**
- **The astro package changes most:** page assembly, listings drawn per
  reader, search, and the build split into a shell. The archive store merged
  for this record's previous revision is not used by any deployment, and the
  layout by document replaces it.

### Follow-up

- **Slices, each one reviewable:**
  1. The converter runs in `workerd`: the ZIP reader's output limit and the
     Turndown build, with the sync's tests run in `workerd` too.
  2. The store: `text/`, `md/`, `html/`, `files/`, the manifest, the map and
     the pointer, and `content pull`, replacing the archive.
  3. The publisher: the probe moved from the directory Worker, and the
     Workflow writing the store. The site Worker's copy to R2 goes, and AI
     Search indexes the bucket.
  4. The renderer and the shell: parts rendered at publish, pages assembled
     by the site Worker, navigation and listings per reader, search through
     AI Search.
  5. Content health and the reports from the bucket, after each publish and
     daily.
  6. A deployment's migration: both pipelines side by side and compared, the
     switch, then a repository without content or its history, and the
     GitHub App and the federated login removed.
- **Now, in each deployment:** set the AI Search instance's sync interval to
  15 minutes, as ADR-041 says; it is 24 hours, the default since November.
- **Measure** the time a page takes with its bucket read, and the cost of
  AI Search with people searching too, after a month.
- **As the slices land:** mark ADR-002 and ADR-009 superseded, ADR-003,
  ADR-010, ADR-039, ADR-041 and ADR-042 in part, and revise ADR-050, ADR-056
  and ADR-057; update `AGENTS.md`, `README.md`, `docs/DEPLOYMENT.md`,
  `docs/OPERATIONS.md`, `docs/NEW_PROJECT.md`, `docs/CONFIGURATION.md`,
  `docs/CLOUDFLARE_SETUP.md` and `docs/LOCAL_DEVELOPMENT.md`.
