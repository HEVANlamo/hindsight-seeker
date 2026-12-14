import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  TrainPredictResponseSchema,
  TrainSessionEndResponseSchema,
  TrainSessionIndicatorsResponseSchema,
  TrainSessionStartResponseSchema,
  TrainSessionStatusResponseSchema,
  TrainUserStatsSchema,
  sha256Hex,
  type OhlcvCandle,
} from '@tapcheck/shared';
import { createApp, runScheduledMaintenance } from '../src/index';
import { clearAlertsMemoryStore } from '../src/services/alerts';
import { CACHE_TTLS, clearMemoryCache } from '../src/services/cache';
import { clearSeekerMemoryStores } from '../src/services/seeker';
import {
  clearTrainMemoryStore,
  type TrainPoolProvider,
} from '../src/services/train';
import { clearTrainPoolMemoryStore } from '../src/services/trainPool';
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
    clearTrainPoolMemoryStore();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
  });

  afterEach(() => {
    clearMemoryCache();
    clearTrainMemoryStore();
    clearTrainPoolMemoryStore();
    clearAlertsMemoryStore();
    clearSeekerMemoryStores();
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
    expect(startJson.roundNumber).toBe(1);
    expect(startJson.predictionsInRound).toBe(0);
    expect(startJson.maxPredictionsPerRound).toBe(6);
    expect(startJson.remainingInRound).toBe(6);
    expect(startJson.remainingInSegment).toBe(6);
    expect(startJson.roundsCompleted).toBe(0);
    expect(startJson.nextRoundPreloaded).toBe(true);
    expect(startJson.precomputedIndicators).toBeDefined();
    expect(startJson.precomputedIndicators?.rsi14).toHaveLength(50);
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
      expect(lastPredictBody.roundNumber).toBe(1);
      expect(lastPredictBody.predictionsInRound).toBe(i + 1);
      expect(lastPredictBody.maxPredictionsPerRound).toBe(6);
      expect(lastPredictBody.remainingInRound).toBe(6 - (i + 1));
      expect(lastPredictBody.remainingInSegment).toBe(6 - (i + 1));
      expect(lastPredictBody.roundCompleted).toBe(false);
      expect(lastPredictBody.precomputedIndicators?.rsi14).toHaveLength(50);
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

  it('triggers milestones (10/25/50/100), enforces 6 predictions per coin with seamless coin rotation, and prevents consecutive session repeats', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(450, 1_700_000_000, 3600, 100, ['UP', 'UP', 'DOWN']);
    const jupCandles = makeOhlcvSeries(450, 1_701_000_000, 3600, 2.0, ['DOWN', 'UP']);
    const bonkCandles = makeOhlcvSeries(450, 1_702_000_000, 3600, 0.00002, ['UP', 'DOWN', 'UP']);

    let seq = 0;
    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({
          [POOL_SOL]: solCandles,
          [POOL_JUP]: jupCandles,
          [POOL_BONK]: bonkCandles,
        }),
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
    let prevSymbol = startJson.asset.symbol;

    // Play 54 predictions (9 rounds of 6 predictions each across multiple coins)
    for (let step = 0; step < 54 && stepToken; step += 1) {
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
      if ((step + 1) % 6 === 0) {
        expect(predJson.roundCompleted).toBe(true);
        expect(predJson.segmentTransition).toBe(true);
        expect(predJson.predictionsInRound).toBe(0);
        expect(predJson.remainingInRound).toBe(6);
        expect(predJson.previousAsset?.symbol).toBe(prevSymbol);
        expect(predJson.asset.symbol).not.toBe(prevSymbol);
        prevSymbol = predJson.asset.symbol;
        transitionCount += 1;
        // On segment transition, visibleCandles must be a fresh chronological 50-candle window (never stitched)
        expect(predJson.visibleCandles).toHaveLength(50);
        for (let i = 1; i < predJson.visibleCandles.length; i += 1) {
          expect(
            predJson.visibleCandles[i].timestamp - predJson.visibleCandles[i - 1].timestamp,
          ).toBe(3600);
        }
      } else {
        expect(predJson.roundCompleted).toBe(false);
        expect(predJson.segmentTransition).toBe(false);
      }
      stepToken = predJson.stepToken;
    }

    expect(milestonesSeen).toEqual([10, 25, 50]);
    expect(transitionCount).toBe(9);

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
    // Must come from one clean run (24 visible candles because 30-candle run reserves 6 future candles)
    expect(startJson.visibleCandles.length).toBe(24);
    for (let i = 1; i < startJson.visibleCandles.length; i += 1) {
      expect(
        startJson.visibleCandles[i].timestamp - startJson.visibleCandles[i - 1].timestamp,
      ).toBe(3600);
    }
  });

  it('enforces existing SIWS & guest token auth and blocks cross-owner mutations', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'DOWN', 'UP']);
    const nowMs = 1_700_300_000_000;

    // 1. Seed a SIWS-verified wallet session in KV (expiresAt checked against real Date.now() by readWalletSiwsSession)
    const siwsWallet = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
    const siwsToken = 'siws-secret-session-token-12345';
    const realNowMs = Date.now();
    await kv.put(
      `siws_session:${siwsWallet}`,
      JSON.stringify({
        tokenHash: sha256Hex(siwsToken),
        walletAddress: siwsWallet,
        issuedAt: new Date(realNowMs - 60_000).toISOString(),
        expiresAt: new Date(realNowMs + 3600_000).toISOString(),
      }),
    );

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => nowMs },
    });

    // Missing token for SIWS wallet -> 401 UNAUTHORIZED
    const missingSiws = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: siwsWallet, timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(missingSiws.status).toBe(401);
    expect(((await missingSiws.json()) as { error: string }).error).toBe('UNAUTHORIZED');

    // Wrong token for SIWS wallet -> 401 UNAUTHORIZED
    const wrongSiws = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({ ownerId: siwsWallet, timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(wrongSiws.status).toBe(401);
    expect(((await wrongSiws.json()) as { error: string }).error).toBe('UNAUTHORIZED');

    // Valid Authorization: Bearer token -> 201
    const okSiws = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${siwsToken}`,
        },
        body: JSON.stringify({ ownerId: siwsWallet, timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(okSiws.status).toBe(201);
    const siwsStart = TrainSessionStartResponseSchema.parse(await okSiws.json());

    // Cross-owner predict -> 403 FORBIDDEN
    const crossPredict = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${siwsToken}`,
        },
        body: JSON.stringify({
          sessionId: siwsStart.sessionId,
          stepToken: siwsStart.stepToken,
          direction: 'UP',
          ownerId: 'different_owner',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(crossPredict.status).toBe(403);
    expect(((await crossPredict.json()) as { error: string }).error).toBe('FORBIDDEN');

    // 2. Guest TOFU binding with X-Alert-Token
    const guestWallet = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
    const guestToken = 'guest-alert-token-abcdef';

    const guestStart = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': guestToken,
        },
        body: JSON.stringify({ ownerId: guestWallet, timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(guestStart.status).toBe(201);
    const guestStartJson = TrainSessionStartResponseSchema.parse(await guestStart.json());

    // Bound guest predict without token -> 401 UNAUTHORIZED
    const unauthGuestPredict = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: guestStartJson.sessionId,
          stepToken: guestStartJson.stepToken,
          direction: 'UP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(unauthGuestPredict.status).toBe(401);

    // Bound guest stats without token -> 401 UNAUTHORIZED
    const unauthGuestStats = await app.fetch(
      new Request(`https://proxy.test/api/train/stats?ownerId=${guestWallet}`),
      { TAPCHECK_KV: kv },
    );
    expect(unauthGuestStats.status).toBe(401);

    // Bound guest predict + end + stats with valid X-Alert-Token -> 200
    const authGuestPredict = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': guestToken,
        },
        body: JSON.stringify({
          sessionId: guestStartJson.sessionId,
          stepToken: guestStartJson.stepToken,
          direction: 'UP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(authGuestPredict.status).toBe(200);

    const authGuestEnd = await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': guestToken,
        },
        body: JSON.stringify({ sessionId: guestStartJson.sessionId }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(authGuestEnd.status).toBe(200);

    const authGuestStats = await app.fetch(
      new Request(`https://proxy.test/api/train/stats?ownerId=${guestWallet}`, {
        headers: { 'X-Alert-Token': guestToken },
      }),
      { TAPCHECK_KV: kv },
    );
    expect(authGuestStats.status).toBe(200);
  });

  it('validates asset/timeframe inputs, exposes pool diagnostics & health metadata, and differentiates error codes', async () => {
    const kv = createMockKv();
    const solCandles1h = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'DOWN']);
    const jupCandles1h = makeOhlcvSeries(70, 1_700_000_000, 3600, 1.2, ['DOWN', 'UP']);
    const solCandles1d = makeOhlcvSeries(70, 1_690_000_000, 86400, 120, ['UP', 'UP', 'DOWN']);

    let mode: 'ok' | '500' | '429' | 'empty' = 'ok';
    const baseFetch = createTrainMockFetch(
      {
        [POOL_SOL]: solCandles1h,
        [POOL_JUP]: jupCandles1h,
      },
      { noTrending: true },
    );

    const dynamicFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (mode === '500') {
        return jsonResponse({ error: 'upstream down' }, 500);
      }
      if (mode === '429') {
        return jsonResponse({ error: 'rate limit' }, 429, { 'Retry-After': '2' });
      }
      if (mode === 'empty' && url.includes('/ohlcv/')) {
        return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
      }
      if (url.includes('/ohlcv/day') && url.includes(POOL_SOL)) {
        return jsonResponse({
          data: { attributes: { ohlcv_list: toRawOhlcvList(solCandles1d) } },
        });
      }
      return baseFetch(input, init);
    };

    let currentNowMs = 1_700_300_000_000;
    const app = createApp({
      coingeckoOpts: {
        fetchFn: dynamicFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: {
        nowFn: () => currentNowMs,
      },
    });

    // Health diagnostic metadata
    const healthRes = await app.fetch(new Request('https://proxy.test/health'), {
      TAPCHECK_KV: kv,
    });
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.trainRoutesAvailable).toBe(true);
    expect(healthJson.supportedTrainTimeframes).toEqual(['5m', '15m', '1h', '1d']);

    // Non-object JSON body -> 400 VALIDATION_ERROR
    const arrayBodyRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(['not-an-object']),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(arrayBodyRes.status).toBe(400);
    expect(((await arrayBodyRes.json()) as { error: string }).error).toBe('VALIDATION_ERROR');

    // Unsupported timeframe -> 400 INVALID_TIMEFRAME
    const badTfRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '4h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(badTfRes.status).toBe(400);
    expect(((await badTfRes.json()) as { error: string }).error).toBe('INVALID_TIMEFRAME');

    // Malformed asset filter -> 400 INVALID_ASSET
    const badAssetRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h', asset: 'SOL; DROP TABLE' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(badAssetRes.status).toBe(400);
    expect(((await badAssetRes.json()) as { error: string }).error).toBe('INVALID_ASSET');

    // Upstream 500 on cold cache -> 502 COINGECKO_UPSTREAM_ERROR
    mode = '500';
    const upstream500Res = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(upstream500Res.status).toBe(502);
    expect(((await upstream500Res.json()) as { error: string }).error).toBe(
      'COINGECKO_UPSTREAM_ERROR',
    );

    // Upstream 429 -> 429 RATE_LIMITED
    mode = '429';
    const rateLimitRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(rateLimitRes.status).toBe(429);
    const rateLimitJson = (await rateLimitRes.json()) as {
      error: string;
      retryAfterSeconds: number;
    };
    expect(rateLimitJson.error).toBe('RATE_LIMITED');
    expect(rateLimitJson.retryAfterSeconds).toBeGreaterThan(0);

    // Upstream 200 with empty candles -> 503 NO_ELIGIBLE_DATA
    mode = 'empty';
    const noDataRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(noDataRes.status).toBe(503);
    expect(((await noDataRes.json()) as { error: string }).error).toBe('NO_ELIGIBLE_DATA');

    // Valid asset filter ('JUP') and 1d timeframe
    mode = 'ok';
    const jupStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h', asset: 'JUP' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(jupStartRes.status).toBe(201);
    const jupStart = TrainSessionStartResponseSchema.parse(await jupStartRes.json());
    expect(jupStart.asset.symbol).toBe('JUP');

    // Unmatched asset filter -> 503 NO_ELIGIBLE_DATA
    const unknownAssetRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h', asset: 'UNKNOWN_TOKEN' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(unknownAssetRes.status).toBe(503);
    expect(((await unknownAssetRes.json()) as { error: string }).error).toBe('NO_ELIGIBLE_DATA');

    // Valid '1d' timeframe
    const dailyStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1d' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(dailyStartRes.status).toBe(201);
    const dailyStart = TrainSessionStartResponseSchema.parse(await dailyStartRes.json());
    expect(dailyStart.timeframe).toBe('1d');

    // Pool status diagnostics (read-only, never exposes candle data)
    const statusRes = await app.fetch(new Request('https://proxy.test/api/train/pool/status'), {
      TAPCHECK_KV: kv,
    });
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    const statusJson = JSON.parse(statusText) as {
      ok: boolean;
      supportedTimeframes: string[];
      pools: Record<'5m' | '15m' | '1h' | '1d', { freshCached: boolean; segmentCount: number }>;
    };
    expect(statusJson.ok).toBe(true);
    expect(statusJson.supportedTimeframes).toEqual(['5m', '15m', '1h', '1d']);
    expect(statusJson.pools['1h'].freshCached).toBe(true);
    expect(statusJson.pools['1h'].segmentCount).toBe(2);
    expect(statusJson.pools['1d'].freshCached).toBe(true);
    expect(statusText).not.toContain('visibleCandles');
    expect(statusText).not.toContain('"candles"');

    // Missing session -> 404 TRAIN_SESSION_NOT_FOUND
    const missingSessionRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'non-existent-session',
          stepToken: 'tok-0',
          direction: 'UP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(missingSessionRes.status).toBe(404);
    expect(((await missingSessionRes.json()) as { error: string }).error).toBe(
      'TRAIN_SESSION_NOT_FOUND',
    );

    // End session -> subsequent predict returns 409 TRAIN_SESSION_ENDED
    await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: jupStart.sessionId }),
      }),
      { TAPCHECK_KV: kv },
    );
    const endedPredictRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: jupStart.sessionId,
          stepToken: jupStart.stepToken,
          direction: 'UP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(endedPredictRes.status).toBe(409);
    expect(((await endedPredictRes.json()) as { error: string }).error).toBe(
      'TRAIN_SESSION_ENDED',
    );

    // Expired session -> 410 TRAIN_SESSION_EXPIRED
    currentNowMs += (CACHE_TTLS.TRAIN_SESSION_TTL_SEC + 60) * 1000;
    const expiredPredictRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: dailyStart.sessionId,
          stepToken: dailyStart.stepToken,
          direction: 'UP',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(expiredPredictRes.status).toBe(410);
    expect(((await expiredPredictRes.json()) as { error: string }).error).toBe(
      'TRAIN_SESSION_EXPIRED',
    );
  });

  it('prevents future candle leakage, enforces KV-backed consumedStepTokens across isolate resets, and ignores tampered client score fields', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['DOWN', 'DOWN']);
    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => 1_700_300_000_000 },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'anticheat_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startRaw = await startRes.text();
    const startJson = TrainSessionStartResponseSchema.parse(JSON.parse(startRaw));

    // Hidden future candle [50] must NEVER appear in start response
    expect(startRaw).not.toContain(String(solCandles[50].timestamp));
    expect(startRaw).not.toContain(String(solCandles[50].close));

    // Client injects tampered score/combo/correct fields -> server ignores them and scores wrong UP guess as 0
    const predRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: 'UP',
          ownerId: 'anticheat_tester',
          score: 999999,
          combo: 50,
          multiplier: 5,
          correct: true,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(predRes.status).toBe(200);
    const predRaw = await predRes.text();
    const predJson = TrainPredictResponseSchema.parse(JSON.parse(predRaw));
    expect(predJson.correct).toBe(false);
    expect(predJson.pointsAwarded).toBe(0);
    expect(predJson.stats.score).toBe(0);
    expect(predJson.stats.combo).toBe(0);
    // Next future candle [51] must NEVER appear in predict response
    expect(predRaw).not.toContain(String(solCandles[51].timestamp));

    // Simulate cold Worker isolate reset, then replay consumed stepToken -> 409 DUPLICATE_PREDICTION
    clearTrainMemoryStore();
    const replayRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: 'DOWN',
          ownerId: 'anticheat_tester',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(replayRes.status).toBe(409);
    expect(((await replayRes.json()) as { error: string }).error).toBe('DUPLICATE_PREDICTION');
  });

  it('starts instantly from persistent KV cache on cold isolates, serves stale KV pools during CoinGecko outages, supports poolProvider, and warms via cron', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'DOWN', 'UP']);
    const solCandles1d = makeOhlcvSeries(70, 1_690_000_000, 86400, 140, ['DOWN', 'UP', 'UP']);

    let upstreamCalls = 0;
    let forceOutage = false;
    const baseFetch = createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true });
    const countingFetch: typeof fetch = async (input, init) => {
      upstreamCalls += 1;
      if (forceOutage) {
        return jsonResponse({ error: 'outage' }, 500);
      }
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/ohlcv/day') && url.includes(POOL_SOL)) {
        return jsonResponse({
          data: { attributes: { ohlcv_list: toRawOhlcvList(solCandles1d) } },
        });
      }
      return baseFetch(input, init);
    };

    let currentNowMs = 1_700_300_000_000;
    const backgroundTasks: Promise<unknown>[] = [];
    const app = createApp({
      coingeckoOpts: {
        fetchFn: countingFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: {
        nowFn: () => currentNowMs,
        scheduleBackground: (task) => {
          backgroundTasks.push(task);
        },
      },
    });

    // 1. Cold start populates KV
    const coldStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'perf_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(coldStartRes.status).toBe(201);
    expect(upstreamCalls).toBeGreaterThan(0);

    // 2. Simulate brand-new cold Worker isolate (memory wiped, KV intact)
    clearMemoryCache();
    clearTrainMemoryStore();
    upstreamCalls = 0;

    const t0 = performance.now();
    const cachedStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'perf_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    const cachedDurationMs = performance.now() - t0;
    expect(cachedStartRes.status).toBe(201);
    expect(upstreamCalls).toBe(0);
    expect(cachedDurationMs).toBeLessThan(50);

    // 3. Advance past fresh TTL into stale window during CoinGecko 500 outage
    clearMemoryCache();
    clearTrainMemoryStore();
    currentNowMs += (CACHE_TTLS.TRAIN_POOL_SEC + 60) * 1000;
    forceOutage = true;
    backgroundTasks.length = 0;

    const staleStartRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'perf_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(staleStartRes.status).toBe(201);
    expect(backgroundTasks.length).toBeGreaterThanOrEqual(1);
    await Promise.allSettled(backgroundTasks);

    // 4. Pluggable poolProvider adapter hook works with 0 CoinGecko calls
    clearMemoryCache();
    clearTrainMemoryStore();
    upstreamCalls = 0;
    const preloadedProvider: TrainPoolProvider = {
      async loadPool(timeframe) {
        return {
          timeframe,
          updatedAt: new Date(currentNowMs).toISOString(),
          source: 'preloaded',
          segments: [
            {
              segmentId: `preloaded:${timeframe}:0`,
              asset: {
                mint: SAMPLE_MINTS.SOL,
                symbol: 'SOL',
                name: 'Solana',
                poolAddress: POOL_SOL,
                poolLiquidityUsd: 12_500_000,
                timeframe,
              },
              initialVisibleCount: 50,
              candles: solCandles,
            },
          ],
        };
      },
    };
    const providerApp = createApp({
      coingeckoOpts: { fetchFn: countingFetch, sleepFn: async () => undefined },
      trainOpts: { nowFn: () => currentNowMs, poolProvider: preloadedProvider },
    });
    const providerStart = await providerApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'provider_player', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: createMockKv() },
    );
    expect(providerStart.status).toBe(201);
    expect(upstreamCalls).toBe(0);

    // 5. Scheduled maintenance warms both '1h' and '1d' pools in KV & stays resilient on outages
    const cronKv = createMockKv();
    forceOutage = false;
    clearMemoryCache();
    clearTrainMemoryStore();
    const maintOk = await runScheduledMaintenance(
      { TAPCHECK_KV: cronKv },
      {
        fetchFn: countingFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
        nowFn: () => currentNowMs,
      },
    );
    expect(maintOk.trainPools.status).toBe('fulfilled');
    if (maintOk.trainPools.status === 'fulfilled') {
      expect(maintOk.trainPools.value.results['1h'].ok).toBe(true);
      expect(maintOk.trainPools.value.results['1h'].segmentCount).toBeGreaterThan(0);
      expect(maintOk.trainPools.value.results['1d'].ok).toBe(true);
      expect(maintOk.trainPools.value.results['1d'].segmentCount).toBeGreaterThan(0);
    }

    // Outage during cron still resolves cleanly without throwing
    forceOutage = true;
    clearMemoryCache();
    clearTrainMemoryStore();
    const maintOutage = await runScheduledMaintenance(
      { TAPCHECK_KV: createMockKv() },
      {
        fetchFn: countingFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
        nowFn: () => currentNowMs,
      },
    );
    expect(maintOutage.trainPools.status).toBe('fulfilled');
    if (maintOutage.trainPools.status === 'fulfilled') {
      expect(maintOutage.trainPools.value.results['1h'].ok).toBe(false);
    }
  });

  it('uses default preloaded pool in createApp() for instant <50ms cold start, exposes full pool diagnostics, runs full lifecycle, and survives background refresh outages', async () => {
    const kv = createMockKv();
    const backgroundTasks: Promise<unknown>[] = [];
    const failingBgFetch: typeof fetch = async () => {
      throw new Error('simulated upstream outage during background refresh');
    };

    const app = createApp({
      trainOpts: {
        fetchFn: failingBgFetch,
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
        scheduleBackground: (task) => {
          backgroundTasks.push(task);
        },
      },
    });

    // 1. Cold-start 1h session directly from default preloaded snapshot
    const t0_1h = performance.now();
    const start1hRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'preloaded_e2e_user', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    const ms1h = performance.now() - t0_1h;
    expect(start1hRes.status).toBe(201);
    expect(ms1h).toBeLessThan(50);

    const start1h = TrainSessionStartResponseSchema.parse(await start1hRes.json());
    expect(start1h.poolSource).toBe('preloaded');
    expect(['bullish', 'bearish', 'mixed']).toContain(start1h.patternCategory);
    expect(start1h.qualityScore).toBeGreaterThan(0);
    expect(start1h.visibleCandles).toHaveLength(50);
    expect(start1h.remainingInSegment).toBeGreaterThan(0);
    expect('candles' in start1h).toBe(false);

    // 2. Cold-start 1d session directly from default preloaded snapshot
    const t0_1d = performance.now();
    const start1dRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'preloaded_e2e_daily', timeframe: '1d' }),
      }),
      { TAPCHECK_KV: kv },
    );
    const ms1d = performance.now() - t0_1d;
    expect(start1dRes.status).toBe(201);
    expect(ms1d).toBeLessThan(50);

    const start1d = TrainSessionStartResponseSchema.parse(await start1dRes.json());
    expect(start1d.poolSource).toBe('preloaded');
    expect(['bullish', 'bearish', 'mixed']).toContain(start1d.patternCategory);
    expect(start1d.qualityScore).toBeGreaterThan(0);
    expect(start1d.visibleCandles).toHaveLength(50);

    // Ensure background refresh outages settle cleanly without disrupting sessions
    expect(backgroundTasks.length).toBeGreaterThan(0);
    await Promise.allSettled(backgroundTasks);

    // 3. Read-only pool diagnostics reflect all 4 timeframes and never leak candle arrays
    const statusRes = await app.fetch(new Request('https://proxy.test/api/train/pool/status'), {
      TAPCHECK_KV: kv,
    });
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    const statusJson = JSON.parse(statusText) as {
      ok: boolean;
      supportedTimeframes: string[];
      pools: Record<
        '5m' | '15m' | '1h' | '1d',
        {
          segmentCount: number;
          assetsCount: number;
          byPattern?: { bullish: number; bearish: number; mixed: number };
        }
      >;
      coingeckoMetrics?: { totalRequests: number; failures: number };
    };
    expect(statusJson.ok).toBe(true);
    expect(statusJson.supportedTimeframes).toEqual(['5m', '15m', '1h', '1d']);
    for (const tf of ['5m', '15m', '1h', '1d'] as const) {
      expect(statusJson.pools[tf].segmentCount).toBeGreaterThanOrEqual(5);
      expect(statusJson.pools[tf].assetsCount).toBeGreaterThanOrEqual(3);
      const pat = statusJson.pools[tf].byPattern;
      expect(pat).toBeDefined();
      expect((pat?.bullish ?? 0) + (pat?.bearish ?? 0) + (pat?.mixed ?? 0)).toBe(
        statusJson.pools[tf].segmentCount,
      );
    }
    expect(statusJson.coingeckoMetrics).toBeDefined();
    expect(statusText).not.toContain('"candles"');
    expect(statusText).not.toContain('visibleCandles');

    // 4. Full session lifecycle: predict 3x -> replay 409 -> end -> stats -> next session rotates segment
    let stepToken = start1h.stepToken;
    let lastKnownTs = start1h.visibleCandles[start1h.visibleCandles.length - 1].timestamp;
    for (let i = 0; i < 3; i += 1) {
      const predRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: start1h.sessionId,
            stepToken,
            direction: i % 2 === 0 ? 'UP' : 'DOWN',
            ownerId: 'preloaded_e2e_user',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(predRes.status).toBe(200);
      const predJson = TrainPredictResponseSchema.parse(await predRes.json());
      expect(predJson.revealedCandle.timestamp).toBeGreaterThan(lastKnownTs);
      lastKnownTs = predJson.revealedCandle.timestamp;
      stepToken = predJson.nextStepToken!;
    }

    const replayRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: start1h.sessionId,
          stepToken: start1h.stepToken,
          direction: 'UP',
          ownerId: 'preloaded_e2e_user',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(replayRes.status).toBe(409);
    expect(((await replayRes.json()) as { error: string }).error).toBe('DUPLICATE_PREDICTION');

    const endRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: start1h.sessionId, ownerId: 'preloaded_e2e_user' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(endRes.status).toBe(200);
    const endJson = TrainSessionEndResponseSchema.parse(await endRes.json());
    expect(endJson.totalPredictions).toBe(3);

    const userStatsRes = await app.fetch(
      new Request('https://proxy.test/api/train/stats?ownerId=preloaded_e2e_user'),
      { TAPCHECK_KV: kv },
    );
    expect(userStatsRes.status).toBe(200);
    const userStats = TrainUserStatsSchema.parse(await userStatsRes.json());
    expect(userStats.sessionsCompleted).toBe(1);
    expect(userStats.lifetimePredictions).toBe(3);

    const second1hRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'preloaded_e2e_user', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(second1hRes.status).toBe(201);
    const second1h = TrainSessionStartResponseSchema.parse(await second1hRes.json());
    expect(second1h.segmentId).not.toBe(start1h.segmentId);
  });

  it('handles CORS preflight, per-IP rate limiting (429), internal errors (500), malformed/empty JSON, expired session end (410), and empty pool (503)', async () => {
    const kv = createMockKv();
    let currentNowMs = 1_700_400_000_000;
    const defaultApp = createApp({
      trainOpts: {
        nowFn: () => currentNowMs,
      },
    });

    // 1. CORS preflight on /api/train/session/start
    const preflightRes = await defaultApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://hindsight.tapcheck-proxy.workers.dev',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Authorization, X-Alert-Token',
        },
      }),
      { TAPCHECK_KV: kv },
    );
    expect([200, 204]).toContain(preflightRes.status);
    expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflightRes.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    const allowHeaders = (preflightRes.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase();
    expect(allowHeaders).toContain('content-type');
    expect(allowHeaders).toContain('authorization');
    expect(allowHeaders).toContain('x-alert-token');

    // 2. Empty {} JSON body starts a guest 5m session (201), malformed JSON returns 400 INVALID_JSON
    const emptyObjRes = await defaultApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      { TAPCHECK_KV: kv },
    );
    expect(emptyObjRes.status).toBe(201);
    const guestSession = TrainSessionStartResponseSchema.parse(await emptyObjRes.json());
    expect(guestSession.timeframe).toBe('5m');

    const badJsonRes = await defaultApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
      { TAPCHECK_KV: kv },
    );
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as { error: string }).error).toBe('INVALID_JSON');

    // 3. POST /api/train/session/end on expired session returns 410 TRAIN_SESSION_EXPIRED
    currentNowMs += (CACHE_TTLS.TRAIN_SESSION_TTL_SEC + 60) * 1000;
    const expiredEndRes = await defaultApp.fetch(
      new Request('https://proxy.test/api/train/session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: guestSession.sessionId }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(expiredEndRes.status).toBe(410);
    expect(((await expiredEndRes.json()) as { error: string }).error).toBe('TRAIN_SESSION_EXPIRED');

    // 4. Per-IP rate limiting returns 429 RATE_LIMITED with Retry-After header
    clearMemoryCache();
    const rateLimitedApp = createApp({
      trainOpts: {
        nowFn: () => currentNowMs,
        rateLimitMax: 2,
        rateLimitWindowSec: 60,
      },
    });
    for (let i = 0; i < 2; i += 1) {
      const okRes = await rateLimitedApp.fetch(
        new Request('https://proxy.test/api/train/session/start', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.42',
          },
          body: '{}',
        }),
        { TAPCHECK_KV: kv },
      );
      expect(okRes.status).toBe(201);
    }
    const throttledRes = await rateLimitedApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.42',
        },
        body: '{}',
      }),
      { TAPCHECK_KV: kv },
    );
    expect(throttledRes.status).toBe(429);
    expect(Number(throttledRes.headers.get('Retry-After'))).toBeGreaterThan(0);
    const throttledJson = (await throttledRes.json()) as {
      error: string;
      retryAfterSeconds: number;
    };
    expect(throttledJson.error).toBe('RATE_LIMITED');
    expect(throttledJson.retryAfterSeconds).toBeGreaterThan(0);

    // 5. Unexpected internal error inside poolProvider.loadPool returns sanitized 500 INTERNAL_ERROR
    const errorSpy = console.error;
    console.error = () => undefined;
    try {
      const crashApp = createApp({
        trainOpts: {
          poolProvider: {
            async loadPool() {
              throw new Error('sensitive-internal-secret-token-leak');
            },
          },
        },
      });
      const crashRes = await crashApp.fetch(
        new Request('https://proxy.test/api/train/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
        { TAPCHECK_KV: createMockKv() },
      );
      expect(crashRes.status).toBe(500);
      const crashText = await crashRes.text();
      expect(crashText).not.toContain('sensitive-internal-secret-token-leak');
      const crashJson = JSON.parse(crashText) as { error: string; message: string };
      expect(crashJson.error).toBe('INTERNAL_ERROR');
      expect(crashJson.message).toBe('Unexpected proxy error');
    } finally {
      console.error = errorSpy;
    }

    // 6. Empty dataset pool (provider returns segments: [] and upstream returns empty OHLCV) -> 503 NO_ELIGIBLE_DATA
    clearMemoryCache();
    const emptyPoolApp = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({}, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: {
        poolProvider: {
          async loadPool(timeframe) {
            return {
              timeframe,
              segments: [],
              updatedAt: new Date(currentNowMs).toISOString(),
              source: 'provider',
            };
          },
        },
      },
    });
    const emptyPoolRes = await emptyPoolApp.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: '1h' }),
      }),
      { TAPCHECK_KV: createMockKv() },
    );
    expect(emptyPoolRes.status).toBe(503);
    expect(((await emptyPoolRes.json()) as { error: string }).error).toBe('NO_ELIGIBLE_DATA');
  });

  it('returns customIndicators override payload aligned with visibleCandles for custom parameters', async () => {
    const kv = createMockKv();
    const app = createApp({
      trainOpts: {
        fetchFn: async () => {
          throw new Error('Unexpected external fetch');
        },
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'custom_ind_user', timeframe: '5m' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());

    const indRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/indicators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          ownerId: 'custom_ind_user',
          smaPeriod: 30,
          rsiPeriod: 7,
          atrPeriod: 10,
          bollingerPeriod: 15,
          bollingerStdDev: 2.5,
          volumeMaPeriod: 10,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(indRes.status).toBe(200);
    const indJson = TrainSessionIndicatorsResponseSchema.parse(await indRes.json());
    const expectedLen = startJson.visibleCandles.length;
    expect(indJson.visibleCount).toBe(expectedLen);
    expect(indJson.customIndicators?.sma?.period).toBe(30);
    expect(indJson.customIndicators?.sma?.values).toHaveLength(expectedLen);
    expect(indJson.customIndicators?.rsi?.period).toBe(7);
    expect(indJson.customIndicators?.rsi?.values).toHaveLength(expectedLen);
    expect(indJson.customIndicators?.atr?.period).toBe(10);
    expect(indJson.customIndicators?.atr?.values).toHaveLength(expectedLen);
    expect(indJson.customIndicators?.bollinger?.period).toBe(15);
    expect(indJson.customIndicators?.bollinger?.stdDev).toBe(2.5);
    expect(indJson.customIndicators?.bollinger?.upper).toHaveLength(expectedLen);
    expect(indJson.customIndicators?.volumeMa?.period).toBe(10);
    expect(indJson.customIndicators?.volumeMa?.values).toHaveLength(expectedLen);
  });

  it('supports idempotent retries (warm, cold isolate, Idempotency-Key header), rejects conflicts, and differentiates token errors', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'DOWN', 'UP', 'UP']);
    const jupCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 1.2, ['DOWN', 'UP']);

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
      trainOpts: { nowFn: () => 1_700_300_000_000 },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'idemp_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());
    expect(startJson.stepSequence).toBe(0);
    expect(typeof startJson.stepId).toBe('string');

    const dir0 = solCandles[50].close >= solCandles[49].close ? 'UP' : 'DOWN';
    const reqId0 = 'req-step-0';

    // 1. Initial prediction succeeds with idempotentReplay: false
    const firstRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
          predictionRequestId: reqId0,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(firstRes.status).toBe(200);
    const firstJson = TrainPredictResponseSchema.parse(await firstRes.json());
    expect(firstJson.idempotentReplay).toBe(false);
    expect(firstJson.predictionRequestId).toBe(reqId0);
    expect(firstJson.stepSequence).toBe(1);
    expect(firstJson.stats.score).toBe(100);
    expect(firstJson.stats.totalPredictions).toBe(1);

    // 2. Retry same predictionRequestId on same isolate -> 200 idempotentReplay: true, no double score
    const warmRetryRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
          predictionRequestId: reqId0,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(warmRetryRes.status).toBe(200);
    const warmRetryJson = TrainPredictResponseSchema.parse(await warmRetryRes.json());
    expect(warmRetryJson.idempotentReplay).toBe(true);
    expect(warmRetryJson.nextStepToken).toBe(firstJson.nextStepToken);
    expect(warmRetryJson.stats.score).toBe(100);
    expect(warmRetryJson.stats.totalPredictions).toBe(1);

    // 3. Cold isolate reset + Idempotency-Key header (without body predictionRequestId) -> 200 replay
    clearTrainMemoryStore();
    const coldHeaderRetryRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': reqId0,
        },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(coldHeaderRetryRes.status).toBe(200);
    const coldHeaderRetryJson = TrainPredictResponseSchema.parse(await coldHeaderRetryRes.json());
    expect(coldHeaderRetryJson.idempotentReplay).toBe(true);
    expect(coldHeaderRetryJson.nextStepToken).toBe(firstJson.nextStepToken);
    expect(coldHeaderRetryJson.stats.score).toBe(100);
    expect(coldHeaderRetryJson.stats.totalPredictions).toBe(1);

    // 4. Same predictionRequestId reused with different direction -> 409 IDEMPOTENCY_CONFLICT
    const conflictDirRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0 === 'UP' ? 'DOWN' : 'UP',
          ownerId: 'idemp_tester',
          predictionRequestId: reqId0,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(conflictDirRes.status).toBe(409);
    const conflictDirErr = (await conflictDirRes.json()) as {
      error: string;
      errorCategory: string;
    };
    expect(conflictDirErr.error).toBe('IDEMPOTENCY_CONFLICT');
    expect(conflictDirErr.errorCategory).toBe('idempotency_conflict');

    // 5. Same predictionRequestId reused with different stepToken -> 409 IDEMPOTENCY_CONFLICT
    const conflictTokenRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: firstJson.nextStepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
          predictionRequestId: reqId0,
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(conflictTokenRes.status).toBe(409);
    expect(((await conflictTokenRes.json()) as { error: string }).error).toBe(
      'IDEMPOTENCY_CONFLICT',
    );

    // 6. Differentiated token errors: consumed stepToken with new/no requestId -> 409 DUPLICATE_PREDICTION
    const consumedNewReqRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
          predictionRequestId: 'req-different-id',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(consumedNewReqRes.status).toBe(409);
    const consumedNewReqErr = (await consumedNewReqRes.json()) as {
      error: string;
      errorCategory: string;
      tokenState: string;
    };
    expect(consumedNewReqErr.error).toBe('DUPLICATE_PREDICTION');
    expect(consumedNewReqErr.errorCategory).toBe('step_already_consumed');
    expect(consumedNewReqErr.tokenState).toBe('consumed');

    const consumedNoReqRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: dir0,
          ownerId: 'idemp_tester',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(consumedNoReqRes.status).toBe(409);
    expect(((await consumedNoReqRes.json()) as { error: string }).error).toBe(
      'DUPLICATE_PREDICTION',
    );

    // 7. Unknown/fabricated stepToken -> 409 INVALID_STEP_TOKEN
    const invalidTokenRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: 'fabricated-token-xyz',
          direction: 'UP',
          ownerId: 'idemp_tester',
          predictionRequestId: 'req-invalid-token',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(invalidTokenRes.status).toBe(409);
    const invalidTokenErr = (await invalidTokenRes.json()) as {
      error: string;
      errorCategory: string;
      tokenState: string;
    };
    expect(invalidTokenErr.error).toBe('INVALID_STEP_TOKEN');
    expect(invalidTokenErr.errorCategory).toBe('invalid_step_token');
    expect(invalidTokenErr.tokenState).toBe('invalid');

    // 8. Active nextStepToken from step 0 remains completely intact and advances cleanly
    const step1Res = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: firstJson.nextStepToken,
          direction: 'UP',
          ownerId: 'idemp_tester',
          predictionRequestId: 'req-step-1',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(step1Res.status).toBe(200);
    const step1Json = TrainPredictResponseSchema.parse(await step1Res.json());
    expect(step1Json.stepSequence).toBe(2);
    expect(step1Json.stats.totalPredictions).toBe(2);
  });

  it('prevents multi-isolate stale memory cache divergence and resists KV eventual consistency lag', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'UP', 'UP']);

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => 1_700_300_000_000 },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'isolate_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());
    const sessionKey = `train:session:${startJson.sessionId}`;
    const step0KvJson = await kv.get(sessionKey);
    expect(step0KvJson).toBeTruthy();

    // Advance to step 1 (T1)
    const pred1Res = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: startJson.stepToken,
          direction: 'UP',
          ownerId: 'isolate_tester',
          predictionRequestId: 'iso-req-1',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(pred1Res.status).toBe(200);
    const pred1Json = TrainPredictResponseSchema.parse(await pred1Res.json());
    const step1KvJson = await kv.get(sessionKey);
    expect(step1KvJson).toBeTruthy();

    // Simulate stale memTrainSessions at step 0 in Isolate A while KV holds step 1 from Isolate B
    await kv.put(sessionKey, step0KvJson!);
    clearTrainMemoryStore();
    const warmStaleStatus = await app.fetch(
      new Request('https://proxy.test/api/train/session/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          ownerId: 'isolate_tester',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(warmStaleStatus.status).toBe(200);
    // Now memTrainSessions holds step 0; restore step 1 in KV
    await kv.put(sessionKey, step1KvJson!);

    // Predict using step 1 token (T1) -> must read newer KV state and succeed 200 without false 409!
    const pred2Res = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: pred1Json.nextStepToken,
          direction: 'UP',
          ownerId: 'isolate_tester',
          predictionRequestId: 'iso-req-2',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(pred2Res.status).toBe(200);
    const pred2Json = TrainPredictResponseSchema.parse(await pred2Res.json());
    expect(pred2Json.stepSequence).toBe(2);

    // Reverse: memTrainSessions is now at step 2 (T2), temporarily put older step 1 into KV (KV lag)
    await kv.put(sessionKey, step1KvJson!);
    const pred3Res = await app.fetch(
      new Request('https://proxy.test/api/train/session/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: startJson.sessionId,
          stepToken: pred2Json.nextStepToken,
          direction: 'UP',
          ownerId: 'isolate_tester',
          predictionRequestId: 'iso-req-3',
        }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(pred3Res.status).toBe(200);
    const pred3Json = TrainPredictResponseSchema.parse(await pred3Res.json());
    expect(pred3Json.stepSequence).toBe(3);
  });

  it('serializes concurrent near-simultaneous submissions to the same step safely', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'UP', 'UP']);

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => 1_700_300_000_000 },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'concurrent_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());

    // 1. Concurrent submissions with the SAME predictionRequestId -> both 200, single score increment
    const [sameA, sameB] = await Promise.all([
      app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken: startJson.stepToken,
            direction: 'UP',
            ownerId: 'concurrent_tester',
            predictionRequestId: 'race-same-id',
          }),
        }),
        { TAPCHECK_KV: kv },
      ),
      app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken: startJson.stepToken,
            direction: 'UP',
            ownerId: 'concurrent_tester',
            predictionRequestId: 'race-same-id',
          }),
        }),
        { TAPCHECK_KV: kv },
      ),
    ]);
    expect(sameA.status).toBe(200);
    expect(sameB.status).toBe(200);
    const sameJsonA = TrainPredictResponseSchema.parse(await sameA.json());
    const sameJsonB = TrainPredictResponseSchema.parse(await sameB.json());
    expect(sameJsonA.nextStepToken).toBe(sameJsonB.nextStepToken);
    expect(sameJsonA.stats.score).toBe(100);
    expect(sameJsonB.stats.score).toBe(100);
    expect(sameJsonA.stats.totalPredictions).toBe(1);
    expect([sameJsonA.idempotentReplay, sameJsonB.idempotentReplay].sort()).toEqual([
      false,
      true,
    ]);

    // 2. Concurrent submissions with DIFFERENT predictionRequestIds -> one 200, one 409 DUPLICATE_PREDICTION
    const [diffA, diffB] = await Promise.all([
      app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken: sameJsonA.nextStepToken,
            direction: 'UP',
            ownerId: 'concurrent_tester',
            predictionRequestId: 'race-diff-1',
          }),
        }),
        { TAPCHECK_KV: kv },
      ),
      app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken: sameJsonA.nextStepToken,
            direction: 'DOWN',
            ownerId: 'concurrent_tester',
            predictionRequestId: 'race-diff-2',
          }),
        }),
        { TAPCHECK_KV: kv },
      ),
    ]);
    const statuses = [diffA.status, diffB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const winnerRes = diffA.status === 200 ? diffA : diffB;
    const loserRes = diffA.status === 409 ? diffA : diffB;
    const winnerJson = TrainPredictResponseSchema.parse(await winnerRes.json());
    const loserErr = (await loserRes.json()) as { error: string; errorCategory: string };
    expect(loserErr.error).toBe('DUPLICATE_PREDICTION');
    expect(loserErr.errorCategory).toBe('step_already_consumed');
    expect(winnerJson.stats.totalPredictions).toBe(2);
    expect(winnerJson.stats.score).toBe(200);
  });

  it('recovers pending requests via POST /api/train/session/status, enforces auth/expiry, and emits safe structured logs', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(70, 1_700_000_000, 3600, 150, ['UP', 'DOWN', 'UP']);
    const secretToken = 'super-secret-alert-token-never-log';
    let currentNowMs = 1_700_300_000_000;

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({ [POOL_SOL]: solCandles }, { noTrending: true }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => currentNowMs },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Token': secretToken,
        },
        body: JSON.stringify({ ownerId: 'status_tester', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());

    const capturedLogs: string[] = [];
    const origInfo = console.info;
    console.info = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => String(a)).join(' '));
    };

    try {
      // 1. Before prediction is sent: status reports not_found + active stepToken
      const beforeStatusRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alert-Token': secretToken,
          },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            ownerId: 'status_tester',
            predictionRequestId: 'req-status-1',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(beforeStatusRes.status).toBe(200);
      const beforeStatusJson = TrainSessionStatusResponseSchema.parse(
        await beforeStatusRes.json(),
      );
      expect(beforeStatusJson.active).toBe(true);
      expect(beforeStatusJson.ended).toBe(false);
      expect(beforeStatusJson.requestStatus).toBe('not_found');
      expect(beforeStatusJson.predictionResult).toBeUndefined();
      expect(beforeStatusJson.stepToken).toBe(startJson.stepToken);
      expect(beforeStatusJson.stepSequence).toBe(0);
      expect(beforeStatusJson.precomputedIndicators?.rsi14).toHaveLength(50);

      // 2. Submit prediction then wipe isolate memory
      const predRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alert-Token': secretToken,
          },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken: startJson.stepToken,
            direction: 'UP',
            ownerId: 'status_tester',
            predictionRequestId: 'req-status-1',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(predRes.status).toBe(200);
      const predJson = TrainPredictResponseSchema.parse(await predRes.json());

      clearTrainMemoryStore();

      // 3. Status after cold isolate reset resolves requestStatus: 'completed' + stored result
      const afterStatusRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alert-Token': secretToken,
          },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            ownerId: 'status_tester',
            predictionRequestId: 'req-status-1',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(afterStatusRes.status).toBe(200);
      const afterStatusJson = TrainSessionStatusResponseSchema.parse(
        await afterStatusRes.json(),
      );
      expect(afterStatusJson.requestStatus).toBe('completed');
      expect(afterStatusJson.stepToken).toBe(predJson.nextStepToken);
      expect(afterStatusJson.stepSequence).toBe(1);
      expect(afterStatusJson.predictionResult?.idempotentReplay).toBe(true);
      expect(afterStatusJson.predictionResult?.stats.score).toBe(predJson.stats.score);
      expect(afterStatusJson.predictionResult?.nextStepToken).toBe(predJson.nextStepToken);

      // 4. Auth, cross-owner, missing, and expired checks on /api/train/session/status
      const unauthStatus = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: startJson.sessionId }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(unauthStatus.status).toBe(401);

      const forbiddenStatus = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alert-Token': secretToken,
          },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            ownerId: 'other_owner',
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(forbiddenStatus.status).toBe(403);

      const missingStatus = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: 'does-not-exist' }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(missingStatus.status).toBe(404);

      currentNowMs += (CACHE_TTLS.TRAIN_SESSION_TTL_SEC + 60) * 1000;
      const expiredStatus = await app.fetch(
        new Request('https://proxy.test/api/train/session/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alert-Token': secretToken,
          },
          body: JSON.stringify({ sessionId: startJson.sessionId }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(expiredStatus.status).toBe(410);

      // 5. Verify structured logs contain required fields and NEVER leak auth secrets
      const trainLogs = capturedLogs.filter(
        (line) => line.startsWith('[train:predict]') || line.startsWith('[train:status]'),
      );
      expect(trainLogs.length).toBeGreaterThanOrEqual(4);
      for (const line of trainLogs) {
        expect(line).not.toContain(secretToken);
        const jsonPart = line.slice(line.indexOf('{'));
        const parsed = JSON.parse(jsonPart) as Record<string, unknown>;
        expect(parsed).toHaveProperty('sessionId');
        expect(parsed).toHaveProperty('stepId');
        expect(parsed).toHaveProperty('stepSequence');
        expect(parsed).toHaveProperty('predictionRequestId');
        expect(parsed).toHaveProperty('tokenState');
        expect(parsed).toHaveProperty('outcome');
        expect(parsed).toHaveProperty('errorCategory');
      }
    } finally {
      console.info = origInfo;
    }
  });

  it('completes 54 consecutive predictions across 9 rounds with intermittent idempotent retries, cold resets, status checks, and rejected probes', async () => {
    const kv = createMockKv();
    const solCandles = makeOhlcvSeries(450, 1_700_000_000, 3600, 100, ['UP', 'UP', 'DOWN']);
    const jupCandles = makeOhlcvSeries(450, 1_701_000_000, 3600, 2.0, ['DOWN', 'UP']);
    const bonkCandles = makeOhlcvSeries(450, 1_702_000_000, 3600, 0.00002, ['UP', 'DOWN', 'UP']);

    const app = createApp({
      coingeckoOpts: {
        fetchFn: createTrainMockFetch({
          [POOL_SOL]: solCandles,
          [POOL_JUP]: jupCandles,
          [POOL_BONK]: bonkCandles,
        }),
        sleepFn: async () => undefined,
        randomFn: () => 0.5,
      },
      trainOpts: { nowFn: () => 1_700_500_000_000 },
    });

    const startRes = await app.fetch(
      new Request('https://proxy.test/api/train/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'marathon_idemp_user', timeframe: '1h' }),
      }),
      { TAPCHECK_KV: kv },
    );
    expect(startRes.status).toBe(201);
    const startJson = TrainSessionStartResponseSchema.parse(await startRes.json());

    let stepToken: string | null = startJson.stepToken;
    const consumedTokens: string[] = [];
    let expectedScore = 0;
    let expectedCombo = 0;
    let expectedCorrect = 0;
    let lastJson: ReturnType<typeof TrainPredictResponseSchema.parse> | null = null;

    for (let step = 0; step < 54; step += 1) {
      expect(stepToken).toBeTruthy();
      const requestId = `marathon-req-${step}`;
      const dir = step % 3 === 0 ? 'DOWN' : 'UP';

      const predRes = await app.fetch(
        new Request('https://proxy.test/api/train/session/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            stepToken,
            direction: dir,
            ownerId: 'marathon_idemp_user',
            predictionRequestId: requestId,
          }),
        }),
        { TAPCHECK_KV: kv },
      );
      expect(predRes.status).toBe(200);
      const predJson = TrainPredictResponseSchema.parse(await predRes.json());
      expect(predJson.idempotentReplay).toBe(false);
      expect(predJson.stepSequence).toBe(step + 1);
      expect(predJson.precomputedIndicators?.rsi14).toHaveLength(predJson.visibleCandles.length);

      if (predJson.correct) {
        expectedCorrect += 1;
        expectedCombo += 1;
      } else {
        expectedCombo = 0;
      }
      expectedScore += predJson.pointsAwarded;
      expect(predJson.stats.score).toBe(expectedScore);
      expect(predJson.stats.combo).toBe(expectedCombo);
      expect(predJson.stats.totalPredictions).toBe(step + 1);
      expect(predJson.stats.correctPredictions).toBe(expectedCorrect);

      consumedTokens.push(stepToken!);

      // Every 5th step: cold isolate reset + idempotent retry
      if ((step + 1) % 5 === 0) {
        clearTrainMemoryStore();
        const retryRes = await app.fetch(
          new Request('https://proxy.test/api/train/session/predict', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: startJson.sessionId,
              stepToken,
              direction: dir,
              ownerId: 'marathon_idemp_user',
              predictionRequestId: requestId,
            }),
          }),
          { TAPCHECK_KV: kv },
        );
        expect(retryRes.status).toBe(200);
        const retryJson = TrainPredictResponseSchema.parse(await retryRes.json());
        expect(retryJson.idempotentReplay).toBe(true);
        expect(retryJson.stats.score).toBe(expectedScore);
        expect(retryJson.nextStepToken).toBe(predJson.nextStepToken);
      }

      // Every 10th step: status recovery check
      if ((step + 1) % 10 === 0) {
        const statusRes = await app.fetch(
          new Request('https://proxy.test/api/train/session/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: startJson.sessionId,
              ownerId: 'marathon_idemp_user',
              predictionRequestId: requestId,
            }),
          }),
          { TAPCHECK_KV: kv },
        );
        expect(statusRes.status).toBe(200);
        const statusJson = TrainSessionStatusResponseSchema.parse(await statusRes.json());
        expect(statusJson.requestStatus).toBe('completed');
        expect(statusJson.stepToken).toBe(predJson.nextStepToken);
        expect(statusJson.stepSequence).toBe(step + 1);
        expect(statusJson.stats.score).toBe(expectedScore);
      }

      // Every 15th step: probe with invalid token and previously consumed token + new requestId
      if ((step + 1) % 15 === 0) {
        const invalidProbe = await app.fetch(
          new Request('https://proxy.test/api/train/session/predict', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: startJson.sessionId,
              stepToken: 'bad-token-probe',
              direction: 'UP',
              ownerId: 'marathon_idemp_user',
              predictionRequestId: `bad-probe-${step}`,
            }),
          }),
          { TAPCHECK_KV: kv },
        );
        expect(invalidProbe.status).toBe(409);
        expect(((await invalidProbe.json()) as { error: string }).error).toBe(
          'INVALID_STEP_TOKEN',
        );

        const staleConsumedProbe = await app.fetch(
          new Request('https://proxy.test/api/train/session/predict', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: startJson.sessionId,
              stepToken: consumedTokens[0],
              direction: 'UP',
              ownerId: 'marathon_idemp_user',
              predictionRequestId: `stale-probe-${step}`,
            }),
          }),
          { TAPCHECK_KV: kv },
        );
        expect(staleConsumedProbe.status).toBe(409);
        expect(((await staleConsumedProbe.json()) as { error: string }).error).toBe(
          'DUPLICATE_PREDICTION',
        );
      }

      stepToken = predJson.nextStepToken;
      lastJson = predJson;
    }

    expect(lastJson?.stats.totalPredictions).toBe(54);
    expect(lastJson?.roundsCompleted).toBe(9);
    expect(lastJson?.stats.score).toBe(expectedScore);
  });
});
