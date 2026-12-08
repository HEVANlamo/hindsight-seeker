import { RISK_THRESHOLDS } from './constants';
import type {
  OverallRiskStatus,
  PocketRiskScore,
  RiskFactor,
  RiskStatus,
} from './schemas';

export interface RiskScoreInput {
  liquidityUsd: number | null;
  top10HolderPct: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  gtScore: number | null;
  poolAgeHours: number | null;
  h1Buys: number | null;
  h1Sells: number | null;
  priceDeviationBps: number | null;
  priceChange24hPct: number | null;
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatUsdCompact(usd: number): string {
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(1)}K`;
  return `$${usd.toFixed(0)}`;
}

function scoreLiquidityDepth(liquidityUsd: number | null): RiskFactor {
  const maxScore = 25;
  if (!isFiniteNum(liquidityUsd)) {
    return {
      id: 'liquidity_depth',
      label: 'Liquidity Depth',
      score: 0,
      maxScore,
      available: false,
      status: 'UNAVAILABLE',
      rawMetric: 'Unavailable',
      explanation: 'Primary pool USD liquidity is unavailable.',
    };
  }

  const safeLiq = Math.max(0, liquidityUsd);
  let score: number;
  let status: RiskStatus;
  let explanation: string;

  if (safeLiq < RISK_THRESHOLDS.LIQUIDITY_DANGER_USD) {
    score = Math.round(clamp(safeLiq / RISK_THRESHOLDS.LIQUIDITY_DANGER_USD, 0, 1) * 8);
    status = 'DANGER';
    explanation = `Thin pool reserve (${formatUsdCompact(safeLiq)}) under $10K carries high slippage and rug risk.`;
  } else if (safeLiq < RISK_THRESHOLDS.LIQUIDITY_WARN_USD) {
    const ratio =
      (safeLiq - RISK_THRESHOLDS.LIQUIDITY_DANGER_USD) /
      (RISK_THRESHOLDS.LIQUIDITY_WARN_USD - RISK_THRESHOLDS.LIQUIDITY_DANGER_USD);
    score = 9 + Math.round(clamp(ratio, 0, 1) * 9);
    status = 'WARN';
    explanation = `Moderate liquidity (${formatUsdCompact(safeLiq)}); large orders may experience noticeable price impact.`;
  } else {
    const ratio =
      (safeLiq - RISK_THRESHOLDS.LIQUIDITY_WARN_USD) /
      (RISK_THRESHOLDS.LIQUIDITY_MAX_SCORE_USD - RISK_THRESHOLDS.LIQUIDITY_WARN_USD);
    score = 19 + Math.round(clamp(ratio, 0, 1) * 6);
    status = 'SAFE';
    explanation = `Healthy pool liquidity (${formatUsdCompact(safeLiq)}) supports cleaner execution.`;
  }

  return {
    id: 'liquidity_depth',
    label: 'Liquidity Depth',
    score: clamp(score, 0, maxScore),
    maxScore,
    available: true,
    status,
    rawMetric: formatUsdCompact(safeLiq),
    explanation,
  };
}

function scoreHolderConcentration(
  top10HolderPct: number | null,
  liquidityUsd: number | null,
): RiskFactor {
  const maxScore = 25;
  if (!isFiniteNum(top10HolderPct)) {
    return {
      id: 'holder_concentration',
      label: 'Top-10 Holders',
      score: 0,
      maxScore,
      available: false,
      status: 'UNAVAILABLE',
      rawMetric: 'Unavailable',
      explanation: 'Top-10 holder concentration requires Analyst onchain data.',
    };
  }

  const pct = clamp(top10HolderPct, 0, 100);
  const isHighLiquidity = isFiniteNum(liquidityUsd) && liquidityUsd >= RISK_THRESHOLDS.LIQUIDITY_WARN_USD;
  let score: number;
  let status: RiskStatus;
  let explanation: string;

  if (pct > RISK_THRESHOLDS.HOLDER_TOP10_DANGER_PCT) {
    const ratio = (100 - pct) / (100 - RISK_THRESHOLDS.HOLDER_TOP10_DANGER_PCT);
    score = Math.round(clamp(ratio, 0, 1) * 8);
    status = 'DANGER';
    explanation = `Top 10 wallets control ${pct.toFixed(1)}% of supply (>65%), creating severe dump risk.`;
  } else if (pct >= RISK_THRESHOLDS.HOLDER_TOP10_WARN_PCT) {
    const ratio =
      (RISK_THRESHOLDS.HOLDER_TOP10_DANGER_PCT - pct) /
      (RISK_THRESHOLDS.HOLDER_TOP10_DANGER_PCT - RISK_THRESHOLDS.HOLDER_TOP10_WARN_PCT);
    score = 9 + Math.round(clamp(ratio, 0, 1) * 9);
    status = 'WARN';
    explanation = `Top 10 holders own ${pct.toFixed(1)}% of supply (35–65% range).`;
  } else {
    const ratio =
      (RISK_THRESHOLDS.HOLDER_TOP10_WARN_PCT - pct) / RISK_THRESHOLDS.HOLDER_TOP10_WARN_PCT;
    score = 19 + Math.round(clamp(ratio, 0, 1) * 6);
    status = 'SAFE';
    explanation = `Well-distributed supply with top 10 holding ${pct.toFixed(1)}% (<35%).`;
  }

  if (pct >= RISK_THRESHOLDS.HOLDER_TOP10_WARN_PCT && isHighLiquidity) {
    explanation +=
      ' On high-liquidity established tokens, elevated top-10 share may reflect protocol treasuries, CEX custody, or LP vaults.';
  }

  return {
    id: 'holder_concentration',
    label: 'Top-10 Holders',
    score: clamp(score, 0, maxScore),
    maxScore,
    available: true,
    status,
    rawMetric: `${pct.toFixed(1)}%`,
    explanation,
  };
}

function scoreTokenSecurity(
  mintAuthorityActive: boolean | null,
  freezeAuthorityActive: boolean | null,
  gtScore: number | null,
): RiskFactor {
  const maxScore = 20;
  const hasGtScore = isFiniteNum(gtScore);
  if (mintAuthorityActive === null && freezeAuthorityActive === null && !hasGtScore) {
    return {
      id: 'token_security',
      label: 'Token Security',
      score: 0,
      maxScore,
      available: false,
      status: 'UNAVAILABLE',
      rawMetric: 'Unavailable',
      explanation: 'Mint/freeze authority and GT security metadata are unavailable.',
    };
  }

  let score = maxScore;
  const flags: string[] = [];

  if (mintAuthorityActive === true) {
    score -= 10;
    flags.push('Mint authority active');
  } else if (mintAuthorityActive === false) {
    flags.push('Mint revoked');
  }

  if (freezeAuthorityActive === true) {
    score -= 6;
    flags.push('Freeze authority active');
  } else if (freezeAuthorityActive === false) {
    flags.push('Freeze revoked');
  }

  if (hasGtScore) {
    const clampedGt = clamp(gtScore, 0, 100);
    if (clampedGt < 40) {
      score -= 6;
    } else if (clampedGt < 70) {
      score -= 2;
    }
    flags.push(`GT ${clampedGt.toFixed(0)}/100`);
  }

  score = clamp(score, 0, maxScore);
  const status: RiskStatus = score < 8 ? 'DANGER' : score < 15 ? 'WARN' : 'SAFE';

  return {
    id: 'token_security',
    label: 'Token Security',
    score,
    maxScore,
    available: true,
    status,
    rawMetric: flags.join(' · ') || 'Checked',
    explanation:
      status === 'SAFE'
        ? 'Mint and freeze authorities are safe with solid token metadata.'
        : `Security caution: ${flags.join(', ')}.`,
  };
}

function scorePoolAgeAndSellPressure(
  poolAgeHours: number | null,
  h1Buys: number | null,
  h1Sells: number | null,
): RiskFactor {
  const maxScore = 15;
  const hasAge = isFiniteNum(poolAgeHours);
  const hasSells = isFiniteNum(h1Sells);

  if (!hasAge && !hasSells) {
    return {
      id: 'pool_age_sell_pressure',
      label: 'Pool Age & 1h Flow',
      score: 0,
      maxScore,
      available: false,
      status: 'UNAVAILABLE',
      rawMetric: 'Unavailable',
      explanation: 'Pool age and 1-hour buy/sell counts are unavailable.',
    };
  }

  let score = maxScore;
  const parts: string[] = [];
  let isYoungPool = false;

  if (hasAge) {
    const age = Math.max(0, poolAgeHours);
    if (age < RISK_THRESHOLDS.POOL_AGE_YOUNG_HOURS) {
      score -= 6;
      isYoungPool = true;
      parts.push(`${age.toFixed(1)}h old (<24h)`);
    } else {
      const days = Math.floor(age / 24);
      parts.push(days >= 1 ? `${days}d old` : `${age.toFixed(0)}h old`);
    }
  }

  let sellRatio: number | null = null;
  if (hasSells) {
    const buys = isFiniteNum(h1Buys) ? Math.max(0, h1Buys) : 0;
    const sells = Math.max(0, h1Sells);
    sellRatio = sells / Math.max(1, buys);
    parts.push(`${sells}S/${buys}B (${sellRatio.toFixed(2)}x)`);

    if (sellRatio > RISK_THRESHOLDS.SELL_BUY_RATIO_DANGER) {
      score -= 7;
    } else if (sellRatio >= RISK_THRESHOLDS.SELL_BUY_RATIO_WARN) {
      score -= 3;
    }
  }

  score = clamp(score, 0, maxScore);

  let status: RiskStatus = 'SAFE';
  if ((sellRatio !== null && sellRatio > RISK_THRESHOLDS.SELL_BUY_RATIO_DANGER) || score <= 5) {
    status = 'DANGER';
  } else if (
    isYoungPool ||
    (sellRatio !== null && sellRatio >= RISK_THRESHOLDS.SELL_BUY_RATIO_WARN) ||
    score < 12
  ) {
    status = 'WARN';
  }

  return {
    id: 'pool_age_sell_pressure',
    label: 'Pool Age & 1h Flow',
    score,
    maxScore,
    available: true,
    status,
    rawMetric: parts.join(' · '),
    explanation:
      status === 'SAFE'
        ? 'Established pool with balanced 1h buy/sell order flow.'
        : status === 'WARN'
          ? 'Elevated sell ratio or newly created pool (<24h); watch momentum.'
          : 'Heavy 1h sell pressure (>2.5x sells vs buys) signals active distribution.',
  };
}

function scoreMarketIntegrity(
  priceDeviationBps: number | null,
  priceChange24hPct: number | null,
): RiskFactor {
  const maxScore = 15;
  const hasDeviation = isFiniteNum(priceDeviationBps);
  const hasChange = isFiniteNum(priceChange24hPct);

  if (!hasDeviation && !hasChange) {
    return {
      id: 'market_integrity',
      label: 'Market Integrity',
      score: 0,
      maxScore,
      available: false,
      status: 'UNAVAILABLE',
      rawMetric: 'Unavailable',
      explanation: 'Jupiter route spread and 24h price volatility are unavailable.',
    };
  }

  let score = maxScore;
  const metrics: string[] = [];

  if (hasDeviation) {
    const bps = Math.max(0, priceDeviationBps);
    metrics.push(`${Math.round(bps)} bps spread`);

    if (bps > RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS) {
      const ratio = 1 - clamp((bps - 300) / 700, 0, 1);
      score = Math.round(ratio * 5);
    } else if (bps >= RISK_THRESHOLDS.PRICE_DEVIATION_WARN_BPS) {
      const ratio = (bps - 100) / 200;
      score = 10 - Math.round(clamp(ratio, 0, 1) * 4);
    } else {
      const ratio = bps / 100;
      score = 15 - Math.round(clamp(ratio, 0, 1) * 4);
    }
  }

  let extremeVolatility = false;
  if (hasChange) {
    const absChange = Math.abs(priceChange24hPct);
    const sign = priceChange24hPct >= 0 ? '+' : '';
    metrics.push(`24h ${sign}${priceChange24hPct.toFixed(1)}%`);

    if (absChange > RISK_THRESHOLDS.VOLATILITY_24H_PENALTY_PCT) {
      extremeVolatility = true;
      const volPenalty = Math.min(
        4,
        Math.max(1, Math.round(((absChange - 80) / 120) * 3 + 1)),
      );
      score -= volPenalty;
    }
  }

  score = clamp(score, 0, maxScore);

  let status: RiskStatus = 'SAFE';
  if ((hasDeviation && priceDeviationBps > RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS) || score <= 5) {
    status = 'DANGER';
  } else if (
    (hasDeviation && priceDeviationBps >= RISK_THRESHOLDS.PRICE_DEVIATION_WARN_BPS) ||
    extremeVolatility ||
    score <= 10
  ) {
    status = 'WARN';
  }

  return {
    id: 'market_integrity',
    label: 'Market Integrity',
    score,
    maxScore,
    available: true,
    status,
    rawMetric: metrics.join(' · '),
    explanation:
      status === 'SAFE'
        ? 'Jupiter execution price tracks CoinGecko market price tightly.'
        : status === 'WARN'
          ? 'Moderate DEX-to-market price spread or elevated 24h volatility.'
          : 'Severe price deviation (>300 bps) between Jupiter quote and CoinGecko spot price.',
  };
}

/**
 * Deterministic 5-factor Pocket Risk Score (0-100, where 100 = safest).
 * Unavailable upstream factors are excluded from the denominator rather than fabricated.
 */
export function computePocketRiskScore(input: RiskScoreInput): PocketRiskScore {
  const liquidityFactor = scoreLiquidityDepth(input.liquidityUsd);
  const holderFactor = scoreHolderConcentration(input.top10HolderPct, input.liquidityUsd);
  const securityFactor = scoreTokenSecurity(
    input.mintAuthorityActive,
    input.freezeAuthorityActive,
    input.gtScore,
  );
  const poolAgeFactor = scorePoolAgeAndSellPressure(
    input.poolAgeHours,
    input.h1Buys,
    input.h1Sells,
  );
  const marketFactor = scoreMarketIntegrity(
    input.priceDeviationBps,
    input.priceChange24hPct,
  );

  const factors: RiskFactor[] = [
    liquidityFactor,
    holderFactor,
    securityFactor,
    poolAgeFactor,
    marketFactor,
  ];

  const availableFactors = factors.filter((f) => f.available);
  const availableMaxScore = availableFactors.reduce((sum, f) => sum + f.maxScore, 0);
  const rawScore = availableFactors.reduce((sum, f) => sum + f.score, 0);

  const totalScore =
    availableMaxScore > 0 ? Math.round((rawScore / availableMaxScore) * 100) : 0;
  const isPartial = availableMaxScore < 100;

  const hasLiquidityDanger = liquidityFactor.available && liquidityFactor.status === 'DANGER';
  const hasSpreadDanger =
    isFiniteNum(input.priceDeviationBps) &&
    input.priceDeviationBps > RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS;
  const hasActiveAuthority =
    input.mintAuthorityActive === true || input.freezeAuthorityActive === true;

  let overallStatus: OverallRiskStatus;
  if (
    totalScore < RISK_THRESHOLDS.OVERALL_DANGER_MAX_SCORE ||
    hasLiquidityDanger ||
    hasSpreadDanger
  ) {
    overallStatus = 'DANGER';
  } else if (hasActiveAuthority) {
    overallStatus = 'WARN';
  } else if (totalScore >= RISK_THRESHOLDS.OVERALL_SAFE_MIN_SCORE) {
    overallStatus = 'SAFE';
  } else {
    overallStatus = 'WARN';
  }

  return {
    totalScore,
    overallStatus,
    isPartial,
    availableMaxScore,
    rawScore,
    factors,
  };
}
