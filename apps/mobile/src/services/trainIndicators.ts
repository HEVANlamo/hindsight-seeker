import type { OhlcvCandle } from '@tapcheck/shared'
import type {
  TrainAssetInfo,
  TrainCustomIndicatorOverrides,
  TrainIndicatorConfig,
  TrainPrecomputedIndicators,
} from '@/src/services/trainTypes'

export type RvolTier =
  | 'Very Low Volume'
  | 'Low Volume'
  | 'Normal Volume'
  | 'High Volume'
  | 'Very High Volume'
  | 'Insufficient Data'

export type VolumeTrendLabel =
  | 'Above Average'
  | 'Near Average'
  | 'Below Average'
  | 'Unavailable'

export interface VolumeAnalyticsResult {
  hasVolume: boolean
  latestVolume: number | null
  volumeMaSeries: (number | null)[]
  latestVolumeMa: number | null
  spikeFlags: boolean[]
  rvol: number | null
  rvolLabel: RvolTier
  volumeTrend: VolumeTrendLabel
}

export interface MarketActivityReadout {
  hasPoolLiquidity: boolean
  poolLiquidityUsd: number | null
  liquidityLabel: string
  activityLabel: string
  activityTier: RvolTier
  rvolText: string
  volumeTrend: VolumeTrendLabel
  liquidityNote: string
}

export interface TrainIndicatorSnapshot {
  source?: 'precomputed_cache' | 'computed_full_series' | 'client_fallback'
  warmupCandlesUsed?: number
  emaSeries: Record<number, (number | null)[]>
  smaSeries: (number | null)[]
  vwap: { available: boolean; values: (number | null)[] }
  rsiSeries: (number | null)[]
  macd: {
    macd: (number | null)[]
    signal: (number | null)[]
    histogram: (number | null)[]
  }
  stochRsi: {
    k: (number | null)[]
    d: (number | null)[]
  }
  bollinger: {
    upper: (number | null)[]
    middle: (number | null)[]
    lower: (number | null)[]
  }
  atrSeries: (number | null)[]
  volume: VolumeAnalyticsResult
  marketActivity: MarketActivityReadout
}

export interface ResolveTrainIndicatorSnapshotParams {
  candles: readonly OhlcvCandle[]
  config: TrainIndicatorConfig
  asset?: Pick<TrainAssetInfo, 'poolLiquidityUsd'> | null
  precomputedIndicators?: TrainPrecomputedIndicators | null
  customOverrides?: TrainCustomIndicatorOverrides | null
  cacheKey?: string
}

export function lastFinite(series: readonly (number | null)[]): number | null {
  for (let i = series.length - 1; i >= 0; i -= 1) {
    const val = series[i]
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val
    }
  }
  return null
}

/**
 * Strictly causal Simple Moving Average. Returns null when fewer than `period` bars exist.
 */
export function computeSmaSeries(values: readonly number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.floor(period))
  const out: (number | null)[] = new Array(values.length).fill(null)
  let sum = 0
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]
    if (!Number.isFinite(v)) {
      sum = 0
      continue
    }
    sum += v
    if (i >= p) {
      const drop = values[i - p]
      if (Number.isFinite(drop)) {
        sum -= drop
      }
    }
    if (i >= p - 1) {
      out[i] = sum / p
    }
  }
  return out
}

/**
 * Strictly causal Exponential Moving Average seeded with the initial `period`-bar SMA.
 */
export function computeEmaSeries(values: readonly number[], period: number): (number | null)[] {
  const p = Math.max(1, Math.floor(period))
  const out: (number | null)[] = new Array(values.length).fill(null)
  if (values.length < p) {
    return out
  }

  let seedSum = 0
  for (let i = 0; i < p; i += 1) {
    if (!Number.isFinite(values[i])) {
      return out
    }
    seedSum += values[i]
  }

  let prevEma = seedSum / p
  out[p - 1] = prevEma
  const k = 2 / (p + 1)

  for (let i = p; i < values.length; i += 1) {
    const v = values[i]
    if (!Number.isFinite(v)) {
      out[i] = prevEma
      continue
    }
    prevEma = v * k + prevEma * (1 - k)
    out[i] = prevEma
  }
  return out
}

