import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import {
  CLASSIC_RADAR_TOKENS,
  computeExitLadderPlan,
  computePocketRiskScore,
  type EnsembleExitForecast,
  type ExitReality,
  interpolateExitSlippagePct,
  type OhlcvCandle,
  SAMPLE_MINTS,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import React from 'react'
import { Share } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DraggableTargetChart } from '@/src/components/DraggableTargetChart'
import { ForecastScreen } from '@/src/screens/ForecastScreen'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  searchTokens: vi.fn(),
  getTrackRecord: vi.fn(),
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

vi.mock('@/src/components/SwipeTabWrapper', () => ({
  useOuterSwipeRef: () => null,
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
}))

vi.mock('@/src/services/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/apiClient')>()
  return {
    ...actual,
    apiClient: {
      baseUrl: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
      getTokenAudit: mocks.getTokenAudit,
      getSolanaRadar: mocks.getSolanaRadar,
      searchTokens: mocks.searchTokens,
      getTrackRecord: mocks.getTrackRecord,
    },
  }
})

vi.mock('@/src/services/shareIntent', () => ({
  useTapCheckShareIntent: () => ({
    isReady: true,
    hasShareIntent: false,
    sharedMint: null,
    rawSharedText: null,
    shareIntent: { text: null, webUrl: null, files: null, meta: null },
    resetShareIntent: vi.fn(),
    error: null,
  }),
}))

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: vi.fn(async () => true),
  getAndRegisterExpoPushToken: vi.fn(async () => 'ExponentPushToken[mock]'),
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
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

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function makeForecast(overrides: Partial<EnsembleExitForecast> = {}): EnsembleExitForecast {
  return {
    available: true,
    mint: SAMPLE_MINTS.JUP,
    evaluatedAt: '2026-12-10T06:00:00.000Z',
    currentPriceUsd: 1.5,
    dropProb4hPct: 24,
    dropProb12hPct: 40,
    dropProb24hPct: 62,
    upsideProb24hPct: 35,
    modelBreakdown: {
      cnnDrop24hPct: 60,
      lgbmDrop24hPct: 64,
      analogDrop24hPct: 62,
      agreementCount: 3,
      agreementLabel: '3/3 signals warn of downside',
      convictionTier: 'HIGH',
    },
    analogSummary: {
      sampleCount: 50,
      medianReturn24hPct: -5.5,
      p25Return24hPct: -11.0,
      p75Return24hPct: 2.0,
      dropRatePct: 62,
      medianReturn4hPct: -1.8,
    },
    action: 'TAKE_PROFIT',
    takeProfitZone: {
      tp1Usd: 1.62,
      tp2Usd: 1.8,
      tp1Pct: 8,
      tp2Pct: 20,
    },
    stopLossZone: {
      slUsd: 1.35,
      slPct: 10,
    },
    plainSummary: 'Strong zone to lock in profit.',
    safetyCapApplied: false,
    receiptSha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    ...overrides,
  }
}

const DEEP_EXIT_REALITY: ExitReality = {
  available: true,
  tradeSizeUsd: 1000,
  exit1kUsd: 998,
  exitSlippagePct: 0.2,
  exitLossUsd: 2,
  priceImpactPct: 0.2,
  exit1kSlippagePct: 0.2,
  exit5kUsd: 4982.5,
  exit5kSlippagePct: 0.35,
  exit25kUsd: 24750,
  exit25kSlippagePct: 1.0,
}

const THIN_CLIFF_EXIT_REALITY: ExitReality = {
  available: true,
  tradeSizeUsd: 1000,
  exit1kUsd: 992,
  exitSlippagePct: 0.8,
  exitLossUsd: 8,
  priceImpactPct: 0.8,
  exit1kSlippagePct: 0.8,
  exit5kUsd: 4895,
  exit5kSlippagePct: 2.1,
  exit25kUsd: 22600,
  exit25kSlippagePct: 9.6,
}

const SAMPLE_CANDLES: OhlcvCandle[] = [
  { timestamp: 1700000000, open: 1.0, high: 1.06, low: 0.96, close: 1.0, volume: 1200 },
  { timestamp: 1700003600, open: 1.0, high: 1.12, low: 0.99, close: 1.1, volume: 1500 },
  { timestamp: 1700007200, open: 1.1, high: 1.2, low: 1.05, close: 1.18, volume: 1800 },
  { timestamp: 1700010800, open: 1.18, high: 1.24, low: 1.12, close: 1.2, volume: 2100 },
]

