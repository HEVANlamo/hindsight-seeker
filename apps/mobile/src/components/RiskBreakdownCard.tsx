import { Ionicons } from '@expo/vector-icons'
import type { PocketRiskScore, RiskFactor, RiskFactorId } from '@tapcheck/shared'
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SpringPressable } from '@/src/components/SpringPressable'
import { getRiskPalette, GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export interface RiskBreakdownCardProps {
  riskScore: PocketRiskScore
  warnings?: string[]
}

const FACTOR_ORDER: RiskFactorId[] = [
  'liquidity_depth',
  'holder_concentration',
  'token_security',
  'pool_age_sell_pressure',
  'market_integrity',
]

const FACTOR_TITLES: Record<RiskFactorId, string> = {
  liquidity_depth: 'Pool Cash',
  holder_concentration: 'Top Holders',
  token_security: 'Owner Controls',
  pool_age_sell_pressure: 'Pool Age & Flow',
  market_integrity: 'Price Match',
}

function formatTokenSecuritySummary(rawMetric: string): string {
  const mintActive = /mint authority active/i.test(rawMetric)
  const freezeActive = /freeze authority active/i.test(rawMetric)
  const mintRevoked = /mint revoked/i.test(rawMetric)
  const freezeRevoked = /freeze revoked/i.test(rawMetric)

  let headline = 'Authority checked'
  if (mintActive && freezeActive) {
    headline = 'Owner can still mint coins & freeze wallets'
  } else if (mintActive) {
    headline = 'Owner can still mint coins'
  } else if (freezeActive) {
    headline = 'Owner can freeze wallets'
  } else if (mintRevoked && freezeRevoked) {
    headline = "Owner can't print more coins"
  } else if (mintRevoked) {
    headline = "Owner can't print more coins"
  }

  return rawMetric ? `${headline} · ${rawMetric}` : headline
}

function formatFactorSummary(factor: RiskFactor): string {
  switch (factor.id) {
    case 'liquidity_depth':
      return `${factor.rawMetric} cash in pool`
    case 'holder_concentration':
      return `Top 10 wallets hold ${factor.rawMetric}`
    case 'token_security':
      return formatTokenSecuritySummary(factor.rawMetric)
    case 'pool_age_sell_pressure':
      return `Pool age & 1h trading flow · ${factor.rawMetric}`
    case 'market_integrity':
      return `DEX vs market price · ${factor.rawMetric}`
    default:
      return factor.rawMetric
  }
}

export function RiskBreakdownCard({ riskScore, warnings = [] }: RiskBreakdownCardProps) {
  const [listExpanded, setListExpanded] = useState(false)
  const [expandedFactors, setExpandedFactors] = useState<Partial<Record<RiskFactorId, boolean>>>({})
  const factorById = new Map<RiskFactorId, RiskFactor>(riskScore.factors.map((f) => [f.id, f]))

  const toggleFactor = (id: RiskFactorId) => {
    setExpandedFactors((prev) => ({
      ...prev,
      [id]: !prev[id],
    }))
  }

  const toggleLabel = riskScore.isPartial ? 'Why this score? · 5 checks · Partial' : 'Why this score? · 5 checks'

  return (
    <View testID="risk-breakdown-card" style={styles.container}>
      <SpringPressable
        haptic={false}
        testID="risk-breakdown-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded: listExpanded }}
        onPress={() => setListExpanded((prev) => !prev)}
        style={styles.toggleRow}
      >
        <View style={styles.toggleLeft}>
          <Ionicons name="shield-outline" size={16} color={SUNLIT_COLORS.accent} />
          <Text style={styles.toggleLabel}>{toggleLabel}</Text>
        </View>
        <Ionicons name={listExpanded ? 'chevron-up' : 'chevron-down'} size={18} color={SUNLIT_COLORS.textSecondary} />
      </SpringPressable>

      {listExpanded ? (
        <View style={styles.expandedSection}>
          {riskScore.isPartial ? (
            <View testID="risk-partial-badge" style={styles.partialNotice}>
              <Ionicons name="information-circle-outline" size={15} color={SUNLIT_COLORS.warnFg} />
              <Text style={styles.partialNoticeText}>
                Partial data ({riskScore.availableMaxScore}/100 active) — unavailable checks omitted
              </Text>
            </View>
          ) : null}

          <View style={styles.factorsList}>
            {FACTOR_ORDER.map((id, index) => {
              const factor = factorById.get(id)
              if (!factor) {
                return null
              }
              const isAvailable = factor.available && factor.status !== 'UNAVAILABLE'
              const palette = getRiskPalette(isAvailable ? factor.status : 'UNAVAILABLE')
              const isFactorExpanded = Boolean(expandedFactors[factor.id])

              return (
                <SpringPressable
                  key={factor.id}
                  haptic={false}
                  testID={`risk-factor-${factor.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isFactorExpanded }}
                  onPress={() => toggleFactor(factor.id)}
                  style={[styles.factorRow, index > 0 ? styles.factorRowBorder : undefined]}
                >
                  <View style={styles.factorTopRow}>
                    <View style={styles.factorTitleRow}>
                      <View
                        style={[
                          styles.statusDot,
                          { backgroundColor: isAvailable ? palette.fg : SUNLIT_COLORS.textMuted },
                        ]}
                      />
                      <Text style={styles.factorLabel} numberOfLines={1}>
                        {FACTOR_TITLES[factor.id]}
                      </Text>
                    </View>

                    <View style={styles.factorMetaRow}>
                      <Text
                        style={[styles.factorScoreText, { color: isAvailable ? palette.fg : SUNLIT_COLORS.textMuted }]}
                      >
                        {isAvailable ? `${factor.score}/${factor.maxScore}` : `--/${factor.maxScore}`}
                      </Text>
                      <Ionicons
                        name={isFactorExpanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color={SUNLIT_COLORS.textMuted}
                      />
                    </View>
                  </View>

                  {isAvailable ? (
                    <Text style={styles.factorSummaryText}>{formatFactorSummary(factor)}</Text>
                  ) : (
                    <Text style={styles.unavailableText}>Unavailable (Analyst+)</Text>
                  )}

                  {isFactorExpanded && factor.explanation ? (
                    <Text style={styles.factorExplanationText}>{factor.explanation}</Text>
                  ) : null}
                </SpringPressable>
              )
            })}
          </View>

          {warnings.length > 0 ? (
            <View style={styles.warningsBox}>
              {warnings.map((w, idx) => (
                <Text key={`${idx}-${w}`} style={styles.warningText}>
                  • {w}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 4,
    backgroundColor: SUNLIT_COLORS.surface,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.card,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 4,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 2,
    gap: 10,
  },
  toggleLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  expandedSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 8,
  },
  partialNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  partialNoticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    color: SUNLIT_COLORS.warnFg,
    fontWeight: '600',
  },
  factorsList: {
    gap: 0,
  },
  factorRow: {
    paddingVertical: 12,
    paddingHorizontal: 2,
    gap: 4,
  },
  factorRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  factorTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  factorTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  factorLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    flex: 1,
  },
  factorMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  factorScoreText: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
  factorSummaryText: {
    fontSize: 13,
    lineHeight: 18,
    color: SUNLIT_COLORS.textSecondary,
    paddingLeft: 16,
  },
  unavailableText: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.warnFg,
    fontWeight: '500',
    paddingLeft: 16,
  },
  factorExplanationText: {
    fontSize: 12,
    lineHeight: 17,
    color: SUNLIT_COLORS.textPrimary,
    marginTop: 6,
    marginLeft: 16,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  warningsBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SUNLIT_COLORS.hairline,
    paddingTop: 8,
    gap: 4,
  },
  warningText: {
    fontSize: 12,
    color: SUNLIT_COLORS.warnFg,
  },
})
