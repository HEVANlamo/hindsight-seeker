'use no memo';

import {
  type AlertCondition,
  type EnsembleAction,
  type ExitTimingShortBadge,
  formatTicker,
  type InstinctRankTier,
  type OverallRiskStatus,
} from '@tapcheck/shared'
import React from 'react'
import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget'
import type { HexColor } from 'react-native-android-widget/lib/typescript/widgets/utils/style.props'

export interface TapCheckWidgetSnapshot {
  mint: string
  symbol: string
  name: string | null
  priceUsd: number | null
  priceChange24hPct: number | null
  riskScore: number | null
  overallStatus: OverallRiskStatus | null
  exitBadge?: ExitTimingShortBadge | null
  neuralAction?: EnsembleAction | null
  actionLabel?: string | null
  dropProb24hPct?: number | null
  agreementCount?: number | null
  tp1Usd?: number | null
  slUsd?: number | null
  exitSlippagePct?: number | null
  exit1kUsd?: number | null
  missedDeltaUsd?: number | null
  dailyStreakDays?: number | null
  endlessBestStreak?: number | null
  rankTier?: InstinctRankTier | null
  tagline?: string | null
  sparklinePrices?: number[]
  activeTargetPriceUsd?: number | null
  activeTargetCondition?: AlertCondition | null
  activeAlertsCount?: number | null
  updatedAt: string
}

export type PinnedWidgetSnapshot = TapCheckWidgetSnapshot

export interface TapCheckWidgetProps {
  snapshot: TapCheckWidgetSnapshot | null
}

function formatPriceUsd(priceUsd: number | null): string {
  if (priceUsd === null || !Number.isFinite(priceUsd)) {
    return '--'
  }
  if (priceUsd >= 1) {
    return `$${priceUsd.toFixed(2)}`
  }
  if (priceUsd >= 0.01) {
    return `$${priceUsd.toFixed(4)}`
  }
  return `$${priceUsd.toPrecision(4)}`
}

function formatChange24h(changePct: number | null): { text: string; color: HexColor } {
  if (changePct === null || !Number.isFinite(changePct)) {
    return { text: '24h --', color: '#5B6475' }
  }
  const sign = changePct >= 0 ? '+' : ''
  return {
    text: `24h ${sign}${changePct.toFixed(2)}%`,
    color: changePct >= 0 ? '#15803D' : '#DC2626',
  }
}

function formatExitChip(
  exitSlippagePct: number | null | undefined,
  exit1kUsd: number | null | undefined,
): { text: string; color: HexColor } | null {
  if (
    exitSlippagePct !== null &&
    exitSlippagePct !== undefined &&
    Number.isFinite(exitSlippagePct)
  ) {
    const absSlip = Math.abs(exitSlippagePct)
    const color: HexColor = absSlip >= 15 ? '#DC2626' : absSlip >= 4 ? '#B45309' : '#15803D'
    return {
      text: `$1k Exit -${absSlip.toFixed(1)}%`,
      color,
    }
  }
  if (exit1kUsd !== null && exit1kUsd !== undefined && Number.isFinite(exit1kUsd)) {
    const keepColor: HexColor = exit1kUsd < 950 ? '#B45309' : '#15803D'
    return {
      text: `$1k → $${Math.round(exit1kUsd)}`,
      color: keepColor,
    }
  }
  return null
}

function getExitBadgePalette(badge: ExitTimingShortBadge): {
  bg: HexColor
  border: HexColor
  text: HexColor
  spark: HexColor
} {
  switch (badge) {
    case 'SELL ZONE':
      return {
        bg: '#DCFCE7',
        border: '#86EFAC',
        text: '#15803D',
        spark: '#16A34A',
      }
    case 'HOLD DIP':
      return {
        bg: '#E0F2FE',
        border: '#7DD3FC',
        text: '#0369A1',
        spark: '#0EA5E9',
      }
    case 'SPLIT SELL':
      return {
        bg: '#FEF3C7',
        border: '#FCD34D',
        text: '#B45309',
        spark: '#D97706',
      }
    case 'SET TARGET':
    default:
      return {
        bg: '#EFF6FF',
        border: '#BFDBFE',
        text: '#1D4ED8',
        spark: '#007AFF',
      }
  }
}

