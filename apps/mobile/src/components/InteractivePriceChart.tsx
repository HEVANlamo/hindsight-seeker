import {
  computeTradePressure,
  computeWhatIfReturn,
  type OhlcvCandle,
  type TradeItem,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import { formatUsd, GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface InteractivePriceChartProps {
  available: boolean
  candles: OhlcvCandle[]
  recentTrades?: TradeItem[]
  accentColor?: string
  onScrubPoint?: (candle: OhlcvCandle | null) => void
  embedded?: boolean
}

interface ChartPoint {
  x: number
  y: number
  candle: OhlcvCandle
}

const CHART_HEIGHT = 156
const PAD_TOP = 14
const PAD_BOTTOM = 12
const PAD_HORIZONTAL = 4
const LENS_HALO_SIZE = 16
const LENS_DOT_SIZE = 8

function formatCandleTimeLabel(timestamp: number): string {
  const tsMs = timestamp > 1e12 ? timestamp : timestamp * 1000
  const date = new Date(tsMs)
  if (Number.isNaN(date.getTime())) {
    return '--:--'
  }
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function formatWhatIfUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '--'
  }
  if (value >= 100) {
    return `$${Math.round(value).toLocaleString('en-US')}`
  }
  return formatUsd(value)
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) {
    return `rgba(22, 163, 74, ${alpha})`
  }
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return `rgba(22, 163, 74, ${alpha})`
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function buildSmoothChartPaths(
  points: readonly ChartPoint[],
  height: number,
): { linePath: string; areaPath: string } {
  if (points.length === 0) {
    return { linePath: '', areaPath: '' }
  }
  if (points.length === 1) {
    const p = points[0]
    const xStart = Math.max(0, p.x - 1)
    const xEnd = p.x + 1
    const linePath = `M ${xStart.toFixed(2)} ${p.y.toFixed(2)} L ${xEnd.toFixed(2)} ${p.y.toFixed(2)}`
    const areaPath = `${linePath} L ${xEnd.toFixed(2)} ${height.toFixed(2)} L ${xStart.toFixed(2)} ${height.toFixed(2)} Z`
    return { linePath, areaPath }
  }

  let linePath = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]

    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6

    linePath += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
  }

  const first = points[0]
  const last = points[points.length - 1]
  const areaPath = `${linePath} L ${last.x.toFixed(2)} ${height.toFixed(2)} L ${first.x.toFixed(2)} ${height.toFixed(2)} Z`

  return { linePath, areaPath }
}

