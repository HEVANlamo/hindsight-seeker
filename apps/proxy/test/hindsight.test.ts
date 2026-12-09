import { beforeEach, describe, expect, it } from 'vitest';
import {
  DailyChallengeResponseSchema,
  EndlessDeckResponseSchema,
  SAMPLE_MINTS,
  WalletMirrorResponseSchema,
  isValidSolanaAddress,
} from '@tapcheck/shared';
import {
  isTrainableCandleCard,
  isTrainableOhlcv,
} from '../src/services/hindsight';
import { createApp } from '../src/index';
import {
  clearMemoryCache,
  clearRateLimitMemoryStore,
} from '../src/services/cache';
import type { Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function makeMint(seed: number): string {
  const bytes = new Uint8Array(32);
  bytes[0] = 1 + (seed % 250);
  for (let i = 1; i < 32; i += 1) {
    bytes[i] = ((seed * 37 + i * 19) % 251) + 1;
  }
  const digits = [0];
  for (let i = 0; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]];
  }
  if (!isValidSolanaAddress(out)) {
    throw new Error(`Invalid generated mint for seed ${seed}: ${out}`);
  }
  return out;
}

const TEST_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const EMPTY_WALLET = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL';
const RAY_MINT = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
const ORCA_MINT = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE';
const KMNO_MINT = 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS';
const PYTH_MINT = 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3';
const CANDIDATE_MINTS = Array.from({ length: 8 }, (_, idx) => makeMint(idx + 20));
const MOCK_HELIUS_MAINNET_URL = ['https:', '//mainnet.helius-rpc.com/?api-key=mock'].join('');

const DEMO_POOLS: Record<string, { symbol: string; name: string; pool: string; spot: number; hist: number }> = {
  [SAMPLE_MINTS.SOL]: { symbol: 'SOL', name: 'Wrapped SOL', pool: 'PoolSOL111111111111111111111111111111111111', spot: 180, hist: 150 },
  [SAMPLE_MINTS.JUP]: { symbol: 'JUP', name: 'Jupiter', pool: 'PoolJUP111111111111111111111111111111111111', spot: 1.4, hist: 0.7 },
  [ORCA_MINT]: { symbol: 'ORCA', name: 'Orca', pool: 'PoolORCA11111111111111111111111111111111111', spot: 4.0, hist: 2.0 },
  [PYTH_MINT]: { symbol: 'PYTH', name: 'Pyth Network', pool: 'PoolPYTH11111111111111111111111111111111111', spot: 0.45, hist: 0.3 },
  [RAY_MINT]: { symbol: 'RAY', name: 'Raydium', pool: 'PoolRAY111111111111111111111111111111111111', spot: 2.5, hist: 5.0 },
  [KMNO_MINT]: { symbol: 'KMNO', name: 'Kamino', pool: 'PoolKMNO11111111111111111111111111111111111', spot: 0.04, hist: 0.1 },
};

function makePoolListPayload(mints: string[], prefix: string) {
  return {
    data: mints.map((mint, idx) => {
      const poolAddr = makeMint(200 + idx + (prefix === 'new' ? 30 : 0));
      return {
        id: `solana_${poolAddr}`,
        type: 'pool',
        attributes: {
          address: poolAddr,
          name: `${prefix.toUpperCase()}${idx} / SOL`,
          base_token_price_usd: String(0.5 + idx * 0.1),
          price_change_percentage: { h24: idx % 2 === 0 ? '24.5' : '-18.2' },
          reserve_in_usd: String(120_000 + idx * 25_000),
          volume_usd: { h24: '85000' },
          pool_created_at: '2026-10-01T00:00:00.000Z',
        },
        relationships: {
          base_token: { data: { id: `solana_${mint}` } },
          quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
        },
      };
    }),
    included: mints.map((mint, idx) => ({
      id: `solana_${mint}`,
      type: 'token',
      attributes: {
        address: mint,
        symbol: `${prefix.toUpperCase()}${idx}`,
        name: `${prefix} Token ${idx}`,
        price_usd: String(0.5 + idx * 0.1),
      },
    })),
  };
}

