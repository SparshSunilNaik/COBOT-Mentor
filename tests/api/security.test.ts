import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createHarness, loggedIn, problemInput, seedWorld, type Harness } from './harness';

let h: Harness;
let w: Awaited<ReturnType<typeof seedWorld>>;

beforeAll(async () => {
  h = await createHarness();
  w = await seedWorld(h.db);
});
afterAll(() => h.dispose());

describe('CSRF protection', () => {
  it('rejects a mutation without the CSRF token', async () => {
    const c = await loggedIn(h, w.f1.email);
    const res = await c.post('/faculty/problems', problemInput(), { csrf: null });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('csrf_failed');
  });

  it('rejects a mutation with a wrong CSRF token', async () => {
    const c = await loggedIn(h, w.f1.email);
    expect((await c.post('/faculty/problems', problemInput(), { csrf: 'forged-token-value' })).status).toBe(403);
  });

  it('rejects a cross-origin mutation even with a valid token', async () => {
    const c = await loggedIn(h, w.f1.email);
    expect((await c.post('/faculty/problems', problemInput(), { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('rejects a cross-origin login attempt and requests with no origin', async () => {
    expect((await new Client(h).post('/auth/login', { email: w.f1.email, password: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await new Client(h).post('/auth/login', { email: w.f1.email, password: 'x' }, { origin: null })).status).toBe(403);
  });

  it('accepts a same-origin mutation with the session token', async () => {
    const c = await loggedIn(h, w.f1.email);
    expect((await c.post('/faculty/problems', problemInput())).status).toBe(201);
  });
});

describe('role-based access control', () => {
  const cases: [string, string, number][] = [
    ['s1', '/hod/overview', 403],
    ['s1', '/faculty/overview', 403],
    ['f1', '/hod/overview', 403],
    ['f1', '/student/workspace', 403],
    ['hod', '/faculty/overview', 403],
    ['hod', '/student/workspace', 403],
    ['hod', '/hod/overview', 200],
    ['f1', '/faculty/overview', 200],
    ['s1', '/student/workspace', 200],
  ];
  it.each(cases)('%s → GET %s = %i', async (who, path, status) => {
    const c = await loggedIn(h, (w as any)[who].email);
    expect((await c.get(path)).status).toBe(status);
  });

  it('requires authentication for every role area', async () => {
    for (const p of ['/hod/overview', '/faculty/overview', '/student/workspace']) {
      expect((await new Client(h).get(p)).status).toBe(401);
    }
  });
});

describe('security headers and limits', () => {
  it('sets security headers on API responses', async () => {
    const res = await new Client(h).get('/meta/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('rejects oversized request bodies', async () => {
    const c = await loggedIn(h, w.f1.email);
    const res = await c.post('/faculty/problems', problemInput({ description: 'x'.repeat(70_000) }));
    expect(res.status).toBe(400);
  });

  it('static assets carry a strict CSP', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    expect(headers).toContain("script-src 'self'");
    expect(headers).toContain("frame-ancestors 'none'");
  });
});

describe('production configuration', () => {
  it('refuses to serve without a strong SESSION_SECRET in production', async () => {
    const prod = await createHarness({ APP_ENV: 'production', SESSION_SECRET: '' });
    try {
      const res = await new Client(prod).get('/meta/health');
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('server_misconfigured');
      expect(JSON.stringify(res.body)).not.toContain('debug');
    } finally {
      await prod.dispose();
    }
  });

  it('hides demo accounts and uses a __Host- cookie outside development', async () => {
    const prod = await createHarness({ APP_ENV: 'production', SESSION_SECRET: 'p'.repeat(40) });
    try {
      const world = await seedWorld(prod.db);
      expect((await new Client(prod).get('/meta/demo-accounts')).status).toBe(404);
      const login = await new Client(prod).login(world.f1.email);
      expect(login.headers.get('set-cookie')).toMatch(/^__Host-cobot_sid=/);
      expect(login.headers.get('strict-transport-security')).toBeTruthy();
    } finally {
      await prod.dispose();
    }
  });

  it('keeps secrets out of version-controlled config', () => {
    const config = readFileSync('wrangler.jsonc', 'utf8');
    expect(config).not.toMatch(/GROQ_API_KEY|GEMINI_API_KEY|SESSION_SECRET/);
    expect(config).toMatch(/"production"[\s\S]*"APP_ENV": "production"/);
    const ignore = readFileSync('.gitignore', 'utf8');
    expect(ignore).toMatch(/^\.dev\.vars$/m);
  });

  it('never seeds demo accounts into remote databases', () => {
    const seed = readFileSync('scripts/seed-local.mjs', 'utf8');
    expect(seed).toContain("includes('remote')");
    expect(seed).toContain('--local');
  });
});
