import { router } from 'expo-router'
import React, { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  Gesture,
  GestureDetector,
  type GestureType,
} from 'react-native-gesture-handler'

export { useOuterSwipeRef } from '@/src/components/MainPagerContainer'

export const TAB_ROUTES = ['/(tabs)', '/(tabs)/shield', '/(tabs)/alerts'] as const
export type TapCheckTabRoute = (typeof TAB_ROUTES)[number]

export interface SwipeTabWrapperProps {
  currentRoute: TapCheckTabRoute
  children: React.ReactNode
}

/**
 * Legacy compatibility wrapper retained for isolated screen/route usage.
 * The primary 1:1 horizontal tab pager lives in `MainPagerContainer`.
 */
export function SwipeTabWrapper({ currentRoute, children }: SwipeTabWrapperProps) {
  const [panRef] = useState<React.RefObject<GestureType | undefined>>(() => ({
    current: undefined,
  }))

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .withRef(panRef)
        .activeOffsetX([-24, 24])
        .failOffsetY([-12, 12])
        .runOnJS(true)
        .onEnd((event) => {
          if (Math.abs(event.translationX) > 56 || Math.abs(event.velocityX) > 450) {
            const swipeLeft =
              event.translationX < 0 ||
              (Math.abs(event.translationX) < 8 && event.velocityX < 0)
            const currentIndex = TAB_ROUTES.indexOf(currentRoute)
            if (currentIndex === -1) {
              return
            }
            const nextIndex = currentIndex + (swipeLeft ? 1 : -1)
            if (nextIndex < 0 || nextIndex >= TAB_ROUTES.length) {
              return
            }
            router.navigate(TAB_ROUTES[nextIndex])
          }
        }),
    [currentRoute, panRef],
  )

  return (
    <GestureDetector gesture={panGesture}>
      <View style={styles.fill}>{children}</View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
})
