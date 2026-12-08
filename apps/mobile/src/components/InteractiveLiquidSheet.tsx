import { BlurView } from 'expo-blur'
import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler'
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { LiquidGlassSheet } from '@/src/components/GlassSurface'
import { SUNLIT_COLORS } from '@/src/theme/tokens'

export interface InteractiveLiquidSheetProps {
  visible: boolean
  onClose?: () => void
  onDismiss?: () => void
  title: string
  subtitle?: string
  testID?: string
  backdropTestID?: string
  maxHeightRatio?: number
  sheetStyle?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  children: React.ReactNode
}

const DEFAULT_ENTRY_OFFSET = 420
const DISMISS_DISTANCE_PX = 95
const DISMISS_VELOCITY_Y = 600

export function InteractiveLiquidSheet({
  visible,
  onClose,
  onDismiss,
  title,
  subtitle,
  testID,
  backdropTestID,
  maxHeightRatio = 0.9,
  sheetStyle,
  contentStyle,
  children,
}: InteractiveLiquidSheetProps) {
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const reducedMotion = useReducedMotion()

  const offscreenOffset = Math.max(DEFAULT_ENTRY_OFFSET, Math.ceil(windowHeight))
  const offscreenOffsetRef = useRef(offscreenOffset)
  useEffect(() => {
    offscreenOffsetRef.current = offscreenOffset
  }, [offscreenOffset])
  const dismissDistance = Math.max(DEFAULT_ENTRY_OFFSET, Math.round(windowHeight * 0.95))
  const translateY = useSharedValue(reducedMotion ? 0 : offscreenOffset)
  const dismissingRef = useRef(false)

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose()
      return
    }
    onDismiss?.()
  }, [onClose, onDismiss])

  const finishAnimatedDismiss = useCallback(() => {
    dismissingRef.current = false
    handleClose()
  }, [handleClose])

  const handleAnimatedDismiss = useCallback(() => {
    if (dismissingRef.current) {
      return
    }
    dismissingRef.current = true
    if (reducedMotion) {
      finishAnimatedDismiss()
      return
    }
    translateY.set(
      withSpring(
        dismissDistance,
        {
          damping: 30,
          stiffness: 340,
          overshootClamping: true,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          'worklet'
          if (finished) {
            scheduleOnRN(finishAnimatedDismiss)
          }
        },
      ),
    )
  }, [dismissDistance, finishAnimatedDismiss, reducedMotion, translateY])

  useEffect(() => {
    if (!visible) {
      return
    }
    dismissingRef.current = false
    if (reducedMotion) {
      translateY.set(0)
      return
    }
    translateY.set(offscreenOffsetRef.current)
    translateY.set(
      withSpring(0, {
        damping: 28,
        stiffness: 320,
        overshootClamping: true,
        reduceMotion: ReduceMotion.System,
      }),
    )
  }, [reducedMotion, translateY, visible])

  const headerPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .onUpdate((event) => {
          'worklet'
          translateY.set(
            event.translationY >= 0 ? event.translationY : event.translationY * 0.1,
          )
        })
        .onEnd((event) => {
          'worklet'
          if (event.translationY > DISMISS_DISTANCE_PX || event.velocityY > DISMISS_VELOCITY_Y) {
            translateY.set(
              withSpring(
                dismissDistance,
                {
                  damping: 30,
                  stiffness: 340,
                  velocity: event.velocityY,
                  overshootClamping: true,
                  reduceMotion: ReduceMotion.System,
                },
                (finished) => {
                  'worklet'
                  if (finished) {
                    scheduleOnRN(handleClose)
                  }
                },
              ),
            )
            return
          }

          translateY.set(
            withSpring(0, {
              damping: 24,
              stiffness: 320,
              velocity: event.velocityY,
              overshootClamping: true,
              reduceMotion: ReduceMotion.System,
            }),
          )
        }),
    [dismissDistance, handleClose, translateY],
  )

  const backdropAnimatedStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      translateY.get(),
      [0, dismissDistance],
      [1, 0],
      Extrapolation.CLAMP,
    )
    return {
      opacity: progress,
    }
  }, [dismissDistance])

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.get() }],
  }))

  const maxSheetHeight = Math.max(320, Math.round(windowHeight * maxHeightRatio))

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={handleClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropAnimatedStyle]}>
          <BlurView
            tint="light"
            intensity={18}
            experimentalBlurMethod="dimezisBlurView"
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdropDimTint]} />
          <Pressable
            testID={backdropTestID ?? (testID ? `${testID}-backdrop` : 'liquid-sheet-backdrop')}
            accessibilityRole="button"
            accessibilityLabel="Dismiss sheet"
            android_ripple={null as unknown as undefined}
            onPress={handleAnimatedDismiss}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          pointerEvents="box-none"
          style={styles.keyboardAvoider}
        >
          <Animated.View
            style={[
              styles.sheetContainer,
              { maxHeight: maxSheetHeight },
              sheetAnimatedStyle,
            ]}
          >
            <LiquidGlassSheet testID={testID} style={[styles.sheetSurface, sheetStyle]}>
              <GestureDetector gesture={headerPanGesture}>
                <View
                  testID={testID ? `${testID}-header` : 'liquid-sheet-header'}
                  style={styles.grabberHeader}
                >
                  <View style={styles.grabberBar} />
                  <View style={styles.headerTextBlock}>
                    <Text style={styles.title}>{title}</Text>
                    {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
                  </View>
                </View>
              </GestureDetector>

              <View
                style={[
                  styles.body,
                  { paddingBottom: Math.max(insets.bottom, 20) + 12 },
                  contentStyle,
                ]}
              >
                {children}
              </View>
            </LiquidGlassSheet>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  backdropDimTint: {
    backgroundColor: SUNLIT_COLORS.backdropDim,
  },
  keyboardAvoider: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    width: '100%',
  },
  sheetSurface: {
    width: '100%',
    maxHeight: '100%',
  },
  grabberHeader: {
    paddingTop: 10,
    paddingBottom: 10,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
  },
  grabberBar: {
    width: 40,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(11, 18, 32, 0.16)',
  },
  headerTextBlock: {
    width: '100%',
    gap: 2,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: SUNLIT_COLORS.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  body: {
    flexShrink: 1,
    paddingHorizontal: 18,
  },
})
