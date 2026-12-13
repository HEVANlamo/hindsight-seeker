import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_MINTS, type OhlcvCandle, type TrainTimeframe } from '@tapcheck/shared';
import preloadedPoolJson from '../src/data/trainPreloadedPool.json';
import {
  buildValidatedSegmentsFromCandles,
  clearTrainPoolMemoryStore,
  computeSegmentContentHash,
  computeSegmentOverlapRatio,
  deduplicateSegments,
  evaluateSegmentQualityAndPattern,
  getPreloadedSeedSegments,
  getTrainCoinGeckoMetrics,
  getTrainPoolStatus,
  loadPreloadedTrainPool,
  readGlobalSegmentUsage,
  recordGlobalSegmentUsage,
  replenishTrainPool,
  selectTrainSegment,
  validateAndNormalizeCandles,
  warmAllTrainPools,
  type PreloadedTrainSegment,
  type TrainPoolSnapshot,
} from '../src/services/trainPool';
import type { DailyPoolCandidate } from '../src/services/hindsight';
import type { Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const POOL_SOL = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';
const POOL_JUP = 'C1MgLjobfozkKvn5fN8n3jX5zR9oB8uM9r8L5f4i3h2g';

function makeCandidate(overrides: Partial<DailyPoolCandidate> = {}): DailyPoolCandidate {
  return {
    mint: SAMPLE_MINTS.SOL,
    symbol: 'SOL',
    name: 'Solana',
    poolAddress: POOL_SOL,
    liquidityUsd: 5_000_000,
    priceChange24hPct: 4.5,
    poolAgeHours: 8760,
    isBaseToken: true,
    ...overrides,
  };
}

function makePatternCandles(
  count: number,
  startTs: number,
  stepSec: number,
  basePrice: number,
  pattern: 'bullish' | 'bearish' | 'mixed',
): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let prevClose = basePrice;

  for (let i = 0; i < count; i += 1) {
    const open = prevClose;
    let pct = 0;
    if (pattern === 'bullish') {
      // Uptrend with natural pullbacks so it's realistic, not zero-variance monotonic
      pct = i % 5 === 3 ? -0.008 : 0.014 + (i % 4) * 0.004;
    } else if (pattern === 'bearish') {
      // Downtrend with temporary bounces
      pct = i % 5 === 3 ? 0.009 : -(0.013 + (i % 4) * 0.004);
    } else {
      // Alternating sideways / mean-reverting chop with realistic wicks
      const sign = i % 2 === 0 ? 1 : -1;
      pct = sign * (0.011 + (i % 3) * 0.005);
    }

    const close = Number(Math.max(0.0001, open * (1 + pct)).toFixed(6));
    const high = Number((Math.max(open, close) * 1.007).toFixed(6));
    const low = Number((Math.min(open, close) * 0.993).toFixed(6));
    const volume = 30_000 + (i % 9) * 5_250;

    out.push({
      timestamp: startTs + i * stepSec,
      open,
      high,
      low,
      close,
      volume,
    });
    prevClose = close;
  }

  return out;
}

function toRawOhlcvList(candles: readonly OhlcvCandle[]): number[][] {
  return candles.map((c) => [c.timestamp, c.open, c.high, c.low, c.close, c.volume]);
}

