import { describe, expect, it } from 'vitest';
import {
  AlertMetricSchema,
  ExitLadderPlanSchema,
  PortfolioTriageResponseSchema,
  PredictionLedgerEntrySchema,
  RecordPredictionRequestSchema,
  SAMPLE_MINTS,
  TriggerOrderPreviewSchema,
  buildPredictionReceiptHash,
  computeExitLadderPlan,
  interpolateExitSlippagePct,
  resolveLiquidityCliffRatio,
  sha256Hex,
  type EnsembleExitForecast,
  type ExitReality,
} from '../src';

const BANNED_SLOP_RE =
  /\b(?:1-tap\s+(?:position|exit)\s+plan|neural\s+(?:ensemble|exit|tp\/sl|forecast)|causal\s+proof|(?:4\s+live\s+)?proof\s+tiles|quant\s+ensemble|house-money|pull\s+initials|free-roll|runner|moonbag)\b|save\s+~\$/i;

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
    expect(interpolateExitSlippagePct(100, exitReality)).toBe(0.3);
    expect(interpolateExitSlippagePct(500, exitReality)).toBeCloseTo(0.53, 2);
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

    // Sub-$1k AMM LP fee floor caps at min(s1k, 0.25%) and preserves 0% when s1k=0
    const shallowFee = makeExitReality({ exit1kSlippagePct: 0.15, exitSlippagePct: 0.15, priceImpactPct: 0.15 });
    expect(interpolateExitSlippagePct(100, shallowFee)).toBe(0.15);
    expect(interpolateExitSlippagePct(500, shallowFee)).toBe(0.15);
    const zeroFee = makeExitReality({ exit1kSlippagePct: 0, exitSlippagePct: 0, priceImpactPct: 0 });
    expect(interpolateExitSlippagePct(100, zeroFee)).toBe(0);
    expect(interpolateExitSlippagePct(500, zeroFee)).toBe(0);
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

    // +50%: entry 1.0, current 1.5, ~$2k sell -> interpolated slip ~1.48% -> net recovery ~67.67%
    const plus50 = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.0,
      positionUsd: 3000,
      forecast: bearishProfitForecast,
      exitReality: makeExitReality(),
    });
    expect(ExitLadderPlanSchema.parse(plus50)).toBeTruthy();
    expect(plus50.unrealizedPnlPct).toBe(50);
    expect(plus50.initialsRecoverySellPct).toBe(67.67);
    expect(plus50.initialsRecoverySellUsd).toBe(2030.1);
    expect(plus50.remainingRunnerUsd).toBe(969.9);
    expect(plus50.roundTripWarning).toContain('get your starting cash back');
    expect(plus50.stopFloorUsd).toBeGreaterThanOrEqual(1.15);

    // 2x: entry 1.0, current 2.0, ~$1k sell -> 0.8% slip -> (1 / (2 * 0.992)) * 100 = 50.4%
    const twoX = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: bearishProfitForecast,
      exitReality: makeExitReality(),
    });
    expect(twoX.unrealizedPnlPct).toBe(100);
    expect(twoX.initialsRecoverySellPct).toBe(50.4);
    expect(twoX.initialsRecoverySellUsd).toBe(1008);
    expect(twoX.remainingRunnerUsd).toBe(992);
    expect(twoX.tranches[0].sellPct).toBe(50);
    expect(twoX.totalPlannedSellPct).toBe(85);
    expect(twoX.moonbagPct).toBe(15);
    expect(twoX.moonbagUsd).toBe(300);

    // 5x: entry 1.0, current 5.0, ~$1k sell -> 0.8% slip -> 20.16%
    const fiveX = computeExitLadderPlan({
      currentPriceUsd: 5.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 30, upsideProb24hPct: 62 }),
      exitReality: makeExitReality(),
    });
    expect(fiveX.unrealizedPnlPct).toBe(400);
    expect(fiveX.initialsRecoverySellPct).toBe(20.16);
    expect(fiveX.initialsRecoverySellUsd).toBe(1008);
    expect(fiveX.remainingRunnerUsd).toBe(3992);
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

  it('reports honest large-order liquidity impact without fake AMM savings on >= $1,500', () => {
    const thinExitReality = makeExitReality({
      exit1kSlippagePct: 0.7,
      priceImpactPct: 0.7,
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
    expect(plan5k.clipSplit!.estimatedSlippageSavedUsd).toBe(0);
    expect(plan5k.clipSplit!.clipAdvice).toBe('Large sale moves price ~4.8% — expect ~$4,760 cash.');
    expect(plan5k.clipSplit!.clipAdvice).not.toMatch(/save/i);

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
      priceImpactPct: 0.1,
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
    expect(noForecast.initialsRecoverySellPct).toBe(50.4);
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

  it('handles ultra-small memecoin prices ($0.0000000023 - $0.00000187) and large prices ($100k+) without precision collapse', () => {
    const prices = [0.0000000023, 0.00000187, 100_000, 250_000];
    for (const spot of prices) {
      const plan = computeExitLadderPlan({
        currentPriceUsd: spot,
        entryPriceUsd: spot * 0.5,
        positionUsd: 2500,
        forecast: makeForecast({ action: 'TAKE_PROFIT', dropProb24hPct: 58 }),
        exitReality: makeExitReality(),
      });
      expect(ExitLadderPlanSchema.parse(plan)).toBeTruthy();
      expect(plan.currentPriceUsd).toBe(spot);
      expect(plan.entryPriceUsd).toBe(spot * 0.5);
      expect(plan.unrealizedPnlPct).toBe(100);
      expect(plan.initialsRecoverySellPct).toBe(50.49);
      expect(plan.stopFloorUsd!).toBeGreaterThan(0);
      expect(plan.stopFloorUsd!).toBeLessThan(spot);
      expect(plan.tranches[1].targetPriceUsd).toBeGreaterThan(spot);
      expect(plan.tranches[2].targetPriceUsd).toBeGreaterThanOrEqual(plan.tranches[1].targetPriceUsd);
      expect(plan.plainSummary).not.toContain('NaN');
      expect(plan.plainSummary).not.toContain('Infinity');
    }
  });

  it('handles entry price edge cases (<=0, NaN, even, -90% deep underwater, 1.01x, 1.16x, 100x, 1e12x)', () => {
    const forecast = makeForecast({ action: 'HOLD', dropProb24hPct: 30, upsideProb24hPct: 62 });

    // Invalid entryPriceUsd falls back cleanly to currentPriceUsd (even)
    for (const badEntry of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const plan = computeExitLadderPlan({
        currentPriceUsd: 1.5,
        entryPriceUsd: badEntry,
        positionUsd: 1000,
        forecast,
      });
      expect(ExitLadderPlanSchema.parse(plan)).toBeTruthy();
      expect(plan.entryPriceUsd).toBe(1.5);
      expect(plan.unrealizedPnlPct).toBe(0);
      expect(plan.initialsRecoverySellPct).toBeNull();
    }

    // Deep underwater -90% with bearish drop odds triggers STOP_LOSS_RISK
    const deepLoss = computeExitLadderPlan({
      currentPriceUsd: 0.1,
      entryPriceUsd: 1.0,
      positionUsd: 500,
      forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 60 }),
    });
    expect(ExitLadderPlanSchema.parse(deepLoss)).toBeTruthy();
    expect(deepLoss.unrealizedPnlPct).toBe(-90);
    expect(deepLoss.recommendation).toBe('STOP_LOSS_RISK');
    expect(deepLoss.initialsRecoverySellPct).toBeNull();

    // 1.01x (<= 1.15x threshold -> no initials recovery)
    const slightGain = computeExitLadderPlan({
      currentPriceUsd: 1.01,
      entryPriceUsd: 1.0,
      positionUsd: 1000,
      forecast,
    });
    expect(ExitLadderPlanSchema.parse(slightGain)).toBeTruthy();
    expect(slightGain.initialsRecoverySellPct).toBeNull();

    // 1.16x (> 1.15x threshold -> 86.21% recovery, still clamped <= 95%)
    const justOverThreshold = computeExitLadderPlan({
      currentPriceUsd: 1.16,
      entryPriceUsd: 1.0,
      positionUsd: 1000,
      forecast,
    });
    expect(ExitLadderPlanSchema.parse(justOverThreshold)).toBeTruthy();
    expect(justOverThreshold.initialsRecoverySellPct).toBe(86.21);
    expect(justOverThreshold.initialsRecoverySellPct!).toBeLessThanOrEqual(95);

    // 100x -> exactly 1%
    const hundredX = computeExitLadderPlan({
      currentPriceUsd: 100,
      entryPriceUsd: 1,
      positionUsd: 10000,
      forecast,
    });
    expect(ExitLadderPlanSchema.parse(hundredX)).toBeTruthy();
    expect(hundredX.initialsRecoverySellPct).toBe(1);

    // Extreme ratio 1e12x -> clamped unrealizedPnlPct, finite outputs
    const extremeRatio = computeExitLadderPlan({
      currentPriceUsd: 1e6,
      entryPriceUsd: 1e-6,
      positionUsd: 10000,
      forecast,
    });
    expect(ExitLadderPlanSchema.parse(extremeRatio)).toBeTruthy();
    expect(Number.isFinite(extremeRatio.unrealizedPnlPct)).toBe(true);
    expect(extremeRatio.initialsRecoverySellPct).toBe(1);
  });

  it('handles non-monotonic Jupiter slippage quotes, missing $5k tier, high-slippage AMM scaling, and empty exitReality quotes', () => {
    // Non-monotonic routing noise: $1k 0.8% > $5k 0.5% with stale cliff ratio 2.5
    const nonMonotonic = makeExitReality({
      exit1kSlippagePct: 0.8,
      exitSlippagePct: 0.8,
      exit5kSlippagePct: 0.5,
      exit25kSlippagePct: 0.8,
      liquidityCliffRatio: 2.5,
    });
    expect(interpolateExitSlippagePct(1000, nonMonotonic)).toBe(0.8);
    expect(interpolateExitSlippagePct(3000, nonMonotonic)).toBe(0.8);
    expect(interpolateExitSlippagePct(5000, nonMonotonic)).toBe(0.8);

    const noBogusClip = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: makeForecast(),
      exitReality: nonMonotonic,
    });
    expect(noBogusClip.clipSplit).toBeNull();

    // Missing $5k tier while $1k (1%) and $25k (13%) exist -> linear interpolation between $1k and $25k
    const missing5k = makeExitReality({
      exit1kSlippagePct: 1.0,
      exitSlippagePct: 1.0,
      exit5kUsd: null,
      exit5kSlippagePct: null,
      exit25kSlippagePct: 13.0,
      liquidityCliffRatio: null,
    });
    expect(interpolateExitSlippagePct(5000, missing5k)).toBe(3.0);
    expect(interpolateExitSlippagePct(13000, missing5k)).toBe(7.0);

    // High-slippage AMM scaling (s1k = 95%, no $5k/$25k) must remain monotonically >= 95%
    const extremeThin = makeExitReality({
      exit1kSlippagePct: 95,
      exitSlippagePct: 95,
      exit5kUsd: null,
      exit5kSlippagePct: null,
      exit25kUsd: null,
      exit25kSlippagePct: null,
      liquidityCliffRatio: null,
    });
    const s1000 = interpolateExitSlippagePct(1000, extremeThin)!;
    const s1500 = interpolateExitSlippagePct(1500, extremeThin)!;
    const s5000 = interpolateExitSlippagePct(5000, extremeThin)!;
    expect(s1000).toBe(95);
    expect(s1500).toBeGreaterThanOrEqual(s1000);
    expect(s5000).toBeGreaterThanOrEqual(s1500);

    // exitReality.available=true with all null quote fields must NOT report $0 net or 99% slippage
    const emptyAvailableReality: ExitReality = {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
      exit1kSlippagePct: null,
      exit5kUsd: null,
      exit5kSlippagePct: null,
      exit25kUsd: null,
      exit25kSlippagePct: null,
      liquidityCliffRatio: null,
    };
    const emptyQuotesPlan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 3000,
      forecast: makeForecast({ action: 'TAKE_PROFIT', dropProb24hPct: 58 }),
      exitReality: emptyAvailableReality,
    });
    expect(ExitLadderPlanSchema.parse(emptyQuotesPlan)).toBeTruthy();
    expect(emptyQuotesPlan.totalGrossUsd).toBeGreaterThan(0);
    expect(emptyQuotesPlan.totalNetReceiveUsd).toBeNull();
    expect(emptyQuotesPlan.totalEstimatedSlippagePct).toBeNull();
    expect(emptyQuotesPlan.clipSplit).toBeNull();

    // Tiny positionUsd (< $0.005 rounds to 0) becomes null cleanly instead of violating schema positive()
    const tinyPos = computeExitLadderPlan({
      currentPriceUsd: 1.0,
      entryPriceUsd: 1.0,
      positionUsd: 0.001,
      forecast: makeForecast(),
    });
    expect(ExitLadderPlanSchema.parse(tinyPos)).toBeTruthy();
    expect(tinyPos.positionUsd).toBeNull();
  });

  it('enforces tranche sum <= 100%, moonbagPct === 100 - sum, net <= gross, and sanitizes corrupt forecasts', () => {
    const actions = ['HOLD', 'WAIT_NO_EDGE', 'SCALE_OUT', 'TAKE_PROFIT', 'STOP_LOSS_RISK'] as const;
    const entries = [0.5, 1.0, 1.25, 2.0, 10.0];

    for (const action of actions) {
      for (const entry of entries) {
        for (const safetyCapApplied of [false, true]) {
          const plan = computeExitLadderPlan({
            currentPriceUsd: 2.0,
            entryPriceUsd: entry,
            positionUsd: 3500,
            forecast: makeForecast({
              action,
              safetyCapApplied,
              dropProb24hPct: action === 'HOLD' ? 25 : 65,
              upsideProb24hPct: action === 'HOLD' ? 65 : 25,
            }),
            exitReality: makeExitReality(),
          });
          expect(ExitLadderPlanSchema.parse(plan)).toBeTruthy();
          const trancheSum = Number(
            plan.tranches.reduce((acc, t) => acc + t.sellPct, 0).toFixed(2),
          );
          expect(trancheSum).toBeLessThanOrEqual(100);
          expect(plan.totalPlannedSellPct).toBe(trancheSum);
          expect(plan.moonbagPct).toBe(Number((100 - plan.totalPlannedSellPct).toFixed(2)));
          for (const t of plan.tranches) {
            if (t.grossUsd !== null && t.netReceiveUsd !== null) {
              expect(t.netReceiveUsd).toBeLessThanOrEqual(t.grossUsd);
            }
          }
          if (plan.totalGrossUsd !== null && plan.totalNetReceiveUsd !== null) {
            expect(plan.totalNetReceiveUsd).toBeLessThanOrEqual(plan.totalGrossUsd);
          }
        }
      }
    }

    // Corrupt forecast with NaN dropProb24hPct, inverted tp2Pct < tp1Pct, and slPct > 100
    const corrupt = computeExitLadderPlan({
      currentPriceUsd: 1.0,
      entryPriceUsd: 0.8,
      positionUsd: 1000,
      forecast: makeForecast({
        dropProb24hPct: Number.NaN,
        takeProfitZone: { tp1Usd: 1.2, tp2Usd: 1.1, tp1Pct: 20, tp2Pct: 5 },
        stopLossZone: { slUsd: 0, slPct: 150 },
      }),
    });
    expect(ExitLadderPlanSchema.parse(corrupt)).toBeTruthy();
    expect(corrupt.stopFloorUsd!).toBeGreaterThan(0);
    expect(corrupt.stopFloorUsd!).toBeLessThan(1.0);
    expect(corrupt.tranches[2].targetPriceUsd).toBeGreaterThanOrEqual(corrupt.tranches[1].targetPriceUsd);
  });

  it('clamps negative slippage to 0%, increases recovery % net of slippage, removes slang across all combinations, and verifies buildPredictionReceiptHash & memoCluster schemas', () => {
    const negSlipReality = makeExitReality({
      exit1kSlippagePct: -2.4,
      exitSlippagePct: -2.4,
      priceImpactPct: -2.4,
      exit1kUsd: 1024,
      exit5kSlippagePct: -1.1,
      exit5kUsd: 5055,
      exit25kSlippagePct: -0.5,
      exit25kUsd: 25125,
      liquidityCliffRatio: null,
    });
    expect(interpolateExitSlippagePct(1000, negSlipReality)).toBeNull();
    expect(interpolateExitSlippagePct(5000, negSlipReality)).toBeNull();
    expect(interpolateExitSlippagePct(25000, negSlipReality)).toBeNull();

    const negPlan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast({ action: 'TAKE_PROFIT' }),
      exitReality: negSlipReality,
    });
    expect(negPlan.initialsRecoverySellPct).toBe(50);
    expect(negPlan.totalEstimatedSlippagePct).toBeNull();
    expect(negPlan.totalNetReceiveUsd).toBeNull();

    const zeroImpactNegGap = makeExitReality({
      ...negSlipReality,
      priceImpactPct: 0,
    });
    expect(interpolateExitSlippagePct(1000, zeroImpactNegGap)).toBe(0);
    expect(interpolateExitSlippagePct(5000, zeroImpactNegGap)).toBe(0);
    expect(interpolateExitSlippagePct(25000, zeroImpactNegGap)).toBe(0);
    const zeroImpactPlan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast({ action: 'TAKE_PROFIT' }),
      exitReality: zeroImpactNegGap,
    });
    expect(zeroImpactPlan.totalEstimatedSlippagePct).toBe(0);

    // Net-of-slippage recovery scales strictly with slippage and handles >= 100% safely
    const slip0 = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast(),
      exitReality: makeExitReality({ exit1kSlippagePct: 0, exitSlippagePct: 0, priceImpactPct: 0, exit5kSlippagePct: 0, exit25kSlippagePct: 0 }),
    });
    const slip10 = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast(),
      exitReality: makeExitReality({ exit1kSlippagePct: 10, exitSlippagePct: 10, exit5kSlippagePct: 15, exit25kSlippagePct: 30 }),
    });
    const slip20 = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast(),
      exitReality: makeExitReality({ exit1kSlippagePct: 20, exitSlippagePct: 20, exit5kSlippagePct: 30, exit25kSlippagePct: 50 }),
    });
    const slip100 = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast(),
      exitReality: makeExitReality({ exit1kSlippagePct: 100, exitSlippagePct: 100, exit5kSlippagePct: 100, exit25kSlippagePct: 100 }),
    });
    expect(slip0.initialsRecoverySellPct).toBe(50);
    expect(slip10.initialsRecoverySellPct).toBe(55.56);
    expect(slip20.initialsRecoverySellPct).toBe(62.5);
    expect(slip100.initialsRecoverySellPct).toBeNull();
    expect(ExitLadderPlanSchema.parse(slip100)).toBeTruthy();

    // Flat >= 2% slippage still emits honest liquidity notice with zero fake savings
    const flatHighSlip = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 3000,
      forecast: makeForecast(),
      exitReality: makeExitReality({ exit1kSlippagePct: 3.0, exitSlippagePct: 3.0, exit5kSlippagePct: 3.0, exit25kSlippagePct: 3.0, liquidityCliffRatio: 1.0 }),
    });
    expect(flatHighSlip.clipSplit).not.toBeNull();
    expect(flatHighSlip.clipSplit!.estimatedSlippageSavedUsd).toBe(0);
    expect(flatHighSlip.clipSplit!.clipAdvice).toBe('Large sale moves price ~3.0% — expect ~$2,910 cash.');

    // Zero trader slang across all action/entry combinations
    for (const action of ['HOLD', 'WAIT_NO_EDGE', 'SCALE_OUT', 'TAKE_PROFIT', 'STOP_LOSS_RISK'] as const) {
      for (const entry of [0.5, 1.0, 1.5, 2.5]) {
        const plan = computeExitLadderPlan({
          currentPriceUsd: 2.0,
          entryPriceUsd: entry,
          positionUsd: 3000,
          forecast: makeForecast({ action, dropProb24hPct: 60 }),
          exitReality: makeExitReality(),
        });
        const allText = [
          plan.plainSummary,
          plan.roundTripWarning ?? '',
          plan.clipSplit?.clipAdvice ?? '',
          ...plan.tranches.map((t) => `${t.label} ${t.rationale}`),
        ].join(' ');
        expect(BANNED_SLOP_RE.test(allText)).toBe(false);
      }
    }

    // Shared buildPredictionReceiptHash determinism and canonical rounding parity
    const hashInput = {
      mint: SAMPLE_MINTS.JUP,
      lockedAt: '2026-12-10T12:00:00.000Z',
      entryPriceUsd: 0.8420123456,
      action: 'TAKE_PROFIT' as const,
      dropProb4hPct: 41.234,
      dropProb24hPct: 68.456,
      upsideProb24hPct: 21.111,
    };
    const expectedCanonical = JSON.stringify({
      mint: hashInput.mint,
      lockedAt: hashInput.lockedAt,
      entryPriceUsd: 0.84201235,
      action: 'TAKE_PROFIT',
      dropProb4hPct: 41.23,
      dropProb24hPct: 68.46,
      upsideProb24hPct: 21.11,
    });
    expect(buildPredictionReceiptHash(hashInput)).toBe(sha256Hex(expectedCanonical));
    expect(buildPredictionReceiptHash(hashInput)).toBe(buildPredictionReceiptHash({ ...hashInput }));

    // Backward-compatible memoCluster, entryId, safetyCapApplied, and unquoted triage schema support
    const recParsed = RecordPredictionRequestSchema.parse({
      entryId: 'pred-existing-1',
      mint: SAMPLE_MINTS.JUP,
      entryPriceUsd: 1.0,
      action: 'HOLD',
      dropProb4hPct: 20,
      dropProb24hPct: 30,
      upsideProb24hPct: 60,
      agreementCount: 3,
      convictionTier: 'MEDIUM',
      memoCluster: 'devnet',
    });
    expect(recParsed.memoCluster).toBe('devnet');
    expect(recParsed.entryId).toBe('pred-existing-1');

    const ledgerParsed = PredictionLedgerEntrySchema.parse({
      id: 'pred-1',
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      lockedAt: '2026-12-10T12:00:00.000Z',
      entryPriceUsd: 1.0,
      action: 'HOLD',
      dropProb4hPct: 20,
      dropProb24hPct: 30,
      upsideProb24hPct: 60,
      agreementCount: 3,
      convictionTier: 'MEDIUM',
      safetyCapApplied: true,
      tp1Usd: 1.1,
      slUsd: 0.9,
      receiptSha256: 'a'.repeat(64),
      memoCluster: 'mainnet-beta',
      status: 'LOCKED',
      grade4h: null,
      grade24h: null,
    });
    expect(ledgerParsed.memoCluster).toBe('mainnet-beta');
    expect(ledgerParsed.safetyCapApplied).toBe(true);

    const triageParsed = PortfolioTriageResponseSchema.parse({
      items: [],
      totalValueUsd: 500,
      atRiskValueUsd: 0,
      estimatedTotalNetExitUsd: 0,
      unquotedCount: 1,
      unquotedValueUsd: 500,
      urgentCount: 0,
      headline: 'No live exit route',
      evaluatedAt: '2026-12-10T12:00:00.000Z',
    });
    expect(triageParsed.unquotedCount).toBe(1);
    expect(triageParsed.unquotedValueUsd).toBe(500);
  });

  it('derives the $1k anchor via displayedExitCostPct so positive priceImpactPct is never masked as 0%', () => {
    const zeroGapPositiveImpact = makeExitReality({
      exit1kSlippagePct: 0,
      exitSlippagePct: 0,
      priceImpactPct: 1.8,
      exit5kSlippagePct: null,
      exit5kUsd: null,
      exit25kSlippagePct: null,
      exit25kUsd: null,
      liquidityCliffRatio: null,
    });
    expect(interpolateExitSlippagePct(1000, zeroGapPositiveImpact)).toBe(1.8);

    const negGapPositiveImpact = makeExitReality({
      ...zeroGapPositiveImpact,
      exit1kSlippagePct: -0.5,
      exitSlippagePct: -0.5,
    });
    expect(interpolateExitSlippagePct(1000, negGapPositiveImpact)).toBe(1.8);

    const plan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 2000,
      forecast: makeForecast({ action: 'TAKE_PROFIT', dropProb24hPct: 60 }),
      exitReality: negGapPositiveImpact,
    });
    expect(plan.totalEstimatedSlippagePct).not.toBeNull();
    expect(plan.totalEstimatedSlippagePct!).toBeGreaterThan(0);
    expect(plan.totalNetReceiveUsd).not.toBeNull();
    expect(plan.totalNetReceiveUsd!).toBeLessThan(plan.totalGrossUsd!);
    expect(plan.roundTripWarning).toContain('get your starting cash back');
    expect(plan.roundTripWarning).toContain('24h drop odds');

    const largerGap = makeExitReality({
      ...zeroGapPositiveImpact,
      exit1kSlippagePct: 2.2,
      exitSlippagePct: 2.2,
      priceImpactPct: 0.4,
    });
    expect(interpolateExitSlippagePct(1000, largerGap)).toBe(2.2);

    const negGapNullImpact = makeExitReality({
      ...zeroGapPositiveImpact,
      exit1kSlippagePct: -1.2,
      exitSlippagePct: -1.2,
      priceImpactPct: null,
    });
    expect(interpolateExitSlippagePct(1000, negGapNullImpact)).toBeNull();
  });
});
