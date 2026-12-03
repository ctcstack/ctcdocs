# ADR-058: A trusted service can read as a mapped person on staging

- Status: Accepted for one private staging environment
- Date: 2026-12-03
- Owners: CTCDocs maintainers
- Supersedes: none

## Context

A company service can already verify a caller before it asks the knowledge base
for a document. It needs to pass that identity to the site so that the site can
apply the same document access rules it applies to a person with a reader grant.

## Decision

An operator may enable stateless MCP POST requests to the exact
`/mcp/delegated` URL of one private staging environment. The production
environment never enables this route. The Worker verifies a dedicated service
bearer credential and a short-lived ES256 assertion for each request. The site
maps the assertion's subject to a verified Google subject before resolving the
reader against the directory. It only exposes the existing `fetch` tool. It
denies a missing or stale directory. The regular reader OAuth flow and its four
tools remain at `/mcp` under ADR-041.

Like a machine key, a delegated read never carries administrator rights: the
Worker drops the administrator groups from the mapped person's groups, so the
service reads only what a folder rule gives that person and never a folder
without a rule.

The Worker secret names the exact audience, trusted issuer and active
verification keys and holds the hash of the dedicated service credential. The
operator manages the identity mapping in the site's existing KV namespace. The
Worker reads that mapping on every authenticated request without an
isolate-level cache. Removing a mapping remains effective across Worker
rollbacks once KV serves the new value. The directory's refresh and propagation
remain separate from propagation of an operator's change to the mapping.

An assertion covers the exact HTTP method and body and expires within 30
seconds. Its issue time may run up to 5 seconds ahead of the Worker's clock. A
replay of an identical read within the validity window goes through
authorization again. Logs omit request bodies, credentials, actor identifiers
and document contents; a refusal is logged by its HTTP status alone. The route
writes no usage records. The staging client limits its output to authorization
outcomes and verifies revocation before exposing any protected result.

See [Delegated MCP staging setup](../CLOUDFLARE_SETUP.md#delegated-mcp-staging-setup)
for the configuration and wire format.
