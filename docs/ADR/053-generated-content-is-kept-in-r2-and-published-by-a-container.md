# ADR-053: Generated content is kept in R2 and published by a container

- Status: Accepted. First written 2026-10-27; revised and accepted
  2026-12-01: the Drive probe of ADR-057 starts the container.
- Date: 2026-12-01
- Owners: CTCStack
- Supersedes, as the slices that build it land:
  - ADR-002 in full;
  - ADR-009 in full: no scheduled sync is left;
  - ADR-003 in part: the orchestration in GitHub Actions and the state kept
    in Git. Inventory reconciliation stays.
- Amends ADR-057: the probe moves into the publisher, and starts the
  container instead of the sync workflow. ADR-040 is restored: the directory
  Worker keeps the directory snapshot only.

## Context

**The sync commits generated content to the project repository** (ADR-002):
Markdown, assets, the manifest, the sidebar, redirects and reports. A
GitHub Actions run syncs, runs the project gate, builds and deploys
(ADR-003). Since ADR-057 a Drive probe in a Worker dispatches that run when
Drive changes, and an edit reaches the site in about 15 to 20 minutes.

**The repository is a copy outside the access boundary.**

- ADR-039 records that the repository and its history are a complete copy
  of every folder.
- A GitHub repository has no read control by path. Once a folder is
  restricted to a group, every reader of the repository, and every app
  installed on it, reads that folder.
- Git history keeps a document after it leaves Drive.
- A deployment run for another company would hold that company's content in
  a GitHub repository, outside both its Google permissions and its
  Cloudflare account.

**A publish pays for GitHub's shape.** It runs as six jobs, each billed as
at least a minute, and costs 11 to 12 Actions minutes. It runs code checks
that cannot find anything new between two syncs, because the code has not
changed.

**The gate mixes two kinds of check.**

- **Formatting, lint, types, unit tests and the browser suite** depend on
  code.
- **The allowlist, the secret scan, the denial suite and Pagefind's
  exclusions** depend on content. A new document can break access without
  any change to code.

**What a Worker cannot do.** The sync's converter, bundled and run in
`workerd`, converts one document there, but the corpus, the working tree,
`gitleaks`, Astro, Vite and Pagefind need Node, a file system and more than
a Worker's 128 MB. The site is built by Astro, so the publish needs a host
that runs Node.

**Constraints:**

- **The manifest holds state Drive cannot give back:** rename redirects,
  stable addresses and short IDs (ADR-005, ADR-021, ADR-022), and the
  readers history that keeps a Drive move from widening readers (ADR-039).
  It is security state, and it must survive.
- **A document that fails to convert keeps its previous version** (ADR-026),
  so the last output must survive too.
- **The sync works on a working tree** and writes through one atomic writer.
- **Every Google identity stays read-only.**
- **A publish deploys the directory Worker,** because the access map built
  from the content is bundled into it.

## Decision

### The store

**Generated content is kept in an R2 bucket of the project's own, not in
Git.** The bucket is separate from the bucket AI Search indexes (ADR-042).
It holds:

- **one archive** of every allowlisted generated path, as zstd-compressed
  tar;
- **the previous archive,** as a safeguard against a publish that writes a
  bad state;
- **`current.json`,** which names the current and previous archives, the
  archive's SHA-256, the platform version, the project's code version and
  the time.

**The archive is the platform's own tar.** It holds regular files only, in
path order, with no time, owner or mode that differs between machines, so
the same files make the same bytes, and any `tar` reads it. The reader
refuses anything else: a path outside the allowlist, a link or a directory
entry, a path twice, more files or bytes than its limits, and an archive
whose digest is not the one the pointer records.

**How a publish writes:**

1. It uploads its archive under a new name.
2. It switches `current.json` with one conditional write.
3. It deletes any archive the pointer no longer names.

A publish cut short therefore changes nothing.

**There is no history beyond the previous archive.** What a publish changed
is computed from the old and new manifests, and is shown on content health.

**`content pull`** unpacks the current archive for local development, with
the developer's own Cloudflare login through the project's Wrangler, and
writes nothing. **`content write`** stores the working tree's content; the
publisher runs it through its outbound handler. Both replace or read the
generated paths through the atomic writer, and a pull validates what it
writes. The bucket is named in `deployment.contentBucket`.

