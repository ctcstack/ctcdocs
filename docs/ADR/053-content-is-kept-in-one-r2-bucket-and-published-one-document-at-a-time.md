# ADR-053: Content is kept in one R2 bucket and published one document at a time

- Status: Accepted. First written 2026-10-27; revised 2026-12-01 (a
  container that rebuilt and redeployed the site, started by the Drive
  probe); revised 2026-12-02: each changed document is published on its own
  by a Workflow into one bucket, which the Worker serves pages from and AI
  Search indexes. No container, and no site build or deploy for an edit.
  Revised 2026-12-03: the store is one of two modes a project chooses; the
  Git pipeline stays the other, and neither costs a project of the other
  mode time or money. Revised again 2026-12-03, as the publisher landed:
  one document to a Workflow step until a measurement says otherwise, and
  how the configuration names the mode and the buckets. Revised again
  2026-12-03, as the probe moved: it starts the GitHub sync only from the
  migration on (slice 6), and keeps the Drive-wide quiet period until the
  quiet period per document lands. Revised 2026-12-04, as the scan's port
  landed: its engine, what it follows of `gitleaks` and what it refuses.
  Revised again 2026-12-04, as the scan joined a document's step: what it
  reads, under which paths, and how the project's files reach it.
  Revised again 2026-12-04, as the publisher started the index: a run that
  committed starts the AI Search sync in a step of its own, a sync the
  instance refuses is owed to the probe's next tick, and MCP over the
  bucket and the removal of the site Worker's copy to R2 move to slice 4.
  Revised again 2026-12-04, as the renderer landed: a part holds the
  document's content alone, its frame is the shell's, and how the renderer
  follows the site's build.
  Revised again 2026-12-04, as the publish began writing parts: they are
  rendered in the write step with the `md/` projection, since the link
  rule needs every document's final class; the rule applies to both views;
  a stored file is served at its key; and the renderer's version is the
  platform's release.
  Revised again 2026-12-04, as the site Worker began reading the store: a
  store project deploys its own entry point to the same gate, which reads
  the deployed `access` section and writes the readers it finds as the
  gate's classes; a folder answers as unknown until folder pages are drawn
  from the map, and a file is served by byte range.
  Revised again 2026-12-04, as the shell landed: the build places slots in
  one page, its markers and values, and the Worker joins the pieces with
  the parts and the map's facts without parsing HTML; the page's title is
  the shell's, so the head part holds no `<title>`.
  Revised again 2026-12-04, as the frames landed: a shell for each frame a
  page has, chosen by the document's format, and the map holds each
  document's Drive file, its source link and its frame's facts.
  Revised again 2026-12-04, as the navigation was drawn per reader: the
  build cuts Starlight's sidebar and previous and next links into
  templates the Worker fills with the part of the map's tree a reader's
  classes may read, kept per set of classes; folder pages and the lists
  follow in two more pull requests.
  Revised again 2026-12-04, as folder pages were drawn: a folder with a
  published document has a page, read by the classes of the documents
  below it, which lists the rows its reader may read in a shell of its
  own; the trail links each folder, and the navigation leads each group
  with its page as a Git project's sidebar does.
  Revised again 2026-12-04, as `llms.txt` was written per reader: the site
  Worker writes the site's index and each top-level section's from the
  map's tree for the reader's classes, so a store build writes neither;
  the home page's lists and the full index follow in one more pull request.
  Revised again 2026-12-04, as the home page and the full index were drawn
  per reader: the build cuts both from the platform's own components over
  a sample corpus, and the site Worker fills them with the part of the
  map's corpus a reader's classes may read, so a store build injects
  neither page; the four pull requests of navigation and listings are in.
  Revised again 2026-12-04, as MCP moved to the bucket: a store project's
  MCP server reads each document's `md/` object by the map, judges a
  document by its page's class and a passage by the store class of a
  document the reader may open, and the map carries each document's
  length; the site Worker copies nothing to R2. Revised again 2026-12-04,
  as the site's search moved to AI Search: it asks with the project's
  `mcp.search` settings whether MCP is on or not, lists ten documents with
  a short excerpt each, and holds each reader to a Rate Limiting binding;
  the public daily cap waits until a store project serves a public
  environment through its Worker. Revised again 2026-12-04, as the store
  suite landed: CI publishes the fixture corpus from its synthetic Drive
  into a local bucket with the publisher itself and runs the store site
  Worker over it, signed in through the real gate; a store build leaves
  out a generated corpus its repository still holds; and the developer's
  local site
  reads the real bucket through a remote binding, not a copy. Revised
  2026-12-05, as the local site landed: it is built once and served by the
  store site Worker at a local address, with a copy of the access map that
  names only that address, a real Google sign-in through a development
  client of the developer's own, and the database left unbound. Revised
  again 2026-12-05, as slice 5 began: it lands in three pull requests; the
  publish record expires its own old rows; the probe's age is read through
  a service binding from the publisher, by an admin and by a machine key;
  and content health and the access review are rendered by functions the
  build and the publisher share. Revised again 2026-12-05, as the reports
  began: after every run the publisher writes the title report and the
  sync report in the shapes a Git sync writes them, the access review is
  derived from the manifest when its page is rendered, and the reports
  land in two pull requests, notes second. Revised again 2026-12-05, as
  the move began: the Git manifest reaches the bucket as one object the
  first publish reads, which exports every document again, stops for one
  it cannot publish, and checks what it kept before it writes; the move
  lands in parts, the seed first. Revised again 2026-12-05, as the
  comparison landed: a command reads both sides, the bucket through a
  remote binding, and names each difference by code and Drive ID.
  Revised 2026-12-06, as the move's environment landed: a Git project
  moves one environment other than production to the store first and
  runs it beside its Git site; that environment's build is a store build;
  the publisher's probe there starts its own Workflow, so it never starts
  the GitHub sync; and production is seeded from Git anew when it moves.
  Revised 2026-12-07, to run a store project on two Workers: the
  publisher's cron also refreshes the directory snapshot and does the
  database's upkeep, so a store project deploys no directory Worker and
  its site Worker has no schedule; one service account, given both
  read-only roles, reads Drive and the directory, so the Drive key and the
  directory key are one key in the publisher; every environment in the
  store runs its probe on that cron; and the OAuth library keeps its
  records in the state namespace, so no project binds a namespace of its
  own for them.
- Amended by [ADR-059](059-a-reader-reads-the-documents-google-drive-lets-them-read.md) in a project that takes its access from Drive:
  each document is a class of its own, and the caches kept per set of
  classes are bounded
- Date: 2026-12-07
- Owners: CTCStack
- Supersedes, as the slices that build it land, and for a project in the
  store mode only:
  - ADR-002 and ADR-009 in full: no schedule is left; the publisher's daily
    run is the backstop;
  - ADR-003 in part: the orchestration in GitHub Actions and the state kept
    in Git. Inventory reconciliation stays;
  - ADR-010 in part: the Markdown projection is a stored object without front
    matter, not a page Astro prerenders;
  - ADR-033 in part: a store build writes no `llms.txt`; the site Worker
    writes the site's and each top-level section's for each reader, so an
    entry is described wherever it is listed;
  - ADR-039 in part: the access map is kept by the publish, not bundled into
    the Worker; a class names the rules its readers come from, not a set of
    readers; search is no longer split into Pagefind bundles per class;
    navigation and listings are drawn for the reader, so titles of closed
    documents stop being shown and the check of body text across classes
    goes; a closed document answers as an unknown address, so the refusal
    page that names its groups goes;
  - ADR-041 in part: the site Worker no longer copies documents to R2;
  - ADR-042 in part: the objects AI Search indexes are written by the publish.
- Amends, once the publisher lands, for a project in the store mode:
  - ADR-040: the publisher's cron refreshes the snapshot, with the key that
    reads Drive, and no directory Worker is deployed;
  - ADR-041: the OAuth library's records are kept in the state namespace;
  - ADR-050: a publish record joins the kinds of record;
  - ADR-056: the scan in a Workflow is a port of the rules, and `scan`
    digests the port;
  - ADR-057: the probe moves into the publisher and starts its Workflow. The
    quiet period applies to each document; the pause between runs and the
    Actions budget go.

## Context

**The content sits outside the access boundary.** The sync commits the
generated Markdown, files, manifest and reports to the project repository
(ADR-002). A repository has no read control by path, keeps every removed
document in its history, and is read by every app installed on it.
Restricting folders to Google groups (ADR-039) means little while every
reader of the repository reads them all.

