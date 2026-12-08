import { Ionicons } from '@expo/vector-icons'
import { type AlertRule, formatTicker } from '@tapcheck/shared'
import React, { useEffect, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { GlassCard } from '@/src/components/GlassSurface'
import { SpringPressable } from '@/src/components/SpringPressable'
import {
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface AlarmProgressRailProps {
  rule: AlertRule
  currentPriceUsd: number | null
  triggered?: boolean
  onOpenTradeGuard: (rule: AlertRule) => void
  onTestPush: (rule: AlertRule) => void
  onDelete: (ruleId: string) => void
  testID?: string
}

const DOT_SIZE = 12
const SKY_BLUE = '#0EA5E9'
const SKY_BLUE_BG = '#E0F2FE'
const SKY_BLUE_FG = '#0369A1'

const RAIL_SPRING_CONFIG = {
  damping: 28,
  stiffness: 320,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const

function computeProgressRatio(
  condition: AlertRule['condition'],
  currentPriceUsd: number | null,
  threshold: number,
): number {
  if (
    currentPriceUsd === null ||
    !Number.isFinite(currentPriceUsd) ||
    currentPriceUsd <= 0 ||
    !Number.isFinite(threshold) ||
    threshold <= 0
  ) {
    return 0
  }

  if (condition === 'above') {
    if (currentPriceUsd >= threshold) {
      return 1
    }
    return Math.max(0.08, Math.min(1, currentPriceUsd / threshold))
  }

  if (currentPriceUsd <= threshold) {
    return 1
  }
  return Math.max(0.08, Math.min(1, threshold / currentPriceUsd))
}

function formatTargetValue(rule: AlertRule): string {
  if (rule.metric === 'price_usd') {
    return formatUsd(rule.threshold)
  }
  if (rule.metric === 'liquidity_usd') {
    return formatUsd(rule.threshold)
  }
  return `${Math.round(rule.threshold)}/100`
}

export function AlarmProgressRail({
  rule,
  currentPriceUsd,
  triggered = false,
  onOpenTradeGuard,
  onTestPush,
  onDelete,
  testID,
}: AlarmProgressRailProps) {
  const isTakeProfit = rule.condition === 'above'
  const accentColor = isTakeProfit ? SUNLIT_COLORS.safe : SKY_BLUE
  const badgeBg = isTakeProfit ? SUNLIT_COLORS.safeBg : SKY_BLUE_BG
  const badgeFg = isTakeProfit ? SUNLIT_COLORS.safeFg : SKY_BLUE_FG
  const badgeBorder = isTakeProfit
    ? 'rgba(22, 163, 74, 0.30)'
    : 'rgba(14, 165, 233, 0.32)'

  const ticker = formatTicker(rule.symbol?.trim() || rule.mint.slice(0, 6))
  const hasPriceComparison =
    rule.metric === 'price_usd' &&
    currentPriceUsd !== null &&
    Number.isFinite(currentPriceUsd) &&
    currentPriceUsd > 0 &&
    Number.isFinite(rule.threshold) &&
    rule.threshold > 0

  const progressRatio =
    rule.metric === 'price_usd'
      ? computeProgressRatio(rule.condition, currentPriceUsd, rule.threshold)
      : 0.5

  const [trackWidth, setTrackWidth] = useState(240)
  const progressSv = useSharedValue(progressRatio)
  const trackWidthSv = useSharedValue(240)

  useEffect(() => {
    trackWidthSv.set(trackWidth)
    progressSv.set(withSpring(progressRatio, RAIL_SPRING_CONFIG))
  }, [progressRatio, progressSv, trackWidth, trackWidthSv])

  const fillAnimatedStyle = useAnimatedStyle(() => {
    const width = Math.max(0, trackWidthSv.get())
    return {
      width: progressSv.get() * width,
    }
  })

  const dotAnimatedStyle = useAnimatedStyle(() => {
    const usable = Math.max(0, trackWidthSv.get() - DOT_SIZE)
    return {
      transform: [{ translateX: progressSv.get() * usable }],
    }
  })

  const handleTrackLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 1) {
      trackWidthSv.set(nextWidth)
      setTrackWidth(nextWidth)
    }
  }

  let distanceCopy = 'Waiting for live price'
  if (hasPriceComparison && currentPriceUsd !== null) {
    const deltaPct = ((rule.threshold - currentPriceUsd) / currentPriceUsd) * 100
    const sign = deltaPct > 0 ? '+' : ''
    distanceCopy = `${sign}${deltaPct.toFixed(1)}% away`
  } else if (rule.metric !== 'price_usd') {
    distanceCopy = `${rule.metric.replace('_', ' ')} ${rule.condition}`
  }

  const targetFormatted = formatTargetValue(rule)

  return (
    <GlassCard testID={testID ?? `watch-rule-${rule.id}`} style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.identityGroup}>
          <Text style={styles.ticker}>{ticker}</Text>
          <View
            style={[
              styles.conditionBadge,
              { backgroundColor: badgeBg, borderColor: badgeBorder },
            ]}
          >
            <Text style={[styles.conditionText, { color: badgeFg }]}>
              {isTakeProfit ? 'Take Profit' : 'Buy-Back Dip'}
            </Text>
          </View>
          {triggered ? (
            <View testID={`watch-triggered-${rule.id}`} style={styles.triggeredBadge}>
              <Text style={styles.triggeredText}>TARGET HIT</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.actionsGroup}>
          <SpringPressable
            testID={`watch-guard-${rule.id}`}
            haptic={false}
            accessibilityRole="button"
            accessibilityLabel={`Trade Guard for ${ticker}`}
            onPress={() => onOpenTradeGuard(rule)}
            style={styles.tradeGuardPill}
          >
            <Text style={styles.tradeGuardText}>Trade Guard</Text>
          </SpringPressable>

          <SpringPressable
            testID={`watch-test-push-${rule.id}`}
            haptic={false}
            accessibilityRole="button"
            accessibilityLabel="Send test preview notification"
            hitSlop={4}
            onPress={() => onTestPush(rule)}
            style={styles.testPill}
          >
            <Ionicons
              name="notifications-outline"
              size={13}
              color={SUNLIT_COLORS.textPrimary}
            />
            <Text style={styles.testPillText}>Test</Text>
          </SpringPressable>

          <SpringPressable
            testID={`watch-delete-${rule.id}`}
            haptic={false}
            accessibilityRole="button"
            accessibilityLabel={`Delete alarm for ${ticker}`}
            hitSlop={6}
            onPress={() => onDelete(rule.id)}
            style={styles.quietIconBtn}
          >
            <Ionicons name="trash-outline" size={16} color={SUNLIT_COLORS.dangerFg} />
          </SpringPressable>
        </View>
      </View>

      <View style={styles.railSection}>
        <View onLayout={handleTrackLayout} style={styles.trackContainer}>
          <View style={styles.trackBase} />
          <Animated.View
            style={[styles.trackFill, { backgroundColor: accentColor }, fillAnimatedStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[styles.progressDot, { backgroundColor: accentColor }, dotAnimatedStyle]}
          />
        </View>

        <View style={styles.metricsRow}>
          <Text style={styles.nowMetric} numberOfLines={1}>
            {`Now ${formatUsd(currentPriceUsd)}`}
          </Text>
          <Text style={styles.targetMetric} numberOfLines={1}>
            {`Target ${targetFormatted} · ${distanceCopy}`}
          </Text>
        </View>
      </View>
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: 14,
    gap: 12,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  identityGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  ticker: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  conditionBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  conditionText: {
    fontSize: 11,
    fontWeight: '700',
  },
  triggeredBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safe,
    borderWidth: 1,
    borderColor: '#15803D',
  },
  triggeredText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
    color: '#FFFFFF',
  },
  actionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tradeGuardPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tradeGuardText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  testPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  testPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  quietIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  railSection: {
    gap: 7,
  },
  trackContainer: {
    height: DOT_SIZE + 4,
    justifyContent: 'center',
    position: 'relative',
  },
  trackBase: {
    height: 5,
    borderRadius: 999,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  trackFill: {
    position: 'absolute',
    left: 0,
    height: 5,
    borderRadius: 999,
    opacity: 0.78,
  },
  progressDot: {
    position: 'absolute',
    left: 0,
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nowMetric: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  targetMetric: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
})