function getNeuralActionPalette(action: EnsembleAction): {
  label: string
  bg: HexColor
  border: HexColor
  text: HexColor
  spark: HexColor
} {
  switch (action) {
    case 'TAKE_PROFIT':
      return {
        label: 'Take Profit',
        bg: '#DCFCE7',
        border: '#86EFAC',
        text: '#15803D',
        spark: '#16A34A',
      }
    case 'SCALE_OUT':
      return {
        label: 'Trim',
        bg: '#FEF3C7',
        border: '#FCD34D',
        text: '#B45309',
        spark: '#D97706',
      }
    case 'STOP_LOSS_RISK':
      return {
        label: 'Exit Risk',
        bg: '#FFE4E6',
        border: '#FDA4AF',
        text: '#B91C1C',
        spark: '#DC2626',
      }
    case 'HOLD':
      return {
        label: 'Hold',
        bg: '#EFF6FF',
        border: '#BFDBFE',
        text: '#1D4ED8',
        spark: '#007AFF',
      }
    case 'WAIT_NO_EDGE':
    default:
      return {
        label: 'Wait',
        bg: '#E7EDF6',
        border: '#DCE5F2',
        text: '#5B6475',
        spark: '#5B6475',
      }
  }
}

function getActionLabelPalette(label: string): {
  label: string
  bg: HexColor
  border: HexColor
  text: HexColor
  spark: HexColor
} {
  const normalized = label.trim().toLowerCase()
  if (normalized === 'take profit') {
    return getNeuralActionPalette('TAKE_PROFIT')
  }
  if (normalized === 'trim') {
    return getNeuralActionPalette('SCALE_OUT')
  }
  if (normalized === 'exit risk') {
    return getNeuralActionPalette('STOP_LOSS_RISK')
  }
  if (normalized === 'hold') {
    return getNeuralActionPalette('HOLD')
  }
  if (normalized === 'wait') {
    return getNeuralActionPalette('WAIT_NO_EDGE')
  }
  return {
    label: label.trim(),
    bg: '#EFF6FF',
    border: '#BFDBFE',
    text: '#1D4ED8',
    spark: '#007AFF',
  }
}

function getRiskPillPalette(dropProb24hPct: number): {
  bg: HexColor
  border: HexColor
  text: HexColor
} {
  if (dropProb24hPct >= 60) {
    return { bg: '#FFE4E6', border: '#FDA4AF', text: '#B91C1C' }
  }
  if (dropProb24hPct >= 45) {
    return { bg: '#FEF3C7', border: '#FCD34D', text: '#B45309' }
  }
  return { bg: '#DCFCE7', border: '#86EFAC', text: '#15803D' }
}

function getStatusColors(status: OverallRiskStatus | null): {
  bg: HexColor
  border: HexColor
  text: HexColor
  spark: HexColor
  label: string
} {
  switch (status) {
    case 'SAFE':
      return {
        bg: '#DCFCE7',
        border: '#86EFAC',
        text: '#15803D',
        spark: '#16A34A',
        label: 'SAFE',
      }
    case 'WARN':
      return {
        bg: '#FEF3C7',
        border: '#FCD34D',
        text: '#B45309',
        spark: '#D97706',
        label: 'WARN',
      }
    case 'DANGER':
      return {
        bg: '#FFE4E6',
        border: '#FDA4AF',
        text: '#B91C1C',
        spark: '#DC2626',
        label: 'DANGER',
      }
    default:
      return {
        bg: '#E7EDF6',
        border: '#DCE5F2',
        text: '#5B6475',
        spark: '#16A34A',
        label: 'READY',
      }
  }
}

