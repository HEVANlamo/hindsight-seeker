import { Ionicons } from '@expo/vector-icons'
import type { OhlcvCandle } from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { buildSmoothChartPaths } from '@/src/components/InteractivePriceChart'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { SpringPressable } from '@/src/components/SpringPressable'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import {
  type ChartHistoricalMarker,
  type ChartTimeframe,
  computeMobileChartSeries,
  type KeyPriceLevels,
  type TradingVerdict,
} from '@/src/services/tradingIntelligenceAdapter'
import {
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface DraggableTargetChartProps {
  symbol: string
  candles: readonly OhlcvCandle[]
  candlesDaily?: readonly OhlcvCandle[]
  currentPriceUsd: number | null
  targetPriceUsd: number | null
  onTargetPriceChange: (priceUsd: number) => void
  tp1Usd?: number | null
  tp2Usd?: number | null
  slUsd?: number | null
  entryPriceUsd?: number | null
  keyLevels?: KeyPriceLevels | null
  historicalSignals?: readonly ChartHistoricalMarker[]
  verdict?: TradingVerdict
  /** @deprecated Ignored; kept for backward compatibility. */
  exit1kSlippagePct?: number | null
  loading?: boolean
  errorMessage?: string | null
  onRetry?: () => void
  testID?: string
}

const CHART_HEIGHT = 216
const PLOT_TOP = 14
const VOLUME_HEIGHT = 32
const VOLUME_GAP = 8
const PLOT_BOTTOM = VOLUME_HEIGHT + VOLUME_GAP + 8
const PLOT_HEIGHT = CHART_HEIGHT - PLOT_TOP - PLOT_BOTTOM
const VOLUME_TOP = PLOT_TOP + PLOT_HEIGHT + VOLUME_GAP
const PAD_HORIZONTAL = 6
const RAIL_HEIGHT = 28

const SKY_BLUE = '#0EA5E9'
const SKY_BLUE_DARK = '#0369A1'

const TIMEFRAME_OPTIONS: readonly ChartTimeframe[] = ['24H', '7D', '30D']

const TARGET_SPRING_CONFIG = {
  damping: 28,
  stiffness: 320,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const

interface PresetConfig {
  id: string
  testID: string
  label: string
  multiplier: number
  isDip?: boolean
}

const PRESET_CHIPS: readonly PresetConfig[] = [
  { id: 'plus5', testID: 'target-preset-plus5', label: '+5%', multiplier: 1.05 },
  { id: 'plus15', testID: 'target-preset-plus15', label: '+15%', multiplier: 1.15 },
  { id: 'plus30', testID: 'target-preset-plus30', label: '+30%', multiplier: 1.3 },
  { id: 'dip8', testID: 'target-preset-dip8', label: '-8%', multiplier: 0.92, isDip: true },
]

function priceToPlotY(price: number, minBound: number, maxBound: number): number {
  const range = Math.max(1e-18, maxBound - minBound)
  const norm = Math.max(0, Math.min(1, (price - minBound) / range))
  return PLOT_TOP + (1 - norm) * PLOT_HEIGHT
}

function plotYToPrice(y: number, minBound: number, maxBound: number): number {
  'worklet'
  const clampedY = Math.max(PLOT_TOP, Math.min(PLOT_TOP + PLOT_HEIGHT, y))
  const norm = 1 - (clampedY - PLOT_TOP) / PLOT_HEIGHT
  return minBound + norm * (maxBound - minBound)
}

function roundTargetPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) {
    return 0
  }
  if (price >= 100) {
    return Number(price.toFixed(2))
  }
  if (price >= 1) {
    return Number(price.toFixed(4))
  }
  return Number(price.toPrecision(4))
}

function buildPolylinePath(coords: readonly { x: number; y: number }[]): string {
  if (coords.length < 2) return ''
  return coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
    .join(' ')
}

