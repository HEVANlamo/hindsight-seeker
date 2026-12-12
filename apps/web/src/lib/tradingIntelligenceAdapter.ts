import {
  type ChartZoneBands as SharedChartZoneBands,
  computeChartSeries as computeSharedChartSeries,
} from '@tapcheck/shared/src/chartMath';
import type { KeyPriceLevels as SharedKeyPriceLevels } from '@tapcheck/shared/src/schemas';
import { evaluateContractSafety } from './contractSafetyAdapter';
import type { OhlcvCandle, TokenAuditResponse } from './exitSignal';
import { formatPct, formatUsd } from './tokens';

export type TradingVerdict = 'STRONG_BUY' | 'BUY' | 'WAIT' | 'SELL' | 'AVOID';
export type PillarKey = 'trend' | 'momentum_patterns' | 'risk_safety';
export type PillarTone = 'positive' | 'neutral' | 'negative';
export type ChartTimeframe = '24H' | '7D' | '30D';

export interface ThreePillarItem {
  key: PillarKey;
  label: string;
  ratingLabel: string;
  tone: PillarTone;
  confidencePct: number;
  weightPct: number;
  detail: string;
  overrideActive?: boolean;
  overrideReason?: string | null;
}

export interface ThreePillarBreakdown {
  legend: string;
  pillars: [ThreePillarItem, ThreePillarItem, ThreePillarItem];
  synthesisLine: string;
  highRiskOverrideActive: boolean;
  highRiskOverrideReason: string | null;
}

export interface WhyThisCallSummary {
  thesis: string;
  reasonsFor: string[];
  risksToWatch: string[];
}

export interface KeyPriceLevels {
  available: boolean;
  buyZoneLowUsd: number | null;
  buyZoneHighUsd: number | null;
  buyZoneMidUsd: number | null;
  priceTargetUsd: number | null;
  priceTargetPct: number | null;
  riskFloorUsd: number | null;
  riskFloorPct: number | null;
  rewardVsRiskRatio: number | null;
  estTradingCostUsd: number | null;
  estTradingCostPct: number | null;
  highCostWarning: boolean;
}

export interface TechnicalDiagnostics {
  available: boolean;
  cnnDrop24hPct: number | null;
  lgbmDrop24hPct: number | null;
  xgbDrop24hPct: number | null;
  analogDrop24hPct: number | null;
  dropProb4hPct: number | null;
  dropProb12hPct: number | null;
  dropProb24hPct: number | null;
  upsideProb24hPct: number | null;
  empiricalBaseRates: {
    upside5Pct: number;
    drop5Pct: number;
    flatPct: number;
  };
  stackerWeights: readonly [number, number, number];
  analogSampleCount: number | null;
  analogMedianReturn24hPct: number | null;
  analogP25Return24hPct: number | null;
  analogP75Return24hPct: number | null;
  analogDropRatePct: number | null;
  analogUpsideRatePct: number | null;
  exit1kSlippagePct: number | null;
  exit5kSlippagePct: number | null;
  exit25kSlippagePct: number | null;
  receiptSha256: string | null;
  safetyCapApplied: boolean;
  safetyCapReason: string | null;
}

export interface OpportunityItem {
  mint: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  verdict: TradingVerdict;
  verdictLabel: string;
  confidencePct: number;
  rewardVsRiskRatio: number | null;
  estTradingCostPct: number | null;
}

export interface OpportunitiesResponse {
  items: OpportunityItem[];
  updatedAt: string;
  cached?: boolean;
}

export interface ChartCandle extends OhlcvCandle {
  maFast?: number | null;
  maSlow?: number | null;
}

export interface ChartMaPoint {
  index: number;
  timestamp: number;
  fast: number | null;
  slow: number | null;
}

export interface ChartLevel {
  kind: 'support' | 'resistance';
  priceUsd: number;
}

export interface ChartMarker {
  index: number;
  timestamp: number;
  side: 'buy' | 'sell';
  priceUsd: number;
}

export interface ChartBand {
  kind: 'buy_zone' | 'price_target' | 'risk_floor';
  lowUsd: number;
  highUsd: number;
}

export interface ChartSeriesResult {
  timeframe: ChartTimeframe;
  candles: ChartCandle[];
  movingAverages: ChartMaPoint[];
  supportResistance: ChartLevel[];
  verdictBands: ChartBand[];
  causalMarkers: ChartMarker[];
  minPriceUsd: number;
  maxPriceUsd: number;
  lowPriceUsd: number | null;
  highPriceUsd: number | null;
  maxVolume: number;
}

export interface TradingIntelligenceView {
  verdict: TradingVerdict;
  verdictLabel: string;
  confidencePct: number;
  primaryActionSide: 'buy' | 'sell' | 'preview';
  primaryCtaLabel: 'Buy' | 'Sell' | 'Preview Buy / Sell';
  pillars: ThreePillarBreakdown;
  whyThisCall: WhyThisCallSummary;
  keyLevels: KeyPriceLevels;
  technicalDetails: TechnicalDiagnostics;
}

export const PILLAR_LEGEND_TEXT =
  'Confidence % = how strongly each check supports its rating · Weight % = how much it counts toward the final call';

export const EMPIRICAL_BASE_RATES = {
  upside5Pct: 22.9,
  drop5Pct: 29.0,
  flatPct: 55.2,
} as const;

export const STACKER_WEIGHTS: readonly [number, number, number] = [0.15, 0.85, 0.0];

export interface VerdictMeta {
  label: string;
  rank: number;
  bg: string;
  text: string;
  border: string;
  dot: string;
  hexBg: string;
  hexText: string;
  hexDot: string;
}

export const VERDICT_META: Record<TradingVerdict, VerdictMeta> = {
  STRONG_BUY: {
    label: 'Strong Buy',
    rank: 5,
    bg: 'bg-[#DCFCE7]',
    text: 'text-[#15803D]',
    border: 'border-[#16A34A]/35',
    dot: 'bg-[#16A34A]',
    hexBg: '#DCFCE7',
    hexText: '#15803D',
    hexDot: '#16A34A',
  },
  BUY: {
    label: 'Buy',
    rank: 4,
    bg: 'bg-[#E0F2FE]',
    text: 'text-[#0369A1]',
    border: 'border-[#0EA5E9]/35',
    dot: 'bg-[#0EA5E9]',
    hexBg: '#E0F2FE',
    hexText: '#0369A1',
    hexDot: '#0EA5E9',
  },
  WAIT: {
    label: 'Wait',
    rank: 3,
    bg: 'bg-[#F1F5F9]',
    text: 'text-[#475569]',
    border: 'border-[#CBD5E1]',
    dot: 'bg-[#64748B]',
    hexBg: '#F1F5F9',
    hexText: '#475569',
    hexDot: '#64748B',
  },
  SELL: {
    label: 'Sell',
    rank: 2,
    bg: 'bg-[#FEF3C7]',
    text: 'text-[#B45309]',
    border: 'border-[#D97706]/35',
    dot: 'bg-[#D97706]',
    hexBg: '#FEF3C7',
    hexText: '#B45309',
    hexDot: '#D97706',
  },
  AVOID: {
    label: 'Avoid',
    rank: 1,
    bg: 'bg-[#FFE4E6]',
    text: 'text-[#B91C1C]',
    border: 'border-[#DC2626]/35',
    dot: 'bg-[#DC2626]',
    hexBg: '#FFE4E6',
    hexText: '#B91C1C',
    hexDot: '#DC2626',
  },
};