/**
 * Strictly causal cumulative VWAP over the visible window.
 * Marks `available: false` when candle volumes are absent or zero.
 */
export function computeVwapSeries(candles: readonly OhlcvCandle[]): {
  available: boolean
  values: (number | null)[]
} {
  const values: (number | null)[] = new Array(candles.length).fill(null)
  let cumPv = 0
  let cumVol = 0
  let hasPositiveVolume = false

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]
    const vol = typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0
    if (vol > 0) {
      hasPositiveVolume = true
      const typicalPrice = (c.high + c.low + c.close) / 3
      cumPv += typicalPrice * vol
      cumVol += vol
    }
    if (cumVol > 0) {
      values[i] = cumPv / cumVol
    }
  }

  return {
    available: hasPositiveVolume && cumVol > 0,
    values,
  }
}

/**
 * Strictly causal Wilder's RSI.
 */
export function computeRsiSeries(closes: readonly number[], period = 14): (number | null)[] {
  const p = Math.max(2, Math.floor(period))
  const out: (number | null)[] = new Array(closes.length).fill(null)
  if (closes.length <= p) {
    return out
  }

  let avgGain = 0
  let avgLoss = 0
  for (let i = 1; i <= p; i += 1) {
    const delta = closes[i] - closes[i - 1]
    if (delta >= 0) {
      avgGain += delta
    } else {
      avgLoss += -delta
    }
  }
  avgGain /= p
  avgLoss /= p

  const toRsi = (g: number, l: number) => {
    if (l === 0) return g === 0 ? 50 : 100
    const rs = g / l
    return 100 - 100 / (1 + rs)
  }

  out[p] = toRsi(avgGain, avgLoss)

  for (let i = p + 1; i < closes.length; i += 1) {
    const delta = closes[i] - closes[i - 1]
    const gain = delta > 0 ? delta : 0
    const loss = delta < 0 ? -delta : 0
    avgGain = (avgGain * (p - 1) + gain) / p
    avgLoss = (avgLoss * (p - 1) + loss) / p
    out[i] = toRsi(avgGain, avgLoss)
  }

  return out
}

/**
 * Strictly causal MACD (12, 26, 9 defaults).
 */
export function computeMacdSeries(
  closes: readonly number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): {
  macd: (number | null)[]
  signal: (number | null)[]
  histogram: (number | null)[]
} {
  const fastEma = computeEmaSeries(closes, fastPeriod)
  const slowEma = computeEmaSeries(closes, slowPeriod)
  const macd: (number | null)[] = new Array(closes.length).fill(null)
  const signal: (number | null)[] = new Array(closes.length).fill(null)
  const histogram: (number | null)[] = new Array(closes.length).fill(null)

  const validMacdValues: number[] = []
  const validIndices: number[] = []

  for (let i = 0; i < closes.length; i += 1) {
    const f = fastEma[i]
    const s = slowEma[i]
    if (f !== null && s !== null) {
      const m = f - s
      macd[i] = m
      validMacdValues.push(m)
      validIndices.push(i)
    }
  }

  const signalOnValid = computeEmaSeries(validMacdValues, signalPeriod)
  for (let j = 0; j < validIndices.length; j += 1) {
    const idx = validIndices[j]
    const sig = signalOnValid[j]
    const m = macd[idx]
    if (sig !== null && m !== null) {
      signal[idx] = sig
      histogram[idx] = m - sig
    }
  }

  return { macd, signal, histogram }
}

/**
 * Strictly causal Stochastic RSI (%K and %D).
 */
