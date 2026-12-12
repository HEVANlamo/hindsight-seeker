import { describe, expect, it, beforeEach } from 'vitest';
import {
  SAMPLE_MINTS,
  TrackRecordResponseSchema,
  sha256Hex as sharedSha256Hex,
  type TokenAuditResponse,
} from '@tapcheck/shared';
import { createApp, runScheduledMaintenance } from '../src/index';
import {
  clearAlertsMemoryStore,
  createWalletAlert,
  evaluateActiveAlertsAndPush,
  formatAlertNotification,
  registerPushToken,
} from '../src/services/alerts';
import { clearMemoryCache } from '../src/services/cache';
import {
  WIF_MINT,
  buildPredictionReceiptHash,
  clearTrackRecordMemoryStore,
  evaluatePredictionHorizon,
  getTrackRecord,
  gradePendingPredictions,
  lockPrediction,
  lockScheduledPredictions,
  recordUserPrediction,
  sha256Hex as trackRecordSha256Hex,
} from '../src/services/trackRecord';
import { AppError, type Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const WALLET_A = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const WALLET_B = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL';
const EXPO_TOKEN = 'ExponentPushToken[tapcheck-seeker-test-123]';
const MOCK_MEMO_SIG =
  '5xJ7Z8vYk8K3V5pN4qT2R8wM6nL1xB9cD4fG7hJ2kL5mN8pQ3rS6tU9vW2xY5zA8bC1dE4fG7hJ2kL5mN8pQ3';

function buildMockAuditForRecord(
  mint: string,
  opts: {
    found?: boolean;
    symbol?: string;
    priceUsd?: number | null;
    poolPriceUsd?: number | null;
    forecastAvailable?: boolean;
    action?: 'HOLD' | 'WAIT_NO_EDGE' | 'SCALE_OUT' | 'TAKE_PROFIT' | 'STOP_LOSS_RISK';
    dropProb4hPct?: number;
    dropProb24hPct?: number;
    upsideProb24hPct?: number;
    agreementCount?: number;
    convictionTier?: 'HIGH' | 'MEDIUM' | 'LOW_NO_EDGE';
    tp1Usd?: number | null;
    slUsd?: number | null;
    safetyCapApplied?: boolean;
  } = {},
): TokenAuditResponse {
  const priceUsd = opts.priceUsd === undefined ? 0.62 : opts.priceUsd;
  const poolPriceUsd = opts.poolPriceUsd === undefined ? priceUsd : opts.poolPriceUsd;
  const symbol = opts.symbol ?? 'JUP';
  return {
    mint,
    found: opts.found ?? true,
    pooled: true,
    token: {
      name: `${symbol} Token`,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd,
      fdvUsd: null,
      marketCapUsd: null,
      volume24hUsd: 1_000_000,
      priceChange24hPct: 2.5,
      coingeckoCoinId: null,
    },
    primaryPool:
      poolPriceUsd === null
        ? null
        : {
            address: mint,
            name: `${symbol} / USDC`,
            dexId: 'raydium',
            reserveUsd: 1_000_000,
            volume24hUsd: 500_000,
            priceUsd: poolPriceUsd,
            priceChange24hPct: 2.5,
            createdAt: '2024-01-01T00:00:00Z',
            poolAgeHours: 5000,
            h1Buys: 50,
            h1Sells: 40,
            baseTokenAddress: mint,
            quoteTokenAddress: SAMPLE_MINTS.USDC,
          },
    pools: [],
    ohlcvHourly: { available: true, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 85 },
    jupiterSpread: { available: false, deviationBps: null, jupiterImpliedPriceUsd: null },
    exitReality: {
      available: false,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
    },
    riskScore: {
      totalScore: 80,
      overallStatus: 'SAFE',
      isPartial: false,
      availableMaxScore: 100,
      rawScore: 80,
      factors: [
        { id: 'liquidity_depth', label: 'Liquidity', score: 20, maxScore: 25, available: true, status: 'SAFE', rawMetric: '$1M', explanation: 'ok' },
        { id: 'holder_concentration', label: 'Holders', score: 15, maxScore: 20, available: true, status: 'SAFE', rawMetric: '20%', explanation: 'ok' },
        { id: 'token_security', label: 'Security', score: 20, maxScore: 20, available: true, status: 'SAFE', rawMetric: 'ok', explanation: 'ok' },
        { id: 'pool_age_sell_pressure', label: 'Age', score: 15, maxScore: 20, available: true, status: 'SAFE', rawMetric: 'old', explanation: 'ok' },
        { id: 'market_integrity', label: 'Market', score: 10, maxScore: 15, available: true, status: 'SAFE', rawMetric: 'ok', explanation: 'ok' },
      ],
    },
    ensembleForecast: {
      available: opts.forecastAvailable ?? true,
      mint,
      evaluatedAt: '2026-12-05T12:00:00.000Z',
      currentPriceUsd: poolPriceUsd ?? priceUsd,
      dropProb4hPct: opts.dropProb4hPct ?? 58,
      dropProb12hPct: 60,
      dropProb24hPct: opts.dropProb24hPct ?? 63,
      upsideProb24hPct: opts.upsideProb24hPct ?? 29,
      modelBreakdown: {
        cnnDrop24hPct: 61,
        lgbmDrop24hPct: 63,
        analogDrop24hPct: 65,
        agreementCount: opts.agreementCount ?? 2,
        agreementLabel: '2/3 signals see downside pressure',
        convictionTier: opts.convictionTier ?? 'MEDIUM',
      },
      analogSummary: null,
      action: opts.action ?? 'SCALE_OUT',
      takeProfitZone: { tp1Usd: opts.tp1Usd ?? 0.67, tp2Usd: 0.72, tp1Pct: 8, tp2Pct: 16 },
      stopLossZone: { slUsd: opts.slUsd ?? 0.58, slPct: 6.45 },
      plainSummary: 'Authoritative audit forecast.',
      safetyCapApplied: opts.safetyCapApplied ?? false,
      receiptSha256: 'b'.repeat(64),
    },
    dataSource: 'geckoterminal_public',
    cached: false,
    fetchedAt: '2026-12-05T12:00:00.000Z',
    warnings: [],
  };
}

describe('Track Record Ledger & Auto-Grading', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearAlertsMemoryStore();
    clearTrackRecordMemoryStore();
  });

  it('locks predictions with deterministic SHA-256 receipt and grades 4h/24h HIT & MISS against live spot prices', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-01T00:00:00.000Z');

    // Bearish exit signal on JUP at $1.00
    const bearishLocked = await lockPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        entryPriceUsd: 1.0,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 68,
        dropProb24hPct: 74,
        upsideProb24hPct: 22,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 1.08,
        slUsd: 0.94,
      },
      env,
      { nowFn: () => t0 },
    );

    expect(bearishLocked.status).toBe('LOCKED');
    expect(bearishLocked.receiptSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(bearishLocked.grade4h).toBeNull();
    expect(bearishLocked.grade24h).toBeNull();

    // Bullish HOLD signal on BONK at $0.000020
    const holdLocked = await lockPrediction(
      {
        mint: SAMPLE_MINTS.BONK,
        symbol: 'BONK',
        entryPriceUsd: 0.00002,
        action: 'HOLD',
        dropProb4hPct: 28,
        dropProb24hPct: 32,
        upsideProb24hPct: 64,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.000023,
        slUsd: 0.000018,
      },
      env,
      { nowFn: () => t0 },
    );

    // Neutral WAIT_NO_EDGE signal on SOL (should grade NEUTRAL without inflating win rate)
    await lockPrediction(
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        entryPriceUsd: 150,
        action: 'WAIT_NO_EDGE',
        dropProb4hPct: 49,
        dropProb24hPct: 50,
        upsideProb24hPct: 48,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
        tp1Usd: 160,
        slUsd: 142,
      },
      env,
      { nowFn: () => t0 },
    );

    // Step forward 4h + 5m: JUP dropped -3% (HIT), BONK dropped -5% (MISS), SOL unchanged (NEUTRAL)
    const t4h = t0 + 4 * 3600_000 + 300_000;
    const fetchAt4h: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '0.97', decimals: 6, symbol: 'JUP' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.BONK}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '0.000019', decimals: 5, symbol: 'BONK' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '150.5', decimals: 9, symbol: 'SOL' } } });
      }
      return jsonResponse({}, 404);
    };

    const grade4hRes = await gradePendingPredictions(env, {
      fetchFn: fetchAt4h,
      sleepFn: async () => undefined,
      nowFn: () => t4h,
    });
    expect(grade4hRes.graded4hCount).toBe(3);
    expect(grade4hRes.graded24hCount).toBe(0);

    const jupAfter4h = grade4hRes.entries.find((e) => e.id === bearishLocked.id);
    const bonkAfter4h = grade4hRes.entries.find((e) => e.id === holdLocked.id);
    expect(jupAfter4h?.status).toBe('PARTIAL');
    expect(jupAfter4h?.grade4h?.grade).toBe('HIT');
    expect(jupAfter4h?.grade4h?.realizedPct).toBe(-3);
    expect(bonkAfter4h?.grade4h?.grade).toBe('MISS');
    expect(bonkAfter4h?.grade4h?.realizedPct).toBe(-5);

    clearMemoryCache();

    // Step forward 24h + 5m: JUP bounced back to +1% (24h MISS), BONK rallied +10% (24h HIT)
    const t24h = t0 + 24 * 3600_000 + 300_000;
    const fetchAt24h: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '1.01', decimals: 6, symbol: 'JUP' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.BONK}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '0.000022', decimals: 5, symbol: 'BONK' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '155', decimals: 9, symbol: 'SOL' } } });
      }
      return jsonResponse({}, 404);
    };

    const grade24hRes = await gradePendingPredictions(env, {
      fetchFn: fetchAt24h,
      sleepFn: async () => undefined,
      nowFn: () => t24h,
    });
    expect(grade24hRes.graded24hCount).toBe(3);

    const summary = await getTrackRecord(env, { nowFn: () => t24h, autoSeedIfEmpty: false });
    expect(TrackRecordResponseSchema.safeParse(summary).success).toBe(true);
    expect(summary.totalLocked).toBe(3);
    // WAIT_NO_EDGE is NEUTRAL and excluded from directional win rate denominator
    expect(summary.graded4hCount).toBe(2);
    expect(summary.graded24hCount).toBe(2);
    expect(summary.hits4h).toBe(1);
    expect(summary.hits24h).toBe(1);
    expect(summary.winRate4hPct).toBe(50);
    expect(summary.winRate24hPct).toBe(50);
    expect(summary.overallWinRatePct).toBe(50);
  });

  it('strips unverified memoTxSignature on initial create and deduplicates verified entryId memo attachments', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const getTokenAuditFn = async (mint: string) => buildMockAuditForRecord(mint);

    const created = await recordUserPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        walletAddress: WALLET_A,
        entryPriceUsd: 0.62,
        action: 'SCALE_OUT',
        dropProb4hPct: 58,
        dropProb24hPct: 63,
        upsideProb24hPct: 29,
        agreementCount: 2,
        convictionTier: 'MEDIUM',
        tp1Usd: 0.67,
        slUsd: 0.58,
        memoTxSignature: MOCK_MEMO_SIG,
      },
      env,
      { getTokenAuditFn },
    );

    expect(created.ok).toBe(true);
    expect(created.entry.memoTxSignature).toBeNull();
    expect(created.entry.memoCluster).toBeNull();
    expect(created.entry.walletAddress).toBe(WALLET_A);
    expect(created.trackRecord.totalLocked).toBe(1);

    const firstAttach = await recordUserPrediction(
      {
        entryId: created.entry.id,
        mint: SAMPLE_MINTS.JUP,
        walletAddress: WALLET_A,
        memoTxSignature: MOCK_MEMO_SIG,
        memoCluster: 'devnet',
      },
      env,
      { verifyMemoTxFn: async () => ({ verified: true }) },
    );

    expect(firstAttach.entry.id).toBe(created.entry.id);
    expect(firstAttach.entry.memoTxSignature).toBe(MOCK_MEMO_SIG);
    expect(firstAttach.entry.memoCluster).toBe('devnet');
    expect(firstAttach.trackRecord.totalLocked).toBe(1);

    const secondAttach = await recordUserPrediction(
      {
        entryId: created.entry.id,
        mint: SAMPLE_MINTS.JUP,
        walletAddress: WALLET_A,
        memoTxSignature: MOCK_MEMO_SIG,
        memoCluster: 'devnet',
      },
      env,
      { verifyMemoTxFn: async () => ({ verified: true }) },
    );

    expect(secondAttach.entry.id).toBe(created.entry.id);
    expect(secondAttach.entry.memoTxSignature).toBe(MOCK_MEMO_SIG);
    expect(secondAttach.trackRecord.totalLocked).toBe(1);
  });

  it('ignores spoofed client prediction fields, recomputes authoritative server audit + canonical receiptSha256, and stores memoCluster', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-10T10:00:00.000Z');
    const getTokenAuditFn = async (mint: string) =>
      buildMockAuditForRecord(mint, {
        symbol: 'JUP',
        poolPriceUsd: 0.84,
        priceUsd: 0.85,
        action: 'HOLD',
        dropProb4hPct: 18.25,
        dropProb24hPct: 24.5,
        upsideProb24hPct: 61.75,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.96,
        slUsd: 0.77,
      });

    const recorded = await recordUserPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'SPOOF',
        walletAddress: WALLET_A,
        entryPriceUsd: 999999,
        action: 'STOP_LOSS_RISK',
        dropProb4hPct: 99,
        dropProb24hPct: 99,
        upsideProb24hPct: 1,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
        tp1Usd: 123456,
        slUsd: 1,
        receiptSha256: 'deadbeef'.repeat(8),
        memoTxSignature: MOCK_MEMO_SIG,
        memoCluster: 'mainnet-beta',
      },
      env,
      { nowFn: () => t0, getTokenAuditFn },
    );

    expect(recorded.entry.symbol).toBe('JUP');
    expect(recorded.entry.entryPriceUsd).toBe(0.84);
    expect(recorded.entry.action).toBe('HOLD');
    expect(recorded.entry.dropProb4hPct).toBe(18.25);
    expect(recorded.entry.dropProb24hPct).toBe(24.5);
    expect(recorded.entry.upsideProb24hPct).toBe(61.75);
    expect(recorded.entry.agreementCount).toBe(3);
    expect(recorded.entry.convictionTier).toBe('HIGH');
    expect(recorded.entry.tp1Usd).toBe(0.96);
    expect(recorded.entry.slUsd).toBe(0.77);
    expect(recorded.entry.memoTxSignature).toBeNull();
    expect(recorded.entry.memoCluster).toBeNull();

    const expectedReceipt = buildPredictionReceiptHash({
      mint: SAMPLE_MINTS.JUP,
      lockedAt: new Date(t0).toISOString(),
      entryPriceUsd: 0.84,
      action: 'HOLD',
      dropProb4hPct: 18.25,
      dropProb24hPct: 24.5,
      upsideProb24hPct: 61.75,
    });
    expect(recorded.entry.receiptSha256).toBe(expectedReceipt);
    expect(recorded.entry.receiptSha256).not.toBe('deadbeef'.repeat(8));

    // When memoTxSignature & memoCluster are omitted, memoCluster defaults to null
    const noMemo = await recordUserPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        entryPriceUsd: 0.84,
        action: 'HOLD',
        dropProb4hPct: 20,
        dropProb24hPct: 20,
        upsideProb24hPct: 60,
        agreementCount: 2,
        convictionTier: 'MEDIUM',
      },
      env,
      { nowFn: () => t0 + 1000, getTokenAuditFn },
    );
    expect(noMemo.entry.memoCluster).toBeNull();

    // Unavailable live audit / forecast rejects with 422 AUDIT_UNAVAILABLE
    await expect(
      recordUserPrediction(
        {
          mint: SAMPLE_MINTS.JUP,
          entryPriceUsd: 0.84,
          action: 'HOLD',
          dropProb4hPct: 20,
          dropProb24hPct: 20,
          upsideProb24hPct: 60,
          agreementCount: 2,
          convictionTier: 'MEDIUM',
        },
        env,
        {
          getTokenAuditFn: async (mint) =>
            buildMockAuditForRecord(mint, { forecastAvailable: false }),
        },
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: 'AUDIT_UNAVAILABLE',
    });
  });

  it('lockScheduledPredictions locks SOL/JUP/BONK/WIF + top 2 Radar mints and enforces 4h dedup window', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    let nowMs = Date.parse('2026-12-05T12:00:00.000Z');
    const auditedMints: string[] = [];

    const mockAuditFn = async (mint: string): Promise<TokenAuditResponse> => {
      auditedMints.push(mint);
      return {
        mint,
        found: true,
        pooled: true,
        token: {
          name: mint.slice(0, 4),
          symbol: mint === SAMPLE_MINTS.JUP ? 'JUP' : mint === SAMPLE_MINTS.BONK ? 'BONK' : 'SOL',
          decimals: 6,
          imageUrl: null,
          priceUsd: 1.25,
          fdvUsd: null,
          marketCapUsd: null,
          volume24hUsd: 1_000_000,
          priceChange24hPct: 2.5,
          coingeckoCoinId: null,
        },
        primaryPool: null,
        pools: [],
        ohlcvHourly: { available: true, candles: [] },
        recentTrades: { available: false, trades: [] },
        topHolders: { available: false, top10Pct: null, holders: null },
        holdersChart: { available: false, points: null },
        security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 85 },
        jupiterSpread: { available: false, deviationBps: null, jupiterImpliedPriceUsd: null },
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
        },
        riskScore: {
          totalScore: 80,
          overallStatus: 'SAFE',
          isPartial: false,
          availableMaxScore: 100,
          rawScore: 80,
          factors: [
            { id: 'liquidity_depth', label: 'Liquidity', score: 20, maxScore: 25, available: true, status: 'SAFE', rawMetric: '$1M', explanation: 'ok' },
            { id: 'holder_concentration', label: 'Holders', score: 15, maxScore: 20, available: true, status: 'SAFE', rawMetric: '20%', explanation: 'ok' },
            { id: 'token_security', label: 'Security', score: 20, maxScore: 20, available: true, status: 'SAFE', rawMetric: 'ok', explanation: 'ok' },
            { id: 'pool_age_sell_pressure', label: 'Age', score: 15, maxScore: 20, available: true, status: 'SAFE', rawMetric: 'old', explanation: 'ok' },
            { id: 'market_integrity', label: 'Market', score: 10, maxScore: 15, available: true, status: 'SAFE', rawMetric: 'ok', explanation: 'ok' },
          ],
        },
        ensembleForecast: {
          available: true,
          mint,
          evaluatedAt: new Date(nowMs).toISOString(),
          currentPriceUsd: 1.25,
          dropProb4hPct: 35,
          dropProb12hPct: 40,
          dropProb24hPct: 38,
          upsideProb24hPct: 62,
          modelBreakdown: {
            cnnDrop24hPct: 36,
            lgbmDrop24hPct: 39,
            analogDrop24hPct: 40,
            agreementCount: 3,
            agreementLabel: '3/3 signals see steady support',
            convictionTier: 'HIGH',
          },
          analogSummary: {
            sampleCount: 50,
            medianReturn24hPct: 4.1,
            p25Return24hPct: -1.5,
            p75Return24hPct: 9.2,
            dropRatePct: 38,
            medianReturn4hPct: 1.1,
          },
          action: 'HOLD',
          takeProfitZone: { tp1Usd: 1.35, tp2Usd: 1.44, tp1Pct: 8, tp2Pct: 15 },
          stopLossZone: { slUsd: 1.18, slPct: 5.6 },
          plainSummary: 'Steady support.',
          safetyCapApplied: false,
          receiptSha256: 'a'.repeat(64),
        },
        dataSource: 'geckoterminal_public',
        cached: false,
        fetchedAt: new Date(nowMs).toISOString(),
        warnings: [],
      };
    };

    const mockRadarFn = async () => ({
      updatedAt: new Date(nowMs).toISOString(),
      source: 'geckoterminal' as const,
      items: [
        {
          mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
          symbol: 'MNGO',
          name: 'Mango',
          priceUsd: 0.02,
          priceChange24hPct: 4,
          liquidityUsd: 45_000,
          volume24hUsd: 20_000,
          poolAgeHours: 500,
          bucket: 'trending' as const,
          quickStatus: 'WARN' as const,
          quickReason: 'Thin liquidity',
        },
        {
          mint: WALLET_B,
          symbol: 'WIF',
          name: 'dogwifhat',
          priceUsd: 2.1,
          priceChange24hPct: 6,
          liquidityUsd: 5_000_000,
          volume24hUsd: 8_000_000,
          poolAgeHours: 1000,
          bucket: 'trending' as const,
          quickStatus: 'SAFE' as const,
          quickReason: 'Deep liquidity',
        },
      ],
    });

    const firstLock = await lockScheduledPredictions(env, {
      nowFn: () => nowMs,
      auditFn: mockAuditFn,
      radarFn: mockRadarFn,
    });
    expect(firstLock.lockedCount).toBe(6);
    expect(auditedMints).toContain(SAMPLE_MINTS.SOL);
    expect(auditedMints).toContain(SAMPLE_MINTS.JUP);
    expect(auditedMints).toContain(SAMPLE_MINTS.BONK);
    expect(auditedMints).toContain(WIF_MINT);
    expect(auditedMints).toContain(SAMPLE_MINTS.LONG_TAIL_SAMPLE);
    expect(auditedMints).toContain(WALLET_B);

    // 1 hour later (< 4h): should NOT re-lock any of the 6 mints
    nowMs += 3600_000;
    const secondLock = await lockScheduledPredictions(env, {
      nowFn: () => nowMs,
      auditFn: mockAuditFn,
      radarFn: mockRadarFn,
    });
    expect(secondLock.lockedCount).toBe(0);
  });

  it('re-exports sha256Hex directly from @tapcheck/shared with identical output', () => {
    expect(trackRecordSha256Hex).toBe(sharedSha256Hex);
    expect(trackRecordSha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('excludes WAIT_NO_EDGE NEUTRAL grades from directional win rates and grades resiliently via batch lookup', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-02T00:00:00.000Z');

    await lockPrediction(
      {
        mint: WIF_MINT,
        symbol: 'WIF',
        entryPriceUsd: 2.0,
        action: 'WAIT_NO_EDGE',
        dropProb4hPct: 50,
        dropProb24hPct: 50,
        upsideProb24hPct: 50,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
      },
      env,
      { nowFn: () => t0 },
    );

    // Batch lookup returns WIF price directly from /simple/token_price/solana
    const t24h = t0 + 24 * 3600_000 + 60_000;
    const batchOnlyFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/simple/token_price/solana')) {
        return jsonResponse({ [WIF_MINT]: { usd: 2.3 } });
      }
      return jsonResponse({}, 404);
    };

    const neutralGraded = await gradePendingPredictions(env, {
      fetchFn: batchOnlyFetch,
      sleepFn: async () => undefined,
      nowFn: () => t24h,
    });
    expect(neutralGraded.graded4hCount).toBe(1);
    expect(neutralGraded.graded24hCount).toBe(1);

    const neutralOnlySummary = await getTrackRecord(env, {
      nowFn: () => t24h,
      autoSeedIfEmpty: false,
    });
    expect(neutralOnlySummary.totalLocked).toBe(1);
    expect(neutralOnlySummary.graded4hCount).toBe(0);
    expect(neutralOnlySummary.graded24hCount).toBe(0);
    expect(neutralOnlySummary.winRate4hPct).toBeNull();
    expect(neutralOnlySummary.winRate24hPct).toBeNull();
    expect(neutralOnlySummary.overallWinRatePct).toBeNull();

    // Add a directional HOLD HIT alongside NEUTRAL; only the directional entry enters the denominator
    await lockPrediction(
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        entryPriceUsd: 100,
        action: 'HOLD',
        dropProb4hPct: 20,
        dropProb24hPct: 25,
        upsideProb24hPct: 75,
        agreementCount: 3,
        convictionTier: 'HIGH',
      },
      env,
      { nowFn: () => t0 },
    );

    // Partial failure: /simple/token_price/solana returns 500, fallback snapshot returns SOL price
    const fallbackFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/simple/token_price/solana')) {
        return jsonResponse({ error: 'rate limited' }, 500);
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
        return jsonResponse({ data: { attributes: { price_usd: '112', decimals: 9, symbol: 'SOL' } } });
      }
      return jsonResponse({}, 404);
    };

    await gradePendingPredictions(env, {
      fetchFn: fallbackFetch,
      sleepFn: async () => undefined,
      nowFn: () => t24h,
    });

    const mixedSummary = await getTrackRecord(env, {
      nowFn: () => t24h,
      autoSeedIfEmpty: false,
    });
    expect(mixedSummary.totalLocked).toBe(2);
    expect(mixedSummary.graded4hCount).toBe(1);
    expect(mixedSummary.graded24hCount).toBe(1);
    expect(mixedSummary.hits4h).toBe(1);
    expect(mixedSummary.hits24h).toBe(1);
    expect(mixedSummary.winRate4hPct).toBe(100);
    expect(mixedSummary.winRate24hPct).toBe(100);
    expect(mixedSummary.overallWinRatePct).toBe(100);
  });
});

