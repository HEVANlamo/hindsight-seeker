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
  listAlerts: vi.fn(),
  createAlert: vi.fn(),
  deleteAlert: vi.fn(),
  requestSeekerNonce: vi.fn(),
  verifySeekerWallet: vi.fn(),
  sendDevnetHindsightMemo: vi.fn(),
  requestDevnetAirdropSol: vi.fn(),
  shareWrappedCardPng: vi.fn(),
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
  archetypeTitle: 'Certified Paper Hands',
  archetypeCopy: 'Sold winners early before major rallies.',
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

    // + Any Coin sheet opens with zero Close button and validates mint input
    await fireEvent.press(screen.getByTestId('sell-any-coin-btn'))
    const anyCoinSheet = await screen.findByTestId('sell-any-coin-sheet')
    expect(within(anyCoinSheet).queryByText(/^Close$/i)).toBeNull()
    await fireEvent.changeText(screen.getByTestId('sell-any-coin-input'), 'invalid-mint')
    await fireEvent.press(screen.getByTestId('sell-any-coin-submit'))
    expect(screen.getByTestId('sell-any-coin-error')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('sell-any-coin-sheet-backdrop'))

    // Below-the-fold Past Exits
    const verdictEl = await screen.findByTestId('mirror-verdict-title')
    expect(verdictEl.props.children).toContain('Certified Paper Hands')
    expect(screen.getByTestId('story-card-got-away')).toBeTruthy()
    expect(screen.getByTestId('story-card-best-dodge')).toBeTruthy()
    expect(screen.getByTestId('story-card-sol-benchmark')).toBeTruthy()
    expect(mocks.getHindsightMirror).toHaveBeenCalledTimes(1)

    expect(screen.getByText('Sample Portfolio · Connect Yours')).toBeTruthy()
    expect(screen.getByText('SAMPLE · ACTIVE TRADER')).toBeTruthy()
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

  it('DailyChallengeScreen (Train) frames rounds around SELL NOW vs HOLD, shows vector Exit-Accuracy Ring, and reaches completion card', async () => {
    const onStreakChange = vi.fn()
    const screen = await wrapSafe(
      <DailyChallengeScreen seekerVerified onStreakChange={onStreakChange} />,
    )

    expect(await screen.findByTestId('daily-mystery-card')).toBeTruthy()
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

    for (let i = 0; i < 5; i += 1) {
      await fireEvent.press(screen.getByTestId(i % 2 === 0 ? 'daily-pick-pump' : 'daily-pick-dump'))
      const reveal = await screen.findByTestId('daily-reveal-panel')
      expect(
        within(reveal).getByText(i % 2 === 0 ? 'Great Hold! +25.0%' : 'Smart Exit! Saved 22.0%'),
      ).toBeTruthy()
      expect(screen.getByTestId('daily-pool-title').props.children).toContain(`$TOK${i}`)
      await fireEvent.press(screen.getByTestId('daily-next-card-btn'))
    }

    expect(await screen.findByTestId('daily-completion-card')).toBeTruthy()
    expect(screen.getByTestId('daily-accuracy-ring')).toBeTruthy()
    expect(screen.queryByTestId('daily-completion-sculpture')).toBeNull()
    expect(screen.getByTestId('daily-completion-score').props.children).toBe('5 / 5')
    expect(screen.getByTestId('daily-completion-verdict').props.children).toBe('Market Legend')

    // Zero raw Unicode emojis rendered anywhere inside the UI tree
    const serializedTree = JSON.stringify(screen.toJSON())
    expect(serializedTree).not.toMatch(/[🟩🟥🔥🛡️]/)

    // 5 interactive glass round tiles + 1-line summary bar
    for (let i = 0; i < 5; i += 1) {
      expect(screen.getByTestId(`daily-round-tile-${i}`)).toBeTruthy()
    }
    await fireEvent.press(screen.getByTestId('daily-round-tile-2'))
    const summaryEl = screen.getByTestId('daily-selected-tile-summary')
    expect(within(summaryEl).getByText(/\$TOK2/)).toBeTruthy()

    // Share.share still sends formatted Wordle emojis cleanly for X/Telegram
    const shareSpy = vi.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    await fireEvent.press(screen.getByTestId('daily-share-result-btn'))
    expect(shareSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('HINDSIGHT #341 · 5/5 🟩🟩🟩🟩🟩 · 🔥 1d Streak · 🛡️ Seeker Verified'),
      }),
    )
    shareSpy.mockRestore()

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

    // Inline bell icon triggers local test push & Trade Guard opens sheet
    await fireEvent.press(screen.getByTestId('watch-test-push-rule-1'))
    await waitFor(() => expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledOnce())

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

  it('DailyChallengeScreen supports Endless Arena mode with SELL NOW / HOLD, hides Tilt toggle and 1x combo badge, and shows 2x+ streak badge', async () => {
    const onEndlessStatsChange = vi.fn()
    const screen = await wrapSafe(
      <DailyChallengeScreen seekerVerified onEndlessStatsChange={onEndlessStatsChange} />,
    )

    expect(await screen.findByTestId('daily-mystery-card')).toBeTruthy()
    for (let i = 0; i < 5; i += 1) {
      await fireEvent.press(screen.getByTestId(i % 2 === 0 ? 'daily-pick-pump' : 'daily-pick-dump'))
      await fireEvent.press(screen.getByTestId('daily-next-card-btn'))
    }

    const enterEndless = await screen.findByTestId('daily-enter-endless-btn')
    await fireEvent.press(enterEndless)

    expect(await screen.findByTestId('endless-hud')).toBeTruthy()
    expect(await screen.findByTestId('endless-mystery-card')).toBeTruthy()
    expect(screen.getByTestId('train-prompt-banner')).toBeTruthy()
    expect(within(screen.getByTestId('endless-pick-dump')).getByText('SELL NOW')).toBeTruthy()
    expect(within(screen.getByTestId('endless-pick-pump')).getByText('HOLD')).toBeTruthy()
    expect(screen.queryByTestId('endless-tilt-toggle')).toBeNull()
    expect(screen.queryByTestId('endless-combo-pill')).toBeNull()
    expect(mocks.getHindsightEndless).toHaveBeenCalledWith(0, 10)
    expect(screen.getByTestId('endless-bankroll-text').props.children).toBe('$1,000')

    // 1st correct pick -> streak 1, comboMultiplier 1 -> 1x badge stays hidden!
    await fireEvent.press(screen.getByTestId('endless-pick-pump'))
    const endlessReveal = await screen.findByTestId('endless-reveal-panel')
    expect(within(endlessReveal).getByText('Great Hold! +20.0%')).toBeTruthy()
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

  it('BlindCandlestickChart toggles Candles/Line + reveal and YouSoldHereChart renders exit pill', async () => {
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
        />
      </>,
    )

    expect(screen.getByTestId('blind-candlestick-chart')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('blind-chart-mode-line'))
    await fireEvent.press(screen.getByTestId('blind-chart-mode-candles'))
    expect(screen.getByTestId('you-sold-here-chart')).toBeTruthy()
    expect(screen.getByText(/You sold here \(\$0\.5200\)/)).toBeTruthy()
  })
})
