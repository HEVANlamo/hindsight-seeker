import { act, fireEvent, render } from '@testing-library/react-native'
import { type AlertRule, type OhlcvCandle, SAMPLE_MINTS } from '@tapcheck/shared'
import React from 'react'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AlarmProgressRail } from '@/src/components/AlarmProgressRail'
import { DraggableTargetChart } from '@/src/components/DraggableTargetChart'
import { ExitHorizonGauge } from '@/src/components/ExitHorizonGauge'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  triggerSelectionHaptic: vi.fn(async () => undefined),
}))

vi.mock('@/src/components/SwipeTabWrapper', () => ({
  useOuterSwipeRef: () => null,
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
}))

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

const SAMPLE_CANDLES: OhlcvCandle[] = [
  { timestamp: 1700000000, open: 1.0, high: 1.06, low: 0.96, close: 1.0, volume: 1200 },
  { timestamp: 1700003600, open: 1.0, high: 1.12, low: 0.99, close: 1.1, volume: 1500 },
  { timestamp: 1700007200, open: 1.1, high: 1.2, low: 1.05, close: 1.18, volume: 1800 },
  { timestamp: 1700010800, open: 1.18, high: 1.24, low: 1.12, close: 1.2, volume: 2100 },
]

describe('ExitHorizonGauge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders 24h range labels, Top/Mid/Bottom labels, and optional Target ring marker', async () => {
    const topScreen = await wrapSafe(
      <ExitHorizonGauge
        rangePositionPct={82}
        low24hUsd={1.0}
        high24hUsd={2.0}
        verdict="TAKE_PROFIT_ZONE"
        targetPriceUsd={1.75}
      />,
    )

    expect(topScreen.getByTestId('exit-horizon-gauge')).toBeTruthy()
    expect(topScreen.getByTestId('exit-horizon-legend')).toBeTruthy()
    expect(topScreen.getByText('Live Price')).toBeTruthy()
    expect(topScreen.getByText('Target · Drag bar')).toBeTruthy()
    expect(topScreen.getByTestId('exit-horizon-now-dot')).toBeTruthy()
    expect(topScreen.getByTestId('exit-horizon-now-halo')).toBeTruthy()
    expect(topScreen.getByTestId('exit-horizon-target-marker')).toBeTruthy()
    expect(topScreen.getByText('24h Low $1.00')).toBeTruthy()
    expect(topScreen.getByText('Now: Top 18%')).toBeTruthy()
    expect(topScreen.getByText('24h High $2.00')).toBeTruthy()

    const dipScreen = await wrapSafe(
      <ExitHorizonGauge
        rangePositionPct={15}
        low24hUsd={0.95}
        high24hUsd={1.45}
        verdict="HOLD_NEAR_DIP"
        targetPriceUsd={null}
      />,
    )
    expect(dipScreen.getByText('Now: Bottom 15%')).toBeTruthy()
    expect(dipScreen.queryByTestId('exit-horizon-target-marker')).toBeNull()

    const midScreen = await wrapSafe(
      <ExitHorizonGauge
        rangePositionPct={50}
        low24hUsd={1.0}
        high24hUsd={1.0}
        verdict="BALANCED_HOLD"
        targetPriceUsd={1.2}
      />,
    )
    expect(midScreen.getByText('Now: Mid 50%')).toBeTruthy()
    // Target ring omitted when high24hUsd <= low24hUsd
    expect(midScreen.queryByTestId('exit-horizon-target-marker')).toBeNull()
  })

  it('clamps out-of-range positions and applies thin liquidity gradient tint', async () => {
    const screen = await wrapSafe(
      <ExitHorizonGauge
        rangePositionPct={140}
        low24hUsd={0.5}
        high24hUsd={1.5}
        verdict="THIN_LIQUIDITY_EXIT"
        targetPriceUsd={2.0}
      />,
    )

    expect(screen.getByText('Now: Top 0%')).toBeTruthy()
    const targetMarker = screen.getByTestId('exit-horizon-target-marker')
    expect(JSON.stringify(targetMarker.props.style)).toContain('100.00%')
    expect(JSON.stringify(screen.toJSON())).toContain('#F59E0B')
    expect(JSON.stringify(screen.toJSON())).toContain('#EF4444')
  })

  it('supports interactive drag and tap scrubbing via onTargetPriceChange', async () => {
    const onTargetPriceChange = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')
    const tapSpy = vi.spyOn(Gesture, 'Tap')

    try {
      const screen = await wrapSafe(
        <ExitHorizonGauge
          rangePositionPct={50}
          low24hUsd={1.0}
          high24hUsd={2.0}
          verdict="BALANCED_HOLD"
          targetPriceUsd={1.5}
          onTargetPriceChange={onTargetPriceChange}
        />,
      )

      await fireEvent(screen.getByTestId('exit-horizon-track'), 'layout', {
        nativeEvent: { layout: { width: 200, height: 44 } },
      })

      const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
        onBegin: ReturnType<typeof vi.fn>
        onUpdate: ReturnType<typeof vi.fn>
        onEnd: ReturnType<typeof vi.fn>
      }
      const tapInstance = tapSpy.mock.results[tapSpy.mock.results.length - 1]?.value as {
        onEnd: ReturnType<typeof vi.fn>
      }

      await act(async () => {
        panInstance.onBegin.mock.calls[0]?.[0]?.({ x: 150 })
        panInstance.onUpdate.mock.calls[0]?.[0]?.({ x: 170 })
        panInstance.onEnd.mock.calls[0]?.[0]?.({ x: 180 })
      })

      expect(onTargetPriceChange).toHaveBeenCalledWith(1.75)
      expect(onTargetPriceChange).toHaveBeenCalledWith(1.85)
      expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.9)
      expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(1)

      onTargetPriceChange.mockClear()
      await act(async () => {
        tapInstance.onEnd.mock.calls[0]?.[0]?.({ x: 50 })
      })
      expect(onTargetPriceChange).toHaveBeenCalledWith(1.25)
      expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(2)
    } finally {
      panSpy.mockRestore()
      tapSpy.mockRestore()
    }
  })
})

