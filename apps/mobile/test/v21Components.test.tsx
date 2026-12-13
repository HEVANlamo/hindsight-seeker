import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { CLASSIC_RADAR_TOKENS, computePocketRiskScore, SAMPLE_MINTS, type TokenAuditResponse } from '@tapcheck/shared'
import * as ExpoRouter from 'expo-router'
import React from 'react'
import { Dimensions, StyleSheet, Text, View } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import * as Reanimated from 'react-native-reanimated'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingTabBar } from '@/src/components/FloatingTabBar'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { LiquidSegmentedControl } from '@/src/components/LiquidSegmentedControl'
import { MainPagerContainer, routeIndexFromPathname } from '@/src/components/MainPagerContainer'
import { SpringPressable } from '@/src/components/SpringPressable'
import { XRayScreen } from '@/src/screens/XRayScreen'
import { SUNLIT_COLORS } from '@/src/theme/tokens'

const safeAreaInitialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
}

const mocks = vi.hoisted(() => ({
  triggerSelectionHaptic: vi.fn(async () => undefined),
  triggerSuccessHaptic: vi.fn(async () => undefined),
  triggerRiskHaptic: vi.fn(async () => undefined),
  getTokenAudit: vi.fn(),
  getSolanaRadar: vi.fn(),
  getWalletShield: vi.fn(),
  getTrackRecord: vi.fn(),
  getHindsightMirror: vi.fn(),
  getHindsightDaily: vi.fn(),
  getHindsightEndless: vi.fn(),
  searchTokens: vi.fn(),
  listAlerts: vi.fn(),
}))

vi.mock('@/src/services/haptics', () => ({
  triggerSelectionHaptic: mocks.triggerSelectionHaptic,
  triggerSuccessHaptic: mocks.triggerSuccessHaptic,
  triggerRiskHaptic: mocks.triggerRiskHaptic,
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
      recordPrediction: vi.fn(),
      registerPushToken: vi.fn(),
      getHindsightMirror: mocks.getHindsightMirror,
      getHindsightDaily: mocks.getHindsightDaily,
      getHindsightEndless: mocks.getHindsightEndless,
      searchTokens: mocks.searchTokens,
      listAlerts: mocks.listAlerts,
      checkTradeGuard: vi.fn(),
      buildTradeSwap: vi.fn(),
      requestSeekerNonce: vi.fn(),
      verifySeekerWallet: vi.fn(),
      createAlert: vi.fn(),
      deleteAlert: vi.fn(),
    },
  }
})

vi.mock('@react-native-clipboard/clipboard', () => ({
  default: {
    getString: vi.fn(async () => ''),
    setString: vi.fn(),
  },
}))

vi.mock('@/src/services/walletAdapter', () => ({
  isWalletCancelledError: vi.fn(() => false),
  useTapCheckWallet: () => ({
    cluster: 'devnet',
    chainId: 'solana:devnet',
    setCluster: vi.fn(),
    activeTransport: null,
    walletAvailability: 'none',
    connected: false,
    account: undefined,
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
  }),
  useCluster: () => ({
    cluster: 'devnet',
    chainId: 'solana:devnet',
    setCluster: vi.fn(),
  }),
}))

function wrapSafe(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>{ui}</SafeAreaProvider>,
  )
}

