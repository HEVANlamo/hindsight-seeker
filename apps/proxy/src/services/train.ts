import {
  SUPPORTED_TRAIN_TIMEFRAMES,
  TRAIN_PREDICTIONS_PER_ROUND,
  computeTrainPredictionPoints,
  getTrainComboMultiplier,
  getTrainMilestoneReached,
  sha256Hex,
  type OhlcvCandle,
  type TrainAssetInfo,
  type TrainDirection,
  type TrainHudStats,
  type TrainIndicatorCustomParams,
  type TrainPrecomputedIndicators,
  type TrainPredictRequest,
  type TrainPredictResponse,
  type TrainSessionEndRequest,
  type TrainSessionEndResponse,
  type TrainSessionIndicatorsRequest,
  type TrainSessionIndicatorsResponse,
  type TrainSessionStartRequest,
  type TrainSessionStartResponse,
  type TrainSessionStatusRequest,
  type TrainSessionStatusResponse,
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
  getCausalIndicatorsForSegmentCursor,
  getIndicatorCacheMetrics,
  warmIndicatorCacheForPool,
  type IndicatorCacheMetrics,
} from './trainIndicatorCache';
import {
  TRAIN_TIMEFRAME_CONFIG,
  computeRawRunHash,
  getCachedRawRunsSync,
  getTrainCoinGeckoMetrics,
  getTrainPoolStatus as getPreloadedPoolStatus,
  loadPreloadedTrainPool,
  rawOhlcvSeriesKey,
  readRawHistoricalOhlcv,
  replenishTrainPool,
  storeRawHistoricalOhlcv,
  type PreloadedTrainSegment,
  type TrainCoinGeckoMetrics,
  type TrainPatternCategory,
  type TrainPoolSnapshot,
} from './trainPool';

export { SUPPORTED_TRAIN_TIMEFRAMES };

