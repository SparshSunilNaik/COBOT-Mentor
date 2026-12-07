// Hot-reload development: Vite (http://localhost:5173) proxies /api to the Node server (http://127.0.0.1:8787),
// which restarts on source changes (tsx watch).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, cli, ensureEnvFile, log, run, start } from './lib.mjs';

ensureEnvFile();
cli('migrate');
cli('seed');
if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) run('npx', ['vite', 'build', '--logLevel', 'warn']);

log('API → http://127.0.0.1:8787   Web (hot reload) → http://localhost:5173');
const api = start('npx', ['tsx', 'watch', '--clear-screen=false', 'src/server/node.ts'], 'api', 33, {
  ALLOWED_DEV_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
});
const web = start('npx', ['vite', '--port', '5173', '--strictPort'], 'web', 36);
const stop = () => {
  api.kill();
  web.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
api.on('exit', stop);
web.on('exit', stop);