**A publish rebuilds the whole site for one edit.** A document changes; the
run converts it, builds every page with Astro, checks the whole build and
deploys both Workers. In GitHub a run costs 11 to 12 billed Actions minutes,
which is why the probe pauses half an hour between runs and keeps a monthly
budget (ADR-057). A container publisher measured 3.8 minutes for one
document, 56% of it the build, and 7.4 minutes for a full re-export. Every
deploy also keeps the content in the Worker's last hundred versions.

**The content is kept twice.** The generated tree in Git is the store; the
site Worker copies each document's Markdown projection to an R2 bucket that
AI Search indexes (ADR-041, ADR-042).

**People and agents read one document in two forms.** An agent reads its
Markdown projection: a title heading and links to other documents' Markdown
(ADR-010), and long tables in parts (ADR-046). A person reads the page
rendered from the document's own Markdown inside the site's layout. Both
derive from the same converted text.

**What Cloudflare offers, checked on 2026-12-02:**

- AI Search indexes only the R2 keys its `include_items` patterns match, so
  one bucket can hold files it must not index. A sync job, started at most
  every 30 seconds, reindexes the objects that changed and drops deleted
  ones. An instance has at most five metadata fields, returned with each
  result. Instances created since 2026-11-02 sync every 24 hours unless set
  otherwise; 15 minutes is the shortest interval.
- A Workflow runs durable steps with retries, each within a step's CPU time,
  30 seconds by default and up to 5 minutes. Its steps run in an isolate
  whose 128 MB is shared with whatever else it runs. Cloudflare keeps what a
  step returns, up to 1 MiB, with step names and errors, for the Workflow's
  retention: 7 days by default.
- An R2 binding cannot be made read-only.

**Constraints:**

- **The manifest holds state Drive cannot give back:** stable addresses,
  rename redirects, short IDs (ADR-005, ADR-006, ADR-021, ADR-022) and the
  readers history that keeps a move from widening readers (ADR-039).
- **A document that fails for a reason of its own keeps its previous
  version** (ADR-026); any other failure stops the run.
- **Every Google identity is read-only.**
- **The Worker fails closed,** and decides every request against the access
  map.
- **Output is deterministic,** and a publish cut short opens nothing to
  anyone.
- **A Worker runs no binary and no full Astro build:** no `gitleaks`, no
  `sharp`, no Vite.

## Decision

### Two modes, one per project

**A project keeps its content in one of two modes,** named once in its
configuration:

- **`git`:** the pipeline ADR-002, ADR-003 and ADR-039 describe. The sync
  runs in GitHub Actions and commits the content, the site is built and
  deployed with it, and Pagefind searches it. It stays as it is.
- **`store`:** the bucket and the publisher this record decides.

The configuration says it as `"content": { "mode": "git" }` or
`{ "mode": "store" }`; a project that says nothing is in the Git mode. In
the store mode every environment names its own bucket,
`deployment.environments.<name>.bucket`; in the Git mode an environment
names none, so a bucket cannot be configured for a project that does not
use it. The one exception is a move (see Migration): a Git project's
environment other than production may say `"content": "store"` and name
a bucket, and production moves with the project's mode.

A project chooses by what it needs and what it pays for: the Git mode costs
Actions minutes for each sync and keeps the content in the repository; the
store mode costs Workers, Workflows and AI Search, and keeps the content in
Cloudflare. A project may move from Git to the store (see Migration).

**Neither mode costs a project of the other anything.** The rules:

1. **The mode is read once,** by the build and the deploy, from
   `site.config.json`. Nothing in a hot path, such as a request, a
   document or a Workflow step, branches on it.
2. **Each mode has its own entry points:** the sync's CLI and workflows for
   Git; the publisher Worker, its Workflow and the store's site Worker for
   the store. A deployment bundles and runs only its mode's code, and a test
   checks each mode's bundles hold none of the other's.
3. **The shared core is plain functions both modes call,** with no layer
   between: the plan (`planRun`), a document's conversion
   (`convertDocument`), the access rules and the directory. A mode gives
   them what it read, in the shape they take.
4. **A change to the shared core slows neither mode.** Each mode records
   the time of its phases: the sync already does, and the publisher records
   each step's. A change that makes either slower is not merged without a
   reason.
5. **The platform's CI pays once.** One job, not one per mode, so the setup
   is paid once; each mode's checks run only when a path they depend on
   changes, and a change to the shared core runs both, one after the other.
   A change to documentation alone runs none.

**Parity is not promised.** What the store makes possible, such as titles
hidden from readers who cannot open them, is built for the store; the Git
mode keeps working and is changed only where a change is cheap.

### One bucket, one text, two views

**The store is an R2 bucket of the environment's own.** Nothing generated
is committed to Git. The configuration names a bucket per environment, as
the Workers' names are. The bucket holds:

| Key                            | What it is                                                          |
| ------------------------------ | ------------------------------------------------------------------- |
| `text/<hash>.md`               | The document's own Markdown, as converted: the renderer's input     |
| `md/<short ID>.md`             | Its Markdown projection for agents; the only indexed prefix         |
| `html/<short ID>/<hash>.html`  | Its rendered parts: main column, contents, head lines               |
| `files/<file ID>/<hash>.<ext>` | Its images and files                                                |
| `state/manifest-<hash>.json`   | The manifest                                                        |
| `state/map-<hash>.json`        | The access map the site Worker reads                                |
| `state/current.json`           | The pointer to the current and the previous manifest and map        |
| `runs/<run ID>/<name>`         | A run's working files                                               |
| `reports/<name>.json`          | The title report and the sync report content health reads           |
| `reports/<name>.html`          | The report pages' bodies, drawn from those reports and the manifest |

- **`text/` is the canonical text,** without front matter: the facts front
  matter held live in the manifest. Links to other documents are stored as
  their permanent links, and an image as its key in the store,
  `files/<file ID>/<hash>.<ext>`, which the renderer maps to the address
  it serves the file at.
- **`md/` is derived from `text/`** by the projection ADR-010, ADR-042 and
  ADR-046 define, without front matter. AI Search indexes it with `class`,
  `title`, `short_id` and `hash` as metadata, where `hash` digests the
  projection's bytes with its class, title and short ID, like ADR-041's
  copy with the short ID added: a rename, a move or a new projection changes
  it. MCP `fetch` and the
  Markdown projection serve it. The map gives each document that hash and
  the projection's length in characters, which the MCP tools report
  without reading the object (ADR-044).
- **`text/`, `html/` and `files/` are named by the hash of their bytes** and
  never change. A part carries no script or style, links no layout asset
  and names no class of one build, so a code release never leaves a stored
  page pointing at assets or styles that are gone, and the page's content
  security policy stays the shell's. What frames a document's body, as a
  PDF's file, a spreadsheet's tools or a recording's player do, is the
  shell's, drawn from the map's facts.
- **The manifest is the security state:** every document's address, short
  ID, class, readers history, outbound links and the names of its objects,
  and the versions of the converter, the renderer and the schema. It holds no
  time of the run, so equal states have equal names.
- **The map is what serving needs and nothing more:** addresses, redirects,
  short IDs, each document's class and object names, the navigation tree and
  the facts its listings show.

**A class names the rules its readers come from.** A class is the set of
rules that give a document its readers, by the rules' folders, and, for a
move that waits for a rule (ADR-039), the groups the document had, which
only ever narrow it. The site Worker turns rules into groups from the
configuration it was deployed with:

- **a group the configuration does not name admits no one,** and nothing
  else changes;
- **a document whose class does not match its place admits admins only:**
  the map carries the folder tree, and the Worker compares the rules its
  configuration places on the document's folders with the rules its class
  names. A rule added, removed or moved at a deploy therefore narrows at
  once, in either order of deploys, and the next publish settles the class.

So the map can place a document in a class but cannot invent readers, and a
change to a rule's groups takes effect when the site deploys, as ADR-039
says, without touching `md/` or the index.

**Every view is judged by the map.** A page's parts, a file, the projection,
`fetch` and every search passage are served only while the object is the one
the map names for its document, and the reader may read its class. A search
passage needs that and its own `class` metadata to be readable, as MCP checks
today. An object or an index entry that lags a publish therefore hides a
document for a while, and never opens one.

**How a publish writes,** in what the Workflow below calls its write step:

1. `text/`, `html/` and `files/` objects, written again even if they exist.
2. The `md/` objects of changed documents, and the deletion of removed ones.
3. The manifest and the map, then one conditional write of
   `state/current.json`: the publish's single commit point.
