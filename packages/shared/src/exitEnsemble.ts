import rawArtifacts from './model/ensembleArtifacts.json';
import { evaluateContractSafety } from './contractSafety';
import { displayedExitCostPct } from './moneyTruth';
import { sha256Hex } from './receiptHash';
import type {
  ConvictionTier,
  DexFlowSummary,
  EnsembleAction,
  EnsembleAnalogSummary,
  EnsembleExitForecast,
  ExitReality,
  KeyPriceLevels,
  MarketRegimeSummary,
  MomentumPatternsPillar,
  OhlcvCandle,
  PillarSentiment,
  PositionPlan,
  ProBoostersSummary,
  RiskSafetyPillar,
  RugCheckSummary,
  TechnicalDiagnostics,
  ThreePillarBreakdown,
  TokenCausalProof,
  TokenCausalSignal,
  TradingVerdict,
  TrendPillar,
  WhyThisCallSummary,
} from './schemas';

export interface Conv1dLayerWeights {
  weight: number[][][];
  bias: number[];
}

export interface LinearLayerWeights {
  weight: number[][];
  bias: number[];
}

export interface LayerNormWeights {
  weight: number[];
  bias: number[];
  eps?: number;
}

export interface CnnArtifacts {
  conv1: Conv1dLayerWeights;
  conv2: Conv1dLayerWeights;
  tabIn: LinearLayerWeights;
  tabLn: LayerNormWeights;
  res1: LinearLayerWeights;
  res2: LinearLayerWeights;
  fuse: LinearLayerWeights;
  head: LinearLayerWeights;
}

export type LgbmTreeNode = [number, number, number, number];
export type LgbmTree = LgbmTreeNode[];

export interface LgbmHeadArtifacts {
  baseScore: number;
  trees: LgbmTree[];
}

export interface LgbmArtifacts {
  numFeatures: number;
  heads: {
    drop4h: LgbmHeadArtifacts;
    drop12h: LgbmHeadArtifacts;
    drop24h: LgbmHeadArtifacts;
    upside24h: LgbmHeadArtifacts;
    optTp24h: LgbmHeadArtifacts;
    optSl24h: LgbmHeadArtifacts;
  };
}

export interface AnalogState {
  v: number[];
  r4: number;
  r24: number;
  mg24: number;
  md24: number;
}

export interface AnalogArtifacts {
  featureIndices: number[];
  mean: number[];
  std: number[];
  quantScale: number;
  topK: number;
  states: AnalogState[];
}

export interface StackerHeadArtifacts {
  weights: [number, number, number];
  bias: number;
  temp: number;
  isoX?: number[];
  isoY?: number[];
}

export interface StackerArtifacts {
  drop4h: StackerHeadArtifacts;
  drop12h: StackerHeadArtifacts;
  drop24h: StackerHeadArtifacts;
  upside24h: StackerHeadArtifacts;
  tpBlend: [number, number, number];
  slBlend: [number, number, number];
}

export interface EnsembleArtifacts {
  version: string;
  trainedAt: string;
  datasetStats?: Record<string, unknown>;
  featureNames: string[];
  targetNames: string[];
  tabNorm: {
    mean: number[];
    std: number[];
  };
  cnn: CnnArtifacts;
  lgbm: LgbmArtifacts;
  analog: AnalogArtifacts;
  stacker: StackerArtifacts;
  parityCheck?: {
    sampleSeq: number[][];
    sampleTab: number[];
    sampleLgbmFeats: number[];
    expected: {
      cnnDrop24h: number;
      lgbmDrop24h: number;
      analogDrop24h: number;
      stackedDrop24h: number;
      tpPct: number;
      slPct: number;
    };
  };
}

export interface EnsembleFeatures {
  seq: number[][];       // [48][6]
  tab: number[];         // [24]
  lgbmFeats: number[];   // [36]
}

export interface EnsembleRawInference {
  cnnDrop4h: number;
  cnnDrop12h: number;
  cnnDrop24h: number;
  cnnUpside24h: number;
  lgbmDrop4h: number;
  lgbmDrop12h: number;
  lgbmDrop24h: number;
  lgbmUpside24h: number;
  analogDrop4h: number;
  analogDrop12h: number;
  analogDrop24h: number;
  analogUpside24h: number;
  stackedDrop4h: number;
  stackedDrop12h: number;
  stackedDrop24h: number;
  stackedUpside24h: number;
  tpPct: number;
  slPct: number;
  analogSummary: EnsembleAnalogSummary;
}

export interface EnsembleForecastInput {
  mint: string;
  symbol?: string | null;
  currentPriceUsd: number | null;
  candlesHourly: readonly OhlcvCandle[];
  candlesDaily?: readonly OhlcvCandle[];
  solCandlesHourly?: readonly OhlcvCandle[];
  marketRegime?: MarketRegimeSummary | null;
  rugCheck?: RugCheckSummary | null;
  dexFlow?: DexFlowSummary | null;
  proBoosters?: ProBoostersSummary | null;
  exitReality?: ExitReality | null;
  top10HolderPct?: number | null;
  poolAgeHours?: number | null;
  liquidityUsd?: number | null;
  evaluatedAt?: string;
  artifacts?: EnsembleArtifacts;
}

export interface TokenCausalProofBaseInput {
  mint?: string;
  symbol?: string | null;
  solCandlesHourly?: readonly OhlcvCandle[];
  marketRegime?: MarketRegimeSummary | null;
  rugCheck?: RugCheckSummary | null;
  dexFlow?: DexFlowSummary | null;
  proBoosters?: ProBoostersSummary | null;
  exitReality?: ExitReality | null;
  top10HolderPct?: number | null;
  poolAgeHours?: number | null;
  liquidityUsd?: number | null;
  artifacts?: EnsembleArtifacts;
}

export function prepareEnsembleArtifacts(
  artifacts: EnsembleArtifacts = getDefaultEnsembleArtifacts(),
): void {
  getPreparedCnn(artifacts.cnn);
  getPreparedAnalogBank(artifacts.analog);
  getPreparedLgbmHead(artifacts.lgbm.heads.drop4h);
  getPreparedLgbmHead(artifacts.lgbm.heads.drop12h);
  getPreparedLgbmHead(artifacts.lgbm.heads.drop24h);
  getPreparedLgbmHead(artifacts.lgbm.heads.upside24h);
  getPreparedLgbmHead(artifacts.lgbm.heads.optTp24h);
  getPreparedLgbmHead(artifacts.lgbm.heads.optSl24h);
}

export function getDefaultEnsembleArtifacts(): EnsembleArtifacts {
  return rawArtifacts as unknown as EnsembleArtifacts;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function sigmoid(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : x < 0 ? 0 : 0.5;
  if (x >= 30) return 1;
  if (x <= -30) return 0;
  return 1 / (1 + Math.exp(-x));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const r = Number(value.toFixed(1));
  return Object.is(r, -0) ? 0 : r;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const r = Number(value.toFixed(2));
  return Object.is(r, -0) ? 0 : r;
}

function formatUsdPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  if (price >= 100) return `$${price.toFixed(2)}`;
  if (price >= 1) return `$${price.toFixed(3)}`;
  if (price >= 0.01) return `$${price.toFixed(4)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(2)}`;
}

// ============================================================================
// Feature Engineering (48x6 Sequence + 24 Tabular + 12 Sequence Summary)
// ============================================================================

function normalizeCandles(candles: readonly OhlcvCandle[]): OhlcvCandle[] {
  if (!Array.isArray(candles)) {
    return [];
  }
  const byTs = new Map<number, OhlcvCandle>();
  for (const c of candles) {
    if (
      !c ||
      !Number.isFinite(c.timestamp) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.close <= 0 ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0
    ) {
      continue;
    }
    const ts = Math.trunc(c.timestamp);
    const safeVolume =
      typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: Math.max(c.high, c.open, c.close),
      low: Math.min(c.low, c.open, c.close),
      close: c.close,
      volume: safeVolume,
    });
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function mean(arr: readonly number[]): number {
  if (arr.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < arr.length; i += 1) {
    total += arr[i];
  }
  return Number.isFinite(total) ? total / arr.length : 0;
}

function stdDev(arr: readonly number[]): number {
  if (arr.length <= 1) return 0;
  const m = mean(arr);
  let sumSq = 0;
  for (let i = 0; i < arr.length; i += 1) {
    const d = arr[i] - m;
    sumSq += d * d;
  }
  return Number.isFinite(sumSq) ? Math.sqrt(sumSq / arr.length) : 0;
}

function computeWilderRsiNorm(closes: readonly number[], period: number): number {
  const n = closes.length;
  if (n <= period) return 0.5;
  let sumG = 0;
  let sumL = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) sumG += d;
    else sumL += -d;
  }
  let avgG = sumG / period;
  let avgL = sumL / period;
  for (let i = period + 1; i < n; i += 1) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgG = (avgG * (period - 1) + g) / period;
    avgL = (avgL * (period - 1) + l) / period;
  }
  if (avgL <= 1e-18) {
    return avgG > 1e-18 ? 1 : 0.5;
  }
  const rs = avgG / avgL;
  return clamp(1 - 1 / (1 + rs), 0, 1);
}

function computeEmaSeries(values: readonly number[], span: number): number[] {
  if (values.length === 0) return [];
  const alpha = 2 / (span + 1);
  const out = new Array<number>(values.length);
  out[0] = values[0];
  for (let i = 1; i < values.length; i += 1) {
    out[i] = alpha * values[i] + (1 - alpha) * out[i - 1];
  }
  return out;
}

function computeMacdHistNorm(closes: readonly number[]): number {
  if (closes.length < 26) return 0;
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const macd = ema12.map((v, i) => v - ema26[i]);
  const signal = computeEmaSeries(macd, 9);
  const lastClose = closes[closes.length - 1];
  const hist = macd[macd.length - 1] - signal[signal.length - 1];
  return clamp(hist / Math.max(lastClose, 1e-12), -0.2, 0.2);
}

function computeRangePosition(candles: readonly OhlcvCandle[], currentClose: number): number {
  if (candles.length === 0) return 0.5;
  let low = Infinity;
  let high = -Infinity;
  for (const c of candles) {
    if (c.low < low) low = c.low;
    if (c.high > high) high = c.high;
  }
  if (!(high > low)) return 0.5;
  const span = Math.max(high - low, currentClose * 1e-6);
  return clamp((currentClose - low) / span, 0, 1);
}

function buildSolPriceMap(solCandles: readonly OhlcvCandle[]): Map<number, number> {
  const sorted = normalizeCandles(solCandles);
  const map = new Map<number, number>();
  for (const c of sorted) {
    const bucket = Math.floor(c.timestamp / 3600) * 3600;
    map.set(bucket, c.close);
  }
  return map;
}

function lookupPriceWithFfill(
  priceMap: ReadonlyMap<number, number>,
  bucketTs: number,
  maxLagHours = 6,
): number | null {
  for (let lag = 0; lag <= maxLagHours; lag += 1) {
    const p = priceMap.get(bucketTs - lag * 3600);
    if (p !== undefined && p > 0) {
      return p;
    }
  }
  return null;
}

/**
 * Extracts exact 48x6 sequence tensor, 24 tabular features, and 12 sequence summary features
 * (36 total LightGBM features) matching the Python training pipeline 1:1.
 */
