// Backs up and deletes the LOCAL database, re-applies migrations and re-seeds synthetic data. Refuses in production.
import { cli, ensureEnvFile } from './lib.mjs';

ensureEnvFile();
cli('reset', '--yes');
