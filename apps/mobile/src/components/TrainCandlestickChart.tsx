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
  computeTrainIndicatorSnapshot,
  countActiveIndicators,
  lastFinite,
} from '@/src/services/trainIndicators'
import type { TrainAssetInfo, TrainIndicatorConfig, TrainTimeframe } from '@/src/services/trainTypes'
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

function TrainCandlestickChartImpl({
  asset,
  timeframe,
  candles,
  indicatorConfig,
  feedback,
  revealedTimestamp = null,
  onOpenAdvanced,
  testID = 'train-candlestick-chart',
}: TrainCandlestickChartProps) {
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
        withTiming(1, { duration: 110, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 420, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      ),
    )
    badgeOpacity.set(
      withSequence(
        withTiming(1, { duration: 90, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(1, { duration: 360, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      ),
    )
  }, [badgeOpacity, feedbackId, flashProgress, reducedMotion])

  const flashBorderStyle = useAnimatedStyle(() => ({
    opacity: flashProgress.get(),
  }))

  const badgeAnimStyle = useAnimatedStyle(() => ({
    opacity: badgeOpacity.get(),
  }))

  const snapshot = useMemo(
    () => computeTrainIndicatorSnapshot(candles, indicatorConfig, asset),
    [asset, candles, indicatorConfig],
  )

  const showVolumePane = indicatorConfig.volumeEnabled && snapshot.volume.hasVolume
  const showOscRsi = indicatorConfig.rsiEnabled
  const showOscMacd = indicatorConfig.macdEnabled
  const showOscStoch = indicatorConfig.stochRsiEnabled
  const showOscAtr = indicatorConfig.atrEnabled

  const oscPanes: {
    key: 'rsi' | 'macd' | 'stoch' | 'atr'
    label: string
    top: number
  }[] = []
  let cursorY = MAIN_TOP + MAIN_HEIGHT + (showVolumePane ? VOLUME_GAP + VOLUME_HEIGHT : 0)
  if (showOscRsi) {
    cursorY += OSC_GAP
    oscPanes.push({ key: 'rsi', label: `RSI ${indicatorConfig.rsiPeriod}`, top: cursorY })
    cursorY += OSC_HEIGHT
  }
  if (showOscMacd) {
    cursorY += OSC_GAP
    oscPanes.push({ key: 'macd', label: 'MACD 12/26/9', top: cursorY })
    cursorY += OSC_HEIGHT
  }
  if (showOscStoch) {
    cursorY += OSC_GAP
    oscPanes.push({ key: 'stoch', label: 'Stoch RSI', top: cursorY })
    cursorY += OSC_HEIGHT
  }
  if (showOscAtr) {
    cursorY += OSC_GAP
    oscPanes.push({ key: 'atr', label: `ATR ${indicatorConfig.atrPeriod}`, top: cursorY })
    cursorY += OSC_HEIGHT
  }
  const totalSvgHeight = cursorY + 10

  const geometry = useMemo(() => {
    const n = candles.length
    if (n === 0) {
      return null
    }
    let minPrice = Number.POSITIVE_INFINITY
    let maxPrice = Number.NEGATIVE_INFINITY
    for (let i = 0; i < n; i += 1) {
      const c = candles[i]
      if (c.low < minPrice) minPrice = c.low
      if (c.high > maxPrice) maxPrice = c.high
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

    const priceRange = Math.max(1e-12, maxPrice - minPrice)
    const usableW = CHART_WIDTH - PAD_X * 2 - 22 // leave room for next-candle slot on right
    const stepX = n > 1 ? usableW / (n - 1) : usableW
    const candleW = Math.max(2.4, Math.min(6.4, stepX * 0.62))

    const toX = (idx: number) => (n === 1 ? CHART_WIDTH / 2 : PAD_X + idx * stepX)
    const toMainY = (price: number) => {
      const norm = maxPrice === minPrice ? 0.5 : (price - minPrice) / priceRange
      return MAIN_TOP + (1 - norm) * MAIN_HEIGHT
    }

    const candleItems = candles.map((c, idx) => ({
      x: toX(idx),
      yOpen: toMainY(c.open),
      yClose: toMainY(c.close),
      yHigh: toMainY(c.high),
      yLow: toMainY(c.low),
      isBull: c.close >= c.open,
      isRevealed: revealedTimestamp !== null && c.timestamp === revealedTimestamp,
      timestamp: c.timestamp,
    }))

    const nextSlotX = toX(n - 1) + Math.max(10, stepX * 1.4)

    // Volume bars
    const volTop = MAIN_TOP + MAIN_HEIGHT + VOLUME_GAP
    let maxVol = 0
    for (const c of candles) {
      if (typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > maxVol) {
        maxVol = c.volume
      }
    }
    const volMaxBound = Math.max(1e-9, maxVol)
    const toVolY = (vol: number) => volTop + VOLUME_HEIGHT - (vol / volMaxBound) * (VOLUME_HEIGHT - 4)

    const volumeBars = candles.map((c, idx) => {
      const vol = typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0
      const barH = vol > 0 ? Math.max(2, (vol / volMaxBound) * (VOLUME_HEIGHT - 4)) : 0
      return {
        x: toX(idx) - candleW / 2,
        y: volTop + VOLUME_HEIGHT - barH,
        width: candleW,
        height: barH,
        isBull: c.close >= c.open,
        isSpike: Boolean(snapshot.volume.spikeFlags[idx]),
      }
    })

    const volumeMaPath =
      indicatorConfig.volumeMaEnabled && snapshot.volume.hasVolume
        ? buildPathFromSeries(snapshot.volume.volumeMaSeries, toX, toVolY)
        : ''

    // Overlay paths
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
      minPrice,
      maxPrice,
      candleW,
      toX,
      candleItems,
      nextSlotX,
      volTop,
      volumeBars,
      volumeMaPath,
      emaPaths,
      smaPath,
      vwapPath,
      bbFillPath,
      bbUpperPath,
      bbMiddlePath,
      bbLowerPath,
    }
  }, [candles, indicatorConfig, revealedTimestamp, snapshot])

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

      {/* Main Chart Surface with instant green/red border flash */}
      <View testID="train-chart-frame" style={styles.chartFrame}>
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
        {geometry ? (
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
            {geometry.bbFillPath ? (
              <Path d={geometry.bbFillPath} fill="rgba(0, 122, 255, 0.08)" />
            ) : null}
            {geometry.bbUpperPath ? (
              <Path
                d={geometry.bbUpperPath}
                fill="none"
                stroke="rgba(0, 122, 255, 0.5)"
                strokeWidth={1.1}
              />
            ) : null}
            {geometry.bbMiddlePath ? (
              <Path
                d={geometry.bbMiddlePath}
                fill="none"
                stroke="rgba(0, 122, 255, 0.35)"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            ) : null}
            {geometry.bbLowerPath ? (
              <Path
                d={geometry.bbLowerPath}
                fill="none"
                stroke="rgba(0, 122, 255, 0.5)"
                strokeWidth={1.1}
              />
            ) : null}

            {/* Candlesticks */}
            <G testID="train-chart-candlesticks">
              {geometry.candleItems.map((pt, idx) => {
                const topY = Math.min(pt.yOpen, pt.yClose)
                const bodyH = Math.max(2.4, Math.abs(pt.yClose - pt.yOpen))
                const fill = pt.isBull ? SUNLIT_COLORS.safe : '#EF4444'
                return (
                  <G key={`c-${pt.timestamp}-${idx}`}>
                    {pt.isRevealed ? (
                      <Rect
                        x={pt.x - geometry.candleW / 2 - 2}
                        y={Math.min(pt.yHigh, topY) - 2}
                        width={geometry.candleW + 4}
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
                      x={pt.x - geometry.candleW / 2}
                      y={topY}
                      width={geometry.candleW}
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
              x1={geometry.nextSlotX}
              y1={MAIN_TOP}
              x2={geometry.nextSlotX}
              y2={MAIN_TOP + MAIN_HEIGHT}
              stroke={SUNLIT_COLORS.border}
              strokeDasharray="4 4"
              strokeWidth={1.2}
            />
            <Circle
              cx={geometry.nextSlotX}
              cy={MAIN_TOP + MAIN_HEIGHT * 0.5}
              r={4.5}
              fill="rgba(0, 122, 255, 0.14)"
              stroke={SUNLIT_COLORS.accent}
              strokeWidth={1.3}
            />

            {/* Trend Overlays (drawn cleanly with thin strokes) */}
            {geometry.emaPaths.map((ema) =>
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
            {geometry.smaPath ? (
              <Path
                testID="train-overlay-sma"
                d={geometry.smaPath}
                fill="none"
                stroke="#475569"
                strokeDasharray="4 3"
                strokeWidth={1.35}
                strokeLinecap="round"
              />
            ) : null}
            {geometry.vwapPath ? (
              <Path
                testID="train-overlay-vwap"
                d={geometry.vwapPath}
                fill="none"
                stroke="#0284C7"
                strokeDasharray="2 3"
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            ) : null}

            {/* Synchronized Volume Bars + Volume MA */}
            {showVolumePane ? (
              <G testID="train-chart-volume-bars">
                <Line
                  x1={PAD_X}
                  y1={geometry.volTop - 3}
                  x2={CHART_WIDTH - PAD_X}
                  y2={geometry.volTop - 3}
                  stroke={SUNLIT_COLORS.hairline}
                  strokeWidth={1}
                />
                {geometry.volumeBars.map((bar, idx) =>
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
                {geometry.volumeMaPath ? (
                  <Path
                    testID="train-overlay-volume-ma"
                    d={geometry.volumeMaPath}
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
                const toRsiY = (val: number) =>
                  pane.top + (1 - Math.max(0, Math.min(100, val)) / 100) * OSC_HEIGHT
                const rsiPath = buildPathFromSeries(snapshot.rsiSeries, geometry.toX, toRsiY)
                return (
                  <G key="osc-rsi" testID="train-pane-rsi">
                    <Line
                      x1={PAD_X}
                      y1={toRsiY(70)}
                      x2={CHART_WIDTH - PAD_X}
                      y2={toRsiY(70)}
                      stroke="rgba(220, 38, 38, 0.28)"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                    <Line
                      x1={PAD_X}
                      y1={toRsiY(30)}
                      x2={CHART_WIDTH - PAD_X}
                      y2={toRsiY(30)}
                      stroke="rgba(22, 163, 74, 0.28)"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                    {rsiPath ? (
                      <Path d={rsiPath} fill="none" stroke="#7C3AED" strokeWidth={1.5} />
                    ) : null}
                  </G>
                )
              }

              if (pane.key === 'macd') {
                const allVals = [
                  ...snapshot.macd.macd,
                  ...snapshot.macd.signal,
                  ...snapshot.macd.histogram,
                ].filter((v): v is number => v !== null && Number.isFinite(v))
                const maxAbs = Math.max(1e-9, ...allVals.map((v) => Math.abs(v)))
                const midY = pane.top + OSC_HEIGHT / 2
                const toMacdY = (v: number) => midY - (v / maxAbs) * (OSC_HEIGHT * 0.44)
                const macdPath = buildPathFromSeries(snapshot.macd.macd, geometry.toX, toMacdY)
                const sigPath = buildPathFromSeries(snapshot.macd.signal, geometry.toX, toMacdY)
                return (
                  <G key="osc-macd" testID="train-pane-macd">
                    <Line
                      x1={PAD_X}
                      y1={midY}
                      x2={CHART_WIDTH - PAD_X}
                      y2={midY}
                      stroke={SUNLIT_COLORS.hairline}
                      strokeWidth={1}
                    />
                    {snapshot.macd.histogram.map((h, idx) => {
                      if (h === null || !Number.isFinite(h)) return null
                      const yVal = toMacdY(h)
                      const top = Math.min(midY, yVal)
                      const barH = Math.max(1.5, Math.abs(yVal - midY))
                      return (
                        <Rect
                          key={`mh-${idx}`}
                          x={geometry.toX(idx) - geometry.candleW / 2}
                          y={top}
                          width={geometry.candleW}
                          height={barH}
                          fill={h >= 0 ? 'rgba(22, 163, 74, 0.45)' : 'rgba(220, 38, 38, 0.45)'}
                        />
                      )
                    })}
                    {macdPath ? (
                      <Path d={macdPath} fill="none" stroke="#007AFF" strokeWidth={1.3} />
                    ) : null}
                    {sigPath ? (
                      <Path d={sigPath} fill="none" stroke="#D97706" strokeWidth={1.2} />
                    ) : null}
                  </G>
                )
              }

              if (pane.key === 'stoch') {
                const toStochY = (val: number) =>
                  pane.top + (1 - Math.max(0, Math.min(100, val)) / 100) * OSC_HEIGHT
                const kPath = buildPathFromSeries(snapshot.stochRsi.k, geometry.toX, toStochY)
                const dPath = buildPathFromSeries(snapshot.stochRsi.d, geometry.toX, toStochY)
                return (
                  <G key="osc-stoch" testID="train-pane-stoch-rsi">
                    <Line
                      x1={PAD_X}
                      y1={toStochY(80)}
                      x2={CHART_WIDTH - PAD_X}
                      y2={toStochY(80)}
                      stroke={SUNLIT_COLORS.hairline}
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                    <Line
                      x1={PAD_X}
                      y1={toStochY(20)}
                      x2={CHART_WIDTH - PAD_X}
                      y2={toStochY(20)}
                      stroke={SUNLIT_COLORS.hairline}
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                    {kPath ? (
                      <Path d={kPath} fill="none" stroke="#007AFF" strokeWidth={1.4} />
                    ) : null}
                    {dPath ? (
                      <Path d={dPath} fill="none" stroke="#D97706" strokeWidth={1.2} />
                    ) : null}
                  </G>
                )
              }

              // ATR
              const validAtr = snapshot.atrSeries.filter(
                (v): v is number => v !== null && Number.isFinite(v),
              )
              const minAtr = validAtr.length > 0 ? Math.min(...validAtr) : 0
              const maxAtr = validAtr.length > 0 ? Math.max(...validAtr) : 1
              const atrRange = Math.max(1e-12, maxAtr - minAtr)
              const toAtrY = (val: number) =>
                pane.top + (1 - (val - minAtr) / atrRange) * (OSC_HEIGHT - 4)
              const atrPath = buildPathFromSeries(snapshot.atrSeries, geometry.toX, toAtrY)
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
                  {atrPath ? (
                    <Path d={atrPath} fill="none" stroke="#0F766E" strokeWidth={1.45} />
                  ) : null}
                </G>
              )
            })}
          </Svg>
        ) : (
          <View style={styles.emptyChart}>
            <Text style={styles.emptyChartText}>Waiting for candle data...</Text>
          </View>
        )}

        {/* High / Low Price Bounds & Next Indicator */}
        {geometry ? (
          <>
            <Text style={styles.boundMax}>{formatUsd(geometry.maxPrice)}</Text>
            <Text style={styles.boundMin}>{formatUsd(geometry.minPrice)}</Text>
          </>
        ) : null}

        {/* Lightweight non-blocking feedback pill */}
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

        {/* Compact Active Indicator Readouts */}
        {(showVolumePane || oscPanes.length > 0 || indicatorConfig.emaPeriods.length > 0) ? (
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
