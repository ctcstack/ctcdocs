# ADR-058: AI Search indexes each section as an object of its own

- Status: Rejected, revised on 2026-12-10 after step 3 of its measurement
- Date: 2026-12-09
- Owners: CTCDocs maintainers
- Supersedes: none. Had it been accepted: ADR-053 in part (the bucket's
  layout, the prefix the index reads and its metadata fields) and ADR-042
  in part (the chunk size and what a passage says of where it comes from)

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

**What both corpora showed on today's index, measured on 2026-12-09.**
Before anything is built, both deployments' questions were run through the
Worker's own search with `ctcdocs-eval-search`, which now reads a store
project (steps 0 to 2 below). ADR-042's corpus, now 313 documents in the
store, with 31 questions that have an answering document (13 in Russian,
18 in English); the second deployment's 20 documents, with 38 such
questions of 46, all in English. Each question names the section that
answers it, proposed from its answer words and checked by hand against
the document. Both instances have production's settings: 800-token
chunks, 10% overlap, hybrid search with reciprocal-rank fusion. Every
variant but the last two changes one request setting; the section column
counts questions whose answering section one of the first five chunks
overlaps, and better / worse counts questions whose answer a variant
ranks higher or lower than today's settings:

| Variant                           | ADR-042's corpus: first, top 3, MRR | Section | Better / worse | Second deployment: first, top 3, MRR | Section | Better / worse |
| --------------------------------- | ----------------------------------- | ------- | -------------- | ------------------------------------ | ------- | -------------- |
| Today's settings                  | 17, 23, 0.655                       | 24 / 31 | —              | 30, 36, 0.871                        | 32 / 38 | —              |
| Reranking off                     | 17, 19, 0.600                       | 19      | 5 / 6          | 36, 37, 0.962                        | 34      | 7 / 2          |
| Keyword search only               | 16, 20, 0.575                       | 20      | 1 / 7          | 30, 36, 0.869                        | 34      | 0 / 1          |
| Vector search only                | 17, 23, 0.654                       | 24      | 4 / 3          | 30, 36, 0.871                        | 32      | 1 / 1          |
| Fusion by `max`                   | 18, 23, 0.663                       | 23      | 2 / 3          | 30, 36, 0.871                        | 32      | 0 / 0          |
| Keyword only, reranking off       | 11, 17, 0.459                       | 16      | 1 / 14         | 25, 34, 0.786                        | 31      | 5 / 11         |
| Plain BM25 over sections, offline | 10, 13, 0.410                       | 7       | 2 / 16         | 27, 33, 0.804                        | 22      | 6 / 9          |

- **AI Search answers alike every time.** Three runs of every variant on
  both corpora, with its cache off, ranked every question the same, so a
  question that moves between variants moved because of the variant. The
  sets are still small, and a difference of one or two questions says
  little about questions not asked.
- **The reranker splits the corpora.** On ADR-042's corpus it holds the
  Russian questions up (MRR 0.570 with it, 0.423 without) and shows five
  more answering sections; on the second it costs six answers first and
  two sections, and turning it off moves one answer down (k06, from first
  to second). Measured over today's chunks, then, no default suits both.
- **How AI Search retrieves is not a lever.** Keyword or vector search
  alone and fusion by `max` change one to three questions either way.
- **The engine is not the bottleneck.** Plain BM25, without stemming,
  over the very sections this record would index ranks worse than AI
  Search on both corpora, and far worse across languages, so the second
  deployment's own retriever
  gains from what it adds (a language model choosing among sections), not
  from BM25. What remains is the chunk: on today's index the answering
  section reaches the first five chunks for 24 of 31 and 32 of 38
  questions, the numbers this record has to raise.
- **A projection opens with its title.** `md/` begins with the document's
  title as a first-level heading, so section `0` always holds the title.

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

**What step 3 showed, measured on 2026-12-09.** The second deployment's
bucket was copied into a test bucket with its section objects written
beside `md/` by a one-off script, as step 3 below describes, and three
instances were built over it with today's settings but 512-token chunks.
Each ran its 38 questions with reranking off, the project's setting, and
on. Against today's instance with reranking off (first 36, top 3 37, MRR
0.962, answers shown 35, section 34, recall at 10 0.974):

| Variant, reranking   | First, top 3, MRR | Answers shown | Section | Better / worse |
| -------------------- | ----------------- | ------------- | ------- | -------------- |
| `md/**` at 512, off  | 33, 36, 0.917     | 37            | 33      | 1 / 4          |
| `md/**` at 512, on   | 33, 37, 0.923     | 37            | 33      | 2 / 4          |
| `idx/**` at 512, off | 31, 36, 0.891     | 35            | 26      | 1 / 6          |
| `idx/**` at 512, on  | 33, 36, 0.913     | 38            | 34      | 2 / 4          |
| No title line, off   | 32, 36, 0.899     | 34            | 25      | 1 / 5          |
| No title line, on    | 33, 37, 0.915     | 37            | 33      | 2 / 4          |

- **Every variant fails the rule,** on answers first and MRR, and on more
  questions ranked lower than higher. No answer left the top 5, and
  recall at 10 rose to 1.0 with reranking on over sections.
- **The questions ranked lower** are k02, k04, k05, k06, k07, k08, k10,
  k19, k25, k26, k27, k31 and k36, each by one to three places, most
  from first to second. k46 is raised in every variant, and k06 with
  reranking on.
- **Section `0` competes with every section.** This deployment opens each
  document with an overview that names all of its topics. Indexed as an
  object of its own, that overview matches a question about any of them
  and outranks the answering document's own section, which is what moved
  k05 and k08.
