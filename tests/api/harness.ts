import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { createApp } from '../../src/server/app';
import type { Env } from '../../src/server/env';
import { hashPassword } from '../../src/server/security/password';

/**
 * Test harness: a real local D1 database (workerd, via Wrangler's platform proxy) in a throwaway directory,
 * with all migrations applied, and a fetch helper that keeps a cookie jar per simulated browser.
 */

export const ORIGIN = 'http://localhost';
export const PASSWORD = 'test-password-1234';

export interface Harness {
  env: Env;
  db: D1Database;
  app: ReturnType<typeof createApp>;
  ctx: ExecutionContext;
  dispose: () => Promise<void>;
}

export async function createHarness(overrides: Partial<Env> = {}): Promise<Harness> {
  const dir = mkdtempSync(path.join(tmpdir(), 'cobot-test-'));
  const proxy = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc', persist: { path: dir }, envFiles: [] });
  const db = proxy.env.DB;
  await applyMigrations(db);
  const env = { ...proxy.env, APP_ENV: 'test', SESSION_SECRET: 'test-session-secret-0123456789abcdef', ...overrides } as Env;
  return {
    env,
    db,
    app: createApp(),
    ctx: proxy.ctx as unknown as ExecutionContext,
    dispose: async () => {
      await proxy.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function applyMigrations(db: D1Database) {
  const files = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = readFileSync(path.join('migrations', file), 'utf8');
    for (const stmt of sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
      await db.prepare(stmt).run();
    }
  }
}

/* ------------------------------- Fixtures ------------------------------- */

let hashCache: string | null = null;
async function passwordHash() {
  hashCache ??= await hashPassword(PASSWORD);
  return hashCache;
}

export async function insertDepartment(db: D1Database, code: string) {
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO departments (id, code, name, created_at) VALUES (?1, ?2, ?3, ?4)').bind(id, code, `Dept ${code}`, Date.now()).run();
  return id;
}

export async function insertUser(db: D1Database, departmentId: string, role: 'hod' | 'faculty' | 'student', key: string) {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO users (id, department_id, email, name, role, password_hash, status, roll_number, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7, ?8, ?8)`,
    )
    .bind(id, departmentId, `${key}@test.local`, `User ${key}`, role, await passwordHash(), role === 'student' ? `R-${key}` : null, now)
    .run();
  return { id, email: `${key}@test.local` };
}

export async function linkMentor(db: D1Database, departmentId: string, facultyId: string, studentId: string, hodId: string) {
  await db
    .prepare(
      `INSERT INTO faculty_student_assignments (id, department_id, faculty_id, student_id, status, assigned_by, created_at)
       VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6)`,
    )
    .bind(crypto.randomUUID(), departmentId, facultyId, studentId, hodId, Date.now())
    .run();
}

/** Standard world: dept A with HOD, faculty F1 (students S1, S2), faculty F2 (student S3); dept B with its own HOD and student. */
export async function seedWorld(db: D1Database) {
  const deptA = await insertDepartment(db, 'A');
  const deptB = await insertDepartment(db, 'B');
  const hod = await insertUser(db, deptA, 'hod', 'hod');
  const f1 = await insertUser(db, deptA, 'faculty', 'f1');
  const f2 = await insertUser(db, deptA, 'faculty', 'f2');
  const s1 = await insertUser(db, deptA, 'student', 's1');
  const s2 = await insertUser(db, deptA, 'student', 's2');
  const s3 = await insertUser(db, deptA, 'student', 's3');
  const sFree = await insertUser(db, deptA, 'student', 'sfree');
  const hodB = await insertUser(db, deptB, 'hod', 'hodb');
  const sB = await insertUser(db, deptB, 'student', 'sb');
  await linkMentor(db, deptA, f1.id, s1.id, hod.id);
  await linkMentor(db, deptA, f1.id, s2.id, hod.id);
  await linkMentor(db, deptA, f2.id, s3.id, hod.id);
  return { deptA, deptB, hod, f1, f2, s1, s2, s3, sFree, hodB, sB };
}

/* ------------------------------- Client -------------------------------- */

export interface ApiResult<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** A simulated browser: keeps the session cookie and CSRF token, sends Origin like a real browser. */
export class Client {
  cookie: string | null = null;
  csrf: string | null = null;
  constructor(private h: Harness) {}

  async request<T = any>(
    method: string,
    pathName: string,
    body?: unknown,
    opts: { origin?: string | null; csrf?: string | null } = {},
  ): Promise<ApiResult<T>> {
    const headers = new Headers({ Accept: 'application/json' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (this.cookie) headers.set('Cookie', this.cookie);
    if (method !== 'GET') {
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      if (origin) headers.set('Origin', origin);
      const csrf = opts.csrf === undefined ? this.csrf : opts.csrf;
      if (csrf) headers.set('X-CSRF-Token', csrf);
    }
    const res = await this.h.app.fetch(
      new Request(`${ORIGIN}/api${pathName}`, { method, headers, body: body === undefined ? null : JSON.stringify(body) }),
      this.h.env,
      this.h.ctx,
    );
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const [pair] = setCookie.split(';');
      this.cookie = pair!.endsWith('=') ? null : pair!;
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  get = <T = any>(p: string) => this.request<T>('GET', p);
  post = <T = any>(p: string, body?: unknown, opts?: { origin?: string | null; csrf?: string | null }) => this.request<T>('POST', p, body ?? {}, opts);
  patch = <T = any>(p: string, body?: unknown) => this.request<T>('PATCH', p, body ?? {});

  async login(email: string, password = PASSWORD) {
    const res = await this.post('/auth/login', { email, password });
    if (res.status === 200) this.csrf = res.body.csrfToken;
    return res;
  }
}

export async function loggedIn(h: Harness, email: string) {
  const c = new Client(h);
  const res = await c.login(email);
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(res.body)}`);
  return c;
}

export const problemInput = (overrides: Record<string, unknown> = {}) => ({
  title: 'Smart irrigation controller',
  summary: 'Design a controller that waters campus gardens only when soil moisture requires it.',
  description:
    'Gardens are watered on fixed timers regardless of rain. Design a controller that senses soil moisture and weather and decides when to irrigate.',
  domain: 'Embedded systems',
  difficulty: 'intermediate',
  expectedOutcomes: ['Working prototype'],
  constraints: ['Low power'],
  status: 'published',
  ...overrides,
});
