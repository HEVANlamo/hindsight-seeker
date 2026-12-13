import type { OhlcvCandle } from './schemas';

export const TRAIN_INDICATOR_ALGO_VERSION = 'v1';

export interface TrainIndicatorCustomParams {
  smaPeriod?: number;
  rsiPeriod?: number;
  atrPeriod?: number;
  bollingerPeriod?: number;
  bollingerStdDev?: number;
  volumeMaPeriod?: number;
}

export const DEFAULT_TRAIN_INDICATOR_PARAMS: Required<TrainIndicatorCustomParams> = {
  smaPeriod: 20,
  rsiPeriod: 14,
  atrPeriod: 14,
  bollingerPeriod: 20,
  bollingerStdDev: 2,
  volumeMaPeriod: 20,
};

export interface TrainPrecomputedIndicators {
  version: string;
  source: 'precomputed_cache' | 'computed_full_series';
  warmupCandlesUsed: number;
  ema: {
    '9': (number | null)[];
    '20': (number | null)[];
    '50': (number | null)[];
    '200': (number | null)[];
  };
  sma: {
    '20': (number | null)[];
    '50': (number | null)[];
    '200': (number | null)[];
  };
  vwap: { available: boolean; values: (number | null)[] };
  rsi14: (number | null)[];
  macd: {
    macd: (number | null)[];
    signal: (number | null)[];
    histogram: (number | null)[];
  };
  stochRsi: { k: (number | null)[]; d: (number | null)[] };
  bollinger: {
    upper: (number | null)[];
    middle: (number | null)[];
    lower: (number | null)[];
  };
  atr14: (number | null)[];
  volume: {
    hasVolume: boolean;
    volumeMa20: (number | null)[];
    rvol: (number | null)[];
    spikeFlags: boolean[];
    latestVolume: number | null;
    latestVolumeMa: number | null;
    latestRvol: number | null;
    rvolClassification: RvolClassification;
    volumeTrend: VolumeTrend;
  };
}

export interface FullSeriesPrecomputedIndicators {
  version: string;
  timestamps: number[];
  candleCount: number;
  params: Required<TrainIndicatorCustomParams>;
  ema: {
    '9': (number | null)[];
    '20': (number | null)[];
    '50': (number | null)[];
    '200': (number | null)[];
  };
  sma: {
    '20': (number | null)[];
    '50': (number | null)[];
    '200': (number | null)[];
  };
  customSma?: (number | null)[];
  vwap: {
    values: (number | null)[];
  };
  rsi14: (number | null)[];
  macd: {
    macd: (number | null)[];
    signal: (number | null)[];
    histogram: (number | null)[];
  };
  stochRsi: {
    k: (number | null)[];
    d: (number | null)[];
  };
  bollinger: {
    upper: (number | null)[];
    middle: (number | null)[];
    lower: (number | null)[];
  };
  atr14: (number | null)[];
  volume: {
    volumes: (number | null)[];
    firstPositiveVolumeIdx: number;
    volumeMa20: (number | null)[];
    rvol: (number | null)[];
    spikeFlags: boolean[];
  };
}

export interface VwapSeriesResult {
  values: (number | null)[];
  available: boolean;
  latest: number | null;
}

export interface MacdSeriesResult {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
}

export interface StochRsiSeriesResult {
  k: (number | null)[];
  d: (number | null)[];
}

export interface BollingerBandsResult {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
}

export type RvolClassification =
  | 'Very Low Volume'
  | 'Low Volume'
  | 'Normal Volume'
  | 'High Volume'
  | 'Very High Volume'
  | 'Insufficient Data';

export type VolumeTrend =
  | 'Above Average'
  | 'Near Average'
  | 'Below Average'
  | 'Insufficient Data';

export interface VolumeAnalyticsResult {
  hasVolumeData: boolean;
  volumeMa: (number | null)[];
  rvolSeries: (number | null)[];
  latestVolume: number | null;
  latestRvol: number | null;
  rvolClassification: RvolClassification;
  volumeTrend: VolumeTrend;
  spikeIndices: number[];
}

