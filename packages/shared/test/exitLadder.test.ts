import { describe, expect, it } from 'vitest';
import {
  AlertMetricSchema,
  ExitLadderPlanSchema,
  SAMPLE_MINTS,
  TriggerOrderPreviewSchema,
  computeExitLadderPlan,
  interpolateExitSlippagePct,
  resolveLiquidityCliffRatio,
  type EnsembleExitForecast,
  type ExitReality,
} from '../src';

const BANNED_SLOP_RE =
  /\b(?:1-tap\s+(?:position|exit)\s+plan|neural\s+(?:ensemble|exit|tp\/sl|forecast)|causal\s+proof|(?:4\s+live\s+)?proof\s+tiles|quant\s+ensemble)\b/i;

function makeForecast(overrides: Partial<EnsembleExitForecast> = {}): EnsembleExitForecast {
  return {
    available: true,
    mint: SAMPLE_MINTS.JUP,
    evaluatedAt: '2026-12-10T12:00:00.000Z',
    currentPriceUsd: 1.0,
    dropProb4hPct: 28,
    dropProb12hPct: 34,
    dropProb24hPct: 38,
    upsideProb24hPct: 58,
    modelBreakdown: {
      cnnDrop24hPct: 35,
      lgbmDrop24hPct: 39,
      analogDrop24hPct: 40,
      agreementCount: 3,
      agreementLabel: '3/3 bullish',
      convictionTier: 'MEDIUM',
    },
    analogSummary: {
      sampleCount: 120,
      medianReturn24hPct: 4.5,
      p25Return24hPct: -3.2,
      p75Return24hPct: 14.1,
      dropRatePct: 38,
      medianReturn4hPct: 1.2,
    },
    action: 'HOLD',
    takeProfitZone: {
      tp1Usd: 1.12,
      tp2Usd: 1.21,
      tp1Pct: 12,
      tp2Pct: 21,
    },
    stopLossZone: {
      slUsd: 0.91,
      slPct: 9,
    },
    plainSummary: 'Hold with target $1.120 and stop $0.910.',
    safetyCapApplied: false,
    receiptSha256: 'a'.repeat(64),
    ...overrides,
  };
}

function makeExitReality(overrides: Partial<ExitReality> = {}): ExitReality {
  return {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd: 992,
    exitSlippagePct: 0.8,
    exitLossUsd: 8,
    priceImpactPct: 0.8,
    exit1kSlippagePct: 0.8,
    exit5kUsd: 4825,
    exit5kSlippagePct: 3.5,
    exit25kUsd: 21250,
    exit25kSlippagePct: 15.0,
    liquidityCliffRatio: 4.38,
    ...overrides,
  };
}

describe('interpolateExitSlippagePct & resolveLiquidityCliffRatio', () => {
  it('returns null when exitReality is missing or unavailable', () => {
    expect(interpolateExitSlippagePct(1000, null)).toBeNull();
    expect(interpolateExitSlippagePct(1000, undefined)).toBeNull();
    expect(
      interpolateExitSlippagePct(1000, {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
      }),
    ).toBeNull();
    expect(resolveLiquidityCliffRatio(null)).toBeNull();
  });

  it('matches exact $1k/$5k/$25k tiers and interpolates monotonically between them', () => {
    const exitReality = makeExitReality();
    expect(interpolateExitSlippagePct(0, exitReality)).toBe(0);
    expect(interpolateExitSlippagePct(500, exitReality)).toBeCloseTo(0.4, 2);
    expect(interpolateExitSlippagePct(1000, exitReality)).toBe(0.8);
    expect(interpolateExitSlippagePct(3000, exitReality)).toBe(2.15);
    expect(interpolateExitSlippagePct(5000, exitReality)).toBe(3.5);
    expect(interpolateExitSlippagePct(15000, exitReality)).toBe(9.25);
    expect(interpolateExitSlippagePct(25000, exitReality)).toBe(15);

    const above25k = interpolateExitSlippagePct(50000, exitReality);
    expect(above25k).not.toBeNull();
    expect(above25k!).toBeGreaterThan(15);
    expect(resolveLiquidityCliffRatio(exitReality)).toBe(4.38);
  });

  it('falls back to AMM scaling when $5k and $25k tiers are absent', () => {
    const only1k = makeExitReality({
      exit5kUsd: null,
      exit5kSlippagePct: null,
      exit25kUsd: null,
      exit25kSlippagePct: null,
      liquidityCliffRatio: null,
      exit1kSlippagePct: 2.0,
      exitSlippagePct: 2.0,
    });
    const at5k = interpolateExitSlippagePct(5000, only1k);
    const at25k = interpolateExitSlippagePct(25000, only1k);
    expect(at5k).not.toBeNull();
    expect(at25k).not.toBeNull();
    expect(at5k!).toBeGreaterThan(2.0);
    expect(at25k!).toBeGreaterThan(at5k!);
  });
});

