import AsyncStorage from '@react-native-async-storage/async-storage'
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { computePocketRiskScore, SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForecastScreen } from '@/src/screens/ForecastScreen'
import { saveCachedTokenAudit } from '@/src/services/auditCache'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getWalletShield: vi.fn(),
  searchTokens: vi.fn(),
  walletState: {
    cluster: 'mainnet-beta' as 'devnet' | 'mainnet-beta',
    chainId: 'solana:mainnet' as 'solana:devnet' | 'solana:mainnet',
    setCluster: vi.fn(),
    activeTransport: 'seeker' as 'seeker' | 'mwa' | null,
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
      getWalletShield: mocks.getWalletShield,
      searchTokens: mocks.searchTokens,
      getTrackRecord: vi.fn(),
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

function buildAudit(overrides: Partial<TokenAuditResponse> = {}): TokenAuditResponse {
  const mint = SAMPLE_MINTS.SOL
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name: 'Solana',
      symbol: 'SOL',
      decimals: 9,
      imageUrl: null,
      priceUsd: 118.4,
      fdvUsd: 65_000_000_000,
      marketCapUsd: 55_000_000_000,
      volume24hUsd: 2_400_000_000,
      priceChange24hPct: 4.25,
      coingeckoCoinId: 'solana',
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: 'SOL / USDC',
      dexId: 'raydium',
      reserveUsd: 185_000_000,
      volume24hUsd: 420_000_000,
      priceUsd: 118.4,
      priceChange24hPct: 4.25,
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
        { timestamp: 1700000000, open: 114, high: 116, low: 113, close: 115, volume: 1200 },
        { timestamp: 1700003600, open: 115, high: 118, low: 114, close: 117, volume: 1500 },
        { timestamp: 1700007200, open: 117, high: 119, low: 116, close: 118.4, volume: 1800 },
      ],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: true, top10Pct: 18.4, holders: [] },
    holdersChart: { available: true, points: [] },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 86 },
    jupiterSpread: { available: true, deviationBps: 14, jupiterImpliedPriceUsd: 118.5 },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 994.2,
      exitSlippagePct: 0.58,
      exitLossUsd: 5.8,
      priceImpactPct: 0.04,
      exit1kSlippagePct: 0.58,
      exit5kUsd: 4965.0,
      exit5kSlippagePct: 0.7,
      exit25kUsd: 24725.0,
      exit25kSlippagePct: 1.1,
      liquidityCliffRatio: 1.21,
    },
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
      paidBoostCount: 2,
      paidPromotionFlag: false,
    },
    ensembleForecast: {
      available: true,
      mint,
      evaluatedAt: '2026-12-10T06:00:00.000Z',
      currentPriceUsd: 118.4,
      dropProb4hPct: 28,
      dropProb12hPct: 44,
      dropProb24hPct: 68,
      upsideProb24hPct: 31,
      modelBreakdown: {
        cnnDrop24hPct: 65,
        lgbmDrop24hPct: 71,
        analogDrop24hPct: 66,
        agreementCount: 3,
        agreementLabel: '3/3 signals warn of downside',
        convictionTier: 'HIGH',
      },
      analogSummary: {
        sampleCount: 50,
        medianReturn24hPct: -6.4,
        p25Return24hPct: -12.1,
        p75Return24hPct: 1.8,
        dropRatePct: 68,
        medianReturn4hPct: -2.1,
      },
      action: 'TAKE_PROFIT',
      takeProfitZone: { tp1Usd: 127.87, tp2Usd: 134.98, tp1Pct: 8, tp2Pct: 14 },
      stopLossZone: { slUsd: 111.3, slPct: 6 },
      plainSummary: 'Strong zone to lock in profit (68% pullback risk in 24h) around $127.87.',
      safetyCapApplied: false,
      receiptSha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    },
    historicalProof: { available: true, evaluatedSignals: 20, correctSignals: 15, hitRatePct: 75, recentSignals: [] },
    riskScore: computePocketRiskScore({
      liquidityUsd: 1_500_000,
      top10HolderPct: 18.4,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 86,
      poolAgeHours: 800,
      h1Buys: 210,
      h1Sells: 140,
      priceDeviationBps: 14,
      priceChange24hPct: 4.25,
    }),
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-10T06:00:00.000Z',
    warnings: [],
    ...overrides,
  }
}