function makeNullArray(length: number): (number | null)[] {
  return new Array<number | null>(length).fill(null);
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Computes a strictly causal Exponential Moving Average (EMA) over closing prices.
 * Returns `null` for indices `< period - 1` or when any value in the seed/step is non-finite.
 */
export function computeEmaSeries(
  candles: readonly OhlcvCandle[],
  period: number,
): (number | null)[] {
  const n = candles.length;
  if (n === 0) return [];
  if (!Number.isInteger(period) || period < 1) {
    return makeNullArray(n);
  }

  const out = makeNullArray(n);
  if (n < period) {
    return out;
  }

  let seedSum = 0;
  for (let i = 0; i < period; i += 1) {
    const close = candles[i]?.close;
    if (typeof close !== 'number' || !Number.isFinite(close)) {
      return out;
    }
    seedSum += close;
  }

  let prevEma = seedSum / period;
  out[period - 1] = prevEma;
  const alpha = 2 / (period + 1);

  for (let i = period; i < n; i += 1) {
    const close = candles[i]?.close;
    if (typeof close !== 'number' || !Number.isFinite(close)) {
      return out;
    }
    prevEma = alpha * close + (1 - alpha) * prevEma;
    out[i] = prevEma;
  }

  return out;
}

/**
 * Convenience helper to compute multiple causal EMA series at once (e.g. [9, 20, 50, 200]).
 */
export function computeMultiEmaSeries(
  candles: readonly OhlcvCandle[],
  periods: readonly number[],
): Record<number, (number | null)[]> {
  const out: Record<number, (number | null)[]> = {};
  for (const period of periods) {
    out[period] = computeEmaSeries(candles, period);
  }
  return out;
}

/**
 * Computes a strictly causal Simple Moving Average (SMA) over closing prices.
 * Returns `null` for indices `< period - 1`.
 */
export function computeSmaSeries(
  candles: readonly OhlcvCandle[],
  period: number,
): (number | null)[] {
  const n = candles.length;
  if (n === 0) return [];
  if (!Number.isInteger(period) || period < 1) {
    return makeNullArray(n);
  }

  const out = makeNullArray(n);
  if (n < period) {
    return out;
  }

  for (let i = period - 1; i < n; i += 1) {
    let sum = 0;
    let valid = true;
    for (let j = i - period + 1; j <= i; j += 1) {
      const close = candles[j]?.close;
      if (typeof close !== 'number' || !Number.isFinite(close)) {
        valid = false;
        break;
      }
      sum += close;
    }
    out[i] = valid ? sum / period : null;
  }

  return out;
}

/**
 * Computes a strictly causal cumulative Volume-Weighted Average Price (VWAP).
 * Only valid when cumulative volume > 0; returns all `null` and `available: false`
 * if volume data is missing or all-zero.
 */
export function computeVwapSeries(candles: readonly OhlcvCandle[]): VwapSeriesResult {
  const n = candles.length;
  if (n === 0) {
    return { values: [], available: false, latest: null };
  }

  const values = makeNullArray(n);
  let cumPv = 0;
  let cumVol = 0;

  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    if (
      c &&
      typeof c.high === 'number' &&
      Number.isFinite(c.high) &&
      typeof c.low === 'number' &&
      Number.isFinite(c.low) &&
      typeof c.close === 'number' &&
      Number.isFinite(c.close) &&
      isFinitePositive(c.volume)
    ) {
      const typicalPrice = (c.high + c.low + c.close) / 3;
      cumPv += typicalPrice * c.volume;
      cumVol += c.volume;
    }
    values[i] = cumVol > 0 ? cumPv / cumVol : null;
  }

  const available = cumVol > 0;
  const latest = available ? values[n - 1] ?? null : null;
  return {
    values: available ? values : makeNullArray(n),
    available,
    latest,
  };
}

/**
 * Computes strictly causal Relative Strength Index (RSI) using Wilder's smoothing.
 * Returns all `null` when `candles.length < period + 1`.
 */
