import React, { useEffect, useRef, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'

export interface BrandIntroOverlayProps {
  durationMs?: number
  onFinish?: () => void
}

const SPLASH_EMBLEM = require('../../assets/images/splash-icon.png') as number

const SUNLIT_CANVAS = '#F5F7FB'
const INK_PRIMARY = '#0B1220'
const INK_SECONDARY = '#5B6475'

export function BrandIntroOverlay({
  durationMs = 550,
  onFinish,
}: BrandIntroOverlayProps) {
  const [completed, setCompleted] = useState(false)
  const onFinishRef = useRef(onFinish)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    onFinishRef.current = onFinish
  }, [onFinish])

  const scale = useSharedValue(reducedMotion ? 1 : 0.94)
  const opacity = useSharedValue(1)

  useEffect(() => {
    if (!reducedMotion) {
      scale.set(
        withSequence(
          withSpring(1.02, {
            damping: 24,
            stiffness: 300,
            overshootClamping: true,
            reduceMotion: ReduceMotion.System,
          }),
          withSpring(1, {
            damping: 28,
            stiffness: 340,
            overshootClamping: true,
            reduceMotion: ReduceMotion.System,
          }),
        ),
      )
    }

    const fadeDuration = Math.min(220, durationMs)
    const fadeDelay = Math.max(0, durationMs - fadeDuration)
    opacity.set(
      withDelay(
        fadeDelay,
        withTiming(0, {
          duration: fadeDuration,
          easing: Easing.bezier(0.23, 1, 0.32, 1),
          reduceMotion: ReduceMotion.System,
        }),
      ),
    )

    const timer = setTimeout(() => {
      setCompleted(true)
      onFinishRef.current?.()
    }, durationMs)

    return () => {
      clearTimeout(timer)
    }
  }, [durationMs, opacity, reducedMotion, scale])

  const overlayAnimatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }))

  const emblemAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }))

  if (completed) {
    return null
  }

  return (
    <Animated.View
      testID="brand-intro-overlay"
      pointerEvents="none"
      style={[styles.overlay, overlayAnimatedStyle]}
    >
      <Animated.View style={[styles.centerStack, emblemAnimatedStyle]}>
        <View style={styles.emblemAura}>
          <Image
            source={SPLASH_EMBLEM}
            style={styles.emblemImage}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        </View>
        <Text style={styles.brandName}>Hindsight</Text>
        <Text style={styles.tagline}>20/20 Solana Hindsight.</Text>
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 999,
    backgroundColor: SUNLIT_CANVAS,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerStack: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emblemAura: {
    width: 112,
    height: 112,
    borderRadius: 34,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(220, 229, 242, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 12px 32px rgba(11, 18, 32, 0.08)',
  },
  emblemImage: {
    width: 84,
    height: 84,
  },
  brandName: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: INK_PRIMARY,
  },
  tagline: {
    fontSize: 14,
    fontWeight: '600',
    color: INK_SECONDARY,
    letterSpacing: 0.2,
  },
})
