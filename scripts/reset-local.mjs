// Deletes the LOCAL D1 state, re-applies migrations and re-seeds synthetic data.
import { rmSync } from 'node:fs';
import path from 'node:path';
import { PERSIST, ROOT, log, migrateLocal, run } from './lib.mjs';

const d1Dir = path.join(ROOT, PERSIST, 'v3', 'd1');
log(`Removing local D1 state at ${d1Dir}`);
rmSync(d1Dir, { recursive: true, force: true });
migrateLocal();
run('node', ['scripts/seed-local.mjs', '--force']);
