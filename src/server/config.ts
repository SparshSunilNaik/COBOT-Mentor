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
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Production misconfigurations that must stop the server from starting. */
export function productionProblems(e: Record<string, string | undefined>): string[] {
  if (e.APP_ENV !== 'production') return [];
  const problems: string[] = [];
  if (!e.SESSION_SECRET || e.SESSION_SECRET.length < 32) problems.push('SESSION_SECRET must be at least 32 characters');
  if (!e.PUBLIC_ORIGIN || !/^https:\/\//.test(e.PUBLIC_ORIGIN)) problems.push('PUBLIC_ORIGIN must be the https:// origin users open');
  if (e.ALLOWED_DEV_ORIGINS) problems.push('ALLOWED_DEV_ORIGINS must not be set in production');
  return problems;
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
  };
}

export function openDatabase(path: string) {
  return new SqlDatabase(path);
}
