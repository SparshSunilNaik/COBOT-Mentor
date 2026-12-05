// Hot-reload development: Vite (http://localhost:5173) proxies /api to wrangler pages dev (http://localhost:8788).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PERSIST, ROOT, ensureDevVars, localUserCount, log, migrateLocal, run, start } from './lib.mjs';

ensureDevVars();
migrateLocal();
if (localUserCount() === 0) run('node', ['scripts/seed-local.mjs']);
if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) run('npx', ['vite', 'build', '--logLevel', 'warn']);

log('API runtime → http://localhost:8788   Web (hot reload) → http://localhost:5173');
const api = start('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', '8788', '--persist-to', PERSIST, '--show-interactive-dev-session=false'], 'api', 33);
const web = start('npx', ['vite', '--port', '5173', '--strictPort'], 'web', 36);
const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
api.on('exit', stop);
web.on('exit', stop);
