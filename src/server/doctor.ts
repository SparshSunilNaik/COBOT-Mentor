import { accessSync, constants, existsSync, mkdirSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { OllamaClient, ollamaConfigFromEnv } from './ai/ollama';
import { productionProblems, serverConfig } from './config';
import { verifyDatabase } from './db/maintenance';

/**
 * Deployment doctor: checks a machine and its configuration before COBOT is started, and explains how to fix each
 * problem. It only reads (and test-binds the port briefly); it never changes configuration, never downloads models and
 * never prints secret values.
 */

export type Status = 'PASS' | 'WARN' | 'FAIL' | 'SKIPPED';
export interface Check {
  id: string;
  scope: 'all' | 'production';
  status: Status;
  summary: string;
  fix?: string;
}

export interface DoctorOptions {
  /** Evaluate production readiness even when APP_ENV is not production. */
  production?: boolean;
  /** Skip contacting Ollama. */
  skipOllama?: boolean;
  env?: Record<string, string | undefined>;
}

const MIN_NODE: [number, number] = [24, 7];
const GB = 1024 ** 3;

function nodeVersionOk(v = process.versions.node) {
  const [maj = 0, min = 0] = v.split('.').map(Number);
  return maj > MIN_NODE[0] || (maj === MIN_NODE[0] && min >= MIN_NODE[1]);
}

function portFree(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });
}

async function cobotAnswers(host: string, port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://${host.includes(':') ? `[${host}]` : host}:${port}/api/meta/health`, { signal: AbortSignal.timeout(2000) });
    const body = (await res.json().catch(() => null)) as { status?: string } | null;
    return body?.status === 'ok';
  } catch {
    return false;
  }
}

