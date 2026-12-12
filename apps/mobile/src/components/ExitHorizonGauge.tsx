import type { ExitTimingVerdict } from '@tapcheck/shared'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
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
import { scheduleOnRN } from 'react-native-worklets'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import { formatUsd, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface ExitHorizonGaugeProps {
  rangePositionPct: number
  low24hUsd: number | null
  high24hUsd: number | null
  verdict: ExitTimingVerdict
  targetPriceUsd?: number | null
  onTargetPriceChange?: (priceUsd: number) => void
  testID?: string
}

const TOUCH_TARGET_HEIGHT = 44
const TRACK_HEIGHT = 8
const NOW_HALO_SIZE = 20
const NOW_DOT_SIZE = 12
const TARGET_RING_SIZE = 14

const DEFAULT_GRADIENT_COLORS = ['#0EA5E9', '#CBD5E1', '#16A34A'] as const
const THIN_LIQUIDITY_GRADIENT_COLORS = ['#F59E0B', '#EF4444'] as const

const HORIZON_SPRING_CONFIG = {
  damping: 28,
  stiffness: 320,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const

const HALO_PULSE_EASING = Easing.bezier(0.23, 1, 0.32, 1)

function clampPct(value: number): number {
  if (!Number.isFinite(value)) {
    return 50
  }
  return Math.max(0, Math.min(100, value))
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

function xToPrice(x: number, width: number, low: number, high: number): number {
  'worklet'
  const safeWidth = Math.max(1, width)
  const clampedX = Math.max(0, Math.min(safeWidth, x))
  return low + (clampedX / safeWidth) * (high - low)
}

function resolveNowDotColor(verdict: ExitTimingVerdict, pos: number): { dot: string; halo: string } {
  if (verdict === 'THIN_LIQUIDITY_EXIT') {
    return { dot: '#EA580C', halo: 'rgba(245, 158, 11, 0.28)' }
  }
  if (pos >= 65) {
    return { dot: '#16A34A', halo: 'rgba(22, 163, 74, 0.24)' }
  }
  if (pos <= 35) {
    return { dot: '#0EA5E9', halo: 'rgba(14, 165, 233, 0.24)' }
  }
  return { dot: SUNLIT_COLORS.accent, halo: 'rgba(0, 122, 255, 0.22)' }
}

function formatCenterPositionLabel(pos: number): string {
  if (pos >= 65) {
    return `Now: Top ${Math.round(100 - pos)}%`
  }
  if (pos <= 35) {
    return `Now: Bottom ${Math.round(pos)}%`
  }
  return `Now: Mid ${Math.round(pos)}%`
}

export function ExitHorizonGauge({
  rangePositionPct,
  low24hUsd,
  high24hUsd,
  verdict,
  targetPriceUsd,
  onTargetPriceChange,
  testID = 'exit-horizon-gauge',
}: ExitHorizonGaugeProps) {
  const outerPanRef = useOuterSwipeRef()
  const reducedMotion = useReducedMotion()
  const clampedPos = clampPct(rangePositionPct)
  const [trackWidth, setTrackWidth] = useState(280)

  const hasValidRange =
    low24hUsd !== null &&
    high24hUsd !== null &&
    Number.isFinite(low24hUsd) &&
    Number.isFinite(high24hUsd) &&
    high24hUsd > low24hUsd

  const canScrub = Boolean(onTargetPriceChange) && hasValidRange

  const posSv = useSharedValue(clampedPos)
  const trackWidthSv = useSharedValue(280)
  const low24hSv = useSharedValue(hasValidRange ? low24hUsd : 0)
  const high24hSv = useSharedValue(hasValidRange ? high24hUsd : 0)
  const canScrubSv = useSharedValue(canScrub ? 1 : 0)
  const lastCommittedPriceSv = useSharedValue(targetPriceUsd ?? 0)
  const haloProgressSv = useSharedValue(0)
  const haloActiveSv = useSharedValue(reducedMotion ? 0 : 1)

  useEffect(() => {
    if (reducedMotion) {
      haloActiveSv.set(0)
      haloProgressSv.set(0)
      return
    }
    haloActiveSv.set(1)
    haloProgressSv.set(0)
    haloProgressSv.set(
      withRepeat(
        withTiming(1, {
          duration: 1600,
          easing: HALO_PULSE_EASING,
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        false,
      ),
    )
  }, [haloActiveSv, haloProgressSv, reducedMotion])

  useEffect(() => {
    trackWidthSv.set(trackWidth)
    low24hSv.set(hasValidRange ? low24hUsd : 0)
    high24hSv.set(hasValidRange ? high24hUsd : 0)
    canScrubSv.set(canScrub ? 1 : 0)
    lastCommittedPriceSv.set(targetPriceUsd ?? 0)
    posSv.set(withSpring(clampedPos, HORIZON_SPRING_CONFIG))
  }, [
    canScrub,
    canScrubSv,
    clampedPos,
    hasValidRange,
    high24hSv,
    high24hUsd,
    lastCommittedPriceSv,
    low24hSv,
    low24hUsd,
    posSv,
    targetPriceUsd,
    trackWidth,
    trackWidthSv,
  ])

  const commitTargetPrice = useCallback(
    (rawPrice: number) => {
      if (!onTargetPriceChange || !Number.isFinite(rawPrice) || rawPrice <= 0) {
        return
      }
      const rounded = roundTargetPrice(rawPrice)
      if (rounded > 0) {
        onTargetPriceChange(rounded)
      }
    },
    [onTargetPriceChange],
  )

  const commitHaptic = useCallback(() => {
    void triggerSelectionHaptic()
  }, [])

  const scrubGesture = useMemo(() => {
    let pan = Gesture.Pan()
      .enabled(canScrub)
      .activeOffsetX([-4, 4])
      .failOffsetY([-18, 18])
      .onBegin((event) => {
        'worklet'
        if (canScrubSv.get() === 0) {
          return
        }
        const nextPrice = xToPrice(event.x, trackWidthSv.get(), low24hSv.get(), high24hSv.get())
        lastCommittedPriceSv.set(nextPrice)
        scheduleOnRN(commitTargetPrice, nextPrice)
      })
      .onUpdate((event) => {
        'worklet'
        if (canScrubSv.get() === 0) {
          return
        }
        const low = low24hSv.get()
        const high = high24hSv.get()
        const nextPrice = xToPrice(event.x, trackWidthSv.get(), low, high)
        const minDelta = Math.max(1e-12, Math.abs(high - low) * 0.004)
        if (Math.abs(nextPrice - lastCommittedPriceSv.get()) >= minDelta) {
          lastCommittedPriceSv.set(nextPrice)
          scheduleOnRN(commitTargetPrice, nextPrice)
        }
      })
      .onEnd((event) => {
        'worklet'
        if (canScrubSv.get() === 0) {
          return
        }
        const nextPrice = xToPrice(event.x, trackWidthSv.get(), low24hSv.get(), high24hSv.get())
        if (nextPrice !== lastCommittedPriceSv.get()) {
          lastCommittedPriceSv.set(nextPrice)
          scheduleOnRN(commitTargetPrice, nextPrice)
        }
        scheduleOnRN(commitHaptic)
      })

    let tap = Gesture.Tap()
      .enabled(canScrub)
      .maxDistance(12)
      .onEnd((event) => {
        'worklet'
        if (canScrubSv.get() === 0) {
          return
        }
        const nextPrice = xToPrice(event.x, trackWidthSv.get(), low24hSv.get(), high24hSv.get())
        lastCommittedPriceSv.set(nextPrice)
        scheduleOnRN(commitTargetPrice, nextPrice)
        scheduleOnRN(commitHaptic)
      })

    if (outerPanRef) {
      pan = pan.blocksExternalGesture(outerPanRef)
      tap = tap.blocksExternalGesture(outerPanRef)
    }

    return Gesture.Race(pan, tap)
  }, [
    canScrub,
    canScrubSv,
    commitHaptic,
    commitTargetPrice,
    high24hSv,
    lastCommittedPriceSv,
    low24hSv,
    outerPanRef,
    trackWidthSv,
  ])

  const nowDotAnimatedStyle = useAnimatedStyle(() => {
    const width = Math.max(0, trackWidthSv.get())
    const x = (posSv.get() / 100) * width
    return {
      transform: [{ translateX: x }],
    }
  })

  const nowHaloAnimatedStyle = useAnimatedStyle(() => {
    if (haloActiveSv.get() === 0) {
      return {
        opacity: 0,
        transform: [{ scale: 1 }],
      }
    }
    const progress = haloProgressSv.get()
    return {
      opacity: 0.45 * (1 - progress),
      transform: [{ scale: 1 + 0.85 * progress }],
    }
  })

  const handleTrackLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 1) {
      trackWidthSv.set(nextWidth)
      setTrackWidth(nextWidth)
    }
  }

  const hasValidTarget =
    hasValidRange &&
    targetPriceUsd !== null &&
    targetPriceUsd !== undefined &&
    Number.isFinite(targetPriceUsd) &&
    targetPriceUsd > 0

  const targetPct = hasValidTarget
    ? clampPct(((targetPriceUsd - low24hUsd) / (high24hUsd - low24hUsd)) * 100)
    : null

  const gradientColors =
    verdict === 'THIN_LIQUIDITY_EXIT'
      ? THIN_LIQUIDITY_GRADIENT_COLORS
      : DEFAULT_GRADIENT_COLORS

  const nowColors = resolveNowDotColor(verdict, clampedPos)
  const centerLabel = formatCenterPositionLabel(clampedPos)

  return (
    <View testID={testID} style={styles.container}>
      <View testID="exit-horizon-legend" style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendNowDot, { backgroundColor: nowColors.dot }]} />
          <Text style={styles.legendText} numberOfLines={1}>
            Live Price
          </Text>
        </View>
        <View style={styles.legendItem}>
          <View style={styles.legendTargetRing} />
          <Text style={styles.legendText} numberOfLines={1}>
            Target · Drag bar
          </Text>
        </View>
      </View>

      <GestureDetector gesture={scrubGesture}>
        <View
          testID="exit-horizon-track"
          hitSlop={8}
          onLayout={handleTrackLayout}
          style={styles.trackRow}
        >
          <View style={styles.barClip}>
            <LinearGradient
              colors={gradientColors}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.gradientFill}
            />
          </View>

          {targetPct !== null ? (
            <View
              testID="exit-horizon-target-marker"
              accessibilityLabel={`Target ${formatUsd(targetPriceUsd)}`}
              pointerEvents="none"
              style={[styles.targetRing, { left: `${targetPct.toFixed(2)}%` }]}
            />
          ) : null}

          <Animated.View
            testID="exit-horizon-now-dot"
            accessibilityLabel={centerLabel}
            pointerEvents="none"
            style={[styles.nowMarkerWrap, nowDotAnimatedStyle]}
          >
            <Animated.View
              testID="exit-horizon-now-halo"
              style={[
                styles.nowHalo,
                { backgroundColor: nowColors.dot },
                nowHaloAnimatedStyle,
              ]}
            />
            <View style={[styles.nowDot, { backgroundColor: nowColors.dot }]} />
          </Animated.View>
        </View>
      </GestureDetector>

      <View style={styles.labelsRow}>
        <Text style={styles.boundLabel} numberOfLines={1}>
          {`24h Low ${formatUsd(low24hUsd)}`}
        </Text>
        <Text style={[styles.centerLabel, { color: nowColors.dot }]} numberOfLines={1}>
          {centerLabel}
        </Text>
        <Text style={[styles.boundLabel, styles.boundLabelRight]} numberOfLines={1}>
          {`24h High ${formatUsd(high24hUsd)}`}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 2,
    paddingVertical: 2,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendNowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendTargetRing: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 2,
    borderColor: SUNLIT_COLORS.textPrimary,
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  legendText: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  trackRow: {
    height: TOUCH_TARGET_HEIGHT,
    justifyContent: 'center',
    position: 'relative',
  },
  barClip: {
    height: TRACK_HEIGHT,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  gradientFill: {
    width: '100%',
    height: '100%',
  },
  targetRing: {
    position: 'absolute',
    top: (TOUCH_TARGET_HEIGHT - TARGET_RING_SIZE) / 2,
    width: TARGET_RING_SIZE,
    height: TARGET_RING_SIZE,
    marginLeft: -(TARGET_RING_SIZE / 2),
    borderRadius: TARGET_RING_SIZE / 2,
    borderWidth: 2.5,
    borderColor: SUNLIT_COLORS.textPrimary,
    backgroundColor: SUNLIT_COLORS.elevated,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  nowMarkerWrap: {
    position: 'absolute',
    top: (TOUCH_TARGET_HEIGHT - NOW_HALO_SIZE) / 2,
    left: -(NOW_HALO_SIZE / 2),
    width: NOW_HALO_SIZE,
    height: NOW_HALO_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowHalo: {
    position: 'absolute',
    width: NOW_HALO_SIZE,
    height: NOW_HALO_SIZE,
    borderRadius: NOW_HALO_SIZE / 2,
  },
  nowDot: {
    width: NOW_DOT_SIZE,
    height: NOW_DOT_SIZE,
    borderRadius: NOW_DOT_SIZE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  labelsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  boundLabel: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  boundLabelRight: {
    textAlign: 'right',
  },
  centerLabel: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    ...TABULAR_NUMS_STYLE,
  },
})