export function buildSparklineSvg(
  prices: number[],
  strokeColor: string,
  targetPriceUsd?: number | null,
  targetCondition?: AlertCondition | null,
  stopLossPriceUsd?: number | null,
): string | null {
  const valid = prices.filter((p) => typeof p === 'number' && Number.isFinite(p) && p > 0)
  if (valid.length < 2) {
    return null
  }

  const width = 220
  const height = 56
  const padX = 4
  const padY = 6
  const usableWidth = width - padX * 2
  const usableHeight = height - padY * 2

  const hasTarget =
    typeof targetPriceUsd === 'number' && Number.isFinite(targetPriceUsd) && targetPriceUsd > 0
  const hasStopLoss =
    typeof stopLossPriceUsd === 'number' &&
    Number.isFinite(stopLossPriceUsd) &&
    stopLossPriceUsd > 0

  const bounds = [...valid]
  if (hasTarget) bounds.push(targetPriceUsd)
  if (hasStopLoss) bounds.push(stopLossPriceUsd)
  const min = Math.min(...bounds)
  const max = Math.max(...bounds)
  const range = max - min

  const coords = valid.map((price, idx) => {
    const x = padX + (idx / (valid.length - 1)) * usableWidth
    const y =
      range === 0
        ? height / 2
        : padY + (1 - (price - min) / range) * usableHeight
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) }
  })

  const pointsAttr = coords.map((c) => `${c.x},${c.y}`).join(' ')
  const first = coords[0]
  const last = coords[coords.length - 1]
  const lineCmds = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
    .join(' ')
  const areaPath = `${lineCmds} L ${last.x} ${height} L ${first.x} ${height} Z`

  let targetOverlay = ''
  if (hasTarget) {
    const targetY = Number(
      (range === 0
        ? height / 2
        : padY + (1 - (targetPriceUsd - min) / range) * usableHeight
      ).toFixed(2),
    )
    const targetColor = targetCondition === 'below' ? '#0EA5E9' : '#16A34A'
    const rightX = Number((width - padX).toFixed(2))
    targetOverlay +=
      `<line x1="${padX}" y1="${targetY}" x2="${rightX}" y2="${targetY}" stroke="${targetColor}" stroke-width="1.5" stroke-dasharray="4,3" stroke-linecap="round"/>` +
      `<circle cx="${rightX}" cy="${targetY}" r="3.2" fill="${targetColor}" stroke="#FFFFFF" stroke-width="1.2"/>`
  }

  if (hasStopLoss) {
    const slY = Number(
      (range === 0
        ? height / 2
        : padY + (1 - (stopLossPriceUsd - min) / range) * usableHeight
      ).toFixed(2),
    )
    const rightX = Number((width - padX).toFixed(2))
    targetOverlay +=
      `<line x1="${padX}" y1="${slY}" x2="${rightX}" y2="${slY}" stroke="#DC2626" stroke-width="1.4" stroke-dasharray="3,3" stroke-linecap="round"/>` +
      `<circle cx="${rightX}" cy="${slY}" r="2.8" fill="#DC2626" stroke="#FFFFFF" stroke-width="1"/>`
  }

  return (
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.24"/>` +
    `<stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.02"/>` +
    `</linearGradient></defs>` +
    `<path d="${areaPath}" fill="url(#sparkGrad)"/>` +
    `<polyline fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pointsAttr}"/>` +
    targetOverlay +
    `</svg>`
  )
}