export function computeStochRsiSeries(
  closes: readonly number[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
): {
  k: (number | null)[]
  d: (number | null)[]
} {
  const rsi = computeRsiSeries(closes, rsiPeriod)
  const rawK: (number | null)[] = new Array(closes.length).fill(null)
  const kOut: (number | null)[] = new Array(closes.length).fill(null)
  const dOut: (number | null)[] = new Array(closes.length).fill(null)

  const rawValues: number[] = []
  const rawIndices: number[] = []

  for (let i = 0; i < rsi.length; i += 1) {
    const start = i - stochPeriod + 1
    if (start < 0) continue
    let minRsi = Number.POSITIVE_INFINITY
    let maxRsi = Number.NEGATIVE_INFINITY
    let complete = true
    for (let j = start; j <= i; j += 1) {
      const v = rsi[j]
      if (v === null) {
        complete = false
        break
      }
      if (v < minRsi) minRsi = v
      if (v > maxRsi) maxRsi = v
    }
    if (!complete) continue
    const curr = rsi[i] ?? 50
    const span = maxRsi - minRsi
    const val = span <= 1e-9 ? 50 : ((curr - minRsi) / span) * 100
    rawK[i] = val
    rawValues.push(val)
    rawIndices.push(i)
  }

  const smoothedK = computeSmaSeries(rawValues, kSmooth)
  const kValues: number[] = []
  const kIndices: number[] = []
  for (let j = 0; j < rawIndices.length; j += 1) {
    const val = smoothedK[j]
    if (val !== null) {
      const idx = rawIndices[j]
      kOut[idx] = val
      kValues.push(val)
      kIndices.push(idx)
    }
  }

  const smoothedD = computeSmaSeries(kValues, dSmooth)
  for (let j = 0; j < kIndices.length; j += 1) {
    const val = smoothedD[j]
    if (val !== null) {
      dOut[kIndices[j]] = val
    }
  }

  return { k: kOut, d: dOut }
}

/**
 * Strictly causal Bollinger Bands (middle SMA, upper/lower +/- stdDev).
 */
export function computeBollingerSeries(
  closes: readonly number[],
  period = 20,
  stdDevMult = 2,
): {
  upper: (number | null)[]
  middle: (number | null)[]
  lower: (number | null)[]
} {
  const p = Math.max(2, Math.floor(period))
  const middle = computeSmaSeries(closes, p)
  const upper: (number | null)[] = new Array(closes.length).fill(null)
  const lower: (number | null)[] = new Array(closes.length).fill(null)

  for (let i = p - 1; i < closes.length; i += 1) {
    const mean = middle[i]
    if (mean === null) continue
    let sqSum = 0
    for (let j = i - p + 1; j <= i; j += 1) {
      const diff = closes[j] - mean
      sqSum += diff * diff
    }
    const sd = Math.sqrt(sqSum / p)
    upper[i] = mean + stdDevMult * sd
    lower[i] = mean - stdDevMult * sd
  }

  return { upper, middle, lower }
}

/**
 * Strictly causal Wilder's Average True Range (ATR).
 */
export function computeAtrSeries(candles: readonly OhlcvCandle[], period = 14): (number | null)[] {
  const p = Math.max(1, Math.floor(period))
  const out: (number | null)[] = new Array(candles.length).fill(null)
  if (candles.length < p) {
    return out
  }

  const tr: number[] = new Array(candles.length).fill(0)
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]
    if (i === 0) {
      tr[i] = Math.max(0, c.high - c.low)
    } else {
      const prevClose = candles[i - 1].close
      tr[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose),
      )
    }
  }

  let atr = 0
  for (let i = 0; i < p; i += 1) {
    atr += tr[i]
  }
  atr /= p
  out[p - 1] = atr

  for (let i = p; i < candles.length; i += 1) {
    atr = (atr * (p - 1) + tr[i]) / p
    out[i] = atr
  }
  return out
}

export function classifyRvol(rvol: number | null): RvolTier {
  if (rvol === null || !Number.isFinite(rvol) || rvol < 0) {
    return 'Insufficient Data'
  }
  if (rvol < 0.5) return 'Very Low Volume'
  if (rvol < 0.8) return 'Low Volume'
  if (rvol < 1.3) return 'Normal Volume'
  if (rvol < 2.0) return 'High Volume'
  return 'Very High Volume'
}

/**
 * Strictly causal Volume Moving Average, RVOL, and unusual spike flags.
 * Uses only historical bars up to the current visible candle.
 */
