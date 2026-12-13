import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  TrainPredictResponseSchema,
  TrainSessionEndResponseSchema,
  TrainSessionStartResponseSchema,
  TrainUserStatsSchema,
  type OhlcvCandle,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { clearMemoryCache } from '../src/services/cache';
import { clearTrainMemoryStore } from '../src/services/train';
import { createMockKv, jsonResponse } from './helpers';

const POOL_SOL = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';
const POOL_JUP = 'C1MgLjobfozkKvn5fN8n3jX5zR9oB8uM9r8L5f4i3h2g';
const POOL_BONK = '8oopi6gVFh4FAbhRgL58eQ7Z9v2K1jP6m4n7b8c9d1e2';

function makeOhlcvSeries(
  count: number,
  startTs: number,
  stepSec: number,
  basePrice: number,
  directions: readonly ('UP' | 'DOWN')[],
): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let prevClose = basePrice;
  for (let i = 0; i < count; i += 1) {
    const dir = directions[i % directions.length];
    const open = prevClose;
    const pct = dir === 'UP' ? 0.018 : -0.015;
    const close = Number((open * (1 + pct)).toFixed(6));
    const high = Number((Math.max(open, close) * 1.008).toFixed(6));
    const low = Number((Math.min(open, close) * 0.992).toFixed(6));
    const volume = 25_000 + (i % 7) * 4_500;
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

function createTrainMockFetch(
  poolCandles: Record<string, OhlcvCandle[]>,
  opts: { omitPoolsAfterInit?: boolean; noTrending?: boolean } = {},
): typeof fetch {
  let poolFetchCount = 0;
  return (async (input: RequestInfo | URL) => {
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
              price_usd: '180.5',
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
              price_usd: '1.15',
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
              reserve_in_usd: '12500000',
              price_change_percentage: { h24: '4.2' },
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
              reserve_in_usd: '3400000',
              price_change_percentage: { h24: '-2.1' },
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
      if (opts.noTrending) {
        return jsonResponse({ data: [], included: [] });
      }
      return jsonResponse({
        data: [
          {
            id: `solana_${POOL_BONK}`,
            type: 'pool',
            attributes: {
              address: POOL_BONK,
              name: 'BONK / SOL',
              reserve_in_usd: '850000',
              price_change_percentage: { h24: '8.5' },
              pool_created_at: '2023-06-01T00:00:00Z',
            },
            relationships: {
              base_token: { data: { id: `solana_${SAMPLE_MINTS.BONK}` } },
            },
          },
        ],
        included: [
          {
            id: `solana_${SAMPLE_MINTS.BONK}`,
            type: 'token',
            attributes: {
              address: SAMPLE_MINTS.BONK,
              symbol: 'BONK',
              name: 'Bonk',
            },
          },
        ],
      });
    }

    const ohlcvMatch = url.match(/\/pools\/([^/]+)\/ohlcv\//);
    if (ohlcvMatch) {
      poolFetchCount += 1;
      if (opts.omitPoolsAfterInit && poolFetchCount > 3) {
        return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
      }
      const poolAddr = ohlcvMatch[1];
      const candles = poolCandles[poolAddr] ?? [];
      return jsonResponse({
        data: {
          attributes: {
            ohlcv_list: toRawOhlcvList(candles),
          },
        },
      });
    }

    return jsonResponse({ error: 'NOT_MOCKED' }, 404);
  }) as typeof fetch;
}

describe('Train Endless Candle Prediction API (/api/train/*)', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearTrainMemoryStore();
  });

  afterEach(() => {
    clearMemoryCache();
    clearTrainMemoryStore();
  });

  it('guarantees zero lookahead, validates predictions server-side, handles combos/resets, and blocks duplicate stepTokens', async () => {
    const kv = createMockKv();
    const solDirs: ('UP' | 'DOWN')[] = ['UP', 'UP', 'UP', 'UP', 'UP', 'DOWN'];
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, solDirs);
    const jupCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 1.1, ['DOWN', 'UP']);

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({
          [POOL_SOL]: solCandles,
          [POOL_JUP]: jupCandles,
        }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: {
        nowFn: () => 1_700_300_000_000,
      },
    });

    // 1. Start session
    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'trader_alpha', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());

    // Mobile wire-contract fields on /api/train/session/start
    expect(startJson.timeframe).toBe('1h');
    expect(startJson.remainingInSegment).toBeGreaterThan(0);
    expect(startJson.segmentTransition).toBe(false);
    expect(typeof startJson.updatedAt).toBe('string');

    // Zero lookahead: only initial 50 candles returned, strictly matching solCandles[0..49]
    expect(startJson.asset.symbol).toBe('SOL');
    expect(startJson.asset.poolLiquidityUsd).toBe(12_500_000);
    expect(startJson.visibleCandles).toHaveLength(50);
    expect(startJson.visibleCandles[49].timestamp).toBe(solCandles[49].timestamp);
    expect(startJson.visibleCandles.some((c) => c.timestamp >= solCandles[50].timestamp)).toBe(false);
    expect('candles' in startJson).toBe(false);
    expect('upcomingDirections' in startJson).toBe(false);

    // 2. Submit predictions matching solCandles[50..53]
    let stepToken = startJson.stepToken;
    const expectedDirs = [50, 51, 52].map((idx) =>
      solCandles[idx].close >= solCandles[idx - 1].close ? 'UP' : 'DOWN',
    ) as ('UP' | 'DOWN')[];

    // Force first 3 to be correct to test 2x combo multiplier at streak=3
    let lastPredictBody: ReturnType<typeof TrainPredictResponseSchema.parse> | null = null;
    for (let i = 0; i < 3; i += 1) {
      const predRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken,
            direction: expectedDirs[i],
            ownerId: 'trader_alpha',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(predRes.status).toBe(200);
      lastPredictBody = TrainPredictResponseSchema.parse(await predRes.json());
      expect(lastPredictBody.correct).toBe(true);
      expect(lastPredictBody.nextStepToken).toBe(lastPredictBody.stepToken);
      expect(lastPredictBody.prediction).toBe(lastPredictBody.predictedDirection);
      expect(lastPredictBody.timeframe).toBe('1h');
      expect(lastPredictBody.remainingInSegment).toBe(solCandles.length - 51 - i);
      expect(typeof lastPredictBody.updatedAt).toBe('string');
      expect(lastPredictBody.revealedCandle.timestamp).toBe(solCandles[50 + i].timestamp);
      expect(lastPredictBody.visibleCandles).toHaveLength(50);
      expect(lastPredictBody.visibleCandles[49].timestamp).toBe(solCandles[50 + i].timestamp);
      stepToken = lastPredictBody.nextStepToken!;
    }

    expect(lastPredictBody?.stats.combo).toBe(3);
    expect(lastPredictBody?.stats.multiplier).toBe(2);
    expect(lastPredictBody?.pointsAwarded).toBe(200);
    expect(lastPredictBody?.stats.score).toBe(400); // 100 + 100 + 200

    // 3. Duplicate stepToken replay MUST fail 409 without mutating score
    const replayRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken, // already consumed!
          direction: 'UP',
          ownerId: 'trader_alpha',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(replayRes.status).toBe(409);
    const replayErr = (await replayRes.json()) as { error: string };
    expect(replayErr.error).toBe('DUPLICATE_PREDICTION');

    // 4. Submit an intentionally wrong prediction -> combo resets to 0, score stays 400, game continues
    const actual4 = solCandles[53].close >= solCandles[52].close ? 'UP' : 'DOWN';
    const wrongDir = actual4 === 'UP' ? 'DOWN' : 'UP';
    const wrongRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken,
          direction: wrongDir,
          ownerId: 'trader_alpha',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(wrongRes.status).toBe(200);
    const wrongJson = TrainPredictResponseSchema.parse(await wrongRes.json());
    expect(wrongJson.correct).toBe(false);
    expect(wrongJson.actualDirection).toBe(actual4);
    expect(wrongJson.pointsAwarded).toBe(0);
    expect(wrongJson.stats.combo).toBe(0);
    expect(wrongJson.stats.bestCombo).toBe(3);
    expect(wrongJson.stats.score).toBe(400);
    expect(wrongJson.stepToken).toBeTruthy();

    // 5. End session & verify summary + KV persistence
    const endRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: startJson.sessionId, ownerId: 'trader_alpha' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(endRes.status).toBe(200);
    const endJson = TrainSessionEndResponseSchema.parse(await endRes.json());
    expect(endJson.totalPredictions).toBe(4);
    expect(endJson.correctPredictions).toBe(3);
    expect(endJson.incorrectPredictions).toBe(1);
    expect(endJson.accuracyPct).toBe(75);
    expect(endJson.highestCombo).toBe(3);
    expect(endJson.totalScore).toBe(400);
    expect(endJson.isNewPersonalBest).toBe(true);

    // Clear isolate memory and verify stats load from KV
    clearTrainMemoryStore();
    const statsRes = await app.fetch(
      new Request('https://proxy.test/api/train/stats?ownerId=trader_alpha'),
      { TAPCHECK_KV: kv },
    );
    expect(statsRes.status).toBe(200);
    const statsJson = TrainUserStatsSchema.parse(await statsRes.json());
    expect(statsJson.personalBestScore).toBe(400);
    expect(statsJson.personalBestCombo).toBe(3);
    expect(statsJson.lifetimePredictions).toBe(4);
    expect(statsJson.sessionsCompleted).toBe(1);
  });

  it('triggers milestones (10/25/50/100), rotates segments seamlessly without stitching, and prevents consecutive session repeats', async () => {
    const kv = createMockKv();
    // 160 candles on SOL (will be sliced into 2 disjoint segments of 80 candles each: 50 visible + 30 future each)
    // Plus 70 candles on JUP (50 visible + 20 future)
    const solCandles = makeOhlcvSeries(160, 1_700_000_000, 3600, 100, ['UP', 'UP', 'DOWN']);
    const jupCandles = makeOhlcvSeries(70, 1_701_000_000, 3600, 2.0, ['DOWN', 'UP']);

    let seq = 0;
    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch(
          {
            [POOL_SOL]: solCandles,
            [POOL_JUP]: jupCandles,
          },
          { noTrending: true },
        ),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: {
        nowFn: () => 1_700_500_000_000,
        idGeneratorFn: () => `tok-${++seq}`,
      },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'marathon_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());
    const firstSegmentId = startJson.segmentId;

    let stepToken: string | null = startJson.stepToken;
    const milestonesSeen: number[] = [];
    let transitionCount = 0;
    let preparingSeen = false;

    // Play through all 30 + 30 + 20 = 80 future predictions across all 3 segments
    for (let step = 0; step < 85 && stepToken; step += 1) {
      const predRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken,
            direction: 'UP',
            ownerId: 'marathon_player',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(predRes.status).toBe(200);
      const predJson = TrainPredictResponseSchema.parse(await predRes.json());
      if (predJson.milestoneReached !== null) {
        milestonesSeen.push(predJson.milestoneReached);
      }
      if (predJson.segmentTransition) {
        transitionCount += 1;
        // On segment transition, visibleCandles must be a fresh chronological 50-candle window (never stitched)
        expect(predJson.visibleCandles).toHaveLength(50);
        for (let i = 1; i < predJson.visibleCandles.length; i += 1) {
          expect(
            predJson.visibleCandles[i].timestamp - predJson.visibleCandles[i - 1].timestamp,
          ).toBe(3600);
        }
      }
      if (predJson.dataStatus === 'preparing') {
        preparingSeen = true;
      }
      stepToken = predJson.stepToken;
    }

    expect(milestonesSeen).toEqual([10, 25, 50]);
    expect(transitionCount).toBe(2);
    expect(preparingSeen).toBe(true);

    // End session and verify a new session avoids immediately repeating the last segment
    await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: startJson.sessionId, ownerId: 'marathon_player' }),
      }),
      { TAPCHECK_KV: kv },
    );

    const secondStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'marathon_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(secondStartRes.status).toBe(201);
    const secondStart = TrainSessionStartResponseSchema.parse(await secondStartRes.json());
    expect(secondStart.segmentId).not.toBe(firstSegmentId);
  });

  it('splits OHLCV candles on large time gaps instead of stitching unrelated segments', async () => {
    const kv = createMockKv();
    // Create two 30-candle runs separated by a 10-day gap -> neither gets stitched across the gap
    const runA = makeOhlcvSeries(30, 1_700_000_000, 3600, 100, ['UP', 'DOWN']);
    const runB = makeOhlcvSeries(30, 1_701_000_000, 3600, 200, ['DOWN', 'UP']);
    const gappedCandles = [...runA, ...runB];

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch(
          {
            [POOL_SOL]: gappedCandles,
            [POOL_JUP]: [],
          },
          { noTrending: true },
        ),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'gap_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());
    // Must come from one clean run (<= 25 visible candles because run has 30 candles with 5 future)
    expect(startJson.visibleCandles.length).toBe(25);
    for (let i = 1; i < startJson.visibleCandles.length; i += 1) {
      expect(
        startJson.visibleCandles[i].timestamp - startJson.visibleCandles[i - 1].timestamp,
      ).toBe(3600);
    }
  });
});