describe('computeExitLadderPlan', () => {
  it('handles underwater (-20%) and even (0%) entries without initials recovery', () => {
    const forecast = makeForecast({ action: 'SCALE_OUT', dropProb24hPct: 56, upsideProb24hPct: 35 });

    const underwater = computeExitLadderPlan({
      currentPriceUsd: 0.8,
      entryPriceUsd: 1.0,
      positionUsd: 1000,
      forecast,
      exitReality: makeExitReality(),
    });
    expect(ExitLadderPlanSchema.parse(underwater)).toBeTruthy();
    expect(underwater.unrealizedPnlPct).toBe(-20);
    expect(underwater.initialsRecoverySellPct).toBeNull();
    expect(underwater.initialsRecoverySellUsd).toBeNull();
    expect(underwater.remainingRunnerUsd).toBeNull();
    expect(underwater.roundTripWarning).toBeNull();
    expect(underwater.totalPlannedSellPct).toBeLessThanOrEqual(100);

    const stopLossUnderwater = computeExitLadderPlan({
      currentPriceUsd: 0.8,
      entryPriceUsd: 1.0,
      positionUsd: 1000,
      forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 60 }),
      exitReality: makeExitReality(),
    });
    expect(stopLossUnderwater.recommendation).toBe('STOP_LOSS_RISK');
    expect(stopLossUnderwater.tranches[0].sellPct).toBe(75);
    expect(stopLossUnderwater.totalPlannedSellPct).toBe(100);

    const even = computeExitLadderPlan({
      currentPriceUsd: 1.0,
      entryPriceUsd: 1.0,
      positionUsd: 1000,
      forecast: makeForecast(),
      exitReality: makeExitReality(),
    });
    expect(even.unrealizedPnlPct).toBe(0);
    expect(even.initialsRecoverySellPct).toBeNull();
    expect(even.tranches[0].sellPct).toBe(0);
    expect(even.moonbagPct).toBe(20);
  });

  it('computes house-money recovery, profit floor, and round-trip warning for +50%, 2x, 5x, and 200x positions', () => {
    const bearishProfitForecast = makeForecast({
      action: 'TAKE_PROFIT',
      dropProb24hPct: 58,
      upsideProb24hPct: 32,
    });

    // +50%: entry 1.0, current 1.5 -> (1 / 1.5) * 100 = 66.67%
    const plus50 = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.0,
      positionUsd: 3000,
      forecast: bearishProfitForecast,
      exitReality: makeExitReality(),
    });
    expect(ExitLadderPlanSchema.parse(plus50)).toBeTruthy();
    expect(plus50.unrealizedPnlPct).toBe(50);
    expect(plus50.initialsRecoverySellPct).toBe(66.67);
    expect(plus50.initialsRecoverySellUsd).toBe(2000.1);
    expect(plus50.remainingRunnerUsd).toBe(999.9);
    expect(plus50.roundTripWarning).toContain('recover initial capital');
    expect(plus50.stopFloorUsd).toBeGreaterThanOrEqual(1.15);

    // 2x: entry 1.0, current 2.0 -> 50% exact initials recovery
    const twoX = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: bearishProfitForecast,
      exitReality: makeExitReality(),
    });
    expect(twoX.unrealizedPnlPct).toBe(100);
    expect(twoX.initialsRecoverySellPct).toBe(50);
    expect(twoX.initialsRecoverySellUsd).toBe(1000);
    expect(twoX.remainingRunnerUsd).toBe(1000);
    expect(twoX.tranches[0].sellPct).toBe(50);
    expect(twoX.totalPlannedSellPct).toBe(85);
    expect(twoX.moonbagPct).toBe(15);
    expect(twoX.moonbagUsd).toBe(300);

    // 5x: entry 1.0, current 5.0 -> 20% exact initials recovery
    const fiveX = computeExitLadderPlan({
      currentPriceUsd: 5.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 30, upsideProb24hPct: 62 }),
      exitReality: makeExitReality(),
    });
    expect(fiveX.unrealizedPnlPct).toBe(400);
    expect(fiveX.initialsRecoverySellPct).toBe(20);
    expect(fiveX.initialsRecoverySellUsd).toBe(1000);
    expect(fiveX.remainingRunnerUsd).toBe(4000);
    expect(fiveX.roundTripWarning).toBeNull();
    expect(fiveX.totalPlannedSellPct).toBe(75);
    expect(fiveX.moonbagPct).toBe(25);

    // 200x: clamped to minimum 1%
    const megaPump = computeExitLadderPlan({
      currentPriceUsd: 200,
      entryPriceUsd: 1,
      positionUsd: 10000,
      forecast: bearishProfitForecast,
      exitReality: makeExitReality(),
    });
    expect(megaPump.initialsRecoverySellPct).toBe(1);
    expect(megaPump.totalPlannedSellPct).toBeLessThanOrEqual(100);
  });

  it('enforces RugCheck safety cap overrides (75-100% exit, no trailing floor lift)', () => {
    const capTakeProfit = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 4000,
      forecast: makeForecast({
        action: 'TAKE_PROFIT',
        dropProb24hPct: 72,
        safetyCapApplied: true,
        safetyCapReason: 'unlocked LP (<10% locked)',
      }),
      exitReality: makeExitReality(),
    });
    expect(capTakeProfit.totalPlannedSellPct).toBe(90);
    expect(capTakeProfit.tranches[0].sellPct).toBe(75);
    expect(capTakeProfit.roundTripWarning).toContain('safety warning active');

    const capCritical = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 4000,
      forecast: makeForecast({
        action: 'STOP_LOSS_RISK',
        dropProb24hPct: 85,
        safetyCapApplied: true,
        safetyCapReason: 'critical contract risk',
      }),
      exitReality: makeExitReality(),
    });
    expect(capCritical.tranches[0].sellPct).toBe(100);
    expect(capCritical.totalPlannedSellPct).toBe(100);
    expect(capCritical.moonbagPct).toBe(0);
  });

  it('recommends clip-splitting with dollar savings on thin liquidity / high slippage >= $1,500', () => {
    const thinExitReality = makeExitReality({
      exit1kSlippagePct: 0.7,
      exit5kSlippagePct: 4.8,
      exit25kSlippagePct: 22.0,
      liquidityCliffRatio: 6.86,
    });

    const plan5k = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast({ action: 'TAKE_PROFIT', dropProb24hPct: 58 }),
      exitReality: thinExitReality,
    });
    expect(plan5k.clipSplit).not.toBeNull();
    expect(plan5k.clipSplit!.recommendedClips).toBe(5);
    expect(plan5k.clipSplit!.clipSizeUsd).toBe(1000);
    expect(plan5k.clipSplit!.singleShotSlippagePct).toBe(4.8);
    expect(plan5k.clipSplit!.perClipSlippagePct).toBe(0.7);
    expect(plan5k.clipSplit!.estimatedSlippageSavedUsd).toBe(205);
    expect(plan5k.clipSplit!.clipAdvice).toContain('5 clips');

    // Small bag < $1,500 should not recommend clip-splitting
    const smallBag = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 1200,
      forecast: makeForecast(),
      exitReality: thinExitReality,
    });
    expect(smallBag.clipSplit).toBeNull();

    // Deep liquidity bag with < 2% slippage and < 2.0 cliff ratio should not trigger clip-splitting
    const deepLiquidity = makeExitReality({
      exit1kSlippagePct: 0.1,
      exit5kSlippagePct: 0.15,
      exit25kSlippagePct: 0.5,
      liquidityCliffRatio: 1.5,
    });
    const deepPlan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast(),
      exitReality: deepLiquidity,
    });
    expect(deepPlan.clipSplit).toBeNull();
  });

  it('handles missing exitReality and unavailable forecast cleanly', () => {
    const noExitReality = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.0,
      positionUsd: 3000,
      forecast: makeForecast(),
      exitReality: null,
    });
    expect(ExitLadderPlanSchema.parse(noExitReality)).toBeTruthy();
    expect(noExitReality.clipSplit).toBeNull();
    expect(noExitReality.totalGrossUsd).toBeGreaterThan(0);
    expect(noExitReality.totalEstimatedSlippagePct).toBeNull();
    expect(noExitReality.totalNetReceiveUsd).toBeNull();
    expect(noExitReality.tranches[1].estimatedSlippagePct).toBeNull();

    const noForecast = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast({
        available: false,
        action: 'WAIT_NO_EDGE',
        takeProfitZone: null,
        stopLossZone: null,
        unavailableReason: 'INSUFFICIENT_CANDLES',
      }),
      exitReality: makeExitReality(),
    });
    expect(ExitLadderPlanSchema.parse(noForecast)).toBeTruthy();
    expect(noForecast.available).toBe(false);
    expect(noForecast.initialsRecoverySellPct).toBe(50);
    expect(noForecast.totalPlannedSellPct).toBe(0);
    expect(noForecast.moonbagPct).toBe(100);
    expect(noForecast.stopFloorUsd).toBeNull();
  });

  it('validates extended AlertMetricSchema, TriggerOrderPreviewSchema, and anti-slop copy', () => {
    expect(AlertMetricSchema.parse('drop_prob_24h')).toBe('drop_prob_24h');
    expect(AlertMetricSchema.parse('drop_prob_4h')).toBe('drop_prob_4h');
    expect(AlertMetricSchema.parse('price_usd')).toBe('price_usd');

    const preview = TriggerOrderPreviewSchema.parse({
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      outputMint: SAMPLE_MINTS.USDC,
      outputSymbol: 'USDC',
      side: 'TAKE_PROFIT',
      sellPct: 50,
      triggerPriceUsd: 2.24,
      currentPriceUsd: 2.0,
      priceDeltaPct: 12,
      estimatedGrossUsd: 1120,
      estimatedNetUsd: 1111.04,
      makingAmountAtomic: '500000000',
      takingAmountAtomic: '1120000000',
      provider: 'jupiter_trigger',
      note: 'Recover initial capital at Target 1.',
    });
    expect(preview.side).toBe('TAKE_PROFIT');

    const plan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast({ action: 'TAKE_PROFIT', dropProb24hPct: 58 }),
      exitReality: makeExitReality(),
    });
    const allCopy = [
      plan.plainSummary,
      plan.roundTripWarning ?? '',
      plan.clipSplit?.clipAdvice ?? '',
      ...plan.tranches.map((t) => `${t.label} ${t.rationale}`),
    ].join(' ');
    expect(BANNED_SLOP_RE.test(allCopy)).toBe(false);
  });
});
