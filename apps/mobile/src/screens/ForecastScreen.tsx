import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  CLASSIC_RADAR_TOKENS,
  computeExitLadderPlan,
  extractSolanaMintFromInput,
  formatTicker,
  interpolateExitSlippagePct,
  isValidSolanaAddress,
  positionPlan,
  type AlertCondition,
  type EnsembleAction,
  type EnsembleExitForecast,
  type PositionPlan,
  type RadarTokenItem,
  type RugCheckSummary,
  SAMPLE_MINTS,
  type SeekerVerifyResponse,
  type TokenAuditResponse,
  type TokenSearchItem,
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

type PositionPresetId = 'minus20' | 'even' | 'plus50' | '2x' | 'custom'

const POSITION_PRESETS: readonly { id: PositionPresetId; label: string; testID: string }[] = [
  { id: 'minus20', label: '-20%', testID: 'pos-preset-minus20' },
  { id: 'even', label: 'Even', testID: 'pos-preset-even' },
  { id: 'plus50', label: '+50%', testID: 'pos-preset-plus50' },
  { id: '2x', label: '2x', testID: 'pos-preset-2x' },
  { id: 'custom', label: 'Custom', testID: 'pos-preset-custom' },
]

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
}

function sanitizePlainCopy(text: string): string {
  return text
    .replace(/\bdrawdown\b/gi, 'losses')
    .replace(/\bBrier score\b/gi, 'accuracy')
    .replace(/\bDiamond Vault\b/gi, 'On-Chain Lock')
    .replace(/Hindsight #\d+/gi, 'Hindsight')
    .replace(/\bFake Wallet\b/gi, 'Wallet')
    .replace(/\bTapCheck\b/gi, 'Hindsight')
    .replace(/\bNeural Ensemble\b/gi, 'Model')
    .replace(/\b3-model\b/gi, 'model')
    .replace(/\b1-Tap\b/gi, 'Quick')
}

function buildPlainContractWarnings(
  forecast: EnsembleExitForecast | null,
  rugCheck: RugCheckSummary | undefined,
  security?: TokenAuditResponse['security'],
): string[] {
  const warnings: string[] = []
  const reasonText = (forecast?.safetyCapReason ?? '').toLowerCase()
  const flagsText = (rugCheck?.topRiskFlags ?? []).join(' ').toLowerCase()

  if (
    rugCheck?.freezeAuthorityActive ||
    security?.freezeAuthorityActive ||
    reasonText.includes('freeze') ||
    flagsText.includes('freeze')
  ) {
    warnings.push('Creator can block selling')
  }
  if (
    rugCheck?.mintAuthorityActive ||
    security?.mintAuthorityActive ||
    reasonText.includes('mint') ||
    flagsText.includes('mint')
  ) {
    warnings.push('Creator can print more')
  }
  const unlockedLp =
    Boolean(rugCheck?.available) &&
    !rugCheck?.lpBurned &&
    rugCheck?.lpLockedPct !== null &&
    rugCheck?.lpLockedPct !== undefined &&
    rugCheck.lpLockedPct < 50
  if (
    unlockedLp ||
    reasonText.includes('lp') ||
    reasonText.includes('liquidity') ||
    flagsText.includes('unlocked')
  ) {
    warnings.push("Liquidity isn't locked")
  }
  if (
    rugCheck?.insiderRiskFlag ||
    reasonText.includes('top 10') ||
    reasonText.includes('concentration') ||
    reasonText.includes('insider') ||
    flagsText.includes('holder')
  ) {
    warnings.push('Top holders control most supply')
  }

  const hasHazard =
    Boolean(forecast?.safetyCapApplied) ||
    Boolean(rugCheck?.criticalRiskFlag) ||
    Boolean(rugCheck?.freezeAuthorityActive) ||
    Boolean(rugCheck?.mintAuthorityActive) ||
    Boolean(security?.freezeAuthorityActive) ||
    Boolean(security?.mintAuthorityActive) ||
    Boolean(rugCheck?.insiderRiskFlag) ||
    unlockedLp

  if (warnings.length === 0 && hasHazard) {
    warnings.push('High contract or liquidity risk detected')
  }

  return warnings
}

function formatSignedPctShort(pct: number): string {
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
}

function computeDeltaPct(levelUsd: number, spotUsd: number | null, fallbackPct: number): number {
  if (spotUsd !== null && Number.isFinite(spotUsd) && spotUsd > 0) {
    return ((levelUsd - spotUsd) / spotUsd) * 100
  }
  return fallbackPct
}

interface ResolvedLiveFlow {
  buys5m: number | null
  sells5m: number | null
  buyShare5mPct: number | null
  buys1h: number | null
  sells1h: number | null
  buyShare1hPct: number | null
  sourceLabel: string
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
  const has5m =
    Boolean(dexFlow?.available) && (dexFlow?.buys5m !== null || dexFlow?.sells5m !== null)
  const buys5m = has5m ? (dexFlow?.buys5m ?? 0) : null
  const sells5m = has5m ? (dexFlow?.sells5m ?? 0) : null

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

  const sourceLabel = hasDex1h
    ? 'DexScreener + CoinGecko'
    : hasPool1h
      ? 'CoinGecko Pro'
      : 'CoinGecko Pro'

  return {
    buys5m,
    sells5m,
    buyShare5mPct: computeBuySharePct(buys5m, sells5m),
    buys1h,
    sells1h,
    buyShare1hPct: computeBuySharePct(buys1h, sells1h),
    sourceLabel,
  }
}

function getActionMeta(action: EnsembleAction): {
  label: string
  bg: string
  border: string
  text: string
  tone: GlassPillTone
} {
  switch (action) {
    case 'TAKE_PROFIT':
      return {
        label: 'Take profit',
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.30)',
        text: SUNLIT_COLORS.safeFg,
        tone: 'safe',
      }
    case 'SCALE_OUT':
      return {
        label: 'Sell some',
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.32)',
        text: SUNLIT_COLORS.warnFg,
        tone: 'warn',
      }
    case 'STOP_LOSS_RISK':
      return {
        label: 'Sell now',
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.32)',
        text: SUNLIT_COLORS.dangerFg,
        tone: 'danger',
      }
    case 'HOLD':
      return {
        label: 'Hold',
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.28)',
        text: SUNLIT_COLORS.accent,
        tone: 'accent',
      }
    case 'WAIT_NO_EDGE':
    default:
      return {
        label: 'Wait',
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        text: SUNLIT_COLORS.textSecondary,
        tone: 'neutral',
      }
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

function formatPositionPlanLine(plan: PositionPlan): string {
  const pnlLabel =
    Math.abs(plan.unrealizedPnlPct) < 0.5
      ? 'Even'
      : `${plan.unrealizedPnlPct > 0 ? '+' : ''}${Math.round(plan.unrealizedPnlPct)}%`
  const actionLabel =
    typeof plan.suggestedSellPct === 'number' && plan.suggestedSellPct > 0
      ? `Sell ${plan.suggestedSellPct}%`
      : plan.recommendation === 'HOLD'
        ? 'Hold'
        : 'Wait'
  if (plan.tp1Usd !== null && plan.slUsd !== null) {
    return `P&L ${pnlLabel} · ${actionLabel} · Target ${formatUsd(plan.tp1Usd)} · Stop ${formatUsd(plan.slUsd)}`
  }
  return `P&L ${pnlLabel} · ${actionLabel}`
}

