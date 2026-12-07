// One command to run COBOT Mentor locally (Windows, macOS, Linux):
//   npm run local          → http://127.0.0.1:8787
// Steps: .env → migrations (with a backup first when the database exists) → demo seed (first run only, never in
// production) → web build → server bundle → start the same Node server that production runs.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, cli, ensureEnvFile, log, run, start } from './lib.mjs';

if (!existsSync(path.join(ROOT, 'node_modules'))) {
  log('Installing dependencies...');
  run('npm', ['install']);
}
ensureEnvFile();
cli('migrate');
cli('seed');
log('Building the web app and server...');
run('npx', ['vite', 'build', '--logLevel', 'warn']);
run('node', ['scripts/build-server.mjs']);
log('Starting COBOT Mentor at http://127.0.0.1:8787  (Ctrl+C to stop)');
const child = start('node', ['--enable-source-maps', 'dist-server/server.mjs'], 'server', 33);
const stop = () => child.kill('SIGINT');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