const PRIMARY_JARGON_RE =
  /\b(?:1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|Blink|mint|slippage|bps|ATR|RSI|MACD|multi-TF|R:R|TP1|TP2|SL|EV_net|P25|P75|ROC-AUC|AUC|RugCheck|DEX|MWA|SHA-256|Brier|ECE|Contract|Analogs?)\b|EMA\s*9\/21|\.skr\b|analog tail drawdown/i;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function isPos(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sanitizePrimaryCopy(text: string, fallback: string): string {
  const trimmed = text.trim();
  if (!trimmed || PRIMARY_JARGON_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

function trimThesisToMaxWords(sentence: string, maxWords = 14): string {
  const words = sentence.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return sentence.trim();
  return `${words.slice(0, maxWords).join(' ').replace(/[.,;:]+$/, '')}.`;
}

function validCandlesList(candles: readonly OhlcvCandle[] | undefined | null): OhlcvCandle[] {
  if (!Array.isArray(candles)) return [];
  return candles
    .filter(
      (c) =>
        c &&
        Number.isFinite(c.timestamp) &&
        isPos(c.close) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low),
    )
    .sort((a, b) => a.timestamp - b.timestamp);
}

function smaAt(closes: readonly number[], index: number, period: number): number | null {
  if (index + 1 < period) return null;
  let sum = 0;
  for (let i = index - period + 1; i <= index; i += 1) {
    sum += closes[i];
  }
  return sum / period;
}

function computeReturnPct(closes: readonly number[], lookbackBars: number): number | null {
  if (closes.length < 2) return null;
  const end = closes[closes.length - 1];
  const startIdx = Math.max(0, closes.length - 1 - lookbackBars);
  const start = closes[startIdx];
  if (!isPos(start) || !isPos(end)) return null;
  return ((end - start) / start) * 100;
}

function computeVolatilityPct(closes: readonly number[]): number | null {
  if (closes.length < 6) return null;
  const rets: number[] = [];
  const start = Math.max(1, closes.length - 24);
  for (let i = start; i < closes.length; i += 1) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      rets.push(((closes[i] - closes[i - 1]) / closes[i - 1]) * 100);
    }
  }
  if (rets.length < 4) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / rets.length;
  return Math.sqrt(variance);
}

function parsePrecomputedVerdict(raw: unknown): TradingVerdict | null {
  if (raw === 'STRONG_BUY' || raw === 'BUY' || raw === 'WAIT' || raw === 'SELL' || raw === 'AVOID') {
    return raw;
  }
  return null;
}

function computeTrendPillar(
  hourly: readonly OhlcvCandle[],
  daily: readonly OhlcvCandle[],
  spotPrice: number | null,
  change24hPct: number | null,
): { pillar: ThreePillarItem; ret24h: number | null; ret7d: number | null; ret30d: number | null } {
  const hourlyCloses = hourly.map((c) => c.close);
  const dailyCloses = daily.map((c) => c.close);

  const ret24h =
    computeReturnPct(hourlyCloses, 24) ??
    (typeof change24hPct === 'number' && Number.isFinite(change24hPct) ? change24hPct : null);
  const ret7d =
    hourlyCloses.length >= 48
      ? computeReturnPct(hourlyCloses, Math.min(168, hourlyCloses.length - 1))
      : computeReturnPct(dailyCloses, 7);
  const ret30d =
    dailyCloses.length >= 10
      ? computeReturnPct(dailyCloses, Math.min(30, dailyCloses.length - 1))
      : null;

  let score = 0;
  let signalsCount = 0;

  if (hourlyCloses.length >= 21 && isPos(spotPrice)) {
    const fast = smaAt(hourlyCloses, hourlyCloses.length - 1, 9);
    const slow = smaAt(hourlyCloses, hourlyCloses.length - 1, 21);
    if (fast !== null && slow !== null) {
      signalsCount += 1;
      if (spotPrice > fast && fast > slow) score += 2;
      else if (spotPrice < fast && fast < slow) score -= 2;
      else if (spotPrice > slow) score += 0.75;
      else if (spotPrice < slow) score -= 0.75;
    }
  }

  if (ret24h !== null) {
    signalsCount += 1;
    if (ret24h >= 2.5) score += 1.2;
    else if (ret24h <= -2.5) score -= 1.2;
  }
  if (ret7d !== null) {
    signalsCount += 1;
    if (ret7d >= 4) score += 1.2;
    else if (ret7d <= -4) score -= 1.2;
  }
  if (ret30d !== null) {
    signalsCount += 1;
    if (ret30d >= 6) score += 0.8;
    else if (ret30d <= -6) score -= 0.8;
  }

  let ratingLabel: 'Bullish' | 'Neutral' | 'Bearish' = 'Neutral';
  let tone: PillarTone = 'neutral';
  if (score >= 1.4) {
    ratingLabel = 'Bullish';
    tone = 'positive';
  } else if (score <= -1.4) {
    ratingLabel = 'Bearish';
    tone = 'negative';
  }

  const strength = clamp(Math.abs(score) / 4.2, 0, 1);
  const confidencePct =
    signalsCount === 0
      ? 50
      : ratingLabel === 'Neutral'
        ? Math.round(clamp(68 - strength * 22, 48, 72))
        : Math.round(clamp(56 + strength * 36, 54, 92));

  let detail = 'Short- and medium-term price direction is mixed.';
  if (ratingLabel === 'Bullish') {
    detail =
      ret7d !== null && ret7d > 2
        ? `Price holds above recent averages (${formatPct(ret7d)} over 7d).`
        : 'Recent price action is climbing above key trend averages.';
  } else if (ratingLabel === 'Bearish') {
    detail =
      ret7d !== null && ret7d < -2
        ? `Price trails below trend averages (${formatPct(ret7d)} over 7d).`
        : 'Recent price action sits below key trend averages.';
  }

  return {
    pillar: {
      key: 'trend',
      label: 'Trend',
      ratingLabel,
      tone,
      confidencePct,
      weightPct: 35,
      detail,
    },
    ret24h,
    ret7d,
    ret30d,
  };
}

