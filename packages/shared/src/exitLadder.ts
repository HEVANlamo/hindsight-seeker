import type {
  EnsembleAction,
  EnsembleExitForecast,
  ExitClipSplit,
  ExitLadderPlan,
  ExitLadderTranche,
  ExitReality,
} from './schemas';
import { displayedExitCostPct } from './moneyTruth';

export interface ExitLadderInput {
  currentPriceUsd: number;
  entryPriceUsd: number;
  positionUsd?: number | null;
  forecast: EnsembleExitForecast;
  exitReality?: ExitReality | null;
}

interface SlippageAnchors {
  s1k: number;
  s5k: number | null;
  s25k: number | null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const r = Number(value.toFixed(1));
  return Object.is(r, -0) ? 0 : r;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const r = Number(value.toFixed(2));
  return Object.is(r, -0) ? 0 : r;
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function formatUsdPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  if (price >= 100) return `$${price.toFixed(2)}`;
  if (price >= 1) return `$${price.toFixed(3)}`;
  if (price >= 0.01) return `$${price.toFixed(4)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(2)}`;
}

function formatUsdAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  if (amount >= 1000) {
    return `$${Math.round(amount).toLocaleString('en-US')}`;
  }
  return `$${amount.toFixed(0)}`;
}

function extractSlippageAnchors(exitReality?: ExitReality | null): SlippageAnchors | null {
  if (!exitReality || !exitReality.available) {
    return null;
  }

  let measuredGapPct: number | null = null;
  if (typeof exitReality.exit1kSlippagePct === 'number' && Number.isFinite(exitReality.exit1kSlippagePct)) {
    measuredGapPct = exitReality.exit1kSlippagePct;
  } else if (typeof exitReality.exitSlippagePct === 'number' && Number.isFinite(exitReality.exitSlippagePct)) {
    measuredGapPct = exitReality.exitSlippagePct;
  } else if (typeof exitReality.exit1kUsd === 'number' && Number.isFinite(exitReality.exit1kUsd)) {
    measuredGapPct = ((1000 - exitReality.exit1kUsd) / 1000) * 100;
  }

  const displayCostPct = displayedExitCostPct({
    measuredGapPct,
    jupiterImpactPct: exitReality.priceImpactPct,
  });
  if (displayCostPct === null) {
    return null;
  }
  const s1k = clamp(displayCostPct, 0, 99);

  let s5k: number | null = null;
  if (typeof exitReality.exit5kSlippagePct === 'number' && Number.isFinite(exitReality.exit5kSlippagePct)) {
    s5k = clamp(Math.max(0, exitReality.exit5kSlippagePct), 0, 99);
  } else if (typeof exitReality.exit5kUsd === 'number' && Number.isFinite(exitReality.exit5kUsd)) {
    s5k = clamp(Math.max(0, ((5000 - exitReality.exit5kUsd) / 5000) * 100), 0, 99);
  } else if (
    typeof exitReality.liquidityCliffRatio === 'number' &&
    Number.isFinite(exitReality.liquidityCliffRatio) &&
    exitReality.liquidityCliffRatio > 0
  ) {
    s5k = clamp(s1k * Math.max(1, exitReality.liquidityCliffRatio), s1k, 99);
  }

  if (s5k !== null) {
    s5k = Math.max(s1k, s5k);
  }

  let s25k: number | null = null;
  if (typeof exitReality.exit25kSlippagePct === 'number' && Number.isFinite(exitReality.exit25kSlippagePct)) {
    s25k = clamp(Math.max(0, exitReality.exit25kSlippagePct), 0, 99);
  } else if (typeof exitReality.exit25kUsd === 'number' && Number.isFinite(exitReality.exit25kUsd)) {
    s25k = clamp(Math.max(0, ((25000 - exitReality.exit25kUsd) / 25000) * 100), 0, 99);
  }

  if (s25k !== null) {
    s25k = Math.max(s5k ?? s1k, s25k);
  }

  return { s1k, s5k, s25k };
}