4. An AI Search sync, in a step of its own, only when the commit wrote a
   new state. A sync the instance refuses, because one is running or it is
   cooling down, or that does not start within 30 seconds, is owed: the
   run still finishes, its output says so, and in production the probe
   starts the sync on each tick after it until the instance takes it. A
   run that failed or was terminated owes one too, as it may have failed
   after its commit. The 15-minute interval below is the backstop for a
   probe that cannot, and for another environment, which runs no probe.
5. The deletion of `runs/<run ID>/`, then garbage collection against the
   pointer just written.

A publish cut short before write 3 leaves the map where it was: what it wrote
is either unnamed or refused by its hash, so it opens nothing, though a
projection it rewrote or deleted is hidden until the next run, which still
sees the change in Drive and does the work again. A retry that finds its own
state already in place counts as committed. A publish over unchanged Drive
writes nothing.

**Every run checks the store against the current manifest.** Every object
the manifest names must exist, and a missing one makes its document changed.
`md/` is listed with its metadata, and every object whose hash differs is
rewritten from `text/` or deleted. A run that died between writes 2 and 3,
or a pointer set back by hand, is repaired by the next run.

**What is kept:**

- **Manifests and maps for 90 days,** whatever else is deleted: they are
  small, and they keep the state Drive cannot give back.
- **Content objects while a state the pointer knows names them.** The
  pointer records when each state became current, and remembers for at
  least an hour the states that stopped being current, and when. Garbage collection reads
  the pointer and deletes `text/`, `html/` and `files/` objects, and `runs/`
  files, that none of its states names and that were uploaded more than a
  day ago: the hour covers an isolate still holding an older map, the day a
  run counted dead while still writing. It never deletes a `state/` object
  younger than 90 days, the pointer, or a key outside the layout under the
  prefixes it lists, which it counts instead.
- **Reports:** the latest, replaced by each run.

**Recovery is a code rollback.** A run under a deployed version that differs
from the manifest's renders every document again from `text/`; a new
converter version exports every document again, so `text/` never mixes
converter versions. A manifest that is wrong is replaced by pointing
`current.json` at a kept one, by hand; the next run exports what that
manifest names but the bucket no longer holds, then publishes Drive's state
with the code deployed.

### The publisher

**Each deployment has two Workers: the site and the publisher,** which has
no route. The publisher holds the key of one service account, which reads
Drive and, through a read-only admin role, the Workspace's groups and
users. It binds the bucket, the AI Search instance, the site's state
namespace and the D1 database. It runs the probe, the publish Workflow
and, on the probe's cron, the directory refresh (ADR-040) and the
database's upkeep (ADR-050), which a Git project's directory and site
Workers do. A store project deploys no third Worker, and its site Worker
has no schedule. The publisher is Cloudflare-specific throughout.

**One key reads Drive and the directory.** The first design kept the
directory key in the directory Worker, so that a flaw in a parser of the
ZIP archives, HTML, PDFs and workbooks someone uploaded to Drive reached
only the Drive key, which the publish holds anyway. That bought a third
Worker, a second service account and a second key for each deployment,
for a narrow gain: both identities are read-only, and the directory role
reads names, addresses and memberships the Workspace's members can see in
its directory already. With one Worker, a parser flaw reaches that read
as well, and nothing it could change. A project that wants the two kept
apart sets the directory reader's key as the publisher's `DIRECTORY_KEY`,
which the refresh reads instead; the cost of a Worker stays gone either
way.

**The refresh reads the groups its deployed configuration names** (ADR-040):
the admins and the groups of the access rules, from the build's access
map, which the publisher is bundled with and deployed with before the
site, so the site is never ahead of the groups it names. A group kept only
by a readers history is not read, so its members lose that access: it
fails closed. A refresh that fails leaves the last snapshot, which ages
until the site admits members only to what every member reads, as
ADR-040 says, and fails the cron's run, so the failure is logged. It
runs every five minutes rather than ten, which doubles the Directory and
Groups Settings API reads; a deployment's few groups stay far below
Google's quotas.

**In a Git project the probe stays in the directory Worker** and starts the
sync workflow, as ADR-057 says; nothing below changes it.

**Every environment in the store runs its probe,** on the cron that keeps
its snapshot. Each has its own bucket, publisher and AI Search instance.

**The probe starts a publish when Drive changes.** It reads Drive as ADR-057
says: every five minutes, the sync's own selection, a fingerprint, one run
at a time, a backoff for a run that keeps failing. The pause between runs
and the Actions budget go: a publish costs no Actions minutes and touches
only what changed. It also starts a run:

- **at the first tick of a new deployed version,** to render again;
- **once a day without a change,** the backstop the schedule was;
- **from "Sync now"** on content health, through a service binding, at most
  once a minute.

**The quiet period applies to each document and folder.** In any run, a
document or folder changed in the last five minutes keeps its previous
version, unless its change has waited twenty. Every title and folder name a
publish sees becomes an address and a redirect for good, so a rename typed
over several minutes must not be caught halfway, whatever started the run;
and an editor's long session no longer holds back other documents.

- **A held document never stays wider than its new place:** it takes the
  narrower of its previous and its current class at once.
- **A held change is not forgotten:** the run returns when its earliest held
  change becomes due, and the probe starts a run at the first tick after
  that, whether or not Drive changed again.

Until the quiet period per document lands, the publisher's probe keeps the
Git probe's over the whole Drive: a run starts once Drive has been still for
five minutes, or a change has waited twenty. "Sync now" reaches the probe's
Durable Object, which starts every run, so a request and a tick never start
two.

**A publish is a Workflow:**

1. **Plan.** Read the current manifest, list Drive with the sync's inventory
   selection, and reconcile the two as the sync does today: added, changed,
   moved and removed documents and folders. Allocate the addresses and short
   IDs of new and moved documents before anything is converted, since links
   are resolved against them. Write what the plan is made from to
   `runs/<run ID>/`: the Drive listing and the state it read. Each step
   makes the plan again from them, as the plan is a pure function of them,
   so no step passes the plan to another.
2. **Publish each changed document:** export it from Drive, convert it,
   scan it for secrets (ADR-056), and write its `text/` and `files/`
   objects. Each document is a step of its own, and all of them run at once.
   A failure is then its document's alone, and a retry repeats one
   document. Putting several documents in a step would spend fewer steps,
   but waits for a measurement on the real corpus to show that it is
   needed; a run has 10,000 steps by default. A step writes the document's
   facts to `runs/<run ID>/`, with a digest of the link targets it was
   converted against.
3. **Confirm the plan.** List Drive once more, and hold back every exported
   document whose folder or name has changed since the plan, or that is no
   longer in the selection: it keeps its previous version, narrowed as
   above, and the next run publishes it under its new place. The documents
   that link to a held one are rendered again from `text/` against what it
   keeps. An edit alone changes no address or class, so it is not held.
   Such a hold is not recorded in the manifest: the next run tries the
   document again, whatever its version. A hold changes the link targets of
   the documents that link to it, so their steps run again in a second
   round, confirmed in turn; a run whose plan has not settled after three
   rounds stops.
4. **Assemble** the manifest and the map: classes from the project's access
   rules and the readers history, the navigation tree, outbound links,
   versions. Each changed document's parts and `md/` object are made here
   from its `text/`, as are those of a document a link of which shows
   another address now, known from the manifest's outbound links: the link
   rule below needs every document's final class, which only this step
   knows.
5. **Check** them before they count, with the Worker's own decision code and
   apart from the code that assembled them: every key under an allowlisted
   prefix, a compile-time constant; every document and file placed by the
   map; every group that can read a document allowed by its folders' rules
   and, while a move waits, also by its readers history.
6. **Write** as above, then start the index's sync when the write
   committed. A last step removes the run's files and what the pointer no
   longer names.
7. **Record** one row per changed document in D1: its short ID, when it was
   edited in Drive and when it was published. This is a kind of record
   ADR-050 does not list, written after the commit, never in a request's
   path, holding no text and no reader, and kept 90 days. A document
   counts as changed when the new manifest holds it at a Drive version the
   previous did not; one rendered again or moved was not edited, and a
   store's first state, which replaced none, records nothing. The step
   reads both manifests by the pointer, whose commit time it records, so
   what a Workflow keeps of it stays a word, whatever the corpus's size. It
   writes in one transaction, keeps the row a replayed step already wrote,
   and deletes the rows past 90 days, so the record keeps itself without a
   schedule. A failure is logged by its kind and dropped: the content is
   out, and the record never fails the run.
