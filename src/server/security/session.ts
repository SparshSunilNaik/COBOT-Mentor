import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Db } from '../db/client';
import type { SqlDatabase } from '../db/sqlite';
import { sessions, users } from '../db/schema';
import { isProduction, type AppEnv, type Env, type SessionUser } from '../env';
import { randomToken, sha256Hex } from '../lib/crypto';

export const IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000;
export const ABSOLUTE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
/** Only refresh last_seen/expiry when this much time has passed, to limit database writes. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export function sessionCookieName(env: Env) {
  // __Host- requires Secure, Path=/ and no Domain: binds the cookie to this exact origin in production.
  return isProduction(env) ? '__Host-cobot_sid' : 'cobot_sid';
}

export async function createSession(
  db: Db,
  c: Context<AppEnv>,
  userId: string,
): Promise<{ token: string; csrfToken: string; sessionId: string; expiresAt: number }> {
  const token = randomToken(32);
  const sessionId = await sha256Hex(token);
  const csrfToken = randomToken(24);
  const now = Date.now();
  const expiresAt = now + IDLE_TIMEOUT_MS;
  await db.insert(sessions).values({
    id: sessionId,
    userId,
    csrfToken,
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_MS,
    ipHash: c.get('ipHash'),
    userAgent: (c.req.header('user-agent') ?? '').slice(0, 200),
  });
  return { token, csrfToken, sessionId, expiresAt };
}

export function writeSessionCookie(c: Context<AppEnv>, token: string) {
  setCookie(c, sessionCookieName(c.env), token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
    path: '/',
    maxAge: Math.floor(ABSOLUTE_TIMEOUT_MS / 1000),
  });
}

export function clearSessionCookie(c: Context<AppEnv>) {
  deleteCookie(c, sessionCookieName(c.env), { path: '/', secure: true });
}

export interface LoadedSession {
  sessionId: string;
  csrfToken: string;
  user: SessionUser;
}

export async function loadSession(db: Db, c: Context<AppEnv>): Promise<LoadedSession | null> {
  const token = getCookie(c, sessionCookieName(c.env));
  if (!token || token.length > 128) return null;
  const sessionId = await sha256Hex(token);
  const now = Date.now();

  const row = await db
    .select({
      sessionId: sessions.id,
      csrfToken: sessions.csrfToken,
      lastSeenAt: sessions.lastSeenAt,
      absoluteExpiresAt: sessions.absoluteExpiresAt,
      userId: users.id,
      departmentId: users.departmentId,
      email: users.email,
      name: users.name,
      role: users.role,
      title: users.title,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.id, sessionId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.absoluteExpiresAt, now),
        eq(users.status, 'active'),
      ),
    )
    .get();

  if (!row) return null;

  if (now - row.lastSeenAt > TOUCH_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: Math.min(now + IDLE_TIMEOUT_MS, row.absoluteExpiresAt) })
      .where(eq(sessions.id, sessionId));
  }

  return {
    sessionId: row.sessionId,
    csrfToken: row.csrfToken,
    user: {
      id: row.userId,
      departmentId: row.departmentId,
      email: row.email,
      name: row.name,
      role: row.role,
      title: row.title,
    },
  };
}

export async function revokeSession(db: Db, sessionId: string) {
  await db.update(sessions).set({ revokedAt: Date.now() }).where(eq(sessions.id, sessionId));
}

export async function revokeAllSessionsForUser(db: Db, userId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: Date.now() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** Bounded opportunistic cleanup of expired sessions. */
export async function pruneExpiredSessions(d1: SqlDatabase) {
  await d1
    .prepare('DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE absolute_expires_at < ?1 LIMIT 50)')
    .bind(Date.now())
    .run();
}