function scaleAmmFromAnchor(tradeSizeUsd: number, anchorSizeUsd: number, anchorSlipPct: number): number {
  const safeAnchorPct = clamp(anchorSlipPct, 0, 99);
  if (safeAnchorPct <= 0) {
    return 0;
  }
  const f = safeAnchorPct / 100;
  const effectiveDepth = Math.max(1e-6, (anchorSizeUsd * (1 - f)) / f);
  let slipPct = (tradeSizeUsd / (effectiveDepth + tradeSizeUsd)) * 100;
  if (tradeSizeUsd >= anchorSizeUsd) {
    slipPct = Math.max(safeAnchorPct, slipPct);
  }
  return clamp(slipPct, 0, 99);
}

function lerp(x: number, x0: number, y0: number, x1: number, y1: number): number {
  if (x1 <= x0) return y1;
  const t = clamp((x - x0) / (x1 - x0), 0, 1);
  return y0 + t * (y1 - y0);
}

/**
 * Interpolates expected Jupiter exit slippage % for any USD trade size using live $1k / $5k / $25k tiers,
 * falling back to constant-product AMM scaling beyond available anchors.
 */
export function interpolateExitSlippagePct(
  tradeSizeUsd: number,
  exitReality?: ExitReality | null,
): number | null {
  const anchors = extractSlippageAnchors(exitReality);
  if (!anchors) {
    return null;
  }

  if (!Number.isFinite(tradeSizeUsd) || tradeSizeUsd <= 0) {
    return 0;
  }

  const { s1k, s5k, s25k } = anchors;
  let rawSlipPct: number;

  if (tradeSizeUsd <= 1000) {
    const feeFloorPct = Math.min(s1k, 0.25);
    rawSlipPct = lerp(tradeSizeUsd, 0, feeFloorPct, 1000, s1k);
  } else if (tradeSizeUsd <= 5000) {
    if (s5k !== null) {
      rawSlipPct = lerp(tradeSizeUsd, 1000, s1k, 5000, s5k);
    } else if (s25k !== null) {
      rawSlipPct = lerp(tradeSizeUsd, 1000, s1k, 25000, s25k);
    } else {
      rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 1000, s1k);
    }
  } else if (tradeSizeUsd <= 25000) {
    if (s5k !== null && s25k !== null) {
      rawSlipPct = lerp(tradeSizeUsd, 5000, s5k, 25000, s25k);
    } else if (s5k !== null) {
      rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 5000, s5k);
    } else if (s25k !== null) {
      rawSlipPct = lerp(tradeSizeUsd, 1000, s1k, 25000, s25k);
    } else {
      rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 1000, s1k);
    }
  } else if (s25k !== null) {
    rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 25000, s25k);
  } else if (s5k !== null) {
    rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 5000, s5k);
  } else {
    rawSlipPct = scaleAmmFromAnchor(tradeSizeUsd, 1000, s1k);
  }

  return round2(clamp(rawSlipPct, 0, 99));
}

/**
 * Resolves the $5k vs $1k slippage jump multiplier when available.
 */
export function resolveLiquidityCliffRatio(exitReality?: ExitReality | null): number | null {
  if (!exitReality || !exitReality.available) {
    return null;
  }
  if (
    typeof exitReality.liquidityCliffRatio === 'number' &&
    Number.isFinite(exitReality.liquidityCliffRatio) &&
    exitReality.liquidityCliffRatio > 0
  ) {
    return round2(exitReality.liquidityCliffRatio);
  }
  const anchors = extractSlippageAnchors(exitReality);
  if (anchors && anchors.s5k !== null) {
    return round2(anchors.s5k / Math.max(0.05, anchors.s1k));
  }
  return null;
}