export function extractEnsembleFeatures(input: {
  candlesHourly: readonly OhlcvCandle[];
  candlesDaily?: readonly OhlcvCandle[];
  solCandlesHourly?: readonly OhlcvCandle[];
  marketRegime?: MarketRegimeSummary | null;
  rugCheck?: RugCheckSummary | null;
  dexFlow?: DexFlowSummary | null;
  proBoosters?: ProBoostersSummary | null;
  exitReality?: ExitReality | null;
  top10HolderPct?: number | null;
  poolAgeHours?: number | null;
}): EnsembleFeatures | null {
  const sorted = normalizeCandles(input.candlesHourly);
  if (sorted.length < 48) {
    return null;
  }

  const n = sorted.length;
  const seqSliceStart = n - 48;
  const seqCandles = sorted.slice(seqSliceStart);
  const closes = sorted.map((c) => c.close);
  const currentClose = closes[n - 1];

  // Log volume stats over 48h window
  const logVol48 = seqCandles.map((c) => Math.log(1 + Math.max(0, c.volume)));
  const meanLogVol48 = mean(logVol48);
  const stdLogVol48 = Math.max(stdDev(logVol48), 0.1);

  const solSorted = input.solCandlesHourly ? normalizeCandles(input.solCandlesHourly) : [];
  const solPriceMap = solSorted.length > 0 ? buildSolPriceMap(solSorted) : new Map<number, number>();

  const seq: number[][] = new Array(48);
  for (let k = 0; k < 48; k += 1) {
    const globalIdx = seqSliceStart + k;
    const c = sorted[globalIdx];
    const prevClose = globalIdx > 0 ? sorted[globalIdx - 1].close : c.open > 0 ? c.open : c.close;
    const ch0 = clamp(Math.log(c.close / Math.max(prevClose, 1e-12)), -0.5, 0.5);
    const ch1 = clamp((c.high - c.low) / Math.max(c.close, 1e-12), 0, 1);
    const denom = Math.max(c.high - c.low, c.close * 1e-6);
    const ch2 = clamp((c.high - Math.max(c.open, c.close)) / denom, 0, 1);
    const ch3 = clamp((Math.min(c.open, c.close) - c.low) / denom, 0, 1);
    const ch4 = clamp((logVol48[k] - meanLogVol48) / stdLogVol48, -4, 4);

    let solRet = 0;
    if (globalIdx > 0 && solPriceMap.size > 0) {
      const bNow = Math.floor(c.timestamp / 3600) * 3600;
      const bPrev = Math.floor(sorted[globalIdx - 1].timestamp / 3600) * 3600;
      const spNow = lookupPriceWithFfill(solPriceMap, bNow);
      const spPrev = lookupPriceWithFfill(solPriceMap, bPrev);
      if (spNow !== null && spPrev !== null && spPrev > 0) {
        solRet = clamp(Math.log(spNow / spPrev), -0.5, 0.5);
      }
    }
    const ch5 = clamp(ch0 - solRet, -0.5, 0.5);
    seq[k] = [ch0, ch1, ch2, ch3, ch4, ch5];
  }

  // 24 Tabular features (exact order 0..23)
  const slice24 = sorted.slice(Math.max(0, n - 24));
  const slice7d = sorted.slice(Math.max(0, n - 168));
  const dailySorted = input.candlesDaily ? normalizeCandles(input.candlesDaily) : [];
  const currentTs = sorted[n - 1].timestamp;
  const cut30d = currentTs - 30 * 86400;
  const completedDaily30d = dailySorted.filter(
    (d) => d.timestamp >= cut30d && d.timestamp + 86400 <= currentTs,
  );
  const hourly30d = sorted.slice(Math.max(0, n - 720));
  const slice30d =
    completedDaily30d.length > 0 ? [...hourly30d, ...completedDaily30d] : hourly30d;

  const rangePos24h = computeRangePosition(slice24, currentClose);
  const rangePos7d = computeRangePosition(slice7d, currentClose);
  const rangePos30d = computeRangePosition(slice30d, currentClose);

  const rsi14 = computeWilderRsiNorm(closes, 14);
  const rsi6 = computeWilderRsiNorm(closes, 6);
  const macdHistNorm = computeMacdHistNorm(closes);

  const mom = (lookback: number, maxCap: number): number => {
    if (n <= lookback) return 0;
    const ref = closes[n - 1 - lookback];
    return ref > 0 ? clamp(currentClose / ref - 1, -0.8, maxCap) : 0;
  };
  const momentum4h = mom(4, 2);
  const momentum12h = mom(12, 3);
  const momentum24h = mom(24, 5);

  // ATR14 % (mean of per-candle tr / close over last 14 candles)
  const atrStart = Math.max(1, n - 14);
  const trPctValues: number[] = [];
  for (let i = atrStart; i < n; i += 1) {
    const cur = sorted[i];
    const prevC = sorted[i - 1].close;
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prevC), Math.abs(cur.low - prevC));
    trPctValues.push(tr / Math.max(cur.close, 1e-12));
  }
  const volatilityAtr14Pct = clamp(mean(trPctValues), 0, 0.5);

  const rets6 = seq.slice(42).map((row) => row[0]);
  const rets48 = seq.map((row) => row[0]);
  const volatilityRatio6v48 = clamp(stdDev(rets6) / Math.max(stdDev(rets48), 1e-4), 0, 5);

  const vols6 = sorted.slice(Math.max(0, n - 6)).map((c) => Math.max(0, c.volume));
  const vols72 = sorted.slice(Math.max(0, n - 72)).map((c) => Math.max(0, c.volume));
  const meanVol6 = mean(vols6);
  const meanVol72 = mean(vols72);
  const volumeSpike6v72 = Math.log(1 + clamp(meanVol6 / Math.max(meanVol72, 1e-6), 0, 10));

  const upperWickAvg6h = clamp(mean(seq.slice(42).map((row) => row[2])), 0, 1);

  let high7d = currentClose;
  for (const c of slice7d) {
    if (c.high > high7d) high7d = c.high;
  }
  const drawdownFrom7dHigh = clamp(currentClose / Math.max(high7d, 1e-12) - 1, -0.95, 0);

  let solReturn4h = 0;
  let solReturn24h = 0;
  if (
    input.marketRegime &&
    input.marketRegime.solReturn4hPct !== null &&
    Number.isFinite(input.marketRegime.solReturn4hPct)
  ) {
    solReturn4h = clamp(input.marketRegime.solReturn4hPct / 100, -0.5, 0.5);
  } else if (solSorted.length >= 5) {
    const sLen = solSorted.length;
    solReturn4h = clamp(solSorted[sLen - 1].close / solSorted[sLen - 5].close - 1, -0.5, 0.5);
  }

  if (
    input.marketRegime &&
    input.marketRegime.solReturn24hPct !== null &&
    Number.isFinite(input.marketRegime.solReturn24hPct)
  ) {
    solReturn24h = clamp(input.marketRegime.solReturn24hPct / 100, -0.5, 0.5);
  } else if (solSorted.length >= 25) {
    const sLen = solSorted.length;
    solReturn24h = clamp(solSorted[sLen - 1].close / solSorted[sLen - 25].close - 1, -0.5, 0.5);
  }

  const btcReturn24h =
    input.marketRegime &&
    input.marketRegime.btcReturn24hPct !== null &&
    Number.isFinite(input.marketRegime.btcReturn24hPct)
      ? clamp(input.marketRegime.btcReturn24hPct / 100, -0.5, 0.5)
      : 0;

  let buySellRatio1h = 0.5;
  if (input.dexFlow?.available) {
    if (input.dexFlow.buySellRatio1h !== null && Number.isFinite(input.dexFlow.buySellRatio1h)) {
      buySellRatio1h = clamp(input.dexFlow.buySellRatio1h, 0, 1);
    } else if (
      typeof input.dexFlow.buys1h === 'number' &&
      Number.isFinite(input.dexFlow.buys1h) &&
      input.dexFlow.buys1h >= 0 &&
      typeof input.dexFlow.sells1h === 'number' &&
      Number.isFinite(input.dexFlow.sells1h) &&
      input.dexFlow.sells1h >= 0 &&
      input.dexFlow.buys1h + input.dexFlow.sells1h > 0
    ) {
      buySellRatio1h = clamp(
        input.dexFlow.buys1h / (input.dexFlow.buys1h + input.dexFlow.sells1h),
        0,
        1,
      );
    }
  }

  const sellAccel5mVs1h =
    input.dexFlow?.available &&
    input.dexFlow.sellAccel5mVs1h !== null &&
    Number.isFinite(input.dexFlow.sellAccel5mVs1h)
      ? clamp(input.dexFlow.sellAccel5mVs1h, -1, 1)
      : 0;

  const rawTop10 =
    typeof input.top10HolderPct === 'number' && Number.isFinite(input.top10HolderPct)
      ? input.top10HolderPct
      : input.proBoosters?.birdeye?.available &&
          typeof input.proBoosters.birdeye.top10HolderPct === 'number' &&
          Number.isFinite(input.proBoosters.birdeye.top10HolderPct)
        ? input.proBoosters.birdeye.top10HolderPct
        : 35;
  const top10HoldersPct = clamp(rawTop10 / 100, 0, 1);

  const rawSlip1kCandidate = input.exitReality?.available
    ? (input.exitReality.exit1kSlippagePct ?? input.exitReality.exitSlippagePct)
    : null;
  const rawSlip1k =
    typeof rawSlip1kCandidate === 'number' && Number.isFinite(rawSlip1kCandidate)
      ? Math.max(0, rawSlip1kCandidate)
      : null;
  const slippage1kPct = rawSlip1k !== null ? clamp(rawSlip1k / 100, 0, 1) : 0.005;

  let liquidityCliff5kVs1k = Math.log(2);
  if (input.exitReality?.available) {
    if (
      typeof input.exitReality.exit5kSlippagePct === 'number' &&
      Number.isFinite(input.exitReality.exit5kSlippagePct) &&
      rawSlip1k !== null
    ) {
      const ratio = Math.max(0, input.exitReality.exit5kSlippagePct) / Math.max(0.05, rawSlip1k);
      liquidityCliff5kVs1k = Math.log(clamp(ratio, 1, 50));
    } else if (
      typeof input.exitReality.liquidityCliffRatio === 'number' &&
      Number.isFinite(input.exitReality.liquidityCliffRatio)
    ) {
      liquidityCliff5kVs1k = Math.log(clamp(input.exitReality.liquidityCliffRatio, 1, 50));
    }
  }

  const rugRiskNorm =
    input.rugCheck?.available &&
    input.rugCheck.rugScoreNormalized !== null &&
    Number.isFinite(input.rugCheck.rugScoreNormalized)
      ? clamp(input.rugCheck.rugScoreNormalized, 0, 1)
      : 0.2;

  const poolAgeLog =
    typeof input.poolAgeHours === 'number' && Number.isFinite(input.poolAgeHours)
      ? clamp(Math.log(1 + Math.max(0, input.poolAgeHours)) / 10, 0, 1.5)
      : 0.5;

  const tab: number[] = [
    rangePos24h,          // 0
    rangePos7d,           // 1
    rangePos30d,          // 2
    rsi14,                // 3
    rsi6,                 // 4
    macdHistNorm,         // 5
    momentum4h,           // 6
    momentum12h,          // 7
    momentum24h,          // 8
    volatilityAtr14Pct,   // 9
    volatilityRatio6v48,  // 10
    volumeSpike6v72,      // 11
    upperWickAvg6h,       // 12
    drawdownFrom7dHigh,   // 13
    solReturn4h,          // 14
    solReturn24h,         // 15
    btcReturn24h,         // 16
    buySellRatio1h,       // 17
    sellAccel5mVs1h,      // 18
    top10HoldersPct,      // 19
    slippage1kPct,        // 20
    liquidityCliff5kVs1k, // 21
    rugRiskNorm,          // 22
    poolAgeLog,           // 23
  ];

  // 12 Sequence summary features (indices 24..35)
  const ch0Last6 = seq.slice(42).map((r) => r[0]);
  const ch0Last24 = seq.slice(24).map((r) => r[0]);
  const ch1Last12 = seq.slice(36).map((r) => r[1]);
  const ch1Last24 = seq.slice(24).map((r) => r[1]);
  const ch2Last12 = seq.slice(36).map((r) => r[2]);
  const ch3Last12 = seq.slice(36).map((r) => r[3]);
  const ch4Last6 = seq.slice(42).map((r) => r[4]);
  const ch4Last12 = seq.slice(36).map((r) => r[4]);
  const ch5Last6 = seq.slice(42).map((r) => r[5]);
  const ch5Last24 = seq.slice(24).map((r) => r[5]);

  const seqSummary: number[] = [
    mean(ch0Last6),             // 24: seqMeanRet6h
    stdDev(ch0Last6),           // 25: seqStdRet6h
    mean(ch0Last24),            // 26: seqMeanRet24h
    stdDev(ch0Last24),          // 27: seqStdRet24h
    Math.max(...ch1Last12),     // 28: seqMaxRange12h
    mean(ch1Last24),            // 29: seqMeanRange24h
    mean(ch2Last12),            // 30: seqUpperWick12h
    mean(ch3Last12),            // 31: seqLowerWick12h
    mean(ch4Last6),             // 32: seqVolZMean6h
    Math.max(...ch4Last12),     // 33: seqVolZMax12h
    mean(ch5Last6),             // 34: seqRelSolMean6h
    mean(ch5Last24),            // 35: seqRelSolMean24h
  ];

  return {
    seq,
    tab,
    lgbmFeats: [...tab, ...seqSummary],
  };
}

// ============================================================================
// Model A: 1D-CNN + ResMLP Inference
// ============================================================================

interface PreparedLinear {
  inDim: number;
  outDim: number;
  w: Float64Array;
  b: Float64Array;
}

interface PreparedCnn {
  c1OutCh: number;
  c1InCh: number;
  c1K: number;
  c1W: Float64Array;
  c1B: Float64Array;
  c2OutCh: number;
  c2InCh: number;
  c2K: number;
  c2W: Float64Array;
  c2B: Float64Array;
  tabIn: PreparedLinear;
  tabLnW: Float64Array;
  tabLnB: Float64Array;
  tabLnEps: number;
  res1: PreparedLinear;
  res2: PreparedLinear;
  fuse: PreparedLinear;
  head: PreparedLinear;
}

function prepareLinear(layer: LinearLayerWeights): PreparedLinear {
  const outDim = layer.bias.length;
  const inDim = layer.weight[0]?.length ?? 0;
  const w = new Float64Array(outDim * inDim);
  for (let o = 0; o < outDim; o += 1) {
    const row = layer.weight[o];
    const base = o * inDim;
    for (let i = 0; i < inDim; i += 1) {
      w[base + i] = row[i];
    }
  }
  return {
    inDim,
    outDim,
    w,
    b: Float64Array.from(layer.bias),
  };
}

function linearForwardPrepared(input: Float64Array, layer: PreparedLinear): Float64Array {
  const { outDim, inDim, w, b } = layer;
  const out = new Float64Array(outDim);
  for (let o = 0; o < outDim; o += 1) {
    const base = o * inDim;
    let sum = b[o];
    for (let i = 0; i < inDim; i += 1) {
      sum += w[base + i] * input[i];
    }
    out[o] = sum;
  }
  return out;
}

function layerNormForwardPrepared(
  input: Float64Array,
  lnW: Float64Array,
  lnB: Float64Array,
  eps: number,
): Float64Array {
  const n = input.length;
  let m = 0;
  for (let i = 0; i < n; i += 1) m += input[i];
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i += 1) {
    const d = input[i] - m;
    v += d * d;
  }
  v /= n;
  const invStd = 1 / Math.sqrt(v + eps);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = (input[i] - m) * invStd * lnW[i] + lnB[i];
  }
  return out;
}

const preparedCnnCache = new WeakMap<CnnArtifacts, PreparedCnn>();

function getPreparedCnn(cnn: CnnArtifacts): PreparedCnn {
  const cached = preparedCnnCache.get(cnn);
  if (cached) return cached;

  const c1OutCh = cnn.conv1.bias.length;
  const c1InCh = cnn.conv1.weight[0]?.length ?? 6;
  const c1K = cnn.conv1.weight[0]?.[0]?.length ?? 5;
  const c1W = new Float64Array(c1OutCh * c1InCh * c1K);
  for (let oc = 0; oc < c1OutCh; oc += 1) {
    for (let ic = 0; ic < c1InCh; ic += 1) {
      const row = cnn.conv1.weight[oc][ic];
      const base = (oc * c1InCh + ic) * c1K;
      for (let k = 0; k < c1K; k += 1) {
        c1W[base + k] = row[k];
      }
    }
  }

  const c2OutCh = cnn.conv2.bias.length;
  const c2InCh = cnn.conv2.weight[0]?.length ?? c1OutCh;
  const c2K = cnn.conv2.weight[0]?.[0]?.length ?? 3;
  const c2W = new Float64Array(c2OutCh * c2InCh * c2K);
  for (let oc = 0; oc < c2OutCh; oc += 1) {
    for (let ic = 0; ic < c2InCh; ic += 1) {
      const row = cnn.conv2.weight[oc][ic];
      const base = (oc * c2InCh + ic) * c2K;
      for (let k = 0; k < c2K; k += 1) {
        c2W[base + k] = row[k];
      }
    }
  }

  const prepared: PreparedCnn = {
    c1OutCh,
    c1InCh,
    c1K,
    c1W,
    c1B: Float64Array.from(cnn.conv1.bias),
    c2OutCh,
    c2InCh,
    c2K,
    c2W,
    c2B: Float64Array.from(cnn.conv2.bias),
    tabIn: prepareLinear(cnn.tabIn),
    tabLnW: Float64Array.from(cnn.tabLn.weight),
    tabLnB: Float64Array.from(cnn.tabLn.bias),
    tabLnEps: cnn.tabLn.eps ?? 1e-5,
    res1: prepareLinear(cnn.res1),
    res2: prepareLinear(cnn.res2),
    fuse: prepareLinear(cnn.fuse),
    head: prepareLinear(cnn.head),
  };
  preparedCnnCache.set(cnn, prepared);
  return prepared;
}

function reluInPlace(arr: Float64Array): Float64Array {
  for (let i = 0; i < arr.length; i += 1) {
    if (arr[i] < 0) arr[i] = 0;
  }
  return arr;
}

