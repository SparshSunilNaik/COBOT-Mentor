import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { getDb } from '../db/client';
import { users } from '../db/schema';
import type { AppEnv } from '../env';
import { ApiError, parseJson, runInBackground } from '../lib/http';
import { auditInsert } from '../security/audit';
import { burnPasswordCheck, hashPassword, needsRehash, verifyPassword } from '../security/password';
import { hitRateLimit, RULES } from '../security/rateLimit';
import {
  clearSessionCookie,
  createSession,
  pruneExpiredSessions,
  revokeAllSessionsForUser,
  revokeSession,
  writeSessionCookie,
} from '../security/session';
import { loginSchema } from '../../shared/schemas';
import { sha256Hex } from '../lib/crypto';

export const authRoutes = new Hono<AppEnv>();

const INVALID = 'Email or password is incorrect';

authRoutes.post('/login', async (c) => {
  const db = getDb(c.env.DB);
  const input = await parseJson(c, loginSchema);

  await hitRateLimit(c.env.DB, RULES.loginIp, c.get('ipHash'));
  await hitRateLimit(c.env.DB, RULES.loginEmail, (await sha256Hex(input.email)).slice(0, 32));

  const user = await db.select().from(users).where(eq(users.email, input.email)).get();
  if (!user || user.status !== 'active') {
    await burnPasswordCheck(input.password);
    await auditInsert(db, c, {
      action: 'auth.login_failed',
      actorId: user?.id ?? null,
      actorRole: user?.role ?? null,
      metadata: { reason: user ? 'disabled' : 'unknown_account' },
    });
    throw new ApiError('unauthenticated', INVALID);
  }

  if (!(await verifyPassword(input.password, user.passwordHash))) {
    await auditInsert(db, c, {
      action: 'auth.login_failed',
      actorId: user.id,
      actorRole: user.role,
      metadata: { reason: 'bad_password' },
    });
    throw new ApiError('unauthenticated', INVALID);
  }

  const session = await createSession(db, c, user.id);
  const now = Date.now();
  const updates: { lastLoginAt: number; updatedAt: number; passwordHash?: string } = {
    lastLoginAt: now,
    updatedAt: now,
  };
  if (needsRehash(user.passwordHash)) updates.passwordHash = await hashPassword(input.password);

  await db.batch([
    db.update(users).set(updates).where(eq(users.id, user.id)),
    auditInsert(db, c, { action: 'auth.login', actorId: user.id, actorRole: user.role }),
  ]);

  runInBackground(c, pruneExpiredSessions(c.env.DB));

  writeSessionCookie(c, session.token);
  return c.json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role, title: user.title },
    csrfToken: session.csrfToken,
  });
});

authRoutes.get('/session', (c) => {
  const user = c.get('user');
  if (!user) throw new ApiError('unauthenticated', 'Not signed in');
  return c.json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role, title: user.title },
    csrfToken: c.get('csrfToken'),
  });
});

authRoutes.post('/logout', async (c) => {
  const db = getDb(c.env.DB);
  const sessionId = c.get('sessionId');
  if (sessionId) {
    await revokeSession(db, sessionId);
    await auditInsert(db, c, { action: 'auth.logout' });
  }
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post('/logout-all', async (c) => {
  const user = c.get('user');
  if (!user) throw new ApiError('unauthenticated', 'Sign in to continue');
  const db = getDb(c.env.DB);
  await revokeAllSessionsForUser(db, user.id);
  await auditInsert(db, c, { action: 'auth.logout', metadata: { scope: 'all' } });
  clearSessionCookie(c);
  return c.json({ ok: true });
});
