# ADR-057: A Drive probe starts the sync when Drive changes

- Status: Accepted. Revised 2026-12-02: Drive must be still for 5 minutes,
  not 3, and a run starts at least 30 minutes after the last one that
  succeeded, so a
  long editing session publishes in batches.
- Amended by ADR-053 (revised 2026-12-02), once its publisher lands: the
  probe moves into the publisher and starts its Workflow instead of the sync
  workflow. The pause between runs and the Actions budget go, since a
  publish then costs no Actions minutes and touches only the documents that
  changed; the quiet period and the longest wait apply to each document
  instead of to all of Drive. The schedule's place as the backstop goes to
  a daily run the probe starts. Revised 2026-12-07 with ADR-053: the
  publisher's cron, which runs the probe, also refreshes the directory
  snapshot and does the database's upkeep, and every environment in the
  store runs its probe; a store project deploys no directory Worker.
- Date: 2026-11-30; accepted 2026-12-01
- Owners: CTCStack
- Supersedes: ADR-009 in part: the schedule stops being the only unattended
  trigger. It stays, as the backstop. Takes over the trigger ADR-053
  proposed. Amends ADR-040: the directory Worker gains a second job, until
  ADR-053's publisher takes the probe.

## Context

**Edits reach readers hours late.** The sync runs on GitHub's schedule
twice a day (ADR-009), and GitHub starts scheduled runs late: one deployment
measured 4 to 6.5 hours, and an edit reached its site after 5.3 hours at the
median and 25 hours at the 95th percentile. The run itself is not the
problem: since 0.24.0 a run that changes something takes about 8.5 minutes,
and one that finds nothing about 1.5.

**GitHub starts a dispatched run within seconds.** `workflow_dispatch`, sent
through the REST API, is not subject to the scheduler's delay, and since
2026-02-19 it can return the run it created (`return_run_details`).

**Something must watch Drive.** Polling from GitHub costs at least one
billed minute a check: every five minutes, more than 8,000 minutes a month.
A Cloudflare cron costs nothing extra on the Workers Paid plan, may fire
every minute, and the platform already signs Google tokens in a Worker
(ADR-040).

**Actions minutes are a budget.** A run that publishes costs 11 to 12 billed
minutes, because each of its jobs is rounded up to a whole minute. Editors
save continuously while they work, and a run for every save would spend a
month's budget in days.

**Constraints:**

- The probe must never miss a change the sync acts on. A wrong "yes" costs
  one run; a wrong "no" leaves an edit unpublished.
- Every Google identity is read-only, and logs carry no document names,
  addresses or tokens.
- Whatever later decides where content is kept and where the site is
  built, the trigger must not change with it.

## Decision

**The directory Worker runs the probe, which starts the sync.** It is the
deployment's one Worker with no route and no public URL (ADR-040), and the
probe is the same kind of job: a cron that reads Google with a key the
Worker that answers readers must not hold. The probe gets its own cron, in
production only, and the cron handler runs the job its schedule names, so a
failure of one does not stop the other. A project turns it on in
`wrangler.directory.jsonc`, which `ctcdocs-sync validate` checks: the probe
comes whole or not at all, and no key may sit in variables. A deployment
without it keeps today's schedule only.

A Worker of its own was considered and not chosen. It isolated nothing that
matters: neither Worker is reachable from outside, and both keys are read
only by the platform's code. It added a Worker, a configuration file and a
deploy step to every project. The boundary that does matter stays: the
Worker that answers readers holds no Google service account key.

**Every five minutes it reads Drive the way the sync does.** Edits come in
bursts: many on one day, then none for weeks. Five more minutes on an edit's
way to readers decide nothing, and a tick every five minutes makes a fifth of
the calls a tick every minute would. The cadence does not change Actions
minutes, which are spent only when Drive changed. A month is about 8,640
ticks, each a token request and one `files.list` page: well within the
requests the Workers Paid plan includes and far inside Drive's quota.

- One `files.list` over the Shared Drive, with the sync's own client and the
  same fields.
- The sync's own inventory selection: the configured root, without the
  ignored folders. Shortcuts are not followed, as in the sync.
- A SHA-256 fingerprint of every selected file and folder as Drive lists it.
  An edit, a rename, a move in or out, a deletion or a description change
  each change it. A change outside the selection does not.
