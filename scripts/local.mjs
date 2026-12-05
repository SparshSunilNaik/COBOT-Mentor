// One command to run COBOT Mentor locally in the real Cloudflare runtime (workerd + local D1):
//   npm run local          → http://localhost:8788
// Steps: .dev.vars → migrations → seed (first run) → production build → wrangler pages dev.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PERSIST, ROOT, ensureDevVars, localUserCount, log, migrateLocal, run, start } from './lib.mjs';

if (!existsSync(path.join(ROOT, 'node_modules'))) {
  log('Installing dependencies...');
  run('npm', ['install']);
}
ensureDevVars();
migrateLocal();
if (localUserCount() === 0) run('node', ['scripts/seed-local.mjs']);
log('Building the web app...');
run('npx', ['vite', 'build', '--logLevel', 'warn']);
log('Starting Cloudflare Pages runtime at http://localhost:8788  (Ctrl+C to stop)');
const child = start('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', '8788', '--persist-to', PERSIST, '--show-interactive-dev-session=false'], 'pages', 33);
child.on('exit', (code) => process.exit(code ?? 0));
