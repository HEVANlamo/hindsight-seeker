import React from 'react'
import {
  type GestureResponderEvent,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { triggerSelectionHaptic } from '@/src/services/haptics'
import { SPRING_PRESETS } from '@/src/theme/tokens'

export const SPRING_CONFIG = {
  ...SPRING_PRESETS.press,
  reduceMotion: ReduceMotion.System,
} as const

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

export interface SpringPressableProps extends Omit<PressableProps, 'style' | 'android_ripple'> {
  haptic?: boolean
  style?: StyleProp<ViewStyle>
  android_ripple?: null
  children?: React.ReactNode
}

export function SpringPressable({
  haptic = false,
  disabled,
  onPressIn,
  onPressOut,
  style,
  children,
  android_ripple: _ignoredRipple,
  ...rest
}: SpringPressableProps) {
  const reducedMotion = useReducedMotion()
  const scale = useSharedValue(1)
  const opacity = useSharedValue(1)

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
    opacity: opacity.get(),
  }))

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!disabled) {
      if (reducedMotion) {
        scale.set(1)
        opacity.set(withTiming(0.84, { duration: 90 }))
      } else {
        scale.set(withSpring(0.975, SPRING_CONFIG))
        opacity.set(withSpring(0.92, SPRING_CONFIG))
      }
      if (haptic) {
        void triggerSelectionHaptic()
      }
    }
    onPressIn?.(event)
  }

  const handlePressOut = (event: GestureResponderEvent) => {
    if (reducedMotion) {
      scale.set(1)
      opacity.set(withTiming(1, { duration: 110 }))
    } else {
      scale.set(withSpring(1, SPRING_CONFIG))
      opacity.set(withSpring(1, SPRING_CONFIG))
    }
    onPressOut?.(event)
  }

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      android_ripple={null as unknown as undefined}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[animatedStyle, style]}
    >
      {children}
    </AnimatedPressable>
  )
}
