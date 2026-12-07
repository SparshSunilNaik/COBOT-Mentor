// Isolated runtime for Playwright: fresh SQLite database under .e2e/, synthetic seed, production web build and server
// bundle, a deterministic mock Ollama, and the bundled Node server on 127.0.0.1:8790. Never touches data/cobot.db.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { startMockOllama } from '../tests/support/mock-ollama';

const isWin = process.platform === 'win32';
const mock = await startMockOllama();
rmSync('.e2e', { recursive: true, force: true });
mkdirSync('.e2e', { recursive: true });

const env = {
  ...process.env,
  APP_ENV: 'development',
  HOST: '127.0.0.1',
  PORT: '8790',
  DATABASE_PATH: '.e2e/cobot-e2e.db',
  BACKUP_DIR: '.e2e/backups',
  SESSION_SECRET: 'e2e-only-session-secret-0123456789abcdef',
  OLLAMA_BASE_URL: mock.url,
  OLLAMA_MENTOR_MODEL: 'mentor-mock',
  OLLAMA_ASSESSMENT_MODEL: 'assessor-mock',
  // Poll quickly so the browser suite can watch a review be processed end to end.
  ASSESSMENT_INTERVAL_MS: '2000',
};

function run(cmd: string, args: string[]) {
  const res = spawnSync(isWin ? [cmd, ...args].join(' ') : cmd, isWin ? [] : args, { stdio: 'inherit', shell: isWin, env });
  if (res.status !== 0) {
    console.error(`e2e setup failed: ${cmd} ${args.join(' ')}`);
    process.exit(res.status ?? 1);
  }
}

run('npx', ['tsx', 'src/server/cli.ts', 'migrate', '--no-backup']);
run('npx', ['tsx', 'src/server/cli.ts', 'seed', '--force']);
run('npx', ['vite', 'build', '--logLevel', 'warn']);
run('node', ['scripts/build-server.mjs']);

const server = spawn(process.execPath, ['dist-server/server.mjs'], { stdio: 'inherit', env });
const stop = () => {
  server.kill();
  void mock.close().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => void mock.close().then(() => process.exit(code ?? 0)));
