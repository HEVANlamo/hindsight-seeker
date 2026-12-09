import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  SAMPLE_MINTS,
  computePocketRiskScore,
  type DailyChallengeResponse,
  type EndlessDeckResponse,
  type TokenAuditResponse,
  type WalletMirrorResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React from 'react'
import { Share } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AnimatedTabIcon } from '@/src/components/AnimatedTabIcon'
import { BlindCandlestickChart } from '@/src/components/BlindCandlestickChart'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { YouSoldHereChart } from '@/src/components/YouSoldHereChart'
import { DailyChallengeScreen } from '@/src/screens/DailyChallengeScreen'
import { MirrorScreen } from '@/src/screens/MirrorScreen'
import { WatchScreen } from '@/src/screens/WatchScreen'
import { DevnetFaucetError, SOLANA_FAUCET_URL } from '@/src/services/solanaTx'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getHindsightMirror: vi.fn(),
  getHindsightDaily: vi.fn(),
  getHindsightEndless: vi.fn(),
  getTokenAudit: vi.fn(),
  searchTokens: vi.fn(),
  listAlerts: vi.fn(),
  createAlert: vi.fn(),
  deleteAlert: vi.fn(),
  requestSeekerNonce: vi.fn(),
  verifySeekerWallet: vi.fn(),
  sendDevnetHindsightMemo: vi.fn(),
  requestDevnetAirdropSol: vi.fn(),
  shareWrappedCardPng: vi.fn(),
  shareDailyResultCardPng: vi.fn(),
  savePinnedWidgetSnapshot: vi.fn(),
  ensureNotificationPermissions: vi.fn(async () => true),
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
  walletState: {
    cluster: 'devnet' as 'devnet' | 'mainnet-beta',
    chainId: 'solana:devnet' as 'solana:devnet' | 'solana:mainnet',
    setCluster: vi.fn(),
    activeTransport: 'mwa' as 'seeker' | 'mwa' | null,
    walletAvailability: 'none' as const,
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
      searchTokens: mocks.searchTokens,
      getSolanaRadar: vi.fn(),
      getWalletShield: vi.fn(),
      getHindsightMirror: mocks.getHindsightMirror,
      getHindsightDaily: mocks.getHindsightDaily,
      getHindsightEndless: mocks.getHindsightEndless,
      checkTradeGuard: vi.fn(),
      buildTradeSwap: vi.fn(),
      requestSeekerNonce: mocks.requestSeekerNonce,
      verifySeekerWallet: mocks.verifySeekerWallet,
      listAlerts: mocks.listAlerts,
      createAlert: mocks.createAlert,
      deleteAlert: mocks.deleteAlert,
    },
  }
})

vi.mock('@/src/services/solanaTx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/solanaTx')>()
  return {
    ...actual,
    sendDevnetHindsightMemo: mocks.sendDevnetHindsightMemo,
    requestDevnetAirdropSol: mocks.requestDevnetAirdropSol,
  }
})

vi.mock('@/src/services/hindsightShare', () => ({
  shareWrappedCardPng: mocks.shareWrappedCardPng,
  shareDailyResultCardPng: mocks.shareDailyResultCardPng,
}))

vi.mock('@/src/widget/widgetStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/widget/widgetStorage')>()
  return {
    ...actual,
    savePinnedWidgetSnapshot: mocks.savePinnedWidgetSnapshot,
  }
})

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: mocks.ensureNotificationPermissions,
  triggerLocalAlertNotification: mocks.triggerLocalAlertNotification,
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
  triggerRiskHaptic: mocks.triggerRiskHaptic,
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

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

