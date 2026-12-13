import AsyncStorage from '@react-native-async-storage/async-storage'
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { computePocketRiskScore, SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'
import React from 'react'
import { requestWidgetUpdate } from 'react-native-android-widget'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForecastScreen } from '@/src/screens/ForecastScreen'
import { ApiError } from '@/src/services/apiClient'
import { resetGuestIdentityCacheForTests } from '@/src/services/guestIdentity'
import type { WidgetPinItem } from '@/src/services/trainTypes'
import { getPinnedWidgetSnapshot } from '@/src/widget/widgetStorage'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const BANNED_JARGON_REGEX =
  /1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|\.skr\b|\bmint\b|slippage|\bbps\b|\bATR\b|\bRSI\b|\bMACD\b|EMA 9\/21|multi-TF|\bR:R\b|\bTP1\b|\bTP2\b|\bSL\b|EV_net|\bP25\b|\bP75\b|ROC-AUC|RugCheck|Jupiter|\bDEX\b|\bMWA\b|analog tail drawdown|SHA-256/gi

const remotePinStore = new Map<string, { activeMint: string | null; pins: WidgetPinItem[] }>()

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getOpportunities: vi.fn(),
  getTrackRecord: vi.fn(),
  listWidgetPins: vi.fn(),
  pinCoinToWidgetApi: vi.fn(),
  unpinCoinFromWidgetApi: vi.fn(),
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
      getTokenAudit: mocks.getTokenAudit,
      getSolanaRadar: mocks.getSolanaRadar,
      getOpportunities: mocks.getOpportunities,
      getTrackRecord: mocks.getTrackRecord,
      listWidgetPins: mocks.listWidgetPins,
      pinCoinToWidgetApi: mocks.pinCoinToWidgetApi,
      unpinCoinFromWidgetApi: mocks.unpinCoinFromWidgetApi,
    },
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

function makeAudit(mint: string, symbol: string, name: string, priceUsd: number): TokenAuditResponse {
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd,
      fdvUsd: 100_000_000,
      marketCapUsd: 80_000_000,
      volume24hUsd: 5_000_000,
      priceChange24hPct: 4.2,
      coingeckoCoinId: symbol.toLowerCase(),
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 5_000_000,
      volume24hUsd: 5_000_000,
      priceUsd,
      priceChange24hPct: 4.2,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 800,
      h1Buys: 180,
      h1Sells: 120,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: {
      available: true,
      candles: [
        { timestamp: 1700000000, open: priceUsd * 0.94, high: priceUsd * 1.01, low: priceUsd * 0.93, close: priceUsd * 0.97, volume: 1200 },
        { timestamp: 1700003600, open: priceUsd * 0.97, high: priceUsd * 1.02, low: priceUsd * 0.96, close: priceUsd, volume: 1800 },
      ],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 88 },
    jupiterSpread: { available: true, deviationBps: 10, jupiterImpliedPriceUsd: priceUsd },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 998,
      exitSlippagePct: 0.2,
      exitLossUsd: 2,
      priceImpactPct: 0.2,
    },
    ensembleForecast: {
      available: true,
      mint,
      evaluatedAt: '2026-12-13T05:00:00.000Z',
      currentPriceUsd: priceUsd,
      dropProb4hPct: 16,
      dropProb12hPct: 22,
      dropProb24hPct: 24,
      upsideProb24hPct: 58,
      modelBreakdown: {
        cnnDrop24hPct: 22,
        lgbmDrop24hPct: 25,
        analogDrop24hPct: 24,
        agreementCount: 3,
        agreementLabel: '3/3 bullish',
        convictionTier: 'HIGH',
      },
      analogSummary: null,
      action: 'HOLD',
      takeProfitZone: { tp1Usd: priceUsd * 1.12, tp2Usd: priceUsd * 1.25, tp1Pct: 12, tp2Pct: 25 },
      stopLossZone: { slUsd: priceUsd * 0.92, slPct: 8 },
      plainSummary: 'Healthy upward trend.',
      safetyCapApplied: false,
      receiptSha256: 'abc123def456abc123def456abc123def456abc123def456abc123def456abcd',
    },
    riskScore: computePocketRiskScore({
      liquidityUsd: 5_000_000,
      top10HolderPct: 20,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 88,
      poolAgeHours: 800,
      h1Buys: 180,
      h1Sells: 120,
      priceDeviationBps: 10,
      priceChange24hPct: 4.2,
    }),
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-13T05:00:00.000Z',
    warnings: [],
  }
}

