import { describe, expect, it } from 'vitest';
import {
  CANT_CHECK_RIGHT_NOW,
  CANT_SELL_RIGHT_NOW,
  NATIVE_SOL_SYSTEM_MINT,
  SAMPLE_MINTS,
  consolidateSolAmount,
  displayedExitCostPct,
  formatDisplayedExitCost,
  getDefaultEnsembleArtifacts,
  isCriticalSafetyCap,
  runEnsembleExitForecast,
  safetyCapVerdict,
  toSolMint,
  type ExitReality,
  type OhlcvCandle,
} from '../src';

function makeHourlySeries(count: number, startPrice = 1.0, drift = 0.002): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  const baseTs = 1733500800;
  let price = startPrice;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.35) * 0.015 + drift;
    const open = price;
    const close = Math.max(0.01, open * (1 + wave));
    out.push({
      timestamp: baseTs + i * 3600,
      open,
      high: Math.max(open, close) * 1.02,
      low: Math.min(open, close) * 0.98,
      close,
      volume: 10_000 + (i % 12) * 1_500,
    });
    price = close;
  }
  return out;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

describe('money truth: native SOL mapping', () => {
  it('maps the native system-program address to the SOL mint and leaves other mints alone', () => {
    expect(NATIVE_SOL_SYSTEM_MINT).toBe('11111111111111111111111111111111');
    expect(toSolMint(NATIVE_SOL_SYSTEM_MINT)).toBe(SAMPLE_MINTS.SOL);
    expect(toSolMint(`  ${NATIVE_SOL_SYSTEM_MINT}  `)).toBe(SAMPLE_MINTS.SOL);
    expect(toSolMint(SAMPLE_MINTS.SOL)).toBe(SAMPLE_MINTS.SOL);
    expect(toSolMint(SAMPLE_MINTS.JUP)).toBe(SAMPLE_MINTS.JUP);
  });

  it('counts the same native balance reported twice only once', () => {
    expect(consolidateSolAmount({ nativeAmounts: [2.5, 2.5], wrappedAmounts: [] })).toBe(2.5);
    expect(consolidateSolAmount({ nativeAmounts: [2.5, 2.5, 2.5], wrappedAmounts: [] })).toBe(2.5);
    // Same balance under the wrapped label as well (indexer + RPC): still one balance.
    expect(consolidateSolAmount({ nativeAmounts: [2.5], wrappedAmounts: [2.5] })).toBe(2.5);
    expect(consolidateSolAmount({ nativeAmounts: [2.5, 2.5], wrappedAmounts: [2.5, 0.5] })).toBe(3);
  });

  it('sums a distinct native balance with a separate wrapped-SOL token balance', () => {
    expect(consolidateSolAmount({ nativeAmounts: [1.5], wrappedAmounts: [0.5] })).toBe(2);
    expect(consolidateSolAmount({ nativeAmounts: [1.5, 1.5], wrappedAmounts: [0.5, 0.25] })).toBe(2.25);
    expect(consolidateSolAmount({ nativeAmounts: [], wrappedAmounts: [0.5] })).toBe(0.5);
  });

  it('ignores non-finite and non-positive reports', () => {
    expect(
      consolidateSolAmount({ nativeAmounts: [Number.NaN, -1, 0, 3], wrappedAmounts: [Number.POSITIVE_INFINITY, -2] }),
    ).toBe(3);
    expect(consolidateSolAmount({ nativeAmounts: [], wrappedAmounts: [] })).toBe(0);
  });
});

