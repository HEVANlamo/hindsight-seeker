import {
  SUPPORTED_TRAIN_TIMEFRAMES,
  TRAIN_PREDICTIONS_PER_ROUND,
  sha256Hex,
  type OhlcvCandle,
  type TrainAssetInfo,
  type TrainTimeframe,
} from '@tapcheck/shared';
import preloadedPoolJson from '../data/trainPreloadedPool.json';
import {
  AppError,
  RateLimitError,
  resolveCoingeckoMode,
  type Env,
} from '../types';
import { CACHE_TTLS } from './cache';
import {
  GECKOTERMINAL_BASE,
  fetchJsonWithBackoff,
  getRequestConfig,
  toFiniteNumber,
  type CoingeckoServiceOptions,
  type HttpResult,
} from './coingecko';
import {
  CURATED_TRAIN_TOKENS,
  extractPoolCandidates,
  fetchPoolOhlcv,
  type DailyPoolCandidate,
} from './hindsight';

export type TrainPatternCategory = 'bullish' | 'bearish' | 'mixed';
export type TrainDataQualityStatus = 'verified' | 'rejected';

export interface PreloadedTrainSegment {
  segmentId: string;
  coinId: string;
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  poolLiquidityUsd: number | null;
  timeframe: TrainTimeframe;
  startTimestamp: number;
  endTimestamp: number;
  candleCount: number;
  dataSource: string;
  dataQualityStatus: TrainDataQualityStatus;
  qualityScore: number;
  patternCategory: TrainPatternCategory;
  patternSubtypes: string[];
  usageCount: number;
  lastAssignedAt: string | null;
  contentHash: string;
  initialVisibleCount: number;
  predictionCount?: number;
  rawSeriesKey?: string;
  rawHash?: string;
  runIndex?: number;
  segmentStartInRun?: number;
  warmupCandleCount?: number;
  asset: TrainAssetInfo;
  candles: OhlcvCandle[];
}

export interface RawHistoricalOhlcvSeries {
  version: number;
  coinId: string;
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  poolLiquidityUsd: number | null;
  timeframe: TrainTimeframe;
  dataSource: string;
  rawHash: string;
  startTimestamp: number;
  endTimestamp: number;
  candleCount: number;
  runs: OhlcvCandle[][];
  updatedAt: string;
}

export interface TrainPoolSnapshot {
  version: number;
  timeframe: TrainTimeframe;
  segments: PreloadedTrainSegment[];
  updatedAt: string;
  source: 'kv_cache' | 'live_refresh' | 'preloaded_snapshot' | 'stale_cache';
}

export interface TrainUserAssignmentRecord {
  segmentId: string;
  contentHash: string;
  mint: string;
  coinId?: string;
  poolAddress: string;
  startTimestamp: number;
  endTimestamp: number;
  assignedAt: string;
}

export interface TrainSegmentSelectionOptions {
  asset?: string;
  excludeSegmentIds?: readonly string[];
  excludeContentHashes?: readonly string[];
  excludeCoinIds?: readonly string[];
  recentCoinIds?: readonly string[];
  recentAssignments?: readonly TrainUserAssignmentRecord[];
  preferredPatternCategory?: TrainPatternCategory;
  allowRepeatFallback?: boolean;
}

export interface TrainSegmentSelectionResult {
  segment: PreloadedTrainSegment | null;
  poolExhausted: boolean;
  poolSize: number;
  matchedAssetCount: number;
  needsBackgroundRefresh: boolean;
  poolSource: TrainPoolSnapshot['source'];
}

export interface TrainCoinGeckoMetrics {
  totalRequests: number;
  cacheHits: number;
  rangeCacheHits: number;
  rateLimit429Count: number;
  failures: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
}

export interface TrainPoolStatusSummary {
  timeframe: TrainTimeframe;
  totalSegments: number;
  byPattern: Record<TrainPatternCategory, number>;
  assets: string[];
  poolSource: TrainPoolSnapshot['source'];
  updatedAt: string;
  stale: boolean;
  metrics: TrainCoinGeckoMetrics;
}

export interface TrainTimeframeSpec {
  stepSec: number;
  apiTimeframe: 'minute' | 'hour' | 'day';
  aggregate: number;
  fetchLimit: number;
  rangeTtlSec: number;
  minRangeRatio: number;
  minStdDev: number;
}

export const TRAIN_TIMEFRAME_CONFIG: Record<TrainTimeframe, TrainTimeframeSpec> = {
  '5m': {
    stepSec: 300,
    apiTimeframe: 'minute',
    aggregate: 5,
    fetchLimit: 1000,
    rangeTtlSec: 3600,
    minRangeRatio: 0.001,
    minStdDev: 5e-5,
  },
  '15m': {
    stepSec: 900,
    apiTimeframe: 'minute',
    aggregate: 15,
    fetchLimit: 1000,
    rangeTtlSec: 7200,
    minRangeRatio: 0.002,
    minStdDev: 8e-5,
  },
  '1h': {
    stepSec: 3600,
    apiTimeframe: 'hour',
    aggregate: 1,
    fetchLimit: 500,
    rangeTtlSec: 21_600,
    minRangeRatio: 0.004,
    minStdDev: 1e-4,
  },
  '1d': {
    stepSec: 86_400,
    apiTimeframe: 'day',
    aggregate: 1,
    fetchLimit: 365,
    rangeTtlSec: 43_200,
    minRangeRatio: 0.005,
    minStdDev: 1e-4,
  },
};

interface KvEnvelope<T> {
  value: T;
  expiresAt: number;
}

type SegmentUsageMap = Record<string, { usageCount: number; lastAssignedAt: string | null }>;

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const defaultRandom = (): number => Math.random();

const MAX_WICK_RATIO = 4.0;
const TARGET_VISIBLE_CANDLES = 50;
const ROUND_PREDICTIONS = TRAIN_PREDICTIONS_PER_ROUND; // 6
const PREFERRED_SEGMENT_LEN = TARGET_VISIBLE_CANDLES + ROUND_PREDICTIONS; // 56
const WARMUP_PREFIX_CANDLES = 200;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_POOL_SEGMENTS = 240;

