import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import {
  CLASSIC_RADAR_TOKENS,
  computePocketRiskScore,
  type EnsembleExitForecast,
  type ExitReality,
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
import { computeExitLadderPlan, estimateSlippagePct } from '@/src/utils/exitPlanMath'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  searchTokens: vi.fn(),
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
  exitSlippagePct: -0.2,
  exitLossUsd: 2,
  priceImpactPct: 0.2,
  exit1kSlippagePct: -0.2,
  exit5kUsd: 4982.5,
  exit5kSlippagePct: -0.35,
  exit25kUsd: 24750,
  exit25kSlippagePct: -1.0,
}

const THIN_CLIFF_EXIT_REALITY: ExitReality = {
  available: true,
  tradeSizeUsd: 1000,
  exit1kUsd: 992,
  exitSlippagePct: -0.8,
  exitLossUsd: 8,
  priceImpactPct: 0.8,
  exit1kSlippagePct: -0.8,
  exit5kUsd: 4895,
  exit5kSlippagePct: -2.1,
  exit25kUsd: 22600,
  exit25kSlippagePct: -9.6,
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

describe('exitPlanMath', () => {
  it('interpolates slippage accurately across 0, $1k, $5k, and $25k anchors', () => {
    expect(estimateSlippagePct(0, THIN_CLIFF_EXIT_REALITY)).toBe(0)
    expect(estimateSlippagePct(500, THIN_CLIFF_EXIT_REALITY)).toBe(0.4)
    expect(estimateSlippagePct(1000, THIN_CLIFF_EXIT_REALITY)).toBe(0.8)
    expect(estimateSlippagePct(3000, THIN_CLIFF_EXIT_REALITY)).toBe(1.45)
    expect(estimateSlippagePct(5000, THIN_CLIFF_EXIT_REALITY)).toBe(2.1)
    expect(estimateSlippagePct(25000, THIN_CLIFF_EXIT_REALITY)).toBe(9.6)
    expect(estimateSlippagePct(5000, null)).toBe(0)
  })

  it('computes underwater (-20%) HOLD plan without House-Money or round-trip alert', () => {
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

    expect(plan.houseMoney.inProfit).toBe(false)
    expect(plan.houseMoney.initialsRecoverySellPct).toBeNull()
    expect(plan.houseMoney.headline).toBeNull()
    expect(plan.tranches.map((t) => t.sellPct)).toEqual([0, 60, 40])
    expect(plan.tranches[0].netUsd).toBe(0)
    expect(plan.roundTripAlert.active).toBe(false)
    expect(plan.clipSplit.recommended).toBe(false)
  })

  it('computes +50% profit House-Money recovery (67% sell) and trailing stop floor', () => {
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

    expect(plan.houseMoney.inProfit).toBe(true)
    expect(plan.houseMoney.unrealizedPnlPct).toBe(50)
    expect(plan.houseMoney.initialsRecoverySellPct).toBe(67)
    expect(plan.houseMoney.remainingRunnerPct).toBe(33)
    expect(plan.houseMoney.remainingRunnerUsd).toBe(330)
    expect(plan.houseMoney.headline).toContain('Sell 67% to pull initials')
    // Trailing stop raised from $1.35 to entry * 1.15 = $1.15 -> max(1.35, 1.15) = 1.35
    expect(plan.stopPriceUsd).toBe(1.35)
    expect(plan.roundTripAlert.active).toBe(true)
    expect(plan.roundTripAlert.severity).toBe('warn')
  })

  it('computes 2x profit House-Money (50/30/20), trailing stop floor, and danger round-trip alert', () => {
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

    expect(plan.houseMoney.inProfit).toBe(true)
    expect(plan.houseMoney.initialsRecoverySellPct).toBe(50)
    expect(plan.houseMoney.remainingRunnerPct).toBe(50)
    expect(plan.houseMoney.remainingRunnerUsd).toBe(2500)
    expect(plan.tranches.map((t) => t.sellPct)).toEqual([50, 30, 20])
    expect(plan.stopPriceUsd).toBe(1.25) // raised from 1.10 to min(1.25, 2.0 * 0.985)
    expect(plan.roundTripAlert.active).toBe(true)
    expect(plan.roundTripAlert.severity).toBe('danger')
    expect(plan.roundTripAlert.message).toContain('Round-trip risk')
  })

  it('enforces 80/15/5 safety-cap allocation when safetyCapApplied is true', () => {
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

    expect(plan.tranches.map((t) => t.sellPct)).toEqual([80, 15, 5])
    expect(plan.roundTripAlert.active).toBe(true)
    expect(plan.roundTripAlert.severity).toBe('danger')
  })

  it('detects thin-liquidity slippage cliff (>= 2x) and single-shot >= 2% impact', () => {
    const cliffPlan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.5,
      positionUsd: 5000,
      forecast: makeForecast(),
      exitReality: THIN_CLIFF_EXIT_REALITY, // 0.8% @1k vs 2.1% @5k (>= 2x)
    })

    expect(cliffPlan.clipSplit.recommended).toBe(true)
    expect(cliffPlan.clipSplit.hasSlippageCliff).toBe(true)
    expect(cliffPlan.clipSplit.clipsCount).toBe(5)
    expect(cliffPlan.clipSplit.perClipUsd).toBe(1000)
    expect(cliffPlan.clipSplit.estimatedSavingsUsd).toBe(65)
    expect(cliffPlan.clipSplit.message).toContain('split into 5 clips of $1,000')

    const singleShotHighPlan = computeExitLadderPlan({
      currentPriceUsd: 1.5,
      entryPriceUsd: 1.5,
      positionUsd: 1000,
      forecast: makeForecast(),
      exitReality: {
        ...DEEP_EXIT_REALITY,
        exit1kSlippagePct: -2.4,
        exit5kSlippagePct: -3.0, // < 2x cliff, but single-shot >= 2%
      },
    })

    expect(singleShotHighPlan.clipSplit.recommended).toBe(true)
    expect(singleShotHighPlan.clipSplit.hasSlippageCliff).toBe(false)
    expect(singleShotHighPlan.clipSplit.clipsCount).toBe(3)
    expect(singleShotHighPlan.clipSplit.message).toContain('split into 3 clips')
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
          exit1kSlippagePct={-0.3}
          onTargetPriceChange={onTargetPriceChange}
        />,
      )

      expect(screen.getByTestId('chart-entry-line')).toBeTruthy()
      const entryLabel = screen.getByTestId('chart-entry-label')
      expect(within(entryLabel).getByText('Entry $0.6000')).toBeTruthy()
      expect(screen.getByText('● Live · ○ Target · ┈ Entry')).toBeTruthy()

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
        exit1kSlippagePct={-0.3}
        onTargetPriceChange={vi.fn()}
      />,
    )

    expect(nearEvenScreen.queryByTestId('chart-entry-line')).toBeNull()
    expect(nearEvenScreen.queryByTestId('chart-entry-label')).toBeNull()
    expect(nearEvenScreen.getByText('● Live · ○ Target')).toBeTruthy()

    const extremeEntryScreen = await wrapSafe(
      <DraggableTargetChart
        symbol="JUP"
        candles={SAMPLE_CANDLES}
        currentPriceUsd={1.2}
        targetPriceUsd={1.32}
        entryPriceUsd={0.05}
        exit1kSlippagePct={-0.3}
        onTargetPriceChange={vi.fn()}
      />,
    )

    const label = extremeEntryScreen.getByTestId('chart-entry-label')
    const topStyle = (label.props.style as { top?: number }[]).find((s) => s?.top !== undefined)
    expect(topStyle?.top).toBeGreaterThanOrEqual(16)
    expect(topStyle?.top).toBeLessThanOrEqual(178)
    expect(JSON.stringify(extremeEntryScreen.toJSON())).not.toContain('NaN')
  })
})