8. **Report**, after every run, whether its write committed or not, so
   content health is as fresh as the last run, the daily one included:
   `reports/title-report.json` and `reports/sync-report.json`, in the
   shapes a Git sync writes to `data/`, made by the same functions, so
   content health reads in both modes what it reads in Git. They come
   from the run's listing, its plan and the manifest current after its
   write; the title facts of a document this run converted come from its
   step's facts, kept with them, and any other keeps what the report
   before recorded, so the step runs before the run's files are removed.
   A document whose facts an earlier shape recorded is converted again
   once, as the sync does (ADR-034): the plan step reads the report and
   records which. The sync report's notes are measured from what the
   bucket publishes, as the sync measures its output: each page's text,
   read and parsed once a run for the near duplicates (ADR-049) and the
   archives pages hand out (ADR-054), each page's length as the manifest
   records it for the MCP server, and each image's size from one listing
   of `files/`. A page's tree is many times its text, 51 MB for a real
   corpus of 416 documents and 3.1 MB of text, so each page is parsed and
   let go, and only its shingles and its links to Drive files are kept:
   15 MB for that corpus and 40 MB for three times it, within a Worker's
   128 MB. Reading and parsing took 1.5 seconds in Node and the near
   duplicates 0.1; three times the corpus took about 4.5, so the step
   reads every page on every run rather than keep a cache of them. A
   failure is logged by its kind and dropped, as the record's is. The
   access review needs nothing kept: the manifest holds every folder,
   document and readers' history it reads, so it is derived when its page
   is rendered. The step then draws the two report pages' bodies,
   `reports/content-health.html` and `reports/access-review.html`, with
   the functions a Git project's routes draw them with, passed in by the
   publisher's Worker: content health from the two reports' JSON as
   written, the access review from the manifest, read as the sync
   manifest's corpus, in the order the site Worker's navigation takes and
   with the folder pages it serves. They come after the reports, which the
   next run reads, so a page that cannot be drawn never keeps them from
   being written. Content health shows the date of the reports it was
   drawn from, but the access review shows none, so a run that cannot
   draw them removes both pages rather than leave one showing the readers
   an earlier run saw.

A document that fails for a reason of its own keeps its previous version;
any other failure stops the run, which then opens nothing. The probe
terminates a run still going after an hour, and counts it as failed.

**A Workflow keeps nothing it should not.** A step returns identifiers,
hashes and counts; steps are named by short ID. A document's own failure
is returned as a hold; any other failure is thrown again as an error that
carries only a code, so the Workflow retries the step and records the code,
since an exception's message can quote the content.
Content goes to the bucket inside the step that produced it.

**The renderer is the site's own Markdown pipeline:** Astro's Markdown
processor, step for step, with the platform's remark plugins and
Starlight's asides, directives, `dir` on code and heading links, run per
document in the Workflow on `text/`. Starlight does not export its
transforms, and they read its translations from Vite's virtual modules, so
they are ported from its sources with the strings of its root locale; a
test fails when the installed Starlight is not the release ported, or its
icons, strings or bundled code themes differ. Code blocks get Expressive
Code's frames with Starlight's configuration and the platform's options,
which the site's build takes from the same module, both highlighting with
Shiki's JavaScript engine so that a block is never tokenized two ways.
Both highlight the same short list of languages, and show a block in any
other as plain text. The publisher's Wrangler configuration aliases
`shiki/langs` to a module holding only their grammars, and Shiki's themes
and WebAssembly engine, which the renderer never asks for, to empty ones.
A part holds neither the frames' stylesheet nor their script: the shell
links them, and CI checks that the stylesheet the renderer expects is the
one the build links. An image is shown as stored, without Astro's image
pipeline, until the Images slice, at its key from the site's root,
`/files/<file ID>/<hash>.<ext>`, where the site Worker finds the document
that owns it in the map. Raw HTML in a document's Markdown keeps
only what the converter writes, its elements and their attributes, and the
platform's own table and diagram wrappers; no element keeps an event
handler or an address whose scheme is not http, https, mailto or tel. The
build does not filter, so the renderer is the stricter of the two, and the
converter writes nothing it removes.

**A document's parts are one object,** each part in a `<template>`, which
a parser keeps inert: `main`, the body; `contents`, its second- and
third-level headings as a plain nested list; and `head`, its title and
description as the head's `meta` lines; the page's `<title>`, which frames
the title with the site's, is the shell's. No part holds the end tag of a
template, so the Worker finds each by its place, and a part read from the
bucket is shown only when its bytes have the hash its key names. CI renders
each of the fixture's Google Docs and compares the body with the page the
build makes, apart from images.

A link shows the target's address only when the target's rules are among
the linking document's and no move of the target waits, which holds
whatever groups the rules carry; any other link is rendered as the
target's permanent link, so the address does not name it. A target under
no rule is read by administrators alone, so only a document under no rule
shows its address. The text the
author wrote stays, as part of the linking document. The rule holds for
the parts and the `md/` projection alike, and a link to a folder's page
stays its permanent link, since a folder has no class of its own. A
document is rendered and projected again when what a link of its shows
changes: the target's address, or its class against the linking
document's.

**The renderer's version is the platform's release,** with the hash of the
code frames' stylesheet the parts expect: any release may change what the
pipeline renders, and a stylesheet the project's own dependencies changed
must match the shell's. The manifest records it beside the projection's,
and a run under another renders every document again. The write step does
so for the real corpus in seconds, about 5 ms a document at the median in
the spike; splitting it across steps waits for a corpus that needs it.

**The secret scan is the platform's own port of the rules** the project
scans with, since no binary runs in a Worker. It runs on a linear-time
regular expression engine, as `gitleaks` does, so a large export cannot
spend a step's CPU time on backtracking. CI checks the port against
`gitleaks` on the fixture corpus, and `scan` in ADR-056's hold digests the
port instead of the binary.

The port (`@ctcstack/ctcdocs-sync/scan`) follows the release the workflows
pin, 8.30.1, as the sync runs it (`gitleaks dir --ignore-gitleaks-allow`):
the default rules, copied with their licence; `[extend] useDefault`,
disabled rules and a rule laid over a default one; global, rule and
targeted allowlists; secret groups, entropy, required rules, the filter
that lets a specific rule win over a generic one, the decoder's five passes,
the 100 kB chunks a file is read in, and `.gitleaksignore`. A finding names
its rule, file and line, never the secret. The engine is `re2js`, Go's RE2
in plain JavaScript, so every expression keeps the syntax and the linear
time it has in `gitleaks`. A configuration it does not follow is refused
rather than scanned with less: `[extend] path` or `url`, and a value of
the wrong type, which `gitleaks` might coerce. Where it parts from
`gitleaks` it reads more: it scans a file whose first bytes look binary,
and an allowlist path that matches the scanned folder itself, which makes
`gitleaks` skip every file, exempts nothing. The parity test runs both
over the fixture's documents and text generated from a fixed seed, with
every rule's keywords, encoded values and files read in several chunks, and
must find the same rules on the same lines.

Its cost is the engine's: 64 ms for 100 kB of prose that wakes the common
rules, and about 1.2 s for 100 kB that holds a keyword of every one of the
222 rules, for each pass of the decoder that finds something to decode. A
document's step stays far within the Workflow's CPU limit; the measurement
is repeated on the largest real export before slice 5 deploys.

**A document's step scans what it would add, before it writes anything.**
After the conversion it scans what the published version does not already
hold: the text when its hash changed, the title and the description when
either changed, and each new file. A value already published is not held
back for, as ADR-056 says. A file is scanned under the path a Git project
writes it to, `src/content/docs/_generated/<file ID>.md` for the text and its
asset path for a file, so an allowlist and a `.gitleaksignore` fingerprint
mean the same in both modes; lines count in the stored text, which has no
front matter. The text is scanned a second time as plain text (ADR-055). The
title and the description, which the manifest keeps, are lines 1 and 2 of
`<file ID>.title.txt` beside it, and a finding there is named as in the title
or in the description. A finding holds the document back as `secret-found`,
and the step writes nothing of it. A folder's name is part of every address
below it and of the navigation, which no document owns: the plan scans each
new or changed one as `<folder ID>.name.txt`, and a finding stops the run, as
the sync's scan before the commit does. The hold's `scan` digests the port's own
version, the `gitleaks` release it follows and the project's two files. The
plan records it in the run's state, so every step of a run plans with one
setup, and a step whose Worker carries another stops the run.

The project's `.gitleaks.toml` and `.gitleaksignore` reach the publisher in
its bundle: its Wrangler configuration aliases two module names to them, and
the Worker imports them as text. A store-mode project therefore keeps a
`.gitleaksignore`, empty if it ignores nothing, and a change to either takes
effect with the next deploy. The scan fails closed as the sync's does: a
configuration the port refuses stops every run before it plans, and an
allowlist path of the project that covers a file the step would scan stops
the run.