- If the selection fails, the fingerprint covers the whole listing, so the
  sync still runs and reports why.
- Both come from `@ctcstack/ctcdocs-sync/probe`, a web-standard entry of the
  sync package, so the probe cannot read Drive differently from the sync.

**Its token can read metadata only.** The Worker signs a service account's
JWT with WebCrypto, as ADR-040 does, for
`https://www.googleapis.com/auth/drive.metadata.readonly`. The account is the
one the sync reads Drive with: the sync borrows it in GitHub without a key,
and the probe holds a key for it, only in the directory Worker's secret
`PROBE_DRIVE_KEY`. A second account would be one more identity to keep for
no gain, and the sync will need that key itself once it runs in Cloudflare.

**Each tick signs a new token.** The probe keeps no Google token between
ticks:

- **In memory it would never be found.** A Durable Object with no open
  connection leaves memory after 10 to 140 seconds without a request, and
  nothing calls the probe between ticks five minutes apart. A cache in an
  object's memory pays where calls come in bursts that keep the object
  resident, as it does for a coordinator that makes concurrent callers share
  one login; it does not here.
- **In the object's storage it would work,** and is not done. One token
  lasts an hour, so it would serve about twelve ticks: some 720 token
  requests a month instead of about 8,640, and no RSA signature on eleven
  ticks of twelve. Google does not charge for tokens and the quota is far
  off, so the saving is a few milliseconds of CPU a tick. The cost is a live
  Drive token at rest beside the state, an exception to the rule that the
  state holds no credential, and code to expire it and drop it on a 401.
  The risk is small: the token can read metadata only, for an hour, the key
  it comes from already sits in a secret, and only the probe's code reads
  its storage. Revisit if ticks become frequent or token requests start to
  fail or cost.
- **KV is not used** for it: members of the Cloudflare account can read a
  KV value through the API, and a Durable Object's storage they cannot.

**A Durable Object decides when to dispatch.** It keeps the last
fingerprint seen, the one the last dispatch started from, the run it
started and the minutes spent this month. It holds no name, path or text.

- **A quiet period.** A dispatch waits until Drive has been still for 5
  minutes, which at this cadence means unchanged at the next tick, or until
  a change has waited 20 minutes, so that a long editing session still
  publishes.
- **A pause between runs.** A dispatch starts at least 30 minutes after the
  last run that succeeded. The probe cannot see whether a run changed the
  site, so a run that found nothing to commit counts too. On its first day
  the probe started eight runs in four hours, most of them the same few
  documents republished at each pause an editor took, at about ten Actions
  minutes each; with the pause, a long editing session publishes every half
  hour at most, and a single edit still goes out at the next still tick. A
  run that failed or was cancelled published nothing, so no pause follows
  it.
- **A tick's time is the minute its cron fired,** whenever in that minute
  it runs, so ticks are exactly five minutes apart and the quiet period, the
  pause and the longest wait are plain comparisons.
- **One run at a time.** While its run is going, it dispatches nothing; when
  the run ends, it dispatches again if Drive changed since it started. A run
  still queued, waiting or going after 6 hours, or one whose own address
  GitHub answers with 404, is counted as failed, at a run's usual cost since
  it may still be billed. A token GitHub refuses says nothing about the run,
  which is kept. A run GitHub cancelled, as it does a waiting run a newer one
  in its concurrency group replaces, is neither a success nor a failure: what
  it carried is pending again, with no backoff. If GitHub accepts a dispatch without naming
  its run, the probe cannot watch it: it holds dispatches for 15 minutes and
  counts 12 minutes, a publishing run's usual cost; whether it failed is
  left to the schedule.
- **A budget.** It adds up each run's billed minutes from its jobs' times,
  rounded up as GitHub bills them. Past 80% of the project's monthly budget
  the quiet period grows to 15 minutes; past 100% it stops dispatching, and
  the schedule alone runs until the month ends.
- **Failures.** A dispatch or a run that fails leaves the change pending, and
  the next tick tries it again. After three failures in a row it waits an
  hour before trying the same fingerprint, then twice as long after each
  further failure, up to a day. A sync that fails on every input then costs
  a dozen runs a week instead of the month's budget in days. A new change,
  which may be the fix, is tried at once.
