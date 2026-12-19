# ADR-060: Company facts are kept in one sheet and filled in at publish

- Status: Accepted
- Date: 2026-12-18
- Owners: CTCStack
- Supersedes: none. Amends ADR-046: one spreadsheet is also the source of
  the project's facts; ADR-053: a publish writes the facts and renders a
  document again when a fact it names changes; ADR-044: assistants get a
  tool that reads facts; ADR-024: the content health page lists what goes
  wrong with them.

## Context

**One value is written in many documents.** Opening hours, prices,
thresholds, an address, a phone number, bank details: a value that changes
has to be found and edited in every document that states it, and a missed
sentence keeps telling the old one to readers, to search and to every
assistant that reads the site.

**Deployments already mark such values.** Documents write
`[95 €](#fact:shipping.spain.free_from)`: a link to a fragment, which the
converter keeps as it keeps any relative link (`url-policy.ts`), whose text
is the value and whose fragment names it. A system outside the platform
reads the marks and keeps the current values in its own database. A
deployment without such a system has the marks and nothing that fills them,
and the value people edit lives away from the documents and from the people
who write them.

**Editors already keep tables in Drive,** and the platform already reads
them (ADR-046): a spreadsheet is a document, exported, converted, scanned
and published one at a time (ADR-053), watched by the probe (ADR-057) and
read by whoever Drive lets read it (ADR-059).

**Constraints:**

- No server-side rendering and no LLM transformation: the Worker serves what
  the publish produced.
- Output is deterministic; a failed run leaves the last good output.
- Text never reaches readers its rules do not admit (ADR-039, ADR-053). With
  access from Drive the publisher cannot compare two documents' readers: it
  reads as a reader, and Drive does not show it permissions (ADR-059).
- Every Google identity is read-only: the platform never writes a value
  back into a document.

## Decision

### One sheet, named by the project

**A project names one Google Sheet as its facts:** `"facts": { "sheet":
"<Drive file ID>" }` in `site.config.json`. It is set once per project, read
by the build and the publisher, and is not a secret, so it belongs with the
rest of the configuration rather than in an environment file. Validation
rejects it in a Git project, which this record does not cover.

**The sheet is an ordinary document.** It sits under the publication root,
in any folder, and is published as any spreadsheet is (ADR-046): a page, a
place in search and in the assistants' index, a class, a secret scan, the
probe's fingerprint and the quiet period. Its page is where people look a
fact up. A sheet outside the selection, or a file that is not a Google
Sheet, gives no facts.

### Layout

- **Each visible tab is a section.** Its first non-empty row is its header,
  which names the columns by their English names, in any case:
  - `Key` and `Value`, required;
  - `Type` and `Description`, optional;
  - any other column, which the page shows and the facts do not read.
    `Value (<language tag>)` is reserved for values in other languages.
- **Hidden is not a fact.** A hidden tab, row or column is left off the page
  (ADR-046) and out of the facts, by the same rule.
- **A key** is lowercase letters, digits and `_`, in two or more parts
  joined by `.`: `shipping.spain.free_from`. No part is `www`, which
  Markdown would read in `{fact:<key>}` as the start of a web address. A
  key is unique across tabs; renaming a tab changes no key.
- **A value** is the cell as the sheet shows it, on one line, at most 500
  characters, in the documents' language. A merged cell's value counts
  for every row it covers, as the sheet shows it. An empty value says the
  fact has no value now.
- **A type** is `text`, the default, `url` (an `http` or `https` address),
  `email` or `iban` (checked by its check digits). It checks the value and
  tells other readers of the facts what the value is.

### Checks

A publish that sees the sheet change reads its facts and checks them.

- **The structure is checked as a whole.** If the sheet cannot be exported
  or read, is held back (ADR-026, ADR-056) or cut short by a limit
  (ADR-046), if a visible tab that holds anything has no `Key` or no `Value`
  in its header, or if a header names one of the four columns twice, the
  publish keeps the facts it had, all of them.
- **A row is checked alone.** A key that is malformed or appears twice, a
  value that is too long, an error, a formula with `NOW`, `TODAY`, `RAND`,
  `RANDBETWEEN` or `RANDARRAY`, which change at every export, or a value
  that is not of its type: the key keeps the value the last publish had,
  and a key that had none stays without one. A mistake in a value then
  leaves the last good value, not an older one written in a document, and
  every other fact still changes. A mistyped key is another key: the old
  one is gone, and the documents that name it say so.
- **A row with a value and no key** is reported and gives nothing.

### References

**A document names a fact in either of two ways:**

- a link to `#fact:<key>`, as deployments write them today: the link text
  is what the document shows in Drive, and the publish replaces it;