**Images are stored as the sync converts them,** cropped as ADR-031 says.
Resizing and WebP through the Images binding is a slice of its own,
measured against today's page weight.

**One pipeline per deployment.** A failed publish leaves the site and the
pointer as they were, and the probe tries again. A GitHub workflow that
could publish a store project's content instead would be a second
implementation to keep in step, and would put the content on GitHub's
runners again. The Git mode is another project's choice, not a fallback.

**Content health shows the probe's age:** the time of its last tick and of
the last publish that succeeded, also as a machine-readable status an
outside monitor can watch, since a probe that is down starts nothing.

The probe's Durable Object answers its state as times, seconds ago, the
runs that failed in a row and whether one is going, at the publisher's
`/status`. The site Worker binds the publisher as the `PUBLISHER` service,
since the publisher has no route, and answers it at
`/_kb/status/publisher` to an admin and to a machine key, which a monitor
holds, and inside the admins' `/_kb/status`. It holds no name, path or
reader, so a key that reads nothing else may watch it. A publisher that
does not answer within five seconds, or answers what is not a status, is
reported unavailable, and the route still answers.

### Serving

**CI builds the shell once per code release.** Astro builds a page template
with slots for a document's parts, the navigation and the head metadata;
the hand-authored pages; and the styles, scripts and fonts. They are the
site Worker's static assets. Content is never part of a deploy.

**Versions overlap by one.** The map and the parts carry a schema version.
The site Worker accepts the current one and the one before it, and the
publisher reads a manifest one version newer than its own. A release
deploys the site first and the publisher after it. A rollback deploys the
publisher first, and the site only once that publisher has committed a map
in the older version. The directory Worker reads no map and deploys in
either order.

**The site Worker assembles each page:**

- it reads the pointer at most once every 30 seconds per isolate, by its
  ETag, and the map it names by its hashed name, kept in the Cache API, so
  an isolate in the same data center usually does not fetch it from the
  bucket;
- when a check fails, it keeps the map it has for at most 5 minutes after
  its last successful check; past that, or with no map, it admits no one;
- it reaches the bucket only through a wrapper that reads;
- it resolves the address, a redirect or a short link through the map, and
  decides the request against the reader's groups (ADR-040) and the
  document's class, which the deployed `access` section turns into the
  classes the gate already decides: every member is the members class, no
  group the admins class, and any other set of groups a class of its own,
  so a stale snapshot admits what every member reads, as in a Git project;
- a path the build lists, such as the shell's own scripts and styles, is
  served as in a Git project; any other is the store's;
- it streams the shell with the document's parts and the navigation drawn
  for the reader's classes, as `private, no-store`. Parts are kept in the
  Cache API by their name once the request is decided, written after the
  response.

**The shell is one page the build makes,** at `/_shell/`, only in a store
project: Starlight's frame and the platform's components, with slots where
a document's markup and facts go. A marker, an HTML comment, takes markup:
the head part, the folder trail, the body and the contents list, which the
build puts in place of the two lists Starlight draws, parsing the page
there. A value, a bare token, takes text, written escaped, in an element
or an attribute: the title, when the document was edited, the addresses of
its projection and its permanent link, and the address the link to report
a problem names. The Worker cuts the shell at its slots once an isolate and
joins the pieces, so it parses no HTML; a slot it does not know, or one
missing, admits no one to a page.

**The navigation is Starlight's markup, filled per reader.** The shell is
built with the project's own sidebar, then a sample tree: a folder's group
holding a document's link and one with a format's mark, and sample
previous and next links. The build cuts each sample into a template of
Starlight's markup with tokens where a label, an address, a group's index
or its open state goes, leaves a slot in its place, and writes the
templates with the project's landing titles into the access map the
Worker is deployed with; a sample it cannot find fails the build, so a
Starlight release that changes the markup is caught there. The Worker
orders the map's tree as the sync orders a Git project's sidebar, with
core's one rule, lists a document once its page is rendered and a folder
while it holds one, and keeps the part each set of classes may read until
the map changes. Each page draws it with its own link marked current, the
groups holding it open, and the links on either side of it, after the
pages the project writes, as Starlight draws them. The pages the project
writes keep the build's sidebar.

**A folder's page is drawn from the map, for its reader.** When the project
draws folder pages (`navigation.sectionIndexPages`), a folder that holds a
published document anywhere below it has a page at its address, and its
permanent link leads there. The page takes the classes of those documents,
as a file shown by several documents takes theirs, so it is read by
whoever may read one of them and answers as unknown to anyone else; a
folder with none has no page, since it would list nothing. A document's
reader may therefore open every folder above it, and the trail links each
of them. The page lists the folder's folders, each while it holds a
document the reader may read and with how many it holds for them, then its
documents the reader may read, with their descriptions and dates, in the
navigation's order. The build makes a folder's shell, the platform's
listing with sample rows, and cuts them into templates as it cuts the
sidebar. The navigation leads each folder's group with its page, named
by the first landing title, unless a document with a landing title or a
folder with the page's name that the reader sees stands in for it there
(ADR-035): one they may not read takes nothing from them. A folder's page
has no Markdown projection, as in a Git project.

**`llms.txt` is written from the map, for its reader.** A store build
writes no `llms.txt` (ADR-033); the site Worker writes it from the part of
the map's tree the reader's classes may read, in the navigation's order,
with the project's title and description the map carries. The site's index
at `/llms.txt` is read by every member, and lists only what its reader may
read. A top-level folder with a page has its section's index beside it, at
`llms.txt` under the folder's address, read by the readers of the folder's
page, and the site's index links to it; the index finds that page by
its address, never by the folder's name, which two folders may share.
An index is drawn from the reader's navigation and nothing else, and kept
with it per set of classes: the builder files a document it finds in no
group at the end, so it is given only the documents that navigation
links. Each entry links to the document's
Markdown version with its description, which the map holds for every
document: a reader who may not read a document sees no entry for it, so
no description is held back, as a Git project's one index for every member
holds back a narrower document's. The
Worker escapes the map's text as the build does, with core's one function,
and parses no Markdown.

**The home page and the full index are drawn from the map, for their
reader.** A store build injects neither `/` nor the full index; it renders
the platform's home page and full index over a sample corpus into two site
shells and cuts each list into templates the access map carries, beside
the project's number of recent documents and its start page. Both pages
are read by every member. The site Worker draws them from the corpus of
the map's navigation, grouped by top-level folder as a Git project groups
it, the Drive root's documents under a heading of their own: a reader sees
the count and the latest edit of what they may read, a folder's card only
while it holds such a document, counted, dated and previewed by those
alone, its description only from a landing document they may read, the
start page only if they may read it, and the most recently edited of
their documents. The full index lists the same corpus, under the
navigation the reader's document pages show. A reader's corpus and the
lists drawn from it are kept per set of classes until the map changes.
The words around a count are the components', repeated in the Worker.

**The report pages are the publisher's bodies in the build's shells.** A
store build renders content health and, with access rules, the access
review as two more site shells, from the routes a Git project builds them
with: the page's head, script and styles, its body's slot and the
sidebar's sample tree, cut as the full index's is. The access map classes
each shell as a Git project's page: content health for admins once rules
exist and for every member before, the access review for admins. The site
Worker serves each page at its own address to the readers its shell's
class admits, and as unknown to anyone else or when the build wrote no
such shell; it places the body the publisher drew (step 8), read from the
bucket on every request, since only admins read it and seldom, and the
reader's navigation. Before the first publish draws it, the page says the
next publish will.

**There is a shell for each frame a page has:** a Google Doc's, a
spreadsheet's, whose tables sort and filter, a PDF's the site serves and
one too large to serve, a video's, an audio file's and a Google Vids
video's, which has no player. Each is the same components a Git project's
page uses, drawn with values in place of the document's facts, so the two
modes show one frame. The Worker places a document in the shell of its
format, and a shell holds only the values its kind has. The map gives what
the frames show: each document's Drive file, which a recording's player
plays, the link to its source and its words, a PDF's file among the
document's files with its length and size, and a recording's shape. A
folder's page has a shell of its own, which holds only its title, its
permanent link and the slots its listing, trail and navigation take.

**A store project deploys its own entry point,** `worker/store/index.ts`,
to the gate a Git project's `worker/index.ts` runs, so neither bundles the
other's code. It binds the bucket as `CONTENT` and is bundled with the
project's `site.config.json`, of which it reads the `access` section with
core's parser alone; the deploy validates the rest. A permanent link or an
old address answers a redirect to where the document is now, `302`, since
an address can move again. A folder's address and its permanent link
answer as above. A file is read
by the one byte range a request asks for, `206`, and whole otherwise.

