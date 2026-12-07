import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STATIC_SECURITY_HEADERS } from '../../src/server/site';
import { productionDatabaseProblems, productionProblems } from '../../src/server/config';
import { seedDemo } from '../../src/server/db/seed';
import { Client, createHarness, loggedIn, ORIGIN, problemInput, seedWorld, type Harness } from './harness';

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
    const csp = STATIC_SECURITY_HEADERS['Content-Security-Policy']!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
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
    const prod = await createHarness({ APP_ENV: 'production', SESSION_SECRET: 'p'.repeat(40), PUBLIC_ORIGIN: ORIGIN });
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

  it('refuses to start in production with weak or unsafe configuration', () => {
    expect(productionProblems({ APP_ENV: 'production' }).length).toBeGreaterThan(0);
    expect(productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'short', PUBLIC_ORIGIN: 'https://mentor.example.edu' }).join()).toMatch(/SESSION_SECRET/);
    expect(productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA', PUBLIC_ORIGIN: 'http://mentor.example.edu' }).join()).toMatch(/https/);
    expect(
      productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA', PUBLIC_ORIGIN: 'https://mentor.example.edu', ALLOWED_DEV_ORIGINS: 'http://x' }).join(),
    ).toMatch(/ALLOWED_DEV_ORIGINS/);
    expect(productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA', PUBLIC_ORIGIN: 'https://mentor.example.edu' })).toEqual([]);
    expect(productionProblems({ APP_ENV: 'development' })).toEqual([]);
    // Placeholder secrets, demo passwords, public binds, spoofable proxy trust and non-local Ollama are refused.
    const prod = (extra: Record<string, string>) => productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA', PUBLIC_ORIGIN: 'https://mentor.example.edu', ...extra }).join();
    expect(productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'https://m.example.edu' }).join()).toMatch(/placeholder/);
    expect(productionProblems({ APP_ENV: 'production', SESSION_SECRET: 'change-me-change-me-change-me-1234567', PUBLIC_ORIGIN: 'https://m.example.edu' }).join()).toMatch(/placeholder/);
    expect(prod({ DEMO_PASSWORD: 'x' })).toMatch(/DEMO_PASSWORD/);
    expect(prod({ HOST: '0.0.0.0' })).toMatch(/HOST must be a loopback/);
    expect(prod({ HOST: '10.0.0.5', ALLOW_NON_LOOPBACK_BIND: 'true', TRUST_PROXY: 'true' })).toMatch(/TRUST_PROXY/);
    expect(prod({ OLLAMA_ALLOW_NONLOCAL: 'true' })).toMatch(/OLLAMA_ALLOW_NONLOCAL/);
    expect(prod({ PUBLIC_ORIGIN: 'https://m.example.edu/path' })).toMatch(/PUBLIC_ORIGIN/);
  });

  it('refuses to run production against a database containing demo accounts', async () => {
    expect(productionDatabaseProblems(h.db, { APP_ENV: 'production' })).toEqual([]);
    const demo = new (await import('../../src/server/db/sqlite')).SqlDatabase(':memory:');
    (await import('../../src/server/db/migrate')).migrate(demo);
    await seedDemo(demo, { appEnv: 'development' });
    expect(productionDatabaseProblems(demo, { APP_ENV: 'production' }).join()).toMatch(/demo accounts/);
    expect(productionDatabaseProblems(demo, { APP_ENV: 'development' })).toEqual([]);
    demo.close();
  });

  it('keeps secrets, local data and addresses out of version-controlled config', () => {
    const example = readFileSync('.env.example', 'utf8');
    expect(example).not.toMatch(/GROQ|GEMINI|CLOUDFLARE|WORKERS_AI/i);
    expect(example).toMatch(/^SESSION_SECRET=$/m);
    expect(example).toMatch(/^OLLAMA_BASE_URL=http:\/\/127\.0\.0\.1:11434$/m);
    const ignore = readFileSync('.gitignore', 'utf8');
    expect(ignore).toMatch(/^\.env$/m);
    expect(ignore).toMatch(/^data\/$/m);
  });

  it('never seeds demo accounts into a production database', async () => {
    const prod = await createHarness({ APP_ENV: 'production' });
    try {
      await expect(seedDemo(prod.db, { appEnv: 'production' })).rejects.toThrow(/production/);
      const n = prod.db.handle.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
      expect(n.n).toBe(0);
    } finally {
      await prod.dispose();
    }
  });
});
