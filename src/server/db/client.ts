import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';
import type { SqlDatabase } from './sqlite';

export type Db = ReturnType<typeof getDb>;

/**
 * Drizzle over the D1-compatible SQLite adapter. The `d1` driver only needs prepare/bind/run/all/raw/batch, which
 * SqlDatabase implements with identical semantics, so every Phase 1 query runs unchanged.
 */
export function getDb(sqlite: SqlDatabase) {
  return drizzle(sqlite as never, { schema });
}

export { schema };
