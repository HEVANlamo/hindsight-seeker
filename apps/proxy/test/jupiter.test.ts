import { describe, expect, it, beforeEach } from 'vitest';
import { ExitRealitySchema, SAMPLE_MINTS } from '@tapcheck/shared';
import { clearMemoryCache } from '../src/services/cache';
import {
  buildGuardedSwapTransaction,
  computeExitReality1k,
  computeExitRealityMultiSize,
  runTradeGuard,
} from '../src/services/jupiter';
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
    expect(guard.reasons[0]).toBe('Swap blocked: 6.00% price impact (max 5%). Split order size.');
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
    expect(guard.reasons[0]).toBe('No Jupiter route available. Check pool liquidity before trading.');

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

  it('computes $1k/$5k/$25k exit reality and liquidityCliffRatio for liquid, thin, USDC->USDT, and missing routes', async () => {
    // USDC -> USDT multi-size quote check
    const usdcOutUrls: string[] = [];
    const usdcFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      usdcOutUrls.push(url);
      const parsed = new URL(url);
      const amt = Number(parsed.searchParams.get('amount') ?? '0');
      expect(parsed.searchParams.get('outputMint')).toBe(SAMPLE_MINTS.USDT);
      return jsonResponse({
        inputMint: SAMPLE_MINTS.USDC,
        inAmount: String(amt),
        outputMint: SAMPLE_MINTS.USDT,
        outAmount: String(amt),
        priceImpactPct: '0',
      });
    };
    const usdcExit = await computeExitReality1k(SAMPLE_MINTS.USDC, 1.0, 6, env, usdcFetch);
    expect(usdcOutUrls).toHaveLength(3);
    expect(ExitRealitySchema.safeParse(usdcExit).success).toBe(true);
    expect(usdcExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 1000,
      exitSlippagePct: 0,
      exitLossUsd: 0,
      priceImpactPct: 0,
      exit1kSlippagePct: 0,
      exit5kUsd: 5000,
      exit5kSlippagePct: 0,
      exit25kUsd: 25000,
      exit25kSlippagePct: 0,
      liquidityCliffRatio: 0,
    });

    const noPrice = await computeExitReality1k(SAMPLE_MINTS.JUP, null, 6, env);
    expect(noPrice.available).toBe(false);
    expect(noPrice.unavailableReason).toBe('SPOT_PRICE_UNAVAILABLE');

    // Deep pool: $1k -> 998.50 (0.15%), $5k -> 4985.00 (0.30%), $25k -> 24750.00 (1.00%)
    const deepFetch: typeof fetch = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      const amount = parsed.searchParams.get('amount');
      if (amount === '5000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '5000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '998500000',
          priceImpactPct: '0.0015',
        });
      }
      if (amount === '25000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '25000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '4985000000',
          priceImpactPct: '0.003',
        });
      }
      return jsonResponse({
        inputMint: SAMPLE_MINTS.JUP,
        inAmount: '125000000000',
        outputMint: SAMPLE_MINTS.USDC,
        outAmount: '24750000000',
        priceImpactPct: '0.01',
      });
    };
    const deepExit = await computeExitReality1k(SAMPLE_MINTS.JUP, 0.2, 6, env, deepFetch);
    expect(ExitRealitySchema.safeParse(deepExit).success).toBe(true);
    expect(deepExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 998.5,
      exitSlippagePct: 0.15,
      exitLossUsd: 1.5,
      priceImpactPct: 0.15,
      exit1kSlippagePct: 0.15,
      exit5kUsd: 4985,
      exit5kSlippagePct: 0.3,
      exit25kUsd: 24750,
      exit25kSlippagePct: 1,
      liquidityCliffRatio: Number((0.3 / 0.15).toFixed(2)),
    });

    // Thin pool with severe liquidity cliff: $1k -> 22% loss, $5k -> 40% loss, $25k unavailable => fallback 5k/1k cliff
    const thinFetch: typeof fetch = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      const amount = parsed.searchParams.get('amount');
      if (amount === '5000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
          inAmount: '5000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '780000000',
          priceImpactPct: '0.185',
        });
      }
      if (amount === '25000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
          inAmount: '25000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '3000000000',
          priceImpactPct: '0.40',
        });
      }
      return jsonResponse({ error: 'insufficient liquidity for 25k' }, 404);
    };
    const thinExit = await computeExitRealityMultiSize(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 0.2, 6, env, thinFetch);
    expect(ExitRealitySchema.safeParse(thinExit).success).toBe(true);
    expect(thinExit).toEqual({
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 780,
      exitSlippagePct: 22,
      exitLossUsd: 220,
      priceImpactPct: 18.5,
      exit1kSlippagePct: 22,
      exit5kUsd: 3000,
      exit5kSlippagePct: 40,
      exit25kUsd: null,
      exit25kSlippagePct: null,
      liquidityCliffRatio: Number((40 / 22).toFixed(2)),
    });

    const noRouteFetch: typeof fetch = async () => jsonResponse({ error: 'no route' }, 404);
    const noRoute = await computeExitReality1k(SAMPLE_MINTS.JUP, 0.2, 6, env, noRouteFetch);
    expect(noRoute.available).toBe(false);
    expect(noRoute.exit1kUsd).toBeNull();
    expect(noRoute.exit5kUsd).toBeNull();
    expect(noRoute.exit25kUsd).toBeNull();
    expect(noRoute.liquidityCliffRatio).toBeNull();
    expect(noRoute.unavailableReason).toBe('NO_JUPITER_EXIT_ROUTE');
  });

  it('supports TRUE SELL (tokenMint -> USDC and tokenMint -> SOL) in runTradeGuard & buildGuardedSwapTransaction', async () => {
    const capturedSwapBodies: Array<Record<string, unknown>> = [];
    const sellFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/swap/v1/quote')) {
        const parsed = new URL(url);
        const outMint = parsed.searchParams.get('outputMint');
        const amount = parsed.searchParams.get('amount');
        if (outMint === SAMPLE_MINTS.USDC) {
          if (amount === '1000000000') {
            // 1000 JUP ($0.20) -> 195 USDC => implied $0.195 (~250 bps) => WARN
            return jsonResponse({
              inputMint: SAMPLE_MINTS.JUP,
              inAmount: '1000000000',
              outputMint: SAMPLE_MINTS.USDC,
              outAmount: '195000000',
              priceImpactPct: '0.01',
            });
          }
          // 5000 JUP ($0.20) -> 999 USDC => implied $0.1998 (~10 bps) => SAFE
          return jsonResponse({
            inputMint: SAMPLE_MINTS.JUP,
            inAmount: '5000000000',
            outputMint: SAMPLE_MINTS.USDC,
            outAmount: '999000000',
            priceImpactPct: '0.001',
          });
        }
        if (outMint === SAMPLE_MINTS.SOL) {
          if (amount === '5000000000') {
            // 5000 JUP ($0.20 = $1000) -> 8 SOL ($800) => implied $0.16 (2000 bps) => BLOCK
            return jsonResponse({
              inputMint: SAMPLE_MINTS.JUP,
              inAmount: '5000000000',
              outputMint: SAMPLE_MINTS.SOL,
              outAmount: '8000000000',
              priceImpactPct: '0.02',
            });
          }
          // 500 JUP ($0.20) -> 1 SOL ($100) => implied $0.20 (0 bps) => SAFE
          return jsonResponse({
            inputMint: SAMPLE_MINTS.JUP,
            inAmount: '500000000',
            outputMint: SAMPLE_MINTS.SOL,
            outAmount: '1000000000',
            priceImpactPct: '0.002',
          });
        }
      }

      if (url.includes('/swap/v1/swap')) {
        capturedSwapBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({
          swapTransaction: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
          lastValidBlockHeight: 312345999,
        });
      }

      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 6, symbol: 'JUP', price_usd: '0.20' } },
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.USDC}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 6, symbol: 'USDC', price_usd: '1.00' } },
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 9, symbol: 'SOL', price_usd: '100.0' } },
        });
      }
      return jsonResponse({}, 404);
    };

    const sellUsdcGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '5000000000',
        slippageBps: 75,
      },
      env,
      { fetchFn: sellFetch },
    );
    expect(sellUsdcGuard.available).toBe(true);
    expect(sellUsdcGuard.allowed).toBe(true);
    expect(sellUsdcGuard.severity).toBe('SAFE');
    expect(sellUsdcGuard.deviationBps).toBe(10);
    expect(sellUsdcGuard.jupiterImpliedPriceUsd).toBeCloseTo(0.1998, 4);

    // TRUE SELL tokenMint -> USDC with 250 bps deviation requires overrideWarn=true
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '1000000000',
          slippageBps: 75,
        },
        env,
        { fetchFn: sellFetch },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED' });

    const sellSolSwap = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        amountAtomic: '500000000',
        slippageBps: 100,
      },
      env,
      { fetchFn: sellFetch },
    );
    expect(sellSolSwap.guard.severity).toBe('SAFE');
    expect(sellSolSwap.guard.deviationBps).toBe(0);
    expect(sellSolSwap.swapTransactionBase64).toBeTruthy();
    expect(capturedSwapBodies).toHaveLength(1);
    expect(capturedSwapBodies[0].wrapAndUnwrapSol).toBe(true);
    expect(capturedSwapBodies[0].userPublicKey).toBe(USER_WALLET);
    expect(capturedSwapBodies[0].prioritizationFeeLamports).toBe('auto');

    // TRUE SELL tokenMint -> SOL with >300 bps lagged CoinGecko deviation is WARN (confirmable with overrideWarn=true)
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.SOL,
          amountAtomic: '5000000000',
        },
        env,
        { fetchFn: sellFetch },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED' });

    const sellSolWarnSwap = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        amountAtomic: '5000000000',
        overrideWarn: true,
      },
      env,
      { fetchFn: sellFetch },
    );
    expect(sellSolWarnSwap.guard.severity).toBe('WARN');
    expect(sellSolWarnSwap.guard.allowed).toBe(true);
    expect(sellSolWarnSwap.swapTransactionBase64).toBeTruthy();
    expect(capturedSwapBodies).toHaveLength(2);
    expect(capturedSwapBodies[1].prioritizationFeeLamports).toBe('auto');

    // Crisp numbers-first messages across SAFE and WARN verdicts for Token -> USDC & Token -> SOL
    expect(sellUsdcGuard.reasons[0]).toBe('Sell to USDC clear: 10 bps spread, 0.10% price impact.');

    const warnUsdcGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn: sellFetch },
    );
    expect(warnUsdcGuard.severity).toBe('WARN');
    expect(warnUsdcGuard.reasons[0]).toBe(
      'Sell to USDC quote is ~$195.00 (250 bps off CoinGecko spot, 1.00% pool impact). Confirm to proceed.',
    );

    const warnSolGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.SOL,
        amountAtomic: '5000000000',
      },
      env,
      { fetchFn: sellFetch },
    );
    expect(warnSolGuard.severity).toBe('WARN');
    expect(warnSolGuard.allowed).toBe(true);
    expect(warnSolGuard.reasons[0]).toBe(
      'Sell to SOL quote is ~$800.00 (2000 bps off CoinGecko spot, 2.00% pool impact). Confirm to proceed.',
    );

    const allMessages = JSON.stringify([
      sellUsdcGuard.reasons,
      warnUsdcGuard.reasons,
      warnSolGuard.reasons,
    ]);
    expect(allMessages).not.toMatch(/TapCheck|looks clean|You could lose value|Neural|AI-powered|1-Tap/i);
  });

  it('downgrades lagged/unavailable CoinGecko spread on true sells to confirmable WARN while preserving BLOCK on extreme DEX impact and non-sell buys', async () => {
    const customFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/swap/v1/quote')) {
        const parsed = new URL(url);
        const inMint = parsed.searchParams.get('inputMint');
        const outMint = parsed.searchParams.get('outputMint');
        const amount = parsed.searchParams.get('amount');
        // Buy USDC -> JUP with 2500 bps deviation
        if (inMint === SAMPLE_MINTS.USDC && outMint === SAMPLE_MINTS.JUP) {
          return jsonResponse({
            inputMint: SAMPLE_MINTS.USDC,
            inAmount: '100000000', // $100
            outputMint: SAMPLE_MINTS.JUP,
            outAmount: '400000000', // 400 JUP => $0.25 vs $0.20 (2500 bps)
            priceImpactPct: '0.002',
          });
        }
        // Extreme impact sell: 500 JUP -> 40 USDC with 8% DEX impact
        if (amount === '500000000' && outMint === SAMPLE_MINTS.USDC) {
          return jsonResponse({
            inputMint: SAMPLE_MINTS.JUP,
            inAmount: '500000000',
            outputMint: SAMPLE_MINTS.USDC,
            outAmount: '40000000',
            priceImpactPct: '0.08',
          });
        }
        // Unavailable CoinGecko sell: BONK -> USDC
        if (inMint === SAMPLE_MINTS.BONK && outMint === SAMPLE_MINTS.USDC) {
          return jsonResponse({
            inputMint: SAMPLE_MINTS.BONK,
            inAmount: '100000000',
            outputMint: SAMPLE_MINTS.USDC,
            outAmount: '12340000',
            priceImpactPct: '0.002',
          });
        }
        // Lagged CoinGecko sell: 500 JUP ($0.20 = $100) -> 95 USDC (500 bps off spot, 0.20% pool impact)
        if (outMint === SAMPLE_MINTS.USDC) {
          return jsonResponse({
            inputMint: SAMPLE_MINTS.JUP,
            inAmount: '500000000',
            outputMint: SAMPLE_MINTS.USDC,
            outAmount: '95000000',
            priceImpactPct: '0.002',
          });
        }
      }
      if (url.includes('/swap/v1/swap')) {
        return jsonResponse({
          swapTransaction: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
          lastValidBlockHeight: 312345999,
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 6, symbol: 'JUP', price_usd: '0.20' } },
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.USDC}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 6, symbol: 'USDC', price_usd: '1.00' } },
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.BONK}`)) {
        return jsonResponse({
          data: { attributes: { decimals: 5, symbol: 'BONK', price_usd: null } },
        });
      }
      return jsonResponse({}, 404);
    };

    // 1. Lagged CoinGecko spread (500 bps) on sell -> WARN with exact net USD proceeds
    const laggedGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn: customFetch },
    );
    expect(laggedGuard.severity).toBe('WARN');
    expect(laggedGuard.allowed).toBe(true);
    expect(laggedGuard.reasons[0]).toBe(
      'Sell to USDC quote is ~$95.00 (500 bps off CoinGecko spot, 0.20% pool impact). Confirm to proceed.',
    );

    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '1000000000',
        },
        env,
        { fetchFn: customFetch },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED' });

    const laggedSwap = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '1000000000',
        overrideWarn: true,
      },
      env,
      { fetchFn: customFetch },
    );
    expect(laggedSwap.swapTransactionBase64).toBeTruthy();

    // 2. CoinGecko spot unavailable on sell -> WARN with net USD proceeds, confirmable
    const unavailGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.BONK,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '100000000',
      },
      env,
      { fetchFn: customFetch },
    );
    expect(unavailGuard.severity).toBe('WARN');
    expect(unavailGuard.allowed).toBe(true);
    expect(unavailGuard.reasons[0]).toBe(
      'Sell to USDC quote is ~$12.34 (spot price unavailable; 0.20% pool impact). Confirm to proceed.',
    );

    const unavailSwap = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.BONK,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '100000000',
        overrideWarn: true,
      },
      env,
      { fetchFn: customFetch },
    );
    expect(unavailSwap.swapTransactionBase64).toBeTruthy();

    // 3. Extreme DEX priceImpactPct (8%) on sell -> BLOCK even with overrideWarn=true
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '500000000',
          overrideWarn: true,
        },
        env,
        { fetchFn: customFetch },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'TRADE_GUARD_BLOCKED' });

    const impactGuard = await runTradeGuard(
      {
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '500000000',
      },
      env,
      { fetchFn: customFetch },
    );
    expect(impactGuard.severity).toBe('BLOCK');
    expect(impactGuard.allowed).toBe(false);
    expect(impactGuard.reasons[0]).toContain('~$40.00');
    expect(impactGuard.reasons[0]).toContain('8.00% pool price impact');

    // 4. Non-sell buy (USDC -> JUP) >300 bps deviation -> still BLOCK
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '100000000',
          overrideWarn: true,
        },
        env,
        { fetchFn: customFetch },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'TRADE_GUARD_BLOCKED' });
  });

  it('gracefully degrades computeExitRealityMultiSize when $25k or $5k/$25k routes throw timeout errors', async () => {
    const partialTimeoutFetch: typeof fetch = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      const amount = parsed.searchParams.get('amount');
      if (amount === '5000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '5000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '980000000', // 2% slippage
          priceImpactPct: '0.02',
        });
      }
      if (amount === '25000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '25000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '4500000000', // 10% slippage
          priceImpactPct: '0.10',
        });
      }
      throw new Error('AbortError: Jupiter $25k quote timed out');
    };

    const partial = await computeExitRealityMultiSize(
      SAMPLE_MINTS.JUP,
      0.2,
      6,
      env,
      partialTimeoutFetch,
    );
    expect(ExitRealitySchema.safeParse(partial).success).toBe(true);
    expect(partial.available).toBe(true);
    expect(partial.exit1kUsd).toBe(980);
    expect(partial.exit5kUsd).toBe(4500);
    expect(partial.exit25kUsd).toBeNull();
    expect(partial.exit25kSlippagePct).toBeNull();
    expect(partial.liquidityCliffRatio).toBe(5);

    const only1kFetch: typeof fetch = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      if (parsed.searchParams.get('amount') === '5000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '5000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '990000000',
          priceImpactPct: '0.01',
        });
      }
      throw new Error('timeout');
    };

    const only1k = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, only1kFetch);
    expect(only1k.available).toBe(true);
    expect(only1k.exit1kUsd).toBe(990);
    expect(only1k.exit5kUsd).toBeNull();
    expect(only1k.exit25kUsd).toBeNull();
    expect(only1k.liquidityCliffRatio).toBeNull();

    // If $1k and $25k succeed while $5k fails, liquidityCliffRatio must still be null (strictly $5k / $1k)
    const missing5kFetch: typeof fetch = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      const amount = parsed.searchParams.get('amount');
      if (amount === '5000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '5000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '990000000',
          priceImpactPct: '0.01',
        });
      }
      if (amount === '125000000000') {
        return jsonResponse({
          inputMint: SAMPLE_MINTS.JUP,
          inAmount: '125000000000',
          outputMint: SAMPLE_MINTS.USDC,
          outAmount: '20000000000',
          priceImpactPct: '0.20',
        });
      }
      return jsonResponse({ error: '5k unavailable' }, 404);
    };
    const missing5k = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, missing5kFetch);
    expect(missing5k.available).toBe(true);
    expect(missing5k.exit1kSlippagePct).toBe(1);
    expect(missing5k.exit5kSlippagePct).toBeNull();
    expect(missing5k.exit25kSlippagePct).toBe(20);
    expect(missing5k.liquidityCliffRatio).toBeNull();
  });

  it('rejects zero, negative, non-integer, and u64-overflow amountAtomic in runTradeGuard', async () => {
    const invalidAmounts = ['0', '-5', '1.5', 'abc', '18446744073709551616'];
    for (const amountAtomic of invalidAmounts) {
      await expect(
        runTradeGuard(
          {
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.JUP,
            amountAtomic,
          },
          env,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'INVALID_AMOUNT' });
    }
  });

  it('separates confirmed no-route responses (NO_JUPITER_EXIT_ROUTE) from transient upstream failures (JUPITER_UNAVAILABLE)', async () => {
    const noRouteCases: Array<{ status: number; body: Record<string, unknown> }> = [
      { status: 400, body: { errorCode: 'COULD_NOT_FIND_ANY_ROUTE', error: 'Could not find any route' } },
      { status: 400, body: { errorCode: 'NO_ROUTES_FOUND' } },
      { status: 400, body: { errorCode: 'TOKEN_NOT_TRADABLE' } },
      { status: 400, body: {} },
    ];

    for (const testCase of noRouteCases) {
      const fetchFn: typeof fetch = async () => jsonResponse(testCase.body, testCase.status);
      const res = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, fetchFn);
      expect(res.available).toBe(false);
      expect(res.unavailableReason).toBe('NO_JUPITER_EXIT_ROUTE');
    }

    const abortFetch: typeof fetch = async () => {
      throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    };
    const abortRes = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, abortFetch);
    expect(abortRes.available).toBe(false);
    expect(abortRes.unavailableReason).toBe('JUPITER_UNAVAILABLE');

    const networkFetch: typeof fetch = async () => {
      throw new Error('fetch failed');
    };
    const networkRes = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, networkFetch);
    expect(networkRes.available).toBe(false);
    expect(networkRes.unavailableReason).toBe('JUPITER_UNAVAILABLE');

    for (const status of [429, 503, 500]) {
      const transientFetch: typeof fetch = async () =>
        jsonResponse({ error: 'upstream busy' }, status);
      const transientRes = await computeExitRealityMultiSize(SAMPLE_MINTS.JUP, 0.2, 6, env, transientFetch);
      expect(transientRes.available).toBe(false);
      expect(transientRes.unavailableReason).toBe('JUPITER_UNAVAILABLE');
    }

    const invalidPayloadFetch: typeof fetch = async () =>
      jsonResponse({
        inputMint: SAMPLE_MINTS.JUP,
        inAmount: '0',
        outAmount: 'invalid',
      });
    const invalidRes = await computeExitRealityMultiSize(
      SAMPLE_MINTS.JUP,
      0.2,
      6,
      env,
      invalidPayloadFetch,
    );
    expect(invalidRes.available).toBe(false);
    expect(invalidRes.unavailableReason).toBe('INVALID_JUPITER_QUOTE');
  });

  it('verifies bidirectional buy (USDC/SOL -> token) and sell (token -> USDC/SOL) guard + swap across SAFE, WARN, and BLOCK', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/swap/v1/quote')) {
        const parsed = new URL(url);
        const inMint = parsed.searchParams.get('inputMint');
        const outMint = parsed.searchParams.get('outputMint');
        const amount = parsed.searchParams.get('amount');

        // BUY USDC ($100 = 100_000_000) -> JUP ($0.20)
        if (inMint === SAMPLE_MINTS.USDC && outMint === SAMPLE_MINTS.JUP) {
          if (amount === '100000000') {
            return jsonResponse({
              inputMint: SAMPLE_MINTS.USDC,
              inAmount: '100000000',
              outputMint: SAMPLE_MINTS.JUP,
              outAmount: '500000000', // $0.20 => 0 bps SAFE
              priceImpactPct: '0.001',
            });
          }
          if (amount === '200000000') {
            return jsonResponse({
              inputMint: SAMPLE_MINTS.USDC,
              inAmount: '200000000',
              outputMint: SAMPLE_MINTS.JUP,
              outAmount: '980000000', // $0.20408 => 204 bps WARN
              priceImpactPct: '0.004',
            });
          }
          return jsonResponse({
            inputMint: SAMPLE_MINTS.USDC,
            inAmount: '300000000',
            outputMint: SAMPLE_MINTS.JUP,
            outAmount: '1200000000', // $0.25 => 2500 bps BLOCK
            priceImpactPct: '0.005',
          });
        }

        // BUY SOL ($100) -> JUP
        if (inMint === SAMPLE_MINTS.SOL && outMint === SAMPLE_MINTS.JUP) {
          return jsonResponse({
            inputMint: SAMPLE_MINTS.SOL,
            inAmount: '1000000000',
            outputMint: SAMPLE_MINTS.JUP,
            outAmount: '500000000', // 0 bps SAFE
            priceImpactPct: '0.001',
          });
        }

        // SELL JUP -> USDC
        if (inMint === SAMPLE_MINTS.JUP && outMint === SAMPLE_MINTS.USDC) {
          if (amount === '500000000') {
            return jsonResponse({
              inputMint: SAMPLE_MINTS.JUP,
              inAmount: '500000000',
              outputMint: SAMPLE_MINTS.USDC,
              outAmount: '100000000', // SAFE
              priceImpactPct: '0.001',
            });
          }
          return jsonResponse({
            inputMint: SAMPLE_MINTS.JUP,
            inAmount: '500000000',
            outputMint: SAMPLE_MINTS.USDC,
            outAmount: '90000000',
            priceImpactPct: '0.07', // >5% BLOCK
          });
        }
      }

      if (url.includes('/swap/v1/swap')) {
        return jsonResponse({
          swapTransaction: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
          lastValidBlockHeight: 312345888,
        });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.USDC}`)) {
        return jsonResponse({ data: { attributes: { decimals: 6, symbol: 'USDC', price_usd: '1.0' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.SOL}`)) {
        return jsonResponse({ data: { attributes: { decimals: 9, symbol: 'SOL', price_usd: '100.0' } } });
      }
      if (url.includes(`/tokens/${SAMPLE_MINTS.JUP}`)) {
        return jsonResponse({ data: { attributes: { decimals: 6, symbol: 'JUP', price_usd: '0.20' } } });
      }
      return jsonResponse({}, 404);
    };

    // Buy USDC -> JUP SAFE
    const buyUsdcSafe = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.USDC,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '100000000',
      },
      env,
      { fetchFn: mockFetch },
    );
    expect(buyUsdcSafe.guard.severity).toBe('SAFE');
    expect(buyUsdcSafe.swapTransactionBase64).toBeTruthy();

    // Buy SOL -> JUP SAFE
    const buySolSafe = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.SOL,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '1000000000',
      },
      env,
      { fetchFn: mockFetch },
    );
    expect(buySolSafe.guard.severity).toBe('SAFE');

    // Buy USDC -> JUP WARN requires overrideWarn
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '200000000',
        },
        env,
        { fetchFn: mockFetch },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED' });

    const buyUsdcWarn = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.USDC,
        outputMint: SAMPLE_MINTS.JUP,
        amountAtomic: '200000000',
        overrideWarn: true,
      },
      env,
      { fetchFn: mockFetch },
    );
    expect(buyUsdcWarn.guard.severity).toBe('WARN');

    // Buy USDC -> JUP BLOCK even with overrideWarn
    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.JUP,
          amountAtomic: '300000000',
          overrideWarn: true,
        },
        env,
        { fetchFn: mockFetch },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'TRADE_GUARD_BLOCKED' });

    // Sell JUP -> USDC SAFE & BLOCK
    const sellSafe = await buildGuardedSwapTransaction(
      {
        userPublicKey: USER_WALLET,
        inputMint: SAMPLE_MINTS.JUP,
        outputMint: SAMPLE_MINTS.USDC,
        amountAtomic: '500000000',
      },
      env,
      { fetchFn: mockFetch },
    );
    expect(sellSafe.guard.severity).toBe('SAFE');

    await expect(
      buildGuardedSwapTransaction(
        {
          userPublicKey: USER_WALLET,
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '999000000',
          overrideWarn: true,
        },
        env,
        { fetchFn: mockFetch },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'TRADE_GUARD_BLOCKED' });
  });
});
