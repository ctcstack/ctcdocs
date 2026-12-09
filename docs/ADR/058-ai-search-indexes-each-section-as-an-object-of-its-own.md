# ADR-058: AI Search indexes each section as an object of its own

- Status: Proposed
- Date: 2026-12-09
- Owners: CTCDocs maintainers
- Supersedes: once accepted, ADR-053 in part (the bucket's layout, the
  prefix the index reads and its metadata fields) and ADR-042 in part (the
  chunk size the platform's setup leaves at AI Search's default, and what
  a passage says of where it comes from); takes up ADR-048's follow-up

## Context

In a store project AI Search indexes the publisher's `md/<short ID>.md`
objects, one per document (ADR-053), and cuts each into chunks of the
instance's size. Its chunker packs paragraphs until the chunk is full, so a
chunk starts and ends wherever the size falls, not where the document's
sections do. Two things follow:

- **A chunk mixes sections.** It holds the end of one section, the next
  whole, and the start of a third, so its vector and its keywords describe
  several topics at once, and a question about one of them competes with
  the others' words.
- **A hit cannot name its section.** A result says which object matched
  and gives the chunk's text; it does not say where in the document that
  text sits. The site links a hit to the top of a page, and an assistant
  gets a passage that may begin mid-section and carry no heading. ADR-042
  asks for the passage that matches; ADR-048 asked for the place it sits
  and found no way to write it into the copy that did not cost the clean
  copy `fetch` reads.

**What a second deployment showed, measured on 2026-12-09.** A deployment
whose knowledge base answers a customer-support assistant has 285
second-level sections, at a median of 780 characters, 1,392 at the 90th
percentile and 3,850 at most. Its instance has production's settings:
800-token chunks with 10% overlap, `@cf/qwen/qwen3-embedding-0.6b`, hybrid
search with reciprocal-rank fusion. 38 questions with a known source
document were run against it, and the chunker was simulated offline over
the same sections:

| Measure                             | Reranking on | Reranking off |
| ----------------------------------- | ------------ | ------------- |
| Needed document first, of 38        | 30           | 36            |
| Needed document in the top 5, of 38 | 36           | 37            |

| Chunk size, simulated | Chunks spanning more than one section | Chunks with no heading | Sections cut |
| --------------------- | ------------------------------------- | ---------------------- | ------------ |
| 800 tokens            | 98%                                   | —                      | —            |
| 512 tokens            | 79%                                   | —                      | —            |
| 256 tokens            | 38%                                   | 13%                    | 46%          |

- **Smaller chunks do not cure it.** Over whole documents, 512-token chunks
  still mix sections four times in five, and 256-token chunks cut almost
  half the sections and leave one chunk in eight without a heading.
- **Mapping a chunk back to a section afterwards loses the answer.** The
  consumer mapped each chunk to the section it shares most words with: the
  section that answers the question was in the top five for 32 or 33 of
  the 38. The consumer's own retriever, BM25 over its sections with a
  language model choosing among them, found it for all 38, so the consumer
  keeps that retriever until the platform's index names sections itself.
- **The section is the unit that fits.** Only 3 of the 285 sections
  exceed 512 tokens. Indexed one section to an object at that size, almost
  every section is exactly one chunk.
- **The reranker cost answers here,** where ADR-042's corpus gained from
  it, most of all across languages. ADR-048 saw the same tension: the
  reranker reads 512 tokens of a chunk, and what crowds that window changes
  what it ranks.

The numbers come from one corpus of one deployment and one set of
questions: a difference of one or two questions is noise. The span of
sections is a property of the chunker and the section lengths, not of the
questions, and does not depend on them.

