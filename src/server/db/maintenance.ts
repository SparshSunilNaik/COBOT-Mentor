import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { appliedMigrations, ensureLedger, LEDGER, migrate, readMigrations } from './migrate';
import { SqlDatabase } from './sqlite';

/** Application tables (excludes SQLite internals and migration ledgers). */
export function appTables(db: DatabaseSync): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations', ?) ORDER BY name")
    .all(LEDGER) as { name: string }[];
  return rows.map((r) => r.name);
}

export function rowCounts(db: DatabaseSync): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of appTables(db)) out[t] = Number((db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n);
  return out;
}

export interface VerifyReport {
  ok: boolean;
  integrity: string;
  foreignKeyViolations: number;
  rowCounts: Record<string, number>;
  migrations: { applied: string[]; pending: string[] };
}

export function verifyDatabase(file: string): VerifyReport {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    const fk = db.prepare('PRAGMA foreign_key_check').all().length;
    const hasLedger = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(LEDGER));
    const applied = hasLedger ? (db.prepare(`SELECT name FROM ${LEDGER} ORDER BY name`).all() as { name: string }[]).map((r) => r.name) : [];
    const pending = readMigrations().map((m) => m.name).filter((n) => !applied.includes(n));
    return { ok: integrity === 'ok' && fk === 0, integrity, foreignKeyViolations: fk, rowCounts: rowCounts(db), migrations: { applied, pending } };
  } finally {
    db.close();
  }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);

/** Online, consistent backup (SQLite backup API) followed by an integrity check of the copy. */
export async function backupDatabase(file: string, dir: string, label = 'backup', keep = 30): Promise<{ path: string; report: VerifyReport }> {
  if (!existsSync(file)) throw new Error(`Database not found: ${file}`);
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `cobot-${label}-${stamp()}.db`);
  const src = new DatabaseSync(file);
  try {
    await sqliteBackup(src, target);
  } finally {
    src.close();
  }
  // Make the backup a single self-contained file (no -wal/-shm companions).
  const copy = new DatabaseSync(target);
  copy.exec('PRAGMA journal_mode = DELETE');
  copy.close();
  const report = verifyDatabase(target);
  if (!report.ok) throw new Error(`Backup verification failed for ${target}: ${report.integrity}`);
  // Retention: keep the newest `keep` backups of this label.
  const mine = readdirSync(dir)
    .filter((f) => f.startsWith(`cobot-${label}-`) && f.endsWith('.db'))
    .map((f) => path.join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const old of mine.slice(keep)) for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(old + suffix, { force: true });
  return { path: target, report };
}

/** Restores a verified backup. The server must be stopped. The current database is backed up first. */
export async function restoreDatabase(backupFile: string, file: string, dir: string) {
  const check = verifyDatabase(backupFile);
  if (!check.ok) throw new Error(`Refusing to restore: ${backupFile} failed verification (${check.integrity})`);
  let safety: string | null = null;
  if (existsSync(file)) safety = (await backupDatabase(file, dir, 'pre-restore')).path;
  for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
  copyFileSync(backupFile, file);
  return { restoredFrom: backupFile, safetyBackup: safety, report: verifyDatabase(file) };
}

/** Locates the Phase 1 local D1 database written by `wrangler pages dev` / `wrangler d1 ... --local`. */
export function findLocalD1(root = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'): string | null {
  if (!existsSync(root)) return null;
  const files = readdirSync(root)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
    .map((f) => path.join(root, f))
    .sort((a, b) => statSync(b).size - statSync(a).size);
  return files[0] ?? null;
}

export interface ImportReport {
  source: string;
  target: string;
  previousTargetBackup: string | null;
  sourceCounts: Record<string, number>;
  targetCounts: Record<string, number>;
  countsMatch: boolean;
  integrity: string;
  foreignKeyViolations: number;
  migrationsImported: string[];
  migrationsAppliedAfter: string[];
  ok: boolean;
}

/**
 * Copies a Cloudflare D1 (Miniflare) SQLite database into a standalone COBOT database.
 * The source is never modified: it is first copied (with its WAL) to a temporary directory.
 */
export async function importD1(source: string, target: string, backupDir: string, opts: { force?: boolean } = {}): Promise<ImportReport> {
  if (!existsSync(source)) throw new Error(`Source database not found: ${source}`);
  let previousTargetBackup: string | null = null;
  if (existsSync(target)) {
    if (!opts.force) throw new Error(`Target ${target} already exists. Re-run with --force to replace it (it will be backed up first).`);
    previousTargetBackup = (await backupDatabase(target, backupDir, 'pre-import')).path;
    for (const suffix of ['', '-wal', '-shm']) rmSync(target + suffix, { force: true });
  }

  const scratch = mkdtempSync(path.join(tmpdir(), 'cobot-import-'));
  try {
    const copy = path.join(scratch, 'source.sqlite');
    copyFileSync(source, copy);
    for (const suffix of ['-wal', '-shm']) if (existsSync(source + suffix)) copyFileSync(source + suffix, copy + suffix);

    const src = new DatabaseSync(copy);
    let sourceCounts: Record<string, number>;
    let d1Applied: string[] = [];
    try {
      src.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      sourceCounts = rowCounts(src);
      const hasD1Ledger = Boolean(src.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='d1_migrations'").get());
      if (hasD1Ledger) d1Applied = (src.prepare('SELECT name FROM d1_migrations ORDER BY id').all() as { name: string }[]).map((r) => r.name);
      mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
      src.prepare('VACUUM INTO ?').run(path.resolve(target));
    } finally {
      src.close();
    }

    const db = new SqlDatabase(target);
    let migrationsAppliedAfter: string[] = [];
    try {
      for (const t of db.handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name = 'd1_migrations' OR name LIKE '_cf_%')").all() as { name: string }[]) {
        db.handle.exec(`DROP TABLE "${t.name}"`);
      }
      ensureLedger(db);
      const files = new Map(readMigrations().map((m) => [m.name, m.checksum]));
      for (const name of d1Applied) {
        if (!files.has(name)) throw new Error(`Source applied migration ${name}, which is not in this repository`);
        db.handle.prepare(`INSERT OR IGNORE INTO ${LEDGER} (name, checksum, applied_at) VALUES (?, ?, ?)`).run(name, files.get(name)!, Date.now());
      }
      migrationsAppliedAfter = migrate(db).applied;
    } finally {
      db.close();
    }

    const verify = verifyDatabase(target);
    const countsMatch = Object.entries(sourceCounts).every(([t, n]) => verify.rowCounts[t] === n);
    const report: ImportReport = {
      source,
      target,
      previousTargetBackup,
      sourceCounts,
      targetCounts: verify.rowCounts,
      countsMatch,
      integrity: verify.integrity,
      foreignKeyViolations: verify.foreignKeyViolations,
      migrationsImported: d1Applied,
      migrationsAppliedAfter,
      ok: countsMatch && verify.ok,
    };
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(path.join(backupDir, `import-report-${stamp()}.json`), JSON.stringify(report, null, 2));
    return report;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export { appliedMigrations };