function runCnnForward(
  seq: readonly (readonly number[])[],
  tab: readonly number[],
  artifacts: EnsembleArtifacts,
): Float64Array {
  const { cnn, tabNorm } = artifacts;
  const pCnn = getPreparedCnn(cnn);
  const seqLen = seq.length; // 48

  // Transpose seq[t][ic] -> flat seqT[ic * seqLen + t] for contiguous Conv1d loop
  const seqT = new Float64Array(pCnn.c1InCh * seqLen);
  for (let t = 0; t < seqLen; t += 1) {
    const row = seq[t];
    for (let ic = 0; ic < pCnn.c1InCh; ic += 1) {
      const val = row?.[ic];
      seqT[ic * seqLen + t] = typeof val === 'number' && Number.isFinite(val) ? val : 0;
    }
  }

  // Conv1d(6 -> 24, k=5, pad=2) + ReLU
  const c1Pad = Math.floor(pCnn.c1K / 2);
  const c1 = new Float64Array(pCnn.c1OutCh * seqLen);
  for (let oc = 0; oc < pCnn.c1OutCh; oc += 1) {
    const baseOut = oc * seqLen;
    c1.fill(pCnn.c1B[oc], baseOut, baseOut + seqLen);
    for (let ic = 0; ic < pCnn.c1InCh; ic += 1) {
      const baseIn = ic * seqLen;
      const wBase = (oc * pCnn.c1InCh + ic) * pCnn.c1K;
      for (let k = 0; k < pCnn.c1K; k += 1) {
        const w = pCnn.c1W[wBase + k];
        const shift = k - c1Pad;
        const tStart = shift < 0 ? -shift : 0;
        const tEnd = shift > 0 ? seqLen - shift : seqLen;
        for (let t = tStart; t < tEnd; t += 1) {
          c1[baseOut + t] += w * seqT[baseIn + t + shift];
        }
      }
    }
    for (let t = 0; t < seqLen; t += 1) {
      if (c1[baseOut + t] < 0) c1[baseOut + t] = 0;
    }
  }

  // Conv1d(24 -> 32, k=3, pad=1) + ReLU
  const c2Pad = Math.floor(pCnn.c2K / 2);
  const c2 = new Float64Array(pCnn.c2OutCh * seqLen);
  for (let oc = 0; oc < pCnn.c2OutCh; oc += 1) {
    const baseOut = oc * seqLen;
    c2.fill(pCnn.c2B[oc], baseOut, baseOut + seqLen);
    for (let ic = 0; ic < pCnn.c2InCh; ic += 1) {
      const baseIn = ic * seqLen;
      const wBase = (oc * pCnn.c2InCh + ic) * pCnn.c2K;
      for (let k = 0; k < pCnn.c2K; k += 1) {
        const w = pCnn.c2W[wBase + k];
        const shift = k - c2Pad;
        const tStart = shift < 0 ? -shift : 0;
        const tEnd = shift > 0 ? seqLen - shift : seqLen;
        for (let t = tStart; t < tEnd; t += 1) {
          c2[baseOut + t] += w * c1[baseIn + t + shift];
        }
      }
    }
    for (let t = 0; t < seqLen; t += 1) {
      if (c2[baseOut + t] < 0) c2[baseOut + t] = 0;
    }
  }

  // GlobalAvgPool + GlobalMaxPool -> 64
  const poolVec = new Float64Array(pCnn.c2OutCh * 2);
  if (seqLen > 0) {
    for (let oc = 0; oc < pCnn.c2OutCh; oc += 1) {
      const base = oc * seqLen;
      let sum = 0;
      let mx = -Infinity;
      for (let t = 0; t < seqLen; t += 1) {
        const val = c2[base + t];
        sum += val;
        if (val > mx) mx = val;
      }
      poolVec[oc] = sum / seqLen;
      poolVec[pCnn.c2OutCh + oc] = mx;
    }
  }

  // Tabular branch: Linear(24->48) -> LayerNorm -> ReLU -> ResBlock + ReLU
  const tabStd = new Float64Array(tab.length);
  for (let i = 0; i < tab.length; i += 1) {
    const s = Math.abs(tabNorm.std[i]) > 1e-8 ? tabNorm.std[i] : 1;
    const rawTab = tab[i];
    const safeTab = typeof rawTab === 'number' && Number.isFinite(rawTab) ? rawTab : 0;
    tabStd[i] = (safeTab - tabNorm.mean[i]) / s;
  }
  const h0 = reluInPlace(
    layerNormForwardPrepared(
      linearForwardPrepared(tabStd, pCnn.tabIn),
      pCnn.tabLnW,
      pCnn.tabLnB,
      pCnn.tabLnEps,
    ),
  );
  const r1 = reluInPlace(linearForwardPrepared(h0, pCnn.res1));
  const r2 = linearForwardPrepared(r1, pCnn.res2);
  const hRes = new Float64Array(h0.length);
  for (let i = 0; i < h0.length; i += 1) {
    const v = r2[i] + h0[i];
    hRes[i] = v > 0 ? v : 0;
  }

  // Fusion: concat(poolVec[64], hRes[48]) -> Linear(112->48) + ReLU -> Linear(48->6)
  const fusedIn = new Float64Array(poolVec.length + hRes.length);
  fusedIn.set(poolVec, 0);
  fusedIn.set(hRes, poolVec.length);
  const f1 = reluInPlace(linearForwardPrepared(fusedIn, pCnn.fuse));
  return linearForwardPrepared(f1, pCnn.head);
}

// ============================================================================
// Model B: LightGBM Flat-Tree Traversal
// ============================================================================

interface PreparedLgbmHead {
  baseScore: number;
  numTrees: number;
  treeStarts: Int32Array;
  feat: Int16Array;
  thresh: Float64Array;
  left: Int32Array;
  right: Int32Array;
}

const preparedLgbmCache = new WeakMap<LgbmHeadArtifacts, PreparedLgbmHead>();

function getPreparedLgbmHead(head: LgbmHeadArtifacts): PreparedLgbmHead {
  const cached = preparedLgbmCache.get(head);
  if (cached) return cached;

  const numTrees = head.trees.length;
  let totalNodes = 0;
  for (let t = 0; t < numTrees; t += 1) {
    totalNodes += head.trees[t].length;
  }

  const treeStarts = new Int32Array(numTrees);
  const feat = new Int16Array(totalNodes);
  const thresh = new Float64Array(totalNodes);
  const left = new Int32Array(totalNodes);
  const right = new Int32Array(totalNodes);

  let offset = 0;
  for (let t = 0; t < numTrees; t += 1) {
    treeStarts[t] = offset;
    const tree = head.trees[t];
    for (let n = 0; n < tree.length; n += 1) {
      const node = tree[n];
      feat[offset + n] = node[0];
      thresh[offset + n] = node[1];
      left[offset + n] = node[2];
      right[offset + n] = node[3];
    }
    offset += tree.length;
  }

  const prepared: PreparedLgbmHead = {
    baseScore: head.baseScore,
    numTrees,
    treeStarts,
    feat,
    thresh,
    left,
    right,
  };
  preparedLgbmCache.set(head, prepared);
  return prepared;
}

function evalLgbmHead(feats: readonly number[], head: LgbmHeadArtifacts): number {
  const p = getPreparedLgbmHead(head);
  let total = p.baseScore;
  const { numTrees, treeStarts, feat, thresh, left, right } = p;
  for (let t = 0; t < numTrees; t += 1) {
    const start = treeStarts[t];
    let idx = start;
    while (true) {
      const f = feat[idx];
      if (f === -1) {
        total += thresh[idx];
        break;
      }
      const rawVal = feats[f];
      const val = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : 0;
      idx = start + (val <= thresh[idx] ? left[idx] : right[idx]);
    }
  }
  return total;
}

// ============================================================================
// Model C: Quantized Cosine-Similarity Historical Analog Engine
// ============================================================================

interface AnalogEvalResult {
  drop4h: number;
  drop12h: number;
  drop24h: number;
  upside24h: number;
  optTp24h: number;
  optSl24h: number;
  summary: EnsembleAnalogSummary;
}

function percentileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

interface PreparedAnalogBank {
  count: number;
  dims: number;
  flatV: Int8Array;
  norms: Float64Array;
  r4: Float64Array;
  r24: Float64Array;
  mg24: Float64Array;
  md24: Float64Array;
}

const preparedAnalogCache = new WeakMap<AnalogArtifacts, PreparedAnalogBank>();

function getPreparedAnalogBank(analog: AnalogArtifacts): PreparedAnalogBank {
  const cached = preparedAnalogCache.get(analog);
  if (cached) return cached;

  const count = analog.states.length;
  const dims = analog.featureIndices.length;
  const flatV = new Int8Array(count * dims);
  const norms = new Float64Array(count);
  const r4 = new Float64Array(count);
  const r24 = new Float64Array(count);
  const mg24 = new Float64Array(count);
  const md24 = new Float64Array(count);

  for (let i = 0; i < count; i += 1) {
    const st = analog.states[i];
    const base = i * dims;
    let normSq = 0;
    for (let k = 0; k < dims; k += 1) {
      const val = st.v[k];
      flatV[base + k] = val;
      normSq += val * val;
    }
    norms[i] = Math.sqrt(normSq);
    r4[i] = st.r4;
    r24[i] = st.r24;
    mg24[i] = st.mg24;
    md24[i] = st.md24;
  }

  const bank: PreparedAnalogBank = { count, dims, flatV, norms, r4, r24, mg24, md24 };
  preparedAnalogCache.set(analog, bank);
  return bank;
}

function runAnalogEngine(feats: readonly number[], analog: AnalogArtifacts): AnalogEvalResult {
  const bank = getPreparedAnalogBank(analog);
  if (bank.count === 0) {
    return {
      drop4h: 0.5,
      drop12h: 0.5,
      drop24h: 0.5,
      upside24h: 0.5,
      optTp24h: 0.08,
      optSl24h: 0.08,
      summary: {
        sampleCount: 0,
        medianReturn24hPct: 0,
        p25Return24hPct: 0,
        p75Return24hPct: 0,
        dropRatePct: 50,
        upsideRatePct: 50,
        dropCount: 0,
        upsideCount: 0,
        medianReturn4hPct: 0,
      },
    };
  }
  const dims = bank.dims;
  const q = new Int32Array(dims);
  let qNormSq = 0;
  for (let k = 0; k < dims; k += 1) {
    const rawCandidate = feats[analog.featureIndices[k]];
    const rawVal =
      typeof rawCandidate === 'number' && Number.isFinite(rawCandidate) ? rawCandidate : 0;
    const s = Math.abs(analog.std[k]) > 1e-8 ? analog.std[k] : 1;
    const z = (rawVal - analog.mean[k]) / s;
    const quantized = clamp(Math.round(z * analog.quantScale), -127, 127);
    q[k] = quantized;
    qNormSq += quantized * quantized;
  }
  const qNorm = Math.sqrt(qNormSq);

  const kCount = Math.min(Math.max(1, analog.topK), bank.count);
  const topIdx = new Int32Array(kCount);
  const topCos = new Float64Array(kCount);
  topCos.fill(-Infinity);
  let minPos = 0;
  let minVal = -Infinity;

  for (let i = 0; i < bank.count; i += 1) {
    const base = i * dims;
    let dot = 0;
    for (let k = 0; k < dims; k += 1) {
      dot += q[k] * bank.flatV[base + k];
    }
    const sNorm = bank.norms[i];
    const cos = qNorm > 0 && sNorm > 0 ? dot / (qNorm * sNorm) : 0;

    if (cos > minVal) {
      topIdx[minPos] = i;
      topCos[minPos] = cos;
      // Find new minimum in topK
      let nextMinPos = 0;
      let nextMinVal = topCos[0];
      for (let m = 1; m < kCount; m += 1) {
        if (topCos[m] < nextMinVal) {
          nextMinVal = topCos[m];
          nextMinPos = m;
        }
      }
      minPos = nextMinPos;
      minVal = nextMinVal;
    }
  }

  let posWeightSum = 0;
  for (let i = 0; i < kCount; i += 1) {
    if (topCos[i] > 0) posWeightSum += topCos[i];
  }
  const useUniform = posWeightSum <= 1e-12;
  const denom = useUniform ? kCount : posWeightSum;

  let drop4h = 0;
  let drop12h = 0;
  let drop24h = 0;
  let upside24h = 0;
  let dropCount = 0;
  let upsideCount = 0;
  let tpSum = 0;
  let slSum = 0;
  const r24List = new Array<number>(kCount);
  const r4List = new Array<number>(kCount);

  for (let i = 0; i < kCount; i += 1) {
    const idx = topIdx[i];
    const w = useUniform ? 1 : Math.max(0, topCos[i]);
    const stR4 = bank.r4[idx];
    const stMg24 = bank.mg24[idx];
    const stMd24 = bank.md24[idx];
    if (stR4 <= -30) drop4h += w;
    if (stMd24 <= -40) drop12h += w;
    if (stMd24 <= -50) {
      drop24h += w;
      dropCount += 1;
    }
    if (stMg24 >= 50) {
      upside24h += w;
      upsideCount += 1;
    }
    tpSum += w * Math.max(stMg24, 0);
    slSum += w * Math.max(-stMd24, 0);
    r24List[i] = bank.r24[idx] / 10;
    r4List[i] = stR4 / 10;
  }

  drop4h /= denom;
  drop12h /= denom;
  drop24h /= denom;
  upside24h /= denom;
  const optTp24h = clamp(tpSum / denom / 1000, 0.02, 0.35);
  const optSl24h = clamp(slSum / denom / 1000, 0.02, 0.35);

  r24List.sort((a, b) => a - b);
  r4List.sort((a, b) => a - b);

  return {
    drop4h,
    drop12h,
    drop24h,
    upside24h,
    optTp24h,
    optSl24h,
    summary: {
      sampleCount: kCount,
      medianReturn24hPct: round1(percentileSorted(r24List, 0.5)),
      p25Return24hPct: round1(percentileSorted(r24List, 0.25)),
      p75Return24hPct: round1(percentileSorted(r24List, 0.75)),
      dropRatePct: round1(drop24h * 100),
      upsideRatePct: round1(upside24h * 100),
      dropCount,
      upsideCount,
      medianReturn4hPct: round1(percentileSorted(r4List, 0.5)),
    },
  };
}

// ============================================================================
// Calibrated Meta-Stacker (Val Logit Weights + Temperature + Isotonic Lookup)
// ============================================================================

function applyIsotonic(p: number, isoX?: number[], isoY?: number[]): number {
  if (!isoX || !isoY || isoX.length < 2 || isoX.length !== isoY.length) {
    return p;
  }
  if (p <= isoX[0]) return isoY[0];
  const last = isoX.length - 1;
  if (p >= isoX[last]) return isoY[last];
  for (let i = 0; i < last; i += 1) {
    if (p >= isoX[i] && p <= isoX[i + 1]) {
      const dx = isoX[i + 1] - isoX[i];
      if (dx <= 1e-12) return isoY[i];
      const frac = (p - isoX[i]) / dx;
      return isoY[i] + frac * (isoY[i + 1] - isoY[i]);
    }
  }
  return isoY[last];
}

function evalStackerHead(
  cnnLogit: number,
  lgbmLogit: number,
  analogProb: number,
  head: StackerHeadArtifacts,
): number {
  const pClamped = clamp(analogProb, 1e-4, 1 - 1e-4);
  const analogLogit = Math.log(pClamped / (1 - pClamped));
  const temp = Math.max(head.temp, 1e-6);
  const z =
    (head.weights[0] * cnnLogit +
      head.weights[1] * lgbmLogit +
      head.weights[2] * analogLogit +
      head.bias) /
    temp;
  const pTemp = sigmoid(z);
  return clamp(applyIsotonic(pTemp, head.isoX, head.isoY), 0, 1);
}

/**
 * Runs pure numerical inference from pre-extracted features (used directly by parity tests).
 */
