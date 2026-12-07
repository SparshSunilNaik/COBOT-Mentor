import { readFileSync } from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app';
import type { AppEnv, Env } from './env';
import { isProduction } from './env';

/** Security headers for the HTML shell and static assets (previously public/_headers on Pages). */
export const STATIC_SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}

/**
 * The whole site: /api/* goes to the Hono API (unchanged from Phase 1); everything else is the built SPA with an
 * index.html fallback for client-side routes.
 */
export function createSite(staticDir: string) {
  const api = createApp();
  const site = new Hono<AppEnv>();
  const root = path.resolve(staticDir);
  let indexHtml: string | null = null;
  const loadIndex = () => (indexHtml ??= readFileSync(path.join(root, 'index.html'), 'utf8'));

  site.use('*', async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(STATIC_SECURITY_HEADERS)) c.res.headers.set(k, v);
    if (isProduction(c.env)) c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (c.req.path.startsWith('/assets/')) c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    else c.res.headers.set('Cache-Control', 'no-cache');
  });
  site.use('*', serveStatic({ root: path.relative(process.cwd(), root) || '.' }));
  site.get('*', (c) => {
    if (path.extname(c.req.path)) return c.text('Not found', 404);
    try {
      return c.html(loadIndex());
    } catch {
      return c.text('The web app has not been built. Run `npm run build`.', 503);
    }
  });

  return async (req: Request, env: Env): Promise<Response> => {
    const url = new URL(req.url);
    const started = performance.now();
    const res = url.pathname === '/api' || url.pathname.startsWith('/api/') ? await api.fetch(req, env) : await site.fetch(req, env);
    if (url.pathname.startsWith('/api/')) {
      log(res.status >= 500 ? 'error' : 'info', 'request', {
        method: req.method,
        path: url.pathname,
        status: res.status,
        ms: Math.round(performance.now() - started),
        requestId: res.headers.get('x-request-id'),
      });
    }
    return res;
  };
}