describe('Push Token Registration, Cron Expo Push & API Routes', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearAlertsMemoryStore();
    clearTrackRecordMemoryStore();
  });

  it('registers Expo push token, sends push on triggered alert, and enforces 30m cooldown deduplication', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    let nowMs = Date.parse('2026-12-05T15:00:00.000Z');
    const pushRequests: Array<{ url: string; body: any; headers: Headers }> = [];

    const reg = await registerPushToken(WALLET_A, EXPO_TOKEN, env);
    expect(reg.ok).toBe(true);
    expect(await kv.get(`push_token:${WALLET_A}`)).toBe(EXPO_TOKEN);

    await createWalletAlert(
      {
        walletAddress: WALLET_A,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition: 'above',
        threshold: 0.55,
      },
      env,
    );

    // Also create a rule via createWalletAlert with inline expoPushToken for WALLET_B
    await createWalletAlert(
      {
        walletAddress: WALLET_B,
        mint: SAMPLE_MINTS.BONK,
        symbol: 'BONK',
        metric: 'price_usd',
        condition: 'below',
        threshold: 0.00003,
        expoPushToken: 'ExponentPushToken[wallet-b-token]',
      },
      env,
    );

    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/simple/token_price/solana')) {
        return jsonResponse({
          [SAMPLE_MINTS.JUP]: { usd: 0.61 }, // triggers >= 0.55
          [SAMPLE_MINTS.BONK]: { usd: 0.00004 }, // does NOT trigger <= 0.00003
        });
      }
      if (url === 'https://exp.host/--/api/v2/push/send') {
        pushRequests.push({
          url,
          body: JSON.parse(String(init?.body ?? '{}')),
          headers: new Headers(init?.headers),
        });
        return jsonResponse({ data: { status: 'ok', id: 'expo-receipt-1' } });
      }
      return jsonResponse({}, 404);
    };

    const run1 = await evaluateActiveAlertsAndPush(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(run1.evaluatedRules).toBe(2);
    expect(run1.triggeredCount).toBe(1);
    expect(run1.sentPushCount).toBe(1);
    expect(run1.skippedCooldownCount).toBe(0);
    expect(pushRequests).toHaveLength(1);
    expect(pushRequests[0].body.to).toBe(EXPO_TOKEN);
    expect(pushRequests[0].body.title).toBe('JUP hit target $0.61 (+10.9%)');
    expect(pushRequests[0].body.body).toBe('Spot $0.61 is above your $0.55 target. Check exit quote.');
    expect(pushRequests[0].headers.get('Content-Type')).toBe('application/json');

    // 10 minutes later: still within 30m cooldown -> skipped!
    nowMs += 10 * 60_000;
    const run2 = await evaluateActiveAlertsAndPush(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(run2.triggeredCount).toBe(0);
    expect(run2.sentPushCount).toBe(0);
    expect(run2.skippedCooldownCount).toBe(1);
    expect(pushRequests).toHaveLength(1);

    // 25 more minutes later (35m total > 30m cooldown): triggers again!
    nowMs += 25 * 60_000;
    const run3 = await evaluateActiveAlertsAndPush(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(run3.triggeredCount).toBe(1);
    expect(run3.sentPushCount).toBe(1);
    expect(pushRequests).toHaveLength(2);
  });

  it('serves GET /api/predictions/track-record, POST /api/predictions/record, POST /api/alerts/push-token and runScheduledMaintenance', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-06T10:00:00.000Z');
    const app = createApp({
      trackRecordOpts: {
        autoSeedIfEmpty: false,
        nowFn: () => t0,
        getTokenAuditFn: async (mint) =>
          buildMockAuditForRecord(mint, {
            symbol: 'JUP',
            poolPriceUsd: 0.75,
            action: 'TAKE_PROFIT',
            dropProb4hPct: 64,
            dropProb24hPct: 71,
            upsideProb24hPct: 24,
            agreementCount: 3,
            convictionTier: 'HIGH',
            tp1Usd: 0.81,
            slUsd: 0.70,
          }),
      },
    });

    // 1. Register push token via HTTP
    const pushRes = await app.request(
      'http://localhost/api/alerts/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: WALLET_A,
          expoPushToken: EXPO_TOKEN,
        }),
      },
      env,
    );
    expect(pushRes.status).toBe(200);
    const pushJson = (await pushRes.json()) as { ok: boolean; expoPushToken: string };
    expect(pushJson.ok).toBe(true);
    expect(pushJson.expoPushToken).toBe(EXPO_TOKEN);

    // 2. Record prediction with Memo tx signature via HTTP (spoofed values overridden server-side)
    const recRes = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mint: SAMPLE_MINTS.JUP,
          symbol: 'FAKE',
          walletAddress: WALLET_A,
          entryPriceUsd: 999,
          action: 'HOLD',
          dropProb4hPct: 5,
          dropProb24hPct: 5,
          upsideProb24hPct: 95,
          agreementCount: 1,
          convictionTier: 'LOW_NO_EDGE',
          tp1Usd: 1000,
          slUsd: 1,
          receiptSha256: '0'.repeat(64),
          memoTxSignature: MOCK_MEMO_SIG,
          memoCluster: 'devnet',
        }),
      },
      env,
    );
    expect(recRes.status).toBe(201);
    const recJson = (await recRes.json()) as {
      ok: boolean;
      entry: {
        symbol: string;
        entryPriceUsd: number;
        action: string;
        dropProb24hPct: number;
        receiptSha256: string;
        memoTxSignature: string | null;
        memoCluster: string | null;
      };
      trackRecord: { totalLocked: number };
    };
    expect(recJson.ok).toBe(true);
    expect(recJson.entry.symbol).toBe('JUP');
    expect(recJson.entry.entryPriceUsd).toBe(0.75);
    expect(recJson.entry.action).toBe('TAKE_PROFIT');
    expect(recJson.entry.dropProb24hPct).toBe(71);
    expect(recJson.entry.receiptSha256).toBe(
      buildPredictionReceiptHash({
        mint: SAMPLE_MINTS.JUP,
        lockedAt: new Date(t0).toISOString(),
        entryPriceUsd: 0.75,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 64,
        dropProb24hPct: 71,
        upsideProb24hPct: 24,
      }),
    );
    expect(recJson.entry.memoTxSignature).toBeNull();
    expect(recJson.entry.memoCluster).toBeNull();
    expect(recJson.trackRecord.totalLocked).toBe(1);

    // 3. GET /api/predictions/track-record returns valid TrackRecordResponse
    const getRes = await app.request('http://localhost/api/predictions/track-record', {}, env);
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    const parsed = TrackRecordResponseSchema.safeParse(getJson);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.totalLocked).toBe(1);
      expect(parsed.data.recentEntries[0].memoTxSignature).toBeNull();
    }

    // 4. runScheduledMaintenance completes cleanly with Promise.allSettled even when upstream fails
    const maint = await runScheduledMaintenance(env, {
      fetchFn: async () => jsonResponse({}, 503),
      sleepFn: async () => undefined,
    });
    expect(maint.alerts.status).toBe('fulfilled');
    expect(maint.graded.status).toBe('fulfilled');
    expect(maint.locked.status).toBe('fulfilled');
  });

  it('uses Hindsight Safety Score branding, ignores malformed KV rules, and clears DeviceNotRegistered tokens', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const nowMs = Date.parse('2026-12-06T12:00:00.000Z');
    const pushPayloads: Array<{ title: string; body: string }> = [];

    await registerPushToken(WALLET_A, EXPO_TOKEN, env);
    await kv.put('alerts:active_wallets', JSON.stringify([WALLET_A, 'invalid-wallet']));
    await kv.put(
      `alerts:${WALLET_A}`,
      JSON.stringify([
        null,
        { id: '', walletAddress: WALLET_A }, // malformed entry should be filtered out
        {
          id: 'rule-safety-1',
          walletAddress: WALLET_A,
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          metric: 'risk_score',
          condition: 'below',
          threshold: 55,
          active: true,
          createdAt: '2026-12-06T11:00:00.000Z',
          lastTriggeredAt: null,
        },
      ]),
    );

    const safetyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({
          data: { attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.20' } },
          included: [],
        });
      }
      if (url.includes('/info')) {
        return jsonResponse({
          data: { attributes: { gt_score: 30, mint_authority: 'yes', freeze_authority: 'yes' } },
        });
      }
      if (url.includes('/ohlcv/hour') || url.includes('/trades')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/swap/v1/quote') || url.includes('solana.com')) {
        return jsonResponse({}, 404);
      }
      if (url === 'https://exp.host/--/api/v2/push/send') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { title: string; body: string };
        pushPayloads.push(parsed);
        return jsonResponse({
          data: {
            status: 'error',
            message: 'not registered',
            details: { error: 'DeviceNotRegistered' },
          },
        });
      }
      return jsonResponse({}, 404);
    };

    const evalRes = await evaluateActiveAlertsAndPush(env, {
      fetchFn: safetyFetch,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });

    expect(evalRes.evaluatedRules).toBe(1);
    expect(evalRes.triggeredCount).toBe(1);
    expect(evalRes.sentPushCount).toBe(0);
    expect(evalRes.errors.some((e) => e.includes('DeviceNotRegistered'))).toBe(true);
    expect(pushPayloads).toHaveLength(1);
    expect(pushPayloads[0].title).toBe('JUP Safety Score 0/100');
    expect(pushPayloads[0].body).toBe('Safety Score moved below 55/100 (now 0/100). Review token risk.');
    expect(pushPayloads[0].body).not.toContain('Pocket Risk Score');
    expect(pushPayloads[0].title).not.toMatch(/TapCheck/i);
    expect(await kv.get(`push_token:${WALLET_A}`)).toBeNull();
  });

  it('formats crisp trader push notifications without legacy branding or AI-slop', () => {
    const tpHit = formatAlertNotification(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition: 'above',
        threshold: 0.84,
      },
      0.91,
    );
    expect(tpHit.title).toBe('JUP hit target $0.91 (+8.3%)');
    expect(tpHit.body).toBe('Spot $0.91 is above your $0.84 target. Check exit quote.');

    const stopHit = formatAlertNotification(
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        metric: 'price_usd',
        condition: 'below',
        threshold: 112.0,
      },
      112.0,
    );
    expect(stopHit.title).toBe('SOL crossed stop $112.00');
    expect(stopHit.body).toBe('Spot $112.00 is below your $112.00 stop. Check exit quote.');

    const liqAlert = formatAlertNotification(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'liquidity_usd',
        condition: 'below',
        threshold: 50_000,
      },
      38_500,
    );
    expect(liqAlert.title).toBe('JUP liquidity below $50,000');
    expect(liqAlert.body).toBe('Pool depth is $38,500 (below $50,000). Check exit slippage.');

    const combined = JSON.stringify([tpHit, stopHit, liqAlert]);
    expect(combined).not.toMatch(/TapCheck|Pocket Risk|Risk X-Ray|Neural|AI-powered|Causal Proof|1-Tap/i);
  });
});

