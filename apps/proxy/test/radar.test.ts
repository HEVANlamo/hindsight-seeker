import { beforeEach, describe, expect, it } from 'vitest';
import {
  CLASSIC_RADAR_TOKENS,
  RadarResponseSchema,
  SAMPLE_MINTS,
  isValidSolanaAddress,
} from '@tapcheck/shared';
import { createApp } from '../src/index';
import { CACHE_TTLS, cacheGet, cacheSet, clearMemoryCache } from '../src/services/cache';
import { computeRadarPreScore, getSolanaLongTailRadar } from '../src/services/coingecko';
import type { Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function makeMint(seed: number): string {
  const bytes = new Uint8Array(32);
  bytes[0] = 1 + (seed % 250);
  for (let i = 1; i < 32; i += 1) {
    bytes[i] = ((seed * 31 + i * 17) % 251) + 1;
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
    throw new Error(`Generated invalid test mint for seed ${seed}: ${out}`);
  }
  return out;
}

const TEST_MINTS = Array.from({ length: 14 }, (_, idx) => makeMint(idx + 1));

function makePoolEntry(opts: {
  mint: string;
  poolAddress?: string;
  poolName?: string;
  symbol?: string;
  name?: string;
  priceUsd?: string | null;
  priceChange24h?: string | null;
  reserveUsd?: string | null;
  volume24hUsd?: string | null;
  createdAt?: string | null;
  includeToken?: boolean;
}) {
  const poolAddr = opts.poolAddress ?? makeMint(100 + opts.mint.charCodeAt(0));
  const pool = {
    id: `solana_${poolAddr}`,
    type: 'pool',
    attributes: {
      address: poolAddr,
      name: opts.poolName ?? `${opts.symbol ?? 'TOK'} / SOL`,
      base_token_price_usd: opts.priceUsd === undefined ? '0.42' : opts.priceUsd,
      price_change_percentage: {
        h24: opts.priceChange24h === undefined ? '12.5' : opts.priceChange24h,
      },
      reserve_in_usd: opts.reserveUsd === undefined ? '250000' : opts.reserveUsd,
      volume_usd: {
        h24: opts.volume24hUsd === undefined ? '90000' : opts.volume24hUsd,
      },
      pool_created_at:
        opts.createdAt === undefined ? '2026-01-01T00:00:00.000Z' : opts.createdAt,
    },
    relationships: {
      base_token: { data: { id: `solana_${opts.mint}` } },
      quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
    },
  };

  const includedToken =
    opts.includeToken === false
      ? null
      : {
          id: `solana_${opts.mint}`,
          type: 'token',
          attributes: {
            address: opts.mint,
            symbol: opts.symbol ?? 'TOK',
            name: opts.name ?? 'Test Token',
            price_usd: opts.priceUsd === undefined ? '0.42' : opts.priceUsd,
          },
        };

  return { pool, includedToken };
}

function buildPoolsPayload(
  entries: Array<ReturnType<typeof makePoolEntry>>,
): { data: unknown[]; included: unknown[] } {
  return {
    data: entries.map((e) => e.pool),
    included: entries.map((e) => e.includedToken).filter((x) => x !== null),
  };
}

describe('Solana long-tail radar service & route', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  it('returns cached radar from KV (radar:solana:v1) without hitting upstream', async () => {
    const kv = createMockKv();
    const cachedPayload = {
      updatedAt: '2026-12-06T12:00:00.000Z',
      source: 'coingecko_pro',
      items: [
        {
          mint: TEST_MINTS[0],
          symbol: 'CACHED',
          name: 'Cached Token',
          priceUsd: 1.23,
          priceChange24hPct: 4.5,
          liquidityUsd: 350_000,
          volume24hUsd: 120_000,
          poolAgeHours: 72,
          bucket: 'trending',
          quickStatus: 'SAFE',
          quickReason: 'Healthy pool liquidity',
        },
      ],
    };
    await cacheSet('radar:solana:v1', cachedPayload, 60, kv);

    let fetchCalls = 0;
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const radar = await getSolanaLongTailRadar(env, {
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({}, 500);
      },
    });

    expect(fetchCalls).toBe(0);
    expect(radar).toEqual(cachedPayload);
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);
    expect(await kv.get('radar:solana:v1')).toBeNull();
  });

  it('fetches CoinGecko Pro trending + new pools, excludes SOL/USDC/USDT, dedupes, caps 5+5, and caches in KV', async () => {
    const kv = createMockKv();
    const calls: Array<{ url: string; apiKey: string | null }> = [];
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-radar-key',
      COINGECKO_API_TIER: 'pro',
    };

    const recentIso = new Date(Date.now() - 30 * 60 * 1000).toISOString(); // 0.5h old
    const trendingPayload = buildPoolsPayload([
      makePoolEntry({ mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL' }),
      makePoolEntry({ mint: SAMPLE_MINTS.USDC, symbol: 'USDC', name: 'USD Coin' }),
      makePoolEntry({ mint: SAMPLE_MINTS.USDT, symbol: 'USDT', name: 'Tether USD' }),
      makePoolEntry({ mint: TEST_MINTS[0], symbol: 'ALPHA', name: 'Alpha', reserveUsd: '500000' }),
      makePoolEntry({ mint: TEST_MINTS[0], symbol: 'ALPHA_DUP', name: 'Alpha Dup' }),
      makePoolEntry({ mint: TEST_MINTS[1], symbol: 'BETA', name: 'Beta', reserveUsd: '50000' }),
      makePoolEntry({ mint: TEST_MINTS[2], symbol: 'GAMMA', name: 'Gamma', reserveUsd: '5000' }),
      makePoolEntry({ mint: TEST_MINTS[3], symbol: 'DELTA', name: 'Delta', reserveUsd: '180000' }),
      makePoolEntry({
        mint: TEST_MINTS[4],
        poolName: 'EPSI / USDC',
        includeToken: false,
        reserveUsd: '210000',
      }),
      makePoolEntry({ mint: TEST_MINTS[5], symbol: 'ZETA', name: 'Zeta' }),
    ]);

    const newPayload = buildPoolsPayload([
      // Duplicate of trending item 0 -> must be skipped
      makePoolEntry({ mint: TEST_MINTS[0], symbol: 'ALPHA', name: 'Alpha' }),
      makePoolEntry({ mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Wrapped SOL' }),
      makePoolEntry({
        mint: TEST_MINTS[6],
        symbol: 'NEW1',
        name: 'New One',
        reserveUsd: '15000',
        createdAt: recentIso,
      }),
      makePoolEntry({ mint: TEST_MINTS[7], symbol: 'NEW2', name: 'New Two', reserveUsd: '120000' }),
      makePoolEntry({ mint: TEST_MINTS[8], symbol: 'NEW3', name: 'New Three', reserveUsd: '80000' }),
      makePoolEntry({ mint: TEST_MINTS[9], symbol: 'NEW4', name: 'New Four', reserveUsd: '300000' }),
      makePoolEntry({ mint: TEST_MINTS[10], symbol: 'NEW5', name: 'New Five', reserveUsd: '45000' }),
      makePoolEntry({ mint: TEST_MINTS[11], symbol: 'NEW6', name: 'New Six', reserveUsd: '45000' }),
    ]);

    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const apiKey = new Headers(init?.headers).get('x-cg-pro-api-key');
      calls.push({ url, apiKey });

      if (url.includes('/onchain/networks/solana/trending_pools')) {
        return jsonResponse(trendingPayload);
      }
      if (url.includes('/onchain/networks/solana/new_pools')) {
        return jsonResponse(newPayload);
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);
    expect(radar.source).toBe('coingecko_pro');
    expect(radar.items).toHaveLength(10);

    const trendingItems = radar.items.filter((i) => i.bucket === 'trending');
    const newItems = radar.items.filter((i) => i.bucket === 'new');
    expect(trendingItems).toHaveLength(5);
    expect(newItems).toHaveLength(5);

    // Excluded mints absent & no duplicate mints
    const mints = radar.items.map((i) => i.mint);
    expect(new Set(mints).size).toBe(10);
    expect(mints).not.toContain(SAMPLE_MINTS.SOL);
    expect(mints).not.toContain(SAMPLE_MINTS.USDC);
    expect(mints).not.toContain(SAMPLE_MINTS.USDT);
    expect(mints).not.toContain(TEST_MINTS[5]); // capped at 5 trending
    expect(mints).not.toContain(TEST_MINTS[11]); // capped at 5 new

    // Symbol fallback from pool name and quickStatus classifications
    expect(trendingItems[4].symbol).toBe('EPSI');
    expect(trendingItems[0].quickStatus).toBe('SAFE');
    expect(trendingItems[1].quickStatus).toBe('WARN');
    expect(trendingItems[2].quickStatus).toBe('DANGER');
    expect(newItems[0].quickStatus).toBe('DANGER'); // <2h & <$25K liquidity

    // Only CoinGecko Pro called
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.apiKey === 'test-pro-radar-key')).toBe(true);
    expect(calls.some((c) => c.url.includes('duration=24h'))).toBe(true);
    expect(calls.some((c) => c.url.includes('geckoterminal.com'))).toBe(false);

    // Cached under radar:solana:v1
    expect(CACHE_TTLS.RADAR_SOLANA_SEC).toBe(60);
    const stored = await cacheGet('radar:solana:v1', kv);
    expect(stored).toEqual(radar);
  });

  it('falls back per-bucket to GeckoTerminal when Pro trending succeeds and Pro new fails', async () => {
    const calls: string[] = [];
    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);

      if (url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[0], symbol: 'PROTREND', name: 'Pro Trending' }),
          ]),
        );
      }
      if (url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/new_pools')) {
        return jsonResponse({ error: 'upstream 500' }, 500);
      }
      if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/new_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[1], symbol: 'GTNEW', name: 'GT New' }),
          ]),
        );
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(radar.source).toBe('coingecko_pro');
    expect(radar.items).toHaveLength(2);
    expect(radar.items[0]).toMatchObject({ mint: TEST_MINTS[0], symbol: 'PROTREND', bucket: 'trending' });
    expect(radar.items[1]).toMatchObject({ mint: TEST_MINTS[1], symbol: 'GTNEW', bucket: 'new' });
    expect(calls.some((u) => u.includes('geckoterminal.com/api/v2/networks/solana/trending_pools'))).toBe(
      false,
    );
    expect(calls.some((u) => u.includes('geckoterminal.com/api/v2/networks/solana/new_pools'))).toBe(
      true,
    );
  });

  it('falls back per-bucket to GeckoTerminal when Pro trending fails and Pro new succeeds', async () => {
    const calls: string[] = [];
    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);

      if (url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools')) {
        throw new Error('socket hangup');
      }
      if (url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/new_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[2], symbol: 'PRONEW', name: 'Pro New' }),
          ]),
        );
      }
      if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[3], symbol: 'GTTREND', name: 'GT Trending' }),
          ]),
        );
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(radar.source).toBe('coingecko_pro');
    expect(radar.items).toHaveLength(2);
    expect(radar.items[0]).toMatchObject({ mint: TEST_MINTS[3], symbol: 'GTTREND', bucket: 'trending' });
    expect(radar.items[1]).toMatchObject({ mint: TEST_MINTS[2], symbol: 'PRONEW', bucket: 'new' });
    expect(calls.some((u) => u.includes('geckoterminal.com/api/v2/networks/solana/new_pools'))).toBe(
      false,
    );
  });

  it('falls back to GeckoTerminal public API with source=geckoterminal when all CoinGecko Pro calls fail', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://pro-api.coingecko.com')) {
        return jsonResponse({ error: 'rate limit' }, 429);
      }
      if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[4], symbol: 'GTT', name: 'GT Trend' }),
          ]),
        );
      }
      if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/new_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[5], symbol: 'GTN', name: 'GT New' }),
          ]),
        );
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(radar.source).toBe('geckoterminal');
    expect(radar.items).toHaveLength(2);
    expect(await cacheGet('radar:solana:v1', kv)).toEqual(radar);
  });

  it('returns fallback CLASSIC_RADAR_TOKENS when both upstreams fail and does NOT cache in KV', async () => {
    const kv = createMockKv();
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    let shouldFail = true;
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (shouldFail) {
        return jsonResponse({ error: 'bad gateway' }, 502);
      }
      if (url.includes('trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[0], symbol: 'RECOVERED', name: 'Recovered Token' }),
          ]),
        );
      }
      return jsonResponse({ data: [], included: [] });
    };

    const fallbackRadar = await getSolanaLongTailRadar(env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(fallbackRadar.source).toBe('fallback');
    expect(fallbackRadar.items).toEqual(CLASSIC_RADAR_TOKENS);
    expect(await cacheGet('radar:solana:v1', kv)).toBeNull();
    expect(await kv.get('radar:solana:v1')).toBeNull();

    // Subsequent call recovers immediately because fallback was never cached
    shouldFail = false;
    const recoveredRadar = await getSolanaLongTailRadar(env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(recoveredRadar.source).toBe('coingecko_pro');
    expect(recoveredRadar.items[0].symbol).toBe('RECOVERED');
    expect(await cacheGet('radar:solana:v1', kv)).toEqual(recoveredRadar);
  });

  it('GET /api/radar/solana serves HTTP 200 via Hono app for both live and fallback responses without leaking secrets', async () => {
    const kv = createMockKv();
    const secretKey = 'super-secret-radar-api-key';
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: secretKey,
      COINGECKO_API_TIER: 'pro',
    };

    const app = createApp({
      coingeckoOpts: {
        sleepFn: async () => undefined,
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.includes('trending_pools')) {
            return jsonResponse(
              buildPoolsPayload([
                makePoolEntry({ mint: TEST_MINTS[0], symbol: 'RADAR1', name: 'Radar One' }),
              ]),
            );
          }
          if (url.includes('new_pools')) {
            return jsonResponse(
              buildPoolsPayload([
                makePoolEntry({ mint: TEST_MINTS[1], symbol: 'RADAR2', name: 'Radar Two' }),
              ]),
            );
          }
          return jsonResponse({}, 404);
        },
      },
    });

    const res = await app.request('http://localhost/api/radar/solana', {}, env);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(secretKey);
    const json = JSON.parse(text);
    expect(RadarResponseSchema.safeParse(json).success).toBe(true);
    expect(json.source).toBe('coingecko_pro');
    expect(json.items).toHaveLength(2);

    // Fallback route test (empty cache + failing upstreams still returns HTTP 200)
    clearMemoryCache();
    const fallbackApp = createApp({
      coingeckoOpts: {
        sleepFn: async () => undefined,
        fetchFn: async () => {
          throw new Error('upstream down');
        },
      },
    });
    const fallbackRes = await fallbackApp.request('http://localhost/api/radar/solana', {}, {
      COINGECKO_API_KEY: secretKey,
      COINGECKO_API_TIER: 'pro',
    });
    expect(fallbackRes.status).toBe(200);
    const fallbackText = await fallbackRes.text();
    expect(fallbackText).not.toContain(secretKey);
    const fallbackJson = JSON.parse(fallbackText);
    expect(RadarResponseSchema.safeParse(fallbackJson).success).toBe(true);
    expect(fallbackJson.source).toBe('fallback');
    expect(fallbackJson.items).toEqual(CLASSIC_RADAR_TOKENS);
  });

  it('clamps future pool_created_at to 0 hours and falls back to included address when relationship suffix is empty', async () => {
    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('trending_pools')) {
        return jsonResponse({
          data: [
            {
              id: `solana_${makeMint(201)}`,
              type: 'pool',
              attributes: {
                address: makeMint(201),
                name: 'FUTURE / SOL',
                base_token_price_usd: '0.5',
                price_change_percentage: { h24: '5' },
                reserve_in_usd: '20000',
                volume_usd: { h24: '5000' },
                pool_created_at: futureIso,
              },
              relationships: {
                base_token: { data: { id: 'solana_' } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
          included: [
            {
              id: 'solana_',
              type: 'token',
              attributes: {
                address: TEST_MINTS[0],
                symbol: 'FUT',
                name: 'Future Token',
                price_usd: '0.5',
              },
            },
          ],
        });
      }
      return jsonResponse({ data: [], included: [] });
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);
    expect(radar.items).toHaveLength(1);
    expect(radar.items[0].mint).toBe(TEST_MINTS[0]);
    expect(radar.items[0].poolAgeHours).toBe(0);
    expect(radar.items[0].quickStatus).toBe('DANGER');
    expect(radar.items[0].quickReason).toBe('Brand-new thin pool (<2h)');
  });

  it('handles missing included metadata and malformed or slash-only pool names cleanly', async () => {
    const env: Env = {};
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({
              mint: TEST_MINTS[0],
              poolName: '/',
              includeToken: false,
              reserveUsd: '150000',
            }),
            makePoolEntry({
              mint: TEST_MINTS[1],
              poolName: '   / SOL',
              includeToken: false,
              reserveUsd: '150000',
            }),
          ]),
        );
      }
      return jsonResponse({ data: [], included: [] });
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);
    expect(radar.source).toBe('geckoterminal');
    expect(radar.items).toHaveLength(2);
    expect(radar.items[0].symbol).toBe(TEST_MINTS[0].slice(0, 6));
    expect(radar.items[0].name).toBe(TEST_MINTS[0].slice(0, 6));
    expect(radar.items[1].symbol).toBe(TEST_MINTS[1].slice(0, 6));
    expect(radar.items[1].name).toBe(TEST_MINTS[1].slice(0, 6));
  });

  it('survives 429 on one CoinGecko Pro bucket plus 429 on its GeckoTerminal fallback using surviving bucket', async () => {
    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools')) {
        return jsonResponse(
          buildPoolsPayload([
            makePoolEntry({ mint: TEST_MINTS[0], symbol: 'SURV', name: 'Surviving Token' }),
          ]),
        );
      }
      if (url.includes('new_pools')) {
        return jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '1' });
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);
    expect(radar.source).toBe('coingecko_pro');
    expect(radar.items).toHaveLength(1);
    expect(radar.items[0]).toMatchObject({
      mint: TEST_MINTS[0],
      symbol: 'SURV',
      bucket: 'trending',
    });
  });

  it('enriches radar pools with zero-extra-call momentum/flow/liquidity preScore bounded 0..100', async () => {
    let fetchCalls = 0;
    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const strongPool = makePoolEntry({
      mint: TEST_MINTS[0],
      symbol: 'STRONG',
      priceChange24h: '24.5',
      reserveUsd: '850000',
      volume24hUsd: '950000',
      createdAt: '2025-01-01T00:00:00.000Z',
    });
    (strongPool.pool.attributes as Record<string, unknown>).transactions = {
      h1: { buys: 90, sells: 10 },
      h24: { buys: 650, sells: 220 },
    };

    const thinPool = makePoolEntry({
      mint: TEST_MINTS[1],
      symbol: 'THIN',
      priceChange24h: '-55',
      reserveUsd: '4500',
      volume24hUsd: '1200',
      createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    });
    (thinPool.pool.attributes as Record<string, unknown>).transactions = {
      h1: { buys: 2, sells: 18 },
      h24: { buys: 15, sells: 60 },
    };

    const fetchFn: typeof fetch = async (input) => {
      fetchCalls += 1;
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('trending_pools')) {
        return jsonResponse(buildPoolsPayload([strongPool]));
      }
      if (url.includes('new_pools')) {
        return jsonResponse(buildPoolsPayload([thinPool]));
      }
      return jsonResponse({}, 404);
    };

    const radar = await getSolanaLongTailRadar(env, { fetchFn, sleepFn: async () => undefined });
    // Strictly 2 fetches (trending_pools + new_pools) — ZERO extra upstream calls
    expect(fetchCalls).toBe(2);
    expect(RadarResponseSchema.safeParse(radar).success).toBe(true);

    const strongItem = radar.items.find((i) => i.symbol === 'STRONG');
    const thinItem = radar.items.find((i) => i.symbol === 'THIN');
    expect(strongItem?.preScore).toBeDefined();
    expect(strongItem?.preScore?.label).toBe('Strong Flow');
    expect(strongItem?.preScore?.momentumScore).toBeGreaterThanOrEqual(70);
    expect(strongItem?.preScore?.flowScore).toBeGreaterThanOrEqual(75);
    expect(strongItem?.preScore?.liquidityScore).toBeGreaterThanOrEqual(80);
    expect(strongItem?.preScore?.compositeScore).toBeGreaterThanOrEqual(72);

    expect(thinItem?.preScore).toBeDefined();
    expect(thinItem?.preScore?.label).toBe('Caution');
    expect(thinItem?.preScore?.compositeScore).toBeLessThanOrEqual(39);

    for (const item of radar.items) {
      const ps = item.preScore!;
      for (const score of [ps.momentumScore, ps.flowScore, ps.liquidityScore, ps.compositeScore]) {
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    }

    // Direct unit check when tx counts are missing in payload
    const fallbackFlow = computeRadarPreScore({
      priceChange24hPct: 12,
      volume24hUsd: 120_000,
      liquidityUsd: 200_000,
      poolAgeHours: 200,
      h1Buys: null,
      h1Sells: null,
      h24Buys: null,
      h24Sells: null,
    });
    expect(fallbackFlow.flowScore).toBeGreaterThanOrEqual(35);
    expect(fallbackFlow.flowScore).toBeLessThanOrEqual(65);
    expect(['Building', 'Neutral']).toContain(fallbackFlow.label);
  });
});