export async function runDoctor(opts: DoctorOptions = {}): Promise<{ production: boolean; checks: Check[] }> {
  const env = opts.env ?? process.env;
  const production = opts.production || env.APP_ENV === 'production';
  const evalEnv = production ? { ...env, APP_ENV: 'production' } : env;
  const cfg = serverConfig(env);
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const prodOnly = (id: string, summary: string) => add({ id, scope: 'production', status: 'SKIPPED', summary: `${summary} (production check; run with --production)` });

  /* Runtime */
  add(
    nodeVersionOk()
      ? { id: 'node', scope: 'all', status: 'PASS', summary: `Node.js ${process.versions.node}` }
      : { id: 'node', scope: 'all', status: 'FAIL', summary: `Node.js ${process.versions.node} is too old`, fix: `Install Node.js ${MIN_NODE.join('.')} or newer (LTS 24 or current).` },
  );
  const crypto = await import('node:crypto');
  add(
    typeof (crypto as unknown as { argon2?: unknown }).argon2 === 'function'
      ? { id: 'argon2', scope: 'all', status: 'PASS', summary: 'Built-in Argon2id available' }
      : { id: 'argon2', scope: 'all', status: 'FAIL', summary: 'crypto.argon2 is missing', fix: 'Use an official Node.js build 24.7 or newer.' },
  );

  /* Configuration files */
  if (existsSync('.env')) {
    const st = statSync('.env');
    const worldReadable = process.platform !== 'win32' && (st.mode & 0o007) !== 0;
    add(
      worldReadable
        ? { id: 'env-file', scope: 'all', status: production ? 'FAIL' : 'WARN', summary: '.env is readable by all users', fix: 'chmod 640 .env (owner: your admin user, group: the service user)' }
        : { id: 'env-file', scope: 'all', status: 'PASS', summary: '.env present' + (process.platform === 'win32' ? '' : ' and not world-readable') },
    );
  } else {
    add({ id: 'env-file', scope: 'all', status: 'WARN', summary: 'No .env in the working directory', fix: 'Run from the repository folder (the one with package.json), or copy .env.example to .env. Environment variables set by systemd/Docker also work.' });
  }
  if (!existsSync('migrations') || !(existsSync('package.json') || existsSync('dist-server'))) {
    add({ id: 'cwd', scope: 'all', status: 'FAIL', summary: `Not the COBOT repository folder: ${process.cwd()}`, fix: 'cd into the COBOT-Mentor folder (it contains package.json and migrations/) and run the command again.' });
  }

  /* Secrets and production settings (values are never printed) */
  if (production) {
    const problems = productionProblems(evalEnv);
    if (problems.length) for (const p of problems) add({ id: 'production-config', scope: 'production', status: 'FAIL', summary: p, fix: 'Edit .env (see docs/WORKSTATION_QUICKSTART.md, step 4).' });
    else add({ id: 'production-config', scope: 'production', status: 'PASS', summary: 'SESSION_SECRET strong, PUBLIC_ORIGIN https, loopback bind, no development settings' });
  } else {
    add({
      id: 'session-secret',
      scope: 'all',
      status: env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 ? 'PASS' : 'WARN',
      summary: env.SESSION_SECRET ? `SESSION_SECRET set (${env.SESSION_SECRET.length} characters)` : 'SESSION_SECRET not set',
      ...(env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 ? {} : { fix: 'npm run local creates one automatically; for production generate one (see quickstart).' }),
    });
    prodOnly('production-config', 'Production secret, origin and bind settings');
  }

  /* Database */
  const dbFile = path.resolve(cfg.databasePath);
  const dbDir = path.dirname(dbFile);
  try {
    mkdirSync(dbDir, { recursive: true });
    accessSync(dbDir, constants.W_OK | constants.R_OK);
    add({ id: 'data-dir', scope: 'all', status: 'PASS', summary: `Data directory writable: ${dbDir}` });
  } catch {
    add({ id: 'data-dir', scope: 'all', status: 'FAIL', summary: `Data directory not writable: ${dbDir}`, fix: `Create it and give the service user ownership, e.g. sudo chown -R cobot:cobot ${dbDir}` });
  }
  if (!existsSync(dbFile)) {
    add({ id: 'database', scope: 'all', status: 'FAIL', summary: `Database not found: ${dbFile}`, fix: 'Run the migrations (npm run db:migrate, or node dist-server/cli.mjs migrate).' });
  } else {
    if (process.platform !== 'win32' && (statSync(dbFile).mode & 0o007) !== 0)
      add({ id: 'database-permissions', scope: 'all', status: production ? 'FAIL' : 'WARN', summary: 'Database file is accessible to all users', fix: `chmod 640 ${dbFile}` });
    try {
      const r = verifyDatabase(dbFile);
      add(
        r.ok
          ? { id: 'database', scope: 'all', status: 'PASS', summary: `Database integrity ok, 0 foreign-key violations, ${r.rowCounts.users ?? 0} users` }
          : { id: 'database', scope: 'all', status: 'FAIL', summary: `Database integrity: ${r.integrity}, foreign-key violations: ${r.foreignKeyViolations}`, fix: 'Restore the latest verified backup (docs/DEPLOYMENT.md, Backups).' },
      );
      add(
        r.migrations.pending.length === 0
          ? { id: 'migrations', scope: 'all', status: 'PASS', summary: `${r.migrations.applied.length} migrations applied, none pending` }
          : { id: 'migrations', scope: 'all', status: 'FAIL', summary: `Pending migrations: ${r.migrations.pending.join(', ')}`, fix: 'Run the migrate command (it backs up first).' },
      );
      if (production) {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(dbFile, { readOnly: true });
        try {
          const hasUsers = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
          const demo = hasUsers ? Number((db.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.cobot.local'").get() as { n: number }).n) : 0;
          const hods = hasUsers ? Number((db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'hod' AND status = 'active'").get() as { n: number }).n) : 0;
          add(demo ? { id: 'demo-accounts', scope: 'production', status: 'FAIL', summary: `${demo} synthetic demo accounts in the database`, fix: 'Use a fresh database for production; never seed it.' } : { id: 'demo-accounts', scope: 'production', status: 'PASS', summary: 'No demo accounts' });
          add(hods ? { id: 'first-admin', scope: 'production', status: 'PASS', summary: `${hods} active HOD account(s)` } : { id: 'first-admin', scope: 'production', status: 'WARN', summary: 'No HOD account yet', fix: 'Create the first administrator with the create-hod command (quickstart step 5).' });
        } finally {
          db.close();
        }
      } else {
        prodOnly('demo-accounts', 'No synthetic demo accounts');
      }
    } catch (e) {
      add({ id: 'database', scope: 'all', status: 'FAIL', summary: `Cannot open database: ${(e as Error).message}`, fix: 'Check the file path and permissions, or restore a backup.' });
    }
  }

  /* Backups */
  const backupDir = env.BACKUP_DIR || path.join(dbDir, 'backups');
  const backups = existsSync(backupDir) ? readdirSync(backupDir).filter((f) => f.endsWith('.db')) : [];
  const newest = backups.map((f) => statSync(path.join(backupDir, f)).mtimeMs).sort((a, b) => b - a)[0];
  if (production) {
    add(
      newest && Date.now() - newest < 48 * 3600_000
        ? { id: 'backups', scope: 'production', status: 'PASS', summary: `${backups.length} backups, newest ${Math.round((Date.now() - newest) / 3600_000)} h old` }
        : { id: 'backups', scope: 'production', status: 'WARN', summary: newest ? 'Newest backup is older than 48 hours' : 'No backups yet', fix: 'Enable the nightly backup timer (deploy/systemd/cobot-backup.timer) and run one now.' },
    );
  } else {
    add({ id: 'backups', scope: 'all', status: backups.length ? 'PASS' : 'SKIPPED', summary: backups.length ? `${backups.length} backups in ${backupDir}` : 'No backups yet (optional in development)' });
  }

  /* Disk space */
  try {
    const s = statfsSync(dbDir);
    const free = s.bavail * s.bsize;
    add(
      free < 0.5 * GB
        ? { id: 'disk', scope: 'all', status: 'FAIL', summary: `Only ${(free / GB).toFixed(2)} GB free on the data volume`, fix: 'Free disk space or move DATABASE_PATH and BACKUP_DIR to a larger volume.' }
        : free < 2 * GB
          ? { id: 'disk', scope: 'all', status: 'WARN', summary: `${(free / GB).toFixed(1)} GB free on the data volume`, fix: 'Keep at least 2 GB free for the database, WAL and backups.' }
          : { id: 'disk', scope: 'all', status: 'PASS', summary: `${(free / GB).toFixed(1)} GB free on the data volume` },
    );
  } catch {
    add({ id: 'disk', scope: 'all', status: 'SKIPPED', summary: 'Free disk space not available on this platform' });
  }

  /* Build output */
  const built = existsSync(path.join(cfg.staticDir, 'index.html')) && existsSync('dist-server/server.mjs');
  add(built ? { id: 'build', scope: 'all', status: 'PASS', summary: 'Web build and server bundle present' } : { id: 'build', scope: 'all', status: production ? 'FAIL' : 'WARN', summary: 'Production build missing', fix: 'npm run build' });

  /* Port */
  if (await portFree(cfg.host, cfg.port)) add({ id: 'port', scope: 'all', status: 'PASS', summary: `${cfg.host}:${cfg.port} is free` });
  else if (await cobotAnswers(cfg.host, cfg.port)) add({ id: 'port', scope: 'all', status: 'PASS', summary: `COBOT is already running on ${cfg.host}:${cfg.port}` });
  else add({ id: 'port', scope: 'all', status: 'FAIL', summary: `${cfg.host}:${cfg.port} is used by another program`, fix: 'Stop that program or set PORT in .env (and in the reverse proxy configuration).' });

  /* Ollama */
  if (opts.skipOllama) {
    add({ id: 'ollama', scope: 'all', status: 'SKIPPED', summary: 'Ollama checks skipped (--no-ollama)' });
  } else {
    const client = new OllamaClient(ollamaConfigFromEnv({ ...env, OLLAMA_MAX_RETRIES: '0' }));
    const s = await client.status(true);
    if (client.configurationError) {
      add({ id: 'ollama', scope: 'all', status: 'FAIL', summary: `OLLAMA_BASE_URL rejected: ${client.configurationError}`, fix: 'Use http://127.0.0.1:11434 (loopback) or a private-network address.' });
    } else if (s.state === 'unconfigured') {
      add({ id: 'ollama', scope: 'all', status: production ? 'FAIL' : 'WARN', summary: 'OLLAMA_BASE_URL not set (mentor shown as unavailable)', fix: 'Set OLLAMA_BASE_URL=http://127.0.0.1:11434 in .env.' });
    } else if (s.state === 'unreachable') {
      add({ id: 'ollama', scope: 'all', status: production ? 'FAIL' : 'WARN', summary: 'Ollama is not reachable at the configured address', fix: 'Start Ollama (systemctl status ollama) or open the SSH tunnel in development.' });
    } else {
      add({ id: 'ollama', scope: 'all', status: 'PASS', summary: `Ollama ${s.version ?? '?'} reachable, ${s.models.length} models installed` });
      const model = (id: string, label: string, m: { name: string | null; available: boolean }, envName: string) =>
        add(
          !m.name
            ? { id, scope: 'all', status: production ? 'FAIL' : 'WARN', summary: `${label} model not configured`, fix: `Run the models command and set ${envName} to one of the installed tags.` }
            : m.available
              ? { id, scope: 'all', status: 'PASS', summary: `${label} model "${m.name}" installed` }
              : { id, scope: 'all', status: 'FAIL', summary: `${label} model "${m.name}" is not installed`, fix: `Choose an installed tag (models command) or ask the workstation administrator to install it. COBOT never downloads models.` },
        );
      model('mentor-model', 'Mentor', s.mentorModel, 'OLLAMA_MENTOR_MODEL');
      model('assessment-model', 'Assessment', s.assessmentModel, 'OLLAMA_ASSESSMENT_MODEL');
    }
  }

  return { production, checks };
}

export function formatDoctor(r: { production: boolean; checks: Check[] }): string {
  const lines = [`COBOT doctor — ${r.production ? 'PRODUCTION readiness' : 'local development readiness'}`, ''];
  for (const c of r.checks) {
    lines.push(`${c.status.padEnd(7)} ${c.summary}`);
    if (c.fix && (c.status === 'FAIL' || c.status === 'WARN')) lines.push(`        → ${c.fix}`);
  }
  const count = (s: Status) => r.checks.filter((c) => c.status === s).length;
  lines.push('', `${count('PASS')} passed, ${count('WARN')} warnings, ${count('FAIL')} failed, ${count('SKIPPED')} skipped`);
  if (!r.production) lines.push('Production checks were skipped. Run with --production on the workstation before going live.');
  return lines.join('\n');
}
