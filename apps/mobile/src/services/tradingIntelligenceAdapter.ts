import * as shared from '@tapcheck/shared'
import type {
  EnsembleAction,
  EnsembleAnalogSummary,
  OhlcvCandle,
  TokenAuditResponse,
} from '@tapcheck/shared'
import type { ContractSafetyResult } from '@/src/services/contractSafetyAdapter'
import { SUNLIT_COLORS } from '@/src/theme/tokens'

export type TradingVerdict = 'STRONG_BUY' | 'BUY' | 'WAIT' | 'SELL' | 'AVOID'
export type ChartTimeframe = '24H' | '7D' | '30D'

export interface ThreePillarItem {
  id: 'trend' | 'momentum_patterns' | 'risk_safety'
  label: string
  rating: string
  tone: 'safe' | 'warn' | 'danger' | 'neutral' | 'accent'
  confidencePct: number
  weightPct: number
  detail: string
  overrideActive?: boolean
  overrideReason?: string
}

export interface ThreePillarBreakdown {
  legend: string
  trend: ThreePillarItem
  momentumPatterns: ThreePillarItem
  riskSafety: ThreePillarItem
  synthesis: string
  highRiskOverrideActive: boolean
  highRiskOverrideReason?: string
}

export interface WhyThisCallSummary {
  thesis: string
  reasonsFor: string[]
  risksToWatch: string[]
}

export interface KeyPriceLevels {
  buyZoneLowUsd: number | null
  buyZoneHighUsd: number | null
  buyZoneMidUsd: number | null
  priceTargetUsd: number | null
  priceTargetPct: number | null
  riskFloorUsd: number | null
  riskFloorPct: number | null
  rewardRiskRatio: number | null
  estTradingCostUsd: number | null
  estTradingCostPct: number | null
  highTradingCostWarning: boolean
}

export interface TechnicalDiagnostics {
  dropProb4hPct: number | null
  dropProb12hPct: number | null
  dropProb24hPct: number | null
  upsideProb24hPct: number | null
  cnnDrop24hPct: number | null
  lgbmDrop24hPct: number | null
  xgboostDrop24hPct: number | null
  analogDrop24hPct: number | null
  stackerWeights: [number, number, number]
  baseRates: {
    upsidePct: number
    dropPct: number
    flatPct: number
  }
  analogSampleCount: number | null
  analogMedian24hPct: number | null
  analogMedian4hPct: number | null
  analogP25Pct: number | null
  analogP75Pct: number | null
  exit1kSlippagePct: number | null
  exit5kSlippagePct: number | null
  exit25kSlippagePct: number | null
  tp2Usd: number | null
  receiptSha256: string | null
  evaluatedSignals: number
  correctSignals: number
  hitRatePct: number | null
  frictionBpsAssumed: number
}

export interface VerdictPresentationMeta {
  verdict: TradingVerdict
  verdictLabel: string
  verdictHeadline: string
  primaryActionSide: 'buy' | 'sell'
  pillColors: {
    bg: string
    border: string
    text: string
    dot: string
    tone: 'safe' | 'warn' | 'danger' | 'neutral' | 'accent'
  }
}

export interface TradingIntelligenceView {
  verdict: TradingVerdict
  verdictLabel: string
  verdictHeadline: string
  confidencePct: number
  primaryActionSide: 'buy' | 'sell'
  pillColors: VerdictPresentationMeta['pillColors']
  pillars: ThreePillarBreakdown
  whyThisCall: WhyThisCallSummary
  keyLevels: KeyPriceLevels
  technicalDetails: TechnicalDiagnostics
}

export interface OpportunityItem {
  mint: string
  symbol: string
  name: string
  imageUrl?: string | null
  priceUsd: number | null
  priceChange24hPct: number | null
  verdict: TradingVerdict
  verdictLabel: string
  confidencePct: number
  rewardRiskRatio: number | null
}

export interface OpportunitiesResponse {
  updatedAt: string
  cached?: boolean
  items: OpportunityItem[]
}

export interface ChartHistoricalMarker {
  timestamp: number
  priceUsd: number
  kind: 'buy' | 'sell'
  label: string
}

export interface ChartSeriesResult {
  timeframe: ChartTimeframe
  candles: OhlcvCandle[]
  volumes: number[]
  maxVolume: number
  fastTrendLine: (number | null)[]
  slowTrendLine: (number | null)[]
  supportLevels: number[]
  resistanceLevels: number[]
  buyZone: { low: number; high: number } | null
  priceTargetUsd: number | null
  riskFloorUsd: number | null
  historicalSignals: ChartHistoricalMarker[]
}

const DEFAULT_BASE_RATES = {
  upsidePct: 22.9,
  dropPct: 29.0,
  flatPct: 55.2,
} as const

const DEFAULT_STACKER_WEIGHTS: [number, number, number] = [0.15, 0.85, 0.0]

const PILLAR_LEGEND =
  'Confidence % = how strongly each check supports its rating · Weight % = how much it counts toward the final call'

const BANNED_JARGON_REGEX =
  /1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|\.skr\b|\bmint\b|slippage|\bbps\b|\bATR\b|\bRSI\b|\bMACD\b|EMA\s*9\/21|multi-TF|\bR:R\b|\bTP1\b|\bTP2\b|\bSL\b|EV_net|\bP25\b|\bP75\b|ROC-AUC|RugCheck|Jupiter|\bDEX\b|\bMWA\b|analog tail drawdown|SHA-256/gi

function sanitizePrimaryCopy(raw: string, fallback = ''): string {
  const cleaned = raw
    .replace(BANNED_JARGON_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim()
  return cleaned.length > 0 ? cleaned : fallback
}

function clampPct(value: number, min = 5, max = 99): number {
  if (!Number.isFinite(value)) return min
  return Math.round(Math.max(min, Math.min(max, value)))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function computeEmaSeries(values: readonly number[], period: number): (number | null)[] {
  if (values.length === 0) return []
  const alpha = 2 / (period + 1)
  const out: (number | null)[] = []
  let ema: number | null = null
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]
    if (!Number.isFinite(v) || v <= 0) {
      out.push(ema)
      continue
    }
    if (ema === null) {
      if (i >= Math.min(period - 1, Math.max(0, values.length - 1))) {
        const slice = values.slice(Math.max(0, i - period + 1), i + 1).filter((n) => n > 0)
        ema = slice.length > 0 ? slice.reduce((acc, n) => acc + n, 0) / slice.length : v
      } else {
        out.push(null)
        continue
      }
    } else {
      ema = v * alpha + ema * (1 - alpha)
    }
    out.push(ema)
  }
  return out
}

function isTradingVerdict(val: unknown): val is TradingVerdict {
  return (
    val === 'STRONG_BUY' ||
    val === 'BUY' ||
    val === 'WAIT' ||
    val === 'SELL' ||
    val === 'AVOID'
  )
}

