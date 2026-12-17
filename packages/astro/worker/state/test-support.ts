/**
 * The Worker's state in memory. The database of operational state: SQLite,
 * with the platform's migrations applied in order, behind the interface the
 * Worker uses, the stand-in for D1 in the unit tests, so the SQL they run is
 * the Worker's. And the state namespace: a map behind the part of KV's
 * interface the Worker uses.
 * Never bundled into the Worker, nor published.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import type {
  StateDatabase,
  StateResult,
  StateStatement,
  StateValue,
} from './database.js';

const MIGRATIONS = new URL('./migrations/', import.meta.url);

/** The migrations' file names, in the order Wrangler applies them. */
export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

class MemoryStatement implements StateStatement {
  constructor(
    private readonly database: DatabaseSync,
    private readonly query: string,
    private readonly values: readonly StateValue[] = [],
  ) {}

  bind(...values: StateValue[]): StateStatement {
    return new MemoryStatement(this.database, this.query, values);
  }

  runNow(): StateResult {
    const { changes } = this.database.prepare(this.query).run(...this.values);
    return { meta: { changes: Number(changes) } };
  }

  async run(): Promise<StateResult> {
    return this.runNow();
  }

  async all(): Promise<{ results: unknown[] }> {
    return {
      results: this.database.prepare(this.query).all(...this.values),
    };
  }
}

export class MemoryDatabase implements StateDatabase {
  readonly sqlite = new DatabaseSync(':memory:');

  constructor() {
    for (const name of migrationFiles()) {
      this.sqlite.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'));
    }
  }

  prepare(query: string): StateStatement {
    return new MemoryStatement(this.sqlite, query);
  }

  /** As D1 does: in order, and all or nothing. */
  async batch(statements: StateStatement[]): Promise<StateResult[]> {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map((statement) =>
        (statement as MemoryStatement).runNow(),
      );
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
}

/** Every row of a table, in the order it was written. */
export function rowsOf(
  database: MemoryDatabase,
  table: 'mcp_calls' | 'site_searches' | 'reports',
): Record<string, unknown>[] {
  const order = table === 'reports' ? 'week' : 'id';
  return database.sqlite
    .prepare(`SELECT * FROM ${table} ORDER BY ${order}`)
    .all() as Record<string, unknown>[];
}

/** The state namespace in memory, its values open to the test. */
export interface MemoryKv {
  readonly values: Map<string, string>;
  get(key: string, type: 'json'): Promise<unknown>;
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{
    keys: { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

/** A KV namespace in memory that lists `pageSize` keys at a time. */
export function memoryKv(pageSize = Number.POSITIVE_INFINITY): MemoryKv {
  const values = new Map<string, string>();
  const get = async (key: string, type?: 'json') => {
    const value = values.get(key);
    if (value === undefined) {
      return null;
    }
    return type === 'json' ? (JSON.parse(value) as unknown) : value;
  };
  return {
    values,
    get: get as MemoryKv['get'],
    put: async (key, value) => {
      values.set(key, value);
    },
    delete: async (key) => {
      values.delete(key);
    },
    list: async ({ prefix, cursor }) => {
      const names = [...values.keys()]
        .filter((name) => name.startsWith(prefix))
        .sort();
      const start = cursor === undefined ? 0 : Number(cursor);
      const next = start + pageSize;
      const keys = names.slice(start, next).map((name) => ({ name }));
      return next < names.length
        ? { keys, list_complete: false, cursor: String(next) }
        : { keys, list_complete: true };
    },
  };
}