**Everything listed is listed for the reader.** The navigation, the
previous and next links, folder pages, the home page's lists, the full
index and `llms.txt` are drawn from the map for the reader's classes, and
kept per set of classes until the map changes. Nothing the site draws names
a document the reader cannot open:

- its title appears in no list;
- a folder appears only when it holds something the reader may read;
- its address, a redirect or a short link to it answers as an unknown
  address does, so no page names the groups that may read it; a reader who
  needs it asks an admin, as for access in Drive;
- a link to it from a document the reader may read is its permanent link.

What its author wrote in a document the reader may read, the reader reads.
No response carries another document's text beyond the titles and
descriptions its reader may read, so ADR-039's check of body text across
classes has nothing left to check.

**The Worker renders no Markdown and transforms no content per request.**
It places parts the publish rendered into a template the build produced,
and draws lists from the map.

**Files** are served from `files/` after the decision for the document that
owns them. **MCP** keeps its tools (ADR-041, ADR-042, ADR-044) and reads
the bucket: its catalog is the map's documents, each judged by the class
its page is, so a document whose class does not match its place is an
admin's alone, and `fetch` reads its `md/` object while that holds the
map's hash. The index holds each passage under the store class its object
carries, so the search asks for the store classes of the documents the
reader may open, and a passage counts only when its class is one of those
and its document is one the reader may open. The site Worker copies
nothing: a store project binds no `KB_DOCUMENTS` bucket and has no
schedule. The OAuth library keeps its clients, grants and tokens in the
state namespace, under prefixes of its own that name no key the gate reads,
so a store environment binds one KV namespace.

**Search is AI Search, for people as for agents.** The site's search asks
the same instance with the reader's classes as a filter, and judges every
passage by the map, as MCP does: `GET /_kb/search?q=` answers a signed-in
reader with at most ten documents they may open, each with its page's
path and an excerpt of up to 240 characters around the query's first
word, cut from the best passage by a Markdown parser. It asks with the
project's `mcp.search` settings, which the build writes into the access
map as `siteSearch` whether MCP is on or not, so a store project binds
`KB_SEARCH` either way. It searches when the reader submits or pauses
typing, within a per-reader limit the Worker gains, as ADR-041's
follow-up foresaw: Cloudflare's Rate Limiting binding `SEARCH_LIMIT`,
keyed by the reader's Google subject or machine key name, which answers
429 past it. The limit is counted in each Cloudflare location, which is
enough to keep one account from spending the index's budget; it is not an
exact count. Without the binding or the index, the search answers 503;
it takes GET only, so a HEAD costs neither. The search component keeps
Starlight's dialog and draws its form and results in Pagefind's classes,
so the site looks as it did and the insights beacon (ADR-051) reads the
same page; its labels are Pagefind's own translations for the page's
language, taken from Pagefind's package, since Pagefind's interface no
longer picks them. A store build writes no Pagefind bundle. The browser
and accessibility suites run on the Git build, so they reach the store's
form only once the local site reads the bucket (step 4.5). A public deployment would search on submit only, under a
daily cap past which search answers that it is unavailable; a public
environment of a store project serves its assets as built today, so the
cap lands with the slice that serves it through the Worker. Until then,
insights, which record site searches only with MCP on, record a store
project's without the page opened from them, which the build's map does
not list. Pagefind and its bundles
per class go.

**The index follows the bucket.** One AI Search instance per environment
indexes it with `include_items: ["md/**"]`, `class`, `title`, `short_id`
and `hash` as metadata fields, and a 15-minute sync interval as the backstop
for a sync that was not started.

### Checks

- **The store's code checks run in CI,** in the one job the Git mode's
  checks run in (rule 5 under Two modes): formatting, lint, types and unit
  tests; the
  fixture corpus published into a local bucket; the denial suite, the search
  check and the browser and accessibility suites run against the site
  Worker serving it; the rendered parts, navigation and listings compared
  with Starlight's own markup for the fixture; the scan's port compared with
  `gitleaks`.
- **The content gate runs on every publish,** in the Workflow's check step,
  on the manifest and the map about to count.
- **Content health** is computed after a publish and daily, from the bucket,
  and never holds one back.
- **A weekly layout check against the real content** is not kept: running it
  would put the content outside Cloudflare, and what a document's content
  does to a page, such as a table too wide to read, belongs on content
  health.

### Local development

**The local site reads the environment's bucket,** with the developer's
own Cloudflare login, through the same wrapper that only reads. It binds
the bucket remotely rather than copying it, so no copy of the content
lands on a laptop and nothing goes stale. The publisher alone writes.

**`ctcdocs-store-dev` runs it.** It builds the site once, as the deploy
does, and serves it with the project's own store site Worker under
Wrangler's development server at `https://localhost:<port>`, with the
content bucket, the AI Search instance and the namespace holding the
directory snapshot bound remotely. A change to a component needs a
restart; a rebuild on every change would cost more than it saves for
work that is mostly about content the bucket already holds.

The reader signs in with Google for real, so what the site shows is what
that person may read. The gate answers only on its map's hostnames and
builds the sign-in callback from that origin, so the Worker is bundled
with a copy of the build's map whose one environment is the local
address: Google returns the reader to the machine, never to the
deployment, and the copy answers no other host, so a copy deployed by
mistake admits no one. No Worker code knows it runs locally. The Google
client is a development client of the developer's own, with only the
local redirect URI, never the environment's; the session secret is drawn
for each run; and the command hands all three to Wrangler through its
environment, never a file, so the environment's secrets stay in
Cloudflare. The database is not bound, so no record of use lands in the
environment's, and the MCP server's OAuth state stays local.

**CI runs the store's pages and search the way a reader meets them.** The
publisher Worker, with only its Drive made up, publishes the fixture
corpus from the same synthetic Drive the Git corpus is generated from into
a local R2 bucket under Wrangler's development server; the store site
Worker then serves the fixture's store build over that bucket. Readers are
signed in through the real gate, with a session the suite seals under a
secret only the local Worker has and a directory snapshot made up for the
run; nothing in a shipped entry point bypasses it. AI Search, which
Wrangler cannot simulate, is a keyword search over the bucket's `md/`
objects that applies no filter, so what a reader finds is what the
Worker's own check lets through. The suite asks for every document's
page, Markdown version, permanent link and files as each reader, checks
the full index, `llms.txt` and search per reader, and runs the
accessibility check on each kind of page and on the search dialog.

**A store build leaves out a generated corpus its repository still holds,**
as one does while a project moves: a page built from it would stand at a
document's address and shadow the bucket's. The docs collection skips the
generated folder, and the generated sidebar and redirects are not read, as
the Worker draws both from the map. The fixture's store build keeps the
corpus, so the suite fails if it ever shadows a document.

### Migration

**A move is a project's choice,** made once; a project that never moves
keeps the Git mode as it is. **The first manifest in R2 is the one in
Git.** A deployment's move seeds
the bucket's manifest from its repository's, with the readers history, the
redirects and the short IDs, and checks the two equal before anything else
runs: a publisher that started from nothing would widen every waiting move
and lose every redirect.

**The store runs beside the Git site in an environment of its own.** A
Git project moving to the store names an environment other than
production `"content": "store"`, with its bucket, and deploys it with
the store's site Worker and publisher while production stays in Git. Its
build is a store build: the deploy and the local store site name the
environment in `CTCDOCS_ENVIRONMENT`, and a build that names none, as the
project's own checks run, is in the project's mode. The rule that the
mode is read once holds: the build reads it once for its environment,
and nothing that serves or publishes branches on it. The environment's
publisher runs its own probe, which starts its own Workflow, and
production's probe goes on starting the GitHub sync, so neither starts
the other's pipeline.

Each pipeline allocates on its own while they run side by side. Both
draw a short ID from the Drive ID and an address from the title, and
each settles a collision by what it has already published, so they part
only where a collision or a run's timing differs; the comparison names
any such difference. When production moves, its own empty bucket is
seeded from the Git manifest of that moment, so what it publishes starts
from what Git published last, whatever the moving environment drifted
to.

**The seed is one object, `state/seed.json`,** the repository's
`data/sync-manifest.json` written to the empty bucket. A publish reads it
only while the bucket has no pointer, copies it into its run so every step
plans from the same one, and plans from it with the planning the sync
uses: the same addresses, short IDs, redirects and holds, and each
document's readers history, so a move that waits for a rule in Git waits
in the store. The bucket holds none of Git's content, so every document is
exported again. A document Git held back at a version it kept is tried
again, and a document the first publish cannot publish stops it: the store
has no earlier version to keep, and a document left out would get new
identifiers once it is published. A hold Git recorded for a document it
never published is kept, without an export.