**The Git store exists only to migrate a deployment,** and is removed in the
next minor release. A bucket that holds no content yet leaves the working
tree as it is, so the first publish starts from the content committed to
Git.

### The publisher

**Each deployment gets one more Worker, the publisher:** its third, or its
second for a public deployment, which has no directory Worker (ADR-016) and
skips the directory deploy below. It has no route and no public URL. It runs the Drive probe and the container, and holds:

- the synchronization identity's service-account key;
- a deploy token whose role is _Editor_ on the site and directory Workers
  only, or on the site alone for a public deployment;
- the GitHub App's key, for the fallback.

**The container does not run in the directory Worker.** A publish deploys
the directory Worker, and a deploy restarts every Durable Object of the
Worker deployed, the one that drives the container among them; a change to
the container's configuration would also replace the running container.
The publisher is deployed only by the project's CI, never by a publish.

**The probe moves into the publisher.** ADR-057 kept it out of a Worker of
its own because that Worker would have been one more for every project.
The publisher is that Worker now, and in it:

- the Drive key is held by one Worker;
- the probe's Durable Object starts the container in the same Worker,
  without a service binding;
- the directory Worker goes back to its one job (ADR-040).

The probe is otherwise ADR-057's: every five minutes, the sync's own
inventory selection under `drive.metadata.readonly`, a fingerprint, a quiet
period, one run at a time, a backoff for a run that keeps failing. Its
monthly budget counts the minutes of what it starts. Past the budget it
still publishes, at most once a day: no schedule is left to stand in for
it.

**A new image publishes once.** The probe also compares the image's code
version with the pointer's, and starts a publish when they differ, so a
platform or converter upgrade reaches the site without a change in Drive.

**The image.** The project's CI builds it on a merge to `main`, with the
platform, the project and their dependencies installed, and deploys the
publisher with it. It is built from named files only: it never holds
`.env*`, `.dev.vars*` or `.wrangler`. The container reaches the bucket
through the publisher's binding, as plain HTTP to an outbound handler, so
the image holds no R2 credential.

**The container does, in order:**

1. **Pull** the current archive.
2. **Sync.**
3. **Build,** once.
4. **Run the content gate:**
   - the allowlist and the secret scan of the changed paths;
   - validation of the generated output;
   - the denial suite;
   - Pagefind's exclusions.
5. **Deploy** the directory Worker, then the site, so the site is never
   ahead of the groups it names.
6. **Check after deploying:** the access smoke test.
7. **Write** the state.
8. **Refresh assistants.** Ask the site Worker, through a service binding,
   to publish its documents to AI Search at once.

Nothing deploys without the content gate in the same run. Each credential is
passed only to the process that uses it: the Drive key to the sync, the
deploy token to Wrangler, never through the environment every process
inherits.

**Running and failing:**

- **One publish runs at a time.** Changes made during a publish start one
  more after it.
- **A failed publish leaves the site and the state as they were.**
- **After three failures in a row** the probe backs off as ADR-057 says,
  sends the failure alert the sync sends today, and content health shows
  the failures.

**"Sync now".** An admin route on the site Worker reaches the publisher
through a service binding, at most once a minute.

**The weekly layout report.** Once a week the publisher runs the browser
suite against a build of the real content. The image carries Chromium for
it, and the result goes to content health.

**The fallback.** A GitHub Actions workflow runs the same image with
`docker run`.

- It is started by hand, or by the probe through the GitHub App when the
  container cannot be started.
- It reads Drive with the keyless federated login, as today.
- It deploys with the protected environment's token.
- It reaches the bucket with an S3 token scoped to that bucket.
- The probe starts nothing while a run of it is queued or in progress,
  however it was started: before each start it asks GitHub, through the
  App, for the workflow's open runs.

### The checks

**Code checks run only in CI:**

- formatting, lint, types and unit tests;
- the fixture project's build, denial suite, search and browser suites;
- dry runs, audits and workflow scanning.

**When CI runs:**