**What AI Search offers, checked on 2026-12-09.** An instance indexes the
keys its `include_items` patterns match, so one bucket can hold an indexed
and an unindexed copy of a text (ADR-053). Chunk size is set per instance,
at least 64 tokens and no more than the embedding model accepts, with an
overlap of 0 to 30%. An instance has at most five custom metadata fields,
returned with each chunk. Since 2026-12-01 every account includes 5 million
ingestion tokens, 1,000 semantic and 1,000 full-text queries a month;
beyond that, $0.75 per million ingestion tokens and per 1,000 hybrid
queries. Embedding and reranking are included in AI Search's usage
(<https://developers.cloudflare.com/ai-search/platform/limits-pricing/>,
<https://developers.cloudflare.com/ai-search/configuration/indexing/chunking/>).

## Decision

### The publisher writes an index object for each section

`md/<short ID>.md` stays as it is: the whole projection, without front
matter, read by `fetch`, the Markdown view and every consumer that reads a
document whole. Beside it the publish writes one object per section of the
projection:

```text
idx/<short ID>/<n>.md
```

- **A section** is the text from one second-level heading to the next, its
  third-level and deeper headings included. Section `0` is the text before
  the first second-level heading. A document with no second-level heading
  is one object, `0`, chunked by AI Search as today. A section with no text
  under its heading gets no object, since AI Search refuses a file of
  headings alone.
- **Its text opens with where it sits:** the document's title as a
  first-level heading, then the section's heading as it stands, then the
  section's text, byte for byte as in the projection. Two lines, about
  fifteen tokens, so the reranker's window keeps almost all of the
  section, where ADR-048's lines took a share of every chunk.
- **Its metadata** is `class`, the store class its document carries, so a
  section is held to the readers its document is; `short_id`, so the
  search's narrowing filter (ADR-044) is unchanged; `hash`, the document's
  `md/` hash, so the store check compares a section with the map without
  reading it; and `anchor`, the heading ID the section has on the
  document's page, empty for section `0`. `title` is not carried: the text
  opens with it and the Worker takes titles from the catalog. Four of the
  five fields are used, and one stays free.
- **The anchor is the page's own.** The renderer gives every heading a
  GitHub slug in document order (`rehypeHeadingIds`). The sections take
  their anchors from the same function over the same headings, never from
  a second slugger, and a test fails if a section names an anchor its
  rendered page does not carry. The anchor travels as metadata rather than
  in the key because a slug may hold any letter of any alphabet, and a
  key stays within the layout's compile-time pattern
  (`^idx\/[0-9a-z]{1,32}\/[0-9]{1,4}\.md$`).
- **Deterministic:** the sections are a pure function of the projection
  and its headings, so equal projections give equal objects and a sync
  over unchanged Drive writes none.

`idx/` joins the store's prefixes and key patterns, which stay a
compile-time constant.

### Why this is not the second copy ADR-048 refused

ADR-048 would have written the place lines into the copy `fetch` reads, or
moved `fetch` to another source, so a document would have had two texts.
Here `md/` stays the one text of a document: nothing reads `idx/` but the
index, the store check that rewrites it, and the search, which maps a hit
to its document and section and serves the document from `md/` as before.
An `idx/` object is derived from `md/` as `md/` is derived from `text/`,
and can be dropped and rebuilt from it at any time. ADR-048's follow-up
named this shape: the clean copy canonical, the indexed copy beside it
under a path AI Search alone reads.

### How a publish writes and deletes them

Write 2 of ADR-053 becomes: the `md/` objects of changed documents and
their `idx/` objects, and the deletion of removed documents' `md/` and
`idx/` objects. A changed document's sections are all written again, as its
hash changes in each. The manifest records each document's number of
sections, so a publish deletes the objects a shorter version no longer has
(`n` from the new count to the old) without listing the bucket. The commit
point is unchanged: until the pointer moves, a new section object is either
unnamed or carries a hash the map does not, so it opens nothing.

**The store check covers them.** Every run lists `idx/` once with its
metadata, as it lists `md/`: an object whose hash is not its document's in
the manifest, whose number is past its document's count, or whose document
is gone is rewritten from `text/` or deleted. So any writer that bypasses
the publisher — a project's own script that seeds or restores the bucket,
or a run cut short — is repaired by the next run, and such a script needs
to write only `md/`. A script that deletes objects must delete a removed
document's `idx/<short ID>/` prefix with its `md/` object, or leave the
deletion to the check.

### The index reads `idx/` alone, in chunks of 512 tokens

The platform's setup creates an instance with `include_items: ["idx/**"]`,
the four metadata fields above, a chunk size of 512 tokens and an overlap
of 10%. With sections of this size almost every one is a single chunk, and
the three in a hundred that are longer are cut inside their own section.
The other settings are ADR-042's.

### A hit names its document and its section

The search maps a chunk's key to its document by the short ID in it, as it
maps `md/` keys today, and keeps every rule ADR-042 and ADR-053 set: a
chunk counts only when its class is one the reader may read and its
document is one the reader may open. It then knows the section too, from
the `anchor` the chunk carries:

- **the site's search** links a hit to `<page>#<anchor>`, where its excerpt
  comes from;
- **MCP `search`** keeps one result per document with its best passages,
  and each passage now starts with its document's title and its section's
  heading; the result's `url` is the page at its best passage's anchor;
- **a consumer that asks the instance itself** reads the document and the
  section from the key and the metadata, with no mapping of its own.

While the move lasts, the search accepts both `md/` and `idx/` keys, so a
project changes instance or include pattern without a release of the
platform.

### Reranking is off by default, if the measurement agrees

The default of `mcp.search.reranking.enabled` becomes `false` for an
index of sections, decided by the measurement below before this record is
accepted: on the second deployment the reranker put six fewer needed
documents first, on ADR-042's corpus it gained most across languages, and
neither was measured over sections. If the two corpora still disagree over
sections, the default stays on and the setting stays the project's, as it
is today.

### Measurement before acceptance

Nothing in this record is built or switched until a measurement shows it
ranks at least as well. The plan:

1. **Two instances over one bucket**, in a staging environment of each
   corpus: today's (`md/**`, the project's current chunking) and the
   proposal's (`idx/**`, 512 tokens, 10% overlap), the other settings
   equal. The `idx/` objects are written by a one-off script from the
   bucket's `md/` objects with the section function above, so the
   publisher is not changed for the measurement.