function buildClipSplitRecommendation(
  positionUsd: number | null,
  exitReality?: ExitReality | null,
): ExitClipSplit | null {
  if (positionUsd === null || positionUsd < 1500) {
    return null;
  }

  const singleShotSlippagePct = interpolateExitSlippagePct(positionUsd, exitReality);
  if (singleShotSlippagePct === null) {
    return null;
  }

  const cliffRatio = resolveLiquidityCliffRatio(exitReality);
  const hitsLiquidityCliff = cliffRatio !== null && cliffRatio >= 2.0;
  const highSingleShotSlip = singleShotSlippagePct >= 2.0;

  if (!hitsLiquidityCliff && !highSingleShotSlip) {
    return null;
  }

  const recommendedClips = clamp(Math.round(positionUsd / 1000), 2, 12);
  const clipSizeUsd = round2(positionUsd / recommendedClips);
  const rawClipSlippagePct =
    interpolateExitSlippagePct(clipSizeUsd, exitReality) ?? singleShotSlippagePct;
  const perClipSlippagePct = Math.min(singleShotSlippagePct, rawClipSlippagePct);
  const slippageReductionPct = singleShotSlippagePct - perClipSlippagePct;
  if (!highSingleShotSlip && slippageReductionPct < 0.05) {
    return null;
  }
  // Splitting AMM trades into clips does not bypass constant-product price impact; never claim fake savings.
  const estimatedSlippageSavedUsd = 0;
  const expectedNetUsd = Math.max(0, positionUsd * (1 - singleShotSlippagePct / 100));
  const clipAdvice = `Large sale moves price ~${singleShotSlippagePct.toFixed(1)}% — expect ~${formatUsdAmount(expectedNetUsd)} cash.`;

  return {
    recommendedClips,
    clipSizeUsd,
    singleShotSlippagePct,
    perClipSlippagePct,
    estimatedSlippageSavedUsd,
    clipAdvice,
  };
}

function computeInitialsRecoverySellPct(
  safeEntry: number,
  safeCurrent: number,
  safePositionUsd: number | null,
  exitReality?: ExitReality | null,
): number | null {
  if (safeCurrent <= safeEntry * 1.15 || safeCurrent <= 0) {
    return null;
  }

  if (exitReality?.available) {
    const raw1k =
      exitReality.exit1kSlippagePct ?? exitReality.exitSlippagePct ?? exitReality.priceImpactPct;
    const approxRecoveryUsd =
      safePositionUsd !== null ? safePositionUsd * (safeEntry / safeCurrent) : null;
    if (safePositionUsd === null) {
      if (typeof raw1k === 'number' && Number.isFinite(raw1k) && raw1k >= 100) {
        return null;
      }
    } else if (approxRecoveryUsd !== null) {
      if (
        approxRecoveryUsd >= 1000 &&
        typeof raw1k === 'number' &&
        Number.isFinite(raw1k) &&
        raw1k >= 100
      ) {
        return null;
      }
      if (
        approxRecoveryUsd >= 5000 &&
        typeof exitReality.exit5kSlippagePct === 'number' &&
        Number.isFinite(exitReality.exit5kSlippagePct) &&
        exitReality.exit5kSlippagePct >= 100
      ) {
        return null;
      }
      if (
        approxRecoveryUsd >= 25000 &&
        typeof exitReality.exit25kSlippagePct === 'number' &&
        Number.isFinite(exitReality.exit25kSlippagePct) &&
        exitReality.exit25kSlippagePct >= 100
      ) {
        return null;
      }
    }
  }

  const anchors = extractSlippageAnchors(exitReality);
  let estimatedSlipPct = 0;
  if (anchors) {
    estimatedSlipPct =
      safePositionUsd !== null
        ? (interpolateExitSlippagePct(safePositionUsd * (safeEntry / safeCurrent), exitReality) ??
          anchors.s1k)
        : anchors.s1k;
  }

  const slip = clamp(estimatedSlipPct / 100, 0, 1);
  if (slip >= 1) {
    return null;
  }
  const denom = safeCurrent * (1 - slip);
  if (!Number.isFinite(denom) || denom <= 0) {
    return null;
  }
  const rawPct = (safeEntry / denom) * 100;
  if (!Number.isFinite(rawPct) || rawPct > 95) {
    return null;
  }
  return round2(clamp(rawPct, 1, 95));
}