- on every push to a pull request that is not a draft, cancelling the
  previous run;
- once on a merge to `main`, before the image is built.

**The content gate runs on every publish,** whether code or content changed.

### The sync

- **It records how long each phase takes.**
- **It writes an unpublished file to the manifest with its modification
  time,** and retries the file only when that changes. A file held for a
  secret scan finding is also retried when the scan's setup changes
  (ADR-056).
- **It exports eight documents at a time.**
- **No `astro check` in the publish.**
- **Astro's image cache is kept in the bucket** as an object that is safe to
  lose.

### Freshness and its measure

**Freshness is for admins only.**

- **What the publisher writes:** the time of its last successful check, to
  the site Worker's KV.
- **What content health shows:**
  - the last and the next check, marked once three checks are missed;
  - "Sync now";
  - the latest publish's changes;
  - the weekly report.
- **Readers and assistants see nothing new.**

**The lag is measured at every publish.**

- **One row per changed document** goes to the D1 database (ADR-050). It
  holds the short ID, the time of the last edit in Drive, the end of the
  deploy, and the time AI Search finished. It holds no text and no reader.
- **The weekly report shows:**
  - the median and the 95th percentile of both lags;
  - probes, publishes and failures;
  - the container's running time;
  - the sync's slowest phases.

### What the prototype measured

A throwaway prototype of the publisher ran in November 2026 against one
deployment's real content, 131 MB as one archive:

- **cold start** of the image without Chromium: about 0.85 s;
- **pulling the archive** from R2 through the outbound handler: 2.3 to 2.7 s;
- **uploading it:** 3.9 to 5.5 s.

Moving content in and out of the store is a few seconds of a publish.

A second run in December 2026 published once end to end: a full re-export,
the content gate, a deploy of copies of both Workers and the state written
back. It ran on 1 vCPU and 6 GiB, with the platform's 0.24.0 and Astro's
image cache pulled from the store:

| Phase                                        | Time    |
| -------------------------------------------- | ------- |
| pull the pointer, archive and image cache    | 5.0 s   |
| a Git baseline, for the prototype only       | 4.8 s   |
| full re-export from Drive                    | 208.5 s |
| `validate:generated-diff` and `validate`     | 2.4 s   |
| site build                                   | 132.4 s |
| `verify-gate`, `verify-search`, secrets scan | 23.0 s  |
| deploy the directory Worker                  | 11.2 s  |
| deploy the site Worker with its assets       | 46.5 s  |
| pack, upload, switch the pointer, cache      | 6.2 s   |
| **total**                                    | 441.8 s |

- **An account-owned token whose only permission is _Editor_ on the two
  Workers deploys both, static assets included.** The same token is refused
  on every other Worker of the account.
- **A full re-export takes 7.4 minutes,** over the 5-minute target. The
  export and the build are 77% of it; the store, the gate and the deploys
  are not where the time goes.
- **The build alone is 2.2 minutes,** so a one-document publish cannot meet
  its 3-minute target on one vCPU.

Two more runs published one document. The container marked one Google Doc
as changed in the manifest it pulled, so the sync exported that document
again from Drive without anyone editing Drive:

| Phase                                        | 1 vCPU, 6 GiB | 4 vCPU, 12 GiB |
| -------------------------------------------- | ------------- | -------------- |
| pull the pointer, archive and image cache    | 4.0 s         | 2.4 s          |
| a Git baseline, for the prototype only       | 4.3 s         | 4.5 s          |
| sync of one document                         | 32.8 s        | 26.1 s         |
| `validate:generated-diff` and `validate`     | 2.3 s         | 2.1 s          |
| site build                                   | 128.2 s       | 99.5 s         |
| `verify-gate`, `verify-search`, secrets scan | 20.3 s        | 17.5 s         |
| deploy the directory Worker                  | 11.3 s        | 11.8 s         |
| deploy the site Worker with its assets       | 19.5 s        | 16.2 s         |
| pack, upload, switch the pointer, cache      | 4.5 s         | 4.9 s          |
| **total**                                    | 228.9 s       | 186.5 s        |

- **A one-document publish takes 3.8 minutes on one vCPU,** and the build is
  56% of it. The sync of one document, its listing of Drive included, is
  half a minute.
