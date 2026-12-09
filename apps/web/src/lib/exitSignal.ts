export interface OhlcvCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TradeItem {
  txHash: string;
  kind: 'buy' | 'sell' | 'unknown';
  volumeUsd: number | null;
  priceUsd: number | null;
  timestamp: string;
  maker: string | null;
}

export interface ExitReality {
  available: boolean;
  tradeSizeUsd: 1000;
  exit1kUsd: number | null;
  exitSlippagePct: number | null;
  exitLossUsd: number | null;
  priceImpactPct: number | null;
  unavailableReason?: string;
}

export interface TokenAuditResponse {
  mint: string;
  found: boolean;
  pooled: boolean;
  token: {
    name: string | null;
    symbol: string | null;
    decimals: number | null;
    imageUrl: string | null;
    priceUsd: number | null;
    fdvUsd: number | null;
    marketCapUsd: number | null;
    volume24hUsd: number | null;
    priceChange24hPct: number | null;
    coingeckoCoinId: string | null;
  } | null;
  primaryPool: {
    address: string;
    name: string;
    dexId: string | null;
    reserveUsd: number | null;
    volume24hUsd: number | null;
    priceUsd: number | null;
    priceChange24hPct: number | null;
  } | null;
  ohlcvHourly: {
    available: boolean;
    candles: OhlcvCandle[];
  };
  recentTrades?: {
    available: boolean;
    trades: TradeItem[];
  };
  exitReality: ExitReality;
  dataSource: 'coingecko_pro' | 'coingecko_demo' | 'geckoterminal_public';
  cached: boolean;
  fetchedAt: string;
  warnings?: string[];
}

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
}

const THIN_LIQUIDITY_USD_THRESHOLD = 25_000;
const HIGH_SLIPPAGE_PCT_THRESHOLD = 5;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Deterministic exit timing verdict mirroring Hindsight mobile & @tapcheck/shared.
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
      rangePositionPct = Math.round(Math.min(100, Math.max(0, rawPct)));
    }
  }

  const absSlip =
    typeof input.exit1kSlippagePct === 'number' && Number.isFinite(input.exit1kSlippagePct)
      ? Math.abs(input.exit1kSlippagePct)
      : null;

  const estimatedKeep1kUsd =
    absSlip !== null ? Number(Math.max(0, 1000 * (1 - absSlip / 100)).toFixed(2)) : null;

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
      ? `with ~$${estimatedKeep1kUsd.toFixed(0)} kept per $1,000 sold`
      : 'with live $1,000 exit quote pending';

  let verdict: ExitTimingVerdict;
  let shortBadge: ExitTimingShortBadge;
  let headline: string;
  let reason: string;

  if (isThinLiquidity) {
    verdict = 'THIN_LIQUIDITY_EXIT';
    shortBadge = 'SPLIT SELL';
    headline = 'Thin pool — split your sell';
    reason = `Spot sits at ${rangePositionPct}% of its 24h range in thinner liquidity ${keepPhrase}.`;
  } else if (rangePositionPct >= 75) {
    verdict = 'TAKE_PROFIT_ZONE';
    shortBadge = 'SELL ZONE';
    headline = 'Near today’s peak — consider taking profit';
    reason = `Spot sits at ${rangePositionPct}% of its 24h range near the high ${keepPhrase}.`;
  } else if (rangePositionPct <= 25) {
    verdict = 'HOLD_NEAR_DIP';
    shortBadge = 'HOLD DIP';
    headline = 'Near today’s low — hold or set a bounce target';
    reason = `Spot sits at ${rangePositionPct}% of its 24h range near the dip ${keepPhrase}.`;
  } else {
    verdict = 'BALANCED_HOLD';
    shortBadge = 'SET TARGET';
    headline = 'Mid-range — drag your sell target rail';
    reason = `Spot sits at ${rangePositionPct}% of its 24h range ${keepPhrase}.`;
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
  };
}

export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Builds a smooth Catmull-Rom cubic Bezier line path and matching closed area path.
 */
export function buildSmoothChartPaths(
  points: readonly ChartPoint[],
  baselineY: number,
): { linePath: string; areaPath: string } {
  if (points.length === 0) {
    return { linePath: '', areaPath: '' };
  }
  if (points.length === 1) {
    const p = points[0];
    return {
      linePath: `M ${p.x.toFixed(2)} ${p.y.toFixed(2)}`,
      areaPath: `M ${p.x.toFixed(2)} ${p.y.toFixed(2)} L ${p.x.toFixed(2)} ${baselineY.toFixed(2)} Z`,
    };
  }

  let line = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    line += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const area = `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;

  return { linePath: line, areaPath: area };
}