function makeSampleAudit(
  mint: string = SAMPLE_MINTS.JUP,
  symbol = 'JUP',
  name = 'Jupiter',
): TokenAuditResponse {
  const riskScore = computePocketRiskScore({
    liquidityUsd: 650_000,
    top10HolderPct: 22,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    gtScore: 84,
    poolAgeHours: 500,
    h1Buys: 120,
    h1Sells: 80,
    priceDeviationBps: 14,
    priceChange24hPct: 3.1,
  })
  return {
    mint,
    found: true,
    pooled: true,
    token: {
      name,
      symbol,
      decimals: 6,
      imageUrl: null,
      priceUsd: 1.25,
      fdvUsd: 125_000_000,
      marketCapUsd: 90_000_000,
      volume24hUsd: 4_500_000,
      priceChange24hPct: 3.1,
      coingeckoCoinId: 'jupiter-exchange-solana',
    },
    primaryPool: {
      address: SAMPLE_MINTS.USDC,
      name: `${symbol} / USDC`,
      dexId: 'raydium',
      reserveUsd: 650_000,
      volume24hUsd: 4_500_000,
      priceUsd: 1.25,
      priceChange24hPct: 3.1,
      createdAt: '2024-01-01T00:00:00Z',
      poolAgeHours: 500,
      h1Buys: 120,
      h1Sells: 80,
      baseTokenAddress: mint,
      quoteTokenAddress: SAMPLE_MINTS.USDC,
    },
    pools: [],
    ohlcvHourly: { available: false, candles: [] },
    recentTrades: { available: false, trades: [] },
    topHolders: { available: true, top10Pct: 22, holders: [] },
    holdersChart: { available: false, points: null },
    security: { mintAuthorityActive: false, freezeAuthorityActive: false, gtScore: 84 },
    jupiterSpread: { available: true, deviationBps: 14, jupiterImpliedPriceUsd: 1.251 },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 996,
      exitSlippagePct: -0.4,
      exitLossUsd: 4,
      priceImpactPct: 0.4,
    },
    riskScore,
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-06T09:00:00.000Z',
    warnings: [],
  }
}