- **Four vCPUs save 19%,** and the build only 22%: it does not use them.
  Four times the CPU for 42 seconds is not worth it. A faster publish has to
  come from a faster build.
- **A finished job most likely holds the container until `sleepAfter`,**
  40 minutes in the prototype. A start 20 minutes after a publish ended
  started nothing, and one an hour after started. The publisher must stop
  its container when the job ends, not wait for the timer.

### The invariants this changes

Three lines of `AGENTS.md` change once the publisher is built.

- **"Technical source of truth"** becomes the generated Markdown, assets,
  manifest, sidebar and index kept in the project's R2 bucket.
- **The Drive probe** runs in the publisher. Its state is the probe's
  Durable Object, as today, and the container's Durable Object, which holds
  only the run it drives: never content, a name or a credential.
- **The synchronization identity's key** lives only in the publisher's
  secret; the fallback reads Drive without one.

The rule that keeps credentials away from pull-request triggers is
unchanged: CI holds none, and the fallback runs only by hand or from the
probe.

The site Worker's gate stays web-standard. The publisher is
Cloudflare-specific throughout. Its work, though, is a container image that
any host can run.

## Consequences

### Positive

- **The content leaves GitHub,** including its history once a deployment
  moves to a repository without it, and the apps and clones that read the
  repository.
- **A removed document is gone from the store** after the next publish, and
  from the previous archive after the one after.
- **Only the publisher can read or write the store.** Developers pull
  deliberately, under their own login.
- **Edits arrive faster.** An edit reaches the site within two probe ticks
  and a publish: about 9 to 14 minutes, against 15 to 20 through GitHub. The
  measured publish is 3.8 minutes for one document and 7.4 for a full
  re-export, on one vCPU.
- **One pipeline for code and content.** It builds once, and checks code
  once.
- **GitHub's scheduler, runners and minutes leave the content path,** except
  when the fallback runs.

### Negative

- **The platform owns a store module, an image and a third Worker,** and
  each deployment builds the image in its CI.
- **The publisher depends on Cloudflare Containers,** on the Workers Paid
  plan.
- **The publisher holds three credentials,** the Drive key, a deploy token
  and the App's key. Anyone who obtains them can read the whole Shared
  Drive, deploy the two Workers and start the fallback.
- **Git's diff, log and blame no longer cover content.** The publish report
  replaces them.
- **Local development needs `content pull` first.**
- **A deployment's CI no longer meets the real corpus.** Only the content
  gate does, at publish.
- **A page whose content breaks the layout reaches readers first.** The
  weekly report finds it within a week.
- **Old Worker versions keep removed content.** Cloudflare keeps a Worker's
  last 100 versions with their static assets. Erasure is not promised, so
  this is accepted.
- **Cold starts grow with the image** once it carries Chromium.
- **The store's single archive suits a container, not a Worker.** If the
  publish must later move into Workers without a container, the fallback
  plan, with the sync as a Workflow and one GitHub job building the site,
  lays the store out per document instead. The probe, the content gate and the build carry over.
- **ADR-057 is amended a month after it was accepted:** a deployment moves
  the probe's configuration from the directory Worker to the publisher.

### Follow-up

- **Look for the build's time,** the largest phase of every publish: a larger
  instance barely shortens it.
- **A deployment's migration:**
  1. both pipelines run in parallel, compared byte for byte;
  2. the probe moves to the publisher, and the sync workflow becomes the
     fallback;
  3. the deployment moves to a repository without the content history;
  4. the old repository is deleted.
- **Measure the container's cost** and revisit the probe's cadence after a
  month.
- **As the slices land:**
  - mark ADR-002 and ADR-009 as superseded, ADR-003 in part, and ADR-057 as
    amended, once the platform publishes from R2;
  - update `AGENTS.md`, `README.md`, `docs/DEPLOYMENT.md`,
    `docs/OPERATIONS.md`, `docs/NEW_PROJECT.md`, `docs/CONFIGURATION.md`,
    `docs/CLOUDFLARE_SETUP.md` and `docs/LOCAL_DEVELOPMENT.md`.
