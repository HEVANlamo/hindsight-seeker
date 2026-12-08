import React, { useEffect, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated'
import { SpringPressable } from '@/src/components/SpringPressable'
import { SUNLIT_COLORS, SUNLIT_SHADOWS } from '@/src/theme/tokens'

export interface LiquidSegmentOption<T extends string> {
  value: T
  label: string
  testID?: string
}

export interface LiquidSegmentedControlProps<T extends string> {
  options: readonly LiquidSegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  outerRadius?: number
  height?: number
  testID?: string
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
}

export function LiquidSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  outerRadius = 22,
  height = 44,
  testID,
  accessibilityLabel,
  style,
}: LiquidSegmentedControlProps<T>) {
  const reducedMotion = useReducedMotion()
  const [trackWidth, setTrackWidth] = useState(0)
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  )

  const safeOuterRadius = Math.max(3, outerRadius)
  const safeHeight = Math.max(12, height)
  const innerRadius = Math.max(0, safeOuterRadius - 3)
  const innerWidth = Math.max(0, trackWidth - 6)
  const segmentWidth = options.length > 0 ? innerWidth / options.length : 0

  const translateX = useSharedValue(0)

  useEffect(() => {
    if (segmentWidth > 0) {
      const clampedTargetX = Math.max(0, Math.min(Math.max(0, innerWidth - segmentWidth), activeIndex * segmentWidth))
      if (reducedMotion) {
        translateX.set(clampedTargetX)
      } else {
        translateX.set(
          withSpring(clampedTargetX, {
            damping: 34,
            stiffness: 400,
            mass: 0.7,
            overshootClamping: true,
          }),
        )
      }
    }
  }, [activeIndex, innerWidth, reducedMotion, segmentWidth, translateX])

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }))

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width
    if (nextWidth > 0 && nextWidth !== trackWidth) {
      setTrackWidth(nextWidth)
    }
  }

  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onLayout={handleLayout}
      style={[
        styles.track,
        {
          borderRadius: safeOuterRadius,
          minHeight: safeHeight,
        },
        style,
      ]}
    >
      {segmentWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.activePill,
            {
              width: segmentWidth,
              borderRadius: innerRadius,
            },
            indicatorStyle,
          ]}
        />
      ) : null}

      {options.map((option) => {
        const isActive = option.value === value
        return (
          <SpringPressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            testID={option.testID}
            onPress={() => {
              if (option.value !== value) {
                onChange(option.value)
              }
            }}
            style={[
              styles.segment,
              {
                borderRadius: innerRadius,
                minHeight: safeHeight - 6,
              },
              segmentWidth === 0 && isActive ? styles.activePillFallback : undefined,
            ]}
          >
            <Text numberOfLines={1} style={[styles.label, isActive ? styles.labelActive : undefined]}>
              {option.label}
            </Text>
          </SpringPressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    position: 'relative',
    overflow: 'hidden',
    padding: 3,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
  },
  activePill: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderWidth: 1,
    borderColor: 'rgba(11, 18, 32, 0.06)',
    borderTopColor: '#FFFFFF',
    backgroundColor: SUNLIT_COLORS.segmentPillBg,
    borderCurve: 'continuous',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  activePillFallback: {
    backgroundColor: SUNLIT_COLORS.segmentPillBg,
    borderWidth: 1,
    borderColor: 'rgba(11, 18, 32, 0.06)',
    borderTopColor: '#FFFFFF',
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 0,
    borderCurve: 'continuous',
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  labelActive: {
    color: SUNLIT_COLORS.textPrimary,
  },
})
