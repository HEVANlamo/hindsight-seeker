import { AppConfig } from '@/constants/app-config'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Clipboard from '@react-native-clipboard/clipboard'
import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import {
  type AlertRule,
  CLASSIC_RADAR_TOKENS,
  computePocketRiskScore,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type TokenAuditResponse,
  type TrackRecordResponse,
  type TradeGuardResponse,
  type WalletShieldResponse,
} from '@tapcheck/shared'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { AppState, type AppStateStatus, Linking, StyleSheet, Text } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrandIntroOverlay } from '@/src/components/BrandIntroOverlay'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { CompareShareCard } from '@/src/components/CompareShareCard'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { LiquidSegmentedControl } from '@/src/components/LiquidSegmentedControl'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { RiskBreakdownCard } from '@/src/components/RiskBreakdownCard'
import { RiskReceiptCard } from '@/src/components/RiskReceiptCard'
import { ScreenErrorBoundary } from '@/src/components/ScreenErrorBoundary'
import { WalletSeekerSheet } from '@/src/components/WalletSeekerSheet'
import { TrackRecordScreen } from '@/src/screens/TrackRecordScreen'
import { WalletShieldScreen } from '@/src/screens/WalletShieldScreen'
import { WatchScreen } from '@/src/screens/WatchScreen'
import { XRayScreen } from '@/src/screens/XRayScreen'
import { ApiError, createApiClient } from '@/src/services/apiClient'
import { saveCachedTokenAudit } from '@/src/services/auditCache'
import {
  getOrCreateGuestAlertCredentials,
  GUEST_ALERT_TOKEN_KEY,
  GUEST_OWNER_ID_KEY,
  resetGuestIdentityCacheForTests,
} from '@/src/services/guestIdentity'
import type { UseTapCheckShareIntentOptions } from '@/src/services/shareIntent'
import { TapCheckWidget } from '@/src/widget/TapCheckWidget'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getWalletShield: vi.fn(),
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
  triggerRiskHaptic: vi.fn(async () => undefined),
  triggerSelectionHaptic: vi.fn(async () => undefined),
  triggerSuccessHaptic: vi.fn(async () => undefined),
  pickAndDecodeQrFromGallery: vi.fn(async () => ({
    canceled: false,
    permissionDenied: false,
    rawText: SAMPLE_MINTS.JUP,
    mint: SAMPLE_MINTS.JUP,
  })),
  savePinnedWidgetSnapshot: vi.fn(async (s: unknown) => s),
  syncAlarmsToWidget: vi.fn(async () => undefined),
  getAndRegisterExpoPushToken: vi.fn(async () => 'ExponentPushToken[mock]'),
  shareRiskCardPng: vi.fn(async () => ({
    method: 'expo-sharing' as const,
    uri: 'file:///tmp/risk-card.png',
  })),
  ensureNotificationPermissions: vi.fn(async () => true),
  triggerLocalAlertNotification: vi.fn(async () => 'notif-1'),
  sendDevnetRiskAttestationMemo: vi.fn(async () => ({
    signature: '4'.repeat(88),
    memo: `TapCheck|mint:${SAMPLE_MINTS.JUP}|score:86|ts:1700000000`,
    explorerUrl: `https://solscan.io/tx/${'4'.repeat(88)}?cluster=devnet`,
    cluster: 'devnet' as const,
  })),
  executeMainnetSafeSwap: vi.fn(),
  precheckTradeGuard: vi.fn(),
  shareIntentMint: null as string | null,
  useTapCheckShareIntent: vi.fn((opts?: UseTapCheckShareIntentOptions) => {
    const firedRef = React.useRef(false)
    const shareMint = mocks.shareIntentMint
    React.useEffect(() => {
      if (shareMint && !firedRef.current) {
        firedRef.current = true
        opts?.onMintDetected?.(shareMint, shareMint)
      }
    }, [opts, shareMint])
    return {
      isReady: true,
      hasShareIntent: Boolean(shareMint),
      sharedMint: shareMint,
      rawSharedText: shareMint,
      shareIntent: { text: shareMint, webUrl: null, files: null, meta: null },
      resetShareIntent: vi.fn(),
      error: null,
    }
  }),
  cameraPermission: { granted: false, canAskAgain: true, status: 'denied', expires: 'never' },
  requestCameraPermission: vi.fn(async () => ({
    granted: false,
    canAskAgain: false,
    status: 'denied',
    expires: 'never',
  })),
  walletState: {
    cluster: 'devnet' as 'devnet' | 'mainnet-beta',
    chainId: 'solana:devnet' as 'solana:devnet' | 'solana:mainnet',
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
      getTrackRecord: mocks.getTrackRecord,
      recordPrediction: mocks.recordPrediction,
      registerPushToken: mocks.registerPushToken,
      checkTradeGuard: mocks.checkTradeGuard,
      buildTradeSwap: mocks.buildTradeSwap,
      requestSeekerNonce: mocks.requestSeekerNonce,
      verifySeekerWallet: mocks.verifySeekerWallet,
      listAlerts: mocks.listAlerts,
      createAlert: mocks.createAlert,
      deleteAlert: mocks.deleteAlert,
    },
  }
})

vi.mock('@/src/services/haptics', () => ({
  triggerRiskHaptic: mocks.triggerRiskHaptic,
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
}))

vi.mock('@/src/services/qrDecoder', () => ({
  pickAndDecodeQrFromGallery: mocks.pickAndDecodeQrFromGallery,
}))

vi.mock('@/src/components/TradingShareCardModal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/components/TradingShareCardModal')>()
  return {
    ...actual,
    captureAndShareViewPng: mocks.shareRiskCardPng,
  }
})

vi.mock('@/src/services/shareIntent', () => ({
  useTapCheckShareIntent: mocks.useTapCheckShareIntent,
}))

vi.mock('@/src/widget/widgetStorage', () => ({
  snapshotFromTokenAudit: vi.fn((audit: TokenAuditResponse) => ({
    mint: audit.mint,
    symbol: audit.token?.symbol ?? audit.mint.slice(0, 6),
    name: audit.token?.name ?? null,
    priceUsd: audit.token?.priceUsd ?? null,
    priceChange24hPct: audit.token?.priceChange24hPct ?? null,
    riskScore: audit.riskScore.totalScore,
    overallStatus: audit.riskScore.overallStatus,
    updatedAt: audit.fetchedAt,
  })),
  savePinnedWidgetSnapshot: mocks.savePinnedWidgetSnapshot,
  syncAlarmsToWidget: mocks.syncAlarmsToWidget,
}))

vi.mock('@/src/services/notifications', () => ({
  ensureNotificationPermissions: mocks.ensureNotificationPermissions,
  getAndRegisterExpoPushToken: mocks.getAndRegisterExpoPushToken,
  triggerLocalAlertNotification: mocks.triggerLocalAlertNotification,
}))

vi.mock('@/src/services/solanaTx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/services/solanaTx')>()
  return {
    ...actual,
    buildRiskAttestationMemoText: vi.fn(
      (mint: string, score: number, ts = 1700000000) =>
        `TapCheck|mint:${mint}|score:${Math.round(score)}|ts:${ts}`,
    ),
    sendDevnetRiskAttestationMemo: mocks.sendDevnetRiskAttestationMemo,
    precheckTradeGuard: mocks.precheckTradeGuard,
    executeMainnetSafeSwap: mocks.executeMainnetSafeSwap,
  }
})

vi.mock('@/src/services/walletAdapter', () => ({
  isWalletCancelledError: vi.fn((error: unknown) => {
    if (error instanceof SeekerConnectError) {
      return error.code === 'cancelled'
    }
    const msg = error instanceof Error ? error.message : String(error)
    return msg.includes('cancelled by user') || msg.includes('CancellationException')
  }),
  useTapCheckWallet: () => mocks.walletState,
  useCluster: () => ({
    cluster: mocks.walletState.cluster,
    chainId: mocks.walletState.chainId,
    setCluster: mocks.walletState.setCluster,
  }),
}))

vi.mock('@solana-mobile/seeker-connect-react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@solana-mobile/seeker-connect-react-native')>()
  return {
    ...actual,
  }
})

vi.mock('expo-camera', () => ({
  CameraView: (props: Record<string, unknown>) => React.createElement('CameraView', props),
  useCameraPermissions: () => [mocks.cameraPermission, mocks.requestCameraPermission],
}))

vi.mock('@react-native-clipboard/clipboard', () => ({
  default: {
    getString: vi.fn(async () => SAMPLE_MINTS.SOL),
    setString: vi.fn(),
  },
}))

function buildSampleAudit(
  mint: string,
  symbol: string,
  name: string,
  opts: {
    partial?: boolean
    pooled?: boolean
    liquidityUsd?: number | null
    exitReality?: TokenAuditResponse['exitReality']
  } = {},
): TokenAuditResponse {
  const pooled = opts.pooled ?? true
  const partial = opts.partial ?? false
  const liquidityUsd = pooled ? (opts.liquidityUsd ?? 500_000) : null

  const riskScore = computePocketRiskScore({
    liquidityUsd,
    top10HolderPct: partial ? null : 24.5,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 82,
    poolAgeHours: pooled ? 720 : null,
    h1Buys: pooled ? 120 : null,
    h1Sells: pooled ? 80 : null,
    priceDeviationBps: pooled ? 15 : null,
    priceChange24hPct: pooled ? 3.4 : null,
  })

  return {
    mint,
    found: true,
    pooled,
    token: {
      name,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd: pooled ? 1.25 : null,
      fdvUsd: pooled ? 125_000_000 : null,
      marketCapUsd: pooled ? 90_000_000 : null,
      volume24hUsd: pooled ? 4_500_000 : null,
      priceChange24hPct: pooled ? 3.4 : null,
      coingeckoCoinId: symbol.toLowerCase(),
    },
    primaryPool: pooled
      ? {
          address: SAMPLE_MINTS.USDC,
          name: `${symbol} / USDC`,
          dexId: 'raydium',
          reserveUsd: liquidityUsd,
          volume24hUsd: 4_500_000,
          priceUsd: 1.25,
          priceChange24hPct: 3.4,
          createdAt: '2024-01-01T00:00:00Z',
          poolAgeHours: 720,
          h1Buys: 120,
          h1Sells: 80,
          baseTokenAddress: mint,
          quoteTokenAddress: SAMPLE_MINTS.USDC,
        }
      : null,
    pools: [],
    ohlcvHourly: {
      available: pooled,
      candles: pooled
        ? [
            { timestamp: 1700000000, open: 1.18, high: 1.26, low: 1.15, close: 1.22, volume: 1000 },
            { timestamp: 1700003600, open: 1.22, high: 1.28, low: 1.2, close: 1.25, volume: 1200 },
          ]
        : [],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: partial
      ? {
          available: false,
          top10Pct: null,
          holders: null,
          unavailableReason: 'ANALYST_PLAN_REQUIRED',
        }
      : {
          available: true,
          top10Pct: 24.5,
          holders: [{ rank: 1, address: SAMPLE_MINTS.SOL, percentage: 12.2, balance: 1000 }],
        },
    holdersChart: partial
      ? {
          available: false,
          points: null,
          unavailableReason: 'ANALYST_PLAN_REQUIRED',
        }
      : {
          available: true,
          points: [{ timestamp: '2026-12-06T00:00:00Z', top10Pct: 24.5, holderCount: 45000 }],
        },
    security: {
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 82,
    },
    jupiterSpread: {
      available: pooled,
      deviationBps: pooled ? 15 : null,
      jupiterImpliedPriceUsd: pooled ? 1.251 : null,
    },
    exitReality:
      opts.exitReality ??
      (pooled
        ? {
            available: true,
            tradeSizeUsd: 1000,
            exit1kUsd: 996.03,
            exitSlippagePct: -0.4,
            exitLossUsd: 3.97,
            priceImpactPct: 0.4,
          }
        : {
            available: false,
            tradeSizeUsd: 1000,
            exit1kUsd: null,
            exitSlippagePct: null,
            exitLossUsd: null,
            priceImpactPct: null,
            unavailableReason: 'UNPOOLED_MINT',
          }),
    riskScore,
    dataSource: partial ? 'geckoterminal_public' : 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-06T09:00:00.000Z',
    warnings: pooled ? [] : ['UNPOOLED_MINT: No active DEX pools found for this mint'],
  }
}

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

interface RenderedJsonNode {
  type?: string
  props?: Record<string, unknown>
  children?: unknown[] | null
}

function findModalNodes(node: unknown, out: RenderedJsonNode[] = []): RenderedJsonNode[] {
  if (!node || typeof node !== 'object') {
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      findModalNodes(item, out)
    }
    return out
  }
  const el = node as RenderedJsonNode
  if (el.type === 'ModalHostView' || el.type === 'RCTModalHostView' || el.type === 'Modal') {
    out.push(el)
  }
  if (el.children) {
    findModalNodes(el.children, out)
  }
  return out
}

