import type { EnsembleExitForecast, ExitReality } from '@tapcheck/shared'

export type ExitTrancheId = 'now' | 'tp1' | 'tp2'

export interface ExitPlanInput {
  currentPriceUsd: number
  entryPriceUsd: number
  positionUsd: number
  forecast: EnsembleExitForecast | null | undefined
  exitReality: ExitReality | null | undefined
}

export interface HouseMoneySummary {
  inProfit: boolean
  unrealizedPnlPct: number
  initialsRecoverySellPct: number | null
  remainingRunnerPct: number | null
  remainingRunnerUsd: number | null
  headline: string | null
}

export interface ExitLadderTranche {
  id: ExitTrancheId
  label: string
  sellPct: number
  priceUsd: number
  grossUsd: number
  slippagePct: number
  slippageCostUsd: number
  netUsd: number
}

export interface ClipSplitAdvice {
  recommended: boolean
  hasSlippageCliff: boolean
  singleShotSlippagePct: number
  clipsCount: number
  perClipUsd: number
  splitSlippagePct: number
  estimatedSavingsUsd: number
  message: string | null
}

export interface RoundTripAlert {
  active: boolean
  severity: 'warn' | 'danger' | null
  message: string | null
}

export interface ExitLadderPlan {
  currentPriceUsd: number
  entryPriceUsd: number
  positionUsd: number
  houseMoney: HouseMoneySummary
  tranches: ExitLadderTranche[]
  stopPriceUsd: number
  stopSlippagePct: number
  stopNetUsd: number
  totalGrossUsd: number
  totalNetUsd: number
  totalSlippageCostUsd: number
  clipSplit: ClipSplitAdvice
  roundTripAlert: RoundTripAlert
}

function round2(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.round(value * 100) / 100
}

function round1(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.round(value * 10) / 10
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min
  }
  return Math.max(min, Math.min(max, value))
}

function readAbsSlippage(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  return Math.abs(value)
}

/**
 * Interpolates expected Jupiter exit slippage (%) for a given USD trade size
 * from the measured $1k / $5k / $25k ExitReality anchors.
 */
export function estimateSlippagePct(
  sizeUsd: number,
  exitReality: ExitReality | null | undefined,
): number {
  if (!exitReality?.available || !Number.isFinite(sizeUsd) || sizeUsd <= 0) {
    return 0
  }

  const s1 = readAbsSlippage(exitReality.exit1kSlippagePct ?? exitReality.exitSlippagePct)
  const s5 = readAbsSlippage(exitReality.exit5kSlippagePct)
  const s25 = readAbsSlippage(exitReality.exit25kSlippagePct)

  const anchors: { size: number; slip: number }[] = [{ size: 0, slip: 0 }]
  let prevSlip = 0

  if (s1 !== null) {
    prevSlip = Math.min(85, Math.max(prevSlip, s1))
    anchors.push({ size: 1000, slip: prevSlip })
  }
  if (s5 !== null) {
    prevSlip = Math.min(85, Math.max(prevSlip, s5))
    anchors.push({ size: 5000, slip: prevSlip })
  }
  if (s25 !== null) {
    prevSlip = Math.min(85, Math.max(prevSlip, s25))
    anchors.push({ size: 25000, slip: prevSlip })
  }

  if (anchors.length === 1) {
    return 0
  }

  for (let i = 1; i < anchors.length; i += 1) {
    const low = anchors[i - 1]
    const high = anchors[i]
    if (sizeUsd <= high.size) {
      const span = Math.max(1, high.size - low.size)
      const t = (sizeUsd - low.size) / span
      const interpolated = low.slip + t * (high.slip - low.slip)
      return round2(clamp(interpolated, 0, 85))
    }
  }

  const last = anchors[anchors.length - 1]
  const prev = anchors[anchors.length - 2]
  const slope = (last.slip - prev.slip) / Math.max(1, last.size - prev.size)
  const extrapolated = last.slip + slope * (sizeUsd - last.size) * 0.65
  return round2(clamp(extrapolated, 0, 85))
}