export const EXTENDED_TRAIN_TOKENS: readonly {
  mint: string;
  symbol: string;
  name: string;
  coinId: string;
}[] = [
  { mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', symbol: 'WBTC', name: 'Wrapped Bitcoin', coinId: 'bitcoin' },
  { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', symbol: 'WETH', name: 'Wrapped Ethereum', coinId: 'ethereum' },
  { mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', coinId: 'coinbase-wrapped-btc' },
  { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', coinId: 'solana' },
  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', coinId: 'jupiter-exchange-solana' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat', coinId: 'dogwifcoin' },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', coinId: 'bonk' },
  { mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', symbol: 'PYTH', name: 'Pyth Network', coinId: 'pyth-network' },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', coinId: 'raydium' },
  { mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', symbol: 'ORCA', name: 'Orca', coinId: 'orca' },
  { mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito', coinId: 'jito-governance-token' },
  { mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS', symbol: 'KMNO', name: 'Kamino', coinId: 'kamino' },
  { mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', symbol: 'POPCAT', name: 'Popcat', coinId: 'popcat' },
  { mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', symbol: 'RENDER', name: 'Render Token', coinId: 'render-token' },
  { mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux', symbol: 'HNT', name: 'Helium', coinId: 'helium' },
  { mint: 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5', symbol: 'MEW', name: 'cat in a dogs world', coinId: 'cat-in-a-dogs-world' },
  { mint: 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82', symbol: 'BOME', name: 'BOOK OF MEME', coinId: 'book-of-meme' },
  { mint: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7', symbol: 'DRIFT', name: 'Drift', coinId: 'drift-protocol' },
  { mint: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv', symbol: 'PENGU', name: 'Pudgy Penguins', coinId: 'pudgy-penguins' },
  { mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', symbol: 'FARTCOIN', name: 'Fartcoin', coinId: 'fartcoin' },
  { mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', symbol: 'TRUMP', name: 'Official Trump', coinId: 'official-trump' },
  { mint: '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4', symbol: 'JLP', name: 'Jupiter Perps LP', coinId: 'jupiter-perpetuals-liquidity-provider-token' },
  { mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', symbol: 'mSOL', name: 'Marinade staked SOL', coinId: 'msol' },
  { mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', symbol: 'JitoSOL', name: 'Jito Staked SOL', coinId: 'jito-staked-sol' },
  { mint: 'Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs', symbol: 'GRASS', name: 'Grass', coinId: 'grass' },
  { mint: 'nosXBVoaCTtYdLvKY6Csb4AC8JCdQKKAaWYtx2ZMoo7', symbol: 'NOS', name: 'Nosana', coinId: 'nosana' },
  { mint: '63LfDmNb3MQ8mw9MtZ2To9bEA2M71kZUUGq5tiJxcqj9', symbol: 'GIGA', name: 'GIGACHAD', coinId: 'gigachad-2' },
  { mint: 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', symbol: 'GOAT', name: 'Goatseus Maximus', coinId: 'goatseus-maximus' },
];

const CURATED_COIN_IDS: Record<string, string> = Object.fromEntries(
  EXTENDED_TRAIN_TOKENS.map((t) => [t.mint, t.coinId]),
);
const EXTENDED_BY_MINT = new Map(EXTENDED_TRAIN_TOKENS.map((t) => [t.mint, t]));

const memKvStore = new Map<string, KvEnvelope<unknown>>();
const memRawOhlcvStore = new Map<string, RawHistoricalOhlcvSeries>();
const memUsageStore = new Map<TrainTimeframe, SegmentUsageMap>();
const memPreloadedSeedCache = new Map<TrainTimeframe, PreloadedTrainSegment[]>();
const memPreloadedRawHydrated = new Set<TrainTimeframe>();

const coinGeckoMetrics: TrainCoinGeckoMetrics = {
  totalRequests: 0,
  cacheHits: 0,
  rangeCacheHits: 0,
  rateLimit429Count: 0,
  failures: 0,
  lastSuccessAt: null,
  lastErrorAt: null,
  lastErrorMessage: null,
};

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function poolFreshKey(mode: string, timeframe: TrainTimeframe): string {
  return `train:pool:v3:${mode}:${timeframe}`;
}

function poolStaleKey(mode: string, timeframe: TrainTimeframe): string {
  return `train:pool:v3:${mode}:${timeframe}:stale`;
}

function ohlcvRangeKey(poolAddress: string, timeframe: TrainTimeframe): string {
  return `train:ohlcv:v2:${poolAddress}:${timeframe}`;
}

export function rawOhlcvSeriesKey(coinId: string, timeframe: TrainTimeframe): string {
  return `train:raw_ohlcv:v1:${coinId}:${timeframe}`;
}

function globalUsageKey(timeframe: TrainTimeframe): string {
  return `train:pool:usage:v1:${timeframe}`;
}

function cloneSegment(seg: PreloadedTrainSegment): PreloadedTrainSegment {
  return {
    ...seg,
    patternSubtypes: seg.patternSubtypes.slice(),
    asset: { ...seg.asset },
    candles: seg.candles.map((c) => ({ ...c })),
  };
}

function isValidStrictCandle(c: OhlcvCandle): boolean {
  if (
    !c ||
    !Number.isFinite(c.timestamp) ||
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }
  if (
    c.timestamp <= 0 ||
    c.open <= 0 ||
    c.high <= 0 ||
    c.low <= 0 ||
    c.close <= 0 ||
    c.volume < 0
  ) {
    return false;
  }
  if (c.high < c.low) return false;
  if (c.high < Math.max(c.open, c.close)) return false;
  if (c.low > Math.min(c.open, c.close)) return false;
  if (c.high / c.low > MAX_WICK_RATIO) return false;
  return true;
}

/**
 * Validates raw OHLCV candles, deduplicates ascending timestamps, and splits
 * across chronological gaps (> 4x expected step) without ever bridging gaps.
 */
export function validateAndNormalizeCandles(
  rawCandles: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
): OhlcvCandle[][] {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) {
    return [];
  }

  const byTs = new Map<number, OhlcvCandle>();
  for (const c of rawCandles) {
    if (!isValidStrictCandle(c)) continue;
    const ts = Math.trunc(c.timestamp);
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    });
  }

  const sorted = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (sorted.length === 0) {
    return [];
  }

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

export function computeRawRunHash(
  coinId: string,
  timeframe: TrainTimeframe,
  runs: readonly (readonly OhlcvCandle[])[],
): string {
  const canonical = runs
    .map((run) =>
      run
        .map(
          (c) =>
            `${Math.trunc(c.timestamp)}:${Number(c.open).toPrecision(8)}:${Number(c.high).toPrecision(8)}:${Number(c.low).toPrecision(8)}:${Number(c.close).toPrecision(8)}:${Number(c.volume).toPrecision(6)}`,
        )
        .join(','),
    )
    .join(';');
  return sha256Hex(`${coinId}:${timeframe}:${canonical}`);
}

/**
 * Persists canonical raw OHLCV series separately from derived segments and indicators.
 */
export async function storeRawHistoricalOhlcv(
  series: RawHistoricalOhlcvSeries,
  env: Env,
): Promise<void> {
  const key = rawOhlcvSeriesKey(series.coinId, series.timeframe);
  memRawOhlcvStore.set(key, series);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(key, JSON.stringify(series), {
    expirationTtl: CACHE_TTLS.TRAIN_RAW_OHLCV_SEC,
  }).catch((err) => {
    console.warn(
      `KV put failed in storeRawHistoricalOhlcv (${key}):`,
      err instanceof Error ? err.message : String(err),
    );
  });
}

/**
 * Reads canonical raw OHLCV runs for a `(coinId, timeframe)` from memory -> KV -> bundled snapshot.
 */
export async function readRawHistoricalOhlcv(
  coinId: string,
  timeframe: TrainTimeframe,
  env: Env,
): Promise<RawHistoricalOhlcvSeries | null> {
  const key = rawOhlcvSeriesKey(coinId, timeframe);
  const mem = memRawOhlcvStore.get(key);
  if (mem && mem.runs.length > 0) {
    return mem;
  }

  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<RawHistoricalOhlcvSeries>(key, 'json').catch(
      () => null,
    );
    if (fromKv && Array.isArray(fromKv.runs) && fromKv.runs.length > 0) {
      memRawOhlcvStore.set(key, fromKv);
      return fromKv;
    }
  }

  hydratePreloadedRawSeriesIndex(timeframe);
  return memRawOhlcvStore.get(key) ?? null;
}

/**
 * Fast synchronous lookup of pre-hydrated raw OHLCV runs for indicator cache warming.
 */
export function getCachedRawRunsSync(
  coinId: string,
  timeframe: TrainTimeframe,
): readonly (readonly OhlcvCandle[])[] | null {
  const key = rawOhlcvSeriesKey(coinId, timeframe);
  const mem = memRawOhlcvStore.get(key);
  if (mem && mem.runs.length > 0) {
    return mem.runs;
  }
  hydratePreloadedRawSeriesIndex(timeframe);
  return memRawOhlcvStore.get(key)?.runs ?? null;
}

/**
 * Deterministic SHA-256 content fingerprint for a candle segment.
 */
export function computeSegmentContentHash(
  mint: string,
  timeframe: TrainTimeframe,
  candles: readonly OhlcvCandle[],
): string {
  const canonical = [
    mint.trim(),
    timeframe,
    ...candles.map(
      (c) =>
        `${Math.trunc(c.timestamp)}:${Number(c.open).toPrecision(8)}:${Number(c.high).toPrecision(8)}:${Number(c.low).toPrecision(8)}:${Number(c.close).toPrecision(8)}`,
    ),
  ].join('|');
  return sha256Hex(canonical);
}

/**
 * Computes timestamp overlap ratio (0..1) between two segments on the same asset/pool.
 */
export function computeSegmentOverlapRatio(
  a: { mint: string; poolAddress: string; startTimestamp: number; endTimestamp: number },
  b: { mint: string; poolAddress: string; startTimestamp: number; endTimestamp: number },
): number {
  if (a.mint !== b.mint && a.poolAddress !== b.poolAddress) {
    return 0;
  }
  const lenA = a.endTimestamp - a.startTimestamp;
  const lenB = b.endTimestamp - b.startTimestamp;
  if (lenA <= 0 || lenB <= 0) {
    return 0;
  }
  const inter =
    Math.min(a.endTimestamp, b.endTimestamp) - Math.max(a.startTimestamp, b.startTimestamp);
  if (inter <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, inter / Math.min(lenA, lenB)));
}

function linearRegressionLog(closes: readonly number[]): { slopePerBar: number; r2: number } {
  const n = closes.length;
  if (n < 3) return { slopePerBar: 0, r2: 0 };
  const ys = closes.map((p) => Math.log(p));
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((acc, y) => acc + y, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX <= 0) return { slopePerBar: 0, r2: 0 };
  const slopePerBar = num / denX;
  const r2 = denY > 0 ? Math.max(0, Math.min(1, (num * num) / (denX * denY))) : 0;
  return { slopePerBar, r2 };
}

function stdDevOf(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function inferStepSec(medianDiff: number, explicitTimeframe?: TrainTimeframe): number {
  if (explicitTimeframe && TRAIN_TIMEFRAME_CONFIG[explicitTimeframe]) {
    return TRAIN_TIMEFRAME_CONFIG[explicitTimeframe].stepSec;
  }
  if (medianDiff >= 43_200) return 86_400;
  if (medianDiff >= 2_400) return 3_600;
  if (medianDiff >= 600) return 900;
  return 300;
}

/**
 * Evaluates candle completeness, continuity, diversity, volatility, trend clarity,
 * bullish/bearish balance, and volume availability, returning a 0..100 quality score
 * and market pattern classification.
 */
export function evaluateSegmentQualityAndPattern(
  candles: readonly OhlcvCandle[],
  initialVisibleCount: number,
  timeframe?: TrainTimeframe,
): {
  valid: boolean;
  qualityScore: number;
  patternCategory: TrainPatternCategory;
  patternSubtypes: string[];
  rejectionReason?: string;
} {
  if (
    !Array.isArray(candles) ||
    candles.length < 25 ||
    initialVisibleCount < 20 ||
    candles.length - initialVisibleCount < 5
  ) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'INSUFFICIENT_CANDLES',
    };
  }

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!isValidStrictCandle(c)) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'INVALID_OHLC',
      };
    }
    if (i > 0 && c.timestamp <= candles[i - 1].timestamp) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'INVALID_OHLC',
      };
    }
  }

  const diffs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    diffs.push(candles[i].timestamp - candles[i - 1].timestamp);
  }
  const sortedDiffs = diffs.slice().sort((a, b) => a - b);
  const medianDiff = sortedDiffs[Math.floor(sortedDiffs.length / 2)] || 3600;
  const inferredStepSec = inferStepSec(medianDiff, timeframe);
  const maxAllowedGap = inferredStepSec * 4;
  let exactStepCount = 0;
  for (const d of diffs) {
    if (d > maxAllowedGap) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'GAP_TOO_LARGE',
      };
    }
    if (d <= inferredStepSec * 1.1) {
      exactStepCount += 1;
    }
  }

  let movingCount = 0;
  let volumePresentCount = 0;
  let minLow = Infinity;
  let maxHigh = 0;
  for (const c of candles) {
    if (c.high > c.low || Math.abs(c.close - c.open) > 0) {
      movingCount += 1;
    }
    if (c.volume > 0) {
      volumePresentCount += 1;
    }
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }

  if (movingCount * 5 < candles.length * 3) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'FLATLINE_SEGMENT',
    };
  }

  const resolvedTf: TrainTimeframe =
    timeframe ??
    (inferredStepSec >= 86_400
      ? '1d'
      : inferredStepSec >= 3_600
        ? '1h'
        : inferredStepSec >= 900
          ? '15m'
          : '5m');
  const minRangeRatio = TRAIN_TIMEFRAME_CONFIG[resolvedTf].minRangeRatio;
  const minStdDev = TRAIN_TIMEFRAME_CONFIG[resolvedTf].minStdDev;

  if (minLow <= 0 || (maxHigh - minLow) / minLow < minRangeRatio) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'LOW_VOLATILITY_FLATLINE',
    };
  }

  const futureWindow = candles.slice(initialVisibleCount - 1);
  let futureChanges = 0;
  for (let i = 1; i < futureWindow.length; i += 1) {
    if (futureWindow[i].close !== futureWindow[i - 1].close) {
      futureChanges += 1;
    }
  }
  const futureSteps = Math.max(1, futureWindow.length - 1);
  if (futureChanges < 2 || futureChanges / futureSteps < 0.2) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'DEAD_FUTURE_WINDOW',
    };
  }

  const returns: number[] = [];
  let signChanges = 0;
  let prevSign = 0;
  let positiveReturns = 0;
  let negativeReturns = 0;
  for (let i = 1; i < candles.length; i += 1) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    const ret = (curr - prev) / prev;
    if (Math.abs(ret) > 3.0) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'EXTREME_GLITCH_RETURN',
      };
    }
    returns.push(ret);
    const sign = ret > 1e-6 ? 1 : ret < -1e-6 ? -1 : 0;
    if (sign > 0) positiveReturns += 1;
    if (sign < 0) negativeReturns += 1;
    if (sign !== 0) {
      if (prevSign !== 0 && sign !== prevSign) {
        signChanges += 1;
      }
      prevSign = sign;
    }
  }

  const meanRet = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  const variance = returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / returns.length;
  const stdDev = Math.sqrt(variance);
  const absMean = Math.abs(meanRet);
  const coeffVar = absMean > 1e-8 ? stdDev / absMean : 1;
  if (signChanges === 0 && coeffVar < 0.08) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'MONOTONIC_ZERO_VARIANCE',
    };
  }

  if (stdDev < minStdDev) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'LOW_VOLATILITY_FLATLINE',
    };
  }

  // Classify pattern solely from visible history to avoid future-data leakage
  const vis = candles.slice(0, initialVisibleCount);
  const visFirst = vis[0].close;
  const visLast = vis[vis.length - 1].close;
  const visNetPct = ((visLast - visFirst) / visFirst) * 100;
  const visMidIdx = Math.floor(vis.length / 2);
  const visMid = vis[visMidIdx].close;
  const firstHalfPct = ((visMid - visFirst) / visFirst) * 100;
  const secondHalfPct = ((visLast - visMid) / visMid) * 100;

  const { slopePerBar, r2 } = linearRegressionLog(vis.map((c) => c.close));
  const projectedTrendPct = (Math.exp(slopePerBar * (vis.length - 1)) - 1) * 100;

  let visGreen = 0;
  let visRed = 0;
  let visAlternations = 0;
  let prevDir = 0;
  const visReturns: number[] = [];
  for (let i = 0; i < vis.length; i += 1) {
    const c = vis[i];
    const dir = c.close > c.open ? 1 : c.close < c.open ? -1 : 0;
    if (dir > 0) visGreen += 1;
    if (dir < 0) visRed += 1;
    if (dir !== 0) {
      if (prevDir !== 0 && dir !== prevDir) visAlternations += 1;
      prevDir = dir;
    }
    if (i > 0) {
      visReturns.push((c.close - vis[i - 1].close) / vis[i - 1].close);
    }
  }

  const visDirCount = Math.max(1, visGreen + visRed);
  const alternationRate = visAlternations / Math.max(1, visDirCount - 1);
  const half1Std = stdDevOf(visReturns.slice(0, Math.floor(visReturns.length / 2)));
  const half2Std = stdDevOf(visReturns.slice(Math.floor(visReturns.length / 2)));

  const earlySlice = vis.slice(0, Math.max(5, vis.length - 8));
  const lateSlice = vis.slice(-8);
  const earlyHigh = Math.max(...earlySlice.map((c) => c.high));
  const earlyLow = Math.min(...earlySlice.map((c) => c.low));
  const lateHigh = Math.max(...lateSlice.map((c) => c.high));
  const lateLow = Math.min(...lateSlice.map((c) => c.low));
  const visMinLow = Math.min(...vis.map((c) => c.low));
  const visMaxHigh = Math.max(...vis.map((c) => c.high));
  const totalVisRange = Math.max(1e-12, visMaxHigh - visMinLow);

  let srTouches = 0;
  for (const c of vis) {
    if (c.low - visMinLow <= totalVisRange * 0.08 || visMaxHigh - c.high <= totalVisRange * 0.08) {
      srTouches += 1;
    }
  }

  const bullishStrength = (visNetPct + projectedTrendPct) / 2;
  let patternCategory: TrainPatternCategory = 'mixed';
  const patternSubtypes: string[] = [];

  if (bullishStrength >= 2.5 && (r2 >= 0.2 || visNetPct >= 4.5)) {
    patternCategory = 'bullish';
    if (r2 >= 0.55) patternSubtypes.push('clear_uptrend');
    if (firstHalfPct > 0.4 && secondHalfPct > 0.4 && visGreen > visRed) {
      patternSubtypes.push('stair_step_increase');
    }
    if (lateHigh > earlyHigh * 1.01 && secondHalfPct > firstHalfPct + 1.5) {
      patternSubtypes.push('bullish_breakout');
    }
    if (firstHalfPct < -0.8 && secondHalfPct > 2) {
      patternSubtypes.push('pullback_recovery');
    }
    if (patternSubtypes.length === 0) patternSubtypes.push('bullish_momentum_varied');
  } else if (bullishStrength <= -2.5 && (r2 >= 0.2 || visNetPct <= -4.5)) {
    patternCategory = 'bearish';
    if (r2 >= 0.55) patternSubtypes.push('clear_downtrend');
    if (firstHalfPct < -0.4 && secondHalfPct < -0.4 && visRed > visGreen) {
      patternSubtypes.push('gradual_decline');
    }
    if (lateLow < earlyLow * 0.99 && secondHalfPct < firstHalfPct - 1.5) {
      patternSubtypes.push('bearish_breakdown');
    }
    if (firstHalfPct > 0.8 && secondHalfPct < -2) {
      patternSubtypes.push('temporary_recovery_decline');
    }
    if (patternSubtypes.length === 0) patternSubtypes.push('bearish_momentum_varied');
  } else {
    patternCategory = 'mixed';
    if (alternationRate >= 0.45) patternSubtypes.push('alternating_candles');
    if (Math.abs(visNetPct) <= 4 && r2 < 0.2) patternSubtypes.push('sideways_consolidation');
    if (half1Std > 0 && half2Std >= half1Std * 1.35) patternSubtypes.push('volatility_expansion');
    if ((firstHalfPct >= 2 && secondHalfPct <= -2) || (firstHalfPct <= -2 && secondHalfPct >= 2)) {
      patternSubtypes.push('reversal');
    }
    if (srTouches >= 4) patternSubtypes.push('support_resistance');
    if (patternSubtypes.length === 0) patternSubtypes.push('realistic_market_noise');
  }

  const completenessScore = Math.min(18, (candles.length / PREFERRED_SEGMENT_LEN) * 18);
  const continuityScore = (exactStepCount / Math.max(1, diffs.length)) * 15;
  const diversityScore =
    Math.min(10, (movingCount / candles.length) * 10) +
    Math.min(8, (signChanges / Math.max(1, returns.length * 0.4)) * 8);
  const volScore =
    stdDev >= 0.002 && stdDev <= 0.08
      ? 15
      : stdDev < 0.002
        ? Math.max(3, (stdDev / 0.002) * 15)
        : Math.max(4, 15 - (stdDev - 0.08) * 60);
  const trendClarityScore =
    patternCategory === 'mixed'
      ? Math.min(12, 6 + patternSubtypes.length * 2)
      : Math.min(12, 4 + r2 * 8);
  const dirTotal = Math.max(1, positiveReturns + negativeReturns);
  const minorityRatio = Math.min(positiveReturns, negativeReturns) / dirTotal;
  const balanceScore = Math.min(12, (minorityRatio / 0.35) * 12);
  const volumeScore = (volumePresentCount / candles.length) * 10;

  const qualityScore = round2(
    Math.max(
      0,
      Math.min(
        100,
        completenessScore +
          continuityScore +
          diversityScore +
          volScore +
          trendClarityScore +
          balanceScore +
          volumeScore,
      ),
    ),
  );

  return {
    valid: true,
    qualityScore,
    patternCategory,
    patternSubtypes,
  };
}

