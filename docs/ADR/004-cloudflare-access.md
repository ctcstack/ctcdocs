# ADR-004: Cloudflare Access protects the complete wiki

- Status: Superseded by [ADR-038](038-a-private-deployment-signs-readers-in-itself-with-google.md)
- Date: 2026-07-30
- Owners: CTCDocs maintainers
- Supersedes: none

## What was decided, and why it changed

The static site was served from Workers Static Assets behind Cloudflare
Access, which protected the whole hostname (HTML, assets, Pagefind, robots
and error pages) and admitted every identity of one Google Workspace
organization through that Workspace's identity provider alone, with a
separate Access service token for the smoke tests and the `workers.dev`
route and Preview URLs turned off. It kept authorization outside the
application, with no backend or user database. ADR-038 replaced it with a
sign-in the deployment's own Worker performs with Google: folders readable
by some groups and not others (ADR-039) need a decision per request and per
reader, which only code that knows the build's map of files can make, and
the platform wanted sign-in, sessions and agent authorization to stay
movable to another host rather than belong to one vendor's product.
