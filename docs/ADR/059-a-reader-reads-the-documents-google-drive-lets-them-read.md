# ADR-059: A reader reads the documents Google Drive lets them read

- Status: Accepted
- Date: 2026-12-16; revised 2026-12-17: the set is kept in KV for half an
  hour and refreshed in the background; revised 2026-12-22: a search names
  the reader's documents, not their classes
- Owners: CTCStack
- Supersedes: in a store project that takes its access from Drive:
  ADR-039's rules, classes, readers history and admin reading;
  ADR-045's access review; and ADR-053's classes and its navigation kept
  per set of classes. Amends ADR-038: the sign-in asks for one more scope
  and the Worker keeps a token per reader; and ADR-041: a grant reads with
  that token.

## Context

**Access is said twice.** A private deployment opens each folder to the
Google groups a rule in its configuration names (ADR-039). Editors share
documents in Drive, with people, groups and the whole organization, and
expect the site to follow. It does not: the rules are a second statement of
access, kept by someone else, in terms editors do not use. ADR-039 named
reading readers from Drive as its follow-up.

**Two patterns are established** for "the same access as Google Drive":

- **Copy the access lists when indexing.** A service account with
  domain-wide delegation reads each file's permissions, groups are expanded
  through the Admin SDK, and the index filters by the copy. Glean, Elastic's
  Drive connector, Amazon Q Business and Microsoft's Copilot connector work
  this way.
- **Ask Drive as the reader.** Each check runs with the reader's own OAuth
  token. Gemini Enterprise's Drive connector and Notion's AI connector work
  this way.

**Copying the lists needs more than reading.** Drive shows a file's
permissions to owners, organizers, file organizers and writers, not to
commenters or readers, and leaves the file's `permissions` field empty for
items in shared drives. The publisher reads as a reader. Copying therefore
needs a write role on the shared drive or domain-wide delegation, while
every Google identity of the platform is read-only and none is delegated.
It also means evaluating Drive's model again outside Drive: inheritance
from folders and shared-drive membership, limited-access folders, nested
groups, the whole domain, target audiences, for which no API to list
members was found, and link sharing. Every
difference between that copy and Drive is a document shown to the wrong
person.

**Asking as the reader needs one restricted scope.**
`drive.metadata.readonly` lets the token read titles and other metadata of
what its person can open, never a file's content. It is classified
restricted, but an OAuth client whose audience is Internal, as ADR-038's
already is, needs no verification. A person still consents once. Where
an organization limits Drive to trusted apps, an administrator marks the
client trusted. No API answers "may person X read file Y" for someone else:
`files.get` as the person answers it for them, `200` when they may read the
file and `404` when they may not.

**Measured on one deployment's drive of 567 files,** with a Desktop client
of the same Internal audience: the sign-in granted the scope and a refresh
token; listing the drive as its reader took 2.1 seconds; asking for every
file by ID, in batches of 100 sent one after another, took 4.7 seconds and
answered `200` for all 567. Listing shared drives is refused to this scope,
and nothing here needs it. The account was a member of the drive, so how
Drive answers a reader who is not a member but has files shared with them
was not measured.

**Quotas:** `files.get` costs 5 units, against 1,000,000 a minute per
project and 325,000 per user. From 2027-04-01 a project outside Drive's
paid tier is held to the standard limits.

**The session is signed, not encrypted** (ADR-038), so nothing secret may
be put in it as it is. Google returns a refresh token when a person
consents, not at every sign-in, so a token kept only in a session would
mean a consent screen at every sign-in.

## Decision

### Where it applies

**A project may take access from Drive.** Its `access` section says
`"source": "drive"` and names its admin groups, and then names no rules.
Validation rejects it in a Git project, whose search is split into
Pagefind bundles by class and cannot follow a set per reader, and in a
public environment. A Git project, and a store project that keeps rules,
work as ADR-039 and ADR-053 say.

### The decision

**A reader reads a document when Drive lets them read its file,** in any
role: reader, commenter, writer, file organizer, organizer or owner.
Drive decides it for the reader, so shared-drive membership, folders,
limited-access folders, groups and nested groups, the domain, target
audiences and link sharing count exactly as Drive counts them, including
whatever Drive adds later. A document's images and files go with it, as
today. The admin groups open no document: they open the content health
page, which names every document and file in scope, as it does today.

