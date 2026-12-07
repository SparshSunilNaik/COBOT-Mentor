// Shared helpers for local scripts. Cross-platform (Windows PowerShell, cmd, Git Bash, macOS, Linux).
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

export function log(msg) {
  console.log(`\x1b[33m[cobot]\x1b[0m ${msg}`);
}

function spawnArgs(cmd, args) {
  // On Windows, npx/npm are .cmd shims and need a shell; quote arguments that contain spaces.
  return isWin ? [[cmd, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' '), []] : [cmd, args];
}

/** Run a command synchronously; exits the process on failure. */
export function run(cmd, args, opts = {}) {
  const [c, a] = spawnArgs(cmd, args);
  const res = spawnSync(c, a, {
    cwd: ROOT,
    stdio: opts.capture ? 'pipe' : 'inherit',
    shell: isWin,
    encoding: 'utf8',
    env: { ...process.env, ...opts.env },
  });
  if (res.status !== 0 && !opts.allowFail) {
    if (opts.capture) console.error(res.stdout, res.stderr);
    console.error(`\nCommand failed: ${cmd} ${args.join(' ')}`);
    process.exit(res.status ?? 1);
  }
  return res;
}

/** Start a long-running child process with prefixed output. */
export function start(cmd, args, label, color = 36, env = {}) {
  const [c, a] = spawnArgs(cmd, args);
  const child = spawn(c, a, { cwd: ROOT, shell: isWin, env: { ...process.env, FORCE_COLOR: '1', ...env } });
  const prefix = `\x1b[${color}m[${label}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on('data', (d) => {
      for (const line of d.toString().split(/\r?\n/)) if (line.trim()) out.write(prefix + line + '\n');
    });
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  return child;
}

/** Creates .env from .env.example on first run, with a random SESSION_SECRET. Never overwrites an existing .env. */
export function ensureEnvFile() {
  const target = path.join(ROOT, '.env');
  if (existsSync(target)) return;
  const example = readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  writeFileSync(target, example.replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${randomBytes(32).toString('base64url')}`));
  log('Created .env from .env.example (set OLLAMA_MENTOR_MODEL there to enable live mentoring).');
}

/** Runs the operations CLI from source (tsx), e.g. cli('migrate'). */
export function cli(...args) {
  run('npx', ['tsx', 'src/server/cli.ts', ...args]);
}