export function computeVolumeAnalytics(
  candles: readonly OhlcvCandle[],
  maPeriod = 20,
): VolumeAnalyticsResult {
  const p = Math.max(3, Math.floor(maPeriod))
  const volumes = candles.map((c) =>
    typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0,
  )
  const hasVolume = volumes.some((v) => v > 0)
  const volumeMaSeries = hasVolume
    ? computeSmaSeries(volumes, p)
    : new Array<number | null>(candles.length).fill(null)

  const spikeFlags: boolean[] = new Array(candles.length).fill(false)
  if (hasVolume) {
    for (let i = 3; i < candles.length; i += 1) {
      const current = volumes[i]
      if (current <= 0) continue
      const start = Math.max(0, i - p)
      let priorSum = 0
      let priorCount = 0
      for (let j = start; j < i; j += 1) {
        if (volumes[j] > 0) {
          priorSum += volumes[j]
          priorCount += 1
        }
      }
      if (priorCount >= 3) {
        const priorAvg = priorSum / priorCount
        if (priorAvg > 0 && current >= priorAvg * 1.8) {
          spikeFlags[i] = true
        }
      }
    }
  }

  const latestVolume =
    candles.length > 0 && hasVolume && volumes[candles.length - 1] > 0
      ? volumes[candles.length - 1]
      : null

  let rvol: number | null = null
  if (latestVolume !== null && candles.length >= 4) {
    const endExclusive = candles.length - 1
    const start = Math.max(0, endExclusive - p)
    let priorSum = 0
    let priorCount = 0
    for (let j = start; j < endExclusive; j += 1) {
      if (volumes[j] > 0) {
        priorSum += volumes[j]
        priorCount += 1
      }
    }
    if (priorCount >= 3 && priorSum > 0) {
      rvol = latestVolume / (priorSum / priorCount)
    }
  }

  const rvolLabel = classifyRvol(rvol)
  const volumeTrend: VolumeTrendLabel =
    rvol === null
      ? 'Unavailable'
      : rvol >= 1.15
        ? 'Above Average'
        : rvol <= 0.85
          ? 'Below Average'
          : 'Near Average'

  return {
    hasVolume,
    latestVolume,
    volumeMaSeries,
    latestVolumeMa: lastFinite(volumeMaSeries),
    spikeFlags,
    rvol,
    rvolLabel,
    volumeTrend,
  }
}

export function buildMarketActivityReadout(
  asset: Pick<TrainAssetInfo, 'poolLiquidityUsd'> | null | undefined,
  volume: VolumeAnalyticsResult,
): MarketActivityReadout {
  const poolLiq =
    typeof asset?.poolLiquidityUsd === 'number' &&
    Number.isFinite(asset.poolLiquidityUsd) &&
    asset.poolLiquidityUsd > 0
      ? asset.poolLiquidityUsd
      : null

  const rvolText =
    volume.rvol !== null && Number.isFinite(volume.rvol) ? `${volume.rvol.toFixed(1)}x` : '--'

  return {
    hasPoolLiquidity: poolLiq !== null,
    poolLiquidityUsd: poolLiq,
    liquidityLabel: poolLiq !== null ? 'Pool Liquidity' : 'Market Activity (Trading Volume)',
    activityLabel: 'Trading Volume',
    activityTier: volume.rvolLabel,
    rvolText,
    volumeTrend: volume.volumeTrend,
    liquidityNote:
      poolLiq !== null
        ? 'Pool liquidity reported separately from candle trading volume.'
        : 'Order-book depth unavailable — showing historical trading volume activity.',
  }
}

export const indicatorCalculators = {
  computeSmaSeries,
  computeEmaSeries,
  computeVwapSeries,
  computeRsiSeries,
  computeMacdSeries,
  computeStochRsiSeries,
  computeBollingerSeries,
  computeAtrSeries,
  computeVolumeAnalytics,
}

const PRECOMPUTED_EMA_PERIODS = new Set([9, 20, 50, 200])
const PRECOMPUTED_SMA_PERIODS = new Set([20, 50, 200])
const MAX_FALLBACK_CACHE_ENTRIES = 64

const fallbackSeriesCache = new Map<string, unknown>()
const emptyNullSeriesCache = new Map<number, (number | null)[]>()
let indicatorRecalculationCount = 0

export function getIndicatorRecalculationCount(): number {
  return indicatorRecalculationCount
}

