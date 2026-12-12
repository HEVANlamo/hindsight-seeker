import AsyncStorage from '@react-native-async-storage/async-storage'
import { SeekerConnectError, type StoredAuthorization } from '@solana-mobile/seeker-connect-react-native'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  type Address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import * as Haptics from 'expo-haptics'
import {
  CLASSIC_RADAR_TOKENS,
  COINGECKO_ATTRIBUTION,
  computePocketRiskScore,
  extractSolanaMintFromInput,
  SAMPLE_MINTS,
  SKR_MINT,
  type TokenAuditResponse,
  TokenAuditResponseSchema,
} from '@tapcheck/shared'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { Linking, StyleSheet, Text } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { ScreenErrorBoundary } from '@/src/components/ScreenErrorBoundary'
import { WatchScreen } from '@/src/screens/WatchScreen'
import { WalletShieldScreen } from '@/src/screens/WalletShieldScreen'
import { XRayScreen } from '@/src/screens/XRayScreen'
import { GLASS_SHELF_STORAGE_KEY } from '@/src/services/auditCache'
import { TapCheckWalletProvider } from '@/src/services/walletAdapter'
import { TapCheckWidget } from '@/src/widget/TapCheckWidget'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  mwaTransact: vi.fn(),
  seekerConfigure: vi.fn(async () => undefined),
  seekerWalletAvailability: vi.fn(async () => 'certified' as const),
  seekerRestore: vi.fn<() => Promise<StoredAuthorization | null>>(async () => null),
  seekerConnect: vi.fn(),
  seekerDisconnect: vi.fn(async () => undefined),
  seekerSignIn: vi.fn(),
  seekerSignMessages: vi.fn(),
  seekerSignTransactions: vi.fn(),
  seekerSignAndSendTransactions: vi.fn(),
  cameraPermission: {
    granted: false,
    canAskAgain: true,
    status: 'denied',
    expires: 'never',
  },
  requestCameraPermission: vi.fn(async () => ({
    granted: false,
    canAskAgain: false,
    status: 'denied',
    expires: 'never',
  })),
  pickAndDecodeQrFromGallery: vi.fn(async () => ({
    canceled: false,
    permissionDenied: false,
    rawText: `https://dexscreener.com/solana/${SAMPLE_MINTS.JUP}`,
    mint: SAMPLE_MINTS.JUP,
  })),
  shareRiskCardPng: vi.fn(async () => ({
    method: 'expo-sharing' as const,
    source: 'view-shot' as const,
    uri: 'file:///tmp/risk-card.png',
    summary: 'TapCheck Risk X-Ray summary',
  })),
}))

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-kit', () => ({
  transact: mocks.mwaTransact,
}))

vi.mock('@solana-mobile/seeker-connect-react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@solana-mobile/seeker-connect-react-native')>()
  return {
    ...actual,
    SeekerConnect: {
      configure: mocks.seekerConfigure,
      walletAvailability: mocks.seekerWalletAvailability,
      restore: mocks.seekerRestore,
      connect: mocks.seekerConnect,
      disconnect: mocks.seekerDisconnect,
      signIn: mocks.seekerSignIn,
      signMessages: mocks.seekerSignMessages,
      signTransactions: mocks.seekerSignTransactions,
      signAndSendTransactions: mocks.seekerSignAndSendTransactions,
    },
  }
})

vi.mock('react-native-android-widget', () => ({
  FlexWidget: ({ children, ...props }: Record<string, unknown>) =>
    React.createElement('FlexWidget', props, children as React.ReactNode),
  TextWidget: (props: Record<string, unknown>) => React.createElement('TextWidget', props),
  SvgWidget: (props: Record<string, unknown>) => React.createElement('SvgWidget', props),
  registerWidgetTaskHandler: vi.fn(),
  requestWidgetUpdate: vi.fn(async () => undefined),
}))

vi.mock('expo-camera', () => ({
  CameraView: (props: Record<string, unknown>) => React.createElement('CameraView', props),
  useCameraPermissions: () => [mocks.cameraPermission, mocks.requestCameraPermission],
}))

vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Heavy: 'heavy', Medium: 'medium', Light: 'light' },
  notificationAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
}))

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  scheduleNotificationAsync: vi.fn(async () => 'notif-id-1'),
}))

vi.mock('expo-share-intent', () => ({
  useShareIntent: vi.fn(() => ({
    isReady: true,
    hasShareIntent: false,
    shareIntent: { text: null, webUrl: null, files: null, meta: null },
    resetShareIntent: vi.fn(),
    error: null,
  })),
}))