function computeMomentumPillar(audit: TokenAuditResponse | null): {
  pillar: ThreePillarItem;
  flowRatio1h: number | null;
  upsideLift: number;
  downsideLift: number;
  netExpectedMovePct: number | null;
} {
  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const dexFlow = audit?.dexFlow?.available ? audit.dexFlow : null;

  let flowRatio1h: number | null = null;
  if (dexFlow) {
    if (typeof dexFlow.buySellRatio1h === 'number' && Number.isFinite(dexFlow.buySellRatio1h)) {
      flowRatio1h = dexFlow.buySellRatio1h;
    } else if (
      typeof dexFlow.buys1h === 'number' &&
      typeof dexFlow.sells1h === 'number' &&
      dexFlow.buys1h + dexFlow.sells1h > 0
    ) {
      flowRatio1h = dexFlow.buys1h / (dexFlow.buys1h + dexFlow.sells1h);
    }
  }
  if (flowRatio1h === null && audit?.recentTrades?.available && audit.recentTrades.trades.length > 0) {
    const buys = audit.recentTrades.trades.filter((t) => t.kind === 'buy').length;
    const sells = audit.recentTrades.trades.filter((t) => t.kind === 'sell').length;
    if (buys + sells > 0) {
      flowRatio1h = buys / (buys + sells);
    }
  }

  const drop24 =
    forecast && typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? forecast.dropProb24hPct
      : null;
  const upside24 =
    forecast &&
    typeof forecast.upsideProb24hPct === 'number' &&
    Number.isFinite(forecast.upsideProb24hPct)
      ? forecast.upsideProb24hPct
      : null;

  const upsideLift = upside24 !== null ? upside24 / EMPIRICAL_BASE_RATES.upside5Pct : 1.0;
  const downsideLift = drop24 !== null ? drop24 / EMPIRICAL_BASE_RATES.drop5Pct : 1.0;
  const netLift = upsideLift - downsideLift;

  const netExpectedMovePct =
    upside24 !== null && drop24 !== null
      ? round2((upside24 / 100) * 6.5 - (drop24 / 100) * 6.5)
      : forecast?.analogSummary
        ? round2(forecast.analogSummary.medianReturn24hPct)
        : null;

  let momentumScore = 0;
  if (flowRatio1h !== null) {
    if (flowRatio1h >= 0.56) momentumScore += 1.4;
    else if (flowRatio1h <= 0.44) momentumScore -= 1.4;
  }
  if (dexFlow?.sellAccel5mVs1h != null && Number.isFinite(dexFlow.sellAccel5mVs1h)) {
    if (dexFlow.sellAccel5mVs1h >= 0.08) momentumScore -= 0.7;
    else if (dexFlow.sellAccel5mVs1h <= -0.06) momentumScore += 0.5;
  }
  if (drop24 !== null && upside24 !== null) {
    momentumScore += clamp(netLift * 1.6, -2.5, 2.5);
  } else if (forecast?.action === 'HOLD') {
    momentumScore += 1.6;
  } else if (
    forecast?.action === 'TAKE_PROFIT' ||
    forecast?.action === 'SCALE_OUT' ||
    forecast?.action === 'STOP_LOSS_RISK'
  ) {
    momentumScore -= 1.6;
  }

  let ratingLabel: 'Positive' | 'Neutral' | 'Negative' = 'Neutral';
  let tone: PillarTone = 'neutral';
  if (momentumScore >= 0.9) {
    ratingLabel = 'Positive';
    tone = 'positive';
  } else if (momentumScore <= -0.9) {
    ratingLabel = 'Negative';
    tone = 'negative';
  }

  const strength = clamp(Math.abs(momentumScore) / 3.8, 0, 1);
  const confidencePct =
    ratingLabel === 'Neutral'
      ? Math.round(clamp(64 - strength * 16, 48, 70))
      : Math.round(clamp(56 + strength * 35, 55, 91));

  let detail = 'Buyer and seller activity is evenly balanced right now.';
  if (ratingLabel === 'Positive') {
    detail =
      flowRatio1h !== null && flowRatio1h >= 0.55
        ? 'More buyers than sellers in recent trades with constructive pattern odds.'
        : 'Historical price patterns lean toward upside follow-through.';
  } else if (ratingLabel === 'Negative') {
    detail =
      flowRatio1h !== null && flowRatio1h <= 0.45
        ? 'Sellers outpace buyers and historical patterns warn of near-term dip risk.'
        : 'Historical price patterns show elevated near-term dip pressure.';
  }

  return {
    pillar: {
      key: 'momentum_patterns',
      label: 'Momentum & Patterns',
      ratingLabel,
      tone,
      confidencePct,
      weightPct: 40,
      detail,
    },
    flowRatio1h,
    upsideLift,
    downsideLift,
    netExpectedMovePct,
  };
}

function computeRiskSafetyPillar(
  audit: TokenAuditResponse | null,
  hourly: readonly OhlcvCandle[],
  estTradingCostPct: number | null,
): {
  pillar: ThreePillarItem;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  criticalHazard: boolean;
  hasSafetyHazard: boolean;
  safetyWarnings: string[];
} {
  const liquidityUsd =
    audit?.primaryPool?.reserveUsd ?? audit?.dexFlow?.crossPoolLiquidityUsd ?? null;
  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const safety = evaluateContractSafety({
    mint: audit?.mint ?? '',
    rugCheck: audit?.rugCheck,
    liquidityUsd,
    crossPoolLiquidityUsd: audit?.dexFlow?.crossPoolLiquidityUsd ?? null,
    safetyCapApplied: forecast?.safetyCapApplied,
    safetyCapReason: forecast?.safetyCapReason,
  });

  const vol = computeVolatilityPct(hourly.map((c) => c.close));
  const p25Tail =
    forecast?.analogSummary && Number.isFinite(forecast.analogSummary.p25Return24hPct)
      ? forecast.analogSummary.p25Return24hPct
      : null;
  const riskScoreTotal =
    typeof audit?.riskScore?.totalScore === 'number' && Number.isFinite(audit.riskScore.totalScore)
      ? audit.riskScore.totalScore
      : null;

  const highCost = estTradingCostPct !== null && estTradingCostPct > 3;
  const lowLiquidity = liquidityUsd !== null && liquidityUsd < 25_000;
  const unpooled = audit !== null && !audit.pooled;

  let riskTier: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
  let overrideReason: string | null = null;

  if (safety.criticalHazard) {
    riskTier = 'HIGH';
    overrideReason = 'High-risk token control flags limit this call.';
  } else if (unpooled) {
    riskTier = 'HIGH';
    overrideReason = 'No active trading pool was found for safe execution.';
  } else if (highCost) {
    riskTier = 'HIGH';
    overrideReason = `Estimated trading cost exceeds 3% (${estTradingCostPct.toFixed(1)}%).`;
  } else if (safety.hasHazard || lowLiquidity || (riskScoreTotal !== null && riskScoreTotal >= 65)) {
    riskTier = 'HIGH';
    overrideReason = lowLiquidity
      ? 'Pool liquidity is too thin for reliable large fills.'
      : 'Elevated safety or concentration risk limits upside.';
  } else if (
    forecast?.safetyCapApplied ||
    (estTradingCostPct !== null && estTradingCostPct > 1.2) ||
    (vol !== null && vol >= 4.5) ||
    (p25Tail !== null && p25Tail <= -9) ||
    (riskScoreTotal !== null && riskScoreTotal >= 35)
  ) {
    riskTier = 'MEDIUM';
  }

  const ratingLabel =
    riskTier === 'LOW' ? 'Low Risk' : riskTier === 'MEDIUM' ? 'Medium Risk' : 'High Risk';
  const tone: PillarTone =
    riskTier === 'LOW' ? 'positive' : riskTier === 'MEDIUM' ? 'neutral' : 'negative';

  const confidencePct =
    riskTier === 'HIGH'
      ? safety.criticalHazard || highCost
        ? 90
        : 78
      : riskTier === 'MEDIUM'
        ? 68
        : liquidityUsd !== null && liquidityUsd >= 1_000_000 && !safety.hasHazard
          ? 84
          : 72;

  let detail = 'Deep liquidity and clean safety checks keep trading friction low.';
  if (riskTier === 'HIGH') {
    detail = overrideReason ?? 'High safety or trading-cost risk requires caution.';
  } else if (riskTier === 'MEDIUM') {
    detail =
      vol !== null && vol >= 4.5
        ? 'Price swings are elevated; use clear risk limits.'
        : 'Moderate trading cost or price swings call for measured sizing.';
  }

  return {
    pillar: {
      key: 'risk_safety',
      label: 'Risk & Safety',
      ratingLabel,
      tone,
      confidencePct,
      weightPct: 25,
      detail,
      overrideActive: riskTier === 'HIGH',
      overrideReason,
    },
    riskTier,
    criticalHazard: safety.criticalHazard,
    hasSafetyHazard: safety.hasHazard,
    safetyWarnings: safety.warnings,
  };
}