export function resetIndicatorRecalculationCount(): void {
  indicatorRecalculationCount = 0
}

export function clearIndicatorFallbackCache(): void {
  fallbackSeriesCache.clear()
}

function getEmptyNullSeries(length: number): (number | null)[] {
  let cached = emptyNullSeriesCache.get(length)
  if (!cached) {
    cached = new Array<number | null>(length).fill(null)
    if (emptyNullSeriesCache.size >= 16) {
      const oldest = emptyNullSeriesCache.keys().next().value
      if (oldest !== undefined) emptyNullSeriesCache.delete(oldest)
    }
    emptyNullSeriesCache.set(length, cached)
  }
  return cached
}

function getOrComputeFallback<T>(key: string, compute: () => T): T {
  if (fallbackSeriesCache.has(key)) {
    const hit = fallbackSeriesCache.get(key) as T
    fallbackSeriesCache.delete(key)
    fallbackSeriesCache.set(key, hit)
    return hit
  }
  indicatorRecalculationCount += 1
  const val = compute()
  if (fallbackSeriesCache.size >= MAX_FALLBACK_CACHE_ENTRIES) {
    const oldest = fallbackSeriesCache.keys().next().value
    if (oldest !== undefined) {
      fallbackSeriesCache.delete(oldest)
    }
  }
  fallbackSeriesCache.set(key, val)
  return val
}

function buildFallbackCacheKey(candles: readonly OhlcvCandle[], cacheKey?: string): string {
  const len = candles.length
  const firstTs = len > 0 ? candles[0].timestamp : 0
  const lastTs = len > 0 ? candles[len - 1].timestamp : 0
  const lastClose = len > 0 ? candles[len - 1].close : 0
  return `${cacheKey ?? 'anon'}:${len}:${firstTs}:${lastTs}:${lastClose}`
}

/**
 * Returns true if any enabled indicator uses non-default parameters not contained in the
 * backend's standard precomputed indicator bundle.
 */
export function hasCustomIndicatorParams(config: TrainIndicatorConfig): boolean {
  if (config.emaPeriods.some((p) => !PRECOMPUTED_EMA_PERIODS.has(p))) return true
  if (config.smaEnabled && !PRECOMPUTED_SMA_PERIODS.has(config.smaPeriod)) return true
  if (config.rsiEnabled && config.rsiPeriod !== 14) return true
  if (config.atrEnabled && config.atrPeriod !== 14) return true
  if (
    config.bollingerEnabled &&
    (config.bollingerPeriod !== 20 || config.bollingerStdDev !== 2)
  ) {
    return true
  }
  if (config.volumeMaEnabled && config.volumeMaPeriod !== 20) return true
  return false
}

/**
 * Resolves visible indicator series without full-series recalculation during normal gameplay.
 * When `precomputedIndicators` is present from the backend, series are read directly in O(1);
 * toggling overlays ON/OFF changes visibility only. Non-default custom parameters prefer
 * backend `customOverrides` and otherwise fall back to a bounded LRU cache.
 */