export function inferEnsembleFromFeatures(
  features: EnsembleFeatures,
  artifacts: EnsembleArtifacts = getDefaultEnsembleArtifacts(),
): EnsembleRawInference {
  const cnnOut = runCnnForward(features.seq, features.tab, artifacts);
  const cnnDrop4hLogit = cnnOut[0];
  const cnnDrop12hLogit = cnnOut[1];
  const cnnDrop24hLogit = cnnOut[2];
  const cnnUpside24hLogit = cnnOut[3];
  const cnnTp = clamp(cnnOut[4], 0.02, 0.35);
  const cnnSl = clamp(cnnOut[5], 0.02, 0.35);

  const lgbmDrop4hLogit = evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.drop4h);
  const lgbmDrop12hLogit = evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.drop12h);
  const lgbmDrop24hLogit = evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.drop24h);
  const lgbmUpside24hLogit = evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.upside24h);
  const lgbmTp = clamp(evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.optTp24h), 0.02, 0.35);
  const lgbmSl = clamp(evalLgbmHead(features.lgbmFeats, artifacts.lgbm.heads.optSl24h), 0.02, 0.35);

  const analog = runAnalogEngine(features.lgbmFeats, artifacts.analog);

  const stackedDrop4h = evalStackerHead(
    cnnDrop4hLogit,
    lgbmDrop4hLogit,
    analog.drop4h,
    artifacts.stacker.drop4h,
  );
  const stackedDrop12h = evalStackerHead(
    cnnDrop12hLogit,
    lgbmDrop12hLogit,
    analog.drop12h,
    artifacts.stacker.drop12h,
  );
  const stackedDrop24h = evalStackerHead(
    cnnDrop24hLogit,
    lgbmDrop24hLogit,
    analog.drop24h,
    artifacts.stacker.drop24h,
  );
  const stackedUpside24h = evalStackerHead(
    cnnUpside24hLogit,
    lgbmUpside24hLogit,
    analog.upside24h,
    artifacts.stacker.upside24h,
  );

  const [wtpCnn, wtpLgbm, wtpAnalog] = artifacts.stacker.tpBlend;
  const [wslCnn, wslLgbm, wslAnalog] = artifacts.stacker.slBlend;

  const blendedTp = clamp(wtpCnn * cnnTp + wtpLgbm * lgbmTp + wtpAnalog * analog.optTp24h, 0.02, 0.35);
  const blendedSl = clamp(wslCnn * cnnSl + wslLgbm * lgbmSl + wslAnalog * analog.optSl24h, 0.02, 0.35);

  return {
    cnnDrop4h: sigmoid(cnnDrop4hLogit),
    cnnDrop12h: sigmoid(cnnDrop12hLogit),
    cnnDrop24h: sigmoid(cnnDrop24hLogit),
    cnnUpside24h: sigmoid(cnnUpside24hLogit),
    lgbmDrop4h: sigmoid(lgbmDrop4hLogit),
    lgbmDrop12h: sigmoid(lgbmDrop12hLogit),
    lgbmDrop24h: sigmoid(lgbmDrop24hLogit),
    lgbmUpside24h: sigmoid(lgbmUpside24hLogit),
    analogDrop4h: analog.drop4h,
    analogDrop12h: analog.drop12h,
    analogDrop24h: analog.drop24h,
    analogUpside24h: analog.upside24h,
    stackedDrop4h,
    stackedDrop12h,
    stackedDrop24h,
    stackedUpside24h,
    tpPct: blendedTp * 100,
    slPct: blendedSl * 100,
    analogSummary: analog.summary,
  };
}

// ============================================================================
// Decision, RugCheck Safety Cap, Receipt, Position Plan & Causal Proof
// ============================================================================

export const EMPIRICAL_BASE_RATES_24H = {
  upside24hPct: 22.9,
  drop24hPct: 27.0,
  testDrop24hPct: 31.34,
  flat24hPct: 55.2,
} as const;

export const THREE_PILLAR_LEGEND =
  'Confidence % = how strongly each check supports its rating · Weight % = how much it counts toward the final call';

export const DEFAULT_XGB_ACTIVE_HEADS = ['drop4h', 'drop12h', 'drop24h', 'optSl24h'] as const;

const BASE_UPSIDE_RATE = EMPIRICAL_BASE_RATES_24H.upside24hPct / 100;
const BASE_DROP_RATE = EMPIRICAL_BASE_RATES_24H.drop24hPct / 100;
const REALISTIC_FRICTION_PCT = 0.5;

/**
 * Formats a 5-state TradingVerdict into clean display copy.
 */
export function formatVerdictLabel(
  verdict: TradingVerdict,
): 'STRONG BUY' | 'BUY' | 'WAIT' | 'SELL' | 'AVOID' {
  switch (verdict) {
    case 'STRONG_BUY':
      return 'STRONG BUY';
    case 'BUY':
      return 'BUY';
    case 'SELL':
      return 'SELL';
    case 'AVOID':
      return 'AVOID';
    case 'WAIT':
    default:
      return 'WAIT';
  }
}

/**
 * Backward-compatible mapping from the 5-state TradingVerdict to legacy EnsembleAction
 * so alerts, portfolioTriage, exitLadder, and trackRecord continue working seamlessly.
 */
export function mapVerdictToLegacyAction(
  verdict: TradingVerdict,
  opts?: {
    critical?: boolean;
    safetyCapApplied?: boolean;
    dropProb4hPct?: number | null;
    dropProb24hPct?: number | null;
    highConvictionBearish?: boolean;
  },
): EnsembleAction {
  switch (verdict) {
    case 'AVOID':
      return 'STOP_LOSS_RISK';
    case 'SELL': {
      if (opts?.safetyCapApplied && !opts?.critical) {
        return 'SCALE_OUT';
      }
      const d4 = typeof opts?.dropProb4hPct === 'number' && Number.isFinite(opts.dropProb4hPct)
        ? opts.dropProb4hPct
        : 0;
      const d24 = typeof opts?.dropProb24hPct === 'number' && Number.isFinite(opts.dropProb24hPct)
        ? opts.dropProb24hPct
        : 0;
      if (d4 >= 55 && d24 >= 52) {
        return 'STOP_LOSS_RISK';
      }
      if (d24 >= 66 || opts?.highConvictionBearish) {
        return 'TAKE_PROFIT';
      }
      return 'SCALE_OUT';
    }
    case 'STRONG_BUY':
    case 'BUY':
      return 'HOLD';
    case 'WAIT':
    default:
      return 'WAIT_NO_EDGE';
  }
}

/**
 * Backward-compatible mapping from legacy EnsembleAction to the 5-state TradingVerdict.
 */
export function mapLegacyActionToVerdict(
  action: EnsembleAction,
  opts?: {
    safetyCapApplied?: boolean;
    critical?: boolean;
    estTradingCostPct?: number | null;
    rewardRiskRatio?: number | null;
    convictionTier?: ConvictionTier;
  },
): TradingVerdict {
  if (
    opts?.critical ||
    (typeof opts?.estTradingCostPct === 'number' &&
      Number.isFinite(opts.estTradingCostPct) &&
      opts.estTradingCostPct > 3)
  ) {
    return 'AVOID';
  }
  switch (action) {
    case 'STOP_LOSS_RISK':
      return 'AVOID';
    case 'TAKE_PROFIT':
    case 'SCALE_OUT':
      return 'SELL';
    case 'HOLD':
      return opts?.convictionTier === 'HIGH' && (opts?.rewardRiskRatio ?? 0) >= 1.6
        ? 'STRONG_BUY'
        : 'BUY';
    case 'WAIT_NO_EDGE':
    default:
      return 'WAIT';
  }
}

/**
 * Formats an EnsembleAction into concise institutional trader UI copy.
 */
export function formatTraderActionLabel(action: EnsembleAction): string {
  switch (action) {
    case 'TAKE_PROFIT':
      return 'Take Profit';
    case 'SCALE_OUT':
      return 'Trim';
    case 'HOLD':
      return 'Hold';
    case 'STOP_LOSS_RISK':
      return 'Exit Risk';
    case 'WAIT_NO_EDGE':
    default:
      return 'Wait';
  }
}

export type SafetyCapVerdict = 'Sell now' | 'Sell some';

/** True when a hard safety cap is driven by a critical contract risk (vs. insider/unlocked-LP caps). */
export function isCriticalSafetyCap(input: {
  rugCritical?: boolean | null;
  safetyCapReason?: string | null;
}): boolean {
  return Boolean(input.rugCritical) || /critical contract risk/i.test(input.safetyCapReason ?? '');
}

/**
 * Single verdict contract for hard safety caps: critical => Sell now, non-critical cap => Sell some.
 * Returns null when no cap applies (the verdict then comes from the model action).
 */
export function safetyCapVerdict(input: {
  safetyCapApplied: boolean;
  critical: boolean;
}): SafetyCapVerdict | null {
  if (!input.safetyCapApplied) return null;
  return input.critical ? 'Sell now' : 'Sell some';
}

function buildPlainSummary(params: {
  action: EnsembleAction;
  safetyCapReason?: string;
}): string {
  if (params.safetyCapReason) {
    return params.action === 'STOP_LOSS_RISK'
      ? 'Safety warning overrides price odds — sell now.'
      : 'Safety warning overrides price odds — consider selling some.';
  }

  switch (params.action) {
    case 'STOP_LOSS_RISK':
      return 'High near-term drop risk — sell now.';
    case 'TAKE_PROFIT':
    case 'SCALE_OUT':
      return 'Higher chance of a dip — consider selling some.';
    case 'HOLD':
      return 'Upside outweighs drop risk — hold for now.';
    case 'WAIT_NO_EDGE':
    default:
      return 'Mixed signals — hold for now.';
  }
}

interface PillarContext {
  candlesHourly: readonly OhlcvCandle[];
  candlesDaily?: readonly OhlcvCandle[];
  dexFlow?: DexFlowSummary | null;
  volatilityAtr14Pct: number;
  volumeSpike6v72: number;
  seqMeanRet6h: number;
  rawDrop4h: number;
  rawDrop24h: number;
  rawUpside24h: number;
  analogDrop24h: number;
  analogUpside24h: number;
  analogMedian24hPct: number;
  analogSampleCount: number;
  tp1Pct: number;
  slPct: number;
  estTradingCostPct: number | null;
  effectiveLiquidityUsd: number | null;
  isWrappedSol: boolean;
  safetyCapApplied: boolean;
  isCriticalSafety: boolean;
  safetyCapReason: string | null;
}

function evaluateTrendPillarFromOhlcv(
  candlesHourly: readonly OhlcvCandle[],
  candlesDaily?: readonly OhlcvCandle[],
): { pillar: TrendPillar; score: number } {
  const sorted = normalizeCandles(candlesHourly);
  const closes = sorted.map((c) => c.close);
  const n = closes.length;
  const current = closes[n - 1] ?? 1;

  const ema9Arr = computeEmaSeries(closes, 9);
  const ema21Arr = computeEmaSeries(closes, 21);
  const ema50Arr = computeEmaSeries(closes, 50);
  const ema9 = ema9Arr[n - 1] ?? current;
  const ema21 = ema21Arr[n - 1] ?? current;
  const ema50 = ema50Arr[n - 1] ?? current;

  const spreadFast = clamp(((current - ema9) / Math.max(current, 1e-12)) * 18, -1, 1);
  const spreadMid = clamp(((ema9 - ema21) / Math.max(current, 1e-12)) * 22, -1, 1);
  const spreadSlow = clamp(((ema21 - ema50) / Math.max(current, 1e-12)) * 18, -1, 1);
  const alignedUp = current > ema9 && ema9 > ema21 && ema21 > ema50 ? 0.25 : 0;
  const alignedDown = current < ema9 && ema9 < ema21 && ema21 < ema50 ? -0.25 : 0;
  const maScore = clamp((spreadFast + spreadMid + spreadSlow) / 3 + alignedUp + alignedDown, -1, 1);

  const ret24h = n > 24 ? clamp((current / closes[n - 25] - 1) * 5, -1, 1) : 0;
  const idx7d = Math.max(0, n - 168);
  const ret7d = n > 48 ? clamp((current / closes[idx7d] - 1) * 2.5, -1, 1) : ret24h;

  const dailySorted = candlesDaily ? normalizeCandles(candlesDaily) : [];
  let ret30d = ret7d;
  if (dailySorted.length >= 10) {
    const dIdx = Math.max(0, dailySorted.length - 30);
    const ref = dailySorted[dIdx].close;
    if (ref > 0) ret30d = clamp((current / ref - 1) * 1.4, -1, 1);
  }
  const tfScore = clamp(ret24h * 0.4 + ret7d * 0.35 + ret30d * 0.25, -1, 1);

  let swingScore = 0;
  if (n >= 48) {
    const recent = sorted.slice(n - 24);
    const prior = sorted.slice(n - 48, n - 24);
    let rHi = -Infinity;
    let rLo = Infinity;
    let pHi = -Infinity;
    let pLo = Infinity;
    for (const c of recent) {
      if (c.high > rHi) rHi = c.high;
      if (c.low < rLo) rLo = c.low;
    }
    for (const c of prior) {
      if (c.high > pHi) pHi = c.high;
      if (c.low < pLo) pLo = c.low;
    }
    if (rHi > pHi && rLo >= pLo) swingScore = 0.7;
    else if (rHi <= pHi && rLo < pLo) swingScore = -0.7;
    else if (rLo > pLo) swingScore = 0.35;
    else if (rHi < pHi) swingScore = -0.35;
  }

  const score = clamp(maScore * 0.45 + tfScore * 0.35 + swingScore * 0.2, -1, 1);
  let ratingLabel: TrendPillar['ratingLabel'] = 'Neutral';
  let sentiment: PillarSentiment = 'neutral';
  let confidencePct: number;
  let summary: string;

  if (score >= 0.16) {
    ratingLabel = 'Bullish';
    sentiment = 'positive';
    confidencePct = Math.round(clamp(55 + (score - 0.16) * 48, 55, 95));
    summary =
      alignedUp > 0
        ? 'Price holds above 24h, 7d, and 30d averages with higher lows.'
        : 'Short-term and 7-day price averages point upward.';
  } else if (score <= -0.16) {
    ratingLabel = 'Bearish';
    sentiment = 'negative';
    confidencePct = Math.round(clamp(55 + (-score - 0.16) * 48, 55, 95));
    summary =
      alignedDown < 0
        ? 'Price trades below 24h, 7d, and 30d averages with lower highs.'
        : 'Recent price averages lean downward across short and weekly windows.';
  } else {
    confidencePct = Math.round(clamp(70 - Math.abs(score) * 110, 48, 72));
    summary = 'Price hovers near recent averages with no clear multi-day direction.';
  }

  return {
    pillar: {
      id: 'trend',
      title: 'Trend',
      ratingLabel,
      sentiment,
      confidencePct,
      weightPct: 35,
      summary,
    },
    score,
  };
}

function resolveFlowBuyShare(dexFlow?: DexFlowSummary | null): {
  buyerShare: number | null;
  sellAccel: number;
} {
  if (!dexFlow?.available) return { buyerShare: null, sellAccel: 0 };
  const ratios: Array<{ val: number; w: number }> = [];
  const addRatio = (
    ratio: number | null | undefined,
    buys: number | null | undefined,
    sells: number | null | undefined,
    w: number,
  ) => {
    if (typeof ratio === 'number' && Number.isFinite(ratio)) {
      ratios.push({ val: clamp(ratio, 0, 1), w });
    } else if (
      typeof buys === 'number' &&
      Number.isFinite(buys) &&
      buys >= 0 &&
      typeof sells === 'number' &&
      Number.isFinite(sells) &&
      sells >= 0 &&
      buys + sells > 0
    ) {
      ratios.push({ val: clamp(buys / (buys + sells), 0, 1), w });
    }
  };
  addRatio(dexFlow.buySellRatio5m, dexFlow.buys5m, dexFlow.sells5m, 0.35);
  addRatio(dexFlow.buySellRatio1h, dexFlow.buys1h, dexFlow.sells1h, 0.4);
  addRatio(dexFlow.buySellRatio6h, dexFlow.buys6h, dexFlow.sells6h, 0.25);

  if (ratios.length === 0) {
    return {
      buyerShare: null,
      sellAccel:
        typeof dexFlow.sellAccel5mVs1h === 'number' && Number.isFinite(dexFlow.sellAccel5mVs1h)
          ? clamp(dexFlow.sellAccel5mVs1h, -1, 1)
          : 0,
    };
  }
  const wSum = ratios.reduce((acc, r) => acc + r.w, 0);
  const buyerShare = ratios.reduce((acc, r) => acc + r.val * r.w, 0) / wSum;
  const sellAccel =
    typeof dexFlow.sellAccel5mVs1h === 'number' && Number.isFinite(dexFlow.sellAccel5mVs1h)
      ? clamp(dexFlow.sellAccel5mVs1h, -1, 1)
      : 0;
  return { buyerShare, sellAccel };
}

