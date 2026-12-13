import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react-native'
import { type OhlcvCandle, SAMPLE_MINTS } from '@tapcheck/shared'
import { Accelerometer } from 'expo-sensors'
import React from 'react'
import { Platform } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnimatedTabIcon } from '@/src/components/AnimatedTabIcon'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { TrainScreen } from '@/src/screens/TrainScreen'
import { resetGuestIdentityCacheForTests } from '@/src/services/guestIdentity'
import { useTiltPredict } from '@/src/services/tiltSensor'
import {
  buildMarketActivityReadout,
  computeAtrSeries,
  computeBollingerSeries,
  computeEmaSeries,
  computeMacdSeries,
  computeRsiSeries,
  computeSmaSeries,
  computeStochRsiSeries,
  computeTrainIndicatorSnapshot,
  computeVolumeAnalytics,
  computeVwapSeries,
} from '@/src/services/trainIndicators'
import { DEFAULT_TRAIN_INDICATOR_CONFIG } from '@/src/services/trainStorage'
import type {
  TrainAssetInfo,
  TrainEndResponse,
  TrainPredictResponse,
  TrainStartResponse,
} from '@/src/services/trainTypes'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  startTrainSession: vi.fn(),
  submitTrainPrediction: vi.fn(),
  endTrainSession: vi.fn(),
  getTrainStats: vi.fn(),
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
  triggerSelectionHaptic: vi.fn(async () => undefined),
  walletState: {
    cluster: 'mainnet-beta' as const,
    chainId: 'solana:mainnet' as const,
    setCluster: vi.fn(),
    activeTransport: 'seeker' as const,
    walletAvailability: 'certified' as const,
    connected: false,
    account: undefined as { address: string; label: string } | undefined,
    client: {},
    isConnecting: false,
    connectWithSeeker: vi.fn(),
    connectWithMwa: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(async () => undefined),
    signIn: vi.fn(),
    signAndSendTransactionBytes: vi.fn(),
    sendInstructions: vi.fn(),
    signMessage: vi.fn(),
    refreshAvailability: vi.fn(),
  },
}))

vi.mock('@/src/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/apiClient')>()
  return {
    ...actual,
    apiClient: {
      baseUrl: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      startTrainSession: mocks.startTrainSession,
      submitTrainPrediction: mocks.submitTrainPrediction,
      endTrainSession: mocks.endTrainSession,
      getTrainStats: mocks.getTrainStats,
    },
  }
})

vi.mock('@/src/services/haptics', () => ({
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
  triggerRiskHaptic: mocks.triggerRiskHaptic,
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
}))

vi.mock('@/src/services/walletAdapter', () => ({
  isWalletCancelledError: vi.fn(() => false),
  useTapCheckWallet: () => mocks.walletState,
  useCluster: () => ({
    cluster: mocks.walletState.cluster,
    chainId: mocks.walletState.chainId,
    setCluster: mocks.walletState.setCluster,
  }),
}))

const mockOuterSwipeRef = { current: undefined }
vi.mock('@/src/components/MainPagerContainer', () => ({
  useOuterSwipeRef: () => mockOuterSwipeRef,
}))

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function makeCandles(count: number, startTs = 1700000000, basePrice = 100): OhlcvCandle[] {
  const candles: OhlcvCandle[] = []
  let price = basePrice
  for (let i = 0; i < count; i += 1) {
    const delta = Math.sin(i * 0.45) * 1.6 + (i % 2 === 0 ? 0.5 : -0.3)
    const open = price
    const close = Math.max(5, open + delta)
    candles.push({
      timestamp: startTs + i * 3600,
      open,
      high: Math.max(open, close) + 0.8,
      low: Math.min(open, close) - 0.7,
      close,
      volume: 1000 + (i % 7) * 250 + (i === count - 1 ? 3200 : 0),
    })
    price = close
  }
  return candles
}

const SOL_ASSET: TrainAssetInfo = {
  mint: SAMPLE_MINTS.SOL,
  symbol: 'SOL',
  name: 'Solana',
  poolAddress: SAMPLE_MINTS.USDC,
  poolLiquidityUsd: null,
}

const JUP_ASSET: TrainAssetInfo = {
  mint: SAMPLE_MINTS.JUP,
  symbol: 'JUP',
  name: 'Jupiter',
  poolAddress: SAMPLE_MINTS.USDC,
  poolLiquidityUsd: 4_500_000,
}