describe('money truth: displayed exit cost', () => {
  it('shows the larger of measured gap and Jupiter impact', () => {
    expect(displayedExitCostPct({ measuredGapPct: 0.4, jupiterImpactPct: 1.2 })).toBe(1.2);
    expect(displayedExitCostPct({ measuredGapPct: 3.1, jupiterImpactPct: 0.2 })).toBe(3.1);
    expect(displayedExitCostPct({ measuredGapPct: 2, jupiterImpactPct: null })).toBe(2);
    expect(displayedExitCostPct({ measuredGapPct: null, jupiterImpactPct: 0.7 })).toBe(0.7);
  });

  it('returns null (Can\'t check right now) when nothing real is known', () => {
    expect(displayedExitCostPct({ measuredGapPct: null, jupiterImpactPct: null })).toBeNull();
    expect(displayedExitCostPct({ measuredGapPct: undefined, jupiterImpactPct: undefined })).toBeNull();
    expect(displayedExitCostPct({ measuredGapPct: Number.NaN, jupiterImpactPct: null })).toBeNull();
    expect(formatDisplayedExitCost({ measuredGapPct: null, jupiterImpactPct: null })).toBe(CANT_CHECK_RIGHT_NOW);
    expect(CANT_CHECK_RIGHT_NOW).toBe("Can't check right now");
    expect(CANT_SELL_RIGHT_NOW).toBe("Can't sell right now");
  });

  it('never shows a negative cost and never fakes 0.00% unless Jupiter itself reports 0', () => {
    // Measured gap better than spot (negative) with no Jupiter figure: unknown, not "0.00%".
    expect(displayedExitCostPct({ measuredGapPct: -0.3, jupiterImpactPct: null })).toBeNull();
    expect(displayedExitCostPct({ measuredGapPct: 0, jupiterImpactPct: null })).toBeNull();
    expect(formatDisplayedExitCost({ measuredGapPct: -0.3, jupiterImpactPct: null })).toBe(CANT_CHECK_RIGHT_NOW);
    // Negative gap but Jupiter reports a real impact: show Jupiter's number.
    expect(displayedExitCostPct({ measuredGapPct: -0.3, jupiterImpactPct: 0.2 })).toBe(0.2);
    // Jupiter's own impact is exactly 0: 0.00% is legitimate.
    expect(displayedExitCostPct({ measuredGapPct: -0.3, jupiterImpactPct: 0 })).toBe(0);
    expect(formatDisplayedExitCost({ measuredGapPct: -0.3, jupiterImpactPct: 0 })).toBe('0.00%');
    expect(formatDisplayedExitCost({ measuredGapPct: 1.234, jupiterImpactPct: 0.1 })).toBe('1.23%');
  });

  it('displayed cost is never better than the real cost', () => {
    const gaps: Array<number | null> = [null, -5, -0.01, 0, 0.004, 0.4, 3, 12.5, 99];
    const impacts: Array<number | null> = [null, 0, 0.01, 0.1, 2, 15, 80];
    for (const gap of gaps) {
      for (const impact of impacts) {
        const shown = displayedExitCostPct({ measuredGapPct: gap, jupiterImpactPct: impact });
        if (shown === null) {
          // Unknown is only allowed when there is nothing real to show.
          expect((gap === null || gap <= 0) && impact === null).toBe(true);
          continue;
        }
        expect(shown).toBeGreaterThanOrEqual(0);
        if (gap !== null) expect(shown).toBeGreaterThanOrEqual(gap);
        if (impact !== null) expect(shown).toBeGreaterThanOrEqual(impact);
        if (shown === 0) expect(impact).toBe(0);
      }
    }
  });

  it('is display-only: verdicts, probabilities and liquidityCliffRatio are unchanged before/after', () => {
    const candles = makeHourlySeries(100, 2.0, 0.003);
    const artifacts = getDefaultEnsembleArtifacts();
    const fixtures: ExitReality[] = [
      {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 1003,
        exitSlippagePct: -0.3,
        exitLossUsd: -3,
        priceImpactPct: 0.2,
        exit1kSlippagePct: -0.3,
        exit5kUsd: 4900,
        exit5kSlippagePct: 2,
        liquidityCliffRatio: 4.2,
      },
      {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 940,
        exitSlippagePct: 6,
        exitLossUsd: 60,
        priceImpactPct: 1.1,
        exit1kSlippagePct: 6,
        exit5kUsd: 4200,
        exit5kSlippagePct: 16,
        exit25kUsd: 18000,
        exit25kSlippagePct: 28,
        liquidityCliffRatio: 2.67,
      },
      {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        liquidityCliffRatio: null,
        unavailableReason: 'NO_JUPITER_EXIT_ROUTE',
      },
    ];

    for (const fixture of fixtures) {
      const snapshot = JSON.stringify(fixture);
      const frozen = deepFreeze(JSON.parse(snapshot) as ExitReality);
      const run = () =>
        runEnsembleExitForecast({
          mint: SAMPLE_MINTS.JUP,
          currentPriceUsd: candles[candles.length - 1].close,
          candlesHourly: candles,
          exitReality: frozen,
          evaluatedAt: '2026-12-10T16:00:00.000Z',
          artifacts,
        });

      const before = run();
      displayedExitCostPct({
        measuredGapPct: frozen.exit1kSlippagePct ?? frozen.exitSlippagePct,
        jupiterImpactPct: frozen.priceImpactPct,
      });
      formatDisplayedExitCost({
        measuredGapPct: frozen.exit1kSlippagePct ?? frozen.exitSlippagePct,
        jupiterImpactPct: frozen.priceImpactPct,
      });
      const after = run();

      expect(after.action).toBe(before.action);
      expect(after.safetyCapApplied).toBe(before.safetyCapApplied);
      expect(after.dropProb4hPct).toBe(before.dropProb4hPct);
      expect(after.dropProb24hPct).toBe(before.dropProb24hPct);
      expect(after.upsideProb24hPct).toBe(before.upsideProb24hPct);
      expect(JSON.stringify(after)).toBe(JSON.stringify(before));
      expect(JSON.stringify(frozen)).toBe(snapshot);
      expect(frozen.liquidityCliffRatio).toBe(fixture.liquidityCliffRatio);
    }
  });
});

describe('money truth: safety cap verdict', () => {
  it('critical cap is Sell now, non-critical cap is Sell some, no cap is not a cap verdict', () => {
    expect(safetyCapVerdict({ safetyCapApplied: true, critical: true })).toBe('Sell now');
    expect(safetyCapVerdict({ safetyCapApplied: true, critical: false })).toBe('Sell some');
    expect(safetyCapVerdict({ safetyCapApplied: false, critical: true })).toBeNull();
    expect(safetyCapVerdict({ safetyCapApplied: false, critical: false })).toBeNull();
  });

  it('detects a critical cap from the rug flag or the forecast cap reason', () => {
    expect(isCriticalSafetyCap({ rugCritical: true })).toBe(true);
    expect(isCriticalSafetyCap({ safetyCapReason: 'critical contract risk + insider supply risk' })).toBe(true);
    expect(isCriticalSafetyCap({ safetyCapReason: 'insider supply risk' })).toBe(false);
    expect(isCriticalSafetyCap({})).toBe(false);
  });
});
