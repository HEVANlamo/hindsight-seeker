import { beforeEach, describe, expect, it } from 'vitest';
import {
  BirdeyeBoosterSchema,
  CryptopanicBoosterSchema,
  DexFlowSummarySchema,
  ProBoostersSummarySchema,
  RugCheckSummarySchema,
  SAMPLE_MINTS,
  SolscanBoosterSchema,
} from '@tapcheck/shared';
import { fetchBirdeyeBooster } from '../src/services/birdeye';
import { clearMemoryCache } from '../src/services/cache';
import { fetchCryptoPanicAlerts } from '../src/services/cryptopanic';
import { fetchDexScreenerFlow } from '../src/services/dexscreener';
import { fetchRugCheckSummary } from '../src/services/rugcheck';
import { fetchSolscanWhaleVelocity } from '../src/services/solscan';
import type { Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

describe('multi-source Phase 1 connectors', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  describe('RugCheck connector', () => {
    it('parses healthy RugCheck summary, caches 300s in KV, and validates schema', async () => {
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };
      let fetchCalls = 0;

      const fetchFn: typeof fetch = async (input) => {
        fetchCalls += 1;
        const url = typeof input === 'string' ? input : input.toString();
        expect(url).toContain(`/v1/tokens/${SAMPLE_MINTS.JUP}/report/summary`);
        return jsonResponse({
          score: 120,
          score_normalised: 2.4,
          lpLockedPct: 98.5,
          lpBurned: false,
          mintAuthority: null,
          freezeAuthority: null,
          risks: [{ name: 'Minor concentration', level: 'info', score: 120 }],
        });
      };

      const first = await fetchRugCheckSummary(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs: 1_000_000 });
      expect(RugCheckSummarySchema.safeParse(first).success).toBe(true);
      expect(first.available).toBe(true);
      expect(first.rugScore).toBe(120);
      expect(first.rugScoreNormalized).toBeCloseTo(0.024, 4);
      expect(first.lpLockedPct).toBe(98.5);
      expect(first.lpBurned).toBe(false);
      expect(first.mintAuthorityActive).toBe(false);
      expect(first.freezeAuthorityActive).toBe(false);
      expect(first.insiderRiskFlag).toBe(false);
      expect(first.criticalRiskFlag).toBe(false);
      expect(first.topRiskFlags).toEqual(['Minor concentration']);
      expect(fetchCalls).toBe(1);

      const second = await fetchRugCheckSummary(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs: 1_050_000 });
      expect(second).toEqual(first);
      expect(fetchCalls).toBe(1);
    });

    it('detects criticalRiskFlag from danger risks, high score >=2000, and unlocked LP <10% unless burned', async () => {
      const dangerRisk = await fetchRugCheckSummary(SAMPLE_MINTS.LONG_TAIL_SAMPLE, {}, {
        fetchFn: async () =>
          jsonResponse({
            score: 800,
            lpLockedPct: 50,
            lpBurned: false,
            risks: [{ name: 'Suspected Honeypot Pattern', level: 'danger', score: 800 }],
          }),
      });
      expect(dangerRisk.criticalRiskFlag).toBe(true);

      clearMemoryCache();
      const highScore = await fetchRugCheckSummary(SAMPLE_MINTS.LONG_TAIL_SAMPLE, {}, {
        fetchFn: async () =>
          jsonResponse({
            score: 2400,
            lpLockedPct: 90,
            risks: [{ name: 'Insider cluster', level: 'warn', score: 2400 }],
          }),
      });
      expect(highScore.insiderRiskFlag).toBe(true);
      expect(highScore.criticalRiskFlag).toBe(true);

      clearMemoryCache();
      const unlockedLp = await fetchRugCheckSummary(SAMPLE_MINTS.LONG_TAIL_SAMPLE, {}, {
        fetchFn: async () =>
          jsonResponse({
            score: 1200,
            lpLockedPct: 4.5,
            lpBurned: false,
            risks: [{ name: 'Low LP locked', level: 'warn', score: 1200 }],
          }),
      });
      expect(unlockedLp.criticalRiskFlag).toBe(true);

      clearMemoryCache();
      const clmmBlueChip = await fetchRugCheckSummary(SAMPLE_MINTS.JUP, {}, {
        fetchFn: async () =>
          jsonResponse({
            score: 101,
            score_normalised: 7,
            lpLockedPct: 1.248,
            lpBurned: false,
            risks: [{ name: 'Mutable metadata', level: 'warn', score: 100 }],
          }),
      });
      expect(clmmBlueChip.rugScoreNormalized).toBeCloseTo(0.07, 4);
      expect(clmmBlueChip.criticalRiskFlag).toBe(false);

      clearMemoryCache();
      const burnedLp = await fetchRugCheckSummary(SAMPLE_MINTS.LONG_TAIL_SAMPLE, {}, {
        fetchFn: async () =>
          jsonResponse({
            score: 100,
            lpLockedPct: 0,
            lpBurned: true,
            risks: [],
          }),
      });
      expect(burnedLp.criticalRiskFlag).toBe(false);
    });

    it('degrades gracefully on upstream error and timeout without throwing', async () => {
      const errRes = await fetchRugCheckSummary(SAMPLE_MINTS.JUP, {}, {
        fetchFn: async () => jsonResponse({ error: 'down' }, 503),
      });
      expect(RugCheckSummarySchema.safeParse(errRes).success).toBe(true);
      expect(errRes.available).toBe(false);
      expect(errRes.unavailableReason).toBe('HTTP_503');

      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      const timeoutRes = await fetchRugCheckSummary(SAMPLE_MINTS.JUP, {}, {
        fetchFn: async () => {
          throw abortErr;
        },
      });
      expect(timeoutRes.available).toBe(false);
      expect(timeoutRes.unavailableReason).toBe('TIMEOUT');
    });
  });

  describe('DexScreener connector', () => {
    it('filters Solana pairs, aggregates flow, detects sell acceleration & paidBoostCount', async () => {
      const kv = createMockKv();
      const env: Env = { TAPCHECK_KV: kv };
      let fetchCalls = 0;

      const fetchFn: typeof fetch = async () => {
        fetchCalls += 1;
        return jsonResponse({
          pairs: [
            {
              chainId: 'ethereum',
              pairAddress: '0xethpair',
              liquidity: { usd: 9_000_000 },
              txns: {
                m5: { buys: 500, sells: 1 },
                h1: { buys: 5000, sells: 10 },
                h6: { buys: 10000, sells: 100 },
                h24: { buys: 50000, sells: 1000 },
              },
              boosts: { active: 99 },
            },
            {
              chainId: 'solana',
              pairAddress: 'PrimarySolPool111',
              liquidity: { usd: 250_000 },
              volume: { h24: 800_000 },
              txns: {
                m5: { buys: 20, sells: 80 }, // 80% sell share
                h1: { buys: 600, sells: 400 }, // 40% sell share
                h6: { buys: 2000, sells: 1500 },
                h24: { buys: 8000, sells: 6000 },
              },
              boosts: { active: 2 },
            },
            {
              chainId: 'solana',
              pairAddress: 'SecondarySolPool222',
              liquidity: { usd: 50_000 },
              volume: { h24: 100_000 },
              txns: {
                m5: { buys: 5, sells: 20 }, // total 5m: 25 buys, 100 sells => sellShare5m = 0.8
                h1: { buys: 100, sells: 100 }, // total 1h: 700 buys, 500 sells => sellShare1h = 500/1200 = 0.4167
                h6: { buys: 400, sells: 300 },
                h24: { buys: 1000, sells: 1000 },
              },
              boosts: { active: 3 },
            },
          ],
        });
      };

      const flow = await fetchDexScreenerFlow(SAMPLE_MINTS.BONK, env, { fetchFn, nowMs: 2_000_000 });
      expect(DexFlowSummarySchema.safeParse(flow).success).toBe(true);
      expect(flow.available).toBe(true);
      expect(flow.crossPoolLiquidityUsd).toBe(300_000);
      expect(flow.primaryPairAddress).toBe('PrimarySolPool111');
      expect(flow.buys5m).toBe(25);
      expect(flow.sells5m).toBe(100);
      expect(flow.buys1h).toBe(700);
      expect(flow.sells1h).toBe(500);
      expect(flow.buySellRatio5m).toBeCloseTo(0.2, 4);
      expect(flow.buySellRatio1h).toBeCloseTo(700 / 1200, 3);
      // sellAccel5mVs1h = 0.8 - (500/1200) = 0.3833
      expect(flow.sellAccel5mVs1h).toBeCloseTo(0.3833, 3);
      expect(flow.paidBoostCount).toBe(5);
      expect(flow.paidPromotionFlag).toBe(true);
      expect(fetchCalls).toBe(1);

      const cached = await fetchDexScreenerFlow(SAMPLE_MINTS.BONK, env, { fetchFn, nowMs: 2_010_000 });
      expect(cached).toEqual(flow);
      expect(fetchCalls).toBe(1);
    });

    it('returns unavailable cleanly when no Solana pairs exist', async () => {
      const res = await fetchDexScreenerFlow(SAMPLE_MINTS.JUP, {}, {
        fetchFn: async () => jsonResponse({ pairs: [{ chainId: 'bsc', pairAddress: '0x1' }] }),
      });
      expect(DexFlowSummarySchema.safeParse(res).success).toBe(true);
      expect(res.available).toBe(false);
      expect(res.unavailableReason).toBe('NO_SOLANA_PAIRS');
      expect(res.paidBoostCount).toBe(0);
      expect(res.paidPromotionFlag).toBe(false);
    });

    it('sends User-Agent and falls back to /token-pairs/v1/solana on 429 from /latest/dex/tokens', async () => {
      const seenUrls: string[] = [];
      const fallbackFetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        seenUrls.push(url);
        const headers = new Headers(init?.headers);
        expect(headers.get('User-Agent')).toContain('TapCheck-Proxy');

        if (url.includes('/latest/dex/tokens/')) {
          return jsonResponse({ error: 'rate limited' }, 429);
        }
        if (url.includes(`/token-pairs/v1/solana/${SAMPLE_MINTS.JUP}`)) {
          return jsonResponse([
            {
              chainId: 'solana',
              pairAddress: 'FallbackJupPool999',
              liquidity: { usd: 950_000 },
              volume: { h24: 2_500_000 },
              txns: {
                m5: { buys: 40, sells: 60 },
                h1: { buys: 500, sells: 500 },
                h6: { buys: 2000, sells: 1800 },
                h24: { buys: 9000, sells: 8500 },
              },
              boosts: { active: 0 },
            },
          ]);
        }
        return jsonResponse({}, 404);
      };

      const flow = await fetchDexScreenerFlow(SAMPLE_MINTS.JUP, {}, { fetchFn: fallbackFetch });
      expect(seenUrls).toHaveLength(2);
      expect(DexFlowSummarySchema.safeParse(flow).success).toBe(true);
      expect(flow.available).toBe(true);
      expect(flow.primaryPairAddress).toBe('FallbackJupPool999');
      expect(flow.crossPoolLiquidityUsd).toBe(950_000);
      expect(flow.sellAccel5mVs1h).toBeCloseTo(0.1, 4);
    });
  });

  describe('Optional Pro Boosters (Birdeye, Solscan, CryptoPanic)', () => {
    it('returns API_KEY_NOT_CONFIGURED immediately with zero fetch calls when keys are unset', async () => {
      let fetchCalls = 0;
      const spyFetch: typeof fetch = async () => {
        fetchCalls += 1;
        return jsonResponse({});
      };

      const envUnset: Env = {
        BIRDEYE_API_KEY: '   ',
        SOLSCAN_API_KEY: '',
      };

      const [birdeye, solscan, cryptopanic] = await Promise.all([
        fetchBirdeyeBooster(SAMPLE_MINTS.JUP, envUnset, { fetchFn: spyFetch }),
        fetchSolscanWhaleVelocity(SAMPLE_MINTS.JUP, envUnset, { fetchFn: spyFetch }),
        fetchCryptoPanicAlerts('JUP', envUnset, { fetchFn: spyFetch }),
      ]);

      expect(fetchCalls).toBe(0);
      expect(birdeye).toEqual({ available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' });
      expect(solscan).toEqual({ available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' });
      expect(cryptopanic).toEqual({ available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' });
      expect(
        ProBoostersSummarySchema.safeParse({ birdeye, solscan, cryptopanic }).success,
      ).toBe(true);
    });

    it('queries Birdeye, Solscan, and CryptoPanic with proper auth headers and caches in KV', async () => {
      const kv = createMockKv();
      const nowMs = 1_750_000_000_000;
      const nowSec = Math.floor(nowMs / 1000);
      const env: Env = {
        TAPCHECK_KV: kv,
        BIRDEYE_API_KEY: 'test-birdeye-placeholder',
        SOLSCAN_API_KEY: 'test-solscan-placeholder',
        CRYPTOPANIC_API_KEY: 'test-cp-placeholder',
      };

      const seenUrls: string[] = [];
      const fetchFn: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        seenUrls.push(url);
        const headers = new Headers(init?.headers);

        if (url.includes('public-api.birdeye.so')) {
          expect(headers.get('X-API-KEY')).toBe('test-birdeye-placeholder');
          if (url.includes('token_security')) {
            return jsonResponse({
              success: true,
              data: {
                top10HolderPercent: 0.42,
                ownerPercentage: 0.01,
                creatorPercentage: 0.02,
                isToken2022: false,
                transferFeeEnable: false,
              },
            });
          }
          if (url.includes('token_overview')) {
            return jsonResponse({
              success: true,
              data: { holder: 18420, uniqueWallet24h: 2150, liquidity: 420000 },
            });
          }
          return jsonResponse({
            success: true,
            data: { items: [{ volumeBuy: 40000, volumeSell: 60000 }] },
          });
        }

        if (url.includes('pro-api.solscan.io')) {
          expect(headers.get('token')).toBe('test-solscan-placeholder');
          return jsonResponse({
            success: true,
            data: [
              { block_time: nowSec - 600, value: 45_000, flow: 'out' },
              { block_time: nowSec - 1200, value: 15_000, flow: 'out' },
              { block_time: nowSec - 1800, value: 12_000, flow: 'in' },
              { block_time: nowSec - 7200, value: 25_000, flow: 'out' },
            ],
          });
        }

        if (url.includes('cryptopanic.com')) {
          expect(url).toContain('currencies=JUP');
          expect(url).toContain('filter=bearish');
          return jsonResponse({
            count: 2,
            results: [
              {
                title: 'Whale wallet moves JUP to CEX',
                published_at: new Date(nowMs - 3600_000).toISOString(),
                votes: { negative: 14, positive: 2 },
              },
              {
                title: 'Solana ecosystem sees profit taking',
                published_at: new Date(nowMs - 7200_000).toISOString(),
                votes: { negative: 8, positive: 1 },
              },
            ],
          });
        }

        return jsonResponse({}, 404);
      };

      const [birdeye, solscan, cryptopanic] = await Promise.all([
        fetchBirdeyeBooster(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs }),
        fetchSolscanWhaleVelocity(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs }),
        fetchCryptoPanicAlerts('jup', env, { fetchFn, nowMs }),
      ]);

      expect(BirdeyeBoosterSchema.safeParse(birdeye).success).toBe(true);
      expect(birdeye.available).toBe(true);
      expect(birdeye.top10HolderPct).toBeCloseTo(42, 2);
      expect(birdeye.holderCount).toBe(18420);
      expect(birdeye.topTraderSellBiasPct).toBeCloseTo(60, 2);

      expect(SolscanBoosterSchema.safeParse(solscan).success).toBe(true);
      expect(solscan.available).toBe(true);
      expect(solscan.whaleTransferCount1h).toBe(3);
      expect(solscan.whaleTransferCount24h).toBe(4);
      expect(solscan.whaleVolumeUsd1h).toBe(72_000);
      expect(solscan.whaleNetOutflowUsd1h).toBe(48_000);

      expect(CryptopanicBoosterSchema.safeParse(cryptopanic).success).toBe(true);
      expect(cryptopanic.available).toBe(true);
      expect(cryptopanic.bearishCount24h).toBe(2);
      expect(cryptopanic.bearishHeadline).toBe('Whale wallet moves JUP to CEX');
      expect(cryptopanic.sentimentScore).toBe(-1);

      expect(
        ProBoostersSummarySchema.safeParse({ birdeye, solscan, cryptopanic }).success,
      ).toBe(true);

      // Cached calls should not hit fetchFn again
      const callCountAfterFirst = seenUrls.length;
      await Promise.all([
        fetchBirdeyeBooster(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs: nowMs + 10_000 }),
        fetchSolscanWhaleVelocity(SAMPLE_MINTS.JUP, env, { fetchFn, nowMs: nowMs + 10_000 }),
        fetchCryptoPanicAlerts('JUP', env, { fetchFn, nowMs: nowMs + 10_000 }),
      ]);
      expect(seenUrls.length).toBe(callCountAfterFirst);
    });

    it('degrades gracefully without leaking keys if Pro endpoints fail or rate-limit', async () => {
      const env: Env = {
        BIRDEYE_API_KEY: 'secret-be-123',
        SOLSCAN_API_KEY: 'secret-ss-123',
        CRYPTOPANIC_API_KEY: 'secret-cp-123',
      };
      const failFetch: typeof fetch = async () => jsonResponse({ message: 'rate limited' }, 429);

      const [birdeye, solscan, cryptopanic] = await Promise.all([
        fetchBirdeyeBooster(SAMPLE_MINTS.JUP, env, { fetchFn: failFetch }),
        fetchSolscanWhaleVelocity(SAMPLE_MINTS.JUP, env, { fetchFn: failFetch }),
        fetchCryptoPanicAlerts('JUP', env, { fetchFn: failFetch }),
      ]);

      expect(birdeye).toEqual({ available: false, unavailableReason: 'RATE_LIMITED' });
      expect(solscan).toEqual({ available: false, unavailableReason: 'RATE_LIMITED' });
      expect(cryptopanic).toEqual({ available: false, unavailableReason: 'RATE_LIMITED' });
      const serialized = JSON.stringify({ birdeye, solscan, cryptopanic });
      expect(serialized).not.toContain('secret-be-123');
      expect(serialized).not.toContain('secret-ss-123');
      expect(serialized).not.toContain('secret-cp-123');
    });

    it('enforces AbortController timeouts and invalid input guards cleanly', async () => {
      const slowFetch: typeof fetch = (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });

      const env: Env = {
        BIRDEYE_API_KEY: 'key1',
        SOLSCAN_API_KEY: 'key2',
        CRYPTOPANIC_API_KEY: 'key3',
      };

      const [rugTimeout, dexTimeout, beTimeout, ssTimeout, cpTimeout] = await Promise.all([
        fetchRugCheckSummary(SAMPLE_MINTS.JUP, env, { fetchFn: slowFetch, timeoutMs: 15 }),
        fetchDexScreenerFlow(SAMPLE_MINTS.JUP, env, { fetchFn: slowFetch, timeoutMs: 15 }),
        fetchBirdeyeBooster(SAMPLE_MINTS.JUP, env, { fetchFn: slowFetch, timeoutMs: 15 }),
        fetchSolscanWhaleVelocity(SAMPLE_MINTS.JUP, env, { fetchFn: slowFetch, timeoutMs: 15 }),
        fetchCryptoPanicAlerts('JUP', env, { fetchFn: slowFetch, timeoutMs: 15 }),
      ]);

      expect(rugTimeout.unavailableReason).toBe('TIMEOUT');
      expect(dexTimeout.unavailableReason).toBe('TIMEOUT');
      expect(beTimeout.unavailableReason).toBe('TIMEOUT');
      expect(ssTimeout.unavailableReason).toBe('TIMEOUT');
      expect(cpTimeout.unavailableReason).toBe('TIMEOUT');

      let calls = 0;
      const countFetch: typeof fetch = async () => {
        calls += 1;
        return jsonResponse({});
      };
      const badRug = await fetchRugCheckSummary('not-a-mint', env, { fetchFn: countFetch });
      const badDex = await fetchDexScreenerFlow('not-a-mint', env, { fetchFn: countFetch });
      const badCp = await fetchCryptoPanicAlerts('   ', env, { fetchFn: countFetch });
      expect(calls).toBe(0);
      expect(badRug.unavailableReason).toBe('INVALID_MINT');
      expect(badDex.unavailableReason).toBe('INVALID_MINT');
      expect(badCp.unavailableReason).toBe('SYMBOL_UNAVAILABLE');
    });
  });
});
