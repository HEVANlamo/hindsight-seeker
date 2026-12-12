import { beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  isValidSolanaAddress,
  type TokenAuditResponse,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import {
  cacheGet,
  cacheSet,
  cacheSetWithStale,
  clearMemoryCache,
} from '../src/services/cache';
import { getTokenAuditCacheKey } from '../src/services/coingecko';
import {
  OPPORTUNITIES_CACHE_KEY,
  TRACKED_OPPORTUNITY_TOKENS,
  getTrackedOpportunities,
  rankOpportunityItems,
  type OpportunityItem,
} from '../src/services/opportunities';
import { RateLimitError, type Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

function makeStubAudit(
  mint: string,
  symbol: string,
  opts: {
    priceUsd?: number | null;
    priceChange24hPct?: number | null;
    action?: 'HOLD' | 'WAIT_NO_EDGE' | 'SCALE_OUT' | 'TAKE_PROFIT' | 'STOP_LOSS_RISK';
    dropProb4hPct?: number;
    dropProb24hPct?: number;
    upsideProb24hPct?: number;
    tp1Usd?: number;
    slUsd?: number;
    safetyCapApplied?: boolean;
    safetyCapReason?: string;
    criticalRiskFlag?: boolean;
    exit1kSlippagePct?: number;
    workstreamVerdict?: 'STRONG_BUY' | 'BUY' | 'WAIT' | 'SELL' | 'AVOID';
    workstreamConfidencePct?: number;
    workstreamRewardRiskRatio?: number;
    workstreamCostPct?: number;
    workstreamThesis?: string;
  } = {},
): TokenAuditResponse {
  const priceUsd = opts.priceUsd === undefined ? 1.5 : opts.priceUsd;
  const action = opts.action ?? 'HOLD';
  const exitSlippage = opts.exit1kSlippagePct ?? 0.4;
  const forecastBase: Record<string, unknown> = {
    available: true,
    mint,
    evaluatedAt: '2026-12-12T12:00:00.000Z',
    currentPriceUsd: priceUsd,
    dropProb4hPct: opts.dropProb4hPct ?? 18,
    dropProb12hPct: 24,
    dropProb24hPct: opts.dropProb24hPct ?? 26,
    upsideProb24hPct: opts.upsideProb24hPct ?? 64,
    modelBreakdown: {
      cnnDrop24hPct: opts.dropProb24hPct ?? 26,
      lgbmDrop24hPct: opts.dropProb24hPct ?? 26,
      analogDrop24hPct: opts.dropProb24hPct ?? 26,
      agreementCount: 3,
      agreementLabel: '3/3 aligned',
      convictionTier: 'HIGH',
    },
    analogSummary: null,
    action,
    takeProfitZone:
      priceUsd && priceUsd > 0
        ? {
            tp1Usd: opts.tp1Usd ?? Number((priceUsd * 1.18).toFixed(4)),
            tp2Usd: Number((priceUsd * 1.32).toFixed(4)),
            tp1Pct: 18,
            tp2Pct: 32,
          }
        : null,
    stopLossZone:
      priceUsd && priceUsd > 0
        ? {
            slUsd: opts.slUsd ?? Number((priceUsd * 0.92).toFixed(4)),
            slPct: 8,
          }
        : null,
    plainSummary: 'Plain summary for audit.',
    safetyCapApplied: opts.safetyCapApplied ?? false,
    ...(opts.safetyCapReason ? { safetyCapReason: opts.safetyCapReason } : {}),
    receiptSha256: 'a'.repeat(64),
  };

  if (opts.workstreamVerdict) {
    forecastBase.verdict = opts.workstreamVerdict;
  }
  if (opts.workstreamConfidencePct !== undefined) {
    forecastBase.confidencePct = opts.workstreamConfidencePct;
  }
  if (opts.workstreamRewardRiskRatio !== undefined) {
    forecastBase.rewardRiskRatio = opts.workstreamRewardRiskRatio;
  }
  if (opts.workstreamCostPct !== undefined) {
    forecastBase.estTradingCostPct = opts.workstreamCostPct;
  }
  if (opts.workstreamThesis !== undefined) {
    forecastBase.thesisSentence = opts.workstreamThesis;
  }

  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name: `${symbol} Token`,
      symbol,
      decimals: 6,
      imageUrl: `https://example.com/${symbol.toLowerCase()}.png`,
      priceUsd,
      fdvUsd: 100_000_000,
      marketCapUsd: 100_000_000,
      volume24hUsd: 5_000_000,
      priceChange24hPct: opts.priceChange24hPct ?? 4.2,
      coingeckoCoinId: null,
    },
    primaryPool: {
      address: mint,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 2_000_000,
      volume24hUsd: 5_000_000,
      priceUsd,
      priceChange24hPct: opts.priceChange24hPct ?? 4.2,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 8000,
      h1Buys: 120,
      h1Sells: 80,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: false, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 88 },
    jupiterSpread: { available: true, deviationBps: 10, jupiterImpliedPriceUsd: priceUsd },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: Number((1000 * (1 - exitSlippage / 100)).toFixed(2)),
      exitSlippagePct: exitSlippage,
      exitLossUsd: Number(((1000 * exitSlippage) / 100).toFixed(2)),
      priceImpactPct: exitSlippage,
      exit1kSlippagePct: exitSlippage,
    },
    riskScore: {
      totalScore: 85,
      overallStatus: 'SAFE',
      isPartial: false,
      availableMaxScore: 100,
      rawScore: 85,
      factors: [
        { id: 'liquidity_depth', label: 'Liquidity', score: 22, maxScore: 25, available: true, status: 'SAFE', rawMetric: '$2M', explanation: 'Deep' },
        { id: 'holder_concentration', label: 'Holders', score: 18, maxScore: 25, available: true, status: 'SAFE', rawMetric: '15%', explanation: 'Spread' },
        { id: 'token_security', label: 'Security', score: 20, maxScore: 20, available: true, status: 'SAFE', rawMetric: 'Revoked', explanation: 'Clean' },
        { id: 'pool_age_sell_pressure', label: 'Age', score: 12, maxScore: 15, available: true, status: 'SAFE', rawMetric: '8000h', explanation: 'Established' },
        { id: 'market_integrity', label: 'Integrity', score: 13, maxScore: 15, available: true, status: 'SAFE', rawMetric: '10 bps', explanation: 'Tight' },
      ],
    },
    rugCheck: {
      available: true,
      mint,
      rugScore: 10,
      rugScoreNormalized: 90,
      lpLockedPct: 99,
      lpBurned: true,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      insiderRiskFlag: false,
      criticalRiskFlag: opts.criticalRiskFlag ?? false,
      topRiskFlags: opts.criticalRiskFlag ? ['Critical mint authority'] : [],
    },
    ensembleForecast: forecastBase as TokenAuditResponse['ensembleForecast'],
    dataSource: 'geckoterminal_public',
    cached: false,
    fetchedAt: '2026-12-12T12:00:00.000Z',
    warnings: [],
  };
}