export function computeRsiSeries(
  candles: readonly OhlcvCandle[],
  period = 14,
): (number | null)[] {
  const n = candles.length;
  if (n === 0) return [];
  if (!Number.isInteger(period) || period < 1 || n < period + 1) {
    return makeNullArray(n);
  }

  const out = makeNullArray(n);

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const prev = candles[i - 1]?.close;
    const curr = candles[i]?.close;
    if (
      typeof prev !== 'number' ||
      !Number.isFinite(prev) ||
      typeof curr !== 'number' ||
      !Number.isFinite(curr)
    ) {
      return out;
    }
    const delta = curr - prev;
    if (delta > 0) gainSum += delta;
    else if (delta < 0) lossSum += -delta;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const toRsi = (g: number, l: number): number => {
    if (l === 0 && g === 0) return 50;
    if (l === 0) return 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  out[period] = toRsi(avgGain, avgLoss);

  for (let i = period + 1; i < n; i += 1) {
    const prev = candles[i - 1]?.close;
    const curr = candles[i]?.close;
    if (
      typeof prev !== 'number' ||
      !Number.isFinite(prev) ||
      typeof curr !== 'number' ||
      !Number.isFinite(curr)
    ) {
      return out;
    }
    const delta = curr - prev;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = toRsi(avgGain, avgLoss);
  }

  return out;
}

function computeCausalEmaOverNullable(
  series: readonly (number | null)[],
  period: number,
): (number | null)[] {
  const n = series.length;
  const out = makeNullArray(n);
  if (!Number.isInteger(period) || period < 1 || n === 0) {
    return out;
  }

  // Gather contiguous non-null values starting from the first valid index
  const validIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const val = series[i];
    if (typeof val === 'number' && Number.isFinite(val)) {
      validIndices.push(i);
    } else if (validIndices.length > 0) {
      // Gap after values started; stop so we never bridge gaps
      break;
    }
  }

  if (validIndices.length < period) {
    return out;
  }

  let seedSum = 0;
  for (let k = 0; k < period; k += 1) {
    seedSum += series[validIndices[k]] as number;
  }

  let prevEma = seedSum / period;
  out[validIndices[period - 1]] = prevEma;
  const alpha = 2 / (period + 1);

  for (let k = period; k < validIndices.length; k += 1) {
    const idx = validIndices[k];
    const val = series[idx] as number;
    prevEma = alpha * val + (1 - alpha) * prevEma;
    out[idx] = prevEma;
  }

  return out;
}

function computeCausalSmaOverNullable(
  series: readonly (number | null)[],
  period: number,
): (number | null)[] {
  const n = series.length;
  const out = makeNullArray(n);
  if (!Number.isInteger(period) || period < 1 || n < period) {
    return out;
  }

  for (let i = period - 1; i < n; i += 1) {
    let sum = 0;
    let valid = true;
    for (let j = i - period + 1; j <= i; j += 1) {
      const v = series[j];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        valid = false;
        break;
      }
      sum += v;
    }
    out[i] = valid ? sum / period : null;
  }

  return out;
}

/**
 * Computes strictly causal MACD (`macd`, `signal`, `histogram`) series.
 */
export function computeMacdSeries(
  candles: readonly OhlcvCandle[],
  fast = 12,
  slow = 26,
  signal = 9,
): MacdSeriesResult {
  const n = candles.length;
  if (
    n === 0 ||
    !Number.isInteger(fast) ||
    !Number.isInteger(slow) ||
    !Number.isInteger(signal) ||
    fast < 1 ||
    slow <= fast ||
    signal < 1
  ) {
    return {
      macd: makeNullArray(n),
      signal: makeNullArray(n),
      histogram: makeNullArray(n),
    };
  }

  const emaFast = computeEmaSeries(candles, fast);
  const emaSlow = computeEmaSeries(candles, slow);
  const macd = makeNullArray(n);

  for (let i = 0; i < n; i += 1) {
    const f = emaFast[i];
    const s = emaSlow[i];
    if (f !== null && s !== null) {
      macd[i] = f - s;
    }
  }

  const signalLine = computeCausalEmaOverNullable(macd, signal);
  const histogram = makeNullArray(n);
  for (let i = 0; i < n; i += 1) {
    const m = macd[i];
    const sig = signalLine[i];
    if (m !== null && sig !== null) {
      histogram[i] = m - sig;
    }
  }

  return { macd, signal: signalLine, histogram };
}

/**
 * Computes strictly causal Stochastic RSI (`k`, `d`) in [0, 100].
 */
