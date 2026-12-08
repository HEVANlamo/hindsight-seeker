import type { HolderChartPoint, HolderItem } from '@tapcheck/shared'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { GlassCard } from '@/src/components/GlassSurface'
import { GLASS_RADII, shortenAddress, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface HoldersChartProps {
  topHolders: {
    available: boolean
    top10Pct: number | null
    holders: HolderItem[] | null
    unavailableReason?: string
  }
  holdersChart: {
    available: boolean
    points: HolderChartPoint[] | null
    unavailableReason?: string
  }
  embedded?: boolean
}

export function HoldersChart({ topHolders, holdersChart, embedded = false }: HoldersChartProps) {
  const holdersAvailable = topHolders.available && Array.isArray(topHolders.holders)
  const chartAvailable = holdersChart.available && Array.isArray(holdersChart.points)

  const holders = topHolders.holders?.slice(0, 10) ?? []
  const points = holdersChart.points?.slice(-14) ?? []

  const maxHolderCount = points.reduce(
    (max, p) => (typeof p.holderCount === 'number' && p.holderCount > max ? p.holderCount : max),
    0,
  )

  const content = (
    <>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Top-10 Holders & Trend</Text>
        {holdersAvailable && topHolders.top10Pct !== null ? (
          <Text style={styles.top10Summary}>Top 10: {topHolders.top10Pct.toFixed(1)}%</Text>
        ) : null}
      </View>

      {holdersAvailable ? (
        holders.length > 0 ? (
          <View style={styles.barsList}>
            {holders.map((h) => {
              const barPct = Math.max(2, Math.min(100, h.percentage))
              const barColor =
                h.percentage >= 20
                  ? SUNLIT_COLORS.danger
                  : h.percentage >= 10
                    ? SUNLIT_COLORS.warn
                    : SUNLIT_COLORS.accent
              return (
                <View key={`${h.rank}-${h.address}`} style={styles.holderRow}>
                  <Text style={styles.holderRank}>#{h.rank}</Text>
                  <Text style={styles.holderAddr} numberOfLines={1}>
                    {h.label ? `${h.label} (${shortenAddress(h.address)})` : shortenAddress(h.address)}
                  </Text>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${barPct}%`, backgroundColor: barColor }]} />
                  </View>
                  <Text style={styles.holderPct}>{h.percentage.toFixed(1)}%</Text>
                </View>
              )
            })}
          </View>
        ) : (
          <Text style={styles.mutedText}>No holder rows returned.</Text>
        )
      ) : (
        <View
          testID="holders-unavailable-box"
          style={[styles.analystBox, embedded ? styles.analystBoxEmbedded : undefined]}
        >
          <Text style={styles.analystText}>
            Requires CoinGecko Analyst+ key — Top-10 holder distribution is unavailable in current mode
            {topHolders.unavailableReason ? ` (${topHolders.unavailableReason})` : ''}.
          </Text>
        </View>
      )}

      <View style={[styles.trendSection, embedded ? styles.trendSectionEmbedded : undefined]}>
        <Text style={styles.trendTitle}>Holder Count Trend</Text>
        {chartAvailable && points.length > 0 && maxHolderCount > 0 ? (
          <View style={[styles.trendBars, embedded ? styles.trendBarsEmbedded : undefined]}>
            {points.map((pt, idx) => {
              const count = pt.holderCount ?? 0
              const heightPct = Math.max(10, Math.round((count / maxHolderCount) * 100))
              return (
                <View key={`${pt.timestamp}-${idx}`} style={styles.trendSlot}>
                  <View style={[styles.trendBar, { height: `${heightPct}%` }]} />
                </View>
              )
            })}
          </View>
        ) : (
          <Text style={styles.mutedTrendText}>
            {chartAvailable
              ? 'No holder trend points available.'
              : 'Requires CoinGecko Analyst+ key for historical holder count chart.'}
          </Text>
        )}
      </View>
    </>
  )

  if (embedded) {
    return (
      <View testID="holders-chart-card" style={styles.embeddedContainer}>
        {content}
      </View>
    )
  }

  return (
    <GlassCard testID="holders-chart-card" style={styles.card}>
      {content}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
  },
  embeddedContainer: {
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  top10Summary: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  barsList: {
    gap: 6,
  },
  holderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  holderRank: {
    width: 24,
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  holderAddr: {
    width: 108,
    fontSize: 11,
    color: SUNLIT_COLORS.textPrimary,
    fontFamily: 'monospace',
  },
  barTrack: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 4,
  },
  holderPct: {
    width: 44,
    textAlign: 'right',
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  analystBox: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.28)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    padding: 10,
  },
  analystBoxEmbedded: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.24)',
    borderWidth: 1,
  },
  analystText: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.warnFg,
    fontWeight: '500',
  },
  mutedText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  mutedTrendText: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  trendSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 10,
    gap: 6,
  },
  trendSectionEmbedded: {
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  trendTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  trendBars: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    boxShadow: SUNLIT_SHADOWS.card,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  trendBarsEmbedded: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
  },
  trendSlot: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
  },
  trendBar: {
    width: '100%',
    borderRadius: 2,
    backgroundColor: SUNLIT_COLORS.accent,
  },
})
