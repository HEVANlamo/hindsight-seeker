import { interpolateExitSlippagePct } from './exitLadder';
import type {
  EnsembleAction,
  EnsembleExitForecast,
  ExitReality,
  PortfolioTriageBucket,
  PortfolioTriageItem,
  PortfolioTriageResponse,
} from './schemas';

export interface PortfolioTriageHoldingInput {
  mint: string;
  symbol: string;
  name?: string | null;
  balanceUi: number;
  valueUsd: number;
  priceUsd: number | null;
  forecast?: EnsembleExitForecast | null;
  exitReality?: ExitReality | null;
  liquidityUsd?: number | null;
  rugCritical?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function toFiniteNonNegative(value: number | null | undefined, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function classifyHolding(
  holding: PortfolioTriageHoldingInput,
  valueUsd: number,
  estimatedSlippagePct: number | null,
  liquidityUsd: number | null,
  rugCritical: boolean,
): {
  triageBucket: PortfolioTriageBucket;
  urgencyScore: number;
  action: EnsembleAction | null;
  dropProb24hPct: number | null;
  dropProb4hPct: number | null;
  reason: string;
} {
  const forecast = holding.forecast ?? null;
  const hasForecast = Boolean(forecast && forecast.available);
  const action: EnsembleAction | null = hasForecast && forecast ? forecast.action : null;
  const drop24 =
    hasForecast && forecast && typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? clamp(forecast.dropProb24hPct, 0, 100)
      : null;
  const drop4 =
    hasForecast && forecast && typeof forecast.dropProb4hPct === 'number' && Number.isFinite(forecast.dropProb4hPct)
      ? clamp(forecast.dropProb4hPct, 0, 100)
      : null;
  const upside24 =
    hasForecast && forecast && typeof forecast.upsideProb24hPct === 'number' && Number.isFinite(forecast.upsideProb24hPct)
      ? clamp(forecast.upsideProb24hPct, 0, 100)
      : null;
  const safetyCapApplied = Boolean(hasForecast && forecast?.safetyCapApplied);

  const isThinSlip = estimatedSlippagePct !== null && estimatedSlippagePct >= 5;
  const isModerateSlip = estimatedSlippagePct !== null && estimatedSlippagePct >= 2;
  const isThinLiq = liquidityUsd !== null && liquidityUsd < 25_000;

  const isExitNow =
    rugCritical ||
    safetyCapApplied ||
    action === 'STOP_LOSS_RISK' ||
    (drop24 !== null && drop24 >= 68) ||
    (drop4 !== null && drop4 >= 60) ||
    (isThinSlip && drop24 !== null && drop24 >= 55);

  if (isExitNow) {
    let score = 78;
    if (rugCritical) score = 98;
    else if (safetyCapApplied) score = 93;
    else if (action === 'STOP_LOSS_RISK') score = 86;

    if (drop24 !== null) {
      score += Math.round(clamp((drop24 - 55) * 0.25, 0, 8));
    }
    if (drop4 !== null && drop4 >= 60) {
      score += 4;
    }
    if (isThinSlip) {
      score += 3;
    }
    if (valueUsd >= 2500) {
      score += 2;
    }
    const urgencyScore = Math.round(clamp(score, 75, 100));

    let reason: string;
    if (rugCritical) {
      reason = 'Critical contract or rug risk flagged. Exit position immediately.';
    } else if (safetyCapApplied) {
      reason = `Safety cap active (${forecast?.safetyCapReason ?? 'risk override'}). Exit before liquidity thins.`;
    } else if (isThinSlip && estimatedSlippagePct !== null) {
      reason = `${Math.round(drop24 ?? 0)}% 24h drop odds into ~${estimatedSlippagePct.toFixed(1)}% exit slippage. Split or exit now.`;
    } else {
      reason = `High downside risk (${Math.round(drop24 ?? 0)}% 24h / ${Math.round(drop4 ?? 0)}% 4h drop odds). Cut exposure now.`;
    }

    return {
      triageBucket: 'EXIT_NOW',
      urgencyScore,
      action,
      dropProb24hPct: drop24,
      dropProb4hPct: drop4,
      reason,
    };
  }

  const downsideEdge = drop24 !== null && upside24 !== null ? drop24 - upside24 : 0;
  const isTrimProfit =
    action === 'TAKE_PROFIT' ||
    action === 'SCALE_OUT' ||
    (drop24 !== null && drop24 >= 52 && downsideEdge >= 6);

  if (isTrimProfit) {
    let score = action === 'TAKE_PROFIT' ? 64 : 55;
    if (drop24 !== null) {
      score += Math.round(clamp((drop24 - 50) * 0.3, 0, 7));
    }
    if (isModerateSlip || isThinLiq) {
      score += 3;
    }
    const urgencyScore = Math.round(clamp(score, 50, 74));

    const slipNote =
      estimatedSlippagePct !== null && estimatedSlippagePct >= 2
        ? ` (~${estimatedSlippagePct.toFixed(1)}% est. slippage)`
        : '';
    const reason =
      action === 'TAKE_PROFIT'
        ? `Take-profit zone (${Math.round(drop24 ?? 0)}% 24h drop odds)${slipNote}. Lock in gains.`
        : `Scale-out zone (${Math.round(drop24 ?? 0)}% 24h drop odds)${slipNote}. Trim part of the bag.`;

    return {
      triageBucket: 'TRIM_PROFIT',
      urgencyScore,
      action,
      dropProb24hPct: drop24,
      dropProb4hPct: drop4,
      reason,
    };
  }

  const isWatchRisk =
    !hasForecast ||
    action === 'WAIT_NO_EDGE' ||
    isModerateSlip ||
    isThinLiq ||
    (drop24 !== null && drop24 >= 42);

  if (isWatchRisk) {
    let score = 28;
    if (!hasForecast) {
      score = 32;
    } else if (action === 'WAIT_NO_EDGE') {
      score = 34;
    }
    if (isThinLiq) score += 7;
    if (isModerateSlip) score += 6;
    if (drop24 !== null && drop24 >= 42) {
      score += Math.round(clamp((drop24 - 40) * 0.5, 0, 8));
    }
    const urgencyScore = Math.round(clamp(score, 25, 49));

    let reason: string;
    if (!hasForecast) {
      reason = isThinLiq || isModerateSlip
        ? 'Thin liquidity depth and limited 48h signal history. Watch exits closely.'
        : 'Limited 48h signal history. Set price or drop-risk alerts.';
    } else if (isThinLiq || isModerateSlip) {
      const slipText =
        estimatedSlippagePct !== null ? `~${estimatedSlippagePct.toFixed(1)}% exit slippage` : 'thin pool depth';
      reason = `Thin exit depth (${slipText}). Plan smaller clips if selling.`;
    } else if (drop24 !== null && drop24 >= 42) {
      reason = `Mixed signals (${Math.round(drop24)}% 24h drop odds). Keep trailing stop active.`;
    } else {
      reason = 'No clear directional edge yet. Hold with stop alerts armed.';
    }

    return {
      triageBucket: 'WATCH_RISK',
      urgencyScore,
      action,
      dropProb24hPct: drop24,
      dropProb4hPct: drop4,
      reason,
    };
  }

  let holdScore = 10;
  if (drop24 !== null) {
    holdScore = Math.round(clamp(drop24 * 0.45, 4, 24));
  }
  const reason =
    estimatedSlippagePct !== null
      ? `Low downside pressure (${Math.round(drop24 ?? 0)}% 24h drop odds, ~${estimatedSlippagePct.toFixed(1)}% exit slippage). Hold with target orders.`
      : `Low downside pressure (${Math.round(drop24 ?? 0)}% 24h drop odds). Hold and monitor.`;

  return {
    triageBucket: 'HOLD',
    urgencyScore: Math.round(clamp(holdScore, 0, 24)),
    action,
    dropProb24hPct: drop24,
    dropProb4hPct: drop4,
    reason,
  };
}

/**
 * Deterministically ranks multi-token wallet holdings by exit urgency, slippage cost, and contract risk.
 */
export function rankPortfolioExitTriage(
  holdings: readonly PortfolioTriageHoldingInput[],
  evaluatedAt = new Date().toISOString(),
): PortfolioTriageResponse {
  const items: PortfolioTriageItem[] = [];

  for (const holding of holdings) {
    if (!holding || typeof holding.mint !== 'string' || holding.mint.trim().length === 0) {
      continue;
    }

    const mint = holding.mint.trim();
    const symbol =
      typeof holding.symbol === 'string' && holding.symbol.trim().length > 0
        ? holding.symbol.trim()
        : mint.slice(0, 6);
    const name =
      typeof holding.name === 'string' && holding.name.trim().length > 0
        ? holding.name.trim()
        : null;
    const balanceUi = toFiniteNonNegative(holding.balanceUi, 0);
    const valueUsd = round2(toFiniteNonNegative(holding.valueUsd, 0));
    const priceUsd =
      typeof holding.priceUsd === 'number' && Number.isFinite(holding.priceUsd) && holding.priceUsd > 0
        ? holding.priceUsd
        : null;
    const liquidityUsd =
      typeof holding.liquidityUsd === 'number' && Number.isFinite(holding.liquidityUsd) && holding.liquidityUsd >= 0
        ? round2(holding.liquidityUsd)
        : null;
    const rugCritical = Boolean(holding.rugCritical);

    const estimatedSlippagePct =
      valueUsd > 0
        ? interpolateExitSlippagePct(valueUsd, holding.exitReality)
        : holding.exitReality?.available
          ? 0
          : null;
    const estimatedNetExitUsd =
      estimatedSlippagePct !== null
        ? round2(Math.max(0, valueUsd * (1 - estimatedSlippagePct / 100)))
        : valueUsd;

    const classified = classifyHolding(
      holding,
      valueUsd,
      estimatedSlippagePct,
      liquidityUsd,
      rugCritical,
    );

    items.push({
      mint,
      symbol,
      name,
      balanceUi,
      valueUsd,
      priceUsd,
      triageBucket: classified.triageBucket,
      urgencyScore: classified.urgencyScore,
      action: classified.action,
      dropProb24hPct: classified.dropProb24hPct,
      dropProb4hPct: classified.dropProb4hPct,
      estimatedSlippagePct,
      estimatedNetExitUsd,
      liquidityUsd,
      rugCritical,
      reason: classified.reason,
    });
  }

  items.sort((a, b) => {
    if (b.urgencyScore !== a.urgencyScore) {
      return b.urgencyScore - a.urgencyScore;
    }
    if (b.valueUsd !== a.valueUsd) {
      return b.valueUsd - a.valueUsd;
    }
    const symCmp = a.symbol.localeCompare(b.symbol);
    if (symCmp !== 0) {
      return symCmp;
    }
    return a.mint.localeCompare(b.mint);
  });

  const totalValueUsd = round2(items.reduce((acc, item) => acc + item.valueUsd, 0));
  const atRiskValueUsd = round2(
    items.reduce(
      (acc, item) =>
        item.triageBucket === 'EXIT_NOW' || item.triageBucket === 'TRIM_PROFIT'
          ? acc + item.valueUsd
          : acc,
      0,
    ),
  );
  const estimatedTotalNetExitUsd = round2(
    items.reduce((acc, item) => acc + item.estimatedNetExitUsd, 0),
  );
  const urgentCount = items.filter((item) => item.triageBucket === 'EXIT_NOW').length;
  const trimCount = items.filter((item) => item.triageBucket === 'TRIM_PROFIT').length;

  let headline: string;
  if (items.length === 0) {
    headline = 'No priced token bags to triage.';
  } else if (urgentCount > 0) {
    const top = items[0];
    headline = `${urgentCount} urgent exit${urgentCount === 1 ? '' : 's'} flagged (${top.symbol} leads) · $${Math.round(atRiskValueUsd).toLocaleString('en-US')} at risk.`;
  } else if (trimCount > 0) {
    headline = `${trimCount} bag${trimCount === 1 ? '' : 's'} in profit-trim zone · $${Math.round(atRiskValueUsd).toLocaleString('en-US')} ready to lock in.`;
  } else {
    headline = `All ${items.length} bags look steady · Est. net exit $${Math.round(estimatedTotalNetExitUsd).toLocaleString('en-US')}.`;
  }

  return {
    items,
    totalValueUsd,
    atRiskValueUsd,
    estimatedTotalNetExitUsd,
    urgentCount,
    headline,
    evaluatedAt,
  };
}
