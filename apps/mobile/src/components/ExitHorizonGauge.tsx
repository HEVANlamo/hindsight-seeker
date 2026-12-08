import type { ExitTimingVerdict } from '@tapcheck/shared'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useEffect, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { formatUsd, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface ExitHorizonGaugeProps {
  rangePositionPct: number
  low24hUsd: number | null
  high24hUsd: number | null
  verdict: ExitTimingVerdict
  targetPriceUsd?: number | null
  testID?: string
}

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

function clampPct(value: number): number {
  if (!Number.isFinite(value)) {
    return 50
  }
  return Math.max(0, Math.min(100, value))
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
  testID = 'exit-horizon-gauge',
}: ExitHorizonGaugeProps) {
  const clampedPos = clampPct(rangePositionPct)
  const [trackWidth, setTrackWidth] = useState(280)

  const posSv = useSharedValue(clampedPos)
  const trackWidthSv = useSharedValue(280)

  useEffect(() => {
    trackWidthSv.set(trackWidth)
    posSv.set(withSpring(clampedPos, HORIZON_SPRING_CONFIG))
  }, [clampedPos, posSv, trackWidth, trackWidthSv])

  const nowDotAnimatedStyle = useAnimatedStyle(() => {
    const width = Math.max(0, trackWidthSv.get())
    const x = (posSv.get() / 100) * width
    return {
      transform: [{ translateX: x }],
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
    targetPriceUsd !== null &&
    targetPriceUsd !== undefined &&
    Number.isFinite(targetPriceUsd) &&
    targetPriceUsd > 0 &&
    low24hUsd !== null &&
    high24hUsd !== null &&
    Number.isFinite(low24hUsd) &&
    Number.isFinite(high24hUsd) &&
    high24hUsd > low24hUsd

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
      <View onLayout={handleTrackLayout} style={styles.trackRow}>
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
          style={[
            styles.nowHalo,
            { backgroundColor: nowColors.halo },
            nowDotAnimatedStyle,
          ]}
        >
          <View style={[styles.nowDot, { backgroundColor: nowColors.dot }]} />
        </Animated.View>
      </View>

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
    gap: 8,
    paddingVertical: 4,
  },
  trackRow: {
    height: NOW_HALO_SIZE,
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
    top: (NOW_HALO_SIZE - TARGET_RING_SIZE) / 2,
    width: TARGET_RING_SIZE,
    height: TARGET_RING_SIZE,
    marginLeft: -(TARGET_RING_SIZE / 2),
    borderRadius: TARGET_RING_SIZE / 2,
    borderWidth: 2.5,
    borderColor: SUNLIT_COLORS.textPrimary,
    backgroundColor: SUNLIT_COLORS.elevated,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  nowHalo: {
    position: 'absolute',
    top: 0,
    left: -(NOW_HALO_SIZE / 2),
    width: NOW_HALO_SIZE,
    height: NOW_HALO_SIZE,
    borderRadius: NOW_HALO_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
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