function allocatePercentages(
  inProfit: boolean,
  initialsRecoverySellPct: number | null,
  unrealizedPnlPct: number,
  forecast: EnsembleExitForecast | null | undefined,
): [number, number, number] {
  if (forecast?.safetyCapApplied) {
    return [80, 15, 5]
  }

  const rawDrop24 = forecast?.dropProb24hPct
  const drop24 =
    typeof rawDrop24 === 'number' && Number.isFinite(rawDrop24) ? rawDrop24 : 50
  const safePnl = Number.isFinite(unrealizedPnlPct) ? unrealizedPnlPct : 0
  const action = forecast?.action ?? 'WAIT_NO_EDGE'

  if (inProfit && initialsRecoverySellPct !== null) {
    let nowPct: number
    if (drop24 >= 55 || action === 'TAKE_PROFIT' || action === 'STOP_LOSS_RISK') {
      nowPct = initialsRecoverySellPct
    } else if (drop24 >= 40 || action === 'SCALE_OUT') {
      nowPct = Math.max(25, Math.min(initialsRecoverySellPct, 50))
    } else {
      nowPct = Math.min(25, initialsRecoverySellPct)
    }
    nowPct = clamp(Math.round(nowPct), 5, 95)
    const remaining = 100 - nowPct
    const tp1Ratio = drop24 >= 40 || action === 'TAKE_PROFIT' || action === 'SCALE_OUT' ? 0.6 : 0.55
    const tp1Pct = Math.round(remaining * tp1Ratio)
    const tp2Pct = Math.max(0, remaining - tp1Pct)
    return [nowPct, tp1Pct, tp2Pct]
  }

  if (action === 'STOP_LOSS_RISK' || drop24 >= 65) {
    return [50, 30, 20]
  }
  if (action === 'TAKE_PROFIT' || action === 'SCALE_OUT' || drop24 >= 50) {
    return [30, 40, 30]
  }
  if (safePnl <= -5) {
    return [0, 60, 40]
  }
  return [10, 50, 40]
}

function formatWholeUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '$0'
  }
  return `$${Math.round(value).toLocaleString('en-US')}`
}

/**
 * Computes a deterministic House-Money & 3-Tranche Exit Ladder plan
 * with Jupiter slippage-adjusted net USD, clip-split guidance, and round-trip alerts.
 */
