import { BlurView } from 'expo-blur'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { AnimatedTabIcon, type AnimatedTabIconKind } from '@/src/components/AnimatedTabIcon'
import { SpringPressable } from '@/src/components/SpringPressable'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import { GLASS_COLORS, SUNLIT_COLORS, SUNLIT_SHADOWS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

const TAB_META: Record<
  string,
  { label: string; iconKind: AnimatedTabIconKind }
> = {
  index: {
    label: 'Check',
    iconKind: 'forecast',
  },
  train: {
    label: 'Train',
    iconKind: 'train',
  },
  shield: {
    label: 'Track Record',
    iconKind: 'track_record',
  },
  alerts: {
    label: 'Alerts',
    iconKind: 'alerts',
  },
}

export interface FloatingTabRoute {
  key: string
  name: string
  params?: object
}

const DEFAULT_ROUTES: FloatingTabRoute[] = [
  { key: 'index', name: 'index' },
  { key: 'train', name: 'train' },
  { key: 'alerts', name: 'alerts' },
]

const BOTTOM_SCRIM_COLORS: readonly [string, string] = [
  'rgba(245, 247, 251, 0)',
  'rgba(245, 247, 251, 0.92)',
]

const SPECULAR_RIM_GRADIENT: readonly [string, string, string] = [
  'rgba(255, 255, 255, 0.78)',
  'rgba(255, 255, 255, 0.14)',
  'rgba(255, 255, 255, 0)',
]

const LENS_TOP_SHEEN: readonly [string, string] = [
  'rgba(255, 255, 255, 0.96)',
  'rgba(255, 255, 255, 0.08)',
]

const TELEGRAM_BLUE = GLASS_COLORS.telegramBlue

export interface FloatingTabBarProps {
  activeIndex?: number
  pagerProgress?: SharedValue<number>
  onSelectTab?: (index: number) => void
  badges?: Partial<Record<string, number>>
  state?: {
    index: number
    routes: FloatingTabRoute[]
  }
  descriptors?: Record<
    string,
    {
      options: {
        title?: string
        tabBarAccessibilityLabel?: string
        tabBarButtonTestID?: string
      }
    }
  >
  emitter?: {
    emit: (options: {
      type: 'tabPress' | 'tabLongPress'
      target: string
      canPreventDefault?: boolean
    }) => unknown
  }
  navigateToTab?: (routeKey: string) => void
  navigation?: {
    emit: (event: {
      type: 'tabPress' | 'tabLongPress'
      target: string
      canPreventDefault?: boolean
    }) => { defaultPrevented?: boolean }
    navigate: (name: string, params?: object) => void
  }
  insets?: {
    top: number
    right: number
    bottom: number
    left: number
  }
}

export function FloatingTabBar({
  activeIndex,
  pagerProgress,
  onSelectTab,
  badges,
  state,
  descriptors,
  emitter,
  navigateToTab,
  navigation,
  insets: tabInsets,
}: FloatingTabBarProps) {
  const safeAreaInsets = useSafeAreaInsets()
  const reducedMotion = useReducedMotion()
  const [innerWidth, setInnerWidth] = useState(0)
  const [dragHoverIndex, setDragHoverIndex] = useState<number | null>(null)

  const routes = useMemo(
    () => (state?.routes && state.routes.length > 0 ? state.routes : DEFAULT_ROUTES),
    [state?.routes],
  )
  const resolvedIndex = activeIndex ?? state?.index ?? 0
  const bottomOffset = Math.max(tabInsets?.bottom ?? safeAreaInsets.bottom, 16) + 8
  const slotWidth = routes.length > 0 ? innerWidth / routes.length : 0
  const maxSlotIndex = Math.max(0, routes.length - 1)
  const fallbackCapsuleWidth = `${100 / Math.max(1, routes.length)}%` as `${number}%`

  const lensX = useSharedValue(0)
  const dropletScaleX = useSharedValue(1)
  const dropletScaleY = useSharedValue(1)
  const isDragging = useSharedValue(0)
  const hoverIndexSv = useSharedValue(resolvedIndex)
  const slotWidthSv = useSharedValue(slotWidth)
  const maxIndexSv = useSharedValue(maxSlotIndex)
  const reducedMotionSv = useSharedValue(reducedMotion ? 1 : 0)

  useEffect(() => {
    slotWidthSv.set(slotWidth)
    maxIndexSv.set(maxSlotIndex)
    reducedMotionSv.set(reducedMotion ? 1 : 0)
  }, [maxIndexSv, maxSlotIndex, reducedMotion, reducedMotionSv, slotWidth, slotWidthSv])

  useEffect(() => {
    if (slotWidth <= 0 || isDragging.get() === 1) {
      return
    }
    const targetX = Math.max(0, Math.min(maxSlotIndex * slotWidth, resolvedIndex * slotWidth))
    if (reducedMotion) {
      lensX.set(targetX)
    } else {
      lensX.set(
        withSpring(targetX, {
          damping: 32,
          stiffness: 380,
          overshootClamping: true,
          reduceMotion: ReduceMotion.System,
        }),
      )
    }
  }, [isDragging, lensX, maxSlotIndex, reducedMotion, resolvedIndex, slotWidth])

  const selectTabByIndex = useCallback(
    (index: number, currentFocusedIndex: number) => {
      const targetRoute = routes[index]
      if (!targetRoute) {
        return
      }
      const event = (
        emitter
          ? emitter.emit({
              type: 'tabPress',
              target: targetRoute.key,
              canPreventDefault: true,
            })
          : navigation?.emit({
              type: 'tabPress',
              target: targetRoute.key,
              canPreventDefault: true,
            })
      ) as { defaultPrevented?: boolean } | undefined

      if (index !== currentFocusedIndex && !event?.defaultPrevented) {
        if (onSelectTab) {
          onSelectTab(index)
        } else if (navigateToTab) {
          navigateToTab(targetRoute.key)
        } else {
          navigation?.navigate(targetRoute.name, targetRoute.params)
        }
      }
    },
    [emitter, navigateToTab, navigation, onSelectTab, routes],
  )

  const handleDragHoverSlot = useCallback((nextIdx: number) => {
    setDragHoverIndex(nextIdx)
    void triggerSelectionHaptic()
  }, [])

  const handleDragCommit = useCallback(
    (targetIdx: number) => {
      setDragHoverIndex(null)
      selectTabByIndex(targetIdx, resolvedIndex)
    },
    [resolvedIndex, selectTabByIndex],
  )

  const dockPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-6, 6])
        .failOffsetY([-22, 22])
        .onBegin((event) => {
          'worklet'
          const sw = slotWidthSv.get()
          const maxIdx = maxIndexSv.get()
          if (sw <= 0) {
            return
          }
          const maxX = maxIdx * sw
          const nextX = Math.max(0, Math.min(maxX, event.x - sw / 2))
          const nextIdx = Math.max(0, Math.min(maxIdx, Math.floor(event.x / sw)))
          isDragging.set(1)
          lensX.set(nextX)
          hoverIndexSv.set(nextIdx)
          if (reducedMotionSv.get() === 0) {
            dropletScaleX.set(
              withSpring(1.08, {
                damping: 26,
                stiffness: 340,
                overshootClamping: true,
                reduceMotion: ReduceMotion.System,
              }),
            )
            dropletScaleY.set(
              withSpring(1.05, {
                damping: 26,
                stiffness: 340,
                overshootClamping: true,
                reduceMotion: ReduceMotion.System,
              }),
            )
          }
        })
        .onUpdate((event) => {
          'worklet'
          const sw = slotWidthSv.get()
          const maxIdx = maxIndexSv.get()
          if (sw <= 0) {
            return
          }
          const maxX = maxIdx * sw
          const nextX = Math.max(0, Math.min(maxX, event.x - sw / 2))
          lensX.set(nextX)

          const nextIdx = Math.max(0, Math.min(maxIdx, Math.round(nextX / sw)))
          if (nextIdx !== hoverIndexSv.get()) {
            hoverIndexSv.set(nextIdx)
            scheduleOnRN(handleDragHoverSlot, nextIdx)
          }
        })
        .onEnd(() => {
          'worklet'
          const sw = slotWidthSv.get()
          const maxIdx = maxIndexSv.get()
          if (sw <= 0) {
            isDragging.set(0)
            return
          }
          const maxX = maxIdx * sw
          const targetIdx = Math.max(0, Math.min(maxIdx, Math.round(lensX.get() / sw)))
          const targetX = Math.max(0, Math.min(maxX, targetIdx * sw))

          dropletScaleX.set(
            withSpring(1, {
              damping: 32,
              stiffness: 380,
              overshootClamping: true,
              reduceMotion: ReduceMotion.System,
            }),
          )
          dropletScaleY.set(
            withSpring(1, {
              damping: 32,
              stiffness: 380,
              overshootClamping: true,
              reduceMotion: ReduceMotion.System,
            }),
          )

          if (reducedMotionSv.get() === 1) {
            lensX.set(targetX)
            isDragging.set(0)
          } else {
            lensX.set(
              withSpring(
                targetX,
                {
                  damping: 32,
                  stiffness: 380,
                  overshootClamping: true,
                  reduceMotion: ReduceMotion.System,
                },
                () => {
                  'worklet'
                  isDragging.set(0)
                },
              ),
            )
          }
          scheduleOnRN(handleDragCommit, targetIdx)
        })
        .onFinalize(() => {
          'worklet'
          if (isDragging.get() === 1) {
            const sw = slotWidthSv.get()
            const maxIdx = maxIndexSv.get()
            const targetIdx =
              sw > 0 ? Math.max(0, Math.min(maxIdx, Math.round(lensX.get() / sw))) : 0
            dropletScaleX.set(1)
            dropletScaleY.set(1)
            isDragging.set(0)
            scheduleOnRN(handleDragCommit, targetIdx)
          }
        }),
    [
      dropletScaleX,
      dropletScaleY,
      handleDragCommit,
      handleDragHoverSlot,
      hoverIndexSv,
      isDragging,
      lensX,
      maxIndexSv,
      reducedMotionSv,
      slotWidthSv,
    ],
  )

  const capsuleAnimatedStyle = useAnimatedStyle(() => {
    const sw = slotWidthSv.get()
    const maxIdx = maxIndexSv.get()
    const maxX = Math.max(0, maxIdx * sw)

    let translateX = lensX.get()
    let pagerScaleX = 1

    if (isDragging.get() === 0 && pagerProgress && sw > 0) {
      const clampedProgress = Math.max(0, Math.min(maxIdx, pagerProgress.get()))
      translateX = Math.max(0, Math.min(maxX, clampedProgress * sw))
      pagerScaleX = interpolate(
        clampedProgress,
        [0, 0.5, 1, 1.5, 2],
        [1, 1.06, 1, 1.06, 1],
        Extrapolation.CLAMP,
      )
    }

    const activeScaleX = isDragging.get() === 1 ? dropletScaleX.get() : pagerScaleX
    const activeScaleY = isDragging.get() === 1 ? dropletScaleY.get() : 1

    return {
      transform: [
        { translateX },
        { scaleX: activeScaleX },
        { scaleY: activeScaleY },
      ],
    }
  })

  const handleInnerLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && nextWidth !== innerWidth) {
      setInnerWidth(nextWidth)
    }
  }

  const effectiveActiveIndex = dragHoverIndex ?? resolvedIndex

  return (
    <View pointerEvents="box-none" style={styles.container}>
      <LinearGradient
        colors={BOTTOM_SCRIM_COLORS}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        pointerEvents="none"
        style={[styles.bottomScrim, { height: bottomOffset + 88 }]}
      />

      <View
        testID="floating-tab-bar"
        style={[styles.dockShadowWrap, { marginBottom: bottomOffset }]}
      >
        <View style={styles.dockClipShell}>
          <BlurView
            pointerEvents="none"
            intensity={80}
            tint="light"
            experimentalBlurMethod="dimezisBlurView"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ceramicDiffuserVeil]} />
          <LinearGradient
            colors={SPECULAR_RIM_GRADIENT}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />

          <GestureDetector gesture={dockPanGesture}>
            <View onLayout={handleInnerLayout} style={styles.dockInner}>
              <Animated.View
                pointerEvents="none"
                testID="floating-tab-active-capsule"
                style={[
                  styles.activeLensCapsule,
                  {
                    width: slotWidth > 0 ? slotWidth : fallbackCapsuleWidth,
                  },
                  capsuleAnimatedStyle,
                ]}
              >
                <LinearGradient
                  colors={LENS_TOP_SHEEN}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  pointerEvents="none"
                  style={styles.lensSpecularTop}
                />
              </Animated.View>

              {routes.map((route, index) => {
                const isFocused = resolvedIndex === index
                const isHighlighted = effectiveActiveIndex === index
                const descriptor = descriptors?.[route.key]
                const options = descriptor?.options
                const meta = TAB_META[route.name] ?? {
                  label: options?.title ?? route.name,
                  iconKind: 'forecast' as AnimatedTabIconKind,
                }
                const badgeCount = badges?.[route.name] ?? badges?.[route.key] ?? 0

                const onPress = () => {
                  selectTabByIndex(index, resolvedIndex)
                }

                const onLongPress = () => {
                  if (emitter) {
                    emitter.emit({
                      type: 'tabLongPress',
                      target: route.key,
                    })
                  } else {
                    navigation?.emit({
                      type: 'tabLongPress',
                      target: route.key,
                    })
                  }
                }

                return (
                  <SpringPressable
                    key={route.key}
                    haptic={false}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isFocused }}
                    accessibilityLabel={options?.tabBarAccessibilityLabel ?? meta.label}
                    testID={options?.tabBarButtonTestID ?? `tab-bar-${route.name}`}
                    onPress={onPress}
                    onLongPress={onLongPress}
                    style={styles.tabSlot}
                  >
                    <View style={styles.iconWrap}>
                      <AnimatedTabIcon
                        testID={`tab-icon-${route.name}`}
                        kind={meta.iconKind}
                        focused={isHighlighted}
                        color={isHighlighted ? TELEGRAM_BLUE : SUNLIT_COLORS.textSecondary}
                        size={23}
                      />
                      {badgeCount > 0 ? (
                        <View testID={`tab-badge-${route.name}`} style={styles.badgePill}>
                          <Text numberOfLines={1} style={styles.badgeText}>
                            {badgeCount > 99 ? '99+' : String(badgeCount)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tabLabel,
                        isHighlighted ? styles.tabLabelActive : undefined,
                      ]}
                    >
                      {meta.label}
                    </Text>
                  </SpringPressable>
                )
              })}
            </View>
          </GestureDetector>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockShadowWrap: {
    height: 64,
    borderRadius: 32,
    marginHorizontal: 16,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  dockClipShell: {
    flex: 1,
    borderRadius: 32,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.88)',
    padding: 4,
  },
  ceramicDiffuserVeil: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
  },
  dockInner: {
    flex: 1,
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
  },
  activeLensCapsule: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  lensSpecularTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 18,
  },
  tabSlot: {
    flex: 1,
    height: '100%',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 4,
  },
  iconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePill: {
    position: 'absolute',
    top: -4,
    right: -12,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: TELEGRAM_BLUE,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FFFFFF',
    ...TABULAR_NUMS_STYLE,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: -0.1,
    color: SUNLIT_COLORS.textSecondary,
  },
  tabLabelActive: {
    fontWeight: '700',
    color: TELEGRAM_BLUE,
  },
})
