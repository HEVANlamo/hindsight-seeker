import { Hono } from 'hono';
import {
  CreateWidgetPinRequestSchema,
  RecordPredictionRequestSchema,
  RegisterPushTokenRequestSchema,
  SeekerVerifyRequestSchema,
  TradeGuardRequestSchema,
  TradeSwapRequestSchema,
  TrainPredictRequestSchema,
  TrainSessionEndRequestSchema,
  TrainSessionIndicatorsRequestSchema,
  TrainSessionStartRequestSchema,
  TrainSessionStatusRequestSchema,
  getDefaultEnsembleArtifacts,
  isValidSolanaAddress,
  type HealthResponse,
  type TrainTimeframe,
} from '@tapcheck/shared';
import { AppError, resolveCoingeckoMode, type Env } from '../types';
import {
  getSolanaLongTailRadar,
  getTokenAudit,
  getWalletShield,
  searchSolanaTokens,
  type CoingeckoServiceOptions,
} from '../services/coingecko';
import {
  buildGuardedSwapTransaction,
  computeExitReality1k,
  computeTokenSpreadVsCoingecko,
  runTradeGuard,
} from '../services/jupiter';
import {
  issueSiwsNonce,
  verifySeekerWallet,
  type SeekerVerifyOptions,
} from '../services/seeker';
import {
  VALID_ALERT_METRICS,
  createWalletAlert,
  deleteWalletAlert,
  listWalletAlerts,
  registerPushToken,
  type ProxyAlertCondition,
  type ProxyAlertMetric,
  type ProxyCreateAlertRequest,
} from '../services/alerts';
import {
  getTrackRecord,
  recordUserPrediction,
  type TrackRecordOptions,
} from '../services/trackRecord';
import {
  relaySolanaRpc,
  type RpcCluster,
  type RpcRelayOptions,
} from '../services/rpc';
import { enforceKvIpRateLimit, CACHE_TTLS } from '../services/cache';
import {
  getHindsightDailyChallenge,
  getHindsightEndlessDeck,
  getHindsightMirror,
  type HindsightServiceOptions,
} from '../services/hindsight';
import {
  SUPPORTED_TRAIN_TIMEFRAMES,
  endTrainSession,
  getTrainPoolStatus,
  getTrainSessionIndicators,
  getTrainSessionStatus,
  getTrainUserStats,
  startTrainSession,
  submitTrainPrediction,
  type ExtendedTrainSessionStartRequest,
  type TrainServiceOptions,
} from '../services/train';
import {
  listWidgetPins,
  pinWidgetCoin,
  unpinWidgetCoin,
} from '../services/widgetPins';
import { getWalletTriage, type TriageServiceOptions } from '../services/triage';
import {
  SOLANA_ACTION_HEADERS,
  buildActionsJson,
  buildSellActionTransaction,
  getSellActionMetadata,
  setSolanaActionHeadersOnResponse,
  type BlinksServiceOptions,
} from '../services/blinks';
import {
  getTrackedOpportunities,
  type OpportunitiesServiceOptions,
} from '../services/opportunities';

export interface RouteDependencies {
  coingeckoOpts?: CoingeckoServiceOptions;
  seekerOpts?: SeekerVerifyOptions;
  rpcOpts?: RpcRelayOptions;
  hindsightOpts?: HindsightServiceOptions;
  trackRecordOpts?: TrackRecordOptions;
  triageOpts?: TriageServiceOptions;
  blinksOpts?: BlinksServiceOptions;
  opportunitiesOpts?: OpportunitiesServiceOptions;
  trainOpts?: TrainServiceOptions;
}

interface ValidationIssue {
  path: string[];
  message: string;
}

