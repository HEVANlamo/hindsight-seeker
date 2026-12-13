import { Ionicons } from '@expo/vector-icons'
import {
  type AlertCondition,
  CLASSIC_RADAR_TOKENS,
  extractSolanaMintFromInput,
  formatExactProbability,
  formatTicker,
  isValidSolanaAddress,
  type RadarTokenItem,
  SAMPLE_MINTS,
  type SeekerVerifyResponse,
  type TokenAuditResponse,
  type TokenSearchItem,
  type TrackRecordResponse,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { DraggableTargetChart } from '@/src/components/DraggableTargetChart'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { useOuterSwipeRef } from '@/src/components/MainPagerContainer'
import { OpportunitiesSheet } from '@/src/components/OpportunitiesSheet'
import {
  PreTradeGuardSheet,
  type PreTradeSide,
} from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { SpringPressable } from '@/src/components/SpringPressable'
import { TradingShareCardModal } from '@/src/components/TradingShareCardModal'
import { WalletSeekerSheet } from '@/src/components/WalletSeekerSheet'
import { filterPopularCoins } from '@/src/constants/popularCoins'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import { getCachedTokenAudit, saveCachedTokenAudit } from '@/src/services/auditCache'
import { evaluateMobileContractSafety } from '@/src/services/contractSafetyAdapter'
import {
  addCustomCoin,
  loadCustomCoins,
  removeCustomCoin,
  type SavedCustomCoin,
} from '@/src/services/customCoinsStorage'
import { getOrCreateGuestAlertCredentials } from '@/src/services/guestIdentity'
import { triggerRiskHaptic, triggerSelectionHaptic } from '@/src/services/haptics'
import { getAndRegisterExpoPushToken } from '@/src/services/notifications'
import { useTapCheckShareIntent } from '@/src/services/shareIntent'
import {
  buildHistoricalChartMarkers,
  getVerdictPresentationMeta,
  type OpportunityItem,
  resolveTradingIntelligence,
  type ThreePillarItem,
  type TradingVerdict,
} from '@/src/services/tradingIntelligenceAdapter'
import { useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  SUNLIT_SHADOWS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import {
  loadUserPinnedCoins,
  pinCoinToWidget,
  resolveWidgetPinOwner,
  savePinnedWidgetSnapshot,
  setActivePinnedCoin,
  snapshotFromTokenAudit,
  type StoredWidgetPin,
  unpinCoinFromWidget,
} from '@/src/widget/widgetStorage'

const PUBLIC_WEB_ORIGIN = (
  process.env.EXPO_PUBLIC_WEB_ORIGIN?.trim() || 'https://hindsight.tapcheck-proxy.workers.dev'
).replace(/\/+$/, '')

interface QuickCoinOption {
  mint: string
  symbol: string
  name: string
}

const DEFAULT_QUICK_COINS: readonly QuickCoinOption[] = [
  { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana' },
  { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat' },
  { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk' },
]

const DEFAULT_QUICK_MINTS = new Set(DEFAULT_QUICK_COINS.map((c) => c.mint))

export interface ForecastScreenProps {
  externalSelectedMint?: string | null
  externalMintNonce?: number | string | null
  verification?: SeekerVerifyResponse | null
  onVerificationChange?: (verification: SeekerVerifyResponse | null) => void
  onSetTpSlAlert?: (prefill: {
    mint: string
    symbol: string
    targetPriceUsd: number
    condition?: AlertCondition
  }) => void
  onOpenTrackRecord?: () => void
}

function formatSignedPctShort(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '--'
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
}

function extractSpotPrice(audit: TokenAuditResponse | null | undefined): number | null {
  if (!audit) return null
  const candles = audit.ohlcvHourly?.candles ?? []
  const candidate =
    audit.token?.priceUsd ??
    audit.primaryPool?.priceUsd ??
    (candles.length > 0 ? candles[candles.length - 1].close : null)
  return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : null
}

function mapApiErrorKind(err: unknown): 'offline' | 'rate_limited' | 'unknown_mint' | 'generic' {
  if (!isApiError(err)) {
    return 'generic'
  }
  if (err.kind === 'OFFLINE') return 'offline'
  if (err.kind === 'RATE_LIMITED') return 'rate_limited'
  if (err.kind === 'UNKNOWN_MINT') return 'unknown_mint'
  return 'generic'
}

function getPillarToneStyle(tone: ThreePillarItem['tone']): {
  bg: string
  border: string
  text: string
} {
  switch (tone) {
    case 'safe':
      return {
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.30)',
        text: SUNLIT_COLORS.safeFg,
      }
    case 'warn':
      return {
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.32)',
        text: SUNLIT_COLORS.warnFg,
      }
    case 'danger':
      return {
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.32)',
        text: SUNLIT_COLORS.dangerFg,
      }
    case 'accent':
      return {
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.28)',
        text: SUNLIT_COLORS.accent,
      }
    case 'neutral':
    default:
      return {
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        text: SUNLIT_COLORS.textSecondary,
      }
  }
}

export function ForecastScreen({
  externalSelectedMint,
  externalMintNonce,
  verification: externalVerification,
  onVerificationChange,
  onSetTpSlAlert,
  onOpenTrackRecord,
}: ForecastScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()
  const outerSwipeRef = useOuterSwipeRef()

  const [internalVerification, setInternalVerification] = useState<SeekerVerifyResponse | null>(
    null,
  )
  const verification =
    externalVerification !== undefined ? externalVerification : internalVerification
  const handleVerificationChange = useCallback(
    (next: SeekerVerifyResponse | null) => {
      setInternalVerification(next)
      onVerificationChange?.(next)
    },
    [onVerificationChange],
  )

  const { sharedMint, resetShareIntent } = useTapCheckShareIntent({
    onMintDetected: (mint) => {
      if (isValidSolanaAddress(mint)) {
        setSelectedMint(mint)
        setManualTarget(null)
        setPinNotice(null)
      }
    },
  })

  useEffect(() => {
    if (sharedMint && isValidSolanaAddress(sharedMint)) {
      resetShareIntent()
    }
  }, [resetShareIntent, sharedMint])

  const initialMint =
    externalSelectedMint && isValidSolanaAddress(externalSelectedMint)
      ? externalSelectedMint
      : sharedMint && isValidSolanaAddress(sharedMint)
        ? sharedMint
        : SAMPLE_MINTS.SOL

  const [selectedMint, setSelectedMint] = useState<string>(initialMint)
  const [customCoins, setCustomCoins] = useState<SavedCustomCoin[]>([])
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [auditLoading, setAuditLoading] = useState<boolean>(true)
  const [auditRefreshing, setAuditRefreshing] = useState<boolean>(false)
  const [auditError, setAuditError] = useState<ApiError | Error | null>(null)
  const [cachedOfflineNote, setCachedOfflineNote] = useState<boolean>(false)
  const [auditObservedAtMs, setAuditObservedAtMs] = useState<number>(() => Date.now())

  const [manualTarget, setManualTarget] = useState<{ mint: string; priceUsd: number } | null>(null)
  const [trackRecord, setTrackRecord] = useState<TrackRecordResponse | null>(null)

  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([])
  const [opportunitiesLoading, setOpportunitiesLoading] = useState<boolean>(false)
  const [opportunitiesSheetOpen, setOpportunitiesSheetOpen] = useState<boolean>(false)
  const [shareCardOpen, setShareCardOpen] = useState<boolean>(false)
  const [techDetailsOpen, setTechDetailsOpen] = useState<boolean>(false)

  const [walletSheetOpen, setWalletSheetOpen] = useState<boolean>(false)
  const [anyCoinSheetOpen, setAnyCoinSheetOpen] = useState<boolean>(false)
  const [anyCoinQuery, setAnyCoinQuery] = useState<string>('')
  const [anyCoinError, setAnyCoinError] = useState<string | null>(null)
  const [remoteSearchItems, setRemoteSearchItems] = useState<TokenSearchItem[]>([])
  const [remoteSearchBusy, setRemoteSearchBusy] = useState<boolean>(false)
  const [qrScannerOpen, setQrScannerOpen] = useState<boolean>(false)

  const [radarSheetOpen, setRadarSheetOpen] = useState<boolean>(false)
  const [radarItems, setRadarItems] = useState<RadarTokenItem[]>([])
  const [radarLoading, setRadarLoading] = useState<boolean>(false)

  const [guardSheetOpen, setGuardSheetOpen] = useState<boolean>(false)
  const [guardInitialSide, setGuardInitialSide] = useState<PreTradeSide>('sell')
  const [pinNotice, setPinNotice] = useState<string | null>(null)
  const [pinNoticeError, setPinNoticeError] = useState<boolean>(false)
  const [pinnedCoins, setPinnedCoins] = useState<StoredWidgetPin[]>([])
  const [activePinnedAddress, setActivePinnedAddress] = useState<string | null>(null)
  const [pinBusy, setPinBusy] = useState<boolean>(false)
  const [reloadNonce, setReloadNonce] = useState<number>(0)

  const auditRequestIdRef = useRef(0)

  const externalSyncKey = externalSelectedMint
    ? `${externalSelectedMint}:${externalMintNonce ?? ''}`
    : null
  const [prevExternalSyncKey, setPrevExternalSyncKey] = useState<string | null>(externalSyncKey)
  if (externalSyncKey && externalSyncKey !== prevExternalSyncKey) {
    setPrevExternalSyncKey(externalSyncKey)
    if (externalSelectedMint && isValidSolanaAddress(externalSelectedMint)) {
      setSelectedMint(externalSelectedMint)
      setManualTarget(null)
      setPinNotice(null)
    }
  }

  useEffect(() => {
    let cancelled = false
    void loadCustomCoins()
      .then((coins) => {
        if (!cancelled) {
          setCustomCoins(coins.filter((c) => !DEFAULT_QUICK_MINTS.has(c.mint)))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (typeof loadUserPinnedCoins !== 'function' || typeof resolveWidgetPinOwner !== 'function') {
      return
    }
    let cancelled = false
    const syncPins = async () => {
      try {
        const walletAddr =
          wallet.connected && wallet.account?.address ? String(wallet.account.address) : null
        const owner = await resolveWidgetPinOwner(walletAddr)
        const { state, error } = await loadUserPinnedCoins(owner)
        if (cancelled) return
        setPinnedCoins(state.pins)
        setActivePinnedAddress(state.activeMint)
        if (error) {
          setPinNotice(error)
          setPinNoticeError(true)
        }
      } catch {
        // Ignore non-fatal pin hydration errors
      }
    }
    void syncPins()
    return () => {
      cancelled = true
    }
  }, [wallet.account?.address, wallet.connected, reloadNonce])

  useEffect(() => {
    if (typeof apiClient.getTrackRecord !== 'function') {
      return
    }
    let cancelled = false
    void Promise.resolve()
      .then(() => apiClient.getTrackRecord())
      .then((res) => {
        if (!cancelled && res && typeof res === 'object') {
          setTrackRecord(res)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [reloadNonce])

  useEffect(() => {
    if (typeof apiClient.getOpportunities !== 'function') {
      return
    }
    let cancelled = false
    void Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setOpportunitiesLoading(true)
        }
        return apiClient.getOpportunities()
      })
      .then((res) => {
        if (!cancelled && res && Array.isArray(res.items)) {
          setOpportunities(res.items)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setOpportunitiesLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [reloadNonce])

  const selectMint = useCallback(async (mint: string, meta?: { symbol?: string; name?: string }) => {
    if (!isValidSolanaAddress(mint)) {
      return
    }
    setSelectedMint(mint)
    setManualTarget(null)
    setPinNotice(null)
    setTechDetailsOpen(false)
    if (!DEFAULT_QUICK_MINTS.has(mint)) {
      const symbol = meta?.symbol?.trim() || shortenAddress(mint, 4)
      const name = meta?.name?.trim() || symbol
      try {
        const updated = await addCustomCoin({ mint, symbol, name })
        setCustomCoins(updated.filter((c) => !DEFAULT_QUICK_MINTS.has(c.mint)))
      } catch {
        // Ignore storage write failures
      }
    }
  }, [])

  const handleRemoveCustomCoin = useCallback(
    async (mint: string) => {
      try {
        const updated = await removeCustomCoin(mint)
        setCustomCoins(updated.filter((c) => !DEFAULT_QUICK_MINTS.has(c.mint)))
        if (selectedMint === mint) {
          setSelectedMint(SAMPLE_MINTS.SOL)
          setManualTarget(null)
        }
        void triggerSelectionHaptic()
      } catch {
        // Ignore storage errors
      }
    },
    [selectedMint],
  )

  useEffect(() => {
    if (!isValidSolanaAddress(selectedMint)) {
      return
    }
    const mint = selectedMint
    const reqId = ++auditRequestIdRef.current
    let cancelled = false

    const run = async () => {
      setAuditError(null)
      setCachedOfflineNote(false)

      let hasCached = false
      const cached = await getCachedTokenAudit(mint).catch(() => null)
      if (cancelled || reqId !== auditRequestIdRef.current) {
        return
      }
      if (cached?.audit) {
        hasCached = true
        setAudit(cached.audit)
        setAuditObservedAtMs(Date.now())
        setAuditLoading(false)
        setAuditRefreshing(true)
      } else {
        setAudit((prev) => (prev?.mint === mint ? prev : null))
        setAuditLoading(true)
        setAuditRefreshing(false)
      }

      try {
        const fresh = await apiClient.getTokenAudit(mint)
        if (cancelled || reqId !== auditRequestIdRef.current) {
          return
        }
        setAudit(fresh)
        setAuditObservedAtMs(Date.now())
        setAuditError(null)
        setCachedOfflineNote(false)
        void saveCachedTokenAudit(fresh)

        if (fresh.riskScore.overallStatus === 'DANGER') {
          void triggerRiskHaptic('DANGER')
        }

        if (!DEFAULT_QUICK_MINTS.has(mint) && fresh.token?.symbol) {
          void addCustomCoin({
            mint,
            symbol: fresh.token.symbol,
            name: fresh.token.name ?? fresh.token.symbol,
          })
            .then((coins) => setCustomCoins(coins.filter((c) => !DEFAULT_QUICK_MINTS.has(c.mint))))
            .catch(() => undefined)
        }
      } catch (err) {
        if (cancelled || reqId !== auditRequestIdRef.current) {
          return
        }
        if (hasCached) {
          setCachedOfflineNote(true)
        } else {
          setAuditError(err instanceof Error ? err : new Error('Unable to load forecast.'))
        }
      } finally {
        if (!cancelled && reqId === auditRequestIdRef.current) {
          setAuditLoading(false)
          setAuditRefreshing(false)
        }
      }
    }

    void Promise.resolve().then(() => {
      if (!cancelled) {
        void run()
      }
    })
    return () => {
      cancelled = true
    }
  }, [reloadNonce, selectedMint])

  const triggerReload = () => {
    setReloadNonce((n) => n + 1)
  }

  useEffect(() => {
    if (!anyCoinSheetOpen) {
      return
    }
    const trimmed = anyCoinQuery.trim()
    const extracted = extractSolanaMintFromInput(trimmed)
    if (extracted && isValidSolanaAddress(extracted)) {
      return
    }
    if (trimmed.length < 2) {
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      setRemoteSearchBusy(true)
      void apiClient
        .searchTokens(trimmed)
        .then((res) => {
          if (!cancelled) {
            setRemoteSearchItems(res.items)
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteSearchItems([])
          }
        })
        .finally(() => {
          if (!cancelled) {
            setRemoteSearchBusy(false)
          }
        })
    }, 300)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [anyCoinQuery, anyCoinSheetOpen])

  const handleOpenRadar = async () => {
    setRadarSheetOpen(true)
    setRadarLoading(true)
    try {
      const res = await apiClient.getSolanaRadar()
      setRadarItems(res.items)
    } catch {
      setRadarItems([...CLASSIC_RADAR_TOKENS])
    } finally {
      setRadarLoading(false)
    }
  }

  const handleOpenOpportunities = () => {
    void triggerSelectionHaptic()
    setOpportunitiesSheetOpen(true)
    if (typeof apiClient.getOpportunities === 'function' && opportunities.length === 0) {
      setOpportunitiesLoading(true)
      void apiClient
        .getOpportunities()
        .then((res) => {
          if (res && Array.isArray(res.items)) {
            setOpportunities(res.items)
          }
        })
        .catch(() => undefined)
        .finally(() => setOpportunitiesLoading(false))
    }
  }

  const handleSubmitAnyCoin = () => {
    const extracted = extractSolanaMintFromInput(anyCoinQuery) ?? anyCoinQuery.trim()
    if (!isValidSolanaAddress(extracted)) {
      setAnyCoinError('Enter a valid coin address.')
      return
    }
    setAnyCoinError(null)
    setAnyCoinSheetOpen(false)
    void selectMint(extracted)
  }

  const anyCoinList = useMemo(() => {
    const local = filterPopularCoins(anyCoinQuery)
    const map = new Map<string, { mint: string; symbol: string; name: string; priceUsd: number | null }>()
    for (const c of local) {
      map.set(c.mint, { mint: c.mint, symbol: c.symbol, name: c.name, priceUsd: null })
    }
    if (anyCoinQuery.trim().length >= 2) {
      for (const item of remoteSearchItems) {
        if (!map.has(item.mint)) {
          map.set(item.mint, {
            mint: item.mint,
            symbol: item.symbol,
            name: item.name,
            priceUsd: item.priceUsd,
          })
        }
      }
    }
    return Array.from(map.values()).slice(0, 16)
  }, [anyCoinQuery, remoteSearchItems])

  const activeAudit = audit?.mint === selectedMint ? audit : null
  const spotPrice = extractSpotPrice(activeAudit)
  const symbol = activeAudit?.token?.symbol?.trim() || shortenAddress(selectedMint, 4)
  const tokenName = activeAudit?.token?.name?.trim() || symbol
  const priceChange24h =
    activeAudit?.token?.priceChange24hPct ?? activeAudit?.primaryPool?.priceChange24hPct ?? null
  const forecast = activeAudit?.ensembleForecast ?? null

  const cachedFetchedMs = activeAudit?.cached ? Date.parse(activeAudit.fetchedAt) : Number.NaN
  const cachedAgeOld =
    Number.isFinite(cachedFetchedMs) && auditObservedAtMs - cachedFetchedMs > 5 * 60_000
  const isOldData =
    cachedOfflineNote ||
    Boolean(activeAudit?.warnings?.some((w) => /stale|fallback/i.test(w))) ||
    activeAudit?.dataSource === 'geckoterminal_public' ||
    cachedAgeOld

  const contractSafety = useMemo(
    () =>
      evaluateMobileContractSafety({
        mint: selectedMint,
        liquidityUsd: activeAudit?.primaryPool?.reserveUsd ?? null,
        rugCheck: activeAudit?.rugCheck ?? null,
        security: activeAudit?.security ?? null,
        dexFlow: activeAudit?.dexFlow ?? null,
        proBoosters: activeAudit?.proBoosters ?? null,
        safetyCapApplied: forecast?.safetyCapApplied ?? false,
        safetyCapReason: forecast?.safetyCapReason ?? null,
      }),
    [
      activeAudit?.dexFlow,
      activeAudit?.primaryPool?.reserveUsd,
      activeAudit?.proBoosters,
      activeAudit?.rugCheck,
      activeAudit?.security,
      forecast?.safetyCapApplied,
      forecast?.safetyCapReason,
      selectedMint,
    ],
  )

  const intelligence = useMemo(
    () =>
      activeAudit
        ? resolveTradingIntelligence(activeAudit, contractSafety, { isOldData })
        : null,
    [activeAudit, contractSafety, isOldData],
  )

  const forecastTp1Usd = forecast?.takeProfitZone?.tp1Usd ?? null
  const defaultTargetPrice = useMemo(() => {
    if (forecastTp1Usd && forecastTp1Usd > 0) {
      return forecastTp1Usd
    }
    return spotPrice ? Number((spotPrice * 1.08).toPrecision(4)) : null
  }, [forecastTp1Usd, spotPrice])

  const effectiveTargetPrice =
    manualTarget && manualTarget.mint === selectedMint ? manualTarget.priceUsd : defaultTargetPrice

  const tp1Usd = forecast?.takeProfitZone?.tp1Usd ?? null
  const tp2Usd = forecast?.takeProfitZone?.tp2Usd ?? null
  const slUsd = forecast?.stopLossZone?.slUsd ?? null

  const historicalChartMarkers = useMemo(
    () => buildHistoricalChartMarkers(activeAudit),
    [activeAudit],
  )

  const opportunityVerdictMap = useMemo(() => {
    const map = new Map<string, TradingVerdict>()
    for (const item of opportunities) {
      map.set(item.mint, item.verdict)
    }
    if (activeAudit && intelligence) {
      map.set(activeAudit.mint, intelligence.verdict)
    }
    return map
  }, [activeAudit, intelligence, opportunities])

  const resolvedOpportunitiesList = useMemo<OpportunityItem[]>(() => {
    if (opportunities.length > 0) {
      return opportunities
    }
    if (activeAudit && intelligence) {
      return [
        {
          mint: activeAudit.mint,
          symbol,
          name: tokenName,
          imageUrl: activeAudit.token?.imageUrl ?? null,
          priceUsd: spotPrice,
          priceChange24hPct: priceChange24h,
          verdict: intelligence.verdict,
          verdictLabel: intelligence.verdictLabel,
          confidencePct: intelligence.confidencePct,
          rewardRiskRatio: intelligence.keyLevels.rewardRiskRatio,
        },
      ]
    }
    return []
  }, [activeAudit, intelligence, opportunities, priceChange24h, spotPrice, symbol, tokenName])

  const tokenStripNativeGesture = useMemo(() => {
    let g = Gesture.Native()
    if (outerSwipeRef) {
      g = g.blocksExternalGesture(outerSwipeRef)
    }
    return g
  }, [outerSwipeRef])

  const handlePinToWidget = useCallback(async () => {
    if (!activeAudit || pinBusy) {
      return
    }
    if (typeof pinCoinToWidget !== 'function' || typeof resolveWidgetPinOwner !== 'function') {
      return
    }
    void triggerSelectionHaptic()
    setPinBusy(true)
    setPinNoticeError(false)
    try {
      const walletAddr =
        wallet.connected && wallet.account?.address ? String(wallet.account.address) : null
      const owner = await resolveWidgetPinOwner(walletAddr)
      const baseSnapshot = snapshotFromTokenAudit(activeAudit)
      const condition: AlertCondition | undefined =
        spotPrice && effectiveTargetPrice
          ? effectiveTargetPrice >= spotPrice
            ? 'above'
            : 'below'
          : undefined
      const result = await pinCoinToWidget({
        ...owner,
        audit: activeAudit,
        snapshot:
          effectiveTargetPrice && condition
            ? {
                ...baseSnapshot,
                activeTargetPriceUsd: effectiveTargetPrice,
                activeTargetCondition: condition,
              }
            : baseSnapshot,
        setActive: true,
      })
      setPinnedCoins(result.pins)
      setActivePinnedAddress(result.activeMint)
      setPinNotice(result.message)
      setPinNoticeError(!result.ok)
    } catch (err) {
      setPinNotice(err instanceof Error ? err.message : 'Unable to pin coin to widget.')
      setPinNoticeError(true)
    } finally {
      setPinBusy(false)
    }
  }, [
    activeAudit,
    effectiveTargetPrice,
    pinBusy,
    spotPrice,
    wallet.account?.address,
    wallet.connected,
  ])

  const handleSelectPinnedWidgetCoin = useCallback(
    async (coinAddress: string) => {
      if (typeof setActivePinnedCoin !== 'function' || typeof resolveWidgetPinOwner !== 'function') {
        return
      }
      void triggerSelectionHaptic()
      const walletAddr =
        wallet.connected && wallet.account?.address ? String(wallet.account.address) : null
      const owner = await resolveWidgetPinOwner(walletAddr)
      const result = await setActivePinnedCoin({ ...owner, mint: coinAddress })
      setPinnedCoins(result.pins)
      setActivePinnedAddress(result.activeMint)
      setPinNotice(result.message)
      setPinNoticeError(!result.ok)
      void selectMint(coinAddress)
    },
    [selectMint, wallet.account?.address, wallet.connected],
  )

  const handleUnpinWidgetCoin = useCallback(
    async (coinAddress: string) => {
      if (typeof unpinCoinFromWidget !== 'function' || typeof resolveWidgetPinOwner !== 'function') {
        return
      }
      void triggerSelectionHaptic()
      const walletAddr =
        wallet.connected && wallet.account?.address ? String(wallet.account.address) : null
      const owner = await resolveWidgetPinOwner(walletAddr)
      const result = await unpinCoinFromWidget({ ...owner, mint: coinAddress })
      setPinnedCoins(result.pins)
      setActivePinnedAddress(result.activeMint)
      setPinNotice(result.message)
      setPinNoticeError(!result.ok)
    },
    [wallet.account?.address, wallet.connected],
  )

  const handleSetTpSlAlert = () => {
    if (!activeAudit || !spotPrice || !effectiveTargetPrice) {
      return
    }
    const condition: AlertCondition = effectiveTargetPrice >= spotPrice ? 'above' : 'below'
    if (wallet.account) {
      void getAndRegisterExpoPushToken(String(wallet.account.address)).catch(() => null)
    } else {
      void getOrCreateGuestAlertCredentials()
        .then(({ ownerId, alertToken }) => getAndRegisterExpoPushToken(ownerId, { alertToken }))
        .catch(() => null)
    }
    void savePinnedWidgetSnapshot({
      ...snapshotFromTokenAudit(activeAudit),
      activeTargetPriceUsd: effectiveTargetPrice,
      activeTargetCondition: condition,
    }).catch(() => undefined)
    setPinNotice(`Alert set at ${formatUsd(effectiveTargetPrice)}`)
    setPinNoticeError(false)
    onSetTpSlAlert?.({
      mint: selectedMint,
      symbol,
      targetPriceUsd: effectiveTargetPrice,
      condition,
    })
  }

  // Never render ".skr" suffix on the primary screen
  const walletLabel = useMemo(() => {
    if (!wallet.connected || !wallet.account) {
      return 'Wallet'
    }
    const rawLabel = wallet.account.label?.trim() ?? ''
    if (rawLabel && !/\.skr$/i.test(rawLabel)) {
      return rawLabel
    }
    return shortenAddress(String(wallet.account.address), 4)
  }, [wallet.account, wallet.connected])

  const evaluatedSignals = activeAudit?.historicalProof?.available
    ? activeAudit.historicalProof.evaluatedSignals
    : 0
  const correctSignals = activeAudit?.historicalProof?.available
    ? (activeAudit.historicalProof.frictionAdjustedCorrectSignals ??
        activeAudit.historicalProof.correctSignals)
    : 0
  const tokenHitRate = activeAudit?.historicalProof?.available
    ? (activeAudit.historicalProof.frictionAdjustedHitRatePct ??
        activeAudit.historicalProof.hitRatePct)
    : null
  const hasReliableTokenSample =
    activeAudit?.historicalProof?.available === true &&
    evaluatedSignals >= 5 &&
    tokenHitRate !== null

  const graded24hCount = trackRecord?.graded24hCount ?? 0
  const winRate24hPct = trackRecord?.winRate24hPct ?? null
  const liveProofLabel =
    graded24hCount >= 10 && winRate24hPct !== null && Number.isFinite(winRate24hPct)
      ? `Live Proof: ${Math.round(winRate24hPct)}% right across ${graded24hCount} checked 24h calls · View history →`
      : `Live Proof: ${graded24hCount} checked 24h calls · View history →`

  const primaryCtaSide: PreTradeSide =
    intelligence?.verdict === 'STRONG_BUY' || intelligence?.verdict === 'BUY' ? 'buy' : 'sell'
  const primaryCtaLabel =
    intelligence?.verdict === 'STRONG_BUY' || intelligence?.verdict === 'BUY'
      ? 'Buy'
      : intelligence?.verdict === 'WAIT'
        ? 'Buy / Sell'
        : 'Sell'

  const shareUrl = `${PUBLIC_WEB_ORIGIN}/?mint=${encodeURIComponent(selectedMint)}`

  const monogram = symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'HK'
  const levels = intelligence?.keyLevels
  const tech = intelligence?.technicalDetails

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="forecast-screen"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Slim Utility Bar */}
          <View testID="forecast-utility-bar" style={styles.headerRow}>
            <View style={styles.brandGroup}>
              <Text testID="forecast-brand-mark" style={styles.brandWordmark}>
                Hindsight
              </Text>
              {auditRefreshing ? (
                <View testID="forecast-live-refresh-dot" style={styles.refreshDot} />
              ) : null}
            </View>

            <View style={styles.headerActions}>
              <GlassPill
                testID="forecast-search-bar"
                tone="neutral"
                accessibilityLabel="Search any coin"
                onPress={() => {
                  setAnyCoinQuery('')
                  setAnyCoinError(null)
                  setRemoteSearchItems([])
                  setRemoteSearchBusy(false)
                  setAnyCoinSheetOpen(true)
                }}
                style={styles.searchIconPill}
              >
                <Ionicons name="search" size={14} color={SUNLIT_COLORS.textPrimary} />
                <Text style={styles.searchPillText}>Search</Text>
              </GlassPill>

              <GlassPill
                testID="forecast-wallet-pill"
                tone={verification?.verified ? 'safe' : wallet.connected ? 'accent' : 'neutral'}
                active={wallet.connected}
                onPress={() => setWalletSheetOpen(true)}
                style={styles.walletPill}
              >
                <Ionicons
                  name={wallet.connected ? 'wallet' : 'wallet-outline'}
                  size={14}
                  color={
                    verification?.verified
                      ? SUNLIT_COLORS.safeFg
                      : wallet.connected
                        ? SUNLIT_COLORS.accent
                        : SUNLIT_COLORS.textPrimary
                  }
                />
                <Text style={styles.walletPillText} numberOfLines={1}>
                  {walletLabel}
                </Text>
                {verification?.verified ? (
                  <View testID="forecast-sgt-badge" style={styles.sgtMiniBadge}>
                    <Text style={styles.sgtMiniText}>Verified</Text>
                  </View>
                ) : null}
              </GlassPill>

              <GlassPill
                testID="forecast-share-btn"
                tone="neutral"
                accessibilityLabel="Share outlook card"
                disabled={!activeAudit}
                onPress={() => {
                  void triggerSelectionHaptic()
                  setShareCardOpen(true)
                }}
                style={styles.shareIconPill}
              >
                <Ionicons
                  name="share-outline"
                  size={16}
                  color={SUNLIT_COLORS.textPrimary}
                />
              </GlassPill>
            </View>
          </View>

          {/* Upfront Opportunities + Arbitrated Coin Strip */}
          <GestureDetector gesture={tokenStripNativeGesture}>
            <ScrollView
              testID="forecast-token-strip"
              horizontal
              nestedScrollEnabled={true}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tokenStrip}
            >
              <GlassPill
                testID="forecast-opportunities-pill"
                tone="accent"
                active
                onPress={handleOpenOpportunities}
                style={styles.opportunitiesChip}
              >
                <Ionicons name="sparkles-outline" size={13} color={SUNLIT_COLORS.accent} />
                <Text style={styles.opportunitiesChipText}>Top Opportunities</Text>
              </GlassPill>

              {DEFAULT_QUICK_COINS.map((coin) => {
                const active = selectedMint === coin.mint
                const coinVerdict = opportunityVerdictMap.get(coin.mint)
                const dotColor = coinVerdict
                  ? getVerdictPresentationMeta(coinVerdict).pillColors.dot
                  : SUNLIT_COLORS.textMuted
                return (
                  <GlassPill
                    key={coin.mint}
                    testID={`forecast-coin-pill-${coin.symbol}`}
                    tone={active ? 'accent' : 'neutral'}
                    active={active}
                    onPress={() => void selectMint(coin.mint, coin)}
                    style={styles.tokenChip}
                  >
                    <View
                      testID={`coin-verdict-dot-${coin.symbol}`}
                      style={[styles.coinVerdictDot, { backgroundColor: dotColor }]}
                    />
                    <Text
                      style={[styles.tokenChipText, active ? styles.tokenChipTextActive : undefined]}
                    >
                      {coin.symbol}
                    </Text>
                  </GlassPill>
                )
              })}

              {customCoins.map((coin) => {
                const active = selectedMint === coin.mint
                return (
                  <View key={coin.mint} style={styles.customCoinWrap}>
                    <GlassPill
                      testID={`forecast-custom-coin-${coin.mint}`}
                      tone={active ? 'accent' : 'neutral'}
                      active={active}
                      onPress={() => void selectMint(coin.mint, coin)}
                      onLongPress={() => void handleRemoveCustomCoin(coin.mint)}
                      style={styles.customCoinPill}
                    >
                      <Text
                        style={[
                          styles.tokenChipText,
                          active ? styles.tokenChipTextActive : undefined,
                        ]}
                        numberOfLines={1}
                      >
                        {formatTicker(coin.symbol)}
                      </Text>
                      <SpringPressable
                        testID={`forecast-remove-custom-${coin.mint}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${coin.symbol}`}
                        hitSlop={6}
                        onPress={() => void handleRemoveCustomCoin(coin.mint)}
                        style={styles.removeChipBtn}
                      >
                        <Text style={styles.removeChipText}>×</Text>
                      </SpringPressable>
                    </GlassPill>
                  </View>
                )
              })}

              <GlassPill
                testID="forecast-radar-btn"
                frosted
                onPress={() => void handleOpenRadar()}
                style={styles.tokenChip}
              >
                <Ionicons name="radio-outline" size={14} color={SUNLIT_COLORS.textPrimary} />
                <Text style={styles.tokenChipText}>Popular</Text>
              </GlassPill>
            </ScrollView>
          </GestureDetector>

          {isOldData ? (
            <View testID="old-data-chip" style={styles.oldDataChip}>
              <Text style={styles.oldDataChipText}>Old data</Text>
            </View>
          ) : null}

          {pinNotice ? (
            <Text
              testID="forecast-pin-notice"
              style={[styles.pinNotice, pinNoticeError ? styles.pinNoticeError : undefined]}
            >
              {pinNotice}
            </Text>
          ) : null}

          {auditLoading && !activeAudit ? (
            <GlassCard testID="forecast-loading-indicator" style={styles.loadingCard}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.loadingText}>Loading...</Text>
            </GlassCard>
          ) : auditError && !activeAudit ? (
            <ErrorStateCard
              kind={mapApiErrorKind(auditError)}
              retryAfterSeconds={isApiError(auditError) ? auditError.retryAfterSeconds : undefined}
              message={auditError.message}
              onRetry={triggerReload}
            />
          ) : activeAudit && !activeAudit.pooled ? (
            <ErrorStateCard kind="unpooled_mint" onRetry={triggerReload} />
          ) : activeAudit && intelligence ? (
            <>
              {/* Hero Asset Card */}
              <GlassCard variant="hero" testID="forecast-hero-card" style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <View style={styles.heroIdentity}>
                    <View style={styles.identityTitleRow}>
                      {activeAudit.token?.imageUrl ? (
                        <Image
                          source={{ uri: activeAudit.token.imageUrl }}
                          style={styles.heroLogo}
                        />
                      ) : (
                        <View style={styles.heroMonogram}>
                          <Text style={styles.heroMonogramText}>{monogram}</Text>
                        </View>
                      )}
                      <Text style={styles.heroSymbol} numberOfLines={1}>
                        {`${formatTicker(symbol)} · ${tokenName}`}
                      </Text>
                    </View>

                    {!isOldData ? (
                      <View style={styles.heroPriceRow}>
                        <Text testID="forecast-spot-price" style={styles.heroPrice}>
                          {formatUsd(spotPrice)}
                        </Text>
                        {priceChange24h !== null ? (
                          <Text
                            style={[
                              styles.changeInlineText,
                              {
                                color:
                                  priceChange24h >= 0
                                    ? SUNLIT_COLORS.safeFg
                                    : SUNLIT_COLORS.dangerFg,
                              },
                            ]}
                          >
                            {formatPct(priceChange24h)}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.heroRightCol}>
                    <View
                      testID="forecast-action-pill"
                      style={[
                        styles.actionPill,
                        {
                          backgroundColor: intelligence.pillColors.bg,
                          borderColor: intelligence.pillColors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.actionPillText,
                          { color: intelligence.pillColors.text },
                        ]}
                      >
                        {intelligence.verdictLabel}
                      </Text>
                    </View>
                    <Text testID="forecast-confidence-pill" style={styles.confidenceSubText}>
                      {`${intelligence.confidencePct}% confidence`}
                    </Text>
                  </View>
                </View>

                {contractSafety.warnings.length > 0 ? (
                  <View testID="forecast-safety-cap-banner" style={styles.safetyCapBanner}>
                    <View testID="forecast-safety-cap-badge" style={styles.safetyCapBadge}>
                      <Ionicons name="warning" size={12} color={SUNLIT_COLORS.dangerFg} />
                      <Text style={styles.safetyCapBadgeTitle}>Safety warning</Text>
                    </View>
                    <Text testID="forecast-safety-cap-reason" style={styles.safetyCapReasonText}>
                      {contractSafety.warnings.join(' · ')}
                    </Text>
                  </View>
                ) : null}

                {/* Single Compact Plain-English Price Plan Row */}
                <View testID="forecast-price-plan-row" style={styles.pricePlanBox}>
                  {isOldData ? (
                    <Text style={styles.pricePlanPausedText}>
                      Levels paused while showing old data.
                    </Text>
                  ) : (
                    <>
                      <View style={styles.pricePlanGrid}>
                        <View style={styles.pricePlanCell}>
                          <Text style={styles.pricePlanLabel}>Buy Zone</Text>
                          <Text style={styles.pricePlanValue} numberOfLines={1}>
                            {levels?.buyZoneLowUsd && levels?.buyZoneHighUsd
                              ? `${formatUsd(levels.buyZoneLowUsd)}–${formatUsd(levels.buyZoneHighUsd)}`
                              : '--'}
                          </Text>
                        </View>
                        <View style={styles.pricePlanCell}>
                          <Text style={styles.pricePlanLabel}>Price Target</Text>
                          <Text
                            style={[styles.pricePlanValue, { color: SUNLIT_COLORS.safeFg }]}
                            numberOfLines={1}
                          >
                            {levels?.priceTargetUsd !== null && levels?.priceTargetUsd !== undefined
                              ? `${formatUsd(levels.priceTargetUsd)}${levels.priceTargetPct !== null ? ` (+${Math.round(Math.abs(levels.priceTargetPct))}%)` : ''}`
                              : '--'}
                          </Text>
                        </View>
                        <View style={styles.pricePlanCell}>
                          <Text style={styles.pricePlanLabel}>Risk Floor</Text>
                          <Text
                            style={[styles.pricePlanValue, { color: SUNLIT_COLORS.dangerFg }]}
                            numberOfLines={1}
                          >
                            {levels?.riskFloorUsd !== null && levels?.riskFloorUsd !== undefined
                              ? `${formatUsd(levels.riskFloorUsd)}${levels.riskFloorPct !== null ? ` (-${Math.round(Math.abs(levels.riskFloorPct))}%)` : ''}`
                              : '--'}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.pricePlanMetaRow}>
                        <Text style={styles.pricePlanMetaText}>
                          {`Reward vs. Risk: ${levels?.rewardRiskRatio !== null && levels?.rewardRiskRatio !== undefined ? `${levels.rewardRiskRatio.toFixed(1)}x` : '--'}`}
                        </Text>
                        <Text
                          style={[
                            styles.pricePlanMetaText,
                            levels?.highTradingCostWarning
                              ? { color: SUNLIT_COLORS.dangerFg, fontWeight: '700' }
                              : undefined,
                          ]}
                        >
                          {levels?.estTradingCostPct !== null &&
                          levels?.estTradingCostPct !== undefined
                            ? `Est. Trading Cost: ~${formatUsd(levels.estTradingCostUsd)} (${levels.estTradingCostPct.toFixed(1)}%)`
                            : 'Est. Trading Cost: --'}
                        </Text>
                      </View>
                      {levels?.highTradingCostWarning ? (
                        <Text testID="forecast-high-cost-warning" style={styles.highCostText}>
                          High trading cost (&gt;3%) — proceed carefully
                        </Text>
                      ) : null}
                    </>
                  )}
                </View>

                <DraggableTargetChart
                  symbol={symbol}
                  candles={activeAudit.ohlcvHourly.candles}
                  candlesDaily={activeAudit.ohlcvDaily?.candles}
                  currentPriceUsd={spotPrice}
                  targetPriceUsd={effectiveTargetPrice}
                  tp1Usd={tp1Usd}
                  tp2Usd={tp2Usd}
                  slUsd={slUsd}
                  keyLevels={levels}
                  historicalSignals={historicalChartMarkers}
                  verdict={intelligence.verdict}
                  onTargetPriceChange={(nextPrice) =>
                    setManualTarget({ mint: selectedMint, priceUsd: nextPrice })
                  }
                  loading={auditLoading && !activeAudit}
                  onRetry={triggerReload}
                />
              </GlassCard>

              {/* Primary Actions Row */}
              <View testID="forecast-actions-row" style={styles.actionsRow}>
                <SpringPressable
                  testID="forecast-sell-now-btn"
                  haptic
                  onPress={() => {
                    setGuardInitialSide(primaryCtaSide)
                    setGuardSheetOpen(true)
                  }}
                  style={[
                    styles.sellNowBtn,
                    primaryCtaSide === 'buy' ? styles.buyPrimaryBtn : undefined,
                  ]}
                >
                  <Text style={styles.sellNowBtnText}>{primaryCtaLabel}</Text>
                </SpringPressable>

                <SpringPressable
                  testID="forecast-set-alert-btn"
                  haptic
                  onPress={handleSetTpSlAlert}
                  style={styles.setAlertBtn}
                >
                  <Ionicons
                    name="notifications-outline"
                    size={16}
                    color={SUNLIT_COLORS.textPrimary}
                  />
                  <Text style={styles.setAlertBtnText}>Set Price Alert</Text>
                </SpringPressable>
              </View>

              {/* Pin to Widget Action & Pinned Coins Bar */}
              <View style={styles.widgetPinSection}>
                <SpringPressable
                  testID="forecast-pin-widget-btn"
                  haptic
                  disabled={pinBusy || !activeAudit}
                  accessibilityRole="button"
                  accessibilityLabel="Pin coin to widget"
                  onPress={() => void handlePinToWidget()}
                  style={[
                    styles.pinWidgetBtn,
                    pinnedCoins.some((p) => p.mint === selectedMint)
                      ? styles.pinWidgetBtnActive
                      : undefined,
                  ]}
                >
                  <Ionicons
                    name={
                      pinnedCoins.some((p) => p.mint === selectedMint) ? 'pin' : 'pin-outline'
                    }
                    size={15}
                    color={
                      pinnedCoins.some((p) => p.mint === selectedMint)
                        ? SUNLIT_COLORS.accent
                        : SUNLIT_COLORS.textPrimary
                    }
                  />
                  <Text
                    style={[
                      styles.pinWidgetBtnText,
                      pinnedCoins.some((p) => p.mint === selectedMint)
                        ? styles.pinWidgetBtnTextActive
                        : undefined,
                    ]}
                  >
                    {pinBusy
                      ? 'Pinning...'
                      : activePinnedAddress === selectedMint
                        ? 'Pinned on Widget'
                        : pinnedCoins.some((p) => p.mint === selectedMint)
                          ? 'Pinned · Set Active'
                          : 'Pin to Widget'}
                  </Text>
                </SpringPressable>

                {pinnedCoins.length > 0 ? (
                  <ScrollView
                    testID="forecast-pinned-coins-bar"
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pinnedCoinsStrip}
                  >
                    {pinnedCoins.map((pin) => {
                      const isActivePin = activePinnedAddress === pin.mint
                      return (
                        <View key={pin.mint} style={styles.pinnedChipWrap}>
                          <GlassPill
                            testID={`forecast-pin-chip-${pin.symbol}`}
                            tone={isActivePin ? 'accent' : 'neutral'}
                            active={isActivePin}
                            onPress={() => void handleSelectPinnedWidgetCoin(pin.mint)}
                            style={styles.pinnedChipPill}
                          >
                            <Ionicons
                              name={isActivePin ? 'pin' : 'pin-outline'}
                              size={12}
                              color={
                                isActivePin ? SUNLIT_COLORS.accent : SUNLIT_COLORS.textSecondary
                              }
                            />
                            <Text
                              style={[
                                styles.pinnedChipText,
                                isActivePin ? styles.pinnedChipTextActive : undefined,
                              ]}
                            >
                              {formatTicker(pin.symbol)}
                            </Text>
                            <SpringPressable
                              testID={`forecast-unpin-chip-${pin.symbol}`}
                              accessibilityRole="button"
                              accessibilityLabel={`Unpin ${pin.symbol}`}
                              hitSlop={6}
                              onPress={() => void handleUnpinWidgetCoin(pin.mint)}
                              style={styles.removeChipBtn}
                            >
                              <Text style={styles.removeChipText}>×</Text>
                            </SpringPressable>
                          </GlassPill>
                        </View>
                      )
                    })}
                  </ScrollView>
                ) : null}
              </View>

              {/* 3-Pillar Breakdown Card */}
              <GlassCard testID="forecast-three-pillars" style={styles.pillarsCard}>
                <Text style={styles.sectionTitle}>3-Pillar Breakdown</Text>
                <Text testID="forecast-pillars-legend" style={styles.pillarsLegend}>
                  {intelligence.pillars.legend}
                </Text>

                {[
                  { item: intelligence.pillars.trend, testID: 'pillar-row-trend' },
                  { item: intelligence.pillars.momentumPatterns, testID: 'pillar-row-momentum' },
                  { item: intelligence.pillars.riskSafety, testID: 'pillar-row-risk' },
                ].map(({ item, testID }) => {
                  const toneStyle = getPillarToneStyle(item.tone)
                  return (
                    <View key={item.id} testID={testID} style={styles.pillarRow}>
                      <View style={styles.pillarTopLine}>
                        <View style={styles.pillarLeft}>
                          <Text style={styles.pillarName}>{item.label}</Text>
                          <Text style={styles.pillarWeight}>{`Weight: ${item.weightPct}%`}</Text>
                        </View>
                        <View style={styles.pillarRight}>
                          <View
                            style={[
                              styles.pillarRatingPill,
                              { backgroundColor: toneStyle.bg, borderColor: toneStyle.border },
                            ]}
                          >
                            <Text style={[styles.pillarRatingText, { color: toneStyle.text }]}>
                              {item.rating}
                            </Text>
                          </View>
                          <Text style={styles.pillarConfidence}>
                            {`Confidence: ${item.confidencePct}%`}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.pillarDetail}>{item.detail}</Text>
                      {item.overrideActive ? (
                        <View testID="pillar-risk-override-badge" style={styles.overrideBadge}>
                          <Text style={styles.overrideBadgeText}>
                            {`Safety Override: ${item.overrideReason ?? 'High Risk caps this call'}`}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  )
                })}

                <View style={styles.synthesisRow}>
                  <Text testID="forecast-pillars-synthesis" style={styles.synthesisText}>
                    {intelligence.pillars.synthesis}
                  </Text>
                </View>
              </GlassCard>

              {/* Redesigned "Why This Call" */}
              <GlassCard testID="forecast-why-proof" style={styles.whyProofBox}>
                <Text style={styles.sectionTitle}>Why This Call</Text>
                <Text
                  testID="forecast-verdict-text"
                  style={[styles.verdictText, { color: intelligence.pillColors.text }]}
                >
                  {intelligence.whyThisCall.thesis}
                </Text>

                {intelligence.whyThisCall.reasonsFor.length > 0 ? (
                  <View testID="forecast-reasons-for" style={styles.bulletGroup}>
                    <Text style={styles.bulletGroupTitlePos}>Reasons For</Text>
                    {intelligence.whyThisCall.reasonsFor.map((bullet, idx) => (
                      <Text key={`for-${idx}`} style={styles.whyProofLine}>
                        {`+ ${bullet}`}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {intelligence.whyThisCall.risksToWatch.length > 0 ? (
                  <View testID="forecast-risks-to-watch" style={styles.bulletGroup}>
                    <Text style={styles.bulletGroupTitleNeg}>Risks to Watch</Text>
                    {intelligence.whyThisCall.risksToWatch.map((bullet, idx) => (
                      <Text key={`risk-${idx}`} style={styles.whyProofLine}>
                        {`- ${bullet}`}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </GlassCard>

              {/* ONE Collapsed Technical Details Drawer */}
              <GlassCard style={styles.techCard}>
                <SpringPressable
                  testID="forecast-technical-details-toggle"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: techDetailsOpen }}
                  onPress={() => setTechDetailsOpen((prev) => !prev)}
                  style={styles.techToggleRow}
                >
                  <Text style={styles.sectionTitle}>Technical Details</Text>
                  <View style={styles.techChevronGroup}>
                    <Text style={styles.techChevronText}>
                      {techDetailsOpen ? 'Hide' : 'Show'}
                    </Text>
                    <Ionicons
                      name={techDetailsOpen ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={SUNLIT_COLORS.accent}
                    />
                  </View>
                </SpringPressable>

                {techDetailsOpen && tech ? (
                  <View testID="forecast-technical-details-body" style={styles.techBody}>
                    <Text style={styles.aboutBodyText}>
                      {`Empirical 24h +/-5% base rates: ${tech.baseRates.upsidePct}% upside · ${tech.baseRates.dropPct}% drop · ${tech.baseRates.flatPct}% flat (<5% move).`}
                    </Text>
                    <Text style={styles.aboutBodyText}>
                      {`Stacker weights [1D-CNN, LightGBM, XGBoost]: [${tech.stackerWeights.join(', ')}]`}
                    </Text>
                    <View style={styles.aboutMetricRow}>
                      <Text style={styles.aboutModelItem}>
                        {`1D-CNN: ${formatExactProbability(tech.cnnDrop24hPct)}`}
                      </Text>
                      <Text style={styles.aboutModelItem}>
                        {`LightGBM: ${formatExactProbability(tech.lgbmDrop24hPct)}`}
                      </Text>
                      <Text style={styles.aboutModelItem}>
                        {`XGBoost: ${tech.xgboostDrop24hPct !== null ? formatExactProbability(tech.xgboostDrop24hPct) : '0% weight'}`}
                      </Text>
                      <Text style={styles.aboutModelItem}>
                        {`100-Analog: ${formatExactProbability(tech.analogDrop24hPct)}`}
                      </Text>
                    </View>
                    <View style={styles.aboutMetricRow}>
                      <Text style={styles.aboutMetricItem}>
                        {`4h 3%+ Dip: ${formatExactProbability(tech.dropProb4hPct)}`}
                      </Text>
                      <Text style={styles.aboutMetricItem}>
                        {`12h 4%+ Dip: ${formatExactProbability(tech.dropProb12hPct)}`}
                      </Text>
                      <Text style={styles.aboutMetricItem}>
                        {`24h 5%+ Dip: ${formatExactProbability(tech.dropProb24hPct)}`}
                      </Text>
                      <Text style={styles.aboutMetricItem}>
                        {`24h 5%+ Rise: ${formatExactProbability(tech.upsideProb24hPct)}`}
                      </Text>
                    </View>
                    {tech.analogSampleCount !== null ? (
                      <Text style={styles.aboutSubText}>
                        {`Analogs (${tech.analogSampleCount}): Median 24h ${formatSignedPctShort(tech.analogMedian24hPct)} · Median 4h ${formatSignedPctShort(tech.analogMedian4hPct)} · P25: ${formatSignedPctShort(tech.analogP25Pct)} · P75: ${formatSignedPctShort(tech.analogP75Pct)}`}
                      </Text>
                    ) : null}
                    <Text style={styles.aboutSubText}>
                      {`Tiered slippage — $1k: ${tech.exit1kSlippagePct !== null ? `${tech.exit1kSlippagePct.toFixed(2)}%` : '--'} · $5k: ${tech.exit5kSlippagePct !== null ? `${tech.exit5kSlippagePct.toFixed(2)}%` : '--'} · $25k: ${tech.exit25kSlippagePct !== null ? `${tech.exit25kSlippagePct.toFixed(2)}%` : '--'}${tech.tp2Usd !== null ? ` · Target 2: ${formatUsd(tech.tp2Usd)}` : ''}`}
                    </Text>
                    <Text style={styles.aboutSubText}>
                      {hasReliableTokenSample
                        ? `Coin backtest (${tech.frictionBpsAssumed} bps friction): ${Math.round(tokenHitRate)}% (${correctSignals}/${evaluatedSignals})`
                        : `${correctSignals}/${evaluatedSignals} coin checks (5+ needed for hit rate)`}
                    </Text>
                    {trackRecord ? (
                      <Text style={styles.aboutSubText}>
                        {`Live ledger: ${trackRecord.graded24hCount} checked 24h (${trackRecord.hits24h} right) · ${trackRecord.graded4hCount} checked 4h (${trackRecord.hits4h} right)`}
                      </Text>
                    ) : null}
                    {tech.receiptSha256 ? (
                      <Text style={styles.aboutSubText} numberOfLines={1}>
                        {`Verification Receipt SHA-256: ${tech.receiptSha256.slice(0, 16)}…`}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </GlassCard>

              {/* Quiet 1-Line Live Proof Trust Link */}
              <SpringPressable
                testID="forecast-live-proof-link"
                haptic={false}
                accessibilityRole="button"
                onPress={() => onOpenTrackRecord?.()}
                style={styles.liveProofRow}
              >
                <Ionicons name="shield-checkmark-outline" size={14} color={SUNLIT_COLORS.accent} />
                <Text style={styles.liveProofText} numberOfLines={2}>
                  {liveProofLabel}
                </Text>
              </SpringPressable>
            </>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        {/* Opportunities Sheet */}
        {opportunitiesSheetOpen ? (
          <OpportunitiesSheet
            visible={true}
            loading={opportunitiesLoading}
            items={resolvedOpportunitiesList}
            onSelectOpportunity={(item) => {
              void selectMint(item.mint, { symbol: item.symbol, name: item.name })
            }}
            onClose={() => setOpportunitiesSheetOpen(false)}
          />
        ) : null}

        {/* First-Class Visual Share Card Modal */}
        {activeAudit && intelligence && shareCardOpen ? (
          <TradingShareCardModal
            visible={true}
            onClose={() => setShareCardOpen(false)}
            audit={activeAudit}
            intelligence={intelligence}
            spotPriceUsd={spotPrice}
            priceChange24hPct={priceChange24h}
            isOldData={isOldData}
            shareUrl={shareUrl}
          />
        ) : null}

        {/* Wallet & Seeker Sheet */}
        {walletSheetOpen ? (
          <WalletSeekerSheet
            visible={true}
            onClose={() => setWalletSheetOpen(false)}
            verification={verification}
            onVerificationChange={handleVerificationChange}
            onSelectMint={(mint) => {
              void selectMint(mint)
            }}
          />
        ) : null}

        {/* Search Coin Sheet */}
        {anyCoinSheetOpen ? (
          <InteractiveLiquidSheet
            visible={true}
            onClose={() => setAnyCoinSheetOpen(false)}
            title="Search Coin"
            subtitle="Search by name, paste address, or scan QR"
            testID="forecast-any-coin-sheet"
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBody}
            >
              <View style={styles.searchRow}>
                <TextInput
                  testID="forecast-coin-search-input"
                  value={anyCoinQuery}
                  onChangeText={(txt) => {
                    setAnyCoinQuery(txt)
                    setAnyCoinError(null)
                    if (txt.trim().length < 2) {
                      setRemoteSearchItems([])
                      setRemoteSearchBusy(false)
                    }
                  }}
                  onSubmitEditing={handleSubmitAnyCoin}
                  placeholder="Search any coin (Solana, Bonk...) or paste a link"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.textInput, { flex: 1 }]}
                />
                <SpringPressable
                  testID="forecast-scan-qr-btn"
                  onPress={() => {
                    setAnyCoinSheetOpen(false)
                    setQrScannerOpen(true)
                  }}
                  style={styles.qrBtn}
                >
                  <Ionicons name="qr-code-outline" size={18} color={SUNLIT_COLORS.accent} />
                </SpringPressable>
              </View>

              <SpringPressable
                testID="forecast-any-coin-submit"
                onPress={handleSubmitAnyCoin}
                style={styles.submitMintBtn}
              >
                <Text style={styles.submitMintText}>Open</Text>
              </SpringPressable>

              {anyCoinError ? (
                <Text testID="forecast-any-coin-error" style={styles.errorText}>
                  {anyCoinError}
                </Text>
              ) : null}

              {remoteSearchBusy ? (
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              ) : null}

              <View style={styles.coinListGrid}>
                {anyCoinList.map((coin) => (
                  <SpringPressable
                    key={coin.mint}
                    testID={`forecast-search-option-${coin.symbol}`}
                    onPress={() => {
                      setAnyCoinSheetOpen(false)
                      void selectMint(coin.mint, coin)
                    }}
                    style={styles.coinListItem}
                  >
                    <Text style={styles.coinListSymbol}>{formatTicker(coin.symbol)}</Text>
                    <Text style={styles.coinListName} numberOfLines={1}>
                      {coin.name}
                    </Text>
                  </SpringPressable>
                ))}
              </View>
            </ScrollView>
          </InteractiveLiquidSheet>
        ) : null}

        {/* Solana Markets Sheet */}
        {radarSheetOpen ? (
          <InteractiveLiquidSheet
            visible={true}
            onClose={() => setRadarSheetOpen(false)}
            title="Solana Markets"
            subtitle="Popular Solana coins"
            testID="forecast-radar-sheet"
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBody}
            >
              {radarLoading ? (
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              ) : (
                radarItems.map((item) => (
                  <SpringPressable
                    key={item.mint}
                    testID={`forecast-radar-item-${item.symbol}`}
                    onPress={() => {
                      setRadarSheetOpen(false)
                      void selectMint(item.mint, item)
                    }}
                    style={styles.radarRow}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.radarSymbol}>{formatTicker(item.symbol)}</Text>
                      <Text style={styles.radarMeta} numberOfLines={1}>
                        {`${item.name} · Depth ${formatCompactUsd(item.liquidityUsd)}`}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 2 }}>
                      <Text style={styles.radarPrice}>{formatUsd(item.priceUsd)}</Text>
                      <Text
                        style={[
                          styles.radarChange,
                          {
                            color:
                              (item.priceChange24hPct ?? 0) >= 0
                                ? SUNLIT_COLORS.safeFg
                                : SUNLIT_COLORS.dangerFg,
                          },
                        ]}
                      >
                        {formatPct(item.priceChange24hPct)}
                      </Text>
                    </View>
                  </SpringPressable>
                ))
              )}
            </ScrollView>
          </InteractiveLiquidSheet>
        ) : null}

        {qrScannerOpen ? (
          <QrScannerModal
            visible={true}
            onClose={() => setQrScannerOpen(false)}
            onMintDetected={(detectedMint) => {
              void selectMint(detectedMint)
            }}
          />
        ) : null}

        {activeAudit && guardSheetOpen ? (
          <PreTradeGuardSheet
            visible={true}
            mint={selectedMint}
            symbol={symbol}
            riskScore={activeAudit.riskScore.totalScore}
            decimals={activeAudit.token?.decimals ?? null}
            priceUsd={spotPrice}
            suggestedTargetUsd={effectiveTargetPrice}
            initialSide={guardInitialSide}
            onClose={() => setGuardSheetOpen(false)}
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
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandWordmark: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: SUNLIT_COLORS.textPrimary,
  },
  refreshDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchIconPill: {
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 4,
  },
  searchPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  shareIconPill: {
    width: 34,
    height: 34,
    paddingHorizontal: 0,
    paddingVertical: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletPill: {
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 5,
  },
  walletPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    maxWidth: 96,
  },
  sgtMiniBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safe,
  },
  sgtMiniText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  tokenStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  opportunitiesChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 5,
  },
  opportunitiesChipText: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  tokenChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 6,
  },
  coinVerdictDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  customCoinWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  customCoinPill: {
    minHeight: 34,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 6,
    gap: 6,
  },
  tokenChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  tokenChipTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  removeChipBtn: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(11, 18, 32, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    lineHeight: 15,
  },
  oldDataChip: {
    alignSelf: 'flex-start',
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.34)',
    backgroundColor: SUNLIT_COLORS.warnBg,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  oldDataChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.warnFg,
  },
  pinNotice: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  pinNoticeError: {
    color: SUNLIT_COLORS.dangerFg,
  },
  loadingCard: {
    minHeight: 180,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  heroCard: {
    gap: 12,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroIdentity: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  identityTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroLogo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  heroMonogram: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: SUNLIT_COLORS.accentBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMonogramText: {
    fontSize: 10,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  heroSymbol: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  heroPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  heroPrice: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  changeInlineText: {
    fontSize: 13,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  heroRightCol: {
    alignItems: 'flex-end',
    gap: 3,
  },
  actionPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  confidenceSubText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  safetyCapBanner: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(220, 38, 38, 0.28)',
    backgroundColor: SUNLIT_COLORS.dangerBg,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  safetyCapBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  safetyCapBadgeTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.dangerFg,
  },
  safetyCapReasonText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    color: SUNLIT_COLORS.dangerFg,
  },
  pricePlanBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 6,
  },
  pricePlanPausedText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  pricePlanGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  pricePlanCell: {
    flex: 1,
    gap: 2,
  },
  pricePlanLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  pricePlanValue: {
    fontSize: 11.5,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  pricePlanMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  pricePlanMetaText: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  highCostText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sellNowBtn: {
    flex: 1.4,
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  buyPrimaryBtn: {
    backgroundColor: SUNLIT_COLORS.safe,
  },
  sellNowBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  setAlertBtn: {
    flex: 1.1,
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  setAlertBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  widgetPinSection: {
    gap: 8,
  },
  pinWidgetBtn: {
    minHeight: 40,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  pinWidgetBtnActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.36)',
  },
  pinWidgetBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  pinWidgetBtnTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  pinnedCoinsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pinnedChipWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pinnedChipPill: {
    minHeight: 30,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 4,
    gap: 5,
  },
  pinnedChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  pinnedChipTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  pillarsCard: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  pillarsLegend: {
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 15,
    color: SUNLIT_COLORS.textMuted,
  },
  pillarRow: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    padding: 10,
    gap: 5,
  },
  pillarTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pillarLeft: {
    flex: 1,
    gap: 1,
  },
  pillarName: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  pillarWeight: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  pillarRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  pillarRatingPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  pillarRatingText: {
    fontSize: 11,
    fontWeight: '800',
  },
  pillarConfidence: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  pillarDetail: {
    fontSize: 11.5,
    lineHeight: 16,
    color: SUNLIT_COLORS.textSecondary,
  },
  overrideBadge: {
    borderRadius: 8,
    backgroundColor: SUNLIT_COLORS.dangerBg,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  overrideBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
  },
  synthesisRow: {
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  synthesisText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    color: SUNLIT_COLORS.textPrimary,
  },
  whyProofBox: {
    gap: 8,
  },
  verdictText: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
  },
  bulletGroup: {
    gap: 4,
  },
  bulletGroupTitlePos: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.safeFg,
  },
  bulletGroupTitleNeg: {
    fontSize: 11,
    fontWeight: '800',
    color: SUNLIT_COLORS.dangerFg,
  },
  whyProofLine: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  techCard: {
    gap: 10,
  },
  techToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  techChevronGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  techChevronText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  techBody: {
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  liveProofRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  liveProofText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.accent,
    textAlign: 'center',
    ...TABULAR_NUMS_STYLE,
  },
  aboutBodyText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  aboutSubText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    color: SUNLIT_COLORS.textMuted,
    ...TABULAR_NUMS_STYLE,
  },
  aboutMetricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  aboutMetricItem: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  aboutModelItem: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  sheetBody: {
    gap: 12,
    paddingBottom: 12,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textInput: {
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    fontSize: 13,
    color: SUNLIT_COLORS.textPrimary,
  },
  qrBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitMintBtn: {
    minHeight: 42,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitMintText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  coinListGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  coinListItem: {
    width: '48%',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    padding: 10,
    gap: 2,
  },
  coinListSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  coinListName: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  radarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
  },
  radarSymbol: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  radarMeta: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  radarPrice: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  radarChange: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
})