export function mapEnsembleActionToVerdict(
  action: EnsembleAction | string | null | undefined,
  opts?: { safetyCritical?: boolean; highCost?: boolean },
): TradingVerdict {
  if (opts?.safetyCritical || opts?.highCost) {
    return 'AVOID'
  }
  switch (action) {
    case 'STRONG_BUY':
      return 'STRONG_BUY'
    case 'BUY':
    case 'HOLD':
      return 'BUY'
    case 'SELL':
    case 'TAKE_PROFIT':
    case 'SCALE_OUT':
      return 'SELL'
    case 'AVOID':
    case 'STOP_LOSS_RISK':
      return 'AVOID'
    case 'WAIT':
    case 'WAIT_NO_EDGE':
    default:
      return 'WAIT'
  }
}

export function getVerdictPresentationMeta(verdict: TradingVerdict): VerdictPresentationMeta {
  switch (verdict) {
    case 'STRONG_BUY':
      return {
        verdict,
        verdictLabel: 'Strong Buy',
        verdictHeadline: 'Strong upward setup with clean safety',
        primaryActionSide: 'buy',
        pillColors: {
          bg: SUNLIT_COLORS.safeBg,
          border: 'rgba(22, 163, 74, 0.36)',
          text: SUNLIT_COLORS.safeFg,
          dot: SUNLIT_COLORS.safe,
          tone: 'safe',
        },
      }
    case 'BUY':
      return {
        verdict,
        verdictLabel: 'Buy',
        verdictHeadline: 'Constructive upward edge after trading costs',
        primaryActionSide: 'buy',
        pillColors: {
          bg: SUNLIT_COLORS.accentBg,
          border: 'rgba(0, 122, 255, 0.32)',
          text: SUNLIT_COLORS.accent,
          dot: SUNLIT_COLORS.accent,
          tone: 'accent',
        },
      }
    case 'SELL':
      return {
        verdict,
        verdictLabel: 'Sell',
        verdictHeadline: 'Downside risk outweighs upside reward right now',
        primaryActionSide: 'sell',
        pillColors: {
          bg: SUNLIT_COLORS.warnBg,
          border: 'rgba(217, 119, 6, 0.34)',
          text: SUNLIT_COLORS.warnFg,
          dot: SUNLIT_COLORS.warn,
          tone: 'warn',
        },
      }
    case 'AVOID':
      return {
        verdict,
        verdictLabel: 'Avoid',
        verdictHeadline: 'High safety or exit-cost risk — steer clear',
        primaryActionSide: 'sell',
        pillColors: {
          bg: SUNLIT_COLORS.dangerBg,
          border: 'rgba(220, 38, 38, 0.34)',
          text: SUNLIT_COLORS.dangerFg,
          dot: SUNLIT_COLORS.danger,
          tone: 'danger',
        },
      }
    case 'WAIT':
    default:
      return {
        verdict: 'WAIT',
        verdictLabel: 'Wait',
        verdictHeadline: 'Mixed signals — wait for a clearer edge',
        primaryActionSide: 'sell',
        pillColors: {
          bg: SUNLIT_COLORS.recessedTrack,
          border: SUNLIT_COLORS.border,
          text: SUNLIT_COLORS.textSecondary,
          dot: SUNLIT_COLORS.textMuted,
          tone: 'neutral',
        },
      }
  }
}

function extractSpotPriceForAdapter(audit: TokenAuditResponse): number | null {
  const hourly = audit.ohlcvHourly?.candles ?? []
  const candidates = [
    audit.token?.priceUsd,
    audit.primaryPool?.priceUsd,
    audit.ensembleForecast?.currentPriceUsd,
    hourly.length > 0 ? hourly[hourly.length - 1].close : null,
  ]
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      return c
    }
  }
  return null
}

function resolveFlowBuyShare(audit: TokenAuditResponse): {
  buyShare1hPct: number | null
  buyShare5mPct: number | null
} {
  const df = audit.dexFlow
  const pool = audit.primaryPool
  const buys1h = df?.available && df.buys1h !== null ? df.buys1h : (pool?.h1Buys ?? null)
  const sells1h = df?.available && df.sells1h !== null ? df.sells1h : (pool?.h1Sells ?? null)
  const total1h = (buys1h ?? 0) + (sells1h ?? 0)
  const buyShare1hPct =
    buys1h !== null || sells1h !== null
      ? total1h > 0
        ? Math.round(((buys1h ?? 0) / total1h) * 100)
        : null
      : null

  const buys5m = df?.available ? df.buys5m : null
  const sells5m = df?.available ? df.sells5m : null
  const total5m = (buys5m ?? 0) + (sells5m ?? 0)
  const buyShare5mPct =
    buys5m !== null || sells5m !== null
      ? total5m > 0
        ? Math.round(((buys5m ?? 0) / total5m) * 100)
        : null
      : null

  return { buyShare1hPct, buyShare5mPct }
}

function computeFallbackTrendPillar(audit: TokenAuditResponse): ThreePillarItem {
  const hourly = (audit.ohlcvHourly?.candles ?? []).filter(
    (c) => Number.isFinite(c.close) && c.close > 0,
  )
  const daily = (audit.ohlcvDaily?.candles ?? []).filter(
    (c) => Number.isFinite(c.close) && c.close > 0,
  )
  const series = hourly.length >= 6 ? hourly : daily
  const closes = series.map((c) => c.close)

  if (closes.length < 3) {
    return {
      id: 'trend',
      label: 'Trend',
      rating: 'Neutral',
      tone: 'neutral',
      confidencePct: 50,
      weightPct: 35,
      detail: 'Not enough recent price candles for trend structure.',
    }
  }

  const lastClose = closes[closes.length - 1]
  const firstClose = closes[0]
  const fastEma = computeEmaSeries(closes, Math.min(9, closes.length))
  const slowEma = computeEmaSeries(closes, Math.min(21, closes.length))
  const fastVal = fastEma[fastEma.length - 1] ?? lastClose
  const slowVal = slowEma[slowEma.length - 1] ?? firstClose
  const pctChange = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0
  const dailyChange =
    audit.token?.priceChange24hPct ?? audit.primaryPool?.priceChange24hPct ?? pctChange

  const spreadPct = slowVal > 0 ? ((fastVal - slowVal) / slowVal) * 100 : 0
  const score = spreadPct * 1.4 + (dailyChange ?? 0) * 0.35

  if (score >= 1.5 && lastClose >= fastVal * 0.995) {
    const conf = clampPct(58 + Math.min(34, Math.abs(score) * 3.5))
    return {
      id: 'trend',
      label: 'Trend',
      rating: 'Bullish',
      tone: 'safe',
      confidencePct: conf,
      weightPct: 35,
      detail: 'Price sits above short- and medium-term trend averages.',
    }
  }

  if (score <= -1.5 && lastClose <= fastVal * 1.005) {
    const conf = clampPct(58 + Math.min(34, Math.abs(score) * 3.5))
    return {
      id: 'trend',
      label: 'Trend',
      rating: 'Bearish',
      tone: 'danger',
      confidencePct: conf,
      weightPct: 35,
      detail: 'Price is trading below recent moving averages with lower highs.',
    }
  }

  return {
    id: 'trend',
    label: 'Trend',
    rating: 'Neutral',
    tone: 'neutral',
    confidencePct: clampPct(52 + Math.min(20, Math.abs(score) * 4)),
    weightPct: 35,
    detail: 'Price is moving sideways inside a recent range.',
  }
}