export function InteractivePriceChart({
  available,
  candles,
  recentTrades,
  accentColor,
  onScrubPoint,
  embedded = false,
}: InteractivePriceChartProps) {
  const outerPanRef = useOuterSwipeRef()
  const [chartWidth, setChartWidth] = useState(320)
  const [scrubState, setScrubState] = useState<{
    candles: OhlcvCandle[]
    index: number
  } | null>(null)

  const recent = useMemo(() => {
    const valid = candles.filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
    return valid.slice(-24)
  }, [candles])

  const scrubIndex = scrubState && scrubState.candles === recent ? scrubState.index : null

  const hasData = available && recent.length > 0

  const { points, strokeColor, lowPrice, highPrice, linePath, areaPath } = useMemo(() => {
    if (!hasData) {
      return {
        points: [] as ChartPoint[],
        strokeColor: accentColor ?? SUNLIT_COLORS.safe,
        lowPrice: null as number | null,
        highPrice: null as number | null,
        linePath: '',
        areaPath: '',
      }
    }

    const closes = recent.map((c) => c.close)
    const min = Math.min(...closes)
    const max = Math.max(...closes)
    const range = max - min
    const usableWidth = Math.max(40, chartWidth - PAD_HORIZONTAL * 2)
    const usableHeight = Math.max(24, CHART_HEIGHT - PAD_TOP - PAD_BOTTOM)

    const computedPoints: ChartPoint[] = recent.map((candle, idx) => {
      const x =
        recent.length === 1
          ? PAD_HORIZONTAL + usableWidth / 2
          : PAD_HORIZONTAL + (idx / (recent.length - 1)) * usableWidth
      const normY = range === 0 ? 0.5 : (candle.close - min) / range
      const y = PAD_TOP + (1 - normY) * usableHeight
      return { x, y, candle }
    })

    const isPositive = recent[recent.length - 1].close >= recent[0].close
    const resolvedColor = accentColor ?? (isPositive ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger)
    const { linePath: lp, areaPath: ap } = buildSmoothChartPaths(computedPoints, CHART_HEIGHT)

    return {
      points: computedPoints,
      strokeColor: resolvedColor,
      lowPrice: min,
      highPrice: max,
      linePath: lp,
      areaPath: ap,
    }
  }, [accentColor, chartWidth, hasData, recent])

  // UI-thread shared values for 60fps crosshair & glowing lens dot (zero React SVG re-renders per pixel)
  const scrubX = useSharedValue(0)
  const scrubY = useSharedValue(CHART_HEIGHT / 2)
  const isScrubbing = useSharedValue(0)
  const activeCandleIdx = useSharedValue(-1)
  const chartWidthSv = useSharedValue(320)
  const countSv = useSharedValue(recent.length)
  const pointXsSv = useSharedValue<number[]>([])
  const pointYsSv = useSharedValue<number[]>([])

  useEffect(() => {
    chartWidthSv.set(chartWidth)
    countSv.set(recent.length)
    pointXsSv.set(points.map((p) => p.x))
    pointYsSv.set(points.map((p) => p.y))
  }, [chartWidth, chartWidthSv, countSv, pointXsSv, pointYsSv, points, recent.length])

  useEffect(() => {
    isScrubbing.set(0)
    activeCandleIdx.set(-1)
  }, [activeCandleIdx, isScrubbing, recent])

  const handleDiscreteCandleChange = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= recent.length) {
        return
      }
      setScrubState({ candles: recent, index: idx })
      void triggerSelectionHaptic()
      onScrubPoint?.(recent[idx] ?? null)
    },
    [onScrubPoint, recent],
  )

  const handleClearScrub = useCallback(() => {
    setScrubState(null)
    onScrubPoint?.(null)
  }, [onScrubPoint])

  const panGesture = useMemo(() => {
    let gesture = Gesture.Pan()
      .activeOffsetX([-3, 3])
      .failOffsetY([-20, 20])
      .onBegin((event) => {
        'worklet'
        const count = countSv.get()
        if (count <= 0) {
          return
        }
        const width = Math.max(1, chartWidthSv.get())
        const clampedX = Math.max(0, Math.min(width, event.x))
        const rawIdx = count === 1 ? 0 : Math.round((clampedX / width) * (count - 1))
        const nextIndex = Math.max(0, Math.min(count - 1, rawIdx))
        const xs = pointXsSv.get()
        const ys = pointYsSv.get()
        const usableW = Math.max(40, width - PAD_HORIZONTAL * 2)
        const fallbackX =
          count === 1 ? PAD_HORIZONTAL + usableW / 2 : PAD_HORIZONTAL + (nextIndex / (count - 1)) * usableW
        scrubX.set(nextIndex < xs.length ? xs[nextIndex] : fallbackX)
        scrubY.set(nextIndex < ys.length ? ys[nextIndex] : CHART_HEIGHT / 2)
        isScrubbing.set(1)
        if (nextIndex !== activeCandleIdx.get()) {
          activeCandleIdx.set(nextIndex)
          scheduleOnRN(handleDiscreteCandleChange, nextIndex)
        }
      })
      .onUpdate((event) => {
        'worklet'
        const count = countSv.get()
        if (count <= 0) {
          return
        }
        const width = Math.max(1, chartWidthSv.get())
        const clampedX = Math.max(0, Math.min(width, event.x))
        const rawIdx = count === 1 ? 0 : Math.round((clampedX / width) * (count - 1))
        const nextIndex = Math.max(0, Math.min(count - 1, rawIdx))
        const xs = pointXsSv.get()
        const ys = pointYsSv.get()
        const usableW = Math.max(40, width - PAD_HORIZONTAL * 2)
        const fallbackX =
          count === 1 ? PAD_HORIZONTAL + usableW / 2 : PAD_HORIZONTAL + (nextIndex / (count - 1)) * usableW
        scrubX.set(nextIndex < xs.length ? xs[nextIndex] : fallbackX)
        scrubY.set(nextIndex < ys.length ? ys[nextIndex] : CHART_HEIGHT / 2)
        isScrubbing.set(1)
        if (nextIndex !== activeCandleIdx.get()) {
          activeCandleIdx.set(nextIndex)
          scheduleOnRN(handleDiscreteCandleChange, nextIndex)
        }
      })
      .onEnd(() => {
        'worklet'
        if (isScrubbing.get() !== 0 || activeCandleIdx.get() !== -1) {
          isScrubbing.set(0)
          activeCandleIdx.set(-1)
          scheduleOnRN(handleClearScrub)
        }
      })
      .onFinalize(() => {
        'worklet'
        if (isScrubbing.get() !== 0 || activeCandleIdx.get() !== -1) {
          isScrubbing.set(0)
          activeCandleIdx.set(-1)
          scheduleOnRN(handleClearScrub)
        }
      })

    if (outerPanRef) {
      gesture = gesture.blocksExternalGesture(outerPanRef)
    }

    return gesture
  }, [
    activeCandleIdx,
    chartWidthSv,
    countSv,
    handleClearScrub,
    handleDiscreteCandleChange,
    isScrubbing,
    outerPanRef,
    pointXsSv,
    pointYsSv,
    scrubX,
    scrubY,
  ])

  const crosshairStyle = useAnimatedStyle(() => ({
    opacity: isScrubbing.get(),
    transform: [{ translateX: scrubX.get() }],
  }))

  const lensDotStyle = useAnimatedStyle(() => ({
    opacity: isScrubbing.get(),
    transform: [{ translateX: scrubX.get() - LENS_HALO_SIZE / 2 }, { translateY: scrubY.get() - LENS_HALO_SIZE / 2 }],
  }))

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && Math.abs(nextWidth - chartWidth) > 1) {
      chartWidthSv.set(nextWidth)
      setChartWidth(nextWidth)
    }
  }

  const pressure = useMemo(() => computeTradePressure(recentTrades ?? []), [recentTrades])

  const scrubbedCandle =
    scrubIndex !== null && scrubIndex >= 0 && scrubIndex < recent.length ? recent[scrubIndex] : null
  const latestCandle = recent.length > 0 ? recent[recent.length - 1] : null
  const whatIf = useMemo(() => {
    if (!scrubbedCandle || !latestCandle || scrubbedCandle.close <= 0 || latestCandle.close <= 0) {
      return null
    }
    const result = computeWhatIfReturn(scrubbedCandle.close, latestCandle.close, 100)
    if (!result.valid) {
      return null
    }
    const timeLabel = formatCandleTimeLabel(scrubbedCandle.timestamp)
    const sign = result.deltaPct > 0 ? '+' : ''
    return {
      isPositive: result.deltaPct >= 0,
      text: `What-If $100 at ${timeLabel} → ${formatWhatIfUsd(result.currentValueUsd)} (${sign}${result.deltaPct.toFixed(1)}%)`,
    }
  }, [latestCandle, scrubbedCandle])

  if (!hasData) {
    return (
      <View style={embedded ? styles.embeddedSection : styles.standaloneSection}>
        <View testID="interactive-price-empty" style={styles.emptyBox}>
          <Text style={styles.emptyText}>24h hourly price history unavailable for this token.</Text>
        </View>
        {pressure.available ? <TradePressureTrack pressure={pressure} /> : null}
      </View>
    )
  }

  return (
    <View style={embedded ? styles.embeddedSection : styles.standaloneSection}>
      {whatIf ? (
        <View
          testID="what-if-time-machine-pill"
          style={[styles.whatIfPill, whatIf.isPositive ? styles.whatIfPillPositive : styles.whatIfPillNegative]}
        >
          <Text
            style={[styles.whatIfText, { color: whatIf.isPositive ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.dangerFg }]}
            numberOfLines={1}
          >
            {whatIf.text}
          </Text>
        </View>
      ) : (
        <View style={styles.rangeMetaRow}>
          <Text style={styles.rangeCaption}>24h Price · Drag to scrub</Text>
          <Text style={styles.rangeBounds}>
            {formatUsd(lowPrice)} – {formatUsd(highPrice)}
          </Text>
        </View>
      )}

      <GestureDetector gesture={panGesture}>
        <View testID="interactive-price-chart" onLayout={handleLayout} style={styles.chartCanvas}>
          <Svg width="100%" height={CHART_HEIGHT} viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}>
            <Defs>
              <LinearGradient id="tapcheckPriceAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={strokeColor} stopOpacity="0.22" />
                <Stop offset="1" stopColor={strokeColor} stopOpacity="0.01" />
              </LinearGradient>
            </Defs>

            {areaPath ? <Path d={areaPath} fill="url(#tapcheckPriceAreaGrad)" /> : null}
            {linePath ? (
              <Path
                d={linePath}
                fill="none"
                stroke={strokeColor}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>

          <Animated.View pointerEvents="none" style={[styles.crosshairHairline, crosshairStyle]} />

          <Animated.View
            pointerEvents="none"
            style={[styles.lensHalo, { backgroundColor: hexToRgba(strokeColor, 0.24) }, lensDotStyle]}
          >
            <View style={[styles.lensInnerDot, { backgroundColor: strokeColor }]} />
          </Animated.View>
        </View>
      </GestureDetector>

      {pressure.available ? <TradePressureTrack pressure={pressure} /> : null}
    </View>
  )
}

