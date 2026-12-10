import type { RiskFactorId, TokenAuditResponse } from '@tapcheck/shared'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  formatUsd,
  getRiskPalette,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  shortenAddress,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface RiskReceiptCardProps {
  audit: TokenAuditResponse
}

const COMPACT_FACTORS: { id: RiskFactorId; shortLabel: string }[] = [
  { id: 'liquidity_depth', shortLabel: 'Liquidity' },
  { id: 'holder_concentration', shortLabel: 'Top-10' },
  { id: 'token_security', shortLabel: 'Security' },
  { id: 'pool_age_sell_pressure', shortLabel: '1h Flow' },
  { id: 'market_integrity', shortLabel: 'Spread' },
]

export const RiskReceiptCard = React.forwardRef<React.ComponentRef<typeof View>, RiskReceiptCardProps>(
  function RiskReceiptCard({ audit }, ref) {
    const symbol = (audit.token?.symbol ?? audit.mint.slice(0, 6)).toUpperCase()
    const price = audit.token?.priceUsd ?? audit.primaryPool?.priceUsd ?? null
    const palette = getRiskPalette(audit.riskScore.overallStatus)
    const factorMap = new Map(audit.riskScore.factors.map((f) => [f.id, f]))

    const exit = audit.exitReality
    const exitAvailable = Boolean(exit?.available && exit.exit1kUsd !== null)
    const exitText = exitAvailable
      ? `${formatUsd(exit.exit1kUsd)} • ${
          exit.exitSlippagePct !== null ? `-${Math.abs(exit.exitSlippagePct).toFixed(2)}% slip` : '--'
        }`
      : 'Unavailable'

    return (
      <View ref={ref} collapsable={false} testID="risk-receipt-card" style={styles.canvas}>
        <View style={[styles.topAccentBar, { backgroundColor: palette.fg }]} />

        <View style={styles.headerRow}>
          <Text style={styles.kicker}>HINDSIGHT SAFETY RECEIPT</Text>
          <Text style={styles.timestampText} numberOfLines={1}>
            {audit.fetchedAt}
          </Text>
        </View>

        <View style={styles.tokenRow}>
          <View style={styles.tokenCol}>
            <Text style={styles.symbolText}>${symbol}</Text>
            <Text style={styles.mintText}>{shortenAddress(audit.mint, 6)}</Text>
          </View>
          <View style={styles.priceCol}>
            <Text style={styles.priceLabel}>LIVE PRICE</Text>
            <Text style={styles.priceValue}>{formatUsd(price)}</Text>
          </View>
        </View>

        <View style={[styles.scoreBox, { backgroundColor: palette.bg, borderColor: palette.border }]}>
          <View style={styles.scoreLeft}>
            <Text style={[styles.scoreNumber, { color: palette.fg }]}>{audit.riskScore.totalScore}</Text>
            <Text style={styles.scoreDenom}>/100</Text>
          </View>
          <View style={[styles.statusBadge, { borderColor: palette.border }]}>
            <Text style={[styles.statusText, { color: palette.fg }]}>{palette.label}</Text>
          </View>
        </View>

        <View style={styles.exitRow}>
          <Text style={styles.exitLabel}>Est. Receive ($1,000)</Text>
          <Text style={styles.exitValue}>{exitText}</Text>
        </View>

        <View style={styles.factorsBox}>
          {COMPACT_FACTORS.map((item) => {
            const factor = factorMap.get(item.id)
            const available = Boolean(factor?.available && factor.status !== 'UNAVAILABLE')
            const factorPalette = getRiskPalette(available && factor ? factor.status : 'UNAVAILABLE')
            const pct =
              available && factor ? Math.max(0, Math.min(100, Math.round((factor.score / factor.maxScore) * 100))) : 0

            return (
              <View key={item.id} style={styles.factorRow}>
                <Text style={styles.factorLabel}>{item.shortLabel}</Text>
                <View style={styles.factorTrack}>
                  <View
                    style={[
                      styles.factorFill,
                      {
                        width: `${pct}%`,
                        backgroundColor: available ? factorPalette.fg : SUNLIT_COLORS.border,
                      },
                    ]}
                  />
                </View>
                <Text style={styles.factorScore}>
                  {available && factor ? `${factor.score}/${factor.maxScore}` : '--'}
                </Text>
              </View>
            )
          })}
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>Data powered by CoinGecko • GeckoTerminal</Text>
        </View>
      </View>
    )
  },
)

const styles = StyleSheet.create({
  canvas: {
    width: 360,
    height: 450,
    backgroundColor: SUNLIT_COLORS.canvas,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 18,
    borderCurve: 'continuous',
    overflow: 'hidden',
    paddingHorizontal: 18,
    paddingBottom: 14,
    paddingTop: 14,
    justifyContent: 'space-between',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  topAccentBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  kicker: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: SUNLIT_COLORS.textSecondary,
  },
  timestampText: {
    fontSize: 10,
    color: SUNLIT_COLORS.textMuted,
    flexShrink: 1,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  tokenCol: {
    gap: 2,
  },
  symbolText: {
    fontSize: 22,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  mintText: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textSecondary,
  },
  priceCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  priceLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  priceValue: {
    fontSize: 17,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  scoreBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  scoreLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
  },
  scoreNumber: {
    fontSize: 34,
    fontWeight: '900',
    lineHeight: 38,
    ...TABULAR_NUMS_STYLE,
  },
  scoreDenom: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: 8,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  exitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  exitLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  exitValue: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  factorsBox: {
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 7,
  },
  factorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  factorLabel: {
    width: 62,
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
  },
  factorTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    overflow: 'hidden',
  },
  factorFill: {
    height: '100%',
    borderRadius: 3,
  },
  factorScore: {
    width: 38,
    textAlign: 'right',
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 8,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.attributionText,
  },
})
