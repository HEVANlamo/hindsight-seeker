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

  let minLow = Infinity;
  let maxHigh = -Infinity;
  let hasCandleRange = false;
  if (Array.isArray(input.candles24h)) {
    for (const candle of input.candles24h) {
      if (!candle) continue;
      let cLow = Infinity;
      let cHigh = -Infinity;
      for (const field of [candle.low, candle.high, candle.close]) {
        if (isPositiveFinite(field)) {
          if (field < cLow) cLow = field;
          if (field > cHigh) cHigh = field;
        }
      }
      if (Number.isFinite(cLow) && Number.isFinite(cHigh)) {
        hasCandleRange = true;
        if (cLow < minLow) minLow = cLow;
        if (cHigh > maxHigh) maxHigh = cHigh;
      }
    }
  }

  const low24hUsd = hasCandleRange ? minLow : validPrice;
  const high24hUsd = hasCandleRange ? maxHigh : validPrice;

  let rangePositionPct = 50;
  if (validPrice !== null && low24hUsd !== null && high24hUsd !== null) {
    const range = high24hUsd - low24hUsd;
    if (range > 0) {
      const rawPct = ((validPrice - low24hUsd) / range) * 100;
      const clamped = Math.min(100, Math.max(0, rawPct));
      if (Number.isFinite(clamped)) {
        rangePositionPct = Math.round(clamped);
      }
    }
  }

  const positiveSlip =
    typeof input.exit1kSlippagePct === 'number' && Number.isFinite(input.exit1kSlippagePct)
      ? Math.max(0, input.exit1kSlippagePct)
      : null;

  const estimatedKeep1kUsd =
    positiveSlip !== null ? Number(Math.max(0, 1000 * (1 - positiveSlip / 100)).toFixed(2)) : null;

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
    (positiveSlip !== null && positiveSlip >= HIGH_SLIPPAGE_PCT_THRESHOLD) ||
    (validLiquidity !== null && validLiquidity < THIN_LIQUIDITY_USD_THRESHOLD);

  const estReceive =
    estimatedKeep1kUsd !== null
      ? `Est. receive $${estimatedKeep1kUsd.toFixed(0)} / $1k`
      : '$1k exit quote unavailable';

  let verdict: ExitTimingVerdict;
  let shortBadge: ExitTimingShortBadge;
  let headline: string;
  let reason: string;

  if (isThinLiquidity) {
    verdict = 'THIN_LIQUIDITY_EXIT';
    shortBadge = 'SPLIT SELL';
    headline = 'Thin Liquidity · Split Exit';
    reason = `${rangePositionPct}% of 24h range · ${estReceive} · Split size into smaller clips.`;
  } else if (rangePositionPct >= 75) {
    verdict = 'TAKE_PROFIT_ZONE';
    shortBadge = 'SELL ZONE';
    headline = 'Take-Profit Zone';
    reason = `${rangePositionPct}% of 24h range · ${estReceive} · Trim or take profit near highs.`;
  } else if (rangePositionPct <= 25) {
    verdict = 'HOLD_NEAR_DIP';
    shortBadge = 'HOLD DIP';
    headline = 'Hold · Near 24h Low';
    reason = `${rangePositionPct}% of 24h range · ${estReceive} · Hold near support or guard stop.`;
  } else {
    verdict = 'BALANCED_HOLD';
    shortBadge = 'SET TARGET';
    headline = 'Mid-Range · Set Target';
    reason = `${rangePositionPct}% of 24h range · ${estReceive} · Set target and stop levels.`;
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
