import type { TokenAuditResponse } from '@tapcheck/shared'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  getRiskPalette,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export type CompareRowKey = 'score' | 'exit' | 'liquidity' | 'holders' | 'momentum'

export interface CompareMetricRow {
  key: CompareRowKey
  label: string
  leftValue: string
  rightValue: string
  winner: 'left' | 'right' | 'tie'
}

export function buildCompareRows(leftAudit: TokenAuditResponse, rightAudit: TokenAuditResponse): CompareMetricRow[] {
  const leftScore = leftAudit.riskScore.totalScore
  const rightScore = rightAudit.riskScore.totalScore
  const scoreWinner: CompareMetricRow['winner'] =
    leftScore > rightScore ? 'left' : rightScore > leftScore ? 'right' : 'tie'

  const getExitReceive = (audit: TokenAuditResponse): number | null => {
    const exit = audit.exitReality
    if (!exit?.available) return null
    if (exit.exit1kUsd !== null && Number.isFinite(exit.exit1kUsd)) {
      return Math.max(0, exit.exit1kUsd)
    }
    if (exit.exitLossUsd !== null && Number.isFinite(exit.exitLossUsd)) {
      return Math.max(0, 1000 - Math.max(0, exit.exitLossUsd))
    }
    return null
  }

  const formatExitValue = (audit: TokenAuditResponse): string => {
    const receive = getExitReceive(audit)
    if (receive === null) return 'Unavailable'
    return formatUsd(receive)
  }

  const leftReceive = getExitReceive(leftAudit)
  const rightReceive = getExitReceive(rightAudit)
  let exitWinner: CompareMetricRow['winner'] = 'tie'
  if (leftReceive !== null && rightReceive !== null) {
    if (leftReceive > rightReceive) exitWinner = 'left'
    else if (rightReceive > leftReceive) exitWinner = 'right'
  } else if (leftReceive !== null) {
    exitWinner = 'left'
  } else if (rightReceive !== null) {
    exitWinner = 'right'
  }

  const leftLiq = leftAudit.primaryPool?.reserveUsd ?? null
  const rightLiq = rightAudit.primaryPool?.reserveUsd ?? null
  let liqWinner: CompareMetricRow['winner'] = 'tie'
  if (leftLiq !== null && rightLiq !== null) {
    if (leftLiq > rightLiq) liqWinner = 'left'
    else if (rightLiq > leftLiq) liqWinner = 'right'
  } else if (leftLiq !== null) {
    liqWinner = 'left'
  } else if (rightLiq !== null) {
    liqWinner = 'right'
  }

  const leftHolders = leftAudit.topHolders.available ? leftAudit.topHolders.top10Pct : null
  const rightHolders = rightAudit.topHolders.available ? rightAudit.topHolders.top10Pct : null
  let holdersWinner: CompareMetricRow['winner'] = 'tie'
  if (leftHolders !== null && rightHolders !== null) {
    if (leftHolders < rightHolders) holdersWinner = 'left'
    else if (rightHolders < leftHolders) holdersWinner = 'right'
  } else if (leftHolders !== null) {
    holdersWinner = 'left'
  } else if (rightHolders !== null) {
    holdersWinner = 'right'
  }

  const leftChange = leftAudit.token?.priceChange24hPct ?? leftAudit.primaryPool?.priceChange24hPct ?? null
  const rightChange = rightAudit.token?.priceChange24hPct ?? rightAudit.primaryPool?.priceChange24hPct ?? null
  let momentumWinner: CompareMetricRow['winner'] = 'tie'
  if (leftChange !== null && rightChange !== null) {
    if (leftChange > rightChange) momentumWinner = 'left'
    else if (rightChange > leftChange) momentumWinner = 'right'
  } else if (leftChange !== null) {
    momentumWinner = 'left'
  } else if (rightChange !== null) {
    momentumWinner = 'right'
  }

  return [
    {
      key: 'score',
      label: 'Score',
      leftValue: `${leftAudit.riskScore.overallStatus} · ${leftScore}/100`,
      rightValue: `${rightAudit.riskScore.overallStatus} · ${rightScore}/100`,
      winner: scoreWinner,
    },
    {
      key: 'exit',
      label: '$1k Est. Receive',
      leftValue: formatExitValue(leftAudit),
      rightValue: formatExitValue(rightAudit),
      winner: exitWinner,
    },
    {
      key: 'liquidity',
      label: 'Liquidity',
      leftValue: formatCompactUsd(leftLiq),
      rightValue: formatCompactUsd(rightLiq),
      winner: liqWinner,
    },
    {
      key: 'holders',
      label: 'Top 10 Holders',
      leftValue: leftHolders !== null ? `${leftHolders.toFixed(1)}%` : '--',
      rightValue: rightHolders !== null ? `${rightHolders.toFixed(1)}%` : '--',
      winner: holdersWinner,
    },
    {
      key: 'momentum',
      label: '24h Change',
      leftValue: formatPct(leftChange),
      rightValue: formatPct(rightChange),
      winner: momentumWinner,
    },
  ]
}

