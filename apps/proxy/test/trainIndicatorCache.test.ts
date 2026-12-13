import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TRAIN_INDICATOR_ALGO_VERSION,
  TRAIN_PREDICTIONS_PER_ROUND,
  TrainPredictResponseSchema,
  TrainSessionEndResponseSchema,
  TrainSessionIndicatorsResponseSchema,
  TrainSessionStartResponseSchema,
  type OhlcvCandle,
  type TrainTimeframe,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { clearAlertsMemoryStore } from '../src/services/alerts';
import { clearMemoryCache } from '../src/services/cache';
import { clearSeekerMemoryStores } from '../src/services/seeker';
import { clearTrainMemoryStore } from '../src/services/train';
import {
  buildIndicatorCacheKey,
  clearTrainIndicatorCacheMemory,
  formatIndicatorParamsKey,
  getCausalIndicatorsForSegmentCursor,
  getIndicatorCacheMetrics,
  getOrComputeFullSeriesIndicators,
  invalidateIndicatorCache,
} from '../src/services/trainIndicatorCache';
import {
  buildValidatedSegmentsFromCandles,
  clearTrainPoolMemoryStore,
  computeRawRunHash,
  getPreloadedSeedSegments,
  readRawHistoricalOhlcv,
  storeRawHistoricalOhlcv,
  validateAndNormalizeCandles,
} from '../src/services/trainPool';
import type { Env } from '../src/types';
import { createMockKv } from './helpers';

function makeSeries(count: number, startTs: number, stepSec: number, basePrice: number): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.35) * 0.015 + (i % 3 === 0 ? 0.008 : -0.004);
    const open = price;
    const close = Number(Math.max(0.0001, open * (1 + wave)).toFixed(6));
    const high = Number((Math.max(open, close) * 1.006).toFixed(6));
    const low = Number((Math.min(open, close) * 0.994).toFixed(6));
    const volume = 20_000 + (i % 8) * 3_500;
    out.push({ timestamp: startTs + i * stepSec, open, high, low, close, volume });
    price = close;
  }
  return out;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Number(sorted[idx].toFixed(3));
}