function computeFallbackMomentumPillar(audit: TokenAuditResponse): ThreePillarItem {
  const forecast = audit.ensembleForecast
  const { buyShare1hPct, buyShare5mPct } = resolveFlowBuyShare(audit)

  const dropProb24 = forecast?.dropProb24hPct ?? null
  const upsideProb24 = forecast?.upsideProb24hPct ?? null
  const upsideLift =
    upsideProb24 !== null ? upsideProb24 - DEFAULT_BASE_RATES.upsidePct : 0
  const dropLift = dropProb24 !== null ? dropProb24 - DEFAULT_BASE_RATES.dropPct : 0
  const netLift = upsideLift - dropLift

  const flowShift =
    buyShare1hPct !== null
      ? buyShare1hPct - 50
      : buyShare5mPct !== null
        ? buyShare5mPct - 50
        : 0

  const combinedScore = netLift + flowShift * 0.65

  if (combinedScore >= 8) {
    return {
      id: 'momentum_patterns',
      label: 'Momentum & Patterns',
      rating: 'Positive',
      tone: 'safe',
      confidencePct: clampPct(56 + Math.min(36, combinedScore * 0.9)),
      weightPct: 40,
      detail:
        buyShare1hPct !== null && buyShare1hPct >= 54
          ? 'Buyer activity and past price setups favor upside continuation.'
          : 'Similar past price setups tilt toward upside follow-through.',
    }
  }

  if (combinedScore <= -8) {
    return {
      id: 'momentum_patterns',
      label: 'Momentum & Patterns',
      rating: 'Negative',
      tone: 'danger',
      confidencePct: clampPct(56 + Math.min(36, Math.abs(combinedScore) * 0.9)),
      weightPct: 40,
      detail:
        buyShare1hPct !== null && buyShare1hPct <= 46
          ? 'Seller pressure and past setups point to near-term pullback risk.'
          : 'Similar past setups warn of elevated pullback risk.',
    }
  }

  return {
    id: 'momentum_patterns',
    label: 'Momentum & Patterns',
    rating: 'Neutral',
    tone: 'neutral',
    confidencePct: clampPct(50 + Math.min(22, Math.abs(combinedScore) * 1.5)),
    weightPct: 40,
    detail: 'Buying and selling flow are balanced with mild pattern signal.',
  }
}

function computeFallbackRiskPillar(
  audit: TokenAuditResponse,
  contractSafety: ContractSafetyResult,
  estTradingCostPct: number | null,
): ThreePillarItem {
  const highCost = estTradingCostPct !== null && estTradingCostPct > 3
  const mediumCost = estTradingCostPct !== null && estTradingCostPct > 1.2
  const drop24 = audit.ensembleForecast?.dropProb24hPct ?? null
  const riskStatus = audit.riskScore?.overallStatus ?? 'WARN'
  const safetyCapApplied = Boolean(audit.ensembleForecast?.safetyCapApplied)

  const isHighRisk =
    contractSafety.isCritical ||
    highCost ||
    riskStatus === 'DANGER' ||
    (contractSafety.hasHazard && safetyCapApplied)

  if (isHighRisk) {
    const reason = contractSafety.isCritical
      ? contractSafety.warnings[0] ?? 'Critical contract or liquidity safety hazard'
      : highCost
        ? `Estimated exit cost exceeds 3% (${estTradingCostPct?.toFixed(1)}%)`
        : contractSafety.warnings[0] ?? 'Elevated downside tail and contract risk'
    return {
      id: 'risk_safety',
      label: 'Risk & Safety',
      rating: 'High Risk',
      tone: 'danger',
      confidencePct: clampPct(contractSafety.isCritical || highCost ? 90 : 78),
      weightPct: 25,
      detail: sanitizePrimaryCopy(reason, 'Elevated contract or trading-cost risk detected.'),
      overrideActive: true,
      overrideReason: sanitizePrimaryCopy(
        reason,
        'Safety gate capped this setup due to elevated risk.',
      ),
    }
  }

  const isMediumRisk =
    contractSafety.hasHazard ||
    mediumCost ||
    riskStatus === 'WARN' ||
    (drop24 !== null && drop24 >= 55)

  if (isMediumRisk) {
    return {
      id: 'risk_safety',
      label: 'Risk & Safety',
      rating: 'Medium Risk',
      tone: 'warn',
      confidencePct: clampPct(66),
      weightPct: 25,
      detail: 'Normal volatility with manageable liquidity costs.',
    }
  }

  return {
    id: 'risk_safety',
    label: 'Risk & Safety',
    rating: 'Low Risk',
    tone: 'safe',
    confidencePct: clampPct(82),
    weightPct: 25,
    detail: 'Deep liquidity, clean contract checks, and low trading friction.',
  }
}

function buildFallbackKeyLevels(
  audit: TokenAuditResponse,
  spotPrice: number | null,
  isOldData: boolean,
): KeyPriceLevels {
  const exitPctRaw =
    audit.exitReality?.available && audit.exitReality.exitSlippagePct !== null
      ? Math.abs(audit.exitReality.exitSlippagePct)
      : audit.exitReality?.available && audit.exitReality.priceImpactPct !== null
        ? Math.abs(audit.exitReality.priceImpactPct)
        : null
  const estTradingCostPct =
    exitPctRaw !== null && Number.isFinite(exitPctRaw) ? round1(exitPctRaw) : null
  const estTradingCostUsd =
    estTradingCostPct !== null ? Math.round((estTradingCostPct / 100) * 1000 * 100) / 100 : null
  const highTradingCostWarning = estTradingCostPct !== null && estTradingCostPct > 3

  if (isOldData || spotPrice === null || spotPrice <= 0) {
    return {
      buyZoneLowUsd: null,
      buyZoneHighUsd: null,
      buyZoneMidUsd: null,
      priceTargetUsd: null,
      priceTargetPct: null,
      riskFloorUsd: null,
      riskFloorPct: null,
      rewardRiskRatio: null,
      estTradingCostUsd,
      estTradingCostPct,
      highTradingCostWarning,
    }
  }

  const forecast = audit.ensembleForecast
  const priceTargetUsd =
    forecast?.takeProfitZone?.tp1Usd && forecast.takeProfitZone.tp1Usd > 0
      ? forecast.takeProfitZone.tp1Usd
      : null
  const riskFloorUsd =
    forecast?.stopLossZone?.slUsd && forecast.stopLossZone.slUsd > 0
      ? forecast.stopLossZone.slUsd
      : null

  const buyZoneLowUsd = spotPrice * 0.985
  const buyZoneHighUsd = spotPrice * 1.005
  const buyZoneMidUsd = (buyZoneLowUsd + buyZoneHighUsd) / 2

  const priceTargetPct =
    priceTargetUsd !== null ? round1(((priceTargetUsd - spotPrice) / spotPrice) * 100) : null
  const riskFloorPct =
    riskFloorUsd !== null ? round1(((spotPrice - riskFloorUsd) / spotPrice) * 100) : null

  let rewardRiskRatio: number | null = null
  if (
    priceTargetUsd !== null &&
    riskFloorUsd !== null &&
    buyZoneMidUsd > riskFloorUsd &&
    priceTargetUsd > buyZoneMidUsd
  ) {
    rewardRiskRatio = round1((priceTargetUsd - buyZoneMidUsd) / (buyZoneMidUsd - riskFloorUsd))
  }

  return {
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
    highTradingCostWarning,
  }
}

