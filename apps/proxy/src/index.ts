import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { AppError, RateLimitError, type Env } from './types';
import { createApiRouter, type RouteDependencies } from './routes/api';
import { createTriggerRouter, type TriggerRouteDependencies } from './routes/triggerRoutes';
import { evaluateActiveAlertsAndPush, type AlertEvaluationOptions } from './services/alerts';
import {
  SOLANA_ACTION_HEADERS,
  isSolanaActionPath,
  setSolanaActionHeadersOnResponse,
} from './services/blinks';
import {
  gradePendingPredictions,
  lockScheduledPredictions,
  type TrackRecordOptions,
} from './services/trackRecord';
import {
  createPreloadedTrainPoolProvider,
  warmTrainSegmentPools,
  type TrainServiceOptions,
} from './services/train';

const defaultPreloadedTrainPoolProvider = createPreloadedTrainPoolProvider();

export function createApp(deps: RouteDependencies & TriggerRouteDependencies = {}) {
  const app = new Hono<{ Bindings: Env }>();

  const applySolanaActionHeaders = async (
    c: {
      header: (name: string, value: string) => void;
      body: (data: null, status: 204) => Response;
      req: { method: string };
      res: Response;
    },
    next: () => Promise<void>,
  ) => {
    for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
      c.header(key, val);
    }
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
    c.res = setSolanaActionHeadersOnResponse(c.res);
  };

  app.use('/actions.json', applySolanaActionHeaders);
  app.use('/api/actions/*', applySolanaActionHeaders);

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Alert-Token'],
      maxAge: 86400,
    }),
  );

  const resolvedDeps: RouteDependencies =
    !deps.trainOpts?.poolProvider && !deps.coingeckoOpts?.fetchFn
      ? {
          ...deps,
          trainOpts: {
            ...deps.trainOpts,
            poolProvider: defaultPreloadedTrainPoolProvider,
          },
        }
      : deps;

  app.route('/', createApiRouter(resolvedDeps));
  const triggerOpts =
    deps.triggerOpts ??
    (deps.coingeckoOpts?.fetchFn ? { fetchFn: deps.coingeckoOpts.fetchFn } : undefined);
  app.route('/', createTriggerRouter(triggerOpts));

  app.notFound((c) => {
    if (isSolanaActionPath(c.req.path)) {
      for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
        c.header(key, val);
      }
    }
    return c.json(
      {
        error: 'NOT_FOUND',
        message: `Route ${c.req.method} ${c.req.path} not found`,
      },
      404,
    );
  });

  app.onError((err, c) => {
    if (isSolanaActionPath(c.req.path)) {
      for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
        c.header(key, val);
      }
    }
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
  opts: AlertEvaluationOptions & TrackRecordOptions & TrainServiceOptions = {},
) {
  const alertsPromise = Promise.allSettled([evaluateActiveAlertsAndPush(env, opts)]).then(
    ([res]) => res,
  );

  // Sequence ledger RMW operations: grade pending predictions FIRST, then batch-lock new predictions.
  const ledgerPromise = (async () => {
    const [graded] = await Promise.allSettled([gradePendingPredictions(env, opts)]);
    const [locked] = await Promise.allSettled([lockScheduledPredictions(env, opts)]);
    return { graded, locked };
  })();

  const trainWarmOpts: AlertEvaluationOptions & TrackRecordOptions & TrainServiceOptions =
    !opts.poolProvider && !opts.fetchFn
      ? { ...opts, poolProvider: defaultPreloadedTrainPoolProvider }
      : opts;

  const trainPoolsPromise = Promise.allSettled([
    warmTrainSegmentPools(env, trainWarmOpts),
  ]).then(([res]) => res);

  const [alerts, { graded, locked }, trainPools] = await Promise.all([
    alertsPromise,
    ledgerPromise,
    trainPoolsPromise,
  ]);

  return { alerts, graded, locked, trainPools };
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledMaintenance(env));
  },
};
