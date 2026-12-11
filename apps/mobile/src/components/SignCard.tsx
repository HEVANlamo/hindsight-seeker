import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { SignCardData } from '@/src/services/signCard'
import { SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export function SignCard({ card }: { card: SignCardData }) {
  if (card.items.length === 0) return null
  return (
    <View testID="sell-confirmation-summary" style={styles.box}>
      {card.items.map((item) => (
        <View key={item.key} testID={`sign-card-${item.key}`} style={styles.row}>
          <Text style={styles.label}>{item.label}</Text>
          <Text style={styles.value}>{item.value}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  value: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    textAlign: 'right',
    ...TABULAR_NUMS_STYLE,
  },
})
