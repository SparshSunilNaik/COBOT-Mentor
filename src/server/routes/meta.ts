import { Hono } from 'hono';
import { appliedMigrations, readMigrations } from '../db/migrate';
import type { AppEnv } from '../env';

export const metaRoutes = new Hono<AppEnv>();

metaRoutes.get('/health', async (c) => {
  const db = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
  // The app is healthy without the model server; mentor availability is reported separately (cached, no details).
  const mentor = (await c.env.AI.status()).state === 'ready' ? 'ready' : 'unavailable';
  return c.json({ status: 'ok', env: c.env.APP_ENV, database: db?.ok === 1 ? 'ok' : 'unavailable', mentor });
});

/**
 * Readiness for load balancers, systemd scripts and the updater: 200 only when the database answers and every migration
 * is applied. The model server is not required (students see a clear "mentor unavailable" state instead).
 */
metaRoutes.get('/ready', (c) => {
  try {
    c.env.DB.handle.prepare('SELECT 1').get();
    const applied = appliedMigrations(c.env.DB);
    const pending = readMigrations().filter((m) => !applied.has(m.name)).length;
    return c.json({ ready: pending === 0, database: 'ok', pendingMigrations: pending }, pending === 0 ? 200 : 503);
  } catch {
    return c.json({ ready: false, database: 'unavailable' }, 503);
  }
});

/**
 * Development-only list of seeded demo accounts (emails only, never passwords) to make local role testing easy.
 * Returns 404 outside development.
 */
metaRoutes.get('/demo-accounts', async (c) => {
  if (c.env.APP_ENV !== 'development') return c.json({ error: { code: 'not_found', message: 'Endpoint not found' } }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT email, name, role FROM users WHERE email LIKE '%@demo.cobot.local' AND status = 'active'
     ORDER BY CASE role WHEN 'hod' THEN 0 WHEN 'faculty' THEN 1 ELSE 2 END, name LIMIT 12`,
  ).all<{ email: string; name: string; role: string }>();
  return c.json({ items: results });
});