/**
 * Slices validated chronological OHLCV runs into playable, quality-scored 6-prediction
 * Train segments, preserving full warm-up lineage into the canonical raw OHLCV series.
 */
export function buildValidatedSegmentsFromCandles(
  candidate: DailyPoolCandidate,
  rawCandles: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
  dataSource: string,
  options: { nowIso?: string; precomputedRuns?: OhlcvCandle[][] } = {},
): PreloadedTrainSegment[] {
  const runs = options.precomputedRuns ?? validateAndNormalizeCandles(rawCandles, timeframe);
  const segments: PreloadedTrainSegment[] = [];
  const poolLiquidityUsd =
    typeof candidate.liquidityUsd === 'number' &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd >= 0
      ? round2(candidate.liquidityUsd)
      : null;

  const coinId =
    CURATED_COIN_IDS[candidate.mint] ?? `solana:${candidate.mint.slice(0, 8).toLowerCase()}`;
  const rawSeriesKey = rawOhlcvSeriesKey(coinId, timeframe);
  const rawHash = computeRawRunHash(coinId, timeframe, runs);

  if (runs.length > 0) {
    const flatCount = runs.reduce((acc, r) => acc + r.length, 0);
    const firstTs = runs[0][0].timestamp;
    const lastRun = runs[runs.length - 1];
    const lastTs = lastRun[lastRun.length - 1].timestamp;
    memRawOhlcvStore.set(rawSeriesKey, {
      version: 1,
      coinId,
      mint: candidate.mint,
      symbol: candidate.symbol,
      name: candidate.name,
      poolAddress: candidate.poolAddress,
      poolLiquidityUsd,
      timeframe,
      dataSource,
      rawHash,
      startTimestamp: firstTs,
      endTimestamp: lastTs,
      candleCount: flatCount,
      runs: runs.map((r) => r.map((c) => ({ ...c }))),
      updatedAt: options.nowIso ?? new Date().toISOString(),
    });
  }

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
    runIndex: number,
    segmentStartInRun: number,
  ) => {
    const evaluation = evaluateSegmentQualityAndPattern(slice, initialVisibleCount, timeframe);
    if (!evaluation.valid) return;
    const startTimestamp = slice[0].timestamp;
    const endTimestamp = slice[slice.length - 1].timestamp;
    const contentHash = computeSegmentContentHash(candidate.mint, timeframe, slice);
    segments.push({
      segmentId: `${candidate.mint.slice(0, 8)}:${timeframe}:${startTimestamp}:${endTimestamp}:${sliceIdx}`,
      coinId,
      mint: candidate.mint,
      symbol: candidate.symbol,
      name: candidate.name,
      poolAddress: candidate.poolAddress,
      poolLiquidityUsd,
      timeframe,
      startTimestamp,
      endTimestamp,
      candleCount: slice.length,
      dataSource,
      dataQualityStatus: 'verified',
      qualityScore: evaluation.qualityScore,
      patternCategory: evaluation.patternCategory,
      patternSubtypes: evaluation.patternSubtypes,
      usageCount: 0,
      lastAssignedAt: null,
      contentHash,
      initialVisibleCount,
      predictionCount: slice.length - initialVisibleCount,
      rawSeriesKey,
      rawHash,
      runIndex,
      segmentStartInRun,
      warmupCandleCount: segmentStartInRun,
      asset,
      candles: slice,
    });
  };

  for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
    const run = runs[runIndex];
    if (run.length >= WARMUP_PREFIX_CANDLES + PREFERRED_SEGMENT_LEN) {
      // Reserve 200 historical warm-up candles before slicing 6-prediction rounds
      let offset = WARMUP_PREFIX_CANDLES;
      let sliceIdx = 0;
      while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
        const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
        pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, runIndex, offset);
        offset += PREFERRED_SEGMENT_LEN;
        sliceIdx += 1;
      }
    } else if (run.length >= PREFERRED_SEGMENT_LEN) {
      let offset = 0;
      let sliceIdx = 0;
      while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
        const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
        pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, runIndex, offset);
        offset += PREFERRED_SEGMENT_LEN;
        sliceIdx += 1;
      }
    } else if (run.length >= FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES) {
      const futureLen = Math.min(
        ROUND_PREDICTIONS,
        Math.max(FALLBACK_MIN_FUTURE_CANDLES, run.length - FALLBACK_MIN_VISIBLE_CANDLES),
      );
      const initialVisibleCount = Math.min(TARGET_VISIBLE_CANDLES, run.length - futureLen);
      pushSlice(run.slice(), initialVisibleCount, 0, runIndex, 0);
    }
  }

  return deduplicateSegments(segments);
}

