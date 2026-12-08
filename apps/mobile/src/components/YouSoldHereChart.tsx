import type { OhlcvCandle } from '@tapcheck/shared'
import React, { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg'
import { formatTicker, formatUsd, SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface YouSoldHereChartProps {
  symbol: string
  exitPriceUsd: number
  currentPriceUsd: number
  kind: 'PAPER_HANDS' | 'BEST_DODGE'
  candles?: readonly OhlcvCandle[]
  exitCandleIndex?: number
  testID?: string
}

const W = 288
const H = 104
const PAD_X = 12
const PAD_Y = 14
const PRE_EXIT_SLATE = '#94A3B8'

function pointsToLinePath(pts: readonly { x: number; y: number }[]): string {
  return pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
}

export function YouSoldHereChart({
  symbol,
  exitPriceUsd,
  currentPriceUsd,
  kind,
  candles,
  exitCandleIndex,
  testID = 'you-sold-here-chart',
}: YouSoldHereChartProps) {
  const isPaperHands = kind === 'PAPER_HANDS'
  const strokeColor = isPaperHands ? '#D97706' : SUNLIT_COLORS.safe

  const geometry = useMemo(() => {
    const rawSeries =
      candles && candles.length >= 2
        ? candles.map((c) => c.close).filter((p) => Number.isFinite(p) && p > 0)
        : []

    const hasPreExit =
      typeof exitCandleIndex === 'number' &&
      Number.isInteger(exitCandleIndex) &&
      exitCandleIndex > 0 &&
      exitCandleIndex < rawSeries.length - 1

    const series = hasPreExit
      ? rawSeries.map((price, idx) =>
          idx === exitCandleIndex
            ? exitPriceUsd
            : idx === rawSeries.length - 1
              ? currentPriceUsd
              : price,
        )
      : rawSeries.length >= 2
        ? [exitPriceUsd, ...rawSeries.slice(1, -1), currentPriceUsd]
        : [exitPriceUsd, currentPriceUsd]

    const exitIdx = hasPreExit ? exitCandleIndex : 0

    const minP = Math.min(...series)
    const maxP = Math.max(...series)
    const range = Math.max(1e-12, maxP - minP)
    const usableW = W - PAD_X * 2
    const usableH = H - PAD_Y * 2

    const pts = series.map((price, idx) => {
      const x = series.length === 1 ? W / 2 : PAD_X + (idx / (series.length - 1)) * usableW
      const norm = maxP === minP ? 0.5 : (price - minP) / range
      const y = PAD_Y + (1 - norm) * usableH
      return { x, y }
    })

    const startPt = pts[0] ?? { x: PAD_X, y: H / 2 }
    const exitPt = pts[exitIdx] ?? startPt
    const endPt = pts[pts.length - 1] ?? { x: W - PAD_X, y: H / 2 }

    const prePts = hasPreExit ? pts.slice(0, exitIdx + 1) : []
    const preLinePath = hasPreExit ? pointsToLinePath(prePts) : ''
    const preAreaPath = hasPreExit
      ? `${preLinePath} L ${exitPt.x.toFixed(1)} ${H} L ${startPt.x.toFixed(1)} ${H} Z`
      : ''

    const postPts = pts.slice(exitIdx)
    const postLinePath = pointsToLinePath(postPts)
    const postAreaPath = `${postLinePath} L ${endPt.x.toFixed(1)} ${H} L ${exitPt.x.toFixed(1)} ${H} Z`

    return {
      hasPreExit,
      preLinePath,
      preAreaPath,
      postLinePath,
      postAreaPath,
      exitPt,
      endPt,
    }
  }, [candles, currentPriceUsd, exitCandleIndex, exitPriceUsd])

  const gradId = isPaperHands ? 'soldMissedGrad' : 'soldDodgedGrad'

  return (
    <View testID={testID} style={styles.root}>
      <View style={styles.pillRow}>
        <View
          style={[
            styles.markerPill,
            {
              backgroundColor: isPaperHands ? SUNLIT_COLORS.warnBg : SUNLIT_COLORS.safeBg,
              borderColor: isPaperHands ? 'rgba(217,119,6,0.28)' : 'rgba(22,163,74,0.28)',
            },
          ]}
        >
          <View style={[styles.dot, { backgroundColor: strokeColor }]} />
          <Text
            style={[
              styles.markerText,
              { color: isPaperHands ? SUNLIT_COLORS.warnFg : SUNLIT_COLORS.safeFg },
            ]}
          >
            {`You sold here (${formatUsd(exitPriceUsd)})`}
          </Text>
        </View>

        <Text style={styles.nowLabel}>{`Now (${formatUsd(currentPriceUsd)})`}</Text>
      </View>

      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={strokeColor} stopOpacity="0.24" />
            <Stop offset="1" stopColor={strokeColor} stopOpacity="0.02" />
          </LinearGradient>
        </Defs>

        {geometry.hasPreExit ? (
          <>
            <Path d={geometry.preAreaPath} fill={PRE_EXIT_SLATE} fillOpacity={0.14} />
            <Path
              d={geometry.preLinePath}
              fill="none"
              stroke={PRE_EXIT_SLATE}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Line
              x1={geometry.exitPt.x}
              y1={PAD_Y / 2}
              x2={geometry.exitPt.x}
              y2={H - 2}
              stroke={PRE_EXIT_SLATE}
              strokeWidth={1.2}
              strokeDasharray="3,3"
            />
          </>
        ) : null}

        <Path d={geometry.postAreaPath} fill={`url(#${gradId})`} />
        <Path
          d={geometry.postLinePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Glow halo around exit marker */}
        <Circle
          cx={geometry.exitPt.x}
          cy={geometry.exitPt.y}
          r={8}
          fill={strokeColor}
          fillOpacity={0.22}
        />
        <Circle
          cx={geometry.exitPt.x}
          cy={geometry.exitPt.y}
          r={4.2}
          fill={strokeColor}
          stroke="#FFFFFF"
          strokeWidth={1.6}
        />

        {/* Live spot marker */}
        <Circle
          cx={geometry.endPt.x}
          cy={geometry.endPt.y}
          r={4}
          fill={SUNLIT_COLORS.textPrimary}
          stroke="#FFFFFF"
          strokeWidth={1.5}
        />
      </Svg>

      <Text style={styles.caption}>
        {`${formatTicker(symbol)} · ${isPaperHands ? 'Price trajectory since exit' : 'Drawdown avoided since exit'}`}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    marginTop: 4,
    padding: 10,
    borderRadius: 16,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    gap: 6,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  markerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  markerText: {
    fontSize: 10,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  nowLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  caption: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
})
