import rawArtifacts from './model/ensembleArtifacts.json';
import { SAMPLE_MINTS } from './constants';
import type {
  ConvictionTier,
  DexFlowSummary,
  EnsembleAction,
  EnsembleAnalogSummary,
  EnsembleExitForecast,
  ExitReality,
  MarketRegimeSummary,
  OhlcvCandle,
  PositionPlan,
  ProBoostersSummary,
  RugCheckSummary,
  TokenCausalProof,
  TokenCausalSignal,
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
// Pure-JS synchronous SHA-256 (zero Node builtins; runs in Workers & Hermes)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8Bytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        i += 1;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Pure-JS synchronous SHA-256 hex digest (zero Node builtins; Workers & Hermes safe).
 */
export function sha256Hex(input: string): string {
  const bytes = encodeUtf8Bytes(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;

  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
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
      ? Math.abs(rawSlip1kCandidate)
      : null;
  const slippage1kPct = rawSlip1k !== null ? clamp(rawSlip1k / 100, 0, 1) : 0.005;

  let liquidityCliff5kVs1k = Math.log(2);
  if (input.exitReality?.available) {
    if (
      typeof input.exitReality.exit5kSlippagePct === 'number' &&
      Number.isFinite(input.exitReality.exit5kSlippagePct) &&
      rawSlip1k !== null
    ) {
      const ratio = Math.abs(input.exitReality.exit5kSlippagePct) / Math.max(0.05, rawSlip1k);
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
    if (stMd24 <= -50) drop24h += w;
    if (stMg24 >= 50) upside24h += w;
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

function buildPlainSummary(params: {
  action: EnsembleAction;
  dropProb24hPct: number;
  upsideProb24hPct: number;
  tp1Usd: number;
  tp2Usd: number;
  slUsd: number;
  safetyCapReason?: string;
}): string {
  const tp1 = formatUsdPrice(params.tp1Usd);
  const tp2 = formatUsdPrice(params.tp2Usd);
  const sl = formatUsdPrice(params.slUsd);

  if (params.safetyCapReason) {
    return `Contract risk (${params.safetyCapReason}). Exit or set stop near ${sl}.`;
  }

  switch (params.action) {
    case 'STOP_LOSS_RISK':
      return `${params.dropProb24hPct}% 24h drop risk. Cut size or protect below ${sl}.`;
    case 'TAKE_PROFIT':
      return `${params.dropProb24hPct}% 24h drop risk. Take profit near ${tp1} · Stop ${sl}.`;
    case 'SCALE_OUT':
      return `${params.dropProb24hPct}% 24h drop risk. Trim near ${tp1} · Stop ${sl}.`;
    case 'HOLD':
      return `${params.upsideProb24hPct}% 24h upside vs ${params.dropProb24hPct}% risk. Target ${tp1} / ${tp2} · Stop ${sl}.`;
    case 'WAIT_NO_EDGE':
    default:
      if (params.dropProb24hPct < 52 && params.upsideProb24hPct < 50) {
        return `Low-conviction range. Target ${tp1} · Stop ${sl}.`;
      }
      return `Mixed signal (${params.dropProb24hPct}% risk / ${params.upsideProb24hPct}% upside). Target ${tp1} · Stop ${sl}.`;
  }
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

  let dropProb4hPct = clamp(round1(raw.stackedDrop4h * 100), 0, 100);
  let dropProb12hPct = clamp(round1(raw.stackedDrop12h * 100), 0, 100);
  let dropProb24hPct = clamp(round1(raw.stackedDrop24h * 100), 0, 100);
  let upsideProb24hPct = clamp(round1(raw.stackedUpside24h * 100), 0, 100);

  const cnnDrop24hPct = clamp(round1(raw.cnnDrop24h * 100), 0, 100);
  const lgbmDrop24hPct = clamp(round1(raw.lgbmDrop24h * 100), 0, 100);
  const analogDrop24hPct = clamp(round1(raw.analogDrop24h * 100), 0, 100);

  const votes = [cnnDrop24hPct, lgbmDrop24hPct, analogDrop24hPct];
  const downsideEdge = dropProb24hPct - upsideProb24hPct;
  const upsideEdge = upsideProb24hPct - dropProb24hPct;

  const isBearishSignal =
    (dropProb24hPct >= 52 && downsideEdge >= 8) ||
    (dropProb4hPct >= 60 && dropProb24hPct >= 48 && downsideEdge >= 12);
  const isBullishSignal =
    !isBearishSignal &&
    upsideProb24hPct >= 50 &&
    upsideEdge >= 10 &&
    dropProb24hPct <= 42;

  let agreementCount: number;
  let convictionTier: ConvictionTier = 'LOW_NO_EDGE';
  let agreementLabel: string;
  let action: EnsembleAction;

  if (isBearishSignal) {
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

    if (
      (dropProb24hPct >= 66 && (dropProb4hPct >= 48 || convictionTier !== 'LOW_NO_EDGE')) ||
      (dropProb4hPct >= 60 && dropProb24hPct >= 52)
    ) {
      action = dropProb4hPct >= 55 ? 'STOP_LOSS_RISK' : 'TAKE_PROFIT';
    } else {
      action = 'SCALE_OUT';
    }

    agreementLabel =
      agreementCount === 3
        ? '3/3 bearish'
        : agreementCount === 2
          ? '2/3 bearish'
          : 'Split · bearish tilt';
  } else if (isBullishSignal) {
    agreementCount = votes.filter((p) => p < 50).length;
    if (
      agreementCount === 3 &&
      dropProb24hPct <= 35 &&
      upsideProb24hPct >= 58 &&
      upsideEdge >= 20
    ) {
      convictionTier = 'HIGH';
    } else if (agreementCount >= 2) {
      convictionTier = 'MEDIUM';
    }

    action = 'HOLD';
    agreementLabel =
      agreementCount === 3
        ? '3/3 bullish'
        : agreementCount === 2
          ? '2/3 bullish'
          : 'Split · bullish tilt';
  } else {
    // Low-volatility chop or two-way coin-flip: never fall through to HOLD
    const bearishVotes = votes.filter((p) => p >= 50).length;
    agreementCount = bearishVotes === 1 || bearishVotes === 2 ? 1 : 0;
    convictionTier = 'LOW_NO_EDGE';
    action = 'WAIT_NO_EDGE';
    agreementLabel =
      dropProb24hPct < 52 && upsideProb24hPct < 50 ? 'Low conviction' : 'Split signals';
  }

  // RugCheck Hard Safety Cap
  let safetyCapApplied = false;
  let safetyCapReason: string | undefined;
  const rc = input.rugCheck;
  if (rc?.available) {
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
    const rcRugScore =
      typeof rc.rugScore === 'number' && Number.isFinite(rc.rugScore) ? rc.rugScore : null;
    const rcRugScoreNorm =
      typeof rc.rugScoreNormalized === 'number' && Number.isFinite(rc.rugScoreNormalized)
        ? rc.rugScoreNormalized
        : null;
    const rcLpLockedPct =
      typeof rc.lpLockedPct === 'number' && Number.isFinite(rc.lpLockedPct)
        ? rc.lpLockedPct
        : null;

    const isWrappedSol = input.mint === SAMPLE_MINTS.SOL;
    const isDeepLiquidClean =
      effectiveLiquidityUsd !== null &&
      effectiveLiquidityUsd >= 2_000_000 &&
      (rcRugScore === null || rcRugScore < 1000) &&
      !rc.criticalRiskFlag;
    const highRugScore =
      (rcRugScoreNorm !== null && rcRugScoreNorm >= 0.25) ||
      (rcRugScore !== null && rcRugScore >= 1000);
    const unlockedLpRisk =
      !isWrappedSol &&
      !isDeepLiquidClean &&
      rcLpLockedPct !== null &&
      rcLpLockedPct < 10 &&
      rc.lpBurned !== true &&
      (highRugScore || effectiveLiquidityUsd === null || effectiveLiquidityUsd < 500_000);
    const reasons: string[] = [];
    if (rc.criticalRiskFlag) reasons.push('critical contract risk');
    if (rc.insiderRiskFlag) reasons.push('insider supply risk');
    if (unlockedLpRisk) reasons.push('unlocked LP (<10% locked)');

    if (reasons.length > 0) {
      safetyCapApplied = true;
      safetyCapReason = reasons.join(' + ');
      upsideProb24hPct = Math.min(upsideProb24hPct, 25);
      dropProb24hPct = Math.max(dropProb24hPct, 65);
      dropProb12hPct = Math.max(dropProb12hPct, 55);
      dropProb4hPct = Math.max(dropProb4hPct, 45);
      if (rc.criticalRiskFlag) {
        action = 'STOP_LOSS_RISK';
      } else if (action === 'HOLD' || action === 'WAIT_NO_EDGE') {
        action = 'TAKE_PROFIT';
      }
      agreementCount = votes.filter((p) => p >= 50).length;
      agreementLabel = 'Safety override';
      convictionTier = rc.criticalRiskFlag
        ? 'HIGH'
        : convictionTier === 'LOW_NO_EDGE'
          ? 'MEDIUM'
          : convictionTier;
    }
  }

  const tp1Pct = clamp(round1(raw.tpPct), 2, 35);
  const tp2Pct = clamp(round1(tp1Pct * 1.75), 3.5, 60);
  const slPct = clamp(round1(raw.slPct), 2, 35);

  const tp1Usd = validPrice * (1 + tp1Pct / 100);
  const tp2Usd = validPrice * (1 + tp2Pct / 100);
  const slUsd = validPrice * (1 - slPct / 100);

  const plainSummary = buildPlainSummary({
    action,
    dropProb24hPct,
    upsideProb24hPct,
    tp1Usd,
    tp2Usd,
    slUsd,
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
      safetyCapApplied,
      tp1Pct,
      slPct,
    }),
  );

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
  const rrTag = riskRewardRatio !== null ? ` (${riskRewardRatio.toFixed(1)}:1 R:R)` : '';

  let plainSummary: string;
  if (forecast.safetyCapApplied) {
    plainSummary = `Safety cap: sell ${suggestedSellPct}% or stop at ${slStr}`;
  } else if (recommendation === 'TAKE_PROFIT') {
    plainSummary = `${pnlTag} · Take ${suggestedSellPct}% near ${tp1Str} · Stop ${slStr}${rrTag}`;
  } else if (recommendation === 'SCALE_OUT') {
    plainSummary = `${pnlTag} · Trim ${suggestedSellPct}% near ${tp1Str} · Stop ${slStr}${rrTag}`;
  } else if (recommendation === 'STOP_LOSS_RISK') {
    plainSummary = `${pnlTag} · Cut ${suggestedSellPct}% or stop at ${slStr}${rrTag}`;
  } else if (recommendation === 'HOLD') {
    plainSummary = `${pnlTag} · Hold · Target ${tp1Str} / ${tp2Str} · Stop ${slStr}${rrTag}`;
  } else {
    plainSummary = `${pnlTag} · Wait · Target ${tp1Str} · Stop ${slStr}${rrTag}`;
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
  const sorted = normalizeCandles(candlesHourly);
  if (sorted.length < 73) {
    return {
      available: false,
      evaluatedSignals: 0,
      correctSignals: 0,
      hitRatePct: null,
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
      rugCheck: baseInput.rugCheck,
      dexFlow: null,
      proBoosters: null,
      exitReality: baseInput.exitReality,
      top10HolderPct: baseInput.top10HolderPct,
      poolAgeHours: baseInput.poolAgeHours,
      liquidityUsd: baseInput.liquidityUsd ?? baseInput.dexFlow?.crossPoolLiquidityUsd ?? null,
      evaluatedAt,
      artifacts,
    });

    if (!forecast.available || stepCandle.close <= 0) continue;

    const outcome24hPct = round2(
      ((futureCandle.close - stepCandle.close) / stepCandle.close) * 100,
    );

    if (forecast.action === 'WAIT_NO_EDGE') {
      continue;
    }

    const isBearish =
      forecast.action === 'TAKE_PROFIT' ||
      forecast.action === 'SCALE_OUT' ||
      forecast.action === 'STOP_LOSS_RISK';

    const hit = isBearish ? outcome24hPct <= 0 : outcome24hPct >= 0;
    evaluatedSignals += 1;
    if (hit) correctSignals += 1;

    signals.push({
      timestamp: stepCandle.timestamp,
      action: forecast.action,
      entryPriceUsd: stepCandle.close,
      outcome24hPct,
      hit,
    });
  }

  return {
    available: evaluatedSignals > 0,
    evaluatedSignals,
    correctSignals,
    hitRatePct: evaluatedSignals > 0 ? round1((correctSignals / evaluatedSignals) * 100) : null,
    recentSignals: signals.slice(-10).reverse(),
    ...(evaluatedSignals === 0 ? { unavailableReason: 'NO_DIRECTIONAL_SIGNALS_IN_WINDOW' } : {}),
  };
}

// Pre-build flat typed-array caches once at module load so first request is <10ms.
prepareEnsembleArtifacts(rawArtifacts as unknown as EnsembleArtifacts);
