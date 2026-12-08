import type { OhlcvCandle } from '@tapcheck/shared'
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Defs, LinearGradient, Line, Path, Rect, Stop } from 'react-native-svg'
import { SpringPressable } from '@/src/components/SpringPressable'
import { formatPct, SUNLIT_COLORS, TABULAR_NUMS_STYLE } from '@/src/theme/tokens'

export type BlindChartMode = 'candles' | 'line'

export interface BlindCandlestickChartProps {
  visibleCandles: readonly OhlcvCandle[]
  revealCandles: readonly OhlcvCandle[]
  revealed: boolean
  outcome: 'PUMP' | 'DUMP'
  movePct: number
  initialMode?: BlindChartMode
  testID?: string
}

const CHART_WIDTH = 304
const CHART_HEIGHT = 178
const PAD_X = 10
const PAD_Y = 14
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1)

interface PlottedPoint {
  x: number
  yOpen: number
  yClose: number
  yHigh: number
  yLow: number
  isBull: boolean
}

function buildGeometry(
  visibleCandles: readonly OhlcvCandle[],
  revealCandles: readonly OhlcvCandle[],
): {
  visiblePts: PlottedPoint[]
  revealPts: PlottedPoint[]
  visibleLinePath: string
  visibleAreaPath: string
  revealLinePath: string
  splitX: number
  candleBodyW: number
} {
  const all = [...visibleCandles, ...revealCandles]
  if (all.length === 0) {
    return {
      visiblePts: [],
      revealPts: [],
      visibleLinePath: '',
      visibleAreaPath: '',
      revealLinePath: '',
      splitX: CHART_WIDTH * 0.7,
      candleBodyW: 6,
    }
  }

  let minPrice = Number.POSITIVE_INFINITY
  let maxPrice = Number.NEGATIVE_INFINITY
  for (const c of all) {
    if (c.low < minPrice) minPrice = c.low
    if (c.close < minPrice) minPrice = c.close
    if (c.open < minPrice) minPrice = c.open
    if (c.high > maxPrice) maxPrice = c.high
    if (c.close > maxPrice) maxPrice = c.close
    if (c.open > maxPrice) maxPrice = c.open
  }

  const range = Math.max(1e-12, maxPrice - minPrice)
  const usableW = CHART_WIDTH - PAD_X * 2
  const usableH = CHART_HEIGHT - PAD_Y * 2
  const stepX = all.length > 1 ? usableW / (all.length - 1) : usableW
  const candleBodyW = Math.max(3, Math.min(9, stepX * 0.62))

  const toY = (price: number) => {
    const norm = maxPrice === minPrice ? 0.5 : (price - minPrice) / range
    return PAD_Y + (1 - norm) * usableH
  }

  const mapCandle = (c: OhlcvCandle, idx: number): PlottedPoint => {
    const x = all.length === 1 ? CHART_WIDTH / 2 : PAD_X + idx * stepX
    return {
      x,
      yOpen: toY(c.open),
      yClose: toY(c.close),
      yHigh: toY(c.high),
      yLow: toY(c.low),
      isBull: c.close >= c.open,
    }
  }

  const visiblePts = visibleCandles.map((c, idx) => mapCandle(c, idx))
  const revealPts = revealCandles.map((c, idx) => mapCandle(c, visibleCandles.length + idx))

  const visibleLinePath = visiblePts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yClose.toFixed(1)}`)
    .join(' ')

  const firstVis = visiblePts[0]
  const lastVis = visiblePts[visiblePts.length - 1]
  const visibleAreaPath =
    firstVis && lastVis
      ? `${visibleLinePath} L ${lastVis.x.toFixed(1)} ${CHART_HEIGHT} L ${firstVis.x.toFixed(1)} ${CHART_HEIGHT} Z`
      : ''

  const revealSeq = lastVis ? [lastVis, ...revealPts] : revealPts
  const revealLinePath = revealSeq
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yClose.toFixed(1)}`)
    .join(' ')

  const splitX = lastVis
    ? Math.min(CHART_WIDTH - 24, lastVis.x + Math.max(4, stepX * 0.45))
    : CHART_WIDTH * 0.7

  return {
    visiblePts,
    revealPts,
    visibleLinePath,
    visibleAreaPath,
    revealLinePath,
    splitX,
    candleBodyW,
  }
}