describe('DraggableTargetChart', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders loading spinner without flashing unavailable while loading', async () => {
    const screen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={[]}
        currentPriceUsd={null}
        targetPriceUsd={null}
        exit1kSlippagePct={null}
        onTargetPriceChange={vi.fn()}
        loading
      />,
    )

    expect(screen.getByTestId('target-chart-loading')).toBeTruthy()
    expect(screen.getByText('Loading chart...')).toBeTruthy()
    expect(screen.queryByText(/unavailable/i)).toBeNull()
  })

  it('renders error state with Retry pill and empty state cleanly', async () => {
    const onRetry = vi.fn()
    const errorScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={[]}
        currentPriceUsd={null}
        targetPriceUsd={null}
        exit1kSlippagePct={null}
        onTargetPriceChange={vi.fn()}
        errorMessage="Network timeout fetching 24h curve."
        onRetry={onRetry}
      />,
    )

    expect(errorScreen.getByText('Network timeout fetching 24h curve.')).toBeTruthy()
    await fireEvent.press(errorScreen.getByTestId('target-chart-retry-btn'))
    expect(onRetry).toHaveBeenCalledTimes(1)

    const emptyScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={[]}
        currentPriceUsd={null}
        targetPriceUsd={null}
        exit1kSlippagePct={null}
        onTargetPriceChange={vi.fn()}
      />,
    )
    expect(emptyScreen.getByTestId('target-chart-empty')).toBeTruthy()
  })

  it('renders Take Profit readout, configures UI-thread Pan gesture, handles drag updates, and triggers 4 presets', async () => {
    const onTargetPriceChange = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')

    const screen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        exit1kSlippagePct={0.5}
        onTargetPriceChange={onTargetPriceChange}
      />,
    )

    expect(screen.getByTestId('draggable-target-chart')).toBeTruthy()
    expect(screen.getByTestId('draggable-target-rail')).toBeTruthy()
    expect(screen.getByTestId('draggable-target-handle')).toBeTruthy()
    expect(screen.getByTestId('draggable-target-readout')).toBeTruthy()

    // Initial +10% target ($1.20 -> $1.32) keepEst = (1.32/1.2)*1000*(1 - 0.005) = 1094.5
    expect(
      screen.getByText(/Sell target \$1\.32 \(\+10\.0%\) · Est\. \$1,094\.5 \/ \$1k/),
    ).toBeTruthy()

    const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
      activeOffsetY: ReturnType<typeof vi.fn>
      failOffsetX: ReturnType<typeof vi.fn>
      runOnJS: ReturnType<typeof vi.fn>
      onBegin: ReturnType<typeof vi.fn>
      onUpdate: ReturnType<typeof vi.fn>
      onEnd: ReturnType<typeof vi.fn>
    }
    expect(panInstance.activeOffsetY).toHaveBeenCalledWith([-4, 4])
    expect(panInstance.failOffsetX).toHaveBeenCalledWith([-28, 28])
    expect(panInstance.runOnJS).not.toHaveBeenCalled()

    await fireEvent(screen.getByTestId('draggable-target-canvas'), 'layout', {
      nativeEvent: { layout: { width: 340, height: 200 } },
    })

    const onBeginCb = panInstance.onBegin.mock.calls[0]?.[0] as (() => void) | undefined
    const onUpdateCb = panInstance.onUpdate.mock.calls[0]?.[0] as
      | ((e: { translationY: number }) => void)
      | undefined
    const onEndCb = panInstance.onEnd.mock.calls[0]?.[0] as (() => void) | undefined

    // Drag downward below spot price ($1.20) into Stop territory
    await act(async () => {
      onBeginCb?.()
      onUpdateCb?.({ translationY: 110 })
      onEndCb?.()
    })

    expect(onTargetPriceChange).toHaveBeenCalled()
    const draggedPrice = onTargetPriceChange.mock.calls[onTargetPriceChange.mock.calls.length - 1]?.[0] as number
    expect(draggedPrice).toBeLessThan(1.2)
    expect(
      screen.getByText(/Safety floor \$[\d,.]+ \(-[\d.]+%\) · Est\. \$[\d,.]+ \/ \$1k/),
    ).toBeTruthy()
    expect(mocks.triggerSelectionHaptic).toHaveBeenCalled()

    // Test all 4 preset chips
    await fireEvent.press(screen.getByTestId('target-preset-plus5'))
    expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.26)

    await fireEvent.press(screen.getByTestId('target-preset-plus15'))
    expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.38)

    await fireEvent.press(screen.getByTestId('target-preset-plus30'))
    expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.56)

    await fireEvent.press(screen.getByTestId('target-preset-dip8'))
    expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.104)

    const treeJson = JSON.stringify(screen.toJSON())
    expect(treeJson).not.toContain('NaN')
    expect(treeJson).not.toMatch(/Drag target/i)
    expect(treeJson).not.toMatch(/Alert if price dips/i)
    expect(treeJson).not.toMatch(/Set sell alarm/i)
    panSpy.mockRestore()
  })

  it('renders TP1-TP2 green zone, SL red zone, pulsing Live Price dot, and legend when tp1Usd/tp2Usd/slUsd are provided', async () => {
    const screen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        tp1Usd={1.3}
        tp2Usd={1.45}
        slUsd={1.08}
        exit1kSlippagePct={-0.3}
        onTargetPriceChange={vi.fn()}
      />,
    )

    expect(screen.getByTestId('chart-tp-zone')).toBeTruthy()
    expect(screen.getByTestId('chart-sl-zone')).toBeTruthy()
    expect(screen.getByTestId('chart-tp-label')).toBeTruthy()
    expect(screen.getByTestId('chart-sl-label')).toBeTruthy()
    expect(screen.getByTestId('chart-now-label')).toBeTruthy()
    expect(screen.getByText('Sell target $1.30–$1.45')).toBeTruthy()
    expect(screen.getByText('Safety floor $1.08')).toBeTruthy()
    expect(screen.getByTestId('draggable-target-rail-badge')).toBeTruthy()
    expect(screen.getByText('Sell target +10.0%')).toBeTruthy()
    expect(screen.getByTestId('chart-live-price-dot')).toBeTruthy()
    expect(screen.getByTestId('chart-live-pulse-ring')).toBeTruthy()
    expect(screen.getByTestId('draggable-target-legend')).toBeTruthy()
    expect(screen.getByText('● Now · ○ Sell target')).toBeTruthy()

    // Negative favorable quote spread clamps to 0% cost instead of fake loss
    const favorableScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        exit1kSlippagePct={-0.5}
        onTargetPriceChange={vi.fn()}
      />,
    )
    expect(
      favorableScreen.getByText(/Sell target \$1\.32 \(\+10\.0%\) · Est\. \$1,100 \/ \$1k/),
    ).toBeTruthy()
  })
})

