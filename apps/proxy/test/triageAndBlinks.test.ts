import { beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  type EnsembleAction,
  type TokenAuditResponse,
  type WalletShieldResponse,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { createApiRouter } from '../src/routes/api';
import {
  clearAlertsMemoryStore,
  createWalletAlert,
  evaluateActiveAlertsAndPush,
  formatAlertNotification,
} from '../src/services/alerts';
import { SOLANA_ACTION_HEADERS, SOLANA_MAINNET_CHAIN_ID } from '../src/services/blinks';
import { clearMemoryCache } from '../src/services/cache';
import { computeExitReality1k, computeTokenSpreadVsCoingecko } from '../src/services/jupiter';
import { getWalletSplHoldingsRpc } from '../src/services/rpc';
import { clearSeekerMemoryStores } from '../src/services/seeker';
import type { WalletTriageResponse } from '../src/services/triage';
import { AppError, type Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const WALLET_A = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const WALLET_B = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL';

const MINT_WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const MINT_POP = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
const MINT_RAY = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
const MINT_ORCA = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE';
const MINT_DUST = '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs';

function buildStubAudit(
  mint: string,
  symbol: string,
  opts: {
    priceUsd?: number;
    action?: EnsembleAction;
    dropProb4hPct?: number;
    dropProb24hPct?: number;
    upsideProb24hPct?: number;
    safetyCapApplied?: boolean;
    safetyCapReason?: string;
    criticalRiskFlag?: boolean;
    exit1kSlippagePct?: number;
    exit1kUsd?: number;
    tp1Usd?: number;
    slUsd?: number;
    riskScore?: number;
    overallStatus?: 'SAFE' | 'WARN' | 'DANGER';
    found?: boolean;
    forecastAvailable?: boolean;
  } = {},
): TokenAuditResponse {
  const priceUsd = opts.priceUsd ?? 1.25;
  const action = opts.action ?? 'WAIT_NO_EDGE';
  const exit1kSlippagePct = opts.exit1kSlippagePct ?? 0.8;
  const exit1kUsd = opts.exit1kUsd ?? Number((1000 * (1 - exit1kSlippagePct / 100)).toFixed(2));
  const forecastAvailable = opts.forecastAvailable ?? true;

  return {
    mint,
    found: opts.found ?? true,
    pooled: true,
    token: {
      name: `${symbol} Token`,
      symbol,
      decimals: 6,
      imageUrl: `https://example.com/${symbol.toLowerCase()}.png`,
      priceUsd,
      fdvUsd: 10_000_000,
      marketCapUsd: 10_000_000,
      volume24hUsd: 500_000,
      priceChange24hPct: 4.5,
      coingeckoCoinId: null,
    },
    primaryPool: {
      address: mint,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 450_000,
      volume24hUsd: 500_000,
      priceUsd,
      priceChange24hPct: 4.5,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 8000,
      h1Buys: 120,
      h1Sells: 100,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: false, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 80 },
    jupiterSpread: { available: true, deviationBps: 15, jupiterImpliedPriceUsd: priceUsd },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd,
      exitSlippagePct: exit1kSlippagePct,
      exitLossUsd: Number((1000 - exit1kUsd).toFixed(2)),
      priceImpactPct: exit1kSlippagePct,
      exit1kSlippagePct,
    },
    riskScore: {
      totalScore: opts.riskScore ?? 78,
      overallStatus: opts.overallStatus ?? 'SAFE',
      isPartial: false,
      availableMaxScore: 100,
      rawScore: opts.riskScore ?? 78,
      factors: [
        {
          id: 'liquidity_depth',
          label: 'Liquidity',
          score: 20,
          maxScore: 25,
          available: true,
          status: 'SAFE',
          rawMetric: '$450k',
          explanation: 'Healthy depth',
        },
        {
          id: 'holder_concentration',
          label: 'Holders',
          score: 18,
          maxScore: 25,
          available: true,
          status: 'SAFE',
          rawMetric: '15%',
          explanation: 'Distributed',
        },
        {
          id: 'token_security',
          label: 'Security',
          score: 20,
          maxScore: 20,
          available: true,
          status: 'SAFE',
          rawMetric: 'Revoked',
          explanation: 'Authorities revoked',
        },
        {
          id: 'pool_age_sell_pressure',
          label: 'Pool Age',
          score: 10,
          maxScore: 15,
          available: true,
          status: 'SAFE',
          rawMetric: '8000h',
          explanation: 'Established',
        },
        {
          id: 'market_integrity',
          label: 'Integrity',
          score: 10,
          maxScore: 15,
          available: true,
          status: 'SAFE',
          rawMetric: '15 bps',
          explanation: 'Tight spread',
        },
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
      topRiskFlags: opts.criticalRiskFlag ? ['Mutable metadata'] : [],
    },
    ensembleForecast: {
      available: forecastAvailable,
      mint,
      evaluatedAt: '2026-12-10T16:00:00Z',
      currentPriceUsd: priceUsd,
      dropProb4hPct: opts.dropProb4hPct ?? 18,
      dropProb12hPct: 24,
      dropProb24hPct: opts.dropProb24hPct ?? 30,
      upsideProb24hPct: opts.upsideProb24hPct ?? 55,
      modelBreakdown: {
        cnnDrop24hPct: opts.dropProb24hPct ?? 30,
        lgbmDrop24hPct: opts.dropProb24hPct ?? 30,
        analogDrop24hPct: opts.dropProb24hPct ?? 30,
        agreementCount: 3,
        agreementLabel: '3/3 agree',
        convictionTier: 'HIGH',
      },
      analogSummary: null,
      action,
      takeProfitZone: {
        tp1Usd: opts.tp1Usd ?? priceUsd * 1.12,
        tp2Usd: priceUsd * 1.25,
        tp1Pct: 12,
        tp2Pct: 25,
      },
      stopLossZone: {
        slUsd: opts.slUsd ?? priceUsd * 0.91,
        slPct: -9,
      },
      plainSummary: `${symbol} calibrated outlook.`,
      safetyCapApplied: opts.safetyCapApplied ?? false,
      ...(opts.safetyCapReason ? { safetyCapReason: opts.safetyCapReason } : {}),
      receiptSha256: 'a'.repeat(64),
    },
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-10T16:00:00Z',
    warnings: [],
  };
}

function buildShieldResponse(
  walletAddress: string,
  items: WalletShieldResponse['balances']['items'],
  balancesAvailable = true,
  solBalance: number | null = 0,
): WalletShieldResponse {
  return {
    address: walletAddress,
    solBalance,
    balances: {
      available: balancesAvailable,
      items,
      ...(balancesAvailable ? {} : { unavailableReason: 'ANALYST_PLAN_REQUIRED' }),
    },
    pnl: { available: false, realizedPnlUsd: null, unrealizedPnlUsd: null, totalPnlUsd: null, winRatePct: null },
    recentTrades: { available: false, trades: null },
    riskFlags: [],
    dataSource: balancesAvailable ? 'coingecko_pro' : 'rpc_only',
    cached: false,
    fetchedAt: '2026-12-10T16:00:00Z',
    warnings: [],
  };
}

describe('Portfolio Exit Triage, Solana Actions/Blinks & Model-Risk Push Alerts', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearSeekerMemoryStores();
    clearAlertsMemoryStore();
  });

  describe('GET /api/wallet/:addr/triage', () => {
    it('filters dust & stables, limits to top 6, ranks urgency, and caches in KV for 60s', async () => {
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };
      let auditCalls = 0;

      const audits = new Map<string, TokenAuditResponse>([
        [
          MINT_WIF,
          buildStubAudit(MINT_WIF, 'WIF', {
            priceUsd: 2.0,
            action: 'STOP_LOSS_RISK',
            dropProb4hPct: 68,
            dropProb24hPct: 74,
            exit1kSlippagePct: 2.5,
          }),
        ],
        [
          MINT_POP,
          buildStubAudit(MINT_POP, 'POPCAT', {
            priceUsd: 1.0,
            action: 'TAKE_PROFIT',
            dropProb4hPct: 28,
            dropProb24hPct: 67,
            exit1kSlippagePct: 1.0,
          }),
        ],
        [
          MINT_RAY,
          buildStubAudit(MINT_RAY, 'RAY', {
            priceUsd: 5.0,
            action: 'WAIT_NO_EDGE',
            dropProb4hPct: 42,
            dropProb24hPct: 48,
            exit1kSlippagePct: 1.2,
          }),
        ],
        [
          MINT_ORCA,
          buildStubAudit(MINT_ORCA, 'ORCA', {
            priceUsd: 4.0,
            action: 'HOLD',
            dropProb4hPct: 15,
            dropProb24hPct: 22,
            upsideProb24hPct: 62,
            exit1kSlippagePct: 0.4,
          }),
        ],
        [
          SAMPLE_MINTS.JUP,
          buildStubAudit(SAMPLE_MINTS.JUP, 'JUP', {
            priceUsd: 1.0,
            action: 'HOLD',
            dropProb4hPct: 14,
            dropProb24hPct: 20,
            exit1kSlippagePct: 0.3,
          }),
        ],
        [
          SAMPLE_MINTS.BONK,
          buildStubAudit(SAMPLE_MINTS.BONK, 'BONK', {
            priceUsd: 0.00002,
            action: 'HOLD',
            dropProb4hPct: 19,
            dropProb24hPct: 25,
            exit1kSlippagePct: 0.5,
          }),
        ],
        [
          SAMPLE_MINTS.LONG_TAIL_SAMPLE,
          buildStubAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', {
            priceUsd: 0.05,
            action: 'HOLD',
          }),
        ],
      ]);

      const app = createApp({
        triageOpts: {
          nowFn: () => 1_765_383_600_000,
          getWalletShieldFn: async (addr) =>
            buildShieldResponse(addr, [
              // Stable should be excluded
              { mint: SAMPLE_MINTS.USDC, symbol: 'USDC', name: 'USD Coin', amount: 5000, priceUsd: 1, valueUsd: 5000 },
              // Dust (< $5) should be excluded
              { mint: MINT_DUST, symbol: 'DUST', name: 'Dust', amount: 1, priceUsd: 2.5, valueUsd: 2.5 },
              // 7th priced position (smallest above $5) should be excluded after top 6 cap
              { mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE, symbol: 'MNGO', name: 'Mango', amount: 200, priceUsd: 0.05, valueUsd: 10 },
              { mint: MINT_ORCA, symbol: 'ORCA', name: 'Orca', amount: 100, priceUsd: 4.0, valueUsd: 400 },
              { mint: MINT_RAY, symbol: 'RAY', name: 'Raydium', amount: 60, priceUsd: 5.0, valueUsd: 300 },
              { mint: MINT_POP, symbol: 'POPCAT', name: 'Popcat', amount: 500, priceUsd: 1.0, valueUsd: 500 },
              { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 500, priceUsd: 2.0, valueUsd: 1000 },
              { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter', amount: 200, priceUsd: 1.0, valueUsd: 200 },
              { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk', amount: 5_000_000, priceUsd: 0.00002, valueUsd: 100 },
            ]),
          getTokenAuditFn: async (mint) => {
            auditCalls += 1;
            const found = audits.get(mint);
            if (!found) throw new Error(`Missing stub for ${mint}`);
            return found;
          },
        },
      });

      const res1 = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, env);
      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as WalletTriageResponse;

      expect(body1.cached).toBe(false);
      expect(body1.walletAddress).toBe(WALLET_A);
      expect(body1.resolvedFromSkr).toBeNull();
      expect(auditCalls).toBe(6);
      expect(body1.holdings).toHaveLength(6);

      // Stables, dust, and 7th holding (MNGO) excluded
      const mints = body1.holdings.map((h) => h.mint);
      expect(mints).not.toContain(SAMPLE_MINTS.USDC);
      expect(mints).not.toContain(MINT_DUST);
      expect(mints).not.toContain(SAMPLE_MINTS.LONG_TAIL_SAMPLE);

      // Urgency ordering: EXIT_NOW -> TRIM_PROFIT -> WATCH_RISK -> HOLD
      expect(body1.holdings[0].symbol).toBe('WIF');
      expect(body1.holdings[0].urgency).toBe('EXIT_NOW');
      expect(body1.holdings[0].suggestedSellPct).toBe(100);
      expect(body1.holdings[0].estimatedNetExitUsd).toBe(975);
      expect(body1.holdings[0].blinkUrl).toBe(`/api/actions/sell/${MINT_WIF}`);

      expect(body1.holdings[1].symbol).toBe('POPCAT');
      expect(body1.holdings[1].urgency).toBe('TRIM_PROFIT');
      expect(body1.holdings[1].suggestedSellPct).toBe(50);

      expect(body1.holdings[2].symbol).toBe('RAY');
      expect(body1.holdings[2].urgency).toBe('WATCH_RISK');

      expect(body1.holdings[3].urgency).toBe('HOLD');
      expect(body1.totalValueUsd).toBe(2500);
      expect(body1.atRiskValueUsd).toBe(1500); // WIF ($1000) + POPCAT ($500)
      expect(body1.urgentCount).toBe(2);
      expect(body1.unquotedCount).toBe(0);
      expect(body1.unquotedValueUsd).toBe(0);
      expect(body1.estimatedTotalNetExitUsd).toBeLessThan(body1.totalValueUsd);
      expect(body1.headline).toContain('WIF');

      // Second call hits KV cache within 60s
      const res2 = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, env);
      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as WalletTriageResponse;
      expect(body2.cached).toBe(true);
      expect(auditCalls).toBe(6);
    });

    it('resolves .skr domains and handles unregistered domains cleanly', async () => {
      const app = createApp({
        triageOpts: {
          resolveSkrDomainFn: async (domain) => (domain === 'alice.skr' ? WALLET_B : null),
          getWalletShieldFn: async (addr) =>
            buildShieldResponse(addr, [
              { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter', amount: 100, priceUsd: 1.5, valueUsd: 150 },
            ]),
          getTokenAuditFn: async (mint) => buildStubAudit(mint, 'JUP', { priceUsd: 1.5, action: 'HOLD' }),
        },
      });

      const okRes = await app.request('http://localhost/api/wallet/alice.skr/triage', {}, {});
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as WalletTriageResponse;
      expect(okBody.walletAddress).toBe(WALLET_B);
      expect(okBody.resolvedFromSkr).toBe('alice.skr');
      expect(okBody.holdings).toHaveLength(1);

      const missingRes = await app.request('http://localhost/api/wallet/nobody.skr/triage', {}, {});
      expect(missingRes.status).toBe(404);

      const badRes = await app.request('http://localhost/api/wallet/not-a-wallet/triage', {}, {});
      expect(badRes.status).toBe(400);
    });

    it('falls back to RPC SPL + SOL holdings and tolerates partial audit failures within concurrency <= 6', async () => {
      let inFlight = 0;
      let maxInFlight = 0;

      const app = createApp({
        triageOpts: {
          getWalletShieldFn: async (addr) => buildShieldResponse(addr, null, false, null),
          getWalletSplHoldingsFn: async () => [
            { mint: MINT_WIF, amount: 100, decimals: 6 },
            { mint: MINT_POP, amount: 200, decimals: 6 },
            { mint: MINT_RAY, amount: 50, decimals: 6 },
            { mint: MINT_ORCA, amount: 40, decimals: 6 },
            { mint: SAMPLE_MINTS.USDC, amount: 900, decimals: 6 }, // excluded stable
          ],
          getSolBalanceFn: async () => 2.5,
          fetchBatchSpotPricesFn: async () =>
            new Map<string, number>([
              [MINT_WIF, 2.0],
              [MINT_POP, 1.0],
              [MINT_RAY, 3.0],
              [MINT_ORCA, 2.0],
              [SAMPLE_MINTS.SOL, 140.0],
            ]),
          getTokenAuditFn: async (mint) => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise((r) => setTimeout(r, 15));
            inFlight -= 1;
            if (mint === MINT_RAY) {
              throw new Error('Upstream timeout');
            }
            if (mint === MINT_WIF) {
              return buildStubAudit(mint, 'WIF', {
                priceUsd: 2.0,
                action: 'STOP_LOSS_RISK',
                dropProb4hPct: 62,
              });
            }
            return buildStubAudit(mint, mint === SAMPLE_MINTS.SOL ? 'SOL' : 'TOKEN', {
              priceUsd: mint === SAMPLE_MINTS.SOL ? 140 : 1,
              action: 'HOLD',
            });
          },
        },
      });

      const res = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as WalletTriageResponse;

      expect(maxInFlight).toBeLessThanOrEqual(6);
      expect(maxInFlight).toBe(5);
      expect(body.holdings).toHaveLength(5); // 4 non-stable SPL + SOL
      expect(body.warnings.some((w) => w.includes('AUDIT_PARTIAL_FAILURE'))).toBe(true);

      const degradedRay = body.holdings.find((h) => h.mint === MINT_RAY);
      expect(degradedRay).toBeDefined();
      expect(degradedRay?.auditAvailable).toBe(false);
      expect(degradedRay?.urgency).toBe('WATCH_RISK');
      expect(degradedRay?.estimatedNetExitUsd).toBe(0);
      expect(body.unquotedCount).toBe(1);
      expect(body.unquotedValueUsd).toBe(150);
      expect(body.holdings[0].mint).toBe(MINT_WIF);
      expect(body.holdings[0].urgency).toBe('EXIT_NOW');
    });

    it('drops post-audit sub-$5 spam dust tokens and unfound unpriced tokens before ranking and totals', async () => {
      const MINT_SPAM_UNPRICED = 'So11111111111111111111111111111111111111111';
      const MINT_SPAM_UNFOUND = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

      const app = createApp({
        triageOpts: {
          getWalletShieldFn: async (addr) =>
            buildShieldResponse(addr, [
              { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 100, priceUsd: 2.0, valueUsd: 200 },
              // Unpriced pre-audit (priceUsd: null, valueUsd: null) — bypasses pre-audit < $5 filter
              { mint: MINT_SPAM_UNPRICED, symbol: '$ƧOЯⱯ', name: 'Spam Token', amount: 1200, priceUsd: null, valueUsd: null },
              { mint: MINT_SPAM_UNFOUND, symbol: 'DEAD', name: 'Dead Token', amount: 500, priceUsd: null, valueUsd: null },
            ]),
          getTokenAuditFn: async (mint) => {
            if (mint === MINT_WIF) {
              return buildStubAudit(mint, 'WIF', {
                priceUsd: 2.0,
                action: 'HOLD',
                dropProb4hPct: 12,
                dropProb24hPct: 18,
                upsideProb24hPct: 62,
                exit1kSlippagePct: 0.3,
              });
            }
            if (mint === MINT_SPAM_UNPRICED) {
              // Post-audit reveals 1200 * 0.000002 = $0.0024 dust flagged STOP_LOSS_RISK
              return buildStubAudit(mint, '$ƧOЯⱯ', {
                priceUsd: 0.000002,
                action: 'STOP_LOSS_RISK',
                dropProb4hPct: 80,
                dropProb24hPct: 90,
                exit1kSlippagePct: 45,
              });
            }
            return buildStubAudit(mint, 'DEAD', {
              found: false,
              priceUsd: 0,
              action: 'STOP_LOSS_RISK',
              dropProb4hPct: 90,
            });
          },
        },
      });

      const res = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as WalletTriageResponse;

      expect(body.holdings).toHaveLength(1);
      expect(body.holdings[0].mint).toBe(MINT_WIF);
      expect(body.urgentCount).toBe(0);
      expect(body.totalValueUsd).toBe(200);
      expect(body.atRiskValueUsd).toBe(0);
      expect(body.headline).not.toContain('ƧOЯⱯ');
      expect(body.headline).toContain('no urgent exit risk detected');
    });

    it('bounds slow per-mint audits with auditTimeoutMs and degrades gracefully without stalling', async () => {
      const app = createApp({
        triageOpts: {
          auditTimeoutMs: 40,
          getWalletShieldFn: async (addr) =>
            buildShieldResponse(addr, [
              { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 100, priceUsd: 2.0, valueUsd: 200 },
              { mint: MINT_POP, symbol: 'POPCAT', name: 'Popcat', amount: 250, priceUsd: 1.0, valueUsd: 250 },
            ]),
          getTokenAuditFn: async (mint) => {
            if (mint === MINT_POP) {
              await new Promise((r) => setTimeout(r, 200));
            }
            return buildStubAudit(mint, mint === MINT_WIF ? 'WIF' : 'POPCAT', {
              priceUsd: mint === MINT_WIF ? 2.0 : 1.0,
              action: 'HOLD',
            });
          },
        },
      });

      const started = Date.now();
      const res = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, {});
      const elapsedMs = Date.now() - started;

      expect(res.status).toBe(200);
      expect(elapsedMs).toBeLessThan(180);
      const body = (await res.json()) as WalletTriageResponse;
      expect(body.holdings).toHaveLength(2);
      const pop = body.holdings.find((h) => h.mint === MINT_POP);
      const wif = body.holdings.find((h) => h.mint === MINT_WIF);
      expect(pop?.auditAvailable).toBe(false);
      expect(pop?.urgency).toBe('WATCH_RISK');
      expect(pop?.estimatedNetExitUsd).toBe(0);
      expect(wif?.auditAvailable).toBe(true);
      expect(body.unquotedCount).toBe(1);
      expect(body.unquotedValueUsd).toBe(250);
      expect(body.warnings.some((w) => w.includes('AUDIT_PARTIAL_FAILURE (POPCAT)') && w.includes('timed out'))).toBe(true);
    });

    it('sets estimatedNetExitUsd=0 and tracks unquotedCount/unquotedValueUsd when exitReality.available is false', async () => {
      const app = createApp({
        triageOpts: {
          getWalletShieldFn: async (addr) =>
            buildShieldResponse(addr, [
              { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 100, priceUsd: 2.0, valueUsd: 200 },
              { mint: MINT_POP, symbol: 'POPCAT', name: 'Popcat', amount: 300, priceUsd: 1.0, valueUsd: 300 },
            ]),
          getTokenAuditFn: async (mint) => {
            if (mint === MINT_WIF) {
              return buildStubAudit(mint, 'WIF', {
                priceUsd: 2.0,
                action: 'HOLD',
                exit1kSlippagePct: 2.0,
              });
            }
            const unroutable = buildStubAudit(mint, 'POPCAT', {
              priceUsd: 1.0,
              action: 'SCALE_OUT',
            });
            unroutable.exitReality = {
              available: false,
              tradeSizeUsd: 1000,
              exit1kUsd: null,
              exitSlippagePct: null,
              exitLossUsd: null,
              priceImpactPct: null,
              unavailableReason: 'NO_JUPITER_EXIT_ROUTE',
            };
            return unroutable;
          },
        },
      });

      const res = await app.request(`http://localhost/api/wallet/${WALLET_A}/triage`, {}, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as WalletTriageResponse;

      expect(body.totalValueUsd).toBe(500);
      expect(body.estimatedTotalNetExitUsd).toBe(196);
      expect(body.unquotedCount).toBe(1);
      expect(body.unquotedValueUsd).toBe(300);

      const pop = body.holdings.find((h) => h.mint === MINT_POP);
      expect(pop?.exitSlippagePct).toBeNull();
      expect(pop?.estimatedNetExitUsd).toBe(0);
    });
  });

  describe('Solana Actions / Blinks (/actions.json & /api/actions/sell/:mint)', () => {
    it('serves /actions.json and OPTIONS preflight with Solana Actions v2.2 headers', async () => {
      const app = createApp();
      const res = await app.request('http://localhost/actions.json', {}, {});
      expect(res.status).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
      expect(res.headers.get('Access-Control-Allow-Headers')).toBe(
        'Content-Type, Authorization, Accept-Encoding',
      );
      expect(res.headers.get('Access-Control-Expose-Headers')).toBe(
        'X-Action-Version, X-Blockchain-Ids',
      );
      expect(res.headers.get('X-Action-Version')).toBe('2.2');
      expect(res.headers.get('X-Blockchain-Ids')).toBe(SOLANA_MAINNET_CHAIN_ID);

      const json = (await res.json()) as {
        rules: Array<{ pathPattern: string; apiPath: string }>;
      };
      expect(json.rules.some((r) => r.apiPath === '/api/actions/sell/**')).toBe(true);

      // Verify router-level OPTIONS handler directly
      const router = createApiRouter();
      const optRes = await router.request(
        `http://localhost/api/actions/sell/${MINT_WIF}`,
        { method: 'OPTIONS' },
        {},
      );
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get('X-Action-Version')).toBe('2.2');
      expect(optRes.headers.get('X-Blockchain-Ids')).toBe(SOLANA_MAINNET_CHAIN_ID);
      expect(optRes.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
    });

    it('serves GET /api/actions/sell/:mint with live forecast metrics and 25/50/100% actions', async () => {
      const app = createApp({
        blinksOpts: {
          getTokenAuditFn: async (mint) =>
            buildStubAudit(mint, 'WIF', {
              priceUsd: 2.0,
              action: 'TAKE_PROFIT',
              dropProb24hPct: 68,
              tp1Usd: 2.35,
              slUsd: 1.72,
              exit1kUsd: 988.4,
            }),
        },
      });

      const res = await app.request(`http://localhost/api/actions/sell/${MINT_WIF}`, {}, {});
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Action-Version')).toBe('2.2');
      expect(res.headers.get('X-Blockchain-Ids')).toBe(SOLANA_MAINNET_CHAIN_ID);

      const json = (await res.json()) as {
        type: string;
        icon: string;
        title: string;
        label: string;
        description: string;
        links: { actions: Array<{ type: string; label: string; href: string }> };
      };

      expect(json.type).toBe('action');
      expect(json.icon).toBe('https://example.com/wif.png');
      expect(json.title).toBe('WIF — Take Profit');
      expect(json.description).toContain('24h Risk: 68%');
      expect(json.description).toContain('Target: $2.35');
      expect(json.description).toContain('Stop: $1.72');
      expect(json.description).toContain('$1k Est. Receive: $988.40');
      expect(json.links.actions).toEqual([
        {
          type: 'transaction',
          label: 'Sell 25% -> USDC',
          href: `/api/actions/sell/${MINT_WIF}?pct=25&output=USDC`,
        },
        {
          type: 'transaction',
          label: 'Sell 50% -> USDC',
          href: `/api/actions/sell/${MINT_WIF}?pct=50&output=USDC`,
        },
        {
          type: 'transaction',
          label: 'Sell 100% -> USDC',
          href: `/api/actions/sell/${MINT_WIF}?pct=100&output=USDC`,
        },
      ]);
    });

    it('builds guarded Jupiter swap transaction on POST /api/actions/sell/:mint and rejects zero balance or blocked guards', async () => {
      const capturedSwapReqs: Array<{ amountAtomic: string; inputMint: string; outputMint: string }> = [];

      const okApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 120, decimals: 6 }],
          buildGuardedSwapFn: async (req) => {
            capturedSwapReqs.push({
              amountAtomic: req.amountAtomic,
              inputMint: req.inputMint,
              outputMint: req.outputMint,
            });
            return {
              swapTransactionBase64: 'AQIDBAUGBwg=',
              lastValidBlockHeight: 123456,
              guard: {
                available: true,
                allowed: true,
                severity: 'SAFE',
                deviationBps: 18,
                thresholdBps: 300,
                priceImpactPct: 0.4,
                coingeckoPriceUsd: 2.0,
                jupiterImpliedPriceUsd: 1.9964,
                quote: { otherAmountThreshold: '118500000' },
                reasons: ['Sell to USDC clear: 18 bps spread, 0.40% price impact.'],
                checkedAt: '2026-12-10T16:00:00Z',
              },
            };
          },
        },
      });

      const okRes = await okApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('X-Action-Version')).toBe('2.2');
      const okBody = (await okRes.json()) as {
        type: string;
        transaction: string;
        message: string;
      };
      expect(okBody.type).toBe('transaction');
      expect(okBody.transaction).toBe('AQIDBAUGBwg=');
      expect(okBody.message).toContain('sell 50% -> USDC');
      expect(okBody.message).toContain('0.18% vs spot');
      expect(okBody.message).toContain('min received 118.50 USDC');
      expect(okBody.message).not.toMatch(/\bbps\b/i);
      expect(capturedSwapReqs[0]?.amountAtomic).toBe('60000000'); // 50% of 120 * 10^6

      // Zero balance -> 400 INSUFFICIENT_BALANCE
      const zeroApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [],
        },
      });
      const zeroRes = await zeroApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(zeroRes.status).toBe(400);
      const zeroBody = (await zeroRes.json()) as { error: string };
      expect(zeroBody.error).toBe('INSUFFICIENT_BALANCE');

      // Guard blocks -> 422 TRADE_GUARD_BLOCKED
      const blockedApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          buildGuardedSwapFn: async () => {
            throw new AppError(422, 'TRADE_GUARD_BLOCKED', 'Sell to USDC blocked: 850 bps off spot');
          },
        },
      });
      const blockedRes = await blockedApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=100`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(blockedRes.status).toBe(422);
      const blockedBody = (await blockedRes.json()) as { error: string };
      expect(blockedBody.error).toBe('TRADE_GUARD_BLOCKED');

      // Invalid pct / account -> 400
      const badPctRes = await okApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=33`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(badPctRes.status).toBe(400);
    });

    it('attaches SOLANA_ACTION_HEADERS on OPTIONS and 400/404/422/500 error responses through createApp()', async () => {
      const assertBlinkHeaders = (res: Response) => {
        for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
          expect(res.headers.get(key)).toBe(val);
        }
      };

      const app = createApp({
        blinksOpts: {
          getTokenAuditFn: async (mint) => {
            if (mint === MINT_RAY) {
              throw new Error('Unexpected upstream crash');
            }
            return buildStubAudit(mint, 'WIF', { found: false });
          },
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          buildGuardedSwapFn: async () => {
            throw new AppError(422, 'TRADE_GUARD_BLOCKED', 'Guard blocked');
          },
        },
      });

      const optRes = await app.request(
        `http://localhost/api/actions/sell/${MINT_WIF}`,
        { method: 'OPTIONS' },
        {},
      );
      expect(optRes.status).toBe(204);
      assertBlinkHeaders(optRes);

      const badMintRes = await app.request(
        'http://localhost/api/actions/sell/not-a-mint',
        { method: 'GET' },
        {},
      );
      expect(badMintRes.status).toBe(400);
      assertBlinkHeaders(badMintRes);

      const notFoundTokenRes = await app.request(
        `http://localhost/api/actions/sell/${MINT_WIF}`,
        { method: 'GET' },
        {},
      );
      expect(notFoundTokenRes.status).toBe(404);
      assertBlinkHeaders(notFoundTokenRes);

      const unknownActionPathRes = await app.request(
        'http://localhost/api/actions/unknown-action',
        { method: 'GET' },
        {},
      );
      expect(unknownActionPathRes.status).toBe(404);
      assertBlinkHeaders(unknownActionPathRes);

      const blockedPostRes = await app.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(blockedPostRes.status).toBe(422);
      assertBlinkHeaders(blockedPostRes);

      const crashRes = await app.request(
        `http://localhost/api/actions/sell/${MINT_RAY}`,
        { method: 'GET' },
        {},
      );
      expect(crashRes.status).toBe(500);
      assertBlinkHeaders(crashRes);
    });

    it('aggregates SPL + Token-2022 exact atomic balances and preserves SOL gas reserve on partial sells', async () => {
      const rpcFetch: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { params?: unknown[] };
        const filter = (body.params?.[1] as { programId?: string } | undefined)?.programId;
        if (filter === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: 1,
            result: {
              value: [
                {
                  account: {
                    data: {
                      parsed: {
                        info: {
                          mint: MINT_WIF,
                          tokenAmount: {
                            amount: '10000000000000000000',
                            decimals: 9,
                            uiAmount: 10000000000,
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          });
        }
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            value: [
              {
                account: {
                  data: {
                    parsed: {
                      info: {
                        mint: MINT_WIF,
                        tokenAmount: {
                          amount: '234567890123456789',
                          decimals: 9,
                          uiAmount: 234567890.1234568,
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        });
      };

      const holdings = await getWalletSplHoldingsRpc(WALLET_A, {}, rpcFetch);
      expect(holdings).toHaveLength(1);
      expect(holdings[0].amountAtomic).toBe('10234567890123456789');

      const capturedSwaps: string[] = [];
      const app = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => holdings,
          getSolBalanceFn: async () => 0.008, // 8_000_000 lamports -> max sellable 3_000_000
          buildGuardedSwapFn: async (req) => {
            capturedSwaps.push(`${req.inputMint}:${req.amountAtomic}`);
            return {
              swapTransactionBase64: 'AQIDBA==',
              lastValidBlockHeight: 123,
              guard: {
                available: true,
                allowed: true,
                severity: 'SAFE',
                deviationBps: 5,
                thresholdBps: 300,
                priceImpactPct: 0.1,
                coingeckoPriceUsd: 1,
                jupiterImpliedPriceUsd: 1,
                quote: {},
                reasons: ['OK'],
                checkedAt: '2026-12-10T16:00:00Z',
              },
            };
          },
        },
      });

      const splRes = await app.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=100`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(splRes.status).toBe(200);
      expect(capturedSwaps[0]).toBe(`${MINT_WIF}:10234567890123456789`);

      // Partial SOL sell (50% of 0.008 = 0.004 SOL) is capped to 0.003 SOL to keep 0.005 SOL gas reserve
      const solRes = await app.request(
        `http://localhost/api/actions/sell/${SAMPLE_MINTS.SOL}?pct=50&output=USDC`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(solRes.status).toBe(200);
      expect(capturedSwaps[1]).toBe(`${SAMPLE_MINTS.SOL}:3000000`);
    });

    it('rejects WARN quotes by default (409), accepts with ?confirmWarn=1 (including lagged CoinGecko spread on sells), and never bypasses extreme >5% pool impact BLOCK (422)', async () => {
      const buildBlinkGuardFetch = (impliedPriceUsd: number, priceImpactPct = '0.005'): typeof fetch => {
        return async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes(`/tokens/${MINT_WIF}`)) {
            return jsonResponse({
              data: { attributes: { price_usd: '2.00', decimals: 6, symbol: 'WIF' } },
            });
          }
          if (url.includes('/swap/v1/quote')) {
            // 50 tokens (50_000_000 atomic, 6 dec) sold for impliedPriceUsd * 50 USDC (6 dec)
            const outAmount = Math.round(50 * impliedPriceUsd * 1_000_000).toString();
            return jsonResponse({
              inputMint: MINT_WIF,
              inAmount: '50000000',
              outputMint: SAMPLE_MINTS.USDC,
              outAmount,
              otherAmountThreshold: outAmount,
              priceImpactPct,
            });
          }
          if (url.includes('/swap/v1/swap')) {
            return jsonResponse({
              swapTransaction: 'AQIDBAUGBwgJ',
              lastValidBlockHeight: 777888,
            });
          }
          return jsonResponse({}, 404);
        };
      };

      // WARN quote: spot=$2.00, implied=$1.97 (150 bps >= 100 bps WARN, <= 300 bps BLOCK)
      const warnApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          fetchFn: buildBlinkGuardFetch(1.97),
        },
      });

      const defaultWarnRes = await warnApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(defaultWarnRes.status).toBe(409);
      expect(defaultWarnRes.headers.get('X-Action-Version')).toBe('2.2');
      const defaultWarnBody = (await defaultWarnRes.json()) as { error: string };
      expect(defaultWarnBody.error).toBe('TRADE_GUARD_WARN_CONFIRM_REQUIRED');

      const falseConfirmRes = await warnApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC&confirmWarn=0`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(falseConfirmRes.status).toBe(409);

      const confirmedWarnRes = await warnApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC&confirmWarn=1`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(confirmedWarnRes.status).toBe(200);
      const confirmedWarnBody = (await confirmedWarnRes.json()) as {
        type: string;
        transaction: string;
        message: string;
      };
      expect(confirmedWarnBody.type).toBe('transaction');
      expect(confirmedWarnBody.transaction).toBe('AQIDBAUGBwgJ');
      expect(confirmedWarnBody.message).toContain('1.50% vs spot');
      expect(confirmedWarnBody.message).toContain('min received 98.50 USDC');
      expect(confirmedWarnBody.message).not.toMatch(/\bbps\b/i);

      // Lagged CoinGecko deviation (500 bps > 300 bps, low 0.5% pool impact) on a sell -> WARN (409 default, 200 with ?confirmWarn=1)
      const laggedSpotSellApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          fetchFn: buildBlinkGuardFetch(1.90, '0.005'),
        },
      });

      const laggedDefaultRes = await laggedSpotSellApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(laggedDefaultRes.status).toBe(409);
      expect(((await laggedDefaultRes.json()) as { error: string }).error).toBe(
        'TRADE_GUARD_WARN_CONFIRM_REQUIRED',
      );

      const laggedConfirmRes = await laggedSpotSellApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC&confirmWarn=1`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(laggedConfirmRes.status).toBe(200);
      expect(((await laggedConfirmRes.json()) as { type: string }).type).toBe('transaction');

      // BLOCK quote: extreme DEX pool impact (0.08 = 8% > 5% max) — unbypassable even with ?confirmWarn=1
      const blockApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          fetchFn: buildBlinkGuardFetch(1.90, '0.08'),
        },
      });

      const defaultBlockRes = await blockApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(defaultBlockRes.status).toBe(422);
      expect(((await defaultBlockRes.json()) as { error: string }).error).toBe('TRADE_GUARD_BLOCKED');

      const bypassAttemptRes = await blockApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=USDC&confirmWarn=1`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(bypassAttemptRes.status).toBe(422);
      expect(bypassAttemptRes.headers.get('X-Action-Version')).toBe('2.2');
      expect(((await bypassAttemptRes.json()) as { error: string }).error).toBe('TRADE_GUARD_BLOCKED');

      // SOL output formats 9-decimal otherAmountThreshold floor in SOL units with zero bps jargon
      const solBlinkApp = createApp({
        blinksOpts: {
          getWalletSplHoldingsFn: async () => [{ mint: MINT_WIF, amount: 100, decimals: 6 }],
          buildGuardedSwapFn: async () => ({
            swapTransactionBase64: 'AQIDBAUGBwg=',
            lastValidBlockHeight: 123456,
            guard: {
              available: true,
              allowed: true,
              severity: 'SAFE',
              deviationBps: 45,
              thresholdBps: 300,
              priceImpactPct: 0.25,
              coingeckoPriceUsd: 2.0,
              jupiterImpliedPriceUsd: 1.991,
              quote: { otherAmountThreshold: '1500000000' },
              reasons: ['Sell to SOL clear'],
              checkedAt: '2026-12-10T16:00:00Z',
            },
          }),
        },
      });
      const solBlinkRes = await solBlinkApp.request(
        `http://localhost/api/actions/sell/${MINT_WIF}?pct=50&output=SOL`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account: WALLET_A }),
        },
        {},
      );
      expect(solBlinkRes.status).toBe(200);
      const solBlinkBody = (await solBlinkRes.json()) as { message: string };
      expect(solBlinkBody.message).toContain('0.45% vs spot');
      expect(solBlinkBody.message).toContain('min received 1.50 SOL');
      expect(solBlinkBody.message).not.toMatch(/\bbps\b/i);
    });
  });

  describe('Model-Risk Push Alerts (drop_prob_4h & drop_prob_24h)', () => {
    it('accepts drop_prob_4h and drop_prob_24h in POST /api/alerts and rejects out-of-range thresholds', async () => {
      const app = createApp();
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };

      const okRes = await app.request(
        'http://localhost/api/alerts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            walletAddress: WALLET_A,
            mint: MINT_WIF,
            symbol: 'WIF',
            metric: 'drop_prob_4h',
            condition: 'above',
            threshold: 60,
            expoPushToken: 'ExponentPushToken[test-wif]',
          }),
        },
        env,
      );
      expect(okRes.status).toBe(201);
      const created = (await okRes.json()) as { rule: { metric: string; threshold: number } };
      expect(created.rule.metric).toBe('drop_prob_4h');
      expect(created.rule.threshold).toBe(60);

      const badRes = await app.request(
        'http://localhost/api/alerts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            walletAddress: WALLET_A,
            mint: MINT_WIF,
            symbol: 'WIF',
            metric: 'drop_prob_24h',
            condition: 'above',
            threshold: 120,
          }),
        },
        env,
      );
      expect(badRes.status).toBe(400);
    });

    it('evaluates drop_prob_4h & drop_prob_24h once per unique mint and formats crisp push alerts', async () => {
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };

      await createWalletAlert(
        {
          walletAddress: WALLET_A,
          mint: MINT_WIF,
          symbol: 'WIF',
          metric: 'drop_prob_4h',
          condition: 'above',
          threshold: 55,
          expoPushToken: 'ExponentPushToken[wallet-a]',
        },
        env,
      );
      await createWalletAlert(
        {
          walletAddress: WALLET_A,
          mint: MINT_WIF,
          symbol: 'WIF',
          metric: 'drop_prob_24h',
          condition: 'above',
          threshold: 65,
        },
        env,
      );

      let auditFetchCount = 0;
      const sentPayloads: Array<{ to: string; title: string; body: string; data: Record<string, unknown> }> = [];

      const summary = await evaluateActiveAlertsAndPush(env, {
        nowFn: () => 1_765_384_000_000,
        getTokenAuditFn: async (mint) => {
          auditFetchCount += 1;
          return buildStubAudit(mint, 'WIF', {
            dropProb4hPct: 63,
            dropProb24hPct: 71,
            action: 'STOP_LOSS_RISK',
          });
        },
        fetchFn: async (_input, init) => {
          sentPayloads.push(JSON.parse(String(init?.body ?? '{}')));
          return jsonResponse({ data: { status: 'ok', id: 'push-1' } });
        },
      });

      expect(auditFetchCount).toBe(1);
      expect(summary.evaluatedRules).toBe(2);
      expect(summary.triggeredCount).toBe(2);
      expect(summary.sentPushCount).toBe(2);
      // createWalletAlert prepends newest rules first, so drop_prob_24h is evaluated first
      expect(sentPayloads[0].title).toBe('WIF 24h drop risk hit 71%');
      expect(sentPayloads[0].body).toBe('WIF 24h drop risk hit 71% — open Hindsight to trim');
      expect(sentPayloads[0].data.type).toBe('MODEL_RISK_ALERT');
      expect(sentPayloads[1].title).toBe('WIF 4h drop risk hit 63%');
      expect(sentPayloads[1].body).toBe('WIF 4h drop risk hit 63% — open Hindsight to trim');
      expect(sentPayloads[1].data.type).toBe('MODEL_RISK_ALERT');

      // Re-run immediately inside cooldown -> skipped
      const cooldownSummary = await evaluateActiveAlertsAndPush(env, {
        nowFn: () => 1_765_384_000_000 + 60_000,
        getTokenAuditFn: async (mint) =>
          buildStubAudit(mint, 'WIF', {
            dropProb4hPct: 63,
            dropProb24hPct: 71,
            action: 'STOP_LOSS_RISK',
          }),
        fetchFn: async () => jsonResponse({ data: { status: 'ok' } }),
      });
      expect(cooldownSummary.skippedCooldownCount).toBe(2);
      expect(cooldownSummary.sentPushCount).toBe(0);

      // Re-run after cooldown with unavailable ensembleForecast -> does not trigger
      const unavailableSummary = await evaluateActiveAlertsAndPush(env, {
        nowFn: () => 1_765_384_000_000 + 35 * 60_000,
        getTokenAuditFn: async (mint) =>
          buildStubAudit(mint, 'WIF', {
            forecastAvailable: false,
            dropProb4hPct: 90,
            dropProb24hPct: 90,
          }),
        fetchFn: async () => jsonResponse({ data: { status: 'ok' } }),
      });
      expect(unavailableSummary.triggeredCount).toBe(0);
      expect(unavailableSummary.sentPushCount).toBe(0);

      const notif = formatAlertNotification(
        {
          mint: MINT_WIF,
          symbol: 'WIF',
          metric: 'drop_prob_4h',
          condition: 'above',
          threshold: 55,
        },
        63,
      );
      expect(notif.body).toBe('WIF 4h drop risk hit 63% — open Hindsight to trim');
    });

    it('passes slippage & exit-reality lookup functions for model-risk parity and isolates failed mint audits', async () => {
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };

      await createWalletAlert(
        {
          walletAddress: WALLET_A,
          mint: MINT_WIF,
          symbol: 'WIF',
          metric: 'drop_prob_4h',
          condition: 'above',
          threshold: 55,
          expoPushToken: 'ExponentPushToken[parity-test]',
        },
        env,
      );
      await createWalletAlert(
        {
          walletAddress: WALLET_A,
          mint: MINT_POP,
          symbol: 'POPCAT',
          metric: 'drop_prob_24h',
          condition: 'above',
          threshold: 60,
        },
        env,
      );

      const capturedOpts = new Map<string, { hasSpread: boolean; hasExit: boolean }>();
      const summary = await evaluateActiveAlertsAndPush(env, {
        nowFn: () => 1_765_385_000_000,
        getTokenAuditFn: async (mint, _env, opts) => {
          capturedOpts.set(mint, {
            hasSpread: opts?.spreadLookupFn === computeTokenSpreadVsCoingecko,
            hasExit: opts?.exitRealityLookupFn === computeExitReality1k,
          });
          if (mint === MINT_POP) {
            throw new Error('Popcat upstream 503');
          }
          return buildStubAudit(mint, 'WIF', {
            dropProb4hPct: 68,
            action: 'STOP_LOSS_RISK',
          });
        },
        fetchFn: async () => jsonResponse({ data: { status: 'ok', id: 'push-parity' } }),
      });

      expect(capturedOpts.get(MINT_WIF)).toEqual({ hasSpread: true, hasExit: true });
      expect(capturedOpts.get(MINT_POP)).toEqual({ hasSpread: true, hasExit: true });
      expect(summary.evaluatedRules).toBe(2);
      expect(summary.triggeredCount).toBe(1);
      expect(summary.sentPushCount).toBe(1);
      expect(summary.errors).toEqual([`Audit failed for mint ${MINT_POP}: Popcat upstream 503`]);

      // Cooldown persisted for WIF despite POPCAT failing
      const secondRun = await evaluateActiveAlertsAndPush(env, {
        nowFn: () => 1_765_385_000_000 + 30_000,
        getTokenAuditFn: async (mint) =>
          buildStubAudit(mint, mint === MINT_WIF ? 'WIF' : 'POPCAT', {
            dropProb4hPct: 68,
            dropProb24hPct: 30,
          }),
        fetchFn: async () => jsonResponse({ data: { status: 'ok' } }),
      });
      expect(secondRun.skippedCooldownCount).toBe(1);
      expect(secondRun.sentPushCount).toBe(0);
    });
  });
});

