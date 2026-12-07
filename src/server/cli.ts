import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadDotEnv, serverConfig } from './config';
import { backupDatabase, findLocalD1, importD1, restoreDatabase, verifyDatabase } from './db/maintenance';
import { appliedMigrations, migrate, readMigrations } from './db/migrate';
import { seedDemo } from './db/seed';
import { SqlDatabase } from './db/sqlite';
import { uuid } from './lib/crypto';
import { hashPassword } from './security/password';
import { emailSchema, newPasswordSchema } from '../shared/schemas';

/**
 * Operations CLI (works on Windows and Linux; bundled to dist-server/cli.mjs for the container).
 *   migrate                         apply pending migrations (backs up first when the database already exists)
 *   verify                          integrity, foreign keys, row counts, migration status
 *   backup [--label name]           consistent online backup into BACKUP_DIR
 *   restore <file>                  restore a verified backup (stop the server first)
 *   import-d1 [--from file] [--force]  import the Phase 1 Cloudflare D1 local database
 *   create-hod --email --name --department-code --department-name   (password via COBOT_INITIAL_PASSWORD or stdin)
 *   seed [--force]                  synthetic demo data for local development (refused when APP_ENV=production)
 *   reset --yes                     back up, delete and recreate the local database with demo data (refused in production)
 *   doctor [--production] [--no-ollama] [--json]   readiness checks with remediation (never prints secrets)
 *   models [--json]                 list models installed on the configured Ollama server (never downloads)
 */

loadDotEnv();
const cfg = serverConfig();
const backupDir = process.env.BACKUP_DIR || path.join(path.dirname(cfg.databasePath), 'backups');
const [command, ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}
const has = (name: string) => rest.includes(`--${name}`);
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