function buildTechnicalDiagnostics(audit: TokenAuditResponse): TechnicalDiagnostics {
  const f = audit.ensembleForecast
  const rawRecord = (f ?? {}) as Record<string, unknown>
  const rawTech =
    rawRecord.technicalDetails && typeof rawRecord.technicalDetails === 'object'
      ? (rawRecord.technicalDetails as Record<string, unknown>)
      : null
  const mb = f?.modelBreakdown
  const analog = f?.analogSummary as
    | (EnsembleAnalogSummary & { dropCount?: number; upsideCount?: number; upsideRatePct?: number })
    | null
    | undefined
  const hp = audit.historicalProof
  const evaluatedSignals = hp?.available ? hp.evaluatedSignals : 0
  const correctSignals = hp?.available
    ? (hp.frictionAdjustedCorrectSignals ?? hp.correctSignals)
    : 0
  const hitRatePct = hp?.available ? (hp.frictionAdjustedHitRatePct ?? hp.hitRatePct) : null

  const rawBaseRates =
    rawTech?.empiricalBaseRates && typeof rawTech.empiricalBaseRates === 'object'
      ? (rawTech.empiricalBaseRates as Record<string, unknown>)
      : null
  const rawQuantiles =
    rawTech?.analogQuantiles && typeof rawTech.analogQuantiles === 'object'
      ? (rawTech.analogQuantiles as Record<string, unknown>)
      : null
  const rawSlippage =
    rawTech?.tieredSlippage && typeof rawTech.tieredSlippage === 'object'
      ? (rawTech.tieredSlippage as Record<string, unknown>)
      : null

  return {
    dropProb4hPct:
      typeof rawTech?.dropProb4hPct === 'number'
        ? rawTech.dropProb4hPct
        : (f?.dropProb4hPct ?? null),
    dropProb12hPct:
      typeof rawTech?.dropProb12hPct === 'number'
        ? rawTech.dropProb12hPct
        : (f?.dropProb12hPct ?? null),
    dropProb24hPct:
      typeof rawTech?.dropProb24hPct === 'number'
        ? rawTech.dropProb24hPct
        : (f?.dropProb24hPct ?? null),
    upsideProb24hPct:
      typeof rawTech?.upsideProb24hPct === 'number'
        ? rawTech.upsideProb24hPct
        : (f?.upsideProb24hPct ?? null),
    cnnDrop24hPct:
      typeof rawTech?.cnnDrop24hPct === 'number'
        ? rawTech.cnnDrop24hPct
        : (mb?.cnnDrop24hPct ?? null),
    lgbmDrop24hPct:
      typeof rawTech?.lgbmDrop24hPct === 'number'
        ? rawTech.lgbmDrop24hPct
        : (mb?.lgbmDrop24hPct ?? null),
    xgboostDrop24hPct:
      typeof rawTech?.xgboostDrop24hPct === 'number' ? rawTech.xgboostDrop24hPct : null,
    analogDrop24hPct:
      typeof rawTech?.analogDrop24hPct === 'number'
        ? rawTech.analogDrop24hPct
        : (mb?.analogDrop24hPct ?? null),
    stackerWeights:
      Array.isArray(rawTech?.stackerWeights) && rawTech.stackerWeights.length === 3
        ? [
            Number(rawTech.stackerWeights[0]) ?? 0.15,
            Number(rawTech.stackerWeights[1]) ?? 0.85,
            Number(rawTech.stackerWeights[2]) ?? 0.0,
          ]
        : DEFAULT_STACKER_WEIGHTS,
    baseRates: rawBaseRates
      ? {
          upsidePct:
            typeof rawBaseRates.upside24hPct === 'number'
              ? rawBaseRates.upside24hPct
              : DEFAULT_BASE_RATES.upsidePct,
          dropPct:
            typeof rawBaseRates.drop24hPct === 'number'
              ? rawBaseRates.drop24hPct
              : DEFAULT_BASE_RATES.dropPct,
          flatPct:
            typeof rawBaseRates.flat24hPct === 'number'
              ? rawBaseRates.flat24hPct
              : DEFAULT_BASE_RATES.flatPct,
        }
      : DEFAULT_BASE_RATES,
    analogSampleCount:
      typeof rawQuantiles?.sampleCount === 'number'
        ? rawQuantiles.sampleCount
        : (analog?.sampleCount ?? null),
    analogMedian24hPct:
      typeof rawQuantiles?.medianReturn24hPct === 'number'
        ? rawQuantiles.medianReturn24hPct
        : (analog?.medianReturn24hPct ?? null),
    analogMedian4hPct:
      typeof rawQuantiles?.medianReturn4hPct === 'number'
        ? rawQuantiles.medianReturn4hPct
        : (analog?.medianReturn4hPct ?? null),
    analogP25Pct:
      typeof rawQuantiles?.p25Return24hPct === 'number'
        ? rawQuantiles.p25Return24hPct
        : (analog?.p25Return24hPct ?? null),
    analogP75Pct:
      typeof rawQuantiles?.p75Return24hPct === 'number'
        ? rawQuantiles.p75Return24hPct
        : (analog?.p75Return24hPct ?? null),
    exit1kSlippagePct:
      typeof rawSlippage?.exit1kPct === 'number'
        ? rawSlippage.exit1kPct
        : (audit.exitReality?.exit1kSlippagePct ?? audit.exitReality?.exitSlippagePct ?? null),
    exit5kSlippagePct:
      typeof rawSlippage?.exit5kPct === 'number'
        ? rawSlippage.exit5kPct
        : (audit.exitReality?.exit5kSlippagePct ?? null),
    exit25kSlippagePct:
      typeof rawSlippage?.exit25kPct === 'number'
        ? rawSlippage.exit25kPct
        : (audit.exitReality?.exit25kSlippagePct ?? null),
    tp2Usd: f?.takeProfitZone?.tp2Usd ?? null,
    receiptSha256:
      typeof rawTech?.receiptSha256 === 'string'
        ? rawTech.receiptSha256
        : (f?.receiptSha256 ?? null),
    evaluatedSignals,
    correctSignals,
    hitRatePct,
    frictionBpsAssumed: hp?.frictionBpsAssumed ?? 50,
  }
}