describe('HINDSIGHT proxy endpoints', () => {
  beforeEach(() => {
    clearMemoryCache();
    clearRateLimitMemoryStore();
  });

  it('GET /api/hindsight/mirror/demo prices baseline from live CoinGecko endpoints and caches in KV', async () => {
    let upstreamCalls = 0;
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 12, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          upstreamCalls += 1;
          const url = typeof input === 'string' ? input : input.toString();

          if (url.includes('/tokens/multi/')) {
            const entries = Object.entries(DEMO_POOLS);
            return jsonResponse({
              data: entries.map(([mint, cfg]) => ({
                id: `solana_${mint}`,
                type: 'token',
                attributes: {
                  address: mint,
                  symbol: cfg.symbol,
                  name: cfg.name,
                  price_usd: String(cfg.spot),
                },
                relationships: {
                  top_pools: { data: [{ id: `solana_${cfg.pool}`, type: 'pool' }] },
                },
              })),
              included: entries.map(([mint, cfg]) => ({
                id: `solana_${cfg.pool}`,
                type: 'pool',
                attributes: { address: cfg.pool, base_token_price_usd: String(cfg.spot) },
                relationships: {
                  base_token: { data: { id: `solana_${mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }

          const poolMatch = Object.values(DEMO_POOLS).find((cfg) => url.includes(cfg.pool));
          if (poolMatch && url.includes('/ohlcv/day')) {
            const ts0 = Math.floor(Date.UTC(2026, 10, 23, 0, 0, 0) / 1000);
            const ts1 = Math.floor(Date.UTC(2026, 11, 6, 0, 0, 0) / 1000);
            return jsonResponse({
              data: {
                attributes: {
                  ohlcv_list: [
                    [ts0, poolMatch.hist, poolMatch.hist * 1.05, poolMatch.hist * 0.95, poolMatch.hist, 100000],
                    [ts1, poolMatch.spot, poolMatch.spot * 1.05, poolMatch.spot * 0.95, poolMatch.spot, 120000],
                  ],
                },
              },
            });
          }

          return jsonResponse({ error: 'not found' }, 404);
        },
      },
    });

    const first = await app.request('http://localhost/api/hindsight/mirror/demo', {}, env);
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('public, max-age=30, stale-while-revalidate=120');

    const json = await first.json();
    const parsed = WalletMirrorResponseSchema.parse(json);
    expect(parsed.wallet).toBe('demo');
    expect(parsed.displayLabel).toBe('Active Trader');
    expect(parsed.isDemo).toBe(true);
    expect(parsed.paperHandsTop.length).toBe(3); // JUP, ORCA, PYTH
    expect(parsed.bestDodges.length).toBe(2); // RAY, KMNO
    expect(parsed.totalMissedUsd).toBe(2500); // +1000 + 1000 + 500
    expect(parsed.totalDodgedUsd).toBe(1100); // |-500| + |-600|
    expect(parsed.archetype).toBe('PAPER_HANDS');
    expect(upstreamCalls).toBeGreaterThan(0);

    const callsAfterFirst = upstreamCalls;
    const second = await app.request('http://localhost/api/hindsight/mirror/demo', {}, env);
    expect(second.status).toBe(200);
    expect(upstreamCalls).toBe(callsAfterFirst);
  });

  it('GET /api/hindsight/mirror/:wallet parses real CoinGecko trades + Helius RPC holdings and rejects invalid addresses', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: MOCK_HELIUS_MAINNET_URL,
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 12, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input, init) => {
          const url = typeof input === 'string' ? input : input.toString();

          if (url.includes('helius-rpc.com')) {
            const rpcBody = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
            if (rpcBody.method === 'getBalance') {
              return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 2_000_000_000 } });
            }
            if (rpcBody.method === 'getTokenAccountsByOwner') {
              const params = (JSON.parse(String(init?.body ?? '{}')) as { params?: any[] }).params ?? [];
              const programId = params[1]?.programId;
              if (programId === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') {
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
                                mint: SAMPLE_MINTS.USDC,
                                tokenAmount: { uiAmount: 500, decimals: 6 },
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                });
              }
              return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: [] } });
            }
          }

          if (url.includes(`/wallets/${TEST_WALLET}/trades`)) {
            return jsonResponse({
              data: [
                {
                  id: 't1',
                  type: 'trade',
                  attributes: {
                    kind: 'sell',
                    from_token_address: SAMPLE_MINTS.JUP,
                    to_token_address: SAMPLE_MINTS.USDC,
                    from_token_amount: '1000',
                    price_from_in_usd: '0.5',
                    volume_in_usd: '500',
                    block_timestamp: '2026-12-01T00:00:00Z',
                    is_anomalous: false,
                  },
                },
                {
                  id: 't2',
                  type: 'trade',
                  attributes: {
                    kind: 'sell',
                    from_token_address: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
                    to_token_address: SAMPLE_MINTS.SOL,
                    from_token_amount: '10000',
                    price_from_in_usd: '0.05',
                    volume_in_usd: '500',
                    block_timestamp: '2026-12-02T00:00:00Z',
                    is_anomalous: false,
                  },
                },
              ],
            });
          }

          if (url.includes('/tokens/multi/')) {
            return jsonResponse({
              data: [
                {
                  id: `solana_${SAMPLE_MINTS.SOL}`,
                  type: 'token',
                  attributes: { address: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL', price_usd: '200' },
                  relationships: { top_pools: { data: [{ id: 'solana_PoolSOL', type: 'pool' }] } },
                },
                {
                  id: `solana_${SAMPLE_MINTS.JUP}`,
                  type: 'token',
                  attributes: { address: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter', price_usd: '1.5' },
                },
                {
                  id: `solana_${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`,
                  type: 'token',
                  attributes: { address: SAMPLE_MINTS.LONG_TAIL_SAMPLE, symbol: 'MNGO', name: 'Mango', price_usd: '0.01' },
                },
              ],
              included: [
                {
                  id: 'solana_PoolSOL',
                  type: 'pool',
                  attributes: { address: 'PoolSOL', base_token_price_usd: '200' },
                  relationships: {
                    base_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                    quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                  },
                },
              ],
            });
          }

          if (url.includes('PoolSOL/ohlcv/day')) {
            return jsonResponse({
              data: {
                attributes: {
                  ohlcv_list: [
                    [Math.floor(Date.UTC(2026, 11, 1) / 1000), 100, 105, 95, 100, 1000],
                    [Math.floor(Date.UTC(2026, 11, 2) / 1000), 100, 105, 95, 100, 1000],
                  ],
                },
              },
            });
          }

          return jsonResponse({ error: 'not found' }, 404);
        },
      },
    });

    const badRes = await app.request('http://localhost/api/hindsight/mirror/not-a-wallet', {}, env);
    expect(badRes.status).toBe(400);
    expect(((await badRes.json()) as { error: string }).error).toBe('INVALID_WALLET');

    const res = await app.request(`http://localhost/api/hindsight/mirror/${TEST_WALLET}`, {}, env);
    expect(res.status).toBe(200);
    const parsed = WalletMirrorResponseSchema.parse(await res.json());
    expect(parsed.isDemo).toBe(false);
    expect(parsed.actualPortfolioUsd).toBe(900); // 2 SOL * 200 + 500 USDC
    expect(parsed.paperHandsTop).toHaveLength(1);
    expect(parsed.paperHandsTop[0].symbol).toBe('JUP');
    expect(parsed.paperHandsTop[0].missedDeltaUsd).toBe(1000);
    expect(parsed.bestDodges).toHaveLength(1);
    expect(parsed.bestDodges[0].symbol).toBe('MNGO');
    expect(parsed.bestDodges[0].missedDeltaUsd).toBe(-400);
    expect(parsed.ifHeldSolUsd).toBe(1900); // 900 + (500*2-500) + (500*2-500)
    expect(parsed.archetype).toBe('PAPER_HANDS');
  });

  it('GET /api/hindsight/mirror/:wallet returns honest empty state for 0-trade wallet', async () => {
    const env: Env = {
      TAPCHECK_KV: createMockKv(),
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 12, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('solana.com')) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 0 } });
          }
          if (url.includes(`/wallets/${EMPTY_WALLET}/trades`)) {
            return jsonResponse({ data: [] });
          }
          if (url.includes('/tokens/multi/')) {
            return jsonResponse({
              data: [
                {
                  id: `solana_${SAMPLE_MINTS.SOL}`,
                  type: 'token',
                  attributes: { address: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL', price_usd: '200' },
                },
              ],
            });
          }
          return jsonResponse({ data: [] });
        },
      },
    });

    const res = await app.request(`http://localhost/api/hindsight/mirror/${EMPTY_WALLET}`, {}, env);
    expect(res.status).toBe(200);
    const parsed = WalletMirrorResponseSchema.parse(await res.json());
    expect(parsed.isDemo).toBe(false);
    expect(parsed.paperHandsTop).toEqual([]);
    expect(parsed.bestDodges).toEqual([]);
    expect(parsed.totalMissedUsd).toBe(0);
    expect(parsed.totalDodgedUsd).toBe(0);
    expect(parsed.actualPortfolioUsd).toBe(0);
    expect(parsed.ifHeldSolUsd).toBe(0);
    expect(parsed.archetype).toBe('DIAMOND_VAULT');
  });

  it('GET /api/hindsight/daily builds 5 deterministic UTC-seeded cards, splits 70/30, never calls new_pools, and caches 300s', async () => {
    let ohlcvCalls = 0;
    const requestedUrls: string[] = [];
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 13, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          requestedUrls.push(url);
          if (url.includes('/trending_pools')) {
            return jsonResponse(makePoolListPayload(CANDIDATE_MINTS.slice(0, 8), 'trd'));
          }
          if (url.includes('/tokens/multi/')) {
            return jsonResponse({ data: [], included: [] });
          }
          if (url.includes('/ohlcv/hour')) {
            ohlcvCalls += 1;
            const isPump = ohlcvCalls % 2 === 1;
            const list = Array.from({ length: 24 }, (_, idx) => {
              const price = idx < 17 ? 1.0 + idx * 0.01 : isPump ? 1.35 + (idx - 17) * 0.04 : 0.78 - (idx - 17) * 0.02;
              return [1_700_000_000 + idx * 3600, price, price * 1.03, price * 0.97, price, 5000];
            });
            return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
          }
          return jsonResponse({ error: 'not found' }, 404);
        },
      },
    });

    const first = await app.request('http://localhost/api/hindsight/daily', {}, env);
    expect(first.status).toBe(200);
    expect(requestedUrls.some((u) => u.includes('/new_pools'))).toBe(false);
    const parsed = DailyChallengeResponseSchema.parse(await first.json());
    expect(parsed.dateKey).toBe('2026-12-07');
    expect(parsed.cards).toHaveLength(5);
    expect(new Set(parsed.cards.map((c) => c.mint)).size).toBe(5);
    for (const card of parsed.cards) {
      expect(card.visibleCandles.length).toBeGreaterThanOrEqual(8);
      expect(card.revealCandles.length).toBeGreaterThanOrEqual(4);
      expect(card.liquidityUsd).toBeGreaterThanOrEqual(50_000);
      expect(card.exit1kSlippagePct).not.toBeNull();
      expect(isTrainableCandleCard(card)).toBe(true);
    }

    const callsAfterFirst = ohlcvCalls;
    const second = await app.request('http://localhost/api/hindsight/daily', {}, env);
    expect(second.status).toBe(200);
    expect(ohlcvCalls).toBe(callsAfterFirst);
  });

  it('serves :stale KV fallback on 429 after fresh TTL expiry, and returns 429 when no :stale exists', async () => {
    let now = Date.UTC(2026, 11, 7, 12, 0, 0);
    let return429 = false;
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => now,
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          if (return429) {
            return jsonResponse({ error: 'rate limit' }, 429, { 'Retry-After': '2' });
          }
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/trending_pools')) {
            return jsonResponse(makePoolListPayload(CANDIDATE_MINTS.slice(0, 5), 'trd'));
          }
          if (url.includes('/ohlcv/hour')) {
            const list = Array.from({ length: 24 }, (_, idx) => {
              const close = idx < 17 ? 1 + idx * 0.01 : 1.4 + (idx - 17) * 0.03;
              return [
                1_700_000_000 + idx * 3600,
                close,
                close * 1.05,
                close * 0.95,
                close,
                1000,
              ];
            });
            return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
          }
          if (url.includes('/tokens/multi/')) {
            const entries = Object.entries(DEMO_POOLS);
            return jsonResponse({
              data: entries.map(([mint, cfg]) => ({
                id: `solana_${mint}`,
                type: 'token',
                attributes: { address: mint, symbol: cfg.symbol, name: cfg.name, price_usd: String(cfg.spot) },
                relationships: { top_pools: { data: [{ id: `solana_${cfg.pool}`, type: 'pool' }] } },
              })),
              included: entries.map(([mint, cfg]) => ({
                id: `solana_${cfg.pool}`,
                type: 'pool',
                attributes: { address: cfg.pool, base_token_price_usd: String(cfg.spot) },
                relationships: {
                  base_token: { data: { id: `solana_${mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }
          const poolMatch = Object.values(DEMO_POOLS).find((cfg) => url.includes(cfg.pool));
          if (poolMatch && url.includes('/ohlcv/day')) {
            return jsonResponse({
              data: { attributes: { ohlcv_list: [[1_700_000_000, poolMatch.hist, poolMatch.hist, poolMatch.hist, poolMatch.hist, 1000]] } },
            });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    // Warm both caches
    expect((await app.request('http://localhost/api/hindsight/mirror/demo', {}, env)).status).toBe(200);
    expect((await app.request('http://localhost/api/hindsight/daily', {}, env)).status).toBe(200);

    // Expire fresh TTLs (mirror=60s, daily=300s) while keeping within 3600s stale TTL, then trigger 429
    now += 400_000;
    return429 = true;
    clearMemoryCache(); // Force reading from KV (not isolate memory)

    const staleMirror = await app.request('http://localhost/api/hindsight/mirror/demo', {}, env);
    expect(staleMirror.status).toBe(200);
    expect(((await staleMirror.json()) as { stale?: boolean }).stale).toBe(true);

    const staleDaily = await app.request('http://localhost/api/hindsight/daily', {}, env);
    expect(staleDaily.status).toBe(200);
    expect(((await staleDaily.json()) as { stale?: boolean }).stale).toBe(true);

    // Cold KV & cold isolate with 429 must return 429 RATE_LIMITED (never fake numbers)
    clearMemoryCache();
    clearRateLimitMemoryStore();
    const coldEnv: Env = {
      TAPCHECK_KV: createMockKv(),
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };
    const coldMirror = await app.request('http://localhost/api/hindsight/mirror/demo', {}, coldEnv);
    expect(coldMirror.status).toBe(429);
    const coldDaily = await app.request('http://localhost/api/hindsight/daily', {}, coldEnv);
    expect(coldDaily.status).toBe(429);
  });

  it('enforces 60 req/min per-IP KV rate limit on hindsight routes', async () => {
    let now = Date.UTC(2026, 11, 7, 12, 0, 0);
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => now,
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/tokens/multi/')) {
            const entries = Object.entries(DEMO_POOLS);
            return jsonResponse({
              data: entries.map(([mint, cfg]) => ({
                id: `solana_${mint}`,
                type: 'token',
                attributes: { address: mint, symbol: cfg.symbol, name: cfg.name, price_usd: String(cfg.spot) },
                relationships: { top_pools: { data: [{ id: `solana_${cfg.pool}`, type: 'pool' }] } },
              })),
              included: entries.map(([mint, cfg]) => ({
                id: `solana_${cfg.pool}`,
                type: 'pool',
                attributes: { address: cfg.pool, base_token_price_usd: String(cfg.spot) },
                relationships: {
                  base_token: { data: { id: `solana_${mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }
          const poolMatch = Object.values(DEMO_POOLS).find((cfg) => url.includes(cfg.pool));
          if (poolMatch && url.includes('/ohlcv/day')) {
            return jsonResponse({
              data: { attributes: { ohlcv_list: [[1_700_000_000, poolMatch.hist, poolMatch.hist, poolMatch.hist, poolMatch.hist, 1000]] } },
            });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    for (let i = 0; i < 60; i += 1) {
      const res = await app.request(
        'http://localhost/api/hindsight/mirror/demo',
        { headers: { 'CF-Connecting-IP': '198.51.100.10' } },
        env,
      );
      expect(res.status).toBe(200);
    }

    const blocked = await app.request(
      'http://localhost/api/hindsight/mirror/demo',
      { headers: { 'CF-Connecting-IP': '198.51.100.10' } },
      env,
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
    expect(((await blocked.json()) as { error: string }).error).toBe('RATE_LIMITED');

    // Different IP still succeeds
    const otherIp = await app.request(
      'http://localhost/api/hindsight/mirror/demo',
      { headers: { 'CF-Connecting-IP': '198.51.100.20' } },
      env,
    );
    expect(otherIp.status).toBe(200);

    // Next minute window resets IP quota
    now += 60_000;
    const resetRes = await app.request(
      'http://localhost/api/hindsight/mirror/demo',
      { headers: { 'CF-Connecting-IP': '198.51.100.10' } },
      env,
    );
    expect(resetRes.status).toBe(200);
  });

  it('GET /api/hindsight/endless serves paginated infinite rotating deck with KV SWR and wraps cleanly past totalDeckSize', async () => {
    let now = Date.UTC(2026, 11, 7, 15, 0, 0);
    let return429 = false;
    let ohlcvCalls = 0;
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      hindsightOpts: {
        nowFn: () => now,
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          if (return429) {
            return jsonResponse({ error: 'rate limit' }, 429, { 'Retry-After': '5' });
          }
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/trending_pools')) {
            return jsonResponse(makePoolListPayload(CANDIDATE_MINTS.slice(0, 8), 'trd'));
          }
          if (url.includes('/new_pools')) {
            throw new Error('new_pools must never be called');
          }
          if (url.includes('/tokens/multi/')) {
            return jsonResponse({ data: [], included: [] });
          }
          if (url.includes('/pools?')) {
            return jsonResponse({ data: [], included: [] });
          }
          if (url.includes('/ohlcv/hour')) {
            ohlcvCalls += 1;
            const list = Array.from({ length: 36 }, (_, idx) => {
              const p = 1 + idx * 0.03;
              return [1_700_000_000 + idx * 3600, p, p * 1.02, p * 0.98, p, 3000];
            });
            return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const page1Res = await app.request('http://localhost/api/hindsight/endless?cursor=0&limit=10', {}, env);
    expect(page1Res.status).toBe(200);
    expect(page1Res.headers.get('Cache-Control')).toContain('max-age=60');
    const page1 = EndlessDeckResponseSchema.parse(await page1Res.json());
    expect(page1.hasMore).toBe(true);
    expect(page1.cards).toHaveLength(10);
    expect(page1.totalDeckSize).toBe(16); // 8 candidates x 2 historical windows each

    // Wrapped cursor uses zero extra OHLCV calls and generates unique infinite card IDs
    const callsBeforeWrap = ohlcvCalls;
    const wrapRes = await app.request(
      `http://localhost/api/hindsight/endless?cursor=${page1.totalDeckSize}&limit=5`,
      {},
      env,
    );
    expect(wrapRes.status).toBe(200);
    expect(ohlcvCalls).toBe(callsBeforeWrap);
    const wrapped = EndlessDeckResponseSchema.parse(await wrapRes.json());
    expect(wrapped.hasMore).toBe(true);
    expect(wrapped.cards).toHaveLength(5);
    expect(wrapped.cards[0].index).toBe(page1.totalDeckSize);
    expect(wrapped.cards[0].id).toContain('-c1-');

    // Expire fresh TTL (1800s) and hit 429 -> serves :stale cleanly
    now += 1_900_000;
    return429 = true;
    clearMemoryCache();
    const staleRes = await app.request('http://localhost/api/hindsight/endless?cursor=0&limit=5', {}, env);
    expect(staleRes.status).toBe(200);
    const staleJson = EndlessDeckResponseSchema.parse(await staleRes.json());
    expect(staleJson.stale).toBe(true);
  });

  it('GET /api/hindsight/mirror supports distinct demo/degen/diamond presets (14d/7d/28d) with exitOhlcvCandles and .skr resolution', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const allPresetMints: Record<string, { symbol: string; pool: string; spot: number; base: number; slope: number }> = {
      [SAMPLE_MINTS.SOL]: { symbol: 'SOL', pool: 'PoolSOL111111111111111111111111111111111111', spot: 180, base: 140, slope: 1.2 },
      [SAMPLE_MINTS.JUP]: { symbol: 'JUP', pool: 'PoolJUP111111111111111111111111111111111111', spot: 1.5, base: 0.6, slope: 0.03 },
      [RAY_MINT]: { symbol: 'RAY', pool: 'PoolRAY111111111111111111111111111111111111', spot: 2.5, base: 4.5, slope: -0.05 },
      [ORCA_MINT]: { symbol: 'ORCA', pool: 'PoolORC111111111111111111111111111111111111', spot: 3.6, base: 2.1, slope: 0.04 },
      [KMNO_MINT]: { symbol: 'KMNO', pool: 'PoolKMN111111111111111111111111111111111111', spot: 0.08, base: 0.05, slope: 0.001 },
      [PYTH_MINT]: { symbol: 'PYTH', pool: 'PoolPYT111111111111111111111111111111111111', spot: 0.4, base: 0.25, slope: 0.005 },
      EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: { symbol: 'WIF', pool: 'PoolWIF111111111111111111111111111111111111', spot: 3.1, base: 1.8, slope: 0.04 },
      [SAMPLE_MINTS.BONK]: { symbol: 'BONK', pool: 'PoolBNK111111111111111111111111111111111111', spot: 0.00004, base: 0.00002, slope: 0.0000005 },
      '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr': { symbol: 'POPCAT', pool: 'PoolPOP111111111111111111111111111111111111', spot: 0.9, base: 0.4, slope: 0.015 },
      MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5: { symbol: 'MEW', pool: 'PoolMEW111111111111111111111111111111111111', spot: 0.01, base: 0.005, slope: 0.0001 },
      ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82: { symbol: 'BOME', pool: 'PoolBOM111111111111111111111111111111111111', spot: 0.002, base: 0.005, slope: -0.00005 },
      jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: { symbol: 'JTO', pool: 'PoolJTO111111111111111111111111111111111111', spot: 2.2, base: 1.1, slope: 0.03 },
      hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux: { symbol: 'HNT', pool: 'PoolHNT111111111111111111111111111111111111', spot: 6.2, base: 4.0, slope: 0.06 },
      rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof: { symbol: 'RENDER', pool: 'PoolRND111111111111111111111111111111111111', spot: 6.5, base: 4.8, slope: 0.05 },
    };

    const solOhlcvCalls: string[] = [];

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 12, 0, 0),
        sleepFn: async () => undefined,
        resolveSkrDomainFn: async (domain) => {
          if (domain === 'seekerwhale.skr') return EMPTY_WALLET;
          return null;
        },
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/tokens/multi/')) {
            const entries = Object.entries(allPresetMints);
            return jsonResponse({
              data: entries.map(([mint, cfg]) => ({
                id: `solana_${mint}`,
                type: 'token',
                attributes: { address: mint, symbol: cfg.symbol, name: cfg.symbol, price_usd: String(cfg.spot) },
                relationships: { top_pools: { data: [{ id: `solana_${cfg.pool}`, type: 'pool' }] } },
              })),
              included: entries.map(([mint, cfg]) => ({
                id: `solana_${cfg.pool}`,
                type: 'pool',
                attributes: { address: cfg.pool, base_token_price_usd: String(cfg.spot) },
                relationships: {
                  base_token: { data: { id: `solana_${mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }
          const matchedPool = Object.values(allPresetMints).find((cfg) => url.includes(cfg.pool));
          if (matchedPool && url.includes('/ohlcv/day')) {
            if (matchedPool.symbol === 'SOL') {
              solOhlcvCalls.push(url);
            }
            const startSec = Math.floor(Date.UTC(2026, 10, 7, 0, 0, 0) / 1000);
            const list = Array.from({ length: 30 }, (_, idx) => {
              const close = matchedPool.base + idx * matchedPool.slope;
              return [
                startSec + idx * 86_400,
                close,
                close * 1.05,
                close * 0.95,
                close,
                1000,
              ];
            });
            return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
          }
          if (url.includes('/wallets/')) {
            return jsonResponse({ data: [] });
          }
          return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 0 } });
        },
      },
    });

    const demoRes = await app.request('http://localhost/api/hindsight/mirror/demo', {}, env);
    expect(demoRes.status).toBe(200);
    const demo = WalletMirrorResponseSchema.parse(await demoRes.json());
    expect(demo.wallet).toBe('demo');
    expect(demo.displayLabel).toBe('Active Trader');
    expect(demo.isDemo).toBe(true);

    const degenRes = await app.request('http://localhost/api/hindsight/mirror/degen', {}, env);
    expect(degenRes.status).toBe(200);
    const degen = WalletMirrorResponseSchema.parse(await degenRes.json());
    expect(degen.wallet).toBe('degen');
    expect(degen.displayLabel).toBe('Meme Trader');
    expect(degen.isDemo).toBe(true);
    expect(degen.paperHandsTop[0]?.exitOhlcvCandles?.length).toBeGreaterThanOrEqual(2);

    const diamondRes = await app.request('http://localhost/api/hindsight/mirror/diamond', {}, env);
    expect(diamondRes.status).toBe(200);
    const diamond = WalletMirrorResponseSchema.parse(await diamondRes.json());
    expect(diamond.wallet).toBe('diamond');
    expect(diamond.displayLabel).toBe('SOL Holder');

    // Distinct displayLabels across all 3 presets
    expect(new Set([demo.displayLabel, degen.displayLabel, diamond.displayLabel]).size).toBe(3);

    // Distinct horizonDays (14d vs 7d vs 28d) pick candles at indices 15, 22, 1
    const demoJup = [...demo.paperHandsTop, ...demo.bestDodges].find((t) => t.symbol === 'JUP');
    const diamondJup = [...diamond.paperHandsTop, ...diamond.bestDodges].find((t) => t.symbol === 'JUP');
    const degenFirst = degen.paperHandsTop[0] ?? degen.bestDodges[0];
    expect(demoJup?.tradedAt).toBe(new Date(Date.UTC(2026, 10, 22, 0, 0, 0)).toISOString()); // idx 15 (14d)
    expect(degenFirst?.tradedAt).toBe(new Date(Date.UTC(2026, 10, 29, 0, 0, 0)).toISOString()); // idx 22 (7d)
    expect(diamondJup?.tradedAt).toBe(new Date(Date.UTC(2026, 10, 8, 0, 0, 0)).toISOString()); // idx 1 (28d)
    expect(demoJup?.exitPriceUsd).not.toBe(diamondJup?.exitPriceUsd);

    // SOL candles were fetched once and reused for diamond's SOL holding
    expect(solOhlcvCalls).toHaveLength(1);
    const diamondSol = [...diamond.paperHandsTop, ...diamond.bestDodges].find((t) => t.symbol === 'SOL');
    expect(diamondSol).toBeDefined();
    expect(diamondSol?.tradedAt).toBe(new Date(Date.UTC(2026, 10, 8, 0, 0, 0)).toISOString());
    expect(diamond.paperHandsTop[0]?.exitOhlcvCandles?.length).toBeGreaterThanOrEqual(2);

    const skrOkRes = await app.request('http://localhost/api/hindsight/mirror/SeekerWhale.skr', {}, env);
    expect(skrOkRes.status).toBe(200);
    const skrMirror = WalletMirrorResponseSchema.parse(await skrOkRes.json());
    expect(skrMirror.wallet).toBe(EMPTY_WALLET);
    expect(skrMirror.displayLabel).toBe('seekerwhale.skr');

    const skrNotFound = await app.request('http://localhost/api/hindsight/mirror/unclaimed123.skr', {}, env);
    expect(skrNotFound.status).toBe(404);

    const skrBad = await app.request('http://localhost/api/hindsight/mirror/sub.domain.skr', {}, env);
    expect(skrBad.status).toBe(400);
  });

  it('attaches up to 6 pre-exit candles and exitCandleIndex on presets and real wallets', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: MOCK_HELIUS_MAINNET_URL,
    };

    const startSec = Math.floor(Date.UTC(2026, 10, 1, 0, 0, 0) / 1000);
    const makeDaily36 = (base: number, slope: number) =>
      Array.from({ length: 36 }, (_, idx) => {
        const close = base + idx * slope;
        return [startSec + idx * 86_400, close, close * 1.03, close * 0.97, close, 1000];
      });

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 12, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('helius-rpc.com')) {
            return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 0 } });
          }
          if (url.includes(`/wallets/${TEST_WALLET}/trades`)) {
            const targetTs = new Date((startSec + 18 * 86_400) * 1000).toISOString();
            return jsonResponse({
              data: [
                {
                  id: 't1',
                  type: 'trade',
                  attributes: {
                    kind: 'sell',
                    from_token_address: SAMPLE_MINTS.JUP,
                    to_token_address: SAMPLE_MINTS.USDC,
                    from_token_amount: '1000',
                    price_from_in_usd: '1.14',
                    volume_in_usd: '1140',
                    block_timestamp: targetTs,
                    is_anomalous: false,
                  },
                },
              ],
            });
          }
          if (url.includes('/tokens/multi/')) {
            const entries = Object.entries(DEMO_POOLS);
            return jsonResponse({
              data: entries.map(([mint, cfg]) => ({
                id: `solana_${mint}`,
                type: 'token',
                attributes: { address: mint, symbol: cfg.symbol, name: cfg.name, price_usd: String(cfg.spot) },
                relationships: { top_pools: { data: [{ id: `solana_${cfg.pool}`, type: 'pool' }] } },
              })),
              included: entries.map(([mint, cfg]) => ({
                id: `solana_${cfg.pool}`,
                type: 'pool',
                attributes: { address: cfg.pool, base_token_price_usd: String(cfg.spot) },
                relationships: {
                  base_token: { data: { id: `solana_${mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }
          const matchedPool = Object.values(DEMO_POOLS).find((cfg) => url.includes(cfg.pool));
          if (matchedPool && url.includes('/ohlcv/day')) {
            const isDown = matchedPool.hist > matchedPool.spot;
            return jsonResponse({
              data: {
                attributes: {
                  ohlcv_list: makeDaily36(matchedPool.hist, isDown ? -0.02 : 0.03).slice(0, url.includes('limit=30') ? 30 : 36),
                },
              },
            });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const demoRes = await app.request('http://localhost/api/hindsight/mirror/demo', {}, env);
    expect(demoRes.status).toBe(200);
    const demo = WalletMirrorResponseSchema.parse(await demoRes.json());
    const presetTrade = demo.paperHandsTop[0];
    expect(presetTrade?.exitOhlcvCandles?.length).toBeGreaterThanOrEqual(20);
    expect(presetTrade?.exitCandleIndex).toBe(6);

    const realRes = await app.request(`http://localhost/api/hindsight/mirror/${TEST_WALLET}`, {}, env);
    expect(realRes.status).toBe(200);
    const real = WalletMirrorResponseSchema.parse(await realRes.json());
    const realTrade = real.paperHandsTop[0];
    expect(realTrade?.exitOhlcvCandles?.length).toBeGreaterThanOrEqual(15);
    expect(realTrade?.exitCandleIndex).toBe(6);
  });

  it('GET /api/hindsight/endless limits cold-build to 12 pools in 2 batches and interleaves Recent 1h / 30d History timeframeLabels', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };
    const sixteenMints = Array.from({ length: 16 }, (_, idx) => makeMint(idx + 50));
    const distinctPoolsFetched = new Set<string>();

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 7, 15, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('/trending_pools')) {
            return jsonResponse(makePoolListPayload(sixteenMints, 'trd'));
          }
          if (url.includes('/new_pools')) {
            throw new Error('new_pools must never be called');
          }
          if (url.includes('/tokens/multi/')) {
            return jsonResponse({ data: [], included: [] });
          }
          if (url.includes('/pools?')) {
            return jsonResponse({ data: [], included: [] });
          }
          const poolMatch = /\/pools\/([^/]+)\/ohlcv\/(hour|day)/.exec(url);
          if (poolMatch) {
            distinctPoolsFetched.add(poolMatch[1]);
            const isDay = poolMatch[2] === 'day';
            const count = isDay ? 30 : 48;
            const stepSec = isDay ? 86_400 : 3600;
            const list = Array.from({ length: count }, (_, idx) => {
              const p = 1 + idx * (isDay ? 0.04 : 0.02);
              return [1_700_000_000 + idx * stepSec, p, p * 1.02, p * 0.98, p, 3000];
            });
            return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const res = await app.request('http://localhost/api/hindsight/endless?cursor=0&limit=10', {}, env);
    expect(res.status).toBe(200);
    const parsed = EndlessDeckResponseSchema.parse(await res.json());
    expect(distinctPoolsFetched.size).toBe(12);
    expect(parsed.totalDeckSize).toBe(40);
    expect(parsed.cards).toHaveLength(10);
    for (let i = 0; i < parsed.cards.length; i += 1) {
      expect(parsed.cards[i].timeframeLabel).toBe(i % 2 === 0 ? 'Recent 1h' : '30d History');
      if (i > 0) {
        expect(parsed.cards[i].mint).not.toBe(parsed.cards[i - 1].mint);
      }
    }
  });

  it('isTrainableOhlcv and isTrainableCandleCard reject outliers, broken wicks, micro-liquidity, and flatlines', () => {
    const makeSeries = (
      count: number,
      opts: {
        priceFn?: (idx: number) => number;
        wickHighMult?: (idx: number) => number;
        wickLowMult?: (idx: number) => number;
      } = {},
    ) =>
      Array.from({ length: count }, (_, idx) => {
        const close = opts.priceFn ? opts.priceFn(idx) : 1 + idx * 0.02;
        return {
          timestamp: 1_700_000_000 + idx * 3600,
          open: close,
          high: close * (opts.wickHighMult ? opts.wickHighMult(idx) : 1.03),
          low: close * (opts.wickLowMult ? opts.wickLowMult(idx) : 0.97),
          close,
          volume: 5000,
        };
      });

    const validCandles = makeSeries(16);
    const validSplit = {
      visibleCandles: validCandles.slice(0, 11),
      revealCandles: validCandles.slice(11),
      movePct: 8.33,
    };
    expect(isTrainableOhlcv(validCandles, validSplit)).toBe(true);

    const baseCard = {
      id: '2026-12-07-0-So111111',
      dateKey: '2026-12-07',
      index: 0,
      mint: SAMPLE_MINTS.SOL,
      symbol: 'SOL',
      name: 'Solana',
      visibleCandles: validSplit.visibleCandles,
      revealCandles: validSplit.revealCandles,
      outcome: 'PUMP' as const,
      movePct: 8.33,
      liquidityUsd: 120_000,
      exit1kSlippagePct: 1.64,
      quickRiskLabel: 'SAFE · Healthy pool liquidity',
    };
    expect(isTrainableCandleCard(baseCard)).toBe(true);

    // 1. Outlier pump (+168,000% and >180%)
    expect(isTrainableOhlcv(validCandles, { ...validSplit, movePct: 168_000 })).toBe(false);
    expect(isTrainableCandleCard({ ...baseCard, movePct: 185 })).toBe(false);

    // 2. Broken outlier wick (high / low > 4.0)
    const brokenWickCandles = makeSeries(16, {
      wickHighMult: (idx) => (idx === 5 ? 4.5 : 1.03),
      wickLowMult: (idx) => (idx === 5 ? 0.9 : 0.97),
    });
    expect(
      isTrainableOhlcv(brokenWickCandles, {
        visibleCandles: brokenWickCandles.slice(0, 11),
        revealCandles: brokenWickCandles.slice(11),
        movePct: 8.33,
      }),
    ).toBe(false);
    expect(
      isTrainableCandleCard({
        ...baseCard,
        visibleCandles: brokenWickCandles.slice(0, 11),
        revealCandles: brokenWickCandles.slice(11),
      }),
    ).toBe(false);

    // 3. Micro-liquidity ($5,000 < $50,000)
    expect(isTrainableCandleCard({ ...baseCard, liquidityUsd: 5_000 })).toBe(false);
    expect(isTrainableCandleCard({ ...baseCard, liquidityUsd: 49_999 })).toBe(false);

    // 4. Dead flatline (< 1.5% move OR < 60% moving candles)
    expect(isTrainableOhlcv(validCandles, { ...validSplit, movePct: 0.9 })).toBe(false);
    expect(isTrainableCandleCard({ ...baseCard, movePct: -1.2 })).toBe(false);

    const flatWickCandles = makeSeries(16, {
      wickHighMult: (idx) => (idx < 8 ? 1.02 : 1.0),
      wickLowMult: (idx) => (idx < 8 ? 0.98 : 1.0),
    }); // 8/16 = 50% < 60%
    expect(
      isTrainableOhlcv(flatWickCandles, {
        visibleCandles: flatWickCandles.slice(0, 11),
        revealCandles: flatWickCandles.slice(11),
        movePct: 8.33,
      }),
    ).toBe(false);

    // 5. Too few candles (< 8 visible or < 4 reveal)
    expect(
      isTrainableOhlcv(validCandles.slice(0, 11), {
        visibleCandles: validCandles.slice(0, 7),
        revealCandles: validCandles.slice(7, 11),
        movePct: 8.33,
      }),
    ).toBe(false);
    expect(
      isTrainableOhlcv(validCandles.slice(0, 11), {
        visibleCandles: validCandles.slice(0, 8),
        revealCandles: validCandles.slice(8, 11),
        movePct: 8.33,
      }),
    ).toBe(false);
  });

  it('filters out micro-liquidity, outlier, broken-wick, and flatline pools while blending curated liquid Solana pools without calling new_pools', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const microMint = makeMint(301);
    const outlierMint = makeMint(302);
    const brokenWickMint = makeMint(303);
    const flatlineMint = makeMint(304);
    const flatMoveMint = makeMint(305);
    const healthyTrendMint = makeMint(306);

    const DRIFT_MINT = 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7';
    const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';

    const poolForMint: Record<string, string> = {
      [microMint]: makeMint(401),
      [outlierMint]: makeMint(402),
      [brokenWickMint]: makeMint(403),
      [flatlineMint]: makeMint(404),
      [flatMoveMint]: makeMint(405),
      [healthyTrendMint]: makeMint(406),
      [SAMPLE_MINTS.SOL]: 'PoolSOLTrain1111111111111111111111111111111',
      [SAMPLE_MINTS.JUP]: 'PoolJUPTrain1111111111111111111111111111111',
      [WIF_MINT]: 'PoolWIFTrain1111111111111111111111111111111',
      [SAMPLE_MINTS.BONK]: 'PoolBONKTrain111111111111111111111111111111',
      [DRIFT_MINT]: 'PoolDRIFTTrain11111111111111111111111111111',
    };

    const requestedUrls: string[] = [];

    const makeValidOhlcv = (count: number, stepSec: number) =>
      Array.from({ length: count }, (_, idx) => {
        const p = idx < Math.round(count * 0.7) ? 1 + idx * 0.01 : 1.3 + idx * 0.02;
        return [1_700_000_000 + idx * stepSec, p, p * 1.03, p * 0.97, p, 5000];
      });

    const app = createApp({
      hindsightOpts: {
        nowFn: () => Date.UTC(2026, 11, 8, 12, 0, 0),
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          requestedUrls.push(url);

          if (url.includes('/new_pools')) {
            throw new Error('new_pools must never be requested');
          }

          if (url.includes('/trending_pools')) {
            const entries = [
              { mint: microMint, symbol: 'MICRO', liq: '5000' },
              { mint: outlierMint, symbol: 'OUTLIER', liq: '200000' },
              { mint: brokenWickMint, symbol: 'WICK', liq: '200000' },
              { mint: flatlineMint, symbol: 'FLAT', liq: '200000' },
              { mint: flatMoveMint, symbol: 'STABLE', liq: '200000' },
              { mint: healthyTrendMint, symbol: 'TREND', liq: '75000' },
            ];
            return jsonResponse({
              data: entries.map((e) => ({
                id: `solana_${poolForMint[e.mint]}`,
                type: 'pool',
                attributes: {
                  address: poolForMint[e.mint],
                  name: `${e.symbol} / SOL`,
                  base_token_price_usd: '1.0',
                  price_change_percentage: { h24: '12.0' },
                  reserve_in_usd: e.liq,
                  pool_created_at: '2026-09-01T00:00:00.000Z',
                },
                relationships: {
                  base_token: { data: { id: `solana_${e.mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                },
              })),
              included: entries.map((e) => ({
                id: `solana_${e.mint}`,
                type: 'token',
                attributes: { address: e.mint, symbol: e.symbol, name: e.symbol, price_usd: '1.0' },
              })),
            });
          }

          if (url.includes('/tokens/multi/')) {
            const curated = [
              { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana', liq: '12000000' },
              { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter', liq: '8500000' },
              { mint: WIF_MINT, symbol: 'WIF', name: 'dogwifhat', liq: '4200000' },
              { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk', liq: '3100000' },
              { mint: DRIFT_MINT, symbol: 'DRIFT', name: 'Drift', liq: '1800000' },
            ];
            return jsonResponse({
              data: curated.map((c) => ({
                id: `solana_${c.mint}`,
                type: 'token',
                attributes: { address: c.mint, symbol: c.symbol, name: c.name, price_usd: '2.0' },
                relationships: {
                  top_pools: { data: [{ id: `solana_${poolForMint[c.mint]}`, type: 'pool' }] },
                },
              })),
              included: curated.map((c) => ({
                id: `solana_${poolForMint[c.mint]}`,
                type: 'pool',
                attributes: {
                  address: poolForMint[c.mint],
                  base_token_price_usd: '2.0',
                  reserve_in_usd: c.liq,
                  price_change_percentage: { h24: '8.5' },
                  pool_created_at: '2025-01-01T00:00:00.000Z',
                },
                relationships: {
                  base_token: { data: { id: `solana_${c.mint}` } },
                  quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                },
              })),
            });
          }

          if (url.includes('/pools?')) {
            return jsonResponse({ data: [], included: [] });
          }

          const ohlcvMatch = /\/pools\/([^/]+)\/ohlcv\/(hour|day)/.exec(url);
          if (ohlcvMatch) {
            const poolAddr = ohlcvMatch[1];
            const isDay = ohlcvMatch[2] === 'day';
            const count = isDay ? 30 : 48;
            const stepSec = isDay ? 86_400 : 3600;

            if (poolAddr === poolForMint[microMint]) {
              return jsonResponse({ data: { attributes: { ohlcv_list: makeValidOhlcv(count, stepSec) } } });
            }
            if (poolAddr === poolForMint[outlierMint]) {
              // +168,000% glitch pump (1 -> 1681)
              const list = Array.from({ length: count }, (_, idx) => {
                const p = idx < Math.round(count * 0.7) ? 1 : 1681;
                return [1_700_000_000 + idx * stepSec, p, p * 1.02, p * 0.98, p, 1000];
              });
              return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
            }
            if (poolAddr === poolForMint[brokenWickMint]) {
              // Broken outlier wick high/low = 6.0 > 4.0
              const list = Array.from({ length: count }, (_, idx) => {
                const p = idx < Math.round(count * 0.7) ? 1 : 1.25;
                return [1_700_000_000 + idx * stepSec, p, idx === 4 ? p * 6 : p * 1.02, p * 0.98, p, 1000];
              });
              return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
            }
            if (poolAddr === poolForMint[flatlineMint]) {
              // Flatline: all candles have high === low
              const list = Array.from({ length: count }, (_, idx) => {
                const p = idx < Math.round(count * 0.7) ? 1 : 1.15;
                return [1_700_000_000 + idx * stepSec, p, p, p, p, 1000];
              });
              return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
            }
            if (poolAddr === poolForMint[flatMoveMint]) {
              // Flat move (< 1.5% movePct)
              const list = Array.from({ length: count }, (_, idx) => {
                const p = idx < Math.round(count * 0.7) ? 1.0 : 1.005;
                return [1_700_000_000 + idx * stepSec, p, p * 1.01, p * 0.99, p, 1000];
              });
              return jsonResponse({ data: { attributes: { ohlcv_list: list } } });
            }
            return jsonResponse({ data: { attributes: { ohlcv_list: makeValidOhlcv(count, stepSec) } } });
          }

          return jsonResponse({}, 404);
        },
      },
    });

    const dailyRes = await app.request('http://localhost/api/hindsight/daily', {}, env);
    expect(dailyRes.status).toBe(200);
    const daily = DailyChallengeResponseSchema.parse(await dailyRes.json());
    expect(daily.cards).toHaveLength(5);

    const badMints = new Set([microMint, outlierMint, brokenWickMint, flatlineMint, flatMoveMint]);
    for (const card of daily.cards) {
      expect(badMints.has(card.mint)).toBe(false);
      expect(card.liquidityUsd).toBeGreaterThanOrEqual(50_000);
      expect(isTrainableCandleCard(card)).toBe(true);
    }

    // healthyTrendMint has $75k liquidity (< $100k), while all 5 curated blue-chips have >= $1M,
    // so sorting prefers >= $100k candidates first!
    expect(daily.cards.every((c) => c.liquidityUsd >= 100_000)).toBe(true);

    const endlessRes = await app.request('http://localhost/api/hindsight/endless?cursor=0&limit=15', {}, env);
    expect(endlessRes.status).toBe(200);
    const endless = EndlessDeckResponseSchema.parse(await endlessRes.json());
    expect(endless.cards.length).toBeGreaterThanOrEqual(5);
    for (const card of endless.cards) {
      expect(badMints.has(card.mint)).toBe(false);
      expect(card.liquidityUsd).toBeGreaterThanOrEqual(50_000);
      expect(isTrainableCandleCard(card)).toBe(true);
    }

    expect(requestedUrls.some((u) => u.includes('/new_pools'))).toBe(false);
  });
});