export function resolveTrainIndicatorSnapshot({
  candles,
  config,
  asset,
  precomputedIndicators,
  customOverrides,
  cacheKey,
}: ResolveTrainIndicatorSnapshotParams): TrainIndicatorSnapshot {
  const len = candles.length
  const emptyNulls = getEmptyNullSeries(len)
  const emptyMacd = { macd: emptyNulls, signal: emptyNulls, histogram: emptyNulls }
  const emptyStoch = { k: emptyNulls, d: emptyNulls }
  const emptyBb = { upper: emptyNulls, middle: emptyNulls, lower: emptyNulls }

  const hasAlignedPrecomputed =
    Boolean(precomputedIndicators) &&
    (len === 0 || precomputedIndicators?.rsi14.length === len)

  const baseKey = buildFallbackCacheKey(candles, cacheKey)
  let closesCache: number[] | null = null
  const getCloses = (): number[] => {
    if (!closesCache) {
      closesCache = candles.map((c) => c.close)
    }
    return closesCache
  }

  if (hasAlignedPrecomputed && precomputedIndicators) {
    const emaSeries: Record<number, (number | null)[]> = {}
    for (const period of config.emaPeriods) {
      if (period === 9 || period === 20 || period === 50 || period === 200) {
        const key = String(period) as '9' | '20' | '50' | '200'
        emaSeries[period] = precomputedIndicators.ema[key]
      } else if (customOverrides?.ema?.[String(period)]?.length === len) {
        emaSeries[period] = customOverrides.ema[String(period)]
      } else {
        emaSeries[period] = getOrComputeFallback(`${baseKey}:ema:${period}`, () =>
          indicatorCalculators.computeEmaSeries(getCloses(), period),
        )
      }
    }

    let smaSeries: (number | null)[] = emptyNulls
    if (config.smaEnabled) {
      if (config.smaPeriod === 20 || config.smaPeriod === 50 || config.smaPeriod === 200) {
        const key = String(config.smaPeriod) as '20' | '50' | '200'
        smaSeries = precomputedIndicators.sma[key]
      } else if (
        customOverrides?.sma?.period === config.smaPeriod &&
        customOverrides.sma.values.length === len
      ) {
        smaSeries = customOverrides.sma.values
      } else {
        smaSeries = getOrComputeFallback(`${baseKey}:sma:${config.smaPeriod}`, () =>
          indicatorCalculators.computeSmaSeries(getCloses(), config.smaPeriod),
        )
      }
    }

    const vwap = config.vwapEnabled
      ? precomputedIndicators.vwap
      : { available: false, values: emptyNulls }

    let rsiSeries: (number | null)[] = emptyNulls
    if (config.rsiEnabled) {
      if (config.rsiPeriod === 14) {
        rsiSeries = precomputedIndicators.rsi14
      } else if (
        customOverrides?.rsi?.period === config.rsiPeriod &&
        customOverrides.rsi.values.length === len
      ) {
        rsiSeries = customOverrides.rsi.values
      } else {
        rsiSeries = getOrComputeFallback(`${baseKey}:rsi:${config.rsiPeriod}`, () =>
          indicatorCalculators.computeRsiSeries(getCloses(), config.rsiPeriod),
        )
      }
    }

    const macd = config.macdEnabled ? precomputedIndicators.macd : emptyMacd
    const stochRsi = config.stochRsiEnabled ? precomputedIndicators.stochRsi : emptyStoch

    let bollinger = emptyBb
    if (config.bollingerEnabled) {
      if (config.bollingerPeriod === 20 && config.bollingerStdDev === 2) {
        bollinger = precomputedIndicators.bollinger
      } else if (
        customOverrides?.bollinger?.period === config.bollingerPeriod &&
        customOverrides.bollinger.stdDev === config.bollingerStdDev &&
        customOverrides.bollinger.upper.length === len
      ) {
        bollinger = customOverrides.bollinger
      } else {
        bollinger = getOrComputeFallback(
          `${baseKey}:bb:${config.bollingerPeriod}:${config.bollingerStdDev}`,
          () =>
            indicatorCalculators.computeBollingerSeries(
              getCloses(),
              config.bollingerPeriod,
              config.bollingerStdDev,
            ),
        )
      }
    }

    let atrSeries: (number | null)[] = emptyNulls
    if (config.atrEnabled) {
      if (config.atrPeriod === 14) {
        atrSeries = precomputedIndicators.atr14
      } else if (
        customOverrides?.atr?.period === config.atrPeriod &&
        customOverrides.atr.values.length === len
      ) {
        atrSeries = customOverrides.atr.values
      } else {
        atrSeries = getOrComputeFallback(`${baseKey}:atr:${config.atrPeriod}`, () =>
          indicatorCalculators.computeAtrSeries(candles, config.atrPeriod),
        )
      }
    }

    let volumeMaSeries = precomputedIndicators.volume.volumeMa20
    let latestVolumeMa = precomputedIndicators.volume.latestVolumeMa
    if (config.volumeMaEnabled && config.volumeMaPeriod !== 20) {
      if (
        customOverrides?.volumeMa?.period === config.volumeMaPeriod &&
        customOverrides.volumeMa.values.length === len
      ) {
        volumeMaSeries = customOverrides.volumeMa.values
      } else {
        const customVol = getOrComputeFallback(`${baseKey}:vol:${config.volumeMaPeriod}`, () =>
          indicatorCalculators.computeVolumeAnalytics(candles, config.volumeMaPeriod),
        )
        volumeMaSeries = customVol.volumeMaSeries
      }
      latestVolumeMa = lastFinite(volumeMaSeries)
    }

    const volume: VolumeAnalyticsResult = {
      hasVolume: precomputedIndicators.volume.hasVolume,
      latestVolume: precomputedIndicators.volume.latestVolume,
      volumeMaSeries,
      latestVolumeMa,
      spikeFlags: precomputedIndicators.volume.spikeFlags,
      rvol: precomputedIndicators.volume.latestRvol,
      rvolLabel: precomputedIndicators.volume.rvolClassification,
      volumeTrend:
        precomputedIndicators.volume.volumeTrend === 'Insufficient Data'
          ? 'Unavailable'
          : precomputedIndicators.volume.volumeTrend,
    }

    return {
      source: precomputedIndicators.source,
      warmupCandlesUsed: precomputedIndicators.warmupCandlesUsed,
      emaSeries,
      smaSeries,
      vwap,
      rsiSeries,
      macd,
      stochRsi,
      bollinger,
      atrSeries,
      volume,
      marketActivity: buildMarketActivityReadout(asset, volume),
    }
  }

  // Client fallback (older mocks / offline): memoize each series individually in bounded LRU cache
  const emaSeries: Record<number, (number | null)[]> = {}
  for (const period of config.emaPeriods) {
    emaSeries[period] = getOrComputeFallback(`${baseKey}:ema:${period}`, () =>
      indicatorCalculators.computeEmaSeries(getCloses(), period),
    )
  }

  const smaSeries = config.smaEnabled
    ? getOrComputeFallback(`${baseKey}:sma:${config.smaPeriod}`, () =>
        indicatorCalculators.computeSmaSeries(getCloses(), config.smaPeriod),
      )
    : emptyNulls

  const vwap = config.vwapEnabled
    ? getOrComputeFallback(`${baseKey}:vwap`, () =>
        indicatorCalculators.computeVwapSeries(candles),
      )
    : { available: false, values: emptyNulls }

  const rsiSeries = config.rsiEnabled
    ? getOrComputeFallback(`${baseKey}:rsi:${config.rsiPeriod}`, () =>
        indicatorCalculators.computeRsiSeries(getCloses(), config.rsiPeriod),
      )
    : emptyNulls

  const macd = config.macdEnabled
    ? getOrComputeFallback(`${baseKey}:macd:12:26:9`, () =>
        indicatorCalculators.computeMacdSeries(getCloses(), 12, 26, 9),
      )
    : emptyMacd

  const stochRsi = config.stochRsiEnabled
    ? getOrComputeFallback(`${baseKey}:stoch:14:14:3:3`, () =>
        indicatorCalculators.computeStochRsiSeries(getCloses(), 14, 14, 3, 3),
      )
    : emptyStoch

  const bollinger = config.bollingerEnabled
    ? getOrComputeFallback(
        `${baseKey}:bb:${config.bollingerPeriod}:${config.bollingerStdDev}`,
        () =>
          indicatorCalculators.computeBollingerSeries(
            getCloses(),
            config.bollingerPeriod,
            config.bollingerStdDev,
          ),
      )
    : emptyBb

  const atrSeries = config.atrEnabled
    ? getOrComputeFallback(`${baseKey}:atr:${config.atrPeriod}`, () =>
        indicatorCalculators.computeAtrSeries(candles, config.atrPeriod),
      )
    : emptyNulls

  const volume = getOrComputeFallback(`${baseKey}:vol:${config.volumeMaPeriod}`, () =>
    indicatorCalculators.computeVolumeAnalytics(candles, config.volumeMaPeriod),
  )
  const marketActivity = buildMarketActivityReadout(asset, volume)

  return {
    source: 'client_fallback',
    warmupCandlesUsed: len,
    emaSeries,
    smaSeries,
    vwap,
    rsiSeries,
    macd,
    stochRsi,
    bollinger,
    atrSeries,
    volume,
    marketActivity,
  }
}