function evaluateMomentumPatternsPillar(ctx: PillarContext): {
  pillar: MomentumPatternsPillar;
  score: number;
  upRatio: number;
  dropRatio: number;
  upLift: number;
  dropLift: number;
  pDirUp: number;
  pDirDown: number;
} {
  const upRatio = Math.max(0.05, ctx.rawUpside24h / BASE_UPSIDE_RATE);
  const dropRatio = Math.max(0.05, ctx.rawDrop24h / BASE_DROP_RATE);
  const upLift = clamp(upRatio - 1, -1, 2.5);
  const dropLift = clamp(dropRatio - 1, -1, 2.5);
  const pDirUp = upRatio / (upRatio + dropRatio);
  const pDirDown = 1 - pDirUp;

  const analogRatioUp = Math.max(0.05, ctx.analogUpside24h / BASE_UPSIDE_RATE);
  const analogRatioDown = Math.max(0.05, ctx.analogDrop24h / BASE_DROP_RATE);
  const analogDirUp = analogRatioUp / (analogRatioUp + analogRatioDown);
  const analogScore =
    ctx.analogSampleCount >= 4
      ? clamp((analogDirUp - 0.5) * 2.2 + clamp(ctx.analogMedian24hPct / 10, -0.25, 0.25), -1, 1)
      : 0;

  const modelLiftScore = clamp((pDirUp - 0.5) * 2.8, -1, 1);
  const { buyerShare, sellAccel } = resolveFlowBuyShare(ctx.dexFlow);
  const flowScore =
    buyerShare !== null ? clamp((buyerShare - 0.5) * 2.4 - sellAccel * 0.35, -1, 1) : 0;

  const volBoost = clamp(ctx.volumeSpike6v72 / 1.5, 0, 1);
  const volDir = ctx.seqMeanRet6h >= 0 ? volBoost * 0.35 : -volBoost * 0.35;
  const drop4Penalty = ctx.rawDrop4h >= 0.5 ? -clamp((ctx.rawDrop4h - 0.45) * 1.4, 0, 0.5) : 0;

  let rawScore: number;
  if (buyerShare !== null) {
    rawScore = clamp(
      modelLiftScore * 0.45 + analogScore * 0.2 + flowScore * 0.25 + volDir + drop4Penalty,
      -1,
      1,
    );
  } else {
    rawScore = clamp(modelLiftScore * 0.65 + analogScore * 0.25 + volDir + drop4Penalty, -1, 1);
  }

  const drop24Pct = ctx.rawDrop24h * 100;
  const up24Pct = ctx.rawUpside24h * 100;
  const isTwoWaySplit = drop24Pct >= 45 && up24Pct >= 45 && Math.abs(drop24Pct - up24Pct) < 8;
  const isLowVolChop = ctx.rawUpside24h < BASE_UPSIDE_RATE * 0.95 && ctx.rawDrop24h < BASE_DROP_RATE * 0.95;

  const score = isTwoWaySplit ? 0 : isLowVolChop ? clamp(rawScore * 0.4, -0.11, 0.11) : rawScore;

  let ratingLabel: MomentumPatternsPillar['ratingLabel'] = 'Neutral';
  let sentiment: PillarSentiment = 'neutral';
  let confidencePct: number;
  let summary: string;

  if (score >= 0.12) {
    ratingLabel = 'Positive';
    sentiment = 'positive';
    confidencePct = Math.round(clamp(54 + (score - 0.12) * 46, 54, 95));
    summary =
      buyerShare !== null && buyerShare >= 0.53
        ? 'Buyer flow leads recent trades and historical patterns tilt higher.'
        : 'Trading momentum and historical pattern matches lean higher.';
  } else if (score <= -0.12) {
    ratingLabel = 'Negative';
    sentiment = 'negative';
    confidencePct = Math.round(clamp(54 + (-score - 0.12) * 46, 54, 95));
    summary =
      buyerShare !== null && buyerShare <= 0.47
        ? 'Seller flow leads recent trades and historical patterns tilt lower.'
        : 'Selling pressure and historical pattern matches lean lower.';
  } else {
    confidencePct = Math.round(clamp(68 - Math.abs(score) * 110, 45, 70));
    summary = isTwoWaySplit
      ? 'Upside and downside odds are roughly split with heavy two-way swings.'
      : 'Buyer and seller pressure look balanced without a clear directional burst.';
  }

  return {
    pillar: {
      id: 'momentum_patterns',
      title: 'Momentum & Patterns',
      ratingLabel,
      sentiment,
      confidencePct,
      weightPct: 40,
      summary,
    },
    score,
    upRatio,
    dropRatio,
    upLift,
    dropLift,
    pDirUp,
    pDirDown,
  };
}

function evaluateRiskSafetyPillar(ctx: PillarContext): {
  pillar: RiskSafetyPillar;
  isHighTradeCost: boolean;
  isIlliquidTrap: boolean;
} {
  const isHighTradeCost = ctx.estTradingCostPct !== null && ctx.estTradingCostPct > 3;
  const isIlliquidTrap =
    ctx.effectiveLiquidityUsd !== null && ctx.effectiveLiquidityUsd < 15_000 && !ctx.isWrappedSol;

  const volNorm = clamp((ctx.volatilityAtr14Pct - 0.012) / 0.055, 0, 1);
  const floorNorm = clamp((ctx.slPct - 4.5) / 14, 0, 1);
  const tailNorm = clamp((ctx.rawDrop24h * 100 - 27) / 40, 0, 1);
  const costNorm = clamp((ctx.estTradingCostPct ?? 0.5) / 3, 0, 1);
  const riskScore = clamp(
    volNorm * 0.35 + floorNorm * 0.25 + tailNorm * 0.25 + costNorm * 0.15,
    0,
    1,
  );

  const overrideActive = ctx.isCriticalSafety || isHighTradeCost || isIlliquidTrap || ctx.safetyCapApplied;
  let overrideReason: string | null = null;
  if (ctx.isCriticalSafety) {
    overrideReason = 'Serious token safety hazard flagged';
  } else if (isHighTradeCost) {
    overrideReason = 'Trading cost exceeds 3% on a $1k order';
  } else if (isIlliquidTrap) {
    overrideReason = 'Shallow pool depth makes execution costly';
  } else if (ctx.safetyCapApplied) {
    overrideReason = 'Token safety check restricts buying';
  }

  const drop24Pct = ctx.rawDrop24h * 100;
  const drop4Pct = ctx.rawDrop4h * 100;
  const isHighRisk =
    overrideActive || riskScore >= 0.58 || (drop4Pct >= 48 && drop24Pct >= 55);
  const isMediumRisk =
    !isHighRisk &&
    (riskScore >= 0.30 ||
      (ctx.estTradingCostPct !== null && ctx.estTradingCostPct >= 1.2) ||
      (ctx.effectiveLiquidityUsd !== null && ctx.effectiveLiquidityUsd < 250_000));

  let ratingLabel: RiskSafetyPillar['ratingLabel'];
  let sentiment: PillarSentiment;
  let confidencePct: number;
  let summary: string;

  if (isHighRisk) {
    ratingLabel = 'High Risk';
    sentiment = 'negative';
    confidencePct = overrideActive
      ? ctx.isCriticalSafety || isHighTradeCost
        ? 94
        : 84
      : Math.round(clamp(62 + (riskScore - 0.5) * 65, 62, 92));
    if (ctx.isCriticalSafety) {
      summary = 'Safety checks flagged a serious token hazard — stay clear.';
    } else if (isHighTradeCost) {
      summary = 'Estimated trading cost exceeds 3% on $1k, eroding upside.';
    } else if (isIlliquidTrap) {
      summary = 'Pool depth is too thin to enter or exit cleanly.';
    } else if (ctx.safetyCapApplied) {
      summary = 'Safety checks flagged supply or pool concerns — avoid new buys.';
    } else {
      summary = 'Elevated volatility and historical downside swings raise loss risk.';
    }
  } else if (isMediumRisk) {
    ratingLabel = 'Medium Risk';
    sentiment = 'neutral';
    confidencePct = Math.round(clamp(58 + (0.58 - riskScore) * 35, 58, 76));
    summary = 'Moderate price swings and standard trading cost call for clear limits.';
  } else {
    ratingLabel = 'Low Risk';
    sentiment = 'positive';
    confidencePct = Math.round(clamp(68 + (0.30 - riskScore) * 85, 68, 92));
    summary = 'Clean token safety checks, solid liquidity depth, and low trading cost.';
  }

  return {
    pillar: {
      id: 'risk_safety',
      title: 'Risk & Safety',
      ratingLabel,
      sentiment,
      confidencePct,
      weightPct: 25,
      summary,
      overrideActive,
      overrideReason,
    },
    isHighTradeCost,
    isIlliquidTrap,
  };
}

function classifyFiveStateVerdict(params: {
  trend: TrendPillar;
  momentumPatterns: MomentumPatternsPillar;
  riskSafety: RiskSafetyPillar;
  upLift: number;
  dropLift: number;
  rawDrop4h: number;
  rawDrop24h: number;
  rawUpside24h: number;
  netExpectedReturnPct: number;
  rewardRiskRatio: number | null;
  safetyCapApplied: boolean;
  isCriticalSafety: boolean;
  isHighTradeCost: boolean;
  isIlliquidTrap: boolean;
}): {
  verdict: TradingVerdict;
  isTwoWaySplit: boolean;
} {
  const drop24Pct = params.rawDrop24h * 100;
  const drop4Pct = params.rawDrop4h * 100;
  const up24Pct = params.rawUpside24h * 100;
  const isTwoWaySplit =
    drop24Pct >= 45 && up24Pct >= 45 && Math.abs(drop24Pct - up24Pct) < 8;
  const isBalancedLowEdge =
    params.rawUpside24h <= 0.25 &&
    params.rawDrop24h <= 0.25 &&
    Math.abs(params.upLift - params.dropLift) < 0.17;
  const highRisk = params.riskSafety.ratingLabel === 'High Risk';

  // 1. AVOID: critical safety hazard, unverified/illiquid trap, >3% $1k cost, or severe negative skew + High Risk
  if (
    params.isCriticalSafety ||
    params.isHighTradeCost ||
    params.isIlliquidTrap ||
    (highRisk &&
      ((params.netExpectedReturnPct < -0.5 && (drop24Pct >= 44 || drop4Pct >= 34)) ||
        (drop4Pct >= 55 && drop24Pct >= 58)))
  ) {
    return { verdict: 'AVOID', isTwoWaySplit };
  }

  // 2. SELL: negative net EV after trading cost, elevated downside lift with weakening trend/flow, or non-critical safety cap
  if (
    (params.safetyCapApplied && !params.isCriticalSafety) ||
    (!isTwoWaySplit &&
      ((params.netExpectedReturnPct < 0 &&
        (params.dropLift >= -0.05 ||
          drop24Pct > up24Pct ||
          params.momentumPatterns.ratingLabel === 'Negative' ||
          params.trend.ratingLabel === 'Bearish')) ||
        (drop24Pct >= 52 && drop24Pct - up24Pct >= 8) ||
        (drop4Pct >= 60 && drop24Pct >= 48 && drop24Pct - up24Pct >= 12)))
  ) {
    return { verdict: 'SELL', isTwoWaySplit };
  }

  // 3. STRONG BUY: clean safety, Low/Medium risk, net EV > 0, R:R >= 1.6x, aligned Bullish Trend + Positive Momentum
  if (
    !isTwoWaySplit &&
    !isBalancedLowEdge &&
    !params.safetyCapApplied &&
    !params.riskSafety.overrideActive &&
    !highRisk &&
    drop24Pct <= 35 &&
    params.netExpectedReturnPct > 0.4 &&
    params.rewardRiskRatio !== null &&
    params.rewardRiskRatio >= 1.6 &&
    params.trend.ratingLabel === 'Bullish' &&
    params.momentumPatterns.ratingLabel === 'Positive'
  ) {
    return { verdict: 'STRONG_BUY', isTwoWaySplit };
  }

  // 4. BUY: clean safety, net EV > 0, R:R >= 1.2x, constructive multi-pillar edge
  const constructivePillars =
    (params.momentumPatterns.ratingLabel === 'Positive' &&
      (params.trend.ratingLabel !== 'Bearish' || params.riskSafety.ratingLabel === 'Low Risk')) ||
    (params.trend.ratingLabel === 'Bullish' &&
      params.momentumPatterns.ratingLabel !== 'Negative' &&
      params.upLift >= 0.1);

  if (
    !isTwoWaySplit &&
    !isBalancedLowEdge &&
    !params.safetyCapApplied &&
    !params.riskSafety.overrideActive &&
    !highRisk &&
    params.netExpectedReturnPct > 0 &&
    params.rewardRiskRatio !== null &&
    params.rewardRiskRatio >= 1.2 &&
    constructivePillars
  ) {
    return { verdict: 'BUY', isTwoWaySplit };
  }

  // 5. WAIT: genuine low-edge chop where expected move does not clear realistic trading friction
  return { verdict: 'WAIT', isTwoWaySplit };
}

function computeOverallConfidencePct(params: {
  verdict: TradingVerdict;
  trend: TrendPillar;
  momentumPatterns: MomentumPatternsPillar;
  riskSafety: RiskSafetyPillar;
}): number {
  const alignmentFor = (sentiment: PillarSentiment, wantPositive: boolean): number => {
    if (sentiment === 'neutral') return 0.5;
    if (wantPositive) return sentiment === 'positive' ? 1 : 0.15;
    return sentiment === 'negative' ? 1 : 0.15;
  };

  if (params.verdict === 'WAIT') {
    const neutralBlend =
      params.trend.confidencePct * 0.35 +
      params.momentumPatterns.confidencePct * 0.4 +
      params.riskSafety.confidencePct * 0.25;
    return Math.round(clamp(neutralBlend * 0.85, 42, 68));
  }

  const wantBullish = params.verdict === 'STRONG_BUY' || params.verdict === 'BUY';
  const tScore = params.trend.confidencePct * alignmentFor(params.trend.sentiment, wantBullish);
  const mScore =
    params.momentumPatterns.confidencePct *
    alignmentFor(params.momentumPatterns.sentiment, wantBullish);
  const rScore =
    params.verdict === 'AVOID'
      ? params.riskSafety.confidencePct
      : params.riskSafety.confidencePct * (wantBullish ? 0.9 : 0.85);
  const weighted = tScore * 0.35 + mScore * 0.4 + rScore * 0.25;
  if (params.verdict === 'STRONG_BUY') return Math.round(clamp(weighted + 8, 68, 95));
  if (params.verdict === 'AVOID' && params.riskSafety.overrideActive) {
    return Math.round(clamp(Math.max(weighted, params.riskSafety.confidencePct), 75, 96));
  }
  return Math.round(clamp(weighted, 52, 92));
}

function buildSynthesisSummary(params: {
  verdict: TradingVerdict;
  confidencePct: number;
  trend: TrendPillar;
  momentumPatterns: MomentumPatternsPillar;
  riskSafety: RiskSafetyPillar;
}): string {
  const verdictLabel = formatVerdictLabel(params.verdict);
  if (params.riskSafety.overrideActive) {
    return `${verdictLabel} (${params.confidencePct}% confidence): ${params.riskSafety.overrideReason ?? 'safety gate overrides trend and momentum'}.`;
  }
  if (params.verdict === 'STRONG_BUY') {
    return `${verdictLabel} (${params.confidencePct}% confidence): Bullish trend, positive momentum, and ${params.riskSafety.ratingLabel.toLowerCase()} align.`;
  }
  if (params.verdict === 'BUY') {
    return `${verdictLabel} (${params.confidencePct}% confidence): ${params.trend.ratingLabel} trend and ${params.momentumPatterns.ratingLabel.toLowerCase()} momentum clear trading costs.`;
  }
  if (params.verdict === 'SELL') {
    return `${verdictLabel} (${params.confidencePct}% confidence): ${params.momentumPatterns.ratingLabel} momentum and ${params.trend.ratingLabel.toLowerCase()} trend tilt downside.`;
  }
  if (params.verdict === 'AVOID') {
    return `${verdictLabel} (${params.confidencePct}% confidence): High risk and weak structure outweigh upside.`;
  }
  return `${verdictLabel} (${params.confidencePct}% confidence): ${params.trend.ratingLabel} trend and ${params.momentumPatterns.ratingLabel.toLowerCase()} momentum lack clear edge over costs.`;
}

