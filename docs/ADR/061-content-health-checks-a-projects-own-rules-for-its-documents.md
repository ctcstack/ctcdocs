# ADR-061: Content health checks a project's own rules for its documents

- Status: Accepted; revised 2026-12-23: a document the site does not show is
  filed under its owner too; revised 2026-12-25: a status may retire a
  document, an owner may have several spellings, and what a document says of
  itself is kept and shown to readers
- Date: 2026-12-23
- Owners: CTCStack
- Supersedes: none. Amends ADR-024 and ADR-037: who a task belongs to, the
  title convention and the way to the page; and ADR-049 and ADR-054: how
  copies are listed.

## Context

An organization writes rules for its documents: the lines each one opens
with, such as its type, status and owner; the label a title starts with; what
must never stand on a page. The content health page knew none of them. A
document whose own header calls it a draft was published and answered from
like any other, and the page said nothing.

What it did say was partly noise. It listed every document against a title
convention ADR-024 proposed and no project took up. It filed each task under
whoever edited the file last, who in a Shared Drive is often the person who
moved it. It named a pair of copies twice, once under each, as two tasks. And
an admin had to know its address, for nothing linked to it.

The rules differ between organizations, so the platform cannot hold any. It
can hold how they are read and checked.

## Decision

**A project states its rules in `contentHealth`, and a rule it does not state
is not checked.** The setting has four parts, each optional:

- `header`: the lines every Google Doc opens with, the values a line may
  take, which line names the owner and the spellings of one owner's name, and
  which statuses keep a document off the site, ask for its review or retire
  it;
- `titles`: the labels a title starts with, the separator after the label,
  whether a title may hold a date, and words it leaves out;
- `bankAccounts`: whether a bank account number on a page is a mistake;
- `drafts`: the Drive folder drafts wait in, outside the published ones.

The names and values are the project's. The parser refuses a setting it does
not know, a status its line may not have, and an owner line the header does
not list, so a misspelled rule fails the build instead of checking nothing.

**What a document says of itself is kept beside it:** its type, from the
label its title starts with; its status and its owner, from its header, as
the project spells them. The full index is filtered by them (ADR-017), and
assistants list documents by them (ADR-044). A document that says nothing
stays without: neither its folder nor its text is taken for an answer. A store project's
publisher records them when it renders a document, in the manifest and the
map; a changed rule reads every text again from the store and asks Drive for
none. A Git project's build reads them from its pages.

**Two kinds of status are marked for readers:** one that asks for a review,
and one that retires a document. The status stands beside the title on the
document's page, in the full index, in a search result and in an assistant's
list. A retired document stays on the site, where links to it keep working,
and keeps its place in a search, where the mark says that it is not current.
It is no task on this page.

**An owner's spellings are listed by hand**, in `owners`, and are read as the
one name everywhere. Nothing merges two names that only look alike.

**A document's description starts after its header.** It was the first
paragraph, which in a document with a header is the header. The checks read a
header as its editor wrote it: a company fact named in it (ADR-060) stays a
reference there, since a reader of the checks may not open the facts' sheet,
while readers of the document see its value.

**The checks read the published text and the Drive name.** They need no
export and no other request, but one: the owner of a document the site does
not show, below. A header is looked for in the first twelve
blocks of a document's text, before a heading that follows any, in the forms
editors give it: a paragraph for each line, one paragraph with breaks, a list,
a two-column table, or several lines in one. It ends at a heading, a table or code
after it, and at the first line that reads as text: one without a name and a
colon that is long or ends as a sentence does. Lines the project does not list
may stand among its own, with or without a value. A line has to start with a field's name, so a sentence that mentions
an owner is not a header. A value fits a listed one whatever its case and
whatever follows it: "Draft (checked in May)" is a draft.

**Six notes join the catalog.**

- Under Fix now: a document whose status keeps it off the site; a bank
  account number, found as an IBAN by its country's length and its check
  digits. The note counts the numbers and never quotes one.
