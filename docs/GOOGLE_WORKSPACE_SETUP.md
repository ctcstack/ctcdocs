# Google Workspace setup

A private deployment talks to Google three ways, each with its own identity
and nothing more than it needs:

| Identity                                                      | Used by                                                 | Can                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| [The synchronization identity](#the-synchronization-identity) | the sync workflow                                       | read one Shared Drive                                 |
| [The sign-in client](#sign-in)                                | the site Worker                                         | learn who a reader is, once, when they sign in        |
| [The directory reader](#the-directory-reader)                 | the directory Worker; in a store project, the publisher | read the members of named groups and the active users |

None of them can change anything in Google. A public deployment needs only the
first. A project that keeps its content in the store (ADR-053) reads Drive with
its publisher's service account instead of the synchronization identity, and
that account is its directory reader too; see
[The directory reader](#the-directory-reader).

## The synchronization identity

The pipeline reads one Shared Drive and writes nothing back. This section is
how that identity is created and constrained.

### Scope

The identity is read-only and limited to a single Shared Drive. A configured
root folder narrows publication further to that folder's descendants: items
outside it are inventoried for reconciliation but never selected for
publication.

One OAuth scope is used:

```text
https://www.googleapis.com/auth/drive.readonly
```

The service account must be a **Viewer** of the Shared Drive. Do not grant
Editor, Content manager, or Manager. Nothing in the pipeline creates, edits,
moves, deletes, or reshares anything, and the identity should be unable to even
if a bug tried.

### Authentication

```text
GitHub Actions OIDC
→ Google Workload Identity Federation provider
→ read-only service account impersonation
→ short-lived OAuth access token
→ ctcdocs-sync
```

The pipeline accepts a token and nothing else. It does not read, parse, or
accept a service-account private key, so there is no long-lived Google
credential to store, rotate, or leak. `GOOGLE_ACCESS_TOKEN` is passed to the
process by the workflow that just minted it.

A key file remains possible for someone who insists — the token has to come from
somewhere — but it is not the supported path and this repository does not
document it. In a project in Git, the directory reader below is the one
identity with a key, and the key lives only in a Worker secret.

### What has to exist in Google Cloud

In a project that can be separate from everything else you run:

1. **A workload identity pool**, and in it **an OIDC provider** whose issuer is
   `https://token.actions.githubusercontent.com` and whose allowed audience is
   the one your workflow requests.
2. **An attribute mapping** carrying at least `google.subject` from
   `assertion.sub`, plus whichever of `assertion.repository`,
   `assertion.repository_owner` and `assertion.ref` your condition uses.
3. **An attribute condition** that names your repository. Without one, any
   GitHub repository in the world can present a token to this provider. Bind it
   as tightly as the workflow allows — the repository, and where it makes sense
   the ref or the environment.
4. **A service account** with no roles in the project. Its only power is being
   a Viewer on the Drive.
5. **A binding of `roles/iam.workloadIdentityUser`** on that service account for
   the `principalSet` matching the same repository, so the federated identity may
   impersonate it and nothing else may.

Then share the Shared Drive with the service account's address as Viewer.

### What the workflow needs

`project-sync.yml` reads these from the GitHub environment it runs in. None is
secret; all of them identify rather than authorize:

```text
GCP_PROJECT_ID
GCP_WIF_PROVIDER
GCP_SYNC_SERVICE_ACCOUNT
GOOGLE_DRIVE_ID
GOOGLE_ROOT_FOLDER_ID
GOOGLE_IGNORED_FOLDER_IDS
```

`GOOGLE_IGNORED_FOLDER_IDS` is optional, comma-separated, and must not contain
the publication root.

Pull-request workflows receive no OIDC token and no Google configuration. A
fork's pull request cannot reach a Drive, which is the point.

### Test and production corpora

Use a separate Shared Drive, a separate identity, and a separate GitHub
environment for anything experimental. Never point a mutation test or a scratch
corpus at the Drive a real deployment publishes from, and never reuse one
identity for both.

## Sign-in

Readers sign in with Google through an OAuth client the deployment owns
(ADR-038), one per environment, so each environment's secret can be rotated
or revoked alone. In a Google Cloud project — the synchronization project will
do:

1. **Google Auth Platform → Branding**: the application name readers see, and
   a support address.
2. **Audience**: user type **Internal**. Google then refuses every account
   outside the organization before the site is reached, and the client needs
   no verification.
3. **Data access**: `openid` and `email`. When Drive decides who reads, also
   `https://www.googleapis.com/auth/drive.metadata.readonly`; see
   [below](#when-drive-decides-who-reads). The Worker asks for nothing else.
4. **Clients → Create client**: type **Web application**, with the
   environment's redirect URI:

   ```text
   https://docs.example.com/auth/callback
   ```

   No JavaScript origin is needed.

The client ID goes into `wrangler.jsonc` as the `GOOGLE_CLIENT_ID` variable and
the secret into the `GOOGLE_CLIENT_SECRET` Worker secret; see
[Cloudflare setup](CLOUDFLARE_SETUP.md#the-site-worker).

`signIn.workspaceDomains` in `site.config.json` lists every domain of the
organization — the primary one and any secondary ones. The Worker accepts an
ID token only when its `hd` claim is one of them, and identifies the reader by
the token's `sub`, which is the directory's user ID. A personal account is
refused even if the consent screen were ever made external.

## When Drive decides who reads

With `"access": { "source": "drive" }` (ADR-059) the Worker asks Drive, as each
reader, which documents they may open. In the project of the sign-in client:

1. **APIs & Services → Library**: enable the **Google Drive API**. The
   Worker's calls count against this project's quota: one per document per
   active reader every half hour. **Quotas** shows the limit per minute; the
   Worker logs every call Drive refuses for it (see
   [Operations](OPERATIONS.md#when-drive-decides-who-reads)).
2. **Data access**: add `drive.metadata.readonly`. It is a restricted scope,
   which an **Internal** client uses without verification.
3. **Admin console → Security → Access and data control → API controls →
   Manage third-party app access**: if the organization limits which apps
   may use Drive, mark the client as **Trusted**, or trust the
   organization's own apps. Otherwise Google refuses the sign-in or the
   scope, and readers read no document.

Each person sees one consent screen, the first time they sign in, naming
"See information about your Google Drive files". Their refresh token is kept
encrypted in the environment's KV namespace and deleted when they leave the
directory or Google says it no longer works. Removing the site from the
third-party connections of their Google Account takes the permission back:
each page then asks them to allow it again, though a set another isolate
kept for them answers until it falls due, within about half an hour.

Drive's own rules decide what each person reads, so editors should know them:

- **Every member of a shared drive reads all of it**, except folders with
  limited access. Keep members to those who manage the drive, and share
  folders and documents, or use limited-access folders, to narrow who reads.
- **A document shared by link, with the organization or with anyone, is
  open to everyone in the organization**, on the site as in Drive.
- **Someone outside the organization cannot sign in,** whatever is shared with
  them: the client is Internal.
- **A group a document is shared with needs no setting of its own**: Drive
  decides through it however it is set up. The `access.admins` groups still
  follow [Groups that name readers](#groups-that-name-readers).

## The directory reader

In a project in Git, the directory Worker reads group membership every ten
minutes (ADR-040). It uses a service account of its own, separate from the
synchronization identity:

1. In the Cloud project, enable the **Admin SDK API** and the **Groups
   Settings API**. Both must stay enabled: a group whose settings cannot be
   read admits no one.
2. Create a service account with no roles in the project, and a JSON key for
   each environment. An organization whose policy forbids service account keys
   (`iam.disableServiceAccountKeyCreation`, on by default for newer
   organizations) needs an exception for this project. Put each key into the
   `DIRECTORY_KEY` secret of that environment's directory Worker and delete the
   file. Rotate the keys at least every 90 days; see
   [Operations](OPERATIONS.md#directory-reader-key).
3. In the **Admin console → Account → Admin roles**, a super administrator
   creates a custom role with only these Admin API privileges:

   ```text
   Users → Read
   Groups → Read
   ```

4. The super administrator assigns the role to the service account by its
   address.

No domain-wide delegation, no Drive access and no other role.

In a project that keeps its content in the store (ADR-053) there is no
directory Worker: the publisher reads group membership on its five-minute cron,
with the service account whose key is its `PUBLISHER_DRIVE_KEY` secret. Steps
1, 3 and 4 above apply to that account, which then reads Drive and the
directory; step 2 is skipped. A project that wants them apart creates the
account of step 2, gives it the role, and puts its key into the publisher's
`DIRECTORY_KEY` secret, which the publisher then reads instead:

```bash
pnpm exec wrangler secret put DIRECTORY_KEY --config wrangler.publisher.jsonc --env production < directory-reader.json
```

The Groups
Settings API offers no read-only scope; the role, which grants only Read, is
what keeps the account read-only. Users are listed per configured domain,
because the Directory API refuses the `my_customer` alias to an account acting
through an admin role.

This works on every Workspace edition. Cloud Identity's transitive membership
search would read nested groups, but it is not available on Business editions,
and the platform does not use it.

## Groups that name readers

A group an access rule names decides who reads a folder, so it is managed like
a permission:

- **People are members directly.** A group inside a group is not read; the
  refresh reports the group as admitting no one rather than guessing.
- **Members join by invitation only**, and **no one from outside the
  organization** may be a member. The refresh reads both settings and treats a
  group that allows either, or whose settings it cannot read, as admitting no
  one.
- **The whole organization is never a member.** Use `"*"` in the rule instead.
- **Administrators** are a group too — conventionally `kb-admins@` — named in
  `access.admins`. Its members read everything — where Drive decides, the
  admin pages and what Drive opens to them — including the content health
  page; a machine key never does.

Groups are managed where the organization already manages them: the Admin
console or Google Groups. The site reads them; it never changes them. A group
deleted and recreated under the same address is a different group: the refresh
pins each group's ID the first time it reads it and admits no one through a
recreated group until an operator resets the pin; see
[Operations](OPERATIONS.md#the-directory-snapshot).