function buildKeyLevels(
  audit: TokenAuditResponse | null,
  spotPrice: number | null,
  hourly: readonly OhlcvCandle[],
  isOldData: boolean,
): KeyPriceLevels {
  const rawSlip = audit?.exitReality?.available
    ? (audit.exitReality.exit1kSlippagePct ?? audit.exitReality.exitSlippagePct ?? null)
    : null;
  const estTradingCostPct =
    typeof rawSlip === 'number' && Number.isFinite(rawSlip) && rawSlip >= 0 ? round2(rawSlip) : null;
  const estTradingCostUsd =
    estTradingCostPct !== null ? round2((1000 * estTradingCostPct) / 100) : null;
  const highCostWarning = estTradingCostPct !== null && estTradingCostPct > 3;

  if (isOldData || !isPos(spotPrice)) {
    return {
      available: false,
      buyZoneLowUsd: null,
      buyZoneHighUsd: null,
      buyZoneMidUsd: null,
      priceTargetUsd: null,
      priceTargetPct: null,
      riskFloorUsd: null,
      riskFloorPct: null,
      rewardVsRiskRatio: null,
      estTradingCostUsd,
      estTradingCostPct,
      highCostWarning,
    };
  }

  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const tpZone = forecast?.takeProfitZone ?? null;
  const slZone = forecast?.stopLossZone ?? null;

  const recent24 = hourly.slice(-24);
  const lows = recent24.map((c) => (isPos(c.low) ? c.low : c.close)).filter(isPos);
  const highs = recent24.map((c) => (isPos(c.high) ? c.high : c.close)).filter(isPos);
  const low24 = lows.length > 0 ? Math.min(...lows) : spotPrice * 0.96;
  const high24 = highs.length > 0 ? Math.max(...highs) : spotPrice * 1.06;

  const buyZoneLowUsd = Math.min(spotPrice * 0.985, Math.max(spotPrice * 0.94, low24 * 1.005));
  const buyZoneHighUsd = spotPrice * 1.008;
  const buyZoneMidUsd = (buyZoneLowUsd + buyZoneHighUsd) / 2;

  const rawTargetUsd = tpZone?.tp1Usd ?? Math.max(high24, spotPrice * 1.08);
  const priceTargetUsd = Math.max(buyZoneHighUsd * 1.02, rawTargetUsd);
  const priceTargetPct = round1(((priceTargetUsd - spotPrice) / spotPrice) * 100);

  const rawFloorUsd = slZone?.slUsd ?? Math.min(low24 * 0.98, spotPrice * 0.94);
  const riskFloorUsd = Math.min(buyZoneLowUsd * 0.985, Math.max(spotPrice * 0.65, rawFloorUsd));
  const riskFloorPct = round1(((spotPrice - riskFloorUsd) / spotPrice) * 100);

  const reward = Math.max(0, priceTargetUsd - buyZoneMidUsd);
  const risk = Math.max(spotPrice * 0.005, buyZoneMidUsd - riskFloorUsd);
  const rewardVsRiskRatio = round2(reward / risk);

  return {
    available: true,
    buyZoneLowUsd,
    buyZoneHighUsd,
    buyZoneMidUsd,
    priceTargetUsd,
    priceTargetPct,
    riskFloorUsd,
    riskFloorPct,
    rewardVsRiskRatio,
    estTradingCostUsd,
    estTradingCostPct,
    highCostWarning,
  };
}

function buildTechnicalDiagnostics(audit: TokenAuditResponse | null): TechnicalDiagnostics {
  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const td = forecast?.technicalDetails ?? null;
  const mb = forecast?.modelBreakdown ?? null;
  const analog = forecast?.analogSummary ?? null;
  const exit = audit?.exitReality?.available ? audit.exitReality : null;

  return {
    available: Boolean(forecast || exit),
    cnnDrop24hPct: td ? round1(td.cnnDrop24hPct) : mb ? round1(mb.cnnDrop24hPct) : null,
    lgbmDrop24hPct: td ? round1(td.lgbmDrop24hPct) : mb ? round1(mb.lgbmDrop24hPct) : null,
    xgbDrop24hPct: null,
    analogDrop24hPct: td ? round1(td.analogDrop24hPct) : mb ? round1(mb.analogDrop24hPct) : null,
    dropProb4hPct: td?.dropProb4hPct ?? forecast?.dropProb4hPct ?? null,
    dropProb12hPct: td?.dropProb12hPct ?? forecast?.dropProb12hPct ?? null,
    dropProb24hPct: td?.dropProb24hPct ?? forecast?.dropProb24hPct ?? null,
    upsideProb24hPct: td?.upsideProb24hPct ?? forecast?.upsideProb24hPct ?? null,
    empiricalBaseRates: td?.empiricalBaseRates
      ? {
          upside5Pct: td.empiricalBaseRates.upside24hPct,
          drop5Pct: td.empiricalBaseRates.drop24hPct,
          flatPct: td.empiricalBaseRates.flat24hPct,
        }
      : { ...EMPIRICAL_BASE_RATES },
    stackerWeights: td?.stackerWeights ?? STACKER_WEIGHTS,
    analogSampleCount: td?.analogQuantiles?.sampleCount ?? analog?.sampleCount ?? null,
    analogMedianReturn24hPct:
      td?.analogQuantiles?.medianReturn24hPct ?? analog?.medianReturn24hPct ?? null,
    analogP25Return24hPct: td?.analogQuantiles?.p25Return24hPct ?? analog?.p25Return24hPct ?? null,
    analogP75Return24hPct: td?.analogQuantiles?.p75Return24hPct ?? analog?.p75Return24hPct ?? null,
    analogDropRatePct: analog?.dropRatePct ?? null,
    analogUpsideRatePct: analog?.upsideRatePct ?? null,
    exit1kSlippagePct:
      td?.tieredSlippage?.exit1kPct ??
      (exit ? (exit.exit1kSlippagePct ?? exit.exitSlippagePct ?? null) : null),
    exit5kSlippagePct: td?.tieredSlippage?.exit5kPct ?? exit?.exit5kSlippagePct ?? null,
    exit25kSlippagePct: td?.tieredSlippage?.exit25kPct ?? exit?.exit25kSlippagePct ?? null,
    receiptSha256: td?.receiptSha256 ?? forecast?.receiptSha256 ?? null,
    safetyCapApplied: Boolean(forecast?.safetyCapApplied),
    safetyCapReason: forecast?.safetyCapReason ?? null,
  };
}

function defaultThesisForVerdict(verdict: TradingVerdict): string {
  switch (verdict) {
    case 'STRONG_BUY':
      return 'Strong upside setup with aligned trend, buyer demand, and low trading friction.';
    case 'BUY':
      return 'Constructive upside edge with favorable reward-to-risk and clean safety checks.';
    case 'SELL':
      return 'Downside pressure and weakening flow suggest trimming or exiting exposure.';
    case 'AVOID':
      return 'Elevated safety or trading-cost risk outweighs potential short-term upside.';
    case 'WAIT':
    default:
      return 'Mixed signals and modest expected move do not justify trading friction yet.';
  }
}

