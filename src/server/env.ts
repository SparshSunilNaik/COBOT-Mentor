import type { Role } from '../shared/roles';

/** Bindings and variables available to the Pages Function (see wrangler.jsonc and .dev.vars). */
export interface Env {
  DB: D1Database;
  AI?: Ai;
  APP_ENV: 'development' | 'test' | 'preview' | 'production';
  SESSION_SECRET?: string;
  ALLOWED_DEV_ORIGINS?: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  AI_PROVIDER_ORDER?: string;
  AI_APPROVED_PROVIDERS?: string;
  AI_WORKERS_ENABLED?: string;
  AI_MENTOR_MODEL_GROQ?: string;
  AI_ASSESSMENT_MODEL_GROQ?: string;
  AI_MENTOR_MODEL_WORKERS?: string;
  AI_ASSESSMENT_MODEL_WORKERS?: string;
  AI_MENTOR_MODEL_GEMINI?: string;
  AI_ASSESSMENT_MODEL_GEMINI?: string;
  AI_DAILY_TOKEN_BUDGET_MENTOR?: string;
  AI_DAILY_TOKEN_BUDGET_ASSESSMENT?: string;
  ASSESSMENT_TRIGGER_MESSAGES?: string;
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

export const isProduction = (env: Env) => env.APP_ENV === 'production' || env.APP_ENV === 'preview';
