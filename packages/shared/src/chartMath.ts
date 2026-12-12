import type {
  EnsembleAction,
  KeyPriceLevels,
  OhlcvCandle,
  TokenCausalSignal,
  TradingVerdict,
} from './schemas';

export type ChartTimeframe = '24H' | '7D' | '30D';

export interface ChartCandle extends OhlcvCandle {
  bullish: boolean;
}

export interface ChartLinePoint {
  timestamp: number;
  value: number;
}

export interface ChartLevelLine {
  priceUsd: number;
  kind: 'support' | 'resistance';
  touches: number;
}

export interface ChartZoneBands {
  buyZoneLowUsd: number;
  buyZoneHighUsd: number;
  priceTargetUsd: number;
  riskFloorUsd: number;
}

export interface ChartOverlayMarker {
  timestamp: number;
  priceUsd: number;
  side: 'buy' | 'sell';
  verdict: TradingVerdict;
  outcome24hPct?: number;
}

export interface ChartSeriesInput {
  timeframe: ChartTimeframe;
  ohlcvHourly: readonly OhlcvCandle[];
  ohlcvDaily?: readonly OhlcvCandle[];
  keyLevels?: KeyPriceLevels | null;
  historicalSignals?: readonly TokenCausalSignal[];
}

export interface ChartSeriesResult {
  timeframe: ChartTimeframe;
  candles: ChartCandle[];
  trendLines: {
    fastPeriod: number;
    slowPeriod: number;
    fast: ChartLinePoint[];
    slow: ChartLinePoint[];
  };
  supportResistance: ChartLevelLine[];
  zoneBands: ChartZoneBands | null;
  pastSignals: ChartOverlayMarker[];
  maxVolume: number;
  priceMin: number;
  priceMax: number;
  firstClose: number | null;
  lastClose: number | null;
  periodChangePct: number | null;
}