function deriveEffectiveRecommendation(
  forecast: EnsembleExitForecast,
  unrealizedPnlPct: number,
): EnsembleAction {
  if (forecast.safetyCapApplied) {
    return forecast.action;
  }
  let recommendation = forecast.action;
  const drop24 =
    typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? clamp(forecast.dropProb24hPct, 0, 100)
      : 50;

  if (unrealizedPnlPct >= 100) {
    if (drop24 >= 45 || forecast.action === 'SCALE_OUT' || forecast.action === 'TAKE_PROFIT') {
      recommendation = 'TAKE_PROFIT';
    } else if (forecast.action === 'WAIT_NO_EDGE') {
      recommendation = 'SCALE_OUT';
    }
  } else if (unrealizedPnlPct >= 50) {
    if (drop24 >= 48 || forecast.action === 'SCALE_OUT') {
      recommendation = 'TAKE_PROFIT';
    } else if (forecast.action === 'WAIT_NO_EDGE') {
      recommendation = 'SCALE_OUT';
    }
  } else if (unrealizedPnlPct <= -15 && drop24 >= 55) {
    recommendation = 'STOP_LOSS_RISK';
  }

  return recommendation;
}

function buildTranche(
  id: 'NOW' | 'TARGET_1' | 'TARGET_2',
  label: string,
  targetPriceUsd: number,
  currentPriceUsd: number,
  sellPct: number,
  positionUsd: number | null,
  exitReality: ExitReality | null | undefined,
  rationale: string,
): ExitLadderTranche {
  const clampedSellPct = round2(clamp(sellPct, 0, 100));
  const priceDeltaPct = round2(((targetPriceUsd - currentPriceUsd) / currentPriceUsd) * 100);
  const grossUsd =
    positionUsd !== null
      ? round2(Math.max(0, positionUsd * (clampedSellPct / 100) * (targetPriceUsd / currentPriceUsd)))
      : null;

  let estimatedSlippagePct: number | null = null;
  let netReceiveUsd: number | null = null;
  if (grossUsd !== null) {
    if (grossUsd === 0) {
      const hasQuotes = extractSlippageAnchors(exitReality) !== null;
      estimatedSlippagePct = hasQuotes ? 0 : null;
      netReceiveUsd = hasQuotes ? 0 : null;
    } else {
      estimatedSlippagePct = interpolateExitSlippagePct(grossUsd, exitReality);
      netReceiveUsd =
        estimatedSlippagePct !== null
          ? Math.min(grossUsd, round2(Math.max(0, grossUsd * (1 - estimatedSlippagePct / 100))))
          : null;
    }
  }

  return {
    id,
    label,
    targetPriceUsd,
    priceDeltaPct,
    sellPct: clampedSellPct,
    grossUsd,
    estimatedSlippagePct,
    netReceiveUsd,
    rationale,
  };
}

/**
 * Computes a starting-cash recovery plan, large-order depth notice, and 3-tranche profit/risk plan.
 */
