import { describe, expect, it, beforeEach } from 'vitest';
import {
  SAMPLE_MINTS,
  TokenAuditResponseSchema,
  TokenSearchResponseSchema,
  WalletShieldResponseSchema,
} from '@tapcheck/shared';
import { cacheGet, clearMemoryCache } from '../src/services/cache';
import { getMarketRegime, getTokenAudit, getWalletShield, searchSolanaTokens } from '../src/services/coingecko';
import { AppError, RateLimitError, type Env } from '../src/types';
import { createMockKv, jsonResponse } from './helpers';

const TEST_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const TEST_POOL = 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg';

function buildCoinGeckoMockFetch(options: {
  mode: 'pro' | 'demo' | 'keyless';
  unpooled?: boolean;
  unknown?: boolean;
  analystStatus?: number;
  rateLimitFailuresBeforeSuccess?: number;
  always429?: boolean;
}) {
  const calls: Array<{ url: string; headers: Headers }> = [];
  let token429Count = 0;

  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    calls.push({ url, headers });

    // Solana RPC
    if (url.includes('solana.com') || url.includes('rpc.mock')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.method === 'getAccountInfo') {
        if (options.unknown) {
          return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
        }
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            value: {
              owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
              data: {
                parsed: {
                  type: 'mint',
                  info: { decimals: 6, mintAuthority: null, freezeAuthority: null },
                },
              },
            },
          },
        });
      }
      if (body.method === 'getBalance') {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 2_500_000_000 } });
      }
      if (body.method === 'getTokenAccountsByOwner') {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: [] } });
      }
    }

    // 429 simulation on /tokens/{mint}
    if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`) && !url.includes('/info') && !url.includes('/pools') && !url.includes('/top_holders') && !url.includes('/holders_chart')) {
      if (options.always429) {
        return jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '1' });
      }
      if (
        options.rateLimitFailuresBeforeSuccess &&
        token429Count < options.rateLimitFailuresBeforeSuccess
      ) {
        token429Count += 1;
        return jsonResponse({ error: 'rate limited' }, 429);
      }
    }

    if (options.unknown) {
      return jsonResponse({ error: 'not found' }, 404);
    }

    // Endpoint 3: top_holders
    if (url.includes('/top_holders')) {
      if (options.analystStatus && options.analystStatus !== 200) {
        return jsonResponse({ error: 'forbidden' }, options.analystStatus);
      }
      return jsonResponse({
        data: {
          attributes: {
            holders: [
              { rank: 1, address: 'Holder1111111111111111111111111111111111111', amount: '120000', percentage: '12.5', label: 'Vault' },
              { rank: 2, address: 'Holder2222222222222222222222222222222222222', amount: '80000', percentage: '8.5', label: null },
            ],
          },
        },
      });
    }

    // Endpoint 4: holders_chart
    if (url.includes('/holders_chart')) {
      if (options.analystStatus && options.analystStatus !== 200) {
        return jsonResponse({ error: 'forbidden' }, options.analystStatus);
      }
      return jsonResponse({
        data: {
          attributes: {
            token_holders_list: [
              ['2026-12-01T00:00:00.000Z', 10000],
              ['2026-12-02T00:00:00.000Z', 10450],
            ],
          },
        },
      });
    }

    // Endpoint 2: /info
    if (url.includes('/info')) {
      return jsonResponse({
        data: {
          attributes: {
            gt_score: 88.5,
            mint_authority: 'no',
            freeze_authority: 'no',
          },
        },
      });
    }

    // Endpoint 5: /pools
    if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}/pools`)) {
      if (options.unpooled) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({
        data: [
          {
            id: `solana_${TEST_POOL}`,
            attributes: {
              address: TEST_POOL,
              name: 'JUP / SOL',
              pool_created_at: '2024-03-19T03:11:43Z',
              base_token_price_usd: '0.20',
              reserve_in_usd: '1500000',
              volume_usd: { h24: '5000000' },
              price_change_percentage: { h24: '2.5' },
              transactions: { h1: { buys: 40, sells: 30 } },
            },
            relationships: {
              base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
              quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              dex: { data: { id: 'raydium-clmm' } },
            },
          },
        ],
      });
    }

    // OHLCV
    if (url.includes('/ohlcv/hour')) {
      return jsonResponse({
        data: {
          attributes: {
            ohlcv_list: [
              [1796540400, 0.19, 0.21, 0.18, 0.20, 22000],
              [1796544000, 0.20, 0.22, 0.195, 0.21, 18000],
            ],
          },
        },
      });
    }

    // Pool trades
    if (url.includes(`/pools/${TEST_POOL}/trades`)) {
      return jsonResponse({
        data: [
          {
            id: 't1',
            attributes: {
              tx_hash: 'txHash1',
              kind: 'buy',
              volume_in_usd: '125.5',
              price_to_in_usd: '0.20',
              block_timestamp: '2026-12-06T08:00:00Z',
              tx_from_address: TEST_WALLET,
            },
          },
        ],
      });
    }

    // Endpoint 6: wallet balances
    if (url.includes(`/wallets/${TEST_WALLET}/balances`)) {
      if (options.analystStatus && options.analystStatus !== 200) {
        return jsonResponse({ error: 'forbidden' }, options.analystStatus);
      }
      return jsonResponse({
        data: {
          attributes: {
            balances: [
              {
                address: SAMPLE_MINTS.JUP,
                symbol: 'JUP',
                name: 'Jupiter',
                decimals: 6,
                balance: '100.5',
                price_usd: '0.20',
                value_usd: '20.1',
                total_reserve_in_usd: '1500000',
              },
              {
                address: 'ThinMint11111111111111111111111111111111111',
                symbol: 'RUG',
                name: 'Thin Token',
                decimals: 6,
                balance: '1000',
                price_usd: null,
                value_usd: null,
                total_reserve_in_usd: '1200',
              },
            ],
          },
        },
      });
    }

    // Endpoint 7a: wallet pnl
    if (url.includes(`/wallets/${TEST_WALLET}/pnl`)) {
      if (options.analystStatus && options.analystStatus !== 200) {
        return jsonResponse({ error: 'forbidden' }, options.analystStatus);
      }
      return jsonResponse({
        data: {
          attributes: {
            total_realized_pnl_usd: '450.25',
            total_unrealized_pnl_usd: '120.75',
            token_stats: [
              { realized_pnl_usd: '450.25', unrealized_pnl_usd: '120.75' },
            ],
          },
        },
      });
    }

    // Endpoint 7b: wallet trades
    if (url.includes(`/wallets/${TEST_WALLET}/trades`)) {
      if (options.analystStatus && options.analystStatus !== 200) {
        return jsonResponse({ error: 'forbidden' }, options.analystStatus);
      }
      return jsonResponse({
        data: [
          {
            id: 'wt1',
            attributes: {
              tx_hash: 'walletTx1',
              block_timestamp: '2026-12-06T07:00:00Z',
              kind: 'buy',
              to_token_address: SAMPLE_MINTS.JUP,
              volume_in_usd: '50.0',
              pool_address: TEST_POOL,
            },
          },
        ],
      });
    }

    // Endpoint 1: /tokens/{mint}
    if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
      return jsonResponse({
        data: {
          attributes: {
            name: 'Jupiter',
            symbol: 'JUP',
            decimals: 6,
            image_url: 'https://example.com/jup.png',
            price_usd: '0.20',
            fdv_usd: '1000000000',
            market_cap_usd: '500000000',
            volume_usd: { h24: '5000000' },
            coingecko_coin_id: 'jupiter-exchange-solana',
          },
        },
      });
    }

    return jsonResponse({}, 404);
  };

  return { fetchFn, calls };
}

