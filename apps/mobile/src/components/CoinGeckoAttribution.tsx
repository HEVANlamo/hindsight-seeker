import { COINGECKO_ATTRIBUTION } from '@tapcheck/shared'
import React from 'react'
import { Linking, StyleSheet, Text, View } from 'react-native'
import { SpringPressable } from '@/src/components/SpringPressable'
import { GLASS_RADII, SUNLIT_COLORS, SUNLIT_SHADOWS } from '@/src/theme/tokens'

export interface CoinGeckoAttributionProps {
  compact?: boolean
}

export function CoinGeckoAttribution({ compact = false }: CoinGeckoAttributionProps) {
  const openUrl = (url: string) => {
    void Linking.openURL(url).catch(() => undefined)
  }

  return (
    <View testID="coingecko-attribution" style={[styles.container, compact ? styles.containerCompact : undefined]}>
      <View style={styles.frostedPill}>
        <SpringPressable
          haptic={false}
          accessibilityRole="link"
          accessibilityLabel="Data powered by CoinGecko API"
          testID="coingecko-api-link"
          onPress={() => openUrl(COINGECKO_ATTRIBUTION.COINGECKO_API_URL)}
          style={styles.linkButton}
        >
          <Text style={styles.primaryLinkText}>{COINGECKO_ATTRIBUTION.LABEL}</Text>
        </SpringPressable>

        <Text style={styles.separator}>•</Text>

        <SpringPressable
          haptic={false}
          accessibilityRole="link"
          accessibilityLabel="View on GeckoTerminal"
          testID="geckoterminal-link"
          onPress={() => openUrl(COINGECKO_ATTRIBUTION.GECKOTERMINAL_URL)}
          style={styles.linkButton}
        >
          <Text style={styles.secondaryLinkText}>GeckoTerminal</Text>
        </SpringPressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: 'transparent',
  },
  containerCompact: {
    paddingVertical: 6,
  },
  frostedPill: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  linkButton: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  primaryLinkText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.attributionText,
    textDecorationLine: 'underline',
  },
  separator: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  secondaryLinkText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    textDecorationLine: 'underline',
  },
})
