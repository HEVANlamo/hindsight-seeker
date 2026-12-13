import {
  computeTrainPredictionPoints,
  getTrainComboMultiplier,
  getTrainMilestoneReached,
  sha256Hex,
  type OhlcvCandle,
  type TrainAssetInfo,
  type TrainDirection,
  type TrainHudStats,
  type TrainPredictRequest,
  type TrainPredictResponse,
  type TrainSessionEndRequest,
  type TrainSessionEndResponse,
  type TrainSessionStartRequest,
  type TrainSessionStartResponse,
  type TrainTimeframe,
  type TrainUserStats,
} from '@tapcheck/shared';
import {
  AppError,
  RateLimitError,
  resolveCoingeckoMode,
  type CoingeckoMode,
  type Env,
} from '../types';
import { verifyOrBindAlertBucketAuth } from './alerts';
import {
  CACHE_TTLS,
  kvCacheGet,
  kvCacheGetStale,
  kvCacheSetWithStale,
} from './cache';
import {
  GECKOTERMINAL_BASE,
  fetchJsonWithBackoff,
  getRequestConfig,
  type CoingeckoServiceOptions,
  type HttpResult,
} from './coingecko';
import {
  extractPoolCandidates,
  fetchCuratedPoolCandidates,
  fetchPoolOhlcv,
  type DailyPoolCandidate,
} from './hindsight';
import {
  getTrainCoinGeckoMetrics,
  getTrainPoolStatus as getPreloadedPoolStatus,
  loadPreloadedTrainPool,
  replenishTrainPool,
  type PreloadedTrainSegment,
  type TrainCoinGeckoMetrics,
  type TrainPatternCategory,
  type TrainPoolSnapshot,
} from './trainPool';

export const SUPPORTED_TRAIN_TIMEFRAMES = ['1h', '1d'] as const;

export interface TrainSegment {
  segmentId: string;
  asset: TrainAssetInfo;
  initialVisibleCount: number;
  candles: OhlcvCandle[];
  fingerprint?: string;
  qualityScore?: number;
  patternType?: 'bullish' | 'bearish' | 'mixed';
  dataSource?: string;
}

export interface TrainPoolCache {
  timeframe: TrainTimeframe;
  segments: TrainSegment[];
  updatedAt: string;
  source?: 'preloaded' | 'kv_cache' | 'live_coingecko' | 'provider';
}

export interface TrainTimeframePoolStatus {
  timeframe: TrainTimeframe;
  freshCached: boolean;
  staleCached: boolean;
  segmentCount: number;
  assetsCount: number;
  updatedAt: string | null;
  source: string | null;
  byPattern?: Record<TrainPatternCategory, number>;
  assets?: string[];
}

export interface TrainPoolStatusResponse {
  ok: true;
  supportedTimeframes: readonly TrainTimeframe[];
  kvBound: boolean;
  coingeckoMode: CoingeckoMode;
  pools: Record<TrainTimeframe, TrainTimeframePoolStatus>;
  coingeckoMetrics?: TrainCoinGeckoMetrics;
  checkedAt: string;
}

export interface TrainPoolWarmSummary {
  warmedAt: string;
  results: Record<
    TrainTimeframe,
    {
      ok: boolean;
      segmentCount: number;
      source: 'cache_hit' | 'refreshed' | 'error';
      error?: string;
    }
  >;
}

export interface TrainPoolProvider {
  loadPool(
    timeframe: TrainTimeframe,
    env: Env,
    opts: {
      forceRefresh?: boolean;
      nowMs: number;
      fetchFn: typeof fetch;
      sleepFn: (ms: number) => Promise<void>;
      randomFn: () => number;
      scheduleBackground?: (task: Promise<unknown>) => void;
    },
  ): Promise<TrainPoolCache | null>;
  getStatus?(
    env: Env,
    nowMs: number,
  ): Promise<Partial<TrainPoolStatusResponse> | null>;
}

export interface ExtendedTrainSessionStartRequest extends TrainSessionStartRequest {
  asset?: string;
  symbol?: string;
  mint?: string;
}

export interface TrainServiceOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  idGeneratorFn?: () => string;
  rateLimitMax?: number;
  rateLimitWindowSec?: number;
  authToken?: string;
  scheduleBackground?: (task: Promise<unknown>) => void;
  poolProvider?: TrainPoolProvider;
}

interface GlobalSegmentAssignmentRecord {
  usageCount: number;
  lastAssignedAtMs: number;
}

type GlobalAssignmentMap = Record<string, GlobalSegmentAssignmentRecord>;