Before the first publish writes, it checks what it assembled against the
seed and stops on any difference: a short ID; an address, unless the run
moved it and redirects the old one there; a redirect whose target is still
published, which keeps when it was set; and the readers of a document that
is where the seed has it, which assumes the seed was written by a sync
with the access rules the publisher deploys. The check names codes and
Drive IDs, never a name or a group. Once a publish has committed, the bucket's manifest is
the state, and a seed left in the bucket is never read again; its garbage
collection removes it with the states it no longer names.

CI publishes the fixture corpus from the fixture's Git manifest, so the
store suite asserts that every document keeps its address and short ID,
and every redirect answers, as the Git corpus has them.

**`ctcdocs-compare-store` compares the two pipelines** while they run side
by side: the repository's Git manifest and pages against a bucket's current
state, read through a remote binding with the operator's Cloudflare login,
so it needs no credential of its own. For each document it compares the
short ID, the address, the title, the format, the readers and the text;
then each folder and each redirect. Two texts are the same when both
manifests record one content hash, which they do for a document without
images; one with images is parsed on both sides, each image known by its
bytes' hash. A difference is a code and a Drive ID, never a title or text.
CI runs it over the fixture after the store suite's seeded publish, from
the Drive the Git corpus's last run read, and expects no difference.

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
  time and runs the content gate on the tree it commits, and its CI runs the
  browser suite against its content once a week.

### What the spike measured

A spike on 2026-12-02 ran the parts of this design against one deployment's
real content: 309 documents in 105 folders, 415 Markdown pages counting the
folder pages and the hand-authored ones. Its Cloudflare resources and every copy of the content were
deleted afterwards.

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
- Three changes were needed, and slice 1 made them:
  - `inflateRawSync` from `node:zlib` with `maxOutputLength` throws "Memory
    limit exceeded" in `workerd` for output within the limit: it grows its
    buffer 64 KiB at a time. The converter now gives it 64 KiB of room and
    measures the output against the limit itself;
  - a Worker bundle picks Turndown's browser build, which needs
    `DOMParser`. The converter now gives Turndown a tree parsed by domino,
    as Turndown parses it in Node;
  - a crop decodes at most 2048 × 2048 pixels and image data no larger than
    that of an 8-bit RGBA image of that size, so it fits a Worker; the
    decoder is never given an embedded color profile (ADR-031).
- **The converter's time grows with its input.** Synthetic exports of 1,
  2 and 4 MB of HTML first took 2.7, 7.8 and 28 seconds in Node, and in a Cloudflare remote preview 1 MB took 17
  seconds and 2 MB exceeded the Worker's resources. Four steps grew with the
  square of the document: selectors over the body (css-select checks that no
  context holds another), cheerio's `contents()` over many elements,
  Turndown's joining of each block to all the text before it, and GFM's
  literal autolinks, which look up each paragraph's position among all the
  blocks. The converter now walks the tree itself, gives Turndown the body's
  blocks in sections, and finds autolinks block by block, with output
  unchanged byte for byte: 1, 2, 4 and 8 MB take 1.3, 2.5, 5.3 and 11
  seconds in Node, and 1 and 2 MB take 6 and 14 seconds in the remote
  preview, byte for byte as Node converts them. At 4 MB the Worker first
  exceeded its 128 MB of memory: a cheerio tree, a domino tree and the
  Markdown's syntax tree each take tens of megabytes. Each is now built
  after the one before can be collected, and the parse that looks for code
  fences is skipped when no line is one; 4 MB then stops at the remote
  preview's CPU time instead, which a deployed Worker can raise to five
  minutes. The largest real document is 158 KB of Markdown, a tenth of what
  the 2 MB export makes.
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
column and the head metadata taken out, all 413 pages compared, folder
pages among them, left one template of about 14 KB, apart from optional
head tags by kind of source. The navigation is 157 KB of an average 199 KB
page.

**Starlight cannot render from R2.** Starlight 0.41's routes and sidebar
read only the build-time, file-based `docs` collection. `<StarlightPage>`
can wrap other content with a sidebar of its own, but still only in a build,
so no page is rendered per request from R2.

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
- **One Markdown object for agents and pages:** the projection agents read
  is not what the page renders from.
- **Groups in the map:** the map would decide who reads, beyond the deployed
  rules, and a removed group would leave a class no one can resolve.
- **A signature on the map:** the writer that matters, the publisher, would
  hold the key, and members of the Cloudflare account can deploy code
  anyway.
- **One quiet period for all of Drive:** a run started by a new version,
  "Sync now" or a long wait would still catch a title halfway, and one
  editor's session would hold back every other document.

### The invariants this changes

For a project in the store mode, these lines of `AGENTS.md` change as the
slices land; for a Git project they stand as they are, and `AGENTS.md`
says which mode each line is about:

- **"Technical source of truth"** becomes the text, projections, rendered
  parts, files, manifest and map in the environment's R2 bucket.
- **"Drive → Markdown → static site"** becomes Drive → Markdown in R2 → a
  site the Worker assembles from it.
- **"Astro + Starlight + Pagefind on Cloudflare Workers Static Assets"**
  becomes an Astro and Starlight shell on Workers Static Assets, content
  served from R2 and search through AI Search.
- **"against the build's access map"** becomes against the access map the
  publish keeps in the bucket, whose classes the Worker resolves to groups
  from its deployed configuration. The map no longer deploys and rolls back
  with the Worker; whoever can write the bucket can move a document between
  classes, which bounds access at rest by membership of the Cloudflare
  account, as the R2 copy and KV are today.
- **"Do not add server-side rendering … serves pages and files as built and
  never changes one"** becomes: the Worker places the parts a publish
  rendered into the shell the build produced, and draws navigation and
  listings from the map for the reader. It renders no Markdown and
  transforms no content.
- **"a copy of each document's Markdown in R2 … Neither the bucket nor the
  index decides access"** becomes: R2 is the store, written by the publisher
  alone, and holds the map; the Worker decides with the map and its
  configuration, and nothing else in the bucket or the index decides.
- **The kinds of D1 record** gain the publish record.
- **The Drive probe** runs in the publisher. Its state and the Workflow's
  hold no name, path or text, and no Actions minutes are counted.
- **The synchronization identity's key** lives only in the publisher's
  secret, and GitHub no longer borrows the identity.
- **The layout:** `packages/sync` also runs in `workerd`, through the
  publisher, not only in Node; Cloudflare code is no longer confined to the
  site Worker's entry files and the OAuth adapter, since the publisher is
  Cloudflare-specific throughout and AI Search serves the site's search. The
  site Worker's gate stays web-standard.
- **`pnpm verify`** checks three Workers and no Pagefind, and the review
  rules on the search split and on a built file the map does not place
  become rules on the map.

## Consequences

### Positive

For a project in the store mode; a Git project keeps what it has.

- **The content leaves GitHub,** and with it the history, the clones and the
  apps that read the repository.
- **Access by group holds everywhere from one map:** pages, files, listings,
  search, MCP. Readers stop seeing the titles of documents they cannot open,
  and a rule's groups still change at the site's deploy.
- **One store, one text.** The page and the agent's projection derive from
  the same object, and AI Search, MCP and the site read the same bucket.
- **An edit reaches readers within about ten minutes,** its quiet period
  and the next tick, and search about 40 seconds later, against 15 to 20
  minutes today and more during a long editing session.
- **A publish touches only what changed:** no build, no deploy, no Actions
  minutes, no container. The probe's pause and budget go with them.
- **Crash-safe by construction:** one commit point, every view checked by
  hash, and every run repairs the store.
- **A removed document leaves every serving path** at the next publish, the
  index after its sync, and the bucket within about two days. No Worker
  version keeps it.
- **Fewer credentials:** the publisher holds no deploy token and no GitHub
  App key; once a deployment has moved, neither the App nor the federated
  login is needed for content.

### Negative

- **The platform keeps two modes.** A change to the shared core is checked
  in both, and a feature for the store is not in the Git mode unless it is
  cheap to bring there. Nothing of either reaches the other's deployments,
  builds or CI time (the rules under Two modes).
- **The platform draws its own pages around Starlight's markup.** The shell
  is Starlight's, but the navigation, the listings and the assembly are the
  platform's, and a Starlight upgrade that changes its markup must be
  followed. CI compares them with Starlight's output.