export function deriveTradingIntelligence(
  audit: TokenAuditResponse | null,
  options: { isOldData?: boolean } = {},
): TradingIntelligenceView {
  const isOldData = Boolean(options.isOldData);
  const hourly = validCandlesList(audit?.ohlcvHourly?.candles);
  const daily = validCandlesList(audit?.ohlcvDaily?.candles);
  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const spotPrice =
    audit?.token?.priceUsd ??
    audit?.primaryPool?.priceUsd ??
    hourly[hourly.length - 1]?.close ??
    null;
  const change24hPct =
    audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null;

  const keyLevelsRaw = forecast?.keyLevels;
  const keyLevels: KeyPriceLevels =
    !isOldData &&
    keyLevelsRaw &&
    typeof keyLevelsRaw === 'object' &&
    isPos(keyLevelsRaw.priceTargetUsd) &&
    isPos(keyLevelsRaw.riskFloorUsd)
      ? {
          available: true,
          buyZoneLowUsd: keyLevelsRaw.buyZoneLowUsd,
          buyZoneHighUsd: keyLevelsRaw.buyZoneHighUsd,
          buyZoneMidUsd: keyLevelsRaw.buyZoneMidUsd,
          priceTargetUsd: keyLevelsRaw.priceTargetUsd,
          priceTargetPct: round1(keyLevelsRaw.priceTargetPct),
          riskFloorUsd: keyLevelsRaw.riskFloorUsd,
          riskFloorPct: round1(Math.abs(keyLevelsRaw.riskFloorPct)),
          rewardVsRiskRatio:
            keyLevelsRaw.rewardRiskRatio !== null && Number.isFinite(keyLevelsRaw.rewardRiskRatio)
              ? round2(keyLevelsRaw.rewardRiskRatio)
              : null,
          estTradingCostUsd: keyLevelsRaw.estTradingCostUsd ?? null,
          estTradingCostPct: keyLevelsRaw.estTradingCostPct ?? null,
          highCostWarning: Boolean(keyLevelsRaw.highCostWarning),
        }
      : buildKeyLevels(audit, spotPrice, hourly, isOldData);
  const trendResult = computeTrendPillar(hourly, daily, spotPrice, change24hPct);
  const momentumResult = computeMomentumPillar(audit);
  const riskResult = computeRiskSafetyPillar(audit, hourly, keyLevels.estTradingCostPct);
  const technicalDetails = buildTechnicalDiagnostics(audit);

  const precomputedVerdict = parsePrecomputedVerdict(forecast?.verdict);

  const roundTripCostPct = keyLevels.estTradingCostPct !== null ? keyLevels.estTradingCostPct * 2 : 1.0;
  const rawNetExp = forecast?.netExpectedReturnPct ?? forecast?.netExpectedReturn24hPct;
  const netExpectedAfterCost =
    typeof rawNetExp === 'number' && Number.isFinite(rawNetExp)
      ? rawNetExp
      : momentumResult.netExpectedMovePct !== null
        ? round2(momentumResult.netExpectedMovePct - roundTripCostPct * 0.5)
        : null;

  const rr =
    typeof forecast?.rewardRiskRatio === 'number' && Number.isFinite(forecast.rewardRiskRatio)
      ? forecast.rewardRiskRatio
      : (keyLevels.rewardVsRiskRatio ?? 1.0);

  let verdict: TradingVerdict;
  if (precomputedVerdict) {
    verdict = precomputedVerdict;
  } else if (
    riskResult.criticalHazard ||
    (audit !== null && !audit.pooled) ||
    keyLevels.highCostWarning ||
    (riskResult.riskTier === 'HIGH' &&
      (forecast?.action === 'STOP_LOSS_RISK' || momentumResult.pillar.tone === 'negative'))
  ) {
    verdict = 'AVOID';
  } else if (
    riskResult.riskTier === 'LOW' &&
    trendResult.pillar.tone === 'positive' &&
    momentumResult.pillar.tone === 'positive' &&
    (netExpectedAfterCost === null || netExpectedAfterCost > 0.6) &&
    rr >= 1.6
  ) {
    verdict = 'STRONG_BUY';
  } else if (
    riskResult.riskTier !== 'HIGH' &&
    !forecast?.safetyCapApplied &&
    (forecast?.action === 'HOLD' ||
      (trendResult.pillar.tone !== 'negative' &&
        momentumResult.pillar.tone === 'positive' &&
        rr >= 1.2 &&
        (netExpectedAfterCost === null || netExpectedAfterCost > 0.25)))
  ) {
    verdict = 'BUY';
  } else if (
    forecast?.action === 'STOP_LOSS_RISK' ||
    forecast?.action === 'TAKE_PROFIT' ||
    forecast?.action === 'SCALE_OUT' ||
    forecast?.safetyCapApplied ||
    riskResult.riskTier === 'HIGH' ||
    (momentumResult.pillar.tone === 'negative' &&
      (trendResult.pillar.tone === 'negative' ||
        (netExpectedAfterCost !== null && netExpectedAfterCost < -0.3)))
  ) {
    verdict = 'SELL';
  } else {
    verdict = 'WAIT';
  }

  // Hard High-Risk safety cap never leaves a BUY/STRONG_BUY verdict active.
  if (riskResult.riskTier === 'HIGH' && (verdict === 'STRONG_BUY' || verdict === 'BUY')) {
    verdict = riskResult.criticalHazard || keyLevels.highCostWarning ? 'AVOID' : 'SELL';
  }

  const highRiskOverrideActive =
    riskResult.riskTier === 'HIGH' && (verdict === 'AVOID' || verdict === 'SELL');
  const highRiskOverrideReason = highRiskOverrideActive
    ? riskResult.pillar.overrideReason ?? 'High-risk safety checks override upside signals.'
    : null;

  const weightedConf = Math.round(
    clamp(
      trendResult.pillar.confidencePct * 0.35 +
        momentumResult.pillar.confidencePct * 0.4 +
        riskResult.pillar.confidencePct * 0.25,
      42,
      94,
    ),
  );
  const confidencePct =
    typeof forecast?.confidencePct === 'number' && Number.isFinite(forecast.confidencePct)
      ? Math.round(clamp(forecast.confidencePct, 1, 99))
      : weightedConf;

  const verdictLabel = VERDICT_META[verdict].label;
  const primaryActionSide: 'buy' | 'sell' | 'preview' =
    verdict === 'STRONG_BUY' || verdict === 'BUY'
      ? 'buy'
      : verdict === 'SELL' || verdict === 'AVOID'
        ? 'sell'
        : 'preview';
  const primaryCtaLabel =
    primaryActionSide === 'buy'
      ? 'Buy'
      : primaryActionSide === 'sell'
        ? 'Sell'
        : 'Preview Buy / Sell';

  const pillarsArray: [ThreePillarItem, ThreePillarItem, ThreePillarItem] = [
    trendResult.pillar,
    momentumResult.pillar,
    {
      ...riskResult.pillar,
      overrideActive: highRiskOverrideActive,
      overrideReason: highRiskOverrideReason,
    },
  ];

  // Consume optional precomputed Workstream 1 pillars (canonical shared object shape or array)
  const rawPrePillars = forecast?.pillars as Record<string, unknown> | null | undefined;
  let pillars: ThreePillarBreakdown;
  if (rawPrePillars && rawPrePillars['trend'] && rawPrePillars['momentumPatterns'] && rawPrePillars['riskSafety']) {
    const t = rawPrePillars['trend'] as Record<string, unknown>;
    const m = rawPrePillars['momentumPatterns'] as Record<string, unknown>;
    const r = rawPrePillars['riskSafety'] as Record<string, unknown>;
    const toSentiment = (v: unknown, fb: PillarTone): PillarTone =>
      v === 'positive' || v === 'negative' || v === 'neutral' ? v : fb;
    const mapped: [ThreePillarItem, ThreePillarItem, ThreePillarItem] = [
      {
        key: 'trend',
        label: 'Trend',
        ratingLabel: sanitizePrimaryCopy(String(t['ratingLabel'] ?? pillarsArray[0].ratingLabel), pillarsArray[0].ratingLabel),
        tone: toSentiment(t['sentiment'], pillarsArray[0].tone),
        confidencePct:
          typeof t['confidencePct'] === 'number' && Number.isFinite(t['confidencePct'])
            ? Math.round(clamp(t['confidencePct'], 1, 99))
            : pillarsArray[0].confidencePct,
        weightPct: 35,
        detail: sanitizePrimaryCopy(String(t['summary'] ?? pillarsArray[0].detail), pillarsArray[0].detail),
      },
      {
        key: 'momentum_patterns',
        label: 'Momentum & Patterns',
        ratingLabel: sanitizePrimaryCopy(String(m['ratingLabel'] ?? pillarsArray[1].ratingLabel), pillarsArray[1].ratingLabel),
        tone: toSentiment(m['sentiment'], pillarsArray[1].tone),
        confidencePct:
          typeof m['confidencePct'] === 'number' && Number.isFinite(m['confidencePct'])
            ? Math.round(clamp(m['confidencePct'], 1, 99))
            : pillarsArray[1].confidencePct,
        weightPct: 40,
        detail: sanitizePrimaryCopy(String(m['summary'] ?? pillarsArray[1].detail), pillarsArray[1].detail),
      },
      {
        key: 'risk_safety',
        label: 'Risk & Safety',
        ratingLabel: sanitizePrimaryCopy(String(r['ratingLabel'] ?? pillarsArray[2].ratingLabel), pillarsArray[2].ratingLabel),
        tone: toSentiment(r['sentiment'], pillarsArray[2].tone),
        confidencePct:
          typeof r['confidencePct'] === 'number' && Number.isFinite(r['confidencePct'])
            ? Math.round(clamp(r['confidencePct'], 1, 99))
            : pillarsArray[2].confidencePct,
        weightPct: 25,
        detail: sanitizePrimaryCopy(String(r['summary'] ?? pillarsArray[2].detail), pillarsArray[2].detail),
        overrideActive: Boolean(r['overrideActive'] ?? highRiskOverrideActive),
        overrideReason: r['overrideReason']
          ? sanitizePrimaryCopy(String(r['overrideReason']), highRiskOverrideReason ?? '')
          : highRiskOverrideReason,
      },
    ];
    const overrideOn = Boolean(rawPrePillars['safetyOverrideApplied'] ?? highRiskOverrideActive);
    const overrideWhy = rawPrePillars['safetyOverrideReason']
      ? sanitizePrimaryCopy(String(rawPrePillars['safetyOverrideReason']), highRiskOverrideReason ?? '')
      : highRiskOverrideReason;
    const fallbackSynth = overrideOn
      ? `High Risk caps this call at ${verdictLabel} (${confidencePct}% overall confidence).`
      : `${mapped[0].ratingLabel} trend, ${mapped[1].ratingLabel.toLowerCase()} momentum, and ${mapped[2].ratingLabel.toLowerCase()} combine for a ${verdictLabel} call (${confidencePct}% confidence).`;

    pillars = {
      legend: PILLAR_LEGEND_TEXT,
      pillars: mapped,
      synthesisLine: sanitizePrimaryCopy(String(rawPrePillars['synthesisSummary'] ?? ''), fallbackSynth),
      highRiskOverrideActive: overrideOn,
      highRiskOverrideReason: overrideWhy,
    };
  } else {
    const synthesisLine = highRiskOverrideActive
      ? `High Risk caps this call at ${verdictLabel} (${confidencePct}% overall confidence).`
      : `${pillarsArray[0].ratingLabel} trend, ${pillarsArray[1].ratingLabel.toLowerCase()} momentum, and ${pillarsArray[2].ratingLabel.toLowerCase()} combine for a ${verdictLabel} call (${confidencePct}% confidence).`;

    pillars = {
      legend: PILLAR_LEGEND_TEXT,
      pillars: pillarsArray,
      synthesisLine,
      highRiskOverrideActive,
      highRiskOverrideReason,
    };
  }

  // Why This Call (<15-word thesis + clean Reasons For vs Risks to Watch)
  const rawPreWhy = forecast?.whyThisCall as Record<string, unknown> | null | undefined;
  const rawPreThesis =
    typeof rawPreWhy?.['thesisSentence'] === 'string'
      ? rawPreWhy['thesisSentence']
      : typeof rawPreWhy?.['thesis'] === 'string'
        ? rawPreWhy['thesis']
        : null;
  let whyThisCall: WhyThisCallSummary;
  if (
    rawPreWhy &&
    rawPreThesis &&
    Array.isArray(rawPreWhy['reasonsFor']) &&
    Array.isArray(rawPreWhy['risksToWatch'])
  ) {
    whyThisCall = {
      thesis: trimThesisToMaxWords(
        sanitizePrimaryCopy(rawPreThesis, defaultThesisForVerdict(verdict)),
      ),
      reasonsFor: (rawPreWhy['reasonsFor'] as unknown[])
        .map((r) => sanitizePrimaryCopy(String(r), ''))
        .filter(Boolean)
        .slice(0, 2),
      risksToWatch: (rawPreWhy['risksToWatch'] as unknown[])
        .map((r) => sanitizePrimaryCopy(String(r), ''))
        .filter(Boolean)
        .slice(0, 2),
    };
  } else {
    const reasonsFor: string[] = [];
    const risksToWatch: string[] = [];

    if (trendResult.pillar.tone === 'positive') {
      reasonsFor.push(trendResult.pillar.detail);
    } else if (trendResult.pillar.tone === 'negative') {
      risksToWatch.push(trendResult.pillar.detail);
    } else {
      reasonsFor.push('Price is holding near recent support levels.');
    }

    if (momentumResult.pillar.tone === 'positive') {
      reasonsFor.push(momentumResult.pillar.detail);
    } else if (momentumResult.pillar.tone === 'negative') {
      risksToWatch.push(momentumResult.pillar.detail);
    } else {
      risksToWatch.push('Buyer demand has not broken decisively above seller supply.');
    }

    if (keyLevels.available && keyLevels.rewardVsRiskRatio !== null) {
      if (keyLevels.rewardVsRiskRatio >= 1.5 && riskResult.riskTier !== 'HIGH') {
        reasonsFor.push(
          `Upside to target (${keyLevels.rewardVsRiskRatio.toFixed(1)}x) outweighs risk floor.`,
        );
      } else if (keyLevels.rewardVsRiskRatio < 1.2) {
        risksToWatch.push(
          `Limited upside-to-risk ratio (${keyLevels.rewardVsRiskRatio.toFixed(1)}x) leaves thin margin.`,
        );
      }
    }

    if (keyLevels.highCostWarning && keyLevels.estTradingCostPct !== null) {
      risksToWatch.push(
        `High $1k trading cost (~${keyLevels.estTradingCostPct.toFixed(1)}%) eats into returns.`,
      );
    } else if (riskResult.riskTier === 'LOW' && reasonsFor.length < 2) {
      reasonsFor.push('Deep pool liquidity keeps $1k trading costs low.');
    }

    if (risksToWatch.length === 0) {
      risksToWatch.push('Crypto volatility can reverse quickly around key levels.');
    }

    whyThisCall = {
      thesis: trimThesisToMaxWords(defaultThesisForVerdict(verdict)),
      reasonsFor: reasonsFor.slice(0, 2),
      risksToWatch: risksToWatch.slice(0, 2),
    };
  }

  return {
    verdict,
    verdictLabel,
    confidencePct,
    primaryActionSide,
    primaryCtaLabel,
    pillars,
    whyThisCall,
    keyLevels,
    technicalDetails,
  };
}