interface TrainSessionState {
  sessionId: string;
  ownerId: string;
  timeframe: TrainTimeframe;
  assetFilter?: string;
  stepToken: string | null;
  consumedStepTokens?: string[];
  currentSegment: TrainSegment;
  cursorIndex: number;
  visitedSegmentIds: string[];
  score: number;
  combo: number;
  bestCombo: number;
  totalPredictions: number;
  correctPredictions: number;
  incorrectPredictions: number;
  startingPersonalBestScore: number;
  ended: boolean;
  expiresAtMs?: number;
  startedAt: string;
  updatedAt: string;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const defaultRandom = (): number => Math.random();

const TARGET_VISIBLE_CANDLES = 50;
const PREFERRED_MIN_FUTURE_CANDLES = 15;
const PREFERRED_SEGMENT_TARGET_LEN = 80;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_CANDLE_WICK_RATIO = 4.0;
const MAX_RECENT_SEGMENTS = 64;
const MAX_CONSUMED_STEP_TOKENS = 32;
const MAX_GLOBAL_ASSIGNMENTS = 256;
const SEGMENT_OVERLAP_THRESHOLD = 0.35;

const OWNER_ID_REGEX = /^[A-Za-z0-9_-]{3,64}$/;

const memTrainSessions = new Map<string, TrainSessionState>();
const memTrainUserStats = new Map<string, TrainUserStats>();
const memGlobalAssignments = new Map<TrainTimeframe, GlobalAssignmentMap>();
const refreshInFlight = new Map<string, Promise<void>>();
const preloadedRefreshInFlight = new Set<string>();

export function clearTrainMemoryStore(): void {
  memTrainSessions.clear();
  memTrainUserStats.clear();
  memGlobalAssignments.clear();
  refreshInFlight.clear();
  preloadedRefreshInFlight.clear();
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function defaultIdGenerator(): string {
  return crypto.randomUUID();
}

function normalizeOwnerId(rawOwnerId?: string): string {
  if (rawOwnerId === undefined || rawOwnerId === null) {
    return 'guest';
  }
  const trimmed = rawOwnerId.trim();
  if (!trimmed) {
    return 'guest';
  }
  if (!OWNER_ID_REGEX.test(trimmed)) {
    throw new AppError(
      400,
      'INVALID_OWNER_ID',
      'ownerId must be 3-64 alphanumeric, underscore, or hyphen characters',
    );
  }
  return trimmed;
}

async function enforceTrainOwnerAuth(
  ownerId: string,
  authToken: string | undefined,
  env: Env,
  mode: 'write' | 'read_or_delete',
): Promise<void> {
  if (ownerId === 'guest') {
    return;
  }
  await verifyOrBindAlertBucketAuth(ownerId, authToken, env, mode, {
    invalidTokenStatus: 401,
  });
}

function createEmptyUserStats(ownerId: string, nowIso: string): TrainUserStats {
  return {
    ownerId,
    personalBestScore: 0,
    personalBestCombo: 0,
    lifetimePredictions: 0,
    lifetimeCorrect: 0,
    lifetimeIncorrect: 0,
    lifetimeAccuracyPct: 0,
    sessionsCompleted: 0,
    recentSegmentIds: [],
    updatedAt: nowIso,
  };
}

function trainSessionKey(sessionId: string): string {
  return `train:session:${sessionId}`;
}

function trainStatsKey(ownerId: string): string {
  return `train:stats:${ownerId}`;
}

function trainGlobalAssignmentsKey(timeframe: TrainTimeframe): string {
  return `train:global_assignments:v1:${timeframe}`;
}

function trainPoolCacheKey(mode: CoingeckoMode, timeframe: TrainTimeframe): string {
  return `train:pool:v1:${mode}:${timeframe}`;
}

async function readUserStats(
  ownerId: string,
  env: Env,
  nowMs: number,
): Promise<TrainUserStats> {
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<TrainUserStats>(
      trainStatsKey(ownerId),
      'json',
    ).catch(() => null);
    if (fromKv && typeof fromKv.ownerId === 'string') {
      memTrainUserStats.set(ownerId, fromKv);
      return fromKv;
    }
  }
  const mem = memTrainUserStats.get(ownerId);
  if (mem) {
    return mem;
  }
  return createEmptyUserStats(ownerId, new Date(nowMs).toISOString());
}

async function writeUserStats(stats: TrainUserStats, env: Env): Promise<void> {
  memTrainUserStats.set(stats.ownerId, stats);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(trainStatsKey(stats.ownerId), JSON.stringify(stats)).catch(
    (err) => {
      console.error(
        'KV put failed in writeUserStats:',
        err instanceof Error ? err.message : String(err),
      );
    },
  );
}

async function readGlobalAssignments(
  timeframe: TrainTimeframe,
  env: Env,
): Promise<GlobalAssignmentMap> {
  const mem = memGlobalAssignments.get(timeframe);
  if (mem) {
    return { ...mem };
  }
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<GlobalAssignmentMap>(
      trainGlobalAssignmentsKey(timeframe),
      'json',
    ).catch(() => null);
    if (fromKv && typeof fromKv === 'object' && !Array.isArray(fromKv)) {
      memGlobalAssignments.set(timeframe, fromKv);
      return { ...fromKv };
    }
  }
  return {};
}

async function recordGlobalSegmentAssignment(
  timeframe: TrainTimeframe,
  segmentId: string,
  nowMs: number,
  env: Env,
): Promise<void> {
  const current = await readGlobalAssignments(timeframe, env);
  const existing = current[segmentId];
  current[segmentId] = {
    usageCount: (existing?.usageCount ?? 0) + 1,
    lastAssignedAtMs: nowMs,
  };

  const entries = Object.entries(current);
  if (entries.length > MAX_GLOBAL_ASSIGNMENTS) {
    entries.sort((a, b) => b[1].lastAssignedAtMs - a[1].lastAssignedAtMs);
    const trimmed: GlobalAssignmentMap = {};
    for (const [key, val] of entries.slice(0, MAX_GLOBAL_ASSIGNMENTS)) {
      trimmed[key] = val;
    }
    memGlobalAssignments.set(timeframe, trimmed);
    if (env.TAPCHECK_KV) {
      await env.TAPCHECK_KV.put(
        trainGlobalAssignmentsKey(timeframe),
        JSON.stringify(trimmed),
      ).catch(() => undefined);
    }
    return;
  }

  memGlobalAssignments.set(timeframe, current);
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.put(
      trainGlobalAssignmentsKey(timeframe),
      JSON.stringify(current),
    ).catch(() => undefined);
  }
}

async function readSessionState(
  sessionId: string,
  env: Env,
): Promise<TrainSessionState | null> {
  const mem = memTrainSessions.get(sessionId);
  if (mem) {
    return mem;
  }
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<TrainSessionState>(
      trainSessionKey(sessionId),
      'json',
    ).catch(() => null);
    if (fromKv && typeof fromKv.sessionId === 'string') {
      memTrainSessions.set(sessionId, fromKv);
      return fromKv;
    }
  }
  return null;
}

async function writeSessionState(session: TrainSessionState, env: Env): Promise<void> {
  memTrainSessions.set(session.sessionId, session);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(trainSessionKey(session.sessionId), JSON.stringify(session), {
    expirationTtl: CACHE_TTLS.TRAIN_SESSION_TTL_SEC,
  }).catch((err) => {
    console.error(
      'KV put failed in writeSessionState:',
      err instanceof Error ? err.message : String(err),
    );
  });
}

function assertSessionNotExpired(session: TrainSessionState, nowMs: number): void {
  const fallbackUpdatedMs = Date.parse(session.updatedAt);
  const expiryMs =
    typeof session.expiresAtMs === 'number' && Number.isFinite(session.expiresAtMs)
      ? session.expiresAtMs
      : Number.isFinite(fallbackUpdatedMs)
        ? fallbackUpdatedMs + CACHE_TTLS.TRAIN_SESSION_TTL_SEC * 1000
        : Infinity;

  if (Number.isFinite(expiryMs) && nowMs > expiryMs) {
    throw new AppError(
      410,
      'TRAIN_SESSION_EXPIRED',
      'Train session has expired; please start a new session',
    );
  }
}

function isValidCandle(c: OhlcvCandle): boolean {
  return (
    Boolean(c) &&
    Number.isFinite(c.timestamp) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    Number.isFinite(c.volume) &&
    c.open > 0 &&
    c.high > 0 &&
    c.low > 0 &&
    c.close > 0 &&
    c.volume >= 0 &&
    c.high >= c.low &&
    c.high / c.low <= MAX_CANDLE_WICK_RATIO
  );
}

/**
 * Sanitizes raw OHLCV candles, deduplicates by timestamp, sorts ascending,
 * and splits into contiguous chronological runs without bridging across large gaps.
 */
