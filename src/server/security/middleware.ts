import type { MiddlewareHandler } from 'hono';
import { getDb } from '../db/client';
import { isProduction, type AppEnv } from '../env';
import { sha256Hex, timingSafeEqualString, uuid } from '../lib/crypto';
import { ApiError } from '../lib/http';
import type { Role } from '../../shared/roles';
import { loadSession } from './session';

/** Security headers for every API response. Static asset headers live in public/_headers. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set('Cache-Control', 'no-store');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Frame-Options', 'DENY');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('X-Request-Id', c.get('requestId'));
  if (isProduction(c.env)) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
};

/** Request id, configuration sanity and a salted client fingerprint (never the raw IP). */
export const requestContext: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('requestId', uuid());
  if (isProduction(c.env) && (!c.env.SESSION_SECRET || c.env.SESSION_SECRET.length < 32)) {
    throw new ApiError('server_misconfigured', 'Server configuration is incomplete');
  }
  const ip = clientIp(c);
  c.set('ipHash',(await sha256Hex(`${c.env.SESSION_SECRET ?? 'cobot-dev-only'}|${ip}`)).slice(0, 32));
  c.set('user', null);
  c.set('sessionId', null);
  c.set('csrfToken', null);
  await next();
};

export const attachSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await loadSession(getDb(c.env.DB), c);
  if (session) {
    c.set('user', session.user);
    c.set('sessionId', session.sessionId);
    c.set('csrfToken', session.csrfToken);
  }
  await next();
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Client address for rate limiting and audit hashing. The proxy-supplied X-Real-IP is only trusted when the operator
 * says the app sits behind a local reverse proxy (TRUST_PROXY=true); otherwise the socket address is used.
 */
function clientIp(c: Parameters<MiddlewareHandler<AppEnv>>[0]): string {
  if (c.env.TRUST_PROXY === 'true') {
    const real = c.req.header('x-real-ip');
    if (real) return real.trim();
  }
  return c.env.incoming?.socket.remoteAddress ?? 'local';
}

function allowedOrigins(c: Parameters<MiddlewareHandler<AppEnv>>[0]): Set<string> {
  // Behind a TLS-terminating reverse proxy the app sees http://; PUBLIC_ORIGIN is what browsers actually send.
  const origins = new Set<string>();
  if (c.env.PUBLIC_ORIGIN) origins.add(c.env.PUBLIC_ORIGIN.replace(/\/$/, ''));
  if (!isProduction(c.env)) origins.add(new URL(c.req.url).origin);
  if (!isProduction(c.env) && c.env.ALLOWED_DEV_ORIGINS) {
    for (const o of c.env.ALLOWED_DEV_ORIGINS.split(',')) if (o.trim()) origins.add(o.trim());
  }
  return origins;
}

/**
 * CSRF defence for state-changing requests:
 *  1. Origin (or Referer) must match this site.
 *  2. Authenticated requests must carry the session's synchronizer token in X-CSRF-Token.
 */
export const csrfProtection: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();

  const origin = c.req.header('origin') ?? (c.req.header('referer') ? new URL(c.req.header('referer')!).origin : null);
  if (!origin || !allowedOrigins(c).has(origin)) {
    throw new ApiError('csrf_failed', 'Request origin was not accepted');
  }

  const expected = c.get('csrfToken');
  if (expected) {
    const provided = c.req.header('x-csrf-token') ?? '';
    if (!timingSafeEqualString(provided, expected)) {
      throw new ApiError('csrf_failed', 'Security token missing or expired. Reload the page and try again.');
    }
  }
  await next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) throw new ApiError('unauthenticated', 'Sign in to continue');
  await next();
};

export const requireRole =
  (...roles: Role[]): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const user = c.get('user');
    if (!user) throw new ApiError('unauthenticated', 'Sign in to continue');
    if (!roles.includes(user.role)) throw new ApiError('forbidden', 'This area is not available to your role');
    await next();
  };