export function computeTrainIndicatorSnapshot(
  candles: readonly OhlcvCandle[],
  config: TrainIndicatorConfig,
  asset?: Pick<TrainAssetInfo, 'poolLiquidityUsd'> | null,
): TrainIndicatorSnapshot {
  const closes = candles.map((c) => c.close)
  const emaSeries: Record<number, (number | null)[]> = {}
  for (const period of config.emaPeriods) {
    emaSeries[period] = computeEmaSeries(closes, period)
  }

  const smaSeries = config.smaEnabled
    ? computeSmaSeries(closes, config.smaPeriod)
    : new Array<number | null>(candles.length).fill(null)

  const vwap = config.vwapEnabled
    ? computeVwapSeries(candles)
    : { available: false, values: new Array<number | null>(candles.length).fill(null) }

  const rsiSeries = config.rsiEnabled
    ? computeRsiSeries(closes, config.rsiPeriod)
    : new Array<number | null>(candles.length).fill(null)

  const macd = config.macdEnabled
    ? computeMacdSeries(closes, 12, 26, 9)
    : {
        macd: new Array<number | null>(candles.length).fill(null),
        signal: new Array<number | null>(candles.length).fill(null),
        histogram: new Array<number | null>(candles.length).fill(null),
      }

  const stochRsi = config.stochRsiEnabled
    ? computeStochRsiSeries(closes, 14, 14, 3, 3)
    : {
        k: new Array<number | null>(candles.length).fill(null),
        d: new Array<number | null>(candles.length).fill(null),
      }

  const bollinger = config.bollingerEnabled
    ? computeBollingerSeries(closes, config.bollingerPeriod, config.bollingerStdDev)
    : {
        upper: new Array<number | null>(candles.length).fill(null),
        middle: new Array<number | null>(candles.length).fill(null),
        lower: new Array<number | null>(candles.length).fill(null),
      }

  const atrSeries = config.atrEnabled
    ? computeAtrSeries(candles, config.atrPeriod)
    : new Array<number | null>(candles.length).fill(null)

  const volume = computeVolumeAnalytics(candles, config.volumeMaPeriod)
  const marketActivity = buildMarketActivityReadout(asset, volume)

  return {
    source: 'computed_full_series',
    warmupCandlesUsed: candles.length,
    emaSeries,
    smaSeries,
    vwap,
    rsiSeries,
    macd,
    stochRsi,
    bollinger,
    atrSeries,
    volume,
    marketActivity,
  }
}

