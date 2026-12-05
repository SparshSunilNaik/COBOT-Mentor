// Starts an isolated runtime for Playwright: fresh local D1 under .wrangler/e2e-state, migrations, synthetic seed,
// production build, then `wrangler pages dev` on port 8790. Never touches the normal local database.
import { rmSync } from 'node:fs';
import path from 'node:path';

process.env.COBOT_PERSIST = '.wrangler/e2e-state';
const { PERSIST, ROOT, migrateLocal, run, start, log } = await import('./lib.mjs');

rmSync(path.join(ROOT, PERSIST), { recursive: true, force: true });
migrateLocal();
run('node', ['scripts/seed-local.mjs', '--force'], { env: { COBOT_PERSIST: PERSIST } });
run('npx', ['vite', 'build', '--logLevel', 'warn']);
log('E2E runtime on http://localhost:8790');
const child = start(
  'npx',
  ['wrangler', 'pages', 'dev', 'dist', '--port', '8790', '--persist-to', PERSIST, '--show-interactive-dev-session=false', '--binding', 'SESSION_SECRET=e2e-only-secret-value-0123456789abcdef'],
  'e2e',
  35,
);
child.on('exit', (code) => process.exit(code ?? 0));