- **Smaller chunks show answers more often:** with reranking on, the
  answer words reach the passages for 37 or 38 questions at 512 tokens,
  sections or not, against 35 today. It is bought with the ranking the
  rule protects.
- **The section count favours large chunks.** It asks whether one of the
  first five chunks overlaps the answering section, and an 800-token
  chunk overlaps two or three, so it cannot compare one chunking with
  another; answers shown can.
- **The title line does not matter:** with it and without it rank within
  one question of each other.
- **The section counts above are low by about one question.** On
  2026-12-10 the tool was found to drop a chunk whose closing line recurs
  in other sections, as a repeated "Handled by staff" line does; fixed,
  today's count is 35, not 34, and no rank changed. The variants were not
  measured again, since the decision rests on ranks.

## Decision

**Rejected.** The publisher keeps one `md/<short ID>.md` object per
document, and the index reads it at the chunk size the project sets.

- A variant that fails one corpus is not adopted for both, by the rule
  fixed before the numbers, so ADR-042's corpus was not measured: its
  instances were deleted while they indexed, at no cost to the decision.
- The second deployment's search already ranks the answering document
  first for 36 of 38 questions with reranking off, which it turned off on
  2026-12-09. What it still lacks is the passage: the answering section
  reaches the first five chunks for 35. That gap is a few questions, to be
  read one by one, not a change of every project's index.
- The test instances and buckets were deleted on 2026-12-10.

## The proposal that was measured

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
  first-level heading, then the section's text, byte for byte as in the
  projection, which opens with the section's own heading. Two lines,
  about fifteen tokens, so the reranker's window keeps almost all of the
  section, where ADR-048's lines took a share of every chunk. Section `0`
  gets no title line, since the projection's own first line is the title;
  a section `0` that holds the title alone gets no object.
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
accepted. Over today's chunks the two corpora disagree (above): the
reranker holds ADR-042's Russian questions up and costs the second
deployment six answers first. If they still disagree over sections, the
default stays on and the setting stays the project's, as it is today; a
project whose own measurement shows the reranker costing answers turns it
off in its `mcp.search` without waiting for this record. The second
deployment did so on 2026-12-09, in its configuration and in the request
its assistant's Worker sends.

### Measurement before acceptance

Nothing in this record is built or switched until a measurement shows it
ranks at least as well. Steps 0 to 2 are done; their numbers are in the
context above, and their runs in each project's
`evaluation/results/2026-12-09-adr058-*`.

0. **One tool for both corpora.** `ctcdocs-eval-search` reads a store
   project's map from its bucket, or a bucket seeded before any publish
   from its `md/` objects; repeats every search (`--runs`) and compares
   each variant with the built settings question by question; and reports
   whether a question's answering `section` is among the first five
   chunks. Done.
1. **Questions with their sections.** Both sets are kept in their
   projects' repositories, each question with the anchor of the section
   that answers it, proposed by `--propose-sections` and checked by hand.
   A question whose document left the corpus is moved to the document
   that now answers it, or kept as one nothing answers. Done.
2. **What request settings alone can do,** with no new instance:
   reranking, keyword or vector search alone, fusion by `max`, and plain
   BM25 over sections as a reference. Done: none of them suits both
   corpora, and none raises the section count on both.
3. **Instances over one bucket**, in a staging environment of each corpus,
   the other settings equal to today's: (a) `md/**` at 512 tokens, the
   smaller chunk alone; (b) `idx/**` at 512 tokens with the title line;
   (c) `idx/**` at 512 tokens without it, so the title line is judged on
   its own, as ADR-048's lines were. The `idx/` objects are written by a
   one-off script from the bucket's `md/` objects with the section
   function above, so the publisher is not changed for the measurement.
   Each is run with reranking on and off, as a request setting, against
   today's instance with the project's own settings as the baseline:
   reranking on for ADR-042's corpus, off for the second deployment's.
   `ctcdocs-eval-search` runs the other as `no-reranking` or
   `reranking-on`. AI Search answered alike on every
   run, so one run of each variant is enough, and the deciding pair is
   run a second time to confirm it.

**The decision rule, fixed before the numbers.** A variant is adopted
only if, on each corpus and for each language a set holds, compared with
the project's settings on today's instance, on the same questions:

- answers first, in the top 3 and MRR are no lower;
- no more questions rank their answer lower than higher;
- no question's answer leaves the top 5 it was in;
- recall at 10 and answers shown are no lower;
- the section count rises on both corpora, which is what this record is
  for.

Every question a variant ranks lower is read and named here with the
numbers. A variant that fails one corpus is not adopted for both; what it
gains on the other may become that project's setting, as reranking may.

**Cost.** Indexing both corpora's sections, with the title and heading
lines and the overlap, is well under a million tokens by `cl100k_base`,
within the 5 million included a month. Six variants × 77 questions,
with the deciding pair repeated, is about 650 hybrid queries, at $0.75 per
1,000 past the 1,000 included; steps 0 to 2 ran a few thousand.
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

- The bucket's layout, the manifest, the store check and the index's
  settings stay as ADR-053 set them; no corpus is reindexed.
- `ctcdocs-eval-search` measures a store project, so the next change to
  search is judged on both corpora's questions before it is built.

### Negative

- A hit still names its document but not its section, and a passage may
  begin mid-section, as ADR-048 found.
- The reranker still splits the corpora: it stays a setting of each
  project, measured on its own questions.

### Follow-up

- Read the second deployment's questions whose answering section misses
  the first five chunks, one by one, and fix each where it lies: often in
  the document itself, such as an overview that names every topic.
- Revisit reranking when AI Search offers a reranker that reads the
  corpora's languages.
