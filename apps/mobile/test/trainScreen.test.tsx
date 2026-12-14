import fs from 'node:fs'
import path from 'node:path'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react-native'
import { type OhlcvCandle, SAMPLE_MINTS } from '@tapcheck/shared'
import { Accelerometer } from 'expo-sensors'
import React from 'react'
import { Platform } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppConfig } from '@/constants/app-config'
import { AnimatedTabIcon } from '@/src/components/AnimatedTabIcon'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { TrainScreen } from '@/src/screens/TrainScreen'
import {
  ApiError,
  createApiClient,
  getDefaultProxyUrl,
  type ApiErrorKind,
} from '@/src/services/apiClient'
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
import {
  DEFAULT_TRAIN_INDICATOR_CONFIG,
  loadRecentTrainSegments,
  saveRecentTrainSegments,
  saveTrainSettings,
} from '@/src/services/trainStorage'
import {
  TrainPredictionLifecycleMachine,
  type TrainLifecycleLogEvent,
} from '@/src/services/trainPredictionLifecycle'
import type {
  TrainAssetInfo,
  TrainEndResponse,
  TrainPredictResponse,
  TrainSessionStatusResponse,
  TrainStartResponse,
} from '@/src/services/trainTypes'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  startTrainSession: vi.fn(),
  submitTrainPrediction: vi.fn(),
  getTrainSessionStatus: vi.fn(),
  fetchTrainSessionIndicators: vi.fn(),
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
      getTrainSessionStatus: mocks.getTrainSessionStatus,
      fetchTrainSessionIndicators: mocks.fetchTrainSessionIndicators,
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

