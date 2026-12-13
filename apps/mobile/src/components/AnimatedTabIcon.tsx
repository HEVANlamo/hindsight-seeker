import React, { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg'

export type AnimatedTabIconKind =
  | 'forecast'
  | 'train'
  | 'track_record'
  | 'alerts'
  | 'mirror'
  | 'daily'
  | 'watch'

export interface AnimatedTabIconProps {
  kind: AnimatedTabIconKind
  focused: boolean
  color: string
  size?: number
  testID?: string
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1)

/**
 * UI-thread SVG tab icon with ~0.5s focus-transition animations.
 */
export function AnimatedTabIcon({
  kind,
  focused,
  color,
  size = 22,
  testID,
}: AnimatedTabIconProps) {
  const reducedMotion = useReducedMotion()
  const wasFocusedRef = useRef(focused)

  // Sell Check (mirror): horizon/balance pulse
  const horizonScale = useSharedValue(1)
  const pulseRingScale = useSharedValue(1)
  const pulseRingOpacity = useSharedValue(0)

  // Train (daily): flame + 3 rising embers
  const flameScaleY = useSharedValue(1)
  const flameSkewX = useSharedValue(0)
  const spark1Y = useSharedValue(0)
  const spark1X = useSharedValue(0)
  const spark1Opacity = useSharedValue(0)
  const spark2Y = useSharedValue(0)
  const spark2X = useSharedValue(0)
  const spark2Opacity = useSharedValue(0)
  const spark3Y = useSharedValue(0)
  const spark3X = useSharedValue(0)
  const spark3Opacity = useSharedValue(0)

  // Alarms (watch): single gentle bell ring
  const bellRotate = useSharedValue(0)

  // Train (dumbbell): subtle lift + spring pulse
  const dumbbellLift = useSharedValue(0)
  const dumbbellScale = useSharedValue(1)
  const dumbbellRotate = useSharedValue(0)

  useEffect(() => {
    const justFocused = focused && !wasFocusedRef.current
    wasFocusedRef.current = focused

    if (!justFocused || reducedMotion) {
      return
    }

    if (kind === 'train') {
      dumbbellLift.set(
        withSequence(
          withTiming(-2.2, { duration: 150, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0.6, { duration: 140, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 160, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      dumbbellScale.set(
        withSequence(
          withTiming(1.12, { duration: 150, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(1, { duration: 300, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      dumbbellRotate.set(
        withSequence(
          withTiming(-6, { duration: 120, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(4, { duration: 150, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 180, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      return
    }

    if (kind === 'forecast' || kind === 'mirror') {
      horizonScale.set(
        withSequence(
          withTiming(1.14, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(1, { duration: 280, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      pulseRingScale.set(0.9)
      pulseRingOpacity.set(0)
      pulseRingScale.set(
        withTiming(1.65, { duration: 500, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      )
      pulseRingOpacity.set(
        withSequence(
          withTiming(0.85, { duration: 90, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 410, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      return
    }

    if (kind === 'track_record') {
      horizonScale.set(
        withSequence(
          withTiming(1.16, { duration: 200, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(1, { duration: 280, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      pulseRingScale.set(0.85)
      pulseRingOpacity.set(0)
      pulseRingScale.set(
        withTiming(1.6, { duration: 480, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      )
      pulseRingOpacity.set(
        withSequence(
          withTiming(0.8, { duration: 90, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 390, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      return
    }

    if (kind === 'daily') {
      flameScaleY.set(
        withSequence(
          withTiming(1.18, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0.95, { duration: 120, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(1.08, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(1, { duration: 150, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      flameSkewX.set(
        withSequence(
          withTiming(-5, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(4, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(-2, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 140, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )

      spark1Y.set(0)
      spark1X.set(0)
      spark1Opacity.set(
        withSequence(
          withTiming(1, { duration: 80, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          withTiming(0, { duration: 420, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      spark1Y.set(
        withTiming(-11, { duration: 500, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      )
      spark1X.set(
        withTiming(-3, { duration: 500, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      )

      spark2Y.set(0)
      spark2X.set(0)
      spark2Opacity.set(
        withDelay(
          70,
          withSequence(
            withTiming(1, { duration: 80, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
            withTiming(0, { duration: 410, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          ),
        ),
      )
      spark2Y.set(
        withDelay(
          70,
          withTiming(-13, { duration: 490, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      spark2X.set(
        withDelay(
          70,
          withTiming(1, { duration: 490, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )

      spark3Y.set(0)
      spark3X.set(0)
      spark3Opacity.set(
        withDelay(
          130,
          withSequence(
            withTiming(1, { duration: 80, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
            withTiming(0, { duration: 390, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
          ),
        ),
      )
      spark3Y.set(
        withDelay(
          130,
          withTiming(-10, { duration: 470, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      spark3X.set(
        withDelay(
          130,
          withTiming(3.2, { duration: 470, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        ),
      )
      return
    }

    // kind === 'watch': gentle single bell ring (~0.5s)
    bellRotate.set(0)
    bellRotate.set(
      withSequence(
        withTiming(-14, { duration: 115, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(12, { duration: 130, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(-6, { duration: 120, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 135, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      ),
    )
  }, [
    bellRotate,
    dumbbellLift,
    dumbbellRotate,
    dumbbellScale,
    flameScaleY,
    flameSkewX,
    focused,
    horizonScale,
    kind,
    pulseRingOpacity,
    pulseRingScale,
    reducedMotion,
    spark1Opacity,
    spark1X,
    spark1Y,
    spark2Opacity,
    spark2X,
    spark2Y,
    spark3Opacity,
    spark3X,
    spark3Y,
  ])

  const dumbbellStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: dumbbellLift.get() },
      { scale: dumbbellScale.get() },
      { rotateZ: `${dumbbellRotate.get().toFixed(1)}deg` },
    ],
  }))

  const horizonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: horizonScale.get() }],
  }))

  const pulseRingStyle = useAnimatedStyle(() => ({
    opacity: pulseRingOpacity.get(),
    transform: [{ scale: pulseRingScale.get() }],
  }))

  const flameOuterStyle = useAnimatedStyle(() => ({
    transform: [
      { scaleY: flameScaleY.get() },
      { skewX: `${flameSkewX.get().toFixed(1)}deg` },
    ],
  }))

  const spark1Style = useAnimatedStyle(() => ({
    opacity: spark1Opacity.get(),
    transform: [{ translateX: spark1X.get() }, { translateY: spark1Y.get() }],
  }))

  const spark2Style = useAnimatedStyle(() => ({
    opacity: spark2Opacity.get(),
    transform: [{ translateX: spark2X.get() }, { translateY: spark2Y.get() }],
  }))

  const spark3Style = useAnimatedStyle(() => ({
    opacity: spark3Opacity.get(),
    transform: [{ translateX: spark3X.get() }, { translateY: spark3Y.get() }],
  }))

  const bellSwingStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${bellRotate.get().toFixed(1)}deg` }],
  }))

  if (kind === 'forecast' || kind === 'mirror') {
    return (
      <View testID={testID} style={[styles.box, { width: size, height: size }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, horizonStyle]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Line
              x1={3.5}
              y1={17.5}
              x2={20.5}
              y2={17.5}
              stroke={color}
              strokeWidth={1.7}
              strokeLinecap="round"
            />
            <Path
              d="M4 14.2 L8.2 10.2 L11.8 12.6 L18 6.4"
              fill="none"
              stroke={color}
              strokeWidth={1.85}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Circle
              cx={18.2}
              cy={6.4}
              r={2.1}
              fill={focused ? color : 'none'}
              stroke={color}
              strokeWidth={1.7}
            />
          </Svg>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.center, pulseRingStyle]}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle cx={18.2} cy={6.4} r={3.4} fill="none" stroke={color} strokeWidth={1.3} />
          </Svg>
        </Animated.View>
      </View>
    )
  }

  if (kind === 'train') {
    const plateFill = focused ? color : 'none'
    return (
      <View testID={testID} style={[styles.box, { width: size, height: size }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, dumbbellStyle]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            {/* Outer end caps */}
            <Line
              x1={2.6}
              y1={12}
              x2={4.1}
              y2={12}
              stroke={color}
              strokeWidth={1.75}
              strokeLinecap="round"
            />
            <Line
              x1={19.9}
              y1={12}
              x2={21.4}
              y2={12}
              stroke={color}
              strokeWidth={1.75}
              strokeLinecap="round"
            />
            {/* Center handle bar */}
            <Line
              x1={8.6}
              y1={12}
              x2={15.4}
              y2={12}
              stroke={color}
              strokeWidth={1.85}
              strokeLinecap="round"
            />
            {/* Left weight plates */}
            <Rect
              x={4.1}
              y={8.2}
              width={2.1}
              height={7.6}
              rx={1.05}
              fill={plateFill}
              stroke={color}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
            <Rect
              x={6.4}
              y={6.3}
              width={2.3}
              height={11.4}
              rx={1.15}
              fill={plateFill}
              stroke={color}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
            {/* Right weight plates */}
            <Rect
              x={15.3}
              y={6.3}
              width={2.3}
              height={11.4}
              rx={1.15}
              fill={plateFill}
              stroke={color}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
            <Rect
              x={17.8}
              y={8.2}
              width={2.1}
              height={7.6}
              rx={1.05}
              fill={plateFill}
              stroke={color}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </View>
    )
  }

  if (kind === 'track_record') {
    return (
      <View testID={testID} style={[styles.box, { width: size, height: size }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, horizonStyle]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Path
              d="M12 2.8 L19 5.6 V11.4 C19 15.8 16 19.4 12 21 C8 19.4 5 15.8 5 11.4 V5.6 L12 2.8 Z"
              fill={focused ? color : 'none'}
              stroke={color}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
            <Path
              d="M8.8 12.1 L11 14.3 L15.4 9.7"
              fill="none"
              stroke={focused ? '#FFFFFF' : color}
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.center, pulseRingStyle]}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle cx={12} cy={12} r={8.2} fill="none" stroke={color} strokeWidth={1.2} />
          </Svg>
        </Animated.View>
      </View>
    )
  }

  if (kind === 'daily') {
    return (
      <View testID={testID} style={[styles.box, { width: size, height: size }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, flameOuterStyle]}>
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Path
              d="M12.2 2.5C12.2 2.5 17.5 7 17.5 13C17.5 17.1 15 20.2 12 20.8C9 20.2 6.5 17.1 6.5 13C6.5 10.2 7.8 7.8 9.2 6.4C9.1 8.1 10 9.4 10.8 9.8C10.5 7.4 12.2 2.5 12.2 2.5Z"
              fill={focused ? color : 'none'}
              stroke={color}
              strokeWidth={1.7}
              strokeLinejoin="round"
            />
            {focused ? (
              <Path
                d="M12 11.4C12 11.4 14.1 13.3 14.1 15.5C14.1 17.2 13.2 18.4 12 18.7C10.8 18.4 9.9 17.2 9.9 15.5C9.9 13.9 11 12.3 12 11.4Z"
                fill="#FFFFFF"
              />
            ) : null}
          </Svg>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.center, spark1Style]}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle cx={10.5} cy={4.6} r={1.05} fill={color} />
          </Svg>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.center, spark2Style]}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle cx={12.2} cy={3.4} r={1.15} fill={color} />
          </Svg>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.center, spark3Style]}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24">
            <Circle cx={13.9} cy={4.8} r={0.95} fill={color} />
          </Svg>
        </Animated.View>
      </View>
    )
  }

  return (
    <View testID={testID} style={[styles.box, { width: size, height: size }]}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.center, bellSwingStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            d="M12 2.3 V3.6"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Path
            d="M12 3.8 C8.8 3.8 6.8 6.1 6.8 9.4 V13.7 L5.1 16.3 H18.9 L17.2 13.7 V9.4 C17.2 6.1 15.2 3.8 12 3.8 Z"
            fill={focused ? color : 'none'}
            stroke={color}
            strokeWidth={1.75}
            strokeLinejoin="round"
          />
          <Path
            d="M9.7 17.6 C10.1 19.1 11 19.9 12 19.9 C13 19.9 13.9 19.1 14.3 17.6"
            fill="none"
            stroke={color}
            strokeWidth={1.75}
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