export function computeStochRsiSeries(
  candles: readonly OhlcvCandle[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
): StochRsiSeriesResult {
  const n = candles.length;
  if (
    n === 0 ||
    !Number.isInteger(rsiPeriod) ||
    !Number.isInteger(stochPeriod) ||
    !Number.isInteger(kSmooth) ||
    !Number.isInteger(dSmooth) ||
    rsiPeriod < 1 ||
    stochPeriod < 1 ||
    kSmooth < 1 ||
    dSmooth < 1
  ) {
    return { k: makeNullArray(n), d: makeNullArray(n) };
  }

  const rsi = computeRsiSeries(candles, rsiPeriod);
  const rawStoch = makeNullArray(n);

  for (let i = stochPeriod - 1; i < n; i += 1) {
    let minRsi = Infinity;
    let maxRsi = -Infinity;
    let valid = true;
    for (let j = i - stochPeriod + 1; j <= i; j += 1) {
      const val = rsi[j];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        valid = false;
        break;
      }
      if (val < minRsi) minRsi = val;
      if (val > maxRsi) maxRsi = val;
    }
    if (!valid) continue;

    const currentRsi = rsi[i] as number;
    if (maxRsi === minRsi) {
      rawStoch[i] = 50;
    } else {
      const pct = ((currentRsi - minRsi) / (maxRsi - minRsi)) * 100;
      rawStoch[i] = Math.max(0, Math.min(100, pct));
    }
  }

  const k = computeCausalSmaOverNullable(rawStoch, kSmooth);
  const d = computeCausalSmaOverNullable(k, dSmooth);
  return { k, d };
}

/**
 * Computes strictly causal Bollinger Bands (`upper`, `middle`, `lower`).
 */
export function computeBollingerBands(
  candles: readonly OhlcvCandle[],
  period = 20,
  stdDev = 2,
): BollingerBandsResult {
  const n = candles.length;
  if (
    n === 0 ||
    !Number.isInteger(period) ||
    period < 1 ||
    !Number.isFinite(stdDev) ||
    stdDev < 0
  ) {
    return {
      upper: makeNullArray(n),
      middle: makeNullArray(n),
      lower: makeNullArray(n),
    };
  }

  const upper = makeNullArray(n);
  const middle = makeNullArray(n);
  const lower = makeNullArray(n);

  if (n < period) {
    return { upper, middle, lower };
  }

  for (let i = period - 1; i < n; i += 1) {
    let sum = 0;
    let valid = true;
    for (let j = i - period + 1; j <= i; j += 1) {
      const close = candles[j]?.close;
      if (typeof close !== 'number' || !Number.isFinite(close)) {
        valid = false;
        break;
      }
      sum += close;
    }
    if (!valid) continue;

    const mean = sum / period;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const diff = candles[j].close - mean;
      sqSum += diff * diff;
    }
    const sd = Math.sqrt(sqSum / period);

    middle[i] = mean;
    upper[i] = mean + stdDev * sd;
    lower[i] = mean - stdDev * sd;
  }

  return { upper, middle, lower };
}

/**
 * Computes strictly causal Average True Range (ATR) using Wilder's smoothing.
 * Returns all `null` when `candles.length < period + 1`.
 */
export function computeAtrSeries(
  candles: readonly OhlcvCandle[],
  period = 14,
): (number | null)[] {
  const n = candles.length;
  if (n === 0) return [];
  if (!Number.isInteger(period) || period < 1 || n < period + 1) {
    return makeNullArray(n);
  }

  const out = makeNullArray(n);
  let trSum = 0;

  for (let i = 1; i <= period; i += 1) {
    const curr = candles[i];
    const prevClose = candles[i - 1]?.close;
    if (
      !curr ||
      typeof curr.high !== 'number' ||
      !Number.isFinite(curr.high) ||
      typeof curr.low !== 'number' ||
      !Number.isFinite(curr.low) ||
      typeof prevClose !== 'number' ||
      !Number.isFinite(prevClose)
    ) {
      return out;
    }
    trSum += Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose),
    );
  }

  let prevAtr = trSum / period;
  out[period] = prevAtr;

  for (let i = period + 1; i < n; i += 1) {
    const curr = candles[i];
    const prevClose = candles[i - 1]?.close;
    if (
      !curr ||
      typeof curr.high !== 'number' ||
      !Number.isFinite(curr.high) ||
      typeof curr.low !== 'number' ||
      !Number.isFinite(curr.low) ||
      typeof prevClose !== 'number' ||
      !Number.isFinite(prevClose)
    ) {
      break;
    }
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose),
    );
    prevAtr = (prevAtr * (period - 1) + tr) / period;
    out[i] = prevAtr;
  }

  return out;
}

/**
 * Classifies Relative Volume (RVOL) into 5 human-readable tiers or 'Insufficient Data'.
 */
