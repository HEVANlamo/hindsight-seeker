import { formatTicker } from '@tapcheck/shared'
import React from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { SpringPressable } from '@/src/components/SpringPressable'
import {
  getVerdictPresentationMeta,
  type OpportunityItem,
} from '@/src/services/tradingIntelligenceAdapter'
import {
  formatPct,
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface OpportunitiesSheetProps {
  visible: boolean
  loading: boolean
  items: readonly OpportunityItem[]
  onSelectOpportunity: (item: OpportunityItem) => void
  onClose: () => void
}

export function OpportunitiesSheet({
  visible,
  loading,
  items,
  onSelectOpportunity,
  onClose,
}: OpportunitiesSheetProps) {
  return (
    <InteractiveLiquidSheet
      visible={visible}
      onClose={onClose}
      title="Top Opportunities"
      subtitle="Live ranked Solana setups"
      testID="opportunities-sheet"
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listBody}
      >
        {loading && items.length === 0 ? (
          <View style={styles.stateBox}>
            <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
            <Text style={styles.stateText}>Scanning live setups...</Text>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.stateText}>No live setups available right now.</Text>
          </View>
        ) : (
          items.map((item) => {
            const meta = getVerdictPresentationMeta(item.verdict)
            const changeColor =
              (item.priceChange24hPct ?? 0) >= 0 ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.dangerFg
            return (
              <SpringPressable
                key={item.symbol + item.mint}
                testID={`opportunity-row-${item.symbol}`}
                accessibilityRole="button"
                onPress={() => {
                  onSelectOpportunity(item)
                  onClose()
                }}
                style={styles.rowCard}
              >
                <View style={styles.leftCol}>
                  <View style={styles.titleRow}>
                    <View
                      style={[
                        styles.verdictDot,
                        { backgroundColor: meta.pillColors.dot },
                      ]}
                    />
                    <Text style={styles.symbolText} numberOfLines={1}>
                      {formatTicker(item.symbol)}
                    </Text>
                    <Text style={styles.nameText} numberOfLines={1}>
                      {item.name}
                    </Text>
                  </View>
                </View>

                <View style={styles.priceCol}>
                  <Text style={styles.priceText} numberOfLines={1}>
                    {formatUsd(item.priceUsd)}
                  </Text>
                  <Text style={[styles.changeText, { color: changeColor }]} numberOfLines={1}>
                    {formatPct(item.priceChange24hPct)}
                  </Text>
                </View>

                <View style={styles.verdictCol}>
                  <View
                    style={[
                      styles.verdictPill,
                      {
                        backgroundColor: meta.pillColors.bg,
                        borderColor: meta.pillColors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.verdictPillText, { color: meta.pillColors.text }]}>
                      {item.verdictLabel || meta.verdictLabel}
                    </Text>
                  </View>
                  <Text style={styles.confidenceText}>{`${Math.round(item.confidencePct)}%`}</Text>
                </View>
              </SpringPressable>
            )
          })
        )}
      </ScrollView>
    </InteractiveLiquidSheet>
  )
}

const styles = StyleSheet.create({
  listBody: {
    gap: 8,
    paddingBottom: 12,
  },
  stateBox: {
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stateText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  leftCol: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  verdictDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  symbolText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  nameText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  priceCol: {
    alignItems: 'flex-end',
    gap: 1,
  },
  priceText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  changeText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  verdictCol: {
    alignItems: 'flex-end',
    gap: 2,
    minWidth: 78,
  },
  verdictPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  verdictPillText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  confidenceText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
})