- **The map lives in a bucket the Workers can write.** Code keeps the site
  Worker to reads and resolves groups from its own configuration, but the
  boundary at rest is the Cloudflare account.
- **A new or moved rule shows its documents to admins only** from its
  deploy until the next publish settles their class, within about five
  minutes.
- **Pages depend on R2 at request time.** Today's static assets would
  survive an R2 outage; the assembled pages survive one for at most 5
  minutes per isolate, and a page reads its parts from the bucket or the
  cache.
- **The site's search depends on AI Search,** its availability and its
  price: queries beyond the month's included ones are billed, shared by
  people, agents and every environment. Pagefind's search in the browser
  goes.
- **Classes named by rules can be more numerous** than classes named by
  reader sets. Past 40 classes a reader may read, keyword search gives way
  to vector search alone (ADR-042's filter); the number is to be measured.
- **A Worker's limits bound the publish.** A document must convert and
  render within a step's CPU time and the isolate's memory. A document that
  cannot, even alone, is held back as ADR-026 holds a document that fails.
  With every grammar Shiki ships, the renderer grew the publisher from
  5.9 MB, 1.29 MB compressed, to 17.1 MB, 3.2 MB compressed, over the
  Workers Free plan's 3 MB. With the platform's languages alone, and
  without Shiki's themes and WebAssembly engine, it is 9.3 MB, 1.8 MB
  compressed. Its modules load when the first publish renders, so the
  Worker's startup did not change, about 40 ms measured locally either way.
- **The secret scan becomes a port of the rules,** which can drift from
  `gitleaks`; CI compares them.
- **Images lose Astro's resizing and WebP** until the Images slice.
- **Indexing a new instance is slow:** about 25 minutes for 60 documents in
  the spike, so a migration or a change of chunking needs time planned.
- **Git's diff, log and blame no longer cover content.** The publish report
  shows what the latest publish changed; history before it lives in Drive's
  revisions.
- **Local development needs the bucket,** read with the developer's own
  login.
- **The astro package changes most:** page assembly, listings drawn per
  reader, search, and the build split into a shell. The archive store merged
  for this record's previous revision is not used by any deployment, and the
  layout by document replaces it.

### Follow-up

- **Before slice 3:** check that renaming a Google Doc changes its
  modification time, which the quiet period per document relies on; if it
  does not, the plan also compares names.
- **Settled in slices 3 and 4, with tests that would fail if they were
  wrong:**
  - a limit per client in front of a public deployment's daily search cap;
  - another environment rendering again after a new version, through "Sync
    now" from its deploy;
  - the credential the shadow publisher needs to read the Git manifest
    during a migration, and its removal after the switch.
- **Slices, each one reviewable:**
  1. The converter runs in `workerd`: the ZIP reader's room, the Turndown
     tree and the crop's limits, with a `workerd` test of the HTML-export
     converter, the ZIP reader and the crop against Node's output, hostile
     archives included. Then, before slice 3, the converter's time made to
     grow with its input, and the largest export a Worker converts measured.
  2. The store, `@ctcstack/ctcdocs-sync/store`: the layout, the bucket and its
     read-only wrapper, the pointer and a manifest's store index, the
     publish's writes and commit, the check and repair of `md/`, and garbage
     collection; the archive, its `content` commands and the unreleased
     `deployment.contentBucket` go.
  3. The publisher, in four parts:
     1. the manifest's and the map's schemas, classes named by rules, the
        readers the deployed configuration gives them, and the check step;
     2. the plan and its reconciliation with Drive, off the file system, so
        the Workflow runs them against the store: one planning function the
        sync and the publisher share, each giving it the facts it reads, and
        the confirm step; the quiet period per document follows once the
        check before slice 3 is done;
     3. the publisher, in four parts of its own:
        1. one document's conversion, from Drive's export to its text,
           files and facts, which the sync and the publisher share, with
           its layout in the store, tested in `workerd`;
        2. the publisher Worker and its Workflow, and a bucket name per
           environment, in two pull requests: first the assembly of the
           manifest, the map and `md/` from the plan and the converted
           documents, a pure function with the readers rules the sync
           uses, tested in Node and `workerd`; then the Worker, the
           Workflow, the mode and the bucket in the configuration, and a
           whole publish run locally;
        3. the probe in the publisher of a store project, which starts its
           Workflow; a Git project's probe stays in its directory Worker.
           Starting the GitHub sync as well while a project migrates comes
           with the move, in slice 6, where it is needed;
        4. the platform's port of the secret scan rules, in the Workflow's
           step that publishes a document, before the bucket is indexed;
     4. the index: the publisher binds the AI Search instance over the
        bucket, a run that committed starts its sync, and the probe starts
        a sync a run owes. MCP over the bucket needs the site Worker to
        read the store's map, so it moves to slice 4 with the removal of
        the site Worker's copy to R2.

     Nothing is deployed for slices 3 to 5: they are tested in `workerd`
     with a local bucket, and deployed once when slice 5 is done.

  4. The renderer and the shell, in five parts:
     1. the renderer, in two pull requests: first the renderer itself,
        compared with the build in CI and run in `workerd`; then its place
        in the publish: the `html/` objects, the manifest's parts, links by
        the rules, and every document rendered again from `text/` when the
        renderer changes;
     2. the shell: pages assembled by the site Worker from the pointer and
        the map, with each request decided, and the frames of PDFs,
        spreadsheets and recordings drawn from the map's facts;
     3. navigation and listings per reader, folder pages among them, in
        four pull requests: the sidebar and the previous and next links;
        folder pages, their addresses and the trail's links to them;
        `llms.txt`; the home page's lists and the full index. All four
        are in;
     4. search through AI Search, in two pull requests: first MCP over
        the bucket with the site Worker's copy to R2 removed, which is in;
        then the site's search through AI Search with its limits, in
        place of Pagefind. Both are in;
     5. how the local site reads the bucket, with the browser and
        accessibility suites run against the store's pages and search, in
        two pull requests: first the store suite in CI over a local bucket
        the publisher fills; then the developer's local site over the
        environment's bucket through a remote binding. Both are in.
  5. Content health and the reports from the bucket, after each publish and
     daily, with the probe's age, and the Workflow's record of each publish
     in D1 (its step 7), in three pull requests:
     1. the publish record and the probe's age, read by the site Worker
        through the publisher's service binding;
     2. the reports: the publisher writes the title report and the sync
        report into `reports/` after every run (step 8), in two pull
        requests: first the step, the title report and the sync report's
        summary, unpublished list and ignored folders; then its notes,
        which need each page's body. Both are in;
     3. the pages: their bodies become functions the build and the
        publisher share, so the Git page stays as it is and the publisher
        writes the same HTML to `reports/`, which the site Worker places
        in a shell for admins only; each reads without script. In three
        pull requests: content health's body as a function, then the
        access review's, then the publisher's pages, the store build's
        shells and the Worker's admins-only route, the last in two: the
        publisher's pages, then the shells and the route. All are in;
  6. A project's move to the store, for a project that chooses it, in
     parts:
     1. the manifest seeded from Git and checked, with the store suite
        publishing the fixture from its Git manifest, which is in;
     2. the comparison of what both pipelines publish while they run side
        by side, `ctcdocs-compare-store`, which CI runs over the fixture,
        which is in;
     3. the moving environment: a Git project's environment other than
        production in the store, built as a store build for it, which is
        in; then the checks of its store site Worker's and publisher's
        Wrangler files, the site's in the one `wrangler.jsonc`, where the
        environment names its own `main`, which are in; then its deploy
        in the platform's deploy workflow, which is in. Its publisher's
        probe starts its own Workflow, and production's goes on starting
        the GitHub sync, so no probe starts both;
     4. the switch, then a repository without content or its history, and
        the GitHub App and the federated login removed from that project.

     The Git mode stays for every project that does not move.
- **Now, in each deployment:** check each AI Search instance's sync interval
  and set it to 15 minutes, as ADR-041 says.
- **Measure** the time a page takes with its bucket read, the number of
  classes, and the cost of AI Search with people searching too, after a
  month.
- **As the slices land:** mark ADR-002 and ADR-009 superseded, ADR-003,
  ADR-010, ADR-039, ADR-041 and ADR-042 in part, and revise the bodies of
  ADR-040, ADR-050, ADR-056 and ADR-057, which carry their amendment notes
  already; update `AGENTS.md`, `README.md`,
  `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`, `docs/NEW_PROJECT.md`,
  `docs/CONFIGURATION.md`, `docs/CLOUDFLARE_SETUP.md` and
  `docs/LOCAL_DEVELOPMENT.md`.