function cleanChronologicalRuns(
  rawCandles: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
): OhlcvCandle[][] {
  const byTs = new Map<number, OhlcvCandle>();
  for (const c of rawCandles) {
    if (!isValidCandle(c)) continue;
    const ts = Math.trunc(c.timestamp);
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: Math.max(c.high, c.open, c.close),
      low: Math.min(c.low, c.open, c.close),
      close: c.close,
      volume: c.volume,
    });
  }

  const sorted = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (sorted.length === 0) return [];

  const expectedStepSec = timeframe === '1h' ? 3600 : 86400;
  const maxGapSec = expectedStepSec * 4;

  const runs: OhlcvCandle[][] = [];
  let current: OhlcvCandle[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.timestamp - prev.timestamp > maxGapSec) {
      runs.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  runs.push(current);

  return runs;
}

function isHealthySegmentCandles(
  candles: readonly OhlcvCandle[],
  initialVisibleCount: number,
): boolean {
  if (candles.length < initialVisibleCount + 1) return false;

  let movingCount = 0;
  for (const c of candles) {
    if (c.high > c.low || Math.abs(c.close - c.open) > 0) {
      movingCount += 1;
    }
  }
  if (movingCount * 5 < candles.length * 3) {
    return false;
  }

  // Ensure future candles actually vary rather than being dead flatlines
  const futureSlice = candles.slice(initialVisibleCount - 1);
  let hasDelta = false;
  for (let i = 1; i < futureSlice.length; i += 1) {
    if (futureSlice[i].close !== futureSlice[i - 1].close) {
      hasDelta = true;
      break;
    }
  }
  return hasDelta;
}

function computeSegmentFingerprint(
  mint: string,
  timeframe: TrainTimeframe,
  candles: readonly OhlcvCandle[],
): string {
  const signature = candles
    .map((c) => `${c.timestamp}:${c.open}:${c.high}:${c.low}:${c.close}`)
    .join('|');
  return sha256Hex(`${mint}:${timeframe}:${signature}`).slice(0, 24);
}

function classifyPatternType(candles: readonly OhlcvCandle[]): 'bullish' | 'bearish' | 'mixed' {
  if (candles.length < 2) return 'mixed';
  const first = candles[0].close;
  const last = candles[candles.length - 1].close;
  const pctMove = first > 0 ? ((last - first) / first) * 100 : 0;
  let upCount = 0;
  let downCount = 0;
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].close > candles[i - 1].close) upCount += 1;
    else if (candles[i].close < candles[i - 1].close) downCount += 1;
  }
  const totalMoves = Math.max(1, upCount + downCount);
  const upRatio = upCount / totalMoves;
  if (pctMove >= 4 && upRatio >= 0.55) return 'bullish';
  if (pctMove <= -4 && upRatio <= 0.45) return 'bearish';
  return 'mixed';
}

function scoreSegmentQuality(candles: readonly OhlcvCandle[]): number {
  if (candles.length === 0) return 0;
  let activeCount = 0;
  let withVol = 0;
  for (const c of candles) {
    if (c.high > c.low || c.close !== c.open) activeCount += 1;
    if (c.volume > 0) withVol += 1;
  }
  const activeScore = (activeCount / candles.length) * 50;
  const volScore = (withVol / candles.length) * 20;
  const lengthScore = Math.min(30, (candles.length / PREFERRED_SEGMENT_TARGET_LEN) * 30);
  return round2(Math.min(100, activeScore + volScore + lengthScore));
}

function buildSegmentsFromRun(
  candidate: DailyPoolCandidate,
  run: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
  dataSource: string,
): TrainSegment[] {
  const segments: TrainSegment[] = [];
  const poolLiquidityUsd =
    typeof candidate.liquidityUsd === 'number' &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd >= 0
      ? round2(candidate.liquidityUsd)
      : null;

  const asset: TrainAssetInfo = {
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
  };

  const pushSlice = (slice: OhlcvCandle[], initialVisibleCount: number, sliceIdx: number) => {
    if (!isHealthySegmentCandles(slice, initialVisibleCount)) {
      return;
    }
    const startTs = slice[0].timestamp;
    const endTs = slice[slice.length - 1].timestamp;
    segments.push({
      segmentId: `${candidate.mint.slice(0, 8)}:${timeframe}:${startTs}:${endTs}:${sliceIdx}`,
      asset,
      initialVisibleCount,
      candles: slice,
      fingerprint: computeSegmentFingerprint(candidate.mint, timeframe, slice),
      qualityScore: scoreSegmentQuality(slice),
      patternType: classifyPatternType(slice),
      dataSource,
    });
  };

  const preferredMinLen = TARGET_VISIBLE_CANDLES + PREFERRED_MIN_FUTURE_CANDLES;
  if (run.length >= preferredMinLen) {
    let offset = 0;
    let sliceIdx = 0;
    while (offset < run.length) {
      const remaining = run.length - offset;
      if (remaining < preferredMinLen) break;

      const takeLen =
        remaining - PREFERRED_SEGMENT_TARGET_LEN >= preferredMinLen
          ? PREFERRED_SEGMENT_TARGET_LEN
          : Math.min(100, remaining);
      const slice = run.slice(offset, offset + takeLen);
      pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx);
      offset += takeLen;
      sliceIdx += 1;
    }
    if (segments.length > 0) {
      return segments;
    }
  }

  // Graceful fallback for shorter upstream histories (>= 20 visible + >= 5 future), never inventing candles
  const fallbackMinLen = FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES;
  if (run.length >= fallbackMinLen) {
    const initialVisibleCount = Math.min(
      TARGET_VISIBLE_CANDLES,
      run.length - FALLBACK_MIN_FUTURE_CANDLES,
    );
    pushSlice(run.slice(), initialVisibleCount, 0);
  }

  return segments;
}

async function fetchCandidatesForTrainPool(
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<{ candidates: DailyPoolCandidate[]; sawRateLimit: boolean }> {
  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const seenMints = new Set<string>();
  const byMint = new Map<string, DailyPoolCandidate>();
  let sawRateLimit = false;

  const merge = (cand: DailyPoolCandidate) => {
    const existing = byMint.get(cand.mint);
    if (!existing || cand.liquidityUsd > existing.liquidityUsd) {
      byMint.set(cand.mint, cand);
    }
  };

  const proTrendingUrl = `${cfg.onchainBase}/networks/solana/trending_pools?include=base_token&duration=24h`;
  const [curatedSettled, trendingSettled] = await Promise.allSettled([
    fetchCuratedPoolCandidates(cfg, nowMs, httpOpts),
    fetchJsonWithBackoff<any>(proTrendingUrl, cfg.onchainHeaders, httpOpts),
  ]);

  if (curatedSettled.status === 'fulfilled') {
    for (const cand of curatedSettled.value) {
      merge(cand);
    }
  } else if (curatedSettled.reason instanceof RateLimitError) {
    sawRateLimit = true;
  }

  if (trendingSettled.status === 'fulfilled') {
    if (trendingSettled.value.ok && trendingSettled.value.data) {
      for (const cand of extractPoolCandidates(trendingSettled.value.data, nowMs, seenMints)) {
        merge(cand);
      }
    }
  } else if (trendingSettled.reason instanceof RateLimitError) {
    sawRateLimit = true;
  }

  if (byMint.size < 6 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
    const gtTrendingUrl = `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`;
    const gtRes = await fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts).catch((err) => {
      if (err instanceof RateLimitError) sawRateLimit = true;
      return { ok: false, status: 502, data: null } as HttpResult<any>;
    });
    if (gtRes.ok && gtRes.data) {
      for (const cand of extractPoolCandidates(gtRes.data, nowMs, seenMints)) {
        merge(cand);
      }
    }
  }

  const candidates = Array.from(byMint.values()).sort(
    (a, b) => b.liquidityUsd - a.liquidityUsd || a.mint.localeCompare(b.mint),
  );

  return { candidates: candidates.slice(0, 16), sawRateLimit };
}

