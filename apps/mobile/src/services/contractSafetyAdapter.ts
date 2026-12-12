import * as shared from '@tapcheck/shared'
import { type RugCheckSummary, SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'

export interface ContractSafetyInput {
  mint: string
  liquidityUsd?: number | null
  rugCheck?: RugCheckSummary | null
  security?: TokenAuditResponse['security'] | null
  dexFlow?: TokenAuditResponse['dexFlow'] | null
  proBoosters?: TokenAuditResponse['proBoosters'] | null
  safetyCapApplied?: boolean
  safetyCapReason?: string | null
}

export interface ContractSafetyResult {
  hasHazard: boolean
  isCritical: boolean
  isWrappedSol: boolean
  isDeepLiquidClean: boolean
  unlockedLpRisk: boolean
  warnings: string[]
}

function resolveEffectiveLiquidityUsd(input: ContractSafetyInput): number | null {
  const candidates = [
    input.liquidityUsd,
    input.dexFlow?.crossPoolLiquidityUsd,
    input.proBoosters?.birdeye?.liquidityUsd,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return candidate
    }
  }
  return null
}

/**
 * Fallback contract-safety evaluator matching exitEnsemble.ts:1557-1595 verbatim.
 * Honors Wrapped SOL and deep-liquid-clean exemptions and never emits
 * "Liquidity isn't locked".
 */
export function evaluateFallbackContractSafety(
  input: ContractSafetyInput,
): ContractSafetyResult {
  const effectiveLiquidityUsd = resolveEffectiveLiquidityUsd(input)
  const rc = input.rugCheck ?? null

  const rcRugScore =
    rc && typeof rc.rugScore === 'number' && Number.isFinite(rc.rugScore) ? rc.rugScore : null
  const rcRugScoreNorm =
    rc && typeof rc.rugScoreNormalized === 'number' && Number.isFinite(rc.rugScoreNormalized)
      ? rc.rugScoreNormalized
      : null
  const rcLpLockedPct =
    rc && typeof rc.lpLockedPct === 'number' && Number.isFinite(rc.lpLockedPct)
      ? rc.lpLockedPct
      : null

  const isWrappedSol = input.mint === SAMPLE_MINTS.SOL
  const isDeepLiquidClean =
    effectiveLiquidityUsd !== null &&
    effectiveLiquidityUsd >= 2_000_000 &&
    (rcRugScore === null || rcRugScore < 1000) &&
    !rc?.criticalRiskFlag
  const highRugScore =
    (rcRugScoreNorm !== null && rcRugScoreNorm >= 0.25) ||
    (rcRugScore !== null && rcRugScore >= 1000)
  const unlockedLpRisk =
    Boolean(rc?.available) &&
    !isWrappedSol &&
    !isDeepLiquidClean &&
    rcLpLockedPct !== null &&
    rcLpLockedPct < 10 &&
    rc?.lpBurned !== true &&
    (highRugScore || effectiveLiquidityUsd === null || effectiveLiquidityUsd < 500_000)

  const warnings: string[] = []
  if (!isWrappedSol && Boolean(rc?.freezeAuthorityActive || input.security?.freezeAuthorityActive)) {
    warnings.push('Warning: Creator can block selling')
  }
  if (!isWrappedSol && Boolean(rc?.mintAuthorityActive || input.security?.mintAuthorityActive)) {
    warnings.push('Warning: Creator can print extra tokens')
  }
  if (unlockedLpRisk) {
    warnings.push('Warning: Creator can pull out pool funds')
  }
  if (!isWrappedSol && Boolean(rc?.available && rc.insiderRiskFlag)) {
    warnings.push('Warning: A few wallets hold most supply')
  }
  if (
    warnings.length === 0 &&
    (Boolean(rc?.available && rc.criticalRiskFlag) || Boolean(input.safetyCapApplied))
  ) {
    warnings.push('Warning: High contract risk detected')
  }

  const isCritical = Boolean(
    (rc?.available && rc.criticalRiskFlag) ||
      rc?.freezeAuthorityActive ||
      input.security?.freezeAuthorityActive ||
      (input.safetyCapReason ?? '').toLowerCase().includes('critical'),
  )
  const hasHazard = warnings.length > 0 || Boolean(input.safetyCapApplied)

  return {
    hasHazard,
    isCritical,
    isWrappedSol,
    isDeepLiquidClean,
    unlockedLpRisk,
    warnings,
  }
}

/**
 * Delegates to `@tapcheck/shared`'s `evaluateContractSafety` when available at runtime,
 * falling back to `evaluateFallbackContractSafety` while keeping exemptions and plain-English
 * warnings consistent.
 */
export function evaluateMobileContractSafety(
  input: ContractSafetyInput,
): ContractSafetyResult {
  const fallback = evaluateFallbackContractSafety(input)
  const sharedFn = (shared as Record<string, unknown>).evaluateContractSafety
  if (typeof sharedFn !== 'function') {
    return fallback
  }

  const effectiveLiquidityUsd = resolveEffectiveLiquidityUsd(input)
  try {
    const raw = (sharedFn as (arg: Record<string, unknown>) => unknown)({
      mint: input.mint,
      liquidityUsd: effectiveLiquidityUsd,
      rugCheck: input.rugCheck ?? null,
      security: input.security ?? null,
      dexFlow: input.dexFlow ?? null,
      proBoosters: input.proBoosters ?? null,
      safetyCapApplied: input.safetyCapApplied,
      safetyCapReason: input.safetyCapReason,
    })

    if (raw && typeof raw === 'object') {
      const record = raw as Record<string, unknown>
      if (Array.isArray(record.warnings)) {
        const warnings = record.warnings.filter(
          (w): w is string =>
            typeof w === 'string' && w.trim().length > 0 && !/liquidity isn't locked/i.test(w),
        )
        const sharedIsWrappedSol =
          typeof record.isWrappedSol === 'boolean' ? record.isWrappedSol : fallback.isWrappedSol
        if (
          !sharedIsWrappedSol &&
          input.security?.freezeAuthorityActive &&
          !warnings.some((w) => /block selling/i.test(w))
        ) {
          warnings.push('Warning: Creator can block selling')
        }
        if (
          !sharedIsWrappedSol &&
          input.security?.mintAuthorityActive &&
          !warnings.some((w) => /print extra tokens/i.test(w))
        ) {
          warnings.push('Warning: Creator can print extra tokens')
        }

        const isCritical =
          typeof record.isCritical === 'boolean' ? record.isCritical : fallback.isCritical
        const hasHazard =
          typeof record.hasHazard === 'boolean'
            ? record.hasHazard || warnings.length > 0
            : warnings.length > 0 || Boolean(input.safetyCapApplied)

        return {
          hasHazard,
          isCritical,
          isWrappedSol:
            typeof record.isWrappedSol === 'boolean'
              ? record.isWrappedSol
              : fallback.isWrappedSol,
          isDeepLiquidClean:
            typeof record.isDeepLiquidClean === 'boolean'
              ? record.isDeepLiquidClean
              : fallback.isDeepLiquidClean,
          unlockedLpRisk:
            typeof record.unlockedLpRisk === 'boolean'
              ? record.unlockedLpRisk
              : fallback.unlockedLpRisk,
          warnings,
        }
      }
    }
  } catch {
    // Fall back cleanly if runtime shared helper signature differs
  }

  return fallback
}
