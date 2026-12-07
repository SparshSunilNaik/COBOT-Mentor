import { serve } from '@hono/node-server';
import { startAssessmentEngine } from './assessment/engine';
import { buildEnv, loadDotEnv, openDatabase, productionDatabaseProblems, productionProblems, serverConfig } from './config';
import { appliedMigrations, readMigrations } from './db/migrate';
import { createSite, log } from './site';

/**
 * COBOT Mentor HTTP server (Windows and Linux). Serves the API and the built web app on one origin.
 * Binds to 127.0.0.1 by default: in production a reverse proxy on the same host terminates HTTPS.
 */

loadDotEnv();
const problems = productionProblems(process.env);
if (problems.length) {
  for (const p of problems) log('error', 'configuration', { problem: p });
  process.exit(1);
}

const cfg = serverConfig();
const db = openDatabase(cfg.databasePath);

const pending = readMigrations().filter((m) => !appliedMigrations(db).has(m.name));
if (pending.length) {
  log('error', 'database has unapplied migrations; run `npm run db:migrate` (or the container entrypoint)', {
    pending: pending.map((m) => m.name),
  });
  process.exit(1);
}

const dbProblems = productionDatabaseProblems(db, process.env);
if (dbProblems.length) {
  for (const p of dbProblems) log('error', 'configuration', { problem: p });
  process.exit(1);
}

const env = buildEnv(db);
if (env.AI.configurationError) log('warn', 'ollama configuration rejected', { reason: env.AI.configurationError });
const handle = createSite(cfg.staticDir);
const assessment = startAssessmentEngine(env);

const server = serve({ fetch: (req, node) => handle(req, { ...env, incoming: node.incoming }), hostname: cfg.host, port: cfg.port }, (info) => {
  log('info', 'server started', { url: `http://${cfg.host}:${info.port}`, env: env.APP_ENV, database: cfg.databasePath });
  void env.AI.status(true).then((s) =>
    log(s.state === 'ready' ? 'info' : 'warn', 'mentor model server', { state: s.state, mentorModel: s.mentorModel.name, available: s.mentorModel.available }),
  );
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'shutting down', { signal });
  void assessment.stop();
  server.close(() => {
    db.close();
    log('info', 'shutdown complete');
    process.exit(0);
  });
  // Stop accepting keep-alive traffic, give in-flight mentor turns a grace period, then cancel them.
  (server as unknown as { closeIdleConnections?: () => void }).closeIdleConnections?.();
  setTimeout(() => env.AI.abortAll(), 15_000).unref();
  setTimeout(() => {
    log('warn', 'forced shutdown after timeout');
    db.close();
    process.exit(1);
  }, 25_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