function createMockUpstreamFetch(
  poolCandles: Record<string, OhlcvCandle[]>,
): { fetchFn: typeof fetch; getCallCount: () => number; getOhlcvCallCount: () => number } {
  let calls = 0;
  let ohlcvCalls = 0;

  const fetchFn: typeof fetch = async (input) => {
    calls += 1;
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/tokens/multi/')) {
      return jsonResponse({
        data: [
          {
            id: `solana_${SAMPLE_MINTS.SOL}`,
            type: 'token',
            attributes: {
              address: SAMPLE_MINTS.SOL,
              symbol: 'SOL',
              name: 'Solana',
              price_usd: '185.0',
            },
            relationships: {
              top_pools: { data: [{ id: `solana_${POOL_SOL}`, type: 'pool' }] },
            },
          },
          {
            id: `solana_${SAMPLE_MINTS.JUP}`,
            type: 'token',
            attributes: {
              address: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              name: 'Jupiter',
              price_usd: '1.12',
            },
            relationships: {
              top_pools: { data: [{ id: `solana_${POOL_JUP}`, type: 'pool' }] },
            },
          },
        ],
        included: [
          {
            id: `solana_${POOL_SOL}`,
            type: 'pool',
            attributes: {
              address: POOL_SOL,
              reserve_in_usd: '15000000',
              price_change_percentage: { h24: '5.1' },
              pool_created_at: '2023-01-01T00:00:00Z',
            },
            relationships: {
              base_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
            },
          },
          {
            id: `solana_${POOL_JUP}`,
            type: 'pool',
            attributes: {
              address: POOL_JUP,
              reserve_in_usd: '4200000',
              price_change_percentage: { h24: '-3.2' },
              pool_created_at: '2024-02-01T00:00:00Z',
            },
            relationships: {
              base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
              quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
            },
          },
        ],
      });
    }

    if (url.includes('/trending_pools')) {
      return jsonResponse({ data: [], included: [] });
    }

    if (url.includes('/ohlcv/')) {
      ohlcvCalls += 1;
      for (const [poolAddr, candles] of Object.entries(poolCandles)) {
        if (url.includes(`/pools/${poolAddr}/ohlcv/`)) {
          return jsonResponse({
            data: {
              attributes: {
                ohlcv_list: toRawOhlcvList(candles),
              },
            },
          });
        }
      }
      return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
    }

    return jsonResponse({ error: 'unexpected url' }, 404);
  };

  return {
    fetchFn,
    getCallCount: () => calls,
    getOhlcvCallCount: () => ohlcvCalls,
  };
}