function buildWhyThisCallFallback(
  audit: TokenAuditResponse,
  verdict: TradingVerdict,
  trend: ThreePillarItem,
  momentum: ThreePillarItem,
  risk: ThreePillarItem,
  keyLevels: KeyPriceLevels,
  contractSafety: ContractSafetyResult,
): WhyThisCallSummary {
  const analog = audit.ensembleForecast?.analogSummary
  const { buyShare1hPct } = resolveFlowBuyShare(audit)

  const thesisByVerdict: Record<TradingVerdict, string> = {
    STRONG_BUY: 'Trend, buyer flow, and reward-to-risk all point strongly higher.',
    BUY: 'Upward trend and buyer demand outweigh near-term pullback risk.',
    WAIT: 'Signals are mixed and expected upside does not clear trading friction.',
    SELL: 'Downside pressure and pullback odds outweigh remaining upside.',
    AVOID: 'High contract risk or steep exit costs make trading unsafe.',
  }

  const reasonsFor: string[] = []
  if (trend.rating === 'Bullish') {
    reasonsFor.push('Short- and medium-term price trend is pointing higher.')
  }
  if (buyShare1hPct !== null && buyShare1hPct >= 54) {
    reasonsFor.push('More buyers than sellers in the last hour of trading.')
  } else if (momentum.rating === 'Positive') {
    reasonsFor.push('Recent momentum and similar past setups favor upside.')
  }
  if (keyLevels.rewardRiskRatio !== null && keyLevels.rewardRiskRatio >= 1.5) {
    reasonsFor.push(`Target offers ${keyLevels.rewardRiskRatio.toFixed(1)}x reward versus risk floor.`)
  }
  if (reasonsFor.length === 0) {
    if (risk.rating === 'Low Risk') {
      reasonsFor.push('Deep pool liquidity keeps $1,000 trade costs low.')
    } else if (analog && analog.sampleCount > 0) {
      reasonsFor.push(
        `Checked against ${analog.sampleCount} similar past Solana price setups.`,
      )
    } else {
      reasonsFor.push('Recent price history is active and liquid enough to monitor.')
    }
  }

  const risksToWatch: string[] = []
  if (trend.rating === 'Bearish') {
    risksToWatch.push('Price sits below recent trend averages.')
  }
  if (buyShare1hPct !== null && buyShare1hPct <= 46) {
    risksToWatch.push('Sellers have outnumbered buyers over the last hour.')
  }
  if (keyLevels.highTradingCostWarning && keyLevels.estTradingCostPct !== null) {
    risksToWatch.push(
      `Estimated $1,000 trade cost is steep (${keyLevels.estTradingCostPct.toFixed(1)}%).`,
    )
  } else if (
    audit.ensembleForecast?.dropProb24hPct !== null &&
    audit.ensembleForecast?.dropProb24hPct !== undefined &&
    audit.ensembleForecast.dropProb24hPct >= 52
  ) {
    risksToWatch.push('Elevated chance of a 5%+ dip over the next 24 hours.')
  }
  if (risksToWatch.length === 0) {
    if (contractSafety.warnings.length > 0) {
      risksToWatch.push('Review the active safety notice above before trading.')
    } else if (analog && analog.p25Return24hPct < -5) {
      risksToWatch.push(
        `Downside swings in similar setups reached ${Math.round(analog.p25Return24hPct)}% in 24h.`,
      )
    } else {
      risksToWatch.push('Crypto prices can reverse quickly if overall market demand fades.')
    }
  }

  return {
    thesis: thesisByVerdict[verdict],
    reasonsFor: reasonsFor.slice(0, 2).map((b) => sanitizePrimaryCopy(b, b)),
    risksToWatch: risksToWatch.slice(0, 2).map((b) => sanitizePrimaryCopy(b, b)),
  }
}

