import { describe, expect, it } from 'vitest';
import {
  computeExitTimingSignal,
  type OhlcvCandle,
  type TradeItem,
} from '../src';

function makeCandle(low: number, high: number, close = (low + high) / 2, idx = 0): OhlcvCandle {
  return {
    timestamp: 1733500800 + idx * 3600,
    open: low,
    high,
    low,
    close,
    volume: 1000,
  };
}

function makeTrade(kind: TradeItem['kind'], volumeUsd: number | null, idx = 0): TradeItem {
  return {
    txHash: `tx-${idx}`,
    kind,
    volumeUsd,
    priceUsd: 1.5,
    timestamp: '2026-12-07T18:00:00.000Z',
    maker: null,
  };
}

describe('computeExitTimingSignal', () => {
  const baseCandles: OhlcvCandle[] = [
    makeCandle(1.0, 1.4, 1.2, 0),
    makeCandle(1.1, 2.0, 1.8, 1),
  ]; // low24hUsd = 1.0, high24hUsd = 2.0

  it('returns TAKE_PROFIT_ZONE when rangePositionPct >= 75 and liquidity/slippage are healthy', () => {
    const signal = computeExitTimingSignal({
      priceUsd: 1.75,
      candles24h: baseCandles,
      liquidityUsd: 150_000,
      exit1kSlippagePct: 1.2,
    });

    expect(signal.verdict).toBe('TAKE_PROFIT_ZONE');
    expect(signal.shortBadge).toBe('SELL ZONE');
    expect(signal.headline).toBe('Take-Profit Zone');
    expect(signal.rangePositionPct).toBe(75);
    expect(signal.low24hUsd).toBe(1.0);
    expect(signal.high24hUsd).toBe(2.0);
    expect(signal.estimatedKeep1kUsd).toBe(988);
    expect(signal.reason).toContain('75% of 24h range');
    expect(signal.reason).toContain('Est. receive $988 / $1k');
  });

  it('returns HOLD_NEAR_DIP when rangePositionPct <= 25 and liquidity/slippage are healthy', () => {
    const signal = computeExitTimingSignal({
      priceUsd: 1.25,
      candles24h: baseCandles,
      liquidityUsd: 50_000,
      exit1kSlippagePct: 0.5,
    });

    expect(signal.verdict).toBe('HOLD_NEAR_DIP');
    expect(signal.shortBadge).toBe('HOLD DIP');
    expect(signal.headline).toBe('Hold · Near 24h Low');
    expect(signal.rangePositionPct).toBe(25);
    expect(signal.estimatedKeep1kUsd).toBe(995);
    expect(signal.reason).toContain('25% of 24h range');
    expect(signal.reason).toContain('Est. receive $995 / $1k');
  });

  it('returns BALANCED_HOLD when rangePositionPct is strictly between 25 and 75', () => {
    const signal = computeExitTimingSignal({
      priceUsd: 1.5,
      candles24h: baseCandles,
      liquidityUsd: 25_000, // exact threshold is healthy (requires < 25_000)
      exit1kSlippagePct: 4.99,
    });

    expect(signal.verdict).toBe('BALANCED_HOLD');
    expect(signal.shortBadge).toBe('SET TARGET');
    expect(signal.headline).toBe('Mid-Range · Set Target');
    expect(signal.rangePositionPct).toBe(50);
    expect(signal.estimatedKeep1kUsd).toBe(950.1);
    expect(signal.reason).toContain('50% of 24h range');
    expect(signal.reason).toContain('Est. receive $950 / $1k');
  });

  it('prioritizes THIN_LIQUIDITY_EXIT over TAKE_PROFIT_ZONE when slippage >= 5% or liquidity < $25k', () => {
    const highSlippage = computeExitTimingSignal({
      priceUsd: 1.95, // 95% range -> would otherwise be TAKE_PROFIT_ZONE
      candles24h: baseCandles,
      liquidityUsd: 200_000,
      exit1kSlippagePct: 5.0,
    });

    expect(highSlippage.verdict).toBe('THIN_LIQUIDITY_EXIT');
    expect(highSlippage.shortBadge).toBe('SPLIT SELL');
    expect(highSlippage.headline).toBe('Thin Liquidity · Split Exit');
    expect(highSlippage.rangePositionPct).toBe(95);
    expect(highSlippage.estimatedKeep1kUsd).toBe(950);
    expect(highSlippage.reason).toContain('95% of 24h range');
    expect(highSlippage.reason).toContain('Est. receive $950 / $1k');

    // Negative quote spread clamps to 0% instead of showing as fake loss
    const favorableSpread = computeExitTimingSignal({
      priceUsd: 1.95,
      candles24h: baseCandles,
      liquidityUsd: 200_000,
      exit1kSlippagePct: -5.0,
    });
    expect(favorableSpread.verdict).toBe('TAKE_PROFIT_ZONE');
    expect(favorableSpread.estimatedKeep1kUsd).toBe(1000);

    const shallowPool = computeExitTimingSignal({
      priceUsd: 1.9,
      candles24h: baseCandles,
      liquidityUsd: 24_999.99,
      exit1kSlippagePct: 1.0,
    });

    expect(shallowPool.verdict).toBe('THIN_LIQUIDITY_EXIT');
    expect(shallowPool.shortBadge).toBe('SPLIT SELL');
    expect(shallowPool.estimatedKeep1kUsd).toBe(990);
  });

  it('handles empty candles, null price, and zero-range candles safely', () => {
    const emptyCandlesWithPrice = computeExitTimingSignal({
      priceUsd: 2.0,
      candles24h: [],
      liquidityUsd: 100_000,
      exit1kSlippagePct: null,
    });

    expect(emptyCandlesWithPrice.low24hUsd).toBe(2.0);
    expect(emptyCandlesWithPrice.high24hUsd).toBe(2.0);
    expect(emptyCandlesWithPrice.rangePositionPct).toBe(50);
    expect(emptyCandlesWithPrice.verdict).toBe('BALANCED_HOLD');
    expect(emptyCandlesWithPrice.estimatedKeep1kUsd).toBeNull();
    expect(emptyCandlesWithPrice.suggestedTakeProfitUsd).toBeCloseTo(2.16, 6);
    expect(emptyCandlesWithPrice.suggestedStopAlertUsd).toBeCloseTo(1.88, 6);

    const zeroRange = computeExitTimingSignal({
      priceUsd: 3.0,
      candles24h: [makeCandle(3.0, 3.0, 3.0)],
      liquidityUsd: 100_000,
      exit1kSlippagePct: 0,
    });

    expect(zeroRange.rangePositionPct).toBe(50);
    expect(zeroRange.verdict).toBe('BALANCED_HOLD');
    expect(zeroRange.estimatedKeep1kUsd).toBe(1000);

    const nullPriceAndEmptyCandles = computeExitTimingSignal({
      priceUsd: null,
      candles24h: [],
      liquidityUsd: null,
      exit1kSlippagePct: null,
    });

    expect(nullPriceAndEmptyCandles.low24hUsd).toBeNull();
    expect(nullPriceAndEmptyCandles.high24hUsd).toBeNull();
    expect(nullPriceAndEmptyCandles.rangePositionPct).toBe(50);
    expect(nullPriceAndEmptyCandles.suggestedTakeProfitUsd).toBeNull();
    expect(nullPriceAndEmptyCandles.suggestedStopAlertUsd).toBeNull();
    expect(nullPriceAndEmptyCandles.verdict).toBe('BALANCED_HOLD');
  });

  it('clamps rangePositionPct into [0, 100] when spot price sits outside candle range', () => {
    const aboveHigh = computeExitTimingSignal({
      priceUsd: 2.5,
      candles24h: baseCandles,
      liquidityUsd: 100_000,
      exit1kSlippagePct: 1,
    });
    expect(aboveHigh.rangePositionPct).toBe(100);
    expect(aboveHigh.verdict).toBe('TAKE_PROFIT_ZONE');
    // price * 1.08 = 2.7 > high24hUsd (2.0)
    expect(aboveHigh.suggestedTakeProfitUsd).toBeCloseTo(2.7, 6);

    const belowLow = computeExitTimingSignal({
      priceUsd: 0.5,
      candles24h: baseCandles,
      liquidityUsd: 100_000,
      exit1kSlippagePct: 1,
    });
    expect(belowLow.rangePositionPct).toBe(0);
    expect(belowLow.verdict).toBe('HOLD_NEAR_DIP');
    // high24hUsd (2.0) > price * 1.08 (0.54)
    expect(belowLow.suggestedTakeProfitUsd).toBe(2.0);
    expect(belowLow.suggestedStopAlertUsd).toBeCloseTo(0.47, 6);
  });

  it('clamps estimatedKeep1kUsd at 0 when slippage >= 100% and computes buyPressurePct from recentTrades', () => {
    const signal = computeExitTimingSignal({
      priceUsd: 1.5,
      candles24h: baseCandles,
      liquidityUsd: 100_000,
      exit1kSlippagePct: 120,
      recentTrades: [
        makeTrade('buy', 750, 1),
        makeTrade('sell', 250, 2),
      ],
    });

    expect(signal.verdict).toBe('THIN_LIQUIDITY_EXIT');
    expect(signal.estimatedKeep1kUsd).toBe(0);
    expect(signal.buyPressurePct).toBe(75);

    const noTradesSignal = computeExitTimingSignal({
      priceUsd: 1.5,
      candles24h: baseCandles,
      liquidityUsd: 100_000,
      exit1kSlippagePct: 1,
      recentTrades: [makeTrade('unknown', 100, 1)],
    });
    expect(noTradesSignal.buyPressurePct).toBeNull();
  });

  it('keeps reason copy profit-first and free of academic jargon across all four verdicts', () => {
    const verdicts = [
      computeExitTimingSignal({
        priceUsd: 1.9,
        candles24h: baseCandles,
        liquidityUsd: 10_000,
        exit1kSlippagePct: 8,
      }),
      computeExitTimingSignal({
        priceUsd: 1.9,
        candles24h: baseCandles,
        liquidityUsd: 250_000,
        exit1kSlippagePct: 0.5,
      }),
      computeExitTimingSignal({
        priceUsd: 1.1,
        candles24h: baseCandles,
        liquidityUsd: 250_000,
        exit1kSlippagePct: 0.5,
      }),
      computeExitTimingSignal({
        priceUsd: 1.5,
        candles24h: baseCandles,
        liquidityUsd: 250_000,
        exit1kSlippagePct: 0.5,
      }),
    ];

    for (const signal of verdicts) {
      expect(signal.headline).not.toMatch(
        /1-Tap|Neural Ensemble|Causal Proof|\b(drawdown|Brier|AUC|isotonic|logit)\b/i,
      );
      expect(signal.reason).not.toMatch(
        /1-Tap|Neural Ensemble|Causal Proof|\b(drawdown|Brier|AUC|isotonic|logit)\b/i,
      );
      expect(signal.reason.length).toBeGreaterThan(20);
    }
  });

  it('handles inverted candles, ultra-small flat candles, and NaN/zero liquidity safely', () => {
    const inverted = computeExitTimingSignal({
      priceUsd: 0.0000000023,
      candles24h: [
        makeCandle(0.0000000030, 0.0000000018, 0.0000000020, 0),
        makeCandle(0.0000000025, 0.0000000025, 0.0000000025, 1),
      ],
      liquidityUsd: Number.NaN,
      exit1kSlippagePct: Number.POSITIVE_INFINITY,
    });
    expect(inverted.low24hUsd).toBe(0.0000000018);
    expect(inverted.high24hUsd).toBe(0.0000000030);
    expect(inverted.low24hUsd!).toBeLessThanOrEqual(inverted.high24hUsd!);
    expect(inverted.rangePositionPct).toBe(42);
    expect(inverted.estimatedKeep1kUsd).toBeNull();
    expect(inverted.verdict).toBe('BALANCED_HOLD');

    const zeroLiq = computeExitTimingSignal({
      priceUsd: 0.0000000023,
      candles24h: [makeCandle(0.0000000023, 0.0000000023, 0.0000000023, 0)],
      liquidityUsd: 0,
      exit1kSlippagePct: 0.5,
    });
    expect(zeroLiq.verdict).toBe('THIN_LIQUIDITY_EXIT');
    expect(zeroLiq.rangePositionPct).toBe(50);
  });
});