export function DraggableTargetChart({
  candles,
  candlesDaily = [],
  currentPriceUsd,
  targetPriceUsd,
  onTargetPriceChange,
  tp1Usd = null,
  tp2Usd = null,
  slUsd = null,
  entryPriceUsd = null,
  keyLevels = null,
  historicalSignals = [],
  verdict,
  loading = false,
  errorMessage = null,
  onRetry,
  testID = 'draggable-target-chart',
}: DraggableTargetChartProps) {
  const outerPanRef = useOuterSwipeRef()
  const reducedMotion = useReducedMotion()
  const [chartWidth, setChartWidth] = useState(320)
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('24H')
  const [chartMode, setChartMode] = useState<'candles' | 'line'>('candles')
  const [overlaysEnabled, setOverlaysEnabled] = useState(false)
  const [scrubState, setScrubState] = useState<{
    timeframe: ChartTimeframe
    index: number
  } | null>(null)
  const [dragOverride, setDragOverride] = useState<{
    baseProp: number | null
    value: number
  } | null>(null)

  const chartSeries = useMemo(
    () =>
      computeMobileChartSeries({
        timeframe,
        candlesHourly: candles,
        candlesDaily,
        keyLevels,
        historicalSignals,
        tp1Usd,
        slUsd,
      }),
    [candles, candlesDaily, historicalSignals, keyLevels, slUsd, timeframe, tp1Usd],
  )

  const validCandles = chartSeries.candles
  const hasCandles = validCandles.length > 0
  const scrubIndex =
    scrubState && scrubState.timeframe === timeframe && scrubState.index < validCandles.length
      ? scrubState.index
      : null

  const spotPrice = useMemo(() => {
    if (currentPriceUsd !== null && Number.isFinite(currentPriceUsd) && currentPriceUsd > 0) {
      return currentPriceUsd
    }
    if (validCandles.length > 0) {
      return validCandles[validCandles.length - 1].close
    }
    return 0
  }, [currentPriceUsd, validCandles])

  const effectiveTarget = useMemo(() => {
    if (dragOverride && dragOverride.baseProp === targetPriceUsd) {
      return dragOverride.value
    }
    if (targetPriceUsd !== null && Number.isFinite(targetPriceUsd) && targetPriceUsd > 0) {
      return targetPriceUsd
    }
    return spotPrice > 0 ? roundTargetPrice(spotPrice * 1.08) : 0
  }, [dragOverride, spotPrice, targetPriceUsd])

  const {
    minBound,
    maxBound,
    spotY,
    propTargetY,
    entryY,
    linePath,
    areaPath,
    lastPoint,
    candleBars,
    volumeBars,
    tpZoneRect,
    slZoneRect,
    buyZoneRect,
    fastLinePath,
    slowLinePath,
    supportYs,
    resistanceYs,
    signalDots,
    validEntry,
    usableWidth,
    candleXs,
  } = useMemo(() => {
    const emptyWidth = Math.max(40, chartWidth - PAD_HORIZONTAL * 2)
    if (!hasCandles || spotPrice <= 0) {
      return {
        minBound: 0,
        maxBound: 1,
        spotY: PLOT_TOP + PLOT_HEIGHT / 2,
        propTargetY: PLOT_TOP + PLOT_HEIGHT / 2,
        entryY: null as number | null,
        linePath: '',
        areaPath: '',
        lastPoint: null as { x: number; y: number } | null,
        candleBars: [] as {
          x: number
          width: number
          wickTop: number
          wickBottom: number
          bodyTop: number
          bodyHeight: number
          isUp: boolean
        }[],
        volumeBars: [] as { x: number; y: number; width: number; height: number; isUp: boolean }[],
        tpZoneRect: null as { y: number; height: number } | null,
        slZoneRect: null as { y: number; height: number } | null,
        buyZoneRect: null as { y: number; height: number } | null,
        fastLinePath: '',
        slowLinePath: '',
        supportYs: [] as number[],
        resistanceYs: [] as number[],
        signalDots: [] as { x: number; y: number; kind: 'buy' | 'sell' }[],
        validEntry: null as number | null,
        usableWidth: emptyWidth,
        candleXs: [] as number[],
      }
    }

    const nextValidTp1 =
      typeof chartSeries.priceTargetUsd === 'number' &&
      Number.isFinite(chartSeries.priceTargetUsd) &&
      chartSeries.priceTargetUsd > 0
        ? chartSeries.priceTargetUsd
        : typeof tp1Usd === 'number' && Number.isFinite(tp1Usd) && tp1Usd > 0
          ? tp1Usd
          : null
    const nextValidTp2 =
      typeof tp2Usd === 'number' && Number.isFinite(tp2Usd) && tp2Usd > 0 ? tp2Usd : null
    const nextValidSl =
      typeof chartSeries.riskFloorUsd === 'number' &&
      Number.isFinite(chartSeries.riskFloorUsd) &&
      chartSeries.riskFloorUsd > 0
        ? chartSeries.riskFloorUsd
        : typeof slUsd === 'number' && Number.isFinite(slUsd) && slUsd > 0
          ? slUsd
          : null
    const nextValidEntry =
      typeof entryPriceUsd === 'number' &&
      Number.isFinite(entryPriceUsd) &&
      entryPriceUsd > 0 &&
      Math.abs(entryPriceUsd - spotPrice) / spotPrice >= 0.01
        ? entryPriceUsd
        : null

    const clampZone = (p: number) => Math.max(spotPrice * 0.55, Math.min(spotPrice * 1.75, p))
    const clampEntry = (p: number) => Math.max(spotPrice * 0.45, Math.min(spotPrice * 1.75, p))
    const lows = validCandles.map((c) => Math.min(c.low, c.close))
    const highs = validCandles.map((c) => Math.max(c.high, c.close))
    const rawMin = Math.min(
      ...lows,
      spotPrice,
      ...(nextValidSl !== null ? [clampZone(nextValidSl)] : []),
      ...(chartSeries.buyZone ? [clampZone(chartSeries.buyZone.low)] : []),
      ...(nextValidEntry !== null ? [clampEntry(nextValidEntry)] : []),
    )
    const rawMax = Math.max(
      ...highs,
      spotPrice,
      ...(nextValidTp1 !== null ? [clampZone(nextValidTp1)] : []),
      ...(nextValidTp2 !== null ? [clampZone(nextValidTp2)] : []),
      ...(nextValidEntry !== null ? [clampEntry(nextValidEntry)] : []),
    )
    const computedMin = rawMin * 0.94
    const computedMax = rawMax * 1.06
    const widthAvail = Math.max(40, chartWidth - PAD_HORIZONTAL * 2)

    const points = validCandles.map((candle, idx) => {
      const x =
        validCandles.length === 1
          ? PAD_HORIZONTAL + widthAvail / 2
          : PAD_HORIZONTAL + (idx / (validCandles.length - 1)) * widthAvail
      const y = priceToPlotY(candle.close, computedMin, computedMax)
      return { x, y, candle }
    })

    const { linePath: lp, areaPath: ap } = buildSmoothChartPaths(points, PLOT_TOP + PLOT_HEIGHT)
    const computedSpotY = priceToPlotY(spotPrice, computedMin, computedMax)
    const computedTargetY = priceToPlotY(
      effectiveTarget > 0 ? effectiveTarget : spotPrice * 1.08,
      computedMin,
      computedMax,
    )
    const computedEntryY =
      nextValidEntry !== null ? priceToPlotY(nextValidEntry, computedMin, computedMax) : null
    const last = points[points.length - 1]

    const stepWidth =
      validCandles.length > 1 ? widthAvail / Math.max(1, validCandles.length - 1) : 16
    const barWidth = Math.max(2, Math.min(10, stepWidth * 0.62))

    const computedCandleBars = validCandles.map((c, idx) => {
      const x = points[idx].x
      const wickTop = priceToPlotY(c.high, computedMin, computedMax)
      const wickBottom = priceToPlotY(c.low, computedMin, computedMax)
      const openY = priceToPlotY(c.open, computedMin, computedMax)
      const closeY = priceToPlotY(c.close, computedMin, computedMax)
      const bodyTop = Math.min(openY, closeY)
      const bodyHeight = Math.max(1.5, Math.abs(closeY - openY))
      return {
        x,
        width: barWidth,
        wickTop,
        wickBottom,
        bodyTop,
        bodyHeight,
        isUp: c.close >= c.open,
      }
    })

    const computedVolumeBars = validCandles.map((c, idx) => {
      const vol = chartSeries.volumes[idx] ?? 0
      const ratio = chartSeries.maxVolume > 0 ? Math.max(0, Math.min(1, vol / chartSeries.maxVolume)) : 0
      const height = Math.max(2, ratio * VOLUME_HEIGHT)
      return {
        x: points[idx].x - barWidth / 2,
        y: VOLUME_TOP + VOLUME_HEIGHT - height,
        width: barWidth,
        height,
        isUp: c.close >= c.open,
      }
    })

    let nextTpZoneRect: { y: number; height: number } | null = null
    if (nextValidTp1 !== null) {
      const tpHighPrice = Math.max(nextValidTp1, nextValidTp2 ?? nextValidTp1 * 1.03)
      const tp1Y = priceToPlotY(nextValidTp1, computedMin, computedMax)
      const tp2Y = priceToPlotY(tpHighPrice, computedMin, computedMax)
      const topY = Math.min(tp1Y, tp2Y)
      const height = Math.max(12, Math.abs(tp1Y - tp2Y))
      nextTpZoneRect = { y: topY, height }
    }

    let nextSlZoneRect: { y: number; height: number } | null = null
    if (nextValidSl !== null) {
      const slY = priceToPlotY(nextValidSl, computedMin, computedMax)
      const bottomY = PLOT_TOP + PLOT_HEIGHT
      const rectY = Math.min(slY, bottomY - 12)
      const height = Math.max(12, bottomY - rectY)
      nextSlZoneRect = { y: rectY, height }
    }

    let nextBuyZoneRect: { y: number; height: number } | null = null
    if (
      chartSeries.buyZone &&
      (verdict === 'STRONG_BUY' || verdict === 'BUY' || verdict === undefined)
    ) {
      const topY = priceToPlotY(chartSeries.buyZone.high, computedMin, computedMax)
      const botY = priceToPlotY(chartSeries.buyZone.low, computedMin, computedMax)
      nextBuyZoneRect = {
        y: Math.min(topY, botY),
        height: Math.max(10, Math.abs(botY - topY)),
      }
    }

    const fastCoords: { x: number; y: number }[] = []
    const slowCoords: { x: number; y: number }[] = []
    chartSeries.fastTrendLine.forEach((v, idx) => {
      if (v !== null && Number.isFinite(v) && points[idx]) {
        fastCoords.push({ x: points[idx].x, y: priceToPlotY(v, computedMin, computedMax) })
      }
    })
    chartSeries.slowTrendLine.forEach((v, idx) => {
      if (v !== null && Number.isFinite(v) && points[idx]) {
        slowCoords.push({ x: points[idx].x, y: priceToPlotY(v, computedMin, computedMax) })
      }
    })

    const computedSupportYs = chartSeries.supportLevels.map((lvl) =>
      priceToPlotY(lvl, computedMin, computedMax),
    )
    const computedResistanceYs = chartSeries.resistanceLevels.map((lvl) =>
      priceToPlotY(lvl, computedMin, computedMax),
    )

    const computedSignalDots = chartSeries.historicalSignals.map((sig) => {
      let bestIdx = 0
      let bestDiff = Infinity
      for (let i = 0; i < validCandles.length; i += 1) {
        const diff = Math.abs(validCandles[i].timestamp - sig.timestamp)
        if (diff < bestDiff) {
          bestDiff = diff
          bestIdx = i
        }
      }
      return {
        x: points[bestIdx]?.x ?? PAD_HORIZONTAL + widthAvail / 2,
        y: priceToPlotY(sig.priceUsd, computedMin, computedMax),
        kind: sig.kind,
      }
    })

    return {
      minBound: computedMin,
      maxBound: computedMax,
      spotY: computedSpotY,
      propTargetY: computedTargetY,
      entryY: computedEntryY,
      linePath: lp,
      areaPath: ap,
      lastPoint: last ? { x: last.x, y: last.y } : null,
      candleBars: computedCandleBars,
      volumeBars: computedVolumeBars,
      tpZoneRect: nextTpZoneRect,
      slZoneRect: nextSlZoneRect,
      buyZoneRect: nextBuyZoneRect,
      fastLinePath: buildPolylinePath(fastCoords),
      slowLinePath: buildPolylinePath(slowCoords),
      supportYs: computedSupportYs,
      resistanceYs: computedResistanceYs,
      signalDots: computedSignalDots,
      validEntry: nextValidEntry,
      usableWidth: widthAvail,
      candleXs: points.map((p) => p.x),
    }
  }, [
    chartSeries,
    chartWidth,
    effectiveTarget,
    entryPriceUsd,
    hasCandles,
    slUsd,
    spotPrice,
    tp1Usd,
    tp2Usd,
    validCandles,
    verdict,
  ])

  const targetY = useSharedValue(propTargetY)
  const dragStartY = useSharedValue(propTargetY)
  const isDragging = useSharedValue(0)
  const spotYSv = useSharedValue(spotY)
  const minBoundSv = useSharedValue(minBound)
  const maxBoundSv = useSharedValue(maxBound)
  const lastCommittedPriceSv = useSharedValue(effectiveTarget)
  const livePulseSv = useSharedValue(0)
  const scrubXSv = useSharedValue(0)
  const isScrubbingSv = useSharedValue(0)
  const activeScrubIdxSv = useSharedValue(-1)
  const countSv = useSharedValue(validCandles.length)
  const chartWidthSv = useSharedValue(chartWidth)
  const candleXsSv = useSharedValue<number[]>(candleXs)

  useEffect(() => {
    if (reducedMotion) {
      livePulseSv.set(0)
      return
    }
    livePulseSv.set(0)
    livePulseSv.set(
      withRepeat(
        withTiming(1, {
          duration: 1600,
          easing: Easing.bezier(0.23, 1, 0.32, 1),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        false,
      ),
    )
  }, [livePulseSv, reducedMotion])

  useEffect(() => {
    spotYSv.set(spotY)
    minBoundSv.set(minBound)
    maxBoundSv.set(maxBound)
    lastCommittedPriceSv.set(effectiveTarget)
    countSv.set(validCandles.length)
    chartWidthSv.set(chartWidth)
    candleXsSv.set(candleXs)
    if (isDragging.get() === 0) {
      targetY.set(withSpring(propTargetY, TARGET_SPRING_CONFIG))
    }
  }, [
    candleXs,
    candleXsSv,
    chartWidth,
    chartWidthSv,
    countSv,
    effectiveTarget,
    isDragging,
    lastCommittedPriceSv,
    maxBound,
    maxBoundSv,
    minBound,
    minBoundSv,
    propTargetY,
    spotY,
    spotYSv,
    targetY,
    validCandles.length,
  ])

  const handleCommitTargetY = useCallback(
    (nextPrice: number) => {
      const rounded = roundTargetPrice(nextPrice)
      if (rounded <= 0) {
        return
      }
      setDragOverride({ baseProp: targetPriceUsd, value: rounded })
      onTargetPriceChange(rounded)
    },
    [onTargetPriceChange, targetPriceUsd],
  )

  const handleDragCommitHaptic = useCallback(() => {
    void triggerSelectionHaptic()
  }, [])

  const handleScrubChange = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= validCandles.length) {
        return
      }
      setScrubState({ timeframe, index: idx })
    },
    [timeframe, validCandles.length],
  )

  const handleClearScrub = useCallback(() => {
    setScrubState(null)
  }, [])

  const combinedGesture = useMemo(() => {
    // Create horizontal scrub Pan FIRST so targetPanGesture remains the last Pan instance
    let scrubPan = Gesture.Pan()
      .activeOffsetX([-6, 6])
      .failOffsetY([-24, 24])
      .onBegin((event) => {
        'worklet'
        const count = countSv.get()
        if (count <= 0) return
        const w = Math.max(1, chartWidthSv.get())
        const clampedX = Math.max(0, Math.min(w, event.x))
        const rawIdx = count === 1 ? 0 : Math.round((clampedX / w) * (count - 1))
        const nextIdx = Math.max(0, Math.min(count - 1, rawIdx))
        const xs = candleXsSv.get()
        scrubXSv.set(nextIdx < xs.length ? xs[nextIdx] : clampedX)
        isScrubbingSv.set(1)
        if (nextIdx !== activeScrubIdxSv.get()) {
          activeScrubIdxSv.set(nextIdx)
          scheduleOnRN(handleScrubChange, nextIdx)
        }
      })
      .onUpdate((event) => {
        'worklet'
        const count = countSv.get()
        if (count <= 0) return
        const w = Math.max(1, chartWidthSv.get())
        const clampedX = Math.max(0, Math.min(w, event.x))
        const rawIdx = count === 1 ? 0 : Math.round((clampedX / w) * (count - 1))
        const nextIdx = Math.max(0, Math.min(count - 1, rawIdx))
        const xs = candleXsSv.get()
        scrubXSv.set(nextIdx < xs.length ? xs[nextIdx] : clampedX)
        isScrubbingSv.set(1)
        if (nextIdx !== activeScrubIdxSv.get()) {
          activeScrubIdxSv.set(nextIdx)
          scheduleOnRN(handleScrubChange, nextIdx)
        }
      })
      .onEnd(() => {
        'worklet'
        isScrubbingSv.set(0)
        activeScrubIdxSv.set(-1)
        scheduleOnRN(handleClearScrub)
      })
      .onFinalize(() => {
        'worklet'
        if (isScrubbingSv.get() !== 0 || activeScrubIdxSv.get() !== -1) {
          isScrubbingSv.set(0)
          activeScrubIdxSv.set(-1)
          scheduleOnRN(handleClearScrub)
        }
      })

    let targetPan = Gesture.Pan()
      .activeOffsetY([-4, 4])
      .failOffsetX([-28, 28])
      .onBegin(() => {
        'worklet'
        isDragging.set(1)
        dragStartY.set(targetY.get())
      })
      .onUpdate((event) => {
        'worklet'
        const nextY = Math.max(
          PLOT_TOP,
          Math.min(PLOT_TOP + PLOT_HEIGHT, dragStartY.get() + event.translationY),
        )
        targetY.set(nextY)
        const minB = minBoundSv.get()
        const maxB = maxBoundSv.get()
        const nextPrice = plotYToPrice(nextY, minB, maxB)
        const minDelta = Math.max(1e-18, Math.abs(maxB - minB) * 0.004)
        if (Math.abs(nextPrice - lastCommittedPriceSv.get()) >= minDelta) {
          lastCommittedPriceSv.set(nextPrice)
          scheduleOnRN(handleCommitTargetY, nextPrice)
        }
      })
      .onEnd(() => {
        'worklet'
        const finalY = targetY.get()
        const finalPrice = plotYToPrice(finalY, minBoundSv.get(), maxBoundSv.get())
        isDragging.set(0)
        if (finalPrice !== lastCommittedPriceSv.get()) {
          lastCommittedPriceSv.set(finalPrice)
          scheduleOnRN(handleCommitTargetY, finalPrice)
        }
        scheduleOnRN(handleDragCommitHaptic)
      })
      .onFinalize(() => {
        'worklet'
        isDragging.set(0)
      })

    if (outerPanRef) {
      scrubPan = scrubPan.blocksExternalGesture(outerPanRef)
      targetPan = targetPan.blocksExternalGesture(outerPanRef)
    }

    return Gesture.Race(targetPan, scrubPan)
  }, [
    activeScrubIdxSv,
    candleXsSv,
    chartWidthSv,
    countSv,
    dragStartY,
    handleClearScrub,
    handleCommitTargetY,
    handleDragCommitHaptic,
    handleScrubChange,
    isDragging,
    isScrubbingSv,
    lastCommittedPriceSv,
    maxBoundSv,
    minBoundSv,
    outerPanRef,
    scrubXSv,
    targetY,
  ])

  const shadedBandStyle = useAnimatedStyle(() => {
    const currentTargetY = targetY.get()
    const currentSpotY = spotYSv.get()
    const topY = Math.min(currentTargetY, currentSpotY)
    const bandHeight = Math.max(2, Math.abs(currentTargetY - currentSpotY))
    const isTakeProfit = currentTargetY <= currentSpotY
    return {
      transform: [{ translateY: topY }],
      height: bandHeight,
      backgroundColor: isTakeProfit
        ? 'rgba(22, 163, 74, 0.12)'
        : 'rgba(14, 165, 233, 0.12)',
    }
  })

  const railAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: targetY.get() - RAIL_HEIGHT / 2 }],
  }))

  const crosshairAnimatedStyle = useAnimatedStyle(() => ({
    opacity: isScrubbingSv.get(),
    transform: [{ translateX: scrubXSv.get() }],
  }))

  const livePulseAnimatedStyle = useAnimatedStyle(() => {
    const p = livePulseSv.get()
    return {
      opacity: reducedMotion ? 0.45 : 0.65 * (1 - p),
      transform: [{ scale: reducedMotion ? 1 : 0.8 + p * 1.35 }],
    }
  })

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && Math.abs(nextWidth - chartWidth) > 1) {
      chartWidthSv.set(nextWidth)
      setChartWidth(nextWidth)
    }
  }

  const handlePresetPress = (multiplier: number) => {
    if (spotPrice <= 0) {
      return
    }
    const nextPrice = roundTargetPrice(spotPrice * multiplier)
    setDragOverride({ baseProp: targetPriceUsd, value: nextPrice })
    onTargetPriceChange(nextPrice)
    void triggerSelectionHaptic()
  }

  if (loading && !hasCandles) {
    return (
      <View testID={testID} style={styles.stateCard}>
        <ActivityIndicator testID="target-chart-loading" size="small" color={SUNLIT_COLORS.accent} />
        <Text style={styles.stateTitle}>Loading chart...</Text>
      </View>
    )
  }

  if (errorMessage && !hasCandles) {
    return (
      <View testID={testID} style={styles.stateCard}>
        <Text style={styles.errorText}>{errorMessage}</Text>
        {onRetry ? (
          <SpringPressable
            testID="target-chart-retry-btn"
            haptic={false}
            accessibilityRole="button"
            onPress={onRetry}
            style={styles.retryPill}
          >
            <Ionicons name="refresh" size={14} color={SUNLIT_COLORS.accent} />
            <Text style={styles.retryLabel}>Retry</Text>
          </SpringPressable>
        ) : null}
      </View>
    )
  }

  if (!hasCandles || spotPrice <= 0) {
    return (
      <View testID={testID} style={styles.stateCard}>
        <Text testID="target-chart-empty" style={styles.stateTitle}>
          Chart unavailable
        </Text>
      </View>
    )
  }

  const isAboveOrEqual = effectiveTarget >= spotPrice
  const readoutText = isAboveOrEqual
    ? `Alert target ${formatUsd(effectiveTarget)}`
    : `Safety floor ${formatUsd(effectiveTarget)}`

  const scrubbedCandle =
    scrubIndex !== null && validCandles[scrubIndex] ? validCandles[scrubIndex] : null

  const badgeMaxWidth = Math.max(110, Math.round(usableWidth * 0.56))
  let entryLabelTop =
    entryY !== null ? Math.max(PLOT_TOP, Math.min(PLOT_TOP + PLOT_HEIGHT - 20, entryY - 9)) : PLOT_TOP
  if (entryY !== null) {
    const targetRailTop = Math.max(
      PLOT_TOP,
      Math.min(PLOT_TOP + PLOT_HEIGHT - 20, propTargetY - 9),
    )
    if (Math.abs(entryLabelTop - targetRailTop) < 22) {
      const preferDown = entryLabelTop >= targetRailTop
      const downCandidate = targetRailTop + 22
      const upCandidate = targetRailTop - 22
      if (preferDown && downCandidate <= PLOT_TOP + PLOT_HEIGHT - 20) {
        entryLabelTop = downCandidate
      } else if (upCandidate >= PLOT_TOP) {
        entryLabelTop = upCandidate
      } else {
        entryLabelTop = Math.max(PLOT_TOP, Math.min(PLOT_TOP + PLOT_HEIGHT - 20, downCandidate))
      }
    }
  }

  const railColor = isAboveOrEqual ? SUNLIT_COLORS.safe : SKY_BLUE
  const railTextColor = isAboveOrEqual ? SUNLIT_COLORS.safeFg : SKY_BLUE_DARK
  const curveColor =
    validCandles[validCandles.length - 1].close >= validCandles[0].close
      ? SUNLIT_COLORS.safe
      : SUNLIT_COLORS.danger

  return (
    <View testID={testID} style={styles.root}>
      {/* Chart Controls: 24H / 7D / 30D + Candles/Line + Overlays */}
      <View style={styles.toolbarRow}>
        <View style={styles.segmentGroup}>
          {TIMEFRAME_OPTIONS.map((tf) => {
            const active = timeframe === tf
            return (
              <SpringPressable
                key={tf}
                testID={`chart-tf-${tf}`}
                haptic={false}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setTimeframe(tf)
                  setScrubState(null)
                }}
                style={[styles.tfPill, active ? styles.tfPillActive : undefined]}
              >
                <Text style={[styles.tfPillText, active ? styles.tfPillTextActive : undefined]}>
                  {tf}
                </Text>
              </SpringPressable>
            )
          })}
        </View>

        <View style={styles.segmentGroup}>
          <SpringPressable
            testID="chart-mode-candles"
            haptic={false}
            accessibilityRole="button"
            accessibilityState={{ selected: chartMode === 'candles' }}
            onPress={() => setChartMode('candles')}
            style={[styles.tfPill, chartMode === 'candles' ? styles.tfPillActive : undefined]}
          >
            <Text
              style={[
                styles.tfPillText,
                chartMode === 'candles' ? styles.tfPillTextActive : undefined,
              ]}
            >
              Candles
            </Text>
          </SpringPressable>
          <SpringPressable
            testID="chart-mode-line"
            haptic={false}
            accessibilityRole="button"
            accessibilityState={{ selected: chartMode === 'line' }}
            onPress={() => setChartMode('line')}
            style={[styles.tfPill, chartMode === 'line' ? styles.tfPillActive : undefined]}
          >
            <Text
              style={[
                styles.tfPillText,
                chartMode === 'line' ? styles.tfPillTextActive : undefined,
              ]}
            >
              Line
            </Text>
          </SpringPressable>
          <SpringPressable
            testID="chart-overlays-toggle"
            haptic={false}
            accessibilityRole="button"
            accessibilityState={{ selected: overlaysEnabled }}
            onPress={() => setOverlaysEnabled((prev) => !prev)}
            style={[styles.tfPill, overlaysEnabled ? styles.tfPillActive : undefined]}
          >
            <Text style={[styles.tfPillText, overlaysEnabled ? styles.tfPillTextActive : undefined]}>
              Overlays
            </Text>
          </SpringPressable>
        </View>
      </View>

      {scrubbedCandle ? (
        <View testID="chart-ohlcv-readout" style={[styles.readoutPill, styles.readoutPillScrub]}>
          <Text style={styles.scrubReadoutText} numberOfLines={1}>
            {`O ${formatUsd(scrubbedCandle.open)} · H ${formatUsd(scrubbedCandle.high)} · L ${formatUsd(scrubbedCandle.low)} · C ${formatUsd(scrubbedCandle.close)}`}
          </Text>
        </View>
      ) : (
        <View
          testID="draggable-target-readout"
          style={[
            styles.readoutPill,
            isAboveOrEqual ? styles.readoutPillProfit : styles.readoutPillDip,
          ]}
        >
          <Text
            selectable
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            style={[styles.readoutText, { color: railTextColor }]}
            numberOfLines={1}
          >
            {readoutText}
          </Text>
        </View>
      )}

      <GestureDetector gesture={combinedGesture}>
        <View
          testID="draggable-target-canvas"
          onLayout={handleLayout}
          style={styles.chartCanvas}
        >
          <Animated.View pointerEvents="none" style={[styles.shadedBand, shadedBandStyle]} />

          <Svg width="100%" height={CHART_HEIGHT} viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}>
            <Defs>
              <LinearGradient id="draggableTargetAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={curveColor} stopOpacity="0.18" />
                <Stop offset="1" stopColor={curveColor} stopOpacity="0.01" />
              </LinearGradient>
            </Defs>

            {/* Primary verdict visual bands (clean-by-default: zero colliding floating text) */}
            {buyZoneRect ? (
              <Rect
                testID="chart-buy-zone"
                x={PAD_HORIZONTAL}
                y={buyZoneRect.y}
                width={usableWidth}
                height={buyZoneRect.height}
                rx={4}
                fill="rgba(0, 122, 255, 0.08)"
                stroke="rgba(0, 122, 255, 0.25)"
                strokeWidth={1}
              />
            ) : null}

            {tpZoneRect ? (
              <Rect
                testID="chart-target-zone"
                x={PAD_HORIZONTAL}
                y={tpZoneRect.y}
                width={usableWidth}
                height={tpZoneRect.height}
                rx={4}
                fill="rgba(22, 163, 74, 0.08)"
                stroke="rgba(22, 163, 74, 0.28)"
                strokeWidth={1}
                strokeDasharray="3,3"
              />
            ) : null}

            {slZoneRect ? (
              <Rect
                testID="chart-risk-floor-zone"
                x={PAD_HORIZONTAL}
                y={slZoneRect.y}
                width={usableWidth}
                height={slZoneRect.height}
                rx={4}
                fill="rgba(220, 38, 38, 0.07)"
                stroke="rgba(220, 38, 38, 0.26)"
                strokeWidth={1}
                strokeDasharray="3,3"
              />
            ) : null}

            <Line
              x1={PAD_HORIZONTAL}
              y1={spotY}
              x2={Math.max(PAD_HORIZONTAL + 1, chartWidth - PAD_HORIZONTAL)}
              y2={spotY}
              stroke="rgba(11, 18, 32, 0.20)"
              strokeWidth={1}
              strokeDasharray="4,4"
            />

            {entryY !== null && validEntry !== null ? (
              <Line
                testID="chart-entry-line"
                x1={PAD_HORIZONTAL}
                y1={entryY}
                x2={Math.max(PAD_HORIZONTAL + 1, chartWidth - PAD_HORIZONTAL)}
                y2={entryY}
                stroke="rgba(99, 102, 241, 0.68)"
                strokeWidth={1.4}
                strokeDasharray="5,4"
              />
            ) : null}

            {/* Optional Overlays (OFF by default behind "Overlays" toggle) */}
            {overlaysEnabled ? (
              <G testID="chart-overlays-group">
                {supportYs.map((sy, idx) => (
                  <Line
                    key={`sup-${idx}`}
                    testID={idx === 0 ? 'chart-overlay-sr' : undefined}
                    x1={PAD_HORIZONTAL}
                    y1={sy}
                    x2={Math.max(PAD_HORIZONTAL + 1, chartWidth - PAD_HORIZONTAL)}
                    y2={sy}
                    stroke="rgba(22, 163, 74, 0.45)"
                    strokeWidth={1}
                    strokeDasharray="2,3"
                  />
                ))}
                {resistanceYs.map((ry, idx) => (
                  <Line
                    key={`res-${idx}`}
                    x1={PAD_HORIZONTAL}
                    y1={ry}
                    x2={Math.max(PAD_HORIZONTAL + 1, chartWidth - PAD_HORIZONTAL)}
                    y2={ry}
                    stroke="rgba(220, 38, 38, 0.45)"
                    strokeWidth={1}
                    strokeDasharray="2,3"
                  />
                ))}
                {fastLinePath ? (
                  <Path
                    testID="chart-overlay-trend-lines"
                    d={fastLinePath}
                    fill="none"
                    stroke="#0EA5E9"
                    strokeWidth={1.4}
                  />
                ) : null}
                {slowLinePath ? (
                  <Path
                    d={slowLinePath}
                    fill="none"
                    stroke="#D97706"
                    strokeWidth={1.4}
                  />
                ) : null}
                {signalDots.map((sig, idx) => (
                  <Circle
                    key={`sig-${idx}`}
                    testID={idx === 0 ? 'chart-overlay-signals' : undefined}
                    cx={sig.x}
                    cy={sig.y}
                    r={4}
                    fill={sig.kind === 'buy' ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger}
                    stroke="#FFFFFF"
                    strokeWidth={1.2}
                  />
                ))}
              </G>
            ) : null}

            {/* Price Series: Candlestick (default) or Line */}
            {chartMode === 'candles' ? (
              <G testID="chart-candlesticks">
                {candleBars.map((bar, idx) => {
                  const fill = bar.isUp ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger
                  return (
                    <G key={`candle-${idx}`}>
                      <Line
                        x1={bar.x}
                        y1={bar.wickTop}
                        x2={bar.x}
                        y2={bar.wickBottom}
                        stroke={fill}
                        strokeWidth={1.2}
                      />
                      <Rect
                        x={bar.x - bar.width / 2}
                        y={bar.bodyTop}
                        width={bar.width}
                        height={bar.bodyHeight}
                        rx={1}
                        fill={fill}
                      />
                    </G>
                  )
                })}
              </G>
            ) : (
              <G testID="chart-line-series">
                {areaPath ? <Path d={areaPath} fill="url(#draggableTargetAreaGrad)" /> : null}
                {linePath ? (
                  <Path
                    d={linePath}
                    fill="none"
                    stroke={curveColor}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}
              </G>
            )}

            {/* Compact Volume Bars */}
            <G testID="chart-volume-bars">
              {volumeBars.map((vbar, idx) => (
                <Rect
                  key={`vol-${idx}`}
                  x={vbar.x}
                  y={vbar.y}
                  width={vbar.width}
                  height={vbar.height}
                  rx={1}
                  fill={vbar.isUp ? 'rgba(22, 163, 74, 0.28)' : 'rgba(220, 38, 38, 0.28)'}
                />
              ))}
            </G>

            {lastPoint ? (
              <Circle
                testID="chart-live-price-dot"
                cx={lastPoint.x}
                cy={lastPoint.y}
                r={4}
                fill={curveColor}
                stroke="#FFFFFF"
                strokeWidth={1.6}
              />
            ) : null}
          </Svg>

          {entryY !== null && validEntry !== null ? (
            <View
              pointerEvents="none"
              testID="chart-entry-label"
              style={[
                styles.entryBadge,
                { top: entryLabelTop, maxWidth: badgeMaxWidth },
              ]}
            >
              <Text style={styles.entryBadgeText} numberOfLines={1}>
                {`Entry ${formatUsd(validEntry)}`}
              </Text>
            </View>
          ) : null}

          {lastPoint ? (
            <Animated.View
              pointerEvents="none"
              testID="chart-live-pulse-ring"
              style={[
                styles.livePulseRing,
                {
                  left: lastPoint.x - 10,
                  top: lastPoint.y - 10,
                  borderColor: curveColor,
                },
                livePulseAnimatedStyle,
              ]}
            />
          ) : null}

          <View
            pointerEvents="none"
            testID="chart-now-label"
            style={[
              styles.nowBadge,
              {
                top: Math.max(PLOT_TOP, Math.min(PLOT_TOP + PLOT_HEIGHT - 20, spotY - 9)),
              },
            ]}
          >
            <Text style={styles.nowBadgeText} numberOfLines={1}>
              Now
            </Text>
          </View>

          <Animated.View
            pointerEvents="none"
            style={[styles.crosshairHairline, crosshairAnimatedStyle]}
          />

          <Animated.View
            testID="draggable-target-rail"
            pointerEvents="none"
            style={[styles.railOverlay, railAnimatedStyle]}
          >
            <View style={[styles.railLine, { backgroundColor: railColor }]} />

            <View
              testID="draggable-target-handle"
              style={[styles.dragHandle, { borderColor: railColor }]}
            >
              <View style={[styles.handleGripBar, { backgroundColor: railColor }]} />
              <View style={[styles.handleGripBar, { backgroundColor: railColor }]} />
            </View>
          </Animated.View>
        </View>
      </GestureDetector>

      <View testID="draggable-target-legend" style={styles.legendRow}>
        <Text style={styles.legendText}>
          {validEntry !== null
            ? '● Now · ○ Alert target · ┈ Entry · Scrub to inspect'
            : '● Now · ○ Alert target · Scrub to inspect'}
        </Text>
      </View>

      <View style={styles.presetsRow}>
        {PRESET_CHIPS.map((preset) => {
          const presetPrice = roundTargetPrice(spotPrice * preset.multiplier)
          const isSelected =
            presetPrice > 0 && Math.abs(effectiveTarget - presetPrice) / presetPrice < 0.005
          return (
            <SpringPressable
              key={preset.id}
              testID={preset.testID}
              haptic={false}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => handlePresetPress(preset.multiplier)}
              style={[
                styles.presetChip,
                isSelected
                  ? preset.isDip
                    ? styles.presetChipDipActive
                    : styles.presetChipProfitActive
                  : undefined,
              ]}
            >
              <Text
                style={[
                  styles.presetLabel,
                  isSelected
                    ? { color: preset.isDip ? SKY_BLUE_DARK : SUNLIT_COLORS.safeFg }
                    : undefined,
                ]}
              >
                {preset.label}
              </Text>
            </SpringPressable>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    gap: 8,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  segmentGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tfPill: {
    minHeight: 26,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tfPillActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.34)',
  },
  tfPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  tfPillTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  readoutPill: {
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  readoutPillProfit: {
    backgroundColor: 'rgba(220, 252, 231, 0.48)',
    borderColor: 'rgba(22, 163, 74, 0.22)',
  },
  readoutPillDip: {
    backgroundColor: 'rgba(224, 242, 254, 0.56)',
    borderColor: 'rgba(14, 165, 233, 0.24)',
  },
  readoutPillScrub: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.border,
  },
  readoutText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    ...TABULAR_NUMS_STYLE,
  },
  scrubReadoutText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  chartCanvas: {
    width: '100%',
    height: CHART_HEIGHT,
    position: 'relative',
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    overflow: 'hidden',
  },
  shadedBand: {
    position: 'absolute',
    top: 0,
    left: PAD_HORIZONTAL,
    right: PAD_HORIZONTAL,
    borderRadius: 4,
  },
  crosshairHairline: {
    position: 'absolute',
    top: PLOT_TOP,
    bottom: 8,
    left: 0,
    width: 1,
    backgroundColor: 'rgba(11, 18, 32, 0.28)',
  },
  entryBadge: {
    position: 'absolute',
    left: PAD_HORIZONTAL + 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
    backgroundColor: 'rgba(238, 242, 255, 0.88)',
    borderColor: 'rgba(99, 102, 241, 0.34)',
  },
  entryBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#4338CA',
    ...TABULAR_NUMS_STYLE,
  },
  livePulseRing: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
  },
  nowBadge: {
    position: 'absolute',
    right: PAD_HORIZONTAL + 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderColor: SUNLIT_COLORS.border,
  },
  nowBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  legendRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  legendText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  railOverlay: {
    position: 'absolute',
    top: 0,
    left: PAD_HORIZONTAL,
    right: PAD_HORIZONTAL,
    height: RAIL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  railLine: {
    flex: 1,
    height: 2,
    opacity: 0.85,
  },
  dragHandle: {
    width: RAIL_HEIGHT,
    height: RAIL_HEIGHT,
    borderRadius: RAIL_HEIGHT / 2,
    borderWidth: 2,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  handleGripBar: {
    width: 10,
    height: 2,
    borderRadius: 1,
  },
  presetsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  presetChip: {
    flex: 1,
    minHeight: 36,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  presetChipProfitActive: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.42)',
  },
  presetChipDipActive: {
    backgroundColor: '#E0F2FE',
    borderColor: 'rgba(14, 165, 233, 0.45)',
  },
  presetLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  stateCard: {
    minHeight: 160,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 20,
    gap: 10,
  },
  stateTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
    textAlign: 'center',
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  retryLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
})