export interface TrainSegment {
  segmentId: string;
  coinId?: string;
  asset: TrainAssetInfo;
  initialVisibleCount: number;
  candles: OhlcvCandle[];
  fingerprint?: string;
  qualityScore?: number;
  patternType?: 'bullish' | 'bearish' | 'mixed';
  dataSource?: string;
  rawSeriesKey?: string;
  rawHash?: string;
  runIndex?: number;
  segmentStartInRun?: number;
  warmupCandleCount?: number;
  predictionCount?: number;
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
  indicatorCacheMetrics?: IndicatorCacheMetrics;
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

interface TrainPredictionIdempotencyRecord {
  predictionRequestId: string;
  sessionId: string;
  stepToken: string;
  stepId: string;
  stepSequence: number;
  direction: TrainDirection;
  response: TrainPredictResponse;
  createdAt: string;
}

interface TrainSessionState {
  sessionId: string;
  ownerId: string;
  timeframe: TrainTimeframe;
  assetFilter?: string;
  stepToken: string | null;
  consumedStepTokens?: string[];
  idempotencyRecords?: Record<string, TrainPredictionIdempotencyRecord>;
  currentSegment: TrainSegment;
  cursorIndex: number;
  roundNumber: number;
  predictionsInRound: number;
  maxPredictionsPerRound: number;
  roundsCompleted: number;
  visitedSegmentIds: string[];
  visitedCoinIds: string[];
  preparedNextSegment: TrainSegment | null;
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
const ROUND_PREDICTIONS = TRAIN_PREDICTIONS_PER_ROUND; // 6
const PREFERRED_SEGMENT_LEN = TARGET_VISIBLE_CANDLES + ROUND_PREDICTIONS; // 56
const WARMUP_PREFIX_CANDLES = 200;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_CANDLE_WICK_RATIO = 4.0;
const MAX_RECENT_SEGMENTS = 64;
const MAX_RECENT_COINS = 16;
const MAX_CONSUMED_STEP_TOKENS = 128;
const MAX_IDEMPOTENCY_RECORDS = 64;
const MAX_MEM_IDEMPOTENCY_ENTRIES = 1024;
const MAX_GLOBAL_ASSIGNMENTS = 512;
const SEGMENT_OVERLAP_THRESHOLD = 0.35;

const OWNER_ID_REGEX = /^[A-Za-z0-9_-]{3,64}$/;

const memTrainSessions = new Map<string, TrainSessionState>();
const memTrainUserStats = new Map<string, TrainUserStats>();
const memPredictIdempotency = new Map<string, TrainPredictionIdempotencyRecord>();
const sessionLockTails = new Map<string, Promise<void>>();
const memGlobalAssignments = new Map<TrainTimeframe, GlobalAssignmentMap>();
const memLiveRawRuns = new Map<string, OhlcvCandle[][]>();
const refreshInFlight = new Map<string, Promise<void>>();
const preloadedRefreshInFlight = new Set<string>();

export function clearTrainMemoryStore(): void {
  memTrainSessions.clear();
  memTrainUserStats.clear();
  memPredictIdempotency.clear();
  memGlobalAssignments.clear();
  memLiveRawRuns.clear();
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
    recentCoinIds: [],
    updatedAt: nowIso,
  };
}

function trainSessionKey(sessionId: string): string {
  return `train:session:${sessionId}`;
}

function trainStatsKey(ownerId: string): string {
  return `train:stats:${ownerId}`;
}

function trainPredictIdempotencyKey(sessionId: string, predictionRequestId: string): string {
  return `train:predict_idemp:${sessionId}:${predictionRequestId}`;
}

function trainGlobalAssignmentsKey(timeframe: TrainTimeframe): string {
  return `train:global_assignments:v1:${timeframe}`;
}

function trainPoolCacheKey(mode: CoingeckoMode, timeframe: TrainTimeframe): string {
  return `train:pool:v2:${mode}:${timeframe}`;
}

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

function buildTrainStepId(
  session: Pick<
    TrainSessionState,
    'currentSegment' | 'roundNumber' | 'predictionsInRound' | 'totalPredictions'
  >,
): string {
  return `${session.currentSegment.segmentId}:r${session.roundNumber ?? 1}:s${session.predictionsInRound ?? 0}:seq${session.totalPredictions}`;
}

interface TrainLifecycleLogEvent {
  sessionId: string;
  stepId: string | null;
  stepSequence: number | null;
  predictionRequestId: string | null;
  tokenState:
    | 'active'
    | 'consumed_valid'
    | 'idempotent_hit'
    | 'consumed'
    | 'invalid'
    | 'unavailable'
    | 'conflict'
    | 'ended'
    | 'missing';
  outcome: string;
  errorCategory: string | null;
}

function logTrainLifecycleEvent(
  channel: 'predict' | 'status',
  event: TrainLifecycleLogEvent,
): void {
  console.info(`[train:${channel}]`, JSON.stringify(event));
}

async function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = sessionLockTails.get(sessionId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(
    () => current,
    () => current,
  );
  sessionLockTails.set(sessionId, tail);

  try {
    await prev.catch(() => undefined);
    return await fn();
  } finally {
    release();
    if (sessionLockTails.get(sessionId) === tail) {
      sessionLockTails.delete(sessionId);
    }
  }
}

function compareUserStatsFreshness(a: TrainUserStats, b: TrainUserStats): number {
  const predDiff = a.lifetimePredictions - b.lifetimePredictions;
  if (predDiff !== 0) return predDiff;
  const sessDiff = a.sessionsCompleted - b.sessionsCompleted;
  if (sessDiff !== 0) return sessDiff;
  const aUpdated = Date.parse(a.updatedAt) || 0;
  const bUpdated = Date.parse(b.updatedAt) || 0;
  return aUpdated - bUpdated;
}

function compareSessionFreshness(a: TrainSessionState, b: TrainSessionState): number {
  const predDiff = a.totalPredictions - b.totalPredictions;
  if (predDiff !== 0) return predDiff;
  const endedDiff = (a.ended ? 1 : 0) - (b.ended ? 1 : 0);
  if (endedDiff !== 0) return endedDiff;
  const aUpdated = Date.parse(a.updatedAt) || 0;
  const bUpdated = Date.parse(b.updatedAt) || 0;
  return aUpdated - bUpdated;
}

function getCoinKey(seg: Pick<TrainSegment, 'coinId' | 'asset'>): string {
  return seg.coinId ?? seg.asset.coinId ?? seg.asset.mint;
}

function computeMaxPredictionsForSegment(seg: TrainSegment): number {
  const available = Math.max(1, seg.candles.length - seg.initialVisibleCount);
  return Math.min(ROUND_PREDICTIONS, available);
}

async function readUserStats(
  ownerId: string,
  env: Env,
  nowMs: number,
): Promise<TrainUserStats> {
  const mem = memTrainUserStats.get(ownerId);
  let fromKv: TrainUserStats | null = null;
  if (env.TAPCHECK_KV) {
    const rawKv = await env.TAPCHECK_KV.get<TrainUserStats>(
      trainStatsKey(ownerId),
      'json',
    ).catch(() => null);
    if (rawKv && typeof rawKv.ownerId === 'string') {
      fromKv = {
        ...rawKv,
        recentCoinIds: Array.isArray(rawKv.recentCoinIds) ? rawKv.recentCoinIds : [],
      };
    }
  }

  let chosen: TrainUserStats | null = null;
  if (mem && fromKv) {
    chosen = compareUserStatsFreshness(fromKv, mem) > 0 ? fromKv : mem;
  } else {
    chosen = mem ?? fromKv ?? null;
  }

  if (chosen) {
    const cloned = cloneValue(chosen);
    memTrainUserStats.set(ownerId, cloneValue(cloned));
    return cloned;
  }
  return createEmptyUserStats(ownerId, new Date(nowMs).toISOString());
}

async function writeUserStats(stats: TrainUserStats, env: Env): Promise<void> {
  memTrainUserStats.set(stats.ownerId, cloneValue(stats));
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
  scheduleBackground?: (task: Promise<unknown>) => void,
): Promise<void> {
  const current = memGlobalAssignments.get(timeframe)
    ? { ...memGlobalAssignments.get(timeframe)! }
    : await readGlobalAssignments(timeframe, env);
  const existing = current[segmentId];
  current[segmentId] = {
    usageCount: (existing?.usageCount ?? 0) + 1,
    lastAssignedAtMs: nowMs,
  };

  let nextMap = current;
  const entries = Object.entries(current);
  if (entries.length > MAX_GLOBAL_ASSIGNMENTS) {
    entries.sort((a, b) => b[1].lastAssignedAtMs - a[1].lastAssignedAtMs);
    const trimmed: GlobalAssignmentMap = {};
    for (const [key, val] of entries.slice(0, MAX_GLOBAL_ASSIGNMENTS)) {
      trimmed[key] = val;
    }
    nextMap = trimmed;
  }

  memGlobalAssignments.set(timeframe, nextMap);
  if (!env.TAPCHECK_KV) return;

  const kvPutTask = env.TAPCHECK_KV.put(
    trainGlobalAssignmentsKey(timeframe),
    JSON.stringify(nextMap),
  ).catch(() => undefined);

  if (scheduleBackground) {
    try {
      scheduleBackground(kvPutTask);
    } catch {
      void kvPutTask;
    }
  } else {
    await kvPutTask;
  }
}

async function readSessionState(
  sessionId: string,
  env: Env,
): Promise<TrainSessionState | null> {
  const mem = memTrainSessions.get(sessionId);
  let fromKv: TrainSessionState | null = null;
  if (env.TAPCHECK_KV) {
    const rawKv = await env.TAPCHECK_KV.get<TrainSessionState>(
      trainSessionKey(sessionId),
      'json',
    ).catch(() => null);
    if (rawKv && typeof rawKv.sessionId === 'string') {
      fromKv = rawKv;
    }
  }

  let chosen: TrainSessionState | null = null;
  if (mem && fromKv) {
    // Pick strictly newer state: prevents stale isolate cache from shadowing KV
    // and prevents KV eventual-consistency lag from rolling back a fresher isolate write.
    chosen = compareSessionFreshness(fromKv, mem) > 0 ? fromKv : mem;
  } else {
    chosen = mem ?? fromKv ?? null;
  }

  if (!chosen) {
    return null;
  }

  const cloned = cloneValue(chosen);
  memTrainSessions.set(sessionId, cloneValue(cloned));
  return cloned;
}

async function writeSessionState(session: TrainSessionState, env: Env): Promise<void> {
  memTrainSessions.set(session.sessionId, cloneValue(session));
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

function setMemPredictIdempotency(
  key: string,
  record: TrainPredictionIdempotencyRecord,
): void {
  if (memPredictIdempotency.has(key)) {
    memPredictIdempotency.delete(key);
  }
  memPredictIdempotency.set(key, cloneValue(record));
  while (memPredictIdempotency.size > MAX_MEM_IDEMPOTENCY_ENTRIES) {
    const oldestKey = memPredictIdempotency.keys().next().value;
    if (oldestKey === undefined) break;
    memPredictIdempotency.delete(oldestKey);
  }
}

async function readPredictIdempotencyRecord(
  session: TrainSessionState,
  predictionRequestId: string,
  env: Env,
): Promise<TrainPredictionIdempotencyRecord | null> {
  const fromSession = session.idempotencyRecords?.[predictionRequestId];
  if (fromSession && fromSession.sessionId === session.sessionId) {
    return cloneValue(fromSession);
  }

  const key = trainPredictIdempotencyKey(session.sessionId, predictionRequestId);
  const fromMem = memPredictIdempotency.get(key);
  if (fromMem && fromMem.sessionId === session.sessionId) {
    return cloneValue(fromMem);
  }

  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<TrainPredictionIdempotencyRecord>(
      key,
      'json',
    ).catch(() => null);
    if (
      fromKv &&
      fromKv.sessionId === session.sessionId &&
      fromKv.predictionRequestId === predictionRequestId
    ) {
      setMemPredictIdempotency(key, fromKv);
      return cloneValue(fromKv);
    }
  }

  return null;
}

async function writePredictIdempotencyRecord(
  record: TrainPredictionIdempotencyRecord,
  env: Env,
): Promise<void> {
  const key = trainPredictIdempotencyKey(record.sessionId, record.predictionRequestId);
  setMemPredictIdempotency(key, record);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(key, JSON.stringify(record), {
    expirationTtl: CACHE_TTLS.TRAIN_SESSION_TTL_SEC,
  }).catch((err) => {
    console.error(
      'KV put failed in writePredictIdempotencyRecord:',
      err instanceof Error ? err.message : String(err),
    );
  });
}

function appendSessionIdempotencyRecord(
  existing: Record<string, TrainPredictionIdempotencyRecord> | undefined,
  record: TrainPredictionIdempotencyRecord,
): Record<string, TrainPredictionIdempotencyRecord> {
  const merged: Record<string, TrainPredictionIdempotencyRecord> = {
    ...(existing ?? {}),
    [record.predictionRequestId]: cloneValue(record),
  };
  const entries = Object.entries(merged);
  if (entries.length <= MAX_IDEMPOTENCY_RECORDS) {
    return merged;
  }
  entries.sort((a, b) => a[1].stepSequence - b[1].stepSequence);
  const trimmed: Record<string, TrainPredictionIdempotencyRecord> = {};
  for (const [k, v] of entries.slice(entries.length - MAX_IDEMPOTENCY_RECORDS)) {
    trimmed[k] = v;
  }
  return trimmed;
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

  const expectedStepSec = TRAIN_TIMEFRAME_CONFIG[timeframe]?.stepSec ?? 3600;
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
  const lengthScore = Math.min(30, (candles.length / PREFERRED_SEGMENT_LEN) * 30);
  return round2(Math.min(100, activeScore + volScore + lengthScore));
}

function buildSegmentsFromRun(
  candidate: DailyPoolCandidate,
  run: readonly OhlcvCandle[],
  runIndex: number,
  rawSeriesKey: string,
  rawHash: string,
  coinId: string,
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
    coinId,
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
  };