- Under Fix next: a status that asks for a review; a header with a line
  missing, or a value not on its list; a title that breaks the rule.

A status says what an editor should do. It does not take a document off the
site: that would make a typing mistake in a document an outage of its page.

**A task belongs to the owner the document names.** The report lists the
owner of each Google Doc, or that it has none, and the page filters by them
and counts the documents without one. Only Google Docs have a header, so a
PDF, a sheet or a recording has no owner and no such task. Who last edited a
file is no longer asked of Drive, stored or shown.

**A document the site does not show has an owner too.** One too large to
export, or held back for a secret, is the task most in need of a name, and
the site has no text of it. When the report is written, the opening of each
such Google Doc is read from Google Docs, and the owner's name alone is kept,
beside the document in the unpublished list. Nothing else scanned that text,
so the secret scan reads the owner's line first, and a line with a finding is
dropped. A document Google does not open is listed without an owner; it never
stops a run. Without access rules nothing is read: every reader would see a
line of a document that is not on the site. The count of documents without an
owner stays that of the site's.

**Copies are one task.** Documents that share their text, directly or through
another, are one entry under Fix now that names every file, under the one the
others share most with. Files of one name are one entry as well, and are now
compared across the whole site rather than within a folder, since a search
result and an assistant's answer show the title alone. Landing documents of
different folders may share a name, and so may files of different formats
(ADR-054). A group already listed for its text is not listed again for its
name.

**The page lists what waits in the drafts folder**, with its folder and the
day it was created, the oldest first. The names come from the listing of the
Shared Drive a run already has. No draft is exported or read. The setting is
refused without access rules, under which only admins open the page: anywhere
else, and on a public site above all, every reader would see the names.

**The proposed title convention is gone**, with its four checks, its counts
and its place on the page. "Where the work is", the tasks by section and by
last editor, is gone too: the filters answer the same question.

**The header links admins to the page.** The Worker's answer
to the header's request for the reader's address also says whether the
admins' pages open for them, and the link stays hidden until it does. On a
phone the link is in the account's menu. Hiding it protects nothing; the
Worker still decides who opens the page.

The sync report gains `owners`, `drafts`, a note's `others` and an
unpublished document's `owner`, all optional, and its schema version stays. The title report loses `conforming` and the
convention checks. A report written before is still read.

## Consequences

### Positive

- A draft, a bank account or a copy on the site is on top of the page, with
  who answers for it.
- A project that states no rule sees fewer entries than before, not more.
- One platform release serves projects with different rules, or none.
- Editors' display names from Drive are no longer in the reports or a
  project's repository.

### Negative

- A project that turns the rules on for an existing corpus gets a long list
  at once: most documents have no header yet. It is one folded group under
  Fix next.
- An owner is text an editor typed. Two spellings of a name are two owners
  until the project lists them.
- Each run asks Google Docs once for every document the site has no version
  of. There are few, and it stops asking after a minute, so a slow answer
  leaves an owner out rather than hold the report.
- A Word file, a PDF or a sheet that is not on the site names no owner.
- The map and the manifest gain a field that a release before 0.39.0 refuses,
  so a store project with these rules is rolled back past it only once a
  publish without them has written both.
- A header that begins after the twelfth block, or in a drawing or an image,
  is not found, and the document is listed as having none.
- Bank accounts without an IBAN, such as those of the United States, are not
  found: their numbers have no check digits to tell them from any other.
- Admins see the names of drafts, whatever Drive opens to them. Under
  ADR-059 no one else reads the page.
- The probe watches the published folders (ADR-057), so a file added to the
  drafts folder is listed when the next run is started by something else.
- A name that several pages share on purpose is listed under Fix now until
  they are told apart.

### Follow-up

- Phone numbers and email addresses are not checked: most of those on a site
  are there on purpose, and the pattern does not tell which.
- Documents that contradict each other need a reading of meaning, which these
  checks do not give.
