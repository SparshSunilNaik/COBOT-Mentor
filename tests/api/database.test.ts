import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../../src/server/db/client';
import { backupDatabase, importD1, restoreDatabase, verifyDatabase } from '../../src/server/db/maintenance';
import { appliedMigrations, LEDGER, migrate, readMigrations } from '../../src/server/db/migrate';
import { users } from '../../src/server/db/schema';
import { seedDemo } from '../../src/server/db/seed';
import { SqlDatabase } from '../../src/server/db/sqlite';
import { legacyPbkdf2Hash } from '../../src/server/security/password';
import { Client, createHarness, seedWorld } from './harness';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cobot-db-test-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const fresh = (name: string) => {
  const db = new SqlDatabase(path.join(dir, name));
  migrate(db);
  return db;
};

describe('SQLite adapter (D1-compatible semantics)', () => {
  it('supports first/all/raw/run with numbered parameters', async () => {
    const db = fresh('adapter.db');
    await db.prepare('INSERT INTO departments (id, code, name, created_at) VALUES (?1, ?2, ?3, ?4)').bind('d1', 'X', 'Dept X', 1).run();
    expect(await db.prepare('SELECT code FROM departments WHERE id = ?1').bind('d1').first('code')).toBe('X');
    expect(await db.prepare('SELECT * FROM departments WHERE id = ?1').bind('missing').first()).toBeNull();
    const { results } = await db.prepare('SELECT id, code FROM departments').all();
    expect(results).toEqual([{ id: 'd1', code: 'X' }]);
    expect(await db.prepare('SELECT id, code FROM departments').raw()).toEqual([['d1', 'X']]);
    const r = await db.prepare('UPDATE departments SET name = ?1 WHERE id = ?2').bind('Renamed', 'd1').run();
    expect(r.meta.changes).toBe(1);
    db.close();
  });

  it('runs batch() atomically and rolls back on failure', async () => {
    const db = fresh('batch.db');
    await expect(
      db.batch([
        db.prepare('INSERT INTO departments (id, code, name, created_at) VALUES (?1, ?2, ?3, ?4)').bind('a', 'A', 'A', 1),
        db.prepare('INSERT INTO departments (id, code, name, created_at) VALUES (?1, ?2, ?3, ?4)').bind('b', 'A', 'dup code', 1),
      ]),
    ).rejects.toThrow();
    expect((await db.prepare('SELECT COUNT(*) AS n FROM departments').first<{ n: number }>())!.n).toBe(0);
    db.close();
  });

  it('enforces foreign keys and works through Drizzle', async () => {
    const db = fresh('fk.db');
    await expect(
      db
        .prepare("INSERT INTO users (id, department_id, email, name, role, password_hash, status, created_at, updated_at) VALUES ('u', 'nope', 'e@x', 'n', 'student', 'h', 'active', 1, 1)")
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(await getDb(db).select().from(users).all()).toEqual([]);
    db.close();
  });
});

describe('migrations', () => {
  it('records checksums, is idempotent, and detects edited migrations', () => {
    const db = fresh('ledger.db');
    expect([...appliedMigrations(db).keys()]).toEqual(readMigrations().map((m) => m.name));
    expect(migrate(db)).toEqual({ applied: [], mismatched: [] });
    db.handle.prepare(`UPDATE ${LEDGER} SET checksum = 'tampered'`).run();
    expect(migrate(db).mismatched).toEqual(readMigrations().map((m) => m.name));
    db.close();
  });

  it('verify reports integrity, foreign keys, counts and pending migrations', async () => {
    const db = fresh('verify.db');
    await seedDemo(db, { appEnv: 'development' });
    db.close();
    const report = verifyDatabase(path.join(dir, 'verify.db'));
    expect(report).toMatchObject({ ok: true, integrity: 'ok', foreignKeyViolations: 0 });
    expect(report.rowCounts.users).toBe(9);
    expect(report.migrations.pending).toEqual([]);
  });
});

describe('backup and restore', () => {
  it('creates a verified backup and restores it (with a safety backup of the current file)', async () => {
    const file = path.join(dir, 'live.db');
    const db = new SqlDatabase(file);
    migrate(db);
    await seedDemo(db, { appEnv: 'development' });
    const backupDir = path.join(dir, 'backups');
    const b = await backupDatabase(file, backupDir, 'test');
    expect(b.report.ok).toBe(true);
    db.handle.exec('DELETE FROM milestones');
    db.close();
    expect(verifyDatabase(file).rowCounts.milestones).toBe(0);

    const r = await restoreDatabase(b.path, file, backupDir);
    expect(r.report.rowCounts.milestones).toBe(5);
    expect(r.safetyBackup && existsSync(r.safetyBackup)).toBe(true);
  });

  it('refuses to restore a corrupt backup', async () => {
    const bad = path.join(dir, 'corrupt.db');
    writeFileSync(bad, 'definitely not sqlite');
    await expect(restoreDatabase(bad, path.join(dir, 'x.db'), path.join(dir, 'b2'))).rejects.toThrow();
  });

  it('applies retention per label', async () => {
    const file = path.join(dir, 'retention.db');
    const db = new SqlDatabase(file);
    migrate(db);
    db.close();
    const backupDir = path.join(dir, 'retention-backups');
    for (let i = 0; i < 3; i++) {
      await backupDatabase(file, backupDir, `r${i}`, 1);
      await backupDatabase(file, backupDir, 'keep', 2);
      await new Promise((r) => setTimeout(r, 1100)); // distinct timestamps
    }
    expect(readdirSync(backupDir).filter((f) => f.startsWith('cobot-keep-')).length).toBe(2); // single-file backups, no -wal/-shm left behind
  });
});

describe('Phase 1 (Cloudflare D1) import', () => {
  /** Builds a database shaped like Miniflare's D1 file: app tables + d1_migrations + _cf_KV, WAL mode. */
  async function fakeD1(file: string) {
    const db = new SqlDatabase(file);
    for (const m of readMigrations()) for (const stmt of m.sql.split('--> statement-breakpoint')) if (stmt.trim()) db.handle.exec(stmt);
    db.handle.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT)");
    db.handle.exec('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB)');
    for (const m of readMigrations()) db.handle.prepare('INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)').run(m.name, '2026-12-01');
    await seedDemo(db, { appEnv: 'development' });
    // A Phase 1 account hashed with PBKDF2.
    const hash = await legacyPbkdf2Hash('Phase-One-Password-1', 100_000);
    db.handle.prepare("UPDATE users SET password_hash = ? WHERE email = 'aarav@demo.cobot.local'").run(hash);
    db.close();
  }

  it('copies every row, keeps integrity, maps the migration ledger and never modifies the source', async () => {
    const source = path.join(dir, 'phase1.sqlite');
    await fakeD1(source);
    const before = new DatabaseSync(source, { readOnly: true });
    const sourceTables = (before.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    before.close();

    const target = path.join(dir, 'imported', 'cobot.db');
    const report = await importD1(source, target, path.join(dir, 'import-backups'));
    expect(report.ok).toBe(true);
    expect(report.countsMatch).toBe(true);
    expect(report.integrity).toBe('ok');
    expect(report.foreignKeyViolations).toBe(0);
    expect(report.sourceCounts.users).toBe(9);
    expect(report.targetCounts).toEqual(report.sourceCounts);
    expect(report.migrationsImported).toEqual(readMigrations().map((m) => m.name));
    expect(report.migrationsAppliedAfter).toEqual([]);

    const t = new DatabaseSync(target, { readOnly: true });
    const tables = (t.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    t.close();
    expect(tables).not.toContain('d1_migrations');
    expect(tables).not.toContain('_cf_KV');
    expect(tables).toContain(LEDGER);

    const after = new DatabaseSync(source, { readOnly: true });
    expect((after.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name)).toEqual(sourceTables);
    after.close();
    expect(readdirSync(path.join(dir, 'import-backups')).some((f) => f.startsWith('import-report-'))).toBe(true);
  });

  it('refuses to overwrite an existing target unless forced, and backs it up first', async () => {
    const source = path.join(dir, 'phase1b.sqlite');
    await fakeD1(source);
    const target = path.join(dir, 'imported-b.db');
    await importD1(source, target, path.join(dir, 'ib'));
    await expect(importD1(source, target, path.join(dir, 'ib'))).rejects.toThrow(/--force/);
    const forced = await importD1(source, target, path.join(dir, 'ib'), { force: true });
    expect(forced.previousTargetBackup && existsSync(forced.previousTargetBackup)).toBe(true);
  });

  it('Phase 1 PBKDF2 accounts log in after import and are upgraded to Argon2id', async () => {
    const source = path.join(dir, 'phase1c.sqlite');
    await fakeD1(source);
    const target = path.join(dir, 'imported-c.db');
    await importD1(source, target, path.join(dir, 'ic'));
    const h = await createHarness();
    const db = new SqlDatabase(target);
    try {
      const env = { ...h.env, DB: db };
      const client = new Client({ ...h, env, db });
      const res = await client.login('aarav@demo.cobot.local', 'Phase-One-Password-1');
      expect(res.status).toBe(200);
      const stored = db.handle.prepare("SELECT password_hash FROM users WHERE email = 'aarav@demo.cobot.local'").get() as { password_hash: string };
      expect(stored.password_hash.startsWith('$argon2id$')).toBe(true);
      expect((await new Client({ ...h, env, db }).login('aarav@demo.cobot.local', 'Phase-One-Password-1')).status).toBe(200);
    } finally {
      db.close();
      await h.dispose();
    }
  });
});

describe('demo seed', () => {
  it('is skipped when users exist and refused in production', async () => {
    const db = fresh('seed.db');
    expect((await seedDemo(db, { appEnv: 'development' })).seeded).toBe(true);
    expect((await seedDemo(db, { appEnv: 'development' })).seeded).toBe(false);
    await expect(seedDemo(db, { appEnv: 'production', force: true })).rejects.toThrow(/production/);
    db.close();
  });

  it('only uses synthetic identities', async () => {
    const h = await createHarness();
    try {
      await seedWorld(h.db);
      const db = fresh('seed-synthetic.db');
      await seedDemo(db, { appEnv: 'development' });
      const emails = (db.handle.prepare('SELECT email FROM users').all() as { email: string }[]).map((r) => r.email);
      expect(emails.every((e) => e.endsWith('@demo.cobot.local'))).toBe(true);
      db.close();
    } finally {
      await h.dispose();
    }
  });
});