function buildWhyThisCall(params: {
  verdict: TradingVerdict;
  trend: TrendPillar;
  momentumPatterns: MomentumPatternsPillar;
  riskSafety: RiskSafetyPillar;
  keyLevels: KeyPriceLevels;
  netExpectedReturnPct: number;
  dexFlow?: DexFlowSummary | null;
  effectiveLiquidityUsd: number | null;
}): WhyThisCallSummary {
  let thesisSentence: string;
  switch (params.verdict) {
    case 'STRONG_BUY':
      thesisSentence = 'Uptrend, buyer demand, and clean safety support strong upside reward.';
      break;
    case 'BUY':
      thesisSentence = 'Constructive trend and buyer momentum favor upside over near-term risk.';
      break;
    case 'SELL':
      thesisSentence = 'Weakening momentum and downside pressure outweigh near-term upside.';
      break;
    case 'AVOID':
      thesisSentence = params.riskSafety.overrideActive
        ? 'High safety or trading cost risk outweighs upside — stay clear.'
        : 'Heavy downside risk and weak structure make buying or holding unsafe.';
      break;
    case 'WAIT':
    default:
      thesisSentence = 'Signals are mixed and expected moves do not clear trading costs.';
      break;
  }

  const reasonsFor: string[] = [];
  const risksToWatch: string[] = [];

  if (params.trend.ratingLabel === 'Bullish') {
    reasonsFor.push(params.trend.summary);
  } else if (params.trend.ratingLabel === 'Bearish') {
    risksToWatch.push(params.trend.summary);
  }

  if (params.momentumPatterns.ratingLabel === 'Positive') {
    reasonsFor.push(params.momentumPatterns.summary);
  } else if (params.momentumPatterns.ratingLabel === 'Negative') {
    risksToWatch.push(params.momentumPatterns.summary);
  }

  if (
    params.keyLevels.rewardRiskRatio !== null &&
    params.keyLevels.rewardRiskRatio >= 1.2 &&
    params.netExpectedReturnPct > 0
  ) {
    reasonsFor.push(
      `Reward vs. risk measures ${params.keyLevels.rewardRiskRatio.toFixed(1)}x toward the +${params.keyLevels.priceTargetPct.toFixed(1)}% price target.`,
    );
  }

  if (params.riskSafety.ratingLabel === 'Low Risk' && !params.riskSafety.overrideActive) {
    const liqNote =
      params.effectiveLiquidityUsd !== null && params.effectiveLiquidityUsd >= 1_000_000
        ? 'Deep pool liquidity keeps trade execution smooth.'
        : params.riskSafety.summary;
    if (reasonsFor.length < 2) {
      reasonsFor.push(liqNote);
    }
  } else if (params.riskSafety.ratingLabel === 'High Risk') {
    risksToWatch.push(params.riskSafety.summary);
  } else if (params.keyLevels.highCostWarning) {
    risksToWatch.push('Estimated trading cost exceeds 3% on a $1k order.');
  } else {
    risksToWatch.push(
      `Downside risk floor sits ${Math.abs(params.keyLevels.riskFloorPct).toFixed(1)}% below current price.`,
    );
  }

  if (reasonsFor.length === 0 && params.verdict !== 'AVOID') {
    const { buyerShare } = resolveFlowBuyShare(params.dexFlow);
    if (buyerShare !== null && buyerShare >= 0.5) {
      reasonsFor.push('Recent buyers slightly outpace sellers in live trading.');
    } else if (params.keyLevels.estTradingCostPct !== null && params.keyLevels.estTradingCostPct <= 1) {
      reasonsFor.push('Low estimated trading cost allows clean entry or exit.');
    } else {
      reasonsFor.push('No critical contract restrictions were flagged.');
    }
  }

  if (risksToWatch.length === 0) {
    risksToWatch.push(
      `Crypto swings can test the ${Math.abs(params.keyLevels.riskFloorPct).toFixed(1)}% risk floor quickly.`,
    );
  }

  return {
    thesisSentence,
    reasonsFor: reasonsFor.slice(0, 2),
    risksToWatch: risksToWatch.slice(0, 2),
  };
}

export function runEnsembleExitForecast(input: EnsembleForecastInput): EnsembleExitForecast {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const validPrice =
    typeof input.currentPriceUsd === 'number' &&
    Number.isFinite(input.currentPriceUsd) &&
    input.currentPriceUsd > 0
      ? input.currentPriceUsd
      : null;

  const features = extractEnsembleFeatures({
    candlesHourly: input.candlesHourly,
    candlesDaily: input.candlesDaily,
    solCandlesHourly: input.solCandlesHourly,
    marketRegime: input.marketRegime,
    rugCheck: input.rugCheck,
    dexFlow: input.dexFlow,
    proBoosters: input.proBoosters,
    exitReality: input.exitReality,
    top10HolderPct: input.top10HolderPct,
    poolAgeHours: input.poolAgeHours,
  });

  if (!features || validPrice === null) {
    const unavailableReason =
      validPrice === null ? 'CURRENT_PRICE_UNAVAILABLE' : 'INSUFFICIENT_OHLCV_HISTORY';
    const receiptSha256 = sha256Hex(
      JSON.stringify({
        available: false,
        mint: input.mint,
        evaluatedAt,
        unavailableReason,
      }),
    );
    return {
      available: false,
      mint: input.mint,
      evaluatedAt,
      currentPriceUsd: validPrice,
      dropProb4hPct: null,
      dropProb12hPct: null,
      dropProb24hPct: null,
      upsideProb24hPct: null,
      modelBreakdown: null,
      analogSummary: null,
      action: 'WAIT_NO_EDGE',
      verdict: 'WAIT',
      verdictLabel: 'WAIT',
      confidencePct: 0,
      netExpectedReturnPct: null,
      rewardRiskRatio: null,
      pillars: null,
      whyThisCall: null,
      keyLevels: null,
      technicalDetails: null,
      takeProfitZone: null,
      stopLossZone: null,
      plainSummary: 'Needs 48h of hourly price history for exit levels.',
      safetyCapApplied: false,
      receiptSha256,
      unavailableReason,
    };
  }

  const artifacts = input.artifacts ?? getDefaultEnsembleArtifacts();
  const raw = inferEnsembleFromFeatures(features, artifacts);

  const dropProb4hPct = clamp(round1(raw.stackedDrop4h * 100), 0, 100);
  const dropProb12hPct = clamp(round1(raw.stackedDrop12h * 100), 0, 100);
  const dropProb24hPct = clamp(round1(raw.stackedDrop24h * 100), 0, 100);
  const upsideProb24hPct = clamp(round1(raw.stackedUpside24h * 100), 0, 100);

  const cnnDrop24hPct = clamp(round1(raw.cnnDrop24h * 100), 0, 100);
  const lgbmDrop24hPct = clamp(round1(raw.lgbmDrop24h * 100), 0, 100);
  const analogDrop24hPct = clamp(round1(raw.analogDrop24h * 100), 0, 100);
  const analogUpside24hPct = clamp(round1(raw.analogUpside24h * 100), 0, 100);

  const votes = [cnnDrop24hPct, lgbmDrop24hPct, analogDrop24hPct];

  // RugCheck Hard Safety Cap & Liquidity resolution
  const rc = input.rugCheck;
  const liqCandidates = [
    input.liquidityUsd,
    input.dexFlow?.crossPoolLiquidityUsd,
    input.proBoosters?.birdeye?.liquidityUsd,
  ];
  let effectiveLiquidityUsd: number | null = null;
  for (const candidate of liqCandidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      effectiveLiquidityUsd = candidate;
      break;
    }
  }
  const contractSafety = evaluateContractSafety({
    mint: input.mint,
    rugCheck: rc,
    liquidityUsd: effectiveLiquidityUsd,
  });
  const safetyCapApplied = contractSafety.safetyCapApplied;
  const safetyCapReason = contractSafety.safetyCapReason ?? undefined;
  const isCriticalSafety = isCriticalSafetyCap({
    rugCritical: rc?.available ? rc.criticalRiskFlag : false,
    safetyCapReason,
  });

  // Key levels & live trading cost
  const tp1Pct = clamp(round1(raw.tpPct), 2, 35);
  const tp2Pct = clamp(round1(tp1Pct * 1.75), 3.5, 60);
  const slPct = clamp(round1(raw.slPct), 2, 35);

  const tp1Usd = validPrice * (1 + tp1Pct / 100);
  const tp2Usd = validPrice * (1 + tp2Pct / 100);
  const slUsd = validPrice * (1 - slPct / 100);

  const volatilityAtr14Pct = clamp(features.tab[9] ?? 0.025, 0.002, 0.5);
  const halfBandFrac = clamp(Math.max(0.004, volatilityAtr14Pct * 0.55), 0.004, 0.025);
  const buyZoneHighUsd = validPrice * (1 + halfBandFrac * 0.25);
  const buyZoneLowUsd = Math.max(
    validPrice * (1 - (slPct / 100) * 0.5),
    validPrice * (1 - halfBandFrac * 1.25),
  );
  const buyZoneMidUsd = (buyZoneLowUsd + buyZoneHighUsd) / 2;
  const priceTargetUsd = tp1Usd;
  const priceTargetPct = tp1Pct;
  const riskFloorUsd = slUsd;
  const riskFloorPct = -slPct;
  const rewardRiskRatio =
    buyZoneMidUsd > riskFloorUsd
      ? round2(Math.max(0, (priceTargetUsd - buyZoneMidUsd) / (buyZoneMidUsd - riskFloorUsd)))
      : null;

  let measuredGapPct: number | null = null;
  if (input.exitReality?.available) {
    if (
      typeof input.exitReality.exit1kSlippagePct === 'number' &&
      Number.isFinite(input.exitReality.exit1kSlippagePct)
    ) {
      measuredGapPct = input.exitReality.exit1kSlippagePct;
    } else if (
      typeof input.exitReality.exitSlippagePct === 'number' &&
      Number.isFinite(input.exitReality.exitSlippagePct)
    ) {
      measuredGapPct = input.exitReality.exitSlippagePct;
    } else if (
      typeof input.exitReality.exit1kUsd === 'number' &&
      Number.isFinite(input.exitReality.exit1kUsd)
    ) {
      measuredGapPct = ((1000 - input.exitReality.exit1kUsd) / 1000) * 100;
    }
  }
  const estTradingCostPctRaw = input.exitReality?.available
    ? displayedExitCostPct({
        measuredGapPct,
        jupiterImpactPct: input.exitReality.priceImpactPct,
      })
    : null;
  const estTradingCostPct =
    estTradingCostPctRaw !== null ? round2(Math.max(0, estTradingCostPctRaw)) : null;
  const estTradingCostUsd =
    estTradingCostPct !== null ? round2(1000 * (estTradingCostPct / 100)) : null;
  const highCostWarning = estTradingCostPct !== null && estTradingCostPct > 3;

  const keyLevels: KeyPriceLevels = {
    buyZoneLowUsd,
    buyZoneHighUsd,
    buyZoneMidUsd,
    priceTargetUsd,
    priceTargetPct,
    riskFloorUsd,
    riskFloorPct,
    rewardRiskRatio,
    estTradingCostUsd,
    estTradingCostPct,
    highCostWarning,
  };

  // Architecturally honest 3 pillars
  const pillarCtx: PillarContext = {
    candlesHourly: input.candlesHourly,
    candlesDaily: input.candlesDaily,
    dexFlow: input.dexFlow,
    volatilityAtr14Pct,
    volumeSpike6v72: features.tab[11] ?? 0,
    seqMeanRet6h: features.lgbmFeats[24] ?? 0,
    rawDrop4h: raw.stackedDrop4h,
    rawDrop24h: raw.stackedDrop24h,
    rawUpside24h: raw.stackedUpside24h,
    analogDrop24h: raw.analogDrop24h,
    analogUpside24h: raw.analogUpside24h,
    analogMedian24hPct: raw.analogSummary.medianReturn24hPct,
    analogSampleCount: raw.analogSummary.sampleCount,
    tp1Pct,
    slPct,
    estTradingCostPct,
    effectiveLiquidityUsd,
    isWrappedSol: contractSafety.isWrappedSol,
    safetyCapApplied,
    isCriticalSafety,
    safetyCapReason: safetyCapReason ?? null,
  };

  const { pillar: trendPillar } = evaluateTrendPillarFromOhlcv(
    input.candlesHourly,
    input.candlesDaily,
  );
  const momEval = evaluateMomentumPatternsPillar(pillarCtx);
  const riskEval = evaluateRiskSafetyPillar(pillarCtx);

  // Friction-adjusted net expected 24h return
  const upCondPct = Math.max(5.0, tp1Pct);
  const downCondPct = Math.max(5.0, slPct);
  const analogMedComponent =
    raw.analogSummary.sampleCount >= 20
      ? clamp(raw.analogSummary.medianReturn24hPct, -15, 15)
      : 0;
  const grossExpectedReturnPct =
    raw.analogSummary.sampleCount >= 20
      ? (momEval.pDirUp * upCondPct - momEval.pDirDown * downCondPct) * 0.8 +
        analogMedComponent * 0.2
      : momEval.pDirUp * upCondPct - momEval.pDirDown * downCondPct;
  const effectiveFrictionPct = Math.max(REALISTIC_FRICTION_PCT, estTradingCostPct ?? REALISTIC_FRICTION_PCT);
  const netExpectedReturnPct =
    Math.abs(grossExpectedReturnPct) <= effectiveFrictionPct
      ? 0
      : round2(
          Math.sign(grossExpectedReturnPct) *
            (Math.abs(grossExpectedReturnPct) - effectiveFrictionPct),
        );

  // 5-state mutually exclusive verdict
  const { verdict, isTwoWaySplit } = classifyFiveStateVerdict({
    trend: trendPillar,
    momentumPatterns: momEval.pillar,
    riskSafety: riskEval.pillar,
    upLift: momEval.upLift,
    dropLift: momEval.dropLift,
    rawDrop4h: raw.stackedDrop4h,
    rawDrop24h: raw.stackedDrop24h,
    rawUpside24h: raw.stackedUpside24h,
    netExpectedReturnPct,
    rewardRiskRatio,
    safetyCapApplied,
    isCriticalSafety,
    isHighTradeCost: riskEval.isHighTradeCost,
    isIlliquidTrap: riskEval.isIlliquidTrap,
  });
  const verdictLabel = formatVerdictLabel(verdict);

  // Legacy modelBreakdown + action adapter for full backward compatibility
  const downsideEdge = dropProb24hPct - upsideProb24hPct;
  const upsideEdge = upsideProb24hPct - dropProb24hPct;
  let agreementCount: number;
  let convictionTier: ConvictionTier = 'LOW_NO_EDGE';
  let agreementLabel: string;

  if (safetyCapApplied) {
    agreementCount = votes.filter((p) => p >= 50).length;
    agreementLabel = 'Safety override';
    convictionTier = isCriticalSafety ? 'HIGH' : 'MEDIUM';
  } else if (verdict === 'SELL' || verdict === 'AVOID') {
    agreementCount = votes.filter((p) => p >= 50).length;
    if (
      agreementCount === 3 &&
      (dropProb24hPct >= 62 || dropProb4hPct >= 60) &&
      downsideEdge >= 12
    ) {
      convictionTier = 'HIGH';
    } else if (agreementCount >= 2 && (dropProb24hPct >= 54 || dropProb4hPct >= 60)) {
      convictionTier = 'MEDIUM';
    }
    agreementLabel =
      agreementCount === 3
        ? '3/3 bearish'
        : agreementCount === 2
          ? '2/3 bearish'
          : 'Split · bearish tilt';
  } else if (verdict === 'STRONG_BUY' || verdict === 'BUY') {
    agreementCount = votes.filter((p) => p < 50).length;
    if (
      verdict === 'STRONG_BUY' ||
      (agreementCount === 3 &&
        dropProb24hPct <= 35 &&
        upsideProb24hPct >= 58 &&
        upsideEdge >= 20)
    ) {
      convictionTier = 'HIGH';
    } else if (agreementCount >= 2) {
      convictionTier = 'MEDIUM';
    }
    agreementLabel =
      agreementCount === 3
        ? '3/3 bullish'
        : agreementCount === 2
          ? '2/3 bullish'
          : 'Split · bullish tilt';
  } else {
    const bearishVotes = votes.filter((p) => p >= 50).length;
    agreementCount = bearishVotes === 1 || bearishVotes === 2 ? 1 : 0;
    convictionTier = 'LOW_NO_EDGE';
    agreementLabel = isTwoWaySplit
      ? 'Split signals'
      : dropProb24hPct < 52 && upsideProb24hPct < 50
        ? 'Low conviction'
        : 'Split signals';
  }

  const action = mapVerdictToLegacyAction(verdict, {
    critical: isCriticalSafety,
    safetyCapApplied,
    dropProb4hPct,
    dropProb24hPct,
    highConvictionBearish: convictionTier !== 'LOW_NO_EDGE' && dropProb24hPct >= 66,
  });

  const confidencePct = computeOverallConfidencePct({
    verdict,
    trend: trendPillar,
    momentumPatterns: momEval.pillar,
    riskSafety: riskEval.pillar,
  });

  const pillars: ThreePillarBreakdown = {
    legend: THREE_PILLAR_LEGEND,
    trend: trendPillar,
    momentumPatterns: momEval.pillar,
    riskSafety: riskEval.pillar,
    safetyOverrideApplied: riskEval.pillar.overrideActive,
    safetyOverrideReason: riskEval.pillar.overrideReason,
    synthesisSummary: buildSynthesisSummary({
      verdict,
      confidencePct,
      trend: trendPillar,
      momentumPatterns: momEval.pillar,
      riskSafety: riskEval.pillar,
    }),
  };

  const whyThisCall = buildWhyThisCall({
    verdict,
    trend: trendPillar,
    momentumPatterns: momEval.pillar,
    riskSafety: riskEval.pillar,
    keyLevels,
    netExpectedReturnPct,
    dexFlow: input.dexFlow,
    effectiveLiquidityUsd,
  });

  const plainSummary = buildPlainSummary({
    action,
    safetyCapReason,
  });

  const receiptSha256 = sha256Hex(
    JSON.stringify({
      mint: input.mint,
      evaluatedAt,
      currentPriceUsd: validPrice,
      dropProb4hPct,
      dropProb12hPct,
      dropProb24hPct,
      upsideProb24hPct,
      action,
      verdict,
      safetyCapApplied,
      tp1Pct,
      slPct,
    }),
  );

  const stackerWeights = artifacts.stacker.drop24h.weights;
  const technicalDetails: TechnicalDiagnostics = {
    stackerWeights: [stackerWeights[0], stackerWeights[1], stackerWeights[2]],
    empiricalBaseRates: {
      upside24hPct: EMPIRICAL_BASE_RATES_24H.upside24hPct,
      drop24hPct: EMPIRICAL_BASE_RATES_24H.testDrop24hPct,
      flat24hPct: EMPIRICAL_BASE_RATES_24H.flat24hPct,
    },
    cnnDrop24hPct,
    lgbmDrop24hPct,
    xgbActiveHeads: [...DEFAULT_XGB_ACTIVE_HEADS],
    analogDrop24hPct,
    analogUpside24hPct,
    dropProb4hPct,
    dropProb12hPct,
    dropProb24hPct,
    upsideProb24hPct,
    analogQuantiles: {
      sampleCount: raw.analogSummary.sampleCount,
      p25Return24hPct: raw.analogSummary.p25Return24hPct,
      medianReturn24hPct: raw.analogSummary.medianReturn24hPct,
      p75Return24hPct: raw.analogSummary.p75Return24hPct,
      medianReturn4hPct: raw.analogSummary.medianReturn4hPct,
    },
    tieredSlippage: {
      exit1kPct: estTradingCostPct,
      exit5kPct:
        input.exitReality?.available &&
        typeof input.exitReality.exit5kSlippagePct === 'number' &&
        Number.isFinite(input.exitReality.exit5kSlippagePct)
          ? round2(Math.max(0, input.exitReality.exit5kSlippagePct))
          : null,
      exit25kPct:
        input.exitReality?.available &&
        typeof input.exitReality.exit25kSlippagePct === 'number' &&
        Number.isFinite(input.exitReality.exit25kSlippagePct)
          ? round2(Math.max(0, input.exitReality.exit25kSlippagePct))
          : null,
    },
    receiptSha256,
  };

  return {
    available: true,
    mint: input.mint,
    evaluatedAt,
    currentPriceUsd: validPrice,
    dropProb4hPct,
    dropProb12hPct,
    dropProb24hPct,
    upsideProb24hPct,
    modelBreakdown: {
      cnnDrop24hPct,
      lgbmDrop24hPct,
      analogDrop24hPct,
      agreementCount,
      agreementLabel,
      convictionTier,
    },
    analogSummary: raw.analogSummary,
    action,
    verdict,
    verdictLabel,
    confidencePct,
    netExpectedReturnPct,
    rewardRiskRatio,
    pillars,
    whyThisCall,
    keyLevels,
    technicalDetails,
    takeProfitZone: {
      tp1Usd,
      tp2Usd,
      tp1Pct,
      tp2Pct,
    },
    stopLossZone: {
      slUsd,
      slPct,
    },
    plainSummary,
    safetyCapApplied,
    ...(safetyCapReason ? { safetyCapReason } : {}),
    receiptSha256,
  };
}