describe('Widget Coin Pinning End-to-End Fix', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetGuestIdentityCacheForTests()
    await AsyncStorage.clear()
    remotePinStore.clear()
    mocks.walletState.connected = false
    mocks.walletState.account = undefined

    mocks.getTokenAudit.mockImplementation(async (mint: string) => {
      if (mint === SAMPLE_MINTS.JUP) {
        return makeAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', 1.45)
      }
      return makeAudit(SAMPLE_MINTS.SOL, 'SOL', 'Solana', 195.0)
    })
    mocks.getOpportunities.mockResolvedValue({ updatedAt: '2026-12-13T05:00:00.000Z', items: [] })
    mocks.getTrackRecord.mockResolvedValue({
      totalLocked: 0,
      graded4hCount: 0,
      graded24hCount: 0,
      hits4h: 0,
      hits24h: 0,
      winRate4hPct: null,
      winRate24hPct: null,
      overallWinRatePct: null,
      recentEntries: [],
      updatedAt: '2026-12-13T05:00:00.000Z',
    })

    mocks.listWidgetPins.mockImplementation(async (wallet: string) => {
      const entry = remotePinStore.get(wallet) ?? { activeMint: null, pins: [] }
      return {
        walletAddress: wallet,
        activeMint: entry.activeMint,
        pins: entry.pins,
        updatedAt: '2026-12-13T05:00:00.000Z',
      }
    })

    mocks.pinCoinToWidgetApi.mockImplementation(async (payload) => {
      const entry = remotePinStore.get(payload.walletAddress) ?? { activeMint: null, pins: [] }
      const existingIdx = entry.pins.findIndex((p) => p.mint === payload.mint)
      const alreadyPinned = existingIdx >= 0
      const item: WidgetPinItem = {
        mint: payload.mint,
        symbol: payload.symbol,
        name: payload.name ?? null,
        pinnedAt: alreadyPinned ? entry.pins[existingIdx].pinnedAt : '2026-12-13T05:00:00.000Z',
        snapshot: payload.snapshot,
      }
      if (alreadyPinned) {
        entry.pins[existingIdx] = item
      } else {
        entry.pins.push(item)
      }
      if (payload.setActive !== false || !entry.activeMint) {
        entry.activeMint = payload.mint
      }
      remotePinStore.set(payload.walletAddress, entry)
      return {
        alreadyPinned,
        activeMint: entry.activeMint,
        pins: [...entry.pins],
        updatedAt: '2026-12-13T05:00:00.000Z',
      }
    })

    mocks.unpinCoinFromWidgetApi.mockImplementation(async (mint: string, wallet: string) => {
      const entry = remotePinStore.get(wallet) ?? { activeMint: null, pins: [] }
      entry.pins = entry.pins.filter((p) => p.mint !== mint)
      if (entry.activeMint === mint) {
        entry.activeMint = entry.pins[0]?.mint ?? null
      }
      remotePinStore.set(wallet, entry)
      return {
        walletAddress: wallet,
        activeMint: entry.activeMint,
        pins: [...entry.pins],
        updatedAt: '2026-12-13T05:00:00.000Z',
      }
    })
  })

  it('pins first coin with full mint ID, pins second coin without deleting first, handles duplicate pin safely, and passes jargon check', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Trader' }

    const screen = await wrapSafe(<ForecastScreen />)
    expect(await screen.findByTestId('forecast-pin-widget-btn')).toBeTruthy()

    // Ensure ForecastScreen still passes primary-UI jargon ban with Pin to Widget controls
    expect(JSON.stringify(screen.toJSON()).match(BANNED_JARGON_REGEX)).toBeNull()

    // 1. Pin first coin (SOL)
    await fireEvent.press(screen.getByTestId('forecast-pin-widget-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('forecast-pin-notice').props.children).toBe('$SOL pinned to widget')
    })
    expect(mocks.pinCoinToWidgetApi).toHaveBeenCalledWith(
      expect.objectContaining({
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        setActive: true,
      }),
      expect.anything(),
    )
    expect(requestWidgetUpdate).toHaveBeenCalled()
    expect((await getPinnedWidgetSnapshot())?.mint).toBe(SAMPLE_MINTS.SOL)

    // 2. Switch to JUP and pin second coin -> SOL must NOT be deleted!
    await fireEvent.press(screen.getByTestId('forecast-coin-pill-JUP'))
    await waitFor(() => {
      expect(screen.getByText(/\$JUP · Jupiter/)).toBeTruthy()
    })
    await fireEvent.press(screen.getByTestId('forecast-pin-widget-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('forecast-pin-notice').props.children).toBe('$JUP pinned to widget')
    })

    const bar = screen.getByTestId('forecast-pinned-coins-bar')
    expect(within(bar).getByTestId('forecast-pin-chip-SOL')).toBeTruthy()
    expect(within(bar).getByTestId('forecast-pin-chip-JUP')).toBeTruthy()
    expect((await getPinnedWidgetSnapshot())?.mint).toBe(SAMPLE_MINTS.JUP)

    // 3. Pinning JUP again handles duplicate safely without adding a 3rd chip
    await fireEvent.press(screen.getByTestId('forecast-pin-widget-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('forecast-pin-notice').props.children).toBe(
        '$JUP is already pinned — widget refreshed',
      )
    })
    expect(remotePinStore.get(SAMPLE_MINTS.SOL)?.pins).toHaveLength(2)

    // 4. Unpinning JUP falls back active widget cleanly to SOL
    await fireEvent.press(screen.getByTestId('forecast-unpin-chip-JUP'))
    await waitFor(() => {
      expect(screen.queryByTestId('forecast-pin-chip-JUP')).toBeNull()
    })
    expect(screen.getByTestId('forecast-pin-chip-SOL')).toBeTruthy()
    expect((await getPinnedWidgetSnapshot())?.mint).toBe(SAMPLE_MINTS.SOL)
  })

  it('persists pinned coins across page reload and wallet logout/re-login, and surfaces unauthorized API errors', async () => {
    const userWallet = SAMPLE_MINTS.JUP
    mocks.walletState.connected = true
    mocks.walletState.account = { address: userWallet, label: 'Seeker' }

    const firstMount = await wrapSafe(<ForecastScreen />)
    await firstMount.findByTestId('forecast-pin-widget-btn')
    await fireEvent.press(firstMount.getByTestId('forecast-pin-widget-btn'))
    await waitFor(() => {
      expect(firstMount.getByTestId('forecast-pin-chip-SOL')).toBeTruthy()
    })
    await firstMount.unmount()

    // Simulate logout (wallet disconnected -> guest identity has no SOL pin)
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    const loggedOutMount = await wrapSafe(<ForecastScreen />)
    await loggedOutMount.findByTestId('forecast-pin-widget-btn')
    await waitFor(() => {
      expect(mocks.listWidgetPins).toHaveBeenCalled()
    })
    expect(loggedOutMount.queryByTestId('forecast-pinned-coins-bar')).toBeNull()
    await loggedOutMount.unmount()

    // Simulate re-login -> restores userWallet's pinned SOL coin from backend & refreshes widget
    mocks.walletState.connected = true
    mocks.walletState.account = { address: userWallet, label: 'Seeker' }
    const reloginMount = await wrapSafe(<ForecastScreen />)
    await reloginMount.findByTestId('forecast-pin-widget-btn')
    expect(await reloginMount.findByTestId('forecast-pin-chip-SOL')).toBeTruthy()
    expect((await getPinnedWidgetSnapshot())?.mint).toBe(SAMPLE_MINTS.SOL)

    // Simulate 401 unauthorized response when pinning -> shows clear error feedback
    mocks.pinCoinToWidgetApi.mockRejectedValueOnce(
      new ApiError({
        kind: 'UNAUTHORIZED',
        code: 'UNAUTHORIZED',
        status: 401,
        message: 'Unauthorized widget pin session.',
      }),
    )
    await fireEvent.press(reloginMount.getByTestId('forecast-pin-widget-btn'))
    await waitFor(() => {
      expect(reloginMount.getByTestId('forecast-pin-notice').props.children).toBe(
        'Unauthorized widget pin session.',
      )
    })
  })
})
