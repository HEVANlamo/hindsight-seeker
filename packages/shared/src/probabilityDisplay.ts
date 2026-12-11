/**
 * Display-only probability formatting.
 * Never feeds the model, verdict thresholds, or liquidityCliffRatio inputs.
 * Rounds DOWN to 5% steps; nonzero raw never shows 0% or 100%; the shown value
 * never sits above a verdict threshold that the raw value has not reached.
 */

/** Verdict thresholds (percent) used by computeEnsembleExitForecast / positionPlan. */
export const VERDICT_PROBABILITY_THRESHOLDS: readonly number[] = [
  35, 42, 45, 48, 50, 52, 54, 55, 58, 60, 62, 66,
];

export const PROBABILITY_DISPLAY_STEP_PCT = 5;

export function displayProbabilityPct(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return null;
  }
  const clamped = Math.min(100, Math.max(0, raw));
  let shown = Math.floor(clamped / PROBABILITY_DISPLAY_STEP_PCT) * PROBABILITY_DISPLAY_STEP_PCT;
  if (clamped > 0 && shown <= 0) {
    shown = PROBABILITY_DISPLAY_STEP_PCT;
  }
  if (clamped > 0 && shown >= 100) {
    shown = 100 - PROBABILITY_DISPLAY_STEP_PCT;
  }
  for (const threshold of VERDICT_PROBABILITY_THRESHOLDS) {
    while (shown >= threshold && clamped < threshold && shown > PROBABILITY_DISPLAY_STEP_PCT) {
      shown -= PROBABILITY_DISPLAY_STEP_PCT;
    }
  }
  return shown;
}

export function formatDisplayProbability(
  raw: number | null | undefined,
  fallback = '--',
): string {
  const shown = displayProbabilityPct(raw);
  return shown === null ? fallback : `${shown}%`;
}

/** Exact value for the judge drawer. */
export function formatExactProbability(raw: number | null | undefined, fallback = '--'): string {
  return raw === null || raw === undefined || !Number.isFinite(raw)
    ? fallback
    : `${raw.toFixed(1)}%`;
}

/**
 * Rewrites raw model percentages inside generated copy such as
 * "68.3% 24h 5%+ dip chance" or "(62% dip / 51% rise)" to the 5% display step.
 */
export function floorProbabilitiesInText(text: string): string {
  return text.replace(
    /(\d+(?:\.\d+)?)%(?=\s+(?:24h\b|dip\b|rise\b|chance\b|pullback\b|drop\b|downside\b|upside\b|odds\b|risk\b))/g,
    (_match, value: string) => `${displayProbabilityPct(Number(value)) ?? value}%`,
  );
}
