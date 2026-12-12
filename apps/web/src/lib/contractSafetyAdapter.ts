// Delegates to @tapcheck/shared evaluateContractSafety ESM source
import * as shared from '@tapcheck/shared/src/contractSafety';
import type { RugCheckSummary } from './exitSignal';

export interface ContractSafetyInput {
  mint: string;
  rugCheck?: RugCheckSummary | null;
  liquidityUsd?: number | null;
  crossPoolLiquidityUsd?: number | null;
  safetyCapApplied?: boolean;
  safetyCapReason?: string;
}

export interface ContractSafetyResult {
  warnings: string[];
  hasHazard: boolean;
  criticalHazard: boolean;
  isExempt: boolean;
}

const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';
const NATIVE_SOL_SYSTEM_MINT = '11111111111111111111111111111111';

function sanitizeWarnings(rawWarnings: readonly unknown[]): string[] {
  const cleaned: string[] = [];
  for (const item of rawWarnings) {
    if (typeof item !== 'string') continue;
    let trimmed = item.trim();
    if (!trimmed) continue;
    if (/liquidity isn't locked/i.test(trimmed)) continue;
    trimmed = trimmed.replace(/\bHigh contract risk detected\b/i, 'High token safety risk detected');
    if (!cleaned.includes(trimmed)) {
      cleaned.push(trimmed);
    }
  }
  return cleaned;
}

function resolveEffectiveLiquidityUsd(input: ContractSafetyInput): number | null {
  for (const candidate of [input.liquidityUsd, input.crossPoolLiquidityUsd]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return candidate;
    }
  }
  return null;
}

export function evaluateContractSafety(input: ContractSafetyInput): ContractSafetyResult {
  const normalizedMint = typeof input.mint === 'string' ? input.mint.trim() : '';
  const isWrappedSol =
    normalizedMint === WRAPPED_SOL_MINT || normalizedMint === NATIVE_SOL_SYSTEM_MINT;
  const effectiveLiquidityUsd = resolveEffectiveLiquidityUsd(input);
  const rc = input.rugCheck;

  const rcRugScore =
    rc && typeof rc.rugScore === 'number' && Number.isFinite(rc.rugScore) ? rc.rugScore : null;
  const isDeepLiquidClean =
    Boolean(rc?.available) &&
    effectiveLiquidityUsd !== null &&
    effectiveLiquidityUsd >= 2_000_000 &&
    (rcRugScore === null || rcRugScore < 1000) &&
    !rc?.criticalRiskFlag;

  const sharedExports = shared as unknown as Record<string, unknown>;
  const sharedFn = sharedExports['evaluateContractSafety'];
  if (typeof sharedFn === 'function') {
    try {
      const delegated = (sharedFn as (arg: ContractSafetyInput) => unknown)({
        ...input,
        mint: normalizedMint === NATIVE_SOL_SYSTEM_MINT ? WRAPPED_SOL_MINT : normalizedMint,
        liquidityUsd: effectiveLiquidityUsd,
      });
      if (Array.isArray(delegated)) {
        const warnings = sanitizeWarnings(delegated);
        return {
          warnings,
          hasHazard: warnings.length > 0 || Boolean(rc?.criticalRiskFlag),
          criticalHazard: Boolean(rc?.criticalRiskFlag),
          isExempt: isWrappedSol || isDeepLiquidClean,
        };
      }
      if (delegated && typeof delegated === 'object') {
        const obj = delegated as Partial<ContractSafetyResult>;
        const warnings = Array.isArray(obj.warnings) ? sanitizeWarnings(obj.warnings) : [];
        return {
          warnings,
          hasHazard:
            typeof obj.hasHazard === 'boolean'
              ? obj.hasHazard && warnings.length > 0
              : warnings.length > 0 || Boolean(rc?.criticalRiskFlag),
          criticalHazard:
            typeof obj.criticalHazard === 'boolean'
              ? obj.criticalHazard
              : Boolean(rc?.criticalRiskFlag),
          isExempt:
            typeof obj.isExempt === 'boolean' ? obj.isExempt : isWrappedSol || isDeepLiquidClean,
        };
      }
    } catch {
      // Fall back to exact exitEnsemble.ts exemption logic below.
    }
  }

  if (!rc?.available) {
    return {
      warnings: [],
      hasHazard: false,
      criticalHazard: false,
      isExempt: isWrappedSol,
    };
  }

  const rcRugScoreNorm =
    typeof rc.rugScoreNormalized === 'number' && Number.isFinite(rc.rugScoreNormalized)
      ? rc.rugScoreNormalized
      : null;
  const rcLpLockedPct =
    typeof rc.lpLockedPct === 'number' && Number.isFinite(rc.lpLockedPct)
      ? rc.lpLockedPct
      : null;

  const highRugScore =
    (rcRugScoreNorm !== null && rcRugScoreNorm >= 0.25) ||
    (rcRugScore !== null && rcRugScore >= 1000);

  const unlockedLpRisk =
    !isWrappedSol &&
    !isDeepLiquidClean &&
    rcLpLockedPct !== null &&
    rcLpLockedPct < 10 &&
    rc.lpBurned !== true &&
    (highRugScore || effectiveLiquidityUsd === null || effectiveLiquidityUsd < 500_000);

  const warnings: string[] = [];
  if (rc.freezeAuthorityActive) {
    warnings.push('Warning: Creator can block selling');
  }
  if (rc.mintAuthorityActive) {
    warnings.push('Warning: Creator can print extra tokens');
  }
  if (unlockedLpRisk) {
    warnings.push('Warning: Creator can pull out pool funds');
  }
  if (rc.insiderRiskFlag) {
    warnings.push('Warning: A few wallets hold most supply');
  }

  if (warnings.length === 0 && rc.criticalRiskFlag) {
    warnings.push('Warning: High token safety risk detected');
  }

  return {
    warnings,
    hasHazard: warnings.length > 0 || Boolean(rc.criticalRiskFlag),
    criticalHazard: Boolean(rc.criticalRiskFlag),
    isExempt: isWrappedSol || isDeepLiquidClean,
  };
}