export function classifyRvol(rvol: number | null): RvolClassification {
  if (typeof rvol !== 'number' || !Number.isFinite(rvol) || rvol < 0) {
    return 'Insufficient Data';
  }
  if (rvol < 0.5) return 'Very Low Volume';
  if (rvol < 0.8) return 'Low Volume';
  if (rvol < 1.3) return 'Normal Volume';
  if (rvol < 2.0) return 'High Volume';
  return 'Very High Volume';
}

/**
 * Classifies Volume Trend relative to trailing historical average.
 */
export function classifyVolumeTrend(rvol: number | null): VolumeTrend {
  if (typeof rvol !== 'number' || !Number.isFinite(rvol) || rvol < 0) {
    return 'Insufficient Data';
  }
  if (rvol >= 1.15) return 'Above Average';
  if (rvol <= 0.85) return 'Below Average';
  return 'Near Average';
}

/**
 * Computes strictly causal Volume MA, Relative Volume (RVOL), spike detection,
 * and market activity classification. Never fabricates liquidity or volume.
 */
export function computeVolumeAnalytics(
  candles: readonly OhlcvCandle[],
  maPeriod = 20,
): VolumeAnalyticsResult {
  const n = candles.length;
  if (n === 0 || !Number.isInteger(maPeriod) || maPeriod < 1) {
    return {
      hasVolumeData: false,
      volumeMa: makeNullArray(n),
      rvolSeries: makeNullArray(n),
      latestVolume: null,
      latestRvol: null,
      rvolClassification: 'Insufficient Data',
      volumeTrend: 'Insufficient Data',
      spikeIndices: [],
    };
  }

  const volumeMa = makeNullArray(n);
  const rvolSeries = makeNullArray(n);
  const spikeIndices: number[] = [];
  let seenPositiveVolume = false;

  for (let i = 0; i < n; i += 1) {
    const currVol = candles[i]?.volume;
    const validCurr = isFiniteNonNegative(currVol);
    if (isFinitePositive(currVol)) {
      seenPositiveVolume = true;
    }
    if (!seenPositiveVolume) {
      continue;
    }

    // Volume MA over [i - maPeriod + 1 .. i]
    if (i >= maPeriod - 1) {
      let sum = 0;
      let valid = true;
      for (let j = i - maPeriod + 1; j <= i; j += 1) {
        const v = candles[j]?.volume;
        if (!isFiniteNonNegative(v)) {
          valid = false;
          break;
        }
        sum += v;
      }
      if (valid) {
        const ma = sum / maPeriod;
        volumeMa[i] = ma;
        if (validCurr && ma > 0 && currVol >= 1.8 * ma) {
          spikeIndices.push(i);
        }
      }
    }

    // Strictly causal RVOL baseline using ONLY prior candles [max(0, i - maPeriod) .. i - 1]
    const minIndexForRvol = Math.max(1, maPeriod - 1);
    if (i >= minIndexForRvol && validCurr) {
      const start = Math.max(0, i - maPeriod);
      const count = i - start;
      if (count > 0) {
        let baselineSum = 0;
        let baselineValid = true;
        for (let j = start; j < i; j += 1) {
          const v = candles[j]?.volume;
          if (!isFiniteNonNegative(v)) {
            baselineValid = false;
            break;
          }
          baselineSum += v;
        }
        if (baselineValid) {
          const baselineAvg = baselineSum / count;
          rvolSeries[i] = baselineAvg > 0 ? currVol / baselineAvg : null;
        }
      }
    }
  }

  if (!seenPositiveVolume) {
    return {
      hasVolumeData: false,
      volumeMa: makeNullArray(n),
      rvolSeries: makeNullArray(n),
      latestVolume: null,
      latestRvol: null,
      rvolClassification: 'Insufficient Data',
      volumeTrend: 'Insufficient Data',
      spikeIndices: [],
    };
  }

  const rawLatestVol = candles[n - 1]?.volume;
  const latestVolume = isFiniteNonNegative(rawLatestVol) ? rawLatestVol : null;
  const latestRvol = rvolSeries[n - 1] ?? null;

  return {
    hasVolumeData: true,
    volumeMa,
    rvolSeries,
    latestVolume,
    latestRvol,
    rvolClassification: classifyRvol(latestRvol),
    volumeTrend: classifyVolumeTrend(latestRvol),
    spikeIndices,
  };
}

