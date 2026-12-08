import { formatTicker, type TraderArchetype, type WalletMirrorResponse } from '@tapcheck/shared'
import React from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import { formatCompactUsd, formatPct, SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export const ARCHETYPE_ART: Record<TraderArchetype, number> = {
  DIAMOND_VAULT: require('../../assets/art/diamond-vault.png') as number,
  PAPER_HANDS: require('../../assets/art/paper-hands.png') as number,
  RUG_DODGER: require('../../assets/art/rug-dodger.png') as number,
  LONGTAIL_HUNTER: require('../../assets/art/longtail-hunter.png') as number,
}

export interface WrappedShareCardProps {
  mirror: WalletMirrorResponse
  seekerVerified?: boolean
  cardRef?: React.Ref<React.ComponentRef<typeof View>>
}

export function WrappedShareCard({
  mirror,
  seekerVerified = false,
  cardRef,
}: WrappedShareCardProps) {
  const topMissed = mirror.paperHandsTop[0]
  const topDodge = mirror.bestDodges[0]
  const verdictDelta =
    mirror.archetype === 'RUG_DODGER'
      ? `Dodged ${formatCompactUsd(mirror.totalDodgedUsd)}`
      : `Missed ${formatCompactUsd(mirror.totalMissedUsd)}`

  return (
    <View ref={cardRef} collapsable={false} testID="wrapped-share-card" style={styles.card}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.brandOverline}>HINDSIGHT WRAPPED</Text>
          <Text style={styles.walletLabel}>{mirror.displayLabel}</Text>
        </View>
        {seekerVerified ? (
          <View style={styles.sgtBadge}>
            <Text style={styles.sgtText}>Seeker SGT Verified</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.artStage}>
        <Image source={ARCHETYPE_ART[mirror.archetype]} style={styles.artImage} resizeMode="contain" />
        <Text style={styles.archetypeTitle}>{mirror.archetypeTitle}</Text>
        <Text style={styles.verdictMetric}>{verdictDelta}</Text>
      </View>

      <View style={styles.storyRows}>
        <View style={styles.storyBox}>
          <Text style={styles.storyLabel}>THE ONE THAT GOT AWAY</Text>
          <Text style={styles.storyValue}>
            {topMissed
              ? `${formatTicker(topMissed.symbol)} · +${formatCompactUsd(topMissed.missedDeltaUsd)}`
              : 'No paper-hands exits'}
          </Text>
        </View>
        <View style={styles.storyBox}>
          <Text style={styles.storyLabel}>BEST DODGE</Text>
          <Text style={styles.storyValue}>
            {topDodge
              ? `${formatTicker(topDodge.symbol)} · Saved ${formatCompactUsd(Math.abs(topDodge.missedDeltaUsd))}`
              : 'No dodged drawdowns'}
          </Text>
        </View>
        <View style={styles.storyBox}>
          <Text style={styles.storyLabel}>VS. JUST HOLDING SOL</Text>
          <Text style={styles.storyValue}>
            {`${formatCompactUsd(mirror.actualPortfolioUsd)} vs ${formatCompactUsd(mirror.ifHeldSolUsd)} (${formatPct(mirror.solBenchmarkDeltaPct)})`}
          </Text>
        </View>
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerText}>Data by CoinGecko</Text>
        <Text style={styles.footerSub}>hindsight.solana</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    width: 360,
    height: 450, // 1080x1350 (4:5) proportion
    backgroundColor: SUNLIT_COLORS.canvas,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    padding: 20,
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandOverline: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: SUNLIT_COLORS.accent,
  },
  walletLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  sgtBadge: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sgtText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  artStage: {
    alignItems: 'center',
    gap: 4,
  },
  artImage: {
    width: 120,
    height: 120,
  },
  archetypeTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  verdictMetric: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  storyRows: {
    gap: 8,
  },
  storyBox: {
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  storyLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: SUNLIT_COLORS.textMuted,
  },
  storyValue: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.border,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.attributionText,
  },
  footerSub: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
})
