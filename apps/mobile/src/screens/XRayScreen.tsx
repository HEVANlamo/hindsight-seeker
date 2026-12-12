import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  CLASSIC_RADAR_TOKENS,
  extractSolanaMintFromInput,
  type OhlcvCandle,
  type OverallRiskStatus,
  type RadarTokenItem,
  SAMPLE_MINTS,
  SAMPLE_TOKENS,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { CompareTokenSheet } from '@/src/components/CompareTokenSheet'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { ExitSimulatorBar } from '@/src/components/ExitSimulatorBar'
import {
  AmbientBackdrop,
  GlassCard,
  GlassIconButton,
  GlassPill,
  type GlassPillTone,
  LiquidGlassView,
} from '@/src/components/GlassSurface'
import { HoldersChart } from '@/src/components/HoldersChart'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { InteractivePriceChart } from '@/src/components/InteractivePriceChart'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { RiskBreakdownCard } from '@/src/components/RiskBreakdownCard'
import { RiskReceiptCard } from '@/src/components/RiskReceiptCard'
import { SpringPressable } from '@/src/components/SpringPressable'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import {
  getCachedSolanaRadar,
  getCachedTokenAudit,
  getGlassShelf,
  getLastAuditedMint,
  type GlassShelfItem,
  saveCachedSolanaRadar,
  saveCachedTokenAudit,
  upsertGlassShelfItem,
} from '@/src/services/auditCache'
import { triggerRiskHaptic } from '@/src/services/haptics'
import { pickAndDecodeQrFromGallery } from '@/src/services/qrDecoder'
import { captureAndShareViewPng } from '@/src/components/TradingShareCardModal'
import { useTapCheckShareIntent } from '@/src/services/shareIntent'
import { useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  getRiskPalette,
  GLASS_COLORS,
  GLASS_RADII,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  shortenAddress,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import {
  savePinnedWidgetSnapshot,
  snapshotFromTokenAudit,
  syncAlarmsToWidget,
} from '@/src/widget/widgetStorage'

export interface XRayScreenProps {
  initialMint?: string
  initialMintNonce?: number | string
  onNavigateToAlerts?: (mint: string, symbol: string) => void
}

type ChartTabValue = 'price' | 'holders'

const CHART_TAB_OPTIONS: readonly LiquidSegmentOption<ChartTabValue>[] = [
  { value: 'price', label: 'Price 24h', testID: 'chart-tab-price' },
  { value: 'holders', label: 'Holders', testID: 'chart-tab-holders' },
]

const ART_SAFE = require('../../assets/art/art-safe.png') as number
const ART_WARN = require('../../assets/art/art-warn.png') as number
const ART_DANGER = require('../../assets/art/art-danger.png') as number

function getHeroArtAsset(status: OverallRiskStatus): number {
  switch (status) {
    case 'SAFE':
      return ART_SAFE
    case 'DANGER':
      return ART_DANGER
    case 'WARN':
    default:
      return ART_WARN
  }
}

function getVerdictHeadline(status: OverallRiskStatus): string {
  switch (status) {
    case 'SAFE':
      return 'Looks Safe'
    case 'WARN':
      return 'Use Caution'
    case 'DANGER':
      return 'High Risk'
    default:
      return 'Use Caution'
  }
}

function verdictPillTone(status: OverallRiskStatus): GlassPillTone {
  switch (status) {
    case 'SAFE':
      return 'safe'
    case 'DANGER':
      return 'danger'
    case 'WARN':
    default:
      return 'warn'
  }
}

function formatCandleTimestamp(tsSeconds: number): string {
  const ms = tsSeconds > 1_000_000_000_000 ? tsSeconds : tsSeconds * 1000
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) {
    return 'Scrubbing'
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function HeroSculpture({ status }: { status: OverallRiskStatus }) {
  const reducedMotion = useReducedMotion()
  const floatY = useSharedValue(0)

  useEffect(() => {
    if (reducedMotion) {
      floatY.set(0)
      return
    }
    floatY.set(-4)
    floatY.set(
      withRepeat(
        withSequence(
          withTiming(4, {
            duration: 2000,
            easing: Easing.inOut(Easing.sin),
            reduceMotion: ReduceMotion.System,
          }),
          withTiming(-4, {
            duration: 2000,
            easing: Easing.inOut(Easing.sin),
            reduceMotion: ReduceMotion.System,
          }),
        ),
        -1,
        true,
      ),
    )
  }, [floatY, reducedMotion])

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatY.get() }],
  }))

  return (
    <View style={styles.heroArtStage}>
      <Animated.View style={[styles.heroArtContainer, floatStyle]}>
        <Image
          testID="xray-hero-art"
          source={getHeroArtAsset(status)}
          style={styles.heroArtImage}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      </Animated.View>
    </View>
  )
}

function AtmosphericLoadingView({ activeMint }: { activeMint: string | null }) {
  const reducedMotion = useReducedMotion()
  const pulse = useSharedValue(1)

  useEffect(() => {
    if (reducedMotion) {
      pulse.set(1)
      return
    }
    pulse.set(0.94)
    pulse.set(
      withRepeat(
        withSequence(
          withTiming(1.04, { duration: 750, reduceMotion: ReduceMotion.System }),
          withTiming(0.94, { duration: 750, reduceMotion: ReduceMotion.System }),
        ),
        -1,
        true,
      ),
    )
  }, [pulse, reducedMotion])

  const shieldStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.get() }],
  }))

  return (
    <View testID="xray-loading-indicator" style={styles.loadingCanvas}>
      <Animated.View style={[styles.loadingShieldOrb, shieldStyle]}>
        <Ionicons name="shield-checkmark" size={34} color={SUNLIT_COLORS.accent} />
      </Animated.View>
      <View style={styles.loadingTextRow}>
        <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
        <Text style={styles.loadingTitle}>Checking token...</Text>
      </View>
      {activeMint ? (
        <Text style={styles.loadingSubtitle}>{shortenAddress(activeMint, 6)}</Text>
      ) : null}
    </View>
  )
}

class OptionalWalletBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true }
  }

  componentDidCatch(): void {
    // Standalone test renders may omit TapCheckWalletProvider
  }

  render() {
    if (this.state.hasError) {
      return null
    }
    return this.props.children
  }
}

function OptionalWalletAddressObserver({
  onAddressChange,
}: {
  onAddressChange: (address: string | null) => void
}) {
  const wallet = useTapCheckWallet()
  const address = wallet.account?.address ? String(wallet.account.address) : null

  useEffect(() => {
    onAddressChange(address)
  }, [address, onAddressChange])

  return null
}

export function XRayScreen({
  initialMint,
  initialMintNonce,
  onNavigateToAlerts,
}: XRayScreenProps) {
  const insets = useSafeAreaInsets()
  const reducedMotion = useReducedMotion()
  const outerPanRef = useOuterSwipeRef()

  const [inputText, setInputText] = useState(initialMint ?? '')
  const [activeMint, setActiveMint] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [staleOffline, setStaleOffline] = useState(false)
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [apiError, setApiError] = useState<ApiError | null>(null)
  const [inputError, setInputError] = useState<string | null>(null)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)
  const [searchSheetOpen, setSearchSheetOpen] = useState(false)
  const [qrModalOpen, setQrModalOpen] = useState(false)
  const [guardSheetOpen, setGuardSheetOpen] = useState(false)
  const [compareSheetOpen, setCompareSheetOpen] = useState(false)
  const [chartTab, setChartTab] = useState<ChartTabValue>('price')
  const [scrubbedCandle, setScrubbedCandle] = useState<OhlcvCandle | null>(null)
  const [copiedMint, setCopiedMint] = useState(false)
  const [pinNotice, setPinNotice] = useState<string | null>(null)
  const [connectedWalletAddress, setConnectedWalletAddress] = useState<string | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareNotice, setShareNotice] = useState<string | null>(null)

  const [clipboardMint, setClipboardMint] = useState<string | null>(null)
  const [dismissedClipboardMint, setDismissedClipboardMint] = useState<string | null>(null)

  const [radarItems, setRadarItems] = useState<readonly RadarTokenItem[]>(CLASSIC_RADAR_TOKENS)
  const [glassShelf, setGlassShelf] = useState<GlassShelfItem[]>([])

  const latestRequestId = useRef(0)
  const didAutoLoadRef = useRef(false)
  const didUserOverrideRef = useRef(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const receiptCardRef = useRef<React.ComponentRef<typeof View> | null>(null)

  const chartPaneProgress = useSharedValue(1)
  const chartSlideDir = useSharedValue(1)
  const prevChartTabRef = useRef<ChartTabValue>('price')

  useEffect(() => {
    if (prevChartTabRef.current === chartTab) {
      return
    }
    const dir = chartTab === 'holders' ? 1 : -1
    prevChartTabRef.current = chartTab
    if (reducedMotion) {
      chartSlideDir.set(dir)
      chartPaneProgress.set(1)
      return
    }
    chartSlideDir.set(dir)
    chartPaneProgress.set(0)
    chartPaneProgress.set(
      withSpring(1, {
        damping: 32,
        stiffness: 360,
        overshootClamping: true,
        reduceMotion: ReduceMotion.System,
      }),
    )
  }, [chartPaneProgress, chartSlideDir, chartTab, reducedMotion])

  const chartPaneAnimatedStyle = useAnimatedStyle(() => {
    const progress = chartPaneProgress.get()
    const dir = chartSlideDir.get()
    return {
      opacity: progress,
      transform: [{ translateX: (1 - progress) * 28 * dir }],
    }
  })

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // Smart Clipboard Detector (mount + AppState -> active) — zero haptics
  useEffect(() => {
    let cancelled = false

    const inspectClipboard = async () => {
      try {
        const text = await Clipboard.getString()
        if (cancelled) return
        const extracted = extractSolanaMintFromInput(text ?? '')
        setClipboardMint(extracted)
      } catch {
        // Ignore clipboard read errors
      }
    }

    void inspectClipboard()

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void inspectClipboard()
      }
    })

    return () => {
      cancelled = true
      subscription.remove()
    }
  }, [])

  // Hydrate Glass Shelf & Live Solana Radar in background
  useEffect(() => {
    let cancelled = false

    const loadDiscoveryData = async () => {
      const [shelfItems, cachedRadar] = await Promise.all([
        getGlassShelf(),
        getCachedSolanaRadar(),
      ])
      if (!cancelled) {
        setGlassShelf(shelfItems)
        if (cachedRadar && cachedRadar.items.length > 0) {
          setRadarItems(cachedRadar.items)
        }
      }

      try {
        const fresh = await apiClient.getSolanaRadar()
        if (!cancelled && fresh && Array.isArray(fresh.items) && fresh.items.length > 0) {
          setRadarItems(fresh.items)
          if (fresh.source !== 'fallback') {
            void saveCachedSolanaRadar(fresh)
          }
        }
      } catch {
        // Keep cached or CLASSIC_RADAR_TOKENS fallback silently
      }
    }

    void loadDiscoveryData()

    return () => {
      cancelled = true
    }
  }, [])

  const runAudit = useCallback(
    async (rawInput: string, options: { userInitiated?: boolean } = {}) => {
      const extracted = extractSolanaMintFromInput(rawInput)
      if (!extracted) {
        setInputError('Enter a valid Solana mint, Solana Pay URI, or DEX URL.')
        return
      }

      if (options.userInitiated !== false) {
        didUserOverrideRef.current = true
      }
      didAutoLoadRef.current = true

      setSearchSheetOpen(false)
      setInputError(null)
      setApiError(null)
      setPinNotice(null)
      setShareNotice(null)
      setCopiedMint(false)
      setScrubbedCandle(null)
      setClipboardMint((prev) => (prev === extracted ? null : prev))
      setStaleOffline(false)
      setRefreshing(false)
      setActiveMint(extracted)
      setInputText(extracted)
      setLoading(true)

      const requestId = ++latestRequestId.current
      try {
        const response = await apiClient.getTokenAudit(extracted)
        if (requestId !== latestRequestId.current) return
        setAudit(response)
        void saveCachedTokenAudit(response)
        void upsertGlassShelfItem(response).then((updatedShelf) => {
          setGlassShelf(updatedShelf)
        })
        if (response.riskScore.overallStatus === 'DANGER') {
          void triggerRiskHaptic('DANGER')
        }
      } catch (err) {
        if (requestId !== latestRequestId.current) return
        setAudit(null)
        if (isApiError(err)) {
          setApiError(err)
        } else {
          setInputError(err instanceof Error ? err.message : 'Unable to scan token.')
        }
      } finally {
        if (requestId === latestRequestId.current) {
          setLoading(false)
        }
      }
    },
    [],
  )

  // Handle initialMint / deep-link mint updates
  useEffect(() => {
    const target = initialMint?.trim()
    if (!target) {
      return
    }
    const extracted = extractSolanaMintFromInput(target)
    didAutoLoadRef.current = true
    didUserOverrideRef.current = true
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      if (!extracted) {
        setInputError('Enter a valid Solana mint, Solana Pay URI, or DEX URL.')
        setLoading(false)
        return
      }
      void runAudit(extracted, { userInitiated: true })
    })
    return () => {
      cancelled = true
    }
  }, [initialMint, initialMintNonce, runAudit])

  const handleShareMintDetected = useCallback(
    (mint: string) => {
      didAutoLoadRef.current = true
      didUserOverrideRef.current = true
      setStatusBanner(`Loaded shared token ${shortenAddress(mint)}`)
      void runAudit(mint, { userInitiated: true })
    },
    [runAudit],
  )

  // Auto-load Android Share Intent mints
  const {
    isReady: shareIntentReady,
    hasShareIntent,
    resetShareIntent,
  } = useTapCheckShareIntent({
    onMintDetected: (mint) => {
      handleShareMintDetected(mint)
      resetShareIntent()
    },
  })

  // SWR Hydration on initial mount when no initialMint or Share Intent arrived
  useEffect(() => {
    if (didAutoLoadRef.current || didUserOverrideRef.current) return
    if (!shareIntentReady) return
    if (hasShareIntent || initialMint?.trim()) {
      didAutoLoadRef.current = true
      return
    }

    let cancelled = false
    const mountReqId = latestRequestId.current

    const hydrateAndRefresh = async () => {
      const lastMint = await getLastAuditedMint()
      if (
        cancelled ||
        didAutoLoadRef.current ||
        didUserOverrideRef.current ||
        latestRequestId.current !== mountReqId
      ) {
        return
      }

      const targetMint = lastMint ?? SAMPLE_MINTS.JUP
      const cached = await getCachedTokenAudit(targetMint)
      if (
        cancelled ||
        didAutoLoadRef.current ||
        didUserOverrideRef.current ||
        latestRequestId.current !== mountReqId
      ) {
        return
      }

      if (cached) {
        didAutoLoadRef.current = true
        setActiveMint(targetMint)
        setInputText(targetMint)
        setAudit(cached.audit)
        setLoading(false)
        setApiError(null)
        setStaleOffline(false)
        setRefreshing(true)

        const bgReqId = ++latestRequestId.current
        try {
          const fresh = await apiClient.getTokenAudit(targetMint)
          if (cancelled || latestRequestId.current !== bgReqId) {
            return
          }
          setAudit(fresh)
          setStaleOffline(false)
          void saveCachedTokenAudit(fresh)
          void upsertGlassShelfItem(fresh).then((updatedShelf) => {
            if (!cancelled) {
              setGlassShelf(updatedShelf)
            }
          })
        } catch {
          if (cancelled || latestRequestId.current !== bgReqId) {
            return
          }
          setStaleOffline(true)
        } finally {
          if (!cancelled && latestRequestId.current === bgReqId) {
            setRefreshing(false)
          }
        }
        return
      }

      // Cold cache: show atmospheric loading indicator and fetch live
      didAutoLoadRef.current = true
      void runAudit(targetMint, { userInitiated: false })
    }

    void hydrateAndRefresh()

    return () => {
      cancelled = true
    }
  }, [hasShareIntent, initialMint, runAudit, shareIntentReady])

  const handlePaste = async () => {
    try {
      const clip = await Clipboard.getString()
      if (!clip || clip.trim().length === 0) {
        setInputError('Clipboard is empty.')
        return
      }
      setInputText(clip.trim())
      const extracted = extractSolanaMintFromInput(clip)
      if (extracted) {
        void runAudit(extracted)
      } else {
        setInputError('Clipboard text does not contain a valid Solana mint.')
      }
    } catch {
      setInputError('Unable to read clipboard.')
    }
  }

  const handleGalleryQr = async () => {
    setInputError(null)
    try {
      const result = await pickAndDecodeQrFromGallery()
      if (result.permissionDenied) {
        setInputError('Gallery permission denied.')
        return
      }
      if (result.canceled) {
        return
      }
      if (!result.mint) {
        setInputError(
          result.rawText
            ? 'QR found, but no Solana mint inside.'
            : 'No readable QR code found in image.',
        )
        return
      }
      setStatusBanner(`Decoded QR mint ${shortenAddress(result.mint)}`)
      void runAudit(result.mint)
    } catch {
      setInputError('Failed to decode QR from gallery image.')
    }
  }

  const handleOpenCameraFromSheet = () => {
    setSearchSheetOpen(false)
    setQrModalOpen(true)
  }

  const handleCopyMint = () => {
    if (!audit) return
    Clipboard.setString(audit.mint)
    setCopiedMint(true)
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedMint(false)
    }, 1800)
  }

  const handlePinToWidget = async () => {
    if (!audit) return
    try {
      const snap = snapshotFromTokenAudit(audit)
      const saved = await savePinnedWidgetSnapshot(snap)
      setPinNotice(`Pinned ${snap.symbol} (${snap.riskScore ?? '--'}/100) to Home Widget.`)
      if (connectedWalletAddress && !saved?.activeTargetPriceUsd) {
        const price = snap.priceUsd
        void apiClient
          .listAlerts(connectedWalletAddress)
          .then((res) =>
            syncAlarmsToWidget(
              res.rules,
              typeof price === 'number' && Number.isFinite(price) && price > 0
                ? { [snap.mint]: price }
                : {},
            ),
          )
          .catch(() => undefined)
      }
    } catch {
      setPinNotice('Could not update home widget snapshot.')
    }
  }

  const handleShareRiskCard = async () => {
    if (!audit || shareBusy) return
    setShareBusy(true)
    setShareNotice(null)
    try {
      const symbol = (audit.token?.symbol ?? audit.mint.slice(0, 6)).toUpperCase()
      const res = await captureAndShareViewPng({
        viewRef: receiptCardRef,
        dialogTitle: `Share ${symbol} Safety Card`,
        fallbackText: `${symbol}: ${audit.riskScore.totalScore}/100 (${audit.riskScore.overallStatus})`,
        fallbackTitle: `Hindsight ${symbol} Safety Card`,
      })
      setShareNotice(
        res.method === 'expo-sharing'
          ? 'Card PNG shared via system sheet.'
          : 'Summary shared via system sheet.',
      )
    } catch {
      setShareNotice('Unable to share Risk Card right now.')
    } finally {
      setShareBusy(false)
    }
  }

  const switchChartTab = useCallback(
    (next: ChartTabValue) => {
      if (next !== chartTab) {
        setScrubbedCandle(null)
        setChartTab(next)
      }
    },
    [chartTab],
  )

  const holdersPanGesture = useMemo(() => {
    let gesture = Gesture.Pan()
      .activeOffsetX([-24, 24])
      .failOffsetY([-12, 12])
      .runOnJS(true)
      .onEnd((event) => {
        if (event.translationX > 40 || event.velocityX > 350) {
          switchChartTab('price')
        }
      })

    if (outerPanRef) {
      gesture = gesture.blocksExternalGesture(outerPanRef)
    }
    return gesture
  }, [outerPanRef, switchChartTab])

  const liveRadarCards = useMemo(() => {
    const seen = new Set<string>()
    const deduped: RadarTokenItem[] = []
    for (const item of radarItems) {
      if (!seen.has(item.mint)) {
        seen.add(item.mint)
        deduped.push(item)
      }
    }
    return deduped
  }, [radarItems])

  const currentMint = activeMint ?? extractSolanaMintFromInput(initialMint ?? '')
  const showClipboardPill = Boolean(
    clipboardMint &&
      clipboardMint !== currentMint &&
      clipboardMint !== dismissedClipboardMint,
  )

  const tokenPrice = audit?.token?.priceUsd ?? audit?.primaryPool?.priceUsd ?? null
  const displayPrice = scrubbedCandle ? scrubbedCandle.close : tokenPrice
  const tokenChange24h =
    audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null
  const tokenSymbol = audit?.token?.symbol ?? (audit ? audit.mint.slice(0, 6) : 'TOKEN')
  const tokenName = audit?.token?.name ?? 'Unknown Token'
  const liquidityUsd = audit?.primaryPool?.reserveUsd ?? null

  const overallPalette = audit ? getRiskPalette(audit.riskScore.overallStatus) : null
  const verdictHeadline = audit ? getVerdictHeadline(audit.riskScore.overallStatus) : ''
  const searchPillLabel = audit
    ? `$${tokenSymbol} · ${shortenAddress(audit.mint)}`
    : activeMint && loading
      ? `Checking ${shortenAddress(activeMint)}...`
      : 'Search any coin or paste CA...'

  const changeTone: GlassPillTone = scrubbedCandle
    ? 'neutral'
    : tokenChange24h === null
      ? 'neutral'
      : tokenChange24h >= 0
        ? 'safe'
        : 'danger'
  const changeTextColor = scrubbedCandle
    ? SUNLIT_COLORS.textPrimary
    : tokenChange24h === null
      ? SUNLIT_COLORS.textSecondary
      : tokenChange24h >= 0
        ? SUNLIT_COLORS.safeFg
        : SUNLIT_COLORS.dangerFg

  return (
    <AmbientBackdrop moodStatus={audit?.riskScore.overallStatus ?? null}>
      <OptionalWalletBoundary>
        <OptionalWalletAddressObserver onAddressChange={setConnectedWalletAddress} />
      </OptionalWalletBoundary>
      <SafeAreaView edges={['top']} testID="xray-screen" style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 116 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Element 1: Floating Liquid Glass Top Bar (Search Pill + sibling QR + VS) */}
          <View style={styles.topHeaderRow}>
            <LiquidGlassView variant="elevated" style={styles.searchPillGlass}>
              <View style={styles.searchBarInner}>
                <SpringPressable
                  accessibilityRole="button"
                  accessibilityLabel="Search any coin or paste contract address"
                  testID="xray-search-pill"
                  onPress={() => {
                    setInputError(null)
                    setSearchSheetOpen(true)
                  }}
                  style={styles.searchPillPressable}
                >
                  <Ionicons name="search" size={16} color={SUNLIT_COLORS.accent} />
                  <Text
                    style={[styles.searchPillText, audit ? styles.searchPillTextActive : undefined]}
                    numberOfLines={1}
                  >
                    {searchPillLabel}
                  </Text>
                </SpringPressable>

                <GlassIconButton
                  testID="xray-qr-button"
                  iconName="qr-code-outline"
                  iconSize={18}
                  iconColor={SUNLIT_COLORS.textPrimary}
                  frosted={false}
                  accessibilityLabel="Scan QR code"
                  onPress={() => setQrModalOpen(true)}
                  style={styles.searchBarQrButton}
                />
              </View>
            </LiquidGlassView>

            <GlassPill
              testID="open-compare-button"
              accessibilityRole="button"
              accessibilityLabel="Compare token side-by-side"
              tone="neutral"
              frosted
              disabled={!audit}
              onPress={() => {
                if (audit) {
                  setCompareSheetOpen(true)
                }
              }}
              style={styles.vsPillButton}
            >
              <Text style={styles.vsPillText}>VS</Text>
            </GlassPill>
          </View>

          {statusBanner ? (
            <View style={styles.inlineNoticeRow}>
              <Ionicons name="link" size={14} color={SUNLIT_COLORS.accent} />
              <Text style={styles.infoBannerText}>{statusBanner}</Text>
            </View>
          ) : null}

          {inputError && !searchSheetOpen ? (
            <View testID="xray-input-error" style={styles.validationBannerInline}>
              <Text selectable style={styles.validationText}>
                {inputError}
              </Text>
            </View>
          ) : null}

          {loading ? <AtmosphericLoadingView activeMint={activeMint} /> : null}

          {!loading && apiError ? (
            <ErrorStateCard
              kind={
                apiError.kind === 'OFFLINE'
                  ? 'offline'
                  : apiError.kind === 'RATE_LIMITED'
                    ? 'rate_limited'
                    : apiError.kind === 'UNKNOWN_MINT'
                      ? 'unknown_mint'
                      : apiError.kind === 'RPC_UNAVAILABLE'
                        ? 'rpc_unavailable'
                        : 'generic'
              }
              message={apiError.message}
              retryAfterSeconds={apiError.retryAfterSeconds}
              onRetry={
                activeMint
                  ? () => void runAudit(activeMint)
                  : () => void runAudit(inputText || SAMPLE_MINTS.JUP)
              }
            />
          ) : null}

          {!loading && audit && overallPalette ? (
            <View style={styles.canvasStack}>
              {/* Element 2: Giant Artistic Hero Centerpiece */}
              <HeroSculpture status={audit.riskScore.overallStatus} />

              {/* Element 3: Editorial Title, Price & Human Verdict */}
              <View testID="xray-token-header" style={styles.heroEditorialBlock}>
                <Text style={styles.tokenTitle} numberOfLines={2}>
                  {tokenName} ({tokenSymbol})
                </Text>

                <View style={styles.mintMetaRow}>
                  <SpringPressable
                    testID="copy-mint-chip"
                    accessibilityRole="button"
                    accessibilityLabel={`Copy mint address ${audit.mint}`}
                    onPress={handleCopyMint}
                    style={styles.mintChip}
                  >
                    <Ionicons
                      name={copiedMint ? 'checkmark' : 'copy-outline'}
                      size={12}
                      color={copiedMint ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.textSecondary}
                    />
                    <Text
                      style={[
                        styles.mintChipText,
                        copiedMint ? styles.mintChipTextCopied : undefined,
                      ]}
                    >
                      {copiedMint ? 'Copied' : shortenAddress(audit.mint)}
                    </Text>
                  </SpringPressable>

                  {refreshing ? (
                    <View testID="xray-live-refresh-dot" style={styles.liveDotWrap}>
                      <View style={styles.liveDot} />
                      <Text style={styles.liveDotText}>Live</Text>
                    </View>
                  ) : staleOffline ? (
                    <Text testID="xray-cached-offline-note" style={styles.cachedOfflineText}>
                      Cached · Offline
                    </Text>
                  ) : null}
                </View>

                <Text selectable testID="xray-hero-price" style={styles.tokenPrice}>
                  {formatUsd(displayPrice)}
                </Text>

                <View style={styles.verdictPillsRow}>
                  <GlassPill tone={changeTone} style={styles.changePill}>
                    <Text
                      testID="xray-hero-subpill"
                      style={[styles.tokenChange, { color: changeTextColor }]}
                    >
                      {scrubbedCandle
                        ? formatCandleTimestamp(scrubbedCandle.timestamp)
                        : `${formatPct(tokenChange24h)} (24h)`}
                    </Text>
                  </GlassPill>

                  <GlassPill
                    testID="risk-verdict-pill"
                    tone={verdictPillTone(audit.riskScore.overallStatus)}
                    active
                    style={styles.verdictPill}
                  >
                    <View style={[styles.verdictDot, { backgroundColor: overallPalette.fg }]} />
                    <Text
                      testID="risk-verdict-headline"
                      style={[styles.verdictPillText, { color: overallPalette.fg }]}
                    >
                      {`${verdictHeadline} · ${audit.riskScore.totalScore}`}
                    </Text>
                  </GlassPill>
                </View>
              </View>

              {/* Money Line ($1,000 Exit Reality + 5-stop interactive bar) */}
              <ExitSimulatorBar
                key={audit.mint}
                exitReality={audit.exitReality}
                poolLiquidityUsd={liquidityUsd}
              />

              {/* Element 4: Clean Action Row */}
              <View style={styles.primaryActionsRow}>
                <GlassPill
                  accessibilityRole="button"
                  testID="open-guard-button"
                  tone="accent"
                  active
                  frosted
                  onPress={() => setGuardSheetOpen(true)}
                  style={styles.tradeGuardBtn}
                >
                  <Ionicons name="shield-checkmark-outline" size={16} color={SUNLIT_COLORS.accent} />
                  <Text style={styles.primaryActionText}>Trade Guard</Text>
                </GlassPill>

                <GlassIconButton
                  testID="share-risk-card-button"
                  iconName="share-outline"
                  iconSize={18}
                  disabled={shareBusy}
                  accessibilityLabel="Share Risk Card"
                  onPress={() => void handleShareRiskCard()}
                  style={styles.actionIconBtn}
                />

                <GlassIconButton
                  testID="pin-widget-button"
                  iconName="star-outline"
                  iconSize={18}
                  accessibilityLabel="Pin to Home Widget"
                  onPress={() => void handlePinToWidget()}
                  style={styles.actionIconBtn}
                />

                <GlassIconButton
                  testID="quick-add-alert-button"
                  iconName="notifications-outline"
                  iconSize={18}
                  accessibilityLabel="Add price alert"
                  onPress={() => onNavigateToAlerts?.(audit.mint, tokenSymbol)}
                  style={styles.actionIconBtn}
                />
              </View>

              {pinNotice ? (
                <View style={styles.inlineNoticeRowCentered}>
                  <Ionicons name="checkmark-circle" size={14} color={SUNLIT_COLORS.safeFg} />
                  <Text testID="pin-widget-notice" style={styles.pinNoticeText}>
                    {pinNotice}
                  </Text>
                </View>
              ) : null}

              {shareNotice ? (
                <Text testID="share-card-notice" style={styles.shareNoticeText}>
                  {shareNotice}
                </Text>
              ) : null}

              {/* Below the Fold: Interactive Chart (Price 24h <-> Holders slide + crossfade) */}
              <View testID="xray-chart-card" style={styles.belowFoldSection}>
                <LiquidSegmentedControl
                  options={CHART_TAB_OPTIONS}
                  value={chartTab}
                  onChange={switchChartTab}
                  outerRadius={20}
                  height={40}
                  accessibilityLabel="Chart view selector"
                />

                <Animated.View style={[styles.chartAnimatedPane, chartPaneAnimatedStyle]}>
                  {chartTab === 'price' ? (
                    <InteractivePriceChart
                      embedded
                      available={audit.ohlcvHourly.available}
                      candles={audit.ohlcvHourly.candles}
                      recentTrades={audit.recentTrades.trades}
                      accentColor={overallPalette.fg}
                      onScrubPoint={setScrubbedCandle}
                    />
                  ) : (
                    <GestureDetector gesture={holdersPanGesture}>
                      <View style={styles.chartSwipeBody}>
                        <HoldersChart
                          embedded
                          topHolders={audit.topHolders}
                          holdersChart={audit.holdersChart}
                        />
                      </View>
                    </GestureDetector>
                  )}
                </Animated.View>
              </View>

              {/* Compact 3-Stat Inline Row */}
              <GlassCard style={styles.metricsCard}>
                <View style={styles.metricsStrip}>
                  <View style={styles.metricCol}>
                    <Text style={styles.metricLabel}>Liquidity</Text>
                    <Text selectable style={styles.metricValue}>
                      {formatCompactUsd(liquidityUsd)}
                    </Text>
                  </View>
                  <View style={styles.metricDivider} />
                  <View style={styles.metricCol}>
                    <Text style={styles.metricLabel}>24h Vol</Text>
                    <Text selectable style={styles.metricValue}>
                      {formatCompactUsd(
                        audit.token?.volume24hUsd ?? audit.primaryPool?.volume24hUsd,
                      )}
                    </Text>
                  </View>
                  <View style={styles.metricDivider} />
                  <View style={styles.metricCol}>
                    <Text style={styles.metricLabel}>FDV</Text>
                    <Text selectable style={styles.metricValue}>
                      {formatCompactUsd(audit.token?.fdvUsd)}
                    </Text>
                  </View>
                </View>
              </GlassCard>

              {audit.found && !audit.pooled ? <ErrorStateCard kind="unpooled_mint" /> : null}

              {/* Collapsed 5-Check Plain-English Breakdown */}
              <RiskBreakdownCard riskScore={audit.riskScore} warnings={audit.warnings} />
            </View>
          ) : null}

          {!loading && !audit && !apiError ? (
            <GlassCard testID="xray-empty-prompt" style={styles.emptyCanvasPrompt}>
              <Text style={styles.emptyTitle}>Search a Solana token or scan a QR</Text>
              <Text style={styles.emptyDesc}>
                Audits liquidity, holders, mint/freeze authority, 1h flow, and $1,000 Jupiter exit
                slippage.
              </Text>
            </GlassCard>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        {audit ? (
          <View pointerEvents="none" collapsable={false} style={styles.offscreenCapture}>
            <RiskReceiptCard ref={receiptCardRef} audit={audit} />
          </View>
        ) : null}

        {/* Unified InteractiveLiquidSheet Search & Curated Discovery Drawer */}
        <InteractiveLiquidSheet
          visible={searchSheetOpen}
          onClose={() => setSearchSheetOpen(false)}
          title="Search Token"
          testID="xray-search-sheet"
          maxHeightRatio={0.88}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetScrollContent}
          >
            <View style={styles.sheetInputRow}>
              <TextInput
                testID="xray-mint-input"
                value={inputText}
                onChangeText={(text) => {
                  setInputText(text)
                  if (inputError) setInputError(null)
                }}
                onSubmitEditing={() => void runAudit(inputText)}
                placeholder="Mint, Solana Pay URI, or DEX URL"
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.mintInput}
              />

              <GlassPill
                accessibilityRole="button"
                testID="xray-scan-button"
                tone="accent"
                active
                onPress={() => void runAudit(inputText)}
                style={styles.scanButton}
              >
                <Text style={styles.scanButtonText}>Scan</Text>
              </GlassPill>
            </View>

            {inputError ? (
              <View testID="xray-input-error" style={styles.validationBannerInline}>
                <Text selectable style={styles.validationText}>
                  {inputError}
                </Text>
              </View>
            ) : null}

            <View style={styles.toolPillsRow}>
              <GlassPill
                accessibilityRole="button"
                testID="xray-paste-button"
                onPress={() => void handlePaste()}
                style={styles.toolPill}
              >
                <Ionicons name="clipboard-outline" size={14} color={SUNLIT_COLORS.textPrimary} />
                <Text style={styles.toolPillText}>Paste</Text>
              </GlassPill>

              <GlassPill
                accessibilityRole="button"
                testID="xray-sheet-camera-qr-button"
                onPress={handleOpenCameraFromSheet}
                style={styles.toolPill}
              >
                <Ionicons name="qr-code-outline" size={14} color={SUNLIT_COLORS.textPrimary} />
                <Text style={styles.toolPillText}>Camera QR</Text>
              </GlassPill>

              <GlassPill
                accessibilityRole="button"
                testID="xray-gallery-qr-button"
                onPress={() => void handleGalleryQr()}
                style={styles.toolPill}
              >
                <Ionicons name="image-outline" size={14} color={SUNLIT_COLORS.textPrimary} />
                <Text style={styles.toolPillText}>Gallery QR</Text>
              </GlassPill>
            </View>

            {/* Dynamic-Island Smart Clipboard Detector inside Search Sheet */}
            {showClipboardPill && clipboardMint ? (
              <View testID="clipboard-detect-pill" style={styles.clipboardIsland}>
                <SpringPressable
                  accessibilityRole="button"
                  accessibilityLabel={`X-Ray copied address ${clipboardMint}`}
                  onPress={() => {
                    const target = clipboardMint
                    setDismissedClipboardMint(target)
                    setClipboardMint(null)
                    void runAudit(target)
                  }}
                  style={styles.clipboardMainTap}
                >
                  <Ionicons name="clipboard-outline" size={14} color={SUNLIT_COLORS.accent} />
                  <Text style={styles.clipboardTitle} numberOfLines={1}>
                    Copied address · Tap to X-Ray
                  </Text>
                  <Text style={styles.clipboardAddr}>{shortenAddress(clipboardMint)}</Text>
                </SpringPressable>
                <SpringPressable
                  testID="clipboard-dismiss-button"
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss copied address"
                  onPress={() => {
                    setDismissedClipboardMint(clipboardMint)
                    setClipboardMint(null)
                  }}
                  style={styles.clipboardDismissBtn}
                >
                  <Ionicons name="close" size={14} color={SUNLIT_COLORS.textSecondary} />
                </SpringPressable>
              </View>
            ) : null}

            {/* Quick Picks */}
            <View style={styles.sheetSection}>
              <Text style={styles.sectionHeading}>Quick Picks</Text>
              <View style={styles.samplesRow}>
                {SAMPLE_TOKENS.map((sample) => {
                  const isActive = activeMint === sample.mint
                  return (
                    <SpringPressable
                      key={sample.mint}
                      accessibilityRole="button"
                      accessibilityLabel={`Scan ${sample.name} (${sample.symbol})`}
                      testID={`quick-sample-${sample.symbol}`}
                      onPress={() => void runAudit(sample.mint)}
                      style={[
                        styles.sampleChip,
                        isActive ? styles.sampleChipActive : undefined,
                      ]}
                    >
                      <Text style={styles.sampleChipSymbol}>{sample.symbol}</Text>
                      <Text style={styles.sampleChipHint} numberOfLines={1}>
                        {sample.symbol === 'MNGO' ? 'Long-tail' : sample.name}
                      </Text>
                    </SpringPressable>
                  )
                })}
              </View>
            </View>

            {/* Your Glass Shelf (persisted recent audits) */}
            {glassShelf.length > 0 ? (
              <View testID="glass-shelf-section" style={styles.sheetSection}>
                <Text style={styles.sectionHeading}>Your Glass Shelf</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.horizontalGalleryContent}
                >
                  {glassShelf.map((item) => {
                    const palette = getRiskPalette(item.status)
                    const isSelected = activeMint === item.mint
                    return (
                      <SpringPressable
                        key={item.mint}
                        testID={`glass-shelf-card-${item.symbol}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Inspect ${item.name} (${item.symbol}) from Glass Shelf`}
                        onPress={() => void runAudit(item.mint)}
                        style={[
                          styles.shelfCard,
                          isSelected ? styles.shelfCardActive : undefined,
                        ]}
                      >
                        <View style={styles.shelfCardTop}>
                          <Image
                            source={getHeroArtAsset(item.status)}
                            style={styles.shelfArtThumb}
                            resizeMode="contain"
                            accessibilityIgnoresInvertColors
                          />
                          <View style={[styles.shelfScoreBadge, { backgroundColor: palette.bg }]}>
                            <Text style={[styles.shelfScoreText, { color: palette.fg }]}>
                              {item.score}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.shelfSymbol} numberOfLines={1}>
                          {item.symbol}
                        </Text>
                        <Text style={styles.shelfPrice} numberOfLines={1}>
                          {formatUsd(item.priceUsd)}
                        </Text>
                        <Text
                          style={[
                            styles.shelfPct,
                            {
                              color:
                                item.priceChange24h === null
                                  ? SUNLIT_COLORS.textSecondary
                                  : item.priceChange24h >= 0
                                    ? SUNLIT_COLORS.safeFg
                                    : SUNLIT_COLORS.dangerFg,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {formatPct(item.priceChange24h)}
                        </Text>
                      </SpringPressable>
                    )
                  })}
                </ScrollView>
              </View>
            ) : null}

            {/* Live on Solana (GET /api/radar/solana) */}
            <View testID="live-radar-section" style={styles.sheetSection}>
              <Text style={styles.sectionHeading}>Live on Solana</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalGalleryContent}
              >
                {liveRadarCards.map((item) => {
                  const palette = getRiskPalette(item.quickStatus)
                  const isSelected = activeMint === item.mint
                  return (
                    <SpringPressable
                      key={`${item.bucket}-${item.mint}`}
                      testID={`radar-card-${item.symbol}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Scan ${item.name} (${item.symbol})`}
                      onPress={() => void runAudit(item.mint)}
                      style={[
                        styles.radarCard,
                        isSelected ? styles.radarCardActive : undefined,
                      ]}
                    >
                      <View style={styles.radarCardHeader}>
                        <Text style={styles.radarSymbol} numberOfLines={1}>
                          {item.symbol}
                        </Text>
                        <View style={[styles.radarStatusPill, { backgroundColor: palette.bg }]}>
                          <Text style={[styles.radarStatusText, { color: palette.fg }]}>
                            {palette.label}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.radarName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <View style={styles.radarPriceRow}>
                        <Text style={styles.radarPrice} numberOfLines={1}>
                          {formatUsd(item.priceUsd)}
                        </Text>
                        <Text
                          style={[
                            styles.radarPct,
                            {
                              color:
                                item.priceChange24hPct === null
                                  ? SUNLIT_COLORS.textSecondary
                                  : item.priceChange24hPct >= 0
                                    ? SUNLIT_COLORS.safeFg
                                    : SUNLIT_COLORS.dangerFg,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {formatPct(item.priceChange24hPct)}
                        </Text>
                      </View>
                      <Text style={styles.radarMeta} numberOfLines={1}>
                        Liq {formatCompactUsd(item.liquidityUsd)}
                      </Text>
                    </SpringPressable>
                  )
                })}
              </ScrollView>
            </View>
          </ScrollView>
        </InteractiveLiquidSheet>

        {qrModalOpen ? (
          <QrScannerModal
            visible={qrModalOpen}
            onClose={() => setQrModalOpen(false)}
            onMintDetected={(mint) => void runAudit(mint)}
          />
        ) : null}

        {audit && guardSheetOpen ? (
          <PreTradeGuardSheet
            key={audit.mint}
            visible={guardSheetOpen}
            mint={audit.mint}
            symbol={tokenSymbol}
            riskScore={audit.riskScore.totalScore}
            onClose={() => setGuardSheetOpen(false)}
          />
        ) : null}

        {audit && compareSheetOpen ? (
          <CompareTokenSheet
            visible={compareSheetOpen}
            baseAudit={audit}
            onClose={() => setCompareSheetOpen(false)}
          />
        ) : null}
      </SafeAreaView>
    </AmbientBackdrop>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 16,
  },
  topHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchPillGlass: {
    flex: 1,
    borderRadius: GLASS_RADII.pill,
  },
  searchBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 4,
  },
  searchPillPressable: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
  },
  searchPillText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  searchPillTextActive: {
    color: SUNLIT_COLORS.textPrimary,
  },
  searchBarQrButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 0,
    backgroundColor: 'transparent',
    boxShadow: 'none',
  },
  vsPillButton: {
    minHeight: 44,
    paddingHorizontal: 14,
  },
  vsPillText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
    color: SUNLIT_COLORS.textPrimary,
  },
  inlineNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 2,
  },
  inlineNoticeRowCentered: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  infoBannerText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textPrimary,
  },
  validationBannerInline: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.28)',
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  validationText: {
    fontSize: 12,
    color: SUNLIT_COLORS.warnFg,
    fontWeight: '600',
  },
  loadingCanvas: {
    paddingVertical: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  loadingShieldOrb: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderWidth: 1,
    borderColor: GLASS_COLORS.activePillBorder,
  },
  loadingTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  loadingSubtitle: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textSecondary,
  },
  canvasStack: {
    gap: 16,
  },
  heroArtStage: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 4,
    paddingBottom: 2,
  },
  heroArtContainer: {
    width: 188,
    height: 188,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroArtImage: {
    width: 188,
    height: 188,
    borderRadius: 44,
    borderCurve: 'continuous',
  },
  heroEditorialBlock: {
    alignItems: 'center',
    gap: 8,
  },
  tokenTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  mintMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  mintChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  mintChipText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textSecondary,
  },
  mintChipTextCopied: {
    color: SUNLIT_COLORS.safeFg,
  },
  liveDotWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: SUNLIT_COLORS.safe,
  },
  liveDotText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  cachedOfflineText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.warnFg,
  },
  tokenPrice: {
    fontSize: 34,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    letterSpacing: -0.6,
    marginTop: 2,
    ...TABULAR_NUMS_STYLE,
  },
  verdictPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  changePill: {
    minHeight: 30,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  tokenChange: {
    fontSize: 12,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  verdictPill: {
    minHeight: 30,
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 6,
  },
  verdictDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  verdictPillText: {
    fontSize: 12,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  primaryActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tradeGuardBtn: {
    flex: 1,
    minHeight: 44,
    gap: 7,
  },
  actionIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.border,
  },
  primaryActionText: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  pinNoticeText: {
    fontSize: 12,
    color: SUNLIT_COLORS.safeFg,
    fontWeight: '600',
  },
  shareNoticeText: {
    fontSize: 12,
    color: SUNLIT_COLORS.safeFg,
    textAlign: 'center',
    fontWeight: '600',
  },
  belowFoldSection: {
    gap: 12,
    paddingTop: 4,
  },
  chartAnimatedPane: {
    width: '100%',
  },
  chartSwipeBody: {
    gap: 8,
  },
  metricsCard: {
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricCol: {
    flex: 1,
    gap: 2,
  },
  metricDivider: {
    width: StyleSheet.hairlineWidth,
    height: 26,
    backgroundColor: SUNLIT_COLORS.border,
    marginHorizontal: 10,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  metricValue: {
    fontSize: 15,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  emptyCanvasPrompt: {
    paddingVertical: 28,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: SUNLIT_COLORS.textSecondary,
  },
  offscreenCapture: {
    position: 'absolute',
    left: -9999,
    top: 0,
  },
  sheetScrollContent: {
    gap: 14,
    paddingBottom: 8,
  },
  sheetInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mintInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: SUNLIT_COLORS.textPrimary,
    fontSize: 13,
    fontFamily: 'monospace',
  },
  scanButton: {
    minHeight: 44,
    paddingHorizontal: 18,
  },
  scanButtonText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  toolPillsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  toolPill: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 10,
    gap: 5,
  },
  toolPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  clipboardIsland: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.elevated,
    borderWidth: 1,
    borderColor: GLASS_COLORS.activePillBorder,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 7,
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  clipboardMainTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clipboardTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    flexShrink: 1,
  },
  clipboardAddr: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: SUNLIT_COLORS.textSecondary,
  },
  clipboardDismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  sheetSection: {
    gap: 8,
  },
  sectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  samplesRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sampleChip: {
    flex: 1,
    minHeight: 50,
    justifyContent: 'center',
    backgroundColor: SUNLIT_COLORS.elevated,
    borderColor: SUNLIT_COLORS.border,
    borderWidth: 1,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  sampleChipActive: {
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  sampleChipSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  sampleChipHint: {
    fontSize: 11,
    color: SUNLIT_COLORS.textSecondary,
  },
  horizontalGalleryContent: {
    gap: 10,
    paddingRight: 4,
  },
  shelfCard: {
    width: 118,
    padding: 10,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    gap: 4,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  shelfCardActive: {
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  shelfCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  shelfArtThumb: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  shelfScoreBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
  },
  shelfScoreText: {
    fontSize: 11,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  shelfSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  shelfPrice: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  shelfPct: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  radarCard: {
    width: 144,
    padding: 11,
    borderRadius: GLASS_RADII.inner,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    gap: 4,
    boxShadow: SUNLIT_SHADOWS.card,
  },
  radarCardActive: {
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  radarCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  radarSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    flexShrink: 1,
  },
  radarStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
  },
  radarStatusText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  radarName: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
  },
  radarPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginTop: 2,
  },
  radarPrice: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  radarPct: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  radarMeta: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
})
