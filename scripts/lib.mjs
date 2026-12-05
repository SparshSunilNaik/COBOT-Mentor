// Shared helpers for local scripts. Cross-platform (Windows PowerShell, cmd, Git Bash, macOS, Linux).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PERSIST = process.env.COBOT_PERSIST ?? '.wrangler/state';
export const DB_NAME = 'cobot-db';
const isWin = process.platform === 'win32';

export function log(msg) {
  console.log(`\x1b[33m[cobot]\x1b[0m ${msg}`);
}

/** Run a command synchronously; exits the process on failure. */
export function run(cmd, args, opts = {}) {
  const res = spawnSync(isWin ? [cmd, ...args].join(' ') : cmd, isWin ? [] : args, { cwd: ROOT, stdio: opts.capture ? 'pipe' : 'inherit', shell: isWin, encoding: 'utf8', env: { ...process.env, CI: '1', ...opts.env } });
  if (res.status !== 0 && !opts.allowFail) {
    if (opts.capture) console.error(res.stdout, res.stderr);
    console.error(`\nCommand failed: ${cmd} ${args.join(' ')}`);
    process.exit(res.status ?? 1);
  }
  return res;
}

export function start(cmd, args, label, color = 36) {
  const child = spawn(isWin ? [cmd, ...args].join(' ') : cmd, isWin ? [] : args, { cwd: ROOT, shell: isWin, env: { ...process.env, FORCE_COLOR: '1' } });
  const prefix = `\x1b[${color}m[${label}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on('data', (d) => {
      for (const line of d.toString().split(/\r?\n/)) if (line.trim()) out.write(prefix + line + '\n');
    });
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  return child;
}

export function ensureDevVars() {
  const target = path.join(ROOT, '.dev.vars');
  if (existsSync(target)) return;
  const example = readFileSync(path.join(ROOT, '.dev.vars.example'), 'utf8');
  const secret = randomBytes(32).toString('base64url');
  writeFileSync(target, example.replace('change-me-to-a-long-random-string', secret));
  log('Created .dev.vars from .dev.vars.example (add GROQ_API_KEY there for live mentoring in Phase 2).');
}

export function migrateLocal() {
  log('Applying D1 migrations to the local database...');
  run('npx', ['wrangler', 'd1', 'migrations', 'apply', DB_NAME, '--local', '--persist-to', PERSIST], { capture: true });
}

export function localUserCount() {
  const res = run(
    'npx',
    ['wrangler', 'd1', 'execute', DB_NAME, '--local', '--persist-to', PERSIST, '--json', '--command', isWin ? '"SELECT COUNT(*) AS n FROM users"' : 'SELECT COUNT(*) AS n FROM users'],
    { capture: true, allowFail: true },
  );
  try {
    const parsed = JSON.parse(res.stdout);
    return parsed[0].results[0].n;
  } catch {
    return 0;
  }
}
