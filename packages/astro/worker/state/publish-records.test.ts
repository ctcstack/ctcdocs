import { describe, expect, it } from 'vitest';

import { PUBLISH_RECORD_DAYS, publishRecords } from './publish-records.js';
import { MemoryDatabase } from './test-support.js';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW - days * DAY_MS).toISOString();

const rows = (database: MemoryDatabase) =>
  database.sqlite
    .prepare(
      'SELECT document, edited_at, published_at FROM publish_records ORDER BY published_at, document',
    )
    .all();

const shortId = (n: number) => n.toString(16).padStart(6, '0');

describe('the publish record', () => {
  it('keeps one row per document and commit, written as one transaction', async () => {
    const database = new MemoryDatabase();
    const records = publishRecords(database, () => NOW);
    const edits = [
      { shortId: 'a1b2c3', editedAt: '2026-12-05T09:50:00.000Z' },
      { shortId: 'd4e5f6', editedAt: '2026-12-05T09:40:00.000Z' },
    ];

    await records.write(edits, ago(0));
    // A step replayed after its write keeps the rows as they were.
    await records.write(edits, ago(0));

    expect(rows(database)).toEqual([
      {
        document: 'a1b2c3',
        edited_at: '2026-12-05T09:50:00.000Z',
        published_at: ago(0),
      },
      {
        document: 'd4e5f6',
        edited_at: '2026-12-05T09:40:00.000Z',
        published_at: ago(0),
      },
    ]);
  });

  it('writes a first publish of many documents within D1’s bound values', async () => {
    const database = new MemoryDatabase();
    const bound: number[] = [];
    const counting = {
      prepare: (query: string) => {
        const statement = database.prepare(query);
        return {
          ...statement,
          bind: (...values: (string | number | null)[]) => {
            bound.push(values.length);
            return statement.bind(...values);
          },
        };
      },
      batch: database.batch.bind(database),
    };
    const edits = Array.from({ length: 250 }, (_, n) => ({
      shortId: shortId(n + 1),
      editedAt: ago(1),
    }));

    await publishRecords(counting, () => NOW).write(edits, ago(0));

    expect(rows(database)).toHaveLength(250);
    expect(Math.max(...bound)).toBeLessThanOrEqual(100);
  });

  it(`expires rows past ${String(PUBLISH_RECORD_DAYS)} days with each write`, async () => {
    const database = new MemoryDatabase();
    const records = publishRecords(database, () => NOW);
    await records.write(
      [{ shortId: 'a1b2c3', editedAt: ago(PUBLISH_RECORD_DAYS + 2) }],
      ago(PUBLISH_RECORD_DAYS + 1),
    );
    await records.write(
      [{ shortId: 'a1b2c3', editedAt: ago(PUBLISH_RECORD_DAYS - 2) }],
      ago(PUBLISH_RECORD_DAYS - 1),
    );

    await records.write([{ shortId: 'd4e5f6', editedAt: ago(1) }], ago(0));

    expect(
      rows(database).map(
        (row) => (row as { published_at: string }).published_at,
      ),
    ).toEqual([ago(PUBLISH_RECORD_DAYS - 1), ago(0)]);
  });

  it('refuses a row that is not a short ID and two times', async () => {
    const database = new MemoryDatabase();
    const records = publishRecords(database, () => NOW);

    for (const edit of [
      { shortId: 'A Title', editedAt: ago(1) },
      { shortId: 'a1b2c3', editedAt: '2026-12-05T09:50:00Z' },
    ]) {
      await expect(records.write([edit], ago(0))).rejects.toThrow(/CHECK/u);
    }
    expect(rows(database)).toEqual([]);
  });
});
