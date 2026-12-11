import type { ExitReality } from './schemas';

export const EXIT_SIMULATOR_AMOUNTS = [100, 500, 1000, 2500, 5000] as const;
export type ExitSimulatorAmountUsd = (typeof EXIT_SIMULATOR_AMOUNTS)[number];

export interface EstimateExitInput {
  amountUsd: number;
  exit1k: ExitReality | null | undefined;
  poolLiquidityUsd: number | null | undefined;
}

export interface ExitEstimateResult {
  available: boolean;
  amountUsd: number;
  estimatedReceiveUsd: number | null;
  estimatedImpactPct: number | null;
  estimatedLossUsd: number | null;
  isExactQuote: boolean;
  severity: 'low' | 'medium' | 'high';
}

function classifySeverity(impactPct: number): 'low' | 'medium' | 'high' {
  if (impactPct < 1) {
    return 'low';
  }
  if (impactPct < 5) {
    return 'medium';
  }
  return 'high';
}

function ammImpact(amountUsd: number, effectiveDepth: number): number {
  return amountUsd / (effectiveDepth + amountUsd);
}

/**
 * Real-money exit impact calculator anchored to a live $1,000 Jupiter quote.
 * - At $1,000: returns exact 1:1 live Jupiter quote (`isExactQuote: true`).
 * - At other stops ($100 / $500 / $2,500 / $5,000): scales smoothly and monotonically
 *   via constant-product AMM liquidity depth (`isExactQuote: false`).
 */
export function estimateExitForAmountUsd(input: EstimateExitInput): ExitEstimateResult {
  const { amountUsd, exit1k, poolLiquidityUsd } = input;

  if (
    !Number.isFinite(amountUsd) ||
    amountUsd <= 0 ||
    !exit1k ||
    !exit1k.available ||
    exit1k.exit1kUsd === null ||
    !Number.isFinite(exit1k.exit1kUsd) ||
    exit1k.exit1kUsd < 0
  ) {
    return {
      available: false,
      amountUsd: Number.isFinite(amountUsd) ? amountUsd : 0,
      estimatedReceiveUsd: null,
      estimatedImpactPct: null,
      estimatedLossUsd: null,
      isExactQuote: false,
      severity: 'high',
    };
  }

  if (amountUsd === 1000) {
    const estimatedReceiveUsd = Math.min(amountUsd, Number(exit1k.exit1kUsd.toFixed(2)));
    if (exit1k.exit1kUsd >= 1000) {
      return {
        available: true,
        amountUsd,
        estimatedReceiveUsd: amountUsd,
        estimatedImpactPct: 0,
        estimatedLossUsd: 0,
        isExactQuote: true,
        severity: 'low',
      };
    }

    const rawLoss =
      exit1k.exitLossUsd !== null && Number.isFinite(exit1k.exitLossUsd)
        ? exit1k.exitLossUsd
        : 1000 - exit1k.exit1kUsd;
    const estimatedLossUsd = Number(Math.max(0, rawLoss).toFixed(2));
    const rawImpact =
      exit1k.exitSlippagePct !== null && Number.isFinite(exit1k.exitSlippagePct)
        ? Math.max(0, exit1k.exitSlippagePct)
        : ((1000 - estimatedReceiveUsd) / 1000) * 100;
    const estimatedImpactPct = Number(Math.min(100, Math.max(0, rawImpact)).toFixed(2));

    return {
      available: true,
      amountUsd,
      estimatedReceiveUsd,
      estimatedImpactPct,
      estimatedLossUsd,
      isExactQuote: true,
      severity: classifySeverity(estimatedImpactPct),
    };
  }

  let baseImpactPct: number;
  if (exit1k.exit1kUsd >= 1000) {
    baseImpactPct = 0;
  } else {
    baseImpactPct =
      exit1k.exitSlippagePct !== null && Number.isFinite(exit1k.exitSlippagePct)
        ? Math.max(0, exit1k.exitSlippagePct)
        : Math.max(0, ((1000 - exit1k.exit1kUsd) / 1000) * 100);
  }

  const baseImpactFrac = Math.max(0, Math.min(1, baseImpactPct / 100));

  let effectiveDepth: number;
  if (
    poolLiquidityUsd !== null &&
    poolLiquidityUsd !== undefined &&
    Number.isFinite(poolLiquidityUsd) &&
    poolLiquidityUsd > 0
  ) {
    effectiveDepth = Math.max(100, poolLiquidityUsd / 2);
  } else if (baseImpactFrac > 0) {
    effectiveDepth = Math.max(100, (1000 * (1 - baseImpactFrac)) / baseImpactFrac);
  } else {
    effectiveDepth = 500_000;
  }

  let impactFrac: number;
  if (baseImpactFrac > 0) {
    const scaleRatio = ammImpact(amountUsd, effectiveDepth) / ammImpact(1000, effectiveDepth);
    if (amountUsd < 1000) {
      const feeFloorFrac = Math.min(baseImpactFrac, 0.0025);
      const variableImpactFrac = Math.max(0, baseImpactFrac - feeFloorFrac);
      impactFrac = Math.max(0, Math.min(1, feeFloorFrac + variableImpactFrac * scaleRatio));
    } else {
      impactFrac = Math.max(0, Math.min(1, baseImpactFrac * scaleRatio));
    }
  } else {
    impactFrac = 0;
  }

  const estimatedImpactPct = Math.min(100, Number((impactFrac * 100).toFixed(2)));
  const estimatedLossUsd = Number((amountUsd * impactFrac).toFixed(2));
  const estimatedReceiveUsd = Number(Math.max(0, amountUsd - estimatedLossUsd).toFixed(2));

  return {
    available: true,
    amountUsd,
    estimatedReceiveUsd,
    estimatedImpactPct,
    estimatedLossUsd,
    isExactQuote: false,
    severity: classifySeverity(estimatedImpactPct),
  };
}