async function selectInputModeInSettings(
  screen: Awaited<ReturnType<typeof render>>,
  mode: 'swipe' | 'tilt' | 'buttons',
) {
  await fireEvent.press(screen.getByTestId('train-settings-btn'))
  await fireEvent.press(screen.getByTestId(`train-setting-input-${mode}`))
  await fireEvent.press(screen.getByTestId('train-settings-sheet-backdrop'))
  await waitFor(() => {
    expect(screen.queryByTestId('train-settings-sheet')).toBeNull()
  })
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
    mocks.startTrainSession.mockReset()
    mocks.submitTrainPrediction.mockReset()
    mocks.getTrainSessionStatus.mockReset()
    mocks.fetchTrainSessionIndicators.mockReset()
    mocks.endTrainSession.mockReset()
    mocks.getTrainStats.mockReset()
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

      // Collect 5 neutral baseline samples around rawX = -0.20 (on android adjustedX = +0.20)
      await act(async () => {
        for (let i = 0; i < 5; i += 1) {
          listener?.({ x: -0.2, y: 0, z: 0 })
        }
      })
      expect(onCommit).not.toHaveBeenCalled()
      expect(result.current.isCalibrating).toBe(false)

      // Tilt right relative to calibrated baseline (+0.20 + 0.60 = +0.80 adjusted => rawX = -0.80 on android)
      nowMs = 1100
      await act(async () => {
        for (let i = 0; i < 5; i += 1) {
          listener?.({ x: -0.8, y: 0, z: 0 })
        }
      })
      expect(onCommit).not.toHaveBeenCalled()

      nowMs = 1400
      await act(async () => {
        listener?.({ x: -0.8, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)
      expect(onCommit).toHaveBeenCalledWith('PUMP')

      // Staying tilted must NOT fire a second prediction even after hold time passes
      nowMs = 2000
      await act(async () => {
        listener?.({ x: -0.8, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)

      // Return inside releaseThreshold for neutral settle (near baseline rawX = -0.22) clears latch
      nowMs = 2100
      await act(async () => {
        for (let i = 0; i < 6; i += 1) {
          listener?.({ x: -0.22, y: 0, z: 0 })
        }
      })

      // Now tilt left (-0.60 delta => adjustedX = -0.40 => rawX = +0.40 on android)
      nowMs = 2200
      await act(async () => {
        for (let i = 0; i < 6; i += 1) {
          listener?.({ x: 0.4, y: 0, z: 0 })
        }
      })
      nowMs = 2500
      await act(async () => {
        listener?.({ x: 0.4, y: 0, z: 0 })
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

    // Default Swipe mode hides UP/DOWN buttons completely and arbitrates against outer tab pager
    expect(screen.queryByTestId('train-controls-row')).toBeNull()
    expect(screen.queryByTestId('train-predict-up-btn')).toBeNull()
    expect(screen.queryByTestId('train-predict-down-btn')).toBeNull()
    const blocksCalls = panSpy.mock.results
      .map((r) => (r.value as { blocksExternalGesture?: ReturnType<typeof vi.fn> })?.blocksExternalGesture)
      .filter((fn) => fn && fn.mock.calls.length > 0)
    expect(blocksCalls.length).toBeGreaterThanOrEqual(1)

    // Switch to Button mode in Settings to show UP/DOWN controls
    await selectInputModeInSettings(screen, 'buttons')

    // Tap UP twice rapidly -> duplicate submission is blocked while in-flight
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1)
    expect(mocks.submitTrainPrediction).toHaveBeenCalledWith(
      expect.objectContaining({
        predictionRequestId: expect.stringMatching(/^pred_/),
      }),
      expect.any(Object),
    )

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

      // In default Swipe mode, keyboard shortcuts are NOT active
      await act(async () => {
        listeners.keydown?.({
          key: 'ArrowLeft',
          preventDefault: vi.fn(),
          target: null,
        } as unknown as KeyboardEvent)
      })
      expect(mocks.submitTrainPrediction).not.toHaveBeenCalled()

      // Switch to Button mode -> keyboard listener attaches and submits DOWN
      await selectInputModeInSettings(screen, 'buttons')

      await act(async () => {
        listeners.keydown?.({
          key: 'ArrowLeft',
          preventDefault: vi.fn(),
          target: null,
        } as unknown as KeyboardEvent)
      })

      await waitFor(() => {
        expect(mocks.submitTrainPrediction).toHaveBeenCalledWith(
          expect.objectContaining({
            direction: 'DOWN',
            predictionRequestId: expect.stringMatching(/^pred_/),
          }),
          expect.objectContaining({ alertToken: expect.any(String) }),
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

  it('classifies all Train and HTTP error types accurately without misclassifying Trade Guard or RPC errors', async () => {
    const cases: {
      name: string
      status: number
      body: Record<string, unknown> | string
      call: (c: ReturnType<typeof createApiClient>) => Promise<unknown>
      expectedKind: ApiErrorKind
    }[] = [
      {
        name: '404 NOT_FOUND route missing (JSON)',
        status: 404,
        body: { error: 'NOT_FOUND', message: 'Route POST /api/train/session/start not found' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'ROUTE_NOT_FOUND',
      },
      {
        name: '404 plain-text route missing',
        status: 404,
        body: 'Route POST /api/train/session/start not found',
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'ROUTE_NOT_FOUND',
      },
      {
        name: '404 generic gateway plain-text on /api/train/session/start',
        status: 404,
        body: 'Not Found',
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'ROUTE_NOT_FOUND',
      },
      {
        name: '404 generic HTML gateway error on /api/train/session/predict',
        status: 404,
        body: '<html><body><h1>404 Not Found</h1></body></html>',
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'ROUTE_NOT_FOUND',
      },
      {
        name: '422 VALIDATION_ERROR on Train start stays VALIDATION_ERROR (not GUARD_BLOCKED)',
        status: 422,
        body: { error: 'VALIDATION_ERROR', message: 'Unprocessable timeframe parameter' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'VALIDATION_ERROR',
      },
      {
        name: '422 TRADE_GUARD_BLOCKED stays GUARD_BLOCKED',
        status: 422,
        body: {
          error: 'TRADE_GUARD_BLOCKED',
          message: 'Trade blocked',
          guard: { available: true, allowed: false, severity: 'BLOCK', deviationBps: 500 },
        },
        call: (c) =>
          c.buildTradeSwap({
            userPublicKey: SAMPLE_MINTS.SOL,
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.JUP,
            amountAtomic: '1000000',
          }),
        expectedKind: 'GUARD_BLOCKED',
      },
      {
        name: '401 UNAUTHORIZED',
        status: 401,
        body: { error: 'UNAUTHORIZED', message: 'Invalid alert token' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'UNAUTHORIZED',
      },
      {
        name: '403 FORBIDDEN',
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Access denied' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'FORBIDDEN',
      },
      {
        name: '400 VALIDATION_ERROR',
        status: 400,
        body: { error: 'VALIDATION_ERROR', message: 'Invalid payload' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'VALIDATION_ERROR',
      },
      {
        name: '400 INVALID_TIMEFRAME',
        status: 400,
        body: { error: 'INVALID_TIMEFRAME', message: 'Unsupported timeframe' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'VALIDATION_ERROR',
      },
      {
        name: '400 INVALID_ASSET',
        status: 400,
        body: { error: 'INVALID_ASSET', message: 'Unsupported asset' },
        call: (c) => c.startTrainSession({ asset: 'INVALID' }),
        expectedKind: 'VALIDATION_ERROR',
      },
      {
        name: '503 NO_ELIGIBLE_DATA',
        status: 503,
        body: { error: 'NO_ELIGIBLE_DATA', message: 'No eligible candle data ready' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'NO_ELIGIBLE_DATA',
      },
      {
        name: '404 NO_ELIGIBLE_DATA',
        status: 404,
        body: { error: 'NO_ELIGIBLE_DATA', message: 'No segments available' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'NO_ELIGIBLE_DATA',
      },
      {
        name: '502 COINGECKO_UPSTREAM_ERROR',
        status: 502,
        body: { error: 'COINGECKO_UPSTREAM_ERROR', message: 'CoinGecko API failed' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'UPSTREAM_API_ERROR',
      },
      {
        name: '503 UPSTREAM_UNAVAILABLE',
        status: 503,
        body: { error: 'UPSTREAM_UNAVAILABLE', message: 'Upstream market provider down' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'UPSTREAM_API_ERROR',
      },
      {
        name: '503 generic gateway on Train stays UPSTREAM_API_ERROR',
        status: 503,
        body: 'Service Unavailable',
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'UPSTREAM_API_ERROR',
      },
      {
        name: '504 gateway timeout on Train maps to UPSTREAM_API_ERROR',
        status: 504,
        body: 'Gateway Time-out',
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'UPSTREAM_API_ERROR',
      },
      {
        name: '429 RATE_LIMITED',
        status: 429,
        body: { error: 'RATE_LIMITED', message: 'Rate limit exceeded', retryAfterSeconds: 7 },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'RATE_LIMITED',
      },
      {
        name: '500 INTERNAL_ERROR',
        status: 500,
        body: { error: 'INTERNAL_ERROR', message: 'Unexpected server failure' },
        call: (c) => c.startTrainSession({ timeframe: '1h' }),
        expectedKind: 'SERVER_ERROR',
      },
      {
        name: '409 DUPLICATE_PREDICTION',
        status: 409,
        body: { error: 'DUPLICATE_PREDICTION', message: 'Step already submitted' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'DUPLICATE_PREDICTION',
      },
      {
        name: '409 INVALID_STEP_TOKEN',
        status: 409,
        body: { error: 'INVALID_STEP_TOKEN', message: 'Step token already consumed or invalid' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'INVALID_STEP_TOKEN',
      },
      {
        name: '409 STEP_TOKEN_UNAVAILABLE',
        status: 409,
        body: { error: 'STEP_TOKEN_UNAVAILABLE', message: 'Step token unavailable' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'INVALID_STEP_TOKEN',
      },
      {
        name: '409 IDEMPOTENCY_CONFLICT',
        status: 409,
        body: { error: 'IDEMPOTENCY_CONFLICT', message: 'Prediction request ID conflict' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
            predictionRequestId: 'pred-dup-1',
          }),
        expectedKind: 'IDEMPOTENCY_CONFLICT',
      },
      {
        name: '409 TRAIN_SESSION_ENDED',
        status: 409,
        body: { error: 'TRAIN_SESSION_ENDED', message: 'Session already ended' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'DUPLICATE_PREDICTION',
      },
      {
        name: '409 TRADE_GUARD_WARN_CONFIRM_REQUIRED stays WARN_CONFIRM_REQUIRED',
        status: 409,
        body: { error: 'TRADE_GUARD_WARN_CONFIRM_REQUIRED', message: 'Confirm swap' },
        call: (c) =>
          c.buildTradeSwap({
            userPublicKey: SAMPLE_MINTS.SOL,
            inputMint: SAMPLE_MINTS.SOL,
            outputMint: SAMPLE_MINTS.JUP,
            amountAtomic: '1000000',
          }),
        expectedKind: 'WARN_CONFIRM_REQUIRED',
      },
      {
        name: '404 TRAIN_SESSION_NOT_FOUND',
        status: 404,
        body: { error: 'TRAIN_SESSION_NOT_FOUND', message: 'Session not found' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'SESSION_EXPIRED',
      },
      {
        name: '410 TRAIN_SESSION_EXPIRED',
        status: 410,
        body: { error: 'TRAIN_SESSION_EXPIRED', message: 'Session expired' },
        call: (c) =>
          c.submitTrainPrediction({
            sessionId: 's1',
            stepToken: 't1',
            direction: 'UP',
          }),
        expectedKind: 'SESSION_EXPIRED',
      },
      {
        name: '503 RPC_UNAVAILABLE stays RPC_UNAVAILABLE',
        status: 503,
        body: { error: 'RPC_UNAVAILABLE', message: 'RPC down' },
        call: (c) =>
          c.verifySeekerWallet({
            address: SAMPLE_MINTS.SOL,
            nonce: '0123456789abcdef0123456789abcdef',
            signature: [1],
            signedMessage: [1],
          }),
        expectedKind: 'RPC_UNAVAILABLE',
      },
    ]

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      for (const c of cases) {
        const client = createApiClient({
          baseUrl: 'https://example.workers.dev',
          fetchFn: vi.fn(async () => {
            const payload = typeof c.body === 'string' ? c.body : JSON.stringify(c.body)
            const contentType = typeof c.body === 'string' ? 'text/plain' : 'application/json'
            return new Response(payload, {
              status: c.status,
              headers: { 'Content-Type': contentType, 'cf-ray': 'ray-test-123' },
            })
          }),
        })

        let caught: unknown
        try {
          await c.call(client)
        } catch (err) {
          caught = err
        }
        expect(caught, c.name).toBeInstanceOf(ApiError)
        expect((caught as ApiError).kind, c.name).toBe(c.expectedKind)
      }

      // Network throw -> OFFLINE
      const offlineClient = createApiClient({
        baseUrl: 'https://example.workers.dev',
        fetchFn: vi.fn(async () => {
          throw new TypeError('Network request failed')
        }),
      })
      await expect(offlineClient.startTrainSession({ timeframe: '1h' })).rejects.toMatchObject({
        kind: 'OFFLINE',
        code: 'NETWORK_OFFLINE',
      })

      // AbortError timeout -> OFFLINE with REQUEST_TIMEOUT
      const timeoutClient = createApiClient({
        baseUrl: 'https://example.workers.dev',
        fetchFn: vi.fn(async () => {
          const err = new Error('The operation was aborted.')
          err.name = 'AbortError'
          throw err
        }),
      })
      await expect(
        timeoutClient.submitTrainPrediction({
          sessionId: 's1',
          stepToken: 't1',
          direction: 'UP',
          predictionRequestId: 'pred-timeout-1',
        }),
      ).rejects.toMatchObject({
        kind: 'OFFLINE',
        code: 'REQUEST_TIMEOUT',
      })

      // Sanitized diagnostic logs exclude query params and secret auth tokens
      warnSpy.mockClear()
      const diagClient = createApiClient({
        baseUrl: 'https://example.workers.dev',
        fetchFn: vi.fn(async () =>
          new Response(JSON.stringify({ error: 'UNAUTHORIZED', message: 'Bad token' }), {
            status: 401,
            headers: {
              'Content-Type': 'application/json',
              'x-request-id': 'req-diag-456',
            },
          }),
        ),
      })
      await expect(
        diagClient.getTrainStats('owner-secret-query', { alertToken: 'super-secret-alert-token-value' }),
      ).rejects.toMatchObject({ kind: 'UNAUTHORIZED' })

      expect(warnSpy).toHaveBeenCalledWith('[apiClient] request failed', {
        method: 'GET',
        endpoint: 'https://example.workers.dev/api/train/stats',
        status: 401,
        code: 'UNAUTHORIZED',
        kind: 'UNAUTHORIZED',
        requestId: 'req-diag-456',
      })
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('super-secret-alert-token-value')
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('owner-secret-query')
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('forwards X-Alert-Token headers on Train endpoints and from guest TrainScreen sessions', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify(makeStartResponse()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const client = createApiClient({
      baseUrl: 'https://example.workers.dev',
      fetchFn: fetchSpy as never,
    })

    await client.startTrainSession({ ownerId: 'owner-1', timeframe: '1h' }, { alertToken: 'tok-abc' })
    await client.submitTrainPrediction(
      {
        sessionId: 's1',
        stepToken: 'st1',
        direction: 'UP',
        ownerId: 'owner-1',
        predictionRequestId: 'pred-hdr-1',
      },
      { alertToken: 'tok-abc' },
    )
    await client.getTrainSessionStatus(
      { sessionId: 's1', ownerId: 'owner-1', predictionRequestId: 'pred-hdr-1' },
      { alertToken: 'tok-abc' },
    )
    await client.endTrainSession({ sessionId: 's1', ownerId: 'owner-1' }, { alertToken: 'tok-abc' })
    await client.getTrainStats('owner-1', { alertToken: 'tok-abc' })

    expect(fetchSpy).toHaveBeenCalledTimes(5)
    for (const call of fetchSpy.mock.calls as unknown as [string, RequestInit][]) {
      const headers = new Headers(call[1]?.headers)
      expect(headers.get('X-Alert-Token')).toBe('tok-abc')
    }
    const predictHeaders = new Headers((fetchSpy.mock.calls[1] as unknown as [string, RequestInit])[1]?.headers)
    expect(predictHeaders.get('Idempotency-Key')).toBe('pred-hdr-1')

    // Also verify TrainScreen forwards guest alertToken on start, predict, and end
    mocks.submitTrainPrediction.mockResolvedValueOnce({
      sessionId: 'train-sess-1',
      nextStepToken: 'step-tok-2',
      prediction: 'UP',
      actualDirection: 'UP',
      correct: true,
      pointsAwarded: 100,
      revealedCandle: makeCandles(50)[49],
      movePct: 1.5,
      milestoneReached: null,
      segmentTransition: false,
      segmentId: 'seg-sol-1h-01',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: makeCandles(50),
      remainingInSegment: 29,
      stats: {
        score: 100,
        combo: 1,
        multiplier: 1,
        bestCombo: 1,
        totalPredictions: 1,
        correctPredictions: 1,
        incorrectPredictions: 0,
        accuracyPct: 100,
        personalBestScore: 450,
        personalBestCombo: 6,
      },
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:01:00.000Z',
    } satisfies TrainPredictResponse)
    mocks.endTrainSession.mockResolvedValueOnce({
      sessionId: 'train-sess-1',
      totalPredictions: 1,
      correctPredictions: 1,
      incorrectPredictions: 0,
      accuracyPct: 100,
      highestCombo: 1,
      totalScore: 100,
      personalBestScore: 450,
      personalBestCombo: 6,
      isNewPersonalBest: false,
      previousPersonalBestScore: 450,
      endedAt: '2026-12-13T05:02:00.000Z',
    })

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    await selectInputModeInSettings(screen, 'buttons')
    expect(mocks.startTrainSession).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: expect.any(String), timeframe: '5m' }),
      expect.objectContaining({ alertToken: expect.any(String) }),
    )

    await selectInputModeInSettings(screen, 'buttons')
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(mocks.submitTrainPrediction).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'train-sess-1',
          direction: 'UP',
          predictionRequestId: expect.stringMatching(/^pred_/),
        }),
        expect.objectContaining({ alertToken: expect.any(String) }),
      )
    })

    await fireEvent.press(screen.getByTestId('train-exit-btn'))
    await waitFor(() => {
      expect(mocks.endTrainSession).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'train-sess-1' }),
        expect.objectContaining({ alertToken: expect.any(String) }),
      )
    })
    await screen.unmount()
  })

  it('renders distinct honest error cards for backend failures and reserves Network temporarily unavailable strictly for offline failures', async () => {
    const errorCases: {
      apiError: ApiError
      expectedCardTestId: string
      expectedTitle: string
      expectNetworkUnavailable: boolean
      expectedRetryLabel?: string
    }[] = [
      {
        apiError: new ApiError({
          kind: 'ROUTE_NOT_FOUND',
          code: 'NOT_FOUND',
          status: 404,
          message: 'Route POST /api/train/session/start not found',
        }),
        expectedCardTestId: 'error-card-route_not_found',
        expectedTitle: 'Train service endpoint unavailable',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'UNAUTHORIZED',
          code: 'UNAUTHORIZED',
          status: 401,
          message: 'Missing or invalid token',
        }),
        expectedCardTestId: 'error-card-unauthorized',
        expectedTitle: 'Authentication required',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'FORBIDDEN',
          code: 'FORBIDDEN',
          status: 403,
          message: 'Access denied for Train owner bucket',
        }),
        expectedCardTestId: 'error-card-unauthorized',
        expectedTitle: 'Authorization failed',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'VALIDATION_ERROR',
          code: 'INVALID_TIMEFRAME',
          status: 400,
          message: 'Timeframe 5m is not supported',
        }),
        expectedCardTestId: 'error-card-validation_error',
        expectedTitle: 'Invalid request',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'VALIDATION_ERROR',
          code: 'HTTP_422',
          status: 422,
          message: 'Invalid Train request entity',
        }),
        expectedCardTestId: 'error-card-validation_error',
        expectedTitle: 'Invalid request',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'NO_ELIGIBLE_DATA',
          code: 'NO_ELIGIBLE_DATA',
          status: 503,
          message: 'No cached segments available',
        }),
        expectedCardTestId: 'error-card-no_data',
        expectedTitle: 'No historical candles available',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'UPSTREAM_API_ERROR',
          code: 'COINGECKO_UPSTREAM_ERROR',
          status: 502,
          message: 'CoinGecko request failed',
        }),
        expectedCardTestId: 'error-card-upstream_error',
        expectedTitle: 'Market data provider unavailable',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'UPSTREAM_API_ERROR',
          code: 'HTTP_503',
          status: 503,
          message: 'Gateway service temporarily unavailable',
        }),
        expectedCardTestId: 'error-card-upstream_error',
        expectedTitle: 'Service temporarily unavailable',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'SERVER_ERROR',
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Database error',
        }),
        expectedCardTestId: 'error-card-server_error',
        expectedTitle: 'Server error',
        expectNetworkUnavailable: false,
      },
      {
        apiError: new ApiError({
          kind: 'SESSION_EXPIRED',
          code: 'TRAIN_SESSION_EXPIRED',
          status: 410,
          message: 'Train session expired',
        }),
        expectedCardTestId: 'error-card-session_expired',
        expectedTitle: 'Session expired',
        expectNetworkUnavailable: false,
        expectedRetryLabel: 'Start Fresh Session',
      },
      {
        apiError: new ApiError({
          kind: 'OFFLINE',
          code: 'NETWORK_OFFLINE',
          message: 'Unable to reach Hindsight server. Check your internet connection.',
        }),
        expectedCardTestId: 'error-card-offline',
        expectedTitle: 'Network temporarily unavailable',
        expectNetworkUnavailable: true,
      },
      {
        apiError: new ApiError({
          kind: 'RATE_LIMITED',
          code: 'RATE_LIMITED',
          status: 429,
          retryAfterSeconds: 8,
          message: 'Too many requests',
        }),
        expectedCardTestId: 'error-card-rate_limited',
        expectedTitle: 'Rate limit exceeded',
        expectNetworkUnavailable: false,
      },
    ]

    for (const item of errorCases) {
      mocks.startTrainSession.mockRejectedValueOnce(item.apiError)
      if (item.apiError.kind !== 'RATE_LIMITED') {
        mocks.startTrainSession.mockResolvedValueOnce(makeStartResponse())
      }

      const screen = await wrapSafe(<TrainScreen isActive />)
      try {
        const card = await screen.findByTestId(item.expectedCardTestId)
        expect(card).toBeTruthy()
        expect(screen.getByText(item.expectedTitle)).toBeTruthy()
        if (!item.expectNetworkUnavailable) {
          expect(screen.queryByText('Network temporarily unavailable')).toBeNull()
        }

        if (item.apiError.kind === 'RATE_LIMITED') {
          expect(screen.getByTestId('rate-limit-countdown').props.children).toBe('Retry in 8s')
        } else {
          if (item.expectedRetryLabel) {
            expect(screen.getByText(item.expectedRetryLabel)).toBeTruthy()
          }
          await fireEvent.press(screen.getByTestId('error-retry-button'))
          expect(await screen.findByTestId('train-candlestick-chart')).toBeTruthy()
        }
      } finally {
        await screen.unmount()
      }
    }

    const genericCard = await wrapSafe(<ErrorStateCard kind="generic" />)
    expect(genericCard.getByText('Request failed')).toBeTruthy()
    expect(genericCard.queryByText('Network temporarily unavailable')).toBeNull()
    await genericCard.unmount()
  })

  it('shows HUD and candlestick skeleton immediately while loading, then renders chart', async () => {
    let resolveStart: ((val: TrainStartResponse) => void) | undefined
    mocks.startTrainSession.mockImplementationOnce(
      () =>
        new Promise<TrainStartResponse>((resolve) => {
          resolveStart = resolve
        }),
    )

    const screen = await wrapSafe(<TrainScreen isActive />)
    expect(screen.getByTestId('train-hud')).toBeTruthy()
    expect(await screen.findByTestId('train-loading-card')).toBeTruthy()
    expect(screen.getByTestId('train-loading-skeleton')).toBeTruthy()

    await act(async () => {
      resolveStart?.(makeStartResponse())
    })
    expect(await screen.findByTestId('train-candlestick-chart')).toBeTruthy()
  })

  it('recovers cleanly from mid-session expiration, duplicate step conflict, and transient offline drop', async () => {
    // 1. Mid-session expiration
    mocks.submitTrainPrediction.mockRejectedValueOnce(
      new ApiError({
        kind: 'SESSION_EXPIRED',
        code: 'TRAIN_SESSION_NOT_FOUND',
        status: 404,
        message: 'Session expired on server',
      }),
    )
    const freshSession = makeStartResponse({
      sessionId: 'train-sess-2',
      stepToken: 'step-tok-fresh',
      segmentId: 'seg-jup-1h-02',
      asset: JUP_ASSET,
    })
    mocks.startTrainSession.mockResolvedValueOnce(makeStartResponse()).mockResolvedValueOnce(freshSession)

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    await selectInputModeInSettings(screen, 'buttons')
    await selectInputModeInSettings(screen, 'buttons')

    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    expect(await screen.findByTestId('train-session-recovery-banner')).toBeTruthy()
    expect(screen.getByTestId('train-restart-session-btn')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('train-restart-session-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-chart-asset').props.children).toBe('$JUP · 1H')
    })

    // 2. Mid-session network drop preserves chart & HUD and retries cleanly with the SAME predictionRequestId
    let capturedOfflineReqId: string | undefined
    mocks.submitTrainPrediction
      .mockImplementationOnce(async (req) => {
        capturedOfflineReqId = req.predictionRequestId
        throw new ApiError({
          kind: 'OFFLINE',
          code: 'NETWORK_OFFLINE',
          message: 'Connection dropped',
        })
      })
      .mockResolvedValueOnce({
        sessionId: 'train-sess-2',
        nextStepToken: 'step-tok-3',
        prediction: 'DOWN',
        actualDirection: 'DOWN',
        correct: true,
        pointsAwarded: 120,
        revealedCandle: makeCandles(50)[49],
        movePct: -1.4,
        milestoneReached: null,
        segmentTransition: false,
        segmentId: 'seg-jup-1h-02',
        asset: JUP_ASSET,
        timeframe: '1h',
        visibleCandles: makeCandles(50),
        remainingInSegment: 28,
        stats: {
          score: 120,
          combo: 1,
          multiplier: 1,
          bestCombo: 1,
          totalPredictions: 1,
          correctPredictions: 1,
          incorrectPredictions: 0,
          accuracyPct: 100,
          personalBestScore: 450,
          personalBestCombo: 6,
        },
        dataStatus: 'ready',
        updatedAt: '2026-12-13T05:03:00.000Z',
      } satisfies TrainPredictResponse)

    mocks.getTrainSessionStatus.mockResolvedValueOnce({
      sessionId: 'train-sess-2',
      active: true,
      ended: false,
      stepToken: 'step-tok-fresh',
      stepId: 'step-0',
      stepSequence: 0,
      segmentId: 'seg-jup-1h-02',
      asset: JUP_ASSET,
      timeframe: '1h',
      visibleCandles: makeCandles(50),
      remainingInSegment: 29,
      roundNumber: 1,
      predictionsInRound: 0,
      maxPredictionsPerRound: 6,
      remainingInRound: 6,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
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
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:02:30.000Z',
      requestStatus: 'not_found',
    } satisfies TrainSessionStatusResponse)

    await fireEvent.press(screen.getByTestId('train-predict-down-btn'))
    const inlineErr = await screen.findByTestId('train-inline-error')
    expect(inlineErr.props.children).toBe('Connection lost — tap Retry')
    expect(screen.getByTestId('train-candlestick-chart')).toBeTruthy()
    expect(capturedOfflineReqId).toMatch(/^pred_/)

    await fireEvent.press(screen.getByTestId('train-inline-retry-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('120')
    })
    expect(mocks.getTrainSessionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'train-sess-2',
        predictionRequestId: capturedOfflineReqId,
      }),
      expect.any(Object),
    )
    expect(mocks.submitTrainPrediction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionId: 'train-sess-2',
        stepToken: 'step-tok-fresh',
        direction: 'DOWN',
        predictionRequestId: capturedOfflineReqId,
      }),
      expect.any(Object),
    )

    // 3. Mid-session 409 DUPLICATE_PREDICTION when unrecoverable shows inline notice + restart option without crashing
    mocks.submitTrainPrediction.mockRejectedValueOnce(
      new ApiError({
        kind: 'DUPLICATE_PREDICTION',
        code: 'DUPLICATE_PREDICTION',
        status: 409,
        message: 'Step token already used',
      }),
    )
    mocks.getTrainSessionStatus.mockResolvedValueOnce({
      sessionId: 'train-sess-2',
      active: true,
      ended: false,
      stepToken: 'step-tok-3',
      stepId: 'step-1',
      stepSequence: 1,
      segmentId: 'seg-jup-1h-02',
      asset: JUP_ASSET,
      timeframe: '1h',
      visibleCandles: makeCandles(50),
      remainingInSegment: 28,
      roundNumber: 1,
      predictionsInRound: 1,
      maxPredictionsPerRound: 6,
      remainingInRound: 5,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      stats: {
        score: 120,
        combo: 1,
        multiplier: 1,
        bestCombo: 1,
        totalPredictions: 1,
        correctPredictions: 1,
        incorrectPredictions: 0,
        accuracyPct: 100,
        personalBestScore: 450,
        personalBestCombo: 6,
      },
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:03:00.000Z',
      requestStatus: 'not_found',
    } satisfies TrainSessionStatusResponse)
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    const dupErr = await screen.findByTestId('train-inline-error')
    expect(dupErr.props.children).toBe('Step token already used')
    expect(screen.getByTestId('train-restart-session-btn')).toBeTruthy()
  })

  it('persists recent segment IDs per owner bounded to 48 entries across restarts', async () => {
    const ids = Array.from({ length: 60 }, (_, idx) => `seg-${idx + 1}`)
    await saveRecentTrainSegments('owner-persist', [...ids, 'seg-60'])
    const loaded = await loadRecentTrainSegments('owner-persist')
    expect(loaded).toHaveLength(48)
    expect(loaded[0]).toBe('seg-13')
    expect(loaded[47]).toBe('seg-60')
  })

  it('plays a complete consecutive UP/DOWN gameplay lifecycle with hidden next candle, chart advancement, combo scaling, and exit summary', async () => {
    const allCandles = makeCandles(56)
    const initial50 = allCandles.slice(0, 50)
    const stepCandles = allCandles.slice(50, 55)

    mocks.startTrainSession.mockResolvedValueOnce(
      makeStartResponse({
        sessionId: 'train-lifecycle-1',
        stepToken: 'step-0',
        visibleCandles: initial50,
        remainingInSegment: 25,
      }),
    )

    const steps: {
      dir: 'UP' | 'DOWN'
      actual: 'UP' | 'DOWN'
      correct: boolean
      points: number
      score: number
      combo: number
      mult: 1 | 2 | 3 | 4 | 5
      bestCombo: number
      total: number
      correctCount: number
      wrongCount: number
      accuracy: number
    }[] = [
      {
        dir: 'UP',
        actual: 'UP',
        correct: true,
        points: 100,
        score: 100,
        combo: 1,
        mult: 1,
        bestCombo: 1,
        total: 1,
        correctCount: 1,
        wrongCount: 0,
        accuracy: 100,
      },
      {
        dir: 'DOWN',
        actual: 'DOWN',
        correct: true,
        points: 100,
        score: 200,
        combo: 2,
        mult: 1,
        bestCombo: 2,
        total: 2,
        correctCount: 2,
        wrongCount: 0,
        accuracy: 100,
      },
      {
        dir: 'UP',
        actual: 'UP',
        correct: true,
        points: 200,
        score: 400,
        combo: 3,
        mult: 2,
        bestCombo: 3,
        total: 3,
        correctCount: 3,
        wrongCount: 0,
        accuracy: 100,
      },
      {
        dir: 'DOWN',
        actual: 'UP',
        correct: false,
        points: 0,
        score: 400,
        combo: 0,
        mult: 1,
        bestCombo: 3,
        total: 4,
        correctCount: 3,
        wrongCount: 1,
        accuracy: 75,
      },
    ]

    steps.forEach((step, idx) => {
      const visibleWindow = allCandles.slice(idx + 1, idx + 51)
      mocks.submitTrainPrediction.mockResolvedValueOnce({
        sessionId: 'train-lifecycle-1',
        nextStepToken: `step-${idx + 1}`,
        prediction: step.dir,
        actualDirection: step.actual,
        correct: step.correct,
        pointsAwarded: step.points,
        revealedCandle: stepCandles[idx],
        movePct: step.actual === 'UP' ? 1.8 : -1.4,
        milestoneReached: null,
        segmentTransition: false,
        segmentId: 'seg-sol-1h-01',
        asset: SOL_ASSET,
        timeframe: '1h',
        visibleCandles: visibleWindow,
        remainingInSegment: 24 - idx,
        stats: {
          score: step.score,
          combo: step.combo,
          multiplier: step.mult,
          bestCombo: step.bestCombo,
          totalPredictions: step.total,
          correctPredictions: step.correctCount,
          incorrectPredictions: step.wrongCount,
          accuracyPct: step.accuracy,
          personalBestScore: Math.max(450, step.score),
          personalBestCombo: 6,
        },
        dataStatus: 'ready',
        updatedAt: `2026-12-13T05:0${idx + 1}:00.000Z`,
      } satisfies TrainPredictResponse)
    })

    mocks.endTrainSession.mockResolvedValueOnce({
      sessionId: 'train-lifecycle-1',
      totalPredictions: 4,
      correctPredictions: 3,
      incorrectPredictions: 1,
      accuracyPct: 75,
      highestCombo: 3,
      totalScore: 400,
      personalBestScore: 450,
      personalBestCombo: 6,
      isNewPersonalBest: false,
      previousPersonalBestScore: 450,
      endedAt: '2026-12-13T05:06:00.000Z',
    })

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    await selectInputModeInSettings(screen, 'buttons')

    // Initial 50 candles shown; future candle #51 remains hidden until predicted
    const initialRendered = screen.getByTestId('train-chart-candlesticks').props.children as {
      key?: string
    }[]
    expect(initialRendered).toHaveLength(50)
    expect(initialRendered.some((node) => String(node?.key).includes(String(stepCandles[0].timestamp)))).toBe(false)

    // Step 1: UP (correct) -> score 100, combo 1, chart advances to reveal stepCandles[0]
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('100')
    })
    expect(screen.getByTestId('train-hud-combo').props.children).toBe('1')
    expect(mocks.submitTrainPrediction).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sessionId: 'train-lifecycle-1', stepToken: 'step-0', direction: 'UP' }),
      expect.objectContaining({ alertToken: expect.any(String) }),
    )
    const afterStep1 = screen.getByTestId('train-chart-candlesticks').props.children as { key?: string }[]
    expect(afterStep1.some((node) => String(node?.key).includes(String(stepCandles[0].timestamp)))).toBe(true)
    expect(afterStep1.some((node) => String(node?.key).includes(String(stepCandles[1].timestamp)))).toBe(false)

    // Step 2: DOWN (correct) -> score 200, combo 2
    await fireEvent.press(screen.getByTestId('train-predict-down-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('200')
    })
    expect(screen.getByTestId('train-hud-combo').props.children).toBe('2')

    // Step 3: UP (correct) -> score 400, combo 3, 2x multiplier
    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('400')
    })
    expect(screen.getByTestId('train-hud-combo').props.children).toBe('3')
    expect(screen.getByTestId('train-hud-multiplier')).toBeTruthy()

    // Step 4: DOWN (wrong) -> combo resets to 0, best remains 3, accuracy 75%, controls stay playable
    await fireEvent.press(screen.getByTestId('train-predict-down-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-accuracy').props.children).toBe('75%')
    })
    expect(screen.getByTestId('train-hud-combo').props.children).toBe('0')
    expect(screen.getByTestId('train-hud-best-combo').props.children).toBe('3')
    expect(screen.getByTestId('train-predict-up-btn').props.accessibilityState?.disabled).not.toBe(true)

    // Exit session -> summary matches final stats
    await fireEvent.press(screen.getByTestId('train-exit-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-summary-sheet')).toBeTruthy()
    })
    expect(screen.getByTestId('train-summary-score').props.children).toBe('400')
    expect(screen.getByTestId('train-summary-split').props.children).toBe('3 / 1')
  })

  it('configures Android and EAS profiles with the HTTPS Workers proxy URL and no localhost or cleartext release traffic', () => {
    const prev = process.env.EXPO_PUBLIC_PROXY_URL
    delete process.env.EXPO_PUBLIC_PROXY_URL
    try {
      expect(getDefaultProxyUrl()).toBe('https://tapcheck-proxy.tapcheck-proxy.workers.dev')
    } finally {
      if (prev !== undefined) {
        process.env.EXPO_PUBLIC_PROXY_URL = prev
      }
    }

    expect(AppConfig.proxyUrl).toBe('https://tapcheck-proxy.tapcheck-proxy.workers.dev')
    expect(AppConfig.proxyUrl.startsWith('https://')).toBe(true)
    expect(AppConfig.proxyUrl).not.toContain('localhost')
    expect(AppConfig.proxyUrl).not.toContain('10.0.2.2')

    const mobileRoot = path.resolve(__dirname, '..')
    const easRaw = fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8')
    const easJson = JSON.parse(easRaw) as {
      build: Record<string, { env?: Record<string, string> }>
    }
    for (const profile of ['development', 'preview', 'dapp-store', 'production']) {
      expect(easJson.build[profile]?.env?.EXPO_PUBLIC_PROXY_URL).toBe(
        'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      )
    }

    const envExample = fs.readFileSync(path.join(mobileRoot, '.env.example'), 'utf8')
    expect(envExample).toContain('EXPO_PUBLIC_PROXY_URL=https://tapcheck-proxy.tapcheck-proxy.workers.dev')

    const mainManifest = fs.readFileSync(
      path.join(mobileRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    )
    expect(mainManifest).toContain('android.permission.INTERNET')
    expect(mainManifest).not.toContain('usesCleartextTraffic="true"')
  })

  it('enforces TrainPredictionLifecycleMachine transitions, single-flight locking, consumed-token guards, and redacted structured logs', () => {
    const logs: TrainLifecycleLogEvent[] = []
    const machine = new TrainPredictionLifecycleMachine({ onLog: (evt) => logs.push(evt) })

    expect(machine.getSnapshot().phase).toBe('IDLE')
    expect(
      machine.beginSubmission({
        sessionId: 'sess-sm-1',
        direction: 'UP',
        source: 'buttons',
        activeInputMethod: 'buttons',
      }),
    ).toEqual({ ok: false, reason: 'NOT_READY' })

    machine.bindSession({
      sessionId: 'sess-sm-1',
      stepToken: 'tok-0',
      stepId: 'step-0',
      stepSequence: 0,
      dataStatus: 'ready',
    })
    expect(machine.getSnapshot().phase).toBe('READY')

    // Wrong input mode rejected synchronously
    expect(
      machine.beginSubmission({
        sessionId: 'sess-sm-1',
        direction: 'UP',
        source: 'tilt',
        activeInputMethod: 'buttons',
      }),
    ).toEqual({ ok: false, reason: 'INPUT_MODE_MISMATCH' })

    // Accepted input moves immediately to SUBMITTING and rejects concurrent submissions
    const started = machine.beginSubmission({
      sessionId: 'sess-sm-1',
      direction: 'UP',
      source: 'buttons',
      activeInputMethod: 'buttons',
    })
    expect(started.ok).toBe(true)
    expect(machine.getSnapshot().phase).toBe('SUBMITTING')
    expect(
      machine.beginSubmission({
        sessionId: 'sess-sm-1',
        direction: 'DOWN',
        source: 'buttons',
        activeInputMethod: 'buttons',
      }),
    ).toEqual({ ok: false, reason: 'NOT_READY' })

    // Result received with nextStepToken unlocks READY with rotated token
    const candle = makeCandles(1)[0]
    const completed = machine.completeWithResult({
      sessionId: 'sess-sm-1',
      nextStepToken: 'tok-1',
      stepId: 'step-1',
      stepSequence: 1,
      prediction: 'UP',
      actualDirection: 'UP',
      correct: true,
      pointsAwarded: 100,
      revealedCandle: candle,
      movePct: 1.5,
      milestoneReached: null,
      segmentTransition: false,
      segmentId: 'seg-1',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: makeCandles(50),
      remainingInSegment: 5,
      stats: makeStartResponse().stats,
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:01:00.000Z',
    })
    expect(completed).toEqual({ applied: true, unlocked: true, nextStepToken: 'tok-1' })
    expect(machine.getSnapshot().phase).toBe('READY')
    expect(logs.map((l) => l.phase)).toContain('SUBMITTING')
    expect(logs.map((l) => l.phase)).toContain('RESULT_RECEIVED')
    expect(logs.map((l) => l.phase)).toContain('NEXT_STEP_READY')
    expect(logs.map((l) => l.phase)).toContain('READY')

    // Rebinding consumed token tok-0 is rejected; null nextStepToken keeps machine IDLE (locked)
    machine.bindSession({
      sessionId: 'sess-sm-1',
      stepToken: 'tok-0',
      stepId: 'step-0',
      stepSequence: 0,
      dataStatus: 'ready',
    })
    expect(machine.getSnapshot().phase).toBe('IDLE')

    machine.bindSession({
      sessionId: 'sess-sm-1',
      stepToken: 'tok-1',
      stepId: 'step-1',
      stepSequence: 1,
      dataStatus: 'ready',
    })
    expect(machine.beginSubmission({
      sessionId: 'sess-sm-1',
      direction: 'DOWN',
      source: 'buttons',
      activeInputMethod: 'buttons',
    }).ok).toBe(true)
    const lockedCompletion = machine.completeWithResult({
      sessionId: 'sess-sm-1',
      nextStepToken: null,
      stepId: 'step-2',
      stepSequence: 2,
      prediction: 'DOWN',
      actualDirection: 'DOWN',
      correct: true,
      pointsAwarded: 100,
      revealedCandle: candle,
      movePct: -1.2,
      milestoneReached: null,
      segmentTransition: false,
      segmentId: 'seg-1',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: makeCandles(50),
      remainingInSegment: 4,
      stats: makeStartResponse().stats,
      dataStatus: 'preparing',
      updatedAt: '2026-12-13T05:02:00.000Z',
    })
    expect(lockedCompletion).toEqual({ applied: true, unlocked: false, nextStepToken: null })
    expect(machine.getSnapshot().phase).toBe('IDLE')
    expect(logs.every((l) => !JSON.stringify(l).includes('tok-0'))).toBe(true)
  })

  it('recovers idempotently from REQUEST_TIMEOUT across completed, not_found+same-token retry, and not_found+rotated-token sync', async () => {
    await saveTrainSettings('owner-timeout', {
      inputMethod: 'buttons',
      tiltSensitivity: 0.48,
      tiltDeadzone: 0.14,
      hapticsEnabled: true,
      timeframe: '1h',
    })

    const candles = makeCandles(50)
    mocks.startTrainSession.mockResolvedValueOnce(
      makeStartResponse({
        sessionId: 'sess-timeout-1',
        stepToken: 'tok-t0',
        stepId: 'step-0',
        stepSequence: 0,
      }),
    )

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    await selectInputModeInSettings(screen, 'buttons')

    // Case A: REQUEST_TIMEOUT after backend already processed prediction -> status returns 'completed'
    let reqIdA: string | undefined
    mocks.submitTrainPrediction.mockImplementationOnce(async (req) => {
      reqIdA = req.predictionRequestId
      throw new ApiError({
        kind: 'OFFLINE',
        code: 'REQUEST_TIMEOUT',
        message: 'Request timed out',
      })
    })
    mocks.getTrainSessionStatus.mockImplementationOnce(async (statusReq) => {
      expect(statusReq.predictionRequestId).toBe(reqIdA)
      return {
        sessionId: 'sess-timeout-1',
        active: true,
        ended: false,
        stepToken: 'tok-t1',
        stepId: 'step-1',
        stepSequence: 1,
        segmentId: 'seg-sol-1h-01',
        asset: SOL_ASSET,
        timeframe: '1h',
        visibleCandles: candles,
        remainingInSegment: 29,
        roundNumber: 1,
        predictionsInRound: 1,
        maxPredictionsPerRound: 6,
        remainingInRound: 5,
        roundsCompleted: 0,
        nextRoundPreloaded: true,
        stats: {
          score: 100,
          combo: 1,
          multiplier: 1,
          bestCombo: 1,
          totalPredictions: 1,
          correctPredictions: 1,
          incorrectPredictions: 0,
          accuracyPct: 100,
          personalBestScore: 450,
          personalBestCombo: 6,
        },
        dataStatus: 'ready',
        updatedAt: '2026-12-13T05:01:00.000Z',
        requestStatus: 'completed',
        predictionResult: {
          sessionId: 'sess-timeout-1',
          nextStepToken: 'tok-t1',
          predictionRequestId: reqIdA,
          idempotentReplay: true,
          stepId: 'step-1',
          stepSequence: 1,
          prediction: 'UP',
          actualDirection: 'UP',
          correct: true,
          pointsAwarded: 100,
          revealedCandle: candles[49],
          movePct: 1.3,
          milestoneReached: null,
          segmentTransition: false,
          segmentId: 'seg-sol-1h-01',
          asset: SOL_ASSET,
          timeframe: '1h',
          visibleCandles: candles,
          remainingInSegment: 29,
          stats: {
            score: 100,
            combo: 1,
            multiplier: 1,
            bestCombo: 1,
            totalPredictions: 1,
            correctPredictions: 1,
            incorrectPredictions: 0,
            accuracyPct: 100,
            personalBestScore: 450,
            personalBestCombo: 6,
          },
          dataStatus: 'ready',
          updatedAt: '2026-12-13T05:01:00.000Z',
        },
      } satisfies TrainSessionStatusResponse
    })

    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('100')
    })
    expect(screen.queryByTestId('train-inline-error')).toBeNull()

    // Case B: REQUEST_TIMEOUT when backend returns not_found + same stepToken -> retries with EXACT SAME predictionRequestId
    let reqIdB1: string | undefined
    let reqIdB2: string | undefined
    mocks.submitTrainPrediction
      .mockImplementationOnce(async (req) => {
        reqIdB1 = req.predictionRequestId
        throw new ApiError({
          kind: 'OFFLINE',
          code: 'REQUEST_TIMEOUT',
          message: 'Request timed out',
        })
      })
      .mockImplementationOnce(async (req) => {
        reqIdB2 = req.predictionRequestId
        return {
          sessionId: 'sess-timeout-1',
          nextStepToken: 'tok-t2',
          predictionRequestId: req.predictionRequestId,
          prediction: 'DOWN',
          actualDirection: 'DOWN',
          correct: true,
          pointsAwarded: 100,
          revealedCandle: candles[49],
          movePct: -1.1,
          milestoneReached: null,
          segmentTransition: false,
          segmentId: 'seg-sol-1h-01',
          asset: SOL_ASSET,
          timeframe: '1h',
          visibleCandles: candles,
          remainingInSegment: 28,
          stats: {
            score: 200,
            combo: 2,
            multiplier: 1,
            bestCombo: 2,
            totalPredictions: 2,
            correctPredictions: 2,
            incorrectPredictions: 0,
            accuracyPct: 100,
            personalBestScore: 450,
            personalBestCombo: 6,
          },
          dataStatus: 'ready',
          updatedAt: '2026-12-13T05:02:00.000Z',
        } satisfies TrainPredictResponse
      })
    mocks.getTrainSessionStatus.mockResolvedValueOnce({
      sessionId: 'sess-timeout-1',
      active: true,
      ended: false,
      stepToken: 'tok-t1',
      stepId: 'step-1',
      stepSequence: 1,
      segmentId: 'seg-sol-1h-01',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: candles,
      remainingInSegment: 29,
      roundNumber: 1,
      predictionsInRound: 1,
      maxPredictionsPerRound: 6,
      remainingInRound: 5,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      stats: {
        score: 100,
        combo: 1,
        multiplier: 1,
        bestCombo: 1,
        totalPredictions: 1,
        correctPredictions: 1,
        incorrectPredictions: 0,
        accuracyPct: 100,
        personalBestScore: 450,
        personalBestCombo: 6,
      },
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:01:30.000Z',
      requestStatus: 'not_found',
    } satisfies TrainSessionStatusResponse)

    await fireEvent.press(screen.getByTestId('train-predict-down-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('200')
    })
    expect(reqIdB1).toBeTruthy()
    expect(reqIdB2).toBe(reqIdB1)

    // Case C: REQUEST_TIMEOUT when backend already moved to tok-t3 (not_found + different stepToken) -> syncs without re-submitting stale tok-t2
    const callsBeforeC = mocks.submitTrainPrediction.mock.calls.length
    mocks.submitTrainPrediction.mockRejectedValueOnce(
      new ApiError({
        kind: 'OFFLINE',
        code: 'REQUEST_TIMEOUT',
        message: 'Request timed out',
      }),
    )
    mocks.getTrainSessionStatus.mockResolvedValueOnce({
      sessionId: 'sess-timeout-1',
      active: true,
      ended: false,
      stepToken: 'tok-t3',
      stepId: 'step-3',
      stepSequence: 3,
      segmentId: 'seg-sol-1h-01',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: candles,
      remainingInSegment: 27,
      roundNumber: 1,
      predictionsInRound: 3,
      maxPredictionsPerRound: 6,
      remainingInRound: 3,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      stats: {
        score: 300,
        combo: 3,
        multiplier: 2,
        bestCombo: 3,
        totalPredictions: 3,
        correctPredictions: 3,
        incorrectPredictions: 0,
        accuracyPct: 100,
        personalBestScore: 450,
        personalBestCombo: 6,
      },
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:03:00.000Z',
      requestStatus: 'not_found',
    } satisfies TrainSessionStatusResponse)

    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('300')
    })
    expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(callsBeforeC + 1)

    // Next prediction uses the synchronized stepToken tok-t3
    mocks.submitTrainPrediction.mockResolvedValueOnce({
      sessionId: 'sess-timeout-1',
      nextStepToken: 'tok-t4',
      prediction: 'UP',
      actualDirection: 'UP',
      correct: true,
      pointsAwarded: 200,
      revealedCandle: candles[49],
      movePct: 1.9,
      milestoneReached: null,
      segmentTransition: false,
      segmentId: 'seg-sol-1h-01',
      asset: SOL_ASSET,
      timeframe: '1h',
      visibleCandles: candles,
      remainingInSegment: 26,
      stats: {
        score: 500,
        combo: 4,
        multiplier: 2,
        bestCombo: 4,
        totalPredictions: 4,
        correctPredictions: 4,
        incorrectPredictions: 0,
        accuracyPct: 100,
        personalBestScore: 500,
        personalBestCombo: 6,
      },
      dataStatus: 'ready',
      updatedAt: '2026-12-13T05:04:00.000Z',
    } satisfies TrainPredictResponse)

    await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('train-hud-score').props.children).toBe('500')
    })
    expect(mocks.submitTrainPrediction).toHaveBeenLastCalledWith(
      expect.objectContaining({ stepToken: 'tok-t3' }),
      expect.any(Object),
    )
    await screen.unmount()
  })

  it('cleans up and re-attaches Tilt listeners cleanly across navigation away/return and AppState background/resume without resetting session', async () => {
    const { AppState } = await import('react-native')
    const appStateListeners: ((state: string) => void)[] = []
    const appStateRemove = vi.fn()
    const appStateSpy = vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
      appStateListeners.push(cb as (state: string) => void)
      return { remove: appStateRemove } as never
    })
    const removeMock = vi.fn()
    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation(() => ({ remove: removeMock }) as never)
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = vi.fn(async () => ({
      status: 'granted',
      granted: true,
    }))

    try {
      const screen = await wrapSafe(<TrainScreen isActive />)
      await screen.findByTestId('train-candlestick-chart')
      expect(Accelerometer.addListener).not.toHaveBeenCalled()

      await selectInputModeInSettings(screen, 'tilt')
      await waitFor(() => {
        expect(Accelerometer.addListener).toHaveBeenCalledTimes(1)
      })

      // Navigate away (isActive = false) -> removes sensor listener, keeps session intact
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <TrainScreen isActive={false} />
        </SafeAreaProvider>,
      )
      await waitFor(() => {
        expect(removeMock).toHaveBeenCalledTimes(1)
      })
      expect(mocks.startTrainSession).toHaveBeenCalledTimes(1)

      // Navigate back (isActive = true) -> attaches cleanly (total 2 calls, 1 active)
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <TrainScreen isActive />
        </SafeAreaProvider>,
      )
      await waitFor(() => {
        expect(Accelerometer.addListener).toHaveBeenCalledTimes(2)
      })

      // AppState background -> removes sensor listener; active -> re-attaches without resetting session
      await act(async () => {
        appStateListeners.forEach((cb) => cb('background'))
      })
      await waitFor(() => {
        expect(removeMock).toHaveBeenCalledTimes(2)
      })
      await act(async () => {
        appStateListeners.forEach((cb) => cb('active'))
      })
      await waitFor(() => {
        expect(Accelerometer.addListener).toHaveBeenCalledTimes(3)
      })
      expect(mocks.startTrainSession).toHaveBeenCalledTimes(1)

      await screen.unmount()
      expect(removeMock).toHaveBeenCalledTimes(3)
      expect(appStateRemove).toHaveBeenCalled()
    } finally {
      appStateSpy.mockRestore()
      vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(false)
      delete (Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync
    }
  })
})
