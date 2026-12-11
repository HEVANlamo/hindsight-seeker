import { beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_MINTS } from '@tapcheck/shared';
import { createApp } from '../src/index';
import { clearMemoryCache } from '../src/services/cache';
import {
  cancelJupiterTriggerOrder,
  createJupiterTriggerOrder,
  listJupiterTriggerOrders,
  type JupiterTriggerEnv,
} from '../src/services/jupiterTrigger';
import { jsonResponse } from './helpers';

const MAKER_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';
const ORDER_PUBKEY = '9XLcx4qeRMef4S1uMTsyv5Uv8SAXpo8aE9d97NDxYRvL';
const FIXED_NOW_MS = 1_765_000_000_000;
const FIXED_NOW_SEC = Math.floor(FIXED_NOW_MS / 1000);

function buildMockTriggerFetch(opts: {
  jupPriceUsd?: string;
  solPriceUsd?: string;
  createStatus?: number;
  cancelStatus?: number;
  ordersStatus?: number;
  networkErrorOn?: 'create' | 'cancel' | 'orders';
  ordersPayload?: unknown;
  capturedCreateBodies?: Array<Record<string, unknown>>;
  capturedCancelBodies?: Array<Record<string, unknown>>;
  capturedOrdersUrls?: string[];
} = {}): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/trigger/v1/createOrder')) {
      if (opts.networkErrorOn === 'create') {
        throw new Error('connect ECONNREFUSED');
      }
      if (init?.body) {
        opts.capturedCreateBodies?.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      if (opts.createStatus && opts.createStatus !== 200) {
        return jsonResponse({ error: 'Upstream create failure' }, opts.createStatus);
      }
      return jsonResponse({
        order: ORDER_PUBKEY,
        transaction: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
        requestId: 'req-create-1',
      });
    }

    if (url.includes('/trigger/v1/getTriggerOrders')) {
      opts.capturedOrdersUrls?.push(url);
      if (opts.networkErrorOn === 'orders') {
        throw new Error('AbortError: timeout');
      }
      if (opts.ordersStatus && opts.ordersStatus !== 200) {
        return jsonResponse({ error: 'upstream down' }, opts.ordersStatus);
      }
      return jsonResponse(
        opts.ordersPayload ?? {
          orders: [
            {
              orderKey: ORDER_PUBKEY,
              userPubkey: MAKER_WALLET,
              inputMint: SAMPLE_MINTS.JUP,
              outputMint: SAMPLE_MINTS.USDC,
              makingAmount: '50000000',
              takingAmount: '100000000',
              remainingMakingAmount: '50000000',
              remainingTakingAmount: '100000000',
              status: 'active',
              createdAt: FIXED_NOW_SEC - 300,
              expiredAt: FIXED_NOW_SEC + 7 * 86400,
            },
          ],
        },
      );
    }

    if (url.includes('/trigger/v1/cancelOrder')) {
      if (opts.networkErrorOn === 'cancel') {
        throw new Error('network reset');
      }
      if (init?.body) {
        opts.capturedCancelBodies?.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      if (opts.cancelStatus && opts.cancelStatus !== 200) {
        return jsonResponse({ message: 'Order already closed' }, opts.cancelStatus);
      }
      return jsonResponse({
        transaction: 'BQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
        requestId: 'req-cancel-1',
      });
    }

    if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
      return jsonResponse({
        data: { attributes: { decimals: 6, symbol: 'JUP', price_usd: opts.jupPriceUsd ?? '1.50' } },
      });
    }

    if (url.includes(`/tokens/${SAMPLE_MINTS.BONK}`)) {
      return jsonResponse({
        data: { attributes: { decimals: 9, symbol: 'BONK', price_usd: '0.0000000010' } },
      });
    }

    if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
      return jsonResponse({
        data: { attributes: { decimals: 9, symbol: 'SOL', price_usd: opts.solPriceUsd ?? '150.0' } },
      });
    }

    return jsonResponse({}, 404);
  };
}

