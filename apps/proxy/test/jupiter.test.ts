import { describe, expect, it, beforeEach } from 'vitest';
import { SAMPLE_MINTS } from '@tapcheck/shared';
import { clearMemoryCache } from '../src/services/cache';
import { buildGuardedSwapTransaction, computeExitReality1k, runTradeGuard } from '../src/services/jupiter';
import { AppError, type Env } from '../src/types';
import { jsonResponse } from './helpers';

const USER_WALLET = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou';

function buildJupiterMockFetch(opts: {
  solPriceUsd?: string;
  jupPriceUsd?: string;
  outAmountAtomic?: string;
  priceImpactPct?: string;
  quoteStatus?: number;
  swapTxBase64?: string;
}) {
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/swap/v1/quote')) {
      if (opts.quoteStatus && opts.quoteStatus !== 200) {
        return jsonResponse({ error: 'no route' }, opts.quoteStatus);
      }
      return jsonResponse({
        inputMint: SAMPLE_MINTS.SOL,
        inAmount: '1000000000', // 1 SOL (9 decimals)
        outputMint: SAMPLE_MINTS.JUP,
        outAmount: opts.outAmountAtomic ?? '500000000', // 500 JUP (6 decimals) -> at $100 SOL = $0.20/JUP
        priceImpactPct: opts.priceImpactPct ?? '0.001', // 0.1%
      });
    }

    if (url.includes('/swap/v1/swap')) {
      return jsonResponse({
        swapTransaction: opts.swapTxBase64 ?? 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
        lastValidBlockHeight: 312345678,
      });
    }

    if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
      return jsonResponse({
        data: { attributes: { decimals: 9, symbol: 'SOL', price_usd: opts.solPriceUsd ?? '100.0' } },
      });
    }

    if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
      return jsonResponse({
        data: { attributes: { decimals: 6, symbol: 'JUP', price_usd: opts.jupPriceUsd ?? '0.20' } },
      });
    }

    return jsonResponse({}, 404);
  };

  return fetchFn;
}

describe('jupiter pre-trade guard & swap service', () => {
  beforeEach(() => {
    clearMemoryCache();
  });

  const env: Env = {};

  it('allows SAFE swap when implied price tracks CoinGecko within <100 bps and <2% impact', async () => {
    const fetchFn = buildJupiterMockFetch({
      solPriceUsd: '100.0',
      jupPriceUsd: '0.20',
      outAmountAtomic: '500000000', // $100 / 500 = $0.20 (0 bps)
      priceImpactPct: '0.002', // 0.2%
    });

    const swap = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn },
    );

    expect(swap.guard.severity).toBe('SAFE');
    expect(swap.guard.allowed).toBe(true);
    expect(swap.guard.deviationBps).toBe(0);
    expect(swap.guard.priceImpactPct).toBeCloseTo(0.2, 4);
    expect(swap.swapTransactionBase64.length).toBeGreaterThan(10);
  });

  it('flags WARN (100-300 bps) requiring overrideWarn=true to build swap tx', async () => {
    // Implied JUP price = $100 / 490 = $0.20408 vs $0.20 => ~204 bps
    const fetchFn = buildJupiterMockFetch({
      solPriceUsd: '100.0',
      jupPriceUsd: '0.20',
      outAmountAtomic: '490000000',
      priceImpactPct: '0.01',
    });

    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.SOL,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '1000000000',
        },
        env,
        { fetchFn },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED' });

    const overridden = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000000',
        overrideWarn: true,
      },
      env,
      { fetchFn },
    );
    expect(overridden.guard.severity).toBe('WARN');
    expect(overridden.swapTransactionBase64).toBeTruthy();
  });

  it('blocks swap (>300 bps deviation) with 422 TRADE_GUARD_BLOCKED even with overrideWarn', async () => {
    // Implied JUP price = $100 / 400 = $0.25 vs $0.20 => 2500 bps (>300 bps)
    const fetchFn = buildJupiterMockFetch({
      solPriceUsd: '100.0',
      jupPriceUsd: '0.20',
      outAmountAtomic: '400000000',
      priceImpactPct: '0.005',
    });

    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.SOL,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '1000000000',
          overrideWarn: true,
        },
        env,
        { fetchFn },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'TRADE_GUARD_BLOCKED' });
  });

  it('blocks swap when Jupiter priceImpactPct > 5% (decimal fraction 0.06 = 6%)', async () => {
    const fetchFn = buildJupiterMockFetch({
      solPriceUsd: '100.0',
      jupPriceUsd: '0.20',
      outAmountAtomic: '500000000',
      priceImpactPct: '0.06', // 6% impact!
    });

    const guard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn },
    );

    expect(guard.severity).toBe('BLOCK');
    expect(guard.allowed).toBe(false);
    expect(guard.priceImpactPct).toBeCloseTo(6.0, 2);
  });

  it('handles unavailable Jupiter route cleanly without fabricating prices', async () => {
    const fetchFn = buildJupiterMockFetch({ quoteStatus: 404 });
    const guard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn },
    );

    expect(guard.available).toBe(false);
    expect(guard.allowed).toBe(false);
    expect(guard.severity).toBe('WARN');
    expect(guard.deviationBps).toBeNull();
    expect(guard.jupiterImpliedPriceUsd).toBeNull();

    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.SOL,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '1000000000',
        },
        env,
        { fetchFn },
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('computes $1k exit reality for liquid pool, thin pool, USDC, and missing route', async () => {
    const usdcExit = await computeExitReality1k(SAMPLE_MINTS.USDC, 1.0, 6, env);
    expect(usdcExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 1000,
      exitSlippagePct: 0,
      exitLossUsd: 0,
      priceImpactPct: 0,
    });

    const noPrice = await computeExitReality1k(SAMPLE_MINTS.JUP, null, 6, env);
    expect(noPrice.available).toBe(false);
    expect(noPrice.unavailableReason).toBe('SPOT_PRICE_UNAVAILABLE');

    // Deep pool: 5000 JUP @ $0.20 = $1000 -> 998.50 USDC
    const deepFetch: typeof fetch = async () =>
      jsonResponse({
        inputMint: SAMPLE_MINTS.JUP,
        inAmount: '5000000000',
        outputMint: SAMPLE_MINTS.USDC,
        outAmount: '998500000',
        priceImpactPct: '0.0015',
      });
    const deepExit = await computeExitReality1k(SAMPLE_MINTS.JUP, 0.2, 6, env, deepFetch);
    expect(deepExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 998.5,
      exitSlippagePct: 0.15,
      exitLossUsd: 1.5,
      priceImpactPct: 0.15,
    });

    // Thin pool: 5000 TOKEN @ $0.20 = $1000 -> 780.00 USDC (22% loss)
    const thinFetch: typeof fetch = async () =>
      jsonResponse({
        inputMint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        inAmount: '5000000000',
        outputMint: SAMPLE_MINTS.USDC,
        outAmount: '780000000',
        priceImpactPct: '0.185',
      });
    const thinExit = await computeExitReality1k(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 0.2, 6, env, thinFetch);
    expect(thinExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 780,
      exitSlippagePct: 22,
      exitLossUsd: 220,
      priceImpactPct: 18.5,
    });

    const noRouteFetch: typeof fetch = async () => jsonResponse({ error: 'no route' }, 404);
    const noRoute = await computeExitReality1k(SAMPLE_MINTS.JUP, 0.2, 6, env, noRouteFetch);
    expect(noRoute.available).toBe(false);
    expect(noRoute.exit1kUsd).toBeNull();
    expect(noRoute.unavailableReason).toBe('NO_JUPITER_EXIT_ROUTE');
  });
});