function renderForecast() {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
      <ForecastScreen />
    </SafeAreaProvider>,
  )
}

describe('Step 4 mobile ForecastScreen honest states', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await AsyncStorage.clear()
  })

  it('missing quote: shows "Can\'t check right now" + Retry, no Pending/number, keeps Sell openable', async () => {
    const missingQuote = buildAudit({
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'quote_pending',
      },
    })
    mocks.getTokenAudit.mockResolvedValueOnce(missingQuote).mockResolvedValueOnce(buildAudit())

    const screen = await renderForecast()
    await waitFor(() =>
      expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe(
        "Can't check right now",
      ),
    )

    expect(screen.queryByText(/Pending|Quote pending/i)).toBeNull()
    const retryBtn = screen.getByTestId('forecast-quote-retry-btn')
    expect(retryBtn).toBeTruthy()
    expect(screen.getByTestId('forecast-sell-now-btn').props.accessibilityState?.disabled).not.toBe(true)

    await fireEvent.press(retryBtn)
    await waitFor(() =>
      expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe('~$994'),
    )
    expect(mocks.getTokenAudit).toHaveBeenCalledTimes(2)
  })

  it('old/offline cached data: shows bare "Old data" chip, hides confident dollars, no timestamps, keeps Sell openable', async () => {
    await saveCachedTokenAudit(buildAudit())
    mocks.getTokenAudit.mockRejectedValueOnce(new Error('Network offline'))

    const screen = await renderForecast()
    const chip = await waitFor(() => screen.getByTestId('old-data-chip'))
    expect(within(chip).getByText('Old data')).toBeTruthy()
    expect(screen.queryByText(/Cached price/i)).toBeNull()
    expect(screen.queryByTestId('forecast-spot-price')).toBeNull()
    expect(screen.queryByTestId('forecast-plain-summary')).toBeNull()
    expect(within(screen.getByTestId('forecast-level-tp1')).getByText('--')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-level-sl')).getByText('--')).toBeTruthy()
    expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe(
      "Can't check right now",
    )
    expect(screen.getByTestId('forecast-sell-now-btn').props.accessibilityState?.disabled).not.toBe(true)

    const treeText = JSON.stringify(screen.toJSON())
    expect(treeText).not.toMatch(/\b\d{1,2}:\d{2}\b|\bago\b|\bupdated\b|don't act on this/i)
  })

  it('stale/fallback warning on audit also triggers bare "Old data" chip and hides confident dollars', async () => {
    mocks.getTokenAudit.mockResolvedValueOnce(
      buildAudit({
        cached: true,
        dataSource: 'geckoterminal_public',
        warnings: ['served_stale_cache'],
      }),
    )

    const screen = await renderForecast()
    const chip = await waitFor(() => screen.getByTestId('old-data-chip'))
    expect(within(chip).getByText('Old data')).toBeTruthy()
    expect(screen.queryByTestId('forecast-spot-price')).toBeNull()
    expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe(
      "Can't check right now",
    )
    expect(screen.getByTestId('forecast-sell-now-btn').props.accessibilityState?.disabled).not.toBe(true)
  })

  it('unroutable: disables sell action as "Can\'t sell right now" with no cash-out dollar figure', async () => {
    mocks.getTokenAudit.mockResolvedValueOnce(
      buildAudit({
        pooled: true,
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
          unavailableReason: 'no_route',
        },
      }),
    )

    const screen = await renderForecast()
    const sellBtn = await waitFor(() => screen.getByTestId('forecast-sell-now-btn'))
    expect(sellBtn.props.accessibilityState?.disabled).toBe(true)
    expect(within(sellBtn).getByText("Can't sell right now")).toBeTruthy()
    expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe('--')
    expect(String(screen.getByTestId('forecast-cash-out-value').props.children)).not.toMatch(/\$\d/)
  })
})