**The sign-in asks for `drive.metadata.readonly`** beside `openid email`,
with offline access. The client stays Internal. Google returns a refresh
token only when the person consents, so the sign-in asks with
`prompt=consent` when the Worker holds no usable token for the person, and
with `prompt=select_account`, as today, when it does. The setup guide adds
marking the client trusted where the organization requires it.

**The Worker keeps one refresh token per reader, encrypted, in KV.** It is
sealed with AES-GCM under a key HKDF derives from the environment's secret
for this purpose alone, as the seal derives one key per purpose, and kept
under a digest of the reader's Google `sub`. Every session of the person and
every assistant they connect (ADR-041) uses it, so a second sign-in asks for
no consent and an assistant needs no copy. It is deleted when Google refuses
it, or when the directory snapshot no longer lists the person as active.
Signing out does not delete it, since the person's assistants still use it.
Nothing logs it.

**The Worker learns the reader's documents from Drive.** It exchanges the
refresh token for an access token and asks `files.get` for the Google file
ID of each document, with `fields=id`, in batches of 100, up to six at a
time, as many connections as a Worker may hold open. A `200` adds the
document to the reader's set and a `404` leaves it out. Any other answer
leaves it out and marks the set incomplete, so the next request asks again
for what it could not settle. Asking for each file, rather than listing
the drive, answers the same way for every reader, member of the shared
drive or not.

**The set is kept by reader, and refreshed in the background.** It holds
Google file IDs, never short IDs, which name a file only within one map,
the time Drive last settled every document asked, and when it is due
again: 27 to 33 minutes later, spread at random so that readers who signed
in together do not refresh together. It is kept under a digest of the
reader's `sub`, in the isolate's memory and, sealed like the token under a
key of its own, in the state namespace, which lets it lapse a day after it
was written; never in D1 or a log. An isolate whose own copy is due reads
the shared one first, in case another isolate has refreshed it.

A set answers at once. Once due, Drive is asked again whole in the
background, as `waitUntil` lets work outlive a response, and the set
answers meanwhile. A reader waits for Drive only when they have no set or
one two hours old, as when they come back after a night, when the request is for a document the set has not settled, such as one
just published, which is then asked about with the other unsettled ones,
or when they ask: as a sign-in ends, Drive is asked while the browser
follows the redirect, and a page a person cannot open offers to check
their access again, at most once a minute in each isolate. A page refused
by an isolate's copy of the set reads the shared one first, so a check
another isolate just made counts. Other unsettled documents are
asked about in the background. A whole check replaces the set: a document
Drive did not answer for that time is unsettled again, open to no one until
Drive answers, so no grant outlives the last whole check. A check that failed is not repeated for
that reader for thirty seconds, and requests for the site's own assets,
or made while the snapshot is stale, ask Drive nothing.

**The Worker fails closed.** With no token, a token Google refuses, a
reader who refused the scope or took it back, an organization that blocks
the site, or Drive unreachable with no set, the reader reads no document.
Each call to Google gives up after ten seconds. A reader who asked for the
check is told when Drive could not answer it. A token Google refuses takes the set with it. The gate
still serves them the site's own assets, and any page they open says why
instead: the Drive permission missing, with the sign-in to grant it, or
the check failing, with a retry. While Drive is unreachable a set keeps
answering, and a day after Drive last settled it, it no longer does. No
machine key can hold a document's Drive reader. A page a person cannot
open, and an address that names nothing, answer the same page, which
offers the check, so it tells nothing about which documents exist; only
the time it takes may, for a document just published, which is asked
about first.

**Each document is a class of its own,** read by the document's Drive
reader, `drive:` and its short ID, so the gate, the listings, the
navigation and the corpus keep working per set of classes, and a reader's
classes are those of the documents in their set. The caches ADR-053 keeps
per set of classes are bounded, least recently used first, since there is now roughly one set
per reader. The manifest keeps no readers history, since a move in Drive
changes access in Drive first. A share, an unshare or a move needs no
publish.

**Everything drawn for a reader follows the set.** Navigation, folder
pages, `llms.txt`, the home page's lists and the full index show only what
the set holds. A search passage is shown only when its document is in the
set. The search filter names the reader's documents by short ID, or those
outside them, when that fits AI Search's limits (ADR-044); otherwise it
sends none and the Worker drops what the reader may not read. The class a
passage carries in the index is not asked for and decides nothing: AI Search
does not reindex an object whose metadata alone changed (ADR-053), so a
project that moves to Drive access keeps its old classes there, and a search
by class found those documents for no one.

