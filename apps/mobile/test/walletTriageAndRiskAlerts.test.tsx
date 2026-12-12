import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  computePocketRiskScore,
  SAMPLE_MINTS,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import React from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletSeekerSheet } from '@/src/components/WalletSeekerSheet'
import { WatchScreen } from '@/src/screens/WatchScreen'
import {
  fetchWalletTriage,
  normalizeTriageResponse,
} from '@/src/services/triageClient'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  searchTokens: vi.fn(),
  getWalletShield: vi.fn(),
  listAlerts: vi.fn(),
  createAlert: vi.fn(),
  deleteAlert: vi.fn(),
  requestSeekerNonce: vi.fn(),
  verifySeekerWallet: vi.fn(),
  ensureNotificationPermissions: vi.fn(async () => true),
  getAndRegisterExpoPushToken: vi.fn(async () => 'ExponentPushToken[mock-token]'),
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
  triggerSuccessHaptic: vi.fn(async () => undefined),
  walletState: {
    cluster: 'mainnet-beta' as 'devnet' | 'mainnet-beta',
    chainId: 'solana:mainnet' as 'solana:devnet' | 'solana:mainnet',
    setCluster: vi.fn(),
    activeTransport: 'seeker' as 'seeker' | 'mwa' | null,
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
      getWalletShield: mocks.getWalletShield,
      getTrackRecord: vi.fn(),
      recordPrediction: vi.fn(),
      registerPushToken: vi.fn(),
      getHindsightMirror: vi.fn(),
      getHindsightDaily: vi.fn(),
      getHindsightEndless: vi.fn(),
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

vi.mock('@/src/widget/widgetStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/widget/widgetStorage')>()
  return {
    ...actual,
    syncAlarmsToWidget: vi.fn(async () => undefined),
    savePinnedWidgetSnapshot: vi.fn(async (snap) => snap),
  }
})

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: mocks.ensureNotificationPermissions,
  getAndRegisterExpoPushToken: mocks.getAndRegisterExpoPushToken,
  triggerLocalAlertNotification: mocks.triggerLocalAlertNotification,
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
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

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function buildAuditWithForecast(
  mint: string,
  symbol: string,
  priceUsd: number,
  dropProb4hPct: number,
  dropProb24hPct: number,
): TokenAuditResponse {
  const riskScore = computePocketRiskScore({
    liquidityUsd: 1_200_000,
    top10HolderPct: 22,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 84,
    poolAgeHours: 600,
    h1Buys: 150,
    h1Sells: 140,
    priceDeviationBps: 12,
    priceChange24hPct: -3.2,
  })
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name: symbol,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd,
      fdvUsd: 100_000_000,
      marketCapUsd: 80_000_000,
      volume24hUsd: 4_000_000,
      priceChange24hPct: -3.2,
      coingeckoCoinId: null,
    },
    primaryPool: null,
    pools: [],
    ohlcvHourly: {
      available: true,
      candles: [
        { timestamp: 1700000000, open: priceUsd, high: priceUsd * 1.05, low: priceUsd * 0.95, close: priceUsd, volume: 1000 },
      ],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: false, top10Pct: null, holders: null },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 84 },
    jupiterSpread: { available: true, deviationBps: 12, jupiterImpliedPriceUsd: priceUsd },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 995,
      exitSlippagePct: -0.5,
      exitLossUsd: 5,
      priceImpactPct: 0.5,
    },
    ensembleForecast: {
      available: true,
      mint,
      evaluatedAt: '2026-12-10T06:00:00.000Z',
      currentPriceUsd: priceUsd,
      dropProb4hPct,
      dropProb12hPct: Math.round((dropProb4hPct + dropProb24hPct) / 2),
      dropProb24hPct,
      upsideProb24hPct: 24,
      modelBreakdown: {
        cnnDrop24hPct: dropProb24hPct,
        lgbmDrop24hPct: dropProb24hPct,
        analogDrop24hPct: dropProb24hPct,
        agreementCount: 3,
        agreementLabel: '3/3 signals warn of downside',
        convictionTier: 'HIGH',
      },
      analogSummary: null,
      action: dropProb24hPct >= 65 ? 'STOP_LOSS_RISK' : 'HOLD',
      takeProfitZone: { tp1Usd: priceUsd * 1.1, tp2Usd: priceUsd * 1.2, tp1Pct: 10, tp2Pct: 20 },
      stopLossZone: { slUsd: priceUsd * 0.9, slPct: 10 },
      plainSummary: 'Elevated downside probability.',
      safetyCapApplied: false,
      receiptSha256: 'a'.repeat(64),
    },
    riskScore,
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-10T06:00:00.000Z',
    warnings: [],
  }
}

