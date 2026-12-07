import type { SqlDatabase } from '../db/sqlite';
import { ApiError } from '../lib/http';

export interface RateLimitRule {
  /** Logical bucket name, e.g. "login-ip". */
  name: string;
  limit: number;
  windowMs: number;
}

export const RULES = {
  loginIp: { name: 'login-ip', limit: 20, windowMs: 10 * 60 * 1000 },
  loginEmail: { name: 'login-email', limit: 8, windowMs: 15 * 60 * 1000 },
  mutation: { name: 'mutation', limit: 120, windowMs: 60 * 1000 },
} satisfies Record<string, RateLimitRule>;

/**
 * Fixed-window counter in SQLite: one upsert per hit, atomic in SQLite.
 * Returns the remaining allowance; throws ApiError('rate_limited') when exceeded.
 */
export async function hitRateLimit(d1: SqlDatabase, rule: RateLimitRule, subject: string): Promise<number> {
  const now = Date.now();
  const windowStart = now - (now % rule.windowMs);
  const key = `${rule.name}:${subject}`;
  const row = await d1
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(key, windowStart)
    .first<{ count: number }>();
  const count = row?.count ?? 1;
  if (count > rule.limit) {
    const retryAfter = Math.ceil((windowStart + rule.windowMs - now) / 1000);
    throw new ApiError('rate_limited', 'Too many attempts. Wait a few minutes and try again.', { retryAfter });
  }
  return rule.limit - count;
}

/** Bounded cleanup of stale windows (older than a day). */
export async function pruneRateLimits(d1: SqlDatabase) {
  await d1
    .prepare(
      'DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE window_start < ?1 LIMIT 100)',
    )
    .bind(Date.now() - 24 * 60 * 60 * 1000)
    .run();
}