async function fetchAndStoreLivePool(
  timeframe: TrainTimeframe,
  env: Env,
  opts: TrainServiceOptions,
  forceRefresh: boolean,
): Promise<TrainPoolCache> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const cacheKey = trainPoolCacheKey(mode, timeframe);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const rawFetch = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;

  if (opts.poolProvider) {
    const provided = await opts.poolProvider.loadPool(timeframe, env, {
      forceRefresh,
      nowMs,
      fetchFn: rawFetch,
      sleepFn,
      randomFn,
      scheduleBackground: opts.scheduleBackground,
    });
    if (provided && provided.segments.length > 0) {
      const normalized: TrainPoolCache = {
        ...provided,
        source: provided.source ?? 'provider',
      };
      await kvCacheSetWithStale(
        cacheKey,
        normalized,
        CACHE_TTLS.TRAIN_POOL_SEC,
        env.TAPCHECK_KV,
        nowMs,
        CACHE_TTLS.TRAIN_POOL_STALE_SEC,
      );
      return normalized;
    }
  }

  let sawUpstreamHttpError = false;
  let lastUpstreamStatus: number | null = null;
  let sawUpstreamNetworkError = false;

  const trackedFetch: typeof fetch = async (input, init) => {
    try {
      const res = await rawFetch(input, init);
      if (res.status >= 500) {
        sawUpstreamHttpError = true;
        lastUpstreamStatus = res.status;
      }
      return res;
    } catch (err) {
      sawUpstreamNetworkError = true;
      throw err;
    }
  };

  const httpOpts = {
    fetchFn: trackedFetch,
    sleepFn,
    randomFn,
  };

  const { candidates, sawRateLimit: candRateLimit } = await fetchCandidatesForTrainPool(
    env,
    nowMs,
    httpOpts,
  );
  let sawRateLimit = candRateLimit;

  const ohlcvTf = timeframe === '1h' ? 'hour' : 'day';
  const limit = timeframe === '1h' ? 200 : 180;
  const rawSegments: TrainSegment[] = [];
  const BATCH_SIZE = 6;

  for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
    const batch = candidates.slice(offset, offset + BATCH_SIZE);
    const batchResults = await Promise.allSettled(
      batch.map(async (candidate) => {
        let candles = await fetchPoolOhlcv(
          candidate.poolAddress,
          ohlcvTf,
          limit,
          candidate.isBaseToken,
          cfg.onchainBase,
          cfg.onchainHeaders,
          httpOpts,
        );
        if (candles.length < 25 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
          candles = await fetchPoolOhlcv(
            candidate.poolAddress,
            ohlcvTf,
            limit,
            candidate.isBaseToken,
            GECKOTERMINAL_BASE,
            {},
            httpOpts,
          );
        }
        return { candidate, candles };
      }),
    );

    for (const settled of batchResults) {
      if (settled.status === 'rejected') {
        if (settled.reason instanceof RateLimitError) {
          sawRateLimit = true;
        }
        continue;
      }
      const { candidate, candles } = settled.value;
      const runs = cleanChronologicalRuns(candles, timeframe);
      for (const run of runs) {
        rawSegments.push(...buildSegmentsFromRun(candidate, run, timeframe, cfg.dataSource));
      }
    }
  }

  const seenFingerprints = new Set<string>();
  const segments: TrainSegment[] = [];
  for (const seg of rawSegments) {
    const fp =
      seg.fingerprint ?? computeSegmentFingerprint(seg.asset.mint, timeframe, seg.candles);
    if (seenFingerprints.has(fp)) {
      continue;
    }
    seenFingerprints.add(fp);
    segments.push({ ...seg, fingerprint: fp });
  }

  if (segments.length === 0) {
    if (sawRateLimit) {
      throw new RateLimitError(
        3,
        'CoinGecko/GeckoTerminal rate limit prevented building Train candle segments',
      );
    }
    if (sawUpstreamHttpError || sawUpstreamNetworkError) {
      throw new AppError(
        502,
        'COINGECKO_UPSTREAM_ERROR',
        `CoinGecko/GeckoTerminal upstream error${lastUpstreamStatus ? ` (HTTP ${lastUpstreamStatus})` : ''}`,
      );
    }
    throw new AppError(
      503,
      'NO_ELIGIBLE_DATA',
      'No eligible historical OHLCV segments available for Train',
    );
  }

  const pool: TrainPoolCache = {
    timeframe,
    segments,
    updatedAt: new Date(nowMs).toISOString(),
    source: 'live_coingecko',
  };

  await kvCacheSetWithStale(
    cacheKey,
    pool,
    CACHE_TTLS.TRAIN_POOL_SEC,
    env.TAPCHECK_KV,
    nowMs,
    CACHE_TTLS.TRAIN_POOL_STALE_SEC,
  );

  return pool;
}

function schedulePoolBackgroundRefresh(
  cacheKey: string,
  timeframe: TrainTimeframe,
  env: Env,
  opts: TrainServiceOptions,
): void {
  if (refreshInFlight.has(cacheKey)) {
    return;
  }

  const task = fetchAndStoreLivePool(timeframe, env, opts, true)
    .then(() => undefined)
    .catch((err) => {
      console.warn(
        `Background Train pool refresh failed (${timeframe}):`,
        err instanceof Error ? err.message : String(err),
      );
    })
    .finally(() => {
      refreshInFlight.delete(cacheKey);
    });

  refreshInFlight.set(cacheKey, task);

  if (opts.scheduleBackground) {
    try {
      opts.scheduleBackground(task);
    } catch {
      void task;
    }
  }
}

async function loadTrainSegmentPool(
  timeframe: TrainTimeframe,
  env: Env,
  opts: TrainServiceOptions,
  forceRefresh = false,
): Promise<TrainPoolCache> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const cacheKey = trainPoolCacheKey(mode, timeframe);

  if (!forceRefresh) {
    const cached = await kvCacheGet<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (cached && cached.segments.length > 0) {
      return cached;
    }

    const stale = await kvCacheGetStale<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale && stale.segments.length > 0) {
      schedulePoolBackgroundRefresh(cacheKey, timeframe, env, opts);
      return stale;
    }
  }

  try {
    return await fetchAndStoreLivePool(timeframe, env, opts, forceRefresh);
  } catch (err) {
    const stale = await kvCacheGetStale<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale && stale.segments.length > 0) {
      return stale;
    }
    if (err instanceof AppError && err.code === 'UPSTREAM_UNREACHABLE') {
      throw new AppError(502, 'COINGECKO_UPSTREAM_ERROR', err.message, err.details);
    }
    throw err;
  }
}

