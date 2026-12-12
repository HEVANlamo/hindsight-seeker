import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  CLASSIC_RADAR_TOKENS,
  type EnsembleAction,
  type EnsembleAnalogSummary,
  type EnsembleExitForecast,
  extractSolanaMintFromInput,
  formatDisplayProbability,
  formatExactProbability,
  formatTicker,
  isValidSolanaAddress,
  type RadarTokenItem,
  SAMPLE_MINTS,
  type SeekerVerifyResponse,
  type TokenAuditResponse,
  type TokenSearchItem,
  type TrackRecordResponse,
  type AlertCondition,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { DraggableTargetChart } from '@/src/components/DraggableTargetChart'
import { ErrorStateCard } from '@/src/components/ErrorStateCard'
import {
  AmbientBackdrop,
  GlassCard,
  GlassPill,
  type GlassPillTone,
} from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { SpringPressable } from '@/src/components/SpringPressable'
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
import { savePinnedWidgetSnapshot, snapshotFromTokenAudit } from '@/src/widget/widgetStorage'

const PUBLIC_WEB_ORIGIN = (
  process.env.EXPO_PUBLIC_WEB_ORIGIN?.trim() || 'https://hindsight.tapcheck-proxy.workers.dev'
).replace(/\/+$/, '')
const BLINK_SELL_BASE_URL = `${PUBLIC_WEB_ORIGIN}/api/actions/sell`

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

type AnalogSummaryWithCounts = EnsembleAnalogSummary & {
  dropCount?: number
  upsideCount?: number
  upsideRatePct?: number
}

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

function formatSignedPctShort(pct: number): string {
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
}

function formatSignedWholePct(pct: number): string {
  const rounded = Math.round(pct)
  return `${rounded >= 0 ? '+' : ''}${rounded}%`
}

interface ResolvedLiveFlow {
  buys1h: number | null
  sells1h: number | null
  buyShare1hPct: number | null
}

function computeBuySharePct(buys: number | null, sells: number | null): number | null {
  if (buys === null && sells === null) return null
  const b = buys ?? 0
  const s = sells ?? 0
  const total = b + s
  return total > 0 ? Math.round((b / total) * 100) : null
}

function resolveLiveFlow(
  dexFlow: TokenAuditResponse['dexFlow'],
  primaryPool: TokenAuditResponse['primaryPool'],
): ResolvedLiveFlow {
  const hasDex1h =
    Boolean(dexFlow?.available) && (dexFlow?.buys1h !== null || dexFlow?.sells1h !== null)
  const hasPool1h =
    primaryPool !== null &&
    primaryPool !== undefined &&
    (primaryPool.h1Buys !== null || primaryPool.h1Sells !== null)

  const buys1h = hasDex1h ? (dexFlow?.buys1h ?? 0) : hasPool1h ? (primaryPool?.h1Buys ?? 0) : null
  const sells1h = hasDex1h
    ? (dexFlow?.sells1h ?? 0)
    : hasPool1h
      ? (primaryPool?.h1Sells ?? 0)
      : null

  return {
    buys1h,
    sells1h,
    buyShare1hPct: computeBuySharePct(buys1h, sells1h),
  }
}

interface VerdictPresentation {
  pillLabel: string
  verdictText: string
  bg: string
  border: string
  text: string
  tone: GlassPillTone
}

