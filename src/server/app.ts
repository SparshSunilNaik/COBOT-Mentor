import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './env';
import { isProduction } from './env';
import { ApiError } from './lib/http';
import { authRoutes } from './routes/auth';
import { facultyRoutes } from './routes/faculty';
import { hodRoutes } from './routes/hod';
import { metaRoutes } from './routes/meta';
import { studentRoutes } from './routes/student';
import { attachSession, csrfProtection, requestContext, securityHeaders } from './security/middleware';
import { hitRateLimit, RULES } from './security/rateLimit';

export function createApp() {
  const app = new Hono<AppEnv>().basePath('/api');

  app.use('*', requestContext);
  app.use('*', securityHeaders);
  app.use(
    '*',
    bodyLimit({
      maxSize: 64 * 1024,
      onError: () => {
        throw new ApiError('bad_request', 'Request body is too large');
      },
    }),
  );
  app.use('*', attachSession);
  app.use('*', csrfProtection);
  app.use('*', async (c, next) => {
    const user = c.get('user');
    if (user && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      await hitRateLimit(c.env.DB, RULES.mutation, user.id);
    }
    await next();
  });

  app.route('/meta', metaRoutes);
  app.route('/auth', authRoutes);
  app.route('/hod', hodRoutes);
  app.route('/faculty', facultyRoutes);
  app.route('/student', studentRoutes);

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Endpoint not found' } }, 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      const body: Record<string, unknown> = { code: err.code, message: err.message };
      if (err.details !== undefined) body.details = err.details;
      if (err.code === 'rate_limited') {
        const retry = (err.details as { retryAfter?: number } | undefined)?.retryAfter;
        if (retry) c.header('Retry-After', String(retry));
      }
      return c.json({ error: body }, err.status);
    }
    if (err instanceof HTTPException) {
      return c.json({ error: { code: 'bad_request', message: err.message } }, err.status);
    }
    console.error(JSON.stringify({ level: 'error', requestId: c.get('requestId'), message: String(err) }));
    return c.json(
      {
        error: {
          code: 'internal',
          message: 'Something went wrong on the server. Try again; if it keeps happening, contact your administrator.',
          ...(isProduction(c.env) ? {} : { debug: String(err) }),
        },
      },
      500,
    );
  });

  return app;
}

export const app = createApp();