function getVisibleWindow(segment: TrainSegment, cursorIndex: number): OhlcvCandle[] {
  const start = Math.max(0, cursorIndex - (TARGET_VISIBLE_CANDLES - 1));
  const maxAllowedTs = segment.candles[cursorIndex]?.timestamp ?? Infinity;
  return segment.candles
    .slice(start, cursorIndex + 1)
    .filter((c) => c.timestamp <= maxAllowedTs)
    .map((c) => ({
      timestamp: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }));
}

function segmentsOverlap(a: TrainSegment, b: TrainSegment): boolean {
  if (a.asset.mint !== b.asset.mint || a.asset.timeframe !== b.asset.timeframe) {
    return false;
  }
  const minLen = Math.min(a.candles.length, b.candles.length);
  if (minLen === 0) return false;
  const tsSetA = new Set(a.candles.map((c) => c.timestamp));
  let overlapCount = 0;
  for (const c of b.candles) {
    if (tsSetA.has(c.timestamp)) {
      overlapCount += 1;
    }
  }
  return overlapCount / minLen >= SEGMENT_OVERLAP_THRESHOLD;
}

function filterSegmentsByAsset(
  segments: readonly TrainSegment[],
  assetFilter: string | undefined,
): TrainSegment[] {
  if (!assetFilter) {
    return [...segments];
  }
  const trimmed = assetFilter.trim();
  if (!trimmed) {
    return [...segments];
  }
  const lower = trimmed.toLowerCase();
  return segments.filter(
    (s) =>
      s.asset.mint === trimmed ||
      s.asset.symbol.toLowerCase() === lower ||
      s.asset.name.toLowerCase() === lower,
  );
}

function pickSegment(
  segments: readonly TrainSegment[],
  excludedIds: ReadonlySet<string>,
  recentSegmentIds: readonly string[],
  allowRepeatFallback: boolean,
  opts: {
    avoidOverlapWith?: readonly TrainSegment[];
    globalAssignments?: GlobalAssignmentMap;
  } = {},
): TrainSegment | null {
  if (segments.length === 0) return null;

  const assignments = opts.globalAssignments ?? {};
  const avoidOverlapWith = opts.avoidOverlapWith ?? [];

  const withIndex = segments.map((seg, idx) => ({
    seg,
    idx,
    usageCount: assignments[seg.segmentId]?.usageCount ?? 0,
    lastAssignedAtMs: assignments[seg.segmentId]?.lastAssignedAtMs ?? 0,
  }));

  const sortFresh = (a: (typeof withIndex)[number], b: (typeof withIndex)[number]) =>
    a.usageCount - b.usageCount ||
    a.lastAssignedAtMs - b.lastAssignedAtMs ||
    a.idx - b.idx;

  const freshNonOverlapping = withIndex
    .filter(
      (entry) =>
        !excludedIds.has(entry.seg.segmentId) &&
        !avoidOverlapWith.some((played) => segmentsOverlap(entry.seg, played)),
    )
    .sort(sortFresh);

  if (freshNonOverlapping.length > 0) {
    return freshNonOverlapping[0].seg;
  }

  const freshAny = withIndex
    .filter((entry) => !excludedIds.has(entry.seg.segmentId))
    .sort(sortFresh);

  if (freshAny.length > 0) {
    return freshAny[0].seg;
  }

  if (!allowRepeatFallback) {
    return null;
  }

  // Avoid immediately repeating the most recently played segment when all segments were visited
  const mostRecent = recentSegmentIds[0];
  const nonImmediate = withIndex
    .filter((entry) => entry.seg.segmentId !== mostRecent)
    .sort(
      (a, b) =>
        a.usageCount - b.usageCount ||
        a.lastAssignedAtMs - b.lastAssignedAtMs ||
        b.idx - a.idx,
    );

  if (nonImmediate.length > 0) {
    return nonImmediate[0].seg;
  }
  return segments[0];
}

function recordRecentSegmentId(recent: readonly string[], segmentId: string): string[] {
  const next = [segmentId, ...recent.filter((id) => id !== segmentId)];
  return next.slice(0, MAX_RECENT_SEGMENTS);
}

function buildHudStats(
  session: TrainSessionState,
  userStats: TrainUserStats,
): TrainHudStats {
  const accuracyPct =
    session.totalPredictions > 0
      ? round2((session.correctPredictions / session.totalPredictions) * 100)
      : 0;
  return {
    score: session.score,
    combo: session.combo,
    multiplier: getTrainComboMultiplier(session.combo),
    bestCombo: session.bestCombo,
    totalPredictions: session.totalPredictions,
    correctPredictions: session.correctPredictions,
    incorrectPredictions: session.incorrectPredictions,
    accuracyPct,
    personalBestScore: Math.max(userStats.personalBestScore, session.score),
    personalBestCombo: Math.max(userStats.personalBestCombo, session.bestCombo),
  };
}

/**
 * Starts a new endless Train session, returning ONLY the initial visible candle window
 * (zero future candles exposed) and an opaque single-use `stepToken`.
 */