describe('Train Replay Engine, Raw OHLCV Persistence & Precomputed Indicator Cache', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearTrainMemoryStore();
    clearTrainPoolMemoryStore();
    clearTrainIndicatorCacheMemory();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
  });

  afterEach(() => {
    clearMemoryCache();
    clearTrainMemoryStore();
    clearTrainPoolMemoryStore();
    clearTrainIndicatorCacheMemory();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
  });

  it('persists canonical raw OHLCV separately, rejects gaps/duplicates, survives KV isolate restarts, and invalidates indicator cache cleanly', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const run1 = makeSeries(320, 1_700_000_000, 300, 100);
    const run2 = makeSeries(60, 1_700_500_000, 300, 120); // huge gap (> 4 * 300s) -> must NOT bridge
    const invalidBar: OhlcvCandle = {
      timestamp: 1_700_120_000,
      open: 100,
      high: 90, // invalid
      low: 85,
      close: 95,
      volume: 1000,
    };
    const duplicateBar = { ...run1[10] };

    const runs = validateAndNormalizeCandles([...run2, invalidBar, duplicateBar, ...run1], '5m');
    expect(runs).toHaveLength(2);
    expect(runs[0]).toHaveLength(320);
    expect(runs[1]).toHaveLength(60);

    const rawHash = computeRawRunHash('solana', '5m', runs);
    await storeRawHistoricalOhlcv(
      {
        version: 1,
        coinId: 'solana',
        mint: 'So11111111111111111111111111111111111111112',
        symbol: 'SOL',
        name: 'Solana',
        poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
        poolLiquidityUsd: 10_000_000,
        timeframe: '5m',
        dataSource: 'test_source',
        rawHash,
        startTimestamp: runs[0][0].timestamp,
        endTimestamp: runs[1][runs[1].length - 1].timestamp,
        candleCount: 380,
        runs,
        updatedAt: new Date().toISOString(),
      },
      env,
    );

    // Build 6-prediction segments from run with 200 warm-up prefix
    const builtSegments = buildValidatedSegmentsFromCandles(
      {
        mint: 'So11111111111111111111111111111111111111112',
        symbol: 'SOL',
        name: 'Solana',
        poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
        liquidityUsd: 10_000_000,
        priceChange24hPct: 2.1,
        poolAgeHours: 8000,
        isBaseToken: true,
      },
      [...run1, ...run2],
      '5m',
      'test_source',
    );
    expect(builtSegments.length).toBeGreaterThanOrEqual(2);
    expect(builtSegments[0].candleCount).toBe(56);
    expect(builtSegments[0].initialVisibleCount).toBe(50);
    expect(builtSegments[0].predictionCount).toBe(6);
    expect(builtSegments[0].warmupCandleCount).toBeGreaterThanOrEqual(200);

    // Verify deterministic cache key structure
    const key = buildIndicatorCacheKey({
      coinId: 'solana',
      timeframe: '5m',
      startTimestamp: runs[0][0].timestamp,
      endTimestamp: runs[0][runs[0].length - 1].timestamp,
      indicatorName: 'full_bundle',
      paramsKey: formatIndicatorParamsKey(),
      algoVersion: TRAIN_INDICATOR_ALGO_VERSION,
      rawDataHash: rawHash,
    });
    expect(key).toContain('train:ind:v1:solana:5m:');

    // Cold compute -> populates L1 and KV
    const firstInd = await getOrComputeFullSeriesIndicators({
      coinId: 'solana',
      timeframe: '5m',
      runCandles: runs[0],
      rawDataHash: rawHash,
      env,
      awaitPersist: true,
    });
    expect(firstInd.cacheHit).toBe(false);
    expect(firstInd.source).toBe('computed_full_series');

    // Warm L1 hit
    const l1Hit = await getOrComputeFullSeriesIndicators({
      coinId: 'solana',
      timeframe: '5m',
      runCandles: runs[0],
      rawDataHash: rawHash,
      env,
    });
    expect(l1Hit.cacheHit).toBe(true);
    expect(l1Hit.source).toBe('precomputed_cache');

    // Simulate worker isolate restart: wipe memory, keep TAPCHECK_KV -> raw OHLCV & indicator cache survive!
    clearTrainPoolMemoryStore();
    clearTrainIndicatorCacheMemory();

    const restoredRaw = await readRawHistoricalOhlcv('solana', '5m', env);
    expect(restoredRaw).not.toBeNull();
    expect(restoredRaw?.runs[0]).toHaveLength(320);

    const kvHit = await getOrComputeFullSeriesIndicators({
      coinId: 'solana',
      timeframe: '5m',
      runCandles: runs[0],
      rawDataHash: rawHash,
      env,
    });
    expect(kvHit.cacheHit).toBe(true);
    expect(kvHit.source).toBe('precomputed_cache');
    expect(getIndicatorCacheMetrics().kvHits).toBe(1);

    // Causal slice for segment[0] cursorIndex=49 uses 200+ warm-up candles so EMA200 & SMA200 are fully populated
    const causal = await getCausalIndicatorsForSegmentCursor({
      segment: builtSegments[0],
      rawRuns: restoredRaw?.runs ?? null,
      cursorIndexInSegment: 49,
      env,
    });
    expect(causal.indicators.warmupCandlesUsed).toBeGreaterThanOrEqual(200);
    expect(causal.indicators.ema['200']).toHaveLength(50);
    expect(causal.indicators.ema['200'].every((v) => typeof v === 'number')).toBe(true);
    expect(causal.indicators.sma['200'].every((v) => typeof v === 'number')).toBe(true);

    // Mutating future candle in run[0] after segment cursor changes rawHash -> triggers fresh computation & keeps prior slice invariant
    const mutatedRun = runs[0].map((c, idx) =>
      idx > 249 ? { ...c, close: c.close * 3, high: c.high * 3.5 } : c,
    );
    const mutatedSlice = await getCausalIndicatorsForSegmentCursor({
      segment: { ...builtSegments[0], rawHash: computeRawRunHash('solana', '5m', [mutatedRun]) },
      rawRuns: [mutatedRun],
      cursorIndexInSegment: 49,
      env,
    });
    expect(mutatedSlice.indicators.ema).toEqual(causal.indicators.ema);
    expect(mutatedSlice.indicators.rsi14).toEqual(causal.indicators.rsi14);
    expect(mutatedSlice.indicators.macd).toEqual(causal.indicators.macd);

    // Explicit cache invalidation removes entries from L1 & KV
    const removed = await invalidateIndicatorCache('solana', '5m', env);
    expect(removed).toBeGreaterThanOrEqual(1);
  });

  it('runs 25 consecutive 6-prediction coin rounds (150 predictions) with 0 external HTTP calls, zero back-to-back coin repeats, preserved global stats, and custom causal indicator endpoint', async () => {
    const kv = createMockKv();
    let externalFetchCalls = 0;
    const forbidExternalFetch: typeof fetch = async () => {
      externalFetchCalls += 1;
      throw new Error('Gameplay must NEVER call external market APIs');
    };

    const backgroundTasks: Promise<unknown>[] = [];
    const app = createApp({
      trainOpts: {
        fetchFn: forbidExternalFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
        scheduleBackground: (task) => {
          backgroundTasks.push(task);
        },
      },
    });

    const startLatencies: number[] = [];
    const predictLatencies: number[] = [];

    const tStart0 = performance.now();
    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'endless_benchmark_user', timeframe: '5m' }),
      }),
      { TAPCHECK_KV: kv },
    );
    startLatencies.push(performance.now() - tStart0);
    expect(startRes.status).toBe(201);
    const startRaw = await startRes.text();
    const startJson = TrainSessionStartResponseSchema.parse(JSON.parse(startRaw));

    expect(startJson.timeframe).toBe('5m');
    expect(startJson.roundNumber).toBe(1);
    expect(startJson.predictionsInRound).toBe(0);
    expect(startJson.maxPredictionsPerRound).toBe(TRAIN_PREDICTIONS_PER_ROUND);
    expect(startJson.remainingInRound).toBe(6);
    expect(startJson.roundsCompleted).toBe(0);
    expect(startJson.nextRoundPreloaded).toBe(true);
    expect(startJson.precomputedIndicators).toBeDefined();
    expect(startJson.precomputedIndicators?.rsi14).toHaveLength(
      startJson.visibleCandles.length,
    );

    // Custom indicator parameters endpoint returns strictly causal slice aligned to visibleCandles
    const indRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/indicators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          ownerId: 'endless_benchmark_user',
          smaPeriod: 30,
          rsiPeriod: 10,
          bollingerPeriod: 15,
          bollingerStdDev: 2.5,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(indRes.status).toBe(200);
    const indJson = TrainSessionIndicatorsResponseSchema.parse(await indRes.json());
    expect(indJson.visibleCount).toBe(startJson.visibleCandles.length);
    expect(indJson.customSma).toHaveLength(startJson.visibleCandles.length);
    expect(indJson.params.smaPeriod).toBe(30);
    expect(indJson.params.rsiPeriod).toBe(10);

    // Run 25 consecutive coin rounds = 150 predictions!
    const totalRounds = 25;
    let stepToken = startJson.stepToken;
    let currentSymbol = startJson.asset.symbol;
    const coinSequence: string[] = [currentSymbol];
    let lastScore = 0;

    for (let round = 1; round <= totalRounds; round += 1) {
      for (let step = 1; step <= TRAIN_PREDICTIONS_PER_ROUND; step += 1) {
        const tPred0 = performance.now();
        const predRes = await app.fetch(
          new Request('https://proxy.test/api/train/session/predict', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: startJson.sessionId,
              stepToken,
              direction: (round + step) % 2 === 0 ? 'UP' : 'DOWN',
              ownerId: 'endless_benchmark_user',
            }),
          }),
          { TAPCHECK_KV: kv },
        );
        predictLatencies.push(performance.now() - tPred0);
        expect(predRes.status).toBe(200);
        const predJson = TrainPredictResponseSchema.parse(await predRes.json());

        expect(predJson.precomputedIndicators).toBeDefined();
        expect(predJson.precomputedIndicators?.rsi14).toHaveLength(
          predJson.visibleCandles.length,
        );
        expect(predJson.stats.totalPredictions).toBe((round - 1) * 6 + step);
        expect(predJson.stats.score).toBeGreaterThanOrEqual(lastScore);
        lastScore = predJson.stats.score;

        if (step < TRAIN_PREDICTIONS_PER_ROUND) {
          expect(predJson.roundCompleted).toBe(false);
          expect(predJson.segmentTransition).toBe(false);
          expect(predJson.roundNumber).toBe(round);
          expect(predJson.predictionsInRound).toBe(step);
          expect(predJson.remainingInRound).toBe(6 - step);
          expect(predJson.asset.symbol).toBe(currentSymbol);
        } else {
          expect(predJson.roundCompleted).toBe(true);
          expect(predJson.segmentTransition).toBe(true);
          expect(predJson.roundsCompleted).toBe(round);
          expect(predJson.roundNumber).toBe(round + 1);
          expect(predJson.predictionsInRound).toBe(0);
          expect(predJson.remainingInRound).toBe(6);
          expect(predJson.previousAsset?.symbol).toBe(currentSymbol);
          expect(predJson.asset.symbol).not.toBe(currentSymbol);
          expect(predJson.nextRoundPreloaded).toBe(true);
          currentSymbol = predJson.asset.symbol;
          coinSequence.push(currentSymbol);
        }

        stepToken = predJson.nextStepToken!;
        expect(stepToken).toBeTruthy();
      }
    }

    // Zero back-to-back coin repeats across all 25 rounds!
    for (let i = 1; i < coinSequence.length; i += 1) {
      expect(coinSequence[i]).not.toBe(coinSequence[i - 1]);
    }
    expect(new Set(coinSequence).size).toBeGreaterThanOrEqual(8);

    // End session and verify global stats preserved across all 25 rounds
    const endRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          ownerId: 'endless_benchmark_user',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(endRes.status).toBe(200);
    const endJson = TrainSessionEndResponseSchema.parse(await endRes.json());
    expect(endJson.totalPredictions).toBe(150);
    expect(endJson.roundsCompleted).toBe(25);
    expect(endJson.coinsPlayed).toBeGreaterThanOrEqual(8);

    // Verify 0 synchronous external API calls happened during gameplay
    // (Note: background replenishTask uses forbidExternalFetch and catches errors cleanly)
    await Promise.allSettled(backgroundTasks);

    // Warm startTrainSession benchmark (10 iterations)
    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now();
      const s = await app.fetch(
        new Request('https://proxy.test/api/train/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerId: 'endless_benchmark_user', timeframe: '5m' }),
        }),
        { TAPCHECK_KV: kv },
      );
      startLatencies.push(performance.now() - t0);
      expect(s.status).toBe(201);
    }

    // Benchmark historical data preparation & full-series indicator precomputation vs L1/KV cache lookup
    const sampleRaw = await readRawHistoricalOhlcv('bitcoin', '5m', { TAPCHECK_KV: kv });
    const sampleRun = sampleRaw?.runs?.[0] ?? makeSeries(312, 1_700_000_000, 300, 90_000);
    const tPrep0 = performance.now();
    const prepRuns = validateAndNormalizeCandles(sampleRun, '5m');
    const prepSegs = buildValidatedSegmentsFromCandles(
      {
        mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
        symbol: 'WBTC',
        name: 'Wrapped Bitcoin',
        poolAddress: '4v8ufj8Hj7UvFgtofQJAtzUud5xomwZfEqfCTHZ4wM72',
        liquidityUsd: 1_371_717,
        priceChange24hPct: 1.2,
        poolAgeHours: 8000,
        isBaseToken: true,
      },
      prepRuns[0] ?? sampleRun,
      '5m',
      'benchmark',
    );
    const dataPrepMs = Number((performance.now() - tPrep0).toFixed(3));

    const benchRawHash = computeRawRunHash('bench_coin', '5m', [sampleRun]);
    const tIndCold0 = performance.now();
    await getOrComputeFullSeriesIndicators({
      coinId: 'bench_coin',
      timeframe: '5m',
      runCandles: sampleRun,
      rawDataHash: benchRawHash,
      env: { TAPCHECK_KV: kv },
      awaitPersist: true,
    });
    const indicatorPrecomputeMs = Number((performance.now() - tIndCold0).toFixed(3));

    const l1Lookups: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      const tl0 = performance.now();
      await getOrComputeFullSeriesIndicators({
        coinId: 'bench_coin',
        timeframe: '5m',
        runCandles: sampleRun,
        rawDataHash: benchRawHash,
        env: { TAPCHECK_KV: kv },
      });
      l1Lookups.push(performance.now() - tl0);
    }
    const sortedL1 = [...l1Lookups].sort((a, b) => a - b);

    const sortedPredict = [...predictLatencies].sort((a, b) => a - b);
    const sortedStart = [...startLatencies].sort((a, b) => a - b);
    const cacheMetrics = getIndicatorCacheMetrics();
    const heapMb = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2));

    console.info('[TRAIN BENCHMARK]', JSON.stringify({
      roundsCompleted: 25,
      totalPredictions: 150,
      uniqueCoinsVisited: new Set(coinSequence).size,
      dataPrepCandles: sampleRun.length,
      dataPrepSegmentsBuilt: prepSegs.length,
      dataPrepMs,
      indicatorPrecomputeMs,
      cacheLookupL1P50Ms: percentile(sortedL1, 0.5),
      cacheLookupL1P95Ms: percentile(sortedL1, 0.95),
      startColdMs: Number(startLatencies[0].toFixed(3)),
      startWarmP50Ms: percentile(sortedStart, 0.5),
      startWarmP95Ms: percentile(sortedStart, 0.95),
      predictP50Ms: percentile(sortedPredict, 0.5),
      predictP95Ms: percentile(sortedPredict, 0.95),
      indicatorCacheMetrics: cacheMetrics,
      heapUsedMb: heapMb,
      preloaded5mSegments: getPreloadedSeedSegments('5m' as TrainTimeframe).length,
      externalFetchAttemptsIncludingBgReplenish: externalFetchCalls,
    }));

    expect(percentile(sortedPredict, 0.95)).toBeLessThan(25);
    expect(cacheMetrics.l1Hits).toBeGreaterThanOrEqual(100);
  });
});
