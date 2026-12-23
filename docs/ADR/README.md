# Architecture Decision Records

ADRs record significant technical decisions and deviations from the approved
specification.

## Statuses

```text
Proposed
Accepted
Superseded
Deprecated
Rejected
```

## Rules

- One ADR covers one decision.
- An ADR describes context and consequences, not the discussion history.
- A changed decision is revised in place, with a short dated note in its
  status, not superseded by a new ADR. A new ADR records a new decision.
- Changes to the manifest schema, authentication strategy, hosting topology, or
  converter architecture always require an ADR.

## Current records

- ADR-001: Astro + Starlight.
- ADR-002: generated Markdown is stored in Git. Superseded in part by ADR-053.
- ADR-003: inventory reconciliation in GitHub Actions. Superseded in part by
  ADR-053.
- ADR-004: Cloudflare Access. Superseded by ADR-038.
- ADR-005: stable slug strategy.
- ADR-006: manifest v2 and redirects.
- ADR-007: separate Cloudflare development and production environments.
- ADR-008: optional automatic development promotion. Superseded by ADR-015.
- ADR-009: twice-daily scheduled synchronization. Superseded in part by ADR-053
  and ADR-057.
- ADR-010: static Markdown web projection.
- ADR-011: documentation design language for the reader interface.
- ADR-012: project identity in a single configuration layer.
- ADR-013: editorial navigation order from Drive names.
- ADR-014: an address for every Drive folder.
- ADR-015: the platform in its own repository and packages.
- ADR-016: who may read a deployment is configuration.
- ADR-017: the full index becomes a page.
- ADR-018: a sync run scans what it commits, and a finding stops it.
  Superseded in part by ADR-056.
- ADR-019: folders before documents, and a section page that tells them apart.
- ADR-020: a Drive name is written in one alphabet.
- ADR-021: addresses may follow Drive names.
- ADR-022: every page has a permanent short ID.
- ADR-023: a report on how documents carry their titles.
- ADR-024: a content health page that turns checks into work.
- ADR-025: name every file the site leaves out, and why.
- ADR-026: hold back a document that cannot be exported, not the corpus.
- ADR-027: publish PDF files from Drive. Supersedes ADR-020 in part.
- ADR-028: make every sync legible, grouped by what to do.
- ADR-029: say when an image has no alt text.
- ADR-030: note images cropped in Google Docs.
- ADR-031: apply the crop Google Docs makes to an image. Supersedes ADR-030 in
  part.
- ADR-032: search a missing address by its name. Supersedes ADR-021 in part.
- ADR-033: publish llms.txt indexes and describe pages for agents. Supersedes
  ADR-010 in part.
- ADR-034: check headings, summaries and links that leave the site.
- ADR-035: open a folder with its page when it has no landing document.
  Supersedes ADR-014 in part.
- ADR-036: index the home page by its title, and a folder where it has its
  address. Supersedes ADR-017 in part.
- ADR-037: rank the content health page by priority. Supersedes ADR-024 and
  ADR-028 in part, and ADR-011 in part for status colors on that page.
- ADR-038: a private deployment signs readers in itself, with Google.
  Supersedes ADR-004, and ADR-016, ADR-010 and ADR-007 in part. Superseded in
  part by ADR-041 and ADR-052.
- ADR-039: open a folder only to the Google groups its rule names. Supersedes
  ADR-033, ADR-032, ADR-024 and ADR-037 in part.
- ADR-040: a Worker cron keeps a snapshot of group membership. Amended by
  ADR-057 and ADR-053.
- ADR-041: agents read the site through an MCP server, as their reader.
  Supersedes ADR-038 in part. Superseded in part by ADR-042.
- ADR-042: an assistant's search returns the passages that match.
  Supersedes ADR-041 in part.
- ADR-043: content health names documents too long to read whole.
- ADR-044: assistants list a folder and recent changes, and narrow a search.
  Supersedes ADR-042 in part.
- ADR-045: an access review page shows admins who may read each folder.
  Supersedes ADR-037 and ADR-011 in part.
- ADR-046: publish spreadsheets as tables. Supersedes ADR-025 in part.
- ADR-047: publish a page for each video and audio file. Supersedes ADR-025
  in part.
- ADR-048: the indexed copy says where each section sits. Rejected after
  measuring no gain.
- ADR-049: content health names stale and near-duplicate documents.
- ADR-050: the Worker keeps operational state in one D1 database. Supersedes
  the "no database" clause of the product invariant in part; amended by
  ADR-053.
- ADR-051: content health shows what people and assistants could not find.
- ADR-052: the brand icons are served before sign-in. Supersedes ADR-038 in
  part.
- ADR-053: content is kept in one R2 bucket and published one document at a
  time, by a Workflow the Drive probe starts; the Worker serves pages from
  the bucket and AI Search indexes it. Supersedes ADR-002 and ADR-009, and
  ADR-003, ADR-010, ADR-039, ADR-041 and ADR-042 in part, and amends
  ADR-040, ADR-050, ADR-056 and ADR-057, as the slices that build it land.
- ADR-054: content health leaves alone files kept on purpose. Amends ADR-025
  and ADR-049.
- ADR-055: the secret scan reads generated Markdown as plain text too.
  Amends ADR-018.
- ADR-056: a secret scan finding holds back its document, not the run.
  Supersedes ADR-018 in part; amended by ADR-053.
- ADR-057: a Drive probe starts the sync when Drive changes. Supersedes
  ADR-009 in part and amends ADR-040; amended by ADR-053.
- ADR-058: AI Search indexes each section as an object of its own.
  Rejected after measuring a lower ranking on one corpus.
- ADR-059: a reader reads the documents Google Drive lets them read.
  Supersedes ADR-039, ADR-045 and ADR-053 in part and amends ADR-038 and
  ADR-041, in a store project that takes its access from Drive.
- ADR-060: company facts are kept in one sheet and filled in at publish.
  Amends ADR-024, ADR-044, ADR-046 and ADR-053, in a store project.
- ADR-061: content health checks a project's own rules for its documents.
  Amends ADR-024, ADR-037, ADR-049 and ADR-054.

Create a new ADR by copying `000-template.md`.
