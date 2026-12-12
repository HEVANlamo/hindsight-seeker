import AsyncStorage from '@react-native-async-storage/async-storage'
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  buildPredictionReceiptHash,
  CLASSIC_RADAR_TOKENS,
  computePocketRiskScore,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type TokenAuditResponse,
  type TrackRecordResponse,
  type TradeGuardResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React from 'react'
import { Share } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { WalletSeekerSheet } from '@/src/components/WalletSeekerSheet'
import { ForecastScreen } from '@/src/screens/ForecastScreen'
import { TrackRecordScreen } from '@/src/screens/TrackRecordScreen'
import {
  addCustomCoin,
  CUSTOM_COINS_STORAGE_KEY,
  loadCustomCoins,
} from '@/src/services/customCoinsStorage'
import { resetGuestIdentityCacheForTests } from '@/src/services/guestIdentity'
import type { UseTapCheckShareIntentOptions } from '@/src/services/shareIntent'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getWalletShield: vi.fn(),
  searchTokens: vi.fn(),
  getTrackRecord: vi.fn(),
  recordPrediction: vi.fn(),
  registerPushToken: vi.fn(),
  precheckTradeGuard: vi.fn(),
  executeMainnetSafeSwap: vi.fn(),
  savePinnedWidgetSnapshot: vi.fn(async (s: unknown) => s),
  getAndRegisterExpoPushToken: vi.fn(async (..._args: unknown[]) => 'ExponentPushToken[mock-v5]'),
  resetShareIntent: vi.fn(),
  shareIntentMint: null as string | null,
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
    sendInstructions: vi.fn(async () => 'MemoSig111111111111111111111111111111111111111111'),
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
      getTrackRecord: mocks.getTrackRecord,
      recordPrediction: mocks.recordPrediction,
      registerPushToken: mocks.registerPushToken,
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
  useTapCheckShareIntent: (opts?: UseTapCheckShareIntentOptions) => {
    const firedRef = React.useRef(false)
    const mint = mocks.shareIntentMint
    React.useEffect(() => {
      if (mint && !firedRef.current) {
        firedRef.current = true
        opts?.onMintDetected?.(mint, mint)
      }
    }, [mint, opts])
    return {
      isReady: true,
      hasShareIntent: Boolean(mint),
      sharedMint: mint,
      rawSharedText: mint,
      shareIntent: { text: mint, webUrl: null, files: null, meta: null },
      resetShareIntent: mocks.resetShareIntent,
      error: null,
    }
  },
}))

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: vi.fn(async () => true),
  getAndRegisterExpoPushToken: mocks.getAndRegisterExpoPushToken,
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
}))

