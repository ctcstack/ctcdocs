-- The publish record (ADR-053, step 7 of a publish): one row per document a
-- publish changed, written by the publisher after the run committed. It
-- holds a short ID and two times, never a title, a path or a reader, and is
-- kept 90 days. Times are as in 0001: ISO 8601 in UTC, as
-- `Date.prototype.toISOString` writes them.
CREATE TABLE publish_records (
  -- A short ID: 6 to 64 lowercase hexadecimal digits.
  document TEXT NOT NULL CHECK (
    length(document) BETWEEN 6 AND 64 AND document NOT GLOB '*[^0-9a-f]*'
  ),
  -- When the document was last edited in Drive, as Drive reported it.
  edited_at TEXT NOT NULL
    CHECK (edited_at IS strftime('%Y-%m-%dT%H:%M:%fZ', edited_at)),
  -- When the publish that carried the edit committed.
  published_at TEXT NOT NULL
    CHECK (published_at IS strftime('%Y-%m-%dT%H:%M:%fZ', published_at)),
  -- A step replayed after its write keeps one row.
  PRIMARY KEY (document, published_at)
) STRICT;

CREATE INDEX publish_records_published_at ON publish_records (published_at);