/**
 * Removes rejected segments, duplicate content hashes, and high-overlap (>75%)
 * segments on the same pool while keeping the highest-quality segment.
 */
export function deduplicateSegments(
  segments: readonly PreloadedTrainSegment[],
): PreloadedTrainSegment[] {
  const sorted = segments
    .filter((s) => s.dataQualityStatus === 'verified')
    .slice()
    .sort(
      (a, b) =>
        b.qualityScore - a.qualityScore ||
        b.startTimestamp - a.startTimestamp ||
        a.segmentId.localeCompare(b.segmentId),
    );

  const accepted: PreloadedTrainSegment[] = [];
  const seenHashes = new Set<string>();

  for (const seg of sorted) {
    if (seenHashes.has(seg.contentHash)) continue;
    const tooClose = accepted.some(
      (existing) => computeSegmentOverlapRatio(existing, seg) > 0.75,
    );
    if (tooClose) continue;
    seenHashes.add(seg.contentHash);
    accepted.push(seg);
  }

  return accepted;
}

function parseTupleCandles(tuples: readonly number[][]): OhlcvCandle[] {
  return tuples.map((row) => ({
    timestamp: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

function hydratePreloadedRawSeriesIndex(timeframe: TrainTimeframe): void {
  if (memPreloadedRawHydrated.has(timeframe)) return;
  memPreloadedRawHydrated.add(timeframe);

  const rawJson = preloadedPoolJson as unknown as {
    generatedAt?: string;
    dataSource?: string;
    rawSeries?: Record<
      string,
      {
        coinId: string;
        mint: string;
        symbol: string;
        name: string;
        poolAddress: string;
        poolLiquidityUsd: number | null;
        timeframe: TrainTimeframe;
        rawHash: string;
        runs: number[][][];
      }
    >;
  };

  if (!rawJson?.rawSeries) return;
  const generatedAt =
    typeof rawJson.generatedAt === 'string' ? rawJson.generatedAt : new Date().toISOString();
  const defaultSource = rawJson.dataSource ?? 'geckoterminal_historical_snapshot';

  for (const [seriesKey, entry] of Object.entries(rawJson.rawSeries)) {
    if (!entry || entry.timeframe !== timeframe || !Array.isArray(entry.runs)) continue;
    const runs = entry.runs.map(parseTupleCandles);
    const candleCount = runs.reduce((acc, r) => acc + r.length, 0);
    if (candleCount === 0) continue;
    const firstTs = runs[0][0].timestamp;
    const lastRun = runs[runs.length - 1];
    const lastTs = lastRun[lastRun.length - 1].timestamp;

    memRawOhlcvStore.set(seriesKey, {
      version: 1,
      coinId: entry.coinId,
      mint: entry.mint,
      symbol: entry.symbol,
      name: entry.name,
      poolAddress: entry.poolAddress,
      poolLiquidityUsd: entry.poolLiquidityUsd,
      timeframe: entry.timeframe,
      dataSource: defaultSource,
      rawHash: entry.rawHash,
      startTimestamp: firstTs,
      endTimestamp: lastTs,
      candleCount,
      runs,
      updatedAt: generatedAt,
    });
  }
}

/**
 * Returns validated segments loaded from the bundled historical JSON snapshot.
 * Supports both compact v3 (hydrated from `rawSeries`) and v2 inline segments.
 */
export function getPreloadedSeedSegments(timeframe: TrainTimeframe): PreloadedTrainSegment[] {
  const cached = memPreloadedSeedCache.get(timeframe);
  if (cached) {
    return cached;
  }

  hydratePreloadedRawSeriesIndex(timeframe);

  const rawPool = (preloadedPoolJson as {
    dataSource?: string;
    pools?: Partial<Record<TrainTimeframe, Partial<PreloadedTrainSegment>[]>>;
  })?.pools?.[timeframe];

  if (!Array.isArray(rawPool) || rawPool.length === 0) {
    memPreloadedSeedCache.set(timeframe, []);
    return [];
  }

  const defaultSource =
    (preloadedPoolJson as { dataSource?: string }).dataSource ?? 'geckoterminal_historical_snapshot';

  const validated: PreloadedTrainSegment[] = [];
  for (const seg of rawPool) {
    if (!seg || !seg.mint) continue;
    let candles: OhlcvCandle[] | undefined = Array.isArray(seg.candles) ? seg.candles : undefined;
    const rawKey =
      seg.rawSeriesKey ?? (seg.coinId ? rawOhlcvSeriesKey(seg.coinId, timeframe) : undefined);

    if (
      (!candles || candles.length === 0) &&
      rawKey &&
      typeof seg.runIndex === 'number' &&
      typeof seg.segmentStartInRun === 'number' &&
      typeof seg.candleCount === 'number'
    ) {
      const rawSeries = memRawOhlcvStore.get(rawKey);
      const run = rawSeries?.runs?.[seg.runIndex];
      if (run) {
        candles = run.slice(seg.segmentStartInRun, seg.segmentStartInRun + seg.candleCount);
      }
    }

    if (!candles || candles.length === 0) continue;

    const initialVisibleCount = seg.initialVisibleCount ?? TARGET_VISIBLE_CANDLES;
    const preVerified =
      seg.dataQualityStatus === 'verified' &&
      typeof seg.contentHash === 'string' &&
      seg.contentHash.length === 64 &&
      typeof seg.qualityScore === 'number' &&
      Number.isFinite(seg.qualityScore) &&
      (seg.patternCategory === 'bullish' ||
        seg.patternCategory === 'bearish' ||
        seg.patternCategory === 'mixed') &&
      Array.isArray(seg.patternSubtypes) &&
      seg.patternSubtypes.length > 0;

    let qualityScore: number;
    let patternCategory: TrainPatternCategory;
    let patternSubtypes: string[];
    let expectedHash: string;

    if (preVerified) {
      qualityScore = seg.qualityScore!;
      patternCategory = seg.patternCategory!;
      patternSubtypes = seg.patternSubtypes!;
      expectedHash = seg.contentHash!;
    } else {
      const evalRes = evaluateSegmentQualityAndPattern(candles, initialVisibleCount, timeframe);
      if (!evalRes.valid) continue;
      qualityScore = evalRes.qualityScore;
      patternCategory = evalRes.patternCategory;
      patternSubtypes = evalRes.patternSubtypes;
      expectedHash = computeSegmentContentHash(seg.mint, timeframe, candles);
    }

    const coinId = seg.coinId ?? CURATED_COIN_IDS[seg.mint] ?? `solana:${seg.mint.slice(0, 8)}`;
    const asset: TrainAssetInfo = seg.asset
      ? { ...seg.asset, coinId: seg.asset.coinId ?? coinId, timeframe }
      : {
          coinId,
          mint: seg.mint,
          symbol: seg.symbol ?? coinId.toUpperCase(),
          name: seg.name ?? seg.symbol ?? coinId,
          poolAddress: seg.poolAddress ?? seg.mint,
          poolLiquidityUsd: seg.poolLiquidityUsd ?? null,
          timeframe,
        };

    validated.push({
      segmentId: seg.segmentId ?? `${seg.mint.slice(0, 8)}:${timeframe}:${candles[0].timestamp}`,
      coinId,
      mint: seg.mint,
      symbol: seg.symbol ?? asset.symbol,
      name: seg.name ?? asset.name,
      poolAddress: seg.poolAddress ?? asset.poolAddress,
      poolLiquidityUsd: seg.poolLiquidityUsd ?? asset.poolLiquidityUsd,
      timeframe,
      startTimestamp: candles[0].timestamp,
      endTimestamp: candles[candles.length - 1].timestamp,
      candleCount: candles.length,
      dataSource: seg.dataSource ?? defaultSource,
      dataQualityStatus: 'verified',
      qualityScore,
      patternCategory,
      patternSubtypes,
      usageCount: typeof seg.usageCount === 'number' ? seg.usageCount : 0,
      lastAssignedAt: typeof seg.lastAssignedAt === 'string' ? seg.lastAssignedAt : null,
      contentHash: expectedHash,
      initialVisibleCount,
      predictionCount: candles.length - initialVisibleCount,
      ...(rawKey ? { rawSeriesKey: rawKey } : {}),
      ...(seg.rawHash ? { rawHash: seg.rawHash } : {}),
      ...(typeof seg.runIndex === 'number' ? { runIndex: seg.runIndex } : {}),
      ...(typeof seg.segmentStartInRun === 'number'
        ? { segmentStartInRun: seg.segmentStartInRun }
        : {}),
      ...(typeof seg.warmupCandleCount === 'number'
        ? { warmupCandleCount: seg.warmupCandleCount }
        : {}),
      asset,
      candles,
    });
  }

  const deduped = deduplicateSegments(validated);
  memPreloadedSeedCache.set(timeframe, deduped);
  return deduped;
}

async function kvReadEnvelope<T>(
  key: string,
  kv: KVNamespace | undefined,
  nowMs: number,
): Promise<T | null> {
  const mem = memKvStore.get(key) as KvEnvelope<T> | undefined;
  if (mem) {
    if (mem.expiresAt > nowMs) {
      return mem.value;
    }
    memKvStore.delete(key);
  }
  if (!kv) {
    return null;
  }
  try {
    const raw = await kv.get<KvEnvelope<T>>(key, 'json');
    if (!raw || typeof raw !== 'object' || typeof raw.expiresAt !== 'number') {
      return null;
    }
    if (raw.expiresAt <= nowMs) {
      return null;
    }
    memKvStore.set(key, raw);
    return raw.value;
  } catch {
    return null;
  }
}

async function kvWriteEnvelope<T>(
  key: string,
  value: T,
  ttlSec: number,
  kv: KVNamespace | undefined,
  nowMs: number,
): Promise<void> {
  const safeTtl = Math.max(1, Math.ceil(ttlSec));
  const envelope: KvEnvelope<T> = {
    value,
    expiresAt: nowMs + safeTtl * 1000,
  };
  memKvStore.set(key, envelope);
  if (!kv) {
    return;
  }
  await kv
    .put(key, JSON.stringify(envelope), { expirationTtl: safeTtl })
    .catch((err) => {
      console.error(
        `KV put failed for ${key}:`,
        err instanceof Error ? err.message : String(err),
      );
    });
}

function createTrackedFetch(
  baseFetch: typeof fetch,
  nowFn: () => number,
): typeof fetch {
  return async (input, init) => {
    coinGeckoMetrics.totalRequests += 1;
    try {
      const res = await baseFetch(input, init);
      const iso = new Date(nowFn()).toISOString();
      if (res.status === 429) {
        coinGeckoMetrics.rateLimit429Count += 1;
        coinGeckoMetrics.lastErrorAt = iso;
        coinGeckoMetrics.lastErrorMessage = 'HTTP 429 rate limited';
      } else if (res.ok) {
        coinGeckoMetrics.lastSuccessAt = iso;
      } else {
        coinGeckoMetrics.failures += 1;
        coinGeckoMetrics.lastErrorAt = iso;
        coinGeckoMetrics.lastErrorMessage = `HTTP ${res.status}`;
      }
      return res;
    } catch (err) {
      coinGeckoMetrics.failures += 1;
      coinGeckoMetrics.lastErrorAt = new Date(nowFn()).toISOString();
      coinGeckoMetrics.lastErrorMessage =
        err instanceof Error ? err.message : String(err);
      throw err;
    }
  };
}

async function fetchExtendedCuratedCandidates(
  cfg: ReturnType<typeof getRequestConfig>,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>> & {
    timeoutMs?: number;
  },
): Promise<DailyPoolCandidate[]> {
  const candidates: DailyPoolCandidate[] = [];
  const mints = EXTENDED_TRAIN_TOKENS.map((t) => t.mint);
  const CHUNK_SIZE = 30;

  for (let i = 0; i < mints.length; i += CHUNK_SIZE) {
    const chunk = mints.slice(i, i + CHUNK_SIZE);
    const res = await fetchJsonWithBackoff<any>(
      `${cfg.onchainBase}/networks/solana/tokens/multi/${chunk.join(',')}?include=top_pools`,
      cfg.onchainHeaders,
      httpOpts,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) continue;

    const poolMap = new Map<string, any>();
    if (Array.isArray(res.data?.included)) {
      for (const inc of res.data.included) {
        if (inc && inc.type === 'pool' && typeof inc.id === 'string') {
          poolMap.set(inc.id, inc);
        }
      }
    }

    for (const token of res.data.data) {
      const attrs = token?.attributes ?? {};
      const mint = typeof attrs.address === 'string' ? attrs.address.trim() : null;
      if (!mint) continue;
      const meta = EXTENDED_BY_MINT.get(mint);
      const topPoolRelId = token?.relationships?.top_pools?.data?.[0]?.id;
      const topPool = typeof topPoolRelId === 'string' ? poolMap.get(topPoolRelId) : undefined;
      const poolAttrs = topPool?.attributes;
      const poolAddress =
        typeof poolAttrs?.address === 'string' ? poolAttrs.address.trim() : null;
      const liquidityUsd = toFiniteNumber(poolAttrs?.reserve_in_usd);
      if (!poolAddress || liquidityUsd === null || liquidityUsd < 50_000) continue;

      const baseId = topPool?.relationships?.base_token?.data?.id ?? '';
      const quoteId = topPool?.relationships?.quote_token?.data?.id ?? '';
      const isBaseToken = !(quoteId.endsWith(mint) && !baseId.endsWith(mint));

      let poolAgeHours: number | null = null;
      if (typeof poolAttrs?.pool_created_at === 'string') {
        const createdMs = Date.parse(poolAttrs.pool_created_at);
        if (Number.isFinite(createdMs)) {
          poolAgeHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
        }
      }

      candidates.push({
        mint,
        symbol:
          (typeof attrs.symbol === 'string' && attrs.symbol.trim()) ||
          meta?.symbol ||
          mint.slice(0, 6),
        name:
          (typeof attrs.name === 'string' && attrs.name.trim()) ||
          meta?.name ||
          mint.slice(0, 6),
        poolAddress,
        liquidityUsd,
        priceChange24hPct: toFiniteNumber(poolAttrs?.price_change_percentage?.h24),
        poolAgeHours,
        isBaseToken,
      });
    }
  }

  return candidates;
}

async function fetchCandidatesForPool(
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>> & {
    timeoutMs?: number;
  },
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

  const trendingUrl = `${cfg.onchainBase}/networks/solana/trending_pools?include=base_token&duration=24h`;
  const [curatedSettled, trendingSettled] = await Promise.allSettled([
    fetchExtendedCuratedCandidates(cfg, nowMs, httpOpts),
    fetchJsonWithBackoff<any>(trendingUrl, cfg.onchainHeaders, httpOpts),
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
    const gtUrl = `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`;
    const gtRes = await fetchJsonWithBackoff<any>(gtUrl, {}, httpOpts).catch((err) => {
      if (err instanceof RateLimitError) sawRateLimit = true;
      return { ok: false, status: 502, data: null } as HttpResult<any>;
    });
    if (gtRes.ok && gtRes.data) {
      for (const cand of extractPoolCandidates(gtRes.data, nowMs, seenMints)) {
        merge(cand);
      }
    }
  }

  const curatedMints = new Set([
    ...CURATED_TRAIN_TOKENS.map((t) => t.mint),
    ...EXTENDED_TRAIN_TOKENS.map((t) => t.mint),
  ]);
  const candidates = Array.from(byMint.values()).sort((a, b) => {
    const aCurated = curatedMints.has(a.mint) ? 1 : 0;
    const bCurated = curatedMints.has(b.mint) ? 1 : 0;
    if (aCurated !== bCurated) return bCurated - aCurated;
    return b.liquidityUsd - a.liquidityUsd || a.mint.localeCompare(b.mint);
  });

  return { candidates: candidates.slice(0, 32), sawRateLimit };
}

async function fetchPoolOhlcvWithRangeCache(
  candidate: DailyPoolCandidate,
  timeframe: TrainTimeframe,
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>> & {
    timeoutMs?: number;
  },
): Promise<OhlcvCandle[]> {
  const key = ohlcvRangeKey(candidate.poolAddress, timeframe);
  const cached = await kvReadEnvelope<OhlcvCandle[]>(key, env.TAPCHECK_KV, nowMs);
  if (cached && cached.length > 0) {
    coinGeckoMetrics.rangeCacheHits += 1;
    return cached;
  }

  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const spec = TRAIN_TIMEFRAME_CONFIG[timeframe];
  const ohlcvOpts = spec.aggregate > 1 ? { aggregate: spec.aggregate } : undefined;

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

  if (candles.length >= 25) {
    await kvWriteEnvelope(key, candles, spec.rangeTtlSec, env.TAPCHECK_KV, nowMs);
  }

  return candles;
}

async function fetchLivePoolSegments(
  timeframe: TrainTimeframe,
  env: Env,
  nowMs: number,
  opts: CoingeckoServiceOptions,
): Promise<PreloadedTrainSegment[]> {
  const trackedFetch = createTrackedFetch(
    opts.fetchFn ?? defaultFetch,
    opts.nowFn ?? Date.now,
  );
  const httpOpts = {
    fetchFn: trackedFetch,
    sleepFn: opts.sleepFn ?? defaultSleep,
    randomFn: opts.randomFn ?? defaultRandom,
    timeoutMs: opts.timeoutMs,
  };

  const { candidates, sawRateLimit: candRateLimit } = await fetchCandidatesForPool(
    env,
    nowMs,
    httpOpts,
  );
  let sawRateLimit = candRateLimit;

  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const segments: PreloadedTrainSegment[] = [];
  const BATCH_SIZE = 6;
  const nowIso = new Date(nowMs).toISOString();

  for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
    const batch = candidates.slice(offset, offset + BATCH_SIZE);
    const batchResults = await Promise.allSettled(
      batch.map(async (candidate) => {
        const candles = await fetchPoolOhlcvWithRangeCache(
          candidate,
          timeframe,
          env,
          nowMs,
          httpOpts,
        );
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
      const runs = validateAndNormalizeCandles(candles, timeframe);
      const built = buildValidatedSegmentsFromCandles(
        candidate,
        candles,
        timeframe,
        cfg.dataSource,
        { nowIso, precomputedRuns: runs },
      );

      if (built.length > 0 && runs.length > 0) {
        const coinId = built[0].coinId;
        const rawSeries = memRawOhlcvStore.get(rawOhlcvSeriesKey(coinId, timeframe));
        if (rawSeries) {
          await storeRawHistoricalOhlcv(rawSeries, env);
        }
      }

      segments.push(...built);
    }
  }

  const deduped = deduplicateSegments(segments);
  if (deduped.length === 0) {
    if (sawRateLimit) {
      coinGeckoMetrics.failures += 1;
      coinGeckoMetrics.lastErrorAt = new Date(nowMs).toISOString();
      coinGeckoMetrics.lastErrorMessage = 'CoinGecko/GeckoTerminal rate limit exceeded';
      throw new RateLimitError(
        3,
        'CoinGecko/GeckoTerminal rate limit prevented building Train candle segments',
      );
    }
    throw new AppError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'No eligible historical OHLCV segments available for Train',
    );
  }

  return deduped;
}

/**
 * Loads the preloaded historical candle pool with instant startup:
 * 1. Fresh memory/KV cache -> returns immediately
 * 2. Bundled preloaded verified snapshot (unless skipped/forced) -> returns immediately
 * 3. Live CoinGecko/GeckoTerminal batch fetch with per-pool range cache
 * 4. Stale KV/preloaded fallback during upstream outages
 */
export async function loadPreloadedTrainPool(
  timeframe: TrainTimeframe,
  env: Env,
  opts: CoingeckoServiceOptions & { forceRefresh?: boolean; skipPreloadedSeed?: boolean } = {},
): Promise<TrainPoolSnapshot> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const freshKey = poolFreshKey(mode, timeframe);
  const staleKeyStr = poolStaleKey(mode, timeframe);

  if (!opts.forceRefresh) {
    const fresh = await kvReadEnvelope<TrainPoolSnapshot>(freshKey, env.TAPCHECK_KV, nowMs);
    if (fresh && Array.isArray(fresh.segments) && fresh.segments.length > 0) {
      coinGeckoMetrics.cacheHits += 1;
      return {
        ...fresh,
        segments: fresh.segments,
        source: 'kv_cache',
      };
    }

    if (!opts.skipPreloadedSeed) {
      const seedSegments = getPreloadedSeedSegments(timeframe);
      if (seedSegments.length > 0) {
        const snapshotUpdatedAt =
          typeof (preloadedPoolJson as { generatedAt?: unknown }).generatedAt === 'string'
            ? ((preloadedPoolJson as { generatedAt: string }).generatedAt)
            : new Date(nowMs).toISOString();
        return {
          version: 3,
          timeframe,
          segments: seedSegments,
          updatedAt: snapshotUpdatedAt,
          source: 'preloaded_snapshot',
        };
      }
    }
  }

  try {
    const liveSegments = await fetchLivePoolSegments(timeframe, env, nowMs, opts);
    const snapshot: TrainPoolSnapshot = {
      version: 3,
      timeframe,
      segments: liveSegments.slice(0, MAX_POOL_SEGMENTS),
      updatedAt: new Date(nowMs).toISOString(),
      source: 'live_refresh',
    };

    await Promise.all([
      kvWriteEnvelope(freshKey, snapshot, CACHE_TTLS.TRAIN_POOL_SEC, env.TAPCHECK_KV, nowMs),
      kvWriteEnvelope(
        staleKeyStr,
        snapshot,
        CACHE_TTLS.TRAIN_POOL_STALE_SEC,
        env.TAPCHECK_KV,
        nowMs,
      ),
    ]);

    return {
      ...snapshot,
      segments: snapshot.segments.map(cloneSegment),
    };
  } catch (err) {
    const stale = await kvReadEnvelope<TrainPoolSnapshot>(staleKeyStr, env.TAPCHECK_KV, nowMs);
    if (stale && Array.isArray(stale.segments) && stale.segments.length > 0) {
      return {
        ...stale,
        segments: stale.segments,
        source: 'stale_cache',
      };
    }

    if (!opts.skipPreloadedSeed) {
      const seedSegments = getPreloadedSeedSegments(timeframe);
      if (seedSegments.length > 0) {
        const snapshotUpdatedAt =
          typeof (preloadedPoolJson as { generatedAt?: unknown }).generatedAt === 'string'
            ? ((preloadedPoolJson as { generatedAt: string }).generatedAt)
            : new Date(nowMs).toISOString();
        return {
          version: 3,
          timeframe,
          segments: seedSegments,
          updatedAt: snapshotUpdatedAt,
          source: 'preloaded_snapshot',
        };
      }
    }

    throw err;
  }
}

/**
 * Selects an eligible segment from the pool while enforcing anti-repeat,
 * per-user coin & assignment overlap avoidance, global usage rotation, and asset filtering.
 */
export function selectTrainSegment(
  pool: TrainPoolSnapshot,
  usageMap: Record<string, { usageCount: number; lastAssignedAt: string | null }>,
  options: TrainSegmentSelectionOptions = {},
): TrainSegmentSelectionResult {
  const assetFilterRaw = options.asset?.trim();
  const assetFilterLower = assetFilterRaw ? assetFilterRaw.toLowerCase() : null;

  const assetMatched = assetFilterLower
    ? pool.segments.filter(
        (s) =>
          s.mint === assetFilterRaw ||
          s.symbol.toLowerCase() === assetFilterLower ||
          s.coinId.toLowerCase() === assetFilterLower,
      )
    : pool.segments.slice();

  const matchedAssetCount = assetMatched.length;

  const excludedIds = new Set<string>(options.excludeSegmentIds ?? []);
  const excludedHashes = new Set<string>(options.excludeContentHashes ?? []);
  const excludedCoins = new Set<string>(options.excludeCoinIds ?? []);
  const recentAssignments = options.recentAssignments ?? [];
  for (const rec of recentAssignments) {
    excludedIds.add(rec.segmentId);
    if (rec.contentHash) {
      excludedHashes.add(rec.contentHash);
    }
  }

  const recentCoinsList = options.recentCoinIds ?? recentAssignments.slice(-4).map((r) => r.coinId ?? r.mint);
  const recentCoinsWindow = new Set<string>(recentCoinsList.slice(-4));
  const immediatePrevCoin = recentCoinsList[recentCoinsList.length - 1] ?? null;
  const recentMints = new Set<string>(recentAssignments.slice(-2).map((r) => r.mint));

  interface RankedCandidate {
    segment: PreloadedTrainSegment;
    usageCount: number;
    lastAssignedMs: number;
    maxOverlap: number;
    coinExcludedPenalty: number;
    mintRecentPenalty: number;
    patternPriority: number;
  }

  const tier1: RankedCandidate[] = [];
  const tier2: RankedCandidate[] = [];
  const allAssetRanked: RankedCandidate[] = [];

  for (const rawSeg of assetMatched) {
    const usage = usageMap[rawSeg.segmentId];
    const usageCount = Math.max(rawSeg.usageCount ?? 0, usage?.usageCount ?? 0);
    const lastAssignedAt = usage?.lastAssignedAt ?? rawSeg.lastAssignedAt ?? null;
    const lastAssignedMs = lastAssignedAt ? Date.parse(lastAssignedAt) || 0 : 0;

    let maxOverlap = 0;
    for (const rec of recentAssignments) {
      const ratio = computeSegmentOverlapRatio(rawSeg, rec);
      if (ratio > maxOverlap) {
        maxOverlap = ratio;
      }
    }

    const hydrated: PreloadedTrainSegment = {
      ...cloneSegment(rawSeg),
      usageCount,
      lastAssignedAt,
    };

    const coinKey = rawSeg.coinId || rawSeg.mint;
    const isExcludedCoin = excludedCoins.has(coinKey) || excludedCoins.has(rawSeg.mint);
    const isImmediatePrev =
      immediatePrevCoin !== null &&
      (coinKey === immediatePrevCoin || rawSeg.mint === immediatePrevCoin);
    const isRecentCoin = recentCoinsWindow.has(coinKey) || recentMints.has(rawSeg.mint);

    const ranked: RankedCandidate = {
      segment: hydrated,
      usageCount,
      lastAssignedMs,
      maxOverlap,
      coinExcludedPenalty: !assetFilterLower && (isImmediatePrev || isExcludedCoin) ? 1 : 0,
      mintRecentPenalty: !assetFilterLower && isRecentCoin ? 1 : 0,
      patternPriority:
        options.preferredPatternCategory &&
        rawSeg.patternCategory === options.preferredPatternCategory
          ? 0
          : 1,
    };

    allAssetRanked.push(ranked);

    if (excludedIds.has(rawSeg.segmentId) || excludedHashes.has(rawSeg.contentHash)) {
      continue;
    }

    if (maxOverlap <= 0.35 && ranked.coinExcludedPenalty === 0) {
      tier1.push(ranked);
    } else {
      tier2.push(ranked);
    }
  }

  const comparator = (a: RankedCandidate, b: RankedCandidate) => {
    if (a.coinExcludedPenalty !== b.coinExcludedPenalty) {
      return a.coinExcludedPenalty - b.coinExcludedPenalty;
    }
    if (a.mintRecentPenalty !== b.mintRecentPenalty) {
      return a.mintRecentPenalty - b.mintRecentPenalty;
    }
    if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
    if (a.lastAssignedMs !== b.lastAssignedMs) return a.lastAssignedMs - b.lastAssignedMs;
    if (Math.abs(a.maxOverlap - b.maxOverlap) > 1e-6) return a.maxOverlap - b.maxOverlap;
    if (a.patternPriority !== b.patternPriority) return a.patternPriority - b.patternPriority;
    if (a.segment.qualityScore !== b.segment.qualityScore) {
      return b.segment.qualityScore - a.segment.qualityScore;
    }
    return a.segment.segmentId.localeCompare(b.segment.segmentId);
  };

  let chosenList: RankedCandidate[] = [];
  let poolExhausted = false;

  if (tier1.length > 0) {
    chosenList = tier1;
  } else if (tier2.length > 0) {
    chosenList = tier2;
  } else if (options.allowRepeatFallback && allAssetRanked.length > 0) {
    chosenList = allAssetRanked;
    poolExhausted = true;
  } else {
    return {
      segment: null,
      poolExhausted: true,
      poolSize: pool.segments.length,
      matchedAssetCount,
      needsBackgroundRefresh: true,
      poolSource: pool.source,
    };
  }

  chosenList.sort(comparator);
  const selected = chosenList[0].segment;

  const needsBackgroundRefresh =
    pool.source === 'preloaded_snapshot' ||
    pool.source === 'stale_cache' ||
    pool.segments.length < 10 ||
    tier1.length <= 2;

  return {
    segment: selected,
    poolExhausted,
    poolSize: pool.segments.length,
    matchedAssetCount,
    needsBackgroundRefresh,
    poolSource: pool.source,
  };
}

/**
 * Reads global segment usage counts & lastAssignedAt timestamps from KV/memory.
 */
export async function readGlobalSegmentUsage(
  timeframe: TrainTimeframe,
  env: Env,
): Promise<Record<string, { usageCount: number; lastAssignedAt: string | null }>> {
  const mem = memUsageStore.get(timeframe);
  if (mem) {
    return { ...mem };
  }
  const key = globalUsageKey(timeframe);
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<SegmentUsageMap>(key, 'json').catch(() => null);
    if (fromKv && typeof fromKv === 'object') {
      memUsageStore.set(timeframe, { ...fromKv });
      return { ...fromKv };
    }
  }
  return {};
}

/**
 * Increments global segment usage count and updates lastAssignedAt in KV/memory.
 */
export async function recordGlobalSegmentUsage(
  timeframe: TrainTimeframe,
  segmentId: string,
  nowIso: string,
  env: Env,
): Promise<void> {
  const current = await readGlobalSegmentUsage(timeframe, env);
  const prev = current[segmentId];
  const next: SegmentUsageMap = {
    ...current,
    [segmentId]: {
      usageCount: (prev?.usageCount ?? 0) + 1,
      lastAssignedAt: nowIso,
    },
  };
  memUsageStore.set(timeframe, next);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(globalUsageKey(timeframe), JSON.stringify(next)).catch((err) => {
    console.error(
      'KV put failed in recordGlobalSegmentUsage:',
      err instanceof Error ? err.message : String(err),
    );
  });
}

function balanceMergedSegments(
  segments: readonly PreloadedTrainSegment[],
  maxTotal: number,
): PreloadedTrainSegment[] {
  const deduped = deduplicateSegments(segments);
  if (deduped.length <= maxTotal) {
    return deduped;
  }
  const buckets: Record<TrainPatternCategory, PreloadedTrainSegment[]> = {
    bullish: deduped.filter((s) => s.patternCategory === 'bullish'),
    bearish: deduped.filter((s) => s.patternCategory === 'bearish'),
    mixed: deduped.filter((s) => s.patternCategory === 'mixed'),
  };
  const out: PreloadedTrainSegment[] = [];
  const cats: TrainPatternCategory[] = ['bullish', 'bearish', 'mixed'];
  let idx = 0;
  while (out.length < maxTotal) {
    let added = false;
    for (const cat of cats) {
      if (out.length >= maxTotal) break;
      const item = buckets[cat][idx];
      if (item) {
        out.push(item);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return out;
}

/**
 * Fetches fresh historical OHLCV segments and merges them with existing stored
 * segments (deduplicated by contentHash), preserving historical origin & timestamps.
 */
export async function replenishTrainPool(
  timeframe: TrainTimeframe,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<{
  timeframe: TrainTimeframe;
  addedCount: number;
  totalSegments: number;
  updatedAt: string;
}> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const freshKey = poolFreshKey(mode, timeframe);
  const staleKeyStr = poolStaleKey(mode, timeframe);

  const existingFresh = await kvReadEnvelope<TrainPoolSnapshot>(freshKey, env.TAPCHECK_KV, nowMs);
  const existingStale = existingFresh
    ? null
    : await kvReadEnvelope<TrainPoolSnapshot>(staleKeyStr, env.TAPCHECK_KV, nowMs);
  const baseSegments =
    existingFresh?.segments ?? existingStale?.segments ?? getPreloadedSeedSegments(timeframe);

  const liveSegments = await fetchLivePoolSegments(timeframe, env, nowMs, opts);

  const existingHashes = new Set(baseSegments.map((s) => s.contentHash));
  let addedCount = 0;
  const combined: PreloadedTrainSegment[] = baseSegments.map(cloneSegment);
  for (const liveSeg of liveSegments) {
    if (!existingHashes.has(liveSeg.contentHash)) {
      existingHashes.add(liveSeg.contentHash);
      combined.push(cloneSegment(liveSeg));
      addedCount += 1;
    }
  }

  const mergedSegments = balanceMergedSegments(combined, MAX_POOL_SEGMENTS);
  const updatedAt = new Date(nowMs).toISOString();
  const snapshot: TrainPoolSnapshot = {
    version: 3,
    timeframe,
    segments: mergedSegments,
    updatedAt,
    source: 'live_refresh',
  };

  await Promise.all([
    kvWriteEnvelope(freshKey, snapshot, CACHE_TTLS.TRAIN_POOL_SEC, env.TAPCHECK_KV, nowMs),
    kvWriteEnvelope(
      staleKeyStr,
      snapshot,
      CACHE_TTLS.TRAIN_POOL_STALE_SEC,
      env.TAPCHECK_KV,
      nowMs,
    ),
  ]);

  return {
    timeframe,
    addedCount,
    totalSegments: mergedSegments.length,
    updatedAt,
  };
}

/**
 * Safely warms all supported Train pools (`5m`, `15m`, `1h`, `1d`) without throwing on upstream failure.
 */
export async function warmAllTrainPools(
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<Record<TrainTimeframe, { totalSegments: number; addedCount: number; error?: string }>> {
  const result: Record<
    TrainTimeframe,
    { totalSegments: number; addedCount: number; error?: string }
  > = {
    '5m': { totalSegments: 0, addedCount: 0 },
    '15m': { totalSegments: 0, addedCount: 0 },
    '1h': { totalSegments: 0, addedCount: 0 },
    '1d': { totalSegments: 0, addedCount: 0 },
  };

  for (const tf of SUPPORTED_TRAIN_TIMEFRAMES) {
    try {
      const res = await replenishTrainPool(tf, env, opts);
      result[tf] = {
        totalSegments: res.totalSegments,
        addedCount: res.addedCount,
      };
    } catch (err) {
      const fallbackPool = await loadPreloadedTrainPool(tf, env, opts).catch(() => null);
      result[tf] = {
        totalSegments: fallbackPool?.segments.length ?? 0,
        addedCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return result;
}

/**
 * Returns safe metadata-only summary of the Train pool (never exposes candles).
 */
export async function getTrainPoolStatus(
  timeframe: TrainTimeframe,
  env: Env,
  opts: { nowFn?: () => number } = {},
): Promise<TrainPoolStatusSummary> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const fresh = await kvReadEnvelope<TrainPoolSnapshot>(
    poolFreshKey(mode, timeframe),
    env.TAPCHECK_KV,
    nowMs,
  );
  const stale = fresh
    ? null
    : await kvReadEnvelope<TrainPoolSnapshot>(
        poolStaleKey(mode, timeframe),
        env.TAPCHECK_KV,
        nowMs,
      );

  let pool: TrainPoolSnapshot;
  let isStale = false;
  if (fresh && fresh.segments.length > 0) {
    pool = { ...fresh, source: 'kv_cache' };
  } else if (stale && stale.segments.length > 0) {
    pool = { ...stale, source: 'stale_cache' };
    isStale = true;
  } else {
    const seedSegments = getPreloadedSeedSegments(timeframe);
    const seedUpdatedAt =
      typeof (preloadedPoolJson as { generatedAt?: unknown }).generatedAt === 'string'
        ? ((preloadedPoolJson as { generatedAt: string }).generatedAt)
        : new Date(nowMs).toISOString();
    pool = {
      version: 3,
      timeframe,
      segments: seedSegments,
      updatedAt: seedUpdatedAt,
      source: 'preloaded_snapshot',
    };
  }

  const byPattern: Record<TrainPatternCategory, number> = {
    bullish: 0,
    bearish: 0,
    mixed: 0,
  };
  const assetsSet = new Set<string>();
  for (const seg of pool.segments) {
    byPattern[seg.patternCategory] += 1;
    assetsSet.add(seg.symbol);
  }

  return {
    timeframe,
    totalSegments: pool.segments.length,
    byPattern,
    assets: Array.from(assetsSet).sort(),
    poolSource: pool.source,
    updatedAt: pool.updatedAt,
    stale: isStale,
    metrics: getTrainCoinGeckoMetrics(),
  };
}

/**
 * Returns live in-memory CoinGecko/GeckoTerminal request, cache, and 429 metrics.
 */
export function getTrainCoinGeckoMetrics(): TrainCoinGeckoMetrics {
  return { ...coinGeckoMetrics };
}

/**
 * Resets in-memory pool caches, usage store, seed cache, and metrics (for tests).
 */
export function clearTrainPoolMemoryStore(): void {
  memKvStore.clear();
  memRawOhlcvStore.clear();
  memUsageStore.clear();
  memPreloadedSeedCache.clear();
  memPreloadedRawHydrated.clear();
  coinGeckoMetrics.totalRequests = 0;
  coinGeckoMetrics.cacheHits = 0;
  coinGeckoMetrics.rangeCacheHits = 0;
  coinGeckoMetrics.rateLimit429Count = 0;
  coinGeckoMetrics.failures = 0;
  coinGeckoMetrics.lastSuccessAt = null;
  coinGeckoMetrics.lastErrorAt = null;
  coinGeckoMetrics.lastErrorMessage = null;
}
