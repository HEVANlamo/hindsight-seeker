import { computeTradePressure } from './orderflow';
import type { OhlcvCandle, TradeItem } from './schemas';

export type ExitTimingVerdict =
  | 'TAKE_PROFIT_ZONE'
  | 'HOLD_NEAR_DIP'
  | 'THIN_LIQUIDITY_EXIT'
  | 'BALANCED_HOLD';

export type ExitTimingShortBadge =
  | 'SELL ZONE'
  | 'HOLD DIP'
  | 'SPLIT SELL'
  | 'SET TARGET';

export interface ExitTimingSignalInput {
  priceUsd: number | null;
  candles24h: readonly OhlcvCandle[];
  liquidityUsd: number | null;
  exit1kSlippagePct: number | null;
  recentTrades?: readonly TradeItem[];
}

export interface ExitTimingSignal {
  verdict: ExitTimingVerdict;
  shortBadge: ExitTimingShortBadge;
  headline: string;
  reason: string;
  rangePositionPct: number;
  low24hUsd: number | null;
  high24hUsd: number | null;
  suggestedTakeProfitUsd: number | null;
  suggestedStopAlertUsd: number | null;
  estimatedKeep1kUsd: number | null;
  buyPressurePct: number | null;
}

const THIN_LIQUIDITY_USD_THRESHOLD = 25_000;
const HIGH_SLIPPAGE_PCT_THRESHOLD = 5;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Computes a deterministic plain-English exit timing verdict from 24h range position,
 * pool liquidity / $1,000 exit slippage, and recent DEX buy pressure.
 */
export function computeExitTimingSignal(input: ExitTimingSignalInput): ExitTimingSignal {
  const validPrice = isPositiveFinite(input.priceUsd) ? input.priceUsd : null;

  const lowCandidates: number[] = [];
  const highCandidates: number[] = [];
  if (Array.isArray(input.candles24h)) {
    for (const candle of input.candles24h) {
      if (!candle) continue;
      if (isPositiveFinite(candle.low)) {
        lowCandidates.push(candle.low);
      } else if (isPositiveFinite(candle.close)) {
        lowCandidates.push(candle.close);
      }
      if (isPositiveFinite(candle.high)) {
        highCandidates.push(candle.high);
      } else if (isPositiveFinite(candle.close)) {
        highCandidates.push(candle.close);
      }
    }
  }

  const low24hUsd = lowCandidates.length > 0 ? Math.min(...lowCandidates) : validPrice;
  const high24hUsd = highCandidates.length > 0 ? Math.max(...highCandidates) : validPrice;

  let rangePositionPct = 50;
  if (validPrice !== null && low24hUsd !== null && high24hUsd !== null) {
    const range = high24hUsd - low24hUsd;
    if (range > 0) {
      const rawPct = ((validPrice - low24hUsd) / range) * 100;
      const clamped = Math.min(100, Math.max(0, rawPct));
      rangePositionPct = Math.round(clamped);
    }
  }

  const absSlip =
    typeof input.exit1kSlippagePct === 'number' && Number.isFinite(input.exit1kSlippagePct)
      ? Math.abs(input.exit1kSlippagePct)
      : null;

  const estimatedKeep1kUsd =
    absSlip !== null ? Number(Math.max(0, 1000 * (1 - absSlip / 100)).toFixed(2)) : null;

  const buyPressure = input.recentTrades ? computeTradePressure(input.recentTrades) : null;
  const buyPressurePct = buyPressure?.available ? buyPressure.buyRatioPct : null;

  const suggestedTakeProfitUsd =
    validPrice !== null ? Math.max(high24hUsd ?? validPrice, validPrice * 1.08) : null;
  const suggestedStopAlertUsd = validPrice !== null ? validPrice * 0.94 : null;

  const validLiquidity =
    typeof input.liquidityUsd === 'number' && Number.isFinite(input.liquidityUsd)
      ? input.liquidityUsd
      : null;

  const isThinLiquidity =
    (absSlip !== null && absSlip >= HIGH_SLIPPAGE_PCT_THRESHOLD) ||
    (validLiquidity !== null && validLiquidity < THIN_LIQUIDITY_USD_THRESHOLD);

  const keepPhrase =
    estimatedKeep1kUsd !== null
      ? `with $${estimatedKeep1kUsd.toFixed(0)} kept per $1,000 sold`
      : 'with $1,000 exit quote unavailable';

  let verdict: ExitTimingVerdict;
  let shortBadge: ExitTimingShortBadge;
  let headline: string;
  let reason: string;

  if (isThinLiquidity) {
    verdict = 'THIN_LIQUIDITY_EXIT';
    shortBadge = 'SPLIT SELL';
    headline = 'Thin Pool — Split Your Sell';
    reason = `Thin pool at ${rangePositionPct}% of today's range (${keepPhrase}) — split your sell into smaller clips to protect proceeds.`;
  } else if (rangePositionPct >= 75) {
    verdict = 'TAKE_PROFIT_ZONE';
    shortBadge = 'SELL ZONE';
    headline = 'Good Zone to Take Profit';
    reason = `Near today's high (${rangePositionPct}% of 24h range, ${keepPhrase}) — strong spot to lock in profit or trim size.`;
  } else if (rangePositionPct <= 25) {
    verdict = 'HOLD_NEAR_DIP';
    shortBadge = 'HOLD DIP';
    headline = "Hold — Near Today's Low";
    reason = `Near today's low (${rangePositionPct}% of 24h range, ${keepPhrase}) — hold for a bounce or guard below your stop.`;
  } else {
    verdict = 'BALANCED_HOLD';
    shortBadge = 'SET TARGET';
    headline = 'Balanced — Set Your Sell Target';
    reason = `Mid-range at ${rangePositionPct}% of today's range (${keepPhrase}) — wait for a cleaner setup or set TP/SL alerts.`;
  }

  return {
    verdict,
    shortBadge,
    headline,
    reason,
    rangePositionPct,
    low24hUsd,
    high24hUsd,
    suggestedTakeProfitUsd,
    suggestedStopAlertUsd,
    estimatedKeep1kUsd,
    buyPressurePct,
  };
}
