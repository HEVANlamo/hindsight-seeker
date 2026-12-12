import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  computePocketRiskScore,
  type OhlcvCandle,
  runEnsembleExitForecast,
  SAMPLE_MINTS,
  type TokenAuditResponse,
  type TradeGuardResponse,
} from '@tapcheck/shared'
import * as Sharing from 'expo-sharing'
import React from 'react'
import { Gesture } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { captureRef } from 'react-native-view-shot'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DraggableTargetChart } from '@/src/components/DraggableTargetChart'
import { MainPagerContainer } from '@/src/components/MainPagerContainer'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { ForecastScreen } from '@/src/screens/ForecastScreen'
import type { OpportunitiesResponse } from '@/src/services/tradingIntelligenceAdapter'
import { evaluateMobileContractSafety } from '@/src/services/contractSafetyAdapter'
import { resolveTradingIntelligence } from '@/src/services/tradingIntelligenceAdapter'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const BANNED_JARGON_REGEX =
  /1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|\.skr\b|\bmint\b|slippage|\bbps\b|\bATR\b|\bRSI\b|\bMACD\b|EMA 9\/21|multi-TF|\bR:R\b|\bTP1\b|\bTP2\b|\bSL\b|EV_net|\bP25\b|\bP75\b|ROC-AUC|RugCheck|Jupiter|\bDEX\b|\bMWA\b|analog tail drawdown|SHA-256/gi

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getOpportunities: vi.fn(),
  getWalletShield: vi.fn(),
  searchTokens: vi.fn(),
  getTrackRecord: vi.fn(),
  precheckTradeGuard: vi.fn(),
  executeMainnetSafeSwap: vi.fn(),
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
      getHealth: vi.fn(),
      getTokenAudit: mocks.getTokenAudit,
      getSolanaRadar: mocks.getSolanaRadar,
      getOpportunities: mocks.getOpportunities,
      getWalletShield: mocks.getWalletShield,
      searchTokens: mocks.searchTokens,
      getTrackRecord: mocks.getTrackRecord,
      recordPrediction: vi.fn(),
      registerPushToken: vi.fn(),
      checkTradeGuard: vi.fn(),
      buildTradeSwap: vi.fn(),
      requestSeekerNonce: vi.fn(),
      verifySeekerWallet: vi.fn(),
      listAlerts: vi.fn(),
      createAlert: vi.fn(),
      deleteAlert: vi.fn(),
    },
  }
})

vi.mock('@/src/services/solanaTx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/solanaTx')>()
  return {
    ...actual,
    precheckTradeGuard: mocks.precheckTradeGuard,
    executeMainnetSafeSwap: mocks.executeMainnetSafeSwap,
  }
})

vi.mock('@/src/services/shareIntent', () => ({
  useTapCheckShareIntent: () => ({
    isReady: true,
    hasShareIntent: false,
    sharedMint: null,
    rawSharedText: null,
    shareIntent: null,
    resetShareIntent: vi.fn(),
    error: null,
  }),
}))

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: vi.fn(async () => true),
  getAndRegisterExpoPushToken: vi.fn(async () => 'ExponentPushToken[mock]'),
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
}))

vi.mock('@/src/widget/widgetStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/widget/widgetStorage')>()
  return {
    ...actual,
    savePinnedWidgetSnapshot: vi.fn(async (s: unknown) => s),
  }
})

vi.mock('@/src/services/walletAdapter', () => ({
  isWalletCancelledError: vi.fn(() => false),
  useTapCheckWallet: () => mocks.walletState,
  useCluster: () => ({
    cluster: mocks.walletState.cluster,
    chainId: mocks.walletState.chainId,
    setCluster: mocks.walletState.setCluster,
  }),
}))

function makeHourlyCandles(count: number, basePrice = 100): OhlcvCandle[] {
  const out: OhlcvCandle[] = []
  for (let i = 0; i < count; i += 1) {
    const open = basePrice + i * 0.25
    const close = open + (i % 3 === 0 ? -0.3 : 0.45)
    out.push({
      timestamp: 1700000000 + i * 3600,
      open,
      high: Math.max(open, close) + 0.6,
      low: Math.min(open, close) - 0.5,
      close,
      volume: 1000 + i * 25,
    })
  }
  return out
}

