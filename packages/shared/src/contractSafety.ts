import { SAMPLE_MINTS } from './constants';
import type { RugCheckSummary } from './schemas';

export interface ContractSafetyInput {
  mint: string;
  rugCheck?: RugCheckSummary | null;
  security?: { freezeAuthorityActive?: boolean; mintAuthorityActive?: boolean } | null;
  liquidityUsd?: number | null;
  safetyCapApplied?: boolean;
  safetyCapReason?: string | null;
}

export interface ContractSafetyResult {
  isWrappedSol: boolean;
  isDeepLiquidClean: boolean;
  highRugScore: boolean;
  unlockedLpRisk: boolean;
  safetyCapApplied: boolean;
  safetyCapReasons: string[];
  safetyCapReason: string | null;
  warnings: string[];
  statusLine: string;
}

/**
 * Single source of truth for contract safety caps and plain-English hazard warnings.
 */
export function evaluateContractSafety(input: ContractSafetyInput): ContractSafetyResult {
  const rc = input.rugCheck?.available ? input.rugCheck : null;
  const security = input.security ?? null;
  const isWrappedSol = input.mint === SAMPLE_MINTS.SOL;

  const effectiveLiquidityUsd =
    typeof input.liquidityUsd === 'number' &&
    Number.isFinite(input.liquidityUsd) &&
    input.liquidityUsd >= 0
      ? input.liquidityUsd
      : null;

  const rcRugScore =
    rc && typeof rc.rugScore === 'number' && Number.isFinite(rc.rugScore) ? rc.rugScore : null;
  const rcRugScoreNorm =
    rc && typeof rc.rugScoreNormalized === 'number' && Number.isFinite(rc.rugScoreNormalized)
      ? rc.rugScoreNormalized
      : null;
  const rcLpLockedPct =
    rc && typeof rc.lpLockedPct === 'number' && Number.isFinite(rc.lpLockedPct)
      ? rc.lpLockedPct
      : null;

  const isDeepLiquidClean =
    effectiveLiquidityUsd !== null &&
    effectiveLiquidityUsd >= 2_000_000 &&
    (rcRugScore === null || rcRugScore < 1000) &&
    !rc?.criticalRiskFlag;

  const highRugScore =
    (rcRugScoreNorm !== null && rcRugScoreNorm >= 0.25) ||
    (rcRugScore !== null && rcRugScore >= 1000);

  const unlockedLpRisk =
    !isWrappedSol &&
    !isDeepLiquidClean &&
    rcLpLockedPct !== null &&
    rcLpLockedPct < 10 &&
    rc?.lpBurned !== true &&
    (highRugScore || effectiveLiquidityUsd === null || effectiveLiquidityUsd < 500_000);

  const safetyCapReasons: string[] = [];
  if (rc) {
    if (rc.criticalRiskFlag) safetyCapReasons.push('critical contract risk');
    if (rc.insiderRiskFlag) safetyCapReasons.push('insider supply risk');
    if (unlockedLpRisk) safetyCapReasons.push('unlocked LP (<10% locked)');
  }

  const safetyCapApplied = Boolean(input.safetyCapApplied) || safetyCapReasons.length > 0;
  const safetyCapReason =
    safetyCapReasons.length > 0 ? safetyCapReasons.join(' + ') : input.safetyCapReason?.trim() || null;

  const warnings: string[] = [];
  if (!isWrappedSol && (Boolean(rc?.freezeAuthorityActive) || Boolean(security?.freezeAuthorityActive))) {
    warnings.push('Warning: Creator can block selling');
  }
  if (!isWrappedSol && (Boolean(rc?.mintAuthorityActive) || Boolean(security?.mintAuthorityActive))) {
    warnings.push('Warning: Creator can print extra tokens');
  }
  if (unlockedLpRisk) {
    warnings.push('Warning: Creator can pull out pool funds');
  }
  if (!isWrappedSol && Boolean(rc?.insiderRiskFlag)) {
    warnings.push('Warning: A few wallets hold most supply');
  }
  if (warnings.length === 0 && (Boolean(rc?.criticalRiskFlag) || Boolean(input.safetyCapApplied))) {
    warnings.push('Warning: High contract risk detected');
  }

  const statusLine =
    warnings.length > 0 ? warnings[0] : 'Contract safety: no major red flags';

  return {
    isWrappedSol,
    isDeepLiquidClean,
    highRugScore,
    unlockedLpRisk,
    safetyCapApplied,
    safetyCapReasons,
    safetyCapReason,
    warnings,
    statusLine,
  };
}

/**
 * Returns plain-English contract hazard warnings matching `evaluateContractSafety`.
 */
export function getPlainContractWarnings(input: ContractSafetyInput): string[] {
  return evaluateContractSafety(input).warnings;
}