export function computeExitLadderPlan(input: ExitPlanInput): ExitLadderPlan {
  const safeCurrent =
    Number.isFinite(input.currentPriceUsd) && input.currentPriceUsd > 0 ? input.currentPriceUsd : 0
  const safeEntry =
    Number.isFinite(input.entryPriceUsd) && input.entryPriceUsd > 0
      ? input.entryPriceUsd
      : safeCurrent
  const safePositionUsd =
    Number.isFinite(input.positionUsd) && input.positionUsd > 0 ? round2(input.positionUsd) : 0

  const rawPnl =
    safeCurrent > 0 && safeEntry > 0 ? ((safeCurrent - safeEntry) / safeEntry) * 100 : 0
  const unrealizedPnlPct = Number.isFinite(rawPnl) ? round1(rawPnl) : 0
  const inProfit = safeCurrent > 0 && safeEntry > 0 && safeCurrent > safeEntry * 1.15

  let initialsRecoverySellPct: number | null = null
  let remainingRunnerPct: number | null = null
  let remainingRunnerUsd: number | null = null
  let houseMoneyHeadline: string | null = null

  if (inProfit) {
    initialsRecoverySellPct = clamp(Math.round((safeEntry / safeCurrent) * 100), 5, 95)
    remainingRunnerPct = 100 - initialsRecoverySellPct
    remainingRunnerUsd = round2(safePositionUsd * (remainingRunnerPct / 100))
    houseMoneyHeadline = `Up +${Math.round(unrealizedPnlPct)}% · Sell ${initialsRecoverySellPct}% to pull initials, ride ${remainingRunnerPct}% risk-free`
  }

  const forecast = input.forecast
  const rawTp1 = forecast?.takeProfitZone?.tp1Usd
  const rawTp2 = forecast?.takeProfitZone?.tp2Usd
  const rawSl = forecast?.stopLossZone?.slUsd

  const tp1Price =
    safeCurrent > 0
      ? typeof rawTp1 === 'number' && Number.isFinite(rawTp1) && rawTp1 > safeCurrent
        ? rawTp1
        : safeCurrent * 1.08
      : 0
  const tp2Price =
    safeCurrent > 0
      ? typeof rawTp2 === 'number' && Number.isFinite(rawTp2) && rawTp2 > tp1Price
        ? rawTp2
        : tp1Price * 1.12
      : 0
  let stopPrice =
    safeCurrent > 0
      ? typeof rawSl === 'number' && Number.isFinite(rawSl) && rawSl > 0 && rawSl < safeCurrent
        ? rawSl
        : safeCurrent * 0.9
      : 0

  if (!forecast?.safetyCapApplied && safeCurrent > 0 && safeEntry > 0) {
    if (unrealizedPnlPct >= 100) {
      const profitFloor = Math.min(safeEntry * 1.25, safeCurrent * 0.985)
      stopPrice = Math.max(stopPrice, profitFloor)
    } else if (unrealizedPnlPct >= 50) {
      const profitFloor = safeEntry * 1.15
      if (profitFloor < safeCurrent) {
        stopPrice = Math.max(stopPrice, profitFloor)
      }
    }
  }

  const [nowPct, tp1Pct, tp2Pct] = allocatePercentages(
    inProfit,
    initialsRecoverySellPct,
    unrealizedPnlPct,
    forecast,
  )

  const trancheDefs: {
    id: ExitTrancheId
    label: string
    sellPct: number
    priceUsd: number
  }[] = [
    { id: 'now', label: 'Now', sellPct: nowPct, priceUsd: safeCurrent },
    { id: 'tp1', label: 'Target 1', sellPct: tp1Pct, priceUsd: tp1Price },
    { id: 'tp2', label: 'Target 2', sellPct: tp2Pct, priceUsd: tp2Price },
  ]

  const tranches: ExitLadderTranche[] = trancheDefs.map((def) => {
    if (safePositionUsd <= 0 || safeCurrent <= 0) {
      return {
        id: def.id,
        label: def.label,
        sellPct: def.sellPct,
        priceUsd: def.priceUsd,
        grossUsd: 0,
        slippagePct: 0,
        slippageCostUsd: 0,
        netUsd: 0,
      }
    }
    const multiplier = def.priceUsd > 0 ? def.priceUsd / safeCurrent : 1
    const grossUsd = round2(safePositionUsd * (def.sellPct / 100) * multiplier)
    const slippagePct = grossUsd > 0 ? estimateSlippagePct(grossUsd, input.exitReality) : 0
    const slippageCostUsd = round2(grossUsd * (slippagePct / 100))
    const netUsd = round2(Math.max(0, grossUsd - slippageCostUsd))
    return {
      id: def.id,
      label: def.label,
      sellPct: def.sellPct,
      priceUsd: def.priceUsd,
      grossUsd,
      slippagePct,
      slippageCostUsd,
      netUsd,
    }
  })

  const totalGrossUsd = round2(tranches.reduce((acc, t) => acc + t.grossUsd, 0))
  const totalSlippageCostUsd = round2(tranches.reduce((acc, t) => acc + t.slippageCostUsd, 0))
  const totalNetUsd = round2(tranches.reduce((acc, t) => acc + t.netUsd, 0))

  const stopGrossUsd =
    safePositionUsd > 0 && safeCurrent > 0 && stopPrice > 0
      ? round2(safePositionUsd * (stopPrice / safeCurrent))
      : 0
  const stopSlippagePct = stopGrossUsd > 0 ? estimateSlippagePct(stopGrossUsd, input.exitReality) : 0
  const stopNetUsd =
    stopGrossUsd > 0 ? round2(Math.max(0, stopGrossUsd * (1 - stopSlippagePct / 100))) : 0

  const s1 = input.exitReality?.available
    ? readAbsSlippage(input.exitReality.exit1kSlippagePct ?? input.exitReality.exitSlippagePct)
    : null
  const s5 = input.exitReality?.available
    ? readAbsSlippage(input.exitReality.exit5kSlippagePct)
    : null
  const hasSlippageCliff = s1 !== null && s5 !== null && s1 > 0 && s5 >= s1 * 2
  const singleShotSlippagePct =
    safePositionUsd > 0 ? estimateSlippagePct(safePositionUsd, input.exitReality) : 0
  const clipRecommended =
    safePositionUsd > 0 && (hasSlippageCliff || singleShotSlippagePct >= 2)

  let clipSplit: ClipSplitAdvice
  if (clipRecommended) {
    const clipsCount =
      safePositionUsd >= 3000 ? Math.min(5, Math.max(3, Math.round(safePositionUsd / 1000))) : 3
    const perClipUsd = round2(safePositionUsd / clipsCount)
    const splitSlippagePct = estimateSlippagePct(perClipUsd, input.exitReality)
    const estimatedSavingsUsd = round2(
      Math.max(0, safePositionUsd * ((singleShotSlippagePct - splitSlippagePct) / 100)),
    )
    const message =
      estimatedSavingsUsd >= 1
        ? `Thin pool: split into ${clipsCount} clips of ${formatWholeUsd(perClipUsd)} (~${formatWholeUsd(estimatedSavingsUsd)} saved)`
        : `Thin pool: split into ${clipsCount} clips of ${formatWholeUsd(perClipUsd)} to reduce price impact`

    clipSplit = {
      recommended: true,
      hasSlippageCliff,
      singleShotSlippagePct,
      clipsCount,
      perClipUsd,
      splitSlippagePct,
      estimatedSavingsUsd,
      message,
    }
  } else {
    clipSplit = {
      recommended: false,
      hasSlippageCliff,
      singleShotSlippagePct,
      clipsCount: 1,
      perClipUsd: safePositionUsd,
      splitSlippagePct: singleShotSlippagePct,
      estimatedSavingsUsd: 0,
      message: null,
    }
  }

  const rawDrop24Alert = forecast?.dropProb24hPct
  const drop24 =
    typeof rawDrop24Alert === 'number' && Number.isFinite(rawDrop24Alert) ? rawDrop24Alert : null
  const roundTripActive = unrealizedPnlPct >= 30 && drop24 !== null && drop24 >= 45
  const roundTripSeverity = roundTripActive
    ? drop24 >= 65 || forecast?.safetyCapApplied
      ? 'danger'
      : 'warn'
    : null
  const roundTripMessage = roundTripActive
    ? `Round-trip risk: up +${Math.round(unrealizedPnlPct)}% with ${Math.round(drop24)}% 24h drop odds. Lock gains before profit fades.`
    : null

  return {
    currentPriceUsd: safeCurrent,
    entryPriceUsd: safeEntry,
    positionUsd: safePositionUsd,
    houseMoney: {
      inProfit,
      unrealizedPnlPct,
      initialsRecoverySellPct,
      remainingRunnerPct,
      remainingRunnerUsd,
      headline: houseMoneyHeadline,
    },
    tranches,
    stopPriceUsd: stopPrice,
    stopSlippagePct,
    stopNetUsd,
    totalGrossUsd,
    totalNetUsd,
    totalSlippageCostUsd,
    clipSplit,
    roundTripAlert: {
      active: roundTripActive,
      severity: roundTripSeverity,
      message: roundTripMessage,
    },
  }
}