export function countActiveIndicators(config: TrainIndicatorConfig): number {
  let count = config.emaPeriods.length
  if (config.smaEnabled) count += 1
  if (config.vwapEnabled) count += 1
  if (config.rsiEnabled) count += 1
  if (config.macdEnabled) count += 1
  if (config.stochRsiEnabled) count += 1
  if (config.bollingerEnabled) count += 1
  if (config.atrEnabled) count += 1
  if (config.volumeEnabled) count += 1
  if (config.rvolEnabled) count += 1
  if (config.volumeMaEnabled) count += 1
  return count
}

export function describeActiveIndicators(config: TrainIndicatorConfig): string[] {
  const tags: string[] = []
  for (const p of [...config.emaPeriods].sort((a, b) => a - b)) {
    tags.push(`EMA ${p}`)
  }
  if (config.smaEnabled) tags.push(`SMA ${config.smaPeriod}`)
  if (config.vwapEnabled) tags.push('VWAP')
  if (config.rsiEnabled) tags.push(`RSI ${config.rsiPeriod}`)
  if (config.macdEnabled) tags.push('MACD 12/26/9')
  if (config.stochRsiEnabled) tags.push('Stoch RSI')
  if (config.bollingerEnabled) tags.push(`BB ${config.bollingerPeriod}`)
  if (config.atrEnabled) tags.push(`ATR ${config.atrPeriod}`)
  if (config.volumeEnabled) tags.push('Volume')
  if (config.rvolEnabled) tags.push('RVOL')
  if (config.volumeMaEnabled) tags.push(`Vol MA ${config.volumeMaPeriod}`)
  return tags
}