  const pushSlice = (
    slice: OhlcvCandle[],
    initialVisibleCount: number,
    sliceIdx: number,
    segmentStartInRun: number,
  ) => {
    if (!isHealthySegmentCandles(slice, initialVisibleCount)) {
      return;
    }
    const startTs = slice[0].timestamp;
    const endTs = slice[slice.length - 1].timestamp;
    segments.push({
      segmentId: `${candidate.mint.slice(0, 8)}:${timeframe}:${startTs}:${endTs}:${sliceIdx}`,
      coinId,
      asset,
      initialVisibleCount,
      candles: slice,
      fingerprint: computeSegmentFingerprint(candidate.mint, timeframe, slice),
      qualityScore: scoreSegmentQuality(slice),
      patternType: classifyPatternType(slice),
      dataSource,
      rawSeriesKey,
      rawHash,
      runIndex,
      segmentStartInRun,
      warmupCandleCount: segmentStartInRun,
      predictionCount: slice.length - initialVisibleCount,
    });
  };

  if (run.length >= WARMUP_PREFIX_CANDLES + PREFERRED_SEGMENT_LEN) {
    let offset = WARMUP_PREFIX_CANDLES;
    let sliceIdx = 0;
    while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
      const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
      pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, offset);
      offset += PREFERRED_SEGMENT_LEN;
      sliceIdx += 1;
    }
  } else if (run.length >= PREFERRED_SEGMENT_LEN) {
    let offset = 0;
    let sliceIdx = 0;
    while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
      const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
      pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, offset);
      offset += PREFERRED_SEGMENT_LEN;
      sliceIdx += 1;
    }
    if (segments.length > 0) {
      return segments;
    }
  }

  if (segments.length === 0) {
    const fallbackMinLen = FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES;
    if (run.length >= fallbackMinLen) {
      const futureLen = Math.min(
        ROUND_PREDICTIONS,
        Math.max(FALLBACK_MIN_FUTURE_CANDLES, run.length - FALLBACK_MIN_VISIBLE_CANDLES),
      );
      const initialVisibleCount = Math.min(TARGET_VISIBLE_CANDLES, run.length - futureLen);
      pushSlice(run.slice(), initialVisibleCount, 0, 0);
    }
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

  const spec = TRAIN_TIMEFRAME_CONFIG[timeframe];
  const ohlcvOpts = spec.aggregate > 1 ? { aggregate: spec.aggregate } : undefined;
  const rawSegments: TrainSegment[] = [];
  const BATCH_SIZE = 6;
  const nowIso = new Date(nowMs).toISOString();

  for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
    const batch = candidates.slice(offset, offset + BATCH_SIZE);
    const batchResults = await Promise.allSettled(
      batch.map(async (candidate) => {
        let candles = await fetchPoolOhlcv(
          candidate.poolAddress,
          spec.apiTimeframe,
          spec.fetchLimit,
          candidate.isBaseToken,
          cfg.onchainBase,
          cfg.onchainHeaders,
          httpOpts,
          ohlcvOpts,
        );
        if (candles.length < 25 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
          candles = await fetchPoolOhlcv(
            candidate.poolAddress,
            spec.apiTimeframe,
            spec.fetchLimit,
            candidate.isBaseToken,
            GECKOTERMINAL_BASE,
            {},
            httpOpts,
            ohlcvOpts,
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
      if (runs.length === 0) continue;

      const coinId = `solana:${candidate.mint.slice(0, 8).toLowerCase()}`;
      const seriesKey = rawOhlcvSeriesKey(coinId, timeframe);
      const rawHash = computeRawRunHash(coinId, timeframe, runs);
      memLiveRawRuns.set(seriesKey, runs);
      const flatCount = runs.reduce((acc, r) => acc + r.length, 0);
      const lastRun = runs[runs.length - 1];
      await storeRawHistoricalOhlcv(
        {
          version: 1,
          coinId,
          mint: candidate.mint,
          symbol: candidate.symbol,
          name: candidate.name,
          poolAddress: candidate.poolAddress,
          poolLiquidityUsd:
            typeof candidate.liquidityUsd === 'number' && Number.isFinite(candidate.liquidityUsd)
              ? round2(candidate.liquidityUsd)
              : null,
          timeframe,
          dataSource: cfg.dataSource,
          rawHash,
          startTimestamp: runs[0][0].timestamp,
          endTimestamp: lastRun[lastRun.length - 1].timestamp,
          candleCount: flatCount,
          runs,
          updatedAt: nowIso,
        },
        env,
      );

      for (let runIdx = 0; runIdx < runs.length; runIdx += 1) {
        rawSegments.push(
          ...buildSegmentsFromRun(
            candidate,
            runs[runIdx],
            runIdx,
            seriesKey,
            rawHash,
            coinId,
            timeframe,
            cfg.dataSource,
          ),
        );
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
    updatedAt: nowIso,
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
      s.asset.name.toLowerCase() === lower ||
      (s.coinId && s.coinId.toLowerCase() === lower),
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
    currentCoinKey?: string | null;
    recentCoinIds?: readonly string[];
  } = {},
): TrainSegment | null {
  if (segments.length === 0) return null;

  const assignments = opts.globalAssignments ?? {};
  const avoidOverlapWith = opts.avoidOverlapWith ?? [];
  const currentCoinKey = opts.currentCoinKey ?? null;
  const recentCoinsWindow = new Set((opts.recentCoinIds ?? []).slice(0, 5));

  const withMeta = segments.map((seg, idx) => {
    const coinKey = getCoinKey(seg);
    const isSameCurrentCoin = currentCoinKey !== null && coinKey === currentCoinKey ? 1 : 0;
    const isRecentCoin = recentCoinsWindow.has(coinKey) ? 1 : 0;
    return {
      seg,
      idx,
      isSameCurrentCoin,
      isRecentCoin,
      usageCount: assignments[seg.segmentId]?.usageCount ?? 0,
      lastAssignedAtMs: assignments[seg.segmentId]?.lastAssignedAtMs ?? 0,
    };
  });

  const sortFresh = (a: (typeof withMeta)[number], b: (typeof withMeta)[number]) =>
    a.isSameCurrentCoin - b.isSameCurrentCoin ||
    a.isRecentCoin - b.isRecentCoin ||
    a.usageCount - b.usageCount ||
    a.lastAssignedAtMs - b.lastAssignedAtMs ||
    a.idx - b.idx;

  // Priority 1: unvisited, non-overlapping, different coin from current & recent
  const freshDistinctCoin = withMeta
    .filter(
      (entry) =>
        !excludedIds.has(entry.seg.segmentId) &&
        entry.isSameCurrentCoin === 0 &&
        !avoidOverlapWith.some((played) => segmentsOverlap(entry.seg, played)),
    )
    .sort(sortFresh);

  if (freshDistinctCoin.length > 0) {
    return freshDistinctCoin[0].seg;
  }

  // Priority 2: unvisited, non-overlapping (even if same coin when asset filter or small pool)
  const freshNonOverlapping = withMeta
    .filter(
      (entry) =>
        !excludedIds.has(entry.seg.segmentId) &&
        !avoidOverlapWith.some((played) => segmentsOverlap(entry.seg, played)),
    )
    .sort(sortFresh);

  if (freshNonOverlapping.length > 0) {
    return freshNonOverlapping[0].seg;
  }

  // Priority 3: any unvisited segment
  const freshAny = withMeta
    .filter((entry) => !excludedIds.has(entry.seg.segmentId))
    .sort(sortFresh);

  if (freshAny.length > 0) {
    return freshAny[0].seg;
  }

  if (!allowRepeatFallback) {
    return null;
  }

  // Priority 4 (endless mode fallback): pick least-used segment on a DIFFERENT coin, never immediate repeat
  const mostRecent = recentSegmentIds[0];
  const nonImmediate = withMeta
    .filter((entry) => entry.seg.segmentId !== mostRecent)
    .sort(sortFresh);

  if (nonImmediate.length > 0) {
    return nonImmediate[0].seg;
  }
  return segments[0];
}

function recordRecentSegmentId(recent: readonly string[], segmentId: string): string[] {
  const next = [segmentId, ...recent.filter((id) => id !== segmentId)];
  return next.slice(0, MAX_RECENT_SEGMENTS);
}

function recordRecentCoinId(recent: readonly string[] | undefined, coinKey: string): string[] {
  const list = recent ?? [];
  const next = [coinKey, ...list.filter((id) => id !== coinKey)];
  return next.slice(0, MAX_RECENT_COINS);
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

async function resolveRawRunsForSegment(
  segment: TrainSegment,
  env: Env,
): Promise<readonly (readonly OhlcvCandle[])[] | null> {
  const coinId = getCoinKey(segment);
  const tf = segment.asset.timeframe;

  const syncRuns = getCachedRawRunsSync(coinId, tf);
  if (syncRuns && syncRuns.length > 0) {
    return syncRuns;
  }

  const liveRuns = segment.rawSeriesKey ? memLiveRawRuns.get(segment.rawSeriesKey) : undefined;
  if (liveRuns && liveRuns.length > 0) {
    return liveRuns;
  }

  const kvSeries = await readRawHistoricalOhlcv(coinId, tf, env);
  if (kvSeries && kvSeries.runs.length > 0) {
    return kvSeries.runs;
  }

  return null;
}

async function computeCausalIndicatorsForSessionStep(
  segment: TrainSegment,
  cursorIndex: number,
  env: Env,
  opts: TrainServiceOptions,
  customParams?: TrainIndicatorCustomParams,
): Promise<{
  indicators: TrainPrecomputedIndicators;
  customSma?: (number | null)[];
  params: Required<TrainIndicatorCustomParams>;
}> {
  const rawRuns = await resolveRawRunsForSegment(segment, env);
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();

  const res = await getCausalIndicatorsForSegmentCursor({
    segment: {
      coinId: getCoinKey(segment),
      asset: segment.asset,
      candles: segment.candles,
      runIndex: segment.runIndex,
      segmentStartInRun: segment.segmentStartInRun,
      rawHash: segment.rawHash,
    },
    rawRuns,
    cursorIndexInSegment: cursorIndex,
    env,
    customParams,
    visibleWindowSize: TARGET_VISIBLE_CANDLES,
    nowMs,
    scheduleBackground: opts.scheduleBackground,
  });

  return {
    indicators: res.indicators,
    ...(res.customSma ? { customSma: res.customSma } : {}),
    params: res.params,
  };
}

function preloadNextRoundFromPool(
  poolSegments: readonly TrainSegment[],
  currentSegment: TrainSegment,
  visitedSegmentIds: readonly string[],
  recentSegmentIds: readonly string[],
  recentCoinIds: readonly string[],
  globalAssignments: GlobalAssignmentMap,
  assetFilter: string | undefined,
): TrainSegment | null {
  const scopedSegments = filterSegmentsByAsset(poolSegments, assetFilter);
  if (scopedSegments.length === 0) return null;

  const currentCoinKey = getCoinKey(currentSegment);
  const visitedSet = new Set<string>([...visitedSegmentIds, currentSegment.segmentId]);
  const playedSegments = poolSegments.filter((s) => visitedSet.has(s.segmentId));
  const recentSet = new Set<string>([...visitedSet, ...recentSegmentIds]);

  return (
    pickSegment(scopedSegments, recentSet, recentSegmentIds, false, {
      avoidOverlapWith: playedSegments,
      globalAssignments,
      currentCoinKey,
      recentCoinIds,
    }) ??
    pickSegment(scopedSegments, visitedSet, recentSegmentIds, true, {
      avoidOverlapWith: playedSegments,
      globalAssignments,
      currentCoinKey,
      recentCoinIds,
    })
  );
}

function scheduleNextRoundIndicatorWarmup(
  nextSegment: TrainSegment | null,
  env: Env,
  opts: TrainServiceOptions,
): void {
  if (!nextSegment) return;
  const task = computeCausalIndicatorsForSessionStep(
    nextSegment,
    nextSegment.initialVisibleCount - 1,
    env,
    opts,
  ).catch(() => undefined);

  if (opts.scheduleBackground) {
    try {
      opts.scheduleBackground(task);
    } catch {
      void task;
    }
  } else {
    void task;
  }
}

/**
 * Starts a new endless Train session (6 prediction opportunities per coin round),
 * preloads the next coin round + causal indicators, and returns ONLY visible candles.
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
  const timeframe: TrainTimeframe = req.timeframe ?? '5m';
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
  const recentCoinIds = userStats.recentCoinIds ?? [];

  const segment = pickSegment(
    candidateSegments,
    excluded,
    userStats.recentSegmentIds,
    true,
    {
      avoidOverlapWith: recentlyPlayedSegments,
      globalAssignments,
      recentCoinIds,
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
  const maxPredictionsPerRound = computeMaxPredictionsForSegment(segment);
  const currentCoinKey = getCoinKey(segment);

  const nextRecentSegmentIds = recordRecentSegmentId(userStats.recentSegmentIds, segment.segmentId);
  const nextRecentCoinIds = recordRecentCoinId(recentCoinIds, currentCoinKey);

  const preparedNextSegment = preloadNextRoundFromPool(
    pool.segments,
    segment,
    [segment.segmentId],
    nextRecentSegmentIds,
    nextRecentCoinIds,
    globalAssignments,
    requestedAsset,
  );

  const session: TrainSessionState = {
    sessionId,
    ownerId,
    timeframe,
    ...(requestedAsset ? { assetFilter: requestedAsset } : {}),
    stepToken,
    consumedStepTokens: [],
    idempotencyRecords: {},
    currentSegment: segment,
    cursorIndex,
    roundNumber: 1,
    predictionsInRound: 0,
    maxPredictionsPerRound,
    roundsCompleted: 0,
    visitedSegmentIds: [segment.segmentId],
    visitedCoinIds: [currentCoinKey],
    preparedNextSegment,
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
    recentSegmentIds: nextRecentSegmentIds,
    recentCoinIds: nextRecentCoinIds,
    updatedAt: nowIso,
  };

  const [indicatorResult] = await Promise.all([
    computeCausalIndicatorsForSessionStep(segment, cursorIndex, env, opts),
    writeSessionState(session, env),
    writeUserStats(updatedStats, env),
    recordGlobalSegmentAssignment(
      timeframe,
      segment.segmentId,
      nowMs,
      env,
      opts.scheduleBackground,
    ),
  ]);

  // Warm the preloaded next coin's indicator cache in background
  scheduleNextRoundIndicatorWarmup(preparedNextSegment, env, opts);

  return {
    sessionId,
    stepToken,
    stepId: buildTrainStepId(session),
    stepSequence: session.totalPredictions,
    segmentId: segment.segmentId,
    asset: segment.asset,
    timeframe: segment.asset.timeframe,
    visibleCandles: getVisibleWindow(segment, cursorIndex),
    remainingInSegment: maxPredictionsPerRound,
    roundNumber: 1,
    predictionsInRound: 0,
    maxPredictionsPerRound,
    remainingInRound: maxPredictionsPerRound,
    roundsCompleted: 0,
    nextRoundPreloaded: Boolean(preparedNextSegment),
    precomputedIndicators: indicatorResult.indicators,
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
 * Validates a Train prediction strictly server-side, enforces single-use `stepToken`
 * anti-duplicate protection + idempotency (`predictionRequestId`), serializes per-session
 * mutations atomically, advances the 6-prediction round (or transitions seamlessly to the
 * preloaded next coin while preserving global session stats), and returns strictly causal
 * precomputed indicators.
 */
export async function submitTrainPrediction(
  req: TrainPredictRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainPredictResponse> {
  const predictionRequestId = req.predictionRequestId?.trim() || undefined;

  return withSessionLock(req.sessionId, async () => {
    const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const genId = opts.idGeneratorFn ?? defaultIdGenerator;

    const session = await readSessionState(req.sessionId, env);
    if (!session) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: null,
        stepSequence: null,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'missing',
        outcome: 'rejected',
        errorCategory: 'session_not_found',
      });
      throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
    }

    const currentStepId = buildTrainStepId(session);
    const currentStepSequence = session.totalPredictions;

    try {
      assertSessionNotExpired(session, nowMs);
    } catch (err) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'missing',
        outcome: 'rejected',
        errorCategory: 'session_expired',
      });
      throw err;
    }

    if (req.ownerId !== undefined) {
      const requestedOwner = normalizeOwnerId(req.ownerId);
      if (requestedOwner !== session.ownerId) {
        logTrainLifecycleEvent('predict', {
          sessionId: req.sessionId,
          stepId: currentStepId,
          stepSequence: currentStepSequence,
          predictionRequestId: predictionRequestId ?? null,
          tokenState: session.stepToken ? 'active' : 'unavailable',
          outcome: 'rejected',
          errorCategory: 'forbidden',
        });
        throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
      }
    }

    try {
      await enforceTrainOwnerAuth(session.ownerId, opts.authToken, env, 'read_or_delete');
    } catch (err) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: session.stepToken ? 'active' : 'unavailable',
        outcome: 'rejected',
        errorCategory: 'unauthorized',
      });
      throw err;
    }

    if (session.ended) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'ended',
        outcome: 'rejected',
        errorCategory: 'session_ended',
      });
      throw new AppError(409, 'TRAIN_SESSION_ENDED', 'Train session has already ended');
    }

    // Check idempotency record BEFORE validating stepToken so safe retries of completed predictions replay cleanly
    if (predictionRequestId) {
      const existingRecord = await readPredictIdempotencyRecord(
        session,
        predictionRequestId,
        env,
      );
      if (existingRecord) {
        const matchesOriginal =
          existingRecord.sessionId === req.sessionId &&
          existingRecord.direction === req.direction &&
          existingRecord.stepToken === req.stepToken;
        if (matchesOriginal) {
          logTrainLifecycleEvent('predict', {
            sessionId: req.sessionId,
            stepId: existingRecord.stepId,
            stepSequence: existingRecord.stepSequence,
            predictionRequestId,
            tokenState: 'idempotent_hit',
            outcome: 'idempotent_replay',
            errorCategory: null,
          });
          return {
            ...cloneValue(existingRecord.response),
            predictionRequestId,
            idempotentReplay: true,
          };
        }

        logTrainLifecycleEvent('predict', {
          sessionId: req.sessionId,
          stepId: currentStepId,
          stepSequence: currentStepSequence,
          predictionRequestId,
          tokenState: 'conflict',
          outcome: 'rejected',
          errorCategory: 'idempotency_conflict',
        });
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Prediction request ID was already used for a different prediction',
          {
            errorCategory: 'idempotency_conflict',
            currentStepSequence: session.totalPredictions,
          },
        );
      }
    }

    const consumedTokens = session.consumedStepTokens ?? [];
    if (consumedTokens.includes(req.stepToken)) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'consumed',
        outcome: 'rejected',
        errorCategory: 'step_already_consumed',
      });
      throw new AppError(
        409,
        'DUPLICATE_PREDICTION',
        'Step token already consumed; prediction for this step was already processed',
        {
          errorCategory: 'step_already_consumed',
          tokenState: 'consumed',
          currentStepSequence: session.totalPredictions,
        },
      );
    }

    if (!session.stepToken) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'unavailable',
        outcome: 'rejected',
        errorCategory: 'invalid_step_token',
      });
      throw new AppError(
        409,
        'STEP_TOKEN_UNAVAILABLE',
        'No active step token available for this session',
        {
          errorCategory: 'invalid_step_token',
          tokenState: 'unavailable',
          currentStepSequence: session.totalPredictions,
        },
      );
    }

    if (session.stepToken !== req.stepToken) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'invalid',
        outcome: 'rejected',
        errorCategory: 'invalid_step_token',
      });
      throw new AppError(
        409,
        'INVALID_STEP_TOKEN',
        'Step token is invalid or out of sync with the current step',
        {
          errorCategory: 'invalid_step_token',
          tokenState: 'invalid',
          currentStepSequence: session.totalPredictions,
        },
      );
    }

    const prevCandle = session.currentSegment.candles[session.cursorIndex];
    const revealedCandle = session.currentSegment.candles[session.cursorIndex + 1];
    if (!prevCandle || !revealedCandle) {
      logTrainLifecycleEvent('predict', {
        sessionId: req.sessionId,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'unavailable',
        outcome: 'rejected',
        errorCategory: 'no_remaining_candles',
      });
      throw new AppError(
        409,
        'NO_REMAINING_CANDLES',
        'No remaining future candle in active Train segment',
      );
    }

    // Mutate only a cloned copy so any failure prior to commit leaves the stored session untouched
    const nextSession = cloneValue(session);
    nextSession.consumedStepTokens = [req.stepToken, ...consumedTokens].slice(
      0,
      MAX_CONSUMED_STEP_TOKENS,
    );
    nextSession.stepToken = null;

    const actualDirection: TrainDirection =
      revealedCandle.close >= prevCandle.close ? 'UP' : 'DOWN';
    const correct = req.direction === actualDirection;
    const movePct = round2(((revealedCandle.close - prevCandle.close) / prevCandle.close) * 100);

    const nextCombo = correct ? nextSession.combo + 1 : 0;
    const { pointsAwarded } = computeTrainPredictionPoints(correct, nextCombo);

    nextSession.combo = nextCombo;
    if (nextCombo > nextSession.bestCombo) {
      nextSession.bestCombo = nextCombo;
    }
    nextSession.score += pointsAwarded;
    nextSession.totalPredictions += 1;
    if (correct) {
      nextSession.correctPredictions += 1;
    } else {
      nextSession.incorrectPredictions += 1;
    }
    nextSession.cursorIndex += 1;
    nextSession.predictionsInRound = (nextSession.predictionsInRound ?? 0) + 1;
    nextSession.updatedAt = nowIso;
    nextSession.expiresAtMs = nowMs + CACHE_TTLS.TRAIN_SESSION_TTL_SEC * 1000;

    const milestoneReached = getTrainMilestoneReached(nextSession.totalPredictions);

    const userStats = await readUserStats(nextSession.ownerId, env, nowMs);
    const nextLifetimeTotal = userStats.lifetimePredictions + 1;
    const nextLifetimeCorrect = userStats.lifetimeCorrect + (correct ? 1 : 0);
    const nextLifetimeIncorrect = userStats.lifetimeIncorrect + (correct ? 0 : 1);

    let updatedUserStats: TrainUserStats = {
      ...userStats,
      personalBestScore: Math.max(userStats.personalBestScore, nextSession.score),
      personalBestCombo: Math.max(userStats.personalBestCombo, nextSession.bestCombo),
      lifetimePredictions: nextLifetimeTotal,
      lifetimeCorrect: nextLifetimeCorrect,
      lifetimeIncorrect: nextLifetimeIncorrect,
      lifetimeAccuracyPct:
        nextLifetimeTotal > 0 ? round2((nextLifetimeCorrect / nextLifetimeTotal) * 100) : 0,
      updatedAt: nowIso,
    };

    let segmentTransition = false;
    let roundCompleted = false;
    let previousAsset: TrainAssetInfo | undefined;
    let dataStatus: 'ready' | 'preparing' = 'ready';
    let message: string | undefined;
    let nextStepToken: string | null = null;
    let visibleCandles = getVisibleWindow(nextSession.currentSegment, nextSession.cursorIndex);
    let transitionedSegmentId: string | null = null;
    let shouldWarmupNextRound = false;

    const maxPerRound =
      nextSession.maxPredictionsPerRound ??
      computeMaxPredictionsForSegment(nextSession.currentSegment);
    const hasMoreInRound =
      nextSession.predictionsInRound < maxPerRound &&
      nextSession.cursorIndex + 1 < nextSession.currentSegment.candles.length;

    if (hasMoreInRound) {
      nextStepToken = genId();
      nextSession.stepToken = nextStepToken;
    } else {
      // 6th prediction of the round completed: transition immediately to the next coin
      roundCompleted = true;
      nextSession.roundsCompleted = (nextSession.roundsCompleted ?? 0) + 1;
      previousAsset = nextSession.currentSegment.asset;

      let nextSegment: TrainSegment | null = nextSession.preparedNextSegment ?? null;
      let poolForPreload: TrainPoolCache | null = null;
      const globalAssignments = memGlobalAssignments.get(nextSession.timeframe) ?? {};

      if (!nextSegment) {
        try {
          poolForPreload = await loadTrainSegmentPool(nextSession.timeframe, env, opts, false);
          nextSegment = preloadNextRoundFromPool(
            poolForPreload.segments,
            nextSession.currentSegment,
            nextSession.visitedSegmentIds,
            updatedUserStats.recentSegmentIds,
            updatedUserStats.recentCoinIds ?? [],
            globalAssignments,
            nextSession.assetFilter,
          );
        } catch {
          nextSegment = null;
        }
      }

      if (nextSegment) {
        segmentTransition = true;
        transitionedSegmentId = nextSegment.segmentId;
        const nextCoinKey = getCoinKey(nextSegment);

        nextSession.currentSegment = nextSegment;
        nextSession.cursorIndex = nextSegment.initialVisibleCount - 1;
        nextSession.roundNumber = (nextSession.roundNumber ?? 1) + 1;
        nextSession.predictionsInRound = 0;
        nextSession.maxPredictionsPerRound = computeMaxPredictionsForSegment(nextSegment);
        nextSession.visitedSegmentIds = [...nextSession.visitedSegmentIds, nextSegment.segmentId];
        nextSession.visitedCoinIds = [...(nextSession.visitedCoinIds ?? []), nextCoinKey];
        nextStepToken = genId();
        nextSession.stepToken = nextStepToken;
        visibleCandles = getVisibleWindow(nextSegment, nextSession.cursorIndex);

        const nextRecentSegs = recordRecentSegmentId(
          updatedUserStats.recentSegmentIds,
          nextSegment.segmentId,
        );
        const nextRecentCoins = recordRecentCoinId(updatedUserStats.recentCoinIds, nextCoinKey);

        updatedUserStats = {
          ...updatedUserStats,
          recentSegmentIds: nextRecentSegs,
          recentCoinIds: nextRecentCoins,
        };

        // Preload the FOLLOWING coin round immediately from cached pool (0 external HTTP calls)
        try {
          const pool =
            poolForPreload ??
            (await loadTrainSegmentPool(nextSession.timeframe, env, opts, false));
          nextSession.preparedNextSegment = preloadNextRoundFromPool(
            pool.segments,
            nextSegment,
            nextSession.visitedSegmentIds,
            nextRecentSegs,
            nextRecentCoins,
            globalAssignments,
            nextSession.assetFilter,
          );
        } catch {
          nextSession.preparedNextSegment = null;
        }

        shouldWarmupNextRound = Boolean(nextSession.preparedNextSegment);
      } else {
        dataStatus = 'preparing';
        nextSession.stepToken = null;
        nextSession.preparedNextSegment = null;
        message = 'More verified historical candle data is being prepared.';
      }
    }

    const indicatorResult = await computeCausalIndicatorsForSessionStep(
      nextSession.currentSegment,
      nextSession.cursorIndex,
      env,
      opts,
    );

    const currentMaxPerRound =
      nextSession.maxPredictionsPerRound ??
      computeMaxPredictionsForSegment(nextSession.currentSegment);
    const remainingInRound =
      dataStatus === 'preparing'
        ? 0
        : Math.max(0, currentMaxPerRound - (nextSession.predictionsInRound ?? 0));

    const nextStepId = buildTrainStepId(nextSession);
    const nextStepSequence = nextSession.totalPredictions;

    const response: TrainPredictResponse = {
      sessionId: nextSession.sessionId,
      stepToken: nextStepToken,
      nextStepToken,
      ...(predictionRequestId ? { predictionRequestId } : {}),
      idempotentReplay: false,
      stepId: nextStepId,
      stepSequence: nextStepSequence,
      segmentId: nextSession.currentSegment.segmentId,
      asset: nextSession.currentSegment.asset,
      timeframe: nextSession.currentSegment.asset.timeframe,
      prediction: req.direction,
      predictedDirection: req.direction,
      actualDirection,
      correct,
      pointsAwarded,
      movePct,
      revealedCandle,
      visibleCandles,
      remainingInSegment: remainingInRound,
      roundNumber: nextSession.roundNumber ?? 1,
      predictionsInRound: nextSession.predictionsInRound ?? 0,
      maxPredictionsPerRound: currentMaxPerRound,
      remainingInRound,
      roundCompleted,
      roundsCompleted: nextSession.roundsCompleted ?? 0,
      ...(previousAsset ? { previousAsset } : {}),
      nextRoundPreloaded: Boolean(nextSession.preparedNextSegment),
      precomputedIndicators: indicatorResult.indicators,
      segmentTransition,
      milestoneReached,
      stats: buildHudStats(nextSession, updatedUserStats),
      dataStatus,
      updatedAt: nowIso,
      ...(message ? { message } : {}),
    };

    let idempotencyRecord: TrainPredictionIdempotencyRecord | null = null;
    if (predictionRequestId) {
      idempotencyRecord = {
        predictionRequestId,
        sessionId: nextSession.sessionId,
        stepToken: req.stepToken,
        stepId: currentStepId,
        stepSequence: currentStepSequence,
        direction: req.direction,
        response: cloneValue(response),
        createdAt: nowIso,
      };
      nextSession.idempotencyRecords = appendSessionIdempotencyRecord(
        nextSession.idempotencyRecords,
        idempotencyRecord,
      );
    }

    await Promise.all([
      writeSessionState(nextSession, env),
      writeUserStats(updatedUserStats, env),
      ...(idempotencyRecord ? [writePredictIdempotencyRecord(idempotencyRecord, env)] : []),
      ...(transitionedSegmentId
        ? [
            recordGlobalSegmentAssignment(
              nextSession.timeframe,
              transitionedSegmentId,
              nowMs,
              env,
              opts.scheduleBackground,
            ),
          ]
        : []),
    ]);

    if (shouldWarmupNextRound) {
      scheduleNextRoundIndicatorWarmup(nextSession.preparedNextSegment, env, opts);
    }

    logTrainLifecycleEvent('predict', {
      sessionId: nextSession.sessionId,
      stepId: currentStepId,
      stepSequence: currentStepSequence,
      predictionRequestId: predictionRequestId ?? null,
      tokenState: 'consumed_valid',
      outcome: 'accepted',
      errorCategory: null,
    });

    return response;
  });
}