export async function startTrainSession(
  req: ExtendedTrainSessionStartRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionStartResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const genId = opts.idGeneratorFn ?? defaultIdGenerator;
  const ownerId = normalizeOwnerId(req.ownerId);
  const timeframe: TrainTimeframe = req.timeframe ?? '1h';
  const requestedAsset = (req.mint ?? req.symbol ?? req.asset)?.trim() || undefined;

  await enforceTrainOwnerAuth(ownerId, opts.authToken, env, 'write');

  const [pool, userStats, globalAssignments] = await Promise.all([
    loadTrainSegmentPool(timeframe, env, opts),
    readUserStats(ownerId, env, nowMs),
    readGlobalAssignments(timeframe, env),
  ]);

  const candidateSegments = filterSegmentsByAsset(pool.segments, requestedAsset);
  if (candidateSegments.length === 0) {
    throw new AppError(
      503,
      'NO_ELIGIBLE_DATA',
      requestedAsset
        ? `No eligible historical candle segments available for asset "${requestedAsset}" on timeframe ${timeframe}`
        : 'No eligible historical OHLCV segments available for Train',
    );
  }

  const excluded = new Set<string>([
    ...userStats.recentSegmentIds,
    ...(req.excludeSegmentIds ?? []),
  ]);

  const recentSet = new Set(userStats.recentSegmentIds.slice(0, 8));
  const recentlyPlayedSegments = pool.segments.filter((s) => recentSet.has(s.segmentId));

  const segment = pickSegment(
    candidateSegments,
    excluded,
    userStats.recentSegmentIds,
    true,
    {
      avoidOverlapWith: recentlyPlayedSegments,
      globalAssignments,
    },
  );
  if (!segment) {
    throw new AppError(
      503,
      'NO_ELIGIBLE_DATA',
      'No eligible historical OHLCV segments available for Train',
    );
  }

  const sessionId = genId();
  const stepToken = genId();
  const cursorIndex = segment.initialVisibleCount - 1;

  const session: TrainSessionState = {
    sessionId,
    ownerId,
    timeframe,
    ...(requestedAsset ? { assetFilter: requestedAsset } : {}),
    stepToken,
    consumedStepTokens: [],
    currentSegment: segment,
    cursorIndex,
    visitedSegmentIds: [segment.segmentId],
    score: 0,
    combo: 0,
    bestCombo: 0,
    totalPredictions: 0,
    correctPredictions: 0,
    incorrectPredictions: 0,
    startingPersonalBestScore: userStats.personalBestScore,
    ended: false,
    expiresAtMs: nowMs + CACHE_TTLS.TRAIN_SESSION_TTL_SEC * 1000,
    startedAt: nowIso,
    updatedAt: nowIso,
  };

  const updatedStats: TrainUserStats = {
    ...userStats,
    recentSegmentIds: recordRecentSegmentId(userStats.recentSegmentIds, segment.segmentId),
    updatedAt: nowIso,
  };

  await Promise.all([
    writeSessionState(session, env),
    writeUserStats(updatedStats, env),
    recordGlobalSegmentAssignment(timeframe, segment.segmentId, nowMs, env),
  ]);

  const remainingInSegment = Math.max(0, segment.candles.length - 1 - cursorIndex);

  return {
    sessionId,
    stepToken,
    segmentId: segment.segmentId,
    asset: segment.asset,
    timeframe: segment.asset.timeframe,
    visibleCandles: getVisibleWindow(segment, cursorIndex),
    remainingInSegment,
    stats: buildHudStats(session, updatedStats),
    segmentTransition: false,
    dataStatus: 'ready',
    startedAt: nowIso,
    updatedAt: nowIso,
    ...(segment.patternType ? { patternCategory: segment.patternType } : {}),
    ...(typeof segment.qualityScore === 'number'
      ? { qualityScore: segment.qualityScore }
      : {}),
    ...(pool.source ? { poolSource: pool.source } : {}),
  };
}

/**
 * Validates a Train prediction strictly server-side using the stored segment candles,
 * enforces single-use `stepToken` anti-duplicate protection, advances the window +1
 * (or rotates seamlessly to a fresh chronological segment), and persists user records.
 */
export async function submitTrainPrediction(
  req: TrainPredictRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainPredictResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const genId = opts.idGeneratorFn ?? defaultIdGenerator;

  const session = await readSessionState(req.sessionId, env);
  if (!session) {
    throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
  }

  assertSessionNotExpired(session, nowMs);

  if (req.ownerId !== undefined) {
    const requestedOwner = normalizeOwnerId(req.ownerId);
    if (requestedOwner !== session.ownerId) {
      throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
    }
  }

  await enforceTrainOwnerAuth(session.ownerId, opts.authToken, env, 'read_or_delete');

  if (session.ended) {
    throw new AppError(409, 'TRAIN_SESSION_ENDED', 'Train session has already ended');
  }

  const consumedTokens = session.consumedStepTokens ?? [];
  if (
    consumedTokens.includes(req.stepToken) ||
    !session.stepToken ||
    session.stepToken !== req.stepToken
  ) {
    throw new AppError(
      409,
      'DUPLICATE_PREDICTION',
      'Step token already consumed or invalid; duplicate prediction rejected',
    );
  }

  // Consume stepToken synchronously before any async I/O to block concurrent duplicate submissions
  session.consumedStepTokens = [req.stepToken, ...consumedTokens].slice(
    0,
    MAX_CONSUMED_STEP_TOKENS,
  );
  session.stepToken = null;

  const prevCandle = session.currentSegment.candles[session.cursorIndex];
  const revealedCandle = session.currentSegment.candles[session.cursorIndex + 1];
  if (!prevCandle || !revealedCandle) {
    throw new AppError(
      409,
      'NO_REMAINING_CANDLES',
      'No remaining future candle in active Train segment',
    );
  }

  const actualDirection: TrainDirection =
    revealedCandle.close >= prevCandle.close ? 'UP' : 'DOWN';
  const correct = req.direction === actualDirection;
  const movePct = round2(((revealedCandle.close - prevCandle.close) / prevCandle.close) * 100);

  const nextCombo = correct ? session.combo + 1 : 0;
  const { pointsAwarded } = computeTrainPredictionPoints(correct, nextCombo);

  session.combo = nextCombo;
  if (nextCombo > session.bestCombo) {
    session.bestCombo = nextCombo;
  }
  session.score += pointsAwarded;
  session.totalPredictions += 1;
  if (correct) {
    session.correctPredictions += 1;
  } else {
    session.incorrectPredictions += 1;
  }
  session.cursorIndex += 1;
  session.updatedAt = nowIso;
  session.expiresAtMs = nowMs + CACHE_TTLS.TRAIN_SESSION_TTL_SEC * 1000;

  const milestoneReached = getTrainMilestoneReached(session.totalPredictions);

  const userStats = await readUserStats(session.ownerId, env, nowMs);
  const nextLifetimeTotal = userStats.lifetimePredictions + 1;
  const nextLifetimeCorrect = userStats.lifetimeCorrect + (correct ? 1 : 0);
  const nextLifetimeIncorrect = userStats.lifetimeIncorrect + (correct ? 0 : 1);

  let updatedUserStats: TrainUserStats = {
    ...userStats,
    personalBestScore: Math.max(userStats.personalBestScore, session.score),
    personalBestCombo: Math.max(userStats.personalBestCombo, session.bestCombo),
    lifetimePredictions: nextLifetimeTotal,
    lifetimeCorrect: nextLifetimeCorrect,
    lifetimeIncorrect: nextLifetimeIncorrect,
    lifetimeAccuracyPct:
      nextLifetimeTotal > 0 ? round2((nextLifetimeCorrect / nextLifetimeTotal) * 100) : 0,
    updatedAt: nowIso,
  };

  let segmentTransition = false;
  let dataStatus: 'ready' | 'preparing' = 'ready';
  let message: string | undefined;
  let nextStepToken: string | null = null;
  let visibleCandles = getVisibleWindow(session.currentSegment, session.cursorIndex);
  let transitionedSegmentId: string | null = null;

  const hasMoreInSegment = session.cursorIndex + 1 < session.currentSegment.candles.length;

  if (hasMoreInSegment) {
    nextStepToken = genId();
    session.stepToken = nextStepToken;
  } else {
    // End of current chronological segment: seamlessly rotate to an unvisited segment
    const visitedSet = new Set<string>(session.visitedSegmentIds);
    let nextSegment: TrainSegment | null = null;

    try {
      const [pool, globalAssignments] = await Promise.all([
        loadTrainSegmentPool(session.timeframe, env, opts, false),
        readGlobalAssignments(session.timeframe, env),
      ]);
      const scopedSegments = filterSegmentsByAsset(pool.segments, session.assetFilter);
      const playedSegments = pool.segments.filter((s) => visitedSet.has(s.segmentId));

      nextSegment = pickSegment(
        scopedSegments,
        new Set<string>([...visitedSet, ...updatedUserStats.recentSegmentIds]),
        updatedUserStats.recentSegmentIds,
        false,
        { avoidOverlapWith: playedSegments, globalAssignments },
      );
      if (!nextSegment) {
        nextSegment = pickSegment(
          scopedSegments,
          visitedSet,
          updatedUserStats.recentSegmentIds,
          false,
          { avoidOverlapWith: playedSegments, globalAssignments },
        );
      }

      if (!nextSegment) {
        const refreshedPool = await loadTrainSegmentPool(session.timeframe, env, opts, true);
        const refreshedScoped = filterSegmentsByAsset(
          refreshedPool.segments,
          session.assetFilter,
        );
        nextSegment = pickSegment(
          refreshedScoped,
          visitedSet,
          updatedUserStats.recentSegmentIds,
          false,
          { avoidOverlapWith: playedSegments, globalAssignments },
        );
      }
    } catch {
      nextSegment = null;
    }

    if (nextSegment) {
      segmentTransition = true;
      transitionedSegmentId = nextSegment.segmentId;
      session.currentSegment = nextSegment;
      session.cursorIndex = nextSegment.initialVisibleCount - 1;
      session.visitedSegmentIds = [...session.visitedSegmentIds, nextSegment.segmentId];
      nextStepToken = genId();
      session.stepToken = nextStepToken;
      visibleCandles = getVisibleWindow(nextSegment, session.cursorIndex);
      updatedUserStats = {
        ...updatedUserStats,
        recentSegmentIds: recordRecentSegmentId(
          updatedUserStats.recentSegmentIds,
          nextSegment.segmentId,
        ),
      };
    } else {
      dataStatus = 'preparing';
      session.stepToken = null;
      message = 'More verified historical candle data is being prepared.';
    }
  }

  await Promise.all([
    writeSessionState(session, env),
    writeUserStats(updatedUserStats, env),
    ...(transitionedSegmentId
      ? [recordGlobalSegmentAssignment(session.timeframe, transitionedSegmentId, nowMs, env)]
      : []),
  ]);

  const remainingInSegment =
    dataStatus === 'preparing'
      ? 0
      : Math.max(0, session.currentSegment.candles.length - 1 - session.cursorIndex);

  return {
    sessionId: session.sessionId,
    stepToken: nextStepToken,
    nextStepToken,
    segmentId: session.currentSegment.segmentId,
    asset: session.currentSegment.asset,
    timeframe: session.currentSegment.asset.timeframe,
    prediction: req.direction,
    predictedDirection: req.direction,
    actualDirection,
    correct,
    pointsAwarded,
    movePct,
    revealedCandle,
    visibleCandles,
    remainingInSegment,
    segmentTransition,
    milestoneReached,
    stats: buildHudStats(session, updatedUserStats),
    dataStatus,
    updatedAt: nowIso,
    ...(message ? { message } : {}),
  };
}

