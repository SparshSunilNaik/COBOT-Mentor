import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

/**
 * A small D1-compatible facade over Node's built-in SQLite (`node:sqlite`).
 *
 * Phase 1 was written against Cloudflare D1. This adapter implements exactly the subset that the application and the
 * Drizzle `d1` driver use — prepare / bind / first / all / raw / run / batch — with the same semantics:
 *   - `batch()` runs every statement in ONE transaction and rolls back on any failure (D1 batch semantics);
 *   - `raw()` returns rows as arrays, preserving duplicate column names from joins;
 *   - foreign keys are enforced (D1 enforces them; SQLite needs a pragma per connection).
 * node:sqlite is synchronous, so each call completes atomically with respect to the event loop.
 */

export type Param = SQLInputValue | boolean | undefined;

export interface SqlRunMeta {
  changes: number;
  last_row_id: number;
  duration: number;
}

export interface SqlResult<T = Record<string, unknown>> {
  results: T[];
  success: true;
  meta: SqlRunMeta;
}

function normalise(params: Param[]): SQLInputValue[] {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
}

export class SqlStatement {
  constructor(
    private readonly db: SqlDatabase,
    readonly sql: string,
    readonly params: SQLInputValue[] = [],
  ) {}

  bind(...params: Param[]): SqlStatement {
    return new SqlStatement(this.db, this.sql, normalise(params));
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.db.statement(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (column ? (row[column] as T) : (row as T)) ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<SqlResult<T>> {
    return this.allSync<T>();
  }

  allSync<T>(): SqlResult<T> {
    const started = performance.now();
    const stmt = this.db.statement(this.sql);
    // Statements with RETURNING or plain selects return rows; writes return none.
    const rows = stmt.columns().length > 0 ? (stmt.all(...this.params) as T[]) : (stmt.run(...this.params), []);
    return { results: rows, success: true, meta: { changes: 0, last_row_id: 0, duration: performance.now() - started } };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const stmt = this.db.statement(this.sql);
    stmt.setReturnArrays(true);
    try {
      return stmt.all(...this.params) as T[];
    } finally {
      stmt.setReturnArrays(false);
    }
  }

  async run(): Promise<SqlResult<never>> {
    return this.runSync();
  }

  runSync(): SqlResult<never> {
    const started = performance.now();
    const res = this.db.statement(this.sql).run(...this.params);
    return {
      results: [],
      success: true,
      meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid), duration: performance.now() - started },
    };
  }
}

export class SqlDatabase {
  readonly handle: DatabaseSync;
  private readonly cache = new Map<string, StatementSync>();

  constructor(readonly filename: string) {
    if (filename !== ':memory:') mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    this.handle = new DatabaseSync(filename);
    this.handle.exec('PRAGMA foreign_keys = ON');
    this.handle.exec('PRAGMA busy_timeout = 5000');
    if (filename !== ':memory:') {
      this.handle.exec('PRAGMA journal_mode = WAL');
      this.handle.exec('PRAGMA synchronous = NORMAL');
    }
  }

  /** Cached prepared statement (bounded cache). */
  statement(sql: string): StatementSync {
    let stmt = this.cache.get(sql);
    if (!stmt) {
      stmt = this.handle.prepare(sql);
      if (this.cache.size >= 300) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(sql, stmt);
    }
    return stmt;
  }

  prepare(sql: string): SqlStatement {
    return new SqlStatement(this, sql);
  }

  /** Executes all statements atomically, like D1's batch(). */
  async batch<T = Record<string, unknown>>(statements: SqlStatement[]): Promise<SqlResult<T>[]> {
    this.handle.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => {
        const stmt = this.statement(s.sql);
        if (stmt.columns().length > 0) return s.allSync<T>();
        return s.runSync() as unknown as SqlResult<T>;
      });
      this.handle.exec('COMMIT');
      return results;
    } catch (err) {
      this.handle.exec('ROLLBACK');
      throw err;
    }
  }

  async exec(sql: string): Promise<void> {
    this.handle.exec(sql);
  }

  close() {
    this.cache.clear();
    if (this.handle.isOpen) {
      try {
        this.handle.exec('PRAGMA optimize');
      } catch {
        /* ignore */
      }
      this.handle.close();
    }
  }
}