function getVerdictPresentation(
  action: EnsembleAction,
  safety: { safetyCapApplied: boolean; isCritical: boolean },
): VerdictPresentation {
  if (action === 'STOP_LOSS_RISK' || (safety.safetyCapApplied && safety.isCritical)) {
    return {
      pillLabel: 'Sell now',
      verdictText: 'High drop risk — consider selling now',
      bg: SUNLIT_COLORS.dangerBg,
      border: 'rgba(220, 38, 38, 0.32)',
      text: SUNLIT_COLORS.dangerFg,
      tone: 'danger',
    }
  }
  if (action === 'TAKE_PROFIT' || action === 'SCALE_OUT' || safety.safetyCapApplied) {
    const isSafeProfit = action === 'TAKE_PROFIT' && !safety.safetyCapApplied
    return {
      pillLabel: 'Sell some',
      verdictText: safety.safetyCapApplied
        ? 'Drop risk rising — consider selling some'
        : 'Good time to take some profit',
      bg: isSafeProfit ? SUNLIT_COLORS.safeBg : SUNLIT_COLORS.warnBg,
      border: isSafeProfit ? 'rgba(22, 163, 74, 0.30)' : 'rgba(217, 119, 6, 0.32)',
      text: isSafeProfit ? SUNLIT_COLORS.safeFg : SUNLIT_COLORS.warnFg,
      tone: isSafeProfit ? 'safe' : 'warn',
    }
  }
  if (action === 'HOLD') {
    return {
      pillLabel: 'Hold',
      verdictText: 'Keep holding — upside stronger than drop risk',
      bg: SUNLIT_COLORS.accentBg,
      border: 'rgba(0, 122, 255, 0.28)',
      text: SUNLIT_COLORS.accent,
      tone: 'accent',
    }
  }
  return {
    pillLabel: 'Wait & watch',
    verdictText: 'No clear edge right now — wait & watch',
    bg: SUNLIT_COLORS.recessedTrack,
    border: SUNLIT_COLORS.border,
    text: SUNLIT_COLORS.textSecondary,
    tone: 'neutral',
  }
}