function normalizeIndicatorParams(
  raw?: TrainIndicatorCustomParams,
): Required<TrainIndicatorCustomParams> {
  const clampInt = (v: number | undefined, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
  const clampStd = (v: number | undefined, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= 5 ? v : fallback;

  return {
    smaPeriod: clampInt(raw?.smaPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.smaPeriod, 2, 200),
    rsiPeriod: clampInt(raw?.rsiPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.rsiPeriod, 2, 50),
    atrPeriod: clampInt(raw?.atrPeriod, DEFAULT_TRAIN_INDICATOR_PARAMS.atrPeriod, 2, 50),
    bollingerPeriod: clampInt(
      raw?.bollingerPeriod,
      DEFAULT_TRAIN_INDICATOR_PARAMS.bollingerPeriod,
      5,
      100,
    ),
    bollingerStdDev: clampStd(
      raw?.bollingerStdDev,
      DEFAULT_TRAIN_INDICATOR_PARAMS.bollingerStdDev,
    ),
    volumeMaPeriod: clampInt(
      raw?.volumeMaPeriod,
      DEFAULT_TRAIN_INDICATOR_PARAMS.volumeMaPeriod,
      3,
      100,
    ),
  };
}

/**
 * Precomputes all strictly causal technical indicators over the full contiguous
 * historical OHLCV series so long-horizon indicators (EMA 200, SMA 200, RSI 14,
 * MACD, ATR 14) receive genuine historical warm-up before round slicing.
 */
export function computeFullSeriesIndicators(
  candles: readonly OhlcvCandle[],
  customParams?: TrainIndicatorCustomParams,
): FullSeriesPrecomputedIndicators {
  const params = normalizeIndicatorParams(customParams);
  const timestamps = candles.map((c) => Math.trunc(c.timestamp));
  const emaMulti = computeMultiEmaSeries(candles, [9, 20, 50, 200]);
  const sma20 = computeSmaSeries(candles, 20);
  const sma50 = computeSmaSeries(candles, 50);
  const sma200 = computeSmaSeries(candles, 200);
  const customSma =
    params.smaPeriod !== 20 ? computeSmaSeries(candles, params.smaPeriod) : undefined;
  const vwap = computeVwapSeries(candles);
  const rsi14 = computeRsiSeries(candles, params.rsiPeriod);
  const macd = computeMacdSeries(candles, 12, 26, 9);
  const stochRsi = computeStochRsiSeries(candles, 14, 14, 3, 3);
  const bollinger = computeBollingerBands(
    candles,
    params.bollingerPeriod,
    params.bollingerStdDev,
  );
  const atr14 = computeAtrSeries(candles, params.atrPeriod);
  const volAnalytics = computeVolumeAnalytics(candles, params.volumeMaPeriod);

  const volumes: (number | null)[] = new Array(candles.length);
  const spikeFlags = new Array<boolean>(candles.length).fill(false);
  let firstPositiveVolumeIdx = -1;
  for (let i = 0; i < candles.length; i += 1) {
    const v = candles[i]?.volume;
    if (isFiniteNonNegative(v)) {
      volumes[i] = v;
      if (v > 0 && firstPositiveVolumeIdx === -1) {
        firstPositiveVolumeIdx = i;
      }
    } else {
      volumes[i] = null;
    }
  }
  for (const idx of volAnalytics.spikeIndices) {
    if (idx >= 0 && idx < spikeFlags.length) {
      spikeFlags[idx] = true;
    }
  }

  return {
    version: TRAIN_INDICATOR_ALGO_VERSION,
    timestamps,
    candleCount: candles.length,
    params,
    ema: {
      '9': emaMulti[9],
      '20': emaMulti[20],
      '50': emaMulti[50],
      '200': emaMulti[200],
    },
    sma: {
      '20': sma20,
      '50': sma50,
      '200': sma200,
    },
    ...(customSma ? { customSma } : {}),
    vwap: {
      values: vwap.values,
    },
    rsi14,
    macd,
    stochRsi,
    bollinger,
    atr14,
    volume: {
      volumes,
      firstPositiveVolumeIdx,
      volumeMa20: volAnalytics.volumeMa,
      rvol: volAnalytics.rvolSeries,
      spikeFlags,
    },
  };
}

/**
 * Extracts a strictly causal slice `[startIdx..endIdxInclusive]` aligned 1:1 with
 * `visibleCandles`. Zero future elements beyond `endIdxInclusive` are ever read.
 */
export function extractCausalIndicatorSlice(
  full: FullSeriesPrecomputedIndicators,
  startIdx: number,
  endIdxInclusive: number,
  source: 'precomputed_cache' | 'computed_full_series',
): TrainPrecomputedIndicators {
  const safeStart = Math.max(0, Math.trunc(startIdx));
  const safeEnd = Math.min(full.candleCount - 1, Math.trunc(endIdxInclusive));

  if (full.candleCount <= 0 || safeEnd < safeStart) {
    return {
      version: full.version,
      source,
      warmupCandlesUsed: 0,
      ema: { '9': [], '20': [], '50': [], '200': [] },
      sma: { '20': [], '50': [], '200': [] },
      vwap: { available: false, values: [] },
      rsi14: [],
      macd: { macd: [], signal: [], histogram: [] },
      stochRsi: { k: [], d: [] },
      bollinger: { upper: [], middle: [], lower: [] },
      atr14: [],
      volume: {
        hasVolume: false,
        volumeMa20: [],
        rvol: [],
        spikeFlags: [],
        latestVolume: null,
        latestVolumeMa: null,
        latestRvol: null,
        rvolClassification: 'Insufficient Data',
        volumeTrend: 'Insufficient Data',
      },
    };
  }

  const endExcl = safeEnd + 1;
  const vwapValues = full.vwap.values.slice(safeStart, endExcl);
  const vwapAvailable = vwapValues.some((v) => v !== null);

  const hasVolume =
    full.volume.firstPositiveVolumeIdx !== -1 &&
    full.volume.firstPositiveVolumeIdx <= safeEnd;

  const volumeMa20 = hasVolume
    ? full.volume.volumeMa20.slice(safeStart, endExcl)
    : makeNullArray(endExcl - safeStart);
  const rvol = hasVolume
    ? full.volume.rvol.slice(safeStart, endExcl)
    : makeNullArray(endExcl - safeStart);
  const spikeFlags = hasVolume
    ? full.volume.spikeFlags.slice(safeStart, endExcl)
    : new Array<boolean>(endExcl - safeStart).fill(false);

  const latestVolume = hasVolume ? (full.volume.volumes[safeEnd] ?? null) : null;
  const latestVolumeMa = hasVolume ? (full.volume.volumeMa20[safeEnd] ?? null) : null;
  const latestRvol = hasVolume ? (full.volume.rvol[safeEnd] ?? null) : null;

  return {
    version: full.version,
    source,
    warmupCandlesUsed: safeStart,
    ema: {
      '9': full.ema['9'].slice(safeStart, endExcl),
      '20': full.ema['20'].slice(safeStart, endExcl),
      '50': full.ema['50'].slice(safeStart, endExcl),
      '200': full.ema['200'].slice(safeStart, endExcl),
    },
    sma: {
      '20': full.sma['20'].slice(safeStart, endExcl),
      '50': full.sma['50'].slice(safeStart, endExcl),
      '200': full.sma['200'].slice(safeStart, endExcl),
    },
    vwap: {
      available: vwapAvailable,
      values: vwapValues,
    },
    rsi14: full.rsi14.slice(safeStart, endExcl),
    macd: {
      macd: full.macd.macd.slice(safeStart, endExcl),
      signal: full.macd.signal.slice(safeStart, endExcl),
      histogram: full.macd.histogram.slice(safeStart, endExcl),
    },
    stochRsi: {
      k: full.stochRsi.k.slice(safeStart, endExcl),
      d: full.stochRsi.d.slice(safeStart, endExcl),
    },
    bollinger: {
      upper: full.bollinger.upper.slice(safeStart, endExcl),
      middle: full.bollinger.middle.slice(safeStart, endExcl),
      lower: full.bollinger.lower.slice(safeStart, endExcl),
    },
    atr14: full.atr14.slice(safeStart, endExcl),
    volume: {
      hasVolume,
      volumeMa20,
      rvol,
      spikeFlags,
      latestVolume,
      latestVolumeMa,
      latestRvol,
      rvolClassification: hasVolume ? classifyRvol(latestRvol) : 'Insufficient Data',
      volumeTrend: hasVolume ? classifyVolumeTrend(latestRvol) : 'Insufficient Data',
    },
  };
}
