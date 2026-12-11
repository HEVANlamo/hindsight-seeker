import { SAMPLE_MINTS } from './constants';

export const CANT_CHECK_RIGHT_NOW = "Can't check right now";
export const CANT_SELL_RIGHT_NOW = "Can't sell right now";

/** System-program address that wallets/indexers use to label native SOL. */
export const NATIVE_SOL_SYSTEM_MINT = '11111111111111111111111111111111';

/** Maps the native-SOL system address to the SOL mint; every other mint is returned trimmed. */
export function toSolMint(mint: string): string {
  const trimmed = typeof mint === 'string' ? mint.trim() : '';
  return trimmed === NATIVE_SOL_SYSTEM_MINT ? SAMPLE_MINTS.SOL : trimmed;
}

function positiveFinite(values: readonly number[]): number[] {
  return values.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
}

function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-9, Math.max(a, b) * 1e-6);
}

/**
 * Total SOL a wallet holds. Every native report (RPC lamports, indexer row labelled with the
 * system address) describes the same balance, so it is counted once. Wrapped-SOL token accounts
 * are separate tokens and are added on top, except a wrapped-labelled row whose amount equals
 * the native balance: that is the same balance reported under a second label, counted once.
 */
export function consolidateSolAmount(input: {
  nativeAmounts: readonly number[];
  wrappedAmounts: readonly number[];
}): number {
  const native = positiveFinite(input.nativeAmounts);
  const nativeAmount = native.length > 0 ? Math.max(...native) : 0;
  const wrapped = positiveFinite(input.wrappedAmounts);
  let duplicateOfNativeDropped = nativeAmount <= 0;
  let wrappedTotal = 0;
  for (const amount of wrapped) {
    if (!duplicateOfNativeDropped && sameAmount(amount, nativeAmount)) {
      duplicateOfNativeDropped = true;
      continue;
    }
    wrappedTotal += amount;
  }
  return nativeAmount + wrappedTotal;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Display-only exit cost in percent: the larger of the measured gap (spot vs. received) and
 * Jupiter's own price impact. Never negative. Returns null when nothing real supports a number;
 * 0 is only returned when Jupiter itself reports an impact of 0.
 */
export function displayedExitCostPct(input: {
  measuredGapPct?: number | null;
  jupiterImpactPct?: number | null;
}): number | null {
  const gap = finiteOrNull(input.measuredGapPct);
  const impact = finiteOrNull(input.jupiterImpactPct);
  const candidates = [gap, impact].filter((v): v is number => v !== null);
  if (candidates.length === 0) return null;
  const worst = Math.max(...candidates);
  if (worst > 0) return worst;
  return impact === 0 ? 0 : null;
}

export function formatDisplayedExitCost(input: {
  measuredGapPct?: number | null;
  jupiterImpactPct?: number | null;
}): string {
  const cost = displayedExitCostPct(input);
  return cost === null ? CANT_CHECK_RIGHT_NOW : `${cost.toFixed(2)}%`;
}
