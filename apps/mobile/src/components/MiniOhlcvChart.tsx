import type { OhlcvCandle } from '@tapcheck/shared'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { GlassCard } from '@/src/components/GlassSurface'
import { formatUsd, GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface MiniOhlcvChartProps {
  available: boolean
  candles: OhlcvCandle[]
  embedded?: boolean
}

const CHART_HEIGHT = 112

export function MiniOhlcvChart({ available, candles, embedded = false }: MiniOhlcvChartProps) {
  const recent = candles.slice(-24)

  if (!available || recent.length === 0) {
    const emptyContent = (
      <>
        <Text style={styles.title}>Hourly Price Candles (24h)</Text>
        <Text style={styles.emptyText}>Hourly OHLCV candle data is unavailable for this token/pool.</Text>
      </>
    )

    if (embedded) {
      return (
        <View testID="mini-ohlcv-empty" style={styles.embeddedContainer}>
          {emptyContent}
        </View>
      )
    }

    return (
      <GlassCard testID="mini-ohlcv-empty" style={styles.card}>
        {emptyContent}
      </GlassCard>
    )
  }

  let minLow = Number.POSITIVE_INFINITY
  let maxHigh = Number.NEGATIVE_INFINITY
  for (const c of recent) {
    if (c.low < minLow) minLow = c.low
    if (c.high > maxHigh) maxHigh = c.high
  }
  const span = maxHigh - minLow > 0 ? maxHigh - minLow : Math.max(maxHigh * 0.01, 1e-9)
  const latest = recent[recent.length - 1]
  const first = recent[0]
  const periodChangePct = first.open > 0 ? ((latest.close - first.open) / first.open) * 100 : null

  const chartBody = (
    <>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Hourly OHLCV ({recent.length}h)</Text>
        <Text
          style={[
            styles.changeText,
            {
              color:
                periodChangePct === null
                  ? SUNLIT_COLORS.textSecondary
                  : periodChangePct >= 0
                    ? SUNLIT_COLORS.safeFg
                    : SUNLIT_COLORS.dangerFg,
            },
          ]}
        >
          {periodChangePct === null ? '--' : `${periodChangePct >= 0 ? '+' : ''}${periodChangePct.toFixed(2)}%`}
        </Text>
      </View>

      <View style={styles.rangeRow}>
        <Text style={styles.rangeText}>Low: {formatUsd(minLow)}</Text>
        <Text style={styles.rangeText}>Close: {formatUsd(latest.close)}</Text>
        <Text style={styles.rangeText}>High: {formatUsd(maxHigh)}</Text>
      </View>

      <View style={[styles.chartArea, embedded ? styles.chartAreaEmbedded : undefined]}>
        {recent.map((candle, idx) => {
          const isUp = candle.close >= candle.open
          const color = isUp ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger

          const wickBottomPct = Math.max(0, Math.min(100, ((candle.low - minLow) / span) * 100))
          const wickTopPct = Math.max(0, Math.min(100, ((candle.high - minLow) / span) * 100))
          const wickHeightPx = Math.max(2, ((wickTopPct - wickBottomPct) / 100) * CHART_HEIGHT)
          const wickBottomPx = (wickBottomPct / 100) * CHART_HEIGHT

          const bodyLow = Math.min(candle.open, candle.close)
          const bodyHigh = Math.max(candle.open, candle.close)
          const bodyBottomPct = Math.max(0, Math.min(100, ((bodyLow - minLow) / span) * 100))
          const bodyTopPct = Math.max(0, Math.min(100, ((bodyHigh - minLow) / span) * 100))
          const bodyHeightPx = Math.max(3, ((bodyTopPct - bodyBottomPct) / 100) * CHART_HEIGHT)
          const bodyBottomPx = (bodyBottomPct / 100) * CHART_HEIGHT

          return (
            <View key={`${candle.timestamp}-${idx}`} style={styles.candleSlot}>
              <View
                style={[
                  styles.wick,
                  {
                    bottom: wickBottomPx,
                    height: wickHeightPx,
                    backgroundColor: color,
                  },
                ]}
              />
              <View
                style={[
                  styles.body,
                  {
                    bottom: bodyBottomPx,
                    height: bodyHeightPx,
                    backgroundColor: color,
                  },
                ]}
              />
            </View>
          )
        })}
      </View>
    </>
  )

  if (embedded) {
    return (
      <View testID="mini-ohlcv-chart" style={styles.embeddedContainer}>
        {chartBody}
      </View>
    )
  }

  return (
    <GlassCard testID="mini-ohlcv-chart" style={styles.card}>
      {chartBody}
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
  changeText: {
    fontSize: 13,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  rangeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  rangeText: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  chartArea: {
    height: CHART_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
    paddingTop: 4,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    boxShadow: SUNLIT_SHADOWS.card,
    paddingHorizontal: 8,
  },
  chartAreaEmbedded: {
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  candleSlot: {
    flex: 1,
    height: CHART_HEIGHT,
    alignItems: 'center',
    position: 'relative',
  },
  wick: {
    position: 'absolute',
    width: 1.5,
    borderRadius: 1,
    opacity: 0.85,
  },
  body: {
    position: 'absolute',
    width: '72%',
    minWidth: 3,
    maxWidth: 10,
    borderRadius: 2,
  },
  emptyText: {
    fontSize: 13,
    color: SUNLIT_COLORS.textSecondary,
    lineHeight: 18,
  },
})
