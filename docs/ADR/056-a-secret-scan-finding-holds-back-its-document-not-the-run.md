# ADR-056: A secret scan finding holds back its document, not the run

- Status: Accepted. First written 2026-11-23; revised 2026-12-01: a hold is
  recorded with the scan's setup and kept until Drive or the setup changes,
  instead of being tried on every run. Amended by ADR-053 (revised
  2026-12-02), once its publisher lands: the scan there is a port of the
  rules, and `scan` digests the port instead of the binary. Revised
  2026-12-04, as the publisher's scan landed: its follow-up is done, as
  ADR-053 describes.
- Date: 2026-11-23
- Owners: CTCDocs maintainers
- Supersedes: ADR-018 in part: the clause that the whole run
  fails, not the one document. The scan before the commit stays, and still
  stops the run for a finding no document is held back for.

## Context

ADR-018 made a sync scan every file it commits, and a finding stop the run.
It chose the whole run on purpose: committing everything but the offending
document would have published a corpus shaped by a scanner verdict, left a
manifest that describes output the run did not write, and taught the
converter about scanning.

ADR-026 has since given the sync a way to leave one document out without
those costs. A document that fails for a reason of its own is held back
before anything is written: the pass plans again without it, a published
document keeps its last version, a new one is left out, the manifest
describes exactly what the run wrote, and the sync report names it with the
fix.

The cost of a whole-run stop has also grown. ADR-055 lets the scan read
generated Markdown as plain text, and the content rules in
`docs/examples/gitleaks-content-rules.toml` catch credentials typed into
prose. Both find more, in documents that passed before. A credential typed
into one document, or a false positive waiting for an allowlist entry in
review, holds back every other document's update for as long as it takes, and
the deployments are internal documentation, where days without updates cost
more than one document out of date.

## Decision

**A document whose new output has a secret scan finding is held back, and the
rest of the corpus is published.** The reason is `secret-found`, a hold like
the ones ADR-026 lists: the published version stays, a new document is left
out, the pass plans again, and the run succeeds.

**The pass scans what it would write, before writing it.** After a pass has
exported its documents and before it assembles the corpus, it scans the
generated Markdown and the assets of each exported document whose bytes
differ from the file at the same path, and a new document's files. That is
what the scan before the commit would read for them, so a document exported
again to the same bytes is not held back for a value already published,
which stays the gate's history scan to report (ADR-018). The scan is the same
as the one before the commit:

- the gitleaks binary the workflow installed, named by
  `CTCDOCS_GITLEAKS_BINARY`;
- the project's own `.gitleaks.toml` and `.gitleaksignore`;
- the files written to a snapshot under their repository paths, so a finding,
  its line and its fingerprint are the ones the gate reports;
- generated Markdown scanned a second time as plain text (ADR-055);
- `--ignore-gitleaks-allow`, a redacted report read for its rule, path and
  line only;
- fail closed: a missing configuration, a path exemption that covers a
  scanned file, or a scan whose result cannot be trusted stops the run.

**The report says where, never what.** The held document's entry in the sync
report carries the rule and the line of the generated page for each finding,
such as `generic-api-key at line 12`. Content health ranks it under "Fix
now". The value, and the text around it, appear nowhere.

**A held document is tried again when what the finding depends on changes.**
The manifest records a `secret-found` hold, as it records the holds ADR-053
keeps until Drive reports a newer version, with one field more: `scan`, a
fingerprint of the scan's setup. It digests the scanner's binary, the
project's `.gitleaks.toml` and `.gitleaksignore`, and a version of the scan
itself that the platform raises when a change could find less, such as one
to the plain-text view. An allowlist entry in the project, not an edit in
Drive, can be what clears a finding, so a later run keeps the document held
without exporting it only while both its Drive version and the fingerprint
are unchanged. An edit, an allowlist entry, a new scanner, a full sync or a
new converter tries it again, and it is published on the first run that
finds nothing.

A run that cannot fingerprint the setup, because the scanner's path is not
absolute or cannot be read, records no such hold, and one without the
scanner keeps none: the document is exported again, and the scan before the
commit guards it.

**The scan before the commit stays.** It reads every changed file, and stops
the run for what no document is held back for: a finding in a file no single
document owns, such as the sidebar, a folder's section page or a data file,
and anything the scan in the pass did not see.

**When the pass does not scan, the run behaves as ADR-018 says.** A run
without `CTCDOCS_GITLEAKS_BINARY`, such as one on an editor's machine, holds
nothing back for a secret. A targeted run (`--file`) asked for the one
document, so its finding is the answer: the scan before the commit stops it.

## Consequences

### Positive

- A credential typed into one document, or a false positive in review, no
  longer holds back every other update.
- The finding is named in the sync report, the job summary and content health,
  beside the document and the fix, instead of only in a failed job's log.
- The value still never reaches Git or the site: the document it is in keeps
  its earlier version or stays off the site.
- The manifest and the generated output describe exactly what the run wrote,
  as with every other hold.

### Negative

- A run with such a document succeeds, so the failure notice does not fire.
  A real credential is seen when someone opens content health or the job
  summary, while everyone who can open the document has already seen it.
- A run that holds a document back for the first time exports it and plans
  the corpus a second time; later runs do neither while nothing it depends
  on changes. Fingerprinting reads the scanner's binary once a run.
- A change to the scan that could find less must raise the scan's version, or
  a document it would now pass stays held until it is edited or a full sync
  runs.
- A published document stays out of date for as long as nobody removes the
  value or allowlists it.
- The scanner runs twice over a document's new output in a run that commits
  it: once in the pass, once before the commit.
- A finding in a folder's name or in a file no document owns still stops the
  whole run.

### Follow-up

- Done: ADR-053's publish runs in a Workflow, where no binary runs. It scans
  each document's new output with the platform's port of the rules on a
  linear-time regular expression engine, checked against `gitleaks` in CI,
  under the paths a Git project writes the files to, and `scan` digests that
  port and the project's two files instead of the binary.
- Consider a notification for a document held for a secret, with ADR-026's
  follow-up for documents out of date for long.