describe('jupiter trigger limit order service & routes', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  const env: JupiterTriggerEnv = {};

  it('creates a non-custodial Token -> USDC Take-Profit limit order with default 7d expiry', async () => {
    const capturedCreateBodies: Array<Record<string, unknown>> = [];
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '1.50', capturedCreateBodies });

    const res = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '100000000', // 100 JUP (6 dec)
        targetPriceUsd: 2.0, // $2.00 > $1.50 spot -> expect 200 USDC (200_000_000 atomic)
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );

    expect(res.order).toBe(ORDER_PUBKEY);
    expect(res.transactionBase64).toBe('AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==');
    expect(res.requestId).toBe('req-create-1');
    expect(res.makingAmountAtomic).toBe('100000000');
    expect(res.takingAmountAtomic).toBe('200000000');
    expect(res.targetPriceUsd).toBe(2.0);
    expect(res.expiresAtIso).toBe(new Date((FIXED_NOW_SEC + 7 * 86400) * 1000).toISOString());

    expect(capturedCreateBodies).toHaveLength(1);
    expect(capturedCreateBodies[0]).toMatchObject({
      maker: MAKER_WALLET,
      payer: MAKER_WALLET,
      inputMint: SAMPLE_MINTS.JUP,
      outputMint: SAMPLE_MINTS.USDC,
      params: {
        makingAmount: '100000000',
        takingAmount: '200000000',
        expiredAt: String(FIXED_NOW_SEC + 7 * 86400),
      },
    });
  });

  it('creates a Token -> SOL Take-Profit order using SOL spot price', async () => {
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '1.50', solPriceUsd: '150.0' });

    const res = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        makingAmountAtomic: '100000000', // 100 JUP
        targetPriceUsd: 3.0, // $300 total -> 2 SOL = 2_000_000_000 lamports
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );

    expect(res.takingAmountAtomic).toBe('2000000000');
    expect(res.targetPriceUsd).toBe(3.0);
  });

  it('validates expiry bounds (1h..30d) and rejects out-of-range expiredAt', async () => {
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '1.50' });

    const minOk = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '50000000',
        targetPriceUsd: 2.0,
        expiredAt: FIXED_NOW_SEC + 3600,
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );
    expect(minOk.order).toBe(ORDER_PUBKEY);

    const maxOk = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '50000000',
        targetPriceUsd: 2.0,
        expiredAt: FIXED_NOW_SEC + 30 * 86400,
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );
    expect(maxOk.order).toBe(ORDER_PUBKEY);

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '50000000',
          targetPriceUsd: 2.0,
          expiredAt: FIXED_NOW_SEC + 1800,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_EXPIRY' });

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '50000000',
          targetPriceUsd: 2.0,
          expiredAt: FIXED_NOW_SEC + 31 * 86400,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_EXPIRY' });
  });

  it('rejects bad Base58, same mints, unsupported outputMint, invalid u64 amounts, and target <= spot', async () => {
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '1.50' });

    await expect(
      createJupiterTriggerOrder(
        {
          maker: 'not-a-valid-pubkey',
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '1000000',
          targetPriceUsd: 2.0,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '1000000',
          targetPriceUsd: 1.5,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.BONK,
          makingAmountAtomic: '1000000',
          targetPriceUsd: 2.0,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    for (const badAmount of ['0', '-10', '1.5', '18446744073709551616']) {
      await expect(
        createJupiterTriggerOrder(
          {
            maker: MAKER_WALLET,
            inputMint: SAMPLE_MINTS.JUP,
            outputMint: SAMPLE_MINTS.USDC,
            makingAmountAtomic: badAmount,
            targetPriceUsd: 2.0,
          },
          env,
          { fetchFn, nowFn: () => FIXED_NOW_MS },
        ),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    }

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          targetPriceUsd: 1.4, // below $1.50 spot
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'TARGET_BELOW_SPOT',
      message: expect.stringContaining('Jupiter limit orders fill when market reaches or exceeds'),
    });
  });

  it('maps upstream create/cancel errors cleanly and degrades listJupiterTriggerOrders gracefully', async () => {
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          targetPriceUsd: 2.0,
        },
        env,
        { fetchFn: buildMockTriggerFetch({ createStatus: 500 }), nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'JUPITER_TRIGGER_CREATE_FAILED' });

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          targetPriceUsd: 2.0,
        },
        env,
        { fetchFn: buildMockTriggerFetch({ networkErrorOn: 'create' }), nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'JUPITER_TRIGGER_UNREACHABLE' });

    const degradedOrders = await listJupiterTriggerOrders(
      MAKER_WALLET,
      env,
      { fetchFn: buildMockTriggerFetch({ ordersStatus: 503 }) },
    );
    expect(degradedOrders.available).toBe(false);
    expect(degradedOrders.orders).toEqual([]);
    expect(degradedOrders.reason).toContain('HTTP 503');

    await expect(
      listJupiterTriggerOrders('bad-wallet', env),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_WALLET' });

    await expect(
      cancelJupiterTriggerOrder(
        { maker: MAKER_WALLET, order: ORDER_PUBKEY },
        env,
        { fetchFn: buildMockTriggerFetch({ cancelStatus: 400 }) },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'JUPITER_TRIGGER_CANCEL_FAILED' });
  });

  it('round-trips POST /create, GET /orders, and POST /cancel through createApp()', async () => {
    const capturedOrdersUrls: string[] = [];
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '1.50', capturedOrdersUrls });
    const app = createApp({
      triggerOpts: {
        fetchFn,
        nowFn: () => FIXED_NOW_MS,
      },
    });

    // POST /api/trade/trigger/create
    const createRes = await app.request(
      'http://localhost/api/trade/trigger/create',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '50000000',
          targetPriceUsd: 2.0,
        }),
      },
      env,
    );
    expect(createRes.status).toBe(200);
    const createJson = (await createRes.json()) as Record<string, unknown>;
    expect(createJson.order).toBe(ORDER_PUBKEY);
    expect(createJson.transactionBase64).toBe('AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==');
    expect(createJson.takingAmountAtomic).toBe('100000000');

    // GET /api/trade/trigger/orders
    const ordersRes = await app.request(
      `http://localhost/api/trade/trigger/orders?wallet=${MAKER_WALLET}`,
      { method: 'GET' },
      env,
    );
    expect(ordersRes.status).toBe(200);
    const ordersJson = (await ordersRes.json()) as {
      available: boolean;
      orders: Array<{ orderKey: string; makingAmountAtomic: string; takingAmountAtomic: string }>;
    };
    expect(ordersJson.available).toBe(true);
    expect(ordersJson.orders).toHaveLength(1);
    expect(ordersJson.orders[0].orderKey).toBe(ORDER_PUBKEY);
    expect(capturedOrdersUrls[0]).toContain(`user=${MAKER_WALLET}`);
    expect(capturedOrdersUrls[0]).toContain('orderStatus=active');

    // GET /api/trade/trigger/orders without wallet -> 400 MISSING_WALLET
    const missingWalletRes = await app.request(
      'http://localhost/api/trade/trigger/orders',
      { method: 'GET' },
      env,
    );
    expect(missingWalletRes.status).toBe(400);

    // POST /api/trade/trigger/cancel
    const cancelRes = await app.request(
      'http://localhost/api/trade/trigger/cancel',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maker: MAKER_WALLET,
          order: ORDER_PUBKEY,
        }),
      },
      env,
    );
    expect(cancelRes.status).toBe(200);
    const cancelJson = (await cancelRes.json()) as Record<string, unknown>;
    expect(cancelJson.order).toBe(ORDER_PUBKEY);
    expect(cancelJson.transactionBase64).toBe('BQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==');

    // Invalid JSON -> 400 INVALID_JSON
    const badJsonRes = await app.request(
      'http://localhost/api/trade/trigger/create',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      },
      env,
    );
    expect(badJsonRes.status).toBe(400);
  });

  it('computes exact takingAmountAtomic via BigInt on ultra-low-price memecoins and large quantities without float overflow', async () => {
    const fetchFn = buildMockTriggerFetch({ jupPriceUsd: '0.0000000010', solPriceUsd: '150.0' });

    // Ultra-low-price memecoin ($1.2e-9 target) with 10B tokens (10^19 atomic > Number.MAX_SAFE_INTEGER)
    const memeRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.BONK,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '10000000000000000000',
        inputDecimals: 9,
        currentPriceUsd: 1e-9,
        targetPriceUsd: 1.2e-9,
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );
    expect(memeRes.takingAmountAtomic).toBe('12000000'); // exact 12 USDC

    // Large SOL output (> Number.MAX_SAFE_INTEGER = 9_007_199_254_740_991, within Solana u64)
    const largeSolRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        makingAmountAtomic: '5000000000000', // 5M tokens (6 dec)
        inputDecimals: 6,
        currentPriceUsd: 150,
        targetPriceUsd: 300, // $1.5B / $150 SOL = 10_000_000 SOL = 10_000_000_000_000_000 lamports
      },
      env,
      { fetchFn, nowFn: () => FIXED_NOW_MS },
    );
    expect(largeSolRes.takingAmountAtomic).toBe('10000000000000000');

    // Zero-rounding output -> 400 INVALID_TAKING_AMOUNT
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '1',
          inputDecimals: 9,
          currentPriceUsd: 1e-12,
          targetPriceUsd: 2e-12,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_TAKING_AMOUNT' });

    // u64 overflow -> 400 INVALID_TAKING_AMOUNT
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '18446744073709551615',
          inputDecimals: 0,
          currentPriceUsd: 1,
          targetPriceUsd: 2,
        },
        env,
        { fetchFn, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_TAKING_AMOUNT' });
  });

  it('falls back to Jupiter 1-SOL quote for SOL output price when CoinGecko snapshot is unavailable', async () => {
    const solFallbackFetch = (quoteOk: boolean): typeof fetch => {
      return async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
          return jsonResponse({ error: 'rate limited' }, 429);
        }
        if (url.includes('/swap/v1/quote')) {
          if (!quoteOk) return jsonResponse({ error: 'quote down' }, 503);
          return jsonResponse({
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.USDC,
            inAmount: '1000000000',
            outAmount: '200000000', // $200 / SOL
          });
        }
        if (url.includes('/trigger/v1/createOrder')) {
          return jsonResponse({
            order: ORDER_PUBKEY,
            transaction: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            requestId: 'req-sol-fallback',
          });
        }
        return buildMockTriggerFetch({ jupPriceUsd: '1.50' })(input, init);
      };
    };

    const okRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        makingAmountAtomic: '100000000', // 100 JUP
        inputDecimals: 6,
        currentPriceUsd: 1.5,
        targetPriceUsd: 4.0, // $400 / $200 SOL = 2 SOL
      },
      env,
      { fetchFn: solFallbackFetch(true), nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
    );
    expect(okRes.takingAmountAtomic).toBe('2000000000');

    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.SOL,
          makingAmountAtomic: '100000000',
          inputDecimals: 6,
          currentPriceUsd: 1.5,
          targetPriceUsd: 4.0,
        },
        env,
        { fetchFn: solFallbackFetch(false), nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'OUTPUT_PRICE_UNAVAILABLE' });
  });

  it('hardens inputDecimals against client spoofing across CoinGecko, well-known, RPC getAccountInfo/getTokenSupply, and fallback', async () => {
    // 1. CoinGecko snapshot decimals (6 for JUP) override spoofed inputDecimals=9
    const cgFetch = buildMockTriggerFetch({ jupPriceUsd: '1.50' });
    const cgRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '100000000', // 100 JUP at 6 decimals
        inputDecimals: 9, // spoofed
        targetPriceUsd: 2.0,
      },
      env,
      { fetchFn: cgFetch, nowFn: () => FIXED_NOW_MS },
    );
    expect(cgRes.takingAmountAtomic).toBe('200000000');

    // 2. Well-known decimals (9 for SOL) override spoofed inputDecimals=6
    const solRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '1000000000', // 1 SOL at 9 decimals
        inputDecimals: 6, // spoofed
        targetPriceUsd: 200.0,
      },
      env,
      { fetchFn: cgFetch, nowFn: () => FIXED_NOW_MS },
    );
    expect(solRes.takingAmountAtomic).toBe('200000000');

    // 3. RPC getAccountInfo decimals override spoofed inputDecimals when CoinGecko has no decimals
    const CUSTOM_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
    const rpcAccountInfoFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/tokens/${CUSTOM_MINT}`)) {
        return jsonResponse({ data: { attributes: { symbol: 'WIF', price_usd: '2.00' } } });
      }
      if (init?.body && String(init.body).includes('getAccountInfo')) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            value: {
              owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
              data: { parsed: { type: 'mint', info: { decimals: 6 } } },
            },
          },
        });
      }
      return cgFetch(input, init);
    };
    const acctRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: CUSTOM_MINT,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '50000000', // 50 WIF at 6 decimals
        inputDecimals: 9, // spoofed
        targetPriceUsd: 3.0,
      },
      env,
      { fetchFn: rpcAccountInfoFetch, nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
    );
    expect(acctRes.takingAmountAtomic).toBe('150000000');

    // 4. RPC getTokenSupply fallback overrides spoofed inputDecimals when getAccountInfo fails
    const rpcSupplyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/tokens/${CUSTOM_MINT}`)) {
        return jsonResponse({ data: { attributes: { symbol: 'WIF', price_usd: '2.00' } } });
      }
      if (init?.body && String(init.body).includes('getAccountInfo')) {
        return jsonResponse({ error: 'rpc error' }, 500);
      }
      if (init?.body && String(init.body).includes('getTokenSupply')) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: { value: { decimals: 6 } },
        });
      }
      return cgFetch(input, init);
    };
    clearMemoryCache();
    const supplyRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: CUSTOM_MINT,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '50000000',
        inputDecimals: 9, // spoofed
        targetPriceUsd: 3.0,
      },
      env,
      { fetchFn: rpcSupplyFetch, nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
    );
    expect(supplyRes.takingAmountAtomic).toBe('150000000');

    // 5. Graceful fallback to req.inputDecimals when all trusted sources are unavailable
    const allDownDecimalsFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/tokens/${CUSTOM_MINT}`)) {
        return jsonResponse({ error: 'down' }, 503);
      }
      if (init?.body && (String(init.body).includes('getAccountInfo') || String(init.body).includes('getTokenSupply'))) {
        return jsonResponse({ error: 'rpc down' }, 503);
      }
      return cgFetch(input, init);
    };
    clearMemoryCache();
    const fallbackRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: CUSTOM_MINT,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '100000000',
        inputDecimals: 6,
        targetPriceUsd: 3.0,
      },
      env,
      { fetchFn: allDownDecimalsFetch, nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
    );
    expect(fallbackRes.takingAmountAtomic).toBe('300000000');
  });

  it('enforces TARGET_BELOW_SPOT against server spot price (CoinGecko & Jupiter fallback) and stays resilient during upstream outages', async () => {
    // 1. Client spoofs currentPriceUsd=0.50 while CoinGecko spot is $1.50 -> rejected for targetPriceUsd=1.00
    const cgFetch = buildMockTriggerFetch({ jupPriceUsd: '1.50' });
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          currentPriceUsd: 0.5, // spoofed low
          targetPriceUsd: 1.0, // above spoofed 0.50, below real 1.50
        },
        env,
        { fetchFn: cgFetch, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TARGET_BELOW_SPOT' });

    // 2. Same spoof bypass attempt using takingAmountAtomic-only (100 JUP -> 100 USDC = $1.00 implied)
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          takingAmountAtomic: '100000000',
          currentPriceUsd: 0.5, // spoofed low
        },
        env,
        { fetchFn: cgFetch, nowFn: () => FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TARGET_BELOW_SPOT' });

    // 3. CoinGecko down (503) -> Jupiter quote fallback resolves spot ($1.50) and still blocks below-spot spoof
    const jupSpotFallbackFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({ error: 'cg down' }, 503);
      }
      if (url.includes('/swap/v1/quote')) {
        // 10 USDC -> 6.666667 JUP (~$1.50/JUP)
        return jsonResponse({
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.JUP,
          inAmount: '10000000',
          outAmount: '6666667',
        });
      }
      if (init?.body && String(init.body).includes('getAccountInfo')) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            value: {
              owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
              data: { parsed: { type: 'mint', info: { decimals: 6 } } },
            },
          },
        });
      }
      return cgFetch(input, init);
    };
    clearMemoryCache();
    await expect(
      createJupiterTriggerOrder(
        {
          maker: MAKER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          makingAmountAtomic: '100000000',
          currentPriceUsd: 0.5, // spoofed
          targetPriceUsd: 1.2,
        },
        env,
        { fetchFn: jupSpotFallbackFetch, nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TARGET_BELOW_SPOT' });

    // 4. Transient upstream outage resilience: both CoinGecko and Jupiter quote fail -> valid order succeeds
    const totalSpotOutageFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`) || url.includes('/swap/v1/quote')) {
        return jsonResponse({ error: 'upstream outage' }, 503);
      }
      if (init?.body && String(init.body).includes('getAccountInfo')) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            value: {
              owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
              data: { parsed: { type: 'mint', info: { decimals: 6 } } },
            },
          },
        });
      }
      return cgFetch(input, init);
    };
    clearMemoryCache();
    const resilientRes = await createJupiterTriggerOrder(
      {
        maker: MAKER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        makingAmountAtomic: '100000000',
        currentPriceUsd: 1.5,
        targetPriceUsd: 2.0,
      },
      env,
      { fetchFn: totalSpotOutageFetch, nowFn: () => FIXED_NOW_MS, sleepFn: async () => undefined },
    );
    expect(resilientRes.order).toBe(ORDER_PUBKEY);
    expect(resilientRes.takingAmountAtomic).toBe('200000000');
  });
});
