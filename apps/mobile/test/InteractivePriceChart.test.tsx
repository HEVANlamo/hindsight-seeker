import { act, fireEvent, render } from '@testing-library/react-native'
import type { OhlcvCandle, TradeItem } from '@tapcheck/shared'
import React from 'react'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InteractivePriceChart } from '@/src/components/InteractivePriceChart'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  triggerSelectionHaptic: vi.fn(async () => undefined),
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
  triggerRiskHaptic: vi.fn(async () => undefined),
}))

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

const SAMPLE_CANDLES: OhlcvCandle[] = [
  { timestamp: 1700000000, open: 1.0, high: 1.08, low: 0.98, close: 1.05, volume: 1000 },
  { timestamp: 1700003600, open: 1.05, high: 1.15, low: 1.02, close: 1.12, volume: 1500 },
  { timestamp: 1700007200, open: 1.12, high: 1.24, low: 1.1, close: 1.22, volume: 2100 },
  { timestamp: 1700010800, open: 1.22, high: 1.3, low: 1.18, close: 1.28, volume: 1900 },
]

const SAMPLE_TRADES: TradeItem[] = [
  {
    txHash: 'tx1',
    kind: 'buy',
    volumeUsd: 800,
    priceUsd: 1.25,
    timestamp: '2026-12-06T09:00:00.000Z',
    maker: null,
  },
  {
    txHash: 'tx2',
    kind: 'sell',
    volumeUsd: 200,
    priceUsd: 1.24,
    timestamp: '2026-12-06T09:01:00.000Z',
    maker: null,
  },
]