/**
 * Computes an entry-relative position exit plan for entry presets (-20%, Even, +50%, 2x, Custom).
 */
export function positionPlan(
  forecast: EnsembleExitForecast,
  currentPriceUsd: number,
  entryPriceUsd: number,
  presetLabel?: string,
): PositionPlan {
  const safeCurrent = Number.isFinite(currentPriceUsd) && currentPriceUsd > 0 ? currentPriceUsd : 1;
  const safeEntry = Number.isFinite(entryPriceUsd) && entryPriceUsd > 0 ? entryPriceUsd : safeCurrent;
  const rawPnlPct = ((safeCurrent - safeEntry) / safeEntry) * 100;
  const unrealizedPnlPct = Number.isFinite(rawPnlPct)
    ? round2(clamp(rawPnlPct, -100, 1e9))
    : 1e9;
  const pnlTag =
    unrealizedPnlPct > 0.5
      ? `+${unrealizedPnlPct}%`
      : unrealizedPnlPct < -0.5
        ? `${unrealizedPnlPct}%`
        : 'Even';

  let derivedLabel = presetLabel?.trim();
  if (!derivedLabel) {
    if (Math.abs(unrealizedPnlPct) < 0.5) derivedLabel = 'Even';
    else if (Math.abs(unrealizedPnlPct - 100) < 1) derivedLabel = '2x';
    else if (Math.abs(unrealizedPnlPct - 50) < 1) derivedLabel = '+50%';
    else if (Math.abs(unrealizedPnlPct + 20) < 1) derivedLabel = '-20%';
    else derivedLabel = 'Custom Entry';
  }

  if (!forecast.available || !forecast.takeProfitZone || !forecast.stopLossZone) {
    return {
      entryPriceUsd: safeEntry,
      currentPriceUsd: safeCurrent,
      unrealizedPnlPct,
      presetLabel: derivedLabel,
      recommendation: 'WAIT_NO_EDGE',
      tp1Usd: null,
      tp2Usd: null,
      slUsd: null,
      suggestedSellPct: null,
      riskRewardRatio: null,
      plainSummary: `${pnlTag} · Needs 48h of hourly price history for exit levels.`,
    };
  }

  const tp1Pct =
    typeof forecast.takeProfitZone.tp1Pct === 'number' &&
    Number.isFinite(forecast.takeProfitZone.tp1Pct)
      ? clamp(forecast.takeProfitZone.tp1Pct, 0.5, 500)
      : 10;
  const tp2Pct =
    typeof forecast.takeProfitZone.tp2Pct === 'number' &&
    Number.isFinite(forecast.takeProfitZone.tp2Pct)
      ? Math.max(tp1Pct, clamp(forecast.takeProfitZone.tp2Pct, 0.5, 1000))
      : round1(tp1Pct * 1.75);
  const slPct =
    typeof forecast.stopLossZone.slPct === 'number' &&
    Number.isFinite(forecast.stopLossZone.slPct)
      ? clamp(forecast.stopLossZone.slPct, 0.5, 95)
      : 8;

  const tp1Usd = safeCurrent * (1 + tp1Pct / 100);
  const tp2Usd = safeCurrent * (1 + tp2Pct / 100);
  let slUsd = safeCurrent * (1 - slPct / 100);

  let recommendation: EnsembleAction = forecast.action;
  const drop24 =
    typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? clamp(forecast.dropProb24hPct, 0, 100)
      : 50;

  if (!forecast.safetyCapApplied) {
    if (unrealizedPnlPct >= 100) {
      const profitFloor = Math.min(safeEntry * 1.25, safeCurrent * 0.985);
      slUsd = Math.max(slUsd, profitFloor);
      if (drop24 >= 45 || forecast.action === 'SCALE_OUT' || forecast.action === 'TAKE_PROFIT') {
        recommendation = 'TAKE_PROFIT';
      } else if (forecast.action === 'WAIT_NO_EDGE') {
        recommendation = 'SCALE_OUT';
      }
    } else if (unrealizedPnlPct >= 50) {
      // Protect big unrealized gains with trailing stop at least slightly above entry when possible
      const profitFloor = safeEntry * 1.15;
      if (profitFloor < safeCurrent) {
        slUsd = Math.max(slUsd, profitFloor);
      }
      if (drop24 >= 48 || forecast.action === 'SCALE_OUT') {
        recommendation = 'TAKE_PROFIT';
      } else if (forecast.action === 'WAIT_NO_EDGE') {
        recommendation = 'SCALE_OUT';
      }
    } else if (unrealizedPnlPct <= -15 && drop24 >= 55) {
      recommendation = 'STOP_LOSS_RISK';
    }
  }
  slUsd = clamp(slUsd, safeCurrent * 0.05, safeCurrent * 0.995);

  const reward = tp1Usd - safeCurrent;
  const risk = safeCurrent - slUsd;
  const riskRewardRatio =
    risk > 0 && reward >= 0 && Number.isFinite(reward / risk) ? round2(reward / risk) : null;

  let suggestedSellPct: number;
  if (forecast.safetyCapApplied) {
    suggestedSellPct = recommendation === 'STOP_LOSS_RISK' ? 100 : 75;
  } else if (recommendation === 'STOP_LOSS_RISK') {
    suggestedSellPct = unrealizedPnlPct <= -15 ? 100 : 75;
  } else if (recommendation === 'TAKE_PROFIT') {
    suggestedSellPct = unrealizedPnlPct >= 50 ? 50 : 40;
  } else if (recommendation === 'SCALE_OUT') {
    suggestedSellPct = unrealizedPnlPct >= 100 ? 50 : unrealizedPnlPct >= 50 ? 35 : 30;
  } else {
    suggestedSellPct = 0;
  }

  const tp1Str = formatUsdPrice(tp1Usd);
  const tp2Str = formatUsdPrice(tp2Usd);
  const slStr = formatUsdPrice(slUsd);

  let plainSummary: string;
  if (forecast.safetyCapApplied) {
    plainSummary = `Safety warning · Sell ${suggestedSellPct}% · Floor ${slStr}`;
  } else if (recommendation === 'TAKE_PROFIT' || recommendation === 'SCALE_OUT') {
    plainSummary = `${pnlTag} · Sell ${suggestedSellPct}% near ${tp1Str} · Floor ${slStr}`;
  } else if (recommendation === 'STOP_LOSS_RISK') {
    plainSummary = `${pnlTag} · Sell ${suggestedSellPct}% now · Floor ${slStr}`;
  } else {
    plainSummary = `${pnlTag} · Hold · Target ${tp1Str}${recommendation === 'HOLD' ? ` / ${tp2Str}` : ''} · Floor ${slStr}`;
  }

  return {
    entryPriceUsd: safeEntry,
    currentPriceUsd: safeCurrent,
    unrealizedPnlPct,
    presetLabel: derivedLabel,
    recommendation,
    tp1Usd,
    tp2Usd,
    slUsd,
    suggestedSellPct,
    riskRewardRatio,
    plainSummary,
  };
}

/**
 * Steps causally every 4h (index t >= 48, t + 24 < len) with strict zero lookahead,
 * grading each historical forecast against its real 24h forward price outcome.
 */
export function runTokenCausalProof(
  candlesHourly: readonly OhlcvCandle[],
  baseInput: TokenCausalProofBaseInput = {},
): TokenCausalProof {
  const CAUSAL_PROOF_FRICTION_BPS = 50;
  const frictionPct = CAUSAL_PROOF_FRICTION_BPS / 100;
  const sorted = normalizeCandles(candlesHourly);
  if (sorted.length < 73) {
    return {
      available: false,
      evaluatedSignals: 0,
      correctSignals: 0,
      hitRatePct: null,
      frictionBpsAssumed: CAUSAL_PROOF_FRICTION_BPS,
      frictionAdjustedCorrectSignals: 0,
      frictionAdjustedHitRatePct: null,
      recentSignals: [],
      unavailableReason: 'INSUFFICIENT_HISTORY_FOR_24H_PROOF',
    };
  }

  const solSorted = baseInput.solCandlesHourly ? normalizeCandles(baseInput.solCandlesHourly) : [];
  const artifacts = baseInput.artifacts ?? getDefaultEnsembleArtifacts();

  const maxStepEnd = sorted.length - 25;
  // Cap to most recent 24 steps (~96h of 4h steps) to stay well under Workers CPU limits on 720h series
  const allSteps: number[] = [];
  for (let t = 48; t <= maxStepEnd; t += 4) {
    allSteps.push(t);
  }
  const steps = allSteps.length > 24 ? allSteps.slice(allSteps.length - 24) : allSteps;

  const signals: TokenCausalSignal[] = [];
  let evaluatedSignals = 0;
  let correctSignals = 0;
  let frictionAdjustedCorrectSignals = 0;

  for (const t of steps) {
    // STRICT ZERO LOOKAHEAD: only slice candles up to and including index t
    const historySlice = sorted.slice(0, t + 1);
    const stepCandle = sorted[t];
    const futureCandle = sorted[t + 24];
    const solSlice = solSorted.filter((sc) => sc.timestamp <= stepCandle.timestamp);

    const stepDate = new Date(stepCandle.timestamp * 1000);
    const evaluatedAt = Number.isFinite(stepDate.getTime())
      ? stepDate.toISOString()
      : new Date(0).toISOString();

    const forecast = runEnsembleExitForecast({
      mint: baseInput.mint ?? 'CAUSAL_PROOF',
      symbol: baseInput.symbol,
      currentPriceUsd: stepCandle.close,
      candlesHourly: historySlice,
      solCandlesHourly: solSlice.length > 0 ? solSlice : undefined,
      marketRegime: null,
      rugCheck: null,
      dexFlow: null,
      proBoosters: null,
      exitReality: null,
      top10HolderPct: null,
      poolAgeHours: null,
      liquidityUsd: null,
      evaluatedAt,
      artifacts,
    });

    if (!forecast.available || stepCandle.close <= 0) continue;

    const outcome24hPct = round2(
      ((futureCandle.close - stepCandle.close) / stepCandle.close) * 100,
    );

    if (forecast.verdict === 'WAIT' || forecast.action === 'WAIT_NO_EDGE') {
      continue;
    }

    const isBearish =
      forecast.verdict === 'SELL' ||
      forecast.verdict === 'AVOID' ||
      forecast.action === 'TAKE_PROFIT' ||
      forecast.action === 'SCALE_OUT' ||
      forecast.action === 'STOP_LOSS_RISK';

    const hit = isBearish ? outcome24hPct <= 0 : outcome24hPct >= 0;
    const frictionAdjustedOutcome24hPct = round2(
      isBearish ? outcome24hPct + frictionPct : outcome24hPct - frictionPct,
    );
    const frictionAdjustedHit = isBearish
      ? outcome24hPct <= -frictionPct
      : outcome24hPct >= frictionPct;

    evaluatedSignals += 1;
    if (hit) correctSignals += 1;
    if (frictionAdjustedHit) frictionAdjustedCorrectSignals += 1;

    signals.push({
      timestamp: stepCandle.timestamp,
      action: forecast.action,
      verdict: forecast.verdict,
      entryPriceUsd: stepCandle.close,
      outcome24hPct,
      hit,
      frictionAdjustedOutcome24hPct,
      frictionAdjustedHit,
    });
  }

  return {
    available: evaluatedSignals > 0,
    evaluatedSignals,
    correctSignals,
    hitRatePct: evaluatedSignals > 0 ? round1((correctSignals / evaluatedSignals) * 100) : null,
    frictionBpsAssumed: CAUSAL_PROOF_FRICTION_BPS,
    frictionAdjustedCorrectSignals,
    frictionAdjustedHitRatePct:
      evaluatedSignals > 0
        ? round1((frictionAdjustedCorrectSignals / evaluatedSignals) * 100)
        : null,
    recentSignals: signals.slice(-10).reverse(),
    ...(evaluatedSignals === 0 ? { unavailableReason: 'NO_DIRECTIONAL_SIGNALS_IN_WINDOW' } : {}),
  };
}

