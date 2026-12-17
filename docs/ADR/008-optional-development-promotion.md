# ADR-008: Automatic development promotion is optional

- Status: Superseded by [ADR-015](015-platform-extraction.md)
- Date: 2026-07-31
- Owners: CTCDocs maintainers
- Supersedes: the mandatory development promotion in ADR-007

## What was decided, and why it changed

A production release no longer deployed every candidate to the development
environment first, since that environment was not a routine release gate
and the stage cost runner time and Cloudflare API operations. The
development workflow stayed manually dispatchable, and a repository
variable, `ENABLE_DEVELOPMENT_DEPLOYMENT=true`, restored automatic
promotion and its smoke test as a blocking gate. The mechanism belonged to
a repository that held both the platform and one deployment. Since ADR-015
no workflow reads that variable: a project calls `project-deploy.yml` once
per environment and decides for itself whether production `needs:` the
development job, which is the same question this record answered.
