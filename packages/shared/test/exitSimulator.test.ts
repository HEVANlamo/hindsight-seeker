import { describe, expect, it } from 'vitest';
import {
  EXIT_SIMULATOR_AMOUNTS,
  estimateExitForAmountUsd,
  type ExitReality,
} from '../src';

function makeExitReality(overrides: Partial<ExitReality> = {}): ExitReality {
  return {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd: 996.03,
    exitSlippagePct: 0.4,
    exitLossUsd: 3.97,
    priceImpactPct: 0.4,
    ...overrides,
  };
}

describe('estimateExitForAmountUsd', () => {
  it('exposes canonical EXIT_SIMULATOR_AMOUNTS stops', () => {
    expect(EXIT_SIMULATOR_AMOUNTS).toEqual([100, 500, 1000, 2500, 5000]);
  });

  it('returns unavailable result for missing, unavailable, or invalid inputs', () => {
    expect(
      estimateExitForAmountUsd({
        amountUsd: 1000,
        exit1k: null,
        poolLiquidityUsd: 100_000,
      }),
    ).toEqual({
      available: false,
      amountUsd: 1000,
      estimatedReceiveUsd: null,
      estimatedImpactPct: null,
      estimatedLossUsd: null,
      isExactQuote: false,
      severity: 'high',
    });

    expect(
      estimateExitForAmountUsd({
        amountUsd: 1000,
        exit1k: makeExitReality({ available: false, exit1kUsd: null }),
        poolLiquidityUsd: 100_000,
      }),
    ).toMatchObject({ available: false, isExactQuote: false, severity: 'high' });

    expect(
      estimateExitForAmountUsd({
        amountUsd: 0,
        exit1k: makeExitReality(),
        poolLiquidityUsd: 100_000,
      }),
    ).toMatchObject({ available: false, amountUsd: 0, severity: 'high' });

    expect(
      estimateExitForAmountUsd({
        amountUsd: Number.NaN,
        exit1k: makeExitReality(),
        poolLiquidityUsd: 100_000,
      }),
    ).toMatchObject({ available: false, amountUsd: 0, severity: 'high' });

    expect(
      estimateExitForAmountUsd({
        amountUsd: 500,
        exit1k: makeExitReality({ exit1kUsd: -10 }),
        poolLiquidityUsd: 100_000,
      }),
    ).toMatchObject({ available: false, amountUsd: 500, severity: 'high' });
  });

  it('returns exact 1:1 live quote at $1,000', () => {
    const exact = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({
        exit1kUsd: 950.53,
        exitLossUsd: 49.47,
        exitSlippagePct: 4.95,
      }),
      poolLiquidityUsd: 42_639,
    });

    expect(exact).toEqual({
      available: true,
      amountUsd: 1000,
      estimatedReceiveUsd: 950.53,
      estimatedImpactPct: 4.95,
      estimatedLossUsd: 49.47,
      isExactQuote: true,
      severity: 'medium',
    });

    // Fallback calculation when exitLossUsd and exitSlippagePct are null
    const derived = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({
        exit1kUsd: 920,
        exitLossUsd: null,
        exitSlippagePct: null,
      }),
      poolLiquidityUsd: null,
    });

    expect(derived).toEqual({
      available: true,
      amountUsd: 1000,
      estimatedReceiveUsd: 920,
      estimatedImpactPct: 8,
      estimatedLossUsd: 80,
      isExactQuote: true,
      severity: 'high',
    });
  });

  it('does not invent synthetic slippage across all 5 stops [100..5000] when $1,000 anchor has zero or negative slippage (exit1kUsd >= 1000)', () => {
    const zeroLossAnchor = makeExitReality({
      exit1kUsd: 1001.25,
      exitLossUsd: -1.25,
      exitSlippagePct: -0.13,
    });

    const results = EXIT_SIMULATOR_AMOUNTS.map((amountUsd) =>
      estimateExitForAmountUsd({
        amountUsd,
        exit1k: zeroLossAnchor,
        poolLiquidityUsd: 500_000,
      }),
    );

    for (const res of results) {
      expect(res).toEqual({
        available: true,
        amountUsd: res.amountUsd,
        estimatedReceiveUsd: res.amountUsd,
        estimatedImpactPct: 0,
        estimatedLossUsd: 0,
        isExactQuote: res.amountUsd === 1000,
        severity: 'low',
      });
    }

    // Verify monotonic non-decreasing impact and loss across all 5 stops including 1000
    expect(results.map((r) => r.estimatedImpactPct)).toEqual([0, 0, 0, 0, 0]);
    expect(results.map((r) => r.estimatedLossUsd)).toEqual([0, 0, 0, 0, 0]);

    const exactBreakEven = makeExitReality({
      exit1kUsd: 1000,
      exitLossUsd: 0,
      exitSlippagePct: -0.05,
    });

    for (const amountUsd of EXIT_SIMULATOR_AMOUNTS) {
      const res = estimateExitForAmountUsd({
        amountUsd,
        exit1k: exactBreakEven,
        poolLiquidityUsd: null,
      });
      expect(res.estimatedImpactPct).toBe(0);
      expect(res.estimatedLossUsd).toBe(0);
      expect(res.estimatedReceiveUsd).toBe(amountUsd);
    }
  });

  it('scales monotonically across [100, 500, 1000, 2500, 5000] with poolLiquidityUsd and without it', () => {
    const thinExit = makeExitReality({
      exit1kUsd: 950.53,
      exitLossUsd: 49.47,
      exitSlippagePct: 4.95,
    });

    for (const poolLiquidityUsd of [42_639, null]) {
      const results = EXIT_SIMULATOR_AMOUNTS.map((amountUsd) =>
        estimateExitForAmountUsd({
          amountUsd,
          exit1k: thinExit,
          poolLiquidityUsd,
        }),
      );

      expect(results.map((r) => r.isExactQuote)).toEqual([false, false, true, false, false]);

      for (let i = 0; i < results.length; i += 1) {
        const cur = results[i];
        expect(cur.available).toBe(true);
        expect(cur.estimatedReceiveUsd).not.toBeNull();
        expect(cur.estimatedLossUsd).not.toBeNull();
        expect(cur.estimatedImpactPct).not.toBeNull();

        // Receive + loss equals amount within $0.01 rounding
        expect(
          Math.abs((cur.estimatedReceiveUsd ?? 0) + (cur.estimatedLossUsd ?? 0) - cur.amountUsd),
        ).toBeLessThanOrEqual(0.011);

        if (i > 0) {
          const prev = results[i - 1];
          expect(cur.estimatedImpactPct!).toBeGreaterThanOrEqual(prev.estimatedImpactPct!);
          expect(cur.estimatedLossUsd!).toBeGreaterThanOrEqual(prev.estimatedLossUsd!);
        }
      }

      // Small trade ($100) has lower impact than $1,000; large trade ($5,000) has higher impact
      expect(results[0].estimatedImpactPct!).toBeLessThan(results[2].estimatedImpactPct!);
      expect(results[4].estimatedImpactPct!).toBeGreaterThan(results[2].estimatedImpactPct!);
    }
  });

  it('maps severity thresholds (<1% low, 1-5% medium, >=5% high) and clamps extreme slippage monotonically up to 100%', () => {
    const low = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({ exit1kUsd: 990.1, exitLossUsd: 9.9, exitSlippagePct: 0.99 }),
      poolLiquidityUsd: 2_000_000,
    });
    expect(low.severity).toBe('low');

    const medBoundary = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({ exit1kUsd: 990, exitLossUsd: 10, exitSlippagePct: 1 }),
      poolLiquidityUsd: 500_000,
    });
    expect(medBoundary.severity).toBe('medium');

    const highBoundary = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({ exit1kUsd: 950, exitLossUsd: 50, exitSlippagePct: 5 }),
      poolLiquidityUsd: 40_000,
    });
    expect(highBoundary.severity).toBe('high');

    // Extreme 99% slippage at $1,000 must stay monotonic across all 5 stops (no dip at $2,500/$5,000)
    const extreme99 = makeExitReality({
      exit1kUsd: 10,
      exitLossUsd: 990,
      exitSlippagePct: 99,
    });
    for (const poolLiquidityUsd of [500, null]) {
      const results99 = EXIT_SIMULATOR_AMOUNTS.map((amountUsd) =>
        estimateExitForAmountUsd({
          amountUsd,
          exit1k: extreme99,
          poolLiquidityUsd,
        }),
      );
      expect(results99[2].estimatedImpactPct).toBe(99);
      expect(results99[2].isExactQuote).toBe(true);
      for (let i = 1; i < results99.length; i += 1) {
        expect(results99[i].estimatedImpactPct!).toBeGreaterThanOrEqual(
          results99[i - 1].estimatedImpactPct!,
        );
        expect(results99[i].estimatedLossUsd!).toBeGreaterThanOrEqual(
          results99[i - 1].estimatedLossUsd!,
        );
      }
      expect(results99[4].estimatedImpactPct).toBeLessThanOrEqual(100);
      expect(results99[4].severity).toBe('high');
    }

    // Extreme 100% slippage at $1,000 must also scale cleanly without division-by-zero or negative D_eff
    const extreme100 = makeExitReality({
      exit1kUsd: 0,
      exitLossUsd: 1000,
      exitSlippagePct: 100,
    });
    const results100 = EXIT_SIMULATOR_AMOUNTS.map((amountUsd) =>
      estimateExitForAmountUsd({
        amountUsd,
        exit1k: extreme100,
        poolLiquidityUsd: null,
      }),
    );
    expect(results100[2].estimatedImpactPct).toBe(100);
    expect(results100[2].estimatedLossUsd).toBe(1000);
    expect(results100[2].estimatedReceiveUsd).toBe(0);
    for (let i = 1; i < results100.length; i += 1) {
      expect(results100[i].estimatedImpactPct!).toBeGreaterThanOrEqual(
        results100[i - 1].estimatedImpactPct!,
      );
      expect(results100[i].estimatedLossUsd!).toBeGreaterThanOrEqual(
        results100[i - 1].estimatedLossUsd!,
      );
      expect(results100[i].estimatedImpactPct!).toBeLessThanOrEqual(100);
    }
  });

  it('maintains $1,000 continuity and handles Infinity / negative amountUsd and poolLiquidityUsd', () => {
    const anchor = makeExitReality({
      exit1kUsd: 950.53,
      exitLossUsd: 49.47,
      exitSlippagePct: 4.95,
    });

    // Continuity at $1,000: points just below and above $1,000 bracket the exact $1,000 impact
    const below1k = estimateExitForAmountUsd({
      amountUsd: 999.9,
      exit1k: anchor,
      poolLiquidityUsd: 42_639,
    });
    const exact1k = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: anchor,
      poolLiquidityUsd: 42_639,
    });
    const above1k = estimateExitForAmountUsd({
      amountUsd: 1000.1,
      exit1k: anchor,
      poolLiquidityUsd: 42_639,
    });

    expect(below1k.estimatedImpactPct).toBe(4.95);
    expect(exact1k.estimatedImpactPct).toBe(4.95);
    expect(above1k.estimatedImpactPct).toBe(4.95);

    // Invalid amountUsd: Infinity, -Infinity, negative
    expect(
      estimateExitForAmountUsd({
        amountUsd: Number.POSITIVE_INFINITY,
        exit1k: anchor,
        poolLiquidityUsd: 42_639,
      }),
    ).toMatchObject({ available: false, amountUsd: 0, severity: 'high' });

    expect(
      estimateExitForAmountUsd({
        amountUsd: Number.NEGATIVE_INFINITY,
        exit1k: anchor,
        poolLiquidityUsd: 42_639,
      }),
    ).toMatchObject({ available: false, amountUsd: 0, severity: 'high' });

    expect(
      estimateExitForAmountUsd({
        amountUsd: -250,
        exit1k: anchor,
        poolLiquidityUsd: 42_639,
      }),
    ).toMatchObject({ available: false, amountUsd: -250, severity: 'high' });

    // Non-finite or negative poolLiquidityUsd falls back cleanly to inferred depth
    const withNegLiq = estimateExitForAmountUsd({
      amountUsd: 2500,
      exit1k: anchor,
      poolLiquidityUsd: -1000,
    });
    const withInfLiq = estimateExitForAmountUsd({
      amountUsd: 2500,
      exit1k: anchor,
      poolLiquidityUsd: Number.POSITIVE_INFINITY,
    });
    const withNullLiq = estimateExitForAmountUsd({
      amountUsd: 2500,
      exit1k: anchor,
      poolLiquidityUsd: null,
    });

    expect(withNegLiq).toEqual(withNullLiq);
    expect(withInfLiq).toEqual(withNullLiq);
    expect(withNegLiq.available).toBe(true);
    expect(withNegLiq.estimatedImpactPct!).toBeGreaterThan(exact1k.estimatedImpactPct!);

    // Negative exitSlippagePct clamps to 0% instead of Math.abs()
    const negSlipWithUnder1k = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({ exit1kUsd: 999, exitSlippagePct: -3.5, exitLossUsd: 1 }),
      poolLiquidityUsd: 200_000,
    });
    expect(negSlipWithUnder1k.estimatedImpactPct).toBe(0);
  });

  it('caps $1,000 receive at positionUsd and applies min(s1k, 0.25%) LP fee floor below $1,000', () => {
    const arb1k = estimateExitForAmountUsd({
      amountUsd: 1000,
      exit1k: makeExitReality({ exit1kUsd: 1012.5, exitLossUsd: -12.5, exitSlippagePct: -1.25 }),
      poolLiquidityUsd: 500_000,
    });
    expect(arb1k.estimatedReceiveUsd).toBe(1000);
    expect(arb1k.estimatedLossUsd).toBe(0);
    expect(arb1k.estimatedImpactPct).toBe(0);

    // s1k = 0.40% -> fee floor = 0.25% + scaled 0.15% variable impact
    const standardPool = makeExitReality({ exit1kUsd: 996, exitLossUsd: 4, exitSlippagePct: 0.4 });
    const at100 = estimateExitForAmountUsd({
      amountUsd: 100,
      exit1k: standardPool,
      poolLiquidityUsd: 500_000,
    });
    const at500 = estimateExitForAmountUsd({
      amountUsd: 500,
      exit1k: standardPool,
      poolLiquidityUsd: 500_000,
    });
    expect(at100.estimatedImpactPct).toBeGreaterThanOrEqual(0.25);
    expect(at500.estimatedImpactPct).toBeGreaterThanOrEqual(at100.estimatedImpactPct!);
    expect(at500.estimatedImpactPct).toBeLessThanOrEqual(0.4);

    // Shallow s1k = 0.20% -> fee floor capped at min(0.20%, 0.25%) = 0.20%
    const shallowFeePool = makeExitReality({ exit1kUsd: 998, exitLossUsd: 2, exitSlippagePct: 0.2 });
    const shallow100 = estimateExitForAmountUsd({
      amountUsd: 100,
      exit1k: shallowFeePool,
      poolLiquidityUsd: 500_000,
    });
    expect(shallow100.estimatedImpactPct).toBe(0.2);
  });
});
