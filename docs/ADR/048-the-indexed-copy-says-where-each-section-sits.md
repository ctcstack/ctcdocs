# ADR-048: The indexed copy says where each section sits

- Status: Rejected
- Date: 2026-10-11
- Owners: CTCDocs maintainers
- Supersedes: none

## What was proposed, and why it was rejected

The copy of each document in R2 that AI Search indexes would have named its
folders and title above the text, and under each heading the headings the
section sits under (`Leave policy › Requests › Approval`), the part of
Contextual Retrieval's gain that needs no language model; `fetch` would
then have read the build's Markdown instead of R2. One deployment's corpus
of 265 documents was indexed both ways with production's settings and its
34 questions run against each: the lines improved six questions and
worsened seven, five of them in another language than the documents', and
the overall difference (MRR 0.682 against 0.694) was within the noise of
one or two questions. A likely cause is that the reranker reads the first
512 tokens of a chunk and the lines crowd them. Rejected: the copy in R2
stays the document's text alone, read by AI Search and `fetch` alike.
Reconsider only with a measurement that shows a gain, keeping the clean
copy canonical and any indexed copy beside it under a path AI Search alone
reads. ADR-058 measured that layout, a section per object, and rejected it
too.