describe('trainPool service & preloaded historical snapshot', () => {
  beforeEach(() => {
    clearTrainPoolMemoryStore();
  });

  afterEach(() => {
    clearTrainPoolMemoryStore();
  });

  describe('1. Real preloaded JSON snapshot integrity', () => {
    it('contains non-empty verified 5m, 15m, 1h and 1d pools with all 3 pattern categories represented', () => {
      expect(preloadedPoolJson.dataSource).toBe('geckoterminal_historical_snapshot');
      expect(typeof preloadedPoolJson.generatedAt).toBe('string');
      expect(Number.isFinite(Date.parse(preloadedPoolJson.generatedAt))).toBe(true);

      for (const timeframe of ['5m', '15m', '1h', '1d'] as const satisfies readonly TrainTimeframe[]) {
        const expectedStepSec =
          timeframe === '5m'
            ? 300
            : timeframe === '15m'
              ? 900
              : timeframe === '1h'
                ? 3600
                : 86400;
        const maxAllowedGap = expectedStepSec * 4;
        const segments = getPreloadedSeedSegments(timeframe);

        expect(segments.length).toBeGreaterThanOrEqual(5);

        const patternCounts = { bullish: 0, bearish: 0, mixed: 0 };
        const seenHashes = new Set<string>();

        for (const seg of segments) {
          patternCounts[seg.patternCategory] += 1;
          expect(seg.dataQualityStatus).toBe('verified');
          expect(seg.dataSource).toBe('geckoterminal_historical_snapshot');
          expect(seg.timeframe).toBe(timeframe);
          expect(seg.candleCount).toBe(seg.candles.length);
          expect(seg.candles.length).toBeGreaterThanOrEqual(25);
          expect(seg.initialVisibleCount).toBeGreaterThanOrEqual(20);
          expect(seg.candles.length - seg.initialVisibleCount).toBeGreaterThanOrEqual(5);
          expect(seg.candles.length - seg.initialVisibleCount).toBeLessThanOrEqual(6);
          expect(seg.startTimestamp).toBe(seg.candles[0].timestamp);
          expect(seg.endTimestamp).toBe(seg.candles[seg.candles.length - 1].timestamp);
          expect(seg.patternSubtypes.length).toBeGreaterThan(0);

          // Exact SHA-256 contentHash verification & zero duplicate hashes
          const recomputedHash = computeSegmentContentHash(seg.mint, timeframe, seg.candles);
          expect(seg.contentHash).toBe(recomputedHash);
          expect(seenHashes.has(seg.contentHash)).toBe(false);
          seenHashes.add(seg.contentHash);

          // Strict OHLC invariants, ascending timestamps, and zero gaps > 4x step
          for (let i = 0; i < seg.candles.length; i += 1) {
            const c = seg.candles[i];
            expect(c.timestamp).toBeGreaterThan(0);
            expect(c.open).toBeGreaterThan(0);
            expect(c.high).toBeGreaterThan(0);
            expect(c.low).toBeGreaterThan(0);
            expect(c.close).toBeGreaterThan(0);
            expect(c.volume).toBeGreaterThanOrEqual(0);
            expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
            expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
            expect(c.high / c.low).toBeLessThanOrEqual(4.0);
            if (i > 0) {
              const dt = c.timestamp - seg.candles[i - 1].timestamp;
              expect(dt).toBeGreaterThan(0);
              expect(dt).toBeLessThanOrEqual(maxAllowedGap);
            }
          }

          const qualityCheck = evaluateSegmentQualityAndPattern(seg.candles, seg.initialVisibleCount);
          expect(qualityCheck.valid).toBe(true);
          expect(qualityCheck.qualityScore).toBeGreaterThan(0);
        }

        expect(patternCounts.bullish).toBeGreaterThan(0);
        expect(patternCounts.bearish).toBeGreaterThan(0);
        expect(patternCounts.mixed).toBeGreaterThan(0);
      }
    });
  });

  describe('2. Candle validation, quality scoring, pattern classification & deduplication', () => {
    it('rejects invalid OHLC candles and splits chronological gaps > 4x step without bridging', () => {
      const baseTs = 1_700_000_000;
      const run1 = makePatternCandles(30, baseTs, 3600, 100, 'bullish');
      // 10-hour gap (> 4x 3600s) before run2
      const run2 = makePatternCandles(30, baseTs + 40 * 3600, 3600, 120, 'bearish');

      const invalidOhlc: OhlcvCandle = {
        timestamp: baseTs + 32 * 3600,
        open: 100,
        high: 95, // invalid: high < open
        low: 90,
        close: 98,
        volume: 1000,
      };
      const extremeWick: OhlcvCandle = {
        timestamp: baseTs + 33 * 3600,
        open: 100,
        high: 500, // invalid: high/low > 4.0
        low: 90,
        close: 100,
        volume: 1000,
      };
      const duplicateTs: OhlcvCandle = { ...run1[5], close: run1[5].close };

      const runs = validateAndNormalizeCandles(
        [...run2, invalidOhlc, extremeWick, duplicateTs, ...run1],
        '1h',
      );
      expect(runs).toHaveLength(2);
      expect(runs[0]).toHaveLength(30);
      expect(runs[1]).toHaveLength(30);
      expect(runs[0][0].timestamp).toBe(baseTs);
      expect(runs[1][0].timestamp).toBe(baseTs + 40 * 3600);
    });

    it('rejects flatline segments, dead future windows, and zero-variance monotonic candles', () => {
      const baseTs = 1_700_000_000;
      const flatline: OhlcvCandle[] = Array.from({ length: 70 }, (_, i) => ({
        timestamp: baseTs + i * 3600,
        open: 10,
        high: 10,
        low: 10,
        close: 10,
        volume: 1000,
      }));
      expect(evaluateSegmentQualityAndPattern(flatline, 50).valid).toBe(false);

      const deadFutureBase = makePatternCandles(50, baseTs, 3600, 100, 'mixed');
      const deadFutureTail: OhlcvCandle[] = Array.from({ length: 20 }, (_, i) => ({
        timestamp: baseTs + (50 + i) * 3600,
        open: deadFutureBase[49].close,
        high: deadFutureBase[49].close * 1.001,
        low: deadFutureBase[49].close * 0.999,
        close: deadFutureBase[49].close,
        volume: 1000,
      }));
      const deadFutureRes = evaluateSegmentQualityAndPattern(
        [...deadFutureBase, ...deadFutureTail],
        50,
      );
      expect(deadFutureRes.valid).toBe(false);
      expect(deadFutureRes.rejectionReason).toBe('DEAD_FUTURE_WINDOW');

      // Zero-variance strictly identical +1% every single bar
      const monotonic: OhlcvCandle[] = [];
      let p = 100;
      for (let i = 0; i < 70; i += 1) {
        const next = p * 1.01;
        monotonic.push({
          timestamp: baseTs + i * 3600,
          open: p,
          high: next * 1.001,
          low: p * 0.999,
          close: next,
          volume: 5000,
        });
        p = next;
      }
      const monoRes = evaluateSegmentQualityAndPattern(monotonic, 50);
      expect(monoRes.valid).toBe(false);
      expect(monoRes.rejectionReason).toBe('MONOTONIC_ZERO_VARIANCE');
    });

    it('classifies bullish, bearish, and mixed market patterns accurately', () => {
      const baseTs = 1_700_000_000;
      const bull = evaluateSegmentQualityAndPattern(
        makePatternCandles(80, baseTs, 3600, 100, 'bullish'),
        50,
      );
      const bear = evaluateSegmentQualityAndPattern(
        makePatternCandles(80, baseTs, 3600, 100, 'bearish'),
        50,
      );
      const mixed = evaluateSegmentQualityAndPattern(
        makePatternCandles(80, baseTs, 3600, 100, 'mixed'),
        50,
      );

      expect(bull.valid).toBe(true);
      expect(bull.patternCategory).toBe('bullish');
      expect(bear.valid).toBe(true);
      expect(bear.patternCategory).toBe('bearish');
      expect(mixed.valid).toBe(true);
      expect(mixed.patternCategory).toBe('mixed');
    });

    it('deduplicates identical contentHash and >75% overlapping segments keeping higher quality', () => {
      const baseTs = 1_700_000_000;
      const cand = makeCandidate();
      const candlesA = makePatternCandles(80, baseTs, 3600, 100, 'bullish');
      const segA = buildValidatedSegmentsFromCandles(cand, candlesA, '1h', 'test')[0];
      expect(segA).toBeDefined();

      // Exact duplicate contentHash with lower quality
      const dupHashSeg: PreloadedTrainSegment = {
        ...segA,
        segmentId: `${segA.segmentId}-dup`,
        qualityScore: segA.qualityScore - 10,
      };

      // 85% overlapping segment on same pool with lower quality
      const candlesOverlap = makePatternCandles(80, baseTs + 10 * 3600, 3600, 102, 'bullish');
      const segOverlap = buildValidatedSegmentsFromCandles(cand, candlesOverlap, '1h', 'test')[0];
      const lowerOverlap: PreloadedTrainSegment = {
        ...segOverlap,
        qualityScore: segA.qualityScore - 5,
      };

      expect(computeSegmentOverlapRatio(segA, lowerOverlap)).toBeGreaterThan(0.75);

      const deduped = deduplicateSegments([dupHashSeg, lowerOverlap, segA]);
      expect(deduped).toHaveLength(1);
      expect(deduped[0].segmentId).toBe(segA.segmentId);
    });
  });

  describe('3. Segment assignment, anti-repeat, overlap deprioritization & global usage rotation', () => {
    const baseTs = 1_700_000_000;
    const makeSegment = (
      id: string,
      mint: string,
      symbol: string,
      poolAddress: string,
      startTs: number,
      endTs: number,
      patternCategory: 'bullish' | 'bearish' | 'mixed',
      qualityScore: number,
    ): PreloadedTrainSegment => {
      const candles = makePatternCandles(80, startTs, 3600, 100, patternCategory);
      return {
        segmentId: id,
        coinId: symbol.toLowerCase(),
        mint,
        symbol,
        name: symbol,
        poolAddress,
        poolLiquidityUsd: 1_000_000,
        timeframe: '1h',
        startTimestamp: candles[0].timestamp,
        endTimestamp: candles[candles.length - 1].timestamp,
        candleCount: candles.length,
        dataSource: 'test',
        dataQualityStatus: 'verified',
        qualityScore,
        patternCategory,
        patternSubtypes: ['test'],
        usageCount: 0,
        lastAssignedAt: null,
        contentHash: computeSegmentContentHash(mint, '1h', candles),
        initialVisibleCount: 50,
        asset: {
          mint,
          symbol,
          name: symbol,
          poolAddress,
          poolLiquidityUsd: 1_000_000,
          timeframe: '1h',
        },
        candles,
      };
    };

    it('respects per-user history, deprioritizes >35% overlapping windows, and rotates global usage', async () => {
      const segSol1 = makeSegment(
        'sol-1',
        SAMPLE_MINTS.SOL,
        'SOL',
        POOL_SOL,
        baseTs,
        baseTs + 79 * 3600,
        'bullish',
        95,
      );
      // Overlaps ~60% with segSol1
      const segSolOverlap = makeSegment(
        'sol-overlap',
        SAMPLE_MINTS.SOL,
        'SOL',
        POOL_SOL,
        baseTs + 30 * 3600,
        baseTs + 109 * 3600,
        'bearish',
        94,
      );
      const segJup = makeSegment(
        'jup-1',
        SAMPLE_MINTS.JUP,
        'JUP',
        POOL_JUP,
        baseTs + 200 * 3600,
        baseTs + 279 * 3600,
        'mixed',
        88,
      );

      const pool: TrainPoolSnapshot = {
        version: 2,
        timeframe: '1h',
        segments: [segSol1, segSolOverlap, segJup],
        updatedAt: new Date().toISOString(),
        source: 'kv_cache',
      };

      const env: Env = { TAPCHECK_KV: createMockKv() };

      // If user recently played segSol1, selection should pick segJup over overlapping segSolOverlap
      const res1 = selectTrainSegment(pool, {}, {
        recentAssignments: [
          {
            segmentId: segSol1.segmentId,
            contentHash: segSol1.contentHash,
            mint: segSol1.mint,
            poolAddress: segSol1.poolAddress,
            startTimestamp: segSol1.startTimestamp,
            endTimestamp: segSol1.endTimestamp,
            assignedAt: '2026-01-01T00:00:00Z',
          },
        ],
      });
      expect(res1.segment?.segmentId).toBe('jup-1');
      expect(res1.poolExhausted).toBe(false);

      // Record global usage in KV and verify global rotation prefers unused segments
      await recordGlobalSegmentUsage('1h', 'sol-1', '2026-01-01T01:00:00Z', env);
      await recordGlobalSegmentUsage('1h', 'sol-1', '2026-01-01T02:00:00Z', env);
      await recordGlobalSegmentUsage('1h', 'sol-overlap', '2026-01-01T01:30:00Z', env);
      const usageMap = await readGlobalSegmentUsage('1h', env);
      expect(usageMap['sol-1'].usageCount).toBe(2);

      const res2 = selectTrainSegment(pool, usageMap, {});
      expect(res2.segment?.segmentId).toBe('jup-1');

      // Asset filtering by case-insensitive symbol and mint address
      const bySym = selectTrainSegment(pool, usageMap, { asset: 'sol' });
      expect(bySym.matchedAssetCount).toBe(2);
      expect(bySym.segment?.mint).toBe(SAMPLE_MINTS.SOL);
      expect(bySym.segment?.segmentId).toBe('sol-overlap'); // usageCount 1 < usageCount 2

      const byMint = selectTrainSegment(pool, {}, { asset: SAMPLE_MINTS.JUP });
      expect(byMint.matchedAssetCount).toBe(1);
      expect(byMint.segment?.segmentId).toBe('jup-1');

      // Exhaustion reporting & repeat fallback
      const exhausted = selectTrainSegment(pool, {}, {
        asset: 'jup',
        excludeSegmentIds: ['jup-1'],
      });
      expect(exhausted.segment).toBeNull();
      expect(exhausted.poolExhausted).toBe(true);
      expect(exhausted.needsBackgroundRefresh).toBe(true);

      const repeatOk = selectTrainSegment(pool, {}, {
        asset: 'jup',
        excludeSegmentIds: ['jup-1'],
        allowRepeatFallback: true,
      });
      expect(repeatOk.segment?.segmentId).toBe('jup-1');
      expect(repeatOk.poolExhausted).toBe(true);
    });
  });

  describe('4. Performance, range caching, CoinGecko 429 backoff & outage resilience', () => {
    it('hydrates cold KV from preloaded seed instantly with 0 CoinGecko HTTP calls', async () => {
      const env: Env = { TAPCHECK_KV: createMockKv() };
      let fetchCalls = 0;
      const failIfCalledFetch: typeof fetch = async () => {
        fetchCalls += 1;
        throw new Error('Should not call upstream when preloaded seed is available');
      };

      const t0 = performance.now();
      const pool = await loadPreloadedTrainPool('1h', env, { fetchFn: failIfCalledFetch });
      const elapsedMs = performance.now() - t0;

      expect(fetchCalls).toBe(0);
      expect(pool.source).toBe('preloaded_snapshot');
      expect(pool.segments.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(100);

      const selection = selectTrainSegment(pool, {});
      expect(selection.segment).not.toBeNull();
      expect(selection.needsBackgroundRefresh).toBe(true);
    });

    it('serves populated KV/memory cache in <20ms with zero HTTP calls and increments cacheHits', async () => {
      const env: Env = { TAPCHECK_KV: createMockKv() };
      const baseTs = 1_700_000_000;
      const mock = createMockUpstreamFetch({
        [POOL_SOL]: makePatternCandles(80, baseTs, 3600, 100, 'bullish'),
        [POOL_JUP]: makePatternCandles(80, baseTs, 3600, 1.2, 'bearish'),
      });

      const refreshed = await loadPreloadedTrainPool('1h', env, {
        fetchFn: mock.fetchFn,
        sleepFn: async () => {},
        forceRefresh: true,
      });
      expect(refreshed.source).toBe('live_refresh');
      expect(refreshed.segments.length).toBeGreaterThanOrEqual(2);
      const callsAfterWarm = mock.getCallCount();
      expect(callsAfterWarm).toBeGreaterThan(0);

      const t0 = performance.now();
      const cached = await loadPreloadedTrainPool('1h', env, { fetchFn: mock.fetchFn });
      const elapsedMs = performance.now() - t0;

      expect(cached.source).toBe('kv_cache');
      expect(mock.getCallCount()).toBe(callsAfterWarm);
      expect(elapsedMs).toBeLessThan(20);
      expect(getTrainCoinGeckoMetrics().cacheHits).toBeGreaterThanOrEqual(1);
    });

    it('reuses per-pool OHLCV range cache across forceRefresh to avoid duplicate fetches', async () => {
      const env: Env = { TAPCHECK_KV: createMockKv() };
      const baseTs = 1_700_000_000;
      const mock = createMockUpstreamFetch({
        [POOL_SOL]: makePatternCandles(80, baseTs, 3600, 100, 'bullish'),
        [POOL_JUP]: makePatternCandles(80, baseTs, 3600, 1.2, 'mixed'),
      });

      await loadPreloadedTrainPool('1h', env, {
        fetchFn: mock.fetchFn,
        sleepFn: async () => {},
        forceRefresh: true,
      });
      const ohlcvCallsFirst = mock.getOhlcvCallCount();
      expect(ohlcvCallsFirst).toBe(2);

      // Force pool refresh again: per-pool OHLCV range cache should satisfy OHLCV without HTTP
      await loadPreloadedTrainPool('1h', env, {
        fetchFn: mock.fetchFn,
        sleepFn: async () => {},
        forceRefresh: true,
      });
      expect(mock.getOhlcvCallCount()).toBe(ohlcvCallsFirst);
      expect(getTrainCoinGeckoMetrics().rangeCacheHits).toBeGreaterThanOrEqual(2);
    });

    it('handles HTTP 429 with backoff, records rateLimit429Count, and survives 500/503 outages', async () => {
      const env: Env = { TAPCHECK_KV: createMockKv() };
      const baseTs = 1_700_000_000;
      const normalMock = createMockUpstreamFetch({
        [POOL_SOL]: makePatternCandles(80, baseTs, 3600, 100, 'bullish'),
        [POOL_JUP]: makePatternCandles(80, baseTs, 3600, 1.2, 'bearish'),
      });

      let ohlcvAttempts = 0;
      const sleepDelays: number[] = [];
      const flaky429Fetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/ohlcv/')) {
          ohlcvAttempts += 1;
          if (ohlcvAttempts <= 2) {
            return new Response(JSON.stringify({ error: 'rate limited' }), {
              status: 429,
              headers: { 'Retry-After': '1', 'Content-Type': 'application/json' },
            });
          }
        }
        return normalMock.fetchFn(input, init);
      };

      const pool = await loadPreloadedTrainPool('1h', env, {
        fetchFn: flaky429Fetch,
        sleepFn: async (ms) => {
          sleepDelays.push(ms);
        },
        randomFn: () => 0.5,
        forceRefresh: true,
      });

      expect(pool.source).toBe('live_refresh');
      expect(sleepDelays.length).toBeGreaterThanOrEqual(2);
      expect(getTrainCoinGeckoMetrics().rateLimit429Count).toBeGreaterThanOrEqual(2);

      // Now simulate total 503 CoinGecko outage; should serve stale KV cache gracefully
      const outageFetch: typeof fetch = async () =>
        new Response(JSON.stringify({ error: 'service unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });

      const staleOrPreloaded = await loadPreloadedTrainPool('1h', env, {
        fetchFn: outageFetch,
        sleepFn: async () => {},
        forceRefresh: true,
      });
      expect(['stale_cache', 'preloaded_snapshot']).toContain(staleOrPreloaded.source);
      expect(staleOrPreloaded.segments.length).toBeGreaterThan(0);

      // Even with skipPreloadedSeed when stale KV exists, stale_cache is served
      const staleOnly = await loadPreloadedTrainPool('1h', env, {
        fetchFn: outageFetch,
        sleepFn: async () => {},
        forceRefresh: true,
        skipPreloadedSeed: true,
      });
      expect(staleOnly.source).toBe('stale_cache');
    });

    it('replenishes pools without duplicates, warms safely without throwing, and hides candles in status', async () => {
      const env: Env = { TAPCHECK_KV: createMockKv() };
      const baseTs = 1_700_000_000;
      const mock = createMockUpstreamFetch({
        [POOL_SOL]: makePatternCandles(80, baseTs, 3600, 100, 'bullish'),
        [POOL_JUP]: makePatternCandles(80, baseTs, 3600, 1.2, 'mixed'),
      });

      const rep1 = await replenishTrainPool('1h', env, {
        fetchFn: mock.fetchFn,
        sleepFn: async () => {},
      });
      expect(rep1.addedCount).toBeGreaterThanOrEqual(2);
      expect(rep1.totalSegments).toBeGreaterThanOrEqual(rep1.addedCount);

      // Second replenish with identical data should add 0 duplicates
      const rep2 = await replenishTrainPool('1h', env, {
        fetchFn: mock.fetchFn,
        sleepFn: async () => {},
      });
      expect(rep2.addedCount).toBe(0);

      // warmAllTrainPools never throws even on total upstream outage
      const outageResult = await warmAllTrainPools(env, {
        fetchFn: async () => new Response('down', { status: 503 }),
        sleepFn: async () => {},
      });
      expect(outageResult['5m'].totalSegments).toBeGreaterThan(0);
      expect(outageResult['15m'].totalSegments).toBeGreaterThan(0);
      expect(outageResult['1h'].totalSegments).toBeGreaterThan(0);
      expect(outageResult['1d'].totalSegments).toBeGreaterThan(0);

      // getTrainPoolStatus returns metadata only (no candles field)
      const status = await getTrainPoolStatus('1h', env);
      expect(status.totalSegments).toBeGreaterThan(0);
      expect(status.assets.length).toBeGreaterThan(0);
      expect('segments' in status).toBe(false);
      expect('candles' in status).toBe(false);
    });
  });
});
