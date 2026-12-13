import {
  DEFAULT_TRAIN_INDICATOR_PARAMS,
  TRAIN_INDICATOR_ALGO_VERSION,
  computeFullSeriesIndicators,
  extractCausalIndicatorSlice,
  sha256Hex,
  type FullSeriesPrecomputedIndicators,
  type OhlcvCandle,
  type TrainIndicatorCustomParams,
  type TrainPrecomputedIndicators,
  type TrainTimeframe,
} from '@tapcheck/shared';
import type { Env } from '../types';
import { CACHE_TTLS } from './cache';

export interface IndicatorCacheKeyParts {
  coinId: string;
  timeframe: TrainTimeframe;
  startTimestamp: number;
  endTimestamp: number;
  indicatorName: string;
  paramsKey: string;
  algoVersion: string;
  rawDataHash: string;
}

interface IndicatorCacheEnvelope {
  version: string;
  rawDataHash: string;
  paramsKey: string;
  full: FullSeriesPrecomputedIndicators;
  computedAt: string;
}

export interface IndicatorCacheMetrics {
  l1Hits: number;
  kvHits: number;
  computations: number;
  kvWrites: number;
  invalidations: number;
  entriesCached: number;
  lastLookupLatencyMs: number | null;
  lastComputeLatencyMs: number | null;
}

export interface IndicatorCacheGetResult {
  full: FullSeriesPrecomputedIndicators;
  cacheKey: string;
  cacheHit: boolean;
  source: 'precomputed_cache' | 'computed_full_series';
  latencyMs: number;
}

export interface CausalSegmentIndicatorsResult {
  indicators: TrainPrecomputedIndicators;
  customSma?: (number | null)[];
  params: Required<TrainIndicatorCustomParams>;
  cacheKey: string;
  cacheHit: boolean;
  lookupLatencyMs: number;
}

const MAX_L1_INDICATOR_ENTRIES = 256;
const DEFAULT_VISIBLE_WINDOW_SIZE = 50;

const memIndicatorCache = new Map<string, IndicatorCacheEnvelope>();
const inFlightComputations = new Map<string, Promise<FullSeriesPrecomputedIndicators>>();
const seriesKeyIndex = new Map<string, Set<string>>();

const indicatorCacheMetrics: IndicatorCacheMetrics = {
  l1Hits: 0,
  kvHits: 0,
  computations: 0,
  kvWrites: 0,
  invalidations: 0,
  entriesCached: 0,
  lastLookupLatencyMs: null,
  lastComputeLatencyMs: null,
};