export function BlindCandlestickChart({
  visibleCandles,
  revealCandles,
  revealed,
  outcome,
  movePct,
  initialMode = 'candles',
  testID = 'blind-candlestick-chart',
}: BlindCandlestickChartProps) {
  const [mode, setMode] = useState<BlindChartMode>(initialMode)
  const reducedMotion = useReducedMotion()
  const revealProgress = useSharedValue(revealed ? 1 : 0)
  const [containerWidth, setContainerWidth] = useState(CHART_WIDTH)

  useEffect(() => {
    if (revealed) {
      if (reducedMotion) {
        revealProgress.set(1)
      } else {
        revealProgress.set(0)
        revealProgress.set(
          withTiming(1, {
            duration: 650,
            easing: EASE_OUT,
            reduceMotion: ReduceMotion.System,
          }),
        )
      }
    } else {
      revealProgress.set(0)
    }
  }, [reducedMotion, revealProgress, revealed])

  const geom = useMemo(
    () => buildGeometry(visibleCandles, revealCandles),
    [revealCandles, visibleCandles],
  )

  const splitFraction = Math.max(0.4, Math.min(0.85, geom.splitX / CHART_WIDTH))
  const veilLeftPx = containerWidth * splitFraction
  const veilWidthPx = Math.max(36, containerWidth - veilLeftPx)

  const revealCurtainStyle = useAnimatedStyle(() => {
    const p = revealProgress.get()
    return {
      opacity: revealed ? 1 - p : 1,
      transform: [{ translateX: p * veilWidthPx }],
    }
  })

  const badgeStyle = useAnimatedStyle(() => {
    const p = revealProgress.get()
    return {
      opacity: revealed ? Math.min(1, p * 1.35) : 0,
      transform: [{ scale: 0.9 + p * 0.1 }],
    }
  })

  const outcomeColor = outcome === 'PUMP' ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger

  return (
    <View testID={testID} style={styles.root}>
      <View style={styles.toolbar}>
        <Text style={styles.modeCaption}>
          {revealed ? 'Full 24h Window Revealed' : '70% History · ? Right 30%'}
        </Text>
        <View style={styles.toggleTrack}>
          <SpringPressable
            testID="blind-chart-mode-candles"
            haptic
            onPress={() => setMode('candles')}
            style={[styles.toggleBtn, mode === 'candles' ? styles.toggleBtnActive : undefined]}
          >
            <Text
              style={[
                styles.toggleBtnText,
                mode === 'candles' ? styles.toggleBtnTextActive : undefined,
              ]}
            >
              Candles
            </Text>
          </SpringPressable>
          <SpringPressable
            testID="blind-chart-mode-line"
            haptic
            onPress={() => setMode('line')}
            style={[styles.toggleBtn, mode === 'line' ? styles.toggleBtnActive : undefined]}
          >
            <Text
              style={[
                styles.toggleBtnText,
                mode === 'line' ? styles.toggleBtnTextActive : undefined,
              ]}
            >
              Line
            </Text>
          </SpringPressable>
        </View>
      </View>

      <View
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width
          if (w > 0) setContainerWidth(w)
        }}
        style={styles.canvasWrap}
      >
        <Svg
          width="100%"
          height={CHART_HEIGHT}
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <Defs>
            <LinearGradient id="blindAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={SUNLIT_COLORS.accent} stopOpacity="0.2" />
              <Stop offset="1" stopColor={SUNLIT_COLORS.accent} stopOpacity="0.01" />
            </LinearGradient>
          </Defs>

          {mode === 'line' ? (
            <>
              {geom.visibleAreaPath ? (
                <Path d={geom.visibleAreaPath} fill="url(#blindAreaGrad)" />
              ) : null}
              {geom.visibleLinePath ? (
                <Path
                  d={geom.visibleLinePath}
                  fill="none"
                  stroke={SUNLIT_COLORS.accent}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
              {revealed && geom.revealLinePath ? (
                <Path
                  d={geom.revealLinePath}
                  fill="none"
                  stroke={outcomeColor}
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
            </>
          ) : (
            <>
              {geom.visiblePts.map((pt, idx) => {
                const topY = Math.min(pt.yOpen, pt.yClose)
                const bodyH = Math.max(2.5, Math.abs(pt.yClose - pt.yOpen))
                const fill = pt.isBull ? SUNLIT_COLORS.safe : '#EF4444'
                return (
                  <React.Fragment key={`v-${idx}`}>
                    <Line
                      x1={pt.x}
                      y1={pt.yHigh}
                      x2={pt.x}
                      y2={pt.yLow}
                      stroke={fill}
                      strokeWidth={1.35}
                      strokeLinecap="round"
                    />
                    <Rect
                      x={pt.x - geom.candleBodyW / 2}
                      y={topY}
                      width={geom.candleBodyW}
                      height={bodyH}
                      rx={1.5}
                      fill={fill}
                    />
                  </React.Fragment>
                )
              })}

              {revealed
                ? geom.revealPts.map((pt, idx) => {
                    const topY = Math.min(pt.yOpen, pt.yClose)
                    const bodyH = Math.max(2.5, Math.abs(pt.yClose - pt.yOpen))
                    const fill = pt.isBull ? SUNLIT_COLORS.safe : '#EF4444'
                    return (
                      <React.Fragment key={`r-${idx}`}>
                        <Line
                          x1={pt.x}
                          y1={pt.yHigh}
                          x2={pt.x}
                          y2={pt.yLow}
                          stroke={fill}
                          strokeWidth={1.45}
                          strokeLinecap="round"
                        />
                        <Rect
                          x={pt.x - geom.candleBodyW / 2}
                          y={topY}
                          width={geom.candleBodyW}
                          height={bodyH}
                          rx={1.5}
                          fill={fill}
                        />
                      </React.Fragment>
                    )
                  })
                : null}
            </>
          )}

          <Line
            x1={geom.splitX}
            y1={PAD_Y}
            x2={geom.splitX}
            y2={CHART_HEIGHT - PAD_Y}
            stroke={SUNLIT_COLORS.border}
            strokeDasharray="4 4"
            strokeWidth={1.4}
          />
        </Svg>

        {/* Right 30% frosted curtain sliding right to unveil live candles */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.frostedCurtain,
            { left: veilLeftPx, width: veilWidthPx },
            revealCurtainStyle,
          ]}
        >
          <Text style={styles.curtainLabel}>? Next 6h</Text>
        </Animated.View>

        {revealed ? (
          <Animated.View
            pointerEvents="none"
            testID="blind-chart-move-badge"
            style={[
              styles.revealMovePill,
              {
                backgroundColor:
                  outcome === 'PUMP' ? SUNLIT_COLORS.safeBg : SUNLIT_COLORS.dangerBg,
                borderColor: outcome === 'PUMP' ? 'rgba(22,163,74,0.35)' : 'rgba(220,38,38,0.35)',
              },
              badgeStyle,
            ]}
          >
            <Text
              style={[
                styles.revealMoveText,
                { color: outcome === 'PUMP' ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.dangerFg },
              ]}
            >
              {formatPct(movePct)}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    gap: 8,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modeCaption: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  toggleTrack: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: 999,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
  },
  toggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  toggleBtnActive: {
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  toggleBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  toggleBtnTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  canvasWrap: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 16,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.surface,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingVertical: 4,
  },
  frostedCurtain: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    backgroundColor: 'rgba(231, 237, 246, 0.74)',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  curtainLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.textSecondary,
    letterSpacing: 0.3,
  },
  revealMovePill: {
    position: 'absolute',
    top: 10,
    right: 10,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  revealMoveText: {
    fontSize: 11,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
})