export function resolveTradingIntelligence(
  audit: TokenAuditResponse,
  contractSafety: ContractSafetyResult,
  options: { isOldData?: boolean } = {},
): TradingIntelligenceView {
  const isOldData = Boolean(options.isOldData)
  const spotPrice = extractSpotPriceForAdapter(audit)
  const forecast = audit.ensembleForecast
  const rawForecast = (forecast ?? {}) as Record<string, unknown>

  const keyLevels = buildFallbackKeyLevels(audit, spotPrice, isOldData)
  const technicalDetails = buildTechnicalDiagnostics(audit)

  // Check if Workstream 1 already populated structured fields on ensembleForecast
  const rawVerdict = rawForecast.verdict
  const rawPillars = rawForecast.pillars as Record<string, unknown> | undefined
  const rawWhy = rawForecast.whyThisCall as Record<string, unknown> | undefined
  const rawKeyLevels = rawForecast.keyLevels as Record<string, unknown> | undefined

  const mergedKeyLevels: KeyPriceLevels =
    rawKeyLevels && !isOldData
      ? {
          buyZoneLowUsd:
            typeof rawKeyLevels.buyZoneLowUsd === 'number'
              ? rawKeyLevels.buyZoneLowUsd
              : keyLevels.buyZoneLowUsd,
          buyZoneHighUsd:
            typeof rawKeyLevels.buyZoneHighUsd === 'number'
              ? rawKeyLevels.buyZoneHighUsd
              : keyLevels.buyZoneHighUsd,
          buyZoneMidUsd:
            typeof rawKeyLevels.buyZoneMidUsd === 'number'
              ? rawKeyLevels.buyZoneMidUsd
              : keyLevels.buyZoneMidUsd,
          priceTargetUsd:
            typeof rawKeyLevels.priceTargetUsd === 'number'
              ? rawKeyLevels.priceTargetUsd
              : keyLevels.priceTargetUsd,
          priceTargetPct:
            typeof rawKeyLevels.priceTargetPct === 'number'
              ? rawKeyLevels.priceTargetPct
              : keyLevels.priceTargetPct,
          riskFloorUsd:
            typeof rawKeyLevels.riskFloorUsd === 'number'
              ? rawKeyLevels.riskFloorUsd
              : keyLevels.riskFloorUsd,
          riskFloorPct:
            typeof rawKeyLevels.riskFloorPct === 'number'
              ? rawKeyLevels.riskFloorPct
              : keyLevels.riskFloorPct,
          rewardRiskRatio:
            typeof rawKeyLevels.rewardRiskRatio === 'number'
              ? rawKeyLevels.rewardRiskRatio
              : keyLevels.rewardRiskRatio,
          estTradingCostUsd:
            typeof rawKeyLevels.estTradingCostUsd === 'number'
              ? rawKeyLevels.estTradingCostUsd
              : keyLevels.estTradingCostUsd,
          estTradingCostPct:
            typeof rawKeyLevels.estTradingCostPct === 'number'
              ? rawKeyLevels.estTradingCostPct
              : keyLevels.estTradingCostPct,
          highTradingCostWarning:
            typeof rawKeyLevels.highCostWarning === 'boolean'
              ? rawKeyLevels.highCostWarning
              : typeof rawKeyLevels.highTradingCostWarning === 'boolean'
                ? rawKeyLevels.highTradingCostWarning
                : keyLevels.highTradingCostWarning,
        }
      : keyLevels

  const trend = computeFallbackTrendPillar(audit)
  const momentumPatterns = computeFallbackMomentumPillar(audit)
  const riskSafety = computeFallbackRiskPillar(
    audit,
    contractSafety,
    mergedKeyLevels.estTradingCostPct,
  )

  let verdict: TradingVerdict
  if (isTradingVerdict(rawVerdict)) {
    verdict = rawVerdict
  } else if (
    contractSafety.isCritical ||
    !audit.pooled ||
    mergedKeyLevels.highTradingCostWarning ||
    (forecast?.action === 'STOP_LOSS_RISK' && riskSafety.rating === 'High Risk')
  ) {
    verdict = 'AVOID'
  } else if (forecast?.action === 'STOP_LOSS_RISK' || forecast?.action === 'TAKE_PROFIT' || forecast?.action === 'SCALE_OUT' || forecast?.safetyCapApplied) {
    verdict = 'SELL'
  } else if (forecast?.action === 'HOLD') {
    const rr = mergedKeyLevels.rewardRiskRatio ?? 1.4
    if (
      riskSafety.rating !== 'High Risk' &&
      trend.rating === 'Bullish' &&
      momentumPatterns.rating === 'Positive' &&
      rr >= 1.6
    ) {
      verdict = 'STRONG_BUY'
    } else if (riskSafety.rating !== 'High Risk' && rr >= 1.2) {
      verdict = 'BUY'
    } else {
      verdict = 'WAIT'
    }
  } else {
    verdict = 'WAIT'
  }

  const meta = getVerdictPresentationMeta(verdict)

  const normalizePillar = (
    raw: unknown,
    fallback: ThreePillarItem,
  ): ThreePillarItem => {
    if (!raw || typeof raw !== 'object') return fallback
    const rec = raw as Record<string, unknown>
    const resolvedLabel =
      typeof rec.title === 'string'
        ? sanitizePrimaryCopy(rec.title, fallback.label)
        : typeof rec.label === 'string'
          ? sanitizePrimaryCopy(rec.label, fallback.label)
          : fallback.label
    const resolvedRating =
      typeof rec.ratingLabel === 'string'
        ? sanitizePrimaryCopy(rec.ratingLabel, fallback.rating)
        : typeof rec.rating === 'string'
          ? sanitizePrimaryCopy(rec.rating, fallback.rating)
          : fallback.rating
    const resolvedTone: ThreePillarItem['tone'] =
      rec.tone === 'safe' ||
      rec.tone === 'warn' ||
      rec.tone === 'danger' ||
      rec.tone === 'neutral' ||
      rec.tone === 'accent'
        ? rec.tone
        : rec.sentiment === 'positive'
          ? 'safe'
          : rec.sentiment === 'negative'
            ? 'danger'
            : rec.sentiment === 'neutral'
              ? resolvedRating === 'Medium Risk'
                ? 'warn'
                : 'neutral'
              : fallback.tone
    const resolvedDetail =
      typeof rec.summary === 'string'
        ? sanitizePrimaryCopy(rec.summary, fallback.detail)
        : typeof rec.detail === 'string'
          ? sanitizePrimaryCopy(rec.detail, fallback.detail)
          : fallback.detail
    return {
      id: fallback.id,
      label: resolvedLabel,
      rating: resolvedRating,
      tone: resolvedTone,
      confidencePct:
        typeof rec.confidencePct === 'number' && Number.isFinite(rec.confidencePct)
          ? clampPct(rec.confidencePct)
          : fallback.confidencePct,
      weightPct:
        typeof rec.weightPct === 'number' && Number.isFinite(rec.weightPct)
          ? Math.round(rec.weightPct)
          : fallback.weightPct,
      detail: resolvedDetail,
      overrideActive:
        typeof rec.overrideActive === 'boolean' ? rec.overrideActive : fallback.overrideActive,
      overrideReason:
        typeof rec.overrideReason === 'string'
          ? sanitizePrimaryCopy(rec.overrideReason, fallback.overrideReason ?? '')
          : fallback.overrideReason,
    }
  }

  const resolvedTrend = normalizePillar(rawPillars?.trend, trend)
  const resolvedMomentum = normalizePillar(rawPillars?.momentumPatterns, momentumPatterns)
  const resolvedRisk = normalizePillar(rawPillars?.riskSafety, riskSafety)

  const highRiskOverrideActive =
    Boolean(rawPillars?.safetyOverrideApplied) ||
    Boolean(resolvedRisk.overrideActive) ||
    (resolvedRisk.rating === 'High Risk' && (verdict === 'AVOID' || verdict === 'SELL'))
  const highRiskOverrideReason = highRiskOverrideActive
    ? (typeof rawPillars?.safetyOverrideReason === 'string' &&
      rawPillars.safetyOverrideReason.trim().length > 0
        ? sanitizePrimaryCopy(
            rawPillars.safetyOverrideReason,
            resolvedRisk.overrideReason ?? 'High Risk capped the final call for safety.',
          )
        : resolvedRisk.overrideReason ?? 'High Risk capped the final call for safety.')
    : undefined

  const weightedConfidence = clampPct(
    resolvedTrend.confidencePct * 0.35 +
      resolvedMomentum.confidencePct * 0.4 +
      resolvedRisk.confidencePct * 0.25,
    35,
    96,
  )
  const confidencePct =
    typeof rawForecast.confidencePct === 'number' && Number.isFinite(rawForecast.confidencePct)
      ? clampPct(rawForecast.confidencePct)
      : weightedConfidence

  const defaultSynthesis = highRiskOverrideActive
    ? `${resolvedRisk.rating} overrides ${resolvedTrend.rating.toLowerCase()} trend -> ${meta.verdictLabel} (${confidencePct}% confidence).`
    : `${resolvedTrend.rating} trend + ${resolvedMomentum.rating.toLowerCase()} momentum + ${resolvedRisk.rating.toLowerCase()} -> ${meta.verdictLabel} (${confidencePct}% confidence).`

  const rawSynthesis =
    typeof rawPillars?.synthesisSummary === 'string' && rawPillars.synthesisSummary.trim().length > 0
      ? rawPillars.synthesisSummary
      : typeof rawPillars?.synthesis === 'string' && rawPillars.synthesis.trim().length > 0
        ? rawPillars.synthesis
        : null

  const synthesis = rawSynthesis ? sanitizePrimaryCopy(rawSynthesis, defaultSynthesis) : defaultSynthesis

  const fallbackWhy = buildWhyThisCallFallback(
    audit,
    verdict,
    resolvedTrend,
    resolvedMomentum,
    resolvedRisk,
    mergedKeyLevels,
    contractSafety,
  )

  const rawWhyThesis =
    typeof rawWhy?.thesisSentence === 'string'
      ? rawWhy.thesisSentence
      : typeof rawWhy?.thesis === 'string'
        ? rawWhy.thesis
        : null

  const whyThisCall: WhyThisCallSummary =
    rawWhy && rawWhyThesis
      ? {
          thesis: sanitizePrimaryCopy(rawWhyThesis, fallbackWhy.thesis),
          reasonsFor: Array.isArray(rawWhy.reasonsFor)
            ? rawWhy.reasonsFor
                .filter((x): x is string => typeof x === 'string')
                .map((x) => sanitizePrimaryCopy(x))
                .filter(Boolean)
                .slice(0, 2)
            : fallbackWhy.reasonsFor,
          risksToWatch: Array.isArray(rawWhy.risksToWatch)
            ? rawWhy.risksToWatch
                .filter((x): x is string => typeof x === 'string')
                .map((x) => sanitizePrimaryCopy(x))
                .filter(Boolean)
                .slice(0, 2)
            : fallbackWhy.risksToWatch,
        }
      : fallbackWhy

  return {
    verdict,
    verdictLabel: meta.verdictLabel,
    verdictHeadline: meta.verdictHeadline,
    confidencePct,
    primaryActionSide: meta.primaryActionSide,
    pillColors: meta.pillColors,
    pillars: {
      legend: PILLAR_LEGEND,
      trend: resolvedTrend,
      momentumPatterns: resolvedMomentum,
      riskSafety: resolvedRisk,
      synthesis,
      highRiskOverrideActive,
      highRiskOverrideReason,
    },
    whyThisCall,
    keyLevels: mergedKeyLevels,
    technicalDetails,
  }
}