- **The tick after the first** dispatches once, so an edit made before the
  probe was deployed is not missed. The first tick only reads Drive.

**It dispatches through a GitHub App.** The App is installed on the project
repository with _Actions: write_ only. For each dispatch the probe signs the
App's JWT, asks for an installation token limited to that repository and
that permission, and calls `workflow_dispatch` on the configured workflow
and branch. The App's private key lives only in the directory Worker's
secret `PROBE_GITHUB_KEY`. When the publish moves into Cloudflare
(ADR-053), the probe starts it without the App, and the App is removed once
a deployment has moved: no GitHub workflow is kept to publish instead.

**The schedule stays.** ADR-009's runs go on as the backstop: for a
converter upgrade, which Drive does not report, for a probe that is down,
and for a month whose budget is spent.

**Drive does not push to it.** Drive can notify an HTTPS address of changes
(`changes.watch`), and the Workspace Events API can deliver them through
Pub/Sub. Neither is used:

- A notification says only that something in the Shared Drive changed, for
  every autosave anywhere in it. The probe would still list Drive, compare
  the fingerprint and wait for the quiet period, so a notification saves at
  most the time until the next tick.
- Google does not guarantee delivery, so the probe would poll anyway.
- A notification needs a public route. On the directory Worker it would
  expose the Worker that holds the Google keys; elsewhere it is one more
  Worker. A channel
  lasts at most a week and must be renewed. The Workspace Events API also
  needs a Pub/Sub topic and a user's authorization.
- Webhooks are outside the product's scope (`AGENTS.md`), and adding them
  needs an ADR of their own.

Push is worth a new decision only when the wait for a tick becomes a large
share of an edit's way to readers: if publishing takes a minute or two
instead of eight, or if many deployments polling one Drive quota make ticks
expensive.

## Consequences

### Positive

- An edit reaches the site in about 15 to 20 minutes instead of hours: up
  to five minutes until a tick sees it, five more until the next tick finds
  Drive still, and about 8.5 for the run. An edit made within half an hour
  of the last run waits for the pause to end. Nothing changes in the sync,
  the gate, the build or where content is kept.
- The probe reads only metadata. Its token cannot download a document.
- The probe and its budget are the same whether content later stays in Git
  or moves to R2, and whether the site is built by GitHub or by Cloudflare.
  Only what it starts would change.
- Actions minutes stay within a budget the project sets, and idle hours cost
  nothing.

### Negative

- **A Google key at rest in Cloudflare.** Until now the identity that reads
  Drive had no key: GitHub borrowed it for each run. Anyone who obtains the
  key can mint a token for any Drive scope the account's membership allows,
  including reading content. It is held only in the directory Worker's
  secret, beside the directory key, and must be rotated like it.
- **A GitHub credential in Cloudflare.** Its holder can start the project's
  workflows. It cannot change code or read secrets.
- A Durable Object and up to two more secrets in the directory Worker. A
  bug in one job's code could read the other job's key; both are the
  platform's own code, reviewed alike.
- A public deployment, which has no directory Worker, cannot run the probe
  yet.
- A document being edited may reach readers in its intermediate state; the
  next run brings the final text.
- An edit made while a run is going waits for that run to end.
- The probe's Drive scope is a second copy of the sync's: its variables in
  the directory Worker, the sync's in its workflow environment. Every sync
  run compares the two and warns, naming the variable, when they differ;
  until someone aligns them, the probe can miss changes the sync would
  publish.
- Near the end of a busy month the quiet period grows, and edits wait
  longer.

### Follow-up

- `AGENTS.md`: the Google identity that reads Drive may hold a key only in
  the directory Worker's secret; the probe's state is one Durable Object.
- "Sync now" and the last check on content health (ROADMAP D17, D18) can call
  the probe through a service binding.
- Revisit the cadence and the budget after a month of the probe's own
  numbers. The cadence is the cron in `PLATFORM_WORKERS`; the quiet period
  is meant to span one tick.
- ADR-053, revised, moves the publish into Cloudflare, one document at a
  time: the probe moves into its publisher and starts that instead of the
  GitHub workflow, the pause and the budget go, and a daily run replaces the
  schedule.
