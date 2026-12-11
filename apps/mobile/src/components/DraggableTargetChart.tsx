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
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { buildSmoothChartPaths } from '@/src/components/InteractivePriceChart'
import { SpringPressable } from '@/src/components/SpringPressable'
import { useOuterSwipeRef } from '@/src/components/SwipeTabWrapper'
import { triggerSelectionHaptic } from '@/src/services/haptics'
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
  currentPriceUsd: number | null
  targetPriceUsd: number | null
  exit1kSlippagePct: number | null
  onTargetPriceChange: (priceUsd: number) => void
  tp1Usd?: number | null
  tp2Usd?: number | null
  slUsd?: number | null
  entryPriceUsd?: number | null
  loading?: boolean
  errorMessage?: string | null
  onRetry?: () => void
  testID?: string
}

const CHART_HEIGHT = 200
const PLOT_TOP = 16
const PLOT_BOTTOM = 16
const PLOT_HEIGHT = CHART_HEIGHT - PLOT_TOP - PLOT_BOTTOM
const PAD_HORIZONTAL = 6
const RAIL_HEIGHT = 28

const SKY_BLUE = '#0EA5E9'
const SKY_BLUE_DARK = '#0369A1'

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

export function DraggableTargetChart({
  symbol,
  candles,
  currentPriceUsd,
  targetPriceUsd,
  exit1kSlippagePct,
  onTargetPriceChange,
  tp1Usd = null,
  tp2Usd = null,
  slUsd = null,
  entryPriceUsd = null,
  loading = false,
  errorMessage = null,
  onRetry,
  testID = 'draggable-target-chart',
}: DraggableTargetChartProps) {
  const outerPanRef = useOuterSwipeRef()
  const reducedMotion = useReducedMotion()
  const [chartWidth, setChartWidth] = useState(320)
  const [dragOverride, setDragOverride] = useState<{
    baseProp: number | null
    value: number
  } | null>(null)

  const validCandles = useMemo(
    () =>
      candles
        .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
        .slice(-24),
    [candles],
  )

  const hasCandles = validCandles.length > 0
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
    tpZoneRect,
    slZoneRect,
    validTp1,
    validTp2,
    validSl,
    validEntry,
    usableWidth,
  } = useMemo(() => {
    if (!hasCandles || spotPrice <= 0) {
      return {
        minBound: 0,
        maxBound: 1,
        spotY: CHART_HEIGHT / 2,
        propTargetY: CHART_HEIGHT / 2,
        entryY: null as number | null,
        linePath: '',
        areaPath: '',
        lastPoint: null as { x: number; y: number } | null,
        tpZoneRect: null as { y: number; height: number } | null,
        slZoneRect: null as { y: number; height: number } | null,
        validTp1: null as number | null,
        validTp2: null as number | null,
        validSl: null as number | null,
        validEntry: null as number | null,
        usableWidth: Math.max(40, chartWidth - PAD_HORIZONTAL * 2),
      }
    }

    const nextValidTp1 =
      typeof tp1Usd === 'number' && Number.isFinite(tp1Usd) && tp1Usd > 0 ? tp1Usd : null
    const nextValidTp2 =
      typeof tp2Usd === 'number' && Number.isFinite(tp2Usd) && tp2Usd > 0 ? tp2Usd : null
    const nextValidSl =
      typeof slUsd === 'number' && Number.isFinite(slUsd) && slUsd > 0 ? slUsd : null
    const nextValidEntry =
      typeof entryPriceUsd === 'number' &&
      Number.isFinite(entryPriceUsd) &&
      entryPriceUsd > 0 &&
      Math.abs(entryPriceUsd - spotPrice) / spotPrice >= 0.01
        ? entryPriceUsd
        : null

    const clampZone = (p: number) => Math.max(spotPrice * 0.55, Math.min(spotPrice * 1.75, p))
    const clampEntry = (p: number) => Math.max(spotPrice * 0.45, Math.min(spotPrice * 1.75, p))
    const closes = validCandles.map((c) => c.close)
    const rawMin = Math.min(
      ...closes,
      spotPrice,
      ...(nextValidSl !== null ? [clampZone(nextValidSl)] : []),
      ...(nextValidEntry !== null ? [clampEntry(nextValidEntry)] : []),
    )
    const rawMax = Math.max(
      ...closes,
      spotPrice,
      ...(nextValidTp1 !== null ? [clampZone(nextValidTp1)] : []),
      ...(nextValidTp2 !== null ? [clampZone(nextValidTp2)] : []),
      ...(nextValidEntry !== null ? [clampEntry(nextValidEntry)] : []),
    )
    const computedMin = rawMin * 0.85
    const computedMax = rawMax * 1.15
    const widthAvail = Math.max(40, chartWidth - PAD_HORIZONTAL * 2)

    const points = validCandles.map((candle, idx) => {
      const x =
        validCandles.length === 1
          ? PAD_HORIZONTAL + widthAvail / 2
          : PAD_HORIZONTAL + (idx / (validCandles.length - 1)) * widthAvail
      const y = priceToPlotY(candle.close, computedMin, computedMax)
      return { x, y, candle }
    })

    const { linePath: lp, areaPath: ap } = buildSmoothChartPaths(points, CHART_HEIGHT)
    const computedSpotY = priceToPlotY(spotPrice, computedMin, computedMax)
    const computedTargetY = priceToPlotY(
      effectiveTarget > 0 ? effectiveTarget : spotPrice * 1.08,
      computedMin,
      computedMax,
    )
    const computedEntryY =
      nextValidEntry !== null ? priceToPlotY(nextValidEntry, computedMin, computedMax) : null
    const last = points[points.length - 1]

    let nextTpZoneRect: { y: number; height: number } | null = null
    if (nextValidTp1 !== null) {
      const tpHighPrice = Math.max(nextValidTp1, nextValidTp2 ?? nextValidTp1 * 1.04)
      const tp1Y = priceToPlotY(nextValidTp1, computedMin, computedMax)
      const tp2Y = priceToPlotY(tpHighPrice, computedMin, computedMax)
      const topY = Math.min(tp1Y, tp2Y)
      const height = Math.max(16, Math.abs(tp1Y - tp2Y))
      nextTpZoneRect = { y: topY, height }
    }

    let nextSlZoneRect: { y: number; height: number } | null = null
    if (nextValidSl !== null) {
      const slY = priceToPlotY(nextValidSl, computedMin, computedMax)
      const bottomY = PLOT_TOP + PLOT_HEIGHT
      const rectY = Math.min(slY, bottomY - 16)
      const height = Math.max(16, bottomY - rectY)
      nextSlZoneRect = { y: rectY, height }
    }

    return {
      minBound: computedMin,
      maxBound: computedMax,
      spotY: computedSpotY,
      propTargetY: computedTargetY,
      entryY: computedEntryY,
      linePath: lp,
      areaPath: ap,
      lastPoint: last ? { x: last.x, y: last.y } : null,
      tpZoneRect: nextTpZoneRect,
      slZoneRect: nextSlZoneRect,
      validTp1: nextValidTp1,
      validTp2: nextValidTp2,
      validSl: nextValidSl,
      validEntry: nextValidEntry,
      usableWidth: widthAvail,
    }
  }, [
    chartWidth,
    effectiveTarget,
    entryPriceUsd,
    hasCandles,
    slUsd,
    spotPrice,
    tp1Usd,
    tp2Usd,
    validCandles,
  ])

  const targetY = useSharedValue(propTargetY)
  const dragStartY = useSharedValue(propTargetY)
  const isDragging = useSharedValue(0)
  const spotYSv = useSharedValue(spotY)
  const minBoundSv = useSharedValue(minBound)
  const maxBoundSv = useSharedValue(maxBound)
  const lastCommittedPriceSv = useSharedValue(effectiveTarget)
  const livePulseSv = useSharedValue(0)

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
    if (isDragging.get() === 0) {
      targetY.set(withSpring(propTargetY, TARGET_SPRING_CONFIG))
    }
  }, [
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

  const panGesture = useMemo(() => {
    let gesture = Gesture.Pan()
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
      gesture = gesture.blocksExternalGesture(outerPanRef)
    }

    return gesture
  }, [
    dragStartY,
    handleCommitTargetY,
    handleDragCommitHaptic,
    isDragging,
    lastCommittedPriceSv,
    maxBoundSv,
    minBoundSv,
    outerPanRef,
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
        ? 'rgba(22, 163, 74, 0.14)'
        : 'rgba(14, 165, 233, 0.14)',
    }
  })

  const railAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: targetY.get() - RAIL_HEIGHT / 2 }],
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
  const deltaPct = ((effectiveTarget - spotPrice) / spotPrice) * 100
  const hasSlip = exit1kSlippagePct !== null && Number.isFinite(exit1kSlippagePct)
  const clampedSlip = hasSlip ? Math.max(0, exit1kSlippagePct) : null
  const keepEst =
    clampedSlip !== null ? (effectiveTarget / spotPrice) * 1000 * (1 - clampedSlip / 100) : null

  const readoutText = isAboveOrEqual
    ? keepEst !== null
      ? `Sell target ${formatUsd(effectiveTarget)} (+${deltaPct.toFixed(1)}%) · Est. ${formatUsd(keepEst)} / $1k`
      : `Sell target ${formatUsd(effectiveTarget)} (+${deltaPct.toFixed(1)}%)`
    : keepEst !== null
      ? `Safety floor ${formatUsd(effectiveTarget)} (${deltaPct.toFixed(1)}%) · Est. ${formatUsd(keepEst)} / $1k`
      : `Safety floor ${formatUsd(effectiveTarget)} (${deltaPct.toFixed(1)}%)`

  const tpZoneLabelText =
    validTp1 !== null &&
    validTp2 !== null &&
    Math.abs(validTp2 - validTp1) > Math.max(1e-18, validTp1 * 1e-6)
      ? `Sell target ${formatUsd(validTp1)}–${formatUsd(validTp2)}`
      : validTp1 !== null
        ? `Sell target ${formatUsd(validTp1)}`
        : 'Sell target'
  const slZoneLabelText = validSl !== null ? `Safety floor ${formatUsd(validSl)}` : 'Safety floor'

  const badgeMaxWidth = Math.max(110, Math.round(usableWidth * 0.56))
  const tpLabelTop = tpZoneRect
    ? Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, tpZoneRect.y + 3))
    : PLOT_TOP
  let slLabelTop = slZoneRect
    ? Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, slZoneRect.y + 3))
    : CHART_HEIGHT - 22
  if (tpZoneRect && slZoneRect && Math.abs(slLabelTop - tpLabelTop) < 20) {
    slLabelTop = Math.min(CHART_HEIGHT - 22, tpLabelTop + 20)
  }

  let entryLabelTop =
    entryY !== null ? Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, entryY - 9)) : PLOT_TOP
  if (entryY !== null) {
    const targetRailTop = Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, propTargetY - 9))
    if (Math.abs(entryLabelTop - targetRailTop) < 22) {
      const preferDown = entryLabelTop >= targetRailTop
      const downCandidate = targetRailTop + 22
      const upCandidate = targetRailTop - 22
      if (preferDown && downCandidate <= CHART_HEIGHT - 22) {
        entryLabelTop = downCandidate
      } else if (upCandidate >= PLOT_TOP) {
        entryLabelTop = upCandidate
      } else {
        entryLabelTop = Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, downCandidate))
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

      <GestureDetector gesture={panGesture}>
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

            {tpZoneRect ? (
              <Rect
                testID="chart-tp-zone"
                x={PAD_HORIZONTAL}
                y={tpZoneRect.y}
                width={usableWidth}
                height={tpZoneRect.height}
                rx={4}
                fill="rgba(22, 163, 74, 0.09)"
                stroke="rgba(22, 163, 74, 0.30)"
                strokeWidth={1}
                strokeDasharray="3,3"
              />
            ) : null}

            {slZoneRect ? (
              <Rect
                testID="chart-sl-zone"
                x={PAD_HORIZONTAL}
                y={slZoneRect.y}
                width={usableWidth}
                height={slZoneRect.height}
                rx={4}
                fill="rgba(220, 38, 38, 0.08)"
                stroke="rgba(220, 38, 38, 0.28)"
                strokeWidth={1}
                strokeDasharray="3,3"
              />
            ) : null}

            <Line
              x1={PAD_HORIZONTAL}
              y1={spotY}
              x2={Math.max(PAD_HORIZONTAL + 1, chartWidth - PAD_HORIZONTAL)}
              y2={spotY}
              stroke="rgba(11, 18, 32, 0.22)"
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

            {areaPath ? <Path d={areaPath} fill="url(#draggableTargetAreaGrad)" /> : null}
            {linePath ? (
              <Path
                d={linePath}
                fill="none"
                stroke={curveColor}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}

            {lastPoint ? (
              <Circle
                testID="chart-live-price-dot"
                cx={lastPoint.x}
                cy={lastPoint.y}
                r={4.5}
                fill={curveColor}
                stroke="#FFFFFF"
                strokeWidth={1.8}
              />
            ) : null}
          </Svg>

          {tpZoneRect ? (
            <View
              pointerEvents="none"
              testID="chart-tp-label"
              style={[
                styles.zoneBadge,
                styles.zoneBadgeTp,
                { top: tpLabelTop, maxWidth: badgeMaxWidth },
              ]}
            >
              <Text style={styles.zoneTextTp} numberOfLines={1}>
                {tpZoneLabelText}
              </Text>
            </View>
          ) : null}

          {slZoneRect ? (
            <View
              pointerEvents="none"
              testID="chart-sl-label"
              style={[
                styles.zoneBadge,
                styles.zoneBadgeSl,
                { top: slLabelTop, maxWidth: badgeMaxWidth },
              ]}
            >
              <Text style={styles.zoneTextSl} numberOfLines={1}>
                {slZoneLabelText}
              </Text>
            </View>
          ) : null}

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
                top: Math.max(PLOT_TOP, Math.min(CHART_HEIGHT - 22, spotY - 9)),
              },
            ]}
          >
            <Text style={styles.nowBadgeText} numberOfLines={1}>
              Now
            </Text>
          </View>

          <Animated.View
            testID="draggable-target-rail"
            pointerEvents="none"
            style={[styles.railOverlay, railAnimatedStyle]}
          >
            <View
              testID="draggable-target-rail-badge"
              style={[
                styles.railBadge,
                { borderColor: isAboveOrEqual ? 'rgba(22, 163, 74, 0.36)' : 'rgba(14, 165, 233, 0.36)' },
              ]}
            >
              <Text style={[styles.railBadgeText, { color: railTextColor }]} numberOfLines={1}>
                {isAboveOrEqual ? `Sell target +${deltaPct.toFixed(1)}%` : `Safety floor ${deltaPct.toFixed(1)}%`}
              </Text>
            </View>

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
          {validEntry !== null ? '● Now · ○ Sell target · ┈ Entry' : '● Now · ○ Sell target'}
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
    gap: 10,
  },
  readoutPill: {
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  readoutPillProfit: {
    backgroundColor: 'rgba(220, 252, 231, 0.48)',
    borderColor: 'rgba(22, 163, 74, 0.22)',
  },
  readoutPillDip: {
    backgroundColor: 'rgba(224, 242, 254, 0.56)',
    borderColor: 'rgba(14, 165, 233, 0.24)',
  },
  readoutText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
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
  zoneBadge: {
    position: 'absolute',
    right: PAD_HORIZONTAL + RAIL_HEIGHT + 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
  },
  zoneBadgeTp: {
    backgroundColor: 'rgba(220, 252, 231, 0.82)',
    borderColor: 'rgba(22, 163, 74, 0.28)',
  },
  zoneBadgeSl: {
    backgroundColor: 'rgba(255, 228, 230, 0.82)',
    borderColor: 'rgba(220, 38, 38, 0.28)',
  },
  zoneTextTp: {
    fontSize: 9.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  zoneTextSl: {
    fontSize: 9.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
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
    fontSize: 11,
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
  railBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  railBadgeText: {
    fontSize: 11,
    fontWeight: '700',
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