vi.mock('@react-native-clipboard/clipboard', () => ({
  default: {
    getString: vi.fn(async () => SAMPLE_MINTS.SOL),
    setString: vi.fn(),
  },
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

function buildAuditResponse(
  mint: string,
  symbol: string,
  name: string,
  opts: {
    pooled?: boolean
    partialHolders?: boolean
    liquidityUsd?: number | null
    priceDeviationBps?: number | null
  } = {},
): TokenAuditResponse {
  const pooled = opts.pooled ?? true
  const partialHolders = opts.partialHolders ?? false
  const liquidityUsd = pooled ? (opts.liquidityUsd ?? 480_000) : null
  const top10HolderPct = partialHolders ? null : 28.4
  const poolAgeHours = pooled ? 360 : null
  const h1Buys = pooled ? 140 : null
  const h1Sells = pooled ? 95 : null
  const priceDeviationBps = pooled ? (opts.priceDeviationBps ?? 22) : null
  const priceChange24hPct = pooled ? 4.25 : null

  const riskScore = computePocketRiskScore({
    liquidityUsd,
    top10HolderPct,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 78,
    poolAgeHours,
    h1Buys,
    h1Sells,
    priceDeviationBps,
    priceChange24hPct,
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
      priceUsd: pooled ? 1.42 : null,
      fdvUsd: pooled ? 142_000_000 : null,
      marketCapUsd: pooled ? 95_000_000 : null,
      volume24hUsd: pooled ? 3_800_000 : null,
      priceChange24hPct,
      coingeckoCoinId: symbol.toLowerCase(),
    },
    primaryPool: pooled
      ? {
          address: SAMPLE_MINTS.USDC,
          name: `${symbol} / USDC`,
          dexId: 'raydium',
          reserveUsd: liquidityUsd,
          volume24hUsd: 3_800_000,
          priceUsd: 1.42,
          priceChange24hPct,
          createdAt: '2024-06-01T00:00:00Z',
          poolAgeHours,
          h1Buys,
          h1Sells,
          baseTokenAddress: mint,
          quoteTokenAddress: SAMPLE_MINTS.USDC,
        }
      : null,
    pools: [],
    ohlcvHourly: {
      available: pooled,
      candles: pooled
        ? [
            { timestamp: 1700000000, open: 1.35, high: 1.44, low: 1.32, close: 1.39, volume: 1200 },
            { timestamp: 1700003600, open: 1.39, high: 1.45, low: 1.38, close: 1.42, volume: 1450 },
          ]
        : [],
    },
    recentTrades: { available: false, trades: [] },
    topHolders: partialHolders
      ? {
          available: false,
          top10Pct: null,
          holders: null,
          unavailableReason: 'ANALYST_PLAN_REQUIRED',
        }
      : {
          available: true,
          top10Pct: 28.4,
          holders: [{ rank: 1, address: SAMPLE_MINTS.SOL, percentage: 11.5, balance: 250_000 }],
        },
    holdersChart: partialHolders
      ? {
          available: false,
          points: null,
          unavailableReason: 'ANALYST_PLAN_REQUIRED',
        }
      : {
          available: true,
          points: [{ timestamp: '2026-12-06T00:00:00Z', top10Pct: 28.4, holderCount: 38_500 }],
        },
    security: {
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 78,
    },
    jupiterSpread: {
      available: pooled,
      deviationBps: priceDeviationBps,
      jupiterImpliedPriceUsd: pooled ? 1.423 : null,
    },
    exitReality: pooled
      ? {
          available: true,
          tradeSizeUsd: 1000,
          exit1kUsd: partialHolders ? 950.53 : 996.03,
          exitSlippagePct: partialHolders ? -4.95 : -0.4,
          exitLossUsd: partialHolders ? 49.47 : 3.97,
          priceImpactPct: partialHolders ? 4.95 : 0.4,
        }
      : {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
          unavailableReason: 'UNPOOLED_MINT',
        },
    riskScore,
    dataSource: partialHolders ? 'geckoterminal_public' : 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-06T09:30:00.000Z',
    warnings: pooled ? [] : ['UNPOOLED_MINT: No active DEX pools found for this mint'],
  }
}

interface WidgetNode {
  type: unknown
  props: Record<string, unknown>
}

function collectWidgetNodes(node: unknown, out: WidgetNode[] = []): WidgetNode[] {
  if (!node || typeof node !== 'object') {
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectWidgetNodes(item, out)
    }
    return out
  }
  const el = node as { type?: unknown; props?: Record<string, unknown> }
  if (el.type !== undefined && el.props) {
    out.push({ type: el.type, props: el.props })
    if (el.props.children) {
      collectWidgetNodes(el.props.children, out)
    }
  }
  return out
}

function routeXRayFetch(
  spy: ReturnType<typeof vi.spyOn>,
  auditQueue: Array<() => Promise<Response>>,
) {
  spy.mockImplementation(async (input: string | URL | Request) => {
    const url = String(input)
    if (url.includes('/api/radar/solana')) {
      return new Response(
        JSON.stringify({
          updatedAt: '2026-12-06T09:30:00.000Z',
          source: 'fallback',
          items: [...CLASSIC_RADAR_TOKENS],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    const next = auditQueue.shift()
    if (!next) {
      throw new Error(`Unexpected fetch call for URL: ${url}`)
    }
    return next()
  })
}

function renderWithSafeArea(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

describe('Black-Box Cross-Package Acceptance Tests (@tapcheck/shared + apps/mobile)', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.seekerRestore.mockResolvedValue(null)
    fetchSpy = vi.spyOn(globalThis, 'fetch')
    mocks.cameraPermission = {
      granted: false,
      canAskAgain: true,
      status: 'denied',
      expires: 'never',
    }
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  describe('Mint extraction -> XRayScreen -> real apiClient -> PocketRiskScore consistency', () => {
    const pumpMint = '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump'
    const extractionCases = [
      {
        label: 'Telegram/X text snippet',
        rawInput: `🚨 Alpha call on $JUP! CA: ${SAMPLE_MINTS.JUP}, verify liquidity before apeing!`,
        expectedMint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        name: 'Jupiter',
        partialHolders: false,
      },
      {
        label: 'Solana Pay URI',
        rawInput: `solana:9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM?amount=1.25&spl-token=${SAMPLE_MINTS.USDC}&label=TapCheck`,
        expectedMint: SAMPLE_MINTS.USDC,
        symbol: 'USDC',
        name: 'USD Coin',
        partialHolders: false,
      },
      {
        label: 'DexScreener URL',
        rawInput: `https://dexscreener.com/solana/${SAMPLE_MINTS.LONG_TAIL_SAMPLE}?maker=abc`,
        expectedMint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        symbol: 'MNGO',
        name: 'Mango',
        partialHolders: true,
      },
      {
        label: 'Birdeye URL',
        rawInput: `https://birdeye.so/token/${SAMPLE_MINTS.JUP}?chain=solana`,
        expectedMint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        name: 'Jupiter',
        partialHolders: false,
      },
      {
        label: 'Pump.fun URL',
        rawInput: `https://pump.fun/coin/${pumpMint}`,
        expectedMint: pumpMint,
        symbol: 'PUMP',
        name: 'Pump Sample',
        partialHolders: true,
      },
      {
        label: 'Solscan URL',
        rawInput: `https://solscan.io/token/${SKR_MINT}`,
        expectedMint: SKR_MINT,
        symbol: 'SKR',
        name: 'Seeker',
        partialHolders: false,
      },
      {
        label: 'GeckoTerminal URL',
        rawInput: `https://www.geckoterminal.com/solana/tokens/${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`,
        expectedMint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        symbol: 'MNGO',
        name: 'Mango',
        partialHolders: true,
      },
    ]

    it.each(extractionCases)(
      'extracts $label, fetches audit via apiClient, and matches computePocketRiskScore',
      async ({ rawInput, expectedMint, symbol, name, partialHolders }) => {
        expect(extractSolanaMintFromInput(rawInput)).toBe(expectedMint)

        const initialJupPayload = buildAuditResponse(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
        const auditPayload = buildAuditResponse(expectedMint, symbol, name, {
          partialHolders,
          liquidityUsd: partialHolders ? 42_600 : 650_000,
        })
        expect(TokenAuditResponseSchema.safeParse(auditPayload).success).toBe(true)

        routeXRayFetch(fetchSpy, [
          async () =>
            new Response(JSON.stringify(initialJupPayload), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          async () =>
            new Response(JSON.stringify(auditPayload), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        ])

        const screen = await renderWithSafeArea(<XRayScreen />)
        expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.stringContaining(`/api/token/${encodeURIComponent(SAMPLE_MINTS.JUP)}/audit`),
          expect.objectContaining({ method: 'GET' }),
        )

        // Open Search & Scan Bottom Sheet, enter rawInput, and submit
        await fireEvent.press(screen.getByTestId('xray-search-pill'))
        await fireEvent.changeText(screen.getByTestId('xray-mint-input'), rawInput)
        await fireEvent.press(screen.getByTestId('xray-scan-button'))

        expect(await screen.findByText(new RegExp(`${name} \\(${symbol}\\)`))).toBeTruthy()
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.stringContaining(`/api/token/${encodeURIComponent(expectedMint)}/audit`),
          expect.objectContaining({ method: 'GET' }),
        )

        // Black-box recomputation against @tapcheck/shared deterministic risk engine
        const recomputed = computePocketRiskScore({
          liquidityUsd: auditPayload.primaryPool?.reserveUsd ?? null,
          top10HolderPct: auditPayload.topHolders.available
            ? auditPayload.topHolders.top10Pct
            : null,
          mintAuthorityActive: auditPayload.security.mintAuthorityActive,
          freezeAuthorityActive: auditPayload.security.freezeAuthorityActive,
          gtScore: auditPayload.security.gtScore,
          poolAgeHours: auditPayload.primaryPool?.poolAgeHours ?? null,
          h1Buys: auditPayload.primaryPool?.h1Buys ?? null,
          h1Sells: auditPayload.primaryPool?.h1Sells ?? null,
          priceDeviationBps: auditPayload.jupiterSpread.available
            ? auditPayload.jupiterSpread.deviationBps
            : null,
          priceChange24hPct: auditPayload.token?.priceChange24hPct ?? null,
        })

        expect(recomputed).toEqual(auditPayload.riskScore)
        expect(screen.getByTestId('exit-reality-pill')).toBeTruthy()

        const expectedHeadline =
          recomputed.overallStatus === 'SAFE'
            ? 'Looks Safe'
            : recomputed.overallStatus === 'WARN'
              ? 'Use Caution'
              : 'High Risk'
        expect(screen.getByTestId('xray-hero-art')).toBeTruthy()
        expect(screen.getByTestId('xray-hero-price')).toBeTruthy()
        expect(screen.getByTestId('risk-verdict-pill')).toBeTruthy()
        expect(screen.getByTestId('risk-verdict-headline').props.children).toBe(
          `${expectedHeadline} · ${recomputed.totalScore}`,
        )
        expect(
          screen.getByText(
            recomputed.isPartial ? 'Why this score? · 5 checks · Partial' : 'Why this score? · 5 checks',
          ),
        ).toBeTruthy()

        // RiskBreakdownCard starts collapsed by default; expand it before inspecting rows
        const breakdownToggle = screen.getByTestId('risk-breakdown-toggle')
        expect(breakdownToggle.props.accessibilityState?.expanded).toBe(false)
        await fireEvent.press(breakdownToggle)
        expect(screen.getByTestId('risk-breakdown-toggle').props.accessibilityState?.expanded).toBe(true)

        // RiskBreakdownCard factor rows start collapsed and expand on press
        const liqRow = screen.getByTestId('risk-factor-liquidity_depth')
        expect(liqRow.props.accessibilityState?.expanded).toBe(false)
        await fireEvent.press(liqRow)
        expect(screen.getByTestId('risk-factor-liquidity_depth').props.accessibilityState?.expanded).toBe(true)

        // Switch segmented chart tab to Holders before asserting HoldersChart
        await fireEvent.press(screen.getByTestId('chart-tab-holders'))
        expect(screen.getByTestId('holders-chart-card')).toBeTruthy()

        if (partialHolders) {
          expect(screen.getByTestId('risk-partial-badge')).toBeTruthy()
          expect(
            screen.getByText(
              new RegExp(`Partial data \\(${recomputed.availableMaxScore}/100 active\\)`),
            ),
          ).toBeTruthy()
          expect(screen.getByText(/Unavailable \(Analyst\+\)/)).toBeTruthy()
          expect(screen.getByTestId('holders-unavailable-box')).toBeTruthy()
        } else {
          expect(screen.queryByTestId('risk-partial-badge')).toBeNull()
        }
      },
    )

    it('avoids redundant JUP auto-load when initialMint is supplied and renders xray-input-error inside Search Sheet on invalid input', async () => {
      const solPayload = buildAuditResponse(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL')
      routeXRayFetch(fetchSpy, [
        async () =>
          new Response(JSON.stringify(solPayload), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ])

      const screen = await renderWithSafeArea(<XRayScreen initialMint={SAMPLE_MINTS.SOL} />)
      expect(await screen.findByText(/Wrapped SOL \(SOL\)/)).toBeTruthy()
      const auditCallsBefore = fetchSpy.mock.calls.filter(([u]: unknown[]) =>
        String(u).includes('/api/token/'),
      )
      expect(auditCallsBefore).toHaveLength(1)
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining(`/api/token/${encodeURIComponent(SAMPLE_MINTS.SOL)}/audit`),
        expect.objectContaining({ method: 'GET' }),
      )

      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.changeText(screen.getByTestId('xray-mint-input'), 'not_a_mint')
      await fireEvent.press(screen.getByTestId('xray-scan-button'))

      const sheet = screen.getByTestId('xray-search-sheet')
      expect(within(sheet).getByTestId('xray-input-error')).toBeTruthy()
      const auditCallsAfter = fetchSpy.mock.calls.filter(([u]: unknown[]) =>
        String(u).includes('/api/token/'),
      )
      expect(auditCallsAfter).toHaveLength(1)
    })
  })

  describe('Attribution & Android Widget contracts', () => {
    it('opens exact CoinGecko API and GeckoTerminal URLs from <CoinGeckoAttribution />', async () => {
      const openUrlSpy = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never)
      const screen = await renderWithSafeArea(<CoinGeckoAttribution />)

      const label = screen.getByText(COINGECKO_ATTRIBUTION.LABEL)
      expect(StyleSheet.flatten(label.props.style).fontSize).toBeGreaterThanOrEqual(10)

      await fireEvent.press(screen.getByTestId('coingecko-api-link'))
      expect(openUrlSpy).toHaveBeenCalledWith('https://www.coingecko.com/en/api')

      await fireEvent.press(screen.getByTestId('geckoterminal-link'))
      expect(openUrlSpy).toHaveBeenCalledWith('https://www.geckoterminal.com')
      openUrlSpy.mockRestore()
    })

    it("has 'use no memo'; on line 1 of TapCheckWidget.tsx and clickable OPEN_URI attribution links", () => {
      const widgetPath = path.resolve(__dirname, '../src/widget/TapCheckWidget.tsx')
      const source = fs.readFileSync(widgetPath, 'utf8')
      const firstLine = source.split(/\r?\n/)[0]?.trim()
      expect(firstLine).toBe("'use no memo';")

      const element = TapCheckWidget({
        snapshot: {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          priceUsd: 1.42,
          priceChange24hPct: 4.25,
          riskScore: 91,
          overallStatus: 'SAFE',
          updatedAt: '2026-12-06T09:30:00.000Z',
        },
      })
      const nodes = collectWidgetNodes(element)
      const textNodes = nodes.filter((n) => typeof n.props.text === 'string')

      const cgNode = textNodes.find((n) => n.props.text === 'Data powered by CoinGecko')
      expect(cgNode).toBeTruthy()
      expect(cgNode?.props.clickAction).toBe('OPEN_URI')
      expect(cgNode?.props.clickActionData).toEqual({ uri: 'https://www.coingecko.com/en/api' })
      expect((cgNode?.props.style as { fontSize?: number })?.fontSize).toBeGreaterThanOrEqual(10)

      const gtNode = textNodes.find((n) => n.props.text === 'GeckoTerminal')
      expect(gtNode).toBeTruthy()
      expect(gtNode?.props.clickAction).toBe('OPEN_URI')
      expect(gtNode?.props.clickActionData).toEqual({ uri: 'https://www.geckoterminal.com' })
      expect((gtNode?.props.style as { fontSize?: number })?.fontSize).toBeGreaterThanOrEqual(10)

      const deepLinkFlex = nodes.find(
        (n) =>
          n.props.clickAction === 'OPEN_URI' &&
          typeof (n.props.clickActionData as { uri?: string } | undefined)?.uri === 'string' &&
          (n.props.clickActionData as { uri: string }).uri.startsWith('tapcheck://xray?mint='),
      )
      expect(deepLinkFlex?.props.clickActionData).toEqual({
        uri: `tapcheck://xray?mint=${SAMPLE_MINTS.JUP}`,
      })
    })
  })

  describe('Offline, HTTP 429, Unknown Mint, Unpooled Mint, MWA Cancellation & Denied Camera Permission', () => {
    it('handles offline, HTTP 429, unknown mint (404), and unpooled mint through real apiClient + XRayScreen', async () => {
      const initialJup = buildAuditResponse(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      const unpooledAudit = buildAuditResponse(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter', {
        pooled: false,
        partialHolders: true,
      })

      routeXRayFetch(fetchSpy, [
        // 0. Initial JUP mount
        async () =>
          new Response(JSON.stringify(initialJup), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        // 1. Offline
        async () => {
          throw new TypeError('Network request failed')
        },
        // 2. HTTP 429
        async () =>
          new Response(
            JSON.stringify({
              error: 'RATE_LIMITED',
              message: 'Rate limit exceeded',
              retryAfterSeconds: 9,
            }),
            {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '9' },
            },
          ),
        // 3. Unknown mint (404)
        async () =>
          new Response(
            JSON.stringify({
              error: 'TOKEN_NOT_FOUND',
              message: 'Mint not found on Solana or GeckoTerminal',
            }),
            {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        // 4. Unpooled mint
        async () =>
          new Response(JSON.stringify(unpooledAudit), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ])

      const screen = await renderWithSafeArea(<XRayScreen />)
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()

      // 1. Offline
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-SOL'))
      expect(await screen.findByTestId('error-card-offline')).toBeTruthy()

      // 2. HTTP 429 with Retry-After
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-JUP'))
      expect(await screen.findByTestId('error-card-rate_limited')).toBeTruthy()
      expect(screen.getByTestId('rate-limit-countdown').props.children).toBe('Retry in 9s')
      expect(screen.getByTestId('error-retry-button').props.accessibilityState?.disabled).toBe(true)

      // 3. Unknown mint (404)
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      expect(await screen.findByTestId('error-card-unknown_mint')).toBeTruthy()

      // 4. Unpooled mint (200 with found: true, pooled: false)
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      await fireEvent.press(screen.getByTestId('quick-sample-JUP'))
      expect(await screen.findByTestId('error-card-unpooled_mint')).toBeTruthy()
      await fireEvent.press(screen.getByTestId('risk-breakdown-toggle'))
      expect(screen.getByTestId('risk-partial-badge')).toBeTruthy()
      expect(
        screen.getByText(
          new RegExp(`Partial data \\(${unpooledAudit.riskScore.availableMaxScore}/100 active\\)`),
        ),
      ).toBeTruthy()
    })

    it('handles Seeker/MWA connections, cluster toggle without "mainnet-beta", and silent cancellation in WalletShieldScreen & PreTradeGuardSheet', async () => {
      mocks.mwaTransact.mockRejectedValueOnce(
        new Error('java.util.concurrent.CancellationException: Local association cancelled by user'),
      )

      const shieldScreen = await renderWithSafeArea(
        <TapCheckWalletProvider initialCluster="devnet">
          <WalletShieldScreen />
        </TapCheckWalletProvider>,
      )

      expect(shieldScreen.getByTestId('coingecko-attribution')).toBeTruthy()
      expect(shieldScreen.queryByText(/mainnet-beta/i)).toBeNull()

      // Toggle Devnet -> Mainnet and back without displaying "mainnet-beta"
      await fireEvent.press(shieldScreen.getByTestId('cluster-option-mainnet'))
      expect(shieldScreen.queryByText(/mainnet-beta/i)).toBeNull()
      await fireEvent.press(shieldScreen.getByTestId('cluster-option-devnet'))

      // MWA cancellation shows calm notice
      await fireEvent.press(shieldScreen.getByTestId('mwa-connect-button'))
      expect(await shieldScreen.findByTestId('wallet-cancelled-banner')).toBeTruthy()

      // Seeker custom button connects via SeekerConnect.connect()
      mocks.seekerConnect.mockResolvedValueOnce({
        accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
        authToken: 'auth-token',
        chain: 'solana:devnet',
        capabilities: {
          supportedTransactionVersions: ['legacy', 0],
          features: [],
          supportsSignAndSendTransactions: true,
        },
      })
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            address: SAMPLE_MINTS.SOL,
            solBalance: 1.5,
            balances: { available: false, items: null, unavailableReason: 'ANALYST_PLAN_REQUIRED' },
            pnl: {
              available: false,
              realizedPnlUsd: null,
              unrealizedPnlUsd: null,
              totalPnlUsd: null,
              winRatePct: null,
            },
            recentTrades: { available: false, trades: null },
            riskFlags: [],
            dataSource: 'geckoterminal_public',
            cached: false,
            fetchedAt: '2026-12-06T09:30:00.000Z',
            warnings: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      await fireEvent.press(shieldScreen.getByTestId('seeker-connect-button'))
      await waitFor(() => {
        expect(mocks.seekerConnect).toHaveBeenCalledOnce()
      })
      expect(await shieldScreen.findByTestId('wallet-sol-balance')).toBeTruthy()

      // Also verify silent cancellation during transaction signing in PreTradeGuardSheet
      // (and that signTransactions cancel NEVER falls back to signAndSendTransactions)
      const compiledTriggerTx = pipe(
        createTransactionMessage({ version: 0 }),
        (msg) => setTransactionMessageFeePayer(SAMPLE_MINTS.SOL as Address, msg),
        (msg) =>
          setTransactionMessageLifetimeUsingBlockhash(
            {
              blockhash: '11111111111111111111111111111111' as never,
              lastValidBlockHeight: 999999n,
            },
            msg,
          ),
        (msg) =>
          appendTransactionMessageInstructions(
            [
              {
                programAddress: 'j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X' as Address,
                accounts: [],
                data: new Uint8Array([1, 2, 3]),
              },
            ],
            msg,
          ),
        compileTransaction,
      )
      const triggerTxB64 = Buffer.from(getTransactionEncoder().encode(compiledTriggerTx)).toString(
        'base64',
      )

      mocks.seekerRestore.mockResolvedValue({
        accounts: [{ address: SAMPLE_MINTS.SOL, publicKey: new Uint8Array(32), label: 'Seeker' }],
        authToken: 'auth-token',
        chain: 'solana:mainnet',
        capabilities: {
          supportedTransactionVersions: ['legacy', 0],
          features: [],
          supportsSignAndSendTransactions: true,
        },
      })
      mocks.seekerSignTransactions.mockRejectedValueOnce(
        new SeekerConnectError('cancelled', 'Cancelled by user'),
      )

      fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/trade/trigger/orders')) {
          return new Response(JSON.stringify({ available: true, orders: [], reason: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('/api/trade/trigger/create')) {
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
            makingAmountAtomic?: string
            targetPriceUsd?: number
            inputDecimals?: number
          }
          const makingAmountAtomic = reqBody.makingAmountAtomic ?? '100000000'
          const targetPriceUsd =
            typeof reqBody.targetPriceUsd === 'number' ? reqBody.targetPriceUsd : 1.5
          const inputDecimals =
            typeof reqBody.inputDecimals === 'number' ? reqBody.inputDecimals : 6
          const takingAmountAtomic = String(
            Math.max(
              1,
              Math.floor((Number(makingAmountAtomic) / 10 ** inputDecimals) * targetPriceUsd * 1e6),
            ),
          )
          return new Response(
            JSON.stringify({
              order: 'CancelTestOrder1111111111111111111111111111',
              transactionBase64: triggerTxB64,
              requestId: 'req-cancel-test',
              makingAmountAtomic,
              takingAmountAtomic,
              targetPriceUsd,
              expiresAtIso: '2026-12-20T00:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.includes('/api/rpc/')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string }
          if (body.method === 'simulateTransaction') {
            return new Response(
              JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 10 }, value: { err: null } } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
        }
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              context: { slot: 12345 },
              value: {
                blockhash: '11111111111111111111111111111111',
                lastValidBlockHeight: 999999,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      })

      const guardScreen = await renderWithSafeArea(
        <TapCheckWalletProvider initialCluster="mainnet-beta">
          <PreTradeGuardSheet
            visible
            mint={SAMPLE_MINTS.JUP}
            symbol="JUP"
            riskScore={88}
            priceUsd={1.2}
            onClose={vi.fn()}
          />
        </TapCheckWalletProvider>,
      )

      await fireEvent.press(await guardScreen.findByTestId('tab-auto-tp'))
      await fireEvent.changeText(guardScreen.getByTestId('auto-tp-amount-input'), '100')
      await waitFor(() => {
        expect(guardScreen.getByTestId('create-auto-tp-button')).toBeTruthy()
      })
      await fireEvent.press(guardScreen.getByTestId('create-auto-tp-button'))
      expect(await guardScreen.findByTestId('wallet-cancelled-notice')).toBeTruthy()
      expect(mocks.seekerSignAndSendTransactions).not.toHaveBeenCalled()
    })

    it('supports WatchScreen Create Alert Sheet, prefillAlert auto-open with guest X-Alert-Token, and ScreenErrorBoundary recovery', async () => {
      const createdRule = {
        id: 'acc-alert-1',
        walletAddress: SAMPLE_MINTS.SOL,
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        metric: 'price_usd' as const,
        condition: 'above' as const,
        threshold: 250,
        active: true,
        createdAt: '2026-12-06T09:30:00.000Z',
      }
      const solAudit = buildAuditResponse(SAMPLE_MINTS.SOL, 'SOL', 'Wrapped SOL')
      const jupAudit = buildAuditResponse(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      let createdPosted = false

      fetchSpy.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method ?? 'GET').toUpperCase()
        if (url.includes('/api/alerts') && method === 'GET') {
          return new Response(
            JSON.stringify({
              walletAddress: SAMPLE_MINTS.SOL,
              tier: 'FREE',
              maxRules: 3,
              rules: createdPosted ? [createdRule] : [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.includes('/api/alerts/push-token')) {
          return new Response(
            JSON.stringify({ ok: true, walletAddress: SAMPLE_MINTS.SOL }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.includes('/api/alerts') && method === 'POST') {
          createdPosted = true
          return new Response(
            JSON.stringify({
              rule: createdRule,
              list: {
                walletAddress: SAMPLE_MINTS.SOL,
                tier: 'FREE',
                maxRules: 3,
                rules: [createdRule],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.includes(`/api/token/${encodeURIComponent(SAMPLE_MINTS.SOL)}/audit`)) {
          return new Response(JSON.stringify(solAudit), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(jupAudit), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      })

      const watchScreen = await renderWithSafeArea(
        <TapCheckWalletProvider initialCluster="devnet">
          <WatchScreen
            prefillAlert={{
              mint: SAMPLE_MINTS.SOL,
              symbol: 'SOL',
              condition: 'above',
              nonce: 1,
            }}
          />
        </TapCheckWalletProvider>,
      )

      expect(watchScreen.getByTestId('watch-create-alert-sheet')).toBeTruthy()
      await fireEvent.changeText(watchScreen.getByTestId('watch-alert-threshold-input'), '250')
      await fireEvent.press(watchScreen.getByTestId('watch-submit-alert-btn'))
      expect(await watchScreen.findByTestId('watch-rule-acc-alert-1')).toBeTruthy()
      await waitFor(() => {
        expect(watchScreen.queryByTestId('watch-create-alert-sheet')).toBeNull()
      })

      const alertPostCall = fetchSpy.mock.calls.find(
        ([u, init]: unknown[]) =>
          String(u).endsWith('/api/alerts') &&
          String((init as RequestInit | undefined)?.method ?? '').toUpperCase() === 'POST',
      ) as [string, RequestInit] | undefined
      expect(alertPostCall).toBeTruthy()
      const postHeaders = new Headers(alertPostCall?.[1]?.headers)
      expect(postHeaders.get('X-Alert-Token')?.length).toBeGreaterThanOrEqual(32)
      const postBody = JSON.parse(String(alertPostCall?.[1]?.body ?? '{}')) as {
        walletAddress?: string
      }
      expect(postBody.walletAddress).not.toBe(SAMPLE_MINTS.SOL)

      // Verify ScreenErrorBoundary catches and recovers
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      let fail = true
      function BoomOrOk() {
        if (fail) throw new Error('Simulated crash')
        return <Text testID="boundary-ok">OK</Text>
      }
      const boundary = await renderWithSafeArea(
        <ScreenErrorBoundary screenName="Risk X-Ray">
          <BoomOrOk />
        </ScreenErrorBoundary>,
      )
      expect(boundary.getByTestId('screen-error-boundary')).toBeTruthy()
      fail = false
      await fireEvent.press(boundary.getByTestId('error-boundary-retry-button'))
      expect(await boundary.findByTestId('boundary-ok')).toBeTruthy()
      consoleErrorSpy.mockRestore()
    })

    it('handles denied camera permission cleanly with Open Settings and Gallery QR fallback', async () => {
      const openSettingsSpy = vi.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never)
      const onMintDetected = vi.fn()
      const onClose = vi.fn()

      const screen = await renderWithSafeArea(
        <QrScannerModal visible onClose={onClose} onMintDetected={onMintDetected} />,
      )

      expect(screen.getByTestId('error-card-camera_denied')).toBeTruthy()
      expect(screen.queryByTestId('qr-camera-view')).toBeNull()

      await fireEvent.press(screen.getByTestId('open-settings-button'))
      expect(openSettingsSpy).toHaveBeenCalledOnce()

      await fireEvent.press(screen.getByTestId('camera-denied-gallery-button'))
      await waitFor(() => {
        expect(mocks.pickAndDecodeQrFromGallery).toHaveBeenCalledOnce()
        expect(onMintDetected).toHaveBeenCalledWith(SAMPLE_MINTS.JUP)
        expect(onClose).toHaveBeenCalledOnce()
      })

      openSettingsSpy.mockRestore()
    })

    it('surfaces clipboard-detect-pill and Glass Shelf inside Search Sheet and triggers DANGER-only audit haptic', async () => {
      const safeJup = buildAuditResponse(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      expect(safeJup.riskScore.overallStatus).toBe('SAFE')

      const dangerScore = computePocketRiskScore({
        liquidityUsd: 1_000,
        top10HolderPct: 85,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        gtScore: 10,
        poolAgeHours: 1,
        h1Buys: 2,
        h1Sells: 80,
        priceDeviationBps: 600,
        priceChange24hPct: -45,
      })
      expect(dangerScore.overallStatus).toBe('DANGER')

      const dangerMngo: TokenAuditResponse = {
        ...buildAuditResponse(SAMPLE_MINTS.LONG_TAIL_SAMPLE, 'MNGO', 'Mango', {
          liquidityUsd: 1_000,
          priceDeviationBps: 600,
        }),
        security: { mintAuthorityActive: true, freezeAuthorityActive: true, gtScore: 10 },
        riskScore: dangerScore,
      }

      routeXRayFetch(fetchSpy, [
        async () =>
          new Response(JSON.stringify(safeJup), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        async () =>
          new Response(JSON.stringify(dangerMngo), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ])

      const screen = await renderWithSafeArea(<XRayScreen />)
      expect(await screen.findByText(/Jupiter \(JUP\)/)).toBeTruthy()

      // SAFE audit must NOT trigger any risk haptic
      expect(Haptics.notificationAsync).not.toHaveBeenCalled()
      expect(Haptics.impactAsync).not.toHaveBeenCalled()

      // Clipboard detector + Glass Shelf live inside Search Sheet
      expect(screen.queryByTestId('clipboard-detect-pill')).toBeNull()
      await fireEvent.press(screen.getByTestId('xray-search-pill'))
      const searchSheet = screen.getByTestId('xray-search-sheet')
      expect(within(searchSheet).getByTestId('clipboard-detect-pill')).toBeTruthy()
      expect(within(searchSheet).getByTestId('glass-shelf-section')).toBeTruthy()
      expect(within(searchSheet).getByTestId('glass-shelf-card-JUP')).toBeTruthy()

      // Verify Glass Shelf persisted in AsyncStorage
      const rawShelf = await AsyncStorage.getItem(GLASS_SHELF_STORAGE_KEY)
      expect(rawShelf).toBeTruthy()
      expect(JSON.parse(rawShelf ?? '[]')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ mint: SAMPLE_MINTS.JUP, symbol: 'JUP', status: 'SAFE' }),
        ]),
      )

      // Scan DANGER token -> triggers DANGER haptic once
      await fireEvent.press(screen.getByTestId('quick-sample-MNGO'))
      expect(await screen.findByText(/Mango \(MNGO\)/)).toBeTruthy()
      expect(screen.getByTestId('risk-verdict-headline').props.children).toBe(
        `High Risk · ${dangerScore.totalScore}`,
      )
      await waitFor(() => {
        expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1)
        expect(Haptics.notificationAsync).toHaveBeenCalledWith('error')
        expect(Haptics.impactAsync).toHaveBeenCalledWith('heavy')
      })
    })
  })
})
