# ADR-058: AI Search indexes each section as an object of its own

- Status: Rejected on 2026-12-10, after measurement
- Date: 2026-12-09
- Owners: CTCDocs maintainers
- Supersedes: none. Had it been accepted: ADR-053 in part (the bucket's
  layout, the prefix the index reads and its metadata fields) and ADR-042
  in part (the chunk size and what a passage says of where it comes from)

## Question

AI Search cuts each `md/<short ID>.md` object (ADR-053) into chunks of the
instance's size, packing paragraphs regardless of sections. A chunk mixes
sections, and a hit cannot say which section it came from. Would the index
rank better, and name the section, if the publisher wrote one `idx/`
object per second-level section and the instance read those at 512 tokens?

## Decision

**Rejected.** The publisher keeps one `md/<short ID>.md` object per
document, and the index reads it at the chunk size the project sets.

A rule fixed before the numbers required a variant to rank no worse on
each corpus (answers first, top 3, MRR, recall at 10, answers shown, no
more questions ranked lower than higher) and to raise the count of
answering sections among the first five chunks. On the second corpus
measured, every variant (512-token chunks over `md/`, and `idx/` sections
with and without a title line, each with reranking on and off) ranked
fewer answers first and lowered more questions than it raised. A
document's overview section, indexed alone, matched questions about every
topic it names and outranked the answering section. Since a variant that
fails one corpus is not adopted for both, the first corpus was not
measured further.

Measured along the way: request settings alone (keyword or vector search
only, fusion by `max`) change one to three questions either way, and the
reranker helps one corpus, across languages, while costing the other, so
it stays a per-project setting. `ctcdocs-eval-search` gained what the
measurement needed and now measures a store project.

The runs and their numbers are kept in each deployment project's
`evaluation/results/2026-12-09-adr058-*`. The test instances and buckets
were deleted on 2026-12-10.

## Follow-up

- Read the questions whose answering section misses the first five chunks
  one by one, and fix each where it lies, often in the document itself.
- Revisit reranking when AI Search offers a reranker that reads the
  corpora's languages.