function normalizeAndSortCandles(candles: readonly OhlcvCandle[] | undefined): OhlcvCandle[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const byTs = new Map<number, OhlcvCandle>();
  for (const c of candles) {
    if (
      !c ||
      !Number.isFinite(c.timestamp) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const ts = Math.trunc(c.timestamp);
    const volume =
      typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: Math.max(c.high, c.open, c.close),
      low: Math.min(c.low, c.open, c.close),
      close: c.close,
      volume,
    });
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function aggregateHourlyToDaily(hourly: readonly OhlcvCandle[]): OhlcvCandle[] {
  if (hourly.length === 0) return [];
  const byDay = new Map<number, OhlcvCandle>();
  for (const c of hourly) {
    const dayTs = Math.floor(c.timestamp / 86400) * 86400;
    const existing = byDay.get(dayTs);
    if (!existing) {
      byDay.set(dayTs, {
        timestamp: dayTs,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return Array.from(byDay.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function computeEma(candles: readonly OhlcvCandle[], period: number): number[] {
  if (candles.length === 0) return [];
  const alpha = 2 / (period + 1);
  const out = new Array<number>(candles.length);
  out[0] = candles[0].close;
  for (let i = 1; i < candles.length; i += 1) {
    out[i] = alpha * candles[i].close + (1 - alpha) * out[i - 1];
  }
  return out;
}

function clusterPivotLevels(
  candidates: Array<{ priceUsd: number }>,
  kind: 'support' | 'resistance',
  maxLevels = 2,
): ChartLevelLine[] {
  if (candidates.length === 0) return [];
  const sorted = [...candidates].sort((a, b) => a.priceUsd - b.priceUsd);
  const clusters: Array<{ sum: number; count: number; anchor: number }> = [];
  for (const item of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(item.priceUsd - last.anchor) / Math.max(last.anchor, 1e-12) <= 0.015) {
      last.sum += item.priceUsd;
      last.count += 1;
      last.anchor = last.sum / last.count;
    } else {
      clusters.push({ sum: item.priceUsd, count: 1, anchor: item.priceUsd });
    }
  }
  return clusters
    .sort((a, b) => b.count - a.count || (kind === 'support' ? a.anchor - b.anchor : b.anchor - a.anchor))
    .slice(0, maxLevels)
    .map((c) => ({
      priceUsd: c.anchor,
      kind,
      touches: c.count,
    }));
}

function computeSupportResistance(candles: readonly OhlcvCandle[]): ChartLevelLine[] {
  if (candles.length < 3) return [];
  const pivotLows: Array<{ priceUsd: number }> = [];
  const pivotHighs: Array<{ priceUsd: number }> = [];
  const win = candles.length >= 24 ? 2 : 1;

  for (let i = win; i < candles.length - win; i += 1) {
    const cur = candles[i];
    let isLow = true;
    let isHigh = true;
    for (let j = i - win; j <= i + win; j += 1) {
      if (j === i) continue;
      if (candles[j].low < cur.low) isLow = false;
      if (candles[j].high > cur.high) isHigh = false;
    }
    if (isLow) pivotLows.push({ priceUsd: cur.low });
    if (isHigh) pivotHighs.push({ priceUsd: cur.high });
  }

  let supports = clusterPivotLevels(pivotLows, 'support', 2);
  let resistances = clusterPivotLevels(pivotHighs, 'resistance', 2);

  if (supports.length === 0) {
    let minLow = candles[0].low;
    for (const c of candles) if (c.low < minLow) minLow = c.low;
    supports = [{ priceUsd: minLow, kind: 'support', touches: 1 }];
  }
  if (resistances.length === 0) {
    let maxHigh = candles[0].high;
    for (const c of candles) if (c.high > maxHigh) maxHigh = c.high;
    resistances = [{ priceUsd: maxHigh, kind: 'resistance', touches: 1 }];
  }

  return [...supports, ...resistances];
}

function resolveMarkerSideAndVerdict(
  sig: TokenCausalSignal,
): { side: 'buy' | 'sell'; verdict: TradingVerdict } | null {
  if (sig.verdict === 'STRONG_BUY' || sig.verdict === 'BUY') {
    return { side: 'buy', verdict: sig.verdict };
  }
  if (sig.verdict === 'SELL' || sig.verdict === 'AVOID') {
    return { side: 'sell', verdict: sig.verdict };
  }
  if (sig.verdict === 'WAIT') {
    return null;
  }

  const action: EnsembleAction = sig.action;
  if (action === 'HOLD') return { side: 'buy', verdict: 'BUY' };
  if (action === 'STOP_LOSS_RISK') return { side: 'sell', verdict: 'AVOID' };
  if (action === 'TAKE_PROFIT' || action === 'SCALE_OUT') {
    return { side: 'sell', verdict: 'SELL' };
  }
  return null;
}

/**
 * Shared OHLCV chart series, trend moving averages, swing support/resistance,
 * verdict price bands, and strictly causal past signal markers for Web & Mobile.
 */
export function computeChartSeries(input: ChartSeriesInput): ChartSeriesResult {
  const hourly = normalizeAndSortCandles(input.ohlcvHourly);
  const dailyRaw = normalizeAndSortCandles(input.ohlcvDaily);
  const daily = dailyRaw.length >= 5 ? dailyRaw : aggregateHourlyToDaily(hourly);

  let fullSource: OhlcvCandle[];
  let windowSize: number;
  let fastPeriod: number;
  let slowPeriod: number;

  if (input.timeframe === '24H') {
    fullSource = hourly;
    windowSize = 24;
    fastPeriod = 9;
    slowPeriod = 21;
  } else if (input.timeframe === '7D') {
    fullSource = hourly;
    windowSize = 168;
    fastPeriod = 9;
    slowPeriod = 21;
  } else {
    fullSource = daily;
    windowSize = 30;
    fastPeriod = 7;
    slowPeriod = 20;
  }

  const startIdx = Math.max(0, fullSource.length - windowSize);
  const windowedRaw = fullSource.slice(startIdx);
  const candles: ChartCandle[] = windowedRaw.map((c) => ({
    ...c,
    bullish: c.close >= c.open,
  }));

  const fastFull = computeEma(fullSource, fastPeriod);
  const slowFull = computeEma(fullSource, slowPeriod);
  const fastPoints: ChartLinePoint[] = [];
  const slowPoints: ChartLinePoint[] = [];
  for (let i = startIdx; i < fullSource.length; i += 1) {
    fastPoints.push({ timestamp: fullSource[i].timestamp, value: fastFull[i] });
    slowPoints.push({ timestamp: fullSource[i].timestamp, value: slowFull[i] });
  }

  const supportResistance = computeSupportResistance(candles);

  let zoneBands: ChartZoneBands | null = null;
  if (
    input.keyLevels &&
    Number.isFinite(input.keyLevels.buyZoneLowUsd) &&
    Number.isFinite(input.keyLevels.buyZoneHighUsd) &&
    Number.isFinite(input.keyLevels.priceTargetUsd) &&
    Number.isFinite(input.keyLevels.riskFloorUsd) &&
    input.keyLevels.buyZoneLowUsd > 0 &&
    input.keyLevels.buyZoneHighUsd > 0 &&
    input.keyLevels.priceTargetUsd > 0 &&
    input.keyLevels.riskFloorUsd > 0
  ) {
    zoneBands = {
      buyZoneLowUsd: input.keyLevels.buyZoneLowUsd,
      buyZoneHighUsd: input.keyLevels.buyZoneHighUsd,
      priceTargetUsd: input.keyLevels.priceTargetUsd,
      riskFloorUsd: input.keyLevels.riskFloorUsd,
    };
  }

  const pastSignals: ChartOverlayMarker[] = [];
  if (candles.length > 0 && Array.isArray(input.historicalSignals) && input.historicalSignals.length > 0) {
    const firstTs = candles[0].timestamp;
    const lastTs = candles[candles.length - 1].timestamp;
    const bucketStepSec = input.timeframe === '30D' ? 86400 : 3600;
    const seenBarTs = new Set<number>();

    const sortedSignals = [...input.historicalSignals]
      .filter(
        (s) =>
          s &&
          Number.isFinite(s.timestamp) &&
          Number.isFinite(s.entryPriceUsd) &&
          s.entryPriceUsd > 0 &&
          s.timestamp >= firstTs &&
          s.timestamp <= lastTs,
      )
      .sort((a, b) => a.timestamp - b.timestamp);

    for (const sig of sortedSignals) {
      const resolved = resolveMarkerSideAndVerdict(sig);
      if (!resolved) continue;
      const barTs = Math.floor(sig.timestamp / bucketStepSec) * bucketStepSec;
      if (seenBarTs.has(barTs)) continue;
      seenBarTs.add(barTs);
      pastSignals.push({
        timestamp: sig.timestamp,
        priceUsd: sig.entryPriceUsd,
        side: resolved.side,
        verdict: resolved.verdict,
        ...(typeof sig.outcome24hPct === 'number' && Number.isFinite(sig.outcome24hPct)
          ? { outcome24hPct: sig.outcome24hPct }
          : {}),
      });
    }
  }

  let maxVolume = 0;
  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const c of candles) {
    if (c.volume > maxVolume) maxVolume = c.volume;
    if (c.low < priceMin) priceMin = c.low;
    if (c.high > priceMax) priceMax = c.high;
  }
  if (!Number.isFinite(priceMin) || !Number.isFinite(priceMax)) {
    priceMin = 0;
    priceMax = 0;
  }

  const firstClose = candles.length > 0 ? candles[0].close : null;
  const lastClose = candles.length > 0 ? candles[candles.length - 1].close : null;
  const periodChangePct =
    firstClose !== null && lastClose !== null && firstClose > 0
      ? Number((((lastClose - firstClose) / firstClose) * 100).toFixed(2))
      : null;

  return {
    timeframe: input.timeframe,
    candles,
    trendLines: {
      fastPeriod,
      slowPeriod,
      fast: fastPoints,
      slow: slowPoints,
    },
    supportResistance,
    zoneBands,
    pastSignals,
    maxVolume,
    priceMin,
    priceMax,
    firstClose,
    lastClose,
    periodChangePct,
  };
}
