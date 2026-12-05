/**
 * The publish record (ADR-053, step 7 of a publish): one row per document a
 * committed publish edited, written by the publisher's Workflow after the
 * commit, never in a request's path. A row holds a short ID and two times:
 * no title, path or reader. Rows are kept 90 days; each write deletes the
 * older ones, so the record keeps itself without a schedule.
 */
import type { StateDatabase } from './database.js';

/** How long a publish record is kept. */
export const PUBLISH_RECORD_DAYS = 90;

/** D1 binds at most 100 values to a statement; a row binds three. */
const ROWS_PER_STATEMENT = 33;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A document a publish changed, as the publisher reports it. */
export interface PublishRecordEdit {
  readonly shortId: string;
  readonly editedAt: string;
}

/**
 * Writes a publish's edits and expires the old rows, as one transaction.
 * A row already there, from a step replayed after its write, is kept as it
 * was; only that conflict is passed over, as `OR IGNORE` would also pass
 * over a row the checks refuse. It throws on a failure, which the publish
 * logs and drops.
 */
export function publishRecords(
  database: StateDatabase,
  now: () => number,
): {
  write(
    edits: readonly PublishRecordEdit[],
    publishedAt: string,
  ): Promise<void>;
} {
  return {
    async write(edits, publishedAt) {
      const statements = [];
      for (let start = 0; start < edits.length; start += ROWS_PER_STATEMENT) {
        const rows = edits.slice(start, start + ROWS_PER_STATEMENT);
        statements.push(
          database
            .prepare(
              `INSERT INTO publish_records (document, edited_at, published_at) VALUES ${rows.map(() => '(?, ?, ?)').join(', ')} ON CONFLICT (document, published_at) DO NOTHING`,
            )
            .bind(
              ...rows.flatMap((edit) => [
                edit.shortId,
                edit.editedAt,
                publishedAt,
              ]),
            ),
        );
      }
      const before = new Date(
        now() - PUBLISH_RECORD_DAYS * DAY_MS,
      ).toISOString();
      statements.push(
        database
          .prepare('DELETE FROM publish_records WHERE published_at < ?')
          .bind(before),
      );
      await database.batch(statements);
    },
  };
}
