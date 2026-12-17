# Contributing to CTCDocs

Thank you for looking. This is a small project with a strong bias toward being
boring in production, so most of what follows is about keeping it that way.

## Getting set up

```bash
pnpm install
pnpm --filter ctcdocs-fixture-project exec playwright install --with-deps chromium
pnpm verify
```

You need Node 22 (see `.node-version`) and pnpm 12. The browser is a separate
step because the gate ends in browser checks and nothing else installs it.

`pnpm verify` is the gate CI runs: formatting, lint, types, unit and fixture
tests, the fixture project's build, its browser and search checks, and a
Wrangler dry run. It builds the packages first — compiled output is not
committed, so a fresh clone has none.

## What belongs here

This is a narrow tool, and the constraints in [AGENTS.md](AGENTS.md) are
decisions rather than gaps: no database, no server-side rendering, no LLM
rewriting of content, no editing surface, no second content source. A change
that widens the scope needs an ADR arguing the case before it needs an
implementation, as the MCP server's search did
([ADR-041](docs/ADR/041-agents-read-the-site-through-an-mcp-server-as-their-reader.md)).

Read [AGENTS.md](AGENTS.md) before a substantial change. It is written for
coding agents, and it is the shortest accurate statement of the invariants this
repository is held to.

## The shape of a change

- **One reviewable vertical slice at a time.** A converter fix, its fixture, and
  its test belong in one commit; three unrelated fixes do not.
- **Fixture first for conversion changes.** Add or extend a sanitized fixture
  under `packages/sync/fixtures/` before changing how Markdown is produced, so
  the diff shows what the output becomes.
- **Explain a new dependency.** Production dependencies are added rarely and
  with a reason in the pull request.
- **Verify external APIs.** Google, Cloudflare and Astro all move. Check the
  current documentation rather than copying a snippet from ours.

## Things that will be sent back

- Real documentation content in a fixture, a test snapshot, an issue, or a
  Playwright trace. Fixtures are synthetic (see [SECURITY.md](SECURITY.md)).
- A project name, hostname, Worker name, document slug, or Google file
  identifier written into source, tests, workflows or documentation. Everything
  that identifies a deployment comes from that deployment's
  `site.config.json`, and the platform must work for a project it has never
  heard of.
- Making the generated-path allowlist configurable. It is a security control.
- Nondeterministic output: unordered iteration, timestamps inside content
  hashes, anything whose bytes change for identical input.
- A workflow that grants more permission than its job needs, exposes a secret
  to a pull-request trigger, or references a third-party action by tag instead
  of a full commit SHA.

## Commits and pull requests

Conventional Commit-style subjects (`fix(sync): …`). Explain in the body what
changed and why; the diff already says how. Update the ADRs in `docs/ADR/` when
a change alters architecture, and the runbooks when it alters operations.

## Architecture decisions

`docs/ADR/` holds the decision record. If your change contradicts one, revise
that ADR in place, with a short dated note, rather than quietly diverging.

## Releasing

All three packages share a version and are released together; what changed is
in [CHANGELOG.md](CHANGELOG.md).

A release is public and final: npm keeps every version, and everyone who
watches the repository is told of it. So a release is never how a change
meets a real deployment for the first time. Before the tag, prove the
candidate on every deployment checkout you have:

```bash
pnpm release:check ../a-deployment ../another-deployment
```

It packs the three packages as publishing would, clones each deployment's
committed state into a temporary directory, points it at the packed
tarballs, and runs that deployment's own `pnpm verify` against its real
corpus. Nothing is published and the checkouts are not touched. The fixture
corpus is synthetic and cannot stand in for this: a change that depends on
content, such as a test that picks the document with the most headings,
meets a deployment's own writing only here. Tag only when every deployment
passes; when one fails, fix the branch and check again, so that one release
carries the fix rather than a run of patch releases.

A release is a `v*` tag whose name matches the version in all three manifests
and has a section in the changelog. The workflow refuses a tag that disagrees
with either, runs the gate, and publishes core, then sync, then the site
package — the order their dependencies need — through npm trusted publishing,
so no publish credential is stored anywhere.

Compiled output is built by `prepack` and exists only in the published tarball.