const DEMO_MIRROR: WalletMirrorResponse = {
  wallet: 'demo',
  displayLabel: 'Active Trader',
  isDemo: true,
  archetype: 'PAPER_HANDS',
  archetypeTitle: 'Early Exiter',
  archetypeCopy: 'Exited winning Solana positions early before their major follow-through rallies.',
  totalMissedUsd: 1850,
  totalDodgedUsd: 420,
  solBenchmarkDeltaPct: 14.5,
  actualPortfolioUsd: 2400,
  ifHeldSolUsd: 2748,
  paperHandsTop: [
    {
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      name: 'Jupiter',
      soldQty: 1000,
      exitPriceUsd: 0.52,
      currentPriceUsd: 1.45,
      exitValueUsd: 520,
      currentValueUsd: 1450,
      missedDeltaUsd: 930,
      missedDeltaPct: 178.85,
      kind: 'PAPER_HANDS',
      tradedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
  bestDodges: [
    {
      mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
      symbol: 'MNGO',
      name: 'Mango',
      soldQty: 10000,
      exitPriceUsd: 0.08,
      currentPriceUsd: 0.038,
      exitValueUsd: 800,
      currentValueUsd: 380,
      missedDeltaUsd: -420,
      missedDeltaPct: -52.5,
      kind: 'BEST_DODGE',
      tradedAt: '2026-12-02T00:00:00.000Z',
    },
  ],
  updatedAt: '2026-12-07T00:00:00.000Z',
}

const SAMPLE_DAILY: DailyChallengeResponse = {
  dateKey: '2026-12-07',
  challengeNumber: 341,
  cards: [0, 1, 2, 3, 4].map((idx) => ({
    id: `2026-12-07-${idx}-TOKEN`,
    dateKey: '2026-12-07',
    index: idx,
    mint: idx === 0 ? SAMPLE_MINTS.JUP : SAMPLE_MINTS.BONK,
    symbol: `TOK${idx}`,
    name: `Token ${idx}`,
    visibleCandles: [
      { timestamp: 1700000000, open: 1, high: 1.05, low: 0.95, close: 1.02, volume: 1000 },
      { timestamp: 1700003600, open: 1.02, high: 1.08, low: 1.0, close: 1.04, volume: 1200 },
    ],
    revealCandles: [
      { timestamp: 1700007200, open: 1.04, high: 1.35, low: 1.02, close: 1.3, volume: 2200 },
    ],
    outcome: idx % 2 === 0 ? 'PUMP' : 'DUMP',
    movePct: idx % 2 === 0 ? 25 : -22,
    liquidityUsd: 125_000,
    exit1kSlippagePct: 1.57,
    quickRiskLabel: 'SAFE · Healthy pool liquidity',
    timeframeLabel: 'Recent 1h',
  })),
  updatedAt: '2026-12-07T00:00:00.000Z',
}

const SAMPLE_AUDIT: TokenAuditResponse = {
  mint: SAMPLE_MINTS.JUP,
  found: true,
  pooled: true,
  token: {
    name: 'Jupiter',
    symbol: 'JUP',
    decimals: 6,
    imageUrl: null,
    priceUsd: 1.25,
    fdvUsd: 125_000_000,
    marketCapUsd: 90_000_000,
    volume24hUsd: 4_500_000,
    priceChange24hPct: 4.5,
    coingeckoCoinId: 'jupiter-exchange-solana',
  },
  primaryPool: {
    address: SAMPLE_MINTS.USDC,
    name: 'JUP / USDC',
    dexId: 'raydium',
    reserveUsd: 650_000,
    volume24hUsd: 4_500_000,
    priceUsd: 1.25,
    priceChange24hPct: 4.5,
    createdAt: '2024-01-01T00:00:00Z',
    poolAgeHours: 500,
    h1Buys: 100,
    h1Sells: 80,
    baseTokenAddress: SAMPLE_MINTS.JUP,
    quoteTokenAddress: SAMPLE_MINTS.USDC,
  },
  pools: [],
  ohlcvHourly: {
    available: true,
    candles: [
      { timestamp: 1700000000, open: 1.0, high: 1.1, low: 0.98, close: 1.05, volume: 1000 },
      { timestamp: 1700003600, open: 1.05, high: 1.3, low: 1.04, close: 1.25, volume: 2000 },
    ],
  },
  recentTrades: { available: false, trades: [] },
  topHolders: { available: false, top10Pct: null, holders: null },
  holdersChart: { available: false, points: null },
  security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 85 },
  jupiterSpread: { available: false, deviationBps: null, jupiterImpliedPriceUsd: null },
  exitReality: {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd: 996,
    exitSlippagePct: -0.4,
    exitLossUsd: 4,
    priceImpactPct: 0.4,
  },
  riskScore: computePocketRiskScore({
    liquidityUsd: 650_000,
    top10HolderPct: 22,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 85,
    poolAgeHours: 500,
    h1Buys: 100,
    h1Sells: 80,
    priceDeviationBps: 12,
    priceChange24hPct: 4.5,
  }),
  dataSource: 'coingecko_pro',
  cached: false,
  fetchedAt: '2026-12-07T00:00:00.000Z',
  warnings: [],
}

const SAMPLE_ENDLESS: EndlessDeckResponse = {
  deckId: 'endless-2026-12-07-10',
  cursor: 0,
  nextCursor: 10,
  hasMore: true,
  totalDeckSize: 10,
  cards: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((idx) => ({
    id: `endless-0-${idx}`,
    dateKey: '2026-12-07',
    index: idx,
    mint: SAMPLE_MINTS.JUP,
    symbol: `END${idx}`,
    name: `Endless Pool ${idx}`,
    visibleCandles: [
      { timestamp: 1700000000, open: 1, high: 1.06, low: 0.94, close: 1.02, volume: 1000 },
      { timestamp: 1700003600, open: 1.02, high: 1.09, low: 0.98, close: 1.04, volume: 1200 },
    ],
    revealCandles: [
      { timestamp: 1700007200, open: 1.04, high: 1.35, low: 1.02, close: 1.25, volume: 2200 },
    ],
    outcome: 'PUMP',
    movePct: 20,
    liquidityUsd: 125_000,
    exit1kSlippagePct: 1.57,
    quickRiskLabel: 'SAFE · Healthy pool liquidity',
    timeframeLabel: '30d History',
  })),
  updatedAt: '2026-12-07T00:00:00.000Z',
}

describe('HINDSIGHT v4.0.0 Know When to Sell Screens', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.walletState.cluster = 'devnet'
    mocks.walletState.connect.mockResolvedValue({
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      label: 'Test Wallet',
    })
    mocks.getHindsightMirror.mockResolvedValue(DEMO_MIRROR)
    mocks.getHindsightDaily.mockResolvedValue(SAMPLE_DAILY)
    mocks.getHindsightEndless.mockResolvedValue(SAMPLE_ENDLESS)
    mocks.getTokenAudit.mockResolvedValue(SAMPLE_AUDIT)
    mocks.searchTokens.mockResolvedValue({
      query: '',
      items: [],
      fetchedAt: '2026-12-07T00:00:00.000Z',
    })
    mocks.listAlerts.mockResolvedValue({
      walletAddress: SAMPLE_MINTS.SOL,
      tier: 'FREE',
      maxRules: 3,
      rules: [],
    })
    mocks.sendDevnetHindsightMemo.mockResolvedValue({
      signature: '5'.repeat(88),
      memo: 'Hindsight|memo',
      explorerUrl: `https://solscan.io/tx/${'5'.repeat(88)}?cluster=devnet`,
      cluster: 'devnet',
    })
    mocks.shareWrappedCardPng.mockResolvedValue({
      method: 'expo-sharing',
      source: 'view-shot',
      summary: 'Wrapped',
    })
    mocks.shareDailyResultCardPng.mockResolvedValue({
      method: 'expo-sharing',
      source: 'view-shot',
      summary: 'Daily Result',
    })
    mocks.savePinnedWidgetSnapshot.mockImplementation(async (s: unknown) => s)
  })

  it('MirrorScreen (Sell Check) renders live exit timing verdict, DraggableTargetChart, Set Exit Alarm, Trade Guard, Pin Widget, and Past Exits cleanly', async () => {
    const onSetBuyBackAlert = vi.fn()
    const screen = await wrapSafe(
      <MirrorScreen seekerVerified dailyStreakDays={4} onSetBuyBackAlert={onSetBuyBackAlert} />,
    )

    // Above-the-fold Sell Check hero & instruments
    expect(screen.getByText('SELL CHECK')).toBeTruthy()
    expect(screen.getByTestId('sell-coin-pill-SOL')).toBeTruthy()
    expect(screen.getByTestId('sell-coin-pill-JUP')).toBeTruthy()
    expect(screen.getByTestId('sell-coin-pill-WIF')).toBeTruthy()
    expect(screen.getByTestId('sell-coin-pill-BONK')).toBeTruthy()
    expect(screen.getByTestId('sell-any-coin-btn')).toBeTruthy()

    expect(await screen.findByTestId('sell-verdict-headline')).toBeTruthy()
    expect(screen.getByTestId('sell-verdict-headline').props.children).toBe(
      'Good Zone to Take Profit',
    )
    expect(within(screen.getByTestId('sell-verdict-badge')).getByText('SELL ZONE')).toBeTruthy()
    expect(screen.getByTestId('sell-exit-horizon-gauge')).toBeTruthy()
    expect(screen.getByTestId('sell-target-chart')).toBeTruthy()
    expect(screen.queryByTestId('mirror-sculpture')).toBeNull()

    // Set Exit Alarm forwards targetPriceUsd & condition: 'above'
    await fireEvent.press(screen.getByTestId('sell-set-alarm-btn'))
    expect(onSetBuyBackAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        condition: 'above',
      }),
    )

    // Sell Now (Trade Guard) opens PreTradeGuardSheet with zero Close button
    await fireEvent.press(screen.getByTestId('sell-trade-guard-btn'))
    const guardSheet = await screen.findByTestId('pretrade-guard-sheet')
    expect(within(guardSheet).queryByText(/^Close$/i)).toBeNull()
    await fireEvent.press(screen.getByTestId('pretrade-guard-sheet-backdrop'))

    // + Any Coin sheet opens with zero Close button, live search input, QR button, and mint validation
    await fireEvent.press(screen.getByTestId('sell-any-coin-btn'))
    const anyCoinSheet = await screen.findByTestId('sell-any-coin-sheet')
    expect(within(anyCoinSheet).queryByText(/^Close$/i)).toBeNull()
    expect(screen.getByTestId('sell-coin-search-input')).toBeTruthy()
    expect(screen.getByTestId('sell-scan-qr-btn')).toBeTruthy()
    await fireEvent.changeText(screen.getByTestId('sell-coin-search-input'), 'invalid-mint')
    await fireEvent(screen.getByTestId('sell-coin-search-input'), 'submitEditing')
    expect(screen.getByTestId('sell-any-coin-error')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('sell-any-coin-sheet-backdrop'))

    // Below-the-fold Past Exits
    const verdictEl = await screen.findByTestId('mirror-verdict-title')
    expect(verdictEl.props.children).toContain('Early Exiter')
    expect(screen.getByTestId('story-card-got-away')).toBeTruthy()
    expect(screen.getByTestId('story-card-best-dodge')).toBeTruthy()
    expect(screen.getByTestId('story-card-sol-benchmark')).toBeTruthy()
    expect(mocks.getHindsightMirror).toHaveBeenCalledTimes(1)

    expect(screen.getByText('Sample Portfolio · Connect Yours')).toBeTruthy()
    expect(screen.getByText('SAMPLE · ACTIVE TRADER')).toBeTruthy()
    expect(screen.getByTestId('mirror-sample-disclaimer').props.children).toBe(
      'SAMPLE SIMULATION · REAL COINGECKO PRICES',
    )
    expect(screen.getByTestId('mirror-benchmark-footnote').props.children).toBe(
      'Simulated $5k + 5 SOL sample vs. live CoinGecko prices',
    )
    expect(screen.getByTestId('mirror-seal-caption').props.children).toBe(
      'Records a timestamped proof of your result on Solana Devnet Memo (verifiable on Solscan).',
    )
    expect(screen.getByText('SOLD TOO EARLY')).toBeTruthy()
    expect(screen.getByText('SMARTEST EXIT')).toBeTruthy()
    expect(screen.getByText('HOLD VS. TRADE')).toBeTruthy()

    const initialTree = JSON.stringify(screen.toJSON())
    expect(initialTree).not.toMatch(/\bDemo\b/i)
    expect(initialTree).not.toContain('Touch & tilt')
    expect(initialTree).not.toContain('1 ·')
    expect(initialTree).not.toContain('2 ·')
    expect(initialTree).not.toContain('3 ·')

    // Re-selecting already-loaded 'demo' in sheet is an active no-op (0 extra API calls)
    await fireEvent.press(screen.getByTestId('mirror-wallet-pill'))
    const walletSheet = screen.getByTestId('mirror-wallet-sheet')
    expect(within(walletSheet).getByText('Connect Seeker Wallet')).toBeTruthy()
    expect(within(walletSheet).getByText('Active Trader')).toBeTruthy()
    expect(within(walletSheet).getByText('Meme Trader')).toBeTruthy()
    expect(within(walletSheet).getByText('SOL Holder')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('mirror-pick-demo'))
    expect(mocks.getHindsightMirror).toHaveBeenCalledTimes(1)

    // Past-exit Buy-Back Alert forwards condition: 'below'
    await fireEvent.press(screen.getByTestId('mirror-set-buyback-btn'))
    expect(onSetBuyBackAlert).toHaveBeenCalledWith({
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      targetPriceUsd: 0.52,
      condition: 'below',
    })

    // Seal On-Chain + Share Wrapped + Pin Widget (pins ExitTimingShortBadge!)
    await fireEvent.press(screen.getByTestId('mirror-seal-onchain-btn'))
    await waitFor(() => expect(mocks.sendDevnetHindsightMemo).toHaveBeenCalledOnce())
    expect(await screen.findByTestId('mirror-seal-success')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('mirror-share-wrapped-btn'))
    expect(mocks.shareWrappedCardPng).toHaveBeenCalledOnce()

    await fireEvent.press(screen.getByTestId('mirror-pin-widget-btn'))
    await waitFor(() => expect(mocks.savePinnedWidgetSnapshot).toHaveBeenCalledOnce())
    expect(mocks.savePinnedWidgetSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        mint: SAMPLE_MINTS.JUP,
        exitBadge: 'SELL ZONE',
      }),
    )
  })

  it('MirrorScreen shows loading state without "unavailable" while pending and offers Retry on error', async () => {
    let rejectFirst!: (err: Error) => void
    mocks.getTokenAudit
      .mockImplementationOnce(
        () =>
          new Promise<TokenAuditResponse>((_resolve, reject) => {
            rejectFirst = reject
          }),
      )
      .mockResolvedValueOnce(SAMPLE_AUDIT)

    const screen = await wrapSafe(<MirrorScreen />)
    expect(await screen.findByTestId('sell-verdict-loading')).toBeTruthy()
    expect(screen.getByTestId('target-chart-loading')).toBeTruthy()
    expect(screen.queryByText(/unavailable/i)).toBeNull()

    await act(async () => {
      rejectFirst(new Error('Network timeout'))
    })

    const retryBtn = await screen.findByTestId('sell-audit-retry-btn')
    await fireEvent.press(retryBtn)

    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledTimes(2)
    })
    expect(await screen.findByTestId('sell-verdict-headline')).toBeTruthy()
  })

  it('DailyChallengeScreen (Train) frames rounds around SELL NOW vs HOLD, shows compact header, Set Price Alarm, post-reveal timeframeLabel, and DailyResultShareCard', async () => {
    const onStreakChange = vi.fn()
    const screen = await wrapSafe(
      <DailyChallengeScreen seekerVerified onStreakChange={onStreakChange} onWatchToken={vi.fn()} />,
    )

    expect(await screen.findByTestId('daily-mystery-card')).toBeTruthy()
    expect(screen.getByTestId('daily-mode-control')).toBeTruthy()
    expect(screen.getByTestId('daily-mode-daily')).toBeTruthy()
    expect(screen.getByTestId('daily-mode-endless')).toBeTruthy()
    expect(screen.getByTestId('daily-accuracy-ring')).toBeTruthy()
    expect(screen.getByTestId('train-prompt-banner')).toBeTruthy()
    expect(
      within(screen.getByTestId('train-prompt-banner')).getByText(
        'You hold $1,000 right now · SELL NOW or HOLD for 6h?',
      ),
    ).toBeTruthy()
    expect(within(screen.getByTestId('daily-pick-dump')).getByText('SELL NOW')).toBeTruthy()
    expect(within(screen.getByTestId('daily-pick-pump')).getByText('HOLD')).toBeTruthy()
    expect(screen.getByTestId('daily-pool-title').props.children).toBe('Mystery Pool 1/5')
    // timeframeLabel must stay hidden pre-reveal
    expect(screen.queryByTestId('daily-timeframe-pill')).toBeNull()

    for (let i = 0; i < 5; i += 1) {
      await fireEvent.press(screen.getByTestId(i % 2 === 0 ? 'daily-pick-pump' : 'daily-pick-dump'))
      const reveal = await screen.findByTestId('daily-reveal-panel')
      expect(
        within(reveal).getByText(i % 2 === 0 ? 'Great Hold! +25.0%' : 'Smart Exit! Saved 22.0%'),
      ).toBeTruthy()
      expect(within(screen.getByTestId('daily-timeframe-pill')).getByText('Recent 1h')).toBeTruthy()
      expect(within(screen.getByTestId('daily-watch-token-btn')).getByText('Set Price Alarm')).toBeTruthy()
      expect(screen.getByTestId('daily-pool-title').props.children).toContain(`$TOK${i}`)
      await fireEvent.press(screen.getByTestId('daily-next-card-btn'))
    }

    expect(await screen.findByTestId('daily-completion-card')).toBeTruthy()
    expect(screen.getByText('Exit Trainer')).toBeTruthy()
    expect(screen.getByTestId('daily-accuracy-ring')).toBeTruthy()
    expect(screen.getByTestId('daily-result-share-card')).toBeTruthy()
    expect(within(screen.getByTestId('daily-result-share-card')).getByText('HINDSIGHT EXIT TRAINER · 2026-12-07')).toBeTruthy()
    expect(within(screen.getByTestId('daily-result-share-card')).getByText('Data by CoinGecko')).toBeTruthy()
    expect(within(screen.getByTestId('daily-tile-watch-btn')).getByText('Set Price Alarm')).toBeTruthy()
    expect(screen.queryByTestId('daily-completion-sculpture')).toBeNull()
    expect(screen.queryByTestId('daily-celebration-hero')).toBeNull()
    expect(screen.getByTestId('daily-completion-summary')).toBeTruthy()
    expect(screen.getByTestId('daily-completion-candlestick-chart')).toBeTruthy()
    expect(screen.getByTestId('daily-completion-score').props.children).toBe('5/5')
    expect(screen.getByTestId('daily-completion-verdict').props.children).toBe('Market Legend')

    // Zero raw Unicode emojis rendered anywhere inside the UI tree & no duplicate celebrationHero
    const serializedTree = JSON.stringify(screen.toJSON())
    expect(serializedTree).not.toMatch(/[🟩🟥🔥🛡️]/)
    expect(serializedTree).not.toContain('celebrationHero')

    // 5 interactive glass round tiles + 1-line summary bar + in-place center BlindCandlestickChart switching
    for (let i = 0; i < 5; i += 1) {
      expect(screen.getByTestId(`daily-round-tile-${i}`)).toBeTruthy()
    }
    await fireEvent.press(screen.getByTestId('daily-round-tile-2'))
    const summaryEl = screen.getByTestId('daily-selected-tile-summary')
    expect(within(summaryEl).getByText(/\$TOK2/)).toBeTruthy()
    expect(screen.getByTestId('daily-completion-candlestick-chart')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('daily-round-tile-4'))
    expect(within(screen.getByTestId('daily-selected-tile-summary')).getByText(/\$TOK4/)).toBeTruthy()
    expect(screen.getByTestId('daily-completion-candlestick-chart')).toBeTruthy()

    // Share Result invokes shareDailyResultCardPng
    await fireEvent.press(screen.getByTestId('daily-share-result-btn'))
    await waitFor(() => expect(mocks.shareDailyResultCardPng).toHaveBeenCalledOnce())
    expect(mocks.shareDailyResultCardPng).toHaveBeenCalledWith(
      expect.objectContaining({
        challengeNumber: 341,
        results: [true, true, true, true, true],
        streakDays: 1,
        seekerVerified: true,
      }),
    )

    await fireEvent.press(screen.getByTestId('daily-seal-streak-btn'))
    await waitFor(() => expect(mocks.sendDevnetHindsightMemo).toHaveBeenCalledOnce())
  })

  it('WatchScreen (Alarms) renders empty bell graphic, 1-tap starter buttons, AlarmProgressRail with inline Trade Guard/test push, single-bounce SIWS, and prefill condition sync', async () => {
    const onVerificationUpdate = vi.fn()
    mocks.walletState.connected = true
    mocks.walletState.account = {
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      label: 'Seeker Wallet',
    }
    mocks.requestSeekerNonce.mockResolvedValue({
      nonce: '1234567890abcdef',
      domain: 'tapcheck.app',
      uri: 'https://tapcheck.app',
      statement: 'Verify Seeker',
      version: '1',
      chainId: 'solana:mainnet',
      issuedAt: '2026-12-07T00:00:00.000Z',
      expirationTime: '2026-12-07T00:05:00.000Z',
    })
    mocks.walletState.signIn.mockResolvedValue({
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      signature: new Array(64).fill(1),
      signedMessage: [1, 2, 3],
    })
    mocks.verifySeekerWallet.mockResolvedValue({
      verified: true,
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      hasSgt: true,
      sgtMints: ['SgtMint1111111111111111111111111111111111'],
      primarySgtMint: 'SgtMint1111111111111111111111111111111111',
      isFirstClaimForSgt: true,
      sgtAlreadyClaimedByOtherWallet: false,
      skrBalance: 42.5,
      tier: 'SEEKER_PRO',
      devAllowlisted: false,
      verifiedAt: '2026-12-07T00:00:00.000Z',
    })
    mocks.createAlert.mockResolvedValue({
      rule: {
        id: 'rule-1',
        walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition: 'above',
        threshold: 1.375,
        enabled: true,
        createdAt: '2026-12-07T00:00:00.000Z',
      },
      list: {
        walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
        tier: 'FREE',
        maxRules: 3,
        rules: [
          {
            id: 'rule-1',
            walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            metric: 'price_usd',
            condition: 'above',
            threshold: 1.375,
            enabled: true,
            createdAt: '2026-12-07T00:00:00.000Z',
          },
        ],
      },
    })

    const screen = await wrapSafe(
      <WatchScreen onVerificationUpdate={onVerificationUpdate} />,
    )

    expect(await screen.findByTestId('watch-empty-state')).toBeTruthy()
    expect(screen.getByTestId('watch-empty-bell-svg')).toBeTruthy()
    expect(screen.queryByTestId('watch-compass-sculpture')).toBeNull()
    expect(screen.getByText('ALARMS')).toBeTruthy()
    expect(screen.getByText('Exit & Price Alarms')).toBeTruthy()
    expect(screen.getByTestId('watch-starter-tp-btn')).toBeTruthy()
    expect(screen.getByTestId('watch-starter-dip-btn')).toBeTruthy()
    expect(screen.getByTestId('watch-open-create-btn')).toBeTruthy()
    expect(screen.queryByTestId('watch-sgt-verified-badge')).toBeNull()

    // 1-tap + Take Profit (+10% on $JUP) creates an 'above' alarm and renders AlarmProgressRail
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)
    })
    await fireEvent.press(screen.getByTestId('watch-starter-tp-btn'))
    await waitFor(() => {
      expect(mocks.createAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.375,
        }),
      )
    })

    expect(await screen.findByTestId('watch-rule-rule-1')).toBeTruthy()

    // Inline Test pill triggers local [Test Preview] push & Trade Guard opens sheet
    await fireEvent.press(screen.getByTestId('watch-test-push-rule-1'))
    await waitFor(() => expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledOnce())
    expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '[Test Preview] $JUP Alarm',
        body: expect.stringContaining('Preview only — real alert fires when $JUP rises above'),
      }),
    )

    await fireEvent.press(screen.getByTestId('watch-guard-rule-1'))
    expect(await screen.findByTestId('pretrade-guard-sheet')).toBeTruthy()

    // Single-bounce SIWS hides Verify button and displays verified badge
    await fireEvent.press(screen.getByTestId('watch-verify-sgt-btn'))
    expect(await screen.findByTestId('watch-sgt-verified-badge')).toBeTruthy()
    expect(screen.queryByTestId('watch-verify-sgt-btn')).toBeNull()
    expect(onVerificationUpdate).toHaveBeenCalled()

    // Prefill alert opens InteractiveLiquidSheet with zero Close button & synced condition
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <WatchScreen
          prefillAlert={{
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            targetPriceUsd: 0.52,
            condition: 'above',
            nonce: 999,
          }}
          onVerificationUpdate={onVerificationUpdate}
        />
      </SafeAreaProvider>,
    )

    const sheet = await screen.findByTestId('watch-create-alert-sheet')
    expect(within(sheet).queryByText(/^Close$/i)).toBeNull()
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('0.52')
    expect(screen.getByTestId('watch-cond-above').props.accessibilityState?.selected).toBe(true)
  })

  it('MirrorScreen prevents double $$ tickers ($WIF -> Sold $WIF), preserves exact USD < $10K, and auto-copies address on Devnet faucet rate limit', async () => {
    mocks.getHindsightMirror.mockResolvedValueOnce({
      ...DEMO_MIRROR,
      paperHandsTop: [
        {
          ...DEMO_MIRROR.paperHandsTop[0],
          symbol: '$WIF',
          exitValueUsd: 1000,
          currentValueUsd: 1016.54,
          missedDeltaUsd: 16.54,
          missedDeltaPct: 1.65,
        },
      ],
    })
    mocks.sendDevnetHindsightMemo.mockRejectedValueOnce(new Error('AccountNotFound'))
    mocks.requestDevnetAirdropSol.mockRejectedValueOnce(
      new DevnetFaucetError('Devnet faucet is temporarily busy', { rateLimited: true }),
    )

    const screen = await wrapSafe(<MirrorScreen />)
    expect(await screen.findByTestId('mirror-verdict-title')).toBeTruthy()

    const treeText = JSON.stringify(screen.toJSON())
    expect(treeText).not.toContain('$$WIF')
    expect(treeText).not.toContain('Touch & tilt')
    expect(screen.getByText(/Sold \$WIF at/)).toBeTruthy()
    expect(screen.getByText(/Holding would be worth \+\$16\.54 more today\./)).toBeTruthy()

    await fireEvent.press(screen.getByTestId('mirror-seal-onchain-btn'))
    expect(await screen.findByTestId('mirror-airdrop-btn')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('mirror-airdrop-btn'))
    const openFaucetPill = await screen.findByTestId('mirror-open-faucet-btn')
    expect(Clipboard.setString).toHaveBeenCalledWith('4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou')

    await fireEvent.press(openFaucetPill)
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(SOLANA_FAUCET_URL)
  })

  it('WatchScreen auto-copies wallet address and opens Solana Faucet when Devnet faucet is busy', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = {
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      label: 'Seeker Wallet',
    }
    mocks.requestDevnetAirdropSol.mockRejectedValueOnce(
      new DevnetFaucetError('Devnet faucet is temporarily busy', { rateLimited: true }),
    )

    const screen = await wrapSafe(<WatchScreen />)
    expect(await screen.findByTestId('watch-empty-state')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('watch-airdrop-btn'))
    const faucetBtn = await screen.findByTestId('watch-open-faucet-btn')
    expect(Clipboard.setString).toHaveBeenCalledWith('4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou')

    await fireEvent.press(faucetBtn)
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(SOLANA_FAUCET_URL)
  })

  it('renders v4.0.0 AnimatedTabIcon (horizon pulse, white flame core + 3 sparks, bell ring) inside FloatingTabBar cleanly', async () => {
    const screen = await wrapSafe(
      <>
        <AnimatedTabIcon testID="anim-mirror" kind="mirror" focused color="#007AFF" />
        <AnimatedTabIcon testID="anim-daily" kind="daily" focused color="#007AFF" />
        <AnimatedTabIcon testID="anim-watch" kind="watch" focused color="#007AFF" />
        <FloatingTabBar activeIndex={1} />
      </>,
    )

    const dailyJson = JSON.stringify(screen.getByTestId('anim-daily').toJSON())
    expect(dailyJson).not.toContain('#F59E0B')
    expect(dailyJson).toContain('#FFFFFF')
    // 3 spark circles
    expect(dailyJson.match(/"type":"Circle"/g)?.length).toBe(3)

    expect(screen.getByTestId('tab-icon-index')).toBeTruthy()
    expect(screen.getByTestId('tab-icon-shield')).toBeTruthy()
    expect(screen.getByTestId('tab-icon-alerts')).toBeTruthy()
    expect(screen.getByText('Sell Check')).toBeTruthy()
    expect(screen.getByText('Train')).toBeTruthy()
    expect(screen.getByText('Alarms')).toBeTruthy()

    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <>
          <AnimatedTabIcon testID="anim-daily" kind="daily" focused={false} color="#5B6475" />
          <FloatingTabBar activeIndex={2} />
        </>
      </SafeAreaProvider>,
    )
    const unfocusedDailyJson = JSON.stringify(screen.getByTestId('anim-daily').toJSON())
    expect(unfocusedDailyJson).not.toContain('#FFFFFF')
  })

  it('DailyChallengeScreen supports Endless Arena mode with SELL NOW / HOLD, post-reveal timeframeLabel, Set Price Alarm, hides Tilt toggle and 1x combo badge, and shows 2x+ streak badge', async () => {
    const onEndlessStatsChange = vi.fn()
    const screen = await wrapSafe(
      <DailyChallengeScreen
        seekerVerified
        onEndlessStatsChange={onEndlessStatsChange}
        onWatchToken={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('daily-mystery-card')).toBeTruthy()
    for (let i = 0; i < 5; i += 1) {
      await fireEvent.press(screen.getByTestId(i % 2 === 0 ? 'daily-pick-pump' : 'daily-pick-dump'))
      await fireEvent.press(screen.getByTestId('daily-next-card-btn'))
    }

    const enterEndless = await screen.findByTestId('daily-enter-endless-btn')
    await fireEvent.press(enterEndless)

    expect(await screen.findByTestId('endless-hud')).toBeTruthy()
    expect(screen.getByText('Endless Arena')).toBeTruthy()
    expect(await screen.findByTestId('endless-mystery-card')).toBeTruthy()
    expect(screen.getByTestId('train-prompt-banner')).toBeTruthy()
    expect(within(screen.getByTestId('endless-pick-dump')).getByText('SELL NOW')).toBeTruthy()
    expect(within(screen.getByTestId('endless-pick-pump')).getByText('HOLD')).toBeTruthy()
    expect(screen.queryByTestId('endless-tilt-toggle')).toBeNull()
    expect(screen.queryByTestId('endless-combo-pill')).toBeNull()
    expect(screen.queryByTestId('endless-timeframe-pill')).toBeNull()
    expect(mocks.getHindsightEndless).toHaveBeenCalledWith(0, 10)
    expect(screen.getByTestId('endless-bankroll-text').props.children).toBe('$1,000')

    // 1st correct pick -> streak 1, comboMultiplier 1 -> 1x badge stays hidden!
    await fireEvent.press(screen.getByTestId('endless-pick-pump'))
    const endlessReveal = await screen.findByTestId('endless-reveal-panel')
    expect(within(endlessReveal).getByText('Great Hold! +20.0%')).toBeTruthy()
    expect(within(screen.getByTestId('endless-timeframe-pill')).getByText('30d History')).toBeTruthy()
    expect(within(screen.getByTestId('endless-watch-token-btn')).getByText('Set Price Alarm')).toBeTruthy()
    expect(screen.queryByTestId('endless-combo-pill')).toBeNull()
    expect(onEndlessStatsChange).toHaveBeenCalledWith(1, 'ROOKIE')

    // Advance card -> 2nd correct pick -> streak 2, comboMultiplier 2 -> glowing 2× badge appears!
    await fireEvent.press(screen.getByTestId('endless-next-card-btn'))
    expect(screen.getByTestId('endless-pool-title').props.children).toBe('Mystery Pool #2')
    await fireEvent.press(screen.getByTestId('endless-pick-pump'))
    const comboBadge = await screen.findByTestId('endless-combo-pill')
    expect(within(comboBadge).getByText('2×')).toBeTruthy()
  })

  it('MirrorScreen renders 3 preset chips, validates .skr domain input, and toggles YouSoldHereChart', async () => {
    mocks.getHindsightMirror
      .mockResolvedValueOnce({
        ...DEMO_MIRROR,
        paperHandsTop: [
          {
            ...DEMO_MIRROR.paperHandsTop[0],
            exitOhlcvCandles: [
              { timestamp: 1700000000, open: 0.52, high: 0.6, low: 0.5, close: 0.55, volume: 1000 },
              { timestamp: 1700086400, open: 0.55, high: 1.5, low: 0.54, close: 1.45, volume: 2000 },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        ...DEMO_MIRROR,
        wallet: 'degen',
        displayLabel: 'Meme Trader',
      })
      .mockResolvedValueOnce({
        ...DEMO_MIRROR,
        wallet: SAMPLE_MINTS.SOL,
        displayLabel: 'seeker.skr',
        isDemo: false,
      })

    const screen = await wrapSafe(<MirrorScreen />)
    expect(await screen.findByTestId('mirror-toggle-got-away-chart')).toBeTruthy()
    expect(screen.queryByTestId('mirror-got-away-chart')).toBeNull()

    await fireEvent.press(screen.getByTestId('mirror-toggle-got-away-chart'))
    expect(screen.getByTestId('mirror-got-away-chart')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('mirror-wallet-pill'))
    expect(screen.getByTestId('mirror-pick-demo')).toBeTruthy()
    expect(screen.getByTestId('mirror-pick-degen')).toBeTruthy()
    expect(screen.getByTestId('mirror-pick-diamond')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('mirror-pick-degen'))
    await waitFor(() => expect(mocks.getHindsightMirror).toHaveBeenCalledWith('degen'))

    await fireEvent.press(screen.getByTestId('mirror-wallet-pill'))
    await fireEvent.changeText(screen.getByTestId('mirror-wallet-input'), 'Seeker.SKR')
    await fireEvent.press(screen.getByTestId('mirror-wallet-submit'))
    await waitFor(() => expect(mocks.getHindsightMirror).toHaveBeenCalledWith('seeker.skr'))
  })

  it('BlindCandlestickChart toggles Candles/Line + reveal and YouSoldHereChart splits pre-exit slate curve + dashed divider with exitCandleIndex', async () => {
    const exitCandles = [
      { timestamp: 1700000000, open: 0.4, high: 0.45, low: 0.38, close: 0.42, volume: 1000 },
      { timestamp: 1700043200, open: 0.42, high: 0.5, low: 0.41, close: 0.48, volume: 1100 },
      { timestamp: 1700086400, open: 0.48, high: 0.55, low: 0.47, close: 0.52, volume: 1200 },
      { timestamp: 1700129600, open: 0.52, high: 1.0, low: 0.51, close: 0.95, volume: 1800 },
      { timestamp: 1700172800, open: 0.95, high: 1.5, low: 0.92, close: 1.45, volume: 2200 },
    ]
    const screen = await wrapSafe(
      <>
        <BlindCandlestickChart
          visibleCandles={SAMPLE_ENDLESS.cards[0].visibleCandles}
          revealCandles={SAMPLE_ENDLESS.cards[0].revealCandles}
          revealed={false}
          outcome="PUMP"
          movePct={20}
        />
        <YouSoldHereChart
          symbol="$WIF"
          exitPriceUsd={0.52}
          currentPriceUsd={1.45}
          kind="PAPER_HANDS"
          candles={exitCandles}
          exitCandleIndex={2}
        />
      </>,
    )

    expect(screen.getByTestId('blind-candlestick-chart')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('blind-chart-mode-line'))
    await fireEvent.press(screen.getByTestId('blind-chart-mode-candles'))
    const chartEl = screen.getByTestId('you-sold-here-chart')
    expect(chartEl).toBeTruthy()
    expect(screen.getByText(/You sold here \(\$0\.5200\)/)).toBeTruthy()
    const chartJson = JSON.stringify(chartEl.toJSON())
    expect(chartJson).toContain('#94A3B8')
    expect(chartJson).toContain('3,3')
    expect(chartJson).toContain('#D97706')
  })

  it('MirrorScreen auto-switches from demo to connected wallet address and supports live search + QR scanner in + Any Coin sheet', async () => {
    const connectedAddr = '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou'
    mocks.walletState.connected = true
    mocks.walletState.account = { address: connectedAddr, label: 'Seeker Wallet' }
    mocks.getHindsightMirror.mockResolvedValue({
      ...DEMO_MIRROR,
      wallet: connectedAddr,
      displayLabel: '4h4Z...gBou',
      isDemo: false,
    })
    mocks.searchTokens.mockResolvedValue({
      query: 'orca',
      items: [
        {
          mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
          symbol: 'ORCA',
          name: 'Orca',
          priceUsd: 3.45,
          liquidityUsd: 2_500_000,
          volume24hUsd: 850_000,
          imageUrl: null,
        },
        {
          mint: '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj',
          symbol: 'STSOL',
          name: 'Lido Staked SOL',
          priceUsd: 210.5,
          liquidityUsd: 5_000_000,
          volume24hUsd: 1_200_000,
          imageUrl: null,
        },
      ],
      fetchedAt: '2026-12-08T10:00:00.000Z',
    })

    const screen = await wrapSafe(<MirrorScreen />)
    await waitFor(() => {
      expect(mocks.getHindsightMirror).toHaveBeenCalledWith(connectedAddr)
    })
    expect(screen.queryByTestId('mirror-sample-disclaimer')).toBeNull()

    await fireEvent.press(screen.getByTestId('sell-any-coin-btn'))
    await fireEvent.changeText(screen.getByTestId('sell-coin-search-input'), 'orca')
    await waitFor(() => {
      expect(mocks.searchTokens).toHaveBeenCalledWith('orca')
    })

    const stsolOption = await screen.findByTestId('sell-coin-option-STSOL')
    await fireEvent.press(stsolOption)
    await waitFor(() => {
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(
        '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj',
      )
    })

    // Reopen + Any Coin sheet and press Scan QR -> opens QrScannerModal
    await fireEvent.press(screen.getByTestId('sell-any-coin-btn'))
    await fireEvent.press(screen.getByTestId('sell-scan-qr-btn'))
    expect(await screen.findByTestId('qr-scanner-modal')).toBeTruthy()
  })

  it('WatchScreen Custom Target sheet supports live coin search, preset chips, QR scanner, and Live Alarm Evaluator fires Hindsight Alarm Hit once', async () => {
    const hitRule = {
      id: 'rule-hit-1',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'price_usd' as const,
      condition: 'above' as const,
      threshold: 1.2,
      active: true,
      createdAt: '2026-12-08T10:00:00.000Z',
    }
    mocks.listAlerts.mockResolvedValue({
      walletAddress: SAMPLE_MINTS.SOL,
      tier: 'FREE',
      maxRules: 3,
      rules: [hitRule],
    })
    mocks.searchTokens.mockResolvedValue({
      query: 'pyth',
      items: [
        {
          mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
          symbol: 'PYTH',
          name: 'Pyth Network',
          priceUsd: 0.5,
          liquidityUsd: 3_000_000,
          volume24hUsd: 900_000,
          imageUrl: null,
        },
      ],
      fetchedAt: '2026-12-08T10:00:00.000Z',
    })

    const screen = await wrapSafe(<WatchScreen />)

    // Live Alarm Evaluator renders TARGET HIT badge and fires Hindsight Alarm Hit once
    expect(await screen.findByTestId('watch-triggered-rule-hit-1')).toBeTruthy()
    expect(screen.getByText('TARGET HIT')).toBeTruthy()
    await waitFor(() => {
      expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledTimes(1)
    })
    expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        mint: SAMPLE_MINTS.JUP,
        title: 'Hindsight Alarm Hit: $JUP',
        body: 'Hindsight Alarm Hit: $JUP crossed $1.20!',
      }),
    )

    // Rerender does not duplicate Hindsight Alarm Hit notification for the same crossing
    await screen.rerender(
      <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
        <WatchScreen />
      </SafeAreaProvider>,
    )
    expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledTimes(1)

    // Open Custom Target sheet -> test live search, preset chips, and QR scanner
    await fireEvent.press(screen.getByTestId('watch-open-create-btn'))
    expect(await screen.findByTestId('watch-create-alert-sheet')).toBeTruthy()
    await fireEvent.changeText(screen.getByTestId('watch-coin-search-input'), 'pyth')
    await waitFor(() => {
      expect(mocks.searchTokens).toHaveBeenCalledWith('pyth')
    })

    const pythPick = await screen.findByTestId('watch-coin-pick-PYTH')
    await fireEvent.press(pythPick)
    expect(screen.getByTestId('watch-alert-symbol-input').props.value).toBe('PYTH')

    await fireEvent.press(screen.getByTestId('watch-preset-plus10'))
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('0.55')
    await fireEvent.press(screen.getByTestId('watch-preset-plus25'))
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('0.625')
    await fireEvent.press(screen.getByTestId('watch-preset-dip8'))
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('0.46')

    await fireEvent.press(screen.getByTestId('watch-scan-qr-btn'))
    expect(await screen.findByTestId('qr-scanner-modal')).toBeTruthy()
  })
})