describe('AlarmProgressRail', () => {
  const baseRule: AlertRule = {
    id: 'rule-1',
    walletAddress: SAMPLE_MINTS.SOL,
    mint: SAMPLE_MINTS.JUP,
    symbol: 'JUP',
    metric: 'price_usd',
    condition: 'above',
    threshold: 1.5,
    active: true,
    createdAt: '2026-12-08T10:00:00.000Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders Take Profit rail, signed distance, Test pill, TARGET HIT badge when triggered, and fires actions', async () => {
    const onOpenTradeGuard = vi.fn()
    const onTestPush = vi.fn()
    const onDelete = vi.fn()

    const screen = await wrapSafe(
      <AlarmProgressRail
        rule={baseRule}
        currentPriceUsd={1.25}
        triggered={false}
        onOpenTradeGuard={onOpenTradeGuard}
        onTestPush={onTestPush}
        onDelete={onDelete}
      />,
    )

    expect(screen.getByTestId('watch-rule-rule-1')).toBeTruthy()
    expect(screen.getByText('$JUP')).toBeTruthy()
    expect(screen.getByText('Take Profit')).toBeTruthy()
    expect(screen.getByText('Now $1.25')).toBeTruthy()
    expect(screen.getByText('Target $1.50 · +20.0% away')).toBeTruthy()
    expect(screen.getByText('Test')).toBeTruthy()
    expect(screen.queryByTestId('watch-triggered-rule-1')).toBeNull()

    await fireEvent.press(screen.getByTestId('watch-guard-rule-1'))
    expect(onOpenTradeGuard).toHaveBeenCalledWith(baseRule)

    await fireEvent.press(screen.getByTestId('watch-test-push-rule-1'))
    expect(onTestPush).toHaveBeenCalledWith(baseRule)

    await fireEvent.press(screen.getByTestId('watch-delete-rule-1'))
    expect(onDelete).toHaveBeenCalledWith('rule-1')

    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <AlarmProgressRail
          rule={baseRule}
          currentPriceUsd={1.55}
          triggered
          onOpenTradeGuard={onOpenTradeGuard}
          onTestPush={onTestPush}
          onDelete={onDelete}
        />
      </SafeAreaProvider>,
    )
    expect(screen.getByTestId('watch-triggered-rule-1')).toBeTruthy()
    expect(screen.getByText('TARGET HIT')).toBeTruthy()
  })

  it('renders Buy-Back Dip rail and handles null live price gracefully', async () => {
    const dipRule: AlertRule = {
      ...baseRule,
      id: 'rule-dip',
      symbol: '$BONK',
      condition: 'below',
      threshold: 0.92,
    }

    const screen = await wrapSafe(
      <AlarmProgressRail
        rule={dipRule}
        currentPriceUsd={1.0}
        onOpenTradeGuard={vi.fn()}
        onTestPush={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(screen.getByText('$BONK')).toBeTruthy()
    expect(screen.getByText('Buy-Back Dip')).toBeTruthy()
    expect(screen.getByText('Now $1.00')).toBeTruthy()
    expect(screen.getByText('Target $0.9200 · -8.0% away')).toBeTruthy()

    const waitingScreen = await wrapSafe(
      <AlarmProgressRail
        rule={dipRule}
        currentPriceUsd={null}
        onOpenTradeGuard={vi.fn()}
        onTestPush={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(waitingScreen.getByText('Now --')).toBeTruthy()
    expect(waitingScreen.getByText('Target $0.9200 · Waiting for live price')).toBeTruthy()
  })
})