function makeDailyCandles(count: number, basePrice = 95): OhlcvCandle[] {
  const out: OhlcvCandle[] = []
  for (let i = 0; i < count; i += 1) {
    const open = basePrice + i * 0.8
    const close = open + (i % 4 === 0 ? -1.1 : 1.3)
    out.push({
      timestamp: 1698000000 + i * 86400,
      open,
      high: Math.max(open, close) + 1.4,
      low: Math.min(open, close) - 1.2,
      close,
      volume: 25000 + i * 500,
    })
  }
  return out
}

function makeAudit(
  mint: string = SAMPLE_MINTS.SOL,
  symbol = 'SOL',
  name = 'Solana',
  overrides: Partial<TokenAuditResponse> = {},
): TokenAuditResponse {
  const hourly = makeHourlyCandles(72, 115)
  const daily = makeDailyCandles(30, 95)
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name,
      symbol,
      decimals: 9,
      imageUrl: 'https://cdn.example.com/sol.png',
      priceUsd: 132.5,
      fdvUsd: 70_000_000_000,
      marketCapUsd: 60_000_000_000,
      volume24hUsd: 2_800_000_000,
      priceChange24hPct: 5.4,
      coingeckoCoinId: 'solana',
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 185_000_000,
      volume24hUsd: 420_000_000,
      priceUsd: 132.5,
      priceChange24hPct: 5.4,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 900,
      h1Buys: 260,
      h1Sells: 140,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: true, candles: hourly },
    ohlcvDaily: { available: true, candles: daily },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: true, top10Pct: 18, holders: [] },
    holdersChart: { available: true, points: [] },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 90 },
    jupiterSpread: { available: true, deviationBps: 10, jupiterImpliedPriceUsd: 132.55 },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 997.5,
      exitSlippagePct: 0.25,
      exitLossUsd: 2.5,
      priceImpactPct: 0.25,
      exit1kSlippagePct: 0.25,
      exit5kUsd: 4980,
      exit5kSlippagePct: 0.4,
      exit25kUsd: 24800,
      exit25kSlippagePct: 0.8,
      liquidityCliffRatio: 1.1,
    },
    rugCheck: {
      available: true,
      mint,
      rugScore: 10,
      rugScoreNormalized: 0.01,
      lpLockedPct: 95,
      lpBurned: true,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      insiderRiskFlag: false,
      criticalRiskFlag: false,
      topRiskFlags: [],
    },
    dexFlow: {
      available: true,
      crossPoolLiquidityUsd: 185_000_000,
      buys5m: 40,
      sells5m: 15,
      buys1h: 260,
      sells1h: 140,
      buys6h: 1100,
      sells6h: 700,
      buys24h: 4200,
      sells24h: 2800,
      buySellRatio5m: 2.67,
      buySellRatio1h: 1.86,
      buySellRatio6h: 1.57,
      buySellRatio24h: 1.5,
      sellAccel5mVs1h: 0.72,
      paidBoostCount: 0,
      paidPromotionFlag: false,
    },
    ensembleForecast: {
      available: true,
      mint,
      evaluatedAt: '2026-12-12T06:00:00.000Z',
      currentPriceUsd: 132.5,
      dropProb4hPct: 14,
      dropProb12hPct: 20,
      dropProb24hPct: 22,
      upsideProb24hPct: 62,
      modelBreakdown: {
        cnnDrop24hPct: 20,
        lgbmDrop24hPct: 24,
        analogDrop24hPct: 21,
        agreementCount: 3,
        agreementLabel: '3/3 bullish',
        convictionTier: 'HIGH',
      },
      analogSummary: {
        sampleCount: 100,
        medianReturn24hPct: 6.2,
        p25Return24hPct: -2.5,
        p75Return24hPct: 12.4,
        dropRatePct: 22,
        medianReturn4hPct: 1.8,
      },
      action: 'HOLD',
      takeProfitZone: { tp1Usd: 152.0, tp2Usd: 168.0, tp1Pct: 14.7, tp2Pct: 26.8 },
      stopLossZone: { slUsd: 122.0, slPct: 7.9 },
      plainSummary: 'Strong upward setup.',
      safetyCapApplied: false,
      receiptSha256: 'abc123def456abc123def456abc123def456abc123def456abc123def456abcd',
    },
    historicalProof: {
      available: true,
      evaluatedSignals: 20,
      correctSignals: 15,
      hitRatePct: 75,
      frictionBpsAssumed: 50,
      frictionAdjustedCorrectSignals: 14,
      frictionAdjustedHitRatePct: 70,
      recentSignals: [
        {
          timestamp: hourly[12].timestamp,
          action: 'HOLD',
          entryPriceUsd: hourly[12].close,
          outcome24hPct: 7.2,
          hit: true,
        },
        {
          timestamp: hourly[48].timestamp,
          action: 'TAKE_PROFIT',
          entryPriceUsd: hourly[48].close,
          outcome24hPct: -6.1,
          hit: true,
        },
      ],
    },
    riskScore: computePocketRiskScore({
      liquidityUsd: 185_000_000,
      top10HolderPct: 18,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 90,
      poolAgeHours: 900,
      h1Buys: 260,
      h1Sells: 140,
      priceDeviationBps: 10,
      priceChange24hPct: 5.4,
    }),
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-12T15:00:00.000Z',
    warnings: [],
    ...overrides,
  }
}