describe('TapCheck v2.1.0 Core Components', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getTokenAudit.mockResolvedValue(makeSampleAudit())
    mocks.getSolanaRadar.mockResolvedValue({
      updatedAt: '2026-12-06T09:00:00.000Z',
      source: 'fallback',
      items: [...CLASSIC_RADAR_TOKENS],
    })
    mocks.getHindsightEndless.mockResolvedValue({
      deckId: 'endless-2026-12-07-10',
      cursor: 0,
      nextCursor: 10,
      hasMore: false,
      totalDeckSize: 0,
      cards: [],
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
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
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
    mocks.getHindsightMirror.mockResolvedValue({
      wallet: 'demo',
      displayLabel: 'Demo Solana Trader',
      isDemo: true,
      archetype: 'PAPER_HANDS',
      archetypeTitle: 'Early Exiter',
      archetypeCopy: 'Sold early.',
      totalMissedUsd: 1000,
      totalDodgedUsd: 100,
      solBenchmarkDeltaPct: 10,
      actualPortfolioUsd: 2000,
      ifHeldSolUsd: 2200,
      paperHandsTop: [],
      bestDodges: [],
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
    mocks.getHindsightDaily.mockResolvedValue({
      dateKey: '2026-12-07',
      challengeNumber: 341,
      cards: [],
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
  })

  describe('SpringPressable', () => {
    it('defaults to silent (haptic = false) and fires triggerSelectionHaptic only when haptic={true}', async () => {
      const onPress = vi.fn()
      const screen = await wrapSafe(
        <View>
          <SpringPressable testID="silent-pressable" onPress={onPress}>
            <Text>Silent</Text>
          </SpringPressable>
          <SpringPressable testID="haptic-pressable" haptic onPress={onPress}>
            <Text>Haptic</Text>
          </SpringPressable>
          <SpringPressable testID="disabled-haptic-pressable" haptic disabled onPress={onPress}>
            <Text>Disabled</Text>
          </SpringPressable>
        </View>,
      )

      await fireEvent(screen.getByTestId('silent-pressable'), 'pressIn')
      await fireEvent(screen.getByTestId('silent-pressable'), 'pressOut')
      expect(mocks.triggerSelectionHaptic).not.toHaveBeenCalled()

      await fireEvent(screen.getByTestId('disabled-haptic-pressable'), 'pressIn')
      expect(mocks.triggerSelectionHaptic).not.toHaveBeenCalled()

      await fireEvent(screen.getByTestId('haptic-pressable'), 'pressIn')
      await fireEvent(screen.getByTestId('haptic-pressable'), 'pressOut')
      expect(mocks.triggerSelectionHaptic).toHaveBeenCalledTimes(1)
    })
  })

  describe('InteractiveLiquidSheet', () => {
    it('renders grabber-only header (zero Close button), KeyboardAvoidingView, backdrop dismiss, pan-to-dismiss vs spring-back, and visible re-open reset', async () => {
      const onClose = vi.fn()
      const panSpy = vi.spyOn(Gesture, 'Pan')
      const springSpy = vi.spyOn(Reanimated, 'withSpring')

      const screen = await wrapSafe(
        <InteractiveLiquidSheet
          visible
          onClose={onClose}
          title="Sample Sheet"
          subtitle="Swipe down or tap backdrop"
          testID="v21-sheet"
        >
          <Text testID="v21-sheet-child">Sheet Body</Text>
        </InteractiveLiquidSheet>,
      )

      const sheet = screen.getByTestId('v21-sheet')
      expect(sheet).toBeTruthy()
      expect(screen.getByTestId('v21-sheet-header')).toBeTruthy()
      expect(screen.getByTestId('v21-sheet-child')).toBeTruthy()
      // Zero "Close" button anywhere in sheet
      expect(within(sheet).queryByText(/^Close$/i)).toBeNull()
      expect(within(sheet).queryByLabelText(/close/i)).toBeNull()

      // Modal uses transparent + statusBarTranslucent + navigationBarTranslucent + KeyboardAvoidingView container
      const treeJson = JSON.stringify(screen.toJSON())
      expect(treeJson).toContain('"statusBarTranslucent":true')
      expect(treeJson).toContain('"navigationBarTranslucent":true')
      expect(treeJson).toContain('"pointerEvents":"box-none"')
      expect(treeJson).toContain('"justifyContent":"flex-end"')

      // Backdrop tap dismisses cleanly
      await fireEvent.press(screen.getByTestId('v21-sheet-backdrop'))
      expect(onClose).toHaveBeenCalledTimes(1)

      // Verify Gesture.Pan configuration
      const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
        activeOffsetY: ReturnType<typeof vi.fn>
        onUpdate: ReturnType<typeof vi.fn>
        onEnd: ReturnType<typeof vi.fn>
      }
      expect(panInstance.activeOffsetY).toHaveBeenCalledWith([-6, 6])

      const onUpdateCb = panInstance.onUpdate.mock.calls[0]?.[0] as
        | ((e: { translationY: number }) => void)
        | undefined
      const onEndCb = panInstance.onEnd.mock.calls[0]?.[0] as
        | ((e: { translationY: number; velocityY: number }) => void)
        | undefined
      expect(onUpdateCb).toBeTypeOf('function')
      expect(onEndCb).toBeTypeOf('function')

      // Small drag (< 100px, <= 600 velocityY) springs back without dismissing
      springSpy.mockClear()
      onClose.mockClear()
      await act(async () => {
        onUpdateCb?.({ translationY: -40 })
        onUpdateCb?.({ translationY: 50 })
        onEndCb?.({ translationY: 50, velocityY: 120 })
      })
      expect(onClose).not.toHaveBeenCalled()
      expect(springSpy).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ damping: 24, stiffness: 320, overshootClamping: true }),
      )

      // Downward drag > 100px dismisses
      springSpy.mockClear()
      await act(async () => {
        onEndCb?.({ translationY: 120, velocityY: 50 })
      })
      const dismissCall = springSpy.mock.calls.find((c) => typeof c[2] === 'function')
      expect(dismissCall).toBeTruthy()
      expect(dismissCall?.[1]).toEqual(
        expect.objectContaining({ overshootClamping: true }),
      )
      expect(onClose).toHaveBeenCalledTimes(1)

      // High-velocity flick (velocityY > 600) also dismisses even if translationY <= 100
      springSpy.mockClear()
      onClose.mockClear()
      await act(async () => {
        onEndCb?.({ translationY: 40, velocityY: 750 })
      })
      const flickCall = springSpy.mock.calls.find((c) => typeof c[2] === 'function')
      expect(flickCall).toBeTruthy()
      expect(onClose).toHaveBeenCalledTimes(1)

      // Re-open cycle (visible: false -> true) resets translateY & springs to 0
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <InteractiveLiquidSheet visible={false} onClose={onClose} title="Sample Sheet" testID="v21-sheet">
            <Text>Sheet Body</Text>
          </InteractiveLiquidSheet>
        </SafeAreaProvider>,
      )
      springSpy.mockClear()
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <InteractiveLiquidSheet visible onClose={onClose} title="Sample Sheet" testID="v21-sheet">
            <Text>Sheet Body</Text>
          </InteractiveLiquidSheet>
        </SafeAreaProvider>,
      )
      expect(springSpy).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ damping: 28, stiffness: 320, overshootClamping: true }),
      )

      panSpy.mockRestore()
      springSpy.mockRestore()
    })

    it('uses full windowHeight offscreen offset and dismiss distance instead of clipping to 0.6 * windowHeight', async () => {
      const originalWindow = Dimensions.get('window')
      const targetHeight = 1000
      const expectedEntryOffset = targetHeight
      const expectedDismissDistance = Math.round(targetHeight * 0.95)
      const clippedSixtyPct = Math.round(targetHeight * 0.6)

      const onClose = vi.fn()
      const sharedValSpy = vi.spyOn(Reanimated, 'useSharedValue')
      const springSpy = vi.spyOn(Reanimated, 'withSpring')
      const interpolateSpy = vi.spyOn(Reanimated, 'interpolate')
      const panSpy = vi.spyOn(Gesture, 'Pan')

      try {
        await act(async () => {
          Dimensions.set({
            window: {
              ...originalWindow,
              width: 412,
              height: targetHeight,
            },
          })
        })

        const screen = await wrapSafe(
          <InteractiveLiquidSheet
            visible
            onClose={onClose}
            title="Viewport Offset Sheet"
            testID="viewport-sheet"
          >
            <Text>Viewport Body</Text>
          </InteractiveLiquidSheet>,
        )

        // Entry offset starts at full windowHeight (1000), not 420 or 0.6 * windowHeight
        expect(sharedValSpy).toHaveBeenCalledWith(expectedEntryOffset)
        expect(expectedEntryOffset).toBeGreaterThan(clippedSixtyPct)

        // Backdrop opacity interpolation spans [0, dismissDistance] (~95% of windowHeight)
        expect(interpolateSpy).toHaveBeenCalledWith(
          expect.anything(),
          [0, expectedDismissDistance],
          [1, 0],
          Reanimated.Extrapolation.CLAMP,
        )

        // Backdrop tap animates dismiss to full dismissDistance (950, > 600)
        springSpy.mockClear()
        await fireEvent.press(screen.getByTestId('viewport-sheet-backdrop'))
        const backdropDismissCall = springSpy.mock.calls.find((c) => typeof c[2] === 'function')
        expect(backdropDismissCall?.[0]).toBe(expectedDismissDistance)
        expect(backdropDismissCall?.[0]).toBeGreaterThan(clippedSixtyPct)
        expect(onClose).toHaveBeenCalledTimes(1)

        // Pan-to-dismiss also targets full dismissDistance (950, > 600)
        const panInstance = panSpy.mock.results[panSpy.mock.results.length - 1]?.value as {
          onEnd: ReturnType<typeof vi.fn>
        }
        const onEndCb = panInstance.onEnd.mock.calls[0]?.[0] as
          | ((e: { translationY: number; velocityY: number }) => void)
          | undefined
        springSpy.mockClear()
        onClose.mockClear()
        await act(async () => {
          onEndCb?.({ translationY: 140, velocityY: 80 })
        })
        const panDismissCall = springSpy.mock.calls.find((c) => typeof c[2] === 'function')
        expect(panDismissCall?.[0]).toBe(expectedDismissDistance)
        expect(panDismissCall?.[0]).toBeGreaterThan(clippedSixtyPct)
        expect(onClose).toHaveBeenCalledTimes(1)
      } finally {
        await act(async () => {
          Dimensions.set({ window: originalWindow })
        })
        sharedValSpy.mockRestore()
        springSpy.mockRestore()
        interpolateSpy.mockRestore()
        panSpy.mockRestore()
      }
    })
  })

  describe('LiquidSegmentedControl', () => {
    it('animates active pill with exact zero-jelly spring config and strict clamping', async () => {
      const springSpy = vi.spyOn(Reanimated, 'withSpring')
      const onChange = vi.fn()

      const options = [
        { value: 'price', label: 'Price 24h', testID: 'seg-price' },
        { value: 'holders', label: 'Holders', testID: 'seg-holders' },
      ] as const

      const screen = await wrapSafe(
        <LiquidSegmentedControl
          testID="v21-segmented"
          options={options}
          value="price"
          onChange={onChange}
        />,
      )

      const trackStyle = StyleSheet.flatten(screen.getByTestId('v21-segmented').props.style)
      expect(trackStyle.backgroundColor).toBe(SUNLIT_COLORS.recessedTrack)
      expect(trackStyle.borderColor).toBe(SUNLIT_COLORS.border)

      // Layout width = 206 -> innerWidth = 200 -> segmentWidth = 100
      await fireEvent(screen.getByTestId('v21-segmented'), 'layout', {
        nativeEvent: { layout: { width: 206, height: 44 } },
      })

      expect(springSpy).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          damping: 34,
          stiffness: 400,
          mass: 0.7,
          overshootClamping: true,
        }),
      )

      springSpy.mockClear()
      await fireEvent.press(screen.getByTestId('seg-holders'))
      expect(onChange).toHaveBeenCalledWith('holders')

      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <LiquidSegmentedControl
            testID="v21-segmented"
            options={options}
            value="holders"
            onChange={onChange}
          />
        </SafeAreaProvider>,
      )

      // Active index 1 -> clampedTargetX = min(200 - 100, 1 * 100) = 100
      expect(springSpy).toHaveBeenCalledWith(
        100,
        expect.objectContaining({
          damping: 34,
          stiffness: 400,
          mass: 0.7,
          overshootClamping: true,
        }),
      )
      expect(screen.getByTestId('seg-holders').props.accessibilityState?.selected).toBe(true)
      expect(screen.getByTestId('seg-price').props.accessibilityState?.selected).toBe(false)

      springSpy.mockRestore()
    })
  })

  describe('MainPagerContainer & FloatingTabBar', () => {
    it('enables outer horizontal scrollEnabled on main-pager-scroll for 3-tab swipe navigation', async () => {
      const screen = await wrapSafe(<MainPagerContainer />)
      const pagerScroll = screen.getByTestId('main-pager-scroll')
      expect(pagerScroll.props.scrollEnabled).toBe(true)
    })

    it('maps Expo Router pathnames accurately and hosts 3 side-by-side screens with Check, Train & Alerts dock and /shield Proof History modal', async () => {
      expect(routeIndexFromPathname('/')).toBe(0)
      expect(routeIndexFromPathname('/index')).toBe(0)
      expect(routeIndexFromPathname('/(tabs)')).toBe(0)
      expect(routeIndexFromPathname('/shield')).toBe(0)
      expect(routeIndexFromPathname('/train')).toBe(1)
      expect(routeIndexFromPathname('/alerts')).toBe(2)
      expect(routeIndexFromPathname('/xray')).toBe(0)

      const nativeSpy = vi.spyOn(Gesture, 'Native')
      const screen = await wrapSafe(<MainPagerContainer />)

      expect(screen.getByTestId('main-pager-container')).toBeTruthy()
      const pagerScroll = screen.getByTestId('main-pager-scroll')
      expect(pagerScroll.props.horizontal).toBe(true)
      expect(pagerScroll.props.scrollEnabled).toBe(true)
      expect(pagerScroll.props.pagingEnabled).toBe(true)
      expect(pagerScroll.props.bounces).toBe(false)
      expect([0.9, 'fast']).toContain(pagerScroll.props.decelerationRate)
      expect(pagerScroll.props.showsHorizontalScrollIndicator).toBe(false)
      expect(pagerScroll.props.scrollEventThrottle).toBe(16)
      expect(nativeSpy).toHaveBeenCalled()

      // 3 Hindsight screens mounted side-by-side (Check + Train + Alerts); Track Record is modal-only
      expect(screen.getByTestId('forecast-screen')).toBeTruthy()
      expect(screen.getByTestId('train-screen')).toBeTruthy()
      expect(screen.getByTestId('watch-screen')).toBeTruthy()
      expect(screen.queryByTestId('track-record-screen')).toBeNull()

      // FloatingTabBar renders bottom fade scrim, gliding capsule, and 3 single-line labels with Train centered
      const dock = screen.getByTestId('floating-tab-bar')
      expect(dock).toBeTruthy()
      expect(screen.getByTestId('floating-tab-active-capsule')).toBeTruthy()
      expect(within(dock).getByText('Check').props.numberOfLines).toBe(1)
      expect(within(dock).getByText('Train').props.numberOfLines).toBe(1)
      expect(within(dock).getByText('Alerts').props.numberOfLines).toBe(1)
      expect(within(dock).queryByText('Track Record')).toBeNull()
      expect(screen.queryByTestId('tab-bar-shield')).toBeNull()

      // Tapping Train tab updates selected tab state to center slot
      await fireEvent.press(screen.getByTestId('tab-bar-train'))
      await waitFor(() => {
        expect(screen.getByTestId('tab-bar-train').props.accessibilityState?.selected).toBe(true)
      })
      expect(screen.getByTestId('tab-bar-index').props.accessibilityState?.selected).toBe(false)

      // Tapping Alerts tab updates selected tab state
      await fireEvent.press(screen.getByTestId('tab-bar-alerts'))
      await waitFor(() => {
        expect(screen.getByTestId('tab-bar-alerts').props.accessibilityState?.selected).toBe(true)
      })
      expect(screen.getByTestId('tab-bar-index').props.accessibilityState?.selected).toBe(false)

      nativeSpy.mockRestore()
    })

    it('drives FloatingTabBar standalone with pagerProgress SharedValue and onSelectTab callback', async () => {
      const onSelectTab = vi.fn()
      const progressHolder: { current?: Reanimated.SharedValue<number> } = {}

      function Harness() {
        const progress = Reanimated.useSharedValue(0)
        progressHolder.current = progress
        return (
          <FloatingTabBar
            activeIndex={0}
            pagerProgress={progress}
            onSelectTab={onSelectTab}
          />
        )
      }

      const screen = await wrapSafe(<Harness />)
      expect(screen.getByTestId('floating-tab-bar')).toBeTruthy()
      expect(screen.getByTestId('floating-tab-active-capsule')).toBeTruthy()
      expect(screen.queryByTestId('tab-bar-shield')).toBeNull()

      await fireEvent.press(screen.getByTestId('tab-bar-train'))
      expect(onSelectTab).toHaveBeenCalledWith(1)

      await fireEvent.press(screen.getByTestId('tab-bar-alerts'))
      expect(onSelectTab).toHaveBeenCalledWith(2)

      // Tapping active tab (index 0) does not fire redundant onSelectTab
      onSelectTab.mockClear()
      await fireEvent.press(screen.getByTestId('tab-bar-index'))
      expect(onSelectTab).not.toHaveBeenCalled()
    })

    it('propagates repeated deep-link mint/nonce updates, opens Proof History modal on /shield, and scopes /alerts params away from X-Ray', async () => {
      mocks.getTokenAudit.mockImplementation(async (mint: string) => {
        if (mint === SAMPLE_MINTS.SOL) {
          return makeSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Solana')
        }
        if (mint === SAMPLE_MINTS.BONK) {
          return makeSampleAudit(SAMPLE_MINTS.BONK, 'BONK', 'Bonk')
        }
        return makeSampleAudit(SAMPLE_MINTS.JUP, 'JUP', 'Jupiter')
      })

      let currentPathname = '/'
      let currentParams: Record<string, string> = {
        mint: SAMPLE_MINTS.SOL,
        nonce: 'deep-1',
      }
      const pathnameSpy = vi.spyOn(ExpoRouter, 'usePathname').mockImplementation(() => currentPathname)
      const paramsSpy = vi
        .spyOn(ExpoRouter, 'useGlobalSearchParams')
        .mockImplementation(() => currentParams)

      try {
        const screen = await wrapSafe(<MainPagerContainer />)

        await waitFor(() => {
          expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.SOL)
        })
        expect(screen.queryByTestId('track-record-screen')).toBeNull()

        // Navigating to /shield opens Proof History modal cleanly and close button dismisses it
        currentPathname = '/shield'
        currentParams = { nonce: 'shield-1' }
        await screen.rerender(
          <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
            <MainPagerContainer />
          </SafeAreaProvider>,
        )
        await waitFor(() => {
          expect(screen.getByTestId('track-record-screen')).toBeTruthy()
          expect(mocks.getTrackRecord).toHaveBeenCalled()
        })
        await fireEvent.press(screen.getByTestId('track-record-close-btn'))
        await waitFor(() => {
          expect(screen.queryByTestId('track-record-screen')).toBeNull()
        })

        // Navigating to /xray with a mint param routes to tab 0 (Forecast) and audits that mint
        currentPathname = '/xray'
        currentParams = { mint: SAMPLE_MINTS.USDC, nonce: 'xray-1' }
        await screen.rerender(
          <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
            <MainPagerContainer />
          </SafeAreaProvider>,
        )
        await waitFor(() => {
          expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.USDC)
        })

        // Navigating to /alerts with a mint param routes to Alerts (index 1) and never triggers Forecast X-Ray audit for BONK
        mocks.getTokenAudit.mockClear()
        currentPathname = '/alerts'
        currentParams = { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', nonce: 'alert-1' }
        await screen.rerender(
          <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
            <MainPagerContainer />
          </SafeAreaProvider>,
        )
        await act(async () => {
          await Promise.resolve()
        })
        expect(screen.getByTestId('tab-bar-alerts').props.accessibilityState?.selected).toBe(true)
        expect(mocks.getTokenAudit).toHaveBeenCalledWith(SAMPLE_MINTS.BONK)
      } finally {
        pathnameSpy.mockRestore()
        paramsSpy.mockRestore()
      }
    })
  })

  describe('XRayScreen repeated deep-link / cross-tab mint inspection', () => {
    it('re-triggers audit when initialMintNonce increments for the exact same mint', async () => {
      mocks.getTokenAudit.mockResolvedValue(makeSampleAudit(SAMPLE_MINTS.SOL, 'SOL', 'Solana'))

      const screen = await wrapSafe(
        <XRayScreen initialMint={SAMPLE_MINTS.SOL} initialMintNonce={1} />,
      )

      await waitFor(() => {
        expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)
      })
      expect(mocks.getTokenAudit).toHaveBeenLastCalledWith(SAMPLE_MINTS.SOL)
      expect(await screen.findByText(/Solana \(SOL\)/)).toBeTruthy()

      // Rerendering with the exact same mint and unchanged nonce does NOT re-trigger audit
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <XRayScreen initialMint={SAMPLE_MINTS.SOL} initialMintNonce={1} />
        </SafeAreaProvider>,
      )
      await act(async () => {
        await Promise.resolve()
      })
      expect(mocks.getTokenAudit).toHaveBeenCalledTimes(1)

      // Incrementing initialMintNonce for the exact same mint re-triggers the audit
      await screen.rerender(
        <SafeAreaProvider initialMetrics={safeAreaInitialMetrics}>
          <XRayScreen initialMint={SAMPLE_MINTS.SOL} initialMintNonce={2} />
        </SafeAreaProvider>,
      )

      await waitFor(() => {
        expect(mocks.getTokenAudit).toHaveBeenCalledTimes(2)
      })
      expect(mocks.getTokenAudit).toHaveBeenLastCalledWith(SAMPLE_MINTS.SOL)
    })
  })
})
