import type { OhlcvCandle } from './schemas';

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
  const tr = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i += 1) {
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
    tr[i] = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose),
    );
  }

  let trSum = 0;
  for (let i = 1; i <= period; i += 1) {
    trSum += tr[i];
  }
  let prevAtr = trSum / period;
  out[period] = prevAtr;

  for (let i = period + 1; i < n; i += 1) {
    prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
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

  const hasVolumeData = candles.some((c) => isFinitePositive(c?.volume));
  if (!hasVolumeData) {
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

  for (let i = 0; i < n; i += 1) {
    const currVol = candles[i]?.volume;
    const validCurr = isFiniteNonNegative(currVol);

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