function TradePressureTrack({ pressure }: { pressure: ReturnType<typeof computeTradePressure> }) {
  const buyPct = Math.max(0, Math.min(100, pressure.buyRatioPct))
  const totalTrades = pressure.buyCount + pressure.sellCount
  const labelColor =
    pressure.label === 'Buyers leading'
      ? SUNLIT_COLORS.safeFg
      : pressure.label === 'Sellers leading'
        ? SUNLIT_COLORS.dangerFg
        : SUNLIT_COLORS.textSecondary

  return (
    <View testID="trade-pressure-bar" style={styles.pressureContainer}>
      <View style={styles.pressureTrack}>
        <View style={[styles.pressureBuyFill, { width: `${buyPct}%` }]} />
        <View style={styles.pressureSellFill} />
      </View>
      <Text style={styles.pressureSummary} numberOfLines={1}>
        <Text style={{ color: labelColor, fontWeight: '700' }}>{pressure.label}</Text>
        {` · ${Math.round(buyPct)}% buy vol (last ${totalTrades} trades)`}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  standaloneSection: {
    paddingVertical: 8,
    gap: 10,
  },
  embeddedSection: {
    gap: 10,
  },
  rangeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 28,
  },
  rangeCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  rangeBounds: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  whatIfPill: {
    minHeight: 28,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    boxShadow: SUNLIT_SHADOWS.pill,
    justifyContent: 'center',
  },
  whatIfPillPositive: {
    borderColor: 'rgba(22, 163, 74, 0.28)',
    backgroundColor: 'rgba(220, 252, 231, 0.72)',
  },
  whatIfPillNegative: {
    borderColor: 'rgba(220, 38, 38, 0.28)',
    backgroundColor: 'rgba(255, 228, 230, 0.72)',
  },
  whatIfText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  chartCanvas: {
    width: '100%',
    height: CHART_HEIGHT,
    position: 'relative',
  },
  crosshairHairline: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 1,
    backgroundColor: 'rgba(11, 18, 32, 0.22)',
  },
  lensHalo: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: LENS_HALO_SIZE,
    height: LENS_HALO_SIZE,
    borderRadius: LENS_HALO_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lensInnerDot: {
    width: LENS_DOT_SIZE,
    height: LENS_DOT_SIZE,
    borderRadius: LENS_DOT_SIZE / 2,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  emptyBox: {
    paddingVertical: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  emptyText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  pressureContainer: {
    gap: 6,
    paddingTop: 2,
  },
  pressureTrack: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  pressureBuyFill: {
    height: '100%',
    backgroundColor: SUNLIT_COLORS.safe,
  },
  pressureSellFill: {
    flex: 1,
    height: '100%',
    backgroundColor: SUNLIT_COLORS.danger,
  },
  pressureSummary: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
})
