import { Ionicons } from '@expo/vector-icons'
import {
  CLASSIC_RADAR_TOKENS,
  extractSolanaMintFromInput,
  formatTicker,
  isValidSolanaAddress,
  positionPlan,
  type AlertCondition,
  type EnsembleAction,
  type EnsembleExitForecast,
  type RadarTokenItem,
  SAMPLE_MINTS,
  type SeekerVerifyResponse,
  type TokenAuditResponse,
  type TokenSearchItem,
} from '@tapcheck/shared'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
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
  { id: 'custom', label: 'Custom Entry', testID: 'pos-preset-custom' },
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
        label: 'TAKE PROFIT',
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.36)',
        text: SUNLIT_COLORS.safeFg,
        tone: 'safe',
      }
    case 'SCALE_OUT':
      return {
        label: 'SCALE OUT',
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.38)',
        text: SUNLIT_COLORS.warnFg,
        tone: 'warn',
      }
    case 'STOP_LOSS_RISK':
      return {
        label: 'STOP-LOSS RISK',
        bg: SUNLIT_COLORS.dangerBg,
        border: 'rgba(220, 38, 38, 0.38)',
        text: SUNLIT_COLORS.dangerFg,
        tone: 'danger',
      }
    case 'HOLD':
      return {
        label: 'HOLD',
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.34)',
        text: SUNLIT_COLORS.accent,
        tone: 'accent',
      }
    case 'WAIT_NO_EDGE':
    default:
      return {
        label: 'WAIT — NO EDGE',
        bg: SUNLIT_COLORS.recessedTrack,
        border: SUNLIT_COLORS.border,
        text: SUNLIT_COLORS.textSecondary,
        tone: 'neutral',
      }
  }
}