function filterValidCandles(candles: readonly OhlcvCandle[] | undefined): OhlcvCandle[] {
  if (!Array.isArray(candles)) return []
  return candles
    .filter(
      (c) =>
        c &&
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.close > 0 &&
        c.high > 0 &&
        c.low > 0,
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
}

function aggregateHourlyToDaily(hourly: readonly OhlcvCandle[]): OhlcvCandle[] {
  if (hourly.length === 0) return []
  const buckets = new Map<number, OhlcvCandle[]>()
  for (const c of hourly) {
    const tsSec = c.timestamp > 1e12 ? Math.floor(c.timestamp / 1000) : Math.floor(c.timestamp)
    const dayKey = Math.floor(tsSec / 86400) * 86400
    const arr = buckets.get(dayKey)
    if (arr) {
      arr.push(c)
    } else {
      buckets.set(dayKey, [c])
    }
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([dayTs, items]) => ({
      timestamp: dayTs,
      open: items[0].open,
      high: Math.max(...items.map((x) => x.high)),
      low: Math.min(...items.map((x) => x.low)),
      close: items[items.length - 1].close,
      volume: items.reduce((acc, x) => acc + (Number.isFinite(x.volume) ? x.volume : 0), 0),
    }))
}

function deduplicateLevels(levels: number[], tolerancePct = 0.015, maxCount = 2): number[] {
  const out: number[] = []
  for (const lvl of levels) {
    if (!Number.isFinite(lvl) || lvl <= 0) continue
    const nearExisting = out.some((existing) => Math.abs(existing - lvl) / lvl <= tolerancePct)
    if (!nearExisting) {
      out.push(lvl)
      if (out.length >= maxCount) break
    }
  }
  return out
}

function findSwingLevels(candles: readonly OhlcvCandle[]): {
  supportLevels: number[]
  resistanceLevels: number[]
} {
  if (candles.length < 5) {
    const lows = candles.map((c) => c.low)
    const highs = candles.map((c) => c.high)
    return {
      supportLevels: lows.length > 0 ? [Math.min(...lows)] : [],
      resistanceLevels: highs.length > 0 ? [Math.max(...highs)] : [],
    }
  }
  const supports: number[] = []
  const resistances: number[] = []
  for (let i = 1; i < candles.length - 1; i += 1) {
    const prev = candles[i - 1]
    const curr = candles[i]
    const next = candles[i + 1]
    if (curr.low <= prev.low && curr.low <= next.low) {
      supports.push(curr.low)
    }
    if (curr.high >= prev.high && curr.high >= next.high) {
      resistances.push(curr.high)
    }
  }
  const latestClose = candles[candles.length - 1].close
  const supportCandidates = supports
    .filter((s) => s <= latestClose * 1.02)
    .sort((a, b) => Math.abs(latestClose - a) - Math.abs(latestClose - b))
  const resistanceCandidates = resistances
    .filter((r) => r >= latestClose * 0.98)
    .sort((a, b) => Math.abs(a - latestClose) - Math.abs(b - latestClose))

  return {
    supportLevels: deduplicateLevels(supportCandidates),
    resistanceLevels: deduplicateLevels(resistanceCandidates),
  }
}

export function computeMobileChartSeries(input: {
  timeframe: ChartTimeframe
  candlesHourly: readonly OhlcvCandle[]
  candlesDaily?: readonly OhlcvCandle[]
  keyLevels?: KeyPriceLevels | null
  historicalSignals?: readonly ChartHistoricalMarker[]
  tp1Usd?: number | null
  slUsd?: number | null
}): ChartSeriesResult {
  const sharedChartFn = (shared as Record<string, unknown>).computeChartSeries
  if (typeof sharedChartFn === 'function') {
    try {
      const sharedSignalsInput = (input.historicalSignals ?? []).map((s) => ({
        timestamp: s.timestamp,
        action: s.kind === 'buy' ? 'HOLD' : 'TAKE_PROFIT',
        entryPriceUsd: s.priceUsd,
        outcome24hPct: 0,
        hit: true,
      }))
      const sharedKeyLevels =
        input.keyLevels &&
        input.keyLevels.buyZoneLowUsd &&
        input.keyLevels.buyZoneHighUsd &&
        input.keyLevels.buyZoneMidUsd &&
        input.keyLevels.priceTargetUsd &&
        input.keyLevels.riskFloorUsd
          ? {
              buyZoneLowUsd: input.keyLevels.buyZoneLowUsd,
              buyZoneHighUsd: input.keyLevels.buyZoneHighUsd,
              buyZoneMidUsd: input.keyLevels.buyZoneMidUsd,
              priceTargetUsd: input.keyLevels.priceTargetUsd,
              priceTargetPct: input.keyLevels.priceTargetPct ?? 0,
              riskFloorUsd: input.keyLevels.riskFloorUsd,
              riskFloorPct: input.keyLevels.riskFloorPct ?? 0,
              rewardRiskRatio: input.keyLevels.rewardRiskRatio,
              estTradingCostUsd: input.keyLevels.estTradingCostUsd,
              estTradingCostPct: input.keyLevels.estTradingCostPct,
              highCostWarning: input.keyLevels.highTradingCostWarning,
            }
          : null
      const raw = (sharedChartFn as (arg: Record<string, unknown>) => unknown)({
        timeframe: input.timeframe,
        ohlcvHourly: input.candlesHourly,
        ohlcvDaily: input.candlesDaily ?? [],
        keyLevels: sharedKeyLevels,
        historicalSignals: sharedSignalsInput,
      })
      if (raw && typeof raw === 'object') {
        const rec = raw as Record<string, unknown>
        if (Array.isArray(rec.candles) && rec.candles.length > 0) {
          const candles = filterValidCandles(rec.candles as OhlcvCandle[])
          const volumes = candles.map((c) => (Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0))
          const trendObj =
            rec.trendLines && typeof rec.trendLines === 'object'
              ? (rec.trendLines as {
                  fast?: { value?: number }[]
                  slow?: { value?: number }[]
                })
              : null
          const srArr = Array.isArray(rec.supportResistance)
            ? (rec.supportResistance as { priceUsd?: number; kind?: string }[])
            : []
          const pastArr = Array.isArray(rec.pastSignals)
            ? (rec.pastSignals as {
                timestamp?: number
                priceUsd?: number
                side?: 'buy' | 'sell'
              }[])
            : []

          const fastTrendLine =
            Array.isArray(trendObj?.fast) && trendObj.fast.length > 0
              ? trendObj.fast.map((pt) =>
                  typeof pt?.value === 'number' && Number.isFinite(pt.value) ? pt.value : null,
                )
              : computeEmaSeries(candles.map((c) => c.close), 9)
          const slowTrendLine =
            Array.isArray(trendObj?.slow) && trendObj.slow.length > 0
              ? trendObj.slow.map((pt) =>
                  typeof pt?.value === 'number' && Number.isFinite(pt.value) ? pt.value : null,
                )
              : computeEmaSeries(candles.map((c) => c.close), 21)

          const supportLevels = srArr
            .filter((lvl) => lvl.kind === 'support' && typeof lvl.priceUsd === 'number')
            .map((lvl) => lvl.priceUsd as number)
          const resistanceLevels = srArr
            .filter((lvl) => lvl.kind === 'resistance' && typeof lvl.priceUsd === 'number')
            .map((lvl) => lvl.priceUsd as number)

          const mappedSignals: ChartHistoricalMarker[] =
            pastArr.length > 0
              ? pastArr
                  .filter(
                    (s) =>
                      typeof s.timestamp === 'number' &&
                      typeof s.priceUsd === 'number' &&
                      s.priceUsd > 0,
                  )
                  .map((s) => ({
                    timestamp: s.timestamp as number,
                    priceUsd: s.priceUsd as number,
                    kind: s.side === 'buy' ? 'buy' : 'sell',
                    label: s.side === 'buy' ? 'Buy' : 'Sell',
                  }))
              : [...(input.historicalSignals ?? [])]

          const zoneBands =
            rec.zoneBands && typeof rec.zoneBands === 'object'
              ? (rec.zoneBands as {
                  buyZoneLowUsd?: number
                  buyZoneHighUsd?: number
                  priceTargetUsd?: number
                  riskFloorUsd?: number
                })
              : null

          return {
            timeframe: input.timeframe,
            candles,
            volumes,
            maxVolume: Math.max(1, ...volumes),
            fastTrendLine,
            slowTrendLine,
            supportLevels,
            resistanceLevels,
            buyZone:
              input.keyLevels?.buyZoneLowUsd && input.keyLevels?.buyZoneHighUsd
                ? { low: input.keyLevels.buyZoneLowUsd, high: input.keyLevels.buyZoneHighUsd }
                : zoneBands?.buyZoneLowUsd && zoneBands?.buyZoneHighUsd
                  ? { low: zoneBands.buyZoneLowUsd, high: zoneBands.buyZoneHighUsd }
                  : null,
            priceTargetUsd:
              input.keyLevels?.priceTargetUsd ?? zoneBands?.priceTargetUsd ?? input.tp1Usd ?? null,
            riskFloorUsd:
              input.keyLevels?.riskFloorUsd ?? zoneBands?.riskFloorUsd ?? input.slUsd ?? null,
            historicalSignals: mappedSignals,
          }
        }
      }
    } catch {
      // Fall back to pure-TS implementation below
    }
  }

  const validHourly = filterValidCandles(input.candlesHourly)
  const validDaily = filterValidCandles(input.candlesDaily)

  let selectedCandles: OhlcvCandle[]
  if (input.timeframe === '24H') {
    selectedCandles = validHourly.slice(-24)
    if (selectedCandles.length === 0) {
      selectedCandles = validDaily.slice(-7)
    }
  } else if (input.timeframe === '7D') {
    selectedCandles = validHourly.slice(-168)
    if (selectedCandles.length === 0) {
      selectedCandles = validDaily.slice(-7)
    }
  } else {
    if (validDaily.length >= 3) {
      selectedCandles = validDaily.slice(-30)
    } else {
      const aggregated = aggregateHourlyToDaily(validHourly)
      selectedCandles = aggregated.length >= 3 ? aggregated.slice(-30) : validHourly
    }
  }

  const closes = selectedCandles.map((c) => c.close)
  const volumes = selectedCandles.map((c) =>
    Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0,
  )
  const maxVolume = Math.max(1, ...volumes)
  const fastTrendLine = computeEmaSeries(closes, 9)
  const slowTrendLine = computeEmaSeries(closes, 21)
  const { supportLevels, resistanceLevels } = findSwingLevels(selectedCandles)

  const buyZone =
    input.keyLevels?.buyZoneLowUsd && input.keyLevels?.buyZoneHighUsd
      ? { low: input.keyLevels.buyZoneLowUsd, high: input.keyLevels.buyZoneHighUsd }
      : null
  const priceTargetUsd = input.keyLevels?.priceTargetUsd ?? input.tp1Usd ?? null
  const riskFloorUsd = input.keyLevels?.riskFloorUsd ?? input.slUsd ?? null

  const firstTs = selectedCandles[0]?.timestamp ?? 0
  const lastTs = selectedCandles[selectedCandles.length - 1]?.timestamp ?? 0
  const filteredSignals = (input.historicalSignals ?? []).filter(
    (s) => s.timestamp >= firstTs && s.timestamp <= lastTs && s.priceUsd > 0,
  )

  return {
    timeframe: input.timeframe,
    candles: selectedCandles,
    volumes,
    maxVolume,
    fastTrendLine,
    slowTrendLine,
    supportLevels,
    resistanceLevels,
    buyZone,
    priceTargetUsd,
    riskFloorUsd,
    historicalSignals: filteredSignals,
  }
}

export function buildHistoricalChartMarkers(
  audit: TokenAuditResponse | null | undefined,
): ChartHistoricalMarker[] {
  const recent = audit?.historicalProof?.recentSignals ?? []
  const markers: ChartHistoricalMarker[] = []
  for (const sig of recent) {
    if (!Number.isFinite(sig.timestamp) || !Number.isFinite(sig.entryPriceUsd) || sig.entryPriceUsd <= 0) {
      continue
    }
    let kind: 'buy' | 'sell' | null = null
    if (sig.verdict === 'STRONG_BUY' || sig.verdict === 'BUY') {
      kind = 'buy'
    } else if (sig.verdict === 'SELL' || sig.verdict === 'AVOID') {
      kind = 'sell'
    } else if (sig.verdict === 'WAIT') {
      continue
    } else if (sig.action === 'HOLD' || (sig.action as string) === 'BUY' || (sig.action as string) === 'STRONG_BUY') {
      kind = 'buy'
    } else if (sig.action === 'TAKE_PROFIT' || sig.action === 'SCALE_OUT' || sig.action === 'STOP_LOSS_RISK') {
      kind = 'sell'
    } else {
      continue
    }
    markers.push({
      timestamp: sig.timestamp,
      priceUsd: sig.entryPriceUsd,
      kind,
      label: kind === 'buy' ? 'Buy' : 'Sell',
    })
  }
  return markers
}
