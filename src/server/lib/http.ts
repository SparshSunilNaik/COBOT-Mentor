import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ZodType } from 'zod';
import { TELEMETRY_FIELD_NAMES } from '../../shared/roles';

export type ErrorCode =
  | 'bad_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'csrf_failed'
  | 'server_misconfigured'
  | 'mentor_unavailable'
  | 'mentor_busy'
  | 'mentor_timeout'
  | 'mentor_invalid_output'
  | 'request_cancelled'
  | 'internal';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  csrf_failed: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  server_misconfigured: 500,
  mentor_unavailable: 503,
  mentor_busy: 503,
  mentor_timeout: 504,
  mentor_invalid_output: 502,
  request_cancelled: 499,
  internal: 500,
};

export class ApiError extends HTTPException {
  constructor(
    public code: ErrorCode,
    message: string,
    public details?: unknown,
  ) {
    super(STATUS[code] as 400, { message });
  }
}

export const notFound = (what = 'Resource') => new ApiError('not_found', `${what} not found`);

export async function parseJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new ApiError('bad_request', 'Request body must be JSON');
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(
      'bad_request',
      'Some fields need attention',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

export function parseQuery<T>(c: Context, schema: ZodType<T>): T {
  const result = schema.safeParse(c.req.query());
  if (!result.success) throw new ApiError('bad_request', 'Invalid query parameters');
  return result.data;
}

const FORBIDDEN = new Set<string>(TELEMETRY_FIELD_NAMES);

/**
 * Throws if a value destined for a student contains any internal telemetry field. This is a last line of defence:
 * student routes never query assessment tables in the first place.
 */
export function assertNoTelemetry(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoTelemetry(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN.has(k)) throw new Error(`Telemetry field "${k}" in student response at ${path}`);
      assertNoTelemetry(v, `${path}.${k}`);
    }
  }
}

export function studentJson<T>(c: Context, payload: T, status: 200 | 201 = 200) {
  assertNoTelemetry(payload);
  return c.json(payload as object, status);
}

/**
 * Best-effort background work on the long-running Node server (the promise keeps running after the response).
 * Never used for anything that must complete: durable work goes through the assessment_jobs table.
 */
export function runInBackground(_c: Context, promise: Promise<unknown>) {
  promise.catch((err: unknown) => {
    console.error(JSON.stringify({ level: 'warn', msg: 'background task failed', error: err instanceof Error ? err.message : String(err) }));
  });
}

export const parseJsonArray =(value: string | null | undefined): string[] => {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};