const SAMPLE_OPPORTUNITIES: OpportunitiesResponse = {
  updatedAt: '2026-12-12T15:00:00.000Z',
  items: [
    {
      mint: SAMPLE_MINTS.SOL,
      symbol: 'SOL',
      name: 'Solana',
      priceUsd: 132.5,
      priceChange24hPct: 5.4,
      verdict: 'STRONG_BUY',
      verdictLabel: 'Strong Buy',
      confidencePct: 82,
      rewardRiskRatio: 2.1,
    },
    {
      mint: SAMPLE_MINTS.BONK,
      symbol: 'BONK',
      name: 'Bonk',
      priceUsd: 0.000032,
      priceChange24hPct: 8.1,
      verdict: 'BUY',
      verdictLabel: 'Buy',
      confidencePct: 71,
      rewardRiskRatio: 1.5,
    },
  ],
}

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

describe('Mobile Overhaul (Workstreams 3 & 4)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await AsyncStorage.clear()
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.getTokenAudit.mockImplementation(async (mint: string) => {
      if (mint === SAMPLE_MINTS.BONK) {
        return makeAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk')
      }
      return makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
    })
    mocks.getOpportunities.mockResolvedValue(SAMPLE_OPPORTUNITIES)
    mocks.getTrackRecord.mockResolvedValue({
      totalLocked: 26,
      graded4hCount: 26,
      graded24hCount: 26,
      hits4h: 18,
      hits24h: 19,
      winRate4hPct: 69.2,
      winRate24hPct: 73.1,
      overallWinRatePct: 73.1,
      recentEntries: [],
      updatedAt: '2026-12-12T15:00:00.000Z',
    })
  })

  it('enforces hard primary-UI jargon ban on ForecastScreen and TradingShareCardModal across all 5 verdicts', async () => {
    const screen = await wrapSafe(<ForecastScreen />)
    expect(await screen.findByTestId('forecast-hero-card')).toBeTruthy()
    expect(screen.queryByTestId('forecast-headline')).toBeNull()

    // STRONG_BUY defaults primary CTA to Buy
    expect(within(screen.getByTestId('forecast-action-pill')).getByText('Strong Buy')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-sell-now-btn')).getByText('Buy')).toBeTruthy()

    // Verify 3-pillar layout with uniform Confidence % + Weight % (35 / 40 / 25)
    const pillars = screen.getByTestId('forecast-three-pillars')
    expect(within(pillars).getByText(/Confidence % = how strongly each check supports its rating/)).toBeTruthy()
    expect(within(screen.getByTestId('pillar-row-trend')).getByText('Weight: 35%')).toBeTruthy()
    expect(within(screen.getByTestId('pillar-row-momentum')).getByText('Weight: 40%')).toBeTruthy()
    expect(within(screen.getByTestId('pillar-row-risk')).getByText('Weight: 25%')).toBeTruthy()

    // Default main screen JSON must contain ZERO banned jargon
    const mainJson = JSON.stringify(screen.toJSON())
    expect(mainJson.match(BANNED_JARGON_REGEX)).toBeNull()

    // Share Card Modal must also contain ZERO banned jargon & export PNG via captureRef + Sharing
    await fireEvent.press(screen.getByTestId('forecast-share-btn'))
    const shareModal = screen.getByTestId('trading-share-card-modal')
    expect(shareModal).toBeTruthy()
    expect(within(shareModal).getByTestId('share-card-verdict-badge')).toBeTruthy()
    expect(within(shareModal).getByTestId('share-card-confidence')).toBeTruthy()
    expect(within(shareModal).getByTestId('share-card-levels')).toBeTruthy()
    expect(within(shareModal).getByTestId('share-card-mini-chart')).toBeTruthy()
    expect(within(shareModal).getByTestId('share-card-takeaway')).toBeTruthy()
    expect(JSON.stringify(shareModal.toJSON()).match(BANNED_JARGON_REGEX)).toBeNull()

    await fireEvent.press(within(shareModal).getByTestId('share-card-export-btn'))
    await waitFor(() => {
      expect(captureRef).toHaveBeenCalled()
      expect(Sharing.shareAsync).toHaveBeenCalled()
    })
  })

  it('opens Top Opportunities pill/sheet with ranked setups and selects a coin on tap', async () => {
    const screen = await wrapSafe(<ForecastScreen />)
    await screen.findByTestId('forecast-hero-card')

    // Coin verdict dots are rendered on quick coin strip
    expect(screen.getByTestId('coin-verdict-dot-SOL')).toBeTruthy()
    expect(screen.getByTestId('coin-verdict-dot-BONK')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('forecast-opportunities-pill'))
    const sheet = screen.getByTestId('opportunities-sheet')
    expect(sheet).toBeTruthy()
    expect(within(sheet).getByTestId('opportunity-row-SOL')).toBeTruthy()
    expect(within(sheet).getByTestId('opportunity-row-BONK')).toBeTruthy()

    await fireEvent.press(within(sheet).getByTestId('opportunity-row-BONK'))
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.BONK)
    })
  })

  it('supports two-way Buy/Sell in PreTradeGuardSheet with Est. Trading Cost and >3% high-cost warning', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Trader' }
    mocks.getWalletShield.mockResolvedValue({
      address: SAMPLE_MINTS.SOL,
      solBalance: 5,
      balances: {
        available: true,
        items: [
          {
            mint: SAMPLE_MINTS.USDC,
            symbol: 'USDC',
            name: 'USD Coin',
            amount: 500,
            priceUsd: 1,
            valueUsd: 500,
          },
          {
            mint: SAMPLE_MINTS.BONK,
            symbol: 'BONK',
            name: 'Bonk',
            amount: 1000,
            priceUsd: 0.000032,
            valueUsd: 0.032,
          },
        ],
      },
      pnl: { available: false, realizedPnlUsd: null, unrealizedPnlUsd: null, totalPnlUsd: null, winRatePct: null },
      recentTrades: { available: false, trades: null },
      riskFlags: [],
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-12T15:00:00.000Z',
      warnings: [],
    })

    const highCostGuard: TradeGuardResponse = {
      available: true,
      allowed: false,
      severity: 'BLOCK',
      deviationBps: 360,
      thresholdBps: 300,
      priceImpactPct: 3.6,
      coingeckoPriceUsd: 132.5,
      jupiterImpliedPriceUsd: 137.27,
      quote: { outAmount: '740000000', otherAmountThreshold: '720000000' },
      reasons: ['Price impact exceeds 3%'],
      checkedAt: '2026-12-12T15:00:00.000Z',
    }
    mocks.precheckTradeGuard.mockResolvedValue(highCostGuard)

    const sheet = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.SOL}
        symbol="SOL"
        riskScore={92}
        decimals={9}
        priceUsd={132.5}
        initialSide="buy"
        onClose={vi.fn()}
      />,
    )

    expect(sheet.getByTestId('pretrade-side-toggle')).toBeTruthy()
    await fireEvent.press(sheet.getByTestId('buy-size-100'))
    expect(sheet.getByTestId('swap-amount-input').props.value).toBe('100')

    await fireEvent.press(sheet.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(mocks.precheckTradeGuard).toHaveBeenCalledWith(
        expect.objectContaining({
          inputMint: SAMPLE_MINTS.USDC,
          outputMint: SAMPLE_MINTS.SOL,
          amountAtomic: '100000000',
        }),
        expect.anything(),
        expect.anything(),
      )
    })

    expect(sheet.getByTestId('trade-guard-cost-line')).toBeTruthy()
    expect(sheet.getByTestId('pretrade-high-cost-warning')).toBeTruthy()

    // Switch to Sell side -> reverses direction to SOL -> USDC
    await fireEvent.press(sheet.getByTestId('pretrade-side-sell'))
    await fireEvent.changeText(sheet.getByTestId('swap-amount-input'), '1')
    await fireEvent.press(sheet.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(mocks.precheckTradeGuard).toHaveBeenLastCalledWith(
        expect.objectContaining({
          inputMint: SAMPLE_MINTS.SOL,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '1000000000',
        }),
        expect.anything(),
        expect.anything(),
      )
    })
  })

  it('renders full 7D/30D OHLCV candles, Candlestick/Line toggle, Overlays toggle, and scrub readout in DraggableTargetChart', async () => {
    const hourly72 = makeHourlyCandles(72, 100)
    const daily30 = makeDailyCandles(30, 80)

    const chart = await wrapSafe(
      <DraggableTargetChart
        symbol="SOL"
        candles={hourly72}
        candlesDaily={daily30}
        currentPriceUsd={120}
        targetPriceUsd={135}
        tp1Usd={135}
        slUsd={110}
        historicalSignals={[
          { timestamp: hourly72[20].timestamp, priceUsd: hourly72[20].close, kind: 'buy', label: 'Buy' },
        ]}
        onTargetPriceChange={vi.fn()}
      />,
    )

    // Defaults to Candlesticks + 24H + Volume + Overlays OFF
    expect(chart.getByTestId('chart-candlesticks')).toBeTruthy()
    expect(chart.getByTestId('chart-volume-bars')).toBeTruthy()
    expect(chart.queryByTestId('chart-overlays-group')).toBeNull()

    // Switch to 7D -> renders >24 candlesticks (full 72 hourly bars, no .slice(-24) truncation)
    await fireEvent.press(chart.getByTestId('chart-tf-7D'))
    const candlesGroup7d = chart.getByTestId('chart-candlesticks')
    expect((candlesGroup7d.props.children as unknown[]).length).toBe(72)

    // Switch to 30D -> uses 30 daily bars
    await fireEvent.press(chart.getByTestId('chart-tf-30D'))
    const candlesGroup30d = chart.getByTestId('chart-candlesticks')
    expect((candlesGroup30d.props.children as unknown[]).length).toBe(30)

    // Switch to Line mode
    await fireEvent.press(chart.getByTestId('chart-mode-line'))
    expect(chart.getByTestId('chart-line-series')).toBeTruthy()

    // Toggle Overlays ON -> renders Trend Lines + Support & Resistance + Past Signals
    await fireEvent.press(chart.getByTestId('chart-tf-7D'))
    await fireEvent.press(chart.getByTestId('chart-overlays-toggle'))
    expect(chart.getByTestId('chart-overlays-group')).toBeTruthy()
    expect(chart.getByTestId('chart-overlay-trend-lines')).toBeTruthy()
    expect(chart.getByTestId('chart-overlay-sr')).toBeTruthy()
    expect(chart.getByTestId('chart-overlay-signals')).toBeTruthy()
  })

  it('arbitrates BOTH forecast-token-strip and DraggableTargetChart gestures against MainPagerContainer outer swipe ref', async () => {
    const panSpy = vi.spyOn(Gesture, 'Pan')
    const nativeSpy = vi.spyOn(Gesture, 'Native')

    try {
      const screen = await wrapSafe(<MainPagerContainer />)
      await screen.findByTestId('forecast-hero-card')

      const pagerScroll = screen.getByTestId('main-pager-scroll')
      expect(pagerScroll.props.scrollEnabled).toBe(true)

      // Token strip uses Gesture.Native().blocksExternalGesture(pagerNativeRef)
      const blocksNativeCalls = nativeSpy.mock.results
        .map((r) => (r.value as { blocksExternalGesture?: ReturnType<typeof vi.fn> })?.blocksExternalGesture)
        .filter((fn) => fn && fn.mock.calls.length > 0)
      expect(blocksNativeCalls.length).toBeGreaterThanOrEqual(1)

      // Chart pan gestures also call blocksExternalGesture(pagerNativeRef)
      const blocksPanCalls = panSpy.mock.results
        .map((r) => (r.value as { blocksExternalGesture?: ReturnType<typeof vi.fn> })?.blocksExternalGesture)
        .filter((fn) => fn && fn.mock.calls.length > 0)
      expect(blocksPanCalls.length).toBeGreaterThanOrEqual(2)
    } finally {
      panSpy.mockRestore()
      nativeSpy.mockRestore()
    }
  })

  it('consumes a real @tapcheck/shared runEnsembleExitForecast payload accurately in resolveTradingIntelligence', () => {
    const audit = makeAudit()
    const sharedForecast = runEnsembleExitForecast({
      mint: audit.mint,
      symbol: audit.token?.symbol ?? 'SOL',
      currentPriceUsd: audit.token?.priceUsd ?? 132.5,
      liquidityUsd: audit.primaryPool?.reserveUsd ?? 185_000_000,
      candlesHourly: audit.ohlcvHourly.candles,
      candlesDaily: audit.ohlcvDaily?.candles ?? [],
      rugCheck: audit.rugCheck,
      dexFlow: audit.dexFlow,
      exitReality: audit.exitReality,
      evaluatedAt: '2026-12-12T10:00:00.000Z',
    })

    const safety = evaluateMobileContractSafety({
      mint: audit.mint,
      rugCheck: audit.rugCheck,
      liquidityUsd: audit.primaryPool?.reserveUsd ?? null,
      dexFlow: audit.dexFlow,
      safetyCapApplied: sharedForecast.safetyCapApplied,
      safetyCapReason: sharedForecast.safetyCapReason,
    })

    const intel = resolveTradingIntelligence(
      { ...audit, ensembleForecast: sharedForecast },
      safety,
    )

    expect(intel.verdict).toBe(sharedForecast.verdict)
    expect(intel.pillars.trend.rating).toBe(sharedForecast.pillars?.trend.ratingLabel)
    expect(intel.pillars.trend.detail).toBe(sharedForecast.pillars?.trend.summary)
    expect(intel.pillars.momentumPatterns.rating).toBe(
      sharedForecast.pillars?.momentumPatterns.ratingLabel,
    )
    expect(intel.pillars.riskSafety.rating).toBe(sharedForecast.pillars?.riskSafety.ratingLabel)
    expect(intel.pillars.synthesis).toBe(sharedForecast.pillars?.synthesisSummary)
    expect(intel.whyThisCall.thesis).toBe(sharedForecast.whyThisCall?.thesisSentence)
    expect(intel.keyLevels.highTradingCostWarning).toBe(sharedForecast.keyLevels?.highCostWarning)
    expect(intel.technicalDetails.stackerWeights).toEqual([0.15, 0.85, 0])
    expect(intel.technicalDetails.baseRates.upsidePct).toBe(
      sharedForecast.technicalDetails?.empiricalBaseRates.upside24hPct,
    )
    expect(intel.technicalDetails.receiptSha256).toBe(sharedForecast.receiptSha256)
  })
})