async function main() {
  switch (command) {
    case 'migrate': {
      const existed = existsSync(cfg.databasePath);
      if (existed && !has('no-backup')) {
        const db = new SqlDatabase(cfg.databasePath);
        const done = appliedMigrations(db);
        const pending = readMigrations().filter((m) => !done.has(m.name));
        db.close();
        if (pending.length) print({ preMigrationBackup: (await backupDatabase(cfg.databasePath, backupDir, 'pre-migrate')).path });
      }
      const db = new SqlDatabase(cfg.databasePath);
      try {
        const result = migrate(db);
        print({ database: cfg.databasePath, ...result });
        if (result.mismatched.length) process.exitCode = 2;
      } finally {
        db.close();
      }
      break;
    }
    case 'verify': {
      const report = verifyDatabase(cfg.databasePath);
      print(report);
      if (!report.ok) process.exitCode = 1;
      break;
    }
    case 'backup': {
      const r = await backupDatabase(cfg.databasePath, backupDir, flag('label') ?? 'backup', Number(process.env.BACKUP_KEEP || 30));
      print({ backup: r.path, ok: r.report.ok, rowCounts: r.report.rowCounts });
      break;
    }
    case 'restore': {
      const file = rest[0];
      if (!file) throw new Error('Usage: restore <backup-file>');
      print(await restoreDatabase(file, cfg.databasePath, backupDir));
      break;
    }
    case 'import-d1': {
      const from = flag('from') ?? findLocalD1();
      if (!from) throw new Error('No Phase 1 D1 database found under .wrangler/state. Pass --from <file>.');
      const report = await importD1(from, cfg.databasePath, backupDir, { force: has('force') });
      print(report);
      if (!report.ok) process.exitCode = 1;
      break;
    }
    case 'create-hod': {
      const email = emailSchema.parse(flag('email'));
      const name = flag('name');
      const code = flag('department-code');
      const deptName = flag('department-name');
      if (!name || !code || !deptName) throw new Error('Usage: create-hod --email e --name n --department-code c --department-name d');
      const password = newPasswordSchema.parse(process.env.COBOT_INITIAL_PASSWORD || (await readStdin()));
      const db = new SqlDatabase(cfg.databasePath);
      try {
        const now = Date.now();
        if (db.handle.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Error('An account with this email already exists');
        let dept = db.handle.prepare('SELECT id FROM departments WHERE code = ?').get(code) as { id: string } | undefined;
        db.handle.exec('BEGIN IMMEDIATE');
        try {
          if (!dept) {
            dept = { id: uuid() };
            db.handle.prepare('INSERT INTO departments (id, code, name, created_at) VALUES (?, ?, ?, ?)').run(dept.id, code, deptName, now);
          }
          const id = uuid();
          db.handle
            .prepare(
              "INSERT INTO users (id, department_id, email, name, role, password_hash, status, title, created_at, updated_at) VALUES (?, ?, ?, ?, 'hod', ?, 'active', 'Head of Department', ?, ?)",
            )
            .run(id, dept.id, email, name, await hashPassword(password), now, now);
          db.handle
            .prepare("INSERT INTO audit_logs (id, actor_id, actor_role, action, target_type, target_id, metadata, created_at) VALUES (?, NULL, 'system', 'user.create', 'user', ?, ?, ?)")
            .run(uuid(), id, JSON.stringify({ role: 'hod', via: 'cli' }), now);
          db.handle.exec('COMMIT');
          print({ created: { id, email, role: 'hod', department: code } });
        } catch (e) {
          db.handle.exec('ROLLBACK');
          throw e;
        }
      } finally {
        db.close();
      }
      break;
    }
    case 'seed': {
      const db = new SqlDatabase(cfg.databasePath);
      try {
        const r = await seedDemo(db, { appEnv: process.env.APP_ENV, force: has('force') });
        print(r.seeded ? { seeded: true, users: r.users, note: 'Synthetic demo accounts (see README).' } : { seeded: false, reason: `database already has ${r.users} users` });
      } finally {
        db.close();
      }
      break;
    }
    case 'reset': {
      if (process.env.APP_ENV === 'production') throw new Error('Refusing to reset a production database.');
      if (!has('yes')) throw new Error('This deletes the local database (after a backup). Re-run with --yes.');
      if (existsSync(cfg.databasePath)) print({ backup: (await backupDatabase(cfg.databasePath, backupDir, 'pre-reset')).path });
      for (const suffix of ['', '-wal', '-shm']) rmSync(cfg.databasePath + suffix, { force: true });
      const db = new SqlDatabase(cfg.databasePath);
      try {
        migrate(db);
        print(await seedDemo(db, { appEnv: process.env.APP_ENV, force: true }));
      } finally {
        db.close();
      }
      break;
    }
    case 'doctor': {
      const { runDoctor, formatDoctor } = await import('./doctor');
      const r = await runDoctor({ production: has('production'), skipOllama: has('no-ollama') });
      console.log(has('json') ? JSON.stringify(r, null, 2) : formatDoctor(r));
      if (r.checks.some((c) => c.status === 'FAIL')) process.exitCode = 1;
      break;
    }
    case 'models': {
      // Lists what is already installed on the configured Ollama server. Never pulls a model.
      const { OllamaClient, ollamaConfigFromEnv } = await import('./ai/ollama');
      const client = new OllamaClient(ollamaConfigFromEnv({ ...process.env, OLLAMA_MAX_RETRIES: '0' }));
      if (client.configurationError) throw new Error(`OLLAMA_BASE_URL rejected: ${client.configurationError}`);
      const status = await client.status(true);
      if (status.state === 'unconfigured') throw new Error('OLLAMA_BASE_URL is not set in .env');
      if (status.state === 'unreachable') throw new Error('Ollama is not reachable at OLLAMA_BASE_URL (is it running? is the SSH tunnel open?)');
      const models = await client.listModelDetails();
      if (has('json')) {
        print({ version: status.version, mentorModel: status.mentorModel, assessmentModel: status.assessmentModel, models });
        break;
      }
      console.log(`Ollama ${status.version ?? '?'}: ${models.length} installed model(s)\n`);
      for (const m of models) {
        const marks = [m.name === status.mentorModel.name || `${m.name}` === `${status.mentorModel.name}:latest` ? 'mentor' : '', m.name === status.assessmentModel.name || `${m.name}` === `${status.assessmentModel.name}:latest` ? 'assessment' : '']
          .filter(Boolean)
          .join(', ');
        const size = m.sizeBytes ? `${(m.sizeBytes / 1024 ** 3).toFixed(1)} GB` : '?';
        console.log(`  ${m.name.padEnd(40)} ${String(m.parameterSize ?? '').padEnd(8)} ${String(m.quantization ?? '').padEnd(8)} ${size.padStart(8)}${marks ? `   <- ${marks}` : ''}`);
      }
      if (!models.length) console.log('  (none) Ask the workstation administrator to install an instruction-tuned model. COBOT does not download models.');
      console.log('\nSet in .env (the same tag may be used for both):');
      console.log(`  OLLAMA_MENTOR_MODEL=${status.mentorModel.name ?? models[0]?.name ?? '<tag>'}`);
      console.log(`  OLLAMA_ASSESSMENT_MODEL=${status.assessmentModel.name ?? status.mentorModel.name ?? models[0]?.name ?? '<tag>'}`);
      if (status.mentorModel.name && !status.mentorModel.available) process.exitCode = 1;
      if (status.assessmentModel.name && !status.assessmentModel.available) process.exitCode = 1;
      break;
    }
    default:
      console.log(
        'Commands: migrate [--no-backup] | verify | backup [--label name] | restore <file> | import-d1 [--from file] [--force] | ' +
          'create-hod --email e --name n --department-code c --department-name d | seed [--force] | reset --yes | ' +
          'doctor [--production] [--no-ollama] [--json] | models [--json]',
      );
      process.exitCode = command ? 1 : 0;
  }
}

main().catch((err: unknown) => {
  console.error(JSON.stringify({ level: 'error', msg: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