export interface AnalogBankClassStats {
  count: number;
  sharePct: number;
  meanReturn24hPct: number | null;
}

export interface AnalogBankCausalOosResult {
  evaluatedStates: number;
  frictionBps: number;
  purgeBlocks: number;
  marketMeanReturn24hPct: number;
  policyMeanReturn24hPct: number;
  buyMinusSellSpreadPct: number | null;
  waitSharePct: number;
  directionalSignals: number;
  directionalHitRatePct: number | null;
  frictionAdjustedHitRatePct: number | null;
  classDistribution: Record<TradingVerdict, AnalogBankClassStats>;
}

/**
 * Purged walk-forward causal out-of-sample evaluation of the exact runtime 5-state policy
 * across chronological analog-bank blocks (>=50 bps realistic transaction friction, zero leakage).
 */
export function runAnalogBankCausalOosEvaluation(options?: {
  artifacts?: EnsembleArtifacts;
  frictionBps?: number;
  blockCount?: number;
  minTrainBlocks?: number;
  purgeBlocks?: number;
}): AnalogBankCausalOosResult {
  const artifacts = options?.artifacts ?? getDefaultEnsembleArtifacts();
  const frictionBps = Math.max(50, Math.round(options?.frictionBps ?? 50));
  const frictionPct = frictionBps / 100;
  const blockCount = Math.max(4, Math.round(options?.blockCount ?? 10));
  const minTrainBlocks = Math.max(2, Math.round(options?.minTrainBlocks ?? 2));
  const purgeBlocks = Math.max(1, Math.round(options?.purgeBlocks ?? 1));

  const states = artifacts.analog.states;
  const dims = artifacts.analog.featureIndices.length;
  const blockSize = Math.max(1, Math.floor(states.length / blockCount));
  const featureIdxMap = new Map<number, number>();
  for (let k = 0; k < dims; k += 1) {
    featureIdxMap.set(artifacts.analog.featureIndices[k], k);
  }
  const deqFeature = (st: AnalogState, featIdx: number, fallback: number): number => {
    const pos = featureIdxMap.get(featIdx);
    if (pos === undefined) return fallback;
    return (
      artifacts.analog.mean[pos] +
      (st.v[pos] / Math.max(1e-6, artifacts.analog.quantScale)) * artifacts.analog.std[pos]
    );
  };

  const bank = getPreparedAnalogBank(artifacts.analog);
  const buckets: Record<TradingVerdict, number[]> = {
    STRONG_BUY: [],
    BUY: [],
    WAIT: [],
    SELL: [],
    AVOID: [],
  };
  let marketSum = 0;
  let policySum = 0;
  let evaluatedStates = 0;
  let directionalSignals = 0;
  let directionalHits = 0;
  let frictionHits = 0;

  for (let b = minTrainBlocks + purgeBlocks; b < blockCount; b += 1) {
    const refEnd = Math.min(states.length, (b - purgeBlocks) * blockSize);
    const qStart = b * blockSize;
    const qEnd = b === blockCount - 1 ? states.length : Math.min(states.length, (b + 1) * blockSize);
    if (refEnd < 20 || qStart >= qEnd) continue;

    const kCount = Math.max(
      20,
      Math.min(refEnd, Math.round(refEnd * (artifacts.analog.topK / Math.max(1, states.length)))),
    );
    const topIdx = new Int32Array(kCount);
    const topCos = new Float64Array(kCount);

    for (let qi = qStart; qi < qEnd; qi += 1) {
      const qs = states[qi];
      let qNormSq = 0;
      for (let k = 0; k < dims; k += 1) {
        const val = qs.v[k];
        qNormSq += val * val;
      }
      const qNorm = Math.sqrt(qNormSq);

      topCos.fill(-Infinity);
      let minPos = 0;
      let minVal = -Infinity;

      for (let i = 0; i < refEnd; i += 1) {
        const base = i * dims;
        let dot = 0;
        for (let k = 0; k < dims; k += 1) {
          dot += qs.v[k] * bank.flatV[base + k];
        }
        const sNorm = bank.norms[i];
        const cos = qNorm > 0 && sNorm > 0 ? dot / (qNorm * sNorm) : 0;
        if (cos > minVal) {
          topIdx[minPos] = i;
          topCos[minPos] = cos;
          let nextMinPos = 0;
          let nextMinVal = topCos[0];
          for (let m = 1; m < kCount; m += 1) {
            if (topCos[m] < nextMinVal) {
              nextMinVal = topCos[m];
              nextMinPos = m;
            }
          }
          minPos = nextMinPos;
          minVal = nextMinVal;
        }
      }

      let posWeightSum = 0;
      for (let m = 0; m < kCount; m += 1) {
        if (topCos[m] > 0) posWeightSum += topCos[m];
      }
      const useUniform = posWeightSum <= 1e-12;
      const denom = useUniform ? kCount : posWeightSum;

      let d4 = 0;
      let d24 = 0;
      let u24 = 0;
      let tpSum = 0;
      let slSum = 0;
      const r24List = new Array<number>(kCount);

      for (let m = 0; m < kCount; m += 1) {
        const idx = topIdx[m];
        const w = useUniform ? 1 : Math.max(0, topCos[m]);
        if (bank.r4[idx] <= -30) d4 += w;
        if (bank.md24[idx] <= -50) d24 += w;
        if (bank.mg24[idx] >= 50) u24 += w;
        tpSum += w * Math.max(bank.mg24[idx], 0);
        slSum += w * Math.max(-bank.md24[idx], 0);
        r24List[m] = bank.r24[idx] / 10;
      }
      d4 /= denom;
      d24 /= denom;
      u24 /= denom;
      const tp1Pct = clamp(tpSum / denom / 10, 2, 35);
      const slPct = clamp(slSum / denom / 10, 2, 35);
      r24List.sort((a, bVal) => a - bVal);
      const med24Pct = percentileSorted(r24List, 0.5);

      const rangePos7d = clamp(deqFeature(qs, 1, 0.5), 0, 1);
      const rangePos30d = clamp(deqFeature(qs, 2, 0.5), 0, 1);
      const atr14 = clamp(deqFeature(qs, 9, 0.025), 0.002, 0.25);
      const slip1kPct = clamp(deqFeature(qs, 20, 0.005) * 100, 0, 25);
      const meanRet24h = deqFeature(qs, 26, 0);

      const trendScore = clamp(
        (rangePos7d - 0.5) * 1.1 +
          (rangePos30d - 0.5) * 0.7 +
          clamp(meanRet24h * 70, -1, 1) * 0.6,
        -1,
        1,
      );
      const trendLabel: TrendPillar['ratingLabel'] =
        trendScore >= 0.16 ? 'Bullish' : trendScore <= -0.16 ? 'Bearish' : 'Neutral';
      const trendPillar: TrendPillar = {
        id: 'trend',
        title: 'Trend',
        ratingLabel: trendLabel,
        sentiment: trendLabel === 'Bullish' ? 'positive' : trendLabel === 'Bearish' ? 'negative' : 'neutral',
        confidencePct: Math.round(clamp(55 + Math.abs(trendScore) * 40, 48, 95)),
        weightPct: 35,
        summary: '',
      };

      const upRatio = Math.max(0.05, u24 / BASE_UPSIDE_RATE);
      const dropRatio = Math.max(0.05, d24 / BASE_DROP_RATE);
      const upLift = clamp(upRatio - 1, -1, 2.5);
      const dropLift = clamp(dropRatio - 1, -1, 2.5);
      const pDirUp = upRatio / (upRatio + dropRatio);
      const pDirDown = 1 - pDirUp;

      const momScore = clamp(
        (pDirUp - 0.5) * 2.8 + clamp(med24Pct / 8, -0.3, 0.3),
        -1,
        1,
      );
      const momLabel: MomentumPatternsPillar['ratingLabel'] =
        momScore >= 0.12 ? 'Positive' : momScore <= -0.12 ? 'Negative' : 'Neutral';
      const momentumPillar: MomentumPatternsPillar = {
        id: 'momentum_patterns',
        title: 'Momentum & Patterns',
        ratingLabel: momLabel,
        sentiment: momLabel === 'Positive' ? 'positive' : momLabel === 'Negative' ? 'negative' : 'neutral',
        confidencePct: Math.round(clamp(54 + Math.abs(momScore) * 40, 45, 95)),
        weightPct: 40,
        summary: '',
      };

      const costPct = Math.max(frictionPct, slip1kPct);
      const riskScore = clamp(
        clamp((atr14 - 0.012) / 0.055, 0, 1) * 0.35 +
          clamp((slPct - 4.5) / 14, 0, 1) * 0.25 +
          clamp((d24 * 100 - 27) / 40, 0, 1) * 0.25 +
          clamp(slip1kPct / 3, 0, 1) * 0.15,
        0,
        1,
      );
      const isHighTradeCost = slip1kPct > 3;
      const riskLabel: RiskSafetyPillar['ratingLabel'] =
        isHighTradeCost || riskScore >= 0.58 || (d4 >= 0.48 && d24 >= 0.55)
          ? 'High Risk'
          : riskScore >= 0.3
            ? 'Medium Risk'
            : 'Low Risk';
      const riskPillar: RiskSafetyPillar = {
        id: 'risk_safety',
        title: 'Risk & Safety',
        ratingLabel: riskLabel,
        sentiment: riskLabel === 'Low Risk' ? 'positive' : riskLabel === 'High Risk' ? 'negative' : 'neutral',
        confidencePct: Math.round(clamp(58 + riskScore * 35, 58, 94)),
        weightPct: 25,
        summary: '',
        overrideActive: isHighTradeCost,
        overrideReason: isHighTradeCost ? 'Trading cost exceeds 3% on a $1k order' : null,
      };

      const halfBand = clamp(Math.max(0.004, atr14 * 0.55), 0.004, 0.025);
      const buyMidFrac = 1 - halfBand * 0.5;
      const rewardRiskRatio = round2(
        (1 + tp1Pct / 100 - buyMidFrac) / Math.max(0.005, buyMidFrac - (1 - slPct / 100)),
      );

      const upCondPct = Math.max(5.0, tp1Pct);
      const downCondPct = Math.max(5.0, slPct);
      const grossEv =
        (pDirUp * upCondPct - pDirDown * downCondPct) * 0.8 + clamp(med24Pct, -15, 15) * 0.2;
      const netExpectedReturnPct =
        Math.abs(grossEv) <= costPct
          ? 0
          : round2(Math.sign(grossEv) * (Math.abs(grossEv) - costPct));

      const { verdict } = classifyFiveStateVerdict({
        trend: trendPillar,
        momentumPatterns: momentumPillar,
        riskSafety: riskPillar,
        upLift,
        dropLift,
        rawDrop4h: d4,
        rawDrop24h: d24,
        rawUpside24h: u24,
        netExpectedReturnPct,
        rewardRiskRatio,
        safetyCapApplied: false,
        isCriticalSafety: false,
        isHighTradeCost,
        isIlliquidTrap: false,
      });

      const actualR24Pct = qs.r24 / 10;
      evaluatedStates += 1;
      marketSum += actualR24Pct;
      buckets[verdict].push(actualR24Pct);

      if (verdict === 'STRONG_BUY' || verdict === 'BUY') {
        policySum += actualR24Pct - costPct;
        directionalSignals += 1;
        if (actualR24Pct >= 0) directionalHits += 1;
        if (actualR24Pct >= costPct) frictionHits += 1;
      } else if (verdict === 'SELL' || verdict === 'AVOID') {
        policySum += -costPct;
        directionalSignals += 1;
        if (actualR24Pct <= 0) directionalHits += 1;
        if (actualR24Pct <= -costPct) frictionHits += 1;
      }
    }
  }

  const buildStats = (arr: number[]): AnalogBankClassStats => ({
    count: arr.length,
    sharePct: evaluatedStates > 0 ? round1((arr.length / evaluatedStates) * 100) : 0,
    meanReturn24hPct: arr.length > 0 ? round2(mean(arr)) : null,
  });

  const buyAll = [...buckets.STRONG_BUY, ...buckets.BUY];
  const sellAll = [...buckets.SELL, ...buckets.AVOID];
  const buyMean = buyAll.length > 0 ? mean(buyAll) : null;
  const sellMean = sellAll.length > 0 ? mean(sellAll) : null;

  return {
    evaluatedStates,
    frictionBps,
    purgeBlocks,
    marketMeanReturn24hPct: evaluatedStates > 0 ? round2(marketSum / evaluatedStates) : 0,
    policyMeanReturn24hPct: evaluatedStates > 0 ? round2(policySum / evaluatedStates) : 0,
    buyMinusSellSpreadPct:
      buyMean !== null && sellMean !== null ? round2(buyMean - sellMean) : null,
    waitSharePct: evaluatedStates > 0 ? round1((buckets.WAIT.length / evaluatedStates) * 100) : 0,
    directionalSignals,
    directionalHitRatePct:
      directionalSignals > 0 ? round1((directionalHits / directionalSignals) * 100) : null,
    frictionAdjustedHitRatePct:
      directionalSignals > 0 ? round1((frictionHits / directionalSignals) * 100) : null,
    classDistribution: {
      STRONG_BUY: buildStats(buckets.STRONG_BUY),
      BUY: buildStats(buckets.BUY),
      WAIT: buildStats(buckets.WAIT),
      SELL: buildStats(buckets.SELL),
      AVOID: buildStats(buckets.AVOID),
    },
  };
}

// Pre-build flat typed-array caches once at module load so first request is <10ms.
prepareEnsembleArtifacts(rawArtifacts as unknown as EnsembleArtifacts);
