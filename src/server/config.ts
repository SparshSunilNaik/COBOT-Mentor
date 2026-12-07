import { existsSync } from 'node:fs';
import { OllamaClient, ollamaConfigFromEnv } from './ai/ollama';
import { SqlDatabase } from './db/sqlite';
import type { Env } from './env';

export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
  staticDir: string;
}

/** Loads .env (if present) into process.env without overriding values that are already set. */
export function loadDotEnv(file = '.env') {
  if (!existsSync(file)) return;
  try {
    process.loadEnvFile(file);
  } catch (e) {
    // Under systemd the variables come from EnvironmentFile; a .env the service user may not read is not an error.
    if ((e as NodeJS.ErrnoException).code !== 'EACCES' && (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
  }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/** Production misconfigurations that must stop the server from starting. Values are never echoed. */
export function productionProblems(e: Record<string, string | undefined>): string[] {
  if (e.APP_ENV !== 'production') return [];
  const problems: string[] = [];
  const secret = e.SESSION_SECRET ?? '';
  if (secret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters');
  else if (new Set(secret).size < 12 || /change.?me|example|secret|password|placeholder/i.test(secret))
    problems.push('SESSION_SECRET looks like a placeholder; generate a random value');
  if (!e.PUBLIC_ORIGIN || !/^https:\/\/[^/]+$/.test(e.PUBLIC_ORIGIN.replace(/\/$/, ''))) problems.push('PUBLIC_ORIGIN must be the https:// origin users open');
  if (e.ALLOWED_DEV_ORIGINS) problems.push('ALLOWED_DEV_ORIGINS must not be set in production');
  if (e.DEMO_PASSWORD) problems.push('DEMO_PASSWORD must not be set in production (demo accounts are development-only)');
  if (e.OLLAMA_ALLOW_NONLOCAL === 'true') problems.push('OLLAMA_ALLOW_NONLOCAL must not be enabled in production; reach Ollama over loopback or a private network');
  const host = e.HOST || '127.0.0.1';
  if (!LOOPBACK.has(host) && e.ALLOW_NON_LOOPBACK_BIND !== 'true')
    problems.push('HOST must be a loopback address in production (the reverse proxy is the only public entry point)');
  if (e.TRUST_PROXY === 'true' && !LOOPBACK.has(host)) problems.push('TRUST_PROXY=true requires the server to listen on loopback behind the proxy');
  return problems;
}

/** Database contents that must not exist in production: the synthetic demo accounts. */
export function productionDatabaseProblems(db: SqlDatabase, e: Record<string, string | undefined>): string[] {
  if (e.APP_ENV !== 'production') return [];
  const demo = db.handle.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.cobot.local'").get() as { n: number };
  return Number(demo.n) > 0 ? ['the database contains synthetic demo accounts; use a fresh database and create-hod for production'] : [];
}

export function serverConfig(e: Record<string, string | undefined> = process.env): ServerConfig {
  return {
    host: e.HOST || '127.0.0.1',
    port: Number(e.PORT || 8787),
    databasePath: e.DATABASE_PATH || 'data/cobot.db',
    staticDir: e.STATIC_DIR || 'dist',
  };
}

export function buildEnv(db: SqlDatabase, e: Record<string, string | undefined> = process.env): Env {
  const appEnv = (['development', 'test', 'production'] as const).find((v) => v === e.APP_ENV) ?? 'development';
  return {
    DB: db,
    AI: new OllamaClient(ollamaConfigFromEnv(e)),
    APP_ENV: appEnv,
    SESSION_SECRET: e.SESSION_SECRET,
    PUBLIC_ORIGIN: e.PUBLIC_ORIGIN,
    ALLOWED_DEV_ORIGINS: e.ALLOWED_DEV_ORIGINS,
    TRUST_PROXY: e.TRUST_PROXY,
    MENTOR_DAILY_TURNS_PER_STUDENT: e.MENTOR_DAILY_TURNS_PER_STUDENT,
    ASSESSMENT_TRIGGER_MESSAGES: e.ASSESSMENT_TRIGGER_MESSAGES,
    ASSESSMENT_MILESTONE_MIN_MESSAGES: e.ASSESSMENT_MILESTONE_MIN_MESSAGES,
    ASSESSMENT_MAX_ATTEMPTS: e.ASSESSMENT_MAX_ATTEMPTS,
    ASSESSMENT_INTERVAL_MS: e.ASSESSMENT_INTERVAL_MS,
    ASSESSMENT_ENABLED: e.ASSESSMENT_ENABLED,
  };
}

export function openDatabase(path: string) {
  return new SqlDatabase(path);
}
