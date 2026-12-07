import type { Role } from '../shared/roles';
import type { OllamaClient } from './ai/ollama';
import type { SqlDatabase } from './db/sqlite';

/** Runtime environment handed to every request (see config.ts for how it is built from process.env). */
export interface Env {
  DB: SqlDatabase;
  AI: OllamaClient;
  APP_ENV: 'development' | 'test' | 'production';
  SESSION_SECRET?: string | undefined;
  /** Browser-facing origin in production, e.g. https://cobot.example.edu (required behind a reverse proxy). */
  PUBLIC_ORIGIN?: string | undefined;
  ALLOWED_DEV_ORIGINS?: string | undefined;
  /** Trust X-Real-IP from the local reverse proxy. Only enable when the app listens on loopback behind the proxy. */
  TRUST_PROXY?: string | undefined;
  MENTOR_DAILY_TURNS_PER_STUDENT?: string | undefined;
  ASSESSMENT_TRIGGER_MESSAGES?: string | undefined;
  ASSESSMENT_MILESTONE_MIN_MESSAGES?: string | undefined;
  ASSESSMENT_MAX_ATTEMPTS?: string | undefined;
  ASSESSMENT_INTERVAL_MS?: string | undefined;
  ASSESSMENT_ENABLED?: string | undefined;
  /** The Node request (for the socket's remote address); absent in tests. */
  incoming?: { socket: { remoteAddress?: string | undefined } };
}

export interface SessionUser {
  id: string;
  departmentId: string;
  email: string;
  name: string;
  role: Role;
  title: string | null;
}

export interface AppVariables {
  requestId: string;
  ipHash: string;
  user: SessionUser | null;
  sessionId: string | null;
  csrfToken: string | null;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };

export const isProduction = (env: Pick<Env, 'APP_ENV'>) => env.APP_ENV === 'production';
