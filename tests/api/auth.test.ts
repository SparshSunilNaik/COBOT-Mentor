import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createHarness, loggedIn, seedWorld, type Harness } from './harness';

let h: Harness;
let w: Awaited<ReturnType<typeof seedWorld>>;

beforeAll(async () => {
  h = await createHarness();
  w = await seedWorld(h.db);
});
afterAll(() => h.dispose());

describe('authentication', () => {
  it('logs in and sets a hardened session cookie', async () => {
    const c = new Client(h);
    const res = await c.post('/auth/login', { email: w.f1.email, password: 'test-password-1234' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('faculty');
    expect(res.body.csrfToken).toMatch(/^[\w-]{20,}$/);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });

  it('stores only a hash of the session token', async () => {
    const c = await loggedIn(h, w.s1.email);
    const token = c.cookie!.split('=')[1]!;
    const row = await h.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE id = ?1').bind(token).first<{ n: number }>();
    expect(row!.n).toBe(0);
  });

  it('returns the same generic error for a wrong password and an unknown account', async () => {
    const bad = await new Client(h).post('/auth/login', { email: w.f2.email, password: 'wrong-password-xx' });
    const unknown = await new Client(h).post('/auth/login', { email: 'nobody@test.local', password: 'wrong-password-xx' });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error.message).toBe(unknown.body.error.message);
  });

  it('rejects malformed login input', async () => {
    const res = await new Client(h).post('/auth/login', { email: 'not-an-email', password: '' });
    expect(res.status).toBe(400);
  });

  it('reports the current session and rejects anonymous access', async () => {
    const c = await loggedIn(h, w.hod.email);
    expect((await c.get('/auth/session')).body.user.role).toBe('hod');
    expect((await new Client(h).get('/auth/session')).status).toBe(401);
  });

  it('revokes the session on logout', async () => {
    const c = await loggedIn(h, w.s2.email);
    const cookie = c.cookie;
    expect((await c.post('/auth/logout')).status).toBe(200);
    const replay = new Client(h);
    replay.cookie = cookie;
    expect((await replay.get('/auth/session')).status).toBe(401);
  });

  it('expires idle sessions', async () => {
    const c = await loggedIn(h, w.s3.email);
    await h.db.prepare('UPDATE sessions SET expires_at = ?1 WHERE user_id = ?2').bind(Date.now() - 1000, w.s3.id).run();
    expect((await c.get('/auth/session')).status).toBe(401);
  });

  it('ends sessions of disabled accounts immediately', async () => {
    const c = await loggedIn(h, w.sFree.email);
    await h.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?1").bind(w.sFree.id).run();
    expect((await c.get('/auth/session')).status).toBe(401);
    expect((await new Client(h).login(w.sFree.email)).status).toBe(401);
    await h.db.prepare("UPDATE users SET status = 'active' WHERE id = ?1").bind(w.sFree.id).run();
  });

  it('records successful and failed logins in the audit log', async () => {
    const rows = await h.db
      .prepare("SELECT action FROM audit_logs WHERE action IN ('auth.login','auth.login_failed')")
      .all<{ action: string }>();
    const actions = rows.results.map((r) => r.action);
    expect(actions).toContain('auth.login');
    expect(actions).toContain('auth.login_failed');
  });

  it('rate limits repeated failures against one account', async () => {
    const target = w.hodB.email;
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await new Client(h).post('/auth/login', { email: target, password: 'wrong-password-xx' })).status);
    expect(statuses.slice(0, 8).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(8)).toEqual([429, 429]);
    const res = await new Client(h).post('/auth/login', { email: target, password: 'test-password-1234' });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });
});