function buildAudit(mint: string, symbol: string, name: string): TokenAuditResponse {
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd: 1.5,
      fdvUsd: 150_000_000,
      marketCapUsd: 100_000_000,
      volume24hUsd: 8_000_000,
      priceChange24hPct: 6.2,
      coingeckoCoinId: symbol.toLowerCase(),
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 1_500_000,
      volume24hUsd: 8_000_000,
      priceUsd: 1.5,
      priceChange24hPct: 6.2,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 800,
      h1Buys: 210,
      h1Sells: 140,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: {
      available: true,
      candles: [
        { timestamp: 1700000000, open: 1.32, high: 1.4, low: 1.3, close: 1.36, volume: 1200 },
        { timestamp: 1700003600, open: 1.36, high: 1.48, low: 1.35, close: 1.45, volume: 1500 },
        { timestamp: 1700007200, open: 1.45, high: 1.52, low: 1.44, close: 1.5, volume: 1800 },
      ],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: {
      available: true,
      top10Pct: 24.5,
      holders: [{ rank: 1, address: SAMPLE_MINTS.SOL, percentage: 11.2, balance: 50000 }],
    },
    holdersChart: { available: true, points: [] },
    security: {
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 86,
    },
    jupiterSpread: {
      available: true,
      deviationBps: 14,
      jupiterImpliedPriceUsd: 1.502,
    },
    exitReality: THIN_CLIFF_EXIT_REALITY,
    rugCheck: {
      available: true,
      mint,
      rugScore: 100,
      rugScoreNormalized: 0.08,
      lpLockedPct: 92.4,
      lpBurned: true,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      insiderRiskFlag: false,
      criticalRiskFlag: false,
      topRiskFlags: [],
    },
    dexFlow: {
      available: true,
      crossPoolLiquidityUsd: 2_400_000,
      buys5m: 32,
      sells5m: 18,
      buys1h: 210,
      sells1h: 140,
      buys6h: 900,
      sells6h: 650,
      buys24h: 3200,
      sells24h: 2400,
      buySellRatio5m: 1.78,
      buySellRatio1h: 1.5,
      buySellRatio6h: 1.38,
      buySellRatio24h: 1.33,
      sellAccel5mVs1h: 0.85,
      paidBoostCount: 0,
      paidPromotionFlag: false,
    },
    ensembleForecast: makeForecast(),
    historicalProof: {
      available: true,
      evaluatedSignals: 20,
      correctSignals: 15,
      hitRatePct: 75,
      recentSignals: [],
    },
    riskScore: computePocketRiskScore({
      liquidityUsd: 1_500_000,
      top10HolderPct: 24.5,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 86,
      poolAgeHours: 800,
      h1Buys: 210,
      h1Sells: 140,
      priceDeviationBps: 14,
      priceChange24hPct: 6.2,
    }),
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-10T06:00:00.000Z',
    warnings: [],
  }
}