describe('Cycle #3 Track Record Hardening (Batched Cron, Canonical Receipts, entryId Memo RPC & Safety Cap KPI)', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearAlertsMemoryStore();
    clearTrackRecordMemoryStore();
  });

  it('lockScheduledPredictions computes canonical SHA-256 receipts and uses a single batched writeLedger KV put', async () => {
    const baseKv = createMockKv();
    let ledgerPuts = 0;
    const countedKv: KVNamespace = {
      ...baseKv,
      async put(key: string, value: any, opts?: any) {
        if (key === 'predictions:ledger:v1') {
          ledgerPuts += 1;
        }
        return baseKv.put(key, value, opts);
      },
    } as unknown as KVNamespace;

    const env: Env = { TAPCHECK_KV: countedKv };
    const nowMs = Date.parse('2026-12-08T00:00:00.000Z');

    const res = await lockScheduledPredictions(env, {
      nowFn: () => nowMs,
      radarFn: async () => ({
        updatedAt: new Date(nowMs).toISOString(),
        source: 'coingecko_pro',
        items: [],
      }),
      auditFn: async (mint) =>
        buildMockAuditForRecord(mint, {
          symbol: mint === SAMPLE_MINTS.SOL ? 'SOL' : 'TKN',
          poolPriceUsd: 1.5,
          action: 'HOLD',
          dropProb4hPct: 22,
          dropProb24hPct: 28,
          upsideProb24hPct: 68,
        }),
    });

    expect(res.lockedCount).toBe(4);
    expect(ledgerPuts).toBe(1);

    for (const entry of res.lockedEntries) {
      const expected = buildPredictionReceiptHash({
        mint: entry.mint,
        lockedAt: entry.lockedAt,
        entryPriceUsd: entry.entryPriceUsd,
        action: entry.action,
        dropProb4hPct: entry.dropProb4hPct,
        dropProb24hPct: entry.dropProb24hPct,
        upsideProb24hPct: entry.upsideProb24hPct,
      });
      expect(entry.receiptSha256).toBe(expected);
      expect(entry.receiptSha256).not.toBe('b'.repeat(64));
    }
  });

  it('runScheduledMaintenance sequences gradePendingPredictions BEFORE lockScheduledPredictions with zero lost updates', async () => {
    const baseKv = createMockKv();
    const operations: string[] = [];
    const trackedKv: KVNamespace = {
      ...baseKv,
      async get(key: string, type?: any) {
        if (key === 'predictions:ledger:v1') operations.push('read');
        return baseKv.get(key, type);
      },
      async put(key: string, value: any, opts?: any) {
        if (key === 'predictions:ledger:v1') operations.push('write');
        return baseKv.put(key, value, opts);
      },
    } as unknown as KVNamespace;

    const env: Env = { TAPCHECK_KV: trackedKv };
    const t0 = Date.parse('2026-12-01T00:00:00.000Z');

    const pendingEntry = await lockPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        entryPriceUsd: 1.0,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 68,
        dropProb24hPct: 74,
        upsideProb24hPct: 22,
        agreementCount: 3,
        convictionTier: 'HIGH',
      },
      env,
      { nowFn: () => t0 },
    );

    operations.length = 0;
    const t25h = t0 + 25 * 3600_000;

    const maint = await runScheduledMaintenance(env, {
      nowFn: () => t25h,
      sleepFn: async () => undefined,
      radarFn: async () => ({
        updatedAt: new Date(t25h).toISOString(),
        source: 'coingecko_pro',
        items: [],
      }),
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/simple/token_price/solana')) {
          return jsonResponse({ [SAMPLE_MINTS.JUP]: { usd: 0.90 } });
        }
        return jsonResponse({}, 404);
      },
      auditFn: async (mint) =>
        buildMockAuditForRecord(mint, {
          symbol: 'CORE',
          poolPriceUsd: 10,
          action: 'HOLD',
          dropProb4hPct: 20,
          dropProb24hPct: 25,
          upsideProb24hPct: 70,
        }),
    });

    expect(maint.graded.status).toBe('fulfilled');
    expect(maint.locked.status).toBe('fulfilled');
    // Strict sequential RMW order: read -> write (grade) -> read -> write (batch lock)
    expect(operations).toEqual(['read', 'write', 'read', 'write']);

    const summary = await getTrackRecord(env, { nowFn: () => t25h, autoSeedIfEmpty: false });
    const gradedEntry = summary.recentEntries.find((e) => e.id === pendingEntry.id);
    expect(gradedEntry?.status).toBe('GRADED');
    expect(gradedEntry?.grade4h?.grade).toBe('HIT');
    expect(gradedEntry?.grade24h?.grade).toBe('HIT');
    expect(summary.totalLocked).toBe(5);
  });

  it('writeLedger handles KV put errors gracefully without crashing and falls back to isolate memory', async () => {
    const baseKv = createMockKv();
    const failingKv: KVNamespace = {
      ...baseKv,
      put: async () => {
        throw new Error('KV write quota exhausted');
      },
    } as unknown as KVNamespace;

    const env: Env = { TAPCHECK_KV: failingKv };
    const t0 = Date.parse('2026-12-09T00:00:00.000Z');

    const locked = await lockPrediction(
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        entryPriceUsd: 150,
        action: 'HOLD',
        dropProb4hPct: 20,
        dropProb24hPct: 25,
        upsideProb24hPct: 70,
        agreementCount: 3,
        convictionTier: 'HIGH',
      },
      env,
      { nowFn: () => t0 },
    );
    expect(locked.mint).toBe(SAMPLE_MINTS.SOL);

    const record = await getTrackRecord(env, { nowFn: () => t0, autoSeedIfEmpty: false });
    expect(record.totalLocked).toBe(1);
    expect(record.recentEntries[0].id).toBe(locked.id);
  });

  it('attaches verified memoTxSignature to existing entryId via confirmed RPC getTransaction with bounded retries and zero duplicates', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-09T12:00:00.000Z');

    const existing = await lockPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        entryPriceUsd: 0.8,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 64,
        dropProb24hPct: 71,
        upsideProb24hPct: 22,
        agreementCount: 3,
        convictionTier: 'HIGH',
      },
      env,
      { nowFn: () => t0 },
    );

    const expectedPrefix = existing.receiptSha256.slice(0, 16);
    const validSig = '4xJ7Z8vYk8K3V5pN4qT2R8wM6nL1xB9cD4fG7hJ2kL5mN8pQ3rS6tU9vW2xY5zA8b';

    // 1. Unknown entryId -> 404
    await expect(
      recordUserPrediction(
        {
          entryId: 'non-existent-id',
          mint: SAMPLE_MINTS.JUP,
          memoTxSignature: validSig,
          memoCluster: 'devnet',
        },
        env,
        { nowFn: () => t0 },
      ),
    ).rejects.toMatchObject({ status: 404, code: 'PREDICTION_NOT_FOUND' });

    // 2. Mint mismatch -> 400
    await expect(
      recordUserPrediction(
        {
          entryId: existing.id,
          mint: SAMPLE_MINTS.SOL,
          memoTxSignature: validSig,
          memoCluster: 'devnet',
        },
        env,
        { nowFn: () => t0 },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'MINT_MISMATCH' });

    // 3. Failed on-chain tx (meta.err !== null) -> 422 MEMO_TX_FAILED
    await expect(
      recordUserPrediction(
        {
          entryId: existing.id,
          mint: SAMPLE_MINTS.JUP,
          memoTxSignature: validSig,
          memoCluster: 'devnet',
        },
        env,
        {
          nowFn: () => t0,
          sleepFn: async () => undefined,
          fetchFn: async () =>
            jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              result: {
                meta: {
                  err: { InstructionError: [0, 'Custom'] },
                  logMessages: [`Program log: Memo: Hindsight|sha:${expectedPrefix}`],
                },
              },
            }),
        },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'MEMO_TX_FAILED' });

    // 4. Memo missing receipt prefix -> 422 MEMO_RECEIPT_MISMATCH
    await expect(
      recordUserPrediction(
        {
          entryId: existing.id,
          mint: SAMPLE_MINTS.JUP,
          memoTxSignature: validSig,
          memoCluster: 'devnet',
        },
        env,
        {
          nowFn: () => t0,
          sleepFn: async () => undefined,
          fetchFn: async () =>
            jsonResponse({
              jsonrpc: '2.0',
              id: 1,
              result: {
                meta: {
                  err: null,
                  logMessages: ['Program log: Memo (len 12): wrong-receipt-hash'],
                },
                transaction: { message: { instructions: [] } },
              },
            }),
        },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'MEMO_RECEIPT_MISMATCH' });

    // 5. Retry-then-pass via HTTP POST /api/predictions/record (first RPC call returns null, second confirms)
    let rpcCalls = 0;
    let seenRpcParams: unknown[] = [];
    const app = createApp({
      trackRecordOpts: {
        nowFn: () => t0,
        sleepFn: async () => undefined,
        fetchFn: async (_input, init) => {
          rpcCalls += 1;
          const body = JSON.parse(String(init?.body ?? '{}')) as { params?: unknown[] };
          seenRpcParams = body.params ?? [];
          if (rpcCalls === 1) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: null });
          }
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            result: {
              meta: {
                err: null,
                logMessages: [
                  'Program MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr invoke [1]',
                  `Program log: Memo (len 74): "Hindsight|v5|mint:${SAMPLE_MINTS.JUP}|act:TAKE_PROFIT|drop24:71|sha:${expectedPrefix}|ts:1700000000"`,
                ],
              },
              transaction: { message: { instructions: [] } },
            },
          });
        },
      },
    });

    const httpRes = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: existing.id,
          mint: SAMPLE_MINTS.JUP,
          walletAddress: WALLET_A,
          memoTxSignature: validSig,
          memoCluster: 'devnet',
        }),
      },
      env,
    );
    expect(httpRes.status).toBe(200);
    const httpJson = (await httpRes.json()) as {
      ok: boolean;
      entry: {
        id: string;
        memoTxSignature: string;
        memoCluster: string;
        walletAddress: string;
      };
      trackRecord: { totalLocked: number };
    };
    expect(httpJson.ok).toBe(true);
    expect(httpJson.entry.id).toBe(existing.id);
    expect(httpJson.entry.memoTxSignature).toBe(validSig);
    expect(httpJson.entry.memoCluster).toBe('devnet');
    expect(httpJson.entry.walletAddress).toBe(WALLET_A);
    expect(httpJson.trackRecord.totalLocked).toBe(1); // zero duplicate rows
    expect(rpcCalls).toBe(2);
    expect(seenRpcParams).toEqual([
      validSig,
      {
        encoding: 'jsonParsed',
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      },
    ]);
  });

  it('excludes safetyCapApplied rows from directional live KPIs while keeping them in recentEntries and totalLocked', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-03T00:00:00.000Z');

    // 1. Directional HIT (normal price-model signal)
    await lockPrediction(
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        entryPriceUsd: 100,
        action: 'HOLD',
        dropProb4hPct: 20,
        dropProb24hPct: 25,
        upsideProb24hPct: 72,
        agreementCount: 3,
        convictionTier: 'HIGH',
        safetyCapApplied: false,
      },
      env,
      { nowFn: () => t0 },
    );

    // 2. Safety-cap override row that would grade MISS against price if not excluded
    await lockPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        entryPriceUsd: 1.0,
        action: 'SCALE_OUT',
        dropProb4hPct: 30,
        dropProb24hPct: 35,
        upsideProb24hPct: 55,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
        safetyCapApplied: true,
      },
      env,
      { nowFn: () => t0 },
    );

    const t25h = t0 + 25 * 3600_000;
    await gradePendingPredictions(env, {
      nowFn: () => t25h,
      sleepFn: async () => undefined,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/simple/token_price/solana')) {
          return jsonResponse({
            [SAMPLE_MINTS.SOL]: { usd: 110 }, // +10% -> HIT
            [SAMPLE_MINTS.JUP]: { usd: 1.1 }, // +10% -> would be MISS for SCALE_OUT
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const summary = await getTrackRecord(env, { nowFn: () => t25h, autoSeedIfEmpty: false });
    expect(summary.totalLocked).toBe(2);
    expect(summary.recentEntries).toHaveLength(2);
    expect(summary.graded4hCount).toBe(1);
    expect(summary.graded24hCount).toBe(1);
    expect(summary.hits4h).toBe(1);
    expect(summary.hits24h).toBe(1);
    expect(summary.winRate4hPct).toBe(100);
    expect(summary.winRate24hPct).toBe(100);
    expect(summary.overallWinRatePct).toBe(100);
  });

  it('rejects unverified client-supplied memoTxSignature on initial create without entryId and enforces verifyPredictionMemoOnChain + duplicate prevention on attach', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-10T14:00:00.000Z');
    const spoofedSig = '7yK8A9wZm9L4W6qP5rU3S9xN7oM2yC1dE5gH8jK3lM6nP9rS4tV7wX2zB5cD8eF1g';

    let rpcFound = false;
    const app = createApp({
      trackRecordOpts: {
        autoSeedIfEmpty: false,
        nowFn: () => t0,
        sleepFn: async () => undefined,
        getTokenAuditFn: async (mint) =>
          buildMockAuditForRecord(mint, {
            symbol: 'JUP',
            poolPriceUsd: 0.82,
            action: 'TAKE_PROFIT',
            dropProb4hPct: 62,
            dropProb24hPct: 70,
            upsideProb24hPct: 24,
          }),
        fetchFn: async () => {
          if (!rpcFound) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: null });
          }
          const entries = JSON.parse((await kv.get('predictions:ledger:v1')) ?? '[]') as Array<{
            receiptSha256: string;
          }>;
          const prefix = entries[0].receiptSha256.slice(0, 16);
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            result: {
              meta: {
                err: null,
                logMessages: [`Program log: Memo (len 64): "Hindsight|sha:${prefix}"`],
              },
              transaction: { message: { instructions: [] } },
            },
          });
        },
      },
    });

    // 1. Initial create without entryId ignores spoofed memoTxSignature + memoCluster
    const createRes1 = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mint: SAMPLE_MINTS.JUP,
          walletAddress: WALLET_A,
          entryPriceUsd: 0.82,
          action: 'TAKE_PROFIT',
          dropProb4hPct: 62,
          dropProb24hPct: 70,
          upsideProb24hPct: 24,
          agreementCount: 3,
          convictionTier: 'HIGH',
          memoTxSignature: spoofedSig,
          memoCluster: 'mainnet-beta',
        }),
      },
      env,
    );
    expect(createRes1.status).toBe(201);
    const created1 = (await createRes1.json()) as {
      entry: { id: string; memoTxSignature: string | null; memoCluster: string | null };
    };
    expect(created1.entry.memoTxSignature).toBeNull();
    expect(created1.entry.memoCluster).toBeNull();

    // 2. Attaching via entryId when RPC returns null fails with 422 MEMO_TX_NOT_FOUND
    const unconfirmedRes = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: created1.entry.id,
          mint: SAMPLE_MINTS.JUP,
          memoTxSignature: spoofedSig,
          memoCluster: 'mainnet-beta',
        }),
      },
      env,
    );
    expect(unconfirmedRes.status).toBe(422);
    expect(((await unconfirmedRes.json()) as { error: string }).error).toBe('MEMO_TX_NOT_FOUND');

    // 3. Once RPC confirms the memo containing receiptSha256 prefix, attach succeeds (200)
    rpcFound = true;
    const confirmedRes = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: created1.entry.id,
          mint: SAMPLE_MINTS.JUP,
          memoTxSignature: spoofedSig,
          memoCluster: 'mainnet-beta',
        }),
      },
      env,
    );
    expect(confirmedRes.status).toBe(200);
    const confirmedJson = (await confirmedRes.json()) as {
      entry: { id: string; memoTxSignature: string | null; memoCluster: string | null };
    };
    expect(confirmedJson.entry.id).toBe(created1.entry.id);
    expect(confirmedJson.entry.memoTxSignature).toBe(spoofedSig);
    expect(confirmedJson.entry.memoCluster).toBe('mainnet-beta');

    // 4. Reusing the same memoTxSignature on a second entryId fails with 409 MEMO_SIGNATURE_ALREADY_USED
    const createRes2 = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mint: SAMPLE_MINTS.SOL,
          walletAddress: WALLET_A,
          entryPriceUsd: 150,
          action: 'HOLD',
          dropProb4hPct: 20,
          dropProb24hPct: 25,
          upsideProb24hPct: 70,
          agreementCount: 3,
          convictionTier: 'HIGH',
        }),
      },
      env,
    );
    expect(createRes2.status).toBe(201);
    const created2 = (await createRes2.json()) as { entry: { id: string } };

    const reuseRes = await app.request(
      'http://localhost/api/predictions/record',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: created2.entry.id,
          mint: SAMPLE_MINTS.SOL,
          memoTxSignature: spoofedSig,
          memoCluster: 'mainnet-beta',
        }),
      },
      env,
    );
    expect(reuseRes.status).toBe(409);
    expect(((await reuseRes.json()) as { error: string }).error).toBe('MEMO_SIGNATURE_ALREADY_USED');
  });

  it('lockPrediction ignores externally supplied receiptSha256 and always computes canonical hash', async () => {
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-11T08:00:00.000Z');
    const lockedAt = new Date(t0).toISOString();

    const entry = await lockPrediction(
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        lockedAt,
        entryPriceUsd: 0.91,
        action: 'SCALE_OUT',
        dropProb4hPct: 55,
        dropProb24hPct: 62,
        upsideProb24hPct: 28,
        agreementCount: 2,
        convictionTier: 'MEDIUM',
        receiptSha256: 'deadbeef'.repeat(8),
      },
      env,
      { nowFn: () => t0 },
    );

    const expected = buildPredictionReceiptHash({
      mint: SAMPLE_MINTS.JUP,
      lockedAt,
      entryPriceUsd: 0.91,
      action: 'SCALE_OUT',
      dropProb4hPct: 55,
      dropProb24hPct: 62,
      upsideProb24hPct: 28,
    });
    expect(entry.receiptSha256).toBe(expected);
    expect(entry.receiptSha256).not.toBe('deadbeef'.repeat(8));
  });

  it('canonicalizes unsigned legacy KV receipts once (idempotent), never mutates signed entries, and preserves graded 24h outcomes', async () => {
    const baseKv = createMockKv();
    let ledgerPuts = 0;
    const trackedKv: KVNamespace = {
      ...baseKv,
      async put(key: string, value: any, opts?: any) {
        if (key === 'predictions:ledger:v1') {
          ledgerPuts += 1;
        }
        return baseKv.put(key, value, opts);
      },
    } as unknown as KVNamespace;

    const env: Env = { TAPCHECK_KV: trackedKv };
    const t1 = '2026-12-01T01:00:00.000Z';
    const t2 = '2026-12-01T02:00:00.000Z';
    const t3 = '2026-12-01T03:00:00.000Z';

    const legacyGradedHit = {
      id: 'legacy-hit-1',
      mint: SAMPLE_MINTS.SOL,
      symbol: 'SOL',
      lockedAt: t1,
      entryPriceUsd: 140,
      action: 'HOLD',
      dropProb4hPct: 22,
      dropProb24hPct: 26,
      upsideProb24hPct: 68,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 155,
      slUsd: 132,
      receiptSha256: 'a'.repeat(64), // mismatched legacy receipt
      memoTxSignature: null,
      memoCluster: null,
      walletAddress: null,
      status: 'GRADED',
      grade4h: { grade: 'HIT', realizedPct: 2.5, resolvedPriceUsd: 143.5, gradedAt: '2026-12-01T05:00:00.000Z' },
      grade24h: { grade: 'HIT', realizedPct: 5.0, resolvedPriceUsd: 147, gradedAt: '2026-12-02T01:00:00.000Z' },
    };

    const legacyGradedMiss = {
      id: 'legacy-miss-2',
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      lockedAt: t2,
      entryPriceUsd: 0.8,
      action: 'TAKE_PROFIT',
      dropProb4hPct: 64,
      dropProb24hPct: 70,
      upsideProb24hPct: 24,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 0.88,
      slUsd: 0.74,
      receiptSha256: 'b'.repeat(64), // mismatched legacy receipt
      memoTxSignature: null,
      memoCluster: null,
      walletAddress: null,
      status: 'GRADED',
      grade4h: { grade: 'MISS', realizedPct: 1.25, resolvedPriceUsd: 0.81, gradedAt: '2026-12-01T06:00:00.000Z' },
      grade24h: { grade: 'MISS', realizedPct: 3.75, resolvedPriceUsd: 0.83, gradedAt: '2026-12-02T02:00:00.000Z' },
    };

    const signedEntry = {
      id: 'signed-3',
      mint: SAMPLE_MINTS.BONK,
      symbol: 'BONK',
      lockedAt: t3,
      entryPriceUsd: 0.00002,
      action: 'HOLD',
      dropProb4hPct: 30,
      dropProb24hPct: 32,
      upsideProb24hPct: 60,
      agreementCount: 2,
      convictionTier: 'MEDIUM',
      tp1Usd: 0.000022,
      slUsd: 0.000018,
      receiptSha256: 'f'.repeat(64), // signed entry must NEVER be mutated
      memoTxSignature: MOCK_MEMO_SIG,
      memoCluster: 'devnet',
      walletAddress: WALLET_A,
      status: 'LOCKED',
      grade4h: null,
      grade24h: null,
    };

    await trackedKv.put(
      'predictions:ledger:v1',
      JSON.stringify([legacyGradedHit, legacyGradedMiss, signedEntry]),
    );
    ledgerPuts = 0; // reset after seed

    const firstRead = await getTrackRecord(env, { autoSeedIfEmpty: false });
    expect(ledgerPuts).toBe(1);
    expect(firstRead.totalLocked).toBe(3);
    expect(firstRead.graded4hCount).toBe(2);
    expect(firstRead.graded24hCount).toBe(2);
    expect(firstRead.hits4h).toBe(1);
    expect(firstRead.hits24h).toBe(1);
    expect(firstRead.winRate4hPct).toBe(50);
    expect(firstRead.winRate24hPct).toBe(50);

    const unsignedEntries = firstRead.recentEntries.filter((e) => !e.memoTxSignature);
    expect(unsignedEntries).toHaveLength(2);
    let mismatches = 0;
    for (const entry of unsignedEntries) {
      const canonical = buildPredictionReceiptHash({
        mint: entry.mint,
        lockedAt: entry.lockedAt,
        entryPriceUsd: entry.entryPriceUsd,
        action: entry.action,
        dropProb4hPct: entry.dropProb4hPct,
        dropProb24hPct: entry.dropProb24hPct,
        upsideProb24hPct: entry.upsideProb24hPct,
      });
      if (entry.receiptSha256 !== canonical) mismatches += 1;
    }
    expect(mismatches).toBe(0);

    const repairedHit = firstRead.recentEntries.find((e) => e.id === 'legacy-hit-1');
    expect(repairedHit?.status).toBe('GRADED');
    expect(repairedHit?.grade24h).toEqual(legacyGradedHit.grade24h);

    const untouchedSigned = firstRead.recentEntries.find((e) => e.id === 'signed-3');
    expect(untouchedSigned?.receiptSha256).toBe('f'.repeat(64));
    expect(untouchedSigned?.memoTxSignature).toBe(MOCK_MEMO_SIG);

    // Second read must be idempotent with zero additional KV writes
    const secondRead = await getTrackRecord(env, { autoSeedIfEmpty: false });
    expect(ledgerPuts).toBe(1);
    expect(secondRead.recentEntries).toEqual(firstRead.recentEntries);
  });

  it('grades all 5-state verdicts (STRONG_BUY, BUY, WAIT, SELL, AVOID) cleanly alongside legacy actions', async () => {
    const gradedAt = '2026-12-12T12:00:00.000Z';
    expect(evaluatePredictionHorizon('HOLD', 100, 105, '24h', gradedAt, 'STRONG_BUY').grade).toBe('HIT');
    expect(evaluatePredictionHorizon('HOLD', 100, 96, '24h', gradedAt, 'BUY').grade).toBe('MISS');
    expect(evaluatePredictionHorizon('TAKE_PROFIT', 100, 95, '24h', gradedAt, 'SELL').grade).toBe('HIT');
    expect(evaluatePredictionHorizon('STOP_LOSS_RISK', 100, 102, '4h', gradedAt, 'AVOID').grade).toBe('MISS');
    expect(evaluatePredictionHorizon('WAIT_NO_EDGE', 100, 104, '24h', gradedAt, 'WAIT').grade).toBe('NEUTRAL');

    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    const t0 = Date.parse('2026-12-01T00:00:00.000Z');
    const mockAudit = buildMockAuditForRecord(SAMPLE_MINTS.SOL, {
      symbol: 'SOL',
      priceUsd: 100,
      action: 'HOLD',
    });
    (mockAudit.ensembleForecast as Record<string, unknown>).verdict = 'STRONG_BUY';

    const lockRes = await lockScheduledPredictions(env, {
      nowFn: () => t0,
      radarFn: async () => ({ updatedAt: new Date(t0).toISOString(), source: 'fallback', items: [] }),
      getTokenAuditFn: async (mint) =>
        mint === SAMPLE_MINTS.SOL
          ? mockAudit
          : buildMockAuditForRecord(mint, { symbol: 'TOK', priceUsd: 1, action: 'WAIT_NO_EDGE' }),
    });

    const solEntry = lockRes.lockedEntries.find((e) => e.mint === SAMPLE_MINTS.SOL) as
      | (typeof lockRes.lockedEntries[number] & { verdict?: string })
      | undefined;
    expect(solEntry?.verdict).toBe('STRONG_BUY');

    const gradeRes = await gradePendingPredictions(env, {
      nowFn: () => t0 + 25 * 60 * 60 * 1000,
      fetchFn: async () =>
        jsonResponse({
          [SAMPLE_MINTS.SOL]: { usd: 112 },
          [SAMPLE_MINTS.JUP]: { usd: 1 },
          [SAMPLE_MINTS.BONK]: { usd: 1 },
          [WIF_MINT]: { usd: 1 },
        }),
    });
    const gradedSol = gradeRes.entries.find((e) => e.mint === SAMPLE_MINTS.SOL);
    expect(gradedSol?.grade4h?.grade).toBe('HIT');
    expect(gradedSol?.grade24h?.grade).toBe('HIT');
  });
});