/**
 * Ends a Train session voluntarily, persists final records, and returns the session summary
 * including personal best comparison.
 */
export async function endTrainSession(
  req: TrainSessionEndRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionEndResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const session = await readSessionState(req.sessionId, env);
  if (!session) {
    throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
  }

  assertSessionNotExpired(session, nowMs);

  if (req.ownerId !== undefined) {
    const requestedOwner = normalizeOwnerId(req.ownerId);
    if (requestedOwner !== session.ownerId) {
      throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
    }
  }

  await enforceTrainOwnerAuth(session.ownerId, opts.authToken, env, 'read_or_delete');

  const userStats = await readUserStats(session.ownerId, env, nowMs);
  const wasAlreadyEnded = session.ended;

  session.ended = true;
  session.stepToken = null;
  session.updatedAt = nowIso;

  const personalBestScore = Math.max(userStats.personalBestScore, session.score);
  const personalBestCombo = Math.max(userStats.personalBestCombo, session.bestCombo);
  const isNewPersonalBest = session.score > session.startingPersonalBestScore && session.score > 0;

  const updatedUserStats: TrainUserStats = {
    ...userStats,
    personalBestScore,
    personalBestCombo,
    sessionsCompleted: wasAlreadyEnded
      ? userStats.sessionsCompleted
      : userStats.sessionsCompleted + 1,
    updatedAt: nowIso,
  };

  await Promise.all([writeSessionState(session, env), writeUserStats(updatedUserStats, env)]);

  const accuracyPct =
    session.totalPredictions > 0
      ? round2((session.correctPredictions / session.totalPredictions) * 100)
      : 0;

  return {
    sessionId: session.sessionId,
    ownerId: session.ownerId,
    totalPredictions: session.totalPredictions,
    correctPredictions: session.correctPredictions,
    incorrectPredictions: session.incorrectPredictions,
    accuracyPct,
    highestCombo: session.bestCombo,
    totalScore: session.score,
    personalBestScore,
    previousPersonalBestScore: session.startingPersonalBestScore,
    isNewPersonalBest,
    personalBestCombo,
    segmentsPlayed: session.visitedSegmentIds.length,
    endedAt: nowIso,
  };
}

/**
 * Returns persisted Train personal bests and lifetime statistics for `ownerId`.
 */
export async function getTrainUserStats(
  rawOwnerId: string | undefined,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainUserStats> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const ownerId = normalizeOwnerId(rawOwnerId);
  await enforceTrainOwnerAuth(ownerId, opts.authToken, env, 'read_or_delete');
  return readUserStats(ownerId, env, nowMs);
}

/**
 * Warms Train segment pools for all supported timeframes (`1h`, `1d`) in persistent KV cache.
 * Intended for scheduled cron maintenance and safe against upstream failures.
 */