describe('Gate 4 UI & Contract Tests', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetGuestIdentityCacheForTests()
    await AsyncStorage.clear()
    mocks.getTokenAudit.mockReset()
    mocks.getSolanaRadar.mockReset()
    mocks.getSolanaRadar.mockResolvedValue({
      updatedAt: '2026-12-06T09:00:00.000Z',
      source: 'fallback',
      items: [...CLASSIC_RADAR_TOKENS],
    })
    mocks.getWalletShield.mockReset()
    mocks.listAlerts.mockReset()
    mocks.createAlert.mockReset()
    mocks.deleteAlert.mockReset()
    mocks.shareIntentMint = null
    mocks.walletState.connected = false
    mocks.walletState.account = undefined
    mocks.walletState.cluster = 'devnet'
    mocks.walletState.chainId = 'solana:devnet'
    mocks.cameraPermission = {
      granted: false,
      canAskAgain: true,
      status: 'denied',
      expires: 'never',
    }
  })

  describe('<CoinGeckoAttribution />', () => {
    it('renders "Data powered by CoinGecko" with fontSize >= 10 and opens both required URLs', async () => {
      const openSpy = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never)
      const screen = await wrapSafe(<CoinGeckoAttribution />)

      const labelNode = screen.getByText('Data powered by CoinGecko')
      expect(labelNode).toBeTruthy()
      const flattened = StyleSheet.flatten(labelNode.props.style)
      expect(flattened.fontSize).toBeGreaterThanOrEqual(10)

      await fireEvent.press(screen.getByTestId('coingecko-api-link'))
      expect(openSpy).toHaveBeenCalledWith('https://www.coingecko.com/en/api')

      await fireEvent.press(screen.getByTestId('geckoterminal-link'))
      expect(openSpy).toHaveBeenCalledWith('https://www.geckoterminal.com')
      openSpy.mockRestore()
    })
  })

  describe('RiskBreakdownCard', () => {
    it('starts collapsed by default, expands on toggle to show partial badge and expandable factor rows, and has no progress-bar wall', async () => {
      const fullAudit = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', { partial: false })
      const fullScreen = await wrapSafe(<RiskBreakdownCard riskScore={fullAudit.riskScore} />)
      expect(fullScreen.getByText('Why this score? · 5 checks')).toBeTruthy()
      expect(fullScreen.getByTestId('risk-breakdown-toggle').props.accessibilityState?.expanded).toBe(false)
      expect(fullScreen.queryByTestId('risk-factor-liquidity_depth')).toBeNull()

      const audit = buildSampleAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', {
        partial: true,
        liquidityUsd: 42_600,
      })

      const screen = await wrapSafe(<RiskBreakdownCard riskScore={audit.riskScore} />)

      const toggle = screen.getByTestId('risk-breakdown-toggle')
      expect(toggle.props.accessibilityState?.expanded).toBe(false)
      expect(screen.getByText('Why this score? · 5 checks · Partial')).toBeTruthy()
      expect(screen.queryByTestId('risk-partial-badge')).toBeNull()
      expect(screen.queryByTestId('risk-factor-liquidity_depth')).toBeNull()

      // Expand outer breakdown list
      await fireEvent.press(toggle)
      expect(screen.getByTestId('risk-breakdown-toggle').props.accessibilityState?.expanded).toBe(true)

      expect(screen.getByTestId('risk-partial-badge')).toBeTruthy()
      expect(screen.getByText(/Unavailable \(Analyst\+\)/)).toBeTruthy()
      expect(screen.getByText('--/25')).toBeTruthy()

      const liquidityRow = screen.getByTestId('risk-factor-liquidity_depth')
      expect(liquidityRow.props.accessibilityState?.expanded).toBe(false)
      expect(screen.queryByText(/Moderate liquidity \(\$42\.6K\)/)).toBeNull()

      await fireEvent.press(liquidityRow)
      expect(screen.getByTestId('risk-factor-liquidity_depth').props.accessibilityState?.expanded).toBe(true)
      expect(screen.getByText(/Moderate liquidity \(\$42\.6K\)/)).toBeTruthy()

      // Verify no progress-bar wall (no percentage-width bar tracks in rendered tree)
      const treeJson = JSON.stringify(screen.toJSON())
      expect(treeJson).not.toMatch(/"width":"\d+(\.\d+)?%"/)

      // Collapses back on second press
      await fireEvent.press(screen.getByTestId('risk-factor-liquidity_depth'))
      expect(screen.getByTestId('risk-factor-liquidity_depth').props.accessibilityState?.expanded).toBe(false)
      expect(screen.queryByText(/Moderate liquidity \(\$42\.6K\)/)).toBeNull()
    })
  })

  describe('XRayScreen', () => {
    it('auto-loads JUP once on mount, opens Search Sheet for SOL/JUP/MNGO, validates invalid input inside sheet, and switches Chart tabs', async () => {
      mocks.getTokenAudit
        .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
        .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL'))
        .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
        .mockResolvedValueOnce(
          buildSampleAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', {
            partial: true,
            liquidityUsd: 42_600,
          }),
        )

      const screen = await wrapSafe(<XRayScreen />)
      expect(screen.getByTestId('coingecko-attribution')).toBeTruthy()
      // First-mount auto-load consumes 1 initial audit call for SAMPLE_MINTS.JUP
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)

      // Search Sheet stays closed until xray-search-pill is pressed
      expect(screen.queryByTestId('xray-search-sheet')).toBeNull()
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      expect(screen.getByTestId('xray-search-sheet')).toBeTruthy()
      expect(within(screen.getByTestId('xray-search-sheet')).queryByText(/^Close$/i)).toBeNull()

      // Invalid input renders xray-input-error INSIDE the open Search Sheet and keeps sheet open
      await fireEvent.changeText(screen.getByTestId('xray-mint-input'), 'not-a-valid-mint')
      await fireEvent.press(screen.getByTestId('xray-scan-button'))
      const searchSheet = screen.getByTestId('xray-search-sheet')
      expect(within(searchSheet).getByTestId('xray-input-error')).toBeTruthy()

      // Select SOL from quick sample chips
      await fireEvent.press(screen.getByTestId('quick-sample-SOL'))
      expect(await screen.findByText(/Wrapped SOL \(SOL\)/)).toBeTruthy()
      expect(screen.queryByTestId('xray-search-sheet')).toBeNull()

      // Reopen Search Sheet and select JUP
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-JUP'))
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()

      // Reopen Search Sheet and select MNGO (partial Analyst+ data)
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      expect(await screen.findByText(/Mango \(MNGO\)/)).toBeTruthy()
      // SAFE and WARN audits do NOT trigger risk haptics (DANGER-only contract)
      expect(mocks.triggerRiskHaptic).not.toHaveBeenCalled()

      // Chart section defaults to Price 24h (InteractivePriceChart); switching to chart-tab-holders renders HoldersChart
      expect(screen.getByTestId('interactive-price-chart')).toBeTruthy()
      expect(screen.queryByTestId('holders-chart-card')).toBeNull()
      await fireEvent.press(screen.getByTestId('chart-tab-holders'))
      expect(screen.getByTestId('holders-chart-card')).toBeTruthy()
      expect(screen.getByTestId('holders-unavailable-box')).toBeTruthy()

      await fireEvent.press(screen.getByTestId('pin-widget-button'))
      expect(await screen.findByTestId('pin-widget-notice')).toBeTruthy()
      expect(mocks.savePinnedWidgetSnapshot).toHaveBeenCalledOnce()

      await fireEvent.press(screen.getByTestId('share-risk-card-button'))
      expect(await screen.findByTestId('share-card-notice')).toBeTruthy()
      expect(mocks.shareRiskCardPng).toHaveBeenCalledWith(
        expect.objectContaining({
          dialogTitle: expect.stringContaining('MNGO'),
        }),
      )
    })

    it('skips redundant JUP auto-load when initialMint or Share Intent is provided', async () => {
      mocks.getTokenAudit.mockResolvedValueOnce(
        buildSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL'),
      )
      const withInitial = await wrapSafe(<XRayScreen initialMint={SAMPLE_MINTS.SOL} />)
      expect(await withInitial.findByText(/Wrapped SOL \(SOL\)/)).toBeTruthy()
      expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)

      // Share Intent case
      mocks.getTokenAudit.mockReset()
      mocks.getTokenAudit.mockResolvedValueOnce(
        buildSampleAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', { partial: true }),
      )
      mocks.shareIntentMint = SAMPLE_MINTS.LONG_TAIL_SAMPLE

      const withShare = await wrapSafe(<XRayScreen />)
      expect(await withShare.findByText(/Mango \(MNGO\)/)).toBeTruthy()
      expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
      expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.LONG_TAIL_SAMPLE)
    })

    it('renders $1,000 Exit Reality pill for liquid, thin-pool, and unavailable states', async () => {
      mocks.getTokenAudit
        .mockResolvedValueOnce(
          buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
            exitReality: {
              available: true,
              tradeSizeUsd: 1000,
              exit1kUsd: 996.03,
              exitSlippagePct: 0.4,
              exitLossUsd: 3.97,
              priceImpactPct: 0.4,
            },
          }),
        )
        .mockResolvedValueOnce(
          buildSampleAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', {
            partial: true,
            liquidityUsd: 42_600,
            exitReality: {
              available: true,
              tradeSizeUsd: 1000,
              exit1kUsd: 950.53,
              exitSlippagePct: 4.95,
              exitLossUsd: 49.47,
              priceImpactPct: 4.95,
            },
          }),
        )
        .mockResolvedValueOnce(
          buildSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL', {
            exitReality: {
              available: false,
              tradeSizeUsd: 1000,
              exit1kUsd: null,
              exitSlippagePct: null,
              exitLossUsd: null,
              priceImpactPct: null,
              unavailableReason: 'NO_JUPITER_ROUTE',
            },
          }),
        )

      // initialMint skips redundant mount call so the 3 mocks map 1:1 to liquid, thin-pool, unavailable
      const screen = await wrapSafe(<XRayScreen initialMint={SAMPLE_MINTS.JUP} />)

      const liquidPill = await screen.findByTestId('exit-reality-pill')
      expect(within(liquidPill).getByText(/Sell \$1,000 → keep ~\$996\.03/)).toBeTruthy()
      expect(within(liquidPill).getByText(/-0\.40% slip/)).toBeTruthy()

      // Interactive 5-stop Exit Simulator switches stops & updates estimate
      await fireEvent.press(within(liquidPill).getByTestId('exit-stop-5000'))
      expect(within(liquidPill).getByText(/Sell \$5,000 → keep ~/)).toBeTruthy()
      expect(within(liquidPill).getByText(/est\./)).toBeTruthy()
      expect(within(liquidPill).getByTestId('exit-retention-bar')).toBeTruthy()

      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      const thinPill = await screen.findByTestId('exit-reality-pill')
      await waitFor(() => {
        expect(within(thinPill).getByText(/Sell \$1,000 → keep ~\$950\.53/)).toBeTruthy()
        expect(within(thinPill).getByText(/-4\.95% slip/)).toBeTruthy()
      })

      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-SOL'))
      const unavailPill = await screen.findByTestId('exit-reality-pill')
      await waitFor(() => {
        expect(within(unavailPill).getByText(/\$1,000 Exit: Route unavailable/)).toBeTruthy()
      })
    })

    it('renders Smart Clipboard Detector, Live Radar & Glass Shelf inside Search Sheet, zero pulse-tab-*, and opens Compare VS sheet', async () => {
      let appStateListener: ((state: AppStateStatus) => void) | null = null
      const appStateSpy = vi
        .spyOn(AppState, 'addEventListener')
        .mockImplementation((_type, listener) => {
          appStateListener = listener as (state: AppStateStatus) => void
          return { remove: vi.fn() } as unknown as ReturnType<typeof AppState.addEventListener>
        })

      try {
        mocks.getSolanaRadar.mockResolvedValueOnce({
          updatedAt: '2026-12-06T09:00:00.000Z',
          source: 'coingecko_pro',
          items: [
            {
              mint: SAMPLE_MINTS.BONK,
              symbol: 'BONK',
              name: 'Bonk',
              priceUsd: 0.00003,
              priceChange24hPct: 12.4,
              liquidityUsd: 1_200_000,
              volume24hUsd: 8_000_000,
              poolAgeHours: 1000,
              bucket: 'trending',
              quickStatus: 'SAFE',
              quickReason: 'Healthy pool liquidity',
            },
            {
              mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
              symbol: 'MNGO',
              name: 'Mango',
              priceUsd: 0.02,
              priceChange24hPct: -8.2,
              liquidityUsd: 42_000,
              volume24hUsd: 55_000,
              poolAgeHours: 12,
              bucket: 'new',
              quickStatus: 'WARN',
              quickReason: 'Moderate liquidity (<$100K)',
            },
          ],
        })

        mocks.getTokenAudit
          .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
          .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL'))

        const screen = await wrapSafe(<XRayScreen />)
        expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()

        // Main screen stays art-first (no pulse strip, no clipboard pill outside Search Sheet)
        expect(screen.queryByTestId('pulse-tab-live')).toBeNull()
        expect(screen.queryByTestId('pulse-tab-new')).toBeNull()
        expect(screen.queryByTestId('pulse-tab-classic')).toBeNull()
        expect(screen.queryByTestId('clipboard-detect-pill')).toBeNull()

        // Open Search Sheet to inspect Smart Clipboard Detector, Quick Picks, Glass Shelf & Live Radar
        await fireEvent.press(screen.getByTestId('xray-search-pill'))
        const searchSheet = await screen.findByTestId('xray-search-sheet')

        // Smart Clipboard Detector surfaces copied SOL mint without auto-auditing, and dismisses cleanly
        const clipPill = await within(searchSheet).findByTestId('clipboard-detect-pill')
        expect(within(clipPill).getByText(/Copied address · Tap to X-Ray/)).toBeTruthy()
        await fireEvent.press(within(searchSheet).getByTestId('clipboard-dismiss-button'))
        expect(within(searchSheet).queryByTestId('clipboard-detect-pill')).toBeNull()

        // AppState -> 'active' with same dismissed SOL mint keeps pill hidden
        await act(async () => {
          appStateListener?.('active')
          await Promise.resolve()
        })
        expect(within(searchSheet).queryByTestId('clipboard-detect-pill')).toBeNull()

        // AppState -> 'active' when clipboard updates to a new mint (BONK) re-surfaces pill
        vi.mocked(Clipboard.getString).mockResolvedValueOnce(SAMPLE_MINTS.BONK)
        await act(async () => {
          appStateListener?.('active')
          await Promise.resolve()
        })
        const updatedClipPill = await within(searchSheet).findByTestId('clipboard-detect-pill')
        expect(within(updatedClipPill).getByText('DezX...B263')).toBeTruthy()

        // Live on Solana gallery, Glass Shelf, and Quick Picks inside Search Sheet
        expect(within(searchSheet).getByTestId('live-radar-section')).toBeTruthy()
        expect(within(searchSheet).getByTestId('radar-card-BONK')).toBeTruthy()
        expect(within(searchSheet).getByTestId('radar-card-MNGO')).toBeTruthy()
        expect(within(searchSheet).getByTestId('quick-sample-JUP')).toBeTruthy()
        expect(within(searchSheet).getByTestId('glass-shelf-section')).toBeTruthy()
        expect(within(searchSheet).getByTestId('glass-shelf-card-JUP')).toBeTruthy()

        // Dismiss Search Sheet via backdrop before opening Compare VS Sheet
        await fireEvent.press(screen.getByTestId('xray-search-sheet-backdrop'))
        expect(screen.queryByTestId('xray-search-sheet')).toBeNull()

        // Open Compare VS Sheet
        await fireEvent.press(screen.getByTestId('open-compare-button'))
        const compareSheet = await screen.findByTestId('compare-token-sheet')
        expect(compareSheet).toBeTruthy()
        expect(within(compareSheet).queryByText(/^Close$/i)).toBeNull()
        await waitFor(() => {
          expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
        })
      } finally {
        appStateSpy.mockRestore()
      }
    })

    it('triggers triggerRiskHaptic("DANGER") strictly for DANGER tokens and never for SAFE tokens', async () => {
      const dangerScore = computePocketRiskScore({
        liquidityUsd: 800,
        top10HolderPct: 88,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        gtScore: 12,
        poolAgeHours: 1,
        h1Buys: 2,
        h1Sells: 90,
        priceDeviationBps: 500,
        priceChange24hPct: -40,
      })
      expect(dangerScore.overallStatus).toBe('DANGER')

      const dangerAudit: TokenAuditResponse = {
        ...buildSampleAudit(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', { liquidityUsd: 800 }),
        security: { mintAuthorityActive: true, freezeAuthorityActive: true, gtScore: 12 },
        riskScore: dangerScore,
      }

      mocks.getTokenAudit
        .mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
        .mockResolvedValueOnce(dangerAudit)

      const screen = await wrapSafe(<XRayScreen />)
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
      expect(mocks.triggerRiskHaptic).not.toHaveBeenCalled()

      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      expect(await screen.findByText(/Mango \(MNGO\)/)).toBeTruthy()
      expect(mocks.triggerRiskHaptic).toHaveBeenCalledTimes(1)
      expect(mocks.triggerRiskHaptic).toHaveBeenCalledWith('DANGER')
    })

    it('renders <RiskReceiptCard /> with symbol, shortened mint, score, 5 factors, $1k exit, timestamp, and CoinGecko footer', async () => {
      const audit = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
        exitReality: {
          available: true,
          tradeSizeUsd: 1000,
          exit1kUsd: 996.03,
          exitSlippagePct: -0.4,
          exitLossUsd: 3.97,
          priceImpactPct: 0.4,
        },
      })

      const screen = await wrapSafe(<RiskReceiptCard audit={audit} />)
      expect(screen.getByTestId('risk-receipt-card')).toBeTruthy()
      expect(screen.getByText('$JUP')).toBeTruthy()
      expect(screen.getByText('JUPyiw...NsDvCN')).toBeTruthy()
      expect(screen.getByText('Est. Receive ($1,000)')).toBeTruthy()
      expect(screen.getByText(/\$996\.03 • -0\.40% slip/)).toBeTruthy()
      expect(screen.getByText('Liquidity')).toBeTruthy()
      expect(screen.getByText('Top-10')).toBeTruthy()
      expect(screen.getByText('Security')).toBeTruthy()
      expect(screen.getByText('1h Flow')).toBeTruthy()
      expect(screen.getByText('Spread')).toBeTruthy()
      expect(screen.getByText('2026-12-06T09:00:00.000Z')).toBeTruthy()
      const footer = screen.getByText('Data powered by CoinGecko • GeckoTerminal')
      expect(StyleSheet.flatten(footer.props.style).fontSize).toBeGreaterThanOrEqual(10)
    })

    it('handles offline, HTTP 429 cooldown, unknown mint (404), and unpooled mint cleanly via Search Sheet', async () => {
      // Initial JUP mount succeeds cleanly
      mocks.getTokenAudit.mockResolvedValueOnce(
        buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'),
      )
      const screen = await wrapSafe(<XRayScreen />)
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()

      // 1. Offline
      mocks.getTokenAudit.mockRejectedValueOnce(
        new ApiError({ kind: 'OFFLINE', code: 'NETWORK_OFFLINE', message: 'Offline error' }),
      )
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-SOL'))
      expect(await screen.findByTestId('error-card-offline')).toBeTruthy()

      // 2. HTTP 429
      mocks.getTokenAudit.mockRejectedValueOnce(
        new ApiError({
          kind: 'RATE_LIMITED',
          code: 'RATE_LIMITED',
          status: 429,
          retryAfterSeconds: 8,
          message: 'Too many requests',
        }),
      )
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-JUP'))
      expect(await screen.findByTestId('error-card-rate_limited')).toBeTruthy()
      expect(screen.getByTestId('rate-limit-countdown')).toBeTruthy()

      // 3. Unknown mint (404)
      mocks.getTokenAudit.mockRejectedValueOnce(
        new ApiError({
          kind: 'UNKNOWN_MINT',
          code: 'TOKEN_NOT_FOUND',
          status: 404,
          message: 'Mint not found',
        }),
      )
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      expect(await screen.findByTestId('error-card-unknown_mint')).toBeTruthy()

      // 4. Unpooled mint
      mocks.getTokenAudit.mockResolvedValueOnce(
        buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', { pooled: false }),
      )
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-JUP'))
      expect(await screen.findByTestId('error-card-unpooled_mint')).toBeTruthy()
    })

    it('hydrates immediately from warm SWR cache without xray-loading-indicator, shows xray-live-refresh-dot during refresh, and shows xray-cached-offline-note on offline refresh failure', async () => {
      const cachedAudit = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      await saveCachedTokenAudit(cachedAudit)

      let resolveFresh!: (value: TokenAuditResponse) => void
      mocks.getTokenAudit.mockImplementationOnce(
        () =>
          new Promise<TokenAuditResponse>((resolve) => {
            resolveFresh = resolve
          }),
      )

      const screen = await wrapSafe(<XRayScreen />)
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
      expect(screen.queryByTestId('xray-loading-indicator')).toBeNull()
      expect(screen.getByTestId('xray-live-refresh-dot')).toBeTruthy()

      const freshAudit = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
        liquidityUsd: 820_000,
      })
      await act(async () => {
        resolveFresh(freshAudit)
      })
      await waitFor(() => {
        expect(screen.queryByTestId('xray-live-refresh-dot')).toBeNull()
      })

      // Now test background refresh failure preserving cached data + offline note
      let rejectFresh!: (reason?: unknown) => void
      mocks.getTokenAudit.mockImplementationOnce(
        () =>
          new Promise<TokenAuditResponse>((_resolve, reject) => {
            rejectFresh = reject
          }),
      )

      const offlineScreen = await wrapSafe(<XRayScreen />)
      expect(await offlineScreen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
      expect(offlineScreen.queryByTestId('xray-loading-indicator')).toBeNull()
      expect(offlineScreen.getByTestId('xray-live-refresh-dot')).toBeTruthy()

      await act(async () => {
        rejectFresh(
          new ApiError({ kind: 'OFFLINE', code: 'NETWORK_OFFLINE', message: 'Offline error' }),
        )
      })

      expect(await offlineScreen.findByTestId('xray-cached-offline-note')).toBeTruthy()
      expect(offlineScreen.getByText(/Jupiter \(JUP\)/)).toBeTruthy()
      expect(offlineScreen.queryByTestId('error-card-offline')).toBeNull()
    })
  })

  describe('WalletShieldScreen', () => {
    it('renders cleanly disconnected without <SeekerConnectButton />, calls connectWithSeeker/connectWithMwa, and toggles Devnet/Mainnet without showing "mainnet-beta"', async () => {
      mocks.walletState.connectWithSeeker.mockResolvedValueOnce({
        address: SAMPLE_MINTS.SOL,
        label: 'Seeker',
      })
      mocks.walletState.connectWithMwa.mockRejectedValueOnce(
        new Error('Local association cancelled by user'),
      )

      const screen = await wrapSafe(<WalletShieldScreen />)
      expect(screen.getByTestId('coingecko-attribution')).toBeTruthy()
      expect(JSON.stringify(screen.toJSON())).not.toContain('SeekerConnectButton')

      // Displays "Devnet" and "Mainnet", never "mainnet-beta"
      const clusterPill = screen.getByTestId('cluster-toggle-pill')
      const clusterTrackStyle = StyleSheet.flatten(clusterPill.props.style)
      expect(clusterTrackStyle.overflow).toBe('hidden')
      expect(clusterTrackStyle.padding).toBe(3)
      expect(within(clusterPill).getByText('Devnet')).toBeTruthy()
      expect(within(clusterPill).getByText('Mainnet')).toBeTruthy()
      expect(screen.queryByText(/mainnet-beta/i)).toBeNull()

      await fireEvent.press(screen.getByTestId('cluster-option-mainnet'))
      expect(mocks.walletState.setCluster).toHaveBeenCalledWith('mainnet-beta')

      // Custom Liquid Glass Seeker button invokes connectWithSeeker()
      await fireEvent.press(screen.getByTestId('seeker-connect-button'))
      expect(mocks.walletState.connectWithSeeker).toHaveBeenCalledOnce()

      // Secondary MWA button invokes connectWithMwa() and handles cancellation silently
      await fireEvent.press(screen.getByTestId('mwa-connect-button'))
      expect(mocks.walletState.connectWithMwa).toHaveBeenCalledOnce()
      expect(await screen.findByTestId('wallet-cancelled-banner')).toBeTruthy()
    })

    it('renders empty wallet state and Seeker SIWS + SGT anti-sybil verification status without "mainnet-beta"', async () => {
      mocks.walletState.connected = true
      mocks.walletState.cluster = 'mainnet-beta'
      mocks.walletState.chainId = 'solana:mainnet'
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      const emptyShield: WalletShieldResponse = {
        address: SAMPLE_MINTS.SOL,
        solBalance: 0.25,
        balances: { available: true, items: [] },
        pnl: {
          available: false,
          realizedPnlUsd: null,
          unrealizedPnlUsd: null,
          totalPnlUsd: null,
          winRatePct: null,
          unavailableReason: 'ANALYST_PLAN_REQUIRED',
        },
        recentTrades: { available: true, trades: [] },
        riskFlags: [],
        dataSource: 'geckoterminal_public',
        cached: false,
        fetchedAt: '2026-12-06T09:00:00.000Z',
        warnings: [],
      }
      mocks.getWalletShield.mockResolvedValueOnce(emptyShield)

      mocks.requestSeekerNonce.mockResolvedValueOnce({
        nonce: '0123456789abcdef0123456789abcdef',
        domain: 'tapcheck.app',
        uri: 'https://tapcheck.app',
        statement: 'Sign in to TapCheck',
        version: '1',
        chainId: 'solana:mainnet',
        issuedAt: '2026-12-06T09:00:00.000Z',
        expirationTime: '2026-12-06T09:05:00.000Z',
      })
      mocks.walletState.signIn.mockResolvedValueOnce({
        address: SAMPLE_MINTS.SOL,
        signedMessage: [1, 2, 3],
        signature: new Array(64).fill(1),
      })
      mocks.verifySeekerWallet.mockResolvedValueOnce({
        verified: true,
        address: SAMPLE_MINTS.SOL,
        hasSgt: true,
        sgtMints: [SAMPLE_MINTS.JUP],
        primarySgtMint: SAMPLE_MINTS.JUP,
        isFirstClaimForSgt: false,
        sgtAlreadyClaimedByOtherWallet: true,
        skrBalance: 1200,
        tier: 'FREE',
        devAllowlisted: false,
        verifiedAt: '2026-12-06T09:00:01.000Z',
      })

      const screen = await wrapSafe(<WalletShieldScreen />)
      expect(await screen.findByTestId('error-card-empty_wallet')).toBeTruthy()
      expect(screen.getByTestId('copy-wallet-pill')).toBeTruthy()
      expect(screen.getByText(/Seeker • Mainnet/)).toBeTruthy()
      expect(screen.queryByText(/mainnet-beta/i)).toBeNull()

      await fireEvent.press(screen.getByTestId('cluster-option-devnet'))
      expect(mocks.walletState.setCluster).toHaveBeenCalledWith('devnet')

      await fireEvent.press(screen.getByTestId('verify-seeker-button'))
      expect(await screen.findByTestId('sgt-sybil-warning')).toBeTruthy()
      expect(screen.getByTestId('seeker-tier-badge')).toBeTruthy()
      expect(screen.queryByTestId('verify-seeker-button')).toBeNull()
      expect(within(screen.getByTestId('verified-status-badge')).getByText('✓ Wallet Verified · Standard')).toBeTruthy()
      expect(screen.getByTestId('reverify-seeker-icon')).toBeTruthy()
    })

    it('renders ✓ Verified · Seeker Pro for SEEKER_PRO, supports reverify-seeker-icon, and clears stale verification on wallet switch', async () => {
      mocks.walletState.connected = true
      mocks.walletState.cluster = 'mainnet-beta'
      mocks.walletState.chainId = 'solana:mainnet'
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      const shieldPayload: WalletShieldResponse = {
        address: SAMPLE_MINTS.SOL,
        solBalance: 2.0,
        balances: { available: true, items: [] },
        pnl: {
          available: false,
          realizedPnlUsd: null,
          unrealizedPnlUsd: null,
          totalPnlUsd: null,
          winRatePct: null,
        },
        recentTrades: { available: true, trades: [] },
        riskFlags: [],
        dataSource: 'coingecko_pro',
        cached: false,
        fetchedAt: '2026-12-06T09:00:00.000Z',
        warnings: [],
      }
      mocks.getWalletShield.mockResolvedValue(shieldPayload)

      mocks.requestSeekerNonce.mockResolvedValue({
        nonce: '0123456789abcdef0123456789abcdef',
        domain: 'tapcheck.app',
        uri: 'https://tapcheck.app',
        statement: 'Sign in to TapCheck',
        version: '1',
        chainId: 'solana:mainnet',
        issuedAt: '2026-12-06T09:00:00.000Z',
        expirationTime: '2026-12-06T09:05:00.000Z',
      })
      mocks.walletState.signIn.mockResolvedValue({
        address: SAMPLE_MINTS.SOL,
        signedMessage: [1, 2, 3],
        signature: new Array(64).fill(1),
      })
      mocks.verifySeekerWallet.mockResolvedValueOnce({
        verified: true,
        address: SAMPLE_MINTS.SOL,
        hasSgt: true,
        sgtMints: [SAMPLE_MINTS.JUP],
        primarySgtMint: SAMPLE_MINTS.JUP,
        isFirstClaimForSgt: true,
        sgtAlreadyClaimedByOtherWallet: false,
        skrBalance: 5000,
        tier: 'SEEKER_PRO',
        devAllowlisted: false,
        verifiedAt: '2026-12-06T09:00:01.000Z',
      })

      const screen = await wrapSafe(<WalletShieldScreen />)
      await waitFor(() => expect(mocks.getWalletShield).toHaveBeenCalledOnce())

      await fireEvent.press(screen.getByTestId('verify-seeker-button'))
      const badge = await screen.findByTestId('verified-status-badge')
      expect(within(badge).getByText('✓ Verified · Seeker Pro')).toBeTruthy()
      expect(screen.queryByTestId('verify-seeker-button')).toBeNull()
      expect(screen.getByTestId('reverify-seeker-icon')).toBeTruthy()

      // Switch connected wallet address -> stale verification cleared
      mocks.walletState.account = { address: SAMPLE_MINTS.JUP, label: 'Second Wallet' }
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WalletShieldScreen />
        </SafeAreaProvider>,
      )

      expect(screen.queryByTestId('verified-status-badge')).toBeNull()
      expect(screen.queryByTestId('seeker-verification-card')).toBeNull()
      expect(screen.getByTestId('verify-seeker-button')).toBeTruthy()
    })

    it('prevents stale loadShield responses from overwriting newer wallet balance on fast account switch', async () => {
      mocks.walletState.connected = true
      mocks.walletState.cluster = 'devnet'
      mocks.walletState.chainId = 'solana:devnet'
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Wallet A' }

      let resolveWalletA!: (value: WalletShieldResponse) => void
      const walletAPromise = new Promise<WalletShieldResponse>((resolve) => {
        resolveWalletA = resolve
      })

      const walletBShield: WalletShieldResponse = {
        address: SAMPLE_MINTS.JUP,
        solBalance: 9.9999,
        balances: { available: true, items: [] },
        pnl: {
          available: false,
          realizedPnlUsd: null,
          unrealizedPnlUsd: null,
          totalPnlUsd: null,
          winRatePct: null,
        },
        recentTrades: { available: true, trades: [] },
        riskFlags: [],
        dataSource: 'coingecko_pro',
        cached: false,
        fetchedAt: '2026-12-06T09:05:00.000Z',
        warnings: [],
      }

      mocks.getWalletShield.mockImplementation(async (addr: string) => {
        if (addr === SAMPLE_MINTS.SOL) {
          return walletAPromise
        }
        return walletBShield
      })

      const screen = await wrapSafe(<WalletShieldScreen />)
      await waitFor(() => {
        expect(mocks.getWalletShield).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
      })

      // Switch to Wallet B while Wallet A request is still in-flight
      mocks.walletState.account = { address: SAMPLE_MINTS.JUP, label: 'Wallet B' }
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WalletShieldScreen />
        </SafeAreaProvider>,
      )

      const bal = await screen.findByTestId('wallet-sol-balance')
      expect(bal.props.children).toBe('9.9999 SOL')

      // Resolve slow Wallet A response afterwards — must NOT overwrite Wallet B's 9.9999 SOL
      await act(async () => {
        resolveWalletA({
          ...walletBShield,
          address: SAMPLE_MINTS.SOL,
          solBalance: 0.1111,
        })
        await Promise.resolve()
      })

      expect(screen.getByTestId('wallet-sol-balance').props.children).toBe('9.9999 SOL')
      expect(screen.queryByText('0.1111 SOL')).toBeNull()
    })

    it('invokes onInspectMint when a token balance row is tapped', async () => {
      mocks.walletState.connected = true
      mocks.walletState.cluster = 'mainnet-beta'
      mocks.walletState.chainId = 'solana:mainnet'
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      const onInspectMint = vi.fn()
      mocks.getWalletShield.mockResolvedValueOnce({
        address: SAMPLE_MINTS.SOL,
        solBalance: 2.5,
        balances: {
          available: true,
          items: [
            {
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              name: 'Jupiter',
              amount: 120.5,
              priceUsd: 1.25,
              valueUsd: 150.63,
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
        fetchedAt: '2026-12-06T09:00:00.000Z',
        warnings: [],
      })

      const screen = await wrapSafe(<WalletShieldScreen onInspectMint={onInspectMint} />)
      const row = await screen.findByTestId(`wallet-balance-row-${SAMPLE_MINTS.JUP}`)
      await fireEvent.press(row)
      expect(onInspectMint).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)
    })
  })

  describe('WatchScreen (Alerts Tab)', () => {
    it('renders CoinGeckoAttribution, shows watch-limit-banner without Seeker SGT jargon, omits Test Push clutter, and deletes rules with guest alertToken', async () => {
      const ruleBase = {
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd' as const,
        condition: 'above' as const,
        threshold: 1.5,
        active: true,
        createdAt: '2026-12-06T09:00:00.000Z',
      }
      mocks.listAlerts.mockResolvedValue({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [
          { ...ruleBase, id: 'r1' },
          { ...ruleBase, id: 'r2' },
          { ...ruleBase, id: 'r3' },
        ],
      })
      mocks.deleteAlert.mockResolvedValueOnce({
        deleted: true,
        id: 'r1',
        walletAddress: SAMPLE_MINTS.SOL,
      })

      const screen = await wrapSafe(<WatchScreen />)
      expect(screen.getByTestId('coingecko-attribution')).toBeTruthy()
      const limitBanner = await screen.findByTestId('watch-limit-banner')
      expect(within(limitBanner).getByText('Free limit reached (3 alerts)')).toBeTruthy()
      expect(screen.queryByText(/Seeker SGT/i)).toBeNull()
      expect(screen.queryByTestId('watch-create-alert-sheet')).toBeNull()
      expect(screen.queryByTestId('watch-test-push-r1')).toBeNull()
      expect(screen.queryByText(/Test Push/i)).toBeNull()

      await fireEvent.press(screen.getByTestId('watch-delete-r1'))
      await waitFor(() => {
        expect(mocks.deleteAlert).toHaveBeenCalledWith(
          'r1',
          expect.any(String),
          { alertToken: expect.any(String) },
        )
      })
      const [, deleteOwner] = mocks.deleteAlert.mock.calls[0] as [string, string]
      expect(deleteOwner).not.toBe(SAMPLE_MINTS.SOL)
      expect(isValidSolanaAddress(deleteOwner)).toBe(true)
    })

    it('creates a new alert through watch-open-create-btn -> watch-create-alert-sheet with collapsed mint toggle and closes sheet on success', async () => {
      const createdRule = {
        id: 'rule-new-1',
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        metric: 'price_usd' as const,
        condition: 'below' as const,
        threshold: 95,
        active: true,
        createdAt: '2026-12-06T09:05:00.000Z',
      }
      mocks.listAlerts.mockResolvedValueOnce({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [],
      })
      mocks.createAlert.mockResolvedValueOnce({
        rule: createdRule,
        list: {
          walletAddress: SAMPLE_MINTS.SOL,
          tier: 'FREE',
          maxRules: 3,
          rules: [createdRule],
        },
      })

      const screen = await wrapSafe(<WatchScreen />)
      await waitFor(() => expect(mocks.listAlerts).toHaveBeenCalledOnce())

      await fireEvent.press(await screen.findByTestId('watch-open-create-btn'))
      expect(screen.getByTestId('watch-create-alert-sheet')).toBeTruthy()
      // Token address input is collapsed by default
      expect(screen.queryByTestId('watch-alert-mint-input')).toBeNull()
      await fireEvent.press(screen.getByTestId('watch-toggle-mint-input'))
      expect(screen.getByTestId('watch-alert-mint-input')).toBeTruthy()

      await fireEvent.changeText(screen.getByTestId('watch-alert-mint-input'), SAMPLE_MINTS.SOL)
      await fireEvent.changeText(screen.getByTestId('watch-alert-symbol-input'), 'SOL')
      await fireEvent.press(screen.getByTestId('watch-cond-below'))
      await fireEvent.changeText(screen.getByTestId('watch-alert-threshold-input'), '95')
      await fireEvent.press(screen.getByTestId('watch-submit-alert-btn'))

      await waitFor(() => {
        expect(mocks.getAndRegisterExpoPushToken).toHaveBeenCalledWith(
          expect.any(String),
          { alertToken: expect.any(String) },
        )
        expect(mocks.createAlert).toHaveBeenCalledWith(
          expect.objectContaining({
            mint: SAMPLE_MINTS.SOL,
            symbol: 'SOL',
            metric: 'price_usd',
            condition: 'below',
            threshold: 95,
          }),
          { alertToken: expect.any(String) },
        )
      })
      const [createdPayload, createdOpts] = mocks.createAlert.mock.calls[0] as [
        { walletAddress: string },
        { alertToken: string },
      ]
      expect(createdPayload.walletAddress).not.toBe(SAMPLE_MINTS.SOL)
      expect(isValidSolanaAddress(createdPayload.walletAddress)).toBe(true)
      expect(createdOpts.alertToken.length).toBeGreaterThanOrEqual(32)
      await waitFor(() => {
        expect(screen.queryByTestId('watch-create-alert-sheet')).toBeNull()
      })
      expect(await screen.findByTestId('watch-rule-rule-new-1')).toBeTruthy()
    })

    it('persists random 32-byte Base58 guest owner ID, sends X-Alert-Token header across alert API calls, and guards stale loadSeqRef races', async () => {
      const first = await getOrCreateGuestAlertCredentials()
      expect(first.ownerId).not.toBe(SAMPLE_MINTS.SOL)
      expect(isValidSolanaAddress(first.ownerId)).toBe(true)
      expect(first.alertToken).toMatch(/^[0-9a-f]{64}$/)
      expect(await AsyncStorage.getItem(GUEST_OWNER_ID_KEY)).toBe(first.ownerId)
      expect(await AsyncStorage.getItem(GUEST_ALERT_TOKEN_KEY)).toBe(first.alertToken)

      resetGuestIdentityCacheForTests()
      const restored = await getOrCreateGuestAlertCredentials()
      expect(restored).toEqual(first)

      const fetchMock = vi.fn(async () =>
        new Response(
          JSON.stringify({
            walletAddress: first.ownerId,
            tier: 'FREE',
            maxRules: 3,
            rules: [],
            rule: {
              id: 'r1',
              walletAddress: first.ownerId,
              mint: SAMPLE_MINTS.JUP,
              metric: 'price_usd',
              condition: 'above',
              threshold: 1.5,
              active: true,
              createdAt: '2026-12-11T00:00:00.000Z',
            },
            list: { walletAddress: first.ownerId, tier: 'FREE', maxRules: 3, rules: [] },
            deleted: true,
            id: 'r1',
            ok: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as unknown as typeof fetch

      const client = createApiClient({ baseUrl: 'https://hindsight.app', fetchFn: fetchMock })
      await client.listAlerts(first.ownerId, { alertToken: first.alertToken })
      await client.createAlert(
        {
          walletAddress: first.ownerId,
          mint: SAMPLE_MINTS.JUP,
          metric: 'price_usd',
          condition: 'above',
          threshold: 1.5,
        },
        { alertToken: first.alertToken },
      )
      await client.deleteAlert('r1', first.ownerId, { alertToken: first.alertToken })
      await client.registerPushToken(
        { walletAddress: first.ownerId, expoPushToken: 'ExponentPushToken[guest]' },
        { alertToken: first.alertToken },
      )

      expect(fetchMock).toHaveBeenCalledTimes(4)
      for (const call of vi.mocked(fetchMock).mock.calls) {
        const init = call[1] as { headers: Headers }
        expect(init.headers.get('X-Alert-Token')).toBe(first.alertToken)
      }

      // Monotonic loadSeqRef guard: slow guest response must NOT overwrite connected wallet rules
      let resolveSlowGuest!: (val: unknown) => void
      const slowGuestPromise = new Promise((resolve) => {
        resolveSlowGuest = resolve
      })
      mocks.listAlerts
        .mockReturnValueOnce(slowGuestPromise)
        .mockResolvedValueOnce({
          walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
          tier: 'FREE',
          maxRules: 3,
          rules: [
            {
              id: 'wallet-rule-1',
              walletAddress: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              metric: 'price_usd',
              condition: 'above',
              threshold: 2.0,
              active: true,
              createdAt: '2026-12-11T00:00:00.000Z',
            },
          ],
        })

      const raceScreen = await wrapSafe(<WatchScreen />)
      await waitFor(() => expect(mocks.listAlerts).toHaveBeenCalledTimes(1))

      mocks.walletState.connected = true
      mocks.walletState.account = {
        address: '4h4ZbAPF62fJ4CWJhg1AsrKtTz6zbKeHWhqP9TtggBou',
        label: 'Seeker',
      }
      await raceScreen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WatchScreen />
        </SafeAreaProvider>,
      )
      expect(await raceScreen.findByTestId('watch-rule-wallet-rule-1')).toBeTruthy()

      await act(async () => {
        resolveSlowGuest({
          walletAddress: first.ownerId,
          tier: 'FREE',
          maxRules: 3,
          rules: [
            {
              id: 'stale-guest-rule',
              walletAddress: first.ownerId,
              mint: SAMPLE_MINTS.BONK,
              symbol: 'BONK',
              metric: 'price_usd',
              condition: 'above',
              threshold: 0.0001,
              active: true,
              createdAt: '2026-12-11T00:00:00.000Z',
            },
          ],
        })
        await Promise.resolve()
      })

      expect(raceScreen.getByTestId('watch-rule-wallet-rule-1')).toBeTruthy()
      expect(raceScreen.queryByTestId('watch-rule-stale-guest-rule')).toBeNull()
    })

    it('auto-opens watch-create-alert-sheet when prefillAlert is passed and reopens across JUP -> null -> JUP or new nonce', async () => {
      mocks.listAlerts.mockResolvedValue({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [],
      })

      const screen = await wrapSafe(
        <WatchScreen
          prefillAlert={{
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            targetPriceUsd: 1.5,
            condition: 'above',
            nonce: 1,
          }}
        />,
      )
      expect(screen.getByTestId('watch-create-alert-sheet')).toBeTruthy()
      expect(within(screen.getByTestId('watch-create-alert-sheet')).queryByText(/^Close$/i)).toBeNull()
      expect(screen.getByTestId('watch-alert-symbol-input').props.value).toBe('JUP')

      // Dismiss sheet via backdrop press, clear prefillAlert -> null, then pass prefillAlert=JUP again
      await fireEvent.press(screen.getByTestId('watch-create-alert-sheet-backdrop'))
      await waitFor(() => expect(screen.queryByTestId('watch-create-alert-sheet')).toBeNull())

      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WatchScreen prefillAlert={null} />
        </SafeAreaProvider>,
      )
      expect(screen.queryByTestId('watch-create-alert-sheet')).toBeNull()

      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WatchScreen
            prefillAlert={{
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              targetPriceUsd: 1.5,
              condition: 'above',
              nonce: 1,
            }}
          />
        </SafeAreaProvider>,
      )
      expect(await screen.findByTestId('watch-create-alert-sheet')).toBeTruthy()

      // Dismiss again via Modal onRequestClose and bump only nonce with the exact same mint -> must reopen
      const [alertModal] = findModalNodes(screen.toJSON())
      await act(async () => {
        ;(alertModal?.props?.onRequestClose as (() => void) | undefined)?.()
      })
      await waitFor(() => expect(screen.queryByTestId('watch-create-alert-sheet')).toBeNull())

      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <WatchScreen
            prefillAlert={{
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              targetPriceUsd: 1.5,
              condition: 'above',
              nonce: 2,
            }}
          />
        </SafeAreaProvider>,
      )
      expect(await screen.findByTestId('watch-create-alert-sheet')).toBeTruthy()
    })
  })

  describe('ScreenErrorBoundary & R1 source contract', () => {
    it('catches render errors inside <ScreenErrorBoundary> and recovers on retry press', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const onReset = vi.fn()
      let shouldThrow = true

      function FlakyScreen() {
        if (shouldThrow) {
          throw new Error('Native Seeker component exploded')
        }
        return <Text testID="recovered-screen-child">Healthy Wallet Shield</Text>
      }

      const screen = await wrapSafe(
        <ScreenErrorBoundary screenName="Wallet Shield" onReset={onReset}>
          <FlakyScreen />
        </ScreenErrorBoundary>,
      )

      expect(screen.getByTestId('screen-error-boundary')).toBeTruthy()
      expect(screen.getByText('Wallet Shield encountered an error')).toBeTruthy()
      expect(screen.getByText('Native Seeker component exploded')).toBeTruthy()

      shouldThrow = false
      await fireEvent.press(screen.getByTestId('error-boundary-retry-button'))
      expect(onReset).toHaveBeenCalledOnce()
      expect(await screen.findByTestId('recovered-screen-child')).toBeTruthy()
      expect(screen.queryByTestId('screen-error-boundary')).toBeNull()
      consoleErrorSpy.mockRestore()
    })

    it('contains 0 occurrences of <SeekerConnectButton anywhere in apps/mobile/src/ or apps/mobile/app/', () => {
      const roots = [path.resolve(__dirname, '../src'), path.resolve(__dirname, '../app')]
      const matches: string[] = []
      const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            walk(full)
          } else if (entry.isFile()) {
            const content = fs.readFileSync(full, 'utf8')
            if (content.includes('<SeekerConnectButton')) {
              matches.push(full)
            }
          }
        }
      }
      for (const root of roots) {
        walk(root)
      }
      expect(matches).toEqual([])
    })
  })

  describe('PreTradeGuardSheet & QrScannerModal', () => {
    let fetchSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
        if (body.method === 'getBalance') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 10 }, value: 500_000_000 } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      })
    })

    afterEach(() => {
      fetchSpy.mockRestore()
    })

    it('executes Devnet Risk Memo in WalletSeekerSheet Developer Tools and blocks Mainnet swap in PreTradeGuardSheet when guard returns BLOCK', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Test Wallet' }

      const blockedGuard: TradeGuardResponse = {
        available: true,
        allowed: false,
        severity: 'BLOCK',
        deviationBps: 420,
        thresholdBps: 300,
        priceImpactPct: 6.1,
        coingeckoPriceUsd: 1.2,
        jupiterImpliedPriceUsd: 1.25,
        quote: {},
        reasons: ['Deviation 420 bps exceeds 300 bps threshold'],
        checkedAt: '2026-12-06T09:00:00.000Z',
      }
      mocks.precheckTradeGuard.mockResolvedValue(blockedGuard)

      const walletSheet = await wrapSafe(
        <WalletSeekerSheet
          visible
          onClose={vi.fn()}
          verification={null}
          onVerificationChange={vi.fn()}
        />,
      )
      await fireEvent.press(walletSheet.getByTestId('wallet-dev-tools-toggle'))
      await fireEvent.press(walletSheet.getByTestId('sign-devnet-memo-button'))
      expect(await walletSheet.findByTestId('devnet-memo-success')).toBeTruthy()
      expect(mocks.triggerSuccessHaptic).toHaveBeenCalledTimes(1)

      const screen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={86}
          onClose={vi.fn()}
        />,
      )

      expect(within(screen.getByTestId('pretrade-guard-sheet')).queryByText(/^Close$/i)).toBeNull()
      expect(screen.queryByTestId('tab-devnet-memo')).toBeNull()

      await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      const guardResult = await screen.findByTestId('trade-guard-result')
      expect(within(guardResult).getByText(/Blocked — cost over 3%|Blocked \(>3% spread\)/)).toBeTruthy()
      expect(mocks.executeMainnetSafeSwap).not.toHaveBeenCalled()
    })

    it('handles MWA cancellation silently in PreTradeGuardSheet', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Test Wallet' }
      const safeGuard: TradeGuardResponse = {
        available: true,
        allowed: true,
        severity: 'SAFE',
        deviationBps: 15,
        thresholdBps: 300,
        priceImpactPct: 0.2,
        coingeckoPriceUsd: 1.2,
        jupiterImpliedPriceUsd: 1.201,
        quote: { outAmount: '1200000', otherAmountThreshold: '1190000' },
        reasons: [],
        checkedAt: '2026-12-06T09:00:00.000Z',
      }
      mocks.precheckTradeGuard.mockResolvedValue(safeGuard)
      mocks.executeMainnetSafeSwap.mockRejectedValueOnce(
        new SeekerConnectError('cancelled', 'Cancelled by user'),
      )

      const screen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={86}
          onClose={vi.fn()}
        />,
      )

      await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      expect(await screen.findByTestId('trade-guard-result')).toBeTruthy()
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      expect(await screen.findByTestId('wallet-cancelled-notice')).toBeTruthy()
    })

    it('requires explicit Override & Swap Anyway on WARN before calling executeMainnetSafeSwap', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Test Wallet' }

      const warnGuard: TradeGuardResponse = {
        available: true,
        allowed: true,
        severity: 'WARN',
        deviationBps: 185,
        thresholdBps: 300,
        priceImpactPct: 1.5,
        coingeckoPriceUsd: 1.2,
        jupiterImpliedPriceUsd: 1.222,
        quote: { outAmount: '1222000', otherAmountThreshold: '1190000' },
        reasons: ['Deviation 185 bps is moderate'],
        checkedAt: '2026-12-06T09:00:00.000Z',
      }
      mocks.precheckTradeGuard.mockResolvedValue(warnGuard)
      mocks.executeMainnetSafeSwap.mockResolvedValueOnce({
        signature: '2'.repeat(88),
        explorerUrl: `https://solscan.io/tx/${'2'.repeat(88)}`,
        guard: warnGuard,
        cluster: 'mainnet-beta',
      })

      const screen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={72}
          onClose={vi.fn()}
        />,
      )

      await fireEvent.changeText(screen.getByTestId('swap-amount-input'), '100')
      await fireEvent.press(screen.getByTestId('run-trade-guard-button'))
      expect(await screen.findByTestId('override-warn-checkbox')).toBeTruthy()

      // Disabled until override checkbox is checked
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      expect(mocks.executeMainnetSafeSwap).not.toHaveBeenCalled()

      await fireEvent.press(screen.getByTestId('override-warn-checkbox'))
      await fireEvent.press(screen.getByTestId('execute-mainnet-swap-button'))
      expect(await screen.findByTestId('mainnet-swap-success')).toBeTruthy()
      expect(mocks.triggerSuccessHaptic).toHaveBeenCalledTimes(1)
      expect(mocks.executeMainnetSafeSwap).toHaveBeenCalledWith(
        expect.objectContaining({ overrideWarn: true }),
      )
    })

    it('renders denied camera permission fallback with Settings CTA and Pick QR from Gallery', async () => {
      const onMintDetected = vi.fn()
      const onClose = vi.fn()
      const screen = await wrapSafe(
        <QrScannerModal visible onClose={onClose} onMintDetected={onMintDetected} />,
      )

      expect(screen.getByTestId('error-card-camera_denied')).toBeTruthy()
      expect(screen.getByTestId('open-settings-button')).toBeTruthy()

      await fireEvent.press(screen.getByTestId('camera-denied-gallery-button'))
      await waitFor(() => {
        expect(mocks.pickAndDecodeQrFromGallery).toHaveBeenCalledOnce()
        expect(onMintDetected).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)
      })
    })

    it('renders request-devnet-airdrop-button in WalletSeekerSheet Developer Tools when Devnet balance < 0.001 SOL, updates balance on requestAirdrop, and handles 429/503 calmly with zero Fake Wallet text', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      let balanceLamports = 0
      fetchSpy.mockImplementation(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
        if (body.method === 'getBalance') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 12 }, value: balanceLamports } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (body.method === 'requestAirdrop') {
          balanceLamports = 1_000_000_000
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 2, result: 'AirdropSig11111111111111111111111111' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 3, result: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      })

      const screen = await wrapSafe(
        <WalletSeekerSheet
          visible
          onClose={vi.fn()}
          verification={null}
          onVerificationChange={vi.fn()}
        />,
      )

      await fireEvent.press(screen.getByTestId('wallet-dev-tools-toggle'))
      const airdropBtn = await screen.findByTestId('request-devnet-airdrop-button')
      expect(within(airdropBtn).getByText('Get Free Devnet SOL')).toBeTruthy()
      expect(screen.queryByText(/Fake Wallet/i)).toBeNull()
      expect(JSON.stringify(screen.toJSON())).not.toMatch(/Fake Wallet/i)

      await fireEvent.press(airdropBtn)
      expect(await screen.findByTestId('airdrop-notice-banner')).toBeTruthy()
      expect(screen.getByText(/Added Devnet SOL \(AirdropS\.\.\.\) — ready to sign\./)).toBeTruthy()
      expect(screen.getByTestId('devnet-balance-label').props.children).toBe(
        'Devnet Balance: 1.0000 SOL',
      )
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.devnet.solana.com',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"method":"requestAirdrop"'),
        }),
      )

      // Now verify 429 and 503 faucet responses show calm airdrop-notice-banner
      for (const status of [429, 503]) {
        balanceLamports = 0
        fetchSpy.mockImplementation(async (_url: string | URL | Request, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
          if (body.method === 'getBalance') {
            return new Response(
              JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 12 }, value: 0 } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          return new Response(JSON.stringify({ error: 'Rate limited' }), {
            status,
            headers: { 'Content-Type': 'application/json' },
          })
        })

        const limitScreen = await wrapSafe(
          <WalletSeekerSheet
            visible
            onClose={vi.fn()}
            verification={null}
            onVerificationChange={vi.fn()}
          />,
        )
        await fireEvent.press(limitScreen.getByTestId('wallet-dev-tools-toggle'))
        const btn = await limitScreen.findByTestId('request-devnet-airdrop-button')
        await fireEvent.press(btn)
        const banner = await limitScreen.findByTestId('airdrop-notice-banner')
        expect(
          within(banner).getByText(/Devnet (?:RPC )?faucet is busy — your wallet address has been copied/i),
        ).toBeTruthy()
        expect(await limitScreen.findByTestId('wallet-open-faucet-btn')).toBeTruthy()
      }
    })

    it('renders human-readable error for -32002 / AccountNotFound without exposing @solana/errors decoder hints', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      mocks.sendDevnetRiskAttestationMemo.mockRejectedValueOnce(
        new Error(
          'Transaction simulation failed (-32002): AccountNotFound: Attempt to debit an account but found no record of a prior credit. Decode this error by running `npx @solana/errors decode 12345`',
        ),
      )

      const screen = await wrapSafe(
        <WalletSeekerSheet
          visible
          onClose={vi.fn()}
          verification={null}
          onVerificationChange={vi.fn()}
        />,
      )

      await fireEvent.press(screen.getByTestId('wallet-dev-tools-toggle'))
      await fireEvent.press(screen.getByTestId('sign-devnet-memo-button'))
      const banner = await screen.findByTestId('wallet-sheet-error')
      expect(
        within(banner).getByText(/Your wallet has 0 Devnet SOL for transaction fees/i),
      ).toBeTruthy()
      expect(screen.getByTestId('request-devnet-airdrop-button')).toBeTruthy()
      expect(screen.queryByText(/Decode this error by running/i)).toBeNull()
      expect(screen.queryByText(/@solana\/errors/i)).toBeNull()

      // Non-insufficient-funds error also renders cleanly without decoder hints
      mocks.sendDevnetRiskAttestationMemo.mockRejectedValueOnce(
        new Error(
          'Custom instruction failure',
        ),
      )
      await fireEvent.press(screen.getByTestId('sign-devnet-memo-button'))
      const cleanedBanner = await screen.findByTestId('wallet-sheet-error')
      expect(within(cleanedBanner).getByText('Custom instruction failure')).toBeTruthy()
      expect(screen.queryByText(/Decode this error by running/i)).toBeNull()
    })

    it('maps @solana/kit SolanaError chains (-32002 context/cause, #7050003, #7050005) to 0-SOL Devnet message without exposing simulation failure or decoder hints', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }

      const solanaErrorVariants: Error[] = [
        Object.assign(new Error('Transaction simulation failed (-32002)'), {
          context: { __code: -32002 },
          cause: new Error('Attempt to debit an account but found no record of a prior credit.'),
        }),
        new Error(
          'Solana error #7050003',
        ),
        new Error(
          'Solana error #7050005',
        ),
      ]

      for (const variant of solanaErrorVariants) {
        mocks.sendDevnetRiskAttestationMemo.mockRejectedValueOnce(variant)
        const screen = await wrapSafe(
          <WalletSeekerSheet
            visible
            onClose={vi.fn()}
            verification={null}
            onVerificationChange={vi.fn()}
          />,
        )

        await fireEvent.press(screen.getByTestId('wallet-dev-tools-toggle'))
        await fireEvent.press(screen.getByTestId('sign-devnet-memo-button'))
        const banner = await screen.findByTestId('wallet-sheet-error')
        expect(
          within(banner).getByText(/Your wallet has 0 Devnet SOL for transaction fees/i),
        ).toBeTruthy()
        expect(screen.getByTestId('request-devnet-airdrop-button')).toBeTruthy()
        expect(screen.queryByText(/Transaction simulation failed/i)).toBeNull()
        expect(screen.queryByText(/Decode this error by running/i)).toBeNull()
        expect(screen.queryByText(/@solana\/errors/i)).toBeNull()
      }
    })

    it('sets statusBarTranslucent=true and navigationBarTranslucent=true on all Modals and omits presentationStyle="fullScreen" on QrScannerModal', async () => {
      mocks.precheckTradeGuard.mockResolvedValue({
        available: true,
        allowed: true,
        severity: 'SAFE',
        deviationBps: 10,
        thresholdBps: 300,
        priceImpactPct: 0.2,
        coingeckoPriceUsd: 1.2,
        jupiterImpliedPriceUsd: 1.201,
        quote: {},
        reasons: [],
        checkedAt: '2026-12-06T09:00:00.000Z',
      })
      const preTradeScreen = await wrapSafe(
        <PreTradeGuardSheet
          visible
          mint={SAMPLE_MINTS.JUP}
          symbol="JUP"
          riskScore={86}
          onClose={vi.fn()}
        />,
      )
      const [preTradeModal] = findModalNodes(preTradeScreen.toJSON())
      expect(preTradeModal).toBeTruthy()
      expect(preTradeModal.props?.statusBarTranslucent).toBe(true)
      expect(preTradeModal.props?.navigationBarTranslucent).toBe(true)

      const qrScreen = await wrapSafe(
        <QrScannerModal visible onClose={vi.fn()} onMintDetected={vi.fn()} />,
      )
      const [qrModal] = findModalNodes(qrScreen.toJSON())
      expect(qrModal).toBeTruthy()
      expect(qrModal.props?.statusBarTranslucent).toBe(true)
      expect(qrModal.props?.navigationBarTranslucent).toBe(true)
      expect(qrModal.props?.presentationStyle).not.toBe('fullScreen')

      mocks.getTokenAudit.mockResolvedValueOnce(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
      const xrayScreen = await wrapSafe(<XRayScreen />)
      expect(await xrayScreen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
      await fireEvent.press(xrayScreen.getByTestId('xray-search-pill'))
      const [xraySearchModal] = findModalNodes(xrayScreen.toJSON())
      expect(xraySearchModal).toBeTruthy()
      expect(xraySearchModal.props?.statusBarTranslucent).toBe(true)
      expect(xraySearchModal.props?.navigationBarTranslucent).toBe(true)

      mocks.listAlerts.mockResolvedValueOnce({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [],
      })
      const watchModalScreen = await wrapSafe(<WatchScreen />)
      await waitFor(() => expect(mocks.listAlerts).toHaveBeenCalledOnce())
      await fireEvent.press(await watchModalScreen.findByTestId('watch-open-create-btn'))
      const [alertsModal] = findModalNodes(watchModalScreen.toJSON())
      expect(alertsModal).toBeTruthy()
      expect(alertsModal.props?.statusBarTranslucent).toBe(true)
      expect(alertsModal.props?.navigationBarTranslucent).toBe(true)
    })
  })

  describe('RootLayout & FloatingTabBar', () => {
    it('removes the 550ms BrandIntroOverlay cold-launch stall from app/_layout.tsx', () => {
      const rootLayoutSrc = fs.readFileSync(
        path.resolve(__dirname, '../app/_layout.tsx'),
        'utf8',
      )
      expect(rootLayoutSrc).not.toContain('BrandIntroOverlay')
    })

    it('renders BrandIntroOverlay component cleanly when mounted directly', async () => {
      vi.useFakeTimers()
      const onFinish = vi.fn()
      try {
        const screen = await wrapSafe(<BrandIntroOverlay durationMs={550} onFinish={onFinish} />)
        const overlay = screen.getByTestId('brand-intro-overlay')
        expect(overlay.props.pointerEvents).toBe('none')
        expect(StyleSheet.flatten(overlay.props.style).backgroundColor).toBe('#F5F7FB')
        expect(screen.getByText('Hindsight')).toBeTruthy()
        expect(screen.getByText('20/20 Solana Hindsight.')).toBeTruthy()

        await act(async () => {
          vi.advanceTimersByTime(550)
        })

        expect(onFinish).toHaveBeenCalledOnce()
        expect(screen.queryByTestId('brand-intro-overlay')).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('renders FloatingTabBar with animated vector SVG icons, zero Unicode glyphs, gliding capsule, and 3 single-line labels (Check + Train + Alerts)', async () => {
      const navigateMock = vi.fn()
      const emitMock = vi.fn(() => ({ defaultPrevented: false }))
      const routes = [
        { key: 'index-key', name: 'index' },
        { key: 'train-key', name: 'train' },
        { key: 'alerts-key', name: 'alerts' },
      ]
      const descriptors = {
        'index-key': { options: { title: 'Check', tabBarButtonTestID: 'tab-bar-index' } },
        'train-key': { options: { title: 'Train', tabBarButtonTestID: 'tab-bar-train' } },
        'alerts-key': { options: { title: 'Alerts', tabBarButtonTestID: 'tab-bar-alerts' } },
      }

      const screen = await wrapSafe(
        <FloatingTabBar
          state={{ index: 0, routes }}
          descriptors={descriptors}
          navigation={{ emit: emitMock, navigate: navigateMock }}
        />,
      )

      expect(screen.getByTestId('floating-tab-bar')).toBeTruthy()
      expect(screen.getByTestId('floating-tab-active-capsule')).toBeTruthy()
      // All 3 equal-width slots render single-line labels simultaneously with Train centered
      const checkLabel = screen.getByText('Check')
      const trainLabel = screen.getByText('Train')
      const alertsLabel = screen.getByText('Alerts')
      expect(checkLabel.props.numberOfLines).toBe(1)
      expect(trainLabel.props.numberOfLines).toBe(1)
      expect(alertsLabel.props.numberOfLines).toBe(1)
      expect(screen.queryByText('Track Record')).toBeNull()

      // Verify animated SVG tab icons and zero Unicode glyphs in rendered tree
      expect(screen.getByTestId('tab-icon-index')).toBeTruthy()
      expect(screen.getByTestId('tab-icon-train')).toBeTruthy()
      expect(screen.queryByTestId('tab-icon-shield')).toBeNull()
      expect(screen.getByTestId('tab-icon-alerts')).toBeTruthy()
      const treeJson = JSON.stringify(screen.toJSON())
      expect(treeJson).toContain('"type":"Svg"')
      expect(treeJson).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u)

      // Pressing inactive center tab navigates
      await fireEvent.press(screen.getByTestId('tab-bar-train'))
      expect(navigateMock).toHaveBeenCalledWith('train', undefined)

      // Pressing inactive alerts tab navigates
      await fireEvent.press(screen.getByTestId('tab-bar-alerts'))
      expect(navigateMock).toHaveBeenCalledWith('alerts', undefined)

      // Rerender with index=2 -> Alerts active
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <FloatingTabBar
            state={{ index: 2, routes }}
            descriptors={descriptors}
            navigation={{ emit: emitMock, navigate: navigateMock }}
          />
        </SafeAreaProvider>,
      )
      expect(screen.getByText('Check')).toBeTruthy()
      expect(screen.getByText('Train')).toBeTruthy()
      expect(screen.getByText('Alerts')).toBeTruthy()
      expect(screen.getByTestId('tab-bar-alerts').props.accessibilityState?.selected).toBe(true)
    })

    it('clamps LiquidSegmentedControl negative outerRadius and small height to safe positive minimums', async () => {
      const screen = await wrapSafe(
        <LiquidSegmentedControl
          testID="clamped-segmented"
          options={[
            { value: 'a', label: 'Devnet', testID: 'seg-a' },
            { value: 'b', label: 'Mainnet', testID: 'seg-b' },
          ]}
          value="a"
          onChange={vi.fn()}
          outerRadius={-10}
          height={4}
        />,
      )

      const trackStyle = StyleSheet.flatten(screen.getByTestId('clamped-segmented').props.style)
      expect(trackStyle.borderRadius).toBeGreaterThanOrEqual(3)
      expect(trackStyle.minHeight).toBeGreaterThanOrEqual(12)

      const segAStyle = StyleSheet.flatten(screen.getByTestId('seg-a').props.style)
      expect(segAStyle.borderRadius).toBeGreaterThanOrEqual(0)
      expect(segAStyle.minHeight).toBeGreaterThanOrEqual(6)
    })
  })

  describe('v5.0.0 Zero-Legacy Branding, TrackRecord Verdicts & Watch TP/SL Actions', () => {
    function collectVisibleText(node: unknown, out: string[] = []): string[] {
      if (typeof node === 'string') {
        out.push(node)
        return out
      }
      if (!node || typeof node !== 'object') {
        return out
      }
      if (Array.isArray(node)) {
        for (const item of node) {
          collectVisibleText(item, out)
        }
        return out
      }
      const el = node as { props?: { accessibilityLabel?: unknown }; children?: unknown[] | null }
      if (typeof el.props?.accessibilityLabel === 'string') {
        out.push(el.props.accessibilityLabel)
      }
      if (el.children) {
        collectVisibleText(el.children, out)
      }
      return out
    }

    it('contains zero user-facing "TapCheck", "Risk X-Ray", or "Wallet Shield" copy across ErrorStateCard, RiskReceiptCard, CompareShareCard, WatchScreen, WalletShieldScreen, and TrackRecordScreen', async () => {
      const sampleJup = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      const sampleSol = buildSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL')

      const errorCard = await wrapSafe(<ErrorStateCard kind="offline" />)
      expect(errorCard.getByText('Network temporarily unavailable')).toBeTruthy()
      expect(JSON.stringify(errorCard.toJSON())).not.toMatch(/TapCheck|Risk X-Ray|Wallet Shield/i)

      const receiptCard = await wrapSafe(<RiskReceiptCard audit={sampleJup} />)
      expect(receiptCard.getByText('HINDSIGHT SAFETY RECEIPT')).toBeTruthy()

      const compareCard = await wrapSafe(
        <CompareShareCard leftAudit={sampleJup} rightAudit={sampleSol} />,
      )
      expect(compareCard.getByText('HINDSIGHT COMPARE')).toBeTruthy()
      expect(compareCard.getByText('SOLANA EXIT INTELLIGENCE')).toBeTruthy()

      mocks.listAlerts.mockResolvedValueOnce({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [
          {
            id: 'r-limit-1',
            walletAddress: SAMPLE_MINTS.SOL,
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            metric: 'price_usd',
            condition: 'above',
            threshold: 1.5,
            active: true,
            createdAt: '2026-12-10T00:00:00.000Z',
          },
          {
            id: 'r-limit-2',
            walletAddress: SAMPLE_MINTS.SOL,
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            metric: 'price_usd',
            condition: 'above',
            threshold: 1.6,
            active: true,
            createdAt: '2026-12-10T00:00:00.000Z',
          },
          {
            id: 'r-limit-3',
            walletAddress: SAMPLE_MINTS.SOL,
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            metric: 'price_usd',
            condition: 'above',
            threshold: 1.7,
            active: true,
            createdAt: '2026-12-10T00:00:00.000Z',
          },
        ],
      })
      const watchAlertsScreen = await wrapSafe(<WatchScreen />)
      expect(await watchAlertsScreen.findByTestId('watch-limit-banner')).toBeTruthy()
      await fireEvent.press(watchAlertsScreen.getByTestId('watch-open-create-btn'))
      expect(
        watchAlertsScreen.getByText('Price target or 5%+ dip alert'),
      ).toBeTruthy()

      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker Wallet' }
      mocks.getWalletShield.mockResolvedValueOnce({
        address: SAMPLE_MINTS.SOL,
        solBalance: 2.0,
        balances: {
          available: true,
          items: [
            {
              mint: SAMPLE_MINTS.JUP,
              symbol: 'JUP',
              name: 'Jupiter',
              amount: 100,
              priceUsd: 1.25,
              valueUsd: 125,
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
        fetchedAt: '2026-12-10T00:00:00.000Z',
        warnings: [],
      })
      const walletScreen = await wrapSafe(<WalletShieldScreen />)
      expect(await walletScreen.findByText('Portfolio & Safety')).toBeTruthy()
      expect(await walletScreen.findByTestId(`wallet-balance-row-${SAMPLE_MINTS.JUP}`)).toBeTruthy()

      mocks.getTrackRecord.mockResolvedValueOnce({
        totalLocked: 1,
        graded4hCount: 1,
        graded24hCount: 0,
        hits4h: 1,
        hits24h: 0,
        winRate4hPct: 100,
        winRate24hPct: null,
        overallWinRatePct: 100,
        updatedAt: '2026-12-10T06:00:00.000Z',
        recentEntries: [],
      })
      const trackScreen = await wrapSafe(<TrackRecordScreen />)
      expect(await trackScreen.findByTestId('track-record-header')).toBeTruthy()

      for (const tree of [
        errorCard.toJSON(),
        receiptCard.toJSON(),
        compareCard.toJSON(),
        watchAlertsScreen.toJSON(),
        walletScreen.toJSON(),
        trackScreen.toJSON(),
      ]) {
        const joined = collectVisibleText(tree).join('\n')
        expect(joined).not.toMatch(/tapcheck/i)
        expect(joined).not.toMatch(/risk x-ray/i)
        expect(joined).not.toMatch(/wallet shield/i)
      }
    })

    it('TrackRecordScreen renders explainer, Checked / Checking in 24h labels, moves 3/3 Agree inside Verify timestamp drawer, and completely removes Sign this call', async () => {
      mocks.walletState.connected = true
      mocks.walletState.account = { address: SAMPLE_MINTS.SOL, label: 'Seeker' }
      mocks.walletState.cluster = 'devnet'

      const record: TrackRecordResponse = {
        totalLocked: 3,
        graded4hCount: 2,
        graded24hCount: 1,
        hits4h: 2,
        hits24h: 1,
        winRate4hPct: 100,
        winRate24hPct: 100,
        overallWinRatePct: 100,
        updatedAt: '2026-12-10T06:00:00.000Z',
        recentEntries: [
          {
            id: 'tr-1',
            mint: SAMPLE_MINTS.JUP,
            symbol: 'JUP',
            lockedAt: '2026-12-09T06:00:00.000Z',
            entryPriceUsd: 1.5,
            action: 'TAKE_PROFIT',
            dropProb4hPct: 30,
            dropProb24hPct: 72,
            upsideProb24hPct: 24,
            agreementCount: 3,
            convictionTier: 'HIGH',
            tp1Usd: 1.62,
            slUsd: 1.35,
            receiptSha256: '11112222333344445555666677778888',
            memoTxSignature: null,
            status: 'GRADED',
            grade4h: {
              grade: 'HIT',
              realizedPct: -4.2,
              resolvedPriceUsd: 1.437,
              gradedAt: '2026-12-09T10:00:00.000Z',
            },
            grade24h: {
              grade: 'HIT',
              realizedPct: -9.8,
              resolvedPriceUsd: 1.353,
              gradedAt: '2026-12-10T06:00:00.000Z',
            },
          },
          {
            id: 'tr-2',
            mint: SAMPLE_MINTS.SOL,
            symbol: 'SOL',
            lockedAt: '2026-12-10T01:00:00.000Z',
            entryPriceUsd: 190,
            action: 'STOP_LOSS_RISK',
            dropProb4hPct: 62,
            dropProb24hPct: 74,
            upsideProb24hPct: 18,
            agreementCount: 2,
            convictionTier: 'MEDIUM',
            tp1Usd: 205,
            slUsd: 175,
            receiptSha256: 'aaaa2222333344445555666677778888',
            memoTxSignature: null,
            status: 'PARTIAL',
            grade4h: {
              grade: 'HIT',
              realizedPct: -5.0,
              resolvedPriceUsd: 180.5,
              gradedAt: '2026-12-10T05:00:00.000Z',
            },
            grade24h: null,
          },
          {
            id: 'tr-3',
            mint: SAMPLE_MINTS.BONK,
            symbol: 'BONK',
            lockedAt: '2026-12-10T05:30:00.000Z',
            entryPriceUsd: 0.000025,
            action: 'SCALE_OUT',
            dropProb4hPct: 41,
            dropProb24hPct: 58,
            upsideProb24hPct: 35,
            agreementCount: 1,
            convictionTier: 'LOW_NO_EDGE',
            tp1Usd: 0.000028,
            slUsd: 0.000022,
            receiptSha256: 'bbbb2222333344445555666677778888',
            memoTxSignature: null,
            status: 'LOCKED',
            grade4h: null,
            grade24h: null,
          },
        ],
      }
      mocks.getTrackRecord.mockResolvedValueOnce(record)

      const screen = await wrapSafe(<TrackRecordScreen />)
      expect(await screen.findByTestId('track-record-row-tr-1')).toBeTruthy()
      expect(screen.getByTestId('track-record-explainer')).toBeTruthy()
      // Duplicate KPI / outcome rows removed
      expect(screen.queryByTestId('track-record-horizon-breakdown')).toBeNull()
      expect(screen.queryByTestId('track-grade-4h-tr-1')).toBeNull()
      expect(screen.queryByTestId('track-grade-24h-tr-1')).toBeNull()
      expect(screen.queryByTestId('track-grade-24h-pending-tr-2')).toBeNull()

      expect(within(screen.getByTestId('track-filter-graded')).getByText('Checked')).toBeTruthy()
      expect(within(screen.getByTestId('track-filter-pending')).getByText('Checking in 24h')).toBeTruthy()

      expect(within(screen.getByTestId('track-action-tr-1')).getByText('Sell some')).toBeTruthy()
      expect(within(screen.getByTestId('track-grade-tr-1')).getByText('Checked: Right ✓')).toBeTruthy()
      expect(within(screen.getByTestId('track-grade-tr-3')).getByText('Checking in 24h')).toBeTruthy()
      // 3/3 Agree hidden until Verify timestamp drawer is expanded; Sign this call never exists
      expect(screen.queryByTestId('track-agree-tr-1')).toBeNull()
      expect(screen.queryByTestId('track-lock-memo-tr-1')).toBeNull()
      expect(screen.queryByText(/Sign this call/i)).toBeNull()

      expect(within(screen.getByTestId('track-action-tr-2')).getByText('Sell now')).toBeTruthy()
      expect(within(screen.getByTestId('track-action-tr-3')).getByText('Sell some')).toBeTruthy()

      await fireEvent.press(screen.getByTestId('track-verify-toggle-tr-1'))
      expect(screen.getByTestId('track-receipt-panel-tr-1')).toBeTruthy()
      expect(within(screen.getByTestId('track-agree-tr-1')).getByText('3/3 Agree')).toBeTruthy()
      expect(screen.getByTestId('track-sha-tr-1')).toBeTruthy()
      expect(screen.queryByTestId('track-lock-memo-tr-1')).toBeNull()
      expect(screen.queryByText(/Sign this call/i)).toBeNull()
      expect(mocks.walletState.sendInstructions).not.toHaveBeenCalled()
    })

    it('WatchScreen shows exact distance to Target/Stop and renders Sell CTA when close or hit', async () => {
      const tpCloseRule: AlertRule = {
        id: 'w-tp-close',
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition: 'above',
        threshold: 1.28,
        active: true,
        createdAt: '2026-12-10T00:00:00.000Z',
      }
      const slFarRule: AlertRule = {
        id: 'w-sl-far',
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition: 'below',
        threshold: 1.15,
        active: true,
        createdAt: '2026-12-10T00:00:00.000Z',
      }

      mocks.getTokenAudit.mockResolvedValue(buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter'))
      mocks.listAlerts.mockResolvedValueOnce({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [tpCloseRule, slFarRule],
      })

      const screen = await wrapSafe(<WatchScreen />)
      expect(await screen.findByTestId('watch-distance-w-tp-close')).toBeTruthy()
      await waitFor(() => {
        expect(
          within(screen.getByTestId('watch-distance-w-tp-close')).getByText('+2.4% to Target'),
        ).toBeTruthy()
      })
      expect(
        within(screen.getByTestId('watch-distance-w-sl-far')).getByText('-8.0% to Stop'),
      ).toBeTruthy()

      expect(screen.getByTestId('watch-sell-now-w-tp-close')).toBeTruthy()
      expect(screen.queryByTestId('watch-sell-now-w-sl-far')).toBeNull()

      await fireEvent.press(screen.getByTestId('watch-sell-now-w-tp-close'))
      expect(await screen.findByTestId('pretrade-guard-sheet')).toBeTruthy()
    })

    it('contains zero legacy branding and zero banned AI-slop phrases across secondary screens, sheets, nav, and widget', async () => {
      const sampleJup = buildSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      mocks.getTokenAudit.mockResolvedValue(sampleJup)

      mocks.getTrackRecord.mockResolvedValueOnce({
        totalLocked: 1,
        graded4hCount: 1,
        graded24hCount: 0,
        hits4h: 1,
        hits24h: 0,
        winRate4hPct: 100,
        winRate24hPct: null,
        overallWinRatePct: 100,
        updatedAt: '2026-12-10T06:00:00.000Z',
        recentEntries: [],
      })
      mocks.listAlerts.mockResolvedValue({
        walletAddress: SAMPLE_MINTS.SOL,
        tier: 'FREE',
        maxRules: 3,
        rules: [],
      })

      const preTrade = await wrapSafe(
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
      const walletSheet = await wrapSafe(
        <WalletSeekerSheet
          visible
          onClose={vi.fn()}
          verification={null}
          onVerificationChange={vi.fn()}
        />,
      )
      const trackScreen = await wrapSafe(<TrackRecordScreen />)
      expect(await trackScreen.findByTestId('track-record-header')).toBeTruthy()
      const watchScreen = await wrapSafe(<WatchScreen />)
      expect(await watchScreen.findByTestId('watch-empty-state')).toBeTruthy()
      const tabBar = await wrapSafe(<FloatingTabBar activeIndex={0} />)
      const receiptCard = await wrapSafe(<RiskReceiptCard audit={sampleJup} />)
      const widgetTree = TapCheckWidget({
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          priceUsd: 1.5,
          priceChange24hPct: 4.5,
          riskScore: 88,
          overallStatus: 'SAFE',
          neuralAction: 'TAKE_PROFIT',
          tp1Usd: 1.62,
          slUsd: 1.35,
          updatedAt: '2026-12-10T06:00:00.000Z',
        },
      })

      const collectWidgetText = (node: unknown, out: string[] = []): string[] => {
        if (!node || typeof node !== 'object') return out
        if (Array.isArray(node)) {
          for (const item of node) collectWidgetText(item, out)
          return out
        }
        const el = node as { props?: { text?: unknown; children?: unknown } }
        if (typeof el.props?.text === 'string') out.push(el.props.text)
        if (el.props?.children) collectWidgetText(el.props.children, out)
        return out
      }

      const bannedPatterns = [
        /\bTapCheck\b/i,
        /\bRisk X-Ray\b/i,
        /\bWallet Shield\b/i,
        /1-Tap Position Plan/i,
        /\b1-Tap\b/i,
        /\bone-tap\b/i,
        /Neural Ensemble/i,
        /Causal Proof/i,
        /Quant Ensemble/i,
        /Exit Reality/i,
      ]

      const walletSheetBlob = collectVisibleText(walletSheet.toJSON()).join('\n')
      for (const jargon of [
        /\.skr/i,
        /Mobile Wallet Adapter/i,
        /MWA\s*[•·]\s*Mainnet/i,
        /Watch-Only Radar/i,
        /Portfolio Exit Radar/i,
        /\bRPC\b/,
        /non-stable token positions/i,
      ]) {
        expect(walletSheetBlob).not.toMatch(jargon)
      }

      const renderedBlobs = [
        collectVisibleText(preTrade.toJSON()).join('\n'),
        walletSheetBlob,
        collectVisibleText(trackScreen.toJSON()).join('\n'),
        collectVisibleText(watchScreen.toJSON()).join('\n'),
        collectVisibleText(tabBar.toJSON()).join('\n'),
        collectVisibleText(receiptCard.toJSON()).join('\n'),
        collectWidgetText(widgetTree).join('\n'),
      ]

      for (const blob of renderedBlobs) {
        for (const pattern of bannedPatterns) {
          expect(blob).not.toMatch(pattern)
        }
      }

      const ownedSourcePaths = [
        '../src/screens/TrackRecordScreen.tsx',
        '../src/screens/WatchScreen.tsx',
        '../src/components/PreTradeGuardSheet.tsx',
        '../src/components/WalletSeekerSheet.tsx',
        '../src/components/FloatingTabBar.tsx',
        '../src/components/RiskReceiptCard.tsx',
        '../src/widget/TapCheckWidget.tsx',
      ]

      for (const rel of ownedSourcePaths) {
        const raw = fs.readFileSync(path.resolve(__dirname, rel), 'utf8')
        const sanitized = raw
          .replace(/@tapcheck\/[a-z0-9_-]+/gi, '')
          .replace(/tapcheck:\/\//gi, '')
          .replace(/\b(?:use|handle|register|refresh|Use)TapCheck[A-Za-z0-9_]*\b/g, '')
          .replace(/\bTapCheck[A-Z][A-Za-z0-9_]*\b/g, '')
          .replace(/\.exitReality\b/g, '')
        for (const pattern of bannedPatterns) {
          expect(sanitized).not.toMatch(pattern)
        }
      }
    })
  })
})