describe('Step 1 money truth (display layer)', () => {
  const NATIVE_SOL = '11111111111111111111111111111111';
  const SOL_PRICE = 150;
  const MONEY_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';

  beforeEach(() => {
    clearMemoryCache();
  });

  async function runTriage(params: {
    items: WalletShieldResponse['balances']['items'];
    solBalance: number | null;
    balancesAvailable?: boolean;
    audits?: Map<string, TokenAuditResponse>;
    auditedMints?: string[];
    splHoldings?: Array<{ mint: string; amount: number; decimals: number }>;
  }) {
    const { getWalletTriage } = await import('../src/services/triage');
    const audits =
      params.audits ??
      new Map<string, TokenAuditResponse>([
        [SAMPLE_MINTS.SOL, buildStubAudit(SAMPLE_MINTS.SOL, 'SOL', { priceUsd: SOL_PRICE, action: 'HOLD' })],
      ]);
    return getWalletTriage(
      MONEY_WALLET,
      { TAPCHECK_KV: createMockKv() },
      {
        nowFn: () => 1_765_383_600_000,
        getWalletShieldFn: async (addr) =>
          buildShieldResponse(addr, params.items, params.balancesAvailable ?? true, params.solBalance),
        getWalletSplHoldingsFn: async () => params.splHoldings ?? [],
        getSolBalanceFn: async () => params.solBalance ?? 0,
        fetchBatchSpotPricesFn: async () => new Map([[SAMPLE_MINTS.SOL, SOL_PRICE]]),
        getTokenAuditFn: async (mint) => {
          params.auditedMints?.push(mint);
          const found = audits.get(mint);
          if (!found) throw new Error(`Missing stub for ${mint}`);
          return found;
        },
      },
    );
  }

  it('(a) counts the same native SOL balance reported twice only once and routes it as SOL', async () => {
    const auditedMints: string[] = [];
    const body = await runTriage({
      items: [
        { mint: NATIVE_SOL, symbol: 'SOL', name: 'Solana', amount: 2, priceUsd: SOL_PRICE, valueUsd: 300 },
      ],
      solBalance: 2,
      auditedMints,
    });
    expect(body.holdings).toHaveLength(1);
    expect(body.holdings[0].mint).toBe(SAMPLE_MINTS.SOL);
    expect(body.holdings[0].amount).toBe(2);
    expect(body.holdings[0].valueUsd).toBe(300);
    expect(body.holdings[0].exitSlippagePct).not.toBeNull();
    expect(body.holdings[0].blinkUrl).toBe(`/api/actions/sell/${SAMPLE_MINTS.SOL}`);
    expect(body.totalValueUsd).toBe(300);
    expect(auditedMints).toEqual([SAMPLE_MINTS.SOL]);
  });

  it('(a) counts one balance once when the indexer labels it wrapped SOL and RPC reports it native', async () => {
    const body = await runTriage({
      items: [
        { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana', amount: 2, priceUsd: SOL_PRICE, valueUsd: 300 },
      ],
      solBalance: 2,
    });
    expect(body.holdings).toHaveLength(1);
    expect(body.holdings[0].amount).toBe(2);
    expect(body.holdings[0].valueUsd).toBe(300);
    expect(body.totalValueUsd).toBe(300);
  });

  it('(a) sums a distinct native SOL balance with a separate wrapped-SOL token balance', async () => {
    const body = await runTriage({
      items: [
        { mint: NATIVE_SOL, symbol: 'SOL', name: 'Solana', amount: 1.5, priceUsd: SOL_PRICE, valueUsd: 225 },
        { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL', amount: 0.5, priceUsd: SOL_PRICE, valueUsd: 75 },
      ],
      solBalance: 1.5,
    });
    expect(body.holdings).toHaveLength(1);
    expect(body.holdings[0].mint).toBe(SAMPLE_MINTS.SOL);
    expect(body.holdings[0].amount).toBe(2);
    expect(body.holdings[0].valueUsd).toBe(300);
    expect(body.totalValueUsd).toBe(300);
  });

  it('(a) adds RPC native SOL on top of a wrapped-SOL token row instead of dropping it', async () => {
    const body = await runTriage({
      items: [
        { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL', amount: 0.5, priceUsd: SOL_PRICE, valueUsd: 75 },
      ],
      solBalance: 1.5,
    });
    expect(body.holdings).toHaveLength(1);
    expect(body.holdings[0].amount).toBe(2);
    expect(body.holdings[0].valueUsd).toBe(300);
  });

  it('(a) RPC fallback path also merges native SOL with a wrapped-SOL token account', async () => {
    const body = await runTriage({
      items: null,
      balancesAvailable: false,
      solBalance: 1.5,
      splHoldings: [{ mint: SAMPLE_MINTS.SOL, amount: 0.5, decimals: 9 }],
    });
    expect(body.holdings).toHaveLength(1);
    expect(body.holdings[0].mint).toBe(SAMPLE_MINTS.SOL);
    expect(body.holdings[0].amount).toBe(2);
    expect(body.holdings[0].valueUsd).toBe(300);
  });

  it('(b) exposes a display cost that is the max of measured gap and Jupiter impact, never negative', async () => {
    const mkAudit = (gap: number, impact: number | null, available = true) => {
      const audit = buildStubAudit(SAMPLE_MINTS.SOL, 'SOL', { priceUsd: SOL_PRICE, action: 'HOLD' });
      audit.exitReality = {
        ...audit.exitReality,
        available,
        exitSlippagePct: gap,
        exit1kSlippagePct: gap,
        priceImpactPct: impact,
      };
      return audit;
    };
    const items = [
      { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana', amount: 2, priceUsd: SOL_PRICE, valueUsd: 300 },
    ];
    const run = (audit: TokenAuditResponse) =>
      runTriage({ items, solBalance: 0, audits: new Map([[SAMPLE_MINTS.SOL, audit]]) });

    clearMemoryCache();
    expect((await run(mkAudit(0.4, 1.2))).holdings[0].exitCostPct).toBe(1.2);
    clearMemoryCache();
    expect((await run(mkAudit(3.1, 0.2))).holdings[0].exitCostPct).toBe(3.1);
    clearMemoryCache();
    expect((await run(mkAudit(-0.3, null))).holdings[0].exitCostPct).toBeNull();
    clearMemoryCache();
    expect((await run(mkAudit(-0.3, 0))).holdings[0].exitCostPct).toBe(0);
    clearMemoryCache();
    const noRoute = (await run(mkAudit(0, null, false))).holdings[0];
    expect(noRoute.exitCostPct).toBeNull();
    expect(noRoute.exitSlippagePct).toBeNull();
  });

  it('(b) display cost is display-only: urgency, liquidity cliff input and verdict are identical with or without it', async () => {
    const audit = buildStubAudit(SAMPLE_MINTS.SOL, 'SOL', {
      priceUsd: SOL_PRICE,
      action: 'WAIT_NO_EDGE',
      dropProb4hPct: 42,
      dropProb24hPct: 48,
      exit1kSlippagePct: 1.2,
    });
    audit.exitReality = { ...audit.exitReality, liquidityCliffRatio: 3.3, priceImpactPct: 9 };
    const frozenBefore = JSON.stringify(audit.exitReality);
    const body = await runTriage({
      items: [
        { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana', amount: 2, priceUsd: SOL_PRICE, valueUsd: 300 },
      ],
      solBalance: 0,
      audits: new Map([[SAMPLE_MINTS.SOL, audit]]),
    });
    // Jupiter impact 9% is displayed, but the verdict is still driven by the unchanged 1.2% measured gap.
    expect(body.holdings[0].exitCostPct).toBe(9);
    expect(body.holdings[0].exitSlippagePct).toBe(1.2);
    expect(body.holdings[0].urgency).toBe('WATCH_RISK');
    expect(JSON.stringify(audit.exitReality)).toBe(frozenBefore);
    expect(audit.exitReality.liquidityCliffRatio).toBe(3.3);
  });

  it('(d) critical cap => Sell now, non-critical cap => Sell some across exitEnsemble, triage.ts and portfolioTriage.ts', async () => {
    const { runEnsembleExitForecast, rankPortfolioExitTriage, safetyCapVerdict, isCriticalSafetyCap } =
      await import('@tapcheck/shared');
    const candles = Array.from({ length: 100 }, (_, i) => {
      const close = 2 * (1 + 0.003 * i);
      return {
        timestamp: 1733500800 + i * 3600,
        open: close * 0.998,
        high: close * 1.01,
        low: close * 0.99,
        close,
        volume: 20_000,
      };
    });
    const rug = (critical: boolean) => ({
      available: true as const,
      mint: SAMPLE_MINTS.JUP,
      rugScore: critical ? 3000 : 900,
      rugScoreNormalized: critical ? 0.9 : 0.2,
      lpLockedPct: critical ? 50 : 0,
      lpBurned: false,
      mintAuthorityActive: critical,
      freezeAuthorityActive: false,
      insiderRiskFlag: !critical,
      criticalRiskFlag: critical,
      topRiskFlags: [critical ? 'Mint authority active' : 'Insider supply risk'],
    });
    const forecastFor = (critical: boolean) =>
      runEnsembleExitForecast({
        mint: SAMPLE_MINTS.JUP,
        currentPriceUsd: candles[candles.length - 1].close,
        candlesHourly: candles,
        liquidityUsd: 40_000,
        rugCheck: rug(critical),
        evaluatedAt: '2026-12-10T16:00:00.000Z',
      });

    const ensembleVerdict = (f: ReturnType<typeof forecastFor>) =>
      f.action === 'STOP_LOSS_RISK' ? 'Sell now' : 'Sell some';
    const triageVerdict = (urgency: string) =>
      urgency === 'EXIT_NOW' ? 'Sell now' : urgency === 'TRIM_PROFIT' ? 'Sell some' : urgency;

    for (const critical of [true, false]) {
      const forecast = forecastFor(critical);
      expect(forecast.safetyCapApplied).toBe(true);
      const expected = critical ? 'Sell now' : 'Sell some';
      expect(safetyCapVerdict({ safetyCapApplied: true, critical: isCriticalSafetyCap({ rugCritical: critical, safetyCapReason: forecast.safetyCapReason }) })).toBe(expected);
      // exitEnsemble.ts
      if (!critical) expect(forecast.action).not.toBe('STOP_LOSS_RISK');
      expect(ensembleVerdict(forecast)).toBe(expected);

      // triage.ts
      const audit = buildStubAudit(SAMPLE_MINTS.JUP, 'JUP', { priceUsd: 2, criticalRiskFlag: critical });
      audit.ensembleForecast = forecast;
      const triaged = await runTriage({
        items: [{ mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter', amount: 500, priceUsd: 2, valueUsd: 1000 }],
        solBalance: 0,
        audits: new Map([[SAMPLE_MINTS.JUP, audit]]),
      });
      expect(triageVerdict(triaged.holdings[0].urgency)).toBe(expected);
      clearMemoryCache();

      // portfolioTriage.ts
      const ranked = rankPortfolioExitTriage(
        [
          {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            balanceUi: 500,
            valueUsd: 1000,
            priceUsd: 2,
            forecast,
            rugCritical: critical,
          },
        ],
        '2026-12-10T16:00:00.000Z',
      );
      expect(triageVerdict(ranked.items[0].triageBucket)).toBe(expected);
    }
  });

  it('wires positive Jupiter priceImpactPct into estimatedNetExitUsd, urgency escalation, and floored probability reasons', async () => {
    const watchAudit = buildStubAudit(MINT_WIF, 'WIF', {
      priceUsd: 2.0,
      action: 'HOLD',
      dropProb4hPct: 43,
      dropProb24hPct: 30,
      exit1kSlippagePct: -0.4,
    });
    watchAudit.exitReality = {
      ...watchAudit.exitReality,
      available: true,
      exitSlippagePct: -0.4,
      exit1kSlippagePct: -0.4,
      priceImpactPct: 4.5,
    };

    const exitAudit = buildStubAudit(MINT_POP, 'POPCAT', {
      priceUsd: 1.0,
      action: 'HOLD',
      dropProb4hPct: 20,
      dropProb24hPct: 68,
      exit1kSlippagePct: 0,
    });
    exitAudit.exitReality = {
      ...exitAudit.exitReality,
      available: true,
      exitSlippagePct: 0,
      exit1kSlippagePct: 0,
      priceImpactPct: 12.0,
    };

    const body = await runTriage({
      items: [
        { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 500, priceUsd: 2.0, valueUsd: 1000 },
        { mint: MINT_POP, symbol: 'POPCAT', name: 'Popcat', amount: 500, priceUsd: 1.0, valueUsd: 500 },
      ],
      solBalance: 0,
      audits: new Map([
        [MINT_WIF, watchAudit],
        [MINT_POP, exitAudit],
      ]),
    });

    const wif = body.holdings.find((h) => h.mint === MINT_WIF);
    const pop = body.holdings.find((h) => h.mint === MINT_POP);

    expect(wif?.exitCostPct).toBe(4.5);
    expect(wif?.estimatedNetExitUsd).toBe(955);
    expect(wif?.urgency).toBe('WATCH_RISK');
    expect(wif?.reason).toContain('4h drop risk 40%');
    expect(wif?.reason).toContain('4.5% exit slippage');

    expect(pop?.exitCostPct).toBe(12);
    expect(pop?.estimatedNetExitUsd).toBe(440);
    expect(pop?.urgency).toBe('EXIT_NOW');
    expect(pop?.suggestedSellPct).toBe(100);
    expect(pop?.reason).toContain('24h drop risk 65%');
    expect(pop?.reason).toContain('12.0% exit slippage');
  });

  it('handles 5-state verdict fields cleanly in wallet triage, Blinks metadata, and push alerts', async () => {
    const avoidAudit = buildStubAudit(MINT_WIF, 'WIF', {
      priceUsd: 2.0,
      action: 'HOLD',
      dropProb4hPct: 20,
      dropProb24hPct: 30,
    });
    (avoidAudit.ensembleForecast as Record<string, unknown>).verdict = 'AVOID';

    const buyAudit = buildStubAudit(MINT_RAY, 'RAY', {
      priceUsd: 4.0,
      action: 'HOLD',
      dropProb4hPct: 15,
      dropProb24hPct: 22,
    });
    (buyAudit.ensembleForecast as Record<string, unknown>).verdict = 'STRONG_BUY';

    const sellAudit = buildStubAudit(MINT_ORCA, 'ORCA', {
      priceUsd: 3.0,
      action: 'WAIT_NO_EDGE',
      dropProb4hPct: 20,
      dropProb24hPct: 35,
    });
    (sellAudit.ensembleForecast as Record<string, unknown>).verdict = 'SELL';

    const triage = await runTriage({
      items: [
        { mint: MINT_WIF, symbol: 'WIF', name: 'dogwifhat', amount: 100, priceUsd: 2.0, valueUsd: 200 },
        { mint: MINT_RAY, symbol: 'RAY', name: 'Raydium', amount: 50, priceUsd: 4.0, valueUsd: 200 },
        { mint: MINT_ORCA, symbol: 'ORCA', name: 'Orca', amount: 50, priceUsd: 3.0, valueUsd: 150 },
      ],
      solBalance: 0,
      audits: new Map([
        [MINT_WIF, avoidAudit],
        [MINT_RAY, buyAudit],
        [MINT_ORCA, sellAudit],
      ]),
    });

    const wifHolding = triage.holdings.find((h) => h.mint === MINT_WIF);
    const rayHolding = triage.holdings.find((h) => h.mint === MINT_RAY);
    const orcaHolding = triage.holdings.find((h) => h.mint === MINT_ORCA);

    expect(wifHolding?.urgency).toBe('EXIT_NOW');
    expect(wifHolding?.actionLabel).toBe('Avoid');
    expect(orcaHolding?.urgency).toBe('TRIM_PROFIT');
    expect(orcaHolding?.actionLabel).toBe('Sell');
    expect(rayHolding?.urgency).toBe('HOLD');
    expect(rayHolding?.actionLabel).toBe('Strong Buy');

    // Blinks metadata picks up 5-state verdict label cleanly
    const app = createApp({
      blinksOpts: {
        getTokenAuditFn: async () => sellAudit,
      },
    });
    const blinkRes = await app.request(`http://localhost/api/actions/sell/${MINT_ORCA}`, {}, {});
    expect(blinkRes.status).toBe(200);
    const blinkJson = (await blinkRes.json()) as { title: string };
    expect(blinkJson.title).toContain('ORCA — Sell');

    // Alerts evaluation continues working cleanly with 5-state ensembleForecast
    const kv = createMockKv();
    const env: Env = { TAPCHECK_KV: kv };
    await createWalletAlert(
      {
        walletAddress: WALLET_A,
        mint: MINT_WIF,
        symbol: 'WIF',
        metric: 'drop_prob_24h',
        condition: 'above',
        threshold: 25,
        expoPushToken: 'ExponentPushToken[test-5-state]',
      },
      env,
    );
    const alertSummary = await evaluateActiveAlertsAndPush(env, {
      getTokenAuditFn: async () => avoidAudit,
      fetchFn: async () => jsonResponse({ data: { status: 'ok' } }),
    });
    expect(alertSummary.triggeredCount).toBe(1);
    expect(alertSummary.sentPushCount).toBe(1);
  });
});