**A record of use names no document's class.** Its classes (ADR-051) would
list the reader's Drive access, so it names `drive` alone, whoever reads.

**An assistant reads as its person.** Each request of a grant (ADR-041) is
decided by the same check, with the person's token, and the same set.

**A machine key reads no document** in such a project, since it has no
Google account to ask as. It still passes the gate. The access smoke test
checks the gate and the home page there, and leaves out its document check;
tools that read with a machine key connect as a person through the MCP
server instead.

**The directory snapshot stays** (ADR-040): it still ends the session of a
reader suspended or removed, deletes their token, and resolves the admin
groups.

**The access review lists no rule** (ADR-045): the publisher cannot read
permissions, so the page says Drive decides and that access is reviewed
in Drive's own sharing dialog.

## Consequences

### Positive

- The site shows each person what Drive shows them, whatever way the
  editor shared it. There are no rules to write, no folder closed until
  someone adds one, and no group to pin or keep invitation-only.
- No Google identity gains a role. The publisher keeps reading as a reader;
  nothing is delegated; each reader's token sees only metadata its person
  already sees in Drive.
- Drive's model is not copied, so it cannot be copied wrong, and features
  Drive adds are followed without a release.
- The publisher drops the readers history and the class computation for
  such a project, and access changes reach readers without a publish.

### Negative

- Every reader consents once, to a screen that names Drive metadata. A
  reader who refuses reads nothing. An organization that limits Drive to
  trusted apps needs an administrator's step.
- A reader's first page ever, or after a day away, waits for the check,
  started as the sign-in ends: about one to five seconds on 567 documents,
  and, with six batches at a time, about one round of batches more for
  every 600 documents beyond them. While Drive is unreachable, a reader
  with no set, or one a day old, reads no document.
- An unshare in Drive reaches the site up to 33 minutes later, plus the
  few seconds the background refresh takes; up to two hours for the first page
  of a reader back after a pause shorter than that; and up to a day while
  Drive cannot be asked. A share reaches it as soon as the person asks for the check
  from the page they cannot open, or within the same half hour.
- The Worker holds a refresh token for a restricted scope for every reader
  who has signed in. Each is encrypted, but whoever holds both the KV
  namespace and the environment's secret can read the titles and sharing
  of everything each of those readers can open in Drive, though not the
  content. A token stays valid at Google until it is refused there, its
  person removes the app from their Google account, or it goes unused for
  six months; deleting it from KV only stops the Worker using it.
- The Worker's memory keeps navigation and listings for roughly one set per
  active reader rather than per set of classes, within the bound.
- Quota grows with documents times active readers: one call per document
  per reader every half hour, under Drive's paid tier from 2027-04-01. The
  Worker logs how many calls each check made and how many Drive refused
  for its rate limit.
- Every member of a shared drive reads all of it except limited-access
  folders. Editors who want to narrow access keep the drive's members to
  those who manage it and share folders and documents, or use
  limited-access folders. This is Drive's rule, and the editors' guide has
  to say it.
- A document shared by link with the organization, or with anyone, is
  listed for everyone who may open it. Drive opens it to them too, but hides
  it from their Drive search until they have opened it once.
- A reader who reads a small part of a large corpus gets fewer search
  results when the filter has to be left out, since AI Search ranks
  passages the Worker then drops.
- The platform has two sources of access, rules and Drive, and Git projects
  can only use rules.
- Machine keys read no documents, the access smoke test checks less, and
  admin groups no longer read every document.

### Follow-up

- With an account that is not a member of the shared drive, confirm that
  `files.get` answers `200` for a file shared with it directly and `404`
  for one that is not, and whether listing the drive as that account
  works. If it does, one listing could replace the batches for every
  reader.
- Measure the check with parallel batches on the largest corpus.
- Find out whether Drive's changes feed, which the probe reads (ADR-057),
  lists a change of a file's sharing. If it does, the files it names could
  be checked again for every reader within minutes, and the half-hour
  refresh kept for what the feed cannot show: a change of a group's
  members or of the shared drive's.
- Move store deployments from rules once their editors share in Drive, and
  tell their editors Drive's rules on shared-drive membership and link
  sharing, which `docs/GOOGLE_WORKSPACE_SETUP.md` lists.