export async function warmTrainSegmentPools(
  env: Env,
  opts: TrainServiceOptions & { forceRefresh?: boolean } = {},
): Promise<TrainPoolWarmSummary> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);

  const settledEntries = await Promise.all(
    SUPPORTED_TRAIN_TIMEFRAMES.map(async (timeframe) => {
      const cacheKey = trainPoolCacheKey(mode, timeframe);
      try {
        if (!opts.forceRefresh) {
          const fresh = await kvCacheGet<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
          if (fresh && fresh.segments.length > 0) {
            return [
              timeframe,
              {
                ok: true,
                segmentCount: fresh.segments.length,
                source: 'cache_hit' as const,
              },
            ] as const;
          }
        }

        const refreshed = await loadTrainSegmentPool(timeframe, env, opts, true);
        return [
          timeframe,
          {
            ok: true,
            segmentCount: refreshed.segments.length,
            source: 'refreshed' as const,
          },
        ] as const;
      } catch (err) {
        return [
          timeframe,
          {
            ok: false,
            segmentCount: 0,
            source: 'error' as const,
            error: err instanceof Error ? err.message : String(err),
          },
        ] as const;
      }
    }),
  );

  const results = Object.fromEntries(settledEntries) as TrainPoolWarmSummary['results'];
  return {
    warmedAt: new Date(nowMs).toISOString(),
    results,
  };
}

/**
 * Returns read-only diagnostics on Train pool readiness without triggering CoinGecko requests
 * and without exposing any historical or future OHLCV candle data.
 */
export async function getTrainPoolStatus(
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainPoolStatusResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);

  const entries = await Promise.all(
    SUPPORTED_TRAIN_TIMEFRAMES.map(async (timeframe) => {
      const cacheKey = trainPoolCacheKey(mode, timeframe);
      const fresh = await kvCacheGet<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
      const stale = fresh
        ? fresh
        : await kvCacheGetStale<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
      const activePool = fresh ?? stale;
      const assetsCount = activePool
        ? new Set(activePool.segments.map((s) => s.asset.mint)).size
        : 0;

      const status: TrainTimeframePoolStatus = {
        timeframe,
        freshCached: Boolean(fresh && fresh.segments.length > 0),
        staleCached: Boolean(stale && stale.segments.length > 0),
        segmentCount: activePool?.segments.length ?? 0,
        assetsCount,
        updatedAt: activePool?.updatedAt ?? null,
        source: activePool?.source ?? null,
      };
      return [timeframe, status] as const;
    }),
  );

  const baseStatus: TrainPoolStatusResponse = {
    ok: true,
    supportedTimeframes: SUPPORTED_TRAIN_TIMEFRAMES,
    kvBound: Boolean(env.TAPCHECK_KV),
    coingeckoMode: mode,
    pools: Object.fromEntries(entries) as Record<TrainTimeframe, TrainTimeframePoolStatus>,
    checkedAt: new Date(nowMs).toISOString(),
  };

  if (opts.poolProvider?.getStatus) {
    const providerStatus = await opts.poolProvider.getStatus(env, nowMs).catch(() => null);
    if (providerStatus && providerStatus.pools) {
      return {
        ...baseStatus,
        pools: {
          ...baseStatus.pools,
          ...providerStatus.pools,
        },
        ...(providerStatus.coingeckoMetrics
          ? { coingeckoMetrics: providerStatus.coingeckoMetrics }
          : {}),
      };
    }
  }

  return baseStatus;
}

function mapPreloadedSegment(seg: PreloadedTrainSegment): TrainSegment {
  return {
    segmentId: seg.segmentId,
    asset: seg.asset,
    initialVisibleCount: seg.initialVisibleCount,
    candles: seg.candles,
    fingerprint: seg.contentHash,
    qualityScore: seg.qualityScore,
    patternType: seg.patternCategory,
    dataSource: seg.dataSource,
  };
}

function mapPoolSource(
  source: TrainPoolSnapshot['source'],
): NonNullable<TrainPoolCache['source']> {
  switch (source) {
    case 'preloaded_snapshot':
      return 'preloaded';
    case 'kv_cache':
    case 'stale_cache':
      return 'kv_cache';
    case 'live_refresh':
      return 'live_coingecko';
  }
}

/**
 * Default TrainPoolProvider backed by the verified preloaded historical snapshot,
 * KV/memory pool cache, CoinGecko/GeckoTerminal range cache, and deduplicated
 * non-blocking background replenishment.
 */
export function createPreloadedTrainPoolProvider(): TrainPoolProvider {
  return {
    async loadPool(timeframe, env, providerOpts) {
      const poolOpts: CoingeckoServiceOptions = {
        fetchFn: providerOpts.fetchFn,
        sleepFn: providerOpts.sleepFn,
        randomFn: providerOpts.randomFn,
        nowFn: () => providerOpts.nowMs,
      };

      if (providerOpts.forceRefresh) {
        try {
          await replenishTrainPool(timeframe, env, poolOpts);
        } catch (err) {
          console.warn(
            `Preloaded Train pool force-refresh failed (${timeframe}):`,
            err instanceof Error ? err.message : String(err),
          );
        }
        const snapshot = await loadPreloadedTrainPool(timeframe, env, {
          ...poolOpts,
          forceRefresh: false,
        });
        return {
          timeframe,
          segments: snapshot.segments.map(mapPreloadedSegment),
          updatedAt: snapshot.updatedAt,
          source: mapPoolSource(snapshot.source),
        };
      }

      const snapshot = await loadPreloadedTrainPool(timeframe, env, {
        ...poolOpts,
        forceRefresh: false,
      });

      if (
        (snapshot.source === 'preloaded_snapshot' || snapshot.source === 'stale_cache') &&
        providerOpts.scheduleBackground &&
        !preloadedRefreshInFlight.has(timeframe)
      ) {
        preloadedRefreshInFlight.add(timeframe);
        const bgTask = replenishTrainPool(timeframe, env, poolOpts)
          .catch(() => undefined)
          .finally(() => {
            preloadedRefreshInFlight.delete(timeframe);
          });
        try {
          providerOpts.scheduleBackground(bgTask);
        } catch {
          void bgTask;
        }
      }

      return {
        timeframe,
        segments: snapshot.segments.map(mapPreloadedSegment),
        updatedAt: snapshot.updatedAt,
        source: mapPoolSource(snapshot.source),
      };
    },

    async getStatus(env, nowMs) {
      const [status1h, status1d] = await Promise.all([
        getPreloadedPoolStatus('1h', env, { nowFn: () => nowMs }),
        getPreloadedPoolStatus('1d', env, { nowFn: () => nowMs }),
      ]);

      const toTimeframeStatus = (
        s: Awaited<ReturnType<typeof getPreloadedPoolStatus>>,
      ): TrainTimeframePoolStatus => ({
        timeframe: s.timeframe,
        freshCached: s.poolSource === 'kv_cache' || s.poolSource === 'preloaded_snapshot',
        staleCached: s.stale,
        segmentCount: s.totalSegments,
        assetsCount: s.assets.length,
        updatedAt: s.updatedAt,
        source: s.poolSource,
        byPattern: s.byPattern,
        assets: s.assets,
      });

      return {
        pools: {
          '1h': toTimeframeStatus(status1h),
          '1d': toTimeframeStatus(status1d),
        },
        coingeckoMetrics: getTrainCoinGeckoMetrics(),
      };
    },
  };
}