describe('shared exitLadder math', () => {
  it('interpolates slippage across 0, $1k, $5k, and $25k anchors and clamps negative spreads to 0%', () => {
    expect(interpolateExitSlippagePct(0, THIN_CLIFF_EXIT_REALITY)).toBe(0)
    expect(interpolateExitSlippagePct(500, THIN_CLIFF_EXIT_REALITY)).toBe(0.53)
    expect(interpolateExitSlippagePct(1000, THIN_CLIFF_EXIT_REALITY)).toBe(0.8)
    expect(interpolateExitSlippagePct(3000, THIN_CLIFF_EXIT_REALITY)).toBe(1.45)
    expect(interpolateExitSlippagePct(5000, THIN_CLIFF_EXIT_REALITY)).toBe(2.1)
    expect(interpolateExitSlippagePct(25000, THIN_CLIFF_EXIT_REALITY)).toBe(9.6)
    expect(interpolateExitSlippagePct(5000, null)).toBeNull()

    expect(
      interpolateExitSlippagePct(1000, {
        ...DEEP_EXIT_REALITY,
        exit1kSlippagePct: -0.8,
        exitSlippagePct: -0.8,
        priceImpactPct: 0,
      }),
    ).toBe(0)
    expect(
      interpolateExitSlippagePct(1000, {
        ...DEEP_EXIT_REALITY,
        exit1kSlippagePct: -0.8,
        exitSlippagePct: -0.8,
        priceImpactPct: 0.2,
      }),
    ).toBe(0.2)
  })

  it('computes underwater (-20%) HOLD plan without starting-cash recovery or round-trip warning', () => {
    const plan = computeExitLadderPlan({
      currentPriceUsd: 1.2,
      entryPriceUsd: 1.5, // -20%
      positionUsd: 1000,
      forecast: makeForecast({
        action: 'HOLD',
        dropProb24hPct: 24,
        upsideProb24hPct: 64,
        takeProfitZone: { tp1Usd: 1.32, tp2Usd: 1.48, tp1Pct: 10, tp2Pct: 23.3 },
        stopLossZone: { slUsd: 1.08, slPct: 10 },
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(plan.initialsRecoverySellPct).toBeNull()
    expect(plan.tranches.map((t) => t.sellPct)).toEqual([0, 45, 35])
    expect(plan.tranches[0].netReceiveUsd).toBe(0)
    expect(plan.roundTripWarning).toBeNull()
    expect(plan.clipSplit).toBeNull()
  })

  it('computes +50% profit net-of-slippage starting-cash recovery and plain-English copy', () => {
    const plan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.0, // +50%
      positionUsd: 1000,
      forecast: makeForecast({
        action: 'SCALE_OUT',
        dropProb24hPct: 48,
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(plan.unrealizedPnlPct).toBe(50)
    expect(plan.initialsRecoverySellPct).toBeCloseTo(66.8, 2)
    expect(plan.stopFloorUsd).toBe(1.35)
    expect(plan.roundTripWarning).toContain('get your starting cash back')
    expect(plan.tranches[0].netReceiveUsd).toBeGreaterThan(0)
    const copyText = [
      plan.plainSummary,
      plan.roundTripWarning ?? '',
      ...plan.tranches.map((t) => t.rationale),
    ].join(' ')
    expect(copyText).not.toMatch(/House-Money|Pull initials|runner/i)
  })

  it('computes 2x profit starting-cash recovery, trailing stop floor, and round-trip warning', () => {
    const plan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0, // 2x (+100%)
      positionUsd: 5000,
      forecast: makeForecast({
        action: 'TAKE_PROFIT',
        dropProb24hPct: 68,
        takeProfitZone: { tp1Usd: 2.2, tp2Usd: 2.5, tp1Pct: 10, tp2Pct: 25 },
        stopLossZone: { slUsd: 1.1, slPct: 45 },
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(plan.initialsRecoverySellPct).toBeCloseTo(50.13, 2)
    expect(plan.tranches.map((t) => t.sellPct)).toEqual([50, 20, 15])
    expect(plan.stopFloorUsd).toBe(1.25) // raised from 1.10 to min(1.25, 2.0 * 0.985)
    expect(plan.roundTripWarning).toContain('68% 24h drop odds')
    expect(plan.roundTripWarning).toContain('get your starting cash back')
  })

  it('enforces full safety-cap exit when safetyCapApplied is true with STOP_LOSS_RISK', () => {
    const plan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 0.75,
      positionUsd: 1000,
      forecast: makeForecast({
        action: 'STOP_LOSS_RISK',
        safetyCapApplied: true,
        safetyCapReason: 'Mint authority active',
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(plan.tranches.map((t) => t.sellPct)).toEqual([100, 0, 0])
    expect(plan.roundTripWarning).toContain('safety warning active')
  })

  it('emits zero fake clip-split savings and an honest large-order liquidity-impact notice', () => {
    const cliffPlan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.5,
      positionUsd: 5000,
      forecast: makeForecast(),
      exitReality: THIN_CLIFF_EXIT_REALITY,
    })

    expect(cliffPlan.clipSplit).not.toBeNull()
    expect(cliffPlan.clipSplit?.estimatedSlippageSavedUsd).toBe(0)
    expect(cliffPlan.clipSplit?.clipAdvice).toMatch(
      /Large sale moves price ~2\.1% — expect ~\$4,895 cash/,
    )

    const singleShotHighPlan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.5,
      positionUsd: 2000,
      forecast: makeForecast(),
      exitReality: {
        ...DEEP_EXIT_REALITY,
        exit1kSlippagePct: 2.4,
        exit5kSlippagePct: 3.0,
      },
    })

    expect(singleShotHighPlan.clipSplit).not.toBeNull()
    expect(singleShotHighPlan.clipSplit?.estimatedSlippageSavedUsd).toBe(0)
    expect(singleShotHighPlan.clipSplit?.clipAdvice).toMatch(
      /Large sale moves price ~2\.5% — expect ~\$1,949 cash/,
    )
  })

  it('handles tiny memecoin prices (1e-8) without precision collapse or NaN', () => {
    const plan = computeExitLadderPlan({
      currentPriceUsd: 2e-8,
      entryPriceUsd: 1e-8,
      positionUsd: 1000,
      forecast: makeForecast({
        currentPriceUsd: 2e-8,
        action: 'TAKE_PROFIT',
        dropProb24hPct: 62,
        takeProfitZone: { tp1Usd: 2.3e-8, tp2Usd: 2.8e-8, tp1Pct: 15, tp2Pct: 40 },
        stopLossZone: { slUsd: 1.7e-8, slPct: 15 },
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(plan.unrealizedPnlPct).toBe(100)
    expect(plan.initialsRecoverySellPct).toBeCloseTo(50.1, 2)
    expect(plan.tranches.map((t) => t.sellPct)).toEqual([50, 20, 15])
    expect(plan.tranches[1].targetPriceUsd).toBeCloseTo(2.3e-8, 12)
    expect(plan.tranches[2].targetPriceUsd).toBeCloseTo(2.8e-8, 12)
    expect(plan.stopFloorUsd).toBeCloseTo(1.7e-8, 12)
    expect(JSON.stringify(plan)).not.toContain('NaN')
  })

  it('guards zero, NaN, and inverted stop-loss inputs cleanly', () => {
    const zeroPlan = computeExitLadderPlan({
      currentPriceUsd: 0,
      entryPriceUsd: Number.NaN,
      positionUsd: Number.NaN,
      forecast: makeForecast({
        dropProb24hPct: Number.NaN,
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(zeroPlan.currentPriceUsd).toBe(1)
    expect(zeroPlan.tranches.every((t) => t.netReceiveUsd === null && Number.isFinite(t.targetPriceUsd))).toBe(true)
    expect(zeroPlan.stopFloorUsd).toBeCloseTo(0.9, 6)
    expect(JSON.stringify(zeroPlan)).not.toContain('NaN')

    const invertedSlPlan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.5,
      positionUsd: 1000,
      forecast: makeForecast({
        dropProb24hPct: Number.NaN,
        stopLossZone: { slUsd: 2.1, slPct: 10 },
      }),
      exitReality: DEEP_EXIT_REALITY,
    })

    expect(invertedSlPlan.stopFloorUsd).toBeCloseTo(1.35, 6)
    expect(invertedSlPlan.roundTripWarning).toBeNull()
    expect(JSON.stringify(invertedSlPlan)).not.toContain('NaN')
  })
})

describe('DraggableTargetChart entryPriceUsd', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders Entry line and Entry pill label when entryPriceUsd differs >= 1% from spot without breaking presets or drag', async () => {
    const onTargetPriceChange = vi.fn()
    const panSpy = vi.spyOn(Gesture, 'Pan')

    try {
      const screen = await wrapSafe(
        <DraggableTargetChart
          symbol="JUP"
          candles={SAMPLE_CANDLES}
          currentPriceUsd={1.2}
          targetPriceUsd={1.32}
          tp1Usd={1.3}
          tp2Usd={1.45}
          slUsd={1.08}
          entryPriceUsd={0.6}
          exit1kSlippagePct={0.3}
          onTargetPriceChange={onTargetPriceChange}
        />,
      )

      expect(screen.getByTestId('chart-entry-line')).toBeTruthy()
      const entryLabel = screen.getByTestId('chart-entry-label')
      expect(within(entryLabel).getByText('Entry $0.6000')).toBeTruthy()
      expect(screen.getByText('● Now · ○ Sell target · ┈ Entry')).toBeTruthy()

      await fireEvent(screen.getByTestId('draggable-target-canvas'), 'layout', {
        nativeEvent: { layout: { width: 340, height: 200 } },
      })

      await fireEvent.press(screen.getByTestId('target-preset-plus15'))
      expect(onTargetPriceChange).toHaveBeenLastCalledWith(1.38)

      const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
        onBegin: ReturnType<typeof vi.fn>
        onUpdate: ReturnType<typeof vi.fn>
        onEnd: ReturnType<typeof vi.fn>
      }
      await act(async () => {
        panInstance.onBegin.mock.calls[0]?.[0]?.()
        panInstance.onUpdate.mock.calls[0]?.[0]?.({ translationY: 80 })
        panInstance.onEnd.mock.calls[0]?.[0]?.()
      })
      expect(onTargetPriceChange).toHaveBeenCalled()
      expect(JSON.stringify(screen.toJSON())).not.toContain('NaN')
    } finally {
      panSpy.mockRestore()
    }
  })

  it('omits Entry line when entryPriceUsd is omitted or within 1% of spot, and clamps extreme entry values cleanly', async () => {
    const nearEvenScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        entryPriceUsd={1.205}
        exit1kSlippagePct={0.3}
        onTargetPriceChange={vi.fn()}
      />,
    )

    expect(nearEvenScreen.queryByTestId('chart-entry-line')).toBeNull()
    expect(nearEvenScreen.queryByTestId('chart-entry-label')).toBeNull()
    expect(nearEvenScreen.getByText('● Now · ○ Sell target')).toBeTruthy()

    const extremeEntryScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        entryPriceUsd={0.05}
        exit1kSlippagePct={0.3}
        onTargetPriceChange={vi.fn()}
      />,
    )

    const label = extremeEntryScreen.getByTestId('chart-entry-label')
    const topStyle = (label.props.style as { top?: number }[]).find((s) => s?.top !== undefined)
    expect(topStyle?.top).toBeGreaterThanOrEqual(16)
    expect(topStyle?.top).toBeLessThanOrEqual(178)
    expect(JSON.stringify(extremeEntryScreen.toJSON())).not.toContain('NaN')
  })

  it('renders tiny memecoin prices cleanly on a narrow 320px viewport without overlapping TP/SL labels', async () => {
    const microCandles: OhlcvCandle[] = [
      { timestamp: 1700000000, open: 0.000018, high: 0.00002, low: 0.000017, close: 0.000018, volume: 900 },
      { timestamp: 1700003600, open: 0.000018, high: 0.000021, low: 0.000018, close: 0.00002, volume: 1100 },
    ]
    const screen = await wrapSafe(
      <DraggableTargetChart
        symbol="BONK"
        candles={microCandles}
        currentPriceUsd={0.00002}
        targetPriceUsd={0.0000216}
        tp1Usd={0.0000216}
        tp2Usd={0.000024}
        slUsd={0.0000212}
        entryPriceUsd={0.0000216}
        exit1kSlippagePct={0.4}
        onTargetPriceChange={vi.fn()}
      />,
    )

    await fireEvent(screen.getByTestId('draggable-target-canvas'), 'layout', {
      nativeEvent: { layout: { width: 320, height: 200 } },
    })

    const tpLabel = screen.getByTestId('chart-tp-label')
    const slLabel = screen.getByTestId('chart-sl-label')
    const entryLabel = screen.getByTestId('chart-entry-label')
    const tpTop = (tpLabel.props.style as { top?: number }[]).find((s) => s?.top !== undefined)?.top ?? 0
    const slTop = (slLabel.props.style as { top?: number }[]).find((s) => s?.top !== undefined)?.top ?? 0
    const entryTop =
      (entryLabel.props.style as { top?: number }[]).find((s) => s?.top !== undefined)?.top ?? 0

    expect(Math.abs(slTop - tpTop)).toBeGreaterThanOrEqual(20)
    expect(entryTop).toBeGreaterThanOrEqual(16)
    expect(entryTop).toBeLessThanOrEqual(178)
    expect(JSON.stringify(screen.toJSON())).not.toContain('NaN')
  })
})

describe('ForecastScreen Proof-First View & About/Model Proof Modal', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await AsyncStorage.clear()
    mocks.getTokenAudit.mockResolvedValue(buildAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
    mocks.getSolanaRadar.mockResolvedValue({
      updatedAt: '2026-12-10T06:00:00.000Z',
      source: 'coingecko_pro',
      items: [...CLASSIC_RADAR_TOKENS],
    })
    mocks.getTrackRecord.mockResolvedValue({
      totalLocked: 26,
      graded4hCount: 26,
      graded24hCount: 26,
      hits4h: 17,
      hits24h: 18,
      winRate4hPct: 65.4,
      winRate24hPct: 69.2,
      overallWinRatePct: 69.2,
      recentEntries: [],
      updatedAt: '2026-12-10T06:00:00.000Z',
    })
  })

  it('renders proof-first hero with 3-line Why this call?, nestedScrollEnabled token strip, Live Proof link, and zero jargon', async () => {
    const onSetTpSlAlert = vi.fn()
    const onOpenTrackRecord = vi.fn()
    const base = buildAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      ensembleForecast: {
        ...base.ensembleForecast!,
        analogSummary: {
          ...base.ensembleForecast!.analogSummary!,
          sampleCount: 100,
          p25Return24hPct: -4.2,
          p75Return24hPct: 5.1,
          dropRatePct: 38,
          dropCount: 38,
          upsideCount: 41,
          upsideRatePct: 41,
        } as TokenAuditResponse['ensembleForecast'] extends infer T
          ? T extends { analogSummary: infer A }
            ? A
            : never
          : never,
      },
    })

    const screen = await wrapSafe(
      <ForecastScreen
        externalSelectedMint={SAMPLE_MINTS.JUP}
        onSetTpSlAlert={onSetTpSlAlert}
        onOpenTrackRecord={onOpenTrackRecord}
      />,
    )

    await screen.findByTestId('forecast-hero-card')
    expect(within(screen.getByTestId('forecast-action-pill')).getByText('Sell some')).toBeTruthy()
    expect(screen.getByTestId('forecast-verdict-text').props.children).toBe(
      'Good time to take some profit',
    )

    // Horizontal coin strip allows nested scrolling so parent container does not hijack swipe
    expect(screen.getByTestId('forecast-token-strip').props.nestedScrollEnabled).toBe(true)

    // 3-line "Why this call?" proof block
    const whyBox = screen.getByTestId('forecast-why-proof')
    expect(within(whyBox).getByText('Why this call?')).toBeTruthy()
    expect(screen.getByTestId('forecast-why-analogs').props.children).toBe(
      'In 100 similar past Solana setups, 38 dropped 5%+ and 41 rose 5%+ within 24h (typical 24h move: -4% to +5%).',
    )
    expect(screen.getByTestId('forecast-why-levels').props.children).toBe(
      'Optional levels from recent swings: Profit zone ~$1.62 (+8%) · Safety floor ~$1.35 (-10%) — reference levels, not a command to sell now.',
    )
    expect(screen.getByTestId('forecast-why-activity').props.children).toBe(
      'Last hour: more buyers than sellers',
    )

    // Removed clutter: no Amount to cash out, no More Details drawer, no inline Blink/agreement badge
    expect(screen.queryByTestId('forecast-amount-picker')).toBeNull()
    expect(screen.queryByTestId('forecast-details-toggle')).toBeNull()
    expect(screen.queryByTestId('forecast-details-body')).toBeNull()
    expect(screen.queryByTestId('forecast-agreement-badge')).toBeNull()

    // Primary Actions Row: Sell + Set Price Alert
    const sellBtn = screen.getByTestId('forecast-sell-now-btn')
    expect(within(sellBtn).getByText('Sell')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-set-alert-btn')).getByText('Set Price Alert')).toBeTruthy()

    // Quiet 1-line Live Proof link triggers onOpenTrackRecord
    const liveProofLink = screen.getByTestId('forecast-live-proof-link')
    await within(liveProofLink).findByText(
      'Live Proof: 69% right across 26 checked 24h calls · View history →',
    )
    await fireEvent.press(liveProofLink)
    expect(onOpenTrackRecord).toHaveBeenCalledTimes(1)

    // Zero forbidden jargon on the main screen
    const treeJson = JSON.stringify(screen.toJSON())
    expect(
      treeJson.match(
        /\bBrier\b|\bECE\b|\bAUC\b|\bbps\b|1D-CNN|\bP25\b|\bP75\b|slippage|\bmint\b|Blink|45% Buys|60% Buys|exit plan|Liquidity isn't locked|\$1k sell cost|Amount to cash out|More Details|TapCheck/gi,
      ),
    ).toBeNull()
  })

  it('renders distinct plain verdicts for HOLD vs WAIT_NO_EDGE, STOP_LOSS_RISK, and non-critical safety cap', async () => {
    const base = buildAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      ensembleForecast: { ...base.ensembleForecast!, action: 'HOLD' },
    })
    const holdScreen = await wrapSafe(<ForecastScreen externalSelectedMint={SAMPLE_MINTS.JUP} />)
    expect((await holdScreen.findByTestId('forecast-verdict-text')).props.children).toBe(
      'Keep holding — upside stronger than drop risk',
    )
    expect(within(holdScreen.getByTestId('forecast-action-pill')).getByText('Hold')).toBeTruthy()

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      ensembleForecast: { ...base.ensembleForecast!, action: 'WAIT_NO_EDGE' },
    })
    const waitScreen = await wrapSafe(<ForecastScreen externalSelectedMint={SAMPLE_MINTS.JUP} />)
    expect((await waitScreen.findByTestId('forecast-verdict-text')).props.children).toBe(
      'No clear edge right now — wait & watch',
    )
    expect(within(waitScreen.getByTestId('forecast-action-pill')).getByText('Wait & watch')).toBeTruthy()

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      ensembleForecast: { ...base.ensembleForecast!, action: 'STOP_LOSS_RISK' },
    })
    const stopScreen = await wrapSafe(<ForecastScreen externalSelectedMint={SAMPLE_MINTS.JUP} />)
    expect((await stopScreen.findByTestId('forecast-verdict-text')).props.children).toBe(
      'High drop risk — consider selling now',
    )

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      ensembleForecast: {
        ...base.ensembleForecast!,
        action: 'SCALE_OUT',
        safetyCapApplied: true,
        safetyCapReason: 'insider supply risk',
      },
    })
    const cappedScreen = await wrapSafe(<ForecastScreen externalSelectedMint={SAMPLE_MINTS.JUP} />)
    expect((await cappedScreen.findByTestId('forecast-verdict-text')).props.children).toBe(
      'Drop risk rising — consider selling some',
    )
  })

  it('opens About & Model Proof modal on header info tap with 3-model breakdown, quantiles, Share, and Copy Solana Blink', async () => {
    const shareSpy = vi
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined })

    try {
      const screen = await wrapSafe(<ForecastScreen externalSelectedMint={SAMPLE_MINTS.JUP} />)
      await screen.findByTestId('forecast-hero-card')
      expect(screen.queryByTestId('forecast-about-proof-modal')).toBeNull()

      await fireEvent.press(screen.getByTestId('forecast-about-proof-btn'))
      const modal = screen.getByTestId('forecast-about-proof-modal')
      expect(modal).toBeTruthy()

      expect(within(modal).getByText('1D-CNN: 60.0%')).toBeTruthy()
      expect(within(modal).getByText('LightGBM: 64.0%')).toBeTruthy()
      expect(within(modal).getByText('Analogs: 62.0%')).toBeTruthy()
      expect(within(modal).getByText('4h 3%+ Dip: 24.0%')).toBeTruthy()
      expect(within(modal).getByText('12h 4%+ Dip: 40.0%')).toBeTruthy()
      expect(within(modal).getByText('24h 5%+ Dip: 62.0%')).toBeTruthy()
      expect(within(modal).getByText('24h 5%+ Rise: 35.0%')).toBeTruthy()
      expect(within(modal).getByText('Target 2: $1.80')).toBeTruthy()
      expect(within(modal).getByText('P25: -11.0% · P75: +2.0%')).toBeTruthy()
      expect(within(modal).getByTestId('about-proof-copy-blink-btn')).toBeTruthy()

      await fireEvent.press(within(modal).getByTestId('about-proof-share-btn'))
      expect(shareSpy).toHaveBeenCalledTimes(1)
      const shareArg = shareSpy.mock.calls[0]?.[0] as { message?: string; url?: string }
      const expectedShareUrl = `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SAMPLE_MINTS.JUP}`
      expect(shareArg.url).toBe(expectedShareUrl)
      expect(shareArg.message).toContain(expectedShareUrl)
      expect(shareArg.message).toContain('$JUP')
    } finally {
      shareSpy.mockRestore()
    }
  })
})
