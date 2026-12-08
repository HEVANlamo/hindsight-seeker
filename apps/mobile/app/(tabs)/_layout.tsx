import { Slot } from 'expo-router'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { MainPagerContainer } from '@/src/components/MainPagerContainer'
import { SUNLIT_COLORS } from '@/src/theme/tokens'

export default function TabsLayout() {
  return (
    <View style={styles.root}>
      <MainPagerContainer />
      <View style={styles.hiddenSlot} pointerEvents="none">
        <Slot />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SUNLIT_COLORS.canvas,
  },
  hiddenSlot: {
    display: 'none',
  },
})