describe('coingecko service', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  it('calls all 7 Pro Analyst endpoints with x-cg-pro-api-key and validates schemas', async () => {
    const kv = createMockKv();
    const { fetchFn, calls } = buildCoinGeckoMockFetch({ mode: 'pro' });
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-placeholder-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
      exitRealityLookupFn: async () => ({
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 997.4,
        exitSlippagePct: 0.26,
        exitLossUsd: 2.6,
        priceImpactPct: 0.12,
      }),
    });
    expect(TokenAuditResponseSchema.safeParse(audit).success).toBe(true);
    expect(audit.exitReality.available).toBe(true);
    expect(audit.exitReality.exit1kUsd).toBe(997.4);
    expect(audit.dataSource).toBe('coingecko_pro');
    expect(audit.topHolders.available).toBe(true);
    expect(audit.topHolders.top10Pct).toBeCloseTo(21.0, 2);
    expect(audit.holdersChart.available).toBe(true);
    expect(audit.ohlcvHourly.candles).toHaveLength(2);
    expect(audit.recentTrades.trades).toHaveLength(1);
    expect(audit.riskScore.isPartial).toBe(false);
    expect(audit.riskScore.availableMaxScore).toBe(100);

    const shield = await getWalletShield(TEST_WALLET, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(WalletShieldResponseSchema.safeParse(shield).success).toBe(true);
    expect(shield.dataSource).toBe('coingecko_pro');
    expect(shield.solBalance).toBeCloseTo(2.5, 4);
    expect(shield.balances.available).toBe(true);
    expect(shield.pnl.totalPnlUsd).toBeCloseTo(571.0, 2);
    expect(shield.recentTrades.available).toBe(true);
    expect(shield.riskFlags.length).toBeGreaterThan(0);

    const cgCalls = calls.filter((c) => c.url.includes('pro-api.coingecko.com/api/v3/onchain'));
    expect(cgCalls.length).toBeGreaterThanOrEqual(8);
    expect(cgCalls.every((c) => c.headers.get('x-cg-pro-api-key') === 'test-pro-placeholder-key')).toBe(true);
  });

  it('routes demo mode onchain calls to GeckoTerminal and degrades Analyst endpoints cleanly', async () => {
    const { fetchFn, calls } = buildCoinGeckoMockFetch({ mode: 'demo' });
    const env: Env = {
      COINGECKO_API_KEY: 'test-demo-placeholder-key',
      COINGECKO_API_TIER: 'demo',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn });
    expect(audit.dataSource).toBe('coingecko_demo');
    expect(audit.topHolders.available).toBe(false);
    expect(audit.topHolders.unavailableReason).toBe('ANALYST_PLAN_REQUIRED');
    expect(audit.holdersChart.available).toBe(false);
    expect(calls.some((c) => c.url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/onchain'))).toBe(false);
  });

  it('uses keyless GeckoTerminal fallback and returns cached: true on repeat lookup', async () => {
    const kv = createMockKv();
    const { fetchFn, calls } = buildCoinGeckoMockFetch({ mode: 'keyless' });
    const env: Env = {
      TAPCHECK_KV: kv,
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const first = await getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn });
    expect(first.cached).toBe(false);
    expect(first.dataSource).toBe('geckoterminal_public');
    expect(first.topHolders.unavailableReason).toBe('UNSUPPORTED_IN_KEYLESS_MODE');

    const callCountAfterFirst = calls.length;
    const second = await getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn });
    expect(second.cached).toBe(true);
    expect(calls.length).toBe(callCountAfterFirst);
  });

  it('degrades gracefully when Analyst-only endpoints return 401/403 in Pro mode', async () => {
    const { fetchFn } = buildCoinGeckoMockFetch({ mode: 'pro', analystStatus: 403 });
    const env: Env = {
      COINGECKO_API_KEY: 'mock-basic-tier-placeholder',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn });
    expect(audit.found).toBe(true);
    expect(audit.topHolders.available).toBe(false);
    expect(audit.topHolders.unavailableReason).toBe('ANALYST_PLAN_REQUIRED');
    expect(audit.holdersChart.available).toBe(false);
  });

  it('distinguishes unpooled mint (200 pooled:false) from unknown mint (404 TOKEN_NOT_FOUND)', async () => {
    const unpooledMock = buildCoinGeckoMockFetch({ mode: 'keyless', unpooled: true });
    const env: Env = { SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com' };

    const unpooled = await getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn: unpooledMock.fetchFn });
    expect(unpooled.found).toBe(true);
    expect(unpooled.pooled).toBe(false);
    expect(unpooled.primaryPool).toBeNull();
    expect(unpooled.warnings[0]).toContain('UNPOOLED_MINT');

    clearMemoryCache();
    const unknownMock = buildCoinGeckoMockFetch({ mode: 'keyless', unknown: true });
    await expect(
      getTokenAudit(SAMPLE_MINTS.JUP, env, { fetchFn: unknownMock.fetchFn }),
    ).rejects.toMatchObject({ status: 404, code: 'TOKEN_NOT_FOUND' });
  });

  it('retries HTTP 429 with exponential backoff + jitter and throws RateLimitError when exhausted', async () => {
    const sleepDelays: number[] = [];
    const { fetchFn } = buildCoinGeckoMockFetch({
      mode: 'keyless',
      rateLimitFailuresBeforeSuccess: 2,
    });
    const env: Env = { SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com' };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        sleepDelays.push(ms);
      },
    });
    expect(audit.found).toBe(true);
    expect(sleepDelays).toEqual([300, 900]);

    clearMemoryCache();
    const exhaustedDelays: number[] = [];
    const always429 = buildCoinGeckoMockFetch({ mode: 'keyless', always429: true });
    await expect(
      getTokenAudit(SAMPLE_MINTS.JUP, env, {
        fetchFn: always429.fetchFn,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          exhaustedDelays.push(ms);
        },
      }),
    ).rejects.toBeInstanceOf(RateLimitError);
    expect(exhaustedDelays).toHaveLength(3);
  });

  it('throws 400 AppError for invalid Base58 mint', async () => {
    await expect(getTokenAudit('0x12345', {})).rejects.toBeInstanceOf(AppError);
  });

  it('extracts included top_pools from tokens/{mint}?include=top_pools without calling /pools', async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 85, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes('/ohlcv/hour')) {
        return jsonResponse({ data: { attributes: { ohlcv_list: [[1796544000, 0.2, 0.21, 0.19, 0.2, 1000]] } } });
      }
      if (url.includes('/trades')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: {
            attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.20' },
          },
          included: [
            {
              id: `solana_${TEST_POOL}`,
              type: 'pool',
              attributes: {
                address: TEST_POOL,
                name: 'JUP / SOL',
                base_token_price_usd: '0.20',
                reserve_in_usd: '1200000',
                transactions: { h1: { buys: 10, sells: 5 } },
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                dex: { data: { id: 'raydium-clmm' } },
              },
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, {}, { fetchFn });
    expect(audit.found).toBe(true);
    expect(audit.pooled).toBe(true);
    expect(audit.primaryPool?.address).toBe(TEST_POOL);
    expect(calls.some((u) => u.includes(`${SAMPLE_MINTS.JUP}/pools?page=1`))).toBe(false);
  });

  it('degrades optional Analyst endpoints cleanly on 429/502 without aborting token audit or wallet shield', async () => {
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: 1_500_000_000 } });
      }
      if (url.includes('/top_holders')) {
        return jsonResponse({ error: 'rate limited' }, 429);
      }
      if (url.includes('/holders_chart')) {
        throw new Error('network timeout');
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: { attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.20' } },
          included: [
            {
              id: `solana_${TEST_POOL}`,
              type: 'pool',
              attributes: {
                address: TEST_POOL,
                name: 'JUP / SOL',
                base_token_price_usd: '0.20',
                reserve_in_usd: '1200000',
                transactions: { h1: { buys: 10, sells: 5 } },
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      if (url.includes('/ohlcv/hour') || url.includes(`/pools/${TEST_POOL}/trades`)) {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/wallets/${TEST_WALLET}/balances`)) {
        return jsonResponse({
          data: {
            attributes: {
              balances: [
                {
                  address: SAMPLE_MINTS.JUP,
                  symbol: 'JUP',
                  name: 'Jupiter',
                  decimals: 6,
                  balance: '50',
                  price_usd: '0.20',
                  value_usd: '10',
                },
              ],
            },
          },
        });
      }
      if (url.includes(`/wallets/${TEST_WALLET}/pnl`)) {
        return jsonResponse({ error: 'rate limited' }, 429);
      }
      if (url.includes(`/wallets/${TEST_WALLET}/trades`)) {
        throw new Error('upstream reset');
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-placeholder-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(audit.found).toBe(true);
    expect(audit.topHolders.available).toBe(false);
    expect(audit.topHolders.unavailableReason).toBe('RATE_LIMITED');
    expect(audit.holdersChart.available).toBe(false);
    expect(audit.holdersChart.unavailableReason).toBe('UPSTREAM_UNAVAILABLE');

    const shield = await getWalletShield(TEST_WALLET, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(shield.solBalance).toBeCloseTo(1.5, 4);
    expect(shield.balances.available).toBe(true);
    expect(shield.balances.items).toHaveLength(1);
    expect(shield.pnl.available).toBe(false);
    expect(shield.pnl.unavailableReason).toBe('RATE_LIMITED');
    expect(shield.recentTrades.available).toBe(false);
    expect(shield.recentTrades.unavailableReason).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('uses &token=quote for quote-side pools, falls back to GeckoTerminal and pools[1]', async () => {
    const POOL_0 = 'PoolZero11111111111111111111111111111111111';
    const POOL_1 = 'PoolOne111111111111111111111111111111111111';
    const ohlcvCalls: string[] = [];

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes('/top_holders')) {
        return jsonResponse({ data: { attributes: { holders: [] } } });
      }
      if (url.includes('/holders_chart')) {
        return jsonResponse({ data: { attributes: { token_holders_list: [] } } });
      }
      if (url.includes('/trades')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: {
            attributes: {
              name: 'Jupiter',
              symbol: 'JUP',
              decimals: 6,
              price_usd: '0.25',
              coingecko_coin_id: 'jupiter-exchange-solana',
            },
          },
          included: [
            {
              id: `solana_${POOL_0}`,
              type: 'pool',
              attributes: {
                address: POOL_0,
                name: 'USDC / JUP',
                quote_token_price_usd: '0.25',
                reserve_in_usd: '2000000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
              },
            },
            {
              id: `solana_${POOL_1}`,
              type: 'pool',
              attributes: {
                address: POOL_1,
                name: 'JUP / SOL',
                base_token_price_usd: '0.25',
                reserve_in_usd: '1200000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      if (url.includes('/ohlcv/hour')) {
        ohlcvCalls.push(url);
        // Pool 0: empty on pro-api, 2 candles on GeckoTerminal (< 6, so keeps searching Pool 1)
        if (url.includes(POOL_0) && url.includes('pro-api.coingecko.com')) {
          return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
        }
        if (url.includes(POOL_0) && url.includes('api.geckoterminal.com')) {
          return jsonResponse({
            data: {
              attributes: {
                ohlcv_list: [
                  [1796540400, 0.24, 0.25, 0.23, 0.24, 500],
                  [1796544000, 0.24, 0.26, 0.24, 0.25, 600],
                ],
              },
            },
          });
        }
        // Pool 1: fails on pro-api (500), succeeds with 6 candles on GeckoTerminal
        if (url.includes(POOL_1) && url.includes('pro-api.coingecko.com')) {
          return jsonResponse({ error: 'upstream error' }, 500);
        }
        if (url.includes(POOL_1) && url.includes('api.geckoterminal.com')) {
          return jsonResponse({
            data: {
              attributes: {
                ohlcv_list: Array.from({ length: 6 }, (_, i) => [
                  1796540400 + (5 - i) * 3600,
                  0.20 + i * 0.01,
                  0.22 + i * 0.01,
                  0.19 + i * 0.01,
                  0.21 + i * 0.01,
                  1000 + i * 100,
                ]),
              },
            },
          });
        }
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });

    expect(audit.ohlcvHourly.available).toBe(true);
    expect(audit.ohlcvHourly.candles).toHaveLength(6);
    // Sorted ascending by timestamp
    expect(audit.ohlcvHourly.candles[0].timestamp).toBeLessThan(audit.ohlcvHourly.candles[5].timestamp);
    // Pool 0 used &token=quote on both Pro and GeckoTerminal; Pool 1 did not
    expect(ohlcvCalls).toEqual([
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${POOL_0}/ohlcv/hour?limit=168&token=quote`,
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL_0}/ohlcv/hour?limit=168&token=quote`,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${POOL_1}/ohlcv/hour?limit=168`,
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL_1}/ohlcv/hour?limit=168`,
    ]);
  });

  it('falls back to /coins/{id}/market_chart when all candidate pools yield 0 OHLCV candles', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, headers: new Headers(init?.headers) });

      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes('/top_holders')) {
        return jsonResponse({ data: { attributes: { holders: [] } } });
      }
      if (url.includes('/holders_chart')) {
        return jsonResponse({ data: { attributes: { token_holders_list: [] } } });
      }
      if (url.includes('/trades')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: {
            attributes: {
              name: 'Jupiter',
              symbol: 'JUP',
              decimals: 6,
              price_usd: '0.50',
              coingecko_coin_id: 'jupiter-exchange-solana',
            },
          },
          included: [
            {
              id: `solana_${TEST_POOL}`,
              type: 'pool',
              attributes: { address: TEST_POOL, name: 'JUP / SOL', base_token_price_usd: '0.50', reserve_in_usd: '1000000' },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      if (url.includes('/ohlcv/hour')) {
        return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
      }
      if (url.includes('/coins/jupiter-exchange-solana/market_chart?vs_currency=usd&days=1')) {
        const hour1Ms = 1796540400 * 1000;
        const hour2Ms = 1796544000 * 1000;
        return jsonResponse({
          prices: [
            [hour2Ms + 600_000, 0.55],
            [hour1Ms + 100_000, 0.40],
            [hour1Ms + 1_200_000, 0.48],
            [hour1Ms + 2_400_000, 0.38],
            [hour1Ms + 3_000_000, 0.44],
            [hour2Ms + 1_800_000, 0.58],
          ],
        });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });

    expect(audit.ohlcvHourly.available).toBe(true);
    expect(audit.ohlcvHourly.candles).toEqual([
      { timestamp: 1796540400, open: 0.40, high: 0.48, low: 0.38, close: 0.44, volume: 0 },
      { timestamp: 1796544000, open: 0.55, high: 0.58, low: 0.55, close: 0.58, volume: 0 },
    ]);
    const chartCall = calls.find((c) => c.url.includes('/coins/jupiter-exchange-solana/market_chart'));
    expect(chartCall?.url).toBe(
      'https://pro-api.coingecko.com/api/v3/coins/jupiter-exchange-solana/market_chart?vs_currency=usd&days=1',
    );
    expect(chartCall?.headers.get('x-cg-pro-api-key')).toBe('test-pro-key');
  });

  it('searchSolanaTokens deduplicates by valid mint, excludes USDC/USDT, sorts by liquidityUsd desc, and caches in KV', async () => {
    const kv = createMockKv();
    const calls: string[] = [];
    const M_HIGH = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
    const M_MID = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
    const M_LOW = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE';

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes('/search/pools') && url.includes('pro-api.coingecko.com')) {
        return jsonResponse({
          data: [
            // Low-liquidity duplicate of JUP first, should be superseded by higher-liquidity pool
            {
              id: 'solana_pool_jup_low',
              type: 'pool',
              attributes: {
                name: 'JUP / SOL',
                base_token_price_usd: '0.80',
                reserve_in_usd: '250000',
              },
              relationships: {
                base_token: { data: { id: `solana_${M_HIGH}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
            // Stable quote-only duplicate (USDC base) -> excluded
            {
              id: 'solana_pool_usdc',
              type: 'pool',
              attributes: {
                name: 'USDC / USDT',
                base_token_price_usd: '1.00',
                reserve_in_usd: '99999999',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDT}` } },
              },
            },
            // Stable quote-only duplicate (USDT base) -> excluded
            {
              id: 'solana_pool_usdt',
              type: 'pool',
              attributes: {
                name: 'USDT / SOL',
                base_token_price_usd: '1.00',
                reserve_in_usd: '88888888',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.USDT}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
            // Invalid mint -> excluded
            {
              id: 'solana_pool_bad',
              type: 'pool',
              attributes: {
                name: 'BAD / SOL',
                base_token_price_usd: '0.1',
                reserve_in_usd: '999999',
              },
              relationships: {
                base_token: { data: { id: 'solana_0xnotvalid' } },
              },
            },
            // ORCA low liquidity
            {
              id: 'solana_pool_orca',
              type: 'pool',
              attributes: {
                name: 'ORCA / USDC',
                base_token_price_usd: '3.10',
                reserve_in_usd: '120000',
              },
              relationships: {
                base_token: { data: { id: `solana_${M_LOW}` } },
              },
            },
            // Higher-liquidity JUP pool
            {
              id: 'solana_pool_jup_high',
              type: 'pool',
              attributes: {
                name: 'JUP / USDC',
                base_token_price_usd: '0.82',
                reserve_in_usd: '4500000',
              },
              relationships: {
                base_token: { data: { id: `solana_${M_HIGH}` } },
              },
            },
            // RAY mid liquidity
            {
              id: 'solana_pool_ray',
              type: 'pool',
              attributes: {
                name: 'RAY / SOL',
                base_token_price_usd: '2.40',
                reserve_in_usd: '900000',
              },
              relationships: {
                base_token: { data: { id: `solana_${M_MID}` } },
              },
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    await expect(searchSolanaTokens('   ', env, { fetchFn })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_QUERY',
    });

    const first = await searchSolanaTokens(' jup ', env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(TokenSearchResponseSchema.safeParse(first).success).toBe(true);
    expect(first.query).toBe('jup');
    expect(first.items.map((i) => i.mint)).toEqual([M_HIGH, M_MID, M_LOW]);
    expect(first.items[0].liquidityUsd).toBe(4500000);
    expect(first.items[0].priceUsd).toBe(0.82);

    const callsAfterFirst = calls.length;
    const cached = await searchSolanaTokens('JUP', env, { fetchFn });
    expect(cached.items).toHaveLength(3);
    expect(calls.length).toBe(callsAfterFirst);
  });

  it('searchSolanaTokens falls back to GeckoTerminal when Pro search fails or returns empty', async () => {
    const kv = createMockKv();
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes('pro-api.coingecko.com')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('api.geckoterminal.com/api/v2/search/pools')) {
        return jsonResponse({
          data: [
            {
              id: 'solana_pool_gt',
              type: 'pool',
              attributes: {
                name: 'JUP / SOL',
                base_token_price_usd: '0.85',
                reserve_in_usd: '2200000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
              },
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
    };

    const result = await searchSolanaTokens('jup', env, {
      fetchFn,
      sleepFn: async () => undefined,
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0].mint).toBe(SAMPLE_MINTS.JUP);
    expect(calls.some((u) => u.includes('pro-api.coingecko.com/api/v3/onchain/search/pools'))).toBe(true);
    expect(calls.some((u) => u.includes('api.geckoterminal.com/api/v2/search/pools'))).toBe(true);
  });
});

describe('Phase 1 Market Regime & Multi-Source Audit Fusion', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  it('computes getMarketRegime from SOL 48h OHLCV + BTC 2d chart and caches 60s in KV', async () => {
    const kv = createMockKv();
    let nowMs = 1_800_000_000_000;
    const calls: string[] = [];

    const solPool = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
    const baseTs = Math.floor(nowMs / 1000) - 48 * 3600;
    // SOL drops -8% over 24h -> RISK_OFF
    const solOhlcv = Array.from({ length: 48 }, (_, i) => {
      const close = i < 24 ? 150 : 150 * (1 - ((i - 23) / 24) * 0.08);
      return [baseTs + i * 3600, close * 1.005, close * 1.01, close * 0.99, close, 1_000_000];
    });
    const btcPrices = Array.from({ length: 48 }, (_, i) => {
      const price = i < 24 ? 95_000 : 95_000 * (1 - ((i - 23) / 24) * 0.05);
      return [(baseTs + i * 3600) * 1000, price];
    });

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}/pools`)) {
        return jsonResponse({
          data: [
            {
              id: `solana_${solPool}`,
              attributes: {
                address: solPool,
                name: 'SOL / USDC',
                reserve_in_usd: '50000000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
              },
            },
          ],
        });
      }
      if (url.includes(`/pools/${solPool}/ohlcv/hour?limit=48`)) {
        return jsonResponse({ data: { attributes: { ohlcv_list: solOhlcv } } });
      }
      if (url.includes('/coins/bitcoin/market_chart?vs_currency=usd&days=2')) {
        return jsonResponse({ prices: btcPrices });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = { TAPCHECK_KV: kv };
    const first = await getMarketRegime(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });

    expect(first.regimeLabel).toBe('RISK_OFF');
    expect(first.solPriceUsd).toBeCloseTo(138, 1);
    expect(first.solReturn24hPct).toBeLessThan(-5);
    expect(first.btcPriceUsd).toBeCloseTo(90_250, -1);
    expect(first.btcReturn24hPct).toBeLessThan(-4);
    expect(first.solHourlyCandles).toHaveLength(48);

    const callsAfterFirst = calls.length;
    nowMs += 30_000; // within 60s TTL
    const second = await getMarketRegime(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(second.regimeLabel).toBe('RISK_OFF');
    expect(calls.length).toBe(callsAfterFirst);

    nowMs += 35_000; // past 60s TTL
    await getMarketRegime(env, {
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('degrades getMarketRegime gracefully when SOL and BTC fail', async () => {
    const fetchFn: typeof fetch = async () => jsonResponse({ error: 'down' }, 503);
    const regime = await getMarketRegime({}, { fetchFn, sleepFn: async () => undefined });
    expect(regime.regimeLabel).toBe('NEUTRAL');
    expect(regime.solPriceUsd).toBeNull();
    expect(regime.btcPriceUsd).toBeNull();
    expect(regime.solHourlyCandles).toEqual([]);
  });

  it('populates 168h hourly + 90d daily OHLCV, marketRegime, rugCheck, dexFlow, ensembleForecast, and historicalProof with fault isolation', async () => {
    const kv = createMockKv();
    const nowSec = Math.floor(Date.now() / 1000);
    const solPool = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';

    const hourly120 = Array.from({ length: 120 }, (_, i) => {
      const phase =
        i < 55
          ? 0.5
          : i < 72
            ? 0.5 * Math.pow(1.045, i - 55)
            : 0.5 * Math.pow(1.045, 17) * Math.pow(0.985, i - 72);
      const c = Number(phase.toFixed(6));
      const isBlowoff = i >= 65 && i <= 75;
      return [
        nowSec - (120 - i) * 3600,
        c * (isBlowoff ? 0.96 : 0.995),
        c * (isBlowoff ? 1.09 : 1.015),
        c * (isBlowoff ? 0.95 : 0.99),
        c,
        isBlowoff ? 180_000 : 25_000 + i * 100,
      ];
    });
    const daily30 = Array.from({ length: 30 }, (_, i) => [
      nowSec - (30 - i) * 86400,
      0.45,
      0.55,
      0.42,
      0.50,
      500_000,
    ]);
    const solHourly48 = Array.from({ length: 48 }, (_, i) => [
      nowSec - (48 - i) * 3600,
      150,
      152,
      149,
      151,
      2_000_000,
    ]);

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: { attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.52' } },
          included: [
            {
              id: `solana_${TEST_POOL}`,
              type: 'pool',
              attributes: {
                address: TEST_POOL,
                name: 'JUP / SOL',
                base_token_price_usd: '0.52',
                reserve_in_usd: '2000000',
                pool_created_at: '2024-02-01T00:00:00Z',
                transactions: { h1: { buys: 40, sells: 30 } },
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}/pools`)) {
        return jsonResponse({
          data: [
            {
              id: `solana_${solPool}`,
              attributes: { address: solPool, name: 'SOL / USDC', reserve_in_usd: '50000000' },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
              },
            },
          ],
        });
      }
      if (url.includes(`/pools/${TEST_POOL}/ohlcv/hour?limit=168`)) {
        return jsonResponse({ data: { attributes: { ohlcv_list: hourly120 } } });
      }
      if (url.includes(`/pools/${TEST_POOL}/ohlcv/day?limit=90`)) {
        return jsonResponse({ data: { attributes: { ohlcv_list: daily30 } } });
      }
      if (url.includes(`/pools/${solPool}/ohlcv/hour?limit=48`)) {
        return jsonResponse({ data: { attributes: { ohlcv_list: solHourly48 } } });
      }
      if (url.includes('/coins/bitcoin/market_chart')) {
        return jsonResponse({
          prices: Array.from({ length: 48 }, (_, i) => [(nowSec - (48 - i) * 3600) * 1000, 96_000]),
        });
      }
      if (url.includes('api.rugcheck.xyz')) {
        return jsonResponse({
          score: 150,
          score_normalised: 15,
          markets: [{ lp: { lpLockedPct: 95, lpBurned: false } }],
          risks: [],
        });
      }
      if (url.includes('api.dexscreener.com')) {
        // Simulate DexScreener outage to verify fault isolation
        return jsonResponse({ error: 'rate limited' }, 500);
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 91, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes('/trades')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      TAPCHECK_KV: kv,
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });

    const parsed = TokenAuditResponseSchema.safeParse(audit);
    expect(parsed.success).toBe(true);
    expect(audit.ohlcvHourly.candles).toHaveLength(120);
    expect(audit.ohlcvDaily?.available).toBe(true);
    expect(audit.ohlcvDaily?.candles).toHaveLength(30);
    expect(audit.marketRegime?.solPriceUsd).toBe(151);
    expect(audit.rugCheck?.available).toBe(true);
    expect(audit.rugCheck?.lpLockedPct).toBe(95);
    expect(audit.dexFlow?.available).toBe(true);
    expect(audit.dexFlow?.buys1h).toBe(40);
    expect(audit.dexFlow?.sells1h).toBe(30);
    expect(audit.dexFlow?.crossPoolLiquidityUsd).toBe(2_000_000);
    expect(audit.proBoosters?.birdeye.available).toBe(false);
    expect(audit.proBoosters?.birdeye.unavailableReason).toBe('API_KEY_NOT_CONFIGURED');
    expect(audit.ensembleForecast?.available).toBe(true);
    expect(audit.ensembleForecast?.receiptSha256).toHaveLength(64);
    expect(audit.historicalProof?.available).toBe(true);
    expect(audit.historicalProof?.evaluatedSignals).toBeGreaterThan(0);
  });

  it('falls back to CoinGecko Pro pool transactions (m5/h1/h6/h24) when DexScreener returns 429 and uses token_audit:v7 cache key', async () => {
    const kv = createMockKv();
    const POOL_A = 'PoolAlpha1111111111111111111111111111111111';
    const POOL_B = 'PoolBeta22222222222222222222222222222222222';
    const dexUrls: string[] = [];

    // Seed poisoned v6 cache key to verify v7 bypasses it
    await kv.put(
      `token_audit:v6:pro_analyst:${SAMPLE_MINTS.JUP}`,
      JSON.stringify({ value: { mint: SAMPLE_MINTS.JUP, poisoned: true }, expiresAt: 9_999_999_999_999 }),
    );

    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('solana.com')) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { value: null } });
      }
      if (url.includes('api.dexscreener.com')) {
        dexUrls.push(url);
        return jsonResponse({ error: 'rate limited' }, 429);
      }
      if (url.includes('api.rugcheck.xyz')) {
        return jsonResponse({ score: 1, score_normalised: 1, lpLockedPct: 0, risks: [] });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}?include=top_pools`)) {
        return jsonResponse({
          data: { attributes: { name: 'Jupiter', symbol: 'JUP', decimals: 6, price_usd: '0.50' } },
          included: [
            {
              id: `solana_${POOL_A}`,
              type: 'pool',
              attributes: {
                address: POOL_A,
                name: 'JUP / USDC',
                base_token_price_usd: '0.50',
                reserve_in_usd: '1200000',
                volume_usd: { h24: '3000000' },
                transactions: {
                  m5: { buys: 15, sells: 35 },
                  h1: { buys: 200, sells: 200 },
                  h6: { buys: 1000, sells: 800 },
                  h24: { buys: 4000, sells: 3500 },
                },
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.USDC}` } },
              },
            },
            {
              id: `solana_${POOL_B}`,
              type: 'pool',
              attributes: {
                address: POOL_B,
                name: 'JUP / SOL',
                base_token_price_usd: '0.50',
                reserve_in_usd: '300000',
                volume_usd: { h24: '500000' },
                transactions: {
                  m5: { buys: 5, sells: 45 }, // combined 5m: 20 buys, 80 sells -> sellShare5m = 0.80
                  h1: { buys: 100, sells: 100 }, // combined 1h: 300 buys, 300 sells -> sellShare1h = 0.50
                  h6: { buys: 500, sells: 500 },
                  h24: { buys: 1000, sells: 1500 },
                },
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      if (url.includes('/info')) {
        return jsonResponse({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no' } } });
      }
      if (url.includes('/top_holders')) {
        return jsonResponse({ data: { attributes: { holders: [] } } });
      }
      if (url.includes('/holders_chart')) {
        return jsonResponse({ data: { attributes: { token_holders_list: [] } } });
      }
      if (url.includes('/ohlcv/') || url.includes('/trades') || url.includes('/market_chart')) {
        return jsonResponse({ data: { attributes: { ohlcv_list: [] } } });
      }
      return jsonResponse({}, 404);
    };

    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const audit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn,
      sleepFn: async () => undefined,
    });

    expect(TokenAuditResponseSchema.safeParse(audit).success).toBe(true);
    expect(dexUrls).toHaveLength(1);
    expect(audit.dexFlow?.available).toBe(true);
    expect(audit.dexFlow?.crossPoolLiquidityUsd).toBe(1_500_000);
    expect(audit.dexFlow?.primaryPairAddress).toBe(POOL_A);
    expect(audit.dexFlow?.buys5m).toBe(20);
    expect(audit.dexFlow?.sells5m).toBe(80);
    expect(audit.dexFlow?.buys1h).toBe(300);
    expect(audit.dexFlow?.sells1h).toBe(300);
    expect(audit.dexFlow?.buys6h).toBe(1500);
    expect(audit.dexFlow?.sells6h).toBe(1300);
    expect(audit.dexFlow?.buys24h).toBe(5000);
    expect(audit.dexFlow?.sells24h).toBe(5000);
    expect(audit.dexFlow?.buySellRatio5m).toBeCloseTo(0.2, 4);
    expect(audit.dexFlow?.buySellRatio1h).toBeCloseTo(0.5, 4);
    expect(audit.dexFlow?.sellAccel5mVs1h).toBeCloseTo(0.3, 4);
    expect(await cacheGet(`token_audit:v7:pro_analyst:${SAMPLE_MINTS.JUP}`, kv)).not.toBeNull();
    expect(await kv.get(`token_audit:v7:pro_analyst:${SAMPLE_MINTS.JUP}`)).toBeNull();

    // When pools have NO transactions data and DexScreener 429s, dexFlow remains unavailable (RATE_LIMITED)
    clearMemoryCache();
    const noTxnFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${SAMPLE_MINTS.BONK}?include=top_pools`)) {
        return jsonResponse({
          data: { attributes: { name: 'Bonk', symbol: 'BONK', decimals: 5, price_usd: '0.00002' } },
          included: [
            {
              id: `solana_${POOL_A}`,
              type: 'pool',
              attributes: {
                address: POOL_A,
                name: 'BONK / SOL',
                base_token_price_usd: '0.00002',
                reserve_in_usd: '900000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.BONK}` } },
                quote_token: { data: { id: `solana_${SAMPLE_MINTS.SOL}` } },
              },
            },
          ],
        });
      }
      return fetchFn(input);
    };

    const noTxnAudit = await getTokenAudit(SAMPLE_MINTS.BONK, env, {
      fetchFn: noTxnFetch,
      sleepFn: async () => undefined,
    });
    expect(noTxnAudit.dexFlow?.available).toBe(false);
    expect(noTxnAudit.dexFlow?.unavailableReason).toBe('RATE_LIMITED');
  });

  it('aborts stalled CoinGecko upstreams at timeoutMs and falls back to stale cache', async () => {
    const kv = createMockKv();
    let nowMs = 1_800_000_000_000;
    const env: Env = {
      TAPCHECK_KV: kv,
      COINGECKO_API_KEY: 'test-pro-key',
      COINGECKO_API_TIER: 'pro',
      SOLANA_MAINNET_RPC_URL: 'https://api.mainnet-beta.solana.com',
    };

    const { fetchFn: seedFetch } = buildCoinGeckoMockFetch({ mode: 'pro' });
    const seededSearchFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/search/pools')) {
        return jsonResponse({
          data: [
            {
              id: 'solana_pool_jup_seed',
              type: 'pool',
              attributes: {
                name: 'JUP / USDC',
                base_token_price_usd: '0.20',
                reserve_in_usd: '1500000',
              },
              relationships: {
                base_token: { data: { id: `solana_${SAMPLE_MINTS.JUP}` } },
              },
            },
          ],
        });
      }
      return seedFetch(input, init);
    };

    const firstAudit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn: seededSearchFetch,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(firstAudit.cached).toBe(false);
    expect(firstAudit.token?.symbol).toBe('JUP');

    const firstSearch = await searchSolanaTokens('jup', env, {
      fetchFn: seededSearchFetch,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });
    expect(firstSearch.stale).toBeUndefined();
    expect(firstSearch.items).toHaveLength(1);

    // Advance past fresh TTLs (45s audit, 300s search) while still within 3600s stale TTL
    nowMs += 400_000;

    let observedAbortSignals = 0;
    const stalledFetch: typeof fetch = async (_input, init) => {
      if (init?.signal) {
        observedAbortSignals += 1;
      }
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('Missing abort signal'));
          return;
        }
        if (signal.aborted) {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            const abortErr = new Error('The operation was aborted due to timeout');
            abortErr.name = 'AbortError';
            reject(abortErr);
          },
          { once: true },
        );
      });
    };

    const startAuditMs = Date.now();
    const staleAudit = await getTokenAudit(SAMPLE_MINTS.JUP, env, {
      fetchFn: stalledFetch,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
      timeoutMs: 30,
    });
    expect(Date.now() - startAuditMs).toBeLessThan(1000);
    expect(observedAbortSignals).toBeGreaterThan(0);
    expect(staleAudit.cached).toBe(true);
    expect(staleAudit.token?.symbol).toBe('JUP');
    expect(staleAudit.warnings.some((w) => w.startsWith('STALE_CACHE_FALLBACK'))).toBe(true);

    const startSearchMs = Date.now();
    const staleSearch = await searchSolanaTokens('jup', env, {
      fetchFn: stalledFetch,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
      timeoutMs: 30,
    });
    expect(Date.now() - startSearchMs).toBeLessThan(1000);
    expect(staleSearch.stale).toBe(true);
    expect(staleSearch.items).toHaveLength(1);
    expect(staleSearch.items[0].mint).toBe(SAMPLE_MINTS.JUP);
  });
});
