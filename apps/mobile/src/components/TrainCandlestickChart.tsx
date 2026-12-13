import { Ionicons } from '@expo/vector-icons'
import type { OhlcvCandle } from '@tapcheck/shared'
import React, { useEffect, useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg'
import { SpringPressable } from '@/src/components/SpringPressable'
import {
  countActiveIndicators,
  lastFinite,
  resolveTrainIndicatorSnapshot,
  type TrainIndicatorSnapshot,
} from '@/src/services/trainIndicators'
import type {
  TrainAssetInfo,
  TrainIndicatorConfig,
  TrainPrecomputedIndicators,
  TrainTimeframe,
} from '@/src/services/trainTypes'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'

export interface TrainPredictionFeedback {
  id: number
  correct: boolean
  pointsAwarded: number
  movePct: number
  multiplier: number
  actualDirection: 'UP' | 'DOWN'
}

export interface TrainCandlestickChartProps {
  asset: TrainAssetInfo
  timeframe: TrainTimeframe
  candles: readonly OhlcvCandle[]
  indicatorConfig: TrainIndicatorConfig
  feedback: TrainPredictionFeedback | null
  revealedTimestamp?: number | null
  precomputedIndicators?: TrainPrecomputedIndicators | null
  indicatorSnapshot?: TrainIndicatorSnapshot | null
  roundNumber?: number
  predictionsInRound?: number
  maxPredictionsPerRound?: number
  onOpenAdvanced: () => void
  testID?: string
}

const CHART_WIDTH = 336
const MAIN_TOP = 12
const MAIN_HEIGHT = 176
const VOLUME_GAP = 8
const VOLUME_HEIGHT = 38
const OSC_GAP = 10
const OSC_HEIGHT = 48
const PAD_X = 8

const EMA_COLORS: Record<number, string> = {
  9: '#007AFF',
  20: '#D97706',
  50: '#7C3AED',
  200: '#0F766E',
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1)

function buildPathFromSeries(
  series: readonly (number | null)[],
  toX: (idx: number) => number,
  toY: (val: number) => number,
): string {
  let d = ''
  let penDown = false
  for (let i = 0; i < series.length; i += 1) {
    const val = series[i]
    if (val === null || !Number.isFinite(val)) {
      penDown = false
      continue
    }
    const x = toX(i).toFixed(1)
    const y = toY(val).toFixed(1)
    d += `${penDown ? ' L' : d.length > 0 ? ' M' : 'M'} ${x} ${y}`
    penDown = true
  }
  return d
}

function buildBandFillPath(
  upper: readonly (number | null)[],
  lower: readonly (number | null)[],
  toX: (idx: number) => number,
  toY: (val: number) => number,
): string {
  const topPts: { x: number; y: number }[] = []
  const botPts: { x: number; y: number }[] = []
  for (let i = 0; i < upper.length; i += 1) {
    const u = upper[i]
    const l = lower[i]
    if (u !== null && l !== null && Number.isFinite(u) && Number.isFinite(l)) {
      topPts.push({ x: toX(i), y: toY(u) })
      botPts.push({ x: toX(i), y: toY(l) })
    }
  }
  if (topPts.length < 2) return ''
  const upperCmds = topPts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
  const lowerCmds = [...botPts]
    .reverse()
    .map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
  return `${upperCmds} ${lowerCmds} Z`
}

interface TrainFeedbackOverlayProps {
  feedback: TrainPredictionFeedback | null
}

/**
 * Isolated animated feedback border + result pill so feedback flashes never re-render the SVG tree.
 */
const TrainFeedbackOverlay = React.memo(function TrainFeedbackOverlay({
  feedback,
}: TrainFeedbackOverlayProps) {
  const reducedMotion = useReducedMotion()
  const flashProgress = useSharedValue(0)
  const badgeOpacity = useSharedValue(0)

  const feedbackId = feedback?.id ?? null

  useEffect(() => {
    if (feedbackId === null) {
      return
    }
    if (reducedMotion) {
      flashProgress.set(0)
      badgeOpacity.set(1)
      return
    }
    flashProgress.set(
      withSequence(
        withTiming(1, { duration: 100, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 360, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      ),
    )
    badgeOpacity.set(
      withSequence(
        withTiming(1, { duration: 80, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(1, { duration: 320, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 200, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      ),
    )
  }, [badgeOpacity, feedbackId, flashProgress, reducedMotion])

  const flashBorderStyle = useAnimatedStyle(() => ({
    opacity: flashProgress.get(),
  }))

  const badgeAnimStyle = useAnimatedStyle(() => ({
    opacity: badgeOpacity.get(),
  }))

  return (
    <>
      <Animated.View
        pointerEvents="none"
        testID="train-chart-flash-border"
        style={[
          StyleSheet.absoluteFill,
          styles.flashBorderOverlay,
          { borderColor: feedback?.correct ? SUNLIT_COLORS.safe : SUNLIT_COLORS.danger },
          flashBorderStyle,
        ]}
      />
      {feedback ? (
        <Animated.View
          pointerEvents="none"
          testID="train-feedback-pill"
          style={[
            styles.feedbackPill,
            feedback.correct ? styles.feedbackCorrect : styles.feedbackWrong,
            badgeAnimStyle,
          ]}
        >
          <Text
            style={[
              styles.feedbackPillText,
              { color: feedback.correct ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.dangerFg },
            ]}
          >
            {feedback.correct
              ? `+${feedback.pointsAwarded}${feedback.multiplier > 1 ? ` · ${feedback.multiplier}x` : ''} (${formatPct(feedback.movePct)})`
              : `Miss · ${formatPct(feedback.movePct)}`}
          </Text>
        </Animated.View>
      ) : null}
    </>
  )
})

interface TrainCandlestickSvgProps {
  candles: readonly OhlcvCandle[]
  indicatorConfig: TrainIndicatorConfig
  snapshot: TrainIndicatorSnapshot
  revealedTimestamp: number | null
}

type OscPaneRendered =
  | { key: 'rsi'; top: number; y70: number; y30: number; rsiPath: string }
  | {
      key: 'macd'
      top: number
      midY: number
      macdPath: string
      sigPath: string
      bars: { x: number; y: number; width: number; height: number; positive: boolean }[]
    }
  | { key: 'stoch'; top: number; y80: number; y20: number; kPath: string; dPath: string }
  | { key: 'atr'; top: number; atrPath: string }

/**
 * Memoized SVG surface split across base candle geometry, enabled price overlays,
 * volume pane, and oscillator sub-panes so toggling one indicator never recomputes others.
 */
const TrainCandlestickSvg = React.memo(function TrainCandlestickSvg({
  candles,
  indicatorConfig,
  snapshot,
  revealedTimestamp,
}: TrainCandlestickSvgProps) {
  const showVolumePane = indicatorConfig.volumeEnabled && snapshot.volume.hasVolume
  const showOscRsi = indicatorConfig.rsiEnabled
  const showOscMacd = indicatorConfig.macdEnabled
  const showOscStoch = indicatorConfig.stochRsiEnabled
  const showOscAtr = indicatorConfig.atrEnabled

  // 1. Base candle-only bounds and horizontal coordinates
  const baseGeometry = useMemo(() => {
    const n = candles.length
    if (n === 0) return null
    let rawMinPrice = Number.POSITIVE_INFINITY
    let rawMaxPrice = Number.NEGATIVE_INFINITY
    let maxVol = 0
    for (let i = 0; i < n; i += 1) {
      const c = candles[i]
      if (c.low < rawMinPrice) rawMinPrice = c.low
      if (c.high > rawMaxPrice) rawMaxPrice = c.high
      if (typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > maxVol) {
        maxVol = c.volume
      }
    }
    const usableW = CHART_WIDTH - PAD_X * 2 - 22
    const stepX = n > 1 ? usableW / (n - 1) : usableW
    const candleW = Math.max(2.4, Math.min(6.4, stepX * 0.62))
    const toX = (idx: number) => (n === 1 ? CHART_WIDTH / 2 : PAD_X + idx * stepX)
    const nextSlotX = toX(n - 1) + Math.max(10, stepX * 1.4)

    return {
      n,
      rawMinPrice,
      rawMaxPrice,
      maxVol,
      candleW,
      toX,
      nextSlotX,
    }
  }, [candles])

  // 2. Price bounds (pass-through when all price overlays are off)
  const priceBounds = useMemo(() => {
    if (!baseGeometry) return null
    let minPrice = baseGeometry.rawMinPrice
    let maxPrice = baseGeometry.rawMaxPrice

    const hasPriceOverlay =
      indicatorConfig.bollingerEnabled ||
      indicatorConfig.smaEnabled ||
      indicatorConfig.emaPeriods.length > 0 ||
      (indicatorConfig.vwapEnabled && snapshot.vwap.available)

    if (hasPriceOverlay) {
      for (let i = 0; i < baseGeometry.n; i += 1) {
        if (indicatorConfig.bollingerEnabled) {
          const u = snapshot.bollinger.upper[i]
          const l = snapshot.bollinger.lower[i]
          if (u !== null && u > maxPrice) maxPrice = u
          if (l !== null && l < minPrice) minPrice = l
        }
        if (indicatorConfig.smaEnabled) {
          const s = snapshot.smaSeries[i]
          if (s !== null) {
            if (s > maxPrice) maxPrice = s
            if (s < minPrice) minPrice = s
          }
        }
        for (const p of indicatorConfig.emaPeriods) {
          const e = snapshot.emaSeries[p]?.[i]
          if (e !== null && e !== undefined) {
            if (e > maxPrice) maxPrice = e
            if (e < minPrice) minPrice = e
          }
        }
        if (indicatorConfig.vwapEnabled && snapshot.vwap.available) {
          const v = snapshot.vwap.values[i]
          if (v !== null) {
            if (v > maxPrice) maxPrice = v
            if (v < minPrice) minPrice = v
          }
        }
      }
    }

    const priceRange = Math.max(1e-12, maxPrice - minPrice)
    const toMainY = (price: number) => {
      const norm = maxPrice === minPrice ? 0.5 : (price - minPrice) / priceRange
      return MAIN_TOP + (1 - norm) * MAIN_HEIGHT
    }

    return { minPrice, maxPrice, toMainY }
  }, [
    baseGeometry,
    indicatorConfig.bollingerEnabled,
    indicatorConfig.emaPeriods,
    indicatorConfig.smaEnabled,
    indicatorConfig.vwapEnabled,
    snapshot.bollinger.lower,
    snapshot.bollinger.upper,
    snapshot.emaSeries,
    snapshot.smaSeries,
    snapshot.vwap.available,
    snapshot.vwap.values,
  ])

  // 3. Candlestick coordinates (only re-runs when candles, price bounds, or revealed candle change)
  const candleItems = useMemo(() => {
    if (!baseGeometry || !priceBounds) return []
    const { toX } = baseGeometry
    const { toMainY } = priceBounds
    return candles.map((c, idx) => ({
      x: toX(idx),
      yOpen: toMainY(c.open),
      yClose: toMainY(c.close),
      yHigh: toMainY(c.high),
      yLow: toMainY(c.low),
      isBull: c.close >= c.open,
      isRevealed: revealedTimestamp !== null && c.timestamp === revealedTimestamp,
      timestamp: c.timestamp,
    }))
  }, [baseGeometry, candles, priceBounds, revealedTimestamp])

  // 4. Price overlay paths (only computed for enabled price overlays)
  const overlayPaths = useMemo(() => {
    if (!baseGeometry || !priceBounds) {
      return {
        emaPaths: [] as { period: number; color: string; d: string }[],
        smaPath: '',
        vwapPath: '',
        bbFillPath: '',
        bbUpperPath: '',
        bbMiddlePath: '',
        bbLowerPath: '',
      }
    }
    const { toX } = baseGeometry
    const { toMainY } = priceBounds

    const emaPaths = indicatorConfig.emaPeriods.map((period) => ({
      period,
      color: EMA_COLORS[period] ?? SUNLIT_COLORS.accent,
      d: buildPathFromSeries(snapshot.emaSeries[period] ?? [], toX, toMainY),
    }))
    const smaPath = indicatorConfig.smaEnabled
      ? buildPathFromSeries(snapshot.smaSeries, toX, toMainY)
      : ''
    const vwapPath =
      indicatorConfig.vwapEnabled && snapshot.vwap.available
        ? buildPathFromSeries(snapshot.vwap.values, toX, toMainY)
        : ''
    const bbFillPath = indicatorConfig.bollingerEnabled
      ? buildBandFillPath(snapshot.bollinger.upper, snapshot.bollinger.lower, toX, toMainY)
      : ''
    const bbUpperPath = indicatorConfig.bollingerEnabled
      ? buildPathFromSeries(snapshot.bollinger.upper, toX, toMainY)
      : ''
    const bbMiddlePath = indicatorConfig.bollingerEnabled
      ? buildPathFromSeries(snapshot.bollinger.middle, toX, toMainY)
      : ''
    const bbLowerPath = indicatorConfig.bollingerEnabled
      ? buildPathFromSeries(snapshot.bollinger.lower, toX, toMainY)
      : ''

    return {
      emaPaths,
      smaPath,
      vwapPath,
      bbFillPath,
      bbUpperPath,
      bbMiddlePath,
      bbLowerPath,
    }
  }, [
    baseGeometry,
    indicatorConfig.bollingerEnabled,
    indicatorConfig.emaPeriods,
    indicatorConfig.smaEnabled,
    indicatorConfig.vwapEnabled,
    priceBounds,
    snapshot.bollinger.lower,
    snapshot.bollinger.middle,
    snapshot.bollinger.upper,
    snapshot.emaSeries,
    snapshot.smaSeries,
    snapshot.vwap.available,
    snapshot.vwap.values,
  ])

  // 5. Volume pane geometry (skipped when volume pane is off)
  const volumeGeometry = useMemo(() => {
    if (!showVolumePane || !baseGeometry) return null
    const volTop = MAIN_TOP + MAIN_HEIGHT + VOLUME_GAP
    const volMaxBound = Math.max(1e-9, baseGeometry.maxVol)
    const toVolY = (vol: number) => volTop + VOLUME_HEIGHT - (vol / volMaxBound) * (VOLUME_HEIGHT - 4)

    const volumeBars = candles.map((c, idx) => {
      const vol = typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0
      const barH = vol > 0 ? Math.max(2, (vol / volMaxBound) * (VOLUME_HEIGHT - 4)) : 0
      return {
        x: baseGeometry.toX(idx) - baseGeometry.candleW / 2,
        y: volTop + VOLUME_HEIGHT - barH,
        width: baseGeometry.candleW,
        height: barH,
        isBull: c.close >= c.open,
        isSpike: Boolean(snapshot.volume.spikeFlags[idx]),
      }
    })

    const volumeMaPath = indicatorConfig.volumeMaEnabled
      ? buildPathFromSeries(snapshot.volume.volumeMaSeries, baseGeometry.toX, toVolY)
      : ''

    return { volTop, volumeBars, volumeMaPath }
  }, [
    baseGeometry,
    candles,
    indicatorConfig.volumeMaEnabled,
    showVolumePane,
    snapshot.volume.spikeFlags,
    snapshot.volume.volumeMaSeries,
  ])

  // 6. Oscillator sub-panes (precomputed paths inside useMemo)
  const { totalSvgHeight, oscPanes } = useMemo(() => {
    let cursorY = MAIN_TOP + MAIN_HEIGHT + (showVolumePane ? VOLUME_GAP + VOLUME_HEIGHT : 0)
    const panes: OscPaneRendered[] = []

    if (baseGeometry) {
      const { toX, candleW } = baseGeometry
      if (showOscRsi) {
        cursorY += OSC_GAP
        const top = cursorY
        const toRsiY = (val: number) =>
          top + (1 - Math.max(0, Math.min(100, val)) / 100) * OSC_HEIGHT
        panes.push({
          key: 'rsi',
          top,
          y70: toRsiY(70),
          y30: toRsiY(30),
          rsiPath: buildPathFromSeries(snapshot.rsiSeries, toX, toRsiY),
        })
        cursorY += OSC_HEIGHT
      }

      if (showOscMacd) {
        cursorY += OSC_GAP
        const top = cursorY
        let maxAbs = 1e-9
        for (const v of snapshot.macd.macd) {
          if (v !== null && Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v))
        }
        for (const v of snapshot.macd.signal) {
          if (v !== null && Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v))
        }
        for (const v of snapshot.macd.histogram) {
          if (v !== null && Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v))
        }
        const midY = top + OSC_HEIGHT / 2
        const toMacdY = (v: number) => midY - (v / maxAbs) * (OSC_HEIGHT * 0.44)
        const bars: { x: number; y: number; width: number; height: number; positive: boolean }[] = []
        snapshot.macd.histogram.forEach((h, idx) => {
          if (h === null || !Number.isFinite(h)) return
          const yVal = toMacdY(h)
          bars.push({
            x: toX(idx) - candleW / 2,
            y: Math.min(midY, yVal),
            width: candleW,
            height: Math.max(1.5, Math.abs(yVal - midY)),
            positive: h >= 0,
          })
        })
        panes.push({
          key: 'macd',
          top,
          midY,
          macdPath: buildPathFromSeries(snapshot.macd.macd, toX, toMacdY),
          sigPath: buildPathFromSeries(snapshot.macd.signal, toX, toMacdY),
          bars,
        })
        cursorY += OSC_HEIGHT
      }

      if (showOscStoch) {
        cursorY += OSC_GAP
        const top = cursorY
        const toStochY = (val: number) =>
          top + (1 - Math.max(0, Math.min(100, val)) / 100) * OSC_HEIGHT
        panes.push({
          key: 'stoch',
          top,
          y80: toStochY(80),
          y20: toStochY(20),
          kPath: buildPathFromSeries(snapshot.stochRsi.k, toX, toStochY),
          dPath: buildPathFromSeries(snapshot.stochRsi.d, toX, toStochY),
        })
        cursorY += OSC_HEIGHT
      }

      if (showOscAtr) {
        cursorY += OSC_GAP
        const top = cursorY
        let minAtr = Number.POSITIVE_INFINITY
        let maxAtr = Number.NEGATIVE_INFINITY
        for (const v of snapshot.atrSeries) {
          if (v !== null && Number.isFinite(v)) {
            if (v < minAtr) minAtr = v
            if (v > maxAtr) maxAtr = v
          }
        }
        if (!Number.isFinite(minAtr) || !Number.isFinite(maxAtr)) {
          minAtr = 0
          maxAtr = 1
        }
        const atrRange = Math.max(1e-12, maxAtr - minAtr)
        const toAtrY = (val: number) => top + (1 - (val - minAtr) / atrRange) * (OSC_HEIGHT - 4)
        panes.push({
          key: 'atr',
          top,
          atrPath: buildPathFromSeries(snapshot.atrSeries, toX, toAtrY),
        })
        cursorY += OSC_HEIGHT
      }
    }

    return { totalSvgHeight: cursorY + 10, oscPanes: panes }
  }, [
    baseGeometry,
    showOscAtr,
    showOscMacd,
    showOscRsi,
    showOscStoch,
    showVolumePane,
    snapshot.atrSeries,
    snapshot.macd.histogram,
    snapshot.macd.macd,
    snapshot.macd.signal,
    snapshot.rsiSeries,
    snapshot.stochRsi.d,
    snapshot.stochRsi.k,
  ])

  if (!baseGeometry || !priceBounds) {
    return (
      <View style={styles.emptyChart}>
        <Text style={styles.emptyChartText}>Waiting for candle data...</Text>
      </View>
    )
  }

  return (
    <>
      <Svg
        width="100%"
        height={totalSvgHeight}
        viewBox={`0 0 ${CHART_WIDTH} ${totalSvgHeight}`}
      >
        {/* Subtle horizontal reference grid */}
        <Line
          x1={PAD_X}
          y1={MAIN_TOP + MAIN_HEIGHT * 0.25}
          x2={CHART_WIDTH - PAD_X}
          y2={MAIN_TOP + MAIN_HEIGHT * 0.25}
          stroke={SUNLIT_COLORS.hairline}
          strokeDasharray="3 4"
          strokeWidth={1}
        />
        <Line
          x1={PAD_X}
          y1={MAIN_TOP + MAIN_HEIGHT * 0.65}
          x2={CHART_WIDTH - PAD_X}
          y2={MAIN_TOP + MAIN_HEIGHT * 0.65}
          stroke={SUNLIT_COLORS.hairline}
          strokeDasharray="3 4"
          strokeWidth={1}
        />

        {/* Bollinger Bands shaded channel */}
        {overlayPaths.bbFillPath ? (
          <Path d={overlayPaths.bbFillPath} fill="rgba(0, 122, 255, 0.08)" />
        ) : null}
        {overlayPaths.bbUpperPath ? (
          <Path
            d={overlayPaths.bbUpperPath}
            fill="none"
            stroke="rgba(0, 122, 255, 0.5)"
            strokeWidth={1.1}
          />
        ) : null}
        {overlayPaths.bbMiddlePath ? (
          <Path
            d={overlayPaths.bbMiddlePath}
            fill="none"
            stroke="rgba(0, 122, 255, 0.35)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
        ) : null}
        {overlayPaths.bbLowerPath ? (
          <Path
            d={overlayPaths.bbLowerPath}
            fill="none"
            stroke="rgba(0, 122, 255, 0.5)"
            strokeWidth={1.1}
          />
        ) : null}

        {/* Candlesticks */}
        <G testID="train-chart-candlesticks">
          {candleItems.map((pt, idx) => {
            const topY = Math.min(pt.yOpen, pt.yClose)
            const bodyH = Math.max(2.4, Math.abs(pt.yClose - pt.yOpen))
            const fill = pt.isBull ? SUNLIT_COLORS.safe : '#EF4444'
            return (
              <G key={`c-${pt.timestamp}-${idx}`}>
                {pt.isRevealed ? (
                  <Rect
                    x={pt.x - baseGeometry.candleW / 2 - 2}
                    y={Math.min(pt.yHigh, topY) - 2}
                    width={baseGeometry.candleW + 4}
                    height={Math.max(8, pt.yLow - pt.yHigh + 4)}
                    rx={3}
                    fill="rgba(0, 122, 255, 0.12)"
                  />
                ) : null}
                <Line
                  x1={pt.x}
                  y1={pt.yHigh}
                  x2={pt.x}
                  y2={pt.yLow}
                  stroke={fill}
                  strokeWidth={1.25}
                  strokeLinecap="round"
                />
                <Rect
                  x={pt.x - baseGeometry.candleW / 2}
                  y={topY}
                  width={baseGeometry.candleW}
                  height={bodyH}
                  rx={1.4}
                  fill={fill}
                />
              </G>
            )
          })}
        </G>

        {/* Next unknown candle target guide */}
        <Line
          x1={baseGeometry.nextSlotX}
          y1={MAIN_TOP}
          x2={baseGeometry.nextSlotX}
          y2={MAIN_TOP + MAIN_HEIGHT}
          stroke={SUNLIT_COLORS.border}
          strokeDasharray="4 4"
          strokeWidth={1.2}
        />
        <Circle
          cx={baseGeometry.nextSlotX}
          cy={MAIN_TOP + MAIN_HEIGHT * 0.5}
          r={4.5}
          fill="rgba(0, 122, 255, 0.14)"
          stroke={SUNLIT_COLORS.accent}
          strokeWidth={1.3}
        />

        {/* Trend Overlays */}
        {overlayPaths.emaPaths.map((ema) =>
          ema.d ? (
            <Path
              key={`ema-${ema.period}`}
              testID={`train-overlay-ema-${ema.period}`}
              d={ema.d}
              fill="none"
              stroke={ema.color}
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null,
        )}
        {overlayPaths.smaPath ? (
          <Path
            testID="train-overlay-sma"
            d={overlayPaths.smaPath}
            fill="none"
            stroke="#475569"
            strokeDasharray="4 3"
            strokeWidth={1.35}
            strokeLinecap="round"
          />
        ) : null}
        {overlayPaths.vwapPath ? (
          <Path
            testID="train-overlay-vwap"
            d={overlayPaths.vwapPath}
            fill="none"
            stroke="#0284C7"
            strokeDasharray="2 3"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        ) : null}

        {/* Synchronized Volume Bars + Volume MA */}
        {volumeGeometry ? (
          <G testID="train-chart-volume-bars">
            <Line
              x1={PAD_X}
              y1={volumeGeometry.volTop - 3}
              x2={CHART_WIDTH - PAD_X}
              y2={volumeGeometry.volTop - 3}
              stroke={SUNLIT_COLORS.hairline}
              strokeWidth={1}
            />
            {volumeGeometry.volumeBars.map((bar, idx) =>
              bar.height > 0 ? (
                <Rect
                  key={`vol-${idx}`}
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  rx={1}
                  fill={
                    bar.isSpike
                      ? '#D97706'
                      : bar.isBull
                        ? 'rgba(22, 163, 74, 0.45)'
                        : 'rgba(220, 38, 38, 0.42)'
                  }
                />
              ) : null,
            )}
            {volumeGeometry.volumeMaPath ? (
              <Path
                testID="train-overlay-volume-ma"
                d={volumeGeometry.volumeMaPath}
                fill="none"
                stroke={SUNLIT_COLORS.accent}
                strokeWidth={1.25}
              />
            ) : null}
          </G>
        ) : null}

        {/* Synchronized Oscillator Sub-Panes */}
        {oscPanes.map((pane) => {
          if (pane.key === 'rsi') {
            return (
              <G key="osc-rsi" testID="train-pane-rsi">
                <Line
                  x1={PAD_X}
                  y1={pane.y70}
                  x2={CHART_WIDTH - PAD_X}
                  y2={pane.y70}
                  stroke="rgba(220, 38, 38, 0.28)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <Line
                  x1={PAD_X}
                  y1={pane.y30}
                  x2={CHART_WIDTH - PAD_X}
                  y2={pane.y30}
                  stroke="rgba(22, 163, 74, 0.28)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                {pane.rsiPath ? (
                  <Path d={pane.rsiPath} fill="none" stroke="#7C3AED" strokeWidth={1.5} />
                ) : null}
              </G>
            )
          }

          if (pane.key === 'macd') {
            return (
              <G key="osc-macd" testID="train-pane-macd">
                <Line
                  x1={PAD_X}
                  y1={pane.midY}
                  x2={CHART_WIDTH - PAD_X}
                  y2={pane.midY}
                  stroke={SUNLIT_COLORS.hairline}
                  strokeWidth={1}
                />
                {pane.bars.map((bar, idx) => (
                  <Rect
                    key={`mh-${idx}`}
                    x={bar.x}
                    y={bar.y}
                    width={bar.width}
                    height={bar.height}
                    fill={bar.positive ? 'rgba(22, 163, 74, 0.45)' : 'rgba(220, 38, 38, 0.45)'}
                  />
                ))}
                {pane.macdPath ? (
                  <Path d={pane.macdPath} fill="none" stroke="#007AFF" strokeWidth={1.3} />
                ) : null}
                {pane.sigPath ? (
                  <Path d={pane.sigPath} fill="none" stroke="#D97706" strokeWidth={1.2} />
                ) : null}
              </G>
            )
          }

          if (pane.key === 'stoch') {
            return (
              <G key="osc-stoch" testID="train-pane-stoch-rsi">
                <Line
                  x1={PAD_X}
                  y1={pane.y80}
                  x2={CHART_WIDTH - PAD_X}
                  y2={pane.y80}
                  stroke={SUNLIT_COLORS.hairline}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <Line
                  x1={PAD_X}
                  y1={pane.y20}
                  x2={CHART_WIDTH - PAD_X}
                  y2={pane.y20}
                  stroke={SUNLIT_COLORS.hairline}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                {pane.kPath ? (
                  <Path d={pane.kPath} fill="none" stroke="#007AFF" strokeWidth={1.4} />
                ) : null}
                {pane.dPath ? (
                  <Path d={pane.dPath} fill="none" stroke="#D97706" strokeWidth={1.2} />
                ) : null}
              </G>
            )
          }

          return (
            <G key="osc-atr" testID="train-pane-atr">
              <Line
                x1={PAD_X}
                y1={pane.top}
                x2={CHART_WIDTH - PAD_X}
                y2={pane.top}
                stroke={SUNLIT_COLORS.hairline}
                strokeWidth={1}
              />
              {pane.atrPath ? (
                <Path d={pane.atrPath} fill="none" stroke="#0F766E" strokeWidth={1.45} />
              ) : null}
            </G>
          )
        })}
      </Svg>

      <Text style={styles.boundMax}>{formatUsd(priceBounds.maxPrice)}</Text>
      <Text style={styles.boundMin}>{formatUsd(priceBounds.minPrice)}</Text>
    </>
  )
})

function TrainCandlestickChartImpl({
  asset,
  timeframe,
  candles,
  indicatorConfig,
  feedback,
  revealedTimestamp = null,
  precomputedIndicators = null,
  indicatorSnapshot = null,
  onOpenAdvanced,
  testID = 'train-candlestick-chart',
}: TrainCandlestickChartProps) {
  const snapshot = useMemo(
    () =>
      indicatorSnapshot ??
      resolveTrainIndicatorSnapshot({
        candles,
        config: indicatorConfig,
        asset,
        precomputedIndicators,
      }),
    [asset, candles, indicatorConfig, indicatorSnapshot, precomputedIndicators],
  )

  const showVolumePane = indicatorConfig.volumeEnabled && snapshot.volume.hasVolume
  const hasAnyOscillator =
    indicatorConfig.rsiEnabled ||
    indicatorConfig.macdEnabled ||
    indicatorConfig.stochRsiEnabled ||
    indicatorConfig.atrEnabled

  const latestClose = candles.length > 0 ? candles[candles.length - 1].close : null
  const activeCount = countActiveIndicators(indicatorConfig)

  return (
    <View testID={testID} style={styles.root}>
      {/* Compact Chart Toolbar */}
      <View style={styles.toolbar}>
        <View style={styles.assetInfoGroup}>
          <Text testID="train-chart-asset" style={styles.assetTitle} numberOfLines={1}>
            {`$${asset.symbol} · ${timeframe.toUpperCase()}`}
          </Text>
          {latestClose !== null ? (
            <Text testID="train-chart-price" style={styles.priceBadge}>
              {formatUsd(latestClose)}
            </Text>
          ) : null}
          {indicatorConfig.rvolEnabled ? (
            <View testID="train-rvol-badge" style={styles.rvolBadge}>
              <Text style={styles.rvolBadgeText}>
                {snapshot.volume.rvol !== null
                  ? `RVOL ${snapshot.volume.rvol.toFixed(1)}x · ${snapshot.volume.rvolLabel.replace(' Volume', '')}`
                  : 'RVOL --'}
              </Text>
            </View>
          ) : null}
        </View>

        <SpringPressable
          testID="train-advanced-btn"
          haptic
          accessibilityRole="button"
          accessibilityLabel="Open advanced chart tools"
          onPress={onOpenAdvanced}
          style={[styles.advancedBtn, activeCount > 0 ? styles.advancedBtnActive : undefined]}
        >
          <Ionicons
            name="options-outline"
            size={14}
            color={activeCount > 0 ? SUNLIT_COLORS.accent : SUNLIT_COLORS.textPrimary}
          />
          <Text
            style={[
              styles.advancedBtnText,
              activeCount > 0 ? styles.advancedBtnTextActive : undefined,
            ]}
          >
            {activeCount > 0 ? `Advanced (${activeCount})` : 'Advanced'}
          </Text>
        </SpringPressable>
      </View>

      {/* Main Chart Surface with isolated animated feedback overlay */}
      <View testID="train-chart-frame" style={styles.chartFrame}>
        <TrainFeedbackOverlay feedback={feedback} />

        <TrainCandlestickSvg
          candles={candles}
          indicatorConfig={indicatorConfig}
          snapshot={snapshot}
          revealedTimestamp={revealedTimestamp}
        />

        {/* Compact Active Indicator Readouts */}
        {showVolumePane || hasAnyOscillator || indicatorConfig.emaPeriods.length > 0 ? (
          <View style={styles.readoutStrip}>
            {showVolumePane && snapshot.volume.latestVolume !== null ? (
              <Text style={styles.readoutTag}>
                {`Vol ${formatCompactUsd(snapshot.volume.latestVolume).replace('$', '')}`}
              </Text>
            ) : null}
            {indicatorConfig.rsiEnabled ? (
              <Text style={styles.readoutTag}>
                {`RSI ${lastFinite(snapshot.rsiSeries)?.toFixed(1) ?? '--'}`}
              </Text>
            ) : null}
            {indicatorConfig.macdEnabled ? (
              <Text style={styles.readoutTag}>
                {`MACD ${lastFinite(snapshot.macd.histogram)?.toFixed(3) ?? '--'}`}
              </Text>
            ) : null}
            {indicatorConfig.atrEnabled ? (
              <Text style={styles.readoutTag}>
                {`ATR ${lastFinite(snapshot.atrSeries)?.toFixed(4) ?? '--'}`}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  )
}

/**
 * Memoized candlestick chart surface so HUD/banner updates do not re-render SVG candles.
 */
export const TrainCandlestickChart = React.memo(TrainCandlestickChartImpl)
TrainCandlestickChart.displayName = 'TrainCandlestickChart'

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
  assetInfoGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  assetTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  priceBadge: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  rvolBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.25)',
  },
  rvolBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  advancedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  advancedBtnActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.35)',
  },
  advancedBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  advancedBtnTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  chartFrame: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 18,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    paddingVertical: 4,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  flashBorderOverlay: {
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 2.5,
  },
  emptyChart: {
    height: 180,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyChartText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  boundMax: {
    position: 'absolute',
    top: 6,
    left: 10,
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  boundMin: {
    position: 'absolute',
    top: MAIN_TOP + MAIN_HEIGHT - 12,
    left: 10,
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  feedbackPill: {
    position: 'absolute',
    top: 8,
    right: 10,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  feedbackCorrect: {
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderColor: 'rgba(22, 163, 74, 0.36)',
  },
  feedbackWrong: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
    borderColor: 'rgba(220, 38, 38, 0.36)',
  },
  feedbackPillText: {
    fontSize: 11,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  readoutStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 10,
    paddingBottom: 6,
  },
  readoutTag: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    ...TABULAR_NUMS_STYLE,
  },
})
