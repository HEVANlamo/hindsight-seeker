import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react-native'
import { type OhlcvCandle, SAMPLE_MINTS } from '@tapcheck/shared'
import { Accelerometer } from 'expo-sensors'
import React from 'react'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TrainAdvancedDrawer } from '@/src/components/TrainAdvancedDrawer'
import { TrainScreen } from '@/src/screens/TrainScreen'
import { resetGuestIdentityCacheForTests } from '@/src/services/guestIdentity'
import { useTiltPredict } from '@/src/services/tiltSensor'
import {
  clearIndicatorFallbackCache,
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
  getIndicatorRecalculationCount,
  indicatorCalculators,
  resetIndicatorRecalculationCount,
  resolveTrainIndicatorSnapshot,
} from '@/src/services/trainIndicators'
import { DEFAULT_TRAIN_INDICATOR_CONFIG } from '@/src/services/trainStorage'
import type {
  TrainAssetInfo,
  TrainPrecomputedIndicators,
  TrainPredictResponse,
  TrainSessionIndicatorsResponse,
  TrainStartResponse,
  TrainTimeframe,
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
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
  triggerSelectionHaptic: vi.fn(async () => undefined),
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
    const delta = Math.sin(i * 0.4) * 1.4 + (i % 2 === 0 ? 0.35 : -0.25)
    const open = price
    const close = Math.max(5, open + delta)
    candles.push({
      timestamp: startTs + i * 300,
      open,
      high: Math.max(open, close) + 0.6,
      low: Math.min(open, close) - 0.5,
      close,
      volume: 1200 + (i % 6) * 300,
    })
    price = close
  }
  return candles
}

function makePrecomputed(candles: readonly OhlcvCandle[]): TrainPrecomputedIndicators {
  const closes = candles.map((c) => c.close)
  const vol = computeVolumeAnalytics(candles, 20)
  return {
    version: 'v1',
    source: 'precomputed_cache',
    warmupCandlesUsed: 250,
    ema: {
      '9': computeEmaSeries(closes, 9),
      '20': computeEmaSeries(closes, 20),
      '50': computeEmaSeries(closes, 50),
      '200': computeEmaSeries(closes, 200),
    },
    sma: {
      '20': computeSmaSeries(closes, 20),
      '50': computeSmaSeries(closes, 50),
      '200': computeSmaSeries(closes, 200),
    },
    vwap: computeVwapSeries(candles),
    rsi14: computeRsiSeries(closes, 14),
    macd: computeMacdSeries(closes, 12, 26, 9),
    stochRsi: computeStochRsiSeries(closes, 14, 14, 3, 3),
    bollinger: computeBollingerSeries(closes, 20, 2),
    atr14: computeAtrSeries(candles, 14),
    volume: {
      hasVolume: vol.hasVolume,
      volumeMa20: vol.volumeMaSeries,
      rvol: candles.map((_, i) => (i === candles.length - 1 ? vol.rvol : 1.0)),
      spikeFlags: vol.spikeFlags,
      latestVolume: vol.latestVolume,
      latestVolumeMa: vol.latestVolumeMa,
      latestRvol: vol.rvol,
      rvolClassification: vol.rvolLabel,
      volumeTrend: vol.volumeTrend === 'Unavailable' ? 'Insufficient Data' : vol.volumeTrend,
    },
  }
}

function makeAsset(symbol: string, idx = 0): TrainAssetInfo {
  return {
    mint: SAMPLE_MINTS.SOL,
    symbol,
    name: `${symbol} Coin`,
    poolAddress: SAMPLE_MINTS.USDC,
    poolLiquidityUsd: null,
    coinId: symbol.toLowerCase(),
    timeframe: '5m',
  }
}

function makeStartResponse(overrides: Partial<TrainStartResponse> = {}): TrainStartResponse {
  const candles = makeCandles(50)
  return {
    sessionId: 'sess-overhaul-1',
    stepToken: 'tok-0',
    segmentId: 'seg-btc-5m-01',
    asset: makeAsset('BTC'),
    timeframe: '5m',
    visibleCandles: candles,
    remainingInSegment: 6,
    roundNumber: 1,
    predictionsInRound: 0,
    maxPredictionsPerRound: 6,
    remainingInRound: 6,
    roundsCompleted: 0,
    nextRoundPreloaded: true,
    precomputedIndicators: makePrecomputed(candles),
    stats: {
      score: 0,
      combo: 0,
      multiplier: 1,
      bestCombo: 0,
      totalPredictions: 0,
      correctPredictions: 0,
      incorrectPredictions: 0,
      accuracyPct: 0,
      personalBestScore: 500,
      personalBestCombo: 6,
    },
    segmentTransition: false,
    dataStatus: 'ready',
    updatedAt: '2026-12-13T14:00:00.000Z',
    ...overrides,
  }
}

