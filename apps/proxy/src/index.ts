import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { AppError, RateLimitError, type Env } from './types';
import { createApiRouter, type RouteDependencies } from './routes/api';
import { createTriggerRouter, type TriggerRouteDependencies } from './routes/triggerRoutes';
import { evaluateActiveAlertsAndPush, type AlertEvaluationOptions } from './services/alerts';
import {
  gradePendingPredictions,
  lockScheduledPredictions,
  type TrackRecordOptions,
} from './services/trackRecord';

export function createApp(deps: RouteDependencies & TriggerRouteDependencies = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86400,
    }),
  );

  app.route('/', createApiRouter(deps));
  const triggerOpts =
    deps.triggerOpts ??
    (deps.coingeckoOpts?.fetchFn ? { fetchFn: deps.coingeckoOpts.fetchFn } : undefined);
  app.route('/', createTriggerRouter(triggerOpts));

  app.notFound((c) => {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: `Route ${c.req.method} ${c.req.path} not found`,
      },
      404,
    );
  });

  app.onError((err, c) => {
    if (err instanceof RateLimitError) {
      c.header('Retry-After', String(err.retryAfterSeconds));
      return c.json(
        {
          error: err.code,
          message: err.message,
          retryAfterSeconds: err.retryAfterSeconds,
        },
        429,
      );
    }

    if (err instanceof AppError) {
      return c.json(
        {
          error: err.code,
          message: err.message,
          ...(err.details ?? {}),
        },
        err.status as ContentfulStatusCode,
      );
    }

    console.error('Unhandled proxy error:', err instanceof Error ? err.message : String(err));
    return c.json(
      {
        error: 'INTERNAL_ERROR',
        message: 'Unexpected proxy error',
      },
      500,
    );
  });

  return app;
}

export async function runScheduledMaintenance(
  env: Env,
  opts: AlertEvaluationOptions & TrackRecordOptions = {},
) {
  const [alerts, graded, locked] = await Promise.allSettled([
    evaluateActiveAlertsAndPush(env, opts),
    gradePendingPredictions(env, opts),
    lockScheduledPredictions(env, opts),
  ]);

  return { alerts, graded, locked };
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledMaintenance(env));
  },
};