describe('ForecastScreen Entry Cushion, Exit Ladder & Share Blink', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await AsyncStorage.clear()
    mocks.getTokenAudit.mockResolvedValue(buildAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
    mocks.getSolanaRadar.mockResolvedValue({
      updatedAt: '2026-12-10T06:00:00.000Z',
      source: 'coingecko_pro',
      items: [...CLASSIC_RADAR_TOKENS],
    })
  })

  it('renders Entry line on chart, House-Money Exit Ladder, $5k clip-split advice, and shares Solana Action Blink', async () => {
    const shareSpy = vi
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined })

    try {
      const screen = await wrapSafe(<ForecastScreen />)
      await screen.findByTestId('forecast-exit-ladder')

      // Initially Even -> no Entry line or House-Money banner
      expect(screen.queryByTestId('chart-entry-label')).toBeNull()
      expect(screen.queryByTestId('exit-ladder-house-money')).toBeNull()

      // Select 2x preset -> entry = $0.75 -> Entry line + House-Money + Round-Trip Alert appear
      await fireEvent.press(screen.getByTestId('pos-preset-2x'))
      expect(screen.getByTestId('chart-entry-label')).toBeTruthy()
      expect(
        within(screen.getByTestId('chart-entry-label')).getByText('Entry $0.7500'),
      ).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-house-money')).toBeTruthy()
      expect(
        within(screen.getByTestId('exit-ladder-house-money')).getByText(
          /Up \+100% · Sell 50% to pull initials, ride 50% risk-free/,
        ),
      ).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-roundtrip-alert')).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-row-now')).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-row-tp1')).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-row-tp2')).toBeTruthy()
      expect(screen.getByTestId('exit-ladder-row-stop')).toBeTruthy()

      // Switch Exit Ladder position size to $5k -> thin-pool cliff clip-split appears
      await fireEvent.press(screen.getByTestId('ladder-size-5k'))
      const clipSplit = screen.getByTestId('exit-ladder-clip-split')
      expect(within(clipSplit).getByText(/Thin pool: split into 5 clips of \$1,000/)).toBeTruthy()
      expect(within(screen.getByTestId('exit-ladder-row-now')).getByText('Est. $2,468')).toBeTruthy()

      // Press Share Blink button -> calls Share.share with Blink Actions URL
      await fireEvent.press(screen.getByTestId('forecast-share-blink-btn'))
      expect(shareSpy).toHaveBeenCalledTimes(1)
      const shareArg = shareSpy.mock.calls[0]?.[0] as { message?: string; url?: string }
      const expectedBlinkUrl = `https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/${SAMPLE_MINTS.JUP}`
      expect(shareArg.url).toBe(expectedBlinkUrl)
      expect(shareArg.message).toContain(expectedBlinkUrl)
      expect(shareArg.message).toContain('$JUP')
    } finally {
      shareSpy.mockRestore()
    }
  })
})