function aggregateHourlyToDaily(hourly: readonly OhlcvCandle[]): OhlcvCandle[] {
  const buckets = new Map<number, OhlcvCandle>();
  for (const c of hourly) {
    const dayBucket = Math.floor(c.timestamp / 86_400) * 86_400;
    const existing = buckets.get(dayBucket);
    if (!existing) {
      buckets.set(dayBucket, {
        timestamp: dayBucket,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Math.max(0, c.volume),
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += Math.max(0, c.volume);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function buildCausalCrossoverMarkers(
  candles: readonly OhlcvCandle[],
  movingAverages: readonly ChartMaPoint[],
): ChartMarker[] {
  const markers: ChartMarker[] = [];
  for (let i = 1; i < movingAverages.length; i += 1) {
    const prev = movingAverages[i - 1];
    const curr = movingAverages[i];
    if (prev.fast !== null && prev.slow !== null && curr.fast !== null && curr.slow !== null) {
      if (prev.fast <= prev.slow && curr.fast > curr.slow) {
        markers.push({
          index: i,
          timestamp: curr.timestamp,
          side: 'buy',
          priceUsd: candles[i].close,
        });
      } else if (prev.fast >= prev.slow && curr.fast < curr.slow) {
        markers.push({
          index: i,
          timestamp: curr.timestamp,
          side: 'sell',
          priceUsd: candles[i].close,
        });
      }
    }
  }
  return markers.slice(-6);
}

function buildVerdictBandsFromLevels(
  keyLevels: KeyPriceLevels | null | undefined,
  zoneBands: SharedChartZoneBands | null | undefined,
): ChartBand[] {
  const bands: ChartBand[] = [];
  const buyLow = zoneBands?.buyZoneLowUsd ?? (keyLevels?.available ? keyLevels.buyZoneLowUsd : null);
  const buyHigh = zoneBands?.buyZoneHighUsd ?? (keyLevels?.available ? keyLevels.buyZoneHighUsd : null);
  const targetUsd = zoneBands?.priceTargetUsd ?? (keyLevels?.available ? keyLevels.priceTargetUsd : null);
  const floorUsd = zoneBands?.riskFloorUsd ?? (keyLevels?.available ? keyLevels.riskFloorUsd : null);

  if (isPos(buyLow) && isPos(buyHigh)) {
    bands.push({
      kind: 'buy_zone',
      lowUsd: Math.min(buyLow, buyHigh),
      highUsd: Math.max(buyLow, buyHigh),
    });
  }
  if (isPos(targetUsd)) {
    bands.push({
      kind: 'price_target',
      lowUsd: targetUsd * 0.985,
      highUsd: targetUsd * 1.02,
    });
  }
  if (isPos(floorUsd)) {
    bands.push({
      kind: 'risk_floor',
      lowUsd: floorUsd * 0.98,
      highUsd: floorUsd * 1.01,
    });
  }
  return bands;
}

export function computeChartSeries(
  audit: TokenAuditResponse | null,
  timeframe: ChartTimeframe,
  keyLevels?: KeyPriceLevels | null,
): ChartSeriesResult {
  if (typeof computeSharedChartSeries === 'function' && audit) {
    try {
      const sharedKeyLevels: SharedKeyPriceLevels | null =
        keyLevels?.available &&
        isPos(keyLevels.buyZoneLowUsd) &&
        isPos(keyLevels.buyZoneHighUsd) &&
        isPos(keyLevels.buyZoneMidUsd) &&
        isPos(keyLevels.priceTargetUsd) &&
        isPos(keyLevels.riskFloorUsd)
          ? {
              buyZoneLowUsd: keyLevels.buyZoneLowUsd,
              buyZoneHighUsd: keyLevels.buyZoneHighUsd,
              buyZoneMidUsd: keyLevels.buyZoneMidUsd,
              priceTargetUsd: keyLevels.priceTargetUsd,
              priceTargetPct: keyLevels.priceTargetPct ?? 0,
              riskFloorUsd: keyLevels.riskFloorUsd,
              riskFloorPct: keyLevels.riskFloorPct ?? 0,
              rewardRiskRatio: keyLevels.rewardVsRiskRatio,
              estTradingCostUsd: keyLevels.estTradingCostUsd,
              estTradingCostPct: keyLevels.estTradingCostPct,
              highCostWarning: keyLevels.highCostWarning,
            }
          : null;

      const delegated = computeSharedChartSeries({
        ohlcvHourly: audit.ohlcvHourly?.candles ?? [],
        ohlcvDaily: audit.ohlcvDaily?.candles ?? [],
        timeframe,
        keyLevels: sharedKeyLevels,
        historicalSignals: audit.historicalProof?.recentSignals ?? [],
      });

      if (delegated && Array.isArray(delegated.candles) && delegated.candles.length > 0) {
        const fastPoints = delegated.trendLines?.fast ?? [];
        const slowPoints = delegated.trendLines?.slow ?? [];

        const movingAverages: ChartMaPoint[] = delegated.candles.map((c, idx) => ({
          index: idx,
          timestamp: c.timestamp,
          fast: typeof fastPoints[idx]?.value === 'number' ? fastPoints[idx].value : null,
          slow: typeof slowPoints[idx]?.value === 'number' ? slowPoints[idx].value : null,
        }));

        const candles: ChartCandle[] = delegated.candles.map((c, idx) => ({
          timestamp: c.timestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
          maFast: movingAverages[idx].fast,
          maSlow: movingAverages[idx].slow,
        }));

        const supportResistance: ChartLevel[] = (delegated.supportResistance ?? []).map((lvl) => ({
          kind: lvl.kind,
          priceUsd: lvl.priceUsd,
        }));

        const verdictBands = buildVerdictBandsFromLevels(keyLevels, delegated.zoneBands);

        const mappedSignals: ChartMarker[] = (delegated.pastSignals ?? [])
          .filter((sig) => isPos(sig.priceUsd))
          .map((sig) => {
            let bestIdx = 0;
            let bestDiff = Infinity;
            for (let i = 0; i < candles.length; i += 1) {
              const diff = Math.abs(candles[i].timestamp - sig.timestamp);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestIdx = i;
              }
            }
            return {
              index: bestIdx,
              timestamp: sig.timestamp,
              side: sig.side,
              priceUsd: sig.priceUsd,
            };
          })
          .slice(-6);

        const causalMarkers =
          mappedSignals.length > 0
            ? mappedSignals
            : buildCausalCrossoverMarkers(candles, movingAverages);

        const lowPriceUsd = isPos(delegated.priceMin) ? delegated.priceMin : null;
        const highPriceUsd = isPos(delegated.priceMax) ? delegated.priceMax : null;
        const spot =
          audit.token?.priceUsd ??
          audit.primaryPool?.priceUsd ??
          candles[candles.length - 1]?.close ??
          null;

        const boundPrices: number[] = [];
        if (lowPriceUsd !== null) boundPrices.push(lowPriceUsd);
        if (highPriceUsd !== null) boundPrices.push(highPriceUsd);
        if (isPos(spot)) boundPrices.push(spot);
        for (const band of verdictBands) {
          boundPrices.push(band.lowUsd, band.highUsd);
        }

        const rawMin = boundPrices.length > 0 ? Math.min(...boundPrices) : 0;
        const rawMax = boundPrices.length > 0 ? Math.max(...boundPrices) : 1;
        const span = Math.max(rawMax - rawMin, rawMax * 0.04, 1e-12);
        const minPriceUsd = Math.max(0, rawMin - span * 0.06);
        const maxPriceUsd = rawMax + span * 0.06;

        return {
          timeframe,
          candles,
          movingAverages,
          supportResistance,
          verdictBands,
          causalMarkers,
          minPriceUsd,
          maxPriceUsd,
          lowPriceUsd,
          highPriceUsd,
          maxVolume: delegated.maxVolume > 0 ? delegated.maxVolume : 1,
        };
      }
    } catch {
      // Fall back to deterministic web chart builder below.
    }
  }

  const hourly = validCandlesList(audit?.ohlcvHourly?.candles);
  const daily = validCandlesList(audit?.ohlcvDaily?.candles);

  let source: OhlcvCandle[];
  if (timeframe === '24H') {
    source = hourly.slice(-24);
  } else if (timeframe === '7D') {
    source = hourly.slice(-168);
  } else {
    source = daily.length >= 2 ? daily.slice(-30) : aggregateHourlyToDaily(hourly).slice(-30);
  }

  const closes = source.map((c) => c.close);
  const fastPeriod = timeframe === '30D' ? 5 : 9;
  const slowPeriod = timeframe === '30D' ? 12 : 21;

  const movingAverages: ChartMaPoint[] = source.map((c, idx) => ({
    index: idx,
    timestamp: c.timestamp,
    fast: smaAt(closes, idx, fastPeriod),
    slow: smaAt(closes, idx, slowPeriod),
  }));

  const candles: ChartCandle[] = source.map((c, idx) => ({
    ...c,
    maFast: movingAverages[idx].fast,
    maSlow: movingAverages[idx].slow,
  }));

  // Strictly causal historical markers (only inspecting bars <= i)
  const causalMarkers: ChartMarker[] = [];
  for (let i = 1; i < movingAverages.length; i += 1) {
    const prev = movingAverages[i - 1];
    const curr = movingAverages[i];
    if (prev.fast !== null && prev.slow !== null && curr.fast !== null && curr.slow !== null) {
      if (prev.fast <= prev.slow && curr.fast > curr.slow) {
        causalMarkers.push({
          index: i,
          timestamp: curr.timestamp,
          side: 'buy',
          priceUsd: source[i].close,
        });
      } else if (prev.fast >= prev.slow && curr.fast < curr.slow) {
        causalMarkers.push({
          index: i,
          timestamp: curr.timestamp,
          side: 'sell',
          priceUsd: source[i].close,
        });
      }
    }
  }

  // Swing Support & Resistance from candle pivots
  const supportResistance: ChartLevel[] = [];
  if (source.length >= 5) {
    const windowLow = Math.min(...source.map((c) => (isPos(c.low) ? c.low : c.close)));
    const windowHigh = Math.max(...source.map((c) => (isPos(c.high) ? c.high : c.close)));
    if (isPos(windowLow)) supportResistance.push({ kind: 'support', priceUsd: windowLow });
    if (isPos(windowHigh) && windowHigh > windowLow) {
      supportResistance.push({ kind: 'resistance', priceUsd: windowHigh });
    }
  }

  const verdictBands: ChartBand[] = [];
  if (keyLevels?.available) {
    if (isPos(keyLevels.buyZoneLowUsd) && isPos(keyLevels.buyZoneHighUsd)) {
      verdictBands.push({
        kind: 'buy_zone',
        lowUsd: Math.min(keyLevels.buyZoneLowUsd, keyLevels.buyZoneHighUsd),
        highUsd: Math.max(keyLevels.buyZoneLowUsd, keyLevels.buyZoneHighUsd),
      });
    }
    if (isPos(keyLevels.priceTargetUsd)) {
      verdictBands.push({
        kind: 'price_target',
        lowUsd: keyLevels.priceTargetUsd * 0.985,
        highUsd: keyLevels.priceTargetUsd * 1.02,
      });
    }
    if (isPos(keyLevels.riskFloorUsd)) {
      verdictBands.push({
        kind: 'risk_floor',
        lowUsd: keyLevels.riskFloorUsd * 0.98,
        highUsd: keyLevels.riskFloorUsd * 1.01,
      });
    }
  }

  const lows = source.map((c) => (isPos(c.low) ? c.low : c.close)).filter(isPos);
  const highs = source.map((c) => (isPos(c.high) ? c.high : c.close)).filter(isPos);
  const lowPriceUsd = lows.length > 0 ? Math.min(...lows) : null;
  const highPriceUsd = highs.length > 0 ? Math.max(...highs) : null;

  const spot =
    audit?.token?.priceUsd ??
    audit?.primaryPool?.priceUsd ??
    source[source.length - 1]?.close ??
    null;

  const boundPrices: number[] = [];
  if (lowPriceUsd !== null) boundPrices.push(lowPriceUsd);
  if (highPriceUsd !== null) boundPrices.push(highPriceUsd);
  if (isPos(spot)) boundPrices.push(spot);
  for (const band of verdictBands) {
    boundPrices.push(band.lowUsd, band.highUsd);
  }

  const rawMin = boundPrices.length > 0 ? Math.min(...boundPrices) : 0;
  const rawMax = boundPrices.length > 0 ? Math.max(...boundPrices) : 1;
  const span = Math.max(rawMax - rawMin, rawMax * 0.04, 1e-12);
  const minPriceUsd = Math.max(0, rawMin - span * 0.06);
  const maxPriceUsd = rawMax + span * 0.06;

  const maxVolume = source.reduce((m, c) => Math.max(m, Number.isFinite(c.volume) ? c.volume : 0), 0);

  return {
    timeframe,
    candles,
    movingAverages,
    supportResistance,
    verdictBands,
    causalMarkers: causalMarkers.slice(-6),
    minPriceUsd,
    maxPriceUsd,
    lowPriceUsd,
    highPriceUsd,
    maxVolume: maxVolume > 0 ? maxVolume : 1,
  };
}

export function buildOpportunityFromAudit(audit: TokenAuditResponse): OpportunityItem {
  const intel = deriveTradingIntelligence(audit);
  const priceUsd =
    audit.token?.priceUsd ??
    audit.primaryPool?.priceUsd ??
    audit.ohlcvHourly?.candles?.[audit.ohlcvHourly.candles.length - 1]?.close ??
    null;
  const priceChange24hPct =
    audit.token?.priceChange24hPct ?? audit.primaryPool?.priceChange24hPct ?? null;

  return {
    mint: audit.mint,
    symbol: audit.token?.symbol ?? audit.mint.slice(0, 6),
    name: audit.token?.name ?? 'Solana Coin',
    imageUrl: audit.token?.imageUrl ?? null,
    priceUsd: isPos(priceUsd) ? priceUsd : null,
    priceChange24hPct:
      typeof priceChange24hPct === 'number' && Number.isFinite(priceChange24hPct)
        ? priceChange24hPct
        : null,
    verdict: intel.verdict,
    verdictLabel: intel.verdictLabel,
    confidencePct: intel.confidencePct,
    rewardVsRiskRatio: intel.keyLevels.rewardVsRiskRatio,
    estTradingCostPct: intel.keyLevels.estTradingCostPct,
  };
}

export function sortOpportunities(items: readonly OpportunityItem[]): OpportunityItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = VERDICT_META[b.verdict].rank - VERDICT_META[a.verdict].rank;
    if (rankDiff !== 0) return rankDiff;
    return b.confidencePct - a.confidencePct;
  });
}

export function formatTradingCostSummary(levels: KeyPriceLevels): string {
  if (levels.estTradingCostPct === null) {
    return 'Checking cost';
  }
  const usd = levels.estTradingCostUsd ?? (1000 * levels.estTradingCostPct) / 100;
  return `~${formatUsd(usd)} / ${levels.estTradingCostPct.toFixed(1)}%`;
}