const ProxyCreateAlertRequestSchema = {
  safeParse(
    raw: unknown,
  ):
    | { success: true; data: ProxyCreateAlertRequest }
    | { success: false; error: { issues: ValidationIssue[] } } {
    const issues: ValidationIssue[] = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        success: false,
        error: { issues: [{ path: [], message: 'Alert payload must be a JSON object' }] },
      };
    }
    const obj = raw as Record<string, unknown>;

    const walletAddress =
      typeof obj.walletAddress === 'string' ? obj.walletAddress.trim() : '';
    if (!isValidSolanaAddress(walletAddress)) {
      issues.push({
        path: ['walletAddress'],
        message: 'Invalid Solana Base58 public key (expected 32 bytes)',
      });
    }

    const mint = typeof obj.mint === 'string' ? obj.mint.trim() : '';
    if (!isValidSolanaAddress(mint)) {
      issues.push({
        path: ['mint'],
        message: 'Invalid Solana Base58 public key (expected 32 bytes)',
      });
    }

    let symbol: string | undefined;
    if (obj.symbol !== undefined) {
      if (typeof obj.symbol !== 'string' || obj.symbol.length > 24) {
        issues.push({ path: ['symbol'], message: 'symbol must be a string up to 24 chars' });
      } else {
        symbol = obj.symbol;
      }
    }

    const metric = typeof obj.metric === 'string' ? obj.metric : '';
    if (!VALID_ALERT_METRICS.has(metric as ProxyAlertMetric)) {
      issues.push({
        path: ['metric'],
        message:
          'metric must be one of price_usd, liquidity_usd, risk_score, drop_prob_24h, drop_prob_4h',
      });
    }

    const condition = obj.condition;
    if (condition !== 'above' && condition !== 'below') {
      issues.push({ path: ['condition'], message: 'condition must be "above" or "below"' });
    }

    const threshold = obj.threshold;
    if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
      issues.push({ path: ['threshold'], message: 'threshold must be a finite number' });
    } else if (
      (metric === 'drop_prob_24h' || metric === 'drop_prob_4h') &&
      (threshold < 0 || threshold > 100)
    ) {
      issues.push({
        path: ['threshold'],
        message: 'Probability alert threshold must be between 0 and 100',
      });
    }

    let expoPushToken: string | undefined;
    if (obj.expoPushToken !== undefined) {
      if (typeof obj.expoPushToken !== 'string' || obj.expoPushToken.length > 200) {
        issues.push({
          path: ['expoPushToken'],
          message: 'expoPushToken must be a string up to 200 chars',
        });
      } else {
        expoPushToken = obj.expoPushToken;
      }
    }

    if (issues.length > 0) {
      return { success: false, error: { issues } };
    }

    return {
      success: true,
      data: {
        walletAddress,
        mint,
        ...(symbol !== undefined ? { symbol } : {}),
        metric: metric as ProxyAlertMetric,
        condition: condition as ProxyAlertCondition,
        threshold: threshold as number,
        ...(expoPushToken !== undefined ? { expoPushToken } : {}),
      },
    };
  },
};

async function parseJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
}

async function parseRpcJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'INVALID_RPC_REQUEST', 'Request body must be a valid JSON-RPC payload');
  }
}

function buildModelPipelineSummary(purgeGapHours: number) {
  return {
    summary:
      'Inputs -> Calibrated 24h directional edge & key levels -> STRONG BUY / BUY / WAIT / SELL / AVOID',
    inputs: [
      '48h hourly price & wick shape',
      'Momentum & range position',
      'SOL & BTC market context',
      'Jupiter $1k/$5k/$25k slippage',
      'RugCheck & top-10 holder safety',
      '5m vs 1h DEX order flow',
    ],
    models: [
      {
        name: '1D-CNN Pattern Reader',
        role: 'Reads the last 48 hourly candles to spot exhaustion wicks, blow-off tops, and support breaks.',
      },
      {
        name: 'LightGBM + XGBoost Tree Models',
        role: 'Weighs momentum, volatility, SOL/BTC context, exit slippage, and holder risk (with XGBoost sharpening 4h crash risk) to estimate 4h/12h/24h odds and TP/SL bands.',
      },
      {
        name: 'Historical Analog Matcher',
        role: 'Finds the closest past Solana market states and checks how price actually moved 4h and 24h later.',
      },
      {
        name: 'Calibrated Stacker',
        role: 'Blends all three model votes into calibrated probabilities so stated percentages match real historical hit rates.',
      },
    ],
    decisionRule:
      'AVOID when RugCheck flags critical contract risk, >3% $1k trading cost, or severe downside skew; STRONG BUY on clean safety, positive net expected return, >= 1.6x reward vs. risk, and aligned bullish trend + flow; BUY on positive net expected return and >= 1.2x reward vs. risk; SELL on negative net expected return, rising downside pressure, or non-critical safety cap; otherwise WAIT.',
    zeroLeakage: `${purgeGapHours}h purge gaps between Train/Val/Test; strictly causal historical candles; live predictions sealed with SHA-256 before grading`,
  };
}