vi.mock('@/src/widget/widgetStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/widget/widgetStorage')>()
  return {
    ...actual,
    savePinnedWidgetSnapshot: mocks.savePinnedWidgetSnapshot,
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

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function buildV5Audit(mint: string, symbol: string, name: string): TokenAuditResponse {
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
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 998.1,
      exitSlippagePct: 0.19,
      exitLossUsd: 1.9,
      priceImpactPct: 0.19,
      exit1kSlippagePct: 0.19,
      exit5kUsd: 4985.5,
      exit5kSlippagePct: 0.29,
      exit25kUsd: 24850.0,
      exit25kSlippagePct: 0.6,
      liquidityCliffRatio: 1.2,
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
      paidPromotionFlag: true,
    },
    ensembleForecast: {
      available: true,
      mint,
      evaluatedAt: '2026-12-10T06:00:00.000Z',
      currentPriceUsd: 1.5,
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
      plainSummary: 'High chance of a 5%+ dip in 24h (68%) — consider selling some.',
      safetyCapApplied: false,
      receiptSha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    },
    historicalProof: {
      available: true,
      evaluatedSignals: 20,
      correctSignals: 15,
      hitRatePct: 75,
      recentSignals: [
        {
          timestamp: 1700000000,
          action: 'TAKE_PROFIT',
          entryPriceUsd: 1.4,
          outcome24hPct: -7.5,
          hit: true,
        },
        {
          timestamp: 1699985600,
          action: 'HOLD',
          entryPriceUsd: 1.28,
          outcome24hPct: 9.2,
          hit: true,
        },
      ],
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

const SAMPLE_TRACK_RECORD: TrackRecordResponse = {
  totalLocked: 3,
  graded4hCount: 2,
  graded24hCount: 2,
  hits4h: 2,
  hits24h: 2,
  winRate4hPct: 100,
  winRate24hPct: 100,
  overallWinRatePct: 100,
  updatedAt: '2026-12-10T06:00:00.000Z',
  recentEntries: [
    {
      id: 'pred-graded-1',
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      lockedAt: '2026-12-09T06:00:00.000Z',
      entryPriceUsd: 1.5,
      action: 'TAKE_PROFIT',
      dropProb4hPct: 28,
      dropProb24hPct: 68,
      upsideProb24hPct: 31,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 1.62,
      slUsd: 1.35,
      receiptSha256: '1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
      memoTxSignature: 'SigDone11111111111111111111111111111111111111111',
      status: 'GRADED',
      grade4h: {
        grade: 'HIT',
        realizedPct: -6.2,
        resolvedPriceUsd: 1.407,
        gradedAt: '2026-12-09T10:00:00.000Z',
      },
      grade24h: {
        grade: 'HIT',
        realizedPct: -9.5,
        resolvedPriceUsd: 1.3575,
        gradedAt: '2026-12-10T06:00:00.000Z',
      },
    },
    {
      id: 'pred-pending-1',
      mint: SAMPLE_MINTS.BONK,
      symbol: 'BONK',
      lockedAt: '2026-12-10T05:00:00.000Z',
      entryPriceUsd: 0.00002,
      action: 'HOLD',
      dropProb4hPct: 14,
      dropProb24hPct: 24,
      upsideProb24hPct: 64,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 0.000022,
      slUsd: 0.000018,
      receiptSha256: 'aaaa222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
      memoTxSignature: null,
      status: 'LOCKED',
      grade4h: null,
      grade24h: null,
    },
  ],
}

describe('Hindsight v5.0 Forecast, Track Record, Custom Coins & True Sell', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetGuestIdentityCacheForTests()
    await AsyncStorage.clear()
    mocks.shareIntentMint = null
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.walletState.cluster = 'mainnet-beta'
    mocks.walletState.chainId = 'solana:mainnet'
    mocks.getTokenAudit.mockImplementation(async (mint: string) => {
      if (mint === SAMPLE_MINTS.JUP) {
        return buildV5Audit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      }
      if (mint === SAMPLE_MINTS.BONK) {
        return buildV5Audit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk')
      }
      return buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
    })
    mocks.getSolanaRadar.mockResolvedValue({
      updatedAt: '2026-12-10T06:00:00.000Z',
      source: 'coingecko_pro',
      items: [...CLASSIC_RADAR_TOKENS],
    })
    mocks.searchTokens.mockResolvedValue({
      query: 'orca',
      items: [
        {
          mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
          symbol: 'ORCA',
          name: 'Orca',
          priceUsd: 3.5,
          liquidityUsd: 2_000_000,
        },
      ],
      updatedAt: '2026-12-10T06:00:00.000Z',
    })
    mocks.getWalletShield.mockResolvedValue({
      address: SAMPLE_MINTS.SOL,
      solBalance: 4.0,
      balances: {
        available: true,
        items: [
          {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            name: 'Jupiter',
            amount: 200,
            priceUsd: 1.5,
            valueUsd: 300,
          },
        ],
      },
      pnl: {
        available: false,
        realizedPnlUsd: null,
        unrealizedPnlUsd: null,
        totalPnlUsd: null,
        winRatePct: null,
      },
      recentTrades: { available: false, trades: null },
      riskFlags: [],
      dataSource: 'coingecko_pro',
      cached: false,
      fetchedAt: '2026-12-10T06:00:00.000Z',
      warnings: [],
    })
    mocks.getTrackRecord.mockResolvedValue(SAMPLE_TRACK_RECORD)
  })

  it('PreTradeGuardSheet executes TRUE SELL (token -> USDC/SOL) with 25%/50%/100% sizing from wallet balance', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker' }

    const safeGuard: TradeGuardResponse = {
      available: true,
      allowed: true,
      severity: 'SAFE',
      deviationBps: 12,
      thresholdBps: 300,
      priceImpactPct: 0.25,
      coingeckoPriceUsd: 1.5,
      jupiterImpliedPriceUsd: 1.501,
      quote: { inAmount: '200000000', outAmount: '2000000000', otherAmountThreshold: '1980000000' },
      reasons: [],
      checkedAt: '2026-12-10T06:00:00.000Z',
    }
    mocks.precheckTradeGuard.mockResolvedValue(safeGuard)
    mocks.executeMainnetSafeSwap.mockResolvedValue({
      signature: 'SellSig111111111111111111111111111111111111111111',
      explorerUrl: 'https://solscan.io/tx/SellSig111111111111111111111111111111111111111111',
      guard: safeGuard,
      cluster: 'mainnet-beta',
    })

    const screen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        onClose={vi.fn()}
      />,
    )

    // Defaults to Mainnet Safe Sell and fetches held JUP balance (200)
    await waitFor(() => {
      expect(mocks.getWalletShield).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
    })

    // 25% of 200 JUP = 50 JUP (50_000_000 atomic) -> USDC
    await fireEvent.press(screen.getByTestId('sell-size-25'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('50')

    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(mocks.precheckTradeGuard).toHaveBeenCalledWith(
        expect.objectContaining({
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.USDC,
          amountAtomic: '50000000',
        }),
        expect.anything(),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
    })

    // Switch output to SOL and size to 50% (100 JUP = 100_000_000 atomic)
    await fireEvent.press(screen.getByTestId('sell-output-sol'))
    await fireEvent.press(screen.getByTestId('sell-size-50'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('100')

    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(mocks.precheckTradeGuard).toHaveBeenLastCalledWith(
        expect.objectContaining({
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.SOL,
          amountAtomic: '100000000',
        }),
        expect.anything(),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
    })

    // Size 100% (200 JUP), re-run guard check, and execute Mainnet Safe Sell
    await fireEvent.press(screen.getByTestId('sell-size-100'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('200')
    await waitFor(() => {
      expect(screen.getByTestId('run-trade-guard-button')).toBeTruthy()
    })
    await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
    await waitFor(() => {
      expect(mocks.precheckTradeGuard).toHaveBeenCalledTimes(3)
    })
    await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
    await waitFor(() => {
      expect(mocks.executeMainnetSafeSwap).toHaveBeenCalledWith(
        expect.objectContaining({
          inputMint: SAMPLE_MINTS.JUP,
          outputMint: SAMPLE_MINTS.SOL,
          amountAtomic: '200000000',
        }),
      )
    })
  })

  it('persists custom coins in AsyncStorage across app remounts and deletes on × press', async () => {
    const orcaMint = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE'
    await addCustomCoin({ mint: orcaMint, symbol: 'ORCA', name: 'Orca' })
    const storedBefore = await loadCustomCoins()
    expect(storedBefore).toHaveLength(1)

    const screen = await wrapSafe(<ForecastScreen />)
    const customPill = await screen.findByTestId(`forecast-custom-coin-${orcaMint}`)
    expect(customPill).toBeTruthy()
    expect(within(customPill).getByText('$ORCA')).toBeTruthy()

    // Remove custom coin via × button
    await fireEvent.press(screen.getByTestId(`forecast-remove-custom-${orcaMint}`))
    await waitFor(() => {
      expect(screen.queryByTestId(`forecast-custom-coin-${orcaMint}`)).toBeNull()
    })
    const rawAfter = await AsyncStorage.getItem(CUSTOM_COINS_STORAGE_KEY)
    expect(JSON.parse(rawAfter ?? '[]')).toEqual([])
  })

  it('routes expo-share-intent directly to Tab 1 Forecast for the shared mint', async () => {
    mocks.shareIntentMint = SAMPLE_MINTS.LONG_TAIL_SAMPLE
    mocks.getTokenAudit.mockResolvedValueOnce(
      buildV5Audit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango'),
    )

    const screen = await wrapSafe(<ForecastScreen />)
    expect(await screen.findByText(/\$MNGO · Mango/)).toBeTruthy()
    expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.LONG_TAIL_SAMPLE)
    expect(mocks.resetShareIntent).toHaveBeenCalled()
  })

  it('ForecastScreen renders plain 2-second layout, single collapsed More Details drawer, guest alert isolation, and zero AI-slop copy', async () => {
    const onSetTpSlAlert = vi.fn()
    const shareSpy = vi
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined })
    try {
      const screen = await wrapSafe(<ForecastScreen onSetTpSlAlert={onSetTpSlAlert} />)

      expect(await screen.findByTestId('forecast-hero-card')).toBeTruthy()
      expect(screen.getByTestId('forecast-headline').props.children).toBe(
        'Should you sell now or wait?',
      )
      expect(within(screen.getByTestId('forecast-search-bar')).getByText(
        'Search any coin (Solana, Bonk...) or paste a link',
      )).toBeTruthy()
      expect(within(screen.getByTestId('forecast-action-pill')).getByText('Sell some')).toBeTruthy()
      expect(screen.getByText('65%')).toBeTruthy()
      expect(screen.getByText('30% chance of 5%+ rise (24h)')).toBeTruthy()
      expect(screen.getByTestId('forecast-plain-summary')).toBeTruthy()

      // Progressive disclosure: ONE collapsed More Details drawer (both Exit Plan and market tiles live inside)
      expect(screen.queryByTestId('forecast-judge-drawer')).toBeNull()
      expect(screen.queryByTestId('forecast-judge-toggle')).toBeNull()
      expect(screen.queryByText(/Judge drawer/i)).toBeNull()
      expect(screen.queryByTestId('forecast-position-plan')).toBeNull()
      expect(screen.queryByTestId('proof-tile-exit')).toBeNull()
      expect(screen.queryByTestId('exit-ladder-toggle')).toBeNull()

      // Expand ONE More Details drawer -> Entry selector presets + grouped market tiles + Model & History
      await fireEvent.press(screen.getByTestId('forecast-details-toggle'))
      expect(screen.getByTestId('forecast-position-plan')).toBeTruthy()
      expect(within(screen.getByTestId('forecast-position-plan')).getByText('Entry')).toBeTruthy()
      await fireEvent.press(screen.getByTestId('pos-preset-2x'))
      expect(screen.getByTestId('forecast-position-summary').props.children).toContain('+100%')
      expect(screen.getByTestId('forecast-position-summary').props.children).toContain('Sell 50%')
      expect(screen.getByTestId('forecast-position-summary').props.children).toContain('$1.62')
      expect(screen.getByTestId('forecast-position-summary').props.children).toContain('$1.35')

      expect(screen.getByTestId('forecast-proof-strip')).toBeTruthy()
      expect(within(screen.getByTestId('forecast-agreement-badge')).getByText('3/3')).toBeTruthy()
      expect(screen.getByTestId('proof-tile-analogs')).toBeTruthy()
      expect(screen.getByText('75% hit rate (15/20) · Median 24h -6.4%')).toBeTruthy()
      expect(screen.getByTestId('proof-analogs-expanded')).toBeTruthy()

      // Model jargon & exact probabilities stay hidden until Technical details opens
      expect(screen.getByTestId('forecast-technical-toggle')).toBeTruthy()
      expect(screen.queryByText(/1D-CNN:/)).toBeNull()
      expect(screen.queryByText(/LightGBM:/)).toBeNull()
      expect(screen.queryByText(/Analogs:/)).toBeNull()

      expect(screen.getByTestId('proof-tile-exit')).toBeTruthy()
      expect(screen.getByText('$998.10')).toBeTruthy()
      expect(screen.getByText(/\$4,985\.5/)).toBeTruthy()
      const safetyTile = screen.getByTestId('proof-tile-safety')
      expect(safetyTile).toBeTruthy()
      expect(within(safetyTile).getByText('Top 10 holders: 24.5%')).toBeTruthy()
      expect(within(safetyTile).getByText('Pass')).toBeTruthy()
      expect(JSON.stringify(screen.toJSON())).not.toMatch(/LP:\s*Burned/i)
      expect(screen.getByTestId('proof-tile-flow')).toBeTruthy()
      expect(screen.queryByTestId('proof-paid-boost-badge')).toBeNull()

      // Expand Technical details for exact probabilities & model breakdown
      await fireEvent.press(screen.getByTestId('forecast-technical-toggle'))
      expect(screen.getByText('4h 3%+ Dip: 28.0%')).toBeTruthy()
      expect(screen.getByText('12h 4%+ Dip: 44.0%')).toBeTruthy()
      expect(screen.getByText('24h 5%+ Dip: 68.0%')).toBeTruthy()
      expect(screen.getByText('24h 5%+ Rise: 31.0%')).toBeTruthy()
      expect(screen.getByText('1D-CNN: 65.0%')).toBeTruthy()
      expect(screen.getByText('LightGBM: 71.0%')).toBeTruthy()
      expect(screen.getByText('Analogs: 66.0%')).toBeTruthy()
      expect(screen.getByTestId('forecast-copy-blink-btn')).toBeTruthy()

      // Zero AI-slop, tutorial copy, academic jargon, or legacy branding anywhere
      const treeJson = JSON.stringify(screen.toJSON())
      expect(treeJson).not.toMatch(/Judge drawer/i)
      expect(treeJson).not.toMatch(/Your Entry · 1-Tap Exit Plan/i)
      expect(treeJson).not.toMatch(/1-Tap/i)
      expect(treeJson).not.toMatch(/Running 3-model/i)
      expect(treeJson).not.toMatch(/3-Model/i)
      expect(treeJson).not.toMatch(/Neural Ensemble/i)
      expect(treeJson).not.toMatch(/Causal Proof/i)
      expect(treeJson).not.toMatch(/Exit Reality/i)
      expect(treeJson).not.toMatch(/Historical Analogs/i)
      expect(treeJson).not.toMatch(/Proof Tiles/i)
      expect(treeJson).not.toMatch(/technical votes/i)
      expect(treeJson).not.toMatch(/WAIT — NO EDGE/i)
      expect(treeJson).not.toMatch(/Set TP\/SL Push Alert/i)
      expect(treeJson).not.toMatch(/Drag Target/i)
      expect(treeJson).not.toMatch(/drawdown/i)
      expect(treeJson).not.toMatch(/Brier score/i)
      expect(treeJson).not.toMatch(/Diamond Vault/i)
      expect(treeJson).not.toMatch(/Fake Wallet/i)
      expect(treeJson).not.toMatch(/TapCheck/i)
      expect(treeJson).not.toMatch(/House-Money|Pull initials|runner/i)

      // Primary CTAs: Set Alert uses random Base58 guest owner ID + alertToken
      await fireEvent.press(screen.getByTestId('forecast-set-alert-btn'))
      expect(onSetTpSlAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          targetPriceUsd: 1.62,
          condition: 'above',
        }),
      )
      await waitFor(() => {
        expect(mocks.getAndRegisterExpoPushToken).toHaveBeenCalled()
      })
      const [guestId, guestOpts] = mocks.getAndRegisterExpoPushToken.mock.calls[0] ?? []
      expect(guestId).not.toBe(SAMPLE_MINTS.SOL)
      expect(isValidSolanaAddress(String(guestId))).toBe(true)
      expect(guestOpts).toEqual({ alertToken: expect.any(String) })
      expect(mocks.savePinnedWidgetSnapshot).toHaveBeenCalled()

      // Share link uses live web origin ?mint= URL
      await fireEvent.press(screen.getByTestId('forecast-share-blink-btn'))
      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SAMPLE_MINTS.SOL}`,
        }),
      )
    } finally {
      shareSpy.mockRestore()
    }
  })

  it('TrackRecordScreen suppresses % when N < 10, renders plain outcomes, verifies SHA-256 receipt, and appends ?cluster=devnet on devnet Solscan links', async () => {
    const onSelectMint = vi.fn()
    const openBrowserSpy = vi
      .spyOn(WebBrowser, 'openBrowserAsync')
      .mockResolvedValue({ type: 'cancel' } as never)

    try {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker' }
      mocks.walletState.cluster = 'devnet'

      const validEntryLockedAt = '2026-12-09T06:00:00.000Z'
      const validReceiptSha = buildPredictionReceiptHash({
        mint: SAMPLE_MINTS.JUP,
        lockedAt: validEntryLockedAt,
        entryPriceUsd: 1.5,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 28,
        dropProb24hPct: 68,
        upsideProb24hPct: 31,
      })

      const devnetRecord: TrackRecordResponse = {
        ...SAMPLE_TRACK_RECORD,
        overallWinRatePct: 88.8, // must NEVER be rendered
        recentEntries: [
          {
            ...SAMPLE_TRACK_RECORD.recentEntries[0],
            lockedAt: validEntryLockedAt,
            receiptSha256: validReceiptSha,
            memoCluster: 'devnet',
          },
          {
            ...SAMPLE_TRACK_RECORD.recentEntries[1],
            receiptSha256: 'deadbeef'.repeat(8),
            memoCluster: 'mainnet-beta',
            memoTxSignature: 'MainSig11111111111111111111111111111111111111111',
            status: 'GRADED',
            grade24h: {
              grade: 'HIT',
              realizedPct: 5.4,
              resolvedPriceUsd: 0.00002108,
              gradedAt: '2026-12-11T05:00:00.000Z',
            },
          },
          {
            id: 'pred-pending-lock-1',
            mint: SAMPLE_MINTS.SOL,
            symbol: 'SOL',
            lockedAt: '2026-12-10T07:00:00.000Z',
            entryPriceUsd: 190,
            action: 'STOP_LOSS_RISK',
            dropProb4hPct: 45,
            dropProb24hPct: 72,
            upsideProb24hPct: 18,
            agreementCount: 3,
            convictionTier: 'HIGH',
            tp1Usd: 205,
            slUsd: 175,
            receiptSha256: 'bbbb222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
            memoTxSignature: null,
            memoCluster: null,
            status: 'LOCKED',
            grade4h: null,
            grade24h: null,
          },
        ],
      }
      mocks.getTrackRecord.mockResolvedValueOnce(devnetRecord)
      mocks.recordPrediction.mockResolvedValueOnce({
        entry: {
          ...devnetRecord.recentEntries[2],
          memoTxSignature: 'MemoSig111111111111111111111111111111111111111111',
          memoCluster: 'devnet',
        },
        trackRecord: devnetRecord,
      })

      const screen = await wrapSafe(<TrackRecordScreen onSelectMint={onSelectMint} />)

      expect(await screen.findByTestId('track-record-row-pred-graded-1')).toBeTruthy()
      // Suppresses % when N < 10 and never renders pooled overallWinRatePct
      expect(screen.getByTestId('track-record-accuracy-24h').props.children).toBe('Not enough calls yet')
      expect(screen.getByTestId('track-record-accuracy-4h').props.children).toBe('Not enough calls yet')
      expect(screen.getAllByText('2/2 right')).toHaveLength(2)
      expect(screen.queryByText(/88\.8%|89%/)).toBeNull()
      expect(screen.getByTestId('track-record-graded-count').props.children).toBe('2')
      expect(screen.getByTestId('track-record-total-count').props.children).toBe('3')

      // Plain outcome labels
      expect(
        within(screen.getByTestId('track-grade-pred-graded-1')).getByText(
          'Warned of drop → fell 9.5% (Right)',
        ),
      ).toBeTruthy()
      expect(
        within(screen.getByTestId('track-grade-pred-pending-1')).getByText(
          'Expected rise → rose 5.4% (Right)',
        ),
      ).toBeTruthy()

      // Expandable Verify receipt: valid SHA-256 match + tampered mismatch
      await fireEvent.press(screen.getByTestId('track-verify-toggle-pred-graded-1'))
      expect(screen.getByTestId('track-receipt-status-pred-graded-1').props.children).toBe(
        'Receipt verified (SHA-256 match)',
      )
      await fireEvent.press(screen.getByTestId('track-verify-toggle-pred-pending-1'))
      expect(screen.getByTestId('track-receipt-status-pred-pending-1').props.children).toBe(
        'Receipt mismatch',
      )

      // Solscan link appends ?cluster=devnet on devnet memos and omits on mainnet-beta
      await fireEvent.press(screen.getByTestId('track-solscan-pred-graded-1'))
      expect(openBrowserSpy).toHaveBeenLastCalledWith(
        'https://solscan.io/tx/SigDone11111111111111111111111111111111111111111?cluster=devnet',
      )
      await fireEvent.press(screen.getByTestId('track-solscan-pred-pending-1'))
      expect(openBrowserSpy).toHaveBeenLastCalledWith(
        'https://solscan.io/tx/MainSig11111111111111111111111111111111111111111',
      )

      // Filter Graded / Pending & Lock Memo (inside Verify receipt drawer) with entryId + memoCluster
      await fireEvent.press(screen.getByTestId('track-filter-pending'))
      expect(screen.queryByTestId('track-record-row-pred-graded-1')).toBeNull()
      expect(screen.getByTestId('track-record-row-pred-pending-lock-1')).toBeTruthy()
      expect(screen.queryByTestId('track-lock-memo-pred-pending-lock-1')).toBeNull()

      await fireEvent.press(screen.getByTestId('track-verify-toggle-pred-pending-lock-1'))
      await fireEvent.press(screen.getByTestId('track-lock-memo-pred-pending-lock-1'))
      await waitFor(() => {
        expect(mocks.walletState.sendInstructions).toHaveBeenCalledOnce()
        expect(mocks.recordPrediction).toHaveBeenCalledWith(
          expect.objectContaining({
            entryId: 'pred-pending-lock-1',
            mint: SAMPLE_MINTS.SOL,
            memoTxSignature: 'MemoSig111111111111111111111111111111111111111111',
            memoCluster: 'devnet',
          }),
        )
      })

      // Tap row -> opens Check for that mint
      await fireEvent.press(screen.getByTestId('track-filter-all'))
      await fireEvent.press(screen.getByTestId('track-record-press-pred-graded-1'))
      expect(onSelectMint).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)

      // When N >= 10, displays separate 24h & 4h % accuracy
      mocks.getTrackRecord.mockResolvedValueOnce({
        ...SAMPLE_TRACK_RECORD,
        totalLocked: 15,
        graded4hCount: 12,
        graded24hCount: 10,
        hits4h: 9,
        hits24h: 7,
        winRate4hPct: 75,
        winRate24hPct: 70,
        overallWinRatePct: 99,
        recentEntries: [],
      })
      const matureScreen = await wrapSafe(<TrackRecordScreen />)
      await waitFor(() => {
        expect(matureScreen.getByTestId('track-record-accuracy-24h').props.children).toBe('70%')
        expect(matureScreen.getByTestId('track-record-accuracy-4h').props.children).toBe('75%')
      })
      expect(matureScreen.getByText('7/10 right')).toBeTruthy()
      expect(matureScreen.getByText('9/12 right')).toBeTruthy()
      expect(matureScreen.queryByText(/99%/)).toBeNull()
    } finally {
      openBrowserSpy.mockRestore()
    }
  })

  it('ForecastScreen renders Sell target/Safety floor stats, tap-to-snap, and clean Sell CTA without ~$X', async () => {
    const onSetTpSlAlert = vi.fn()
    const screen = await wrapSafe(<ForecastScreen onSetTpSlAlert={onSetTpSlAlert} />)

    const exitStrip = await screen.findByTestId('forecast-exit-levels-strip')
    expect(within(exitStrip).getByText('Sell target / Safety floor')).toBeTruthy()
    expect(within(exitStrip).getByText('Target $1.62')).toBeTruthy()
    expect(within(exitStrip).getByText('Floor $1.35')).toBeTruthy()
    expect(screen.queryByTestId('forecast-level-tp2')).toBeNull()

    await fireEvent.press(screen.getByTestId('forecast-details-toggle'))
    await fireEvent.press(screen.getByTestId('forecast-technical-toggle'))
    expect(screen.getByText('Target 2: $1.80')).toBeTruthy()

    // Clean Sell CTA (no ~$X clutter)
    const sellBtn = screen.getByTestId('forecast-sell-now-btn')
    expect(within(sellBtn).getByText('Sell')).toBeTruthy()
    expect(within(sellBtn).queryByTestId('forecast-sell-net-keep')).toBeNull()

    // Tapping Safety floor snaps interactive chart target & alert target to $1.35
    await fireEvent.press(screen.getByTestId('forecast-level-sl'))
    await fireEvent.press(screen.getByTestId('forecast-set-alert-btn'))
    expect(onSetTpSlAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        targetPriceUsd: 1.35,
        condition: 'below',
      }),
    )
  })

  it('ForecastScreen avoids misleading low-sample hit rates (<5 checks) and displays CoinGecko Pro 1h order flow cleanly', async () => {
    const base = buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
    const lowSampleAudit: TokenAuditResponse = {
      ...base,
      historicalProof: {
        available: true,
        evaluatedSignals: 2,
        correctSignals: 0,
        hitRatePct: 0,
        recentSignals: [],
      },
      dexFlow: {
        available: false,
        crossPoolLiquidityUsd: null,
        buys5m: null,
        sells5m: null,
        buys1h: null,
        sells1h: null,
        buys6h: null,
        sells6h: null,
        buys24h: null,
        sells24h: null,
        buySellRatio5m: null,
        buySellRatio1h: null,
        buySellRatio6h: null,
        buySellRatio24h: null,
        sellAccel5mVs1h: null,
        paidBoostCount: 0,
        paidPromotionFlag: false,
        unavailableReason: 'RATE_LIMITED',
      },
    }
    mocks.getTokenAudit.mockResolvedValueOnce(lowSampleAudit)

    const screen = await wrapSafe(<ForecastScreen />)
    await fireEvent.press(await screen.findByTestId('forecast-details-toggle'))
    const analogsTile = await screen.findByTestId('proof-tile-analogs')
    expect(within(analogsTile).queryByText(/0% hit rate/i)).toBeNull()
    expect(
      within(analogsTile).getByText('50 similar setups · Median 24h -6.4% (34/50 dropped 5%+)'),
    ).toBeTruthy()
    expect(
      within(analogsTile).getByText('0/2 coin checks (5+ needed for hit rate)'),
    ).toBeTruthy()

    const flowTile = screen.getByTestId('proof-tile-flow')
    expect(within(flowTile).queryByText(/rate.?limited/i)).toBeNull()
    expect(within(flowTile).getByText('1h: 210 buys · 140 sells')).toBeTruthy()
    expect(within(flowTile).getByText('60% Buys')).toBeTruthy()
    expect(within(flowTile).getByText('Buyers leading · CoinGecko Pro')).toBeTruthy()
  })

  it('ForecastScreen renders concise Safety warning banner with plain consequences', async () => {
    const base = buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
    const cappedAudit: TokenAuditResponse = {
      ...base,
      security: {
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        gtScore: 40,
      },
      ensembleForecast: {
        ...base.ensembleForecast!,
        action: 'STOP_LOSS_RISK',
        safetyCapApplied: true,
        safetyCapReason: 'Mint authority active & freeze authority active',
        modelBreakdown: {
          cnnDrop24hPct: 22,
          lgbmDrop24hPct: 25,
          analogDrop24hPct: 28,
          agreementCount: 3,
          agreementLabel: '3/3 models neutral',
          convictionTier: 'LOW_NO_EDGE',
        },
      },
    }
    mocks.getTokenAudit.mockResolvedValueOnce(cappedAudit)

    const screen = await wrapSafe(<ForecastScreen />)
    expect(within(await screen.findByTestId('forecast-action-pill')).getByText('Sell now')).toBeTruthy()
    const banner = await screen.findByTestId('forecast-safety-cap-banner')
    expect(within(banner).getByText('Safety warning')).toBeTruthy()
    expect(
      within(banner).getByText('Creator can block selling · Creator can print more'),
    ).toBeTruthy()
    expect(screen.queryByTestId('forecast-safety-cap-distinction')).toBeNull()
    expect(screen.queryByTestId('forecast-agreement-badge')).toBeNull()
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/CONTRACT SAFETY OVERRIDE|technical votes/i)
  })

  it('ForecastScreen uses 50-bps frictionAdjustedHitRatePct, caps net receive at selectedPositionUsd, shows Verified badge, and hands off selectedPositionUsd to PreTradeGuardSheet', async () => {
    const base = buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
    const frictionAudit: TokenAuditResponse = {
      ...base,
      exitReality: {
        ...base.exitReality,
        exit1kUsd: 1012,
        exitSlippagePct: -1.2,
        exit1kSlippagePct: -1.2,
        priceImpactPct: 0,
      },
      historicalProof: {
        available: true,
        evaluatedSignals: 20,
        correctSignals: 15,
        hitRatePct: 75,
        frictionBpsAssumed: 50,
        frictionAdjustedCorrectSignals: 13,
        frictionAdjustedHitRatePct: 65,
        recentSignals: [],
      },
    }
    mocks.getTokenAudit.mockResolvedValueOnce(frictionAudit)

    const screen = await wrapSafe(
      <ForecastScreen
        verification={{
          verified: true,
          address: SAMPLE_MINTS.SOL,
          hasSgt: true,
          sgtMints: [],
          primarySgtMint: null,
          isFirstClaimForSgt: true,
          sgtAlreadyClaimedByOtherWallet: false,
          skrBalance: 0,
          tier: 'SEEKER_PRO',
          devAllowlisted: false,
          verifiedAt: '2026-12-10T06:00:00.000Z',
        }}
      />,
    )

    // Verified badge replaces unexplained SGT pill
    expect(within(await screen.findByTestId('forecast-sgt-badge')).getByText('Verified')).toBeTruthy()
    expect(screen.queryByText('SGT')).toBeNull()

    // Net receive capped at selectedPositionUsd ($1,000, not $1,012); Sell button stays free of ~$X
    expect(screen.getByTestId('forecast-cash-out-value').props.children).toBe('~$1,000')
    expect(within(screen.getByTestId('forecast-sell-now-btn')).queryByTestId('forecast-sell-net-keep')).toBeNull()

    // Historical proof displays 50-bps frictionAdjustedHitRatePct (65%, not 75%)
    await fireEvent.press(screen.getByTestId('forecast-details-toggle'))
    expect(screen.getByText('65% hit rate (13/20) · Median 24h -6.4%')).toBeTruthy()
    expect(screen.queryByText(/75% hit rate/)).toBeNull()

    // Tapping Sell hands off selectedPositionUsd ($1,000 -> 666.67 JUP at $1.50)
    await fireEvent.press(screen.getByTestId('forecast-sell-now-btn'))
    expect(screen.getByTestId('swap-amount-input').props.value).toBe('666.67')
  })

  it('PreTradeGuardSheet shows live USD proceeds, guard pill with zero bps jargon, and zero legacy TapCheck text', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker' }

    const safeGuard: TradeGuardResponse = {
      available: true,
      allowed: true,
      severity: 'SAFE',
      deviationBps: 25,
      thresholdBps: 300,
      priceImpactPct: 0.4,
      coingeckoPriceUsd: 1.5,
      jupiterImpliedPriceUsd: 1.5,
      quote: {
        outAmount: '149400000',
        otherAmountThreshold: '147906000',
      },
      reasons: [],
      checkedAt: '2026-12-10T06:00:00.000Z',
    }
    mocks.precheckTradeGuard.mockResolvedValueOnce(safeGuard)

    const sheetScreen = await wrapSafe(
      <PreTradeGuardSheet
        visible
        mint={SAMPLE_MINTS.JUP}
        symbol="JUP"
        riskScore={88}
        decimals={6}
        priceUsd={1.5}
        onClose={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(mocks.getWalletShield).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
    })

    await fireEvent.press(sheetScreen.getByTestId('sell-size-50'))
    const estUsdText = String(sheetScreen.getByTestId('sell-estimated-usd').props.children)
    expect(estUsdText).toContain('$150.00')
    expect(estUsdText).toContain('Dollars (USDC)')

    await fireEvent.press(sheetScreen.getByTestId('run-trade-guard-button'))
    const guardCard = await sheetScreen.findByTestId('trade-guard-result')
    expect(within(guardCard).getByTestId('trade-guard-severity-pill')).toBeTruthy()
    expect(within(guardCard).getByText('Good price')).toBeTruthy()
    const guardCardJson = JSON.stringify(guardCard.toJSON())
    expect(guardCardJson).toContain('0.25%')
    expect(guardCardJson).toContain('0.40%')
    const netProceedsText = String(
      within(guardCard).getByTestId('trade-guard-net-proceeds').props.children,
    )
    expect(netProceedsText).toContain('$149.40')
    expect(netProceedsText).toContain('Dollars (USDC)')
    expect(JSON.stringify(sheetScreen.toJSON())).not.toMatch(/bps|TapCheck|MWA · Mainnet|Spread:|Impact:/i)

    const walletSheet = await wrapSafe(
      <WalletSeekerSheet
        visible
        onClose={vi.fn()}
        verification={null}
        onVerificationChange={vi.fn()}
      />,
    )
    expect(JSON.stringify(walletSheet.toJSON())).not.toMatch(/TapCheck/i)
  })

  it('ForecastScreen treats NO_JUPITER_EXIT_ROUTE as unroutable ("Can\'t sell right now") and JUPITER_UNAVAILABLE as retryable ("Can\'t check right now")', async () => {
    const base = buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      pooled: true,
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'NO_JUPITER_EXIT_ROUTE',
      },
    })

    const unroutableScreen = await wrapSafe(<ForecastScreen />)
    const unroutableSellBtn = await unroutableScreen.findByTestId('forecast-sell-now-btn')
    expect(unroutableSellBtn.props.accessibilityState?.disabled).toBe(true)
    expect(within(unroutableSellBtn).getByText("Can't sell right now")).toBeTruthy()
    expect(unroutableScreen.getByTestId('forecast-cash-out-value').props.children).toBe('--')
    expect(unroutableScreen.queryByTestId('forecast-quote-retry-btn')).toBeNull()

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      pooled: true,
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'JUPITER_UNAVAILABLE',
      },
    })

    const unavailableScreen = await wrapSafe(<ForecastScreen />)
    expect(await unavailableScreen.findByTestId('forecast-quote-retry-btn')).toBeTruthy()
    expect(unavailableScreen.getByTestId('forecast-cash-out-value').props.children).toBe(
      "Can't check right now",
    )
    const retryableSellBtn = unavailableScreen.getByTestId('forecast-sell-now-btn')
    expect(retryableSellBtn.props.accessibilityState?.disabled).not.toBe(true)
    expect(within(retryableSellBtn).getByText('Sell')).toBeTruthy()
  })

  it('ForecastScreen flags cached audits older than 5 minutes as isOldData while keeping Sell openable', async () => {
    const base = buildV5Audit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      cached: true,
      dataSource: 'coingecko_pro',
      warnings: [],
      fetchedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
    })

    const oldScreen = await wrapSafe(<ForecastScreen />)
    const chip = await oldScreen.findByTestId('old-data-chip')
    expect(within(chip).getByText('Old data')).toBeTruthy()
    expect(oldScreen.queryByTestId('forecast-spot-price')).toBeNull()
    expect(within(oldScreen.getByTestId('forecast-level-tp1')).getByText('--')).toBeTruthy()
    expect(within(oldScreen.getByTestId('forecast-level-sl')).getByText('--')).toBeTruthy()
    expect(oldScreen.getByTestId('forecast-cash-out-value').props.children).toBe(
      "Can't check right now",
    )
    const oldSellBtn = oldScreen.getByTestId('forecast-sell-now-btn')
    expect(oldSellBtn.props.accessibilityState?.disabled).not.toBe(true)
    expect(within(oldSellBtn).getByText('Sell')).toBeTruthy()

    mocks.getTokenAudit.mockResolvedValueOnce({
      ...base,
      cached: true,
      dataSource: 'coingecko_pro',
      warnings: [],
      fetchedAt: new Date(Date.now() - 60_000).toISOString(),
    })

    const freshScreen = await wrapSafe(<ForecastScreen />)
    const exitStrip = await freshScreen.findByTestId('forecast-exit-levels-strip')
    expect(freshScreen.queryByTestId('old-data-chip')).toBeNull()
    expect(within(exitStrip).getByText('Target $1.62')).toBeTruthy()
    expect(within(exitStrip).getByText('Floor $1.35')).toBeTruthy()
  })
})