- `{fact:<key>}` typed in the text, which shows the key in Drive, never a
  stale value.

References are found in the parsed Markdown: in links, in text and in the
HTML a complex table is written as, never in code, where the syntax is
shown rather than used. A reference inside
another link's text gives that text the value. The sheet's own page is
published as it is.

**What each view gets:**

- the page shows the value as text; an address or an email address is a
  link to it;
- the Markdown projection, which search indexes and assistants read, writes
  both forms as `[<value>](#fact:<key>)`, so a reader of the Markdown sees
  the value and can tell which fact it is.
- the description listings and the assistants' catalog show is drawn from
  the filled text, as plain text.

**A reference that has no value** keeps what the document wrote: the link
with its text, or `{fact:<key>}` as typed. Nothing is dropped, and the
content health page says why.

### Who reads a value

**A document takes the sheet's values when it may show a link to the
sheet's address** (ADR-053's link rule): when the sheet's rules are among
the document's. Otherwise its references keep what it wrote. With access
from Drive, where every document is a class of its own and that rule holds
for every pair, **a reference is a quote:** whoever names a fact in a
document publishes its value to that document's readers, as if they had
typed it. The sheet therefore holds only values that may be shown to the
reader of any document that names them; a value meant for fewer readers
belongs in another file, which a later decision can name.

### Publishing

- **A document's text keeps its references.** `text/` stores what the
  conversion produced; the assemble step fills the values in when it makes
  the document's parts and `md/` object. A changed fact therefore needs no
  export from Drive.
- **The manifest records, for each document, the keys it names and a digest
  of the values it was rendered with.** A publish renders a document again
  when that digest changes, as it does when a link of its shows another
  address. Equal facts give equal digests and write nothing.
- **The facts are an object of their own,** `facts/<hash>.json`: each key
  with its value or `null`, its type, section and description, sorted by
  key, and the problems its reading found, by tab and row. The manifest names it with the sheet it was read from, and the map
  names it with the sheet's short ID for the readers below. The prefix joins
  the store's allowlist. The Worker never serves it as a file.
- **A publish that cannot read new facts keeps the previous object,**
  and the last good value of each key comes from it. A store that lacks the
  object, or a sheet the project names for the first time, has the sheet
  exported again. A sheet that leaves the site takes its facts with it.

### Who else reads facts

- **An assistant asks the MCP server's `facts` tool** for keys or a section,
  and which documents name a fact; it answers only a reader who may read
  the sheet, and names only documents that reader may read.
- **A system in the same account,** such as a deployment's CRM, reads the
  facts object through the map, read-only, as it reads the map itself.

### What content health shows

Notes on facts, among the page's other notes (ADR-028), each with what to
do:

- on the sheet, why its last reading gave no new facts, and each row that
  gave no new value and why, by tab and row. The facts object keeps them,
  so they show until the sheet is read again; a sheet held back is listed
  as out of date, with its date, as any document is;
- on a document, each reference to an unknown key, to a fact with no
  value, or that the link rule kept from a value;
- at a lower priority, each link whose text in Drive differs from the
  value published.

The publish's sync report carries the same in JSON. Where each fact is
used is the `facts` tool's to answer, from the keys the manifest records
for each document. Notes and logs carry keys, tabs and row numbers, never
values.

## Consequences

### Positive

- A value is edited once, in a table editors already use, with Sheets'
  version history, and reaches every page, search, `md/` and every assistant
  in one publish.
- A deployment needs nothing outside the platform to fill its facts, and a
  system that used to own them reads them instead.
- A changed fact renders only the documents that name it, from their stored
  text, without reading Drive.
- Nothing about access is new: the sheet is a document, read as Drive or
  the rules decide, and a reference follows the link rule.
- The marks deployments already write keep working unchanged.

### Negative

- A reference is a quote: with access from Drive, a value is shown to every
  reader of every document that names it, whoever may open the sheet. The
  sheet's editors decide what goes in it.
- A link's text in Drive goes stale when the value changes. The page,
  search and `md/` are right; a person reading the document in Drive is not,
  until someone refreshes the text. The content health page lists them.
- Two ways to name a fact are two rules for editors to learn.
- A broken header freezes every fact until it is fixed, and a failed row
  keeps an old value: both are reported only on the content health page.
- Values are in one language.
- A Git project cannot use facts.

### Follow-up

- Git projects, if one needs facts: the sync writes the facts file and the
  build fills references in.
- Values per language, once a deployment's documents are in more than one.
- A second, narrower sheet for values meant for fewer readers.
- The setup guide: a template sheet with its header row protected and a
  list of types in the `Type` column.