describe('InteractivePriceChart', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders empty state when unavailable or candles are empty', async () => {
    const screen = await wrapSafe(
      <InteractivePriceChart available={false} candles={[]} />,
    )
    expect(screen.getByTestId('interactive-price-empty')).toBeTruthy()
    expect(screen.queryByTestId('interactive-price-chart')).toBeNull()
  })

  it('renders SVG chart, live buy/sell pressure bar, What-If $1,000 pill, and immediate UI-thread Pan scrub without activateAfterLongPress', async () => {
    const onScrubPoint = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')

    const screen = await wrapSafe(
      <InteractivePriceChart
        available
        candles={SAMPLE_CANDLES}
        recentTrades={SAMPLE_TRADES}
        onScrubPoint={onScrubPoint}
      />,
    )

    expect(screen.getByTestId('interactive-price-chart')).toBeTruthy()
    expect(screen.getByTestId('trade-pressure-bar')).toBeTruthy()
    expect(screen.getByText(/Buyers leading/)).toBeTruthy()
    expect(screen.getByText(/80% buy vol \(last 2 trades\)/)).toBeTruthy()
    expect(screen.queryByTestId('what-if-time-machine-pill')).toBeNull()

    const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
      activateAfterLongPress: ReturnType<typeof vi.fn>
      activeOffsetX: ReturnType<typeof vi.fn>
      failOffsetY: ReturnType<typeof vi.fn>
      runOnJS: ReturnType<typeof vi.fn>
      onBegin: ReturnType<typeof vi.fn>
      onUpdate: ReturnType<typeof vi.fn>
      onEnd: ReturnType<typeof vi.fn>
    }
    expect(panInstance.activateAfterLongPress).not.toHaveBeenCalled()
    expect(panInstance.activeOffsetX).toHaveBeenCalledWith([-3, 3])
    expect(panInstance.failOffsetY).toHaveBeenCalledWith([-20, 20])
    expect(panInstance.runOnJS).not.toHaveBeenCalled()

    await fireEvent(screen.getByTestId('interactive-price-chart'), 'layout', {
      nativeEvent: { layout: { width: 300, height: 156 } },
    })

    const onBeginCb = panInstance.onBegin.mock.calls[0]?.[0] as
      | ((e: { x: number }) => void)
      | undefined
    const onUpdateCb = panInstance.onUpdate.mock.calls[0]?.[0] as
      | ((e: { x: number }) => void)
      | undefined
    const onEndCb = panInstance.onEnd.mock.calls[0]?.[0] as (() => void) | undefined
    expect(onBeginCb).toBeTypeOf('function')
    expect(onUpdateCb).toBeTypeOf('function')
    expect(onEndCb).toBeTypeOf('function')

    await act(async () => {
      onBeginCb?.({ x: 300 })
    })
    expect(onScrubPoint).toHaveBeenCalledWith(SAMPLE_CANDLES[3])
    expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('what-if-time-machine-pill')).toBeTruthy()
    expect(screen.getByText(/\$100 \(0\.0%\)/)).toBeTruthy()

    // Same candle index should not re-trigger haptic
    await act(async () => {
      onUpdateCb?.({ x: 295 })
    })
    expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(1)

    // Moving to first candle triggers haptic again and computes exact What-If $100 math (1.28 / 1.05)
    await act(async () => {
      onUpdateCb?.({ x: 0 })
    })
    expect(onScrubPoint).toHaveBeenCalledWith(SAMPLE_CANDLES[0])
    expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('what-if-time-machine-pill')).toBeTruthy()
    expect(screen.getByText(/What-If \$100 at \d{2}:\d{2} → \$122 \(\+21\.9%\)/)).toBeTruthy()

    await act(async () => {
      onEndCb?.()
    })
    expect(onScrubPoint).toHaveBeenLastCalledWith(null)
    expect(screen.queryByTestId('what-if-time-machine-pill')).toBeNull()
    panSpy.mockRestore()
  })

  it('renders empty state when all candles have zero or negative close prices', async () => {
    const invalidCandles: OhlcvCandle[] = [
      { timestamp: 1700000000, open: 0, high: 0, low: 0, close: 0, volume: 10 },
      { timestamp: 1700003600, open: -1, high: 0, low: -2, close: -0.5, volume: 20 },
    ]
    const screen = await wrapSafe(
      <InteractivePriceChart available candles={invalidCandles} />,
    )
    expect(screen.getByTestId('interactive-price-empty')).toBeTruthy()
    expect(screen.queryByTestId('interactive-price-chart')).toBeNull()
  })

  it('renders and scrubs a single candle and flat-price candles without NaN', async () => {
    const onScrubPoint = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')

    const singleCandle: OhlcvCandle[] = [
      { timestamp: 1700000000, open: 2.0, high: 2.0, low: 2.0, close: 2.0, volume: 100 },
    ]
    const singleScreen = await wrapSafe(
      <InteractivePriceChart available candles={singleCandle} onScrubPoint={onScrubPoint} />,
    )
    expect(singleScreen.getByTestId('interactive-price-chart')).toBeTruthy()
    expect(JSON.stringify(singleScreen.toJSON())).not.toContain('NaN')

    const singlePan = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
      onUpdate: ReturnType<typeof vi.fn>
      onEnd: ReturnType<typeof vi.fn>
    }
    const onSingleUpdate = singlePan.onUpdate.mock.calls[0]?.[0] as ((e: { x: number }) => void) | undefined
    const onSingleEnd = singlePan.onEnd.mock.calls[0]?.[0] as (() => void) | undefined
    await act(async () => {
      onSingleUpdate?.({ x: 150 })
    })
    expect(onScrubPoint).toHaveBeenCalledWith(singleCandle[0])
    await act(async () => {
      onSingleEnd?.()
    })
    expect(onScrubPoint).toHaveBeenLastCalledWith(null)

    const flatCandles: OhlcvCandle[] = [
      { timestamp: 1700000000, open: 5.0, high: 5.0, low: 5.0, close: 5.0, volume: 100 },
      { timestamp: 1700003600, open: 5.0, high: 5.0, low: 5.0, close: 5.0, volume: 120 },
      { timestamp: 1700007200, open: 5.0, high: 5.0, low: 5.0, close: 5.0, volume: 140 },
    ]
    const flatScreen = await wrapSafe(<InteractivePriceChart available candles={flatCandles} />)
    expect(flatScreen.getByTestId('interactive-price-chart')).toBeTruthy()
    expect(JSON.stringify(flatScreen.toJSON())).not.toContain('NaN')
    panSpy.mockRestore()
  })

  it('slices to the most recent 24 candles when more than 24 candles are passed', async () => {
    const onScrubPoint = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')

    const thirtyCandles: OhlcvCandle[] = Array.from({ length: 30 }, (_, idx) => {
      const price = idx < 6 ? 0.1 : 1.0 + (idx - 6) * 0.05
      return {
        timestamp: 1700000000 + idx * 3600,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1000,
      }
    })

    const screen = await wrapSafe(
      <InteractivePriceChart available candles={thirtyCandles} onScrubPoint={onScrubPoint} />,
    )
    // First 6 candles ($0.10) should be sliced out; min bound is $1.00
    expect(screen.getByText(/\$1\.00 – \$2\.15/)).toBeTruthy()
    expect(screen.queryByText(/\$0\.1000/)).toBeNull()

    const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
      onUpdate: ReturnType<typeof vi.fn>
    }
    const onUpdateCb = panInstance.onUpdate.mock.calls[0]?.[0] as ((e: { x: number }) => void) | undefined
    await act(async () => {
      onUpdateCb?.({ x: 0 })
    })
    // Index 0 of the 24-candle slice corresponds to thirtyCandles[6]
    expect(onScrubPoint).toHaveBeenCalledWith(thirtyCandles[6])
    panSpy.mockRestore()
  })
})