2. **Both reranking on and off on each,** as request settings, so four
   variants.
3. **Two sets of questions:** the set of ADR-042's first measurement and
   the second deployment's 38, each kept in its project's repository.
   `ctcdocs-eval-search` runs them; it reads a Git build's catalog today,
   so it first learns a store project's map and `idx/` keys, and a
   question learns an optional `section`, the anchor that answers it.
4. **Metrics:** needed document first, in the top 3, MRR, and section hit
   (the answering section among the top 5 passages), by language where a
   set has more than one. Three runs of each variant, with AI Search's
   cache off.

**Cost.** Indexing both corpora's sections, with the title and heading
lines and the overlap, is well under a million tokens by `cl100k_base`,
within the 5 million included a month. Four variants × about 72 questions × two views × three
runs is about 1,700 hybrid queries; past the 1,000 included, about $1.
Storage is a few megabytes; a second instance costs nothing within the
account's 5,000. In all, under $5 if the account's included usage is
already spent, and nothing otherwise. Creating the instances and running
the queries waits for the owner's approval of each account.

### What stays as it is

`md/` and everything that reads it; `fetch`; the access map's place in
every decision; the index's lag, which may hide a document for a while and
never opens one. A Git project, whose site Worker copies documents to a
bucket of its own (ADR-041), keeps its copy; it can follow once the store
mode has the measurement.

### Considered and not adopted

- **Smaller chunks over whole documents:** measured above, they still mix
  sections, and at 256 tokens they cut almost half of them and leave
  chunks with no heading.
- **Mapping chunks to sections in the Worker or in the consumer:** a guess
  over words, which put the answering section in the top five for at most
  33 of 38, and needs the document's text on every search.
- **The anchor in the key:** a slug in another alphabet would need
  encoding past the layout's key pattern, for no gain over a metadata
  field.
- **The heading path of every level in each object:** the title and the
  second-level heading say where a section sits; deeper headings stay in
  its text, where they already are.
- **A second bucket for the index:** ADR-053 found path filtering makes it
  a copy with nothing to gain.

## Consequences

### Positive

- A chunk is one section, so its vector and keywords describe one topic.
- A hit names its document and section exactly: the site links to the
  passage, an assistant gets a passage that says where it sits, and a
  consumer needs no mapping of its own.
- `md/` stays the one clean text of a document; ADR-048's objection does
  not apply.
- Deterministic and repaired by the store check, so a script or a run cut
  short leaves nothing the next run does not set right.

### Negative

- More objects: about ten per document, written again whenever the
  document changes, and listed on every run. R2 writes and one more list
  per run are a small cost; the store check takes longer on a large corpus.
- More vectors and one more metadata field in use, leaving one free.
- Changing the instance's include pattern and chunk size reindexes the
  corpus once.
- The manifest gains a field, so the schema version rises.
- A section longer than 512 tokens is still cut, inside itself; a
  document without second-level headings gains nothing.
- The evidence is one deployment's; ADR-042's corpus may answer
  differently, which is why the measurement decides.

### Follow-up

- Run the measurement above once the owner approves the instances and the
  queries; record its numbers here and accept, revise or reject.
- Extend `ctcdocs-eval-search` to store projects, `idx/` keys and section
  hit.
- If accepted: the section function and the `idx/` layout, the manifest's
  count, the store check, the search's key mapping and anchor links, and
  the setup's instance settings, in that order of slices; then each
  deployment's instance moved to `idx/**` with a full reindex.
- Mark ADR-042 and ADR-053 as superseded in part, and ADR-048's follow-up
  as taken up.
- Revisit reranking when AI Search offers a reranker that reads the
  corpora's languages.