export function computeExitLadderPlan(input: ExitLadderInput): ExitLadderPlan {
  const safeCurrent = isPositiveFinite(input.currentPriceUsd) ? input.currentPriceUsd : 1;
  const safeEntry = isPositiveFinite(input.entryPriceUsd) ? input.entryPriceUsd : safeCurrent;
  const roundedPos = isPositiveFinite(input.positionUsd) ? round2(input.positionUsd) : null;
  const safePositionUsd = roundedPos !== null && roundedPos > 0 ? roundedPos : null;
  const { forecast, exitReality } = input;
  const hasSlippageQuotes = extractSlippageAnchors(exitReality) !== null;

  const rawPnlPct = ((safeCurrent - safeEntry) / safeEntry) * 100;
  const unrealizedPnlPct = Number.isFinite(rawPnlPct)
    ? round2(clamp(rawPnlPct, -100, 1e9))
    : 1e9;
  const initialsRecoverySellPct = computeInitialsRecoverySellPct(
    safeEntry,
    safeCurrent,
    safePositionUsd,
    exitReality,
  );
  const initialsRecoverySellUsd =
    safePositionUsd !== null && initialsRecoverySellPct !== null
      ? Math.min(safePositionUsd, round2(safePositionUsd * (initialsRecoverySellPct / 100)))
      : null;
  const remainingRunnerUsd =
    safePositionUsd !== null && initialsRecoverySellUsd !== null
      ? round2(Math.max(0, safePositionUsd - initialsRecoverySellUsd))
      : null;

  const drop24 =
    typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? clamp(forecast.dropProb24hPct, 0, 100)
      : 0;
  let roundTripWarning: string | null = null;
  if (unrealizedPnlPct >= 30 && (drop24 >= 45 || forecast.safetyCapApplied)) {
    const gainText = `+${Math.round(unrealizedPnlPct)}%`;
    if (forecast.safetyCapApplied) {
      roundTripWarning = `Up ${gainText} with a safety warning active (${forecast.safetyCapReason ?? 'contract/liquidity risk'}). Get your starting cash back or sell before depth thins.`;
    } else if (initialsRecoverySellPct !== null) {
      roundTripWarning = `Up ${gainText} with ${Math.round(drop24)}% 24h drop odds. Sell ${initialsRecoverySellPct.toFixed(0)}% now to get your starting cash back and protect against giving back gains.`;
    } else {
      roundTripWarning = `Up ${gainText} with ${Math.round(drop24)}% 24h drop odds. Lock in partial profits to avoid giving back the gain.`;
    }
  }

  const clipSplit = buildClipSplitRecommendation(safePositionUsd, exitReality);

  if (!forecast.available) {
    const fallbackTp1 = safeCurrent * 1.1;
    const fallbackTp2 = safeCurrent * 1.2;
    const tranches: ExitLadderTranche[] = [
      buildTranche('NOW', 'Exit Now', safeCurrent, safeCurrent, 0, safePositionUsd, exitReality, 'Waiting for 48h price history before sizing an immediate trim.'),
      buildTranche('TARGET_1', 'Target 1', fallbackTp1, safeCurrent, 0, safePositionUsd, exitReality, 'Preliminary +10% target while signal history loads.'),
      buildTranche('TARGET_2', 'Target 2', fallbackTp2, safeCurrent, 0, safePositionUsd, exitReality, 'Preliminary +20% stretch target while signal history loads.'),
    ];

    return {
      available: false,
      currentPriceUsd: safeCurrent,
      entryPriceUsd: safeEntry,
      positionUsd: safePositionUsd,
      unrealizedPnlPct,
      recommendation: 'WAIT_NO_EDGE',
      initialsRecoverySellPct,
      initialsRecoverySellUsd,
      remainingRunnerUsd,
      roundTripWarning,
      stopFloorUsd: null,
      totalPlannedSellPct: 0,
      moonbagPct: 100,
      moonbagUsd: safePositionUsd,
      totalGrossUsd: safePositionUsd !== null ? 0 : null,
      totalEstimatedSlippagePct: hasSlippageQuotes ? 0 : null,
      totalNetReceiveUsd: safePositionUsd !== null && hasSlippageQuotes ? 0 : null,
      tranches,
      clipSplit,
      plainSummary:
        initialsRecoverySellPct !== null
          ? `Up +${unrealizedPnlPct.toFixed(0)}% · Sell ${initialsRecoverySellPct.toFixed(0)}% to get your starting cash back · Needs 48h history for full targets.`
          : 'Needs 48h of hourly price history for exit plan targets.',
    };
  }

  const recommendation = deriveEffectiveRecommendation(forecast, unrealizedPnlPct);
  const rawTp1 = forecast.takeProfitZone?.tp1Pct;
  const tp1Pct =
    typeof rawTp1 === 'number' && Number.isFinite(rawTp1) ? clamp(rawTp1, 0.5, 500) : 10;
  const rawTp2 = forecast.takeProfitZone?.tp2Pct;
  const tp2Pct =
    typeof rawTp2 === 'number' && Number.isFinite(rawTp2)
      ? Math.max(tp1Pct, clamp(rawTp2, 0.5, 1000))
      : round1(tp1Pct * 1.75);
  const rawSl = forecast.stopLossZone?.slPct;
  const slPct =
    typeof rawSl === 'number' && Number.isFinite(rawSl) ? clamp(rawSl, 0.5, 95) : 8;

  const tp1Usd = safeCurrent * (1 + tp1Pct / 100);
  const tp2Usd = safeCurrent * (1 + tp2Pct / 100);
  let stopFloorUsd = safeCurrent * (1 - slPct / 100);

  if (!forecast.safetyCapApplied) {
    if (unrealizedPnlPct >= 100) {
      const profitFloor = Math.min(safeEntry * 1.25, safeCurrent * 0.985);
      stopFloorUsd = Math.max(stopFloorUsd, profitFloor);
    } else if (unrealizedPnlPct >= 50) {
      const profitFloor = safeEntry * 1.15;
      if (profitFloor < safeCurrent) {
        stopFloorUsd = Math.max(stopFloorUsd, profitFloor);
      }
    } else if (unrealizedPnlPct >= 20) {
      const breakevenFloor = safeEntry * 1.02;
      if (breakevenFloor < safeCurrent) {
        stopFloorUsd = Math.max(stopFloorUsd, breakevenFloor);
      }
    }
  }
  stopFloorUsd = clamp(stopFloorUsd, safeCurrent * 0.05, safeCurrent * 0.995);

  let nowPct: number;
  let t1Pct: number;
  let t2Pct: number;
  let nowRationale: string;
  let t1Rationale: string;
  let t2Rationale: string;

  if (forecast.safetyCapApplied) {
    if (recommendation === 'STOP_LOSS_RISK') {
      nowPct = 100;
      t1Pct = 0;
      t2Pct = 0;
      nowRationale = `Safety cap (${forecast.safetyCapReason ?? 'critical risk'}): exit full position now.`;
      t1Rationale = 'No upside hold recommended while safety cap is active.';
      t2Rationale = 'No extended hold recommended under critical contract or liquidity risk.';
    } else {
      nowPct = 75;
      t1Pct = 15;
      t2Pct = 0;
      nowRationale = `Safety cap (${forecast.safetyCapReason ?? 'elevated risk'}): sell 75% immediately.`;
      t1Rationale = 'Sell remaining 15% on any bounce into Target 1.';
      t2Rationale = 'Keep exposure capped; avoid holding a large remaining position.';
    }
  } else if (recommendation === 'STOP_LOSS_RISK') {
    if (unrealizedPnlPct <= -15) {
      nowPct = 75;
      t1Pct = 25;
      t2Pct = 0;
      nowRationale = `High short-term drop risk (${Math.round(drop24)}% 24h): cut 75% now to protect capital.`;
      t1Rationale = 'Exit remaining 25% on bounce toward Target 1 or if safety floor breaks.';
      t2Rationale = 'No Target 2 allocation while downside risk dominates.';
    } else {
      nowPct = 60;
      t1Pct = 25;
      t2Pct = 0;
      nowRationale = `Downside risk elevated (${Math.round(drop24)}% 24h): reduce 60% now.`;
      t1Rationale = 'Exit 25% into resistance at Target 1; guard safety floor on remainder.';
      t2Rationale = 'Hold only 15% residual until trend stabilizes.';
    }
  } else if (initialsRecoverySellPct !== null) {
    if (recommendation === 'TAKE_PROFIT') {
      nowPct = clamp(Math.round(initialsRecoverySellPct), 35, 55);
      t1Pct = 20;
      t2Pct = 15;
      nowRationale = `Sell ${nowPct}% now to get your starting cash back (${initialsRecoverySellPct.toFixed(0)}% breakeven sale).`;
      t1Rationale = `Sell 20% at Target 1 (+${tp1Pct.toFixed(1)}%) to lock in gains.`;
      t2Rationale = `Sell 15% at Target 2 (+${tp2Pct.toFixed(1)}%) and keep a ${100 - nowPct - t1Pct - t2Pct}% remaining position.`;
    } else if (recommendation === 'SCALE_OUT') {
      nowPct = clamp(Math.round(initialsRecoverySellPct * 0.7), 20, 45);
      t1Pct = 25;
      t2Pct = 15;
      nowRationale = `Sell ${nowPct}% now toward your ${initialsRecoverySellPct.toFixed(0)}% starting-cash mark.`;
      t1Rationale = `Sell 25% at Target 1 (+${tp1Pct.toFixed(1)}%) to finish locking in starting cash and profit.`;
      t2Rationale = `Sell 15% at Target 2 (+${tp2Pct.toFixed(1)}%) and keep ${100 - nowPct - t1Pct - t2Pct}% invested.`;
    } else if (unrealizedPnlPct >= 100) {
      nowPct = Math.min(25, Math.round(initialsRecoverySellPct));
      t1Pct = 30;
      t2Pct = 25;
      nowRationale = `Up +${unrealizedPnlPct.toFixed(0)}%: sell ${nowPct}% now toward getting your starting cash back while the trend holds.`;
      t1Rationale = `Sell 30% at Target 1 (+${tp1Pct.toFixed(1)}%) into strength.`;
      t2Rationale = `Sell 25% at Target 2 (+${tp2Pct.toFixed(1)}%), keeping ${100 - nowPct - t1Pct - t2Pct}% invested.`;
    } else {
      nowPct = 0;
      t1Pct = 40;
      t2Pct = 30;
      nowRationale = `Hold for now; protect gains with a safety floor at ${formatUsdPrice(stopFloorUsd)}.`;
      t1Rationale = `Get your starting cash back plus profit by selling 40% at Target 1 (+${tp1Pct.toFixed(1)}%).`;
      t2Rationale = `Sell 30% at Target 2 (+${tp2Pct.toFixed(1)}%), keeping 30% invested.`;
    }
  } else {
    if (recommendation === 'TAKE_PROFIT') {
      nowPct = 40;
      t1Pct = 30;
      t2Pct = 20;
      nowRationale = `Bearish signal (${Math.round(drop24)}% 24h drop odds): sell 40% now.`;
      t1Rationale = `Sell 30% into Target 1 (+${tp1Pct.toFixed(1)}%).`;
      t2Rationale = `Sell 20% at Target 2 (+${tp2Pct.toFixed(1)}%), keeping 10% invested.`;
    } else if (recommendation === 'SCALE_OUT') {
      nowPct = 30;
      t1Pct = 30;
      t2Pct = 20;
      nowRationale = 'Sell 30% now to reduce downside exposure.';
      t1Rationale = `Sell 30% at Target 1 (+${tp1Pct.toFixed(1)}%).`;
      t2Rationale = `Sell 20% at Target 2 (+${tp2Pct.toFixed(1)}%), keeping 20% invested.`;
    } else {
      nowPct = 0;
      t1Pct = 45;
      t2Pct = 35;
      nowRationale = `Hold for now; watch the safety floor at ${formatUsdPrice(stopFloorUsd)}.`;
      t1Rationale = `Sell 45% at Target 1 (+${tp1Pct.toFixed(1)}%).`;
      t2Rationale = `Sell 35% at Target 2 (+${tp2Pct.toFixed(1)}%), keeping 20% invested.`;
    }
  }

  nowPct = clamp(nowPct, 0, 100);
  t1Pct = clamp(t1Pct, 0, 100);
  t2Pct = clamp(t2Pct, 0, 100);
  if (nowPct + t1Pct + t2Pct > 100) {
    const excess = nowPct + t1Pct + t2Pct - 100;
    const cutT2 = Math.min(t2Pct, excess);
    t2Pct -= cutT2;
    const rem1 = excess - cutT2;
    const cutT1 = Math.min(t1Pct, rem1);
    t1Pct -= cutT1;
    const rem2 = rem1 - cutT1;
    nowPct = Math.max(0, nowPct - rem2);
  }

  const tranches: ExitLadderTranche[] = [
    buildTranche('NOW', 'Exit Now', safeCurrent, safeCurrent, nowPct, safePositionUsd, exitReality, nowRationale),
    buildTranche('TARGET_1', 'Target 1', tp1Usd, safeCurrent, t1Pct, safePositionUsd, exitReality, t1Rationale),
    buildTranche('TARGET_2', 'Target 2', tp2Usd, safeCurrent, t2Pct, safePositionUsd, exitReality, t2Rationale),
  ];

  const totalPlannedSellPct = round2(
    clamp(tranches.reduce((acc, t) => acc + t.sellPct, 0), 0, 100),
  );
  const moonbagPct = round2(Math.max(0, 100 - totalPlannedSellPct));
  const moonbagUsd =
    safePositionUsd !== null ? round2(safePositionUsd * (moonbagPct / 100)) : null;

  let totalGrossUsd: number | null = null;
  let totalNetReceiveUsd: number | null = null;
  let totalEstimatedSlippagePct: number | null = null;

  if (safePositionUsd !== null) {
    totalGrossUsd = round2(tranches.reduce((acc, t) => acc + (t.grossUsd ?? 0), 0));
    if (hasSlippageQuotes) {
      totalNetReceiveUsd = Math.min(
        totalGrossUsd,
        round2(tranches.reduce((acc, t) => acc + (t.netReceiveUsd ?? 0), 0)),
      );
      totalEstimatedSlippagePct =
        totalGrossUsd > 0
          ? round2(clamp(((totalGrossUsd - totalNetReceiveUsd) / totalGrossUsd) * 100, 0, 99))
          : 0;
    }
  }

  const stopStr = formatUsdPrice(stopFloorUsd);
  const tp1Str = formatUsdPrice(tp1Usd);
  let plainSummary: string;
  if (forecast.safetyCapApplied) {
    plainSummary = `Safety cap: sell ${nowPct}% now, ${t1Pct}% at ${tp1Str}, safety floor ${stopStr}.`;
  } else if (initialsRecoverySellPct !== null) {
    plainSummary = `Get your starting cash back: sell ${nowPct}% now (${initialsRecoverySellPct.toFixed(0)}% recovers starting cash), ${t1Pct}% at ${tp1Str}, keep ${moonbagPct.toFixed(0)}% invested · Safety floor ${stopStr}.`;
  } else if (nowPct > 0) {
    plainSummary = `Exit plan: sell ${nowPct}% now, ${t1Pct}% at ${tp1Str}, ${t2Pct}% at ${formatUsdPrice(tp2Usd)} · Safety floor ${stopStr}.`;
  } else {
    plainSummary = `Exit plan: hold for now, sell ${t1Pct}% at ${tp1Str} and ${t2Pct}% at ${formatUsdPrice(tp2Usd)} · Safety floor ${stopStr}.`;
  }

  return {
    available: true,
    currentPriceUsd: safeCurrent,
    entryPriceUsd: safeEntry,
    positionUsd: safePositionUsd,
    unrealizedPnlPct,
    recommendation,
    initialsRecoverySellPct,
    initialsRecoverySellUsd,
    remainingRunnerUsd,
    roundTripWarning,
    stopFloorUsd,
    totalPlannedSellPct,
    moonbagPct,
    moonbagUsd,
    totalGrossUsd,
    totalEstimatedSlippagePct,
    totalNetReceiveUsd,
    tranches,
    clipSplit,
    plainSummary,
  };
}
