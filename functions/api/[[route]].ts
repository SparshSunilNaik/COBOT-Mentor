import { app } from '../../src/server/app';
import type { Env } from '../../src/server/env';

/**
 * Cloudflare Pages Function entry for every /api/* request.
 * Calls Hono's fetch handler directly (the hono/cloudflare-pages adapter is deprecated).
 */
export const onRequest: PagesFunction<Env> = (context) =>
  app.fetch(context.request, context.env, {
    waitUntil: context.waitUntil.bind(context),
    passThroughOnException: context.passThroughOnException.bind(context),
    props: {},
  } as unknown as ExecutionContext);
