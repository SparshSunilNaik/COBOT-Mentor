import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OllamaClient, ollamaConfigFromEnv } from '../../src/server/ai/ollama';
import { createApp } from '../../src/server/app';
import { enqueueDueJobs, runNextJob } from '../../src/server/assessment/engine';
import { buildEnv } from '../../src/server/config';
import { backupDatabase, restoreDatabase, verifyDatabase } from '../../src/server/db/maintenance';
import { appliedMigrations, migrate, readMigrations } from '../../src/server/db/migrate';
import { seedDemo } from '../../src/server/db/seed';
import { SqlDatabase } from '../../src/server/db/sqlite';
import { formatDoctor, runDoctor } from '../../src/server/doctor';
import { verifyPassword } from '../../src/server/security/password';
import { startMockOllama, type MockOllama } from '../support/mock-ollama';

/**
 * Backup and recovery acceptance on temporary, isolated databases (never data/cobot.db), plus the deployment doctor and
 * the readiness endpoint.
 */

let dir: string;
let mock: MockOllama;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'cobot-ops-'));
  mock = await startMockOllama();
});
afterAll(async () => {
  await mock.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const TABLES = [
  'users',
  'sessions',
  'conversations',
  'messages',
  'project_memory',
  'decisions',
  'milestones',
  'assessment_jobs',
  'learning_assessments',
  'assessment_evidence',
  'audit_logs',
];

function tableDigest(db: SqlDatabase, table: string) {
  const rows = db.handle.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

describe('backup and recovery acceptance', () => {
  it('preserves every table, history, pending jobs and credentials across backup and restore', async () => {
    const live = path.join(dir, 'live.db');
    const db = new SqlDatabase(live);
    migrate(db);
    await seedDemo(db, { appEnv: 'development', password: 'Synthetic-Restore-Test-1' });
    // A pending assessment job and a session, so both are part of the backup.
    const conv = db.handle.prepare('SELECT id, project_id, student_id FROM conversations LIMIT 1').get() as { id: string; project_id: string; student_id: string };
    const now = Date.now();
    db.handle
      .prepare(
        "INSERT INTO messages (id, conversation_id, project_id, seq, sender, content, classification, substantive, created_at) VALUES (?, ?, ?, 100, 'student', ?, 'approach', 1, ?)",
      )
      .run(crypto.randomUUID(), conv.id, conv.project_id, 'A new design note that is long enough to count as substantive for review.', now);
    db.handle
      .prepare(
        `INSERT INTO assessment_jobs (id, project_id, student_id, trigger, from_seq, to_seq, conversation_id, status, attempts, max_attempts, next_attempt_at, idempotency_key, created_at, updated_at)
         VALUES ('pending-job', ?, ?, 'manual', 100, 100, ?, 'pending', 0, 4, ?, 'restore-test', ?, ?)`,
      )
      .run(conv.project_id, conv.student_id, conv.id, now, now, now);
    db.handle
      .prepare("INSERT INTO sessions (id, user_id, csrf_token, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ('s-hash', ?, 'csrf', ?, ?, ?, ?)")
      .run(conv.student_id, now, now, now + 3600_000, now + 7200_000);

    const before = Object.fromEntries(TABLES.map((t) => [t, tableDigest(db, t)]));
    const counts = verifyDatabase(live).rowCounts;
    const backupDir = path.join(dir, 'backups');
    const b = await backupDatabase(live, backupDir, 'acceptance');
    expect(b.report).toMatchObject({ ok: true, integrity: 'ok', foreignKeyViolations: 0 });
    expect(b.report.rowCounts).toEqual(counts);

    // Damage the live database after the backup.
    db.handle.exec("DELETE FROM assessment_evidence; DELETE FROM learning_assessments; UPDATE users SET password_hash = 'x'; DELETE FROM sessions;");
    db.close();

    // Restore into a SEPARATE file first (a restore drill must never overwrite the active database).
    const drill = path.join(dir, 'drill.db');
    rmSync(drill, { force: true });
    const r = await restoreDatabase(b.path, drill, backupDir);
    expect(r.report).toMatchObject({ ok: true, integrity: 'ok', foreignKeyViolations: 0 });
    const restored = new SqlDatabase(drill);
    for (const t of TABLES) expect(tableDigest(restored, t), t).toBe(before[t]);
    expect(verifyDatabase(drill).rowCounts).toEqual(counts);

    // Migration compatibility: ledger complete, checksums match, migrating again is a no-op.
    const ledger = appliedMigrations(restored);
    for (const m of readMigrations()) expect(ledger.get(m.name)).toBe(m.checksum);
    expect(migrate(restored).applied).toEqual([]);

    // Authentication records: the restored hash still verifies the password.
    const user = restored.handle.prepare("SELECT password_hash FROM users WHERE email = 'aarav@demo.cobot.local'").get() as { password_hash: string };
    expect(await verifyPassword('Synthetic-Restore-Test-1', user.password_hash)).toBe(true);

    // The pending job survives and is processed after "restart" on the restored database.
    const env = buildEnv(restored, { OLLAMA_BASE_URL: mock.url, OLLAMA_MENTOR_MODEL: 'mentor-mock', OLLAMA_ASSESSMENT_MODEL: 'assessor-mock', OLLAMA_MAX_RETRIES: '0' });
    expect(enqueueDueJobs(env)).toBeGreaterThanOrEqual(0);
    let outcome = '';
    for (let i = 0; i < 5 && outcome !== 'idle'; i++) outcome = await runNextJob(env);
    expect((restored.handle.prepare("SELECT status FROM assessment_jobs WHERE id = 'pending-job'").get() as { status: string }).status).toBe('succeeded');
    restored.close();

    // Full restore over the live file keeps a safety copy of the damaged database.
    const full = await restoreDatabase(b.path, live, backupDir);
    expect(full.safetyBackup).toBeTruthy();
    const back = new SqlDatabase(live);
    for (const t of TABLES) expect(tableDigest(back, t), t).toBe(before[t]);
    back.close();
  });

  it('refuses to restore a corrupt or foreign file', async () => {
    const bogus = path.join(dir, 'bogus.db');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(bogus, 'not a database');
    await expect(restoreDatabase(bogus, path.join(dir, 'x.db'), path.join(dir, 'backups'))).rejects.toThrow();
  });
});

describe('readiness endpoint', () => {
  it('is ready only with every migration applied', async () => {
    const file = path.join(dir, 'ready.db');
    const db = new SqlDatabase(file);
    migrate(db);
    const env = buildEnv(db, {});
    const app = createApp();
    const res = await app.fetch(new Request('http://localhost/api/meta/ready'), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ready: true, pendingMigrations: 0 });
    db.handle.exec('DELETE FROM cobot_migrations');
    const pending = await app.fetch(new Request('http://localhost/api/meta/ready'), env);
    expect(pending.status).toBe(503);
    db.close();
  });
});

describe('deployment doctor', () => {
  it('reports PASS/FAIL with remediation, separates production checks and never prints secrets', async () => {
    const file = path.join(dir, 'doctor.db');
    const db = new SqlDatabase(file);
    migrate(db);
    await seedDemo(db, { appEnv: 'development', password: 'Synthetic-Doctor-1' });
    db.close();
    const secret = 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA-doctor-only';
    const base = {
      DATABASE_PATH: file,
      BACKUP_DIR: path.join(dir, 'doctor-backups'),
      SESSION_SECRET: secret,
      PORT: '0',
      OLLAMA_BASE_URL: mock.url,
      OLLAMA_MENTOR_MODEL: 'mentor-mock',
      OLLAMA_ASSESSMENT_MODEL: 'missing-model',
    };
    const dev = await runDoctor({ env: { ...base, APP_ENV: 'development' } });
    const byId = (r: typeof dev, id: string) => r.checks.filter((c) => c.id === id);
    expect(dev.production).toBe(false);
    expect(byId(dev, 'node')[0]!.status).toBe('PASS');
    expect(byId(dev, 'database')[0]!.status).toBe('PASS');
    expect(byId(dev, 'migrations')[0]!.status).toBe('PASS');
    expect(byId(dev, 'ollama')[0]!.status).toBe('PASS');
    expect(byId(dev, 'mentor-model')[0]!.status).toBe('PASS');
    expect(byId(dev, 'assessment-model')[0]).toMatchObject({ status: 'FAIL' });
    expect(byId(dev, 'assessment-model')[0]!.fix).toMatch(/never downloads/);
    expect(byId(dev, 'demo-accounts')[0]!.status).toBe('SKIPPED');

    const prod = await runDoctor({ production: true, env: { ...base, APP_ENV: 'development', PUBLIC_ORIGIN: 'http://insecure.example' } });
    expect(prod.production).toBe(true);
    expect(prod.checks.some((c) => c.id === 'production-config' && c.status === 'FAIL' && /PUBLIC_ORIGIN/.test(c.summary))).toBe(true);
    expect(byId(prod, 'demo-accounts')[0]!.status).toBe('FAIL');

    const text = formatDoctor(prod) + JSON.stringify(prod) + formatDoctor(dev) + JSON.stringify(dev);
    expect(text).not.toContain(secret);
    expect(text).not.toContain(mock.url);
  });

  it('flags an unreachable Ollama and a rejected public address without crashing', async () => {
    const off = await runDoctor({ env: { DATABASE_PATH: path.join(dir, 'doctor.db'), PORT: '0', OLLAMA_BASE_URL: 'http://127.0.0.1:9', OLLAMA_MENTOR_MODEL: 'm' } });
    expect(off.checks.find((c) => c.id === 'ollama')).toMatchObject({ status: 'WARN' });
    const pub = await runDoctor({ env: { DATABASE_PATH: path.join(dir, 'doctor.db'), PORT: '0', OLLAMA_BASE_URL: 'http://203.0.113.9:11434' } });
    expect(pub.checks.find((c) => c.id === 'ollama')).toMatchObject({ status: 'FAIL' });
  });

  it('lists installed models with details and never pulls', async () => {
    mock.reset();
    const c = new OllamaClient(ollamaConfigFromEnv({ OLLAMA_BASE_URL: mock.url }));
    const models = await c.listModelDetails();
    expect(models.map((m) => m.name)).toContain('mentor-mock:latest');
    expect(mock.requests.length).toBe(0);
  });
});