/**
 * Returns strictly causal precomputed indicators for the current visible window of an
 * active Train session using optional custom indicator parameters, backed by persistent cache.
 * Zero future candle data beyond `session.cursorIndex` is ever used or returned.
 */
export async function getTrainSessionIndicators(
  req: TrainSessionIndicatorsRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionIndicatorsResponse> {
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

  const customParams: TrainIndicatorCustomParams = {
    smaPeriod: req.smaPeriod,
    rsiPeriod: req.rsiPeriod,
    atrPeriod: req.atrPeriod,
    bollingerPeriod: req.bollingerPeriod,
    bollingerStdDev: req.bollingerStdDev,
    volumeMaPeriod: req.volumeMaPeriod,
  };

  const result = await computeCausalIndicatorsForSessionStep(
    session.currentSegment,
    session.cursorIndex,
    env,
    opts,
    customParams,
  );

  const customIndicators: NonNullable<TrainSessionIndicatorsResponse['customIndicators']> = {};
  if (result.customSma) {
    customIndicators.sma = { period: result.params.smaPeriod, values: result.customSma };
  }
  if (result.params.rsiPeriod !== 14) {
    customIndicators.rsi = { period: result.params.rsiPeriod, values: result.indicators.rsi14 };
  }
  if (result.params.atrPeriod !== 14) {
    customIndicators.atr = { period: result.params.atrPeriod, values: result.indicators.atr14 };
  }
  if (result.params.bollingerPeriod !== 20 || result.params.bollingerStdDev !== 2) {
    customIndicators.bollinger = {
      period: result.params.bollingerPeriod,
      stdDev: result.params.bollingerStdDev,
      ...result.indicators.bollinger,
    };
  }
  if (result.params.volumeMaPeriod !== 20) {
    customIndicators.volumeMa = {
      period: result.params.volumeMaPeriod,
      values: result.indicators.volume.volumeMa20,
    };
  }

  return {
    sessionId: session.sessionId,
    segmentId: session.currentSegment.segmentId,
    timeframe: session.timeframe,
    visibleCount: result.indicators.rsi14.length,
    params: result.params,
    precomputedIndicators: result.indicators,
    ...(result.customSma ? { customSma: result.customSma } : {}),
    ...(Object.keys(customIndicators).length > 0 ? { customIndicators } : {}),
    updatedAt: nowIso,
  };
}

/**
 * Returns authoritative Train session state (including active `stepToken`, `stepId`,
 * `stepSequence`, visible candles, and stats) and optionally resolves the status of a
 * previously submitted `predictionRequestId` for timeout/disconnect recovery.
 */
export async function getTrainSessionStatus(
  req: TrainSessionStatusRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionStatusResponse> {
  const predictionRequestId = req.predictionRequestId?.trim() || undefined;

  return withSessionLock(req.sessionId, async () => {
    const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
    const session = await readSessionState(req.sessionId, env);

    if (!session) {
      logTrainLifecycleEvent('status', {
        sessionId: req.sessionId,
        stepId: null,
        stepSequence: null,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'missing',
        outcome: 'rejected',
        errorCategory: 'session_not_found',
      });
      throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
    }

    const stepId = buildTrainStepId(session);
    const stepSequence = session.totalPredictions;

    try {
      assertSessionNotExpired(session, nowMs);
    } catch (err) {
      logTrainLifecycleEvent('status', {
        sessionId: req.sessionId,
        stepId,
        stepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: 'missing',
        outcome: 'rejected',
        errorCategory: 'session_expired',
      });
      throw err;
    }

    if (req.ownerId !== undefined) {
      const requestedOwner = normalizeOwnerId(req.ownerId);
      if (requestedOwner !== session.ownerId) {
        logTrainLifecycleEvent('status', {
          sessionId: req.sessionId,
          stepId,
          stepSequence,
          predictionRequestId: predictionRequestId ?? null,
          tokenState: session.stepToken ? 'active' : 'unavailable',
          outcome: 'rejected',
          errorCategory: 'forbidden',
        });
        throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
      }
    }

    try {
      await enforceTrainOwnerAuth(session.ownerId, opts.authToken, env, 'read_or_delete');
    } catch (err) {
      logTrainLifecycleEvent('status', {
        sessionId: req.sessionId,
        stepId,
        stepSequence,
        predictionRequestId: predictionRequestId ?? null,
        tokenState: session.stepToken ? 'active' : 'unavailable',
        outcome: 'rejected',
        errorCategory: 'unauthorized',
      });
      throw err;
    }

    const [userStats, indicatorResult] = await Promise.all([
      readUserStats(session.ownerId, env, nowMs),
      computeCausalIndicatorsForSessionStep(
        session.currentSegment,
        session.cursorIndex,
        env,
        opts,
      ),
    ]);

    const currentMaxPerRound =
      session.maxPredictionsPerRound ?? computeMaxPredictionsForSegment(session.currentSegment);
    const dataStatus: 'ready' | 'preparing' =
      !session.ended && !session.stepToken ? 'preparing' : 'ready';
    const remainingInRound =
      dataStatus === 'preparing'
        ? 0
        : Math.max(0, currentMaxPerRound - (session.predictionsInRound ?? 0));

    let requestStatus: 'completed' | 'not_found' | undefined;
    let predictionResult: TrainPredictResponse | undefined;
    if (predictionRequestId) {
      const record = await readPredictIdempotencyRecord(session, predictionRequestId, env);
      if (record) {
        requestStatus = 'completed';
        predictionResult = {
          ...cloneValue(record.response),
          predictionRequestId,
          idempotentReplay: true,
        };
      } else {
        requestStatus = 'not_found';
      }
    }

    logTrainLifecycleEvent('status', {
      sessionId: session.sessionId,
      stepId,
      stepSequence,
      predictionRequestId: predictionRequestId ?? null,
      tokenState: session.ended
        ? 'ended'
        : session.stepToken
          ? 'active'
          : 'unavailable',
      outcome: requestStatus ? `status_${requestStatus}` : 'status_resolved',
      errorCategory: null,
    });

    return {
      sessionId: session.sessionId,
      active: !session.ended && Boolean(session.stepToken),
      ended: session.ended,
      stepToken: session.stepToken,
      stepId,
      stepSequence,
      segmentId: session.currentSegment.segmentId,
      asset: session.currentSegment.asset,
      timeframe: session.timeframe,
      visibleCandles: getVisibleWindow(session.currentSegment, session.cursorIndex),
      remainingInSegment: remainingInRound,
      roundNumber: session.roundNumber ?? 1,
      predictionsInRound: session.predictionsInRound ?? 0,
      maxPredictionsPerRound: currentMaxPerRound,
      remainingInRound,
      roundsCompleted: session.roundsCompleted ?? 0,
      nextRoundPreloaded: Boolean(session.preparedNextSegment),
      precomputedIndicators: indicatorResult.indicators,
      stats: buildHudStats(session, userStats),
      dataStatus,
      updatedAt: session.updatedAt,
      ...(requestStatus !== undefined ? { requestStatus } : {}),
      ...(predictionResult !== undefined ? { predictionResult } : {}),
    };
  });
}

/**
 * Ends a Train session voluntarily, persists final records, and returns the session summary
 * including personal best comparison, completed rounds, and coins played.
 */
export async function endTrainSession(
  req: TrainSessionEndRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionEndResponse> {
  return withSessionLock(req.sessionId, async () => {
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

    const nextSession = cloneValue(session);
    nextSession.ended = true;
    nextSession.stepToken = null;
    nextSession.updatedAt = nowIso;

    const personalBestScore = Math.max(userStats.personalBestScore, nextSession.score);
    const personalBestCombo = Math.max(userStats.personalBestCombo, nextSession.bestCombo);
    const isNewPersonalBest =
      nextSession.score > nextSession.startingPersonalBestScore && nextSession.score > 0;

    const updatedUserStats: TrainUserStats = {
      ...userStats,
      personalBestScore,
      personalBestCombo,
      sessionsCompleted: wasAlreadyEnded
        ? userStats.sessionsCompleted
        : userStats.sessionsCompleted + 1,
      updatedAt: nowIso,
    };

    await Promise.all([
      writeSessionState(nextSession, env),
      writeUserStats(updatedUserStats, env),
    ]);

    const accuracyPct =
      nextSession.totalPredictions > 0
        ? round2((nextSession.correctPredictions / nextSession.totalPredictions) * 100)
        : 0;

    const coinsPlayed = new Set(
      nextSession.visitedCoinIds && nextSession.visitedCoinIds.length > 0
        ? nextSession.visitedCoinIds
        : [getCoinKey(nextSession.currentSegment)],
    ).size;

    return {
      sessionId: nextSession.sessionId,
      ownerId: nextSession.ownerId,
      totalPredictions: nextSession.totalPredictions,
      correctPredictions: nextSession.correctPredictions,
      incorrectPredictions: nextSession.incorrectPredictions,
      accuracyPct,
      highestCombo: nextSession.bestCombo,
      totalScore: nextSession.score,
      personalBestScore,
      previousPersonalBestScore: nextSession.startingPersonalBestScore,
      isNewPersonalBest,
      personalBestCombo,
      segmentsPlayed: nextSession.visitedSegmentIds.length,
      roundsCompleted: nextSession.roundsCompleted ?? 0,
      coinsPlayed,
      endedAt: nowIso,
    };
  });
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
 * Warms Train segment pools and indicator caches for all supported timeframes (`5m`, `15m`, `1h`, `1d`)
 * in persistent KV cache. Intended for scheduled cron maintenance and safe against upstream failures.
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
        let pool: TrainPoolCache | null = null;
        let sourceStatus: 'cache_hit' | 'refreshed' = 'cache_hit';

        if (!opts.forceRefresh) {
          const fresh = await kvCacheGet<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
          if (fresh && fresh.segments.length > 0) {
            pool = fresh;
          }
        }

        if (!pool) {
          pool = await loadTrainSegmentPool(timeframe, env, opts, true);
          sourceStatus = 'refreshed';
        }

        await warmIndicatorCacheForPool(
          pool.segments.map((s) => ({
            coinId: getCoinKey(s),
            timeframe,
            runIndex: s.runIndex,
            rawHash: s.rawHash,
            candles: s.candles,
          })),
          (coinId, tf) => getCachedRawRunsSync(coinId, tf),
          env,
          { maxSeries: 32, nowMs },
        );

        return [
          timeframe,
          {
            ok: true,
            segmentCount: pool.segments.length,
            source: sourceStatus,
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
    indicatorCacheMetrics: getIndicatorCacheMetrics(),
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
    coinId: seg.coinId,
    asset: seg.asset,
    initialVisibleCount: seg.initialVisibleCount,
    candles: seg.candles,
    fingerprint: seg.contentHash,
    qualityScore: seg.qualityScore,
    patternType: seg.patternCategory,
    dataSource: seg.dataSource,
    rawSeriesKey: seg.rawSeriesKey,
    rawHash: seg.rawHash,
    runIndex: seg.runIndex,
    segmentStartInRun: seg.segmentStartInRun,
    warmupCandleCount: seg.warmupCandleCount,
    predictionCount: seg.predictionCount,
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
 * KV/memory pool cache, CoinGecko/GeckoTerminal range cache, precomputed indicator cache,
 * and deduplicated non-blocking background replenishment.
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
          .then(() =>
            warmIndicatorCacheForPool(
              snapshot.segments,
              (coinId, tf) => getCachedRawRunsSync(coinId, tf),
              env,
              { maxSeries: 24, nowMs: providerOpts.nowMs },
            ),
          )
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
      const statusEntries = await Promise.all(
        SUPPORTED_TRAIN_TIMEFRAMES.map(async (tf) => {
          const s = await getPreloadedPoolStatus(tf, env, { nowFn: () => nowMs });
          return [
            tf,
            {
              timeframe: s.timeframe,
              freshCached: s.poolSource === 'kv_cache' || s.poolSource === 'preloaded_snapshot',
              staleCached: s.stale,
              segmentCount: s.totalSegments,
              assetsCount: s.assets.length,
              updatedAt: s.updatedAt,
              source: s.poolSource,
              byPattern: s.byPattern,
              assets: s.assets,
            } satisfies TrainTimeframePoolStatus,
          ] as const;
        }),
      );

      return {
        pools: Object.fromEntries(statusEntries) as Record<
          TrainTimeframe,
          TrainTimeframePoolStatus
        >,
        coingeckoMetrics: getTrainCoinGeckoMetrics(),
        indicatorCacheMetrics: getIndicatorCacheMetrics(),
      };
    },
  };
}