function normalizeParams(
  raw?: TrainIndicatorCustomParams,
): Required<TrainIndicatorCustomParams> {
  const clampInt = (v: number | undefined, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
  const clampStd = (v: number | undefined, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= 5 ? v : fallback;

  return {
    smaPeriod: clampInt(raw?.smaPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.smaPeriod, 2, 200),
    rsiPeriod: clampInt(raw?.rsiPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.rsiPeriod, 2, 50),
    atrPeriod: clampInt(raw?.atrPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.atrPeriod, 2, 50),
    bollingerPeriod: clampInt(
      raw?.bollingerPeriod,
      DEFAULT_TRAIN_INDICATOR_PARAMS.bollingerPeriod,
      5,
      100,
    ),
    bollingerStdDev: clampStd(
      raw?.bollingerStdDev,
      DEFAULT_TRAIN_INDICATOR_PARAMS.bollingerStdDev,
    ),
    volumeMaPeriod: clampInt(
      raw?.volumeMaPeriod,
      DEFAULT_TRAIN_INDICATOR_PARAMS.volumeMaPeriod,
      3,
      100,
    ),
  };
}

export function formatIndicatorParamsKey(raw?: TrainIndicatorCustomParams): string {
  const p = normalizeParams(raw);
  return `sma${p.smaPeriod}_rsi${p.rsiPeriod}_atr${p.atrPeriod}_bb${p.bollingerPeriod}x${p.bollingerStdDev}_vol${p.volumeMaPeriod}`;
}

export function buildIndicatorCacheKey(parts: IndicatorCacheKeyParts): string {
  const safeCoin = parts.coinId.replace(/[^a-zA-Z0-9._:-]/g, '_');
  const safeHash = parts.rawDataHash.slice(0, 16);
  return `train:ind:${parts.algoVersion}:${safeCoin}:${parts.timeframe}:${parts.startTimestamp}-${parts.endTimestamp}:${parts.indicatorName}:${parts.paramsKey}:${safeHash}`;
}

function seriesIndexId(coinId: string, timeframe: TrainTimeframe): string {
  return `${coinId}:${timeframe}`;
}

function seriesIndexKvKey(coinId: string, timeframe: TrainTimeframe): string {
  return `train:ind:idx:${coinId}:${timeframe}`;
}

function trackKeyForSeries(coinId: string, timeframe: TrainTimeframe, cacheKey: string): void {
  const idxId = seriesIndexId(coinId, timeframe);
  let set = seriesKeyIndex.get(idxId);
  if (!set) {
    set = new Set<string>();
    seriesKeyIndex.set(idxId, set);
  }
  set.add(cacheKey);
}

function setL1Envelope(cacheKey: string, envelope: IndicatorCacheEnvelope): void {
  if (memIndicatorCache.has(cacheKey)) {
    memIndicatorCache.delete(cacheKey);
  } else if (memIndicatorCache.size >= MAX_L1_INDICATOR_ENTRIES) {
    const oldest = memIndicatorCache.keys().next().value;
    if (oldest !== undefined) {
      memIndicatorCache.delete(oldest);
    }
  }
  memIndicatorCache.set(cacheKey, envelope);
  indicatorCacheMetrics.entriesCached = memIndicatorCache.size;
}

function computeRunRawHash(candles: readonly OhlcvCandle[]): string {
  if (candles.length === 0) return sha256Hex('empty');
  const first = candles[0];
  const last = candles[candles.length - 1];
  let sample = `${candles.length}:${first.timestamp}:${last.timestamp}`;
  const step = Math.max(1, Math.floor(candles.length / 16));
  for (let i = 0; i < candles.length; i += step) {
    const c = candles[i];
    sample += `|${c.timestamp}:${c.open}:${c.high}:${c.low}:${c.close}:${c.volume}`;
  }
  return sha256Hex(sample);
}

async function persistEnvelopeToKv(
  cacheKey: string,
  coinId: string,
  timeframe: TrainTimeframe,
  envelope: IndicatorCacheEnvelope,
  env: Env,
): Promise<void> {
  if (!env.TAPCHECK_KV) return;
  indicatorCacheMetrics.kvWrites += 1;
  await env.TAPCHECK_KV.put(cacheKey, JSON.stringify(envelope), {
    expirationTtl: CACHE_TTLS.TRAIN_INDICATOR_CACHE_SEC,
  }).catch((err) => {
    console.warn(
      `KV put failed in trainIndicatorCache (${cacheKey}):`,
      err instanceof Error ? err.message : String(err),
    );
  });

  const idxSet = seriesKeyIndex.get(seriesIndexId(coinId, timeframe));
  if (idxSet && idxSet.size > 0) {
    await env.TAPCHECK_KV.put(
      seriesIndexKvKey(coinId, timeframe),
      JSON.stringify(Array.from(idxSet).slice(-16)),
      { expirationTtl: CACHE_TTLS.TRAIN_INDICATOR_CACHE_SEC },
    ).catch(() => undefined);
  }
}

/**
 * Retrieves or computes full-series strictly causal indicators for a contiguous historical run.
 * Layers L1 isolate memory -> L2 persistent TAPCHECK_KV -> deduplicated computation.
 */
export async function getOrComputeFullSeriesIndicators(params: {
  coinId: string;
  timeframe: TrainTimeframe;
  runCandles: readonly OhlcvCandle[];
  rawDataHash?: string;
  customParams?: TrainIndicatorCustomParams;
  env: Env;
  nowMs?: number;
  scheduleBackground?: (task: Promise<unknown>) => void;
  awaitPersist?: boolean;
}): Promise<IndicatorCacheGetResult> {
  const t0 = performance.now();
  const normalizedParams = normalizeParams(params.customParams);
  const paramsKey = formatIndicatorParamsKey(normalizedParams);
  const rawDataHash = params.rawDataHash ?? computeRunRawHash(params.runCandles);
  const startTimestamp = params.runCandles[0]?.timestamp ?? 0;
  const endTimestamp = params.runCandles[params.runCandles.length - 1]?.timestamp ?? 0;

  const cacheKey = buildIndicatorCacheKey({
    coinId: params.coinId,
    timeframe: params.timeframe,
    startTimestamp,
    endTimestamp,
    indicatorName: 'full_bundle',
    paramsKey,
    algoVersion: TRAIN_INDICATOR_ALGO_VERSION,
    rawDataHash,
  });

  trackKeyForSeries(params.coinId, params.timeframe, cacheKey);

  // 1. L1 isolate memory hit
  const memEntry = memIndicatorCache.get(cacheKey);
  if (
    memEntry &&
    memEntry.version === TRAIN_INDICATOR_ALGO_VERSION &&
    memEntry.rawDataHash === rawDataHash &&
    memEntry.full.candleCount === params.runCandles.length
  ) {
    // Refresh LRU order
    memIndicatorCache.delete(cacheKey);
    memIndicatorCache.set(cacheKey, memEntry);
    indicatorCacheMetrics.l1Hits += 1;
    const latencyMs = Number((performance.now() - t0).toFixed(3));
    indicatorCacheMetrics.lastLookupLatencyMs = latencyMs;
    return {
      full: memEntry.full,
      cacheKey,
      cacheHit: true,
      source: 'precomputed_cache',
      latencyMs,
    };
  }

  // 2. L2 persistent TAPCHECK_KV hit
  if (params.env.TAPCHECK_KV) {
    const kvEntry = await params.env.TAPCHECK_KV.get<IndicatorCacheEnvelope>(cacheKey, 'json').catch(
      () => null,
    );
    if (
      kvEntry &&
      kvEntry.version === TRAIN_INDICATOR_ALGO_VERSION &&
      kvEntry.rawDataHash === rawDataHash &&
      kvEntry.full &&
      kvEntry.full.candleCount === params.runCandles.length
    ) {
      setL1Envelope(cacheKey, kvEntry);
      indicatorCacheMetrics.kvHits += 1;
      const latencyMs = Number((performance.now() - t0).toFixed(3));
      indicatorCacheMetrics.lastLookupLatencyMs = latencyMs;
      return {
        full: kvEntry.full,
        cacheKey,
        cacheHit: true,
        source: 'precomputed_cache',
        latencyMs,
      };
    }
  }

  // 3. In-flight deduplication + full-series computation
  let computePromise = inFlightComputations.get(cacheKey);
  if (!computePromise) {
    computePromise = (async () => {
      const computeStart = performance.now();
      const full = computeFullSeriesIndicators(params.runCandles, normalizedParams);
      indicatorCacheMetrics.computations += 1;
      indicatorCacheMetrics.lastComputeLatencyMs = Number(
        (performance.now() - computeStart).toFixed(3),
      );

      const envelope: IndicatorCacheEnvelope = {
        version: TRAIN_INDICATOR_ALGO_VERSION,
        rawDataHash,
        paramsKey,
        full,
        computedAt: new Date(params.nowMs ?? Date.now()).toISOString(),
      };
      setL1Envelope(cacheKey, envelope);

      const persistTask = persistEnvelopeToKv(
        cacheKey,
        params.coinId,
        params.timeframe,
        envelope,
        params.env,
      );

      if (params.awaitPersist) {
        await persistTask;
      } else if (params.scheduleBackground) {
        try {
          params.scheduleBackground(persistTask);
        } catch {
          void persistTask;
        }
      } else {
        await persistTask;
      }

      return full;
    })().finally(() => {
      inFlightComputations.delete(cacheKey);
    });
    inFlightComputations.set(cacheKey, computePromise);
  }

  const full = await computePromise;
  const latencyMs = Number((performance.now() - t0).toFixed(3));
  indicatorCacheMetrics.lastLookupLatencyMs = latencyMs;

  return {
    full,
    cacheKey,
    cacheHit: false,
    source: 'computed_full_series',
    latencyMs,
  };
}

/**
 * Returns strictly causal precomputed indicators aligned 1:1 with the current
 * `visibleCandles` window `[max(0, cursor - (windowSize - 1)) .. cursor]`.
 * Zero future candle data beyond `cursorIndexInSegment` is ever exposed.
 */
export async function getCausalIndicatorsForSegmentCursor(params: {
  segment: {
    coinId?: string;
    asset: { coinId?: string; mint: string; timeframe: TrainTimeframe };
    candles: readonly OhlcvCandle[];
    runIndex?: number;
    segmentStartInRun?: number;
    rawHash?: string;
  };
  rawRuns?: readonly (readonly OhlcvCandle[])[] | null;
  cursorIndexInSegment: number;
  env: Env;
  customParams?: TrainIndicatorCustomParams;
  visibleWindowSize?: number;
  nowMs?: number;
  scheduleBackground?: (task: Promise<unknown>) => void;
  awaitPersist?: boolean;
}): Promise<CausalSegmentIndicatorsResult> {
  const visibleWindowSize = params.visibleWindowSize ?? DEFAULT_VISIBLE_WINDOW_SIZE;
  const visibleStartInSeg = Math.max(0, params.cursorIndexInSegment - (visibleWindowSize - 1));
  const coinId =
    params.segment.coinId ??
    params.segment.asset.coinId ??
    `solana:${params.segment.asset.mint.slice(0, 8).toLowerCase()}`;
  const timeframe = params.segment.asset.timeframe;

  let targetRun: readonly OhlcvCandle[] = params.segment.candles;
  let absStartIdx = visibleStartInSeg;
  let absCursorIdx = params.cursorIndexInSegment;
  let rawDataHash = params.segment.rawHash;

  if (
    params.rawRuns &&
    typeof params.segment.runIndex === 'number' &&
    typeof params.segment.segmentStartInRun === 'number'
  ) {
    const candidateRun = params.rawRuns[params.segment.runIndex];
    const candidateCursorIdx = params.segment.segmentStartInRun + params.cursorIndexInSegment;
    const candidateStartIdx = params.segment.segmentStartInRun + visibleStartInSeg;
    if (
      candidateRun &&
      candidateCursorIdx >= 0 &&
      candidateCursorIdx < candidateRun.length &&
      candidateRun[candidateCursorIdx]?.timestamp ===
        params.segment.candles[params.cursorIndexInSegment]?.timestamp
    ) {
      targetRun = candidateRun;
      absStartIdx = candidateStartIdx;
      absCursorIdx = candidateCursorIdx;
    } else {
      rawDataHash = undefined;
    }
  } else {
    rawDataHash = undefined;
  }

  const normalizedParams = normalizeParams(params.customParams);
  const res = await getOrComputeFullSeriesIndicators({
    coinId,
    timeframe,
    runCandles: targetRun,
    rawDataHash,
    customParams: normalizedParams,
    env: params.env,
    nowMs: params.nowMs,
    scheduleBackground: params.scheduleBackground,
    awaitPersist: params.awaitPersist,
  });

  const indicators = extractCausalIndicatorSlice(
    res.full,
    absStartIdx,
    absCursorIdx,
    res.source,
  );

  const customSma = res.full.customSma
    ? res.full.customSma.slice(absStartIdx, absCursorIdx + 1)
    : undefined;

  return {
    indicators,
    ...(customSma ? { customSma } : {}),
    params: normalizedParams,
    cacheKey: res.cacheKey,
    cacheHit: res.cacheHit,
    lookupLatencyMs: res.latencyMs,
  };
}

/**
 * Invalidates cached indicator bundles for a `(coinId, timeframe)` across L1 and TAPCHECK_KV.
 */
export async function invalidateIndicatorCache(
  coinId: string,
  timeframe: TrainTimeframe,
  env: Env,
): Promise<number> {
  const idxId = seriesIndexId(coinId, timeframe);
  const keys = new Set<string>(seriesKeyIndex.get(idxId) ?? []);

  if (env.TAPCHECK_KV) {
    const kvKeys = await env.TAPCHECK_KV.get<string[]>(
      seriesIndexKvKey(coinId, timeframe),
      'json',
    ).catch(() => null);
    if (Array.isArray(kvKeys)) {
      for (const k of kvKeys) {
        if (typeof k === 'string') keys.add(k);
      }
    }
  }

  const prefix = `train:ind:${TRAIN_INDICATOR_ALGO_VERSION}:${coinId.replace(/[^a-zA-Z0-9._:-]/g, '_')}:${timeframe}:`;
  for (const k of memIndicatorCache.keys()) {
    if (k.startsWith(prefix)) {
      keys.add(k);
    }
  }

  let removed = 0;
  for (const k of keys) {
    if (memIndicatorCache.delete(k)) {
      removed += 1;
    }
    if (env.TAPCHECK_KV) {
      await env.TAPCHECK_KV.delete(k).catch(() => undefined);
    }
  }

  seriesKeyIndex.delete(idxId);
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.delete(seriesIndexKvKey(coinId, timeframe)).catch(() => undefined);
  }
  indicatorCacheMetrics.entriesCached = memIndicatorCache.size;
  indicatorCacheMetrics.invalidations += removed;
  return removed;
}

/**
 * Background-warms the precomputed indicator cache for unique `(coinId, timeframe, runIndex)`
 * series in a segment pool without throwing or blocking gameplay.
 */
export async function warmIndicatorCacheForPool(
  segments: readonly {
    coinId: string;
    timeframe: TrainTimeframe;
    runIndex?: number;
    rawHash?: string;
    candles: readonly OhlcvCandle[];
  }[],
  rawRunsLookup: (coinId: string, timeframe: TrainTimeframe) => readonly (readonly OhlcvCandle[])[] | null,
  env: Env,
  opts: { maxSeries?: number; nowMs?: number } = {},
): Promise<{ warmed: number }> {
  const maxSeries = opts.maxSeries ?? 40;
  const seen = new Set<string>();
  let warmed = 0;

  for (const seg of segments) {
    if (warmed >= maxSeries) break;
    const runIdx = seg.runIndex ?? 0;
    const dedupKey = `${seg.coinId}:${seg.timeframe}:${runIdx}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const rawRuns = rawRunsLookup(seg.coinId, seg.timeframe);
    const runCandles = rawRuns?.[runIdx] ?? seg.candles;
    if (!runCandles || runCandles.length < 25) continue;

    await getOrComputeFullSeriesIndicators({
      coinId: seg.coinId,
      timeframe: seg.timeframe,
      runCandles,
      rawDataHash: rawRuns?.[runIdx] ? seg.rawHash : undefined,
      env,
      nowMs: opts.nowMs,
      awaitPersist: true,
    }).catch(() => undefined);
    warmed += 1;
  }

  return { warmed };
}

export function getIndicatorCacheMetrics(): IndicatorCacheMetrics {
  return {
    ...indicatorCacheMetrics,
    entriesCached: memIndicatorCache.size,
  };
}

export function clearTrainIndicatorCacheMemory(): void {
  memIndicatorCache.clear();
  inFlightComputations.clear();
  seriesKeyIndex.clear();
  indicatorCacheMetrics.l1Hits = 0;
  indicatorCacheMetrics.kvHits = 0;
  indicatorCacheMetrics.computations = 0;
  indicatorCacheMetrics.kvWrites = 0;
  indicatorCacheMetrics.invalidations = 0;
  indicatorCacheMetrics.entriesCached = 0;
  indicatorCacheMetrics.lastLookupLatencyMs = null;
  indicatorCacheMetrics.lastComputeLatencyMs = null;
}