function formatAgreementTag(forecast: EnsembleExitForecast): string {
  const count = forecast.modelBreakdown?.agreementCount ?? 0
  if (count === 3) {
    return '3/3'
  }
  if (count === 2) {
    return '2/3'
  }
  return 'Split'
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

function buildPastSetupsLine(
  analog: AnalogSummaryWithCounts | null | undefined,
  upsideProb24hPct: number | null | undefined,
): string {
  if (!analog) {
    return 'Not enough 48h price history yet to compare against similar past Solana setups.'
  }
  const sampleCount = analog.sampleCount
  const dropCount =
    typeof analog.dropCount === 'number' && Number.isFinite(analog.dropCount)
      ? Math.round(analog.dropCount)
      : Math.round((analog.dropRatePct / 100) * sampleCount)
  const upsidePct =
    typeof analog.upsideRatePct === 'number' && Number.isFinite(analog.upsideRatePct)
      ? analog.upsideRatePct
      : (upsideProb24hPct ?? null)
  const upsideCount =
    typeof analog.upsideCount === 'number' && Number.isFinite(analog.upsideCount)
      ? Math.round(analog.upsideCount)
      : upsidePct !== null
        ? Math.round((upsidePct / 100) * sampleCount)
        : null
  const lowVal = Math.min(analog.p25Return24hPct, analog.p75Return24hPct)
  const highVal = Math.max(analog.p25Return24hPct, analog.p75Return24hPct)
  const rangeText = `${formatSignedWholePct(lowVal)} to ${formatSignedWholePct(highVal)}`

  if (upsideCount !== null) {
    return `In ${sampleCount} similar past Solana setups, ${dropCount} dropped 5%+ and ${upsideCount} rose 5%+ within 24h (typical 24h move: ${rangeText}).`
  }
  return `In ${sampleCount} similar past Solana setups, ${dropCount} dropped 5%+ within 24h (typical 24h move: ${rangeText}).`
}

function buildActivitySentence(buyShare1hPct: number | null): string {
  if (buyShare1hPct === null) {
    return 'Last hour: quiet trading activity'
  }
  if (buyShare1hPct >= 55) {
    return 'Last hour: more buyers than sellers'
  }
  if (buyShare1hPct <= 45) {
    return 'Last hour: more sellers than buyers'
  }
  return 'Last hour: balanced buying and selling'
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

  const [aboutProofOpen, setAboutProofOpen] = useState<boolean>(false)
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
  const [pinNotice, setPinNotice] = useState<string | null>(null)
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

  const selectMint = useCallback(async (mint: string, meta?: { symbol?: string; name?: string }) => {
    if (!isValidSolanaAddress(mint)) {
      return
    }
    setSelectedMint(mint)
    setManualTarget(null)
    setPinNotice(null)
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

  const defaultTargetPrice = useMemo(() => {
    if (forecast?.takeProfitZone?.tp1Usd && forecast.takeProfitZone.tp1Usd > 0) {
      return forecast.takeProfitZone.tp1Usd
    }
    return spotPrice ? Number((spotPrice * 1.08).toPrecision(4)) : null
  }, [forecast?.takeProfitZone?.tp1Usd, spotPrice])

  const effectiveTargetPrice =
    manualTarget && manualTarget.mint === selectedMint ? manualTarget.priceUsd : defaultTargetPrice

  const tp1Usd = forecast?.takeProfitZone?.tp1Usd ?? null
  const tp2Usd = forecast?.takeProfitZone?.tp2Usd ?? null
  const slUsd = forecast?.stopLossZone?.slUsd ?? null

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

  const verdict = getVerdictPresentation(forecast?.action ?? 'WAIT_NO_EDGE', {
    safetyCapApplied: Boolean(forecast?.safetyCapApplied),
    isCritical: contractSafety.isCritical,
  })

  const handleShareLink = async () => {
    if (!activeAudit) {
      return
    }
    const shareUrl = `${PUBLIC_WEB_ORIGIN}/?mint=${encodeURIComponent(selectedMint)}`
    const ticker = formatTicker(symbol)
    const dropText =
      forecast?.dropProb24hPct !== null && forecast?.dropProb24hPct !== undefined
        ? ` (${formatDisplayProbability(forecast.dropProb24hPct)} chance of 5%+ dip)`
        : ''
    const levelsLine =
      tp1Usd !== null && slUsd !== null
        ? `Profit zone ${formatUsd(tp1Usd)} · Safety floor ${formatUsd(slUsd)}\n`
        : ''
    const message = `${ticker} — ${verdict.verdictText}${dropText}\n${levelsLine}Check link: ${shareUrl}`

    void triggerSelectionHaptic()
    try {
      await Share.share({
        title: `${ticker} Sell Check`,
        message,
        url: shareUrl,
      })
    } catch {
      // User dismissed share sheet or share unavailable
    }
  }

  const handleCopySolanaBlink = () => {
    if (!activeAudit) {
      return
    }
    const blinkUrl = `${BLINK_SELL_BASE_URL}/${encodeURIComponent(selectedMint)}`
    Clipboard.setString(blinkUrl)
    void triggerSelectionHaptic()
    setPinNotice('Shareable action link copied')
  }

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
    onSetTpSlAlert?.({
      mint: selectedMint,
      symbol,
      targetPriceUsd: effectiveTargetPrice,
      condition,
    })
  }

  const walletLabel = useMemo(() => {
    if (!wallet.connected || !wallet.account) {
      return 'Wallet'
    }
    const rawLabel = wallet.account.label?.trim() ?? ''
    if (rawLabel.toLowerCase().endsWith('.skr')) {
      return rawLabel
    }
    return shortenAddress(String(wallet.account.address), 4)
  }, [wallet.account, wallet.connected])

  const cachedFetchedMs = activeAudit?.cached ? Date.parse(activeAudit.fetchedAt) : Number.NaN
  const cachedAgeOld =
    Number.isFinite(cachedFetchedMs) && auditObservedAtMs - cachedFetchedMs > 5 * 60_000
  const isOldData =
    cachedOfflineNote ||
    Boolean(activeAudit?.warnings?.some((w) => /stale|fallback/i.test(w))) ||
    activeAudit?.dataSource === 'geckoterminal_public' ||
    cachedAgeOld

  const liveFlow = resolveLiveFlow(activeAudit?.dexFlow, activeAudit?.primaryPool ?? null)
  const analog = (forecast?.analogSummary ?? null) as AnalogSummaryWithCounts | null

  const whyPastSetupsText = buildPastSetupsLine(analog, forecast?.upsideProb24hPct)
  const whyLevelsText =
    !isOldData &&
    tp1Usd !== null &&
    slUsd !== null &&
    forecast?.takeProfitZone &&
    forecast?.stopLossZone
      ? `Optional levels from recent swings: Profit zone ~${formatUsd(tp1Usd)} (+${Math.round(Math.abs(forecast.takeProfitZone.tp1Pct))}%) · Safety floor ~${formatUsd(slUsd)} (-${Math.round(Math.abs(forecast.stopLossZone.slPct))}%) — reference levels, not a command to sell now.`
      : isOldData
        ? 'Optional levels from recent swings: paused while showing old data.'
        : 'Optional levels from recent swings: waiting for enough recent price swings.'
  const activityBase = buildActivitySentence(liveFlow.buyShare1hPct)
  const whyActivityText =
    contractSafety.warnings.length > 0
      ? `${activityBase} · ${contractSafety.warnings.join(' · ')}`
      : activityBase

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
          {/* Clean Header */}
          <View style={styles.headerRow}>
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
                testID="forecast-about-proof-btn"
                tone="neutral"
                accessibilityLabel="About & Model Proof"
                onPress={() => {
                  void triggerSelectionHaptic()
                  setAboutProofOpen(true)
                }}
                style={styles.aboutIconPill}
              >
                <Ionicons
                  name="information-circle-outline"
                  size={17}
                  color={SUNLIT_COLORS.textPrimary}
                />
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
            </View>
          </View>

          <Text testID="forecast-headline" style={styles.heroHeadline}>
            Should you sell now or wait?
          </Text>

          <SpringPressable
            testID="forecast-search-bar"
            haptic={false}
            accessibilityRole="button"
            onPress={() => {
              setAnyCoinQuery('')
              setAnyCoinError(null)
              setRemoteSearchItems([])
              setRemoteSearchBusy(false)
              setAnyCoinSheetOpen(true)
            }}
            style={styles.searchBarButton}
          >
            <Ionicons name="search" size={15} color={SUNLIT_COLORS.textMuted} />
            <Text style={styles.searchBarPlaceholder} numberOfLines={1}>
              Search any coin (Solana, Bonk...) or paste a link
            </Text>
          </SpringPressable>

          {/* Quick Token Strip */}
          <ScrollView
            testID="forecast-token-strip"
            horizontal
            nestedScrollEnabled={true}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tokenStrip}
          >
            {DEFAULT_QUICK_COINS.map((coin) => {
              const active = selectedMint === coin.mint
              return (
                <GlassPill
                  key={coin.mint}
                  testID={`forecast-coin-pill-${coin.symbol}`}
                  tone={active ? 'accent' : 'neutral'}
                  active={active}
                  onPress={() => void selectMint(coin.mint, coin)}
                  style={styles.tokenChip}
                >
                  <Text
                    style={[styles.tokenChipText, active ? styles.tokenChipTextActive : undefined]}
                  >
                    {`${coin.name} · ${coin.symbol}`}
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
                      style={[styles.tokenChipText, active ? styles.tokenChipTextActive : undefined]}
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

          {isOldData ? (
            <View testID="old-data-chip" style={styles.oldDataChip}>
              <Text style={styles.oldDataChipText}>Old data</Text>
            </View>
          ) : null}

          {pinNotice ? (
            <Text testID="forecast-pin-notice" style={styles.pinNotice}>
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
          ) : activeAudit ? (
            <>
              {/* Proof-First Hero Decision Card */}
              <GlassCard variant="hero" testID="forecast-hero-card" style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <View style={styles.heroIdentity}>
                    <Text style={styles.heroSymbol} numberOfLines={1}>
                      {`${formatTicker(symbol)} · ${tokenName}`}
                    </Text>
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
                        { backgroundColor: verdict.bg, borderColor: verdict.border },
                      ]}
                    >
                      <Text style={[styles.actionPillText, { color: verdict.text }]}>
                        {verdict.pillLabel}
                      </Text>
                    </View>
                  </View>
                </View>

                {forecast ? (
                  <>
                    <Text
                      testID="forecast-verdict-text"
                      style={[styles.verdictText, { color: verdict.text }]}
                    >
                      {verdict.verdictText}
                    </Text>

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

                    {/* 3-Line "Why this call?" Proof Block */}
                    <View testID="forecast-why-proof" style={styles.whyProofBox}>
                      <Text style={styles.whyProofTitle}>Why this call?</Text>
                      <Text testID="forecast-why-analogs" style={styles.whyProofLine}>
                        {whyPastSetupsText}
                      </Text>
                      <Text testID="forecast-why-levels" style={styles.whyProofLine}>
                        {whyLevelsText}
                      </Text>
                      <Text testID="forecast-why-activity" style={styles.whyProofLine}>
                        {whyActivityText}
                      </Text>
                    </View>
                  </>
                ) : null}

                <DraggableTargetChart
                  symbol={symbol}
                  candles={activeAudit.ohlcvHourly.candles}
                  currentPriceUsd={spotPrice}
                  targetPriceUsd={effectiveTargetPrice}
                  tp1Usd={tp1Usd}
                  tp2Usd={tp2Usd}
                  slUsd={slUsd}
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
                  onPress={() => setGuardSheetOpen(true)}
                  style={styles.sellNowBtn}
                >
                  <Text style={styles.sellNowBtnText}>Sell</Text>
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

        {/* Quiet About & Model Proof Modal (Judges & Quant Internals) */}
        {aboutProofOpen ? (
          <InteractiveLiquidSheet
            visible={true}
            onClose={() => setAboutProofOpen(false)}
            title="About & Model Proof"
            subtitle="Model internals, quantiles & share tools"
            testID="forecast-about-proof-modal"
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBody}
            >
              <GlassCard style={styles.aboutSectionCard}>
                <Text style={styles.aboutSectionTitle}>Model Architecture</Text>
                <Text style={styles.aboutBodyText}>
                  3-model calibrated ensemble combining a 1D-CNN sequence model, LightGBM gradient
                  boosted trees, and a 100-neighbor cosine analog bank across 94 Solana pools,
                  calibrated via logistic meta-stacking and isotonic lookup.
                </Text>
              </GlassCard>

              {forecast ? (
                <GlassCard style={styles.aboutSectionCard}>
                  <View style={styles.aboutHeaderRow}>
                    <Text style={styles.aboutSectionTitle}>3-Model Breakdown</Text>
                    {forecast.modelBreakdown ? (
                      <View style={styles.agreementPill}>
                        <Text style={styles.agreementPillText}>
                          {`${formatAgreementTag(forecast)} · ${forecast.modelBreakdown.convictionTier}`}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.aboutMetricRow}>
                    <Text style={styles.aboutMetricItem}>
                      {`4h 3%+ Dip: ${formatExactProbability(forecast.dropProb4hPct)}`}
                    </Text>
                    <Text style={styles.aboutMetricItem}>
                      {`12h 4%+ Dip: ${formatExactProbability(forecast.dropProb12hPct)}`}
                    </Text>
                  </View>
                  <View style={styles.aboutMetricRow}>
                    <Text style={styles.aboutMetricItem}>
                      {`24h 5%+ Dip: ${formatExactProbability(forecast.dropProb24hPct)}`}
                    </Text>
                    <Text style={styles.aboutMetricItem}>
                      {`24h 5%+ Rise: ${formatExactProbability(forecast.upsideProb24hPct)}`}
                    </Text>
                  </View>

                  {forecast.modelBreakdown ? (
                    <View style={styles.aboutMetricRow}>
                      <Text style={styles.aboutModelItem}>
                        {`1D-CNN: ${formatExactProbability(forecast.modelBreakdown.cnnDrop24hPct)}`}
                      </Text>
                      <Text style={styles.aboutModelItem}>
                        {`LightGBM: ${formatExactProbability(forecast.modelBreakdown.lgbmDrop24hPct)}`}
                      </Text>
                      <Text style={styles.aboutModelItem}>
                        {`Analogs: ${formatExactProbability(forecast.modelBreakdown.analogDrop24hPct)}`}
                      </Text>
                    </View>
                  ) : null}

                  {tp2Usd !== null ? (
                    <Text style={styles.aboutSubText}>{`Target 2: ${formatUsd(tp2Usd)}`}</Text>
                  ) : null}
                </GlassCard>
              ) : null}

              {analog ? (
                <GlassCard style={styles.aboutSectionCard}>
                  <Text style={styles.aboutSectionTitle}>Analog Quantiles & Backtest</Text>
                  <Text style={styles.aboutBodyText}>
                    {`Sample: ${analog.sampleCount} neighbors · Median 24h: ${formatSignedPctShort(analog.medianReturn24hPct)} · Median 4h: ${formatSignedPctShort(analog.medianReturn4hPct)}`}
                  </Text>
                  <Text style={styles.aboutSubText}>
                    {`P25: ${formatSignedPctShort(analog.p25Return24hPct)} · P75: ${formatSignedPctShort(analog.p75Return24hPct)}`}
                  </Text>
                  <Text style={styles.aboutSubText}>
                    {hasReliableTokenSample
                      ? `Coin backtest (50 bps friction): ${Math.round(tokenHitRate)}% (${correctSignals}/${evaluatedSignals})`
                      : `${correctSignals}/${evaluatedSignals} coin checks (5+ needed for hit rate)`}
                  </Text>
                  {trackRecord ? (
                    <Text style={styles.aboutSubText}>
                      {`Live ledger: ${trackRecord.graded24hCount} checked 24h (${trackRecord.hits24h} right) · ${trackRecord.graded4hCount} checked 4h (${trackRecord.hits4h} right)`}
                    </Text>
                  ) : null}
                </GlassCard>
              ) : null}

              {activeAudit ? (
                <GlassCard style={styles.aboutSectionCard}>
                  <Text style={styles.aboutSectionTitle}>Share & Solana Blink</Text>
                  {forecast?.receiptSha256 ? (
                    <Text style={styles.aboutSubText} numberOfLines={1}>
                      {`Receipt SHA-256: ${forecast.receiptSha256.slice(0, 16)}…`}
                    </Text>
                  ) : null}
                  <View style={styles.aboutActionsRow}>
                    <SpringPressable
                      testID="about-proof-share-btn"
                      accessibilityRole="button"
                      onPress={() => void handleShareLink()}
                      style={styles.aboutActionBtn}
                    >
                      <Ionicons name="share-outline" size={14} color={SUNLIT_COLORS.accent} />
                      <Text style={styles.aboutActionBtnText}>Share Link</Text>
                    </SpringPressable>

                    <SpringPressable
                      testID="about-proof-copy-blink-btn"
                      accessibilityRole="button"
                      onPress={handleCopySolanaBlink}
                      style={styles.aboutActionBtn}
                    >
                      <Ionicons name="link-outline" size={14} color={SUNLIT_COLORS.accent} />
                      <Text style={styles.aboutActionBtnText}>Copy Solana Blink</Text>
                    </SpringPressable>
                  </View>
                </GlassCard>
              ) : null}
            </ScrollView>
          </InteractiveLiquidSheet>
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
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandWordmark: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: SUNLIT_COLORS.textPrimary,
  },
  heroHeadline: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: SUNLIT_COLORS.textPrimary,
  },
  searchBarButton: {
    minHeight: 42,
    borderRadius: GLASS_RADII.inner,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBarPlaceholder: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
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
    gap: 8,
  },
  aboutIconPill: {
    width: 34,
    height: 34,
    paddingHorizontal: 0,
    paddingVertical: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletPill: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 5,
    gap: 6,
  },
  walletPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    maxWidth: 110,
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
  tokenChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 4,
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
  },
  heroSymbol: {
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
    gap: 4,
  },
  actionPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  verdictText: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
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
  whyProofBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.hairline,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  whyProofTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  whyProofLine: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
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
  aboutSectionCard: {
    gap: 8,
  },
  aboutHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  aboutSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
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
  agreementPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
  },
  agreementPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  aboutActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  aboutActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 10,
  },
  aboutActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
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