function formatSignalDate(timestampSec: number): string {
  const ms = timestampSec > 1e12 ? timestampSec : timestampSec * 1000
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) {
    return '--'
  }
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric' })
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

export function ForecastScreen({
  externalSelectedMint,
  externalMintNonce,
  verification: externalVerification,
  onVerificationChange,
  onSetTpSlAlert,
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
        : SAMPLE_MINTS.JUP

  const [selectedMint, setSelectedMint] = useState<string>(initialMint)
  const [customCoins, setCustomCoins] = useState<SavedCustomCoin[]>([])
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [auditLoading, setAuditLoading] = useState<boolean>(true)
  const [auditRefreshing, setAuditRefreshing] = useState<boolean>(false)
  const [auditError, setAuditError] = useState<ApiError | Error | null>(null)
  const [cachedOfflineNote, setCachedOfflineNote] = useState<boolean>(false)

  const [manualTarget, setManualTarget] = useState<{ mint: string; priceUsd: number } | null>(null)
  const [selectedPositionUsd, setSelectedPositionUsd] = useState<100 | 500 | 1000 | 5000>(1000)
  const [positionPreset, setPositionPreset] = useState<PositionPresetId>('even')
  const [customEntryText, setCustomEntryText] = useState<string>('')
  const [detailsExpanded, setDetailsExpanded] = useState<boolean>(false)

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

  const selectMint = useCallback(async (mint: string, meta?: { symbol?: string; name?: string }) => {
    if (!isValidSolanaAddress(mint)) {
      return
    }
    setSelectedMint(mint)
    setManualTarget(null)
    setDetailsExpanded(false)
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
          setSelectedMint(SAMPLE_MINTS.JUP)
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

  // Debounced live coin search inside + Any Coin sheet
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

  const { activeEntryPriceUsd, activeEntryLabel } = useMemo(() => {
    if (!spotPrice || spotPrice <= 0) {
      return { activeEntryPriceUsd: null as number | null, activeEntryLabel: 'Even' }
    }
    if (positionPreset === 'minus20') {
      return { activeEntryPriceUsd: spotPrice / 0.8, activeEntryLabel: '-20%' }
    }
    if (positionPreset === 'plus50') {
      return { activeEntryPriceUsd: spotPrice / 1.5, activeEntryLabel: '+50%' }
    }
    if (positionPreset === '2x') {
      return { activeEntryPriceUsd: spotPrice / 2, activeEntryLabel: '2x' }
    }
    if (positionPreset === 'custom') {
      const parsed = Number(customEntryText.trim())
      return {
        activeEntryPriceUsd: Number.isFinite(parsed) && parsed > 0 ? parsed : spotPrice,
        activeEntryLabel: 'Custom',
      }
    }
    return { activeEntryPriceUsd: spotPrice, activeEntryLabel: 'Even' }
  }, [customEntryText, positionPreset, spotPrice])

  const resolvedPositionPlan = useMemo(() => {
    if (!forecast || !spotPrice || spotPrice <= 0 || activeEntryPriceUsd === null) {
      return null
    }
    return positionPlan(forecast, spotPrice, activeEntryPriceUsd, activeEntryLabel)
  }, [activeEntryLabel, activeEntryPriceUsd, forecast, spotPrice])

  const exitLadderPlan = useMemo(() => {
    if (!forecast || !spotPrice || spotPrice <= 0) {
      return null
    }
    return computeExitLadderPlan({
      currentPriceUsd: spotPrice,
      entryPriceUsd: activeEntryPriceUsd ?? spotPrice,
      positionUsd: selectedPositionUsd,
      forecast,
      exitReality: activeAudit?.exitReality ?? null,
    })
  }, [activeAudit?.exitReality, activeEntryPriceUsd, forecast, selectedPositionUsd, spotPrice])

  const handleShareBlink = async () => {
    if (!activeAudit) {
      return
    }
    const shareUrl = `${PUBLIC_WEB_ORIGIN}/?mint=${encodeURIComponent(selectedMint)}`
    const ticker = formatTicker(symbol)
    const actionLabel = getActionMeta(forecast?.action ?? 'WAIT_NO_EDGE').label
    const dropText =
      forecast?.dropProb24hPct !== null && forecast?.dropProb24hPct !== undefined
        ? ` (${Math.round(forecast.dropProb24hPct)}% chance of 5%+ dip)`
        : ''
    const levelsLine =
      tp1Usd !== null && slUsd !== null
        ? `Sell target ${formatUsd(tp1Usd)} · Safety floor ${formatUsd(slUsd)}\n`
        : ''
    const message = `${ticker} — ${actionLabel}${dropText}\n${levelsLine}Check link: ${shareUrl}`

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
    setPinNotice('Solana Blink link copied')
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

  const actionMeta = getActionMeta(forecast?.action ?? 'WAIT_NO_EDGE')
  const recentSignals = activeAudit?.historicalProof?.recentSignals?.slice(0, 6) ?? []
  const analogSampleCount = forecast?.analogSummary?.sampleCount ?? 50
  const analogDroppedCount = forecast?.analogSummary
    ? Math.round((forecast.analogSummary.dropRatePct / 100) * analogSampleCount)
    : null
  const analogMedian24h = forecast?.analogSummary?.medianReturn24hPct ?? null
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

  const exit1k =
    activeAudit?.exitReality?.available &&
    typeof activeAudit.exitReality.exit1kUsd === 'number' &&
    Number.isFinite(activeAudit.exitReality.exit1kUsd)
      ? Math.min(1000, Math.max(0, activeAudit.exitReality.exit1kUsd))
      : null
  const rawExit1kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit1kSlippagePct ?? activeAudit.exitReality.exitSlippagePct)
    : null
  const exit1kSlip =
    typeof rawExit1kSlip === 'number' && Number.isFinite(rawExit1kSlip)
      ? Math.max(0, rawExit1kSlip)
      : null
  const exit5k =
    activeAudit?.exitReality?.available &&
    typeof activeAudit.exitReality.exit5kUsd === 'number' &&
    Number.isFinite(activeAudit.exitReality.exit5kUsd)
      ? Math.min(5000, Math.max(0, activeAudit.exitReality.exit5kUsd))
      : null
  const rawExit5kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit5kSlippagePct ?? null)
    : null
  const exit5kSlip =
    typeof rawExit5kSlip === 'number' && Number.isFinite(rawExit5kSlip)
      ? Math.max(0, rawExit5kSlip)
      : null
  const exit25k =
    activeAudit?.exitReality?.available &&
    typeof activeAudit.exitReality.exit25kUsd === 'number' &&
    Number.isFinite(activeAudit.exitReality.exit25kUsd)
      ? Math.min(25000, Math.max(0, activeAudit.exitReality.exit25kUsd))
      : null
  const rawExit25kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit25kSlippagePct ?? null)
    : null
  const exit25kSlip =
    typeof rawExit25kSlip === 'number' && Number.isFinite(rawExit25kSlip)
      ? Math.max(0, rawExit25kSlip)
      : null
  const thin1kExit = exit1kSlip !== null && exit1kSlip >= 2

  const selectedCostPct = useMemo(
    () => interpolateExitSlippagePct(selectedPositionUsd, activeAudit?.exitReality),
    [activeAudit?.exitReality, selectedPositionUsd],
  )
  const estimatedCashOutUsd = useMemo(() => {
    if (selectedCostPct !== null) {
      return Math.min(
        selectedPositionUsd,
        Math.max(0, selectedPositionUsd * (1 - Math.max(0, selectedCostPct) / 100)),
      )
    }
    if (selectedPositionUsd === 1000 && exit1k !== null) {
      return Math.min(1000, Math.max(0, exit1k))
    }
    if (selectedPositionUsd === 5000 && exit5k !== null) {
      return Math.min(5000, Math.max(0, exit5k))
    }
    return null
  }, [exit1k, exit5k, selectedCostPct, selectedPositionUsd])
  const estimatedCostUsd = useMemo(() => {
    if (estimatedCashOutUsd === null) return null
    return Math.max(0, selectedPositionUsd - estimatedCashOutUsd)
  }, [estimatedCashOutUsd, selectedPositionUsd])

  const rugCheck = activeAudit?.rugCheck
  const dexFlow = activeAudit?.dexFlow
  const liveFlow = resolveLiveFlow(dexFlow, activeAudit?.primaryPool ?? null)

  const contractWarnings = useMemo(
    () => buildPlainContractWarnings(forecast, rugCheck, activeAudit?.security),
    [activeAudit?.security, forecast, rugCheck],
  )

  const tp1Usd = forecast?.takeProfitZone?.tp1Usd ?? null
  const tp2Usd = forecast?.takeProfitZone?.tp2Usd ?? null
  const slUsd = forecast?.stopLossZone?.slUsd ?? null
  const tp1DeltaPct =
    tp1Usd !== null
      ? computeDeltaPct(tp1Usd, spotPrice, forecast?.takeProfitZone?.tp1Pct ?? 0)
      : null
  const slDeltaPct =
    slUsd !== null
      ? computeDeltaPct(slUsd, spotPrice, -(forecast?.stopLossZone?.slPct ?? 0))
      : null

  const detailsHealthTone: 'danger' | 'warn' | 'safe' =
    rugCheck?.criticalRiskFlag ||
    activeAudit?.security.mintAuthorityActive ||
    activeAudit?.security.freezeAuthorityActive ||
    forecast?.safetyCapApplied
      ? 'danger'
      : rugCheck?.insiderRiskFlag || thin1kExit || dexFlow?.paidPromotionFlag
        ? 'warn'
        : 'safe'

  const detailsHealthLabel =
    detailsHealthTone === 'danger'
      ? 'High Risk'
      : detailsHealthTone === 'warn'
        ? 'Caution'
        : 'Safe'

  const detailsSummaryText = [
    detailsHealthLabel,
    'Exit plan',
    exit1k !== null ? `~$${Math.round(exit1k).toLocaleString('en-US')}/$1k` : null,
    liveFlow.buyShare1hPct !== null ? `${liveFlow.buyShare1hPct}% Buys` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')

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
              {activeAudit ? (
                <GlassPill
                  testID="forecast-share-blink-btn"
                  tone="accent"
                  accessibilityLabel="Share Sell Link"
                  onPress={() => void handleShareBlink()}
                  style={styles.shareBlinkIconPill}
                >
                  <Ionicons name="share-outline" size={16} color={SUNLIT_COLORS.accent} />
                </GlassPill>
              ) : null}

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
                  <Text style={[styles.tokenChipText, active ? styles.tokenChipTextActive : undefined]}>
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
              testID="forecast-any-coin-btn"
              frosted
              onPress={() => {
                setAnyCoinQuery('')
                setAnyCoinError(null)
                setRemoteSearchItems([])
                setRemoteSearchBusy(false)
                setAnyCoinSheetOpen(true)
              }}
              style={styles.tokenChip}
            >
              <Ionicons name="add" size={14} color={SUNLIT_COLORS.accent} />
              <Text style={[styles.tokenChipText, { color: SUNLIT_COLORS.accent }]}>Add</Text>
            </GlassPill>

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

          {cachedOfflineNote ? (
            <Text testID="forecast-cached-offline-note" style={styles.offlineNote}>
              Cached price — offline
            </Text>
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
            <ErrorStateCard
              kind="unpooled_mint"
              onRetry={triggerReload}
            />
          ) : activeAudit ? (
            <>
              {/* Hero Card */}
              <GlassCard variant="hero" testID="forecast-hero-card" style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <View style={styles.heroIdentity}>
                    <Text style={styles.heroSymbol} numberOfLines={1}>
                      {`${formatTicker(symbol)} · ${tokenName}`}
                    </Text>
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
                  </View>

                  <View style={styles.heroRightCol}>
                    <View
                      testID="forecast-action-pill"
                      style={[
                        styles.actionPill,
                        { backgroundColor: actionMeta.bg, borderColor: actionMeta.border },
                      ]}
                    >
                      <Text style={[styles.actionPillText, { color: actionMeta.text }]}>
                        {actionMeta.label}
                      </Text>
                    </View>
                  </View>
                </View>

                {forecast ? (
                  <>
                    {contractWarnings.length > 0 ? (
                      <View testID="forecast-safety-cap-banner" style={styles.safetyCapBanner}>
                        <View testID="forecast-safety-cap-badge" style={styles.safetyCapBadge}>
                          <Ionicons name="warning" size={12} color={SUNLIT_COLORS.dangerFg} />
                          <Text style={styles.safetyCapBadgeTitle}>Contract Warning</Text>
                        </View>
                        <Text testID="forecast-safety-cap-reason" style={styles.safetyCapReasonText}>
                          {contractWarnings.join(' · ')}
                        </Text>
                      </View>
                    ) : null}

                    {/* Upfront Dollar Picker */}
                    <View testID="forecast-amount-picker" style={styles.amountPickerRow}>
                      <Text style={styles.amountPickerLabel}>Amount to cash out</Text>
                      <View style={styles.amountChipsGroup}>
                        {([100, 500, 1000] as const).map((usd) => {
                          const active = selectedPositionUsd === usd
                          return (
                            <SpringPressable
                              key={usd}
                              testID={`forecast-amount-${usd}`}
                              haptic={false}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                setSelectedPositionUsd(usd)
                                void triggerSelectionHaptic()
                              }}
                              style={[
                                styles.amountChip,
                                active ? styles.amountChipActive : undefined,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.amountChipText,
                                  active ? styles.amountChipTextActive : undefined,
                                ]}
                              >
                                {`$${usd.toLocaleString('en-US')}`}
                              </Text>
                            </SpringPressable>
                          )
                        })}
                      </View>
                    </View>

                    {/* Clean 3-Slot Money Readout */}
                    <View testID="forecast-exit-levels-strip" style={styles.keyStatsRow}>
                      <View style={styles.keyStatCell}>
                        <Text style={styles.keyStatLabel}>Chance of 5%+ dip (24h)</Text>
                        <Text style={styles.keyStatValue}>
                          {forecast.dropProb24hPct !== null
                            ? `${Math.round(forecast.dropProb24hPct)}%`
                            : '--'}
                        </Text>
                        <Text style={styles.keyStatSub}>
                          {forecast.upsideProb24hPct !== null
                            ? `${Math.round(forecast.upsideProb24hPct)}% chance of 5%+ rise`
                            : '48h history needed'}
                        </Text>
                      </View>

                      <View style={styles.keyStatDivider} />

                      <View style={styles.keyStatCell}>
                        <Text style={styles.keyStatLabel}>Sell target / Safety floor</Text>
                        <SpringPressable
                          testID="forecast-level-tp1"
                          haptic={false}
                          accessibilityRole="button"
                          disabled={tp1Usd === null}
                          onPress={() => {
                            if (tp1Usd !== null) {
                              setManualTarget({ mint: selectedMint, priceUsd: tp1Usd })
                              void triggerSelectionHaptic()
                            }
                          }}
                          style={styles.levelSnapBtn}
                        >
                          <Text
                            style={[
                              styles.keyStatValue,
                              tp1Usd !== null ? { color: SUNLIT_COLORS.safeFg } : undefined,
                            ]}
                          >
                            {tp1Usd !== null
                              ? `${formatUsd(tp1Usd)}${tp1DeltaPct !== null ? ` · ${formatSignedPctShort(tp1DeltaPct)}` : ''}`
                              : '--'}
                          </Text>
                        </SpringPressable>
                        <SpringPressable
                          testID="forecast-level-sl"
                          haptic={false}
                          accessibilityRole="button"
                          disabled={slUsd === null}
                          onPress={() => {
                            if (slUsd !== null) {
                              setManualTarget({ mint: selectedMint, priceUsd: slUsd })
                              void triggerSelectionHaptic()
                            }
                          }}
                          style={styles.levelSnapBtn}
                        >
                          <Text
                            style={[
                              styles.keyStatSub,
                              slUsd !== null ? { color: SUNLIT_COLORS.dangerFg } : undefined,
                            ]}
                          >
                            {slUsd !== null
                              ? `${formatUsd(slUsd)}${slDeltaPct !== null ? ` · ${formatSignedPctShort(slDeltaPct)}` : ''}`
                              : '--'}
                          </Text>
                        </SpringPressable>
                      </View>

                      <View style={styles.keyStatDivider} />

                      <View style={styles.keyStatCell}>
                        <Text style={styles.keyStatLabel}>
                          {`Cash out $${selectedPositionUsd.toLocaleString('en-US')}`}
                        </Text>
                        <Text testID="forecast-cash-out-value" style={styles.keyStatValue}>
                          {estimatedCashOutUsd !== null
                            ? `~$${Math.round(estimatedCashOutUsd).toLocaleString('en-US')}`
                            : 'Pending'}
                        </Text>
                        {selectedCostPct !== null &&
                        selectedCostPct >= 2 &&
                        estimatedCostUsd !== null ? (
                          <Text
                            testID="forecast-depth-warning"
                            style={[styles.keyStatSub, { color: SUNLIT_COLORS.warnFg }]}
                          >
                            {`Low market depth (-$${Math.round(estimatedCostUsd).toLocaleString('en-US')} cost)`}
                          </Text>
                        ) : (
                          <Text style={styles.keyStatSub}>
                            {estimatedCashOutUsd !== null ? 'Estimated cash' : 'Quote pending'}
                          </Text>
                        )}
                      </View>
                    </View>

                    <Text
                      testID="forecast-plain-summary"
                      style={styles.plainSummary}
                      numberOfLines={2}
                    >
                      {sanitizePlainCopy(forecast.plainSummary)}
                    </Text>
                  </>
                ) : null}

                <DraggableTargetChart
                  symbol={symbol}
                  candles={activeAudit.ohlcvHourly.candles}
                  currentPriceUsd={spotPrice}
                  targetPriceUsd={effectiveTargetPrice}
                  exit1kSlippagePct={exit1kSlip}
                  tp1Usd={forecast?.takeProfitZone?.tp1Usd ?? null}
                  tp2Usd={forecast?.takeProfitZone?.tp2Usd ?? null}
                  slUsd={forecast?.stopLossZone?.slUsd ?? null}
                  entryPriceUsd={activeEntryPriceUsd}
                  onTargetPriceChange={(nextPrice) =>
                    setManualTarget({ mint: selectedMint, priceUsd: nextPrice })
                  }
                  loading={auditLoading && !activeAudit}
                  onRetry={triggerReload}
                />
              </GlassCard>

              {/* Primary Actions Row (Above the fold) */}
              <View testID="forecast-actions-row" style={styles.actionsRow}>
                <SpringPressable
                  testID="forecast-sell-now-btn"
                  haptic
                  onPress={() => setGuardSheetOpen(true)}
                  style={styles.sellNowBtn}
                >
                  <Text style={styles.sellNowBtnText}>Sell</Text>
                  {estimatedCashOutUsd !== null ? (
                    <View
                      testID="forecast-sell-net-keep"
                      style={[
                        styles.sellNetKeepPill,
                        selectedCostPct !== null && selectedCostPct >= 2
                          ? styles.sellNetKeepPillWarn
                          : undefined,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sellNetKeepText,
                          selectedCostPct !== null && selectedCostPct >= 2
                            ? styles.sellNetKeepTextWarn
                            : undefined,
                        ]}
                      >
                        {`~$${Math.round(estimatedCashOutUsd).toLocaleString('en-US')}`}
                      </Text>
                    </View>
                  ) : null}
                </SpringPressable>

                <SpringPressable
                  testID="forecast-set-alert-btn"
                  haptic
                  onPress={handleSetTpSlAlert}
                  style={styles.setAlertBtn}
                >
                  <Ionicons name="notifications-outline" size={16} color={SUNLIT_COLORS.textPrimary} />
                  <Text style={styles.setAlertBtnText}>Set Alert</Text>
                </SpringPressable>
              </View>

              {/* ONE Collapsed More Details Drawer */}
              <GlassCard
                testID="forecast-proof-strip"
                style={[
                  styles.marketDataCard,
                  detailsHealthTone === 'danger'
                    ? styles.marketDataCardDanger
                    : detailsHealthTone === 'warn'
                      ? styles.marketDataCardWarn
                      : undefined,
                ]}
              >
                <SpringPressable
                  testID="forecast-details-toggle"
                  haptic={false}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: detailsExpanded }}
                  onPress={() => setDetailsExpanded((prev) => !prev)}
                  style={styles.detailsSummaryBar}
                >
                  <View style={styles.detailsSummaryLeft}>
                    <View
                      style={[
                        styles.detailsHealthDot,
                        {
                          backgroundColor:
                            detailsHealthTone === 'danger'
                              ? SUNLIT_COLORS.danger
                              : detailsHealthTone === 'warn'
                                ? SUNLIT_COLORS.warn
                                : SUNLIT_COLORS.safe,
                        },
                      ]}
                    />
                    <Text
                      testID="forecast-details-summary"
                      style={[
                        styles.detailsSummaryText,
                        detailsHealthTone === 'danger'
                          ? { color: SUNLIT_COLORS.dangerFg }
                          : detailsHealthTone === 'warn'
                            ? { color: SUNLIT_COLORS.warnFg }
                            : undefined,
                      ]}
                      numberOfLines={1}
                    >
                      {detailsSummaryText}
                    </Text>
                  </View>

                  <View style={styles.detailsSummaryRight}>
                    <Text style={styles.detailsToggleLabel}>More Details</Text>
                    <Ionicons
                      name={detailsExpanded ? 'chevron-up' : 'chevron-down'}
                      size={15}
                      color={SUNLIT_COLORS.textSecondary}
                    />
                  </View>
                </SpringPressable>

                {detailsExpanded ? (
                  <View testID="forecast-details-body" style={styles.detailsBody}>
                    {/* 0. Exit Plan & Entry Calculator */}
                    {exitLadderPlan && forecast && spotPrice ? (
                      <>
                        <View style={styles.sectionDivider} />
                        <View testID="forecast-exit-ladder" style={styles.marketSection}>
                          <Text style={styles.marketSectionTitle}>Exit Plan</Text>

                          <View testID="forecast-position-plan" style={styles.positionSection}>
                            <View style={styles.positionHeaderRow}>
                              <Text style={styles.positionTitle}>Entry</Text>
                              <View style={styles.positionChipsRow}>
                                {POSITION_PRESETS.map((preset) => {
                                  const active = positionPreset === preset.id
                                  return (
                                    <SpringPressable
                                      key={preset.id}
                                      testID={preset.testID}
                                      accessibilityRole="button"
                                      accessibilityState={{ selected: active }}
                                      onPress={() => setPositionPreset(preset.id)}
                                      style={[
                                        styles.positionChip,
                                        active ? styles.positionChipActive : undefined,
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.positionChipText,
                                          active ? styles.positionChipTextActive : undefined,
                                        ]}
                                      >
                                        {preset.label}
                                      </Text>
                                    </SpringPressable>
                                  )
                                })}
                              </View>
                            </View>

                            {positionPreset === 'custom' ? (
                              <TextInput
                                testID="pos-custom-entry-input"
                                value={customEntryText}
                                onChangeText={setCustomEntryText}
                                keyboardType="decimal-pad"
                                placeholder={`Entry price (now ${formatUsd(spotPrice)})`}
                                placeholderTextColor={SUNLIT_COLORS.textMuted}
                                style={styles.customEntryInput}
                              />
                            ) : null}

                            <View style={styles.sizeSelectorRow}>
                              <Text style={styles.positionTitle}>Size</Text>
                              <View style={styles.ladderSizeGroup}>
                                <SpringPressable
                                  testID="ladder-size-1k"
                                  haptic={false}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: selectedPositionUsd === 1000 }}
                                  onPress={() => {
                                    setSelectedPositionUsd(1000)
                                    void triggerSelectionHaptic()
                                  }}
                                  style={[
                                    styles.ladderSizeChip,
                                    selectedPositionUsd === 1000 ? styles.ladderSizeChipActive : undefined,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.ladderSizeText,
                                      selectedPositionUsd === 1000 ? styles.ladderSizeTextActive : undefined,
                                    ]}
                                  >
                                    $1k
                                  </Text>
                                </SpringPressable>
                                <SpringPressable
                                  testID="ladder-size-5k"
                                  haptic={false}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: selectedPositionUsd === 5000 }}
                                  onPress={() => {
                                    setSelectedPositionUsd(5000)
                                    void triggerSelectionHaptic()
                                  }}
                                  style={[
                                    styles.ladderSizeChip,
                                    selectedPositionUsd === 5000 ? styles.ladderSizeChipActive : undefined,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.ladderSizeText,
                                      selectedPositionUsd === 5000 ? styles.ladderSizeTextActive : undefined,
                                    ]}
                                  >
                                    $5k
                                  </Text>
                                </SpringPressable>
                              </View>
                            </View>

                            {resolvedPositionPlan ? (
                              <Text testID="forecast-position-summary" style={styles.positionSummary}>
                                {formatPositionPlanLine(resolvedPositionPlan)}
                              </Text>
                            ) : null}
                          </View>

                          {exitLadderPlan.initialsRecoverySellPct !== null ? (
                            <View testID="exit-ladder-starting-cash" style={styles.houseMoneyBanner}>
                              <Text style={styles.houseMoneyText}>
                                {`Up +${Math.round(exitLadderPlan.unrealizedPnlPct)}% · Sell ${Math.round(exitLadderPlan.initialsRecoverySellPct)}% to get your starting cash back`}
                              </Text>
                            </View>
                          ) : null}

                          {exitLadderPlan.roundTripWarning ? (
                            <View
                              testID="exit-ladder-roundtrip-alert"
                              style={[
                                styles.roundTripBanner,
                                forecast.safetyCapApplied
                                  ? styles.roundTripBannerDanger
                                  : styles.roundTripBannerWarn,
                              ]}
                            >
                              <Ionicons
                                name="alert-circle"
                                size={14}
                                color={
                                  forecast.safetyCapApplied
                                    ? SUNLIT_COLORS.dangerFg
                                    : SUNLIT_COLORS.warnFg
                                }
                              />
                              <Text
                                style={[
                                  styles.roundTripText,
                                  {
                                    color: forecast.safetyCapApplied
                                      ? SUNLIT_COLORS.dangerFg
                                      : SUNLIT_COLORS.warnFg,
                                  },
                                ]}
                              >
                                {exitLadderPlan.roundTripWarning}
                              </Text>
                            </View>
                          ) : null}

                          <View style={styles.ladderRowsList}>
                            {exitLadderPlan.tranches.map((tranche) => {
                              const rowKey =
                                tranche.id === 'NOW'
                                  ? 'now'
                                  : tranche.id === 'TARGET_1'
                                    ? 'tp1'
                                    : 'tp2'
                              const canSnap = tranche.id !== 'NOW'
                              const netAmount = tranche.netReceiveUsd ?? tranche.grossUsd ?? 0
                              return (
                                <SpringPressable
                                  key={tranche.id}
                                  testID={`exit-ladder-row-${rowKey}`}
                                  haptic={false}
                                  disabled={!canSnap}
                                  onPress={() => {
                                    if (canSnap && tranche.targetPriceUsd > 0) {
                                      setManualTarget({
                                        mint: selectedMint,
                                        priceUsd: tranche.targetPriceUsd,
                                      })
                                      void triggerSelectionHaptic()
                                    }
                                  }}
                                  style={styles.ladderRow}
                                >
                                  <Text style={styles.ladderRowLabel}>{tranche.label}</Text>
                                  <Text style={styles.ladderRowPrice}>
                                    {formatUsd(tranche.targetPriceUsd)}
                                  </Text>
                                  <View style={styles.ladderPctPill}>
                                    <Text style={styles.ladderPctText}>{`${tranche.sellPct}%`}</Text>
                                  </View>
                                  <Text style={styles.ladderRowNet}>
                                    {`~$${Math.round(netAmount).toLocaleString('en-US')}`}
                                  </Text>
                                </SpringPressable>
                              )
                            })}

                            {exitLadderPlan.stopFloorUsd !== null ? (
                              <SpringPressable
                                testID="exit-ladder-row-stop"
                                haptic={false}
                                onPress={() => {
                                  if (exitLadderPlan.stopFloorUsd && exitLadderPlan.stopFloorUsd > 0) {
                                    setManualTarget({
                                      mint: selectedMint,
                                      priceUsd: exitLadderPlan.stopFloorUsd,
                                    })
                                    void triggerSelectionHaptic()
                                  }
                                }}
                                style={[styles.ladderRow, styles.ladderRowLast]}
                              >
                                <Text style={[styles.ladderRowLabel, { color: SUNLIT_COLORS.dangerFg }]}>
                                  Safety floor
                                </Text>
                                <Text style={styles.ladderRowPrice}>
                                  {formatUsd(exitLadderPlan.stopFloorUsd)}
                                </Text>
                                <View style={[styles.ladderPctPill, styles.ladderStopPill]}>
                                  <Text style={[styles.ladderPctText, { color: SUNLIT_COLORS.dangerFg }]}>
                                    Floor
                                  </Text>
                                </View>
                                <Text style={styles.ladderRowNet}>
                                  {spotPrice > 0
                                    ? `~$${Math.round(
                                        selectedPositionUsd * (exitLadderPlan.stopFloorUsd / spotPrice),
                                      ).toLocaleString('en-US')}`
                                    : '--'}
                                </Text>
                              </SpringPressable>
                            ) : null}
                          </View>

                          {exitLadderPlan.clipSplit?.clipAdvice ? (
                            <View testID="exit-ladder-clip-split" style={styles.clipSplitBanner}>
                              <Ionicons name="layers-outline" size={14} color={SUNLIT_COLORS.warnFg} />
                              <Text style={styles.clipSplitText}>
                                {exitLadderPlan.clipSplit.clipAdvice}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </>
                    ) : null}

                    <View style={styles.sectionDivider} />

                    {/* 1. Cash Out by Size */}
                    <View testID="proof-tile-exit" style={styles.marketSection}>
                      <View style={styles.marketSectionHeader}>
                        <Text style={styles.marketSectionTitle}>Cash Out by Size</Text>
                        <Text style={styles.marketSectionMeta}>Estimated net</Text>
                      </View>
                      <View style={styles.exitGrid}>
                        <View style={styles.exitCol}>
                          <Text style={styles.exitSize}>$1k</Text>
                          <Text style={styles.exitNet}>{exit1k !== null ? formatUsd(exit1k) : '--'}</Text>
                          <Text style={styles.exitSlip}>
                            {exit1kSlip !== null ? `${exit1kSlip.toFixed(2)}% cost` : 'No route'}
                          </Text>
                        </View>
                        <View style={styles.exitCol}>
                          <Text style={styles.exitSize}>$5k</Text>
                          <Text style={styles.exitNet}>{exit5k !== null ? formatUsd(exit5k) : '--'}</Text>
                          <Text style={styles.exitSlip}>
                            {exit5kSlip !== null ? `${exit5kSlip.toFixed(2)}% cost` : '--'}
                          </Text>
                        </View>
                        <View style={styles.exitCol}>
                          <Text style={styles.exitSize}>$25k</Text>
                          <Text style={styles.exitNet}>
                            {exit25k !== null ? formatCompactUsd(exit25k) : '--'}
                          </Text>
                          <Text style={styles.exitSlip}>
                            {exit25kSlip !== null ? `${exit25kSlip.toFixed(2)}% cost` : '--'}
                          </Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.sectionDivider} />

                    {/* 2. Contract & Liquidity Safety */}
                    <View testID="proof-tile-safety" style={styles.marketSection}>
                      <View style={styles.marketSectionHeader}>
                        <Text style={styles.marketSectionTitle}>Contract &amp; Liquidity</Text>
                        <View
                          style={[
                            styles.safetyBadge,
                            {
                              backgroundColor: rugCheck?.criticalRiskFlag
                                ? SUNLIT_COLORS.dangerBg
                                : rugCheck?.insiderRiskFlag
                                  ? SUNLIT_COLORS.warnBg
                                  : SUNLIT_COLORS.safeBg,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.safetyBadgeText,
                              {
                                color: rugCheck?.criticalRiskFlag
                                  ? SUNLIT_COLORS.dangerFg
                                  : rugCheck?.insiderRiskFlag
                                    ? SUNLIT_COLORS.warnFg
                                    : SUNLIT_COLORS.safeFg,
                              },
                            ]}
                          >
                            {rugCheck?.available
                              ? rugCheck.criticalRiskFlag
                                ? 'High Risk'
                                : rugCheck.insiderRiskFlag
                                  ? 'Caution'
                                  : 'Safe'
                              : 'On-Chain'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.marketPrimaryLine}>
                        {`Top 10 holders: ${activeAudit.topHolders.available && activeAudit.topHolders.top10Pct !== null ? `${activeAudit.topHolders.top10Pct.toFixed(1)}%` : '--'} · LP: ${
                          rugCheck?.lpBurned
                            ? 'Burned'
                            : rugCheck?.lpLockedPct !== null && rugCheck?.lpLockedPct !== undefined
                              ? `${rugCheck.lpLockedPct.toFixed(1)}% Locked`
                              : '--'
                        }`}
                      </Text>
                      <Text style={styles.marketSubLine}>
                        {`${activeAudit.security.mintAuthorityActive ? 'Creator can print more' : 'Fixed supply'} · ${activeAudit.security.freezeAuthorityActive ? 'Creator can block selling' : 'Selling cannot be blocked'}`}
                      </Text>
                    </View>

                    <View style={styles.sectionDivider} />

                    {/* 3. Order Flow */}
                    <View testID="proof-tile-flow" style={styles.marketSection}>
                      <View style={styles.marketSectionHeader}>
                        <Text style={styles.marketSectionTitle}>Recent Trading</Text>
                        <View style={styles.flowBadgesRow}>
                          {liveFlow.buyShare1hPct !== null ? (
                            <View
                              testID="proof-flow-buy-share"
                              style={[
                                styles.flowShareBadge,
                                {
                                  backgroundColor:
                                    liveFlow.buyShare1hPct >= 55
                                      ? SUNLIT_COLORS.safeBg
                                      : liveFlow.buyShare1hPct <= 45
                                        ? SUNLIT_COLORS.dangerBg
                                        : SUNLIT_COLORS.recessedTrack,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.flowShareText,
                                  {
                                    color:
                                      liveFlow.buyShare1hPct >= 55
                                        ? SUNLIT_COLORS.safeFg
                                        : liveFlow.buyShare1hPct <= 45
                                          ? SUNLIT_COLORS.dangerFg
                                          : SUNLIT_COLORS.textSecondary,
                                  },
                                ]}
                              >
                                {`${liveFlow.buyShare1hPct}% Buys`}
                              </Text>
                            </View>
                          ) : null}
                          {dexFlow?.paidPromotionFlag ? (
                            <View testID="proof-paid-boost-badge" style={styles.paidBoostBadge}>
                              <Text style={styles.paidBoostText}>Paid Boost</Text>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      <Text testID="proof-flow-primary" style={styles.marketPrimaryLine}>
                        {liveFlow.buys5m !== null && liveFlow.buys1h !== null
                          ? `5m: ${liveFlow.buys5m}B / ${liveFlow.sells5m ?? 0}S · 1h: ${liveFlow.buys1h}B / ${liveFlow.sells1h ?? 0}S`
                          : liveFlow.buys1h !== null
                            ? `1h: ${liveFlow.buys1h}B / ${liveFlow.sells1h ?? 0}S`
                            : 'No recent trades'}
                      </Text>
                      <Text testID="proof-flow-subline" style={styles.marketSubLine}>
                        {`${liveFlow.buyShare1hPct !== null ? (liveFlow.buyShare1hPct >= 55 ? 'Buyers leading' : liveFlow.buyShare1hPct <= 45 ? 'Sellers leading' : 'Balanced') : 'Order flow'} · ${liveFlow.sourceLabel}`}
                      </Text>
                    </View>

                    <View style={styles.sectionDivider} />

                    {/* 4. Model & History */}
                    <View testID="proof-tile-analogs" style={styles.marketSection}>
                      <View style={styles.marketSectionHeader}>
                        <Text style={styles.marketSectionTitle}>Model &amp; History</Text>
                        {forecast && !forecast.safetyCapApplied ? (
                          <View testID="forecast-agreement-badge" style={styles.agreementPill}>
                            <Text style={styles.agreementPillText}>
                              {formatAgreementTag(forecast)}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text testID="proof-analogs-headline" style={styles.marketPrimaryLine}>
                        {hasReliableTokenSample
                          ? `${Math.round(tokenHitRate)}% hit rate (${correctSignals}/${evaluatedSignals}) · Median 24h ${analogMedian24h !== null ? formatSignedPctShort(analogMedian24h) : '--'}`
                          : forecast?.analogSummary
                            ? `${analogSampleCount} similar setups · Median 24h ${analogMedian24h !== null ? formatSignedPctShort(analogMedian24h) : '--'} (${analogDroppedCount !== null ? `${analogDroppedCount}/${analogSampleCount}` : `--/${analogSampleCount}`} dropped 5%+)`
                            : `History building for ${formatTicker(symbol)}`}
                      </Text>
                      <Text testID="proof-analogs-subline" style={styles.marketSubLine}>
                        {hasReliableTokenSample
                          ? `${analogDroppedCount ?? '--'}/${analogSampleCount} similar setups dropped 5%+`
                          : evaluatedSignals > 0
                            ? `${correctSignals}/${evaluatedSignals} coin checks (5+ needed for hit rate)`
                            : `Based on ${analogSampleCount} historical setups`}
                      </Text>

                      <View testID="proof-analogs-expanded" style={styles.expandedBlock}>
                        {forecast ? (
                          <>
                            <View testID="forecast-horizons-row" style={styles.horizonInlineRow}>
                              <Text style={styles.horizonInlineItem}>
                                {`4h 5%+ Dip: ${forecast.dropProb4hPct !== null ? `${Math.round(forecast.dropProb4hPct)}%` : '--'}`}
                              </Text>
                              <Text style={styles.horizonInlineItem}>
                                {`12h 5%+ Dip: ${forecast.dropProb12hPct !== null ? `${Math.round(forecast.dropProb12hPct)}%` : '--'}`}
                              </Text>
                              <Text style={styles.horizonInlineItem}>
                                {`24h 5%+ Dip: ${forecast.dropProb24hPct !== null ? `${Math.round(forecast.dropProb24hPct)}%` : '--'}`}
                              </Text>
                            </View>

                            <View testID="forecast-upside-row" style={styles.upsideInlineRow}>
                              <Text style={styles.horizonInlineItem}>
                                {`24h 5%+ Rise: ${forecast.upsideProb24hPct !== null ? `${Math.round(forecast.upsideProb24hPct)}%` : '--'}`}
                              </Text>
                              {tp2Usd !== null ? (
                                <Text style={styles.horizonInlineItem}>
                                  {`Target 2: ${formatUsd(tp2Usd)}`}
                                </Text>
                              ) : null}
                            </View>
                          </>
                        ) : null}

                        {forecast?.safetyCapApplied ? (
                          <Text style={styles.safetyOverrideNote}>Action overridden by Contract Warning</Text>
                        ) : null}

                        {forecast?.modelBreakdown ? (
                          <View style={styles.modelBreakdownRow}>
                            <Text style={styles.modelItem}>
                              {`1D-CNN: ${Math.round(forecast.modelBreakdown.cnnDrop24hPct)}%`}
                            </Text>
                            <Text style={styles.modelItem}>
                              {`LightGBM: ${Math.round(forecast.modelBreakdown.lgbmDrop24hPct)}%`}
                            </Text>
                            <Text style={styles.modelItem}>
                              {`Analogs: ${Math.round(forecast.modelBreakdown.analogDrop24hPct)}%`}
                            </Text>
                          </View>
                        ) : null}

                        {recentSignals.length > 0 ? (
                          <View style={styles.recentSignalsList}>
                            {recentSignals.map((sig, idx) => {
                              const isHit = sig.frictionAdjustedHit ?? sig.hit
                              return (
                                <View key={`${sig.timestamp}-${idx}`} style={styles.signalRow}>
                                  <Text style={styles.signalDate}>{formatSignalDate(sig.timestamp)}</Text>
                                  <Text style={styles.signalAction}>{getActionMeta(sig.action).label}</Text>
                                  <Text style={styles.signalOutcome}>
                                    {formatPct(sig.outcome24hPct)}
                                  </Text>
                                  <View
                                    style={[
                                      styles.hitMissPill,
                                      {
                                        backgroundColor: isHit
                                          ? SUNLIT_COLORS.safeBg
                                          : SUNLIT_COLORS.dangerBg,
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.hitMissText,
                                        {
                                          color: isHit
                                            ? SUNLIT_COLORS.safeFg
                                            : SUNLIT_COLORS.dangerFg,
                                        },
                                      ]}
                                    >
                                      {isHit ? 'Right' : 'Missed'}
                                    </Text>
                                  </View>
                                </View>
                              )
                            })}
                          </View>
                        ) : (
                          <Text style={styles.marketSubLine}>No graded checks yet.</Text>
                        )}
                      </View>

                      <View style={styles.sectionDivider} />
                      <View style={styles.marketSection}>
                        <SpringPressable
                          testID="forecast-copy-blink-btn"
                          accessibilityRole="button"
                          onPress={handleCopySolanaBlink}
                          style={styles.copyBlinkBtn}
                        >
                          <Ionicons name="link-outline" size={14} color={SUNLIT_COLORS.accent} />
                          <Text style={styles.copyBlinkText}>Copy Solana Blink</Text>
                        </SpringPressable>
                      </View>
                    </View>
                  </View>
                ) : null}
              </GlassCard>
            </>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        {/* Wallet & Seeker Sheet */}
        <WalletSeekerSheet
          visible={walletSheetOpen}
          onClose={() => setWalletSheetOpen(false)}
          verification={verification}
          onVerificationChange={handleVerificationChange}
          onSelectMint={(mint) => {
            void selectMint(mint)
          }}
        />

        {/* + Add Token Sheet */}
        <InteractiveLiquidSheet
          visible={anyCoinSheetOpen}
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

        {/* Solana Markets Sheet */}
        <InteractiveLiquidSheet
          visible={radarSheetOpen}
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

        <QrScannerModal
          visible={qrScannerOpen}
          onClose={() => setQrScannerOpen(false)}
          onMintDetected={(detectedMint) => {
            void selectMint(detectedMint)
          }}
        />

        {activeAudit ? (
          <PreTradeGuardSheet
            visible={guardSheetOpen}
            mint={selectedMint}
            symbol={symbol}
            riskScore={activeAudit.riskScore.totalScore}
            decimals={activeAudit.token?.decimals ?? null}
            priceUsd={spotPrice}
            suggestedTargetUsd={effectiveTargetPrice}
            initialPositionUsd={selectedPositionUsd}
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
  amountPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
  },
  amountPickerLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  amountChipsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  amountChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  amountChipActive: {
    backgroundColor: SUNLIT_COLORS.textPrimary,
    borderColor: SUNLIT_COLORS.textPrimary,
  },
  amountChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  amountChipTextActive: {
    color: '#FFFFFF',
  },
  levelSnapBtn: {
    alignItems: 'center',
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
  shareBlinkIconPill: {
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
  offlineNote: {
    fontSize: 12,
    fontWeight: '600',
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
  keyStatsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: SUNLIT_COLORS.hairline,
  },
  keyStatCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  keyStatDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: SUNLIT_COLORS.hairline,
  },
  keyStatLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  keyStatValue: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  keyStatSub: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  plainSummary: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sellNowBtn: {
    flex: 1.65,
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.textPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  sellNowBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sellNetKeepPill: {
    borderRadius: GLASS_RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  sellNetKeepPillWarn: {
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  sellNetKeepText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    ...TABULAR_NUMS_STYLE,
  },
  sellNetKeepTextWarn: {
    color: SUNLIT_COLORS.warnFg,
  },
  setAlertBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    boxShadow: SUNLIT_SHADOWS.pill,
  },
  setAlertBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  positionSection: {
    gap: 8,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: SUNLIT_COLORS.hairline,
  },
  sizeSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  positionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  positionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  positionChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  positionChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  positionChipActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.36)',
  },
  positionChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  positionChipTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  customEntryInput: {
    minHeight: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 10,
    fontSize: 13,
    color: SUNLIT_COLORS.textPrimary,
  },
  positionSummary: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  ladderCard: {
    gap: 10,
  },
  collapsibleHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  collapsibleHeaderTextCol: {
    flex: 1,
    gap: 2,
  },
  collapsibleTeaser: {
    fontSize: 12,
    fontWeight: '600',
    ...TABULAR_NUMS_STYLE,
  },
  ladderTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  ladderSizeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ladderSizeChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
  },
  ladderSizeChipActive: {
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderColor: 'rgba(0, 122, 255, 0.36)',
  },
  ladderSizeText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  ladderSizeTextActive: {
    color: SUNLIT_COLORS.accent,
  },
  ladderBody: {
    gap: 8,
  },
  houseMoneyBanner: {
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.28)',
    backgroundColor: SUNLIT_COLORS.safeBg,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  houseMoneyText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
    color: SUNLIT_COLORS.safeFg,
    ...TABULAR_NUMS_STYLE,
  },
  roundTripBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  roundTripBannerWarn: {
    backgroundColor: SUNLIT_COLORS.warnBg,
    borderColor: 'rgba(217, 119, 6, 0.30)',
  },
  roundTripBannerDanger: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
    borderColor: 'rgba(220, 38, 38, 0.30)',
  },
  roundTripText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
    ...TABULAR_NUMS_STYLE,
  },
  ladderRowsList: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    overflow: 'hidden',
  },
  ladderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: SUNLIT_COLORS.hairline,
  },
  ladderRowLast: {
    borderBottomWidth: 0,
  },
  ladderRowLabel: {
    width: 58,
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  ladderRowPrice: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  ladderPctPill: {
    minWidth: 44,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
    alignItems: 'center',
  },
  ladderStopPill: {
    backgroundColor: SUNLIT_COLORS.dangerBg,
  },
  ladderPctText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  ladderRowNet: {
    minWidth: 74,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  clipSplitBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.28)',
    backgroundColor: SUNLIT_COLORS.warnBg,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  clipSplitText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
    color: SUNLIT_COLORS.warnFg,
    ...TABULAR_NUMS_STYLE,
  },
  marketDataCard: {
    gap: 0,
    paddingVertical: 10,
  },
  marketDataCardWarn: {
    borderColor: 'rgba(217, 119, 6, 0.34)',
  },
  marketDataCardDanger: {
    borderColor: 'rgba(220, 38, 38, 0.36)',
  },
  detailsSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 2,
  },
  detailsSummaryLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailsHealthDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  detailsSummaryText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  detailsSummaryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  detailsToggleLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  detailsBody: {
    marginTop: 10,
  },
  marketSection: {
    paddingVertical: 10,
    gap: 6,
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
  upsideInlineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: SUNLIT_COLORS.hairline,
  },
  marketSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  marketSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  marketSectionMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  marketPrimaryLine: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  marketSubLine: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
  },
  expandedBlock: {
    gap: 8,
    paddingTop: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  horizonInlineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  horizonInlineItem: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  modelBreakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  modelItem: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  recentSignalsList: {
    gap: 6,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  signalDate: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
    width: 78,
  },
  signalAction: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  signalOutcome: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  hitMissPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  hitMissText: {
    fontSize: 10,
    fontWeight: '800',
  },
  exitGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  exitCol: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    padding: 8,
    gap: 2,
  },
  exitSize: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  exitNet: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  exitSlip: {
    fontSize: 10,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  safetyBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
  },
  safetyBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  safetyOverrideNote: {
    fontSize: 11,
    fontWeight: '600',
    color: SUNLIT_COLORS.textMuted,
  },
  copyBlinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingHorizontal: 12,
  },
  copyBlinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  flowBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  flowShareBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
  },
  flowShareText: {
    fontSize: 10,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  paidBoostBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  paidBoostText: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.warnFg,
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