describe('Portfolio Exit Triage & Model-Risk Push Alerts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.getTokenAudit.mockResolvedValue(
      buildAuditWithForecast(SAMPLE_MINTS.JUP, 'JUP', 1.25, 22, 31),
    )
    mocks.listAlerts.mockResolvedValue({
      walletAddress: SAMPLE_MINTS.SOL,
      tier: 'FREE',
      maxRules: 3,
      rules: [],
    })
  })

  it('triageClient fetches /api/wallet/:walletOrSkr/triage, sorts holdings most-urgent first, and handles errors cleanly', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
          resolvedFromSkr: 'soltrader.skr',
          totalValueUsd: 5400,
          atRiskValueUsd: 3900,
          estimatedTotalNetExitUsd: 5150,
          urgentCount: 2,
          headline: '2 positions flagged for exit or trim — BONK is highest urgency.',
          holdings: [
            {
              mint: SAMPLE_MINTS.SOL,
              symbol: 'SOL',
              amount: 10,
              priceUsd: 150,
              valueUsd: 1500,
              urgency: 'HOLD',
              urgencyScore: 12,
              action: 'HOLD',
              actionLabel: 'Hold',
              dropProb24hPct: 22,
              reason: 'Healthy exit depth.',
            },
            {
              mint: SAMPLE_MINTS.BONK,
              symbol: 'BONK',
              amount: 100_000_000,
              priceUsd: 0.000024,
              valueUsd: 2400,
              urgency: 'EXIT_NOW',
              urgencyScore: 92,
              action: 'STOP_LOSS_RISK',
              actionLabel: 'Exit Risk',
              dropProb24hPct: 78,
              reason: '24h drop risk 78%',
            },
            {
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              amount: 1000,
              priceUsd: 1.5,
              valueUsd: 1500,
              urgency: 'TRIM_PROFIT',
              urgencyScore: 68,
              action: 'TAKE_PROFIT',
              actionLabel: 'Take Profit',
              dropProb24hPct: 61,
              reason: 'Take profit zone',
            },
          ],
          warnings: [],
          updatedAt: '2026-12-10T10:00:00.000Z',
          cached: false,
        }),
    })) as unknown as typeof fetch

    const result = await fetchWalletTriage('soltrader.skr', {
      baseUrl: 'https://proxy.example.dev',
      fetchFn: fetchMock,
    })

    expect(fetchMock).toHaveBeenCalledWith(
      'https://proxy.example.dev/api/wallet/soltrader.skr/triage',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(result.resolvedFromSkr).toBe('soltrader.skr')
    expect(result.holdings.map((h) => h.symbol)).toEqual(['BONK', 'JUP', 'SOL'])
    expect(result.holdings[0].actionLabel).toBe('Exit Risk')
    expect(result.holdings[1].actionLabel).toBe('Take Profit')

    const failingFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ message: 'Unable to resolve .skr domain' }),
    })) as unknown as typeof fetch

    await expect(
      fetchWalletTriage('missing.skr', { fetchFn: failingFetch }),
    ).rejects.toThrow('Unable to resolve .skr domain')

    const normalized = normalizeTriageResponse({}, 'demo.skr')
    expect(normalized.holdings).toEqual([])
    expect(normalized.resolvedFromSkr).toBe('demo.skr')
  })

  it('WalletSeekerSheet supports Watch-Only .skr scanning when disconnected, orders bags most-urgent first, and opens selected mint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
          resolvedFromSkr: 'soltrader.skr',
          totalValueUsd: 5400,
          atRiskValueUsd: 3900,
          estimatedTotalNetExitUsd: 5150,
          urgentCount: 2,
          headline: '2 positions flagged for exit or trim — BONK is highest urgency.',
          holdings: [
            {
              mint: SAMPLE_MINTS.SOL,
              symbol: 'SOL',
              amount: 10,
              priceUsd: 150,
              valueUsd: 1500,
              exitSlippagePct: 0.4,
              estimatedNetExitUsd: 1494,
              urgency: 'HOLD',
              urgencyScore: 14,
              action: 'HOLD',
              actionLabel: 'Hold',
              dropProb24hPct: 24,
              reason: 'Low near-term drop risk.',
            },
            {
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              amount: 1000,
              priceUsd: 1.5,
              valueUsd: 1500,
              exitSlippagePct: null,
              estimatedNetExitUsd: 0,
              urgency: 'TRIM_PROFIT',
              urgencyScore: 66,
              action: 'TAKE_PROFIT',
              actionLabel: 'Take Profit',
              dropProb24hPct: 62,
              reason: '62% 24h drop odds',
            },
            {
              mint: SAMPLE_MINTS.BONK,
              symbol: 'BONK',
              amount: 100_000_000,
              priceUsd: 0.000024,
              valueUsd: 2400,
              exitSlippagePct: 2.1,
              estimatedNetExitUsd: 2349.6,
              urgency: 'EXIT_NOW',
              urgencyScore: 94,
              action: 'STOP_LOSS_RISK',
              actionLabel: 'Exit Risk',
              dropProb24hPct: 81,
              reason: '81% 24h drop risk',
            },
          ],
          warnings: [],
          updatedAt: '2026-12-10T10:00:00.000Z',
          cached: false,
        }),
    } as unknown as Response)

    const onSelectMint = vi.fn()
    const onClose = vi.fn()

    const screen = await wrapSafe(
      <WalletSeekerSheet
        visible
        onClose={onClose}
        verification={null}
        onVerificationChange={vi.fn()}
        onSelectMint={onSelectMint}
      />,
    )

    expect(screen.getByTestId('wallet-watch-only-card')).toBeTruthy()
    await fireEvent.changeText(screen.getByTestId('wallet-watch-input'), 'soltrader.skr')
    await fireEvent.press(screen.getByTestId('wallet-watch-scan-btn'))

    expect(await screen.findByTestId('wallet-triage-summary')).toBeTruthy()
    expect(screen.getByTestId('wallet-triage-total-value').props.children).toBe('$5,400')
    expect(screen.getByTestId('wallet-triage-at-risk').props.children).toBe('$3,900')
    expect(screen.getByTestId('wallet-triage-urgent-count').props.children).toBe(2)

    const jsonText = JSON.stringify(screen.toJSON())
    expect(jsonText.indexOf('$BONK')).toBeLessThan(jsonText.indexOf('$JUP'))
    expect(jsonText.indexOf('$JUP')).toBeLessThan(jsonText.indexOf('$SOL'))
    expect(within(screen.getByTestId(`wallet-holding-risk-${SAMPLE_MINTS.BONK}`)).getByText('80% dip chance (24h)')).toBeTruthy()
    expect(within(screen.getByTestId(`wallet-holding-action-${SAMPLE_MINTS.BONK}`)).getByText('Sell now')).toBeTruthy()
    expect(within(screen.getByTestId(`wallet-holding-action-${SAMPLE_MINTS.JUP}`)).getByText('Sell some')).toBeTruthy()
    expect(within(screen.getByTestId(`wallet-holding-action-${SAMPLE_MINTS.SOL}`)).getByText('Hold')).toBeTruthy()
    expect(within(screen.getByTestId(`wallet-holding-row-${SAMPLE_MINTS.JUP}`)).getByText('$1,500 · No live exit route')).toBeTruthy()

    await fireEvent.press(screen.getByTestId(`wallet-holding-row-${SAMPLE_MINTS.BONK}`))
    expect(onSelectMint).toHaveBeenCalledWith(SAMPLE_MINTS.BONK)
    expect(onClose).toHaveBeenCalled()

    fetchSpy.mockRestore()
  })

  it('WalletSeekerSheet gracefully falls back to getWalletShield balances when /triage is unavailable', async () => {
    mocks.walletState.connected = true
    mocks.walletState.account = {
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      label: 'Seeker Wallet',
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Triage down'))
    mocks.getWalletShield.mockResolvedValueOnce({
      address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
      solBalance: 4.25,
      balances: {
        available: true,
        items: [
          {
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            name: 'Jupiter',
            amount: 250,
            decimals: 6,
            priceUsd: 1.25,
            valueUsd: 312.5,
            imageUrl: null,
          },
        ],
      },
      warnings: [],
      fetchedAt: '2026-12-10T10:00:00.000Z',
    })

    const onSelectMint = vi.fn()
    const onClose = vi.fn()

    const screen = await wrapSafe(
      <WalletSeekerSheet
        visible
        onClose={onClose}
        verification={null}
        onVerificationChange={vi.fn()}
        onSelectMint={onSelectMint}
      />,
    )

    expect(await screen.findByTestId('wallet-holdings-fallback-note')).toBeTruthy()
    expect(mocks.getWalletShield).toHaveBeenCalledWith('4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou')
    const row = await screen.findByTestId(`wallet-holding-row-${SAMPLE_MINTS.JUP}`)
    await fireEvent.press(row)
    expect(onSelectMint).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)
    expect(onClose).toHaveBeenCalled()

    fetchSpy.mockRestore()
  })

  it('WatchScreen creates drop_prob_24h and drop_prob_4h risk-spike alerts with presets, renders them beside price alerts, and triggers local notification', async () => {
    const priceRule = {
      id: 'rule-price-1',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'price_usd' as const,
      condition: 'above' as const,
      threshold: 1.5,
      active: true,
      createdAt: '2026-12-10T08:00:00.000Z',
    }
    const risk24Rule = {
      id: 'rule-risk-24h',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      metric: 'drop_prob_24h' as const,
      condition: 'above' as const,
      threshold: 75,
      active: true,
      createdAt: '2026-12-10T09:00:00.000Z',
    }
    const crash4hRule = {
      id: 'rule-risk-4h',
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.BONK,
      symbol: 'BONK',
      metric: 'drop_prob_4h' as const,
      condition: 'above' as const,
      threshold: 55,
      active: true,
      createdAt: '2026-12-10T09:30:00.000Z',
    }

    mocks.getTokenAudit.mockImplementation(async (mint: string) => {
      if (mint === SAMPLE_MINTS.BONK) {
        return buildAuditWithForecast(SAMPLE_MINTS.BONK, 'BONK', 0.000024, 62, 70)
      }
      return buildAuditWithForecast(SAMPLE_MINTS.JUP, 'JUP', 1.25, 22, 31)
    })
    mocks.listAlerts.mockResolvedValue({
      walletAddress: SAMPLE_MINTS.SOL,
      tier: 'FREE',
      maxRules: 3,
      rules: [priceRule],
    })
    mocks.createAlert
      .mockResolvedValueOnce({
        rule: risk24Rule,
        list: {
          walletAddress: SAMPLE_MINTS.SOL,
          tier: 'FREE',
          maxRules: 3,
          rules: [risk24Rule, priceRule],
        },
      })
      .mockResolvedValueOnce({
        rule: crash4hRule,
        list: {
          walletAddress: SAMPLE_MINTS.SOL,
          tier: 'FREE',
          maxRules: 3,
          rules: [crash4hRule, risk24Rule, priceRule],
        },
      })

    const screen = await wrapSafe(<WatchScreen />)
    expect(await screen.findByTestId('watch-rule-rule-price-1')).toBeTruthy()

    // Open New Alert sheet and verify existing Price condition testIDs remain intact
    await fireEvent.press(screen.getByTestId('watch-open-create-btn'))
    expect(await screen.findByTestId('watch-create-alert-sheet')).toBeTruthy()
    expect(screen.getByTestId('watch-cond-below')).toBeTruthy()
    expect(screen.getByTestId('watch-cond-above')).toBeTruthy()

    // Pick JUP, switch to 24h Risk, tap 75% preset, and submit
    await fireEvent.press(await screen.findByTestId('watch-coin-pick-JUP'))
    await fireEvent.press(screen.getByTestId('watch-metric-drop24h'))
    expect(screen.getByTestId('watch-risk-preset-55')).toBeTruthy()
    expect(screen.getByTestId('watch-risk-preset-65')).toBeTruthy()
    await fireEvent.press(screen.getByTestId('watch-risk-preset-75'))
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('75')

    await fireEvent.press(screen.getByTestId('watch-submit-alert-btn'))
    await waitFor(() => {
      expect(mocks.createAlert).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          mint: SAMPLE_MINTS.JUP,
          metric: 'drop_prob_24h',
          condition: 'above',
          threshold: 75,
        }),
        { alertToken: expect.any(String) },
      )
    })
    expect((mocks.createAlert.mock.calls[0]?.[0] as { walletAddress?: string })?.walletAddress).not.toBe(
      SAMPLE_MINTS.SOL,
    )
    expect(await screen.findByText('24h 5%+ Dip >= 75%')).toBeTruthy()

    // Open again, pick BONK, switch to 4h 5%+ Dip, use default 55% preset, submit
    await fireEvent.press(screen.getByTestId('watch-open-create-btn'))
    await fireEvent.press(await screen.findByTestId('watch-coin-pick-BONK'))
    await fireEvent.press(screen.getByTestId('watch-metric-drop4h'))
    expect(screen.getByTestId('watch-alert-threshold-input').props.value).toBe('55')

    await act(async () => {
      await fireEvent.press(screen.getByTestId('watch-submit-alert-btn'))
    })
    await waitFor(() => {
      expect(mocks.createAlert).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          mint: SAMPLE_MINTS.BONK,
          symbol: 'BONK',
          metric: 'drop_prob_4h',
          condition: 'above',
          threshold: 55,
        }),
        { alertToken: expect.any(String) },
      )
    })

    expect(await screen.findByText('4h 5%+ Dip >= 55%')).toBeTruthy()
    expect(screen.getByTestId('watch-rule-rule-price-1')).toBeTruthy()

    // Hydrated BONK 4h drop risk (62%) crosses >= 55% and fires local dip alert notification
    await waitFor(() => {
      expect(mocks.triggerLocalAlertNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          mint: SAMPLE_MINTS.BONK,
          title: '$BONK 4h Dip Alert',
        }),
      )
    })
  })
})