export function TapCheckWidget({ snapshot }: TapCheckWidgetProps) {
  const statusPalette = getStatusColors(snapshot?.overallStatus ?? null)
  const change = formatChange24h(snapshot?.priceChange24hPct ?? null)
  const exitChip = formatExitChip(snapshot?.exitSlippagePct, snapshot?.exit1kUsd)
  const symbolLabel = snapshot?.symbol ? formatTicker(snapshot.symbol) : 'HINDSIGHT'
  const priceLabel = snapshot ? formatPriceUsd(snapshot.priceUsd) : 'Pin a token'
  const scoreLabel =
    snapshot && snapshot.riskScore !== null ? `${snapshot.riskScore}/100` : '--/100'
  const missedUsd =
    snapshot?.missedDeltaUsd !== null &&
    snapshot?.missedDeltaUsd !== undefined &&
    Number.isFinite(snapshot.missedDeltaUsd)
      ? snapshot.missedDeltaUsd
      : null

  const exitBadge = snapshot?.exitBadge ?? null
  const exitBadgePalette = exitBadge ? getExitBadgePalette(exitBadge) : null
  const neuralAction = snapshot?.neuralAction ?? null
  const neuralPalette = neuralAction ? getNeuralActionPalette(neuralAction) : null
  const explicitActionLabel =
    typeof snapshot?.actionLabel === 'string' && snapshot.actionLabel.trim().length > 0
      ? snapshot.actionLabel.trim()
      : null
  const resolvedActionPalette =
    neuralPalette ?? (explicitActionLabel ? getActionLabelPalette(explicitActionLabel) : null)
  const resolvedActionLabel = explicitActionLabel ?? resolvedActionPalette?.label ?? null

  const dropProb24hRounded =
    typeof snapshot?.dropProb24hPct === 'number' && Number.isFinite(snapshot.dropProb24hPct)
      ? Math.max(0, Math.min(100, Math.round(snapshot.dropProb24hPct)))
      : null
  const riskPalette =
    dropProb24hRounded !== null ? getRiskPillPalette(dropProb24hRounded) : null

  const activeTargetPriceUsd =
    typeof snapshot?.activeTargetPriceUsd === 'number' &&
    Number.isFinite(snapshot.activeTargetPriceUsd) &&
    snapshot.activeTargetPriceUsd > 0
      ? snapshot.activeTargetPriceUsd
      : null
  const activeTargetCondition: AlertCondition = snapshot?.activeTargetCondition ?? 'above'
  const tpRailUsd =
    activeTargetPriceUsd ??
    (typeof snapshot?.tp1Usd === 'number' &&
    Number.isFinite(snapshot.tp1Usd) &&
    snapshot.tp1Usd > 0
      ? snapshot.tp1Usd
      : null)
  const slRailUsd =
    typeof snapshot?.slUsd === 'number' && Number.isFinite(snapshot.slUsd) && snapshot.slUsd > 0
      ? snapshot.slUsd
      : null

  const targetBadgePalette: { bg: HexColor; border: HexColor; text: HexColor } | null =
    activeTargetPriceUsd !== null
      ? activeTargetCondition === 'below'
        ? { bg: '#E0F2FE', border: '#7DD3FC', text: '#0369A1' }
        : { bg: '#DCFCE7', border: '#86EFAC', text: '#15803D' }
      : null

  let targetBadgeText: string | null = null
  if (activeTargetPriceUsd !== null) {
    const prefix = activeTargetCondition === 'below' ? 'Stop' : 'Target'
    if (
      snapshot?.priceUsd !== null &&
      snapshot?.priceUsd !== undefined &&
      Number.isFinite(snapshot.priceUsd) &&
      snapshot.priceUsd > 0
    ) {
      const pctVal = ((activeTargetPriceUsd - snapshot.priceUsd) / snapshot.priceUsd) * 100
      const sign = pctVal > 0 ? '+' : ''
      targetBadgeText = `${prefix} ${formatPriceUsd(activeTargetPriceUsd)} (${sign}${pctVal.toFixed(0)}%)`
    } else {
      targetBadgeText = `${prefix} ${formatPriceUsd(activeTargetPriceUsd)}`
    }
  }

  const badgePalette = resolvedActionPalette
    ? resolvedActionPalette
    : targetBadgePalette
      ? targetBadgePalette
      : missedUsd !== null && missedUsd !== 0
        ? statusPalette
        : exitBadgePalette
          ? exitBadgePalette
          : statusPalette

  const badgeText = resolvedActionLabel
    ? resolvedActionLabel
    : targetBadgeText
      ? targetBadgeText
      : missedUsd !== null && missedUsd !== 0
        ? missedUsd > 0
          ? `+$${Math.round(missedUsd).toLocaleString('en-US')} Missed`
          : `-$${Math.round(Math.abs(missedUsd)).toLocaleString('en-US')} Dodged`
        : exitBadge
          ? exitBadge
          : snapshot?.mint
            ? '+ Set Target'
            : `${statusPalette.label} · ${scoreLabel}`

  const badgeClickProps = snapshot?.mint
    ? {
        clickAction: 'OPEN_URI' as const,
        clickActionData: {
          uri: `tapcheck://alerts?mint=${encodeURIComponent(snapshot.mint)}&symbol=${encodeURIComponent(snapshot.symbol)}`,
        },
      }
    : {
        clickAction: 'OPEN_APP' as const,
      }

  const streakDays =
    snapshot?.dailyStreakDays !== null &&
    snapshot?.dailyStreakDays !== undefined &&
    Number.isFinite(snapshot.dailyStreakDays) &&
    snapshot.dailyStreakDays > 0
      ? Math.floor(snapshot.dailyStreakDays)
      : null
  const endlessBest =
    snapshot?.endlessBestStreak !== null &&
    snapshot?.endlessBestStreak !== undefined &&
    Number.isFinite(snapshot.endlessBestStreak) &&
    snapshot.endlessBestStreak > 0
      ? Math.floor(snapshot.endlessBestStreak)
      : null
  const rankTierLabel = snapshot?.rankTier ?? null
  const endlessLabel =
    endlessBest !== null
      ? rankTierLabel
        ? `Best ${endlessBest} · ${rankTierLabel}`
        : `Best ${endlessBest}`
      : null

  const sparklineStroke: HexColor = resolvedActionPalette
    ? resolvedActionPalette.spark
    : exitBadgePalette
      ? exitBadgePalette.spark
      : snapshot?.overallStatus === 'SAFE' ||
          snapshot?.overallStatus === 'WARN' ||
          snapshot?.overallStatus === 'DANGER'
        ? statusPalette.spark
        : change.color === '#DC2626'
          ? '#DC2626'
          : '#16A34A'

  const sparklineSvg = snapshot?.sparklinePrices
    ? buildSparklineSvg(
        snapshot.sparklinePrices,
        sparklineStroke,
        tpRailUsd,
        activeTargetPriceUsd !== null ? (snapshot?.activeTargetCondition ?? null) : 'above',
        slRailUsd,
      )
    : null

  const neuralTargetSubtitle =
    (neuralAction || explicitActionLabel) && (tpRailUsd !== null || slRailUsd !== null)
      ? tpRailUsd !== null && slRailUsd !== null
        ? `Target ${formatPriceUsd(tpRailUsd)} · Stop ${formatPriceUsd(slRailUsd)}`
        : tpRailUsd !== null
          ? `Target ${formatPriceUsd(tpRailUsd)}`
          : `Stop ${formatPriceUsd(slRailUsd)}`
      : null

  const subtitleText = snapshot?.tagline ?? neuralTargetSubtitle ?? snapshot?.name ?? '24h Forecast'

  const agreementFooterText =
    resolvedActionPalette &&
    typeof snapshot?.agreementCount === 'number' &&
    Number.isFinite(snapshot.agreementCount) &&
    dropProb24hRounded !== null
      ? `${Math.round(snapshot.agreementCount)}/3 · ${dropProb24hRounded}% 24h Risk`
      : null

  const mainClickProps = snapshot?.mint
    ? {
        clickAction: 'OPEN_URI' as const,
        clickActionData: { uri: `tapcheck://xray?mint=${encodeURIComponent(snapshot.mint)}` },
      }
    : {
        clickAction: 'OPEN_APP' as const,
      }

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backgroundColor: '#FAFBFD',
        borderColor: '#DCE5F2',
        borderWidth: 1,
        borderRadius: 18,
        paddingHorizontal: 14,
        paddingVertical: 12,
      }}
    >
      <FlexWidget
        style={{
          width: 'match_parent',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <FlexWidget
          {...mainClickProps}
          style={{
            flexDirection: 'column',
            alignItems: 'flex-start',
          }}
        >
          <TextWidget
            text={symbolLabel}
            maxLines={1}
            truncate="END"
            style={{
              fontSize: 16,
              fontWeight: '700',
              color: '#0B1220',
            }}
          />
          <TextWidget
            text={subtitleText}
            maxLines={1}
            truncate="END"
            style={{
              fontSize: 11,
              color: '#5B6475',
            }}
          />
        </FlexWidget>

        <FlexWidget
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            flexGap: 4,
          }}
        >
          {dropProb24hRounded !== null && riskPalette ? (
            <FlexWidget
              {...mainClickProps}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: riskPalette.bg,
                borderColor: riskPalette.border,
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 7,
                paddingVertical: 4,
              }}
            >
              <TextWidget
                text={`24h Risk ${dropProb24hRounded}%`}
                maxLines={1}
                style={{
                  fontSize: 10,
                  fontWeight: '700',
                  color: riskPalette.text,
                }}
              />
            </FlexWidget>
          ) : null}

          <FlexWidget
            {...badgeClickProps}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: badgePalette.bg,
              borderColor: badgePalette.border,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 9,
              paddingVertical: 4,
            }}
          >
            <TextWidget
              text={badgeText}
              maxLines={1}
              style={{
                fontSize: 11,
                fontWeight: '700',
                color: badgePalette.text,
              }}
            />
          </FlexWidget>
        </FlexWidget>
      </FlexWidget>

      <FlexWidget
        {...mainClickProps}
        style={{
          width: 'match_parent',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 6,
          marginBottom: 6,
        }}
      >
        <FlexWidget
          style={{
            flexDirection: 'column',
            alignItems: 'flex-start',
          }}
        >
          <TextWidget
            text={priceLabel}
            maxLines={1}
            style={{
              fontSize: 18,
              fontWeight: '700',
              color: '#0B1220',
            }}
          />
          <TextWidget
            text={change.text}
            maxLines={1}
            style={{
              fontSize: 11,
              fontWeight: '600',
              color: change.color,
            }}
          />
        </FlexWidget>

        {sparklineSvg ? (
          <SvgWidget svg={sparklineSvg} style={{ width: 220, height: 56 }} />
        ) : null}
      </FlexWidget>

      <FlexWidget
        style={{
          width: 'match_parent',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderTopWidth: 1,
          borderTopColor: '#DCE5F2',
          paddingTop: 6,
        }}
      >
        {streakDays !== null && endlessLabel ? (
          <TextWidget
            text={`🔥 ${streakDays}d · ${endlessLabel}`}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: '#D97706',
            }}
          />
        ) : streakDays !== null ? (
          <TextWidget
            text={`🔥 ${streakDays}d`}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: '#D97706',
            }}
          />
        ) : endlessLabel ? (
          <TextWidget
            text={endlessLabel}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: '#007AFF',
            }}
          />
        ) : agreementFooterText && resolvedActionPalette ? (
          <TextWidget
            text={agreementFooterText}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: resolvedActionPalette.text,
            }}
          />
        ) : dropProb24hRounded !== null && riskPalette ? (
          <TextWidget
            text={`${dropProb24hRounded}% 24h Risk`}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: riskPalette.text,
            }}
          />
        ) : exitChip ? (
          <TextWidget
            text={exitChip.text}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: exitChip.color,
            }}
          />
        ) : (
          <TextWidget
            text="Hindsight"
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '600',
              color: '#5B6475',
            }}
          />
        )}
        <FlexWidget
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            flexGap: 6,
          }}
        >
          <TextWidget
            text="Data powered by CoinGecko"
            clickAction="OPEN_URI"
            clickActionData={{ uri: 'https://www.coingecko.com/en/api' }}
            maxLines={1}
            style={{
              fontSize: 10,
              color: '#4B5565',
            }}
          />
          <TextWidget
            text="GeckoTerminal"
            clickAction="OPEN_URI"
            clickActionData={{ uri: 'https://www.geckoterminal.com' }}
            maxLines={1}
            style={{
              fontSize: 10,
              fontWeight: '600',
              color: '#0B1220',
            }}
          />
        </FlexWidget>
      </FlexWidget>
    </FlexWidget>
  )
}
