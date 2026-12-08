import { Ionicons } from '@expo/vector-icons'
import {
  estimateExitForAmountUsd,
  EXIT_SIMULATOR_AMOUNTS,
  type ExitReality,
  type ExitSimulatorAmountUsd,
} from '@tapcheck/shared'
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SpringPressable } from '@/src/components/SpringPressable'
import { formatUsd, GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface ExitSimulatorBarProps {
  exitReality: ExitReality
  poolLiquidityUsd: number | null
}

function formatStopLabel(amount: ExitSimulatorAmountUsd): string {
  switch (amount) {
    case 100:
      return '$100'
    case 500:
      return '$500'
    case 1000:
      return '$1k'
    case 2500:
      return '$2.5k'
    case 5000:
      return '$5k'
  }
}

function getSeverityColor(severity: 'low' | 'medium' | 'high', available: boolean): string {
  if (!available) {
    return SUNLIT_COLORS.textSecondary
  }
  switch (severity) {
    case 'low':
      return SUNLIT_COLORS.safeFg
    case 'medium':
      return SUNLIT_COLORS.warnFg
    case 'high':
      return SUNLIT_COLORS.dangerFg
  }
}

function getSeverityTrackFill(severity: 'low' | 'medium' | 'high', available: boolean): string {
  if (!available) {
    return SUNLIT_COLORS.textMuted
  }
  switch (severity) {
    case 'low':
      return SUNLIT_COLORS.safe
    case 'medium':
      return SUNLIT_COLORS.warn
    case 'high':
      return SUNLIT_COLORS.danger
  }
}

export function ExitSimulatorBar({ exitReality, poolLiquidityUsd }: ExitSimulatorBarProps) {
  const [amountUsd, setAmountUsd] = useState<ExitSimulatorAmountUsd>(1000)

  const estimate = estimateExitForAmountUsd({
    amountUsd,
    exit1k: exitReality,
    poolLiquidityUsd,
  })

  const severityColor = getSeverityColor(estimate.severity, estimate.available)
  const retentionColor = getSeverityTrackFill(estimate.severity, estimate.available)
  const retentionPct =
    estimate.available && estimate.estimatedImpactPct !== null
      ? Math.max(0, Math.min(100, 100 - estimate.estimatedImpactPct))
      : 0

  const handleSelectAmount = (next: ExitSimulatorAmountUsd) => {
    if (next !== amountUsd) {
      setAmountUsd(next)
    }
  }

  return (
    <View testID="exit-reality-pill" style={styles.container}>
      <View style={styles.moneyPill}>
        <Ionicons
          name={estimate.available ? 'swap-horizontal' : 'alert-circle-outline'}
          size={15}
          color={severityColor}
        />
        {!estimate.available || estimate.estimatedReceiveUsd === null ? (
          <Text style={[styles.headlineText, { color: severityColor }]}>$1,000 Exit: Route unavailable</Text>
        ) : (
          <Text style={styles.headlineText} numberOfLines={1}>
            {`Sell $${amountUsd.toLocaleString('en-US')} → keep ~${formatUsd(estimate.estimatedReceiveUsd)}${estimate.isExactQuote ? '' : ' est.'}`}
            <Text style={[styles.impactDelta, { color: severityColor }]}>
              {` (-${(estimate.estimatedImpactPct ?? 0).toFixed(2)}% slip)`}
            </Text>
          </Text>
        )}
      </View>

      <View style={styles.stopsRow}>
        {EXIT_SIMULATOR_AMOUNTS.map((stop) => {
          const isActive = stop === amountUsd
          return (
            <SpringPressable
              key={stop}
              haptic={false}
              testID={`exit-stop-${stop}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              onPress={() => handleSelectAmount(stop)}
              style={[styles.stopPill, isActive ? styles.stopPillActive : undefined]}
            >
              <Text style={[styles.stopLabel, isActive ? styles.stopLabelActive : undefined]}>
                {formatStopLabel(stop)}
              </Text>
            </SpringPressable>
          )
        })}
      </View>

      <View testID="exit-retention-bar" style={styles.retentionTrack}>
        <View
          style={[
            styles.retentionFill,
            {
              width: `${retentionPct}%`,
              backgroundColor: retentionColor,
            },
          ]}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
    paddingVertical: 2,
  },
  moneyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  headlineText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    color: SUNLIT_COLORS.textPrimary,
    textAlign: 'center',
    flexShrink: 1,
    ...TABULAR_NUMS_STYLE,
  },
  impactDelta: {
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  stopsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stopPill: {
    flex: 1,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 6,
  },
  stopPillActive: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: 'rgba(11, 18, 32, 0.22)',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  stopLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  stopLabelActive: {
    color: SUNLIT_COLORS.textPrimary,
    fontWeight: '700',
  },
  retentionTrack: {
    height: 3,
    borderRadius: 1.5,
    overflow: 'hidden',
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  retentionFill: {
    height: '100%',
    borderRadius: 1.5,
  },
})