function formatAgreementBadge(forecast: EnsembleExitForecast): string {
  const count = forecast.modelBreakdown?.agreementCount ?? 0
  if (count === 3) {
    return '3/3 Models Agree'
  }
  if (count === 2) {
    return '2/3 Agree'
  }
  return 'Mixed Signal'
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
  const [positionPreset, setPositionPreset] = useState<PositionPresetId>('even')
  const [customEntryText, setCustomEntryText] = useState<string>('')
  const [analogsExpanded, setAnalogsExpanded] = useState<boolean>(false)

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
    setAnalogsExpanded(false)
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
      setAnyCoinError('Enter a valid Solana mint address or DEX / Pump.fun link.')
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

  const resolvedPositionPlan = useMemo(() => {
    if (!forecast || !spotPrice || spotPrice <= 0) {
      return null
    }
    let entryUsd = spotPrice
    let label = 'Even'
    if (positionPreset === 'minus20') {
      entryUsd = spotPrice / 0.8
      label = '-20%'
    } else if (positionPreset === 'plus50') {
      entryUsd = spotPrice / 1.5
      label = '+50%'
    } else if (positionPreset === '2x') {
      entryUsd = spotPrice / 2
      label = '2x'
    } else if (positionPreset === 'custom') {
      const parsed = Number(customEntryText.trim())
      entryUsd = Number.isFinite(parsed) && parsed > 0 ? parsed : spotPrice
      label = 'Custom Entry'
    }
    return positionPlan(forecast, spotPrice, entryUsd, label)
  }, [customEntryText, forecast, positionPreset, spotPrice])

  const handleSetTpSlAlert = () => {
    if (!activeAudit || !spotPrice || !effectiveTargetPrice) {
      return
    }
    const condition: AlertCondition = effectiveTargetPrice >= spotPrice ? 'above' : 'below'
    const activeWallet = wallet.account ? String(wallet.account.address) : SAMPLE_MINTS.SOL
    void getAndRegisterExpoPushToken(activeWallet).catch(() => null)
    void savePinnedWidgetSnapshot({
      ...snapshotFromTokenAudit(activeAudit),
      activeTargetPriceUsd: effectiveTargetPrice,
      activeTargetCondition: condition,
    }).catch(() => undefined)
    setPinNotice(`Target ${formatUsd(effectiveTargetPrice)} synced to Widget & Alerts.`)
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
  const tokenHitRate = activeAudit?.historicalProof?.available
    ? activeAudit.historicalProof.hitRatePct
    : null

  const exit1k = activeAudit?.exitReality?.available ? activeAudit.exitReality.exit1kUsd : null
  const exit1kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit1kSlippagePct ?? activeAudit.exitReality.exitSlippagePct)
    : null
  const exit5k = activeAudit?.exitReality?.available ? (activeAudit.exitReality.exit5kUsd ?? null) : null
  const exit5kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit5kSlippagePct ?? null)
    : null
  const exit25k = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit25kUsd ?? null)
    : null
  const exit25kSlip = activeAudit?.exitReality?.available
    ? (activeAudit.exitReality.exit25kSlippagePct ?? null)
    : null

  const rugCheck = activeAudit?.rugCheck
  const dexFlow = activeAudit?.dexFlow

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
                  <Text style={styles.sgtMiniText}>SGT</Text>
                </View>
              ) : null}
            </GlassPill>
          </View>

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
              <Text style={[styles.tokenChipText, { color: SUNLIT_COLORS.accent }]}>Any Coin</Text>
            </GlassPill>

            <GlassPill
              testID="forecast-radar-btn"
              frosted
              onPress={() => void handleOpenRadar()}
              style={styles.tokenChip}
            >
              <Ionicons name="radio-outline" size={14} color={SUNLIT_COLORS.textPrimary} />
              <Text style={styles.tokenChipText}>Radar</Text>
            </GlassPill>
          </ScrollView>

          {cachedOfflineNote ? (
            <Text testID="forecast-cached-offline-note" style={styles.offlineNote}>
              Showing cached forecast (live refresh unavailable).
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
              <Text style={styles.loadingText}>Running 3-model exit forecast...</Text>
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
              {/* Hero — Neural Ensemble Exit Card */}
              <GlassCard variant="hero" testID="forecast-hero-card" style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <View style={styles.heroIdentity}>
                    <Text style={styles.heroSymbol}>{`${formatTicker(symbol)} · ${tokenName}`}</Text>
                    <View style={styles.heroPriceRow}>
                      <Text testID="forecast-spot-price" style={styles.heroPrice}>
                        {formatUsd(spotPrice)}
                      </Text>
                      {priceChange24h !== null ? (
                        <View
                          style={[
                            styles.changeBadge,
                            {
                              backgroundColor:
                                priceChange24h >= 0 ? SUNLIT_COLORS.safeBg : SUNLIT_COLORS.dangerBg,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.changeBadgeText,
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
                        </View>
                      ) : null}
                    </View>
                  </View>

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

                {forecast ? (
                  <>
                    <View style={styles.agreementRow}>
                      <View testID="forecast-agreement-badge" style={styles.agreementBadge}>
                        <Ionicons name="analytics" size={13} color={SUNLIT_COLORS.accent} />
                        <Text style={styles.agreementText}>{formatAgreementBadge(forecast)}</Text>
                      </View>
                      {forecast.safetyCapApplied && forecast.safetyCapReason ? (
                        <View testID="forecast-safety-cap-badge" style={styles.safetyCapBadge}>
                          <Ionicons name="warning" size={12} color={SUNLIT_COLORS.dangerFg} />
                          <Text style={styles.safetyCapText} numberOfLines={1}>
                            {sanitizePlainCopy(forecast.safetyCapReason)}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <View testID="forecast-horizons-row" style={styles.horizonsRow}>
                      <View style={styles.horizonChip}>
                        <Text style={styles.horizonLabel}>4h Drop</Text>
                        <Text style={styles.horizonValue}>
                          {forecast.dropProb4hPct !== null
                            ? `${Math.round(forecast.dropProb4hPct)}%`
                            : '--'}
                        </Text>
                      </View>
                      <View style={styles.horizonChip}>
                        <Text style={styles.horizonLabel}>12h Drop</Text>
                        <Text style={styles.horizonValue}>
                          {forecast.dropProb12hPct !== null
                            ? `${Math.round(forecast.dropProb12hPct)}%`
                            : '--'}
                        </Text>
                      </View>
                      <View style={styles.horizonChip}>
                        <Text style={styles.horizonLabel}>24h Drop</Text>
                        <Text style={styles.horizonValue}>
                          {forecast.dropProb24hPct !== null
                            ? `${Math.round(forecast.dropProb24hPct)}%`
                            : '--'}
                        </Text>
                      </View>
                      <View style={[styles.horizonChip, styles.horizonChipUpside]}>
                        <Text style={styles.horizonLabel}>24h Upside</Text>
                        <Text style={[styles.horizonValue, { color: SUNLIT_COLORS.safeFg }]}>
                          {forecast.upsideProb24hPct !== null
                            ? `${Math.round(forecast.upsideProb24hPct)}%`
                            : '--'}
                        </Text>
                      </View>
                    </View>

                    <Text testID="forecast-plain-summary" style={styles.plainSummary}>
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
                  onTargetPriceChange={(nextPrice) =>
                    setManualTarget({ mint: selectedMint, priceUsd: nextPrice })
                  }
                  loading={auditLoading && !activeAudit}
                  onRetry={triggerReload}
                />

                {/* 1-Tap Position Plan */}
                {forecast && spotPrice ? (
                  <View testID="forecast-position-plan" style={styles.positionBlock}>
                    <Text style={styles.positionTitle}>Your Entry · 1-Tap Exit Plan</Text>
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

                    {positionPreset === 'custom' ? (
                      <TextInput
                        testID="pos-custom-entry-input"
                        value={customEntryText}
                        onChangeText={setCustomEntryText}
                        keyboardType="decimal-pad"
                        placeholder={`Custom entry USD (spot ${formatUsd(spotPrice)})`}
                        placeholderTextColor={SUNLIT_COLORS.textMuted}
                        style={styles.customEntryInput}
                      />
                    ) : null}

                    {resolvedPositionPlan ? (
                      <Text testID="forecast-position-summary" style={styles.positionSummary}>
                        {sanitizePlainCopy(resolvedPositionPlan.plainSummary)}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </GlassCard>

              {/* 2 Primary Action Buttons */}
              <View testID="forecast-actions-row" style={styles.actionsRow}>
                <SpringPressable
                  testID="forecast-sell-now-btn"
                  haptic
                  onPress={() => setGuardSheetOpen(true)}
                  style={styles.sellNowBtn}
                >
                  <Ionicons name="swap-horizontal" size={17} color="#FFFFFF" />
                  <Text style={styles.sellNowBtnText}>Sell Now (Jupiter Guard)</Text>
                </SpringPressable>

                <SpringPressable
                  testID="forecast-set-alert-btn"
                  haptic
                  onPress={handleSetTpSlAlert}
                  style={styles.setAlertBtn}
                >
                  <Ionicons name="notifications-outline" size={17} color={SUNLIT_COLORS.accent} />
                  <Text style={styles.setAlertBtnText}>Set TP/SL Push Alert</Text>
                </SpringPressable>
              </View>

              {/* Compact Proof Strip (4 Crisp Tiles) */}
              <View testID="forecast-proof-strip" style={styles.proofStrip}>
                {/* 1. Historical Analogs & Accuracy */}
                <GlassCard testID="proof-tile-analogs" style={styles.proofTile}>
                  <SpringPressable
                    testID="proof-analogs-toggle"
                    onPress={() => setAnalogsExpanded((prev) => !prev)}
                    style={styles.proofTilePress}
                  >
                    <View style={styles.proofTileHeader}>
                      <Text style={styles.proofTileTitle}>Historical Analogs &amp; Accuracy</Text>
                      <Ionicons
                        name={analogsExpanded ? 'chevron-up' : 'chevron-down'}
                        size={16}
                        color={SUNLIT_COLORS.textSecondary}
                      />
                    </View>
                    <Text style={styles.proofPrimaryLine}>
                      {`${tokenHitRate !== null ? `${Math.round(tokenHitRate)}%` : '--'} hit rate on this coin · ${analogDroppedCount !== null ? `${analogDroppedCount}/${analogSampleCount}` : `--/${analogSampleCount}`} similar setups dropped`}
                    </Text>
                  </SpringPressable>

                  {analogsExpanded ? (
                    <View testID="proof-analogs-expanded" style={styles.expandedBlock}>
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
                          {recentSignals.map((sig, idx) => (
                            <View key={`${sig.timestamp}-${idx}`} style={styles.signalRow}>
                              <Text style={styles.signalDate}>{formatSignalDate(sig.timestamp)}</Text>
                              <Text style={styles.signalAction}>{sig.action.replace(/_/g, ' ')}</Text>
                              <Text style={styles.signalOutcome}>
                                {formatPct(sig.outcome24hPct)}
                              </Text>
                              <View
                                style={[
                                  styles.hitMissPill,
                                  {
                                    backgroundColor: sig.hit
                                      ? SUNLIT_COLORS.safeBg
                                      : SUNLIT_COLORS.dangerBg,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.hitMissText,
                                    {
                                      color: sig.hit
                                        ? SUNLIT_COLORS.safeFg
                                        : SUNLIT_COLORS.dangerFg,
                                    },
                                  ]}
                                >
                                  {sig.hit ? 'HIT' : 'MISS'}
                                </Text>
                              </View>
                            </View>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.proofMuted}>
                          Recent historical signals will populate once 72h+ candles are indexed.
                        </Text>
                      )}
                    </View>
                  ) : null}
                </GlassCard>

                {/* 2. Exit Reality (Jupiter) */}
                <GlassCard testID="proof-tile-exit" style={styles.proofTile}>
                  <Text style={styles.proofTileTitle}>Exit Reality (Jupiter)</Text>
                  <View style={styles.exitGrid}>
                    <View style={styles.exitCol}>
                      <Text style={styles.exitSize}>$1,000</Text>
                      <Text style={styles.exitNet}>{exit1k !== null ? formatUsd(exit1k) : '--'}</Text>
                      <Text style={styles.exitSlip}>
                        {exit1kSlip !== null ? `${exit1kSlip.toFixed(2)}% slip` : 'No route'}
                      </Text>
                    </View>
                    <View style={styles.exitCol}>
                      <Text style={styles.exitSize}>$5,000</Text>
                      <Text style={styles.exitNet}>{exit5k !== null ? formatUsd(exit5k) : '--'}</Text>
                      <Text style={styles.exitSlip}>
                        {exit5kSlip !== null ? `${exit5kSlip.toFixed(2)}% slip` : '--'}
                      </Text>
                    </View>
                    <View style={styles.exitCol}>
                      <Text style={styles.exitSize}>$25,000</Text>
                      <Text style={styles.exitNet}>
                        {exit25k !== null ? formatCompactUsd(exit25k) : '--'}
                      </Text>
                      <Text style={styles.exitSlip}>
                        {exit25kSlip !== null ? `${exit25kSlip.toFixed(2)}% slip` : '--'}
                      </Text>
                    </View>
                  </View>
                </GlassCard>

                {/* 3. Safety & Whales (CoinGecko Pro + RugCheck) */}
                <GlassCard testID="proof-tile-safety" style={styles.proofTile}>
                  <View style={styles.proofTileHeader}>
                    <Text style={styles.proofTileTitle}>Safety &amp; Whales</Text>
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
                            ? 'RugCheck High Risk'
                            : rugCheck.insiderRiskFlag
                              ? 'RugCheck Caution'
                              : 'RugCheck Clean'
                          : 'On-Chain Check'}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.proofPrimaryLine}>
                    {`Top-10: ${activeAudit.topHolders.available && activeAudit.topHolders.top10Pct !== null ? `${activeAudit.topHolders.top10Pct.toFixed(1)}%` : '--'} · LP: ${
                      rugCheck?.lpBurned
                        ? 'Burned'
                        : rugCheck?.lpLockedPct !== null && rugCheck?.lpLockedPct !== undefined
                          ? `${rugCheck.lpLockedPct.toFixed(1)}% Locked`
                          : '--'
                    }`}
                  </Text>
                  <Text style={styles.proofSubLine}>
                    {`Mint Auth: ${activeAudit.security.mintAuthorityActive ? 'Active' : 'Renounced'} · Freeze Auth: ${activeAudit.security.freezeAuthorityActive ? 'Active' : 'Disabled'}`}
                  </Text>
                </GlassCard>

                {/* 4. Live Flow (DexScreener + CoinGecko) */}
                <GlassCard testID="proof-tile-flow" style={styles.proofTile}>
                  <View style={styles.proofTileHeader}>
                    <Text style={styles.proofTileTitle}>Live Flow (DexScreener + CoinGecko)</Text>
                    {dexFlow?.paidPromotionFlag ? (
                      <View testID="proof-paid-boost-badge" style={styles.paidBoostBadge}>
                        <Text style={styles.paidBoostText}>Paid Boost</Text>
                      </View>
                    ) : null}
                  </View>

                  <Text style={styles.proofPrimaryLine}>
                    {dexFlow?.available
                      ? `5m: ${dexFlow.buys5m ?? 0}B / ${dexFlow.sells5m ?? 0}S · 1h: ${dexFlow.buys1h ?? 0}B / ${dexFlow.sells1h ?? 0}S`
                      : `1h: ${activeAudit.primaryPool?.h1Buys ?? 0} Buys / ${activeAudit.primaryPool?.h1Sells ?? 0} Sells`}
                  </Text>
                </GlassCard>
              </View>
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

        {/* + Any Coin Sheet */}
        <InteractiveLiquidSheet
          visible={anyCoinSheetOpen}
          onClose={() => setAnyCoinSheetOpen(false)}
          title="Inspect Any Solana Coin"
          subtitle="Search by ticker, paste a mint address, or scan a QR"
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
                placeholder="Search SOL, JUP, or paste mint / DEX link"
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
              <Text style={styles.submitMintText}>Load Forecast</Text>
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

        {/* Live Solana Radar Sheet */}
        <InteractiveLiquidSheet
          visible={radarSheetOpen}
          onClose={() => setRadarSheetOpen(false)}
          title="Live Solana Radar"
          subtitle="Trending & active pools powered by CoinGecko"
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
                      {`${item.name} · Liq ${formatCompactUsd(item.liquidityUsd)}`}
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
  refreshDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: SUNLIT_COLORS.accent,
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
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  heroPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroPrice: {
    fontSize: 26,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  changeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
  },
  changeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  actionPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  actionPillText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  agreementRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  agreementBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  agreementText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  safetyCapBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.dangerBg,
    maxWidth: '100%',
  },
  safetyCapText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.dangerFg,
    flexShrink: 1,
  },
  horizonsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  horizonChip: {
    flex: 1,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.surface,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 2,
  },
  horizonChipUpside: {
    backgroundColor: 'rgba(220, 252, 231, 0.45)',
    borderColor: 'rgba(22, 163, 74, 0.25)',
  },
  horizonLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  horizonValue: {
    fontSize: 14,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  plainSummary: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 19,
    color: SUNLIT_COLORS.textPrimary,
  },
  positionBlock: {
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
  },
  positionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  positionChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  positionChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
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
  },
  actionsRow: {
    gap: 8,
  },
  sellNowBtn: {
    minHeight: 48,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    boxShadow: SUNLIT_SHADOWS.raised,
  },
  sellNowBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  setAlertBtn: {
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.34)',
    backgroundColor: SUNLIT_COLORS.accentBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  setAlertBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
  },
  proofStrip: {
    gap: 10,
  },
  proofTile: {
    gap: 8,
  },
  proofTilePress: {
    gap: 6,
  },
  proofTileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  proofTileTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  proofPrimaryLine: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  proofSubLine: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
  },
  proofMuted: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  expandedBlock: {
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SUNLIT_COLORS.hairline,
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
    fontWeight: '800',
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
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
  },
  safetyBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  paidBoostBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  paidBoostText: {
    fontSize: 10,
    fontWeight: '800',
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