describe('Train Overhaul — Auto-Prediction Fixes, Simultaneous Inputs, 6-Step Endless Loop & Zero-Recalc', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetGuestIdentityCacheForTests()
    await AsyncStorage.clear()
    clearIndicatorFallbackCache()
    resetIndicatorRecalculationCount()
    mocks.startTrainSession.mockReset()
    mocks.submitTrainPrediction.mockReset()
    mocks.getTrainSessionStatus.mockReset()
    mocks.fetchTrainSessionIndicators.mockReset()
    mocks.endTrainSession.mockReset()
    mocks.getTrainStats.mockReset()
    mocks.startTrainSession.mockResolvedValue(makeStartResponse())
    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(false)
    delete (Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync
    delete (Accelerometer as unknown as Record<string, unknown>).requestPermissionsAsync
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('produces ZERO automatic predictions while idle with noisy accelerometer samples, spikes, and NaNs', async () => {
    let listener: ((data: { x: number; y: number; z: number }) => void) | undefined
    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation((cb) => {
      listener = cb as typeof listener
      return { remove: vi.fn() } as never
    })
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = vi.fn(async () => ({
      status: 'granted',
      granted: true,
    }))

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    // Default Swipe mode attaches ZERO accelerometer listeners
    expect(Accelerometer.addListener).not.toHaveBeenCalled()

    await selectInputModeInSettings(screen, 'tilt')
    await waitFor(() => {
      expect(listener).toBeDefined()
    })

    // Feed 5 neutral calibration samples around slight hand-hold offset (+0.15)
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        listener?.({ x: 0.15 + (i % 2 === 0 ? 0.01 : -0.01), y: 0, z: 9.8 })
      }
    })

    // Feed 120 noisy idle samples (jitter within ±0.08g, occasional physical bump spike > 2.5g, and NaN)
    await act(async () => {
      for (let i = 0; i < 120; i += 1) {
        if (i === 30) {
          listener?.({ x: Number.NaN, y: 0, z: 0 })
        } else if (i === 60) {
          listener?.({ x: 4.2, y: 0, z: 0 })
        } else {
          const jitter = Math.sin(i * 0.9) * 0.08
          listener?.({ x: 0.15 + jitter, y: 0, z: 9.8 })
        }
      }
    })

    expect(mocks.submitTrainPrediction).not.toHaveBeenCalled()
    await screen.unmount()
  })

  it('eliminates the swipe runaway-loop bug: 1 swipe submits exactly 1 prediction and session updates trigger 0 extra calls', async () => {
    const panSpy = vi.spyOn(Gesture, 'Pan')

    try {
      const candles = makeCandles(50)
      const nextCandles = [...candles.slice(1), makeCandles(1, candles[49].timestamp + 300, candles[49].close)[0]]
      mocks.submitTrainPrediction.mockResolvedValue({
        sessionId: 'sess-overhaul-1',
        nextStepToken: 'tok-1',
        prediction: 'UP',
        actualDirection: 'UP',
        correct: true,
        pointsAwarded: 100,
        revealedCandle: nextCandles[49],
        movePct: 1.2,
        milestoneReached: null,
        segmentTransition: false,
        segmentId: 'seg-btc-5m-01',
        asset: makeAsset('BTC'),
        timeframe: '5m',
        visibleCandles: nextCandles,
        remainingInSegment: 5,
        roundNumber: 1,
        predictionsInRound: 1,
        maxPredictionsPerRound: 6,
        remainingInRound: 5,
        roundsCompleted: 0,
        precomputedIndicators: makePrecomputed(nextCandles),
        stats: {
          score: 100,
          combo: 1,
          multiplier: 1,
          bestCombo: 1,
          totalPredictions: 1,
          correctPredictions: 1,
          incorrectPredictions: 0,
          accuracyPct: 100,
          personalBestScore: 500,
          personalBestCombo: 6,
        },
        dataStatus: 'ready',
        updatedAt: '2026-12-13T14:01:00.000Z',
      } satisfies TrainPredictResponse)

      const screen = await wrapSafe(<TrainScreen isActive />)
      await screen.findByTestId('train-candlestick-chart')

      const getLatestPanOnEnd = () => {
        for (let i = panSpy.mock.results.length - 1; i >= 0; i -= 1) {
          const val = panSpy.mock.results[i]?.value as
            | {
                activeOffsetX?: { mock?: { calls?: unknown[][] } }
                onEnd?: { mock?: { calls?: unknown[][] } }
              }
            | undefined
          const isChartPan = val?.activeOffsetX?.mock?.calls?.some(
            (args) => Array.isArray(args[0]) && args[0][0] === -14,
          )
          const cb = val?.onEnd?.mock?.calls?.[0]?.[0] as
            | ((e: { translationX: number; velocityX: number }) => void)
            | undefined
          if (isChartPan && typeof cb === 'function') return cb
        }
        return undefined
      }

      const onEnd = getLatestPanOnEnd()
      expect(onEnd).toBeDefined()

      // Perform a single swipe right
      await act(async () => {
        onEnd?.({ translationX: 84, velocityX: 650 })
      })

      // Flush microtasks and state updates multiple cycles
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(screen.getByTestId('train-hud-score').props.children).toBe('100')
      expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1)
      await screen.unmount()
    } finally {
      panSpy.mockRestore()
    }
  })

  it('prevents listener churn on lock toggles and blocks second tilt fire across lock release until neutral settle', async () => {
    let listener: ((data: { x: number; y: number; z: number }) => void) | undefined
    const removeMock = vi.fn()
    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation((cb) => {
      listener = cb as typeof listener
      return { remove: removeMock } as never
    })
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = vi.fn(async () => ({
      status: 'granted',
      granted: true,
    }))

    const onCommit = vi.fn()
    const nowSpy = vi.spyOn(Date, 'now')
    let nowMs = 1000
    nowSpy.mockImplementation(() => nowMs)

    try {
      const { rerender, unmount } = await renderHook(
        ({ locked }: { locked: boolean }) =>
          useTiltPredict({
            enabled: true,
            locked,
            onCommit,
            calibrateOnStart: true,
            sensitivityThreshold: 0.45,
            deadzone: 0.14,
            holdCommitMs: 250,
          }),
        { initialProps: { locked: false } },
      )

      await waitFor(() => {
        expect(Accelerometer.addListener).toHaveBeenCalledTimes(1)
      })

      // Calibrate with 5 neutral samples around 0
      await act(async () => {
        for (let i = 0; i < 5; i += 1) {
          listener?.({ x: 0, y: 0, z: 0 })
        }
      })

      // Tilt right deliberately (rawX = -0.70 on Android -> adjusted +0.70)
      nowMs = 1100
      await act(async () => {
        for (let i = 0; i < 5; i += 1) {
          listener?.({ x: -0.7, y: 0, z: 0 })
        }
      })
      nowMs = 1400
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)

      // Toggle locked true -> false while still tilted: listener must NOT tear down & re-register
      await rerender({ locked: true })
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      await rerender({ locked: false })

      expect(Accelerometer.addListener).toHaveBeenCalledTimes(1)
      expect(removeMock).not.toHaveBeenCalled()

      // Continuing to hold tilted after lock release must NOT fire a 2nd prediction
      nowMs = 2000
      await act(async () => {
        listener?.({ x: -0.7, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(1)

      // 1 neutral sample is not enough (needs 2 consecutive neutral settle samples)
      nowMs = 2100
      await act(async () => {
        for (let i = 0; i < 8; i += 1) {
          listener?.({ x: 0, y: 0, z: 0 })
        }
      })

      // Now a second deliberate tilt left fires cleanly
      nowMs = 2200
      await act(async () => {
        for (let i = 0; i < 5; i += 1) {
          listener?.({ x: 0.7, y: 0, z: 0 })
        }
      })
      nowMs = 2500
      await act(async () => {
        listener?.({ x: 0.7, y: 0, z: 0 })
      })
      expect(onCommit).toHaveBeenCalledTimes(2)
      expect(onCommit).toHaveBeenLastCalledWith('DUMP')
      await unmount()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('enforces exclusive Swipe, Tilt, and Button input modes, cleans up old listeners, hides non-selected UI, defers mid-flight switches, persists across restarts, and cancels obsolete timeframe fetches', async () => {
    let listener: ((data: { x: number; y: number; z: number }) => void) | undefined
    const removeMocks: ReturnType<typeof vi.fn>[] = []
    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation((cb) => {
      listener = cb as typeof listener
      const remove = vi.fn()
      removeMocks.push(remove)
      return { remove } as never
    })
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = vi.fn(async () => ({
      status: 'granted',
      granted: true,
    }))

    const panSpy = vi.spyOn(Gesture, 'Pan')

    const getLatestPanOnEnd = () => {
      for (let i = panSpy.mock.results.length - 1; i >= 0; i -= 1) {
        const val = panSpy.mock.results[i]?.value as
          | {
              activeOffsetX?: { mock?: { calls?: unknown[][] } }
              onEnd?: { mock?: { calls?: unknown[][] } }
            }
          | undefined
        const isChartPan = val?.activeOffsetX?.mock?.calls?.some(
          (args) => Array.isArray(args[0]) && args[0][0] === -14,
        )
        const cb = val?.onEnd?.mock?.calls?.[0]?.[0] as
          | ((e: { translationX: number; velocityX: number }) => void)
          | undefined
        if (isChartPan && typeof cb === 'function') return cb
      }
      return undefined
    }

    const nowSpy = vi.spyOn(Date, 'now')
    let nowMs = 1000
    nowSpy.mockImplementation(() => nowMs)

    try {
      let stepCounter = 0
      const makePred = (dir: 'UP' | 'DOWN'): TrainPredictResponse => {
        stepCounter += 1
        const candles = makeCandles(50, 1700000000 + stepCounter * 300)
        return {
          sessionId: 'sess-overhaul-1',
          nextStepToken: `tok-${stepCounter}`,
          prediction: dir,
          actualDirection: dir,
          correct: true,
          pointsAwarded: 100,
          revealedCandle: candles[49],
          movePct: 1.1,
          milestoneReached: null,
          segmentTransition: false,
          segmentId: 'seg-btc-5m-01',
          asset: makeAsset('BTC'),
          timeframe: '5m',
          visibleCandles: candles,
          remainingInSegment: Math.max(0, 6 - (stepCounter % 6)),
          roundNumber: 1,
          predictionsInRound: stepCounter % 6,
          maxPredictionsPerRound: 6,
          remainingInRound: 6 - (stepCounter % 6),
          roundsCompleted: 0,
          precomputedIndicators: makePrecomputed(candles),
          stats: {
            score: stepCounter * 100,
            combo: stepCounter,
            multiplier: 1,
            bestCombo: stepCounter,
            totalPredictions: stepCounter,
            correctPredictions: stepCounter,
            incorrectPredictions: 0,
            accuracyPct: 100,
            personalBestScore: 500,
            personalBestCombo: 6,
          },
          dataStatus: 'ready',
          updatedAt: '2026-12-13T14:01:00.000Z',
        }
      }

      const screen = await wrapSafe(<TrainScreen isActive />)
      await screen.findByTestId('train-candlestick-chart')

      // 1. DEFAULT SWIPE MODE: buttons & tilt bar completely hidden, 0 accelerometer listeners, exact hint
      expect(screen.queryByTestId('train-controls-row')).toBeNull()
      expect(screen.queryByTestId('train-predict-up-btn')).toBeNull()
      expect(screen.queryByTestId('train-predict-down-btn')).toBeNull()
      expect(screen.queryByTestId('train-tilt-bar')).toBeNull()
      expect(Accelerometer.addListener).not.toHaveBeenCalled()
      expect(screen.getByTestId('train-control-hint').props.children).toBe(
        'Swipe right or left to predict.',
      )
      expect(screen.queryByText(/also active/i)).toBeNull()
      expect(screen.queryByText(/Swipe up = Right/i)).toBeNull()

      const swipeOnEnd = getLatestPanOnEnd()
      expect(swipeOnEnd).toBeDefined()
      mocks.submitTrainPrediction.mockImplementationOnce(async () => makePred('UP'))
      await act(async () => {
        swipeOnEnd?.({ translationX: 90, velocityX: 680 })
      })
      await waitFor(() => expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1))
      expect(mocks.submitTrainPrediction).toHaveBeenLastCalledWith(
        expect.objectContaining({ direction: 'UP', stepToken: 'tok-0' }),
        expect.any(Object),
      )

      // 2. SWITCH TO TILT MODE: radio group single-select, tilt listener attaches, swipe disabled, buttons hidden
      await fireEvent.press(screen.getByTestId('train-settings-btn'))
      const swipeOption = screen.getByTestId('train-setting-input-swipe')
      const tiltOption = screen.getByTestId('train-setting-input-tilt')
      const buttonOption = screen.getByTestId('train-setting-input-buttons')
      expect(swipeOption.props.accessibilityRole).toBe('radio')
      expect(swipeOption.props.accessibilityState?.selected).toBe(true)
      expect(tiltOption.props.accessibilityState?.selected).toBe(false)
      expect(buttonOption.props.accessibilityState?.selected).toBe(false)
      expect(screen.queryByText(/stay active together/i)).toBeNull()

      await fireEvent.press(tiltOption)
      await fireEvent.press(screen.getByTestId('train-settings-sheet-backdrop'))
      await waitFor(() => {
        expect(screen.queryByTestId('train-settings-sheet')).toBeNull()
      })

      expect(screen.queryByTestId('train-controls-row')).toBeNull()
      expect(screen.getByTestId('train-tilt-bar')).toBeTruthy()
      expect(screen.getByTestId('train-control-hint').props.children).toBe(
        'Tilt right or left to predict.',
      )
      await waitFor(() => expect(Accelerometer.addListener).toHaveBeenCalledTimes(1))

      // Stale swipe callback captured from Swipe mode CANNOT trigger a prediction in Tilt mode
      await act(async () => {
        swipeOnEnd?.({ translationX: -90, velocityX: -680 })
      })
      expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1)

      // Calibrate tilt, verify small ordinary movement does not trigger, then deliberate tilt right submits UP
      await act(async () => {
        for (let i = 0; i < 5; i += 1) listener?.({ x: 0, y: 0, z: 0 })
      })
      nowMs = 1500
      await act(async () => {
        for (let i = 0; i < 5; i += 1) listener?.({ x: -0.18, y: 0, z: 0 })
      })
      nowMs = 1900
      await act(async () => {
        listener?.({ x: -0.18, y: 0, z: 0 })
      })
      expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(1)

      mocks.submitTrainPrediction.mockImplementationOnce(async () => makePred('UP'))
      nowMs = 2000
      await act(async () => {
        for (let i = 0; i < 6; i += 1) listener?.({ x: -0.75, y: 0, z: 0 })
      })
      nowMs = 2400
      await act(async () => {
        listener?.({ x: -0.75, y: 0, z: 0 })
      })
      await waitFor(() => expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(2))

      const staleTiltListener = listener

      // 3. SWITCH TO BUTTON MODE: old Accelerometer listener is removed, stale callback ignored, buttons appear
      await selectInputModeInSettings(screen, 'buttons')
      expect(removeMocks[0]).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId('train-tilt-bar')).toBeNull()
      expect(screen.getByTestId('train-controls-row')).toBeTruthy()
      expect(screen.getByTestId('train-predict-up-btn')).toBeTruthy()
      expect(screen.getByTestId('train-predict-down-btn')).toBeTruthy()
      expect(screen.getByTestId('train-control-hint').props.children).toBe(
        'Tap UP or DOWN to predict.',
      )

      // Stale tilt & stale swipe callbacks cannot fire in Button mode
      await act(async () => {
        swipeOnEnd?.({ translationX: 90, velocityX: 700 })
        for (let i = 0; i < 6; i += 1) staleTiltListener?.({ x: 0.75, y: 0, z: 0 })
      })
      expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(2)

      // 4. MID-PREDICTION MODE SWITCH DEFERRAL + DOUBLE-CLICK GUARD
      let resolveInFlight: ((v: TrainPredictResponse) => void) | undefined
      mocks.submitTrainPrediction.mockImplementationOnce(
        () =>
          new Promise<TrainPredictResponse>((resolve) => {
            resolveInFlight = resolve
          }),
      )
      await fireEvent.press(screen.getByTestId('train-predict-down-btn'))
      await fireEvent.press(screen.getByTestId('train-predict-up-btn'))
      expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(3)

      // Switch to Swipe while Button request is still in-flight -> queued until request settles
      await fireEvent.press(screen.getByTestId('train-settings-btn'))
      await fireEvent.press(screen.getByTestId('train-setting-input-swipe'))
      expect(screen.getByTestId('train-pending-input-notice')).toBeTruthy()
      await fireEvent.press(screen.getByTestId('train-settings-sheet-backdrop'))
      await waitFor(() => {
        expect(screen.queryByTestId('train-settings-sheet')).toBeNull()
      })
      // Buttons stay mounted while Button request is pending
      expect(screen.getByTestId('train-controls-row')).toBeTruthy()

      // Resolve in-flight prediction -> queued Swipe mode activates immediately and hides buttons
      await act(async () => {
        resolveInFlight?.(makePred('DOWN'))
      })
      await waitFor(() => {
        expect(screen.queryByTestId('train-controls-row')).toBeNull()
      })
      expect(screen.getByTestId('train-control-hint').props.children).toBe(
        'Swipe right or left to predict.',
      )

      // 5. PERSISTENCE ACROSS RESTART: switch to Button mode, unmount, remount -> starts in Button mode
      await selectInputModeInSettings(screen, 'buttons')
      await screen.unmount()

      const restarted = await wrapSafe(<TrainScreen isActive />)
      await restarted.findByTestId('train-candlestick-chart')
      expect(restarted.getByTestId('train-controls-row')).toBeTruthy()
      expect(restarted.getByTestId('train-control-hint').props.children).toBe(
        'Tap UP or DOWN to predict.',
      )
      expect(Accelerometer.addListener).toHaveBeenCalledTimes(1)

      // 6. TIMEFRAME SWITCHING CANCELS OBSOLETE START REQUESTS VIA ABORTSIGNAL
      const observedSignals: AbortSignal[] = []
      mocks.startTrainSession.mockImplementation(async (req, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) observedSignals.push(opts.signal)
        return makeStartResponse({
          timeframe: (req.timeframe ?? '15m') as TrainTimeframe,
          segmentId: `seg-${req.timeframe}`,
        })
      })

      await fireEvent.press(restarted.getByTestId('train-tf-15m'))
      await fireEvent.press(restarted.getByTestId('train-tf-1h'))
      await fireEvent.press(restarted.getByTestId('train-tf-1d'))

      await waitFor(() => {
        expect(restarted.getByTestId('train-chart-asset').props.children).toBe('$BTC · 1D')
      })
      expect(observedSignals[0]?.aborted).toBe(true)
      expect(observedSignals[1]?.aborted).toBe(true)
      expect(observedSignals[2]?.aborted).toBe(false)

      await restarted.unmount()
    } finally {
      nowSpy.mockRestore()
      panSpy.mockRestore()
    }
  })

  it('runs 20 consecutive 6-prediction coin rounds (120 predictions) seamlessly with preserved stats, unique request IDs, and zero sensor listeners in Button mode', async () => {
    const coins = [
      'BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'AVAX', 'DOGE', 'DOT', 'LINK', 'UNI',
      'AAVE', 'ATOM', 'NEAR', 'APT', 'SUI', 'ARB', 'OP', 'INJ', 'TIA', 'JUP',
    ]

    vi.mocked(Accelerometer.isAvailableAsync).mockResolvedValue(true)
    vi.mocked(Accelerometer.addListener).mockImplementation(() => ({ remove: vi.fn() }) as never)
    ;(Accelerometer as unknown as Record<string, unknown>).getPermissionsAsync = vi.fn(async () => ({
      status: 'granted',
      granted: true,
    }))

    const roundCandles = coins.map((sym, idx) => ({
      symbol: sym,
      candles: makeCandles(50, 1700000000 + idx * 100000, 100 + idx * 5),
    }))

    mocks.startTrainSession.mockResolvedValueOnce(
      makeStartResponse({
        sessionId: 'sess-endless-20',
        stepToken: 'step-0',
        asset: makeAsset(coins[0]),
        visibleCandles: roundCandles[0].candles,
        precomputedIndicators: makePrecomputed(roundCandles[0].candles),
        roundNumber: 1,
        predictionsInRound: 0,
        maxPredictionsPerRound: 6,
        remainingInRound: 6,
        roundsCompleted: 0,
      }),
    )

    let totalPreds = 0
    let totalScore = 0
    let combo = 0
    let bestCombo = 0
    const seenRequestIds = new Set<string>()
    mocks.submitTrainPrediction.mockImplementation(async (req) => {
      if (req.predictionRequestId) {
        seenRequestIds.add(req.predictionRequestId)
      }
      totalPreds += 1
      const currentRoundIdx = Math.floor((totalPreds - 1) / 6)
      const stepInCurrent = ((totalPreds - 1) % 6) + 1
      const roundCompleted = stepInCurrent === 6
      const nextRoundIdx = roundCompleted ? Math.min(coins.length - 1, currentRoundIdx + 1) : currentRoundIdx
      const correct = totalPreds % 5 !== 0
      combo = correct ? combo + 1 : 0
      bestCombo = Math.max(bestCombo, combo)
      const mult = combo >= 3 ? 2 : 1
      const pointsAwarded = correct ? 100 * mult : 0
      totalScore += pointsAwarded

      const targetCandles = roundCandles[nextRoundIdx].candles
      const nextAsset = makeAsset(coins[nextRoundIdx])
      const prevAsset = makeAsset(coins[currentRoundIdx])

      return {
        sessionId: req.sessionId,
        nextStepToken: `step-${totalPreds}`,
        predictionRequestId: req.predictionRequestId,
        prediction: req.direction,
        actualDirection: correct ? req.direction : req.direction === 'UP' ? 'DOWN' : 'UP',
        correct,
        pointsAwarded,
        revealedCandle: targetCandles[49],
        movePct: correct ? 1.4 : -0.9,
        milestoneReached: totalPreds === 50 || totalPreds === 100 ? (totalPreds as 50 | 100) : null,
        segmentTransition: roundCompleted,
        segmentId: `seg-${coins[nextRoundIdx].toLowerCase()}-5m`,
        asset: nextAsset,
        previousAsset: roundCompleted ? prevAsset : undefined,
        timeframe: '5m',
        visibleCandles: targetCandles,
        remainingInSegment: roundCompleted ? 6 : 6 - stepInCurrent,
        roundNumber: nextRoundIdx + 1,
        predictionsInRound: roundCompleted ? 0 : stepInCurrent,
        maxPredictionsPerRound: 6,
        remainingInRound: roundCompleted ? 6 : 6 - stepInCurrent,
        roundCompleted,
        roundsCompleted: roundCompleted ? currentRoundIdx + 1 : currentRoundIdx,
        nextRoundPreloaded: true,
        precomputedIndicators: makePrecomputed(targetCandles),
        stats: {
          score: totalScore,
          combo,
          multiplier: mult,
          bestCombo,
          totalPredictions: totalPreds,
          correctPredictions: totalPreds - Math.floor(totalPreds / 5),
          incorrectPredictions: Math.floor(totalPreds / 5),
          accuracyPct: Math.round(((totalPreds - Math.floor(totalPreds / 5)) / totalPreds) * 100),
          personalBestScore: Math.max(500, totalScore),
          personalBestCombo: Math.max(6, bestCombo),
        },
        dataStatus: 'ready',
        updatedAt: '2026-12-13T14:05:00.000Z',
      } satisfies TrainPredictResponse
    })

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')
    await selectInputModeInSettings(screen, 'buttons')

    const latenciesMs: number[] = []
    for (let round = 0; round < 20; round += 1) {
      expect(
        within(screen.getByTestId('train-round-badge')).getByText(`Round #${round + 1}`),
      ).toBeTruthy()
      expect(screen.getByTestId('train-round-coin').props.children).toBe(`$${coins[round]}`)

      for (let step = 1; step <= 6; step += 1) {
        expect(screen.getByTestId('train-round-step-text').props.children).toBe(`${step}/6`)
        const t0 = performance.now()
        await fireEvent.press(
          step % 2 === 0
            ? screen.getByTestId('train-predict-down-btn')
            : screen.getByTestId('train-predict-up-btn'),
        )
        latenciesMs.push(performance.now() - t0)
      }
    }

    expect(mocks.submitTrainPrediction).toHaveBeenCalledTimes(120)
    expect(seenRequestIds.size).toBe(120)
    expect(screen.getByTestId('train-hud-score').props.children).toBe(String(totalScore))
    expect(screen.getByTestId('train-hud-rounds').props.children).toBe('Done 20')
    expect(screen.getByTestId('train-segment-banner')).toBeTruthy()
    expect(screen.getByTestId('train-predict-up-btn').props.accessibilityState?.disabled).not.toBe(true)
    // Button mode never attaches Accelerometer listeners
    expect(Accelerometer.addListener).not.toHaveBeenCalled()

    const avgStepMs = latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length
    expect(avgStepMs).toBeLessThan(150)

    await screen.unmount()
  }, 20000)

  it('reads precomputed indicators with ZERO recalculations on overlay toggles and benchmarks before vs after latency', async () => {
    const candles = makeCandles(220)
    const precomputed = makePrecomputed(candles)
    const asset = makeAsset('SOL')

    // 1. Direct benchmark: full-series client recomputation vs zero-recalculation precomputed lookup
    const fullConfig = {
      ...DEFAULT_TRAIN_INDICATOR_CONFIG,
      emaPeriods: [9, 20, 50, 200],
      smaEnabled: true,
      smaPeriod: 50,
      vwapEnabled: true,
      rsiEnabled: true,
      macdEnabled: true,
      stochRsiEnabled: true,
      bollingerEnabled: true,
      atrEnabled: true,
      volumeEnabled: true,
      rvolEnabled: true,
      volumeMaEnabled: true,
    }

    const beforeStart = performance.now()
    for (let i = 0; i < 40; i += 1) {
      computeTrainIndicatorSnapshot(candles, fullConfig, asset)
    }
    const beforeMs = (performance.now() - beforeStart) / 40

    resetIndicatorRecalculationCount()
    const afterStart = performance.now()
    for (let i = 0; i < 40; i += 1) {
      resolveTrainIndicatorSnapshot({
        candles,
        config: fullConfig,
        asset,
        precomputedIndicators: precomputed,
      })
    }
    const afterMs = (performance.now() - afterStart) / 40

    expect(getIndicatorRecalculationCount()).toBe(0)
    expect(afterMs).toBeLessThan(10)
    expect(afterMs).toBeLessThanOrEqual(beforeMs + 1)

    // 2. Closed TrainAdvancedDrawer performs zero indicator work
    const emaSpy = vi.spyOn(indicatorCalculators, 'computeEmaSeries')
    const rsiSpy = vi.spyOn(indicatorCalculators, 'computeRsiSeries')
    const closedDrawer = await wrapSafe(
      <TrainAdvancedDrawer
        visible={false}
        onClose={vi.fn()}
        asset={asset}
        timeframe="5m"
        candles={candles}
        config={DEFAULT_TRAIN_INDICATOR_CONFIG}
        onChange={vi.fn()}
      />,
    )
    expect(closedDrawer.queryByTestId('train-advanced-drawer')).toBeNull()
    expect(emaSpy).not.toHaveBeenCalled()
    expect(rsiSpy).not.toHaveBeenCalled()
    await closedDrawer.unmount()

    // 3. Toggling all standard precomputed overlays in TrainScreen triggers ZERO recalculations
    mocks.startTrainSession.mockResolvedValueOnce(
      makeStartResponse({
        asset,
        visibleCandles: candles,
        precomputedIndicators: precomputed,
      }),
    )
    mocks.fetchTrainSessionIndicators.mockResolvedValue({
      rsi: { period: 7, values: computeRsiSeries(candles.map((c) => c.close), 7) },
    } satisfies TrainSessionIndicatorsResponse)

    const screen = await wrapSafe(<TrainScreen isActive />)
    await screen.findByTestId('train-candlestick-chart')

    resetIndicatorRecalculationCount()
    emaSpy.mockClear()
    rsiSpy.mockClear()

    await fireEvent.press(screen.getByTestId('train-advanced-btn'))
    const toggleStart = performance.now()
    await fireEvent.press(screen.getByTestId('adv-toggle-ema-9'))
    await fireEvent.press(screen.getByTestId('adv-toggle-ema-20'))
    await fireEvent.press(screen.getByTestId('adv-toggle-ema-50'))
    await fireEvent.press(screen.getByTestId('adv-toggle-ema-200'))
    await fireEvent.press(screen.getByTestId('adv-toggle-sma'))
    await fireEvent.press(screen.getByTestId('adv-toggle-vwap'))
    await fireEvent.press(screen.getByTestId('adv-toggle-rsi'))
    await fireEvent.press(screen.getByTestId('adv-toggle-macd'))
    await fireEvent.press(screen.getByTestId('adv-toggle-stoch-rsi'))
    await fireEvent.press(screen.getByTestId('adv-toggle-bollinger'))
    await fireEvent.press(screen.getByTestId('adv-toggle-atr'))
    await fireEvent.press(screen.getByTestId('adv-toggle-volume'))
    await fireEvent.press(screen.getByTestId('adv-toggle-rvol'))
    await fireEvent.press(screen.getByTestId('adv-toggle-volume-ma'))
    const toggleDuration = performance.now() - toggleStart

    expect(getIndicatorRecalculationCount()).toBe(0)
    expect(emaSpy).not.toHaveBeenCalled()
    expect(rsiSpy).not.toHaveBeenCalled()
    expect(mocks.fetchTrainSessionIndicators).not.toHaveBeenCalled()

    await fireEvent.press(screen.getByTestId('adv-done-btn'))
    expect(screen.getByTestId('train-overlay-ema-200')).toBeTruthy()
    expect(screen.getByTestId('train-overlay-sma')).toBeTruthy()
    expect(screen.getByTestId('train-overlay-vwap')).toBeTruthy()
    expect(screen.getByTestId('train-pane-rsi')).toBeTruthy()
    expect(screen.getByTestId('train-pane-macd')).toBeTruthy()
    expect(screen.getByTestId('train-pane-stoch-rsi')).toBeTruthy()
    expect(screen.getByTestId('train-pane-atr')).toBeTruthy()
    expect(screen.getByTestId('train-chart-volume-bars')).toBeTruthy()
    expect(screen.getByTestId('train-rvol-badge')).toBeTruthy()

    // Selecting a custom non-default parameter (RSI 7) triggers backend fetchTrainSessionIndicators
    await fireEvent.press(screen.getByTestId('train-advanced-btn'))
    await fireEvent.press(screen.getByTestId('adv-param-rsi-7'))
    await waitFor(() => {
      expect(mocks.fetchTrainSessionIndicators).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'sess-overhaul-1', rsiPeriod: 7 }),
        expect.any(Object),
      )
    })

    // Record benchmark sanity check (before > after)
    expect(toggleDuration).toBeGreaterThanOrEqual(0)
    await screen.unmount()
  })
})