function makeStartResponse(overrides: Partial<TrainStartResponse> = {}): TrainStartResponse {
  return {
    sessionId: 'train-sess-1',
    stepToken: 'step-tok-1',
    segmentId: 'seg-sol-1h-01',
    asset: SOL_ASSET,
    timeframe: '1h',
    visibleCandles: makeCandles(50),
    remainingInSegment: 30,
    stats: {
      score: 0,
      combo: 0,
      multiplier: 1,
      bestCombo: 0,
      totalPredictions: 0,
      correctPredictions: 0,
      incorrectPredictions: 0,
      accuracyPct: 0,
      personalBestScore: 450,
      personalBestCombo: 6,
    },
    segmentTransition: false,
    dataStatus: 'ready',
    updatedAt: '2026-12-13T05:00:00.000Z',
    ...overrides,
  }
}

describe('Train Feature — Navigation, Indicators, Tilt & Endless Gameplay', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetGuestIdentityCacheForTests()
    await AsyncStorage.clear()
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.startTrainSession.mockResolvedValue(makeStartResponse())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('positions Train strictly in the center of the 3-tab FloatingTabBar with custom dumbbell SVG icon', async () => {
    const screen = await wrapSafe(
      <>
        <AnimatedTabIcon testID="dumbbell-off" kind="train" focused={false} color="#5B6475" />
        <AnimatedTabIcon testID="dumbbell-on" kind="train" focused={true} color="#007AFF" />
        <FloatingTabBar activeIndex={1} />
      </>,
    )

    const dock = screen.getByTestId('floating-tab-bar')
    const tabButtons = within(dock).getAllByRole('tab')
    expect(tabButtons).toHaveLength(3)
    expect(tabButtons[0].props.testID).toBe('tab-bar-index')
    expect(tabButtons[1].props.testID).toBe('tab-bar-train')
    expect(tabButtons[2].props.testID).toBe('tab-bar-alerts')
    expect(tabButtons[1].props.accessibilityState?.selected).toBe(true)

    const offJson = JSON.stringify(screen.getByTestId('dumbbell-off').toJSON())
    const onJson = JSON.stringify(screen.getByTestId('dumbbell-on').toJSON())
    expect(offJson).toContain('"fill":"none"')
    expect(onJson).toContain('"fill":"#007AFF"')
    expect(onJson).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u)
  })

  it('computes strictly causal indicators with zero lookahead bias and honest liquidity labeling', () => {
    const base = makeCandles(50)
    const futureSpike: OhlcvCandle = {
      timestamp: base[49].timestamp + 3600,
      open: 120,
      high: 99999,
      low: 1,
      close: 50000,
      volume: 999999999,
    }
    const extended = [...base, futureSpike]

    const emaBase = computeEmaSeries(base.map((c) => c.close), 9)
    const emaExt = computeEmaSeries(extended.map((c) => c.close), 9)
    expect(emaExt.slice(0, 50)).toEqual(emaBase)

    const smaBase = computeSmaSeries(base.map((c) => c.close), 20)
    const smaExt = computeSmaSeries(extended.map((c) => c.close), 20)
    expect(smaExt.slice(0, 50)).toEqual(smaBase)

    const vwapBase = computeVwapSeries(base)
    const vwapExt = computeVwapSeries(extended)
    expect(vwapExt.values.slice(0, 50)).toEqual(vwapBase.values)

    const rsiBase = computeRsiSeries(base.map((c) => c.close), 14)
    const rsiExt = computeRsiSeries(extended.map((c) => c.close), 14)
    expect(rsiExt.slice(0, 50)).toEqual(rsiBase)

    const macdBase = computeMacdSeries(base.map((c) => c.close))
    const macdExt = computeMacdSeries(extended.map((c) => c.close))
    expect(macdExt.macd.slice(0, 50)).toEqual(macdBase.macd)
    expect(macdExt.signal.slice(0, 50)).toEqual(macdBase.signal)

    const stochBase = computeStochRsiSeries(base.map((c) => c.close))
    const stochExt = computeStochRsiSeries(extended.map((c) => c.close))
    expect(stochExt.k.slice(0, 50)).toEqual(stochBase.k)

    const bbBase = computeBollingerSeries(base.map((c) => c.close))
    const bbExt = computeBollingerSeries(extended.map((c) => c.close))
    expect(bbExt.upper.slice(0, 50)).toEqual(bbBase.upper)

    const atrBase = computeAtrSeries(base, 14)
    const atrExt = computeAtrSeries(extended, 14)
    expect(atrExt.slice(0, 50)).toEqual(atrBase)

    // RVOL and spike detection on base (last candle has 4200 vs ~1600 avg -> High/Very High Volume)
    const vol = computeVolumeAnalytics(base, 20)
    expect(vol.hasVolume).toBe(true)
    expect(vol.rvol).toBeGreaterThan(2.0)
    expect(vol.rvolLabel).toBe('Very High Volume')
    expect(vol.spikeFlags[49]).toBe(true)
    expect(vol.volumeTrend).toBe('Above Average')

    // Insufficient data returns null safely
    const tinySnap = computeTrainIndicatorSnapshot(base.slice(0, 2), {
      ...DEFAULT_TRAIN_INDICATOR_CONFIG,
      emaPeriods: [20],
      rsiEnabled: true,
    })
    expect(tinySnap.emaSeries[20][1]).toBeNull()
    expect(tinySnap.rsiSeries[1]).toBeNull()
    expect(tinySnap.volume.rvol).toBeNull()
    expect(tinySnap.volume.rvolLabel).toBe('Insufficient Data')

    // Honest liquidity labeling: never mislabels volume as liquidity
    const noLiqReadout = buildMarketActivityReadout(SOL_ASSET, vol)
    expect(noLiqReadout.hasPoolLiquidity).toBe(false)
    expect(noLiqReadout.liquidityLabel).toBe('Market Activity (Trading Volume)')
    expect(noLiqReadout.liquidityNote).toContain('Order-book depth unavailable')

    const withLiqReadout = buildMarketActivityReadout(JUP_ASSET, vol)
    expect(withLiqReadout.hasPoolLiquidity).toBe(true)
    expect(withLiqReadout.poolLiquidityUsd).toBe(4_500_000)
    expect(withLiqReadout.liquidityLabel).toBe('Pool Liquidity')
  })

  it('calibrates neutral baseline on tilt start, fires once per tilt, requires return to deadzone, and handles sensor permissions', async () => {
    let listener: ((data: { x: number; y: number; z: number }) => void) | undefined
    const removeMock = vi.fn()
    const requestPermMock = vi.fn(async () => ({ status: 'granted', granted: true }))
    const getPermMock = vi.fn(async () => ({ status: 'undetermined', granted: false }))

    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation((cb) => {
      listener = cb as typeof listener
      return { remove: removeMock } as never
    })
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = getPermMock
    ;(Accelerometer as unknown as Record<string, unknown>).requestPermissionsAsync = requestPermMock

    const onCommit = vi.fn()
    const nowSpy = vi.spyOn(Date, 'now')
    let nowMs = 1000
    nowSpy.mockImplementation(() => nowMs)

    try {
      const { result, unmount } = await renderHook(() =>
        useTiltPredict({
          enabled: true,
          locked: false,
          onCommit,
          calibrateOnStart: true,
          sensitivityThreshold: 0.45,
          deadzone: 0.14,
          holdCommitMs: 250,
        }),
      )

      await waitFor(() => {
        expect(result.current.available).toBe(true)
        expect(result.current.permissionStatus).toBe('undetermined')
      })

      let granted = false
      await act(async () => {
        granted = await result.current.requestPermission()
      })
      expect(granted).toBe(true)
      expect(result.current.permissionStatus).toBe('granted')

      // First reading calibrates neutral baseline at rawX = -0.20 (on android adjustedX = +0.20)
      await act(async () => {
        listener?.({ x: -0.2, y: 0, z: 0 })
      })
      expect(onCommit).not.toHaveBeenCalled()

      // Tilt right relative to calibrated baseline (+0.20 + 0.50 = +0.70 adjusted => rawX = -0.70 on android)
      nowMs = 1100
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      expect(onCommit).not.toHaveBeenCalled()

      nowMs = 1400
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)
      expect(onCommit).toHaveBeenCalledWith('PUMP')

      // Staying tilted must NOT fire a second prediction even after hold time passes
      nowMs = 2000
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)

      // Return inside deadzone (near baseline rawX = -0.22 -> delta = 0.02 < 0.14) clears latch
      nowMs = 2100
      await act(async () => {
        listener?.({ x: -0.22, y: 0, z: 0 })
      })

      // Now tilt left (-0.50 delta => adjustedX = -0.30 => rawX = +0.30 on android)
      nowMs = 2200
      await act(async () => {
        listener?.({ x: 0.3, y: 0, z: 0 })
      })
      nowMs = 2500
      await act(async () => {
        listener?.({ x: 0.3, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(2)
      expect(onCommit).toHaveBeenLastCalledWith('DUMP')
      await unmount()
    } finally {
      nowSpy.mockRestore()
      vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(false)
      delete (Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync
      delete (Accelerometer as unknown as Record<string, unknown>).requestPermissionsAsync
    }
  })

  it('runs endless 50-candle loop, prevents duplicate submissions, handles milestones/segments, Advanced drawer, and voluntary Exit Summary', async () => {
    const panSpy = vi.spyOn(Gesture, 'Pan')

    const candles50 = makeCandles(50)
    const nextCandle: OhlcvCandle = {
      timestamp: candles50[49].timestamp + 3600,
      open: candles50[49].close,
      high: candles50[49].close + 3,
      low: candles50[49].close - 0.2,
      close: candles50[49].close + 2.4,
      volume: 6400,
    }
    const advancedCandles = [...candles50.slice(1), nextCandle]

    let resolveFirstPred: ((val: TrainPredictResponse) => void) | undefined
    mocks.submitTrainPrediction.mockImplementationOnce(
      () =>
        new Promise<TrainPredictResponse>((resolve) => {
          resolveFirstPred = resolve
        }),
    )

    const screen = await wrapSafe(<TrainScreen isActive />)
    expect(await screen.findByTestId('train-candlestick-chart')).toBeTruthy()
    expect(screen.getByTestId('train-chart-asset').props.children).toBe('$SOL · 1H')
    expect((screen.getByTestId('train-chart-candlesticks').props.children as unknown[]).length).toBe(50)

    // Swipe gesture arbitrates against outer tab pager
    const blocksCalls = panSpy.mock.results
      .map((r) => (r.value as { blocksExternalGesture?: ReturnType<typeof vi.fn> })?.blocksExternalGesture)
      .filter((fn) => fn && fn.mock.calls.length > 0)
    expect(blocksCalls.length).toBeGreaterThanOrEqual(1)

    // Tap UP twice rapidly -> duplicate submission is blocked while in-flight
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1)

    // Resolve prediction #1 (correct, combo 3, milestone 10, segmentTransition)
    await act(async () => {
      resolveFirstPred?.({
        sessionId: 'train-sess-1',
        nextStepToken: 'step-tok-2',
        prediction: 'UP',
        actualDirection: 'UP',
        correct: true,
        pointsAwarded: 200,
        revealedCandle: nextCandle,
        movePct: 2.1,
        milestoneReached: 10,
        segmentTransition: true,
        segmentId: 'seg-jup-1h-02',
        asset: JUP_ASSET,
        timeframe: '1h',
        visibleCandles: advancedCandles,
        remainingInSegment: 40,
        stats: {
          score: 520,
          combo: 3,
          multiplier: 2,
          bestCombo: 4,
          totalPredictions: 10,
          correctPredictions: 8,
          incorrectPredictions: 2,
          accuracyPct: 80,
          personalBestScore: 520,
          personalBestCombo: 6,
        },
        dataStatus: 'ready',
        updatedAt: '2026-12-13T05:01:00.000Z',
      })
    })

    expect(screen.getByTestId('train-hud-score').props.children).toBe('520')
    expect(screen.getByTestId('train-hud-combo').props.children).toBe('3')
    expect(screen.getByTestId('train-hud-multiplier')).toBeTruthy()
    expect(screen.getByTestId('train-hud-accuracy').props.children).toBe('80%')
    expect(screen.getByTestId('train-feedback-pill')).toBeTruthy()
    expect(screen.getByTestId('train-milestone-toast')).toBeTruthy()
    expect(screen.getByTestId('train-segment-banner')).toBeTruthy()
    expect(screen.getByTestId('train-chart-asset').props.children).toBe('$JUP · 1H')
    expect(mocks.triggerSuccessHaptic).toHaveBeenCalled()

    // Open Advanced Drawer and toggle indicators + volume tools
    await fireEvent.press(screen.getByTestId('train-advanced-btn'))
    const advDrawer = screen.getByTestId('train-advanced-drawer')
    expect(advDrawer).toBeTruthy()
    expect(screen.getByTestId('train-context-liquidity-label').props.children).toBe(
      'Pool Liquidity: $4.50M',
    )

    await fireEvent.press(screen.getByTestId('adv-toggle-ema-9'))
    await fireEvent.press(screen.getByTestId('adv-toggle-rsi'))
    await fireEvent.press(screen.getByTestId('adv-toggle-bollinger'))
    await fireEvent.press(screen.getByTestId('adv-toggle-volume'))
    await fireEvent.press(screen.getByTestId('adv-toggle-rvol'))
    await fireEvent.press(screen.getByTestId('adv-done-btn'))

    expect(screen.getByTestId('train-overlay-ema-9')).toBeTruthy()
    expect(screen.getByTestId('train-pane-rsi')).toBeTruthy()
    expect(screen.getByTestId('train-chart-volume-bars')).toBeTruthy()
    expect(screen.getByTestId('train-rvol-badge')).toBeTruthy()

    // Voluntary Exit calls endTrainSession and displays Session Summary
    const endPayload: TrainEndResponse = {
      sessionId: 'train-sess-1',
      totalPredictions: 10,
      correctPredictions: 8,
      incorrectPredictions: 2,
      accuracyPct: 80,
      highestCombo: 4,
      totalScore: 520,
      personalBestScore: 520,
      personalBestCombo: 6,
      isNewPersonalBest: true,
      previousPersonalBestScore: 450,
      endedAt: '2026-12-13T05:02:00.000Z',
    }
    mocks.endTrainSession.mockResolvedValueOnce(endPayload)

    await fireEvent.press(screen.getByTestId('train-exit-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-summary-sheet')).toBeTruthy()
    })
    expect(screen.getByTestId('train-summary-new-pb')).toBeTruthy()
    expect(screen.getByTestId('train-summary-score').props.children).toBe('520')
    expect(screen.getByTestId('train-summary-accuracy').props.children).toBe('80%')
    expect(screen.getByTestId('train-summary-split').props.children).toBe('8 / 2')

    panSpy.mockRestore()
  })

  it('supports desktop web keyboard shortcuts (ArrowLeft / ArrowRight / A / D) and preparing data state', async () => {
    const prevOs = Platform.OS
    const listeners: Record<string, (e: KeyboardEvent) => void> = {}
    const origWindow = globalThis.window
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true })
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: vi.fn((type: string, cb: (e: KeyboardEvent) => void) => {
          listeners[type] = cb
        }),
        removeEventListener: vi.fn((type: string) => {
          delete listeners[type]
        }),
      },
      configurable: true,
    })

    try {
      mocks.submitTrainPrediction.mockResolvedValue(
        {
          sessionId: 'train-sess-1',
          nextStepToken: 'step-tok-2',
          prediction: 'DOWN',
          actualDirection: 'UP',
          correct: false,
          pointsAwarded: 0,
          revealedCandle: makeCandles(50)[49],
          movePct: 1.2,
          milestoneReached: null,
          segmentTransition: false,
          segmentId: 'seg-sol-1h-01',
          asset: SOL_ASSET,
          timeframe: '1h',
          visibleCandles: makeCandles(50),
          remainingInSegment: 29,
          stats: {
            score: 0,
            combo: 0,
            multiplier: 1,
            bestCombo: 0,
            totalPredictions: 1,
            correctPredictions: 0,
            incorrectPredictions: 1,
            accuracyPct: 0,
            personalBestScore: 450,
            personalBestCombo: 6,
          },
          dataStatus: 'ready',
          updatedAt: '2026-12-13T05:01:00.000Z',
        } satisfies TrainPredictResponse,
      )

      const screen = await wrapSafe(<TrainScreen isActive />)
      await screen.findByTestId('train-candlestick-chart')

      await act(async () => {
        listeners.keydown?.({
          key: 'ArrowLeft',
          preventDefault: vi.fn(),
          target: null,
        } as unknown as KeyboardEvent)
      })

      await waitFor(() => {
        expect(mocks.submitTrainPrediction).toHaveBeenCalledWith(
          expect.objectContaining({ direction: 'DOWN' }),
        )
      })

      // Graceful preparing state
      mocks.startTrainSession.mockResolvedValueOnce(
        makeStartResponse({ dataStatus: 'preparing', visibleCandles: [] }),
      )
      const prepScreen = await wrapSafe(<TrainScreen isActive />)
      expect(await prepScreen.findByTestId('train-preparing-card')).toBeTruthy()
    } finally {
      Object.defineProperty(Platform, 'OS', { value: prevOs, configurable: true })
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true })
    }
  })
})