export interface CompareShareCardProps {
  leftAudit: TokenAuditResponse
  rightAudit: TokenAuditResponse
}

export const CompareShareCard = React.forwardRef<React.ComponentRef<typeof View>, CompareShareCardProps>(
  function CompareShareCard({ leftAudit, rightAudit }, ref) {
    const leftSymbol = (leftAudit.token?.symbol ?? leftAudit.mint.slice(0, 6)).toUpperCase()
    const rightSymbol = (rightAudit.token?.symbol ?? rightAudit.mint.slice(0, 6)).toUpperCase()
    const leftPalette = getRiskPalette(leftAudit.riskScore.overallStatus)
    const rightPalette = getRiskPalette(rightAudit.riskScore.overallStatus)
    const rows = buildCompareRows(leftAudit, rightAudit)

    return (
      <View ref={ref} collapsable={false} testID="compare-share-card" style={styles.canvas}>
        <View style={styles.headerRow}>
          <Text style={styles.kicker}>HINDSIGHT COMPARE</Text>
          <Text style={styles.subKicker}>SOLANA EXIT INTELLIGENCE</Text>
        </View>

        <View style={styles.matchupRow}>
          <View style={styles.matchupSide}>
            <Text style={styles.symbolTitle} numberOfLines={1}>
              ${leftSymbol}
            </Text>
            <View style={[styles.scorePill, { backgroundColor: leftPalette.bg, borderColor: leftPalette.border }]}>
              <Text style={[styles.scoreTag, { color: leftPalette.fg }]}>
                {leftAudit.riskScore.overallStatus} · {leftAudit.riskScore.totalScore}
              </Text>
            </View>
          </View>

          <View style={styles.vsPill}>
            <Text style={styles.vsBadge}>VS</Text>
          </View>

          <View style={[styles.matchupSide, styles.matchupRight]}>
            <Text style={styles.symbolTitle} numberOfLines={1}>
              ${rightSymbol}
            </Text>
            <View style={[styles.scorePill, { backgroundColor: rightPalette.bg, borderColor: rightPalette.border }]}>
              <Text style={[styles.scoreTag, { color: rightPalette.fg }]}>
                {rightAudit.riskScore.overallStatus} · {rightAudit.riskScore.totalScore}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.rowsContainer}>
          {rows.map((row, idx) => (
            <View key={row.key} style={[styles.metricRow, idx > 0 ? styles.metricRowDivider : undefined]}>
              <View style={styles.cellLeft}>
                {row.winner === 'left' ? <View style={styles.winDot} /> : null}
                <Text
                  style={[styles.cellValue, row.winner === 'left' ? styles.cellValueWin : undefined]}
                  numberOfLines={1}
                >
                  {row.leftValue}
                </Text>
              </View>

              <Text style={styles.metricLabel} numberOfLines={1}>
                {row.label}
              </Text>

              <View style={styles.cellRight}>
                <Text
                  style={[styles.cellValue, row.winner === 'right' ? styles.cellValueWin : undefined]}
                  numberOfLines={1}
                >
                  {row.rightValue}
                </Text>
                {row.winner === 'right' ? <View style={styles.winDot} /> : null}
              </View>
            </View>
          ))}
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
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 18,
    borderCurve: 'continuous',
    paddingHorizontal: 18,
    paddingVertical: 16,
    justifyContent: 'space-between',
    boxShadow: SUNLIT_SHADOWS.card,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: SUNLIT_COLORS.textSecondary,
  },
  subKicker: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  matchupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: SUNLIT_COLORS.border,
    gap: 8,
  },
  matchupSide: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 5,
  },
  matchupRight: {
    alignItems: 'flex-end',
  },
  symbolTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  scorePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scoreTag: {
    fontSize: 11,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  vsPill: {
    backgroundColor: SUNLIT_COLORS.canvas,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  vsBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textSecondary,
  },
  rowsContainer: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: SUNLIT_COLORS.canvas,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: 14,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    marginVertical: 8,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 6,
  },
  metricRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.border,
  },
  cellLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cellRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
  },
  winDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: SUNLIT_COLORS.safe,
  },
  metricLabel: {
    width: 96,
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  cellValue: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  cellValueWin: {
    color: SUNLIT_COLORS.textPrimary,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 10,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.attributionText,
  },
})