describe('GET /api/opportunities & rate-limit-safe KV service', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  it('defines 12 valid, unique core liquid Solana mints', () => {
    expect(TRACKED_OPPORTUNITY_TOKENS).toHaveLength(12);
    const mints = TRACKED_OPPORTUNITY_TOKENS.map((t) => t.mint);
    expect(new Set(mints).size).toBe(12);
    for (const token of TRACKED_OPPORTUNITY_TOKENS) {
      expect(isValidSolanaAddress(token.mint)).toBe(true);
    }
  });

  it('serves cached opportunities:solana:v1 without invoking any token audits', async () => {
    const kv = createMockKv();
    const cachedPayload = {
      updatedAt: '2026-12-12T12:00:00.000Z',
      cached: false,
      items: [
        {
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          name: 'Solana',
          imageUrl: null,
          priceUsd: 185.5,
          priceChange24hPct: 5.2,
          verdict: 'STRONG_BUY' as const,
          verdictLabel: 'STRONG BUY',
          confidencePct: 81,
          rewardRiskRatio: 2.3,
          estTradingCostPct: 0.12,
          thesisSentence: 'SOL shows aligned trend and strong buyer flow.',
          cachedAt: '2026-12-12T12:00:00.000Z',
          stale: false,
        },
      ],
    };
    await cacheSet(OPPORTUNITIES_CACHE_KEY, cachedPayload, 180, kv);

    let auditCalls = 0;
    const res = await getTrackedOpportunities(
      { TAPCHECK_KV: kv },
      {
        getTokenAuditFn: async () => {
          auditCalls += 1;
          return makeStubAudit(SAMPLE_MINTS.SOL, 'SOL');
        },
      },
    );

    expect(auditCalls).toBe(0);
    expect(res.cached).toBe(true);
    expect(res.items).toEqual(cachedPayload.items);
  });

  it('prevents 429 fan-out storms by capping uncached refreshes, aborting on RateLimitError, and never fabricating prices', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const calls: string[] = [];

    // Default maxUncachedRefreshes = 2 across 12 uncached tokens
    const first = await getTrackedOpportunities(env, {
      getTokenAuditFn: async (mint) => {
        calls.push(mint);
        const token = TRACKED_OPPORTUNITY_TOKENS.find((t) => t.mint === mint)!;
        return makeStubAudit(mint, token.symbol, { priceUsd: 10.5 });
      },
    });

    expect(calls).toHaveLength(2);
    expect(first.cached).toBe(false);
    expect(first.items).toHaveLength(12);

    const liveItems = first.items.filter((item) => !item.stale);
    const pendingItems = first.items.filter((item) => item.stale);
    expect(liveItems).toHaveLength(2);
    expect(pendingItems).toHaveLength(10);
    for (const pending of pendingItems) {
      expect(pending.priceUsd).toBeNull();
      expect(pending.verdict).toBe('WAIT');
      expect(pending.confidencePct).toBe(0);
    }

    // Now test RateLimitError early-stop with a larger refresh budget
    clearMemoryCache();
    const kv2 = createMockKv();
    let attemptCount = 0;
    const rateLimitedResult = await getTrackedOpportunities(
      { TAPCHECK_KV: kv2 },
      {
        maxUncachedRefreshes: 12,
        maxConcurrency: 1,
        getTokenAuditFn: async () => {
          attemptCount += 1;
          throw new RateLimitError(5);
        },
      },
    );

    expect(attemptCount).toBe(1);
    expect(rateLimitedResult.items.every((i) => i.priceUsd === null && i.stale && i.verdict === 'WAIT')).toBe(true);
    // Outage result with 0 audits must not overwrite cache
    expect(await cacheGet(OPPORTUNITIES_CACHE_KEY, kv2)).toBeNull();
  });

  it('falls back to stale opportunities:solana:v1 when all live refreshes fail and no cached audits exist', async () => {
    const kv = createMockKv();
    const nowMs = Date.parse('2026-12-12T12:10:00.000Z');
    const stalePayload = {
      updatedAt: '2026-12-12T11:55:00.000Z',
      cached: false,
      items: [
        {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          imageUrl: null,
          priceUsd: 0.92,
          priceChange24hPct: 3.1,
          verdict: 'BUY' as const,
          verdictLabel: 'BUY',
          confidencePct: 68,
          rewardRiskRatio: 1.5,
          estTradingCostPct: 0.25,
          thesisSentence: 'JUP holds constructive buyer momentum.',
          cachedAt: '2026-12-12T11:55:00.000Z',
          stale: false,
        },
      ],
    };
    await cacheSetWithStale(OPPORTUNITIES_CACHE_KEY, stalePayload, 60, kv, nowMs - 120_000, 900);

    const result = await getTrackedOpportunities(
      { TAPCHECK_KV: kv },
      {
        nowFn: () => nowMs,
        maxUncachedRefreshes: 2,
        getTokenAuditFn: async () => {
          throw new Error('upstream down');
        },
      },
    );

    expect(result.cached).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].stale).toBe(true);
    expect(result.items[0].priceUsd).toBe(0.92);
  });

  it('supports Workstream 1 native verdicts & legacy ensembleForecast adapters and ranks all 5 verdicts deterministically', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const nowMs = Date.parse('2026-12-12T12:00:00.000Z');

    const tokens = TRACKED_OPPORTUNITY_TOKENS.slice(0, 5);
    const [t0, t1, t2, t3, t4] = tokens;

    // Seed KV audit cache directly: 0 upstream fetches needed
    await cacheSet(
      getTokenAuditCacheKey('keyless_fallback', t0.mint),
      makeStubAudit(t0.mint, t0.symbol, {
        // Legacy HOLD with >=1.6x R:R & >=58% upside -> STRONG_BUY
        action: 'HOLD',
        upsideProb24hPct: 66,
        dropProb24hPct: 24,
        priceUsd: 100,
        tp1Usd: 120,
        slUsd: 90, // R:R = 2.0
        exit1kSlippagePct: 0.15,
      }),
      180,
      kv,
      nowMs,
    );
    await cacheSet(
      getTokenAuditCacheKey('keyless_fallback', t1.mint),
      makeStubAudit(t1.mint, t1.symbol, {
        // Workstream 1 native BUY
        workstreamVerdict: 'BUY',
        workstreamConfidencePct: 71,
        workstreamRewardRiskRatio: 1.45,
        workstreamCostPct: 0.3,
        workstreamThesis: 'Constructive trend with moderate buyer support.',
      }),
      180,
      kv,
      nowMs,
    );
    await cacheSet(
      getTokenAuditCacheKey('keyless_fallback', t2.mint),
      makeStubAudit(t2.mint, t2.symbol, {
        // Legacy WAIT_NO_EDGE -> WAIT
        action: 'WAIT_NO_EDGE',
        upsideProb24hPct: 45,
        dropProb24hPct: 44,
      }),
      180,
      kv,
      nowMs,
    );
    await cacheSet(
      getTokenAuditCacheKey('keyless_fallback', t3.mint),
      makeStubAudit(t3.mint, t3.symbol, {
        // Legacy SCALE_OUT -> SELL
        action: 'SCALE_OUT',
        dropProb24hPct: 62,
        upsideProb24hPct: 25,
      }),
      180,
      kv,
      nowMs,
    );
    await cacheSet(
      getTokenAuditCacheKey('keyless_fallback', t4.mint),
      makeStubAudit(t4.mint, t4.symbol, {
        // Critical safety / >3% cost -> AVOID
        action: 'HOLD',
        criticalRiskFlag: true,
        exit1kSlippagePct: 4.5,
      }),
      180,
      kv,
      nowMs,
    );

    let fetchCount = 0;
    const response = await getTrackedOpportunities(env, {
      tokens,
      nowFn: () => nowMs,
      getTokenAuditFn: async () => {
        fetchCount += 1;
        return makeStubAudit(t0.mint, t0.symbol);
      },
    });

    expect(fetchCount).toBe(0);
    expect(response.items.map((i) => i.verdict)).toEqual([
      'STRONG_BUY',
      'BUY',
      'SELL',
      'WAIT',
      'AVOID',
    ]);
    expect(response.items[0].verdictLabel).toBe('STRONG BUY');
    expect(response.items[0].rewardRiskRatio).toBe(2);
    expect(response.items[1].thesisSentence).toBe('Constructive trend with moderate buyer support.');
    expect(response.items[1].confidencePct).toBe(71);
    expect(response.items[4].verdictLabel).toBe('AVOID');

    // Verify ranking tie-breaking by confidencePct & rewardRiskRatio
    const tieBroken = rankOpportunityItems([
      { ...response.items[1], symbol: 'AAA', confidencePct: 62, rewardRiskRatio: 1.3 },
      { ...response.items[1], symbol: 'BBB', confidencePct: 78, rewardRiskRatio: 1.2 },
    ] as OpportunityItem[]);
    expect(tieBroken.map((i) => i.symbol)).toEqual(['BBB', 'AAA']);
  });

  it('serves GET /api/opportunities via Hono app with Cache-Control header and zero leaked secrets', async () => {
    const kv = createMockKv();
    const secretKey = 'secret-coingecko-never-exposed';
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: secretKey,
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      opportunitiesOpts: {
        tokens: TRACKED_OPPORTUNITY_TOKENS.slice(0, 2),
        maxUncachedRefreshes: 2,
        getTokenAuditFn: async (mint) => {
          const tok = TRACKED_OPPORTUNITY_TOKENS.find((t) => t.mint === mint)!;
          return makeStubAudit(mint, tok.symbol, {
            workstreamVerdict: tok.symbol === 'SOL' ? 'STRONG_BUY' : 'SELL',
            workstreamConfidencePct: tok.symbol === 'SOL' ? 84 : 72,
            workstreamRewardRiskRatio: tok.symbol === 'SOL' ? 2.1 : 0.8,
            workstreamCostPct: 0.15,
            workstreamThesis:
              tok.symbol === 'SOL'
                ? 'Uptrend intact with broad buyer support.'
                : 'Downside pressure rising near resistance.',
          });
        },
      },
    });

    const res = await app.request('http://localhost/api/opportunities', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=60, stale-while-revalidate=180',
    );
    const text = await res.text();
    expect(text).not.toContain(secretKey);

    const json = JSON.parse(text) as {
      updatedAt: string;
      cached: boolean;
      items: OpportunityItem[];
    };
    expect(json.cached).toBe(false);
    expect(json.items).toHaveLength(2);
    expect(json.items[0].symbol).toBe('SOL');
    expect(json.items[0].verdict).toBe('STRONG_BUY');
    expect(json.items[1].symbol).toBe('JUP');
    expect(json.items[1].verdict).toBe('SELL');

    // Second request hits KV cache
    const res2 = await app.request('http://localhost/api/opportunities', {}, env);
    expect(res2.status).toBe(200);
    const json2 = (await res2.json()) as { cached: boolean; items: OpportunityItem[] };
    expect(json2.cached).toBe(true);
    expect(json2.items).toEqual(json.items);

    // Ensure non-200 paths do not depend on jupiter network calls
    void jsonResponse;
  });
});