const TRAIN_ASSET_FILTER_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

function assertPlainJsonObject(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${label} must be a JSON object`);
  }
  return raw as Record<string, unknown>;
}

function applyIdempotencyKeyHeader(
  obj: Record<string, unknown>,
  idempotencyHeader: string | undefined,
): Record<string, unknown> {
  const trimmedHeader = idempotencyHeader?.trim();
  if (!trimmedHeader) {
    return obj;
  }
  if (
    typeof obj.predictionRequestId === 'string' &&
    obj.predictionRequestId.trim().length > 0 &&
    obj.predictionRequestId.trim() !== trimmedHeader
  ) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Conflicting Idempotency-Key header and predictionRequestId body field',
    );
  }
  if (obj.predictionRequestId === undefined) {
    return { ...obj, predictionRequestId: trimmedHeader };
  }
  return obj;
}

function parseTrainStartPayload(raw: unknown): ExtendedTrainSessionStartRequest {
  const obj = assertPlainJsonObject(raw, 'Train session start payload');

  if (obj.timeframe !== undefined) {
    if (
      typeof obj.timeframe !== 'string' ||
      !(SUPPORTED_TRAIN_TIMEFRAMES as readonly string[]).includes(obj.timeframe)
    ) {
      throw new AppError(
        400,
        'INVALID_TIMEFRAME',
        `Unsupported timeframe "${String(obj.timeframe)}". Supported Train timeframes are: ${SUPPORTED_TRAIN_TIMEFRAMES.join(', ')}.`,
        { supportedTimeframes: [...SUPPORTED_TRAIN_TIMEFRAMES] },
      );
    }
  }

  let asset: string | undefined;
  let symbol: string | undefined;
  let mint: string | undefined;
  for (const field of ['asset', 'symbol', 'mint'] as const) {
    const rawVal = obj[field];
    if (rawVal === undefined) continue;
    if (typeof rawVal !== 'string' || !TRAIN_ASSET_FILTER_REGEX.test(rawVal.trim())) {
      throw new AppError(
        400,
        'INVALID_ASSET',
        `Invalid ${field} filter; expected 1-64 alphanumeric, underscore, or hyphen characters`,
      );
    }
    const trimmed = rawVal.trim();
    if (field === 'asset') asset = trimmed;
    if (field === 'symbol') symbol = trimmed;
    if (field === 'mint') mint = trimmed;
  }

  const parsed = TrainSessionStartRequestSchema.safeParse(obj);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Train session start payload', {
      issues: parsed.error.issues,
    });
  }

  return {
    ...parsed.data,
    ...(asset !== undefined ? { asset } : {}),
    ...(symbol !== undefined ? { symbol } : {}),
    ...(mint !== undefined ? { mint } : {}),
  };
}

function extractAlertAuthToken(headerGetter: (name: string) => string | undefined): string | undefined {
  const alertToken = headerGetter('X-Alert-Token')?.trim();
  if (alertToken) {
    return alertToken;
  }
  const authHeader = headerGetter('Authorization')?.trim();
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }
  return undefined;
}

export function createApiRouter(deps: RouteDependencies = {}) {
  const api = new Hono<{ Bindings: Env }>();

  api.get('/health', (c) => {
    const env = c.env ?? ({} as Env);
    const body: HealthResponse & {
      trainRoutesAvailable: boolean;
      supportedTrainTimeframes: TrainTimeframe[];
    } = {
      ok: true,
      service: 'tapcheck-proxy',
      version: env.PROXY_VERSION?.trim() || '5.0.0',
      cluster: env.SOLANA_CLUSTER?.trim() || 'mainnet-beta',
      coingeckoMode: resolveCoingeckoMode(env),
      mainnetRpcConfigured: Boolean(env.SOLANA_MAINNET_RPC_URL?.trim()),
      kvBound: Boolean(env.TAPCHECK_KV),
      timestamp: new Date().toISOString(),
      trainRoutesAvailable: true,
      supportedTrainTimeframes: [...SUPPORTED_TRAIN_TIMEFRAMES],
    };
    return c.json(body, 200);
  });

  api.get('/api/model/metrics', (c) => {
    const artifacts = getDefaultEnsembleArtifacts();
    const testMetrics = (artifacts as { testMetrics?: unknown }).testMetrics ?? null;
    const rawPurgeGap = (artifacts.datasetStats as { purgeGapHours?: unknown } | undefined)
      ?.purgeGapHours;
    const purgeGapHours =
      typeof rawPurgeGap === 'number' && Number.isFinite(rawPurgeGap) && rawPurgeGap > 0
        ? rawPurgeGap
        : 24;
    c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return c.json(
      {
        version: artifacts.version,
        trainedAt: artifacts.trainedAt,
        datasetStats: artifacts.datasetStats ?? null,
        testMetrics,
        pipeline: buildModelPipelineSummary(purgeGapHours),
      },
      200,
    );
  });

  api.get('/api/radar/solana', async (c) => {
    const radar = await getSolanaLongTailRadar(c.env ?? ({} as Env), deps.coingeckoOpts);
    return c.json(radar, 200);
  });

  api.get('/api/opportunities', async (c) => {
    const opportunities = await getTrackedOpportunities(c.env ?? ({} as Env), {
      ...deps.coingeckoOpts,
      ...deps.opportunitiesOpts,
    });
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
    return c.json(opportunities, 200);
  });

  api.get('/api/tokens/search', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('search', clientIp, undefined, {
      nowMs: deps.hindsightOpts?.nowFn?.(),
      maxRequests: deps.hindsightOpts?.rateLimitMax,
      windowSec: deps.hindsightOpts?.rateLimitWindowSec,
    });
    const q = c.req.query('q') ?? '';
    const result = await searchSolanaTokens(q, env, deps.coingeckoOpts);
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return c.json(result, 200);
  });

  api.get('/api/hindsight/mirror/:wallet', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('hindsight', clientIp, undefined, {
      nowMs: deps.hindsightOpts?.nowFn?.(),
      maxRequests: deps.hindsightOpts?.rateLimitMax,
      windowSec: deps.hindsightOpts?.rateLimitWindowSec,
    });
    const mirror = await getHindsightMirror(c.req.param('wallet'), env, {
      ...deps.coingeckoOpts,
      ...deps.hindsightOpts,
    });
    c.header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return c.json(mirror, 200);
  });

  api.get('/api/hindsight/daily', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('hindsight', clientIp, undefined, {
      nowMs: deps.hindsightOpts?.nowFn?.(),
      maxRequests: deps.hindsightOpts?.rateLimitMax,
      windowSec: deps.hindsightOpts?.rateLimitWindowSec,
    });
    const daily = await getHindsightDailyChallenge(env, {
      ...deps.coingeckoOpts,
      ...deps.hindsightOpts,
    });
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return c.json(daily, 200);
  });

  api.get('/api/hindsight/endless', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('hindsight', clientIp, undefined, {
      nowMs: deps.hindsightOpts?.nowFn?.(),
      maxRequests: deps.hindsightOpts?.rateLimitMax,
      windowSec: deps.hindsightOpts?.rateLimitWindowSec,
    });
    const rawCursor = Number(c.req.query('cursor') ?? '0');
    const rawLimit = Number(c.req.query('limit') ?? '10');
    const cursor = Number.isFinite(rawCursor) ? Math.max(0, Math.floor(rawCursor)) : 0;
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(15, Math.floor(rawLimit)))
      : 10;
    const endless = await getHindsightEndlessDeck(cursor, limit, env, {
      ...deps.coingeckoOpts,
      ...deps.hindsightOpts,
    });
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
    return c.json(endless, 200);
  });

  const buildTrainServiceOpts = (c: {
    req: { header: (name: string) => string | undefined };
    executionCtx?: { waitUntil?: (task: Promise<unknown>) => void };
  }): TrainServiceOptions => {
    const authToken = extractAlertAuthToken((name) => c.req.header(name)) ?? deps.trainOpts?.authToken;
    const scheduleBackground =
      deps.trainOpts?.scheduleBackground ??
      ((task: Promise<unknown>) => {
        try {
          c.executionCtx?.waitUntil?.(task);
        } catch {
          void task.catch(() => undefined);
        }
      });
    return {
      ...deps.coingeckoOpts,
      ...deps.trainOpts,
      authToken,
      scheduleBackground,
    };
  };

  api.post('/api/train/session/start', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const raw = await parseJsonBody(c.req.raw);
    const payload = parseTrainStartPayload(raw);
    const result = await startTrainSession(payload, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 201);
  });

  api.post('/api/train/session/predict', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const raw = await parseJsonBody(c.req.raw);
    const obj = applyIdempotencyKeyHeader(
      assertPlainJsonObject(raw, 'Train prediction payload'),
      c.req.header('Idempotency-Key'),
    );
    const parsed = TrainPredictRequestSchema.safeParse(obj);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Train prediction payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await submitTrainPrediction(parsed.data, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.post('/api/train/session/status', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const raw = await parseJsonBody(c.req.raw);
    const obj = applyIdempotencyKeyHeader(
      assertPlainJsonObject(raw, 'Train session status payload'),
      c.req.header('Idempotency-Key'),
    );
    const parsed = TrainSessionStatusRequestSchema.safeParse(obj);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Train session status payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await getTrainSessionStatus(parsed.data, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.post('/api/train/session/end', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const raw = await parseJsonBody(c.req.raw);
    const obj = assertPlainJsonObject(raw, 'Train session end payload');
    const parsed = TrainSessionEndRequestSchema.safeParse(obj);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Train session end payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await endTrainSession(parsed.data, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.post('/api/train/session/indicators', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const raw = await parseJsonBody(c.req.raw);
    const obj = assertPlainJsonObject(raw, 'Train session indicators payload');
    const parsed = TrainSessionIndicatorsRequestSchema.safeParse(obj);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Train session indicators payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await getTrainSessionIndicators(parsed.data, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.get('/api/train/stats', async (c) => {
    const env = c.env ?? ({} as Env);
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    await enforceKvIpRateLimit('train', clientIp, undefined, {
      nowMs: deps.trainOpts?.nowFn?.(),
      maxRequests: deps.trainOpts?.rateLimitMax ?? CACHE_TTLS.TRAIN_RATE_LIMIT_MAX_PER_MIN,
      windowSec: deps.trainOpts?.rateLimitWindowSec ?? CACHE_TTLS.TRAIN_RATE_LIMIT_WINDOW_SEC,
    });
    const ownerId = c.req.query('ownerId');
    const result = await getTrainUserStats(ownerId, env, buildTrainServiceOpts(c));
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.get('/api/train/pool/status', async (c) => {
    const env = c.env ?? ({} as Env);
    const result = await getTrainPoolStatus(env, {
      ...deps.coingeckoOpts,
      ...deps.trainOpts,
    });
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.get('/api/token/:mint/audit', async (c) => {
    const mint = c.req.param('mint').trim();
    const audit = await getTokenAudit(mint, c.env ?? ({} as Env), {
      spreadLookupFn: computeTokenSpreadVsCoingecko,
      exitRealityLookupFn: computeExitReality1k,
      ...deps.coingeckoOpts,
    });
    return c.json(audit, 200);
  });

  api.get('/api/wallet/:addr/shield', async (c) => {
    const addr = c.req.param('addr').trim();
    const shield = await getWalletShield(addr, c.env ?? ({} as Env), deps.coingeckoOpts);
    return c.json(shield, 200);
  });

  api.get('/api/wallet/:addr/triage', async (c) => {
    const addr = c.req.param('addr').trim();
    const triage = await getWalletTriage(addr, c.env ?? ({} as Env), {
      ...deps.coingeckoOpts,
      resolveSkrDomainFn: deps.hindsightOpts?.resolveSkrDomainFn,
      ...deps.triageOpts,
    });
    c.header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    return c.json(triage, 200);
  });

  const applyActionHeaders = async (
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

  api.use('/actions.json', applyActionHeaders);
  api.use('/api/actions/*', applyActionHeaders);

  api.get('/actions.json', (c) => {
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(buildActionsJson(), 200);
  });

  api.get('/api/actions/sell/:mint', async (c) => {
    const mint = c.req.param('mint').trim();
    const action = await getSellActionMetadata(mint, c.env ?? ({} as Env), {
      ...deps.coingeckoOpts,
      ...deps.blinksOpts,
    });
    return c.json(action, 200);
  });

  api.post('/api/actions/sell/:mint', async (c) => {
    const mint = c.req.param('mint').trim();
    const raw = await parseJsonBody(c.req.raw);
    const confirmWarnRaw = (c.req.query('confirmWarn') ?? '').trim().toLowerCase();
    const confirmWarn = confirmWarnRaw === '1' || confirmWarnRaw === 'true';
    const result = await buildSellActionTransaction(
      {
        mint,
        body: raw,
        pct: c.req.query('pct'),
        output: c.req.query('output'),
        confirmWarn,
      },
      c.env ?? ({} as Env),
      {
        ...deps.coingeckoOpts,
        ...deps.blinksOpts,
      },
    );
    return c.json(result, 200);
  });

  api.post('/api/trade/guard', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = TradeGuardRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid trade guard request', {
        issues: parsed.error.issues,
      });
    }
    const guard = await runTradeGuard(parsed.data, c.env ?? ({} as Env), deps.coingeckoOpts);
    return c.json(guard, 200);
  });

  api.post('/api/trade/swap', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = TradeSwapRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid trade swap request', {
        issues: parsed.error.issues,
      });
    }
    const swap = await buildGuardedSwapTransaction(
      parsed.data,
      c.env ?? ({} as Env),
      deps.coingeckoOpts,
    );
    return c.json(swap, 200);
  });

  api.post('/api/seeker/nonce', async (c) => {
    const noncePayload = await issueSiwsNonce(c.env ?? ({} as Env));
    return c.json(noncePayload, 200);
  });

  api.post('/api/seeker/verify', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = SeekerVerifyRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid Seeker verification payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await verifySeekerWallet(parsed.data, c.env ?? ({} as Env), deps.seekerOpts);
    return c.json(result, 200);
  });

  api.get('/api/alerts', async (c) => {
    const wallet = c.req.query('wallet')?.trim() ?? '';
    if (!wallet) {
      throw new AppError(400, 'MISSING_WALLET', 'Query parameter "wallet" is required');
    }
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const list = await listWalletAlerts(wallet, c.env ?? ({} as Env), authToken);
    return c.json(list, 200);
  });

  api.post('/api/alerts', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = ProxyCreateAlertRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid alert creation payload', {
        issues: parsed.error.issues,
      });
    }
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const created = await createWalletAlert(parsed.data, c.env ?? ({} as Env), authToken);
    return c.json(created, 201);
  });

  api.delete('/api/alerts/:id', async (c) => {
    const id = c.req.param('id').trim();
    const wallet = c.req.query('wallet');
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const deleted = await deleteWalletAlert(id, wallet, c.env ?? ({} as Env), authToken);
    return c.json(deleted, 200);
  });

  api.post('/api/alerts/push-token', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = RegisterPushTokenRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid push token registration payload', {
        issues: parsed.error.issues,
      });
    }
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const result = await registerPushToken(
      parsed.data.walletAddress,
      parsed.data.expoPushToken,
      c.env ?? ({} as Env),
      authToken,
    );
    return c.json(result, 200);
  });

  api.get('/api/widget/pins', async (c) => {
    const wallet = c.req.query('wallet')?.trim() ?? '';
    if (!wallet) {
      throw new AppError(400, 'MISSING_WALLET', 'Query parameter "wallet" is required');
    }
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const result = await listWidgetPins(wallet, c.env ?? ({} as Env), authToken);
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.post('/api/widget/pins', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const parsed = CreateWidgetPinRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid widget pin payload', {
        issues: parsed.error.issues,
      });
    }
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const result = await pinWidgetCoin(parsed.data, c.env ?? ({} as Env), authToken);
    c.header('Cache-Control', 'no-store');
    return c.json(result, result.alreadyPinned ? 200 : 201);
  });

  api.delete('/api/widget/pins/:mint', async (c) => {
    const mint = c.req.param('mint').trim();
    const wallet = c.req.query('wallet');
    const authToken = extractAlertAuthToken((name) => c.req.header(name));
    const result = await unpinWidgetCoin(mint, wallet, c.env ?? ({} as Env), authToken);
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  api.get('/api/predictions/track-record', async (c) => {
    const record = await getTrackRecord(c.env ?? ({} as Env), {
      ...deps.coingeckoOpts,
      ...deps.trackRecordOpts,
    });
    c.header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    return c.json(record, 200);
  });

  api.post('/api/predictions/record', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const rawObj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;

    const rawCluster = rawObj?.memoCluster;
    let memoCluster: 'devnet' | 'mainnet-beta' | null | undefined;
    if (rawCluster !== undefined) {
      if (rawCluster === null || rawCluster === 'devnet' || rawCluster === 'mainnet-beta') {
        memoCluster = rawCluster;
      } else {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid prediction record payload', {
          issues: [
            {
              path: ['memoCluster'],
              message: 'memoCluster must be "devnet" or "mainnet-beta"',
            },
          ],
        });
      }
    }

    const rawEntryId = rawObj?.entryId;
    if (rawEntryId !== undefined) {
      const issues: ValidationIssue[] = [];
      const entryId = typeof rawEntryId === 'string' ? rawEntryId.trim() : '';
      if (!entryId || entryId.length > 128) {
        issues.push({
          path: ['entryId'],
          message: 'entryId must be a non-empty string up to 128 chars',
        });
      }
      const mint = typeof rawObj?.mint === 'string' ? rawObj.mint.trim() : '';
      if (!isValidSolanaAddress(mint)) {
        issues.push({
          path: ['mint'],
          message: 'Invalid Solana Base58 public key (expected 32 bytes)',
        });
      }
      const memoTxSignature =
        typeof rawObj?.memoTxSignature === 'string' ? rawObj.memoTxSignature.trim() : '';
      if (memoTxSignature.length < 32 || memoTxSignature.length > 128) {
        issues.push({
          path: ['memoTxSignature'],
          message: 'memoTxSignature must be between 32 and 128 characters',
        });
      }
      let walletAddress: string | undefined;
      if (rawObj?.walletAddress !== undefined && rawObj.walletAddress !== null) {
        const w = typeof rawObj.walletAddress === 'string' ? rawObj.walletAddress.trim() : '';
        if (!isValidSolanaAddress(w)) {
          issues.push({
            path: ['walletAddress'],
            message: 'Invalid Solana Base58 public key (expected 32 bytes)',
          });
        } else {
          walletAddress = w;
        }
      }

      if (issues.length > 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid prediction record payload', {
          issues,
        });
      }

      const result = await recordUserPrediction(
        {
          entryId,
          mint,
          memoTxSignature,
          ...(walletAddress !== undefined ? { walletAddress } : {}),
          ...(memoCluster !== undefined ? { memoCluster } : {}),
        },
        c.env ?? ({} as Env),
        {
          ...deps.coingeckoOpts,
          ...deps.trackRecordOpts,
        },
      );
      return c.json(result, 200);
    }

    const parsed = RecordPredictionRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid prediction record payload', {
        issues: parsed.error.issues,
      });
    }
    const result = await recordUserPrediction(
      {
        ...parsed.data,
        ...(memoCluster !== undefined ? { memoCluster } : {}),
      },
      c.env ?? ({} as Env),
      {
        ...deps.coingeckoOpts,
        ...deps.trackRecordOpts,
      },
    );
    return c.json(result, 201);
  });

  const handleRpcRelay = async (cluster: RpcCluster, req: Request, env: Env, clientIp?: string) => {
    const raw = await parseRpcJsonBody(req);
    return relaySolanaRpc(cluster, raw, env, clientIp, deps.rpcOpts);
  };

  api.post('/api/rpc/devnet', async (c) => {
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    const result = await handleRpcRelay('devnet', c.req.raw, c.env ?? ({} as Env), clientIp);
    return c.json(result, 200);
  });

  api.post('/api/rpc/mainnet', async (c) => {
    const clientIp =
      c.req.header('CF-Connecting-IP')?.trim() || c.req.header('x-forwarded-for')?.trim();
    const result = await handleRpcRelay('mainnet-beta', c.req.raw, c.env ?? ({} as Env), clientIp);
    return c.json(result, 200);
  });

  return api;
}
