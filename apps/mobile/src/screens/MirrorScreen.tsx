import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  computeExitTimingSignal,
  extractSolanaMintFromInput,
  formatTicker,
  isValidSkrDomain,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type AlertCondition,
  type ExitTimingVerdict,
  type InstinctRankTier,
  type TokenAuditResponse,
  type TokenSearchItem,
  type WalletMirrorResponse,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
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
import { ExitHorizonGauge } from '@/src/components/ExitHorizonGauge'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { SpringPressable } from '@/src/components/SpringPressable'
import { WrappedShareCard } from '@/src/components/WrappedShareCard'
import { YouSoldHereChart } from '@/src/components/YouSoldHereChart'
import { filterPopularCoins } from '@/src/constants/popularCoins'
import { apiClient, type ApiError, isApiError } from '@/src/services/apiClient'
import { getCachedTokenAudit, saveCachedTokenAudit } from '@/src/services/auditCache'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import { shareWrappedCardPng } from '@/src/services/hindsightShare'
import {
  buildHindsightMirrorMemoText,
  type DevnetRiskMemoResult,
  isDevnetFaucetFallbackError,
  requestDevnetAirdropSol,
  sendDevnetHindsightMemo,
  SOLANA_FAUCET_URL,
} from '@/src/services/solanaTx'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatCompactUsd,
  formatPct,
  formatUsd,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import {
  savePinnedWidgetSnapshot,
  snapshotFromMissedTrade,
  snapshotFromTokenAudit,
  syncAlarmsToWidget,
} from '@/src/widget/widgetStorage'

interface QuickCoinOption {
  mint: string
  symbol: string
  name: string
}

const SELL_CHECK_COINS: readonly QuickCoinOption[] = [
  { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana' },
  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat' },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk' },
]

export interface MirrorScreenProps {
  seekerVerified?: boolean
  dailyStreakDays?: number
  endlessBestStreak?: number
  rankTier?: InstinctRankTier
  externalSelectedMint?: string | null
  externalMintNonce?: number | string | null
  onSetBuyBackAlert?: (prefill: {
    mint: string
    symbol: string
    targetPriceUsd: number
    condition?: AlertCondition
  }) => void
}

function normalizeMirrorInput(raw: string): string {
  const trimmed = raw.trim()
  const lowered = trimmed.toLowerCase()
  if (lowered === 'demo' || lowered === 'degen' || lowered === 'diamond' || lowered.endsWith('.skr')) {
    return lowered
  }
  return trimmed
}

function getCleanSampleLabel(walletKey: string, displayLabel: string): string {
  if (walletKey === 'demo') return 'ACTIVE TRADER'
  if (walletKey === 'degen') return 'MEME TRADER'
  if (walletKey === 'diamond') return 'SOL HOLDER'
  return displayLabel.replace(/demo\s*/gi, '').trim().toUpperCase() || 'ACTIVE TRADER'
}

function getVerdictBadgeColors(verdict: ExitTimingVerdict): {
  bg: string
  border: string
  text: string
} {
  switch (verdict) {
    case 'TAKE_PROFIT_ZONE':
      return {
        bg: SUNLIT_COLORS.safeBg,
        border: 'rgba(22, 163, 74, 0.34)',
        text: SUNLIT_COLORS.safeFg,
      }
    case 'HOLD_NEAR_DIP':
      return {
        bg: SUNLIT_COLORS.safeAura,
        border: 'rgba(14, 165, 233, 0.36)',
        text: '#0369A1',
      }
    case 'THIN_LIQUIDITY_EXIT':
      return {
        bg: SUNLIT_COLORS.warnBg,
        border: 'rgba(217, 119, 6, 0.36)',
        text: SUNLIT_COLORS.warnFg,
      }
    case 'BALANCED_HOLD':
    default:
      return {
        bg: SUNLIT_COLORS.accentBg,
        border: 'rgba(0, 122, 255, 0.32)',
        text: SUNLIT_COLORS.accent,
      }
  }
}

export function MirrorScreen({
  seekerVerified = false,
  dailyStreakDays = 0,
  endlessBestStreak = 0,
  rankTier,
  externalSelectedMint,
  externalMintNonce,
  onSetBuyBackAlert,
}: MirrorScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()

  // Above-the-fold Sell Check state
  const [selectedMint, setSelectedMint] = useState<string>(
    externalSelectedMint && isValidSolanaAddress(externalSelectedMint)
      ? externalSelectedMint
      : SELL_CHECK_COINS[1].mint,
  )
  const [sellAudit, setSellAudit] = useState<TokenAuditResponse | null>(null)
  const [auditLoading, setAuditLoading] = useState<boolean>(true)
  const [auditError, setAuditError] = useState<string | null>(null)
  const [manualTarget, setManualTarget] = useState<{ mint: string; priceUsd: number } | null>(null)
  const [anyCoinSheetOpen, setAnyCoinSheetOpen] = useState(false)
  const [anyCoinInput, setAnyCoinInput] = useState('')
  const [anyCoinError, setAnyCoinError] = useState<string | null>(null)
  const [qrScannerOpen, setQrScannerOpen] = useState(false)
  const [remoteSearchItems, setRemoteSearchItems] = useState<TokenSearchItem[]>([])
  const [remoteSearchLoading, setRemoteSearchLoading] = useState(false)
  const [guardSheetOpen, setGuardSheetOpen] = useState(false)
  const [pinNotice, setPinNotice] = useState<string | null>(null)
  const auditRequestIdRef = useRef(0)
  const lastAutoSwitchedAddressRef = useRef<string | null>(null)

  const externalSyncKey = externalSelectedMint
    ? `${externalSelectedMint}:${externalMintNonce ?? ''}`
    : null
  const [prevExternalSyncKey, setPrevExternalSyncKey] = useState<string | null>(
    externalSyncKey,
  )
  if (externalSyncKey && externalSyncKey !== prevExternalSyncKey) {
    setPrevExternalSyncKey(externalSyncKey)
    if (externalSelectedMint && isValidSolanaAddress(externalSelectedMint)) {
      setSelectedMint(externalSelectedMint)
      setPinNotice(null)
    }
  }

  // Below-the-fold Past Exits state
  const mirrorCacheRef = useRef<Map<string, WalletMirrorResponse>>(new Map())
  const activeRequestIdRef = useRef(0)
  const wrappedCardRef = useRef<React.ComponentRef<typeof View> | null>(null)

  const [activeWallet, setActiveWallet] = useState<string>('demo')
  const [mirror, setMirror] = useState<WalletMirrorResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<ApiError | Error | null>(null)

  const [walletSheetOpen, setWalletSheetOpen] = useState(false)
  const [walletInput, setWalletInput] = useState('')
  const [walletInputError, setWalletInputError] = useState<string | null>(null)

  const [sealBusy, setSealBusy] = useState(false)
  const [sealResult, setSealResult] = useState<DevnetRiskMemoResult | null>(null)
  const [sealError, setSealError] = useState<string | null>(null)
  const [airdropBusy, setAirdropBusy] = useState(false)
  const [airdropNotice, setAirdropNotice] = useState<string | null>(null)
  const [faucetCopiedAddress, setFaucetCopiedAddress] = useState<string | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const [showGotAwayChart, setShowGotAwayChart] = useState(false)
  const [showDodgeChart, setShowDodgeChart] = useState(false)

  const loadSellAudit = useCallback(async (mint: string) => {
    if (!isValidSolanaAddress(mint)) {
      return
    }
    const reqId = ++auditRequestIdRef.current
    setAuditLoading(true)
    setAuditError(null)

    let hasCached = false
    const cached = await getCachedTokenAudit(mint).catch(() => null)
    if (reqId !== auditRequestIdRef.current) {
      return
    }
    if (cached?.audit) {
      setSellAudit(cached.audit)
      hasCached = true
      if (cached.audit.ohlcvHourly?.candles?.length) {
        setAuditLoading(false)
      }
    } else {
      setSellAudit((prev) => (prev?.mint === mint ? prev : null))
    }

    try {
      const fresh = await apiClient.getTokenAudit(mint)
      if (reqId !== auditRequestIdRef.current) {
        return
      }
      setSellAudit(fresh)
      setAuditError(null)
      void saveCachedTokenAudit(fresh)
    } catch (err) {
      if (reqId !== auditRequestIdRef.current) {
        return
      }
      if (!hasCached) {
        setAuditError(err instanceof Error ? err.message : 'Unable to load token exit data.')
      }
    } finally {
      if (reqId === auditRequestIdRef.current) {
        setAuditLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSellAudit(selectedMint)
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadSellAudit, selectedMint])

  const fetchAndSetMirror = useCallback(async (targetWallet: string, forceRefresh = false) => {
    const normalized = normalizeMirrorInput(targetWallet)
    const cached = mirrorCacheRef.current.get(normalized)
    if (!forceRefresh && cached) {
      setActiveWallet(normalized)
      setMirror(cached)
      setError(null)
      setLoading(false)
      return
    }

    const reqId = ++activeRequestIdRef.current
    setActiveWallet(normalized)
    setLoading(true)
    setError(null)

    try {
      const data = await apiClient.getHindsightMirror(normalized)
      if (reqId !== activeRequestIdRef.current) {
        return
      }
      mirrorCacheRef.current.set(normalized, data)
      setMirror(data)
    } catch (err) {
      if (reqId !== activeRequestIdRef.current) {
        return
      }
      setError(
        isApiError(err)
          ? err
          : err instanceof Error
            ? err
            : new Error('Unable to load Past Exits.'),
      )
    } finally {
      if (reqId === activeRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void fetchAndSetMirror('demo')
      }
    })
    return () => {
      cancelled = true
    }
  }, [fetchAndSetMirror])

  const handleSelectCoin = useCallback((mint: string) => {
    setSelectedMint(mint)
    setPinNotice(null)
  }, [])

  const trimmedCoinQuery = anyCoinInput.trim()
  const resolvedInputMint = useMemo(
    () => extractSolanaMintFromInput(trimmedCoinQuery),
    [trimmedCoinQuery],
  )
  const localCoinMatches = useMemo(() => filterPopularCoins(trimmedCoinQuery), [trimmedCoinQuery])

  useEffect(() => {
    if (!anyCoinSheetOpen) {
      return
    }
    if (trimmedCoinQuery.length < 2 || resolvedInputMint !== null) {
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      setRemoteSearchLoading(true)
      void apiClient
        .searchTokens(trimmedCoinQuery)
        .then((res) => {
          if (!cancelled) {
            setRemoteSearchItems(res.items)
            setRemoteSearchLoading(false)
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteSearchItems([])
            setRemoteSearchLoading(false)
          }
        })
    }, 320)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [anyCoinSheetOpen, resolvedInputMint, trimmedCoinQuery])

  const combinedCoinGridItems = useMemo(() => {
    const activeRemote =
      anyCoinSheetOpen && trimmedCoinQuery.length >= 2 && resolvedInputMint === null
        ? remoteSearchItems
        : []
    const remotePriceByMint = new Map<string, number | null>()
    for (const item of activeRemote) {
      remotePriceByMint.set(item.mint, item.priceUsd)
    }

    const merged: { mint: string; symbol: string; name: string; priceUsd: number | null }[] = []
    const seen = new Set<string>()
    for (const coin of localCoinMatches) {
      seen.add(coin.mint)
      merged.push({
        mint: coin.mint,
        symbol: coin.symbol,
        name: coin.name,
        priceUsd: remotePriceByMint.get(coin.mint) ?? null,
      })
    }
    for (const item of activeRemote) {
      if (seen.has(item.mint) || !isValidSolanaAddress(item.mint)) {
        continue
      }
      seen.add(item.mint)
      merged.push({
        mint: item.mint,
        symbol: item.symbol,
        name: item.name,
        priceUsd: item.priceUsd,
      })
    }
    return merged
  }, [anyCoinSheetOpen, localCoinMatches, remoteSearchItems, resolvedInputMint, trimmedCoinQuery])

  const coinGridRows = useMemo(() => {
    const rows: (typeof combinedCoinGridItems)[] = []
    for (let i = 0; i < combinedCoinGridItems.length; i += 2) {
      rows.push(combinedCoinGridItems.slice(i, i + 2))
    }
    return rows
  }, [combinedCoinGridItems])

  const handleApplyAnyCoin = () => {
    const extracted = extractSolanaMintFromInput(anyCoinInput)
    if (!extracted || !isValidSolanaAddress(extracted)) {
      setAnyCoinError('Enter a valid Solana token mint address or DEX link.')
      return
    }
    setAnyCoinError(null)
    setAnyCoinInput('')
    setAnyCoinSheetOpen(false)
    handleSelectCoin(extracted)
  }

  const selectWallet = useCallback(
    (targetWallet: string) => {
      const normalized = normalizeMirrorInput(targetWallet)
      setWalletSheetOpen(false)
      setWalletInputError(null)
      setSealResult(null)
      setSealError(null)
      setAirdropNotice(null)
      setFaucetCopiedAddress(null)
      setShowGotAwayChart(false)
      setShowDodgeChart(false)
      if (normalized === activeWallet && mirrorCacheRef.current.has(normalized)) {
        return
      }
      void fetchAndSetMirror(normalized)
    },
    [activeWallet, fetchAndSetMirror],
  )

  const connectedWalletAddress = wallet.account?.address ? String(wallet.account.address) : null
  useEffect(() => {
    if (!connectedWalletAddress) {
      lastAutoSwitchedAddressRef.current = null
      return
    }
    if (lastAutoSwitchedAddressRef.current === connectedWalletAddress) {
      return
    }
    lastAutoSwitchedAddressRef.current = connectedWalletAddress
    const isPreset =
      activeWallet === 'demo' || activeWallet === 'degen' || activeWallet === 'diamond'
    if (!isPreset) {
      return
    }
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        selectWallet(connectedWalletAddress)
      }
    })
    return () => {
      cancelled = true
    }
  }, [activeWallet, connectedWalletAddress, selectWallet])

  const handleApplyPastedWallet = () => {
    const trimmed = walletInput.trim()
    if (!isValidSolanaAddress(trimmed) && !isValidSkrDomain(trimmed)) {
      setWalletInputError('Enter a valid Solana wallet address or .skr domain.')
      return
    }
    setWalletInputError(null)
    setWalletInput('')
    selectWallet(trimmed)
  }

  const handleConnectWalletInSheet = async () => {
    setWalletInputError(null)
    try {
      const acc = await wallet.connect()
      selectWallet(String(acc.address))
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        setWalletInputError(err instanceof Error ? err.message : 'Unable to connect wallet.')
      }
    }
  }

  const handleSealOnChain = async () => {
    if (!mirror || sealBusy) return
    setSealBusy(true)
    setSealError(null)
    setSealResult(null)
    try {
      if (!wallet.connected) {
        await wallet.connect()
      }
      const memo = buildHindsightMirrorMemoText(
        mirror.isDemo ? 'demo' : shortenAddress(mirror.wallet),
        mirror.archetype,
        mirror.totalMissedUsd,
        seekerVerified,
      )
      const res = await sendDevnetHindsightMemo({
        memo,
        sendInstructions: wallet.sendInstructions,
      })
      setSealResult(res)
      void triggerSuccessHaptic()
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        const msg = err instanceof Error ? err.message : 'Failed to seal Past Exits memo on Devnet.'
        setSealError(
          /AccountNotFound|-32002|debit|insufficient/i.test(msg)
            ? 'Your Devnet wallet needs SOL for transaction fees. Tap "Get Free Devnet SOL" below.'
            : msg,
        )
      }
    } finally {
      setSealBusy(false)
    }
  }

  const handleRequestAirdrop = async () => {
    if (airdropBusy) return
    setAirdropBusy(true)
    setAirdropNotice(null)
    setFaucetCopiedAddress(null)
    let walletAddr = wallet.account ? String(wallet.account.address) : ''
    try {
      const acc = wallet.account ?? (await wallet.connect())
      walletAddr = String(acc.address)
      const res = await requestDevnetAirdropSol(walletAddr)
      setAirdropNotice(`1 Devnet SOL funded (${res.signature.slice(0, 8)}...)`)
      setSealError(null)
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        const msg = err instanceof Error ? err.message : 'Devnet faucet temporarily busy.'
        if (walletAddr && isDevnetFaucetFallbackError(err)) {
          Clipboard.setString(walletAddr)
          setFaucetCopiedAddress(walletAddr)
          setAirdropNotice('Devnet faucet is temporarily busy — wallet address copied.')
        } else {
          setAirdropNotice(msg)
        }
      }
    } finally {
      setAirdropBusy(false)
    }
  }

  const handleOpenWebFaucet = async () => {
    if (faucetCopiedAddress) {
      Clipboard.setString(faucetCopiedAddress)
    }
    await WebBrowser.openBrowserAsync(SOLANA_FAUCET_URL)
  }

  const handleShareWrapped = async () => {
    if (!mirror || shareBusy) return
    setShareBusy(true)
    try {
      await shareWrappedCardPng({ viewRef: wrappedCardRef, mirror })
    } finally {
      setShareBusy(false)
    }
  }

  const activeAudit = sellAudit?.mint === selectedMint ? sellAudit : null
  const matchingPreset = SELL_CHECK_COINS.find((c) => c.mint === selectedMint)
  const activeSymbol =
    activeAudit?.token?.symbol ??
    matchingPreset?.symbol ??
    shortenAddress(selectedMint, 4)
  const candles24h = useMemo(
    () => activeAudit?.ohlcvHourly?.candles ?? [],
    [activeAudit?.ohlcvHourly?.candles],
  )
  const spotPrice =
    activeAudit?.token?.priceUsd ??
    activeAudit?.primaryPool?.priceUsd ??
    (candles24h.length > 0 ? candles24h[candles24h.length - 1].close : null)
  const change24hPct =
    activeAudit?.token?.priceChange24hPct ?? activeAudit?.primaryPool?.priceChange24hPct ?? null
  const liquidityUsd = activeAudit?.primaryPool?.reserveUsd ?? null
  const exit1kSlippagePct = activeAudit?.exitReality?.available
    ? activeAudit.exitReality.exitSlippagePct
    : null
  const activeRiskScore = activeAudit?.riskScore?.totalScore ?? 75

  const exitSignal = useMemo(
    () =>
      computeExitTimingSignal({
        priceUsd: spotPrice,
        candles24h,
        liquidityUsd,
        exit1kSlippagePct,
        recentTrades: activeAudit?.recentTrades?.available ? activeAudit.recentTrades.trades : [],
      }),
    [activeAudit, candles24h, exit1kSlippagePct, liquidityUsd, spotPrice],
  )

  const effectiveTargetPriceUsd =
    manualTarget && manualTarget.mint === selectedMint
      ? manualTarget.priceUsd
      : exitSignal.suggestedTakeProfitUsd

  const verdictPalette = getVerdictBadgeColors(exitSignal.verdict)

  const coinStripItems = useMemo(() => {
    const isPreset = SELL_CHECK_COINS.some((c) => c.mint === selectedMint)
    if (isPreset) {
      return SELL_CHECK_COINS
    }
    return [
      ...SELL_CHECK_COINS,
      { mint: selectedMint, symbol: activeSymbol, name: activeSymbol },
    ]
  }, [activeSymbol, selectedMint])

  const syncWidgetAlarmsInBackground = (mint: string, priceUsd: number | null) => {
    if (!wallet.account?.address) {
      return
    }
    const walletAddress = String(wallet.account.address)
    void apiClient
      .listAlerts(walletAddress)
      .then((res) =>
        syncAlarmsToWidget(
          res.rules,
          typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0
            ? { [mint]: priceUsd }
            : {},
        ),
      )
      .catch(() => undefined)
  }

  const handlePinWidget = async () => {
    if (activeAudit) {
      const snap = snapshotFromTokenAudit(activeAudit)
      const saved = await savePinnedWidgetSnapshot(snap)
      setPinNotice(`Pinned ${formatTicker(activeSymbol)} Exit Signal to Home Widget`)
      setTimeout(() => setPinNotice(null), 2400)
      if (!saved?.activeTargetPriceUsd) {
        syncWidgetAlarmsInBackground(snap.mint, snap.priceUsd)
      }
      return
    }
    if (!mirror) return
    const topTrade = mirror.paperHandsTop[0] ?? mirror.bestDodges[0]
    if (topTrade) {
      const snap = snapshotFromMissedTrade(
        topTrade,
        dailyStreakDays,
        undefined,
        endlessBestStreak,
        rankTier,
      )
      const saved = await savePinnedWidgetSnapshot(snap)
      setPinNotice(`Pinned ${formatTicker(topTrade.symbol)} to Home Widget`)
      if (!saved?.activeTargetPriceUsd) {
        syncWidgetAlarmsInBackground(snap.mint, snap.priceUsd)
      }
    } else {
      const snap = {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        name: mirror.archetypeTitle,
        priceUsd: null,
        priceChange24hPct: mirror.solBenchmarkDeltaPct,
        riskScore: null,
        overallStatus: 'SAFE' as const,
        missedDeltaUsd: 0,
        dailyStreakDays: dailyStreakDays > 0 ? dailyStreakDays : null,
        endlessBestStreak: endlessBestStreak > 0 ? endlessBestStreak : null,
        rankTier: rankTier ?? null,
        tagline: 'Sell Timing Signal',
        updatedAt: new Date().toISOString(),
      }
      const saved = await savePinnedWidgetSnapshot(snap)
      setPinNotice('Pinned summary to Home Widget')
      if (!saved?.activeTargetPriceUsd) {
        syncWidgetAlarmsInBackground(snap.mint, snap.priceUsd)
      }
    }
    setTimeout(() => setPinNotice(null), 2400)
  }

  const handleSetExitAlarm = () => {
    if (!onSetBuyBackAlert || effectiveTargetPriceUsd === null || effectiveTargetPriceUsd <= 0) {
      return
    }
    const condition: AlertCondition =
      spotPrice !== null && effectiveTargetPriceUsd < spotPrice ? 'below' : 'above'
    onSetBuyBackAlert({
      mint: selectedMint,
      symbol: activeSymbol.replace(/^\$+/, ''),
      targetPriceUsd: effectiveTargetPriceUsd,
      condition,
    })
  }

  const connectedAddress = wallet.account ? String(wallet.account.address) : null
  const isSampleWallet =
    activeWallet === 'demo' || activeWallet === 'degen' || activeWallet === 'diamond'
  const shortOrSkr = activeWallet.endsWith('.skr') ? activeWallet : shortenAddress(activeWallet)
  const walletPillLabel = isSampleWallet
    ? 'Sample Portfolio · Connect Yours'
    : `${shortOrSkr} · Switch Wallet`

  const topMissed = mirror?.paperHandsTop[0] ?? null
  const topDodge = mirror?.bestDodges[0] ?? null
  const maxBenchmark = mirror
    ? Math.max(1, mirror.actualPortfolioUsd, mirror.ifHeldSolUsd)
    : 1
  const actualBarPct = mirror ? Math.round((mirror.actualPortfolioUsd / maxBenchmark) * 100) : 50
  const solBarPct = mirror ? Math.round((mirror.ifHeldSolUsd / maxBenchmark) * 100) : 50

  const verdictLine = mirror
    ? mirror.archetype === 'RUG_DODGER'
      ? `${mirror.archetypeTitle} · Dodged ${formatCompactUsd(mirror.totalDodgedUsd)}`
      : mirror.totalMissedUsd > 0
        ? `${mirror.archetypeTitle} · Missed +${formatCompactUsd(mirror.totalMissedUsd)}`
        : mirror.archetypeTitle
    : 'Loading Past Exits...'

  const keep1kText =
    exitSignal.estimatedKeep1kUsd !== null
      ? formatUsd(exitSignal.estimatedKeep1kUsd)
      : '--'

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="mirror-screen"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Above-the-fold Header */}
          <View style={styles.topRow}>
            <View>
              <Text style={styles.screenOverline}>SELL CHECK</Text>
              <Text style={styles.screenSubtitle}>Know when to take profit or hold</Text>
            </View>
            {seekerVerified ? (
              <GlassPill tone="safe" active style={styles.sgtHeaderPill}>
                <Ionicons name="shield-checkmark" size={13} color={SUNLIT_COLORS.safeFg} />
                <Text style={styles.sgtHeaderText}>Seeker SGT</Text>
              </GlassPill>
            ) : null}
          </View>

          {/* 1-tap Coin Selector Pills + Any Coin */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.coinStrip}
            testID="sell-coin-strip"
          >
            {coinStripItems.map((coin) => {
              const selected = coin.mint === selectedMint
              const isPreset = SELL_CHECK_COINS.some((c) => c.mint === coin.mint)
              return (
                <GlassPill
                  key={coin.mint}
                  testID={isPreset ? `sell-coin-pill-${coin.symbol}` : 'sell-coin-pill-custom'}
                  tone={selected ? 'accent' : 'neutral'}
                  active={selected}
                  onPress={() => handleSelectCoin(coin.mint)}
                  style={styles.coinPill}
                >
                  <Text
                    style={[
                      styles.coinPillText,
                      selected ? { color: SUNLIT_COLORS.accent } : undefined,
                    ]}
                  >
                    {coin.symbol}
                  </Text>
                </GlassPill>
              )
            })}

            <GlassPill
              testID="sell-any-coin-btn"
              frosted
              onPress={() => {
                setAnyCoinError(null)
                setAnyCoinSheetOpen(true)
              }}
              style={styles.coinPill}
            >
              <Ionicons name="add" size={14} color={SUNLIT_COLORS.textPrimary} />
              <Text style={styles.coinPillText}>Any Coin</Text>
            </GlassPill>
          </ScrollView>

          {/* Hero Exit Verdict Card */}
          <GlassCard testID="sell-verdict-card" variant="hero" style={styles.verdictCard}>
            {auditLoading && !activeAudit ? (
              <View testID="sell-verdict-loading" style={styles.verdictLoadingBox}>
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                <Text style={styles.loadingText}>
                  Checking live pool &amp; 24h exit range for {formatTicker(activeSymbol)}...
                </Text>
              </View>
            ) : auditError && !activeAudit ? (
              <View testID="sell-verdict-error" style={styles.verdictLoadingBox}>
                <Text selectable style={styles.errorText}>
                  {auditError}
                </Text>
                <GlassPill
                  testID="sell-audit-retry-btn"
                  tone="accent"
                  active
                  onPress={() => void loadSellAudit(selectedMint)}
                  style={styles.retryPill}
                >
                  <Ionicons name="refresh" size={14} color={SUNLIT_COLORS.accent} />
                  <Text style={[styles.secondaryActionText, { color: SUNLIT_COLORS.accent }]}>
                    Retry
                  </Text>
                </GlassPill>
              </View>
            ) : (
              <>
                <View style={styles.verdictTopRow}>
                  <View style={styles.verdictPriceGroup}>
                    <Text style={styles.verdictTicker}>{formatTicker(activeSymbol)}</Text>
                    <View style={styles.priceLine}>
                      <Text selectable testID="sell-live-price" style={styles.livePriceText}>
                        {formatUsd(spotPrice)}
                      </Text>
                      <Text
                        testID="sell-live-change"
                        style={[
                          styles.liveChangeText,
                          {
                            color:
                              change24hPct === null
                                ? SUNLIT_COLORS.textMuted
                                : change24hPct >= 0
                                  ? SUNLIT_COLORS.safeFg
                                  : SUNLIT_COLORS.dangerFg,
                          },
                        ]}
                      >
                        {formatPct(change24hPct)}
                      </Text>
                    </View>
                  </View>

                  <View
                    testID="sell-verdict-badge"
                    style={[
                      styles.shortBadgePill,
                      {
                        backgroundColor: verdictPalette.bg,
                        borderColor: verdictPalette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.shortBadgeText, { color: verdictPalette.text }]}>
                      {exitSignal.shortBadge}
                    </Text>
                  </View>
                </View>

                <Text selectable testID="sell-verdict-headline" style={styles.sellVerdictHeadline}>
                  {exitSignal.headline}
                </Text>

                <ExitHorizonGauge
                  testID="sell-exit-horizon-gauge"
                  rangePositionPct={exitSignal.rangePositionPct}
                  low24hUsd={exitSignal.low24hUsd}
                  high24hUsd={exitSignal.high24hUsd}
                  verdict={exitSignal.verdict}
                  targetPriceUsd={effectiveTargetPriceUsd}
                  onTargetPriceChange={(nextPrice) =>
                    setManualTarget({ mint: selectedMint, priceUsd: nextPrice })
                  }
                />

                <View style={styles.bulletsStack}>
                  <View style={styles.bulletRow}>
                    <View style={styles.bulletDot} />
                    <Text style={styles.bulletText}>
                      {`24h range: ${exitSignal.rangePositionPct}% · Sell $1,000 → keep ~${keep1kText}`}
                    </Text>
                  </View>
                  <View style={styles.bulletRow}>
                    <View style={styles.bulletDot} />
                    <Text style={styles.bulletText}>
                      {exitSignal.buyPressurePct !== null
                        ? `1h order flow: ${Math.round(exitSignal.buyPressurePct)}% buys vs ${Math.round(100 - exitSignal.buyPressurePct)}% sells`
                        : `Pool liquidity: ${formatCompactUsd(liquidityUsd)}`}
                    </Text>
                  </View>
                </View>
              </>
            )}
          </GlassCard>

          {/* Draggable Target Chart + Primary / Secondary Exit Actions */}
          <GlassCard variant="elevated" style={styles.chartCard}>
            <DraggableTargetChart
              testID="sell-target-chart"
              symbol={activeSymbol}
              candles={candles24h}
              currentPriceUsd={spotPrice}
              targetPriceUsd={effectiveTargetPriceUsd}
              exit1kSlippagePct={exit1kSlippagePct}
              onTargetPriceChange={(nextPrice) =>
                setManualTarget({ mint: selectedMint, priceUsd: nextPrice })
              }
              loading={auditLoading}
              errorMessage={auditError}
              onRetry={() => void loadSellAudit(selectedMint)}
            />

            <View style={styles.sellActionStack}>
              <SpringPressable
                testID="sell-set-alarm-btn"
                disabled={!effectiveTargetPriceUsd || !onSetBuyBackAlert}
                onPress={handleSetExitAlarm}
                style={[
                  styles.setAlarmPrimaryBtn,
                  !effectiveTargetPriceUsd ? styles.disabled : undefined,
                ]}
              >
                <Ionicons name="notifications-outline" size={17} color="#FFFFFF" />
                <Text style={styles.setAlarmPrimaryText}>
                  {effectiveTargetPriceUsd
                    ? `Set Exit Alarm at ${formatUsd(effectiveTargetPriceUsd)}`
                    : 'Set Exit Alarm'}
                </Text>
              </SpringPressable>

              <View style={styles.sellSecondaryRow}>
                <SpringPressable
                  testID="sell-trade-guard-btn"
                  onPress={() => setGuardSheetOpen(true)}
                  style={styles.tradeGuardBtn}
                >
                  <Ionicons name="shield-checkmark-outline" size={16} color={SUNLIT_COLORS.textPrimary} />
                  <Text style={styles.secondaryActionText}>Sell Now (Trade Guard)</Text>
                </SpringPressable>

                <GlassPill
                  testID="mirror-pin-widget-btn"
                  frosted
                  onPress={handlePinWidget}
                  style={styles.pinWidgetPill}
                >
                  <Ionicons name="pin-outline" size={15} color={SUNLIT_COLORS.textPrimary} />
                  <Text style={styles.secondaryActionText}>Pin Widget</Text>
                </GlassPill>
              </View>

              {pinNotice ? (
                <Text testID="sell-pin-notice" style={styles.noticeText}>
                  {pinNotice}
                </Text>
              ) : null}
            </View>
          </GlassCard>

          {/* Below the fold: Your Past Exits */}
          <View style={styles.pastExitsHeader}>
            <Text style={styles.pastExitsOverline}>YOUR PAST EXITS</Text>
            <Text style={styles.pastExitsSub}>
              Review your wallet&apos;s real DEX exits against today&apos;s prices
            </Text>
          </View>

          <GlassPill
            testID="mirror-wallet-pill"
            frosted
            onPress={() => setWalletSheetOpen(true)}
            style={styles.walletPill}
          >
            <Ionicons name="wallet-outline" size={16} color={SUNLIT_COLORS.accent} />
            <Text style={styles.walletPillText} numberOfLines={1}>
              {walletPillLabel}
            </Text>
            <Ionicons name="chevron-down" size={15} color={SUNLIT_COLORS.textSecondary} />
          </GlassPill>

          {loading && !mirror ? (
            <GlassCard style={styles.loadingCard}>
              <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              <Text style={styles.loadingText}>Analyzing Solana wallet exits against live prices...</Text>
            </GlassCard>
          ) : error && !mirror ? (
            <ErrorStateCard
              kind={
                isApiError(error) && error.kind === 'OFFLINE'
                  ? 'offline'
                  : isApiError(error) && error.kind === 'RATE_LIMITED'
                    ? 'rate_limited'
                    : 'generic'
              }
              retryAfterSeconds={isApiError(error) ? error.retryAfterSeconds : undefined}
              title="Past Exits Unavailable"
              message={error.message}
              onRetry={() => void fetchAndSetMirror(activeWallet, true)}
            />
          ) : mirror ? (
            <>
              <GlassCard style={styles.pastVerdictCard}>
                <View style={styles.modeTagRow}>
                  <View style={styles.modeTag}>
                    <Text style={styles.modeTagText}>
                      {mirror.isDemo
                        ? `SAMPLE · ${getCleanSampleLabel(activeWallet, mirror.displayLabel)}`
                        : `WALLET · ${mirror.displayLabel}`}
                    </Text>
                  </View>
                  {mirror.isDemo ? (
                    <Text testID="mirror-sample-disclaimer" style={styles.sampleDisclaimerText}>
                      SAMPLE SIMULATION · REAL COINGECKO PRICES
                    </Text>
                  ) : null}
                </View>
                <Text selectable testID="mirror-verdict-title" style={styles.verdictTitle}>
                  {verdictLine}
                </Text>
                <Text style={styles.verdictCopy}>{mirror.archetypeCopy}</Text>
              </GlassCard>

              {/* Sold Too Early */}
              <GlassCard testID="story-card-got-away" variant="elevated" style={styles.storyCard}>
                <View style={styles.storyHeaderRow}>
                  <Text style={styles.storyOverline}>SOLD TOO EARLY</Text>
                  {topMissed ? (
                    <Text style={[styles.storyBadgeText, { color: SUNLIT_COLORS.warnFg }]}>
                      +{formatCompactUsd(topMissed.missedDeltaUsd)}
                    </Text>
                  ) : null}
                </View>

                {topMissed ? (
                  <>
                    <Text selectable style={styles.storyHeadline}>
                      Sold {formatTicker(topMissed.symbol)} at {formatUsd(topMissed.exitPriceUsd)} · Now{' '}
                      {formatUsd(topMissed.currentPriceUsd)}.
                    </Text>
                    <Text style={styles.storyBody}>
                      Holding would be worth +{formatCompactUsd(topMissed.missedDeltaUsd)} more today.
                    </Text>

                    <SpringPressable
                      testID="mirror-toggle-got-away-chart"
                      haptic
                      onPress={() => setShowGotAwayChart((v) => !v)}
                      style={styles.chartToggleRow}
                    >
                      <Ionicons
                        name="analytics-outline"
                        size={15}
                        color={SUNLIT_COLORS.accent}
                      />
                      <Text style={styles.chartToggleText}>
                        View &ldquo;You Sold Here&rdquo; Chart
                      </Text>
                      <Ionicons
                        name={showGotAwayChart ? 'chevron-up' : 'chevron-down'}
                        size={15}
                        color={SUNLIT_COLORS.accent}
                      />
                    </SpringPressable>

                    {showGotAwayChart ? (
                      <YouSoldHereChart
                        testID="mirror-got-away-chart"
                        symbol={topMissed.symbol}
                        exitPriceUsd={topMissed.exitPriceUsd}
                        currentPriceUsd={topMissed.currentPriceUsd}
                        kind={topMissed.kind}
                        candles={topMissed.exitOhlcvCandles}
                        exitCandleIndex={topMissed.exitCandleIndex}
                      />
                    ) : null}

                    {onSetBuyBackAlert ? (
                      <SpringPressable
                        testID="mirror-set-buyback-btn"
                        onPress={() =>
                          onSetBuyBackAlert({
                            mint: topMissed.mint,
                            symbol: topMissed.symbol,
                            targetPriceUsd: topMissed.exitPriceUsd,
                            condition: 'below',
                          })
                        }
                        style={styles.buyBackBtn}
                      >
                        <Ionicons name="notifications-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.buyBackBtnText}>
                          Notify Me at {formatUsd(topMissed.exitPriceUsd)}
                        </Text>
                      </SpringPressable>
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.storyBody}>
                    No premature exits found in recent Solana DEX history — clean discipline.
                  </Text>
                )}
              </GlassCard>

              {/* Smartest Exit */}
              <GlassCard testID="story-card-best-dodge" style={styles.storyCard}>
                <View style={styles.storyHeaderRow}>
                  <Text style={styles.storyOverline}>SMARTEST EXIT</Text>
                  {topDodge ? (
                    <Text style={[styles.storyBadgeText, { color: SUNLIT_COLORS.safeFg }]}>
                      Saved {formatCompactUsd(Math.abs(topDodge.missedDeltaUsd))}
                    </Text>
                  ) : null}
                </View>

                {topDodge ? (
                  <>
                    <Text selectable style={styles.storyHeadline}>
                      Exited {formatTicker(topDodge.symbol)} before it dropped{' '}
                      {Math.abs(topDodge.missedDeltaPct).toFixed(1)}% · Saved{' '}
                      {formatCompactUsd(Math.abs(topDodge.missedDeltaUsd))}.
                    </Text>
                    <Text style={styles.storyBody}>
                      Sold at {formatUsd(topDodge.exitPriceUsd)} · Now{' '}
                      {formatUsd(topDodge.currentPriceUsd)}.
                    </Text>

                    <SpringPressable
                      testID="mirror-toggle-dodge-chart"
                      haptic
                      onPress={() => setShowDodgeChart((v) => !v)}
                      style={styles.chartToggleRow}
                    >
                      <Ionicons
                        name="analytics-outline"
                        size={15}
                        color={SUNLIT_COLORS.safeFg}
                      />
                      <Text style={[styles.chartToggleText, { color: SUNLIT_COLORS.safeFg }]}>
                        View &ldquo;You Sold Here&rdquo; Chart
                      </Text>
                      <Ionicons
                        name={showDodgeChart ? 'chevron-up' : 'chevron-down'}
                        size={15}
                        color={SUNLIT_COLORS.safeFg}
                      />
                    </SpringPressable>

                    {showDodgeChart ? (
                      <YouSoldHereChart
                        testID="mirror-dodge-chart"
                        symbol={topDodge.symbol}
                        exitPriceUsd={topDodge.exitPriceUsd}
                        currentPriceUsd={topDodge.currentPriceUsd}
                        kind={topDodge.kind}
                        candles={topDodge.exitOhlcvCandles}
                        exitCandleIndex={topDodge.exitCandleIndex}
                      />
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.storyBody}>
                    No dodged pool drawdowns recorded in this window.
                  </Text>
                )}
              </GlassCard>

              {/* Hold vs. Trade */}
              <GlassCard testID="story-card-sol-benchmark" style={styles.storyCard}>
                <View style={styles.storyHeaderRow}>
                  <Text style={styles.storyOverline}>HOLD VS. TRADE</Text>
                  <Text
                    style={[
                      styles.storyBadgeText,
                      {
                        color:
                          mirror.solBenchmarkDeltaPct > 0
                            ? SUNLIT_COLORS.warnFg
                            : SUNLIT_COLORS.safeFg,
                      },
                    ]}
                  >
                    {formatPct(mirror.solBenchmarkDeltaPct)}
                  </Text>
                </View>

                <View style={styles.benchmarkRow}>
                  <Text style={styles.benchmarkLabel}>Your Trades</Text>
                  <View style={styles.benchmarkTrack}>
                    <View
                      style={[
                        styles.benchmarkFillActual,
                        { width: `${Math.max(8, actualBarPct)}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.benchmarkValue}>
                    {formatCompactUsd(mirror.actualPortfolioUsd)}
                  </Text>
                </View>

                <View style={styles.benchmarkRow}>
                  <Text style={styles.benchmarkLabel}>Just Holding SOL</Text>
                  <View style={styles.benchmarkTrack}>
                    <View
                      style={[
                        styles.benchmarkFillSol,
                        { width: `${Math.max(8, solBarPct)}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.benchmarkValue}>
                    {formatCompactUsd(mirror.ifHeldSolUsd)}
                  </Text>
                </View>

                <Text testID="mirror-benchmark-footnote" style={styles.benchmarkFootnote}>
                  {mirror.isDemo
                    ? 'Simulated $5k + 5 SOL sample vs. live CoinGecko prices'
                    : 'Based on your real 30d Solana DEX exits & wallet balances'}
                </Text>
              </GlassCard>

              {/* Action Strip */}
              <View style={styles.actionStrip}>
                <SpringPressable
                  testID="mirror-seal-onchain-btn"
                  disabled={sealBusy}
                  onPress={handleSealOnChain}
                  style={[styles.primaryActionBtn, sealBusy ? styles.disabled : undefined]}
                >
                  {sealBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="ribbon-outline" size={17} color="#FFFFFF" />
                  )}
                  <Text style={styles.primaryActionText}>Seal On-Chain</Text>
                </SpringPressable>

                <GlassPill
                  testID="mirror-share-wrapped-btn"
                  frosted
                  disabled={shareBusy}
                  onPress={handleShareWrapped}
                  style={styles.secondaryActionPill}
                >
                  <Ionicons name="share-social-outline" size={16} color={SUNLIT_COLORS.textPrimary} />
                  <Text style={styles.secondaryActionText}>Share Wrapped Card</Text>
                </GlassPill>
              </View>

              <Text testID="mirror-seal-caption" style={styles.sealCaption}>
                Records a timestamped proof of your result on Solana Devnet Memo (verifiable on Solscan).
              </Text>

              {sealResult ? (
                <GlassCard testID="mirror-seal-success" style={styles.feedbackCard}>
                  <Text style={styles.feedbackTitle}>Past Exits Sealed on Solana Devnet</Text>
                  <Text selectable style={styles.feedbackBody}>
                    {sealResult.memo}
                  </Text>
                  <SpringPressable
                    onPress={() => void Linking.openURL(sealResult.explorerUrl)}
                    style={styles.linkRow}
                  >
                    <Ionicons name="open-outline" size={15} color={SUNLIT_COLORS.accent} />
                    <Text style={styles.linkText}>View on Solscan</Text>
                  </SpringPressable>
                </GlassCard>
              ) : null}

              {sealError ? (
                <GlassCard testID="mirror-seal-error" style={styles.feedbackCard}>
                  <Text selectable style={styles.errorText}>
                    {sealError}
                  </Text>
                  <SpringPressable
                    testID="mirror-airdrop-btn"
                    disabled={airdropBusy}
                    onPress={handleRequestAirdrop}
                    style={styles.airdropBtn}
                  >
                    <Ionicons name="water-outline" size={15} color={SUNLIT_COLORS.accent} />
                    <Text style={styles.airdropBtnText}>
                      {airdropBusy ? 'Requesting SOL...' : 'Get Free Devnet SOL'}
                    </Text>
                  </SpringPressable>
                </GlassCard>
              ) : null}

              {airdropNotice ? (
                <Text selectable style={styles.noticeText}>
                  {airdropNotice}
                </Text>
              ) : null}

              {faucetCopiedAddress ? (
                <GlassPill
                  testID="mirror-open-faucet-btn"
                  tone="accent"
                  active
                  frosted
                  onPress={handleOpenWebFaucet}
                  style={styles.faucetPill}
                >
                  <Ionicons name="open-outline" size={14} color={SUNLIT_COLORS.accent} />
                  <Text style={styles.airdropBtnText}>Open Solana Faucet (Address Copied)</Text>
                </GlassPill>
              ) : null}

              {/* Offscreen Wrapped Card for 1080x1350 PNG Share */}
              <View pointerEvents="none" style={styles.offscreenHost}>
                <WrappedShareCard
                  cardRef={wrappedCardRef}
                  mirror={mirror}
                  seekerVerified={seekerVerified}
                />
              </View>
            </>
          ) : null}

          <CoinGeckoAttribution />
        </ScrollView>

        {/* + Any Coin Sheet */}
        <InteractiveLiquidSheet
          visible={anyCoinSheetOpen}
          onClose={() => setAnyCoinSheetOpen(false)}
          title="Check Any Solana Coin"
          subtitle="Search by ticker or name, scan a QR, or paste a mint / DEX link"
          testID="sell-any-coin-sheet"
        >
          <View style={styles.sheetContent}>
            <View style={styles.pasteRow}>
              <TextInput
                testID="sell-coin-search-input"
                value={anyCoinInput}
                onChangeText={(text) => {
                  setAnyCoinInput(text)
                  if (anyCoinError) {
                    setAnyCoinError(null)
                  }
                }}
                onSubmitEditing={handleApplyAnyCoin}
                placeholder="Search coin, ticker, or paste mint / DEX link"
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={styles.walletTextInput}
              />
              <SpringPressable
                testID="sell-scan-qr-btn"
                accessibilityLabel="Scan token QR code"
                onPress={() => {
                  setAnyCoinSheetOpen(false)
                  setQrScannerOpen(true)
                }}
                style={styles.scanQrBtn}
              >
                <Ionicons name="qr-code-outline" size={16} color={SUNLIT_COLORS.accent} />
                <Text style={styles.scanQrText}>Scan QR</Text>
              </SpringPressable>
            </View>

            {resolvedInputMint && isValidSolanaAddress(resolvedInputMint) ? (
              <SpringPressable
                testID="sell-any-coin-submit"
                onPress={() => {
                  setAnyCoinError(null)
                  setAnyCoinInput('')
                  setAnyCoinSheetOpen(false)
                  handleSelectCoin(resolvedInputMint)
                }}
                style={styles.instantMintBanner}
              >
                <View style={styles.instantMintInfo}>
                  <Ionicons name="checkmark-circle" size={16} color={SUNLIT_COLORS.safeFg} />
                  <Text style={styles.instantMintText} numberOfLines={1}>
                    {`Mint ready · ${shortenAddress(resolvedInputMint, 4)}`}
                  </Text>
                </View>
                <View style={styles.instantSelectBadge}>
                  <Text style={styles.instantSelectBadgeText}>Select</Text>
                </View>
              </SpringPressable>
            ) : null}

            {anyCoinError ? (
              <Text selectable testID="sell-any-coin-error" style={styles.errorText}>
                {anyCoinError}
              </Text>
            ) : null}

            <View style={styles.presetSection}>
              <View style={styles.gridHeaderRow}>
                <Text style={styles.pasteLabel}>
                  {trimmedCoinQuery.length >= 2 && !resolvedInputMint
                    ? 'Matching Coins'
                    : 'Popular Solana Coins'}
                </Text>
                {remoteSearchLoading ? (
                  <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                ) : null}
              </View>

              <ScrollView
                style={styles.coinGridScroll}
                contentContainerStyle={styles.coinGridContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {coinGridRows.length > 0 ? (
                  coinGridRows.map((row, rowIdx) => (
                    <View key={rowIdx} style={styles.coinGridRow}>
                      {row.map((coin) => {
                        const isSelected = selectedMint === coin.mint
                        return (
                          <SpringPressable
                            key={coin.mint}
                            testID={`sell-coin-option-${coin.symbol}`}
                            onPress={() => {
                              setAnyCoinError(null)
                              setAnyCoinInput('')
                              setAnyCoinSheetOpen(false)
                              handleSelectCoin(coin.mint)
                            }}
                            style={[
                              styles.coinGridCard,
                              isSelected ? styles.coinGridCardActive : undefined,
                            ]}
                          >
                            <View style={styles.coinGridCardTop}>
                              <Text
                                style={[
                                  styles.coinGridSymbol,
                                  isSelected ? { color: SUNLIT_COLORS.accent } : undefined,
                                ]}
                                numberOfLines={1}
                              >
                                {formatTicker(coin.symbol)}
                              </Text>
                              {coin.priceUsd !== null ? (
                                <Text style={styles.coinGridPrice} numberOfLines={1}>
                                  {formatUsd(coin.priceUsd)}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={styles.coinGridName} numberOfLines={1}>
                              {coin.name}
                            </Text>
                          </SpringPressable>
                        )
                      })}
                      {row.length === 1 ? <View style={styles.coinGridSpacer} /> : null}
                    </View>
                  ))
                ) : (
                  <Text style={styles.emptySearchText}>
                    {remoteSearchLoading
                      ? 'Searching Solana pools...'
                      : 'No matching coins found. Paste a Solana mint or DEX link.'}
                  </Text>
                )}
              </ScrollView>
            </View>
          </View>
        </InteractiveLiquidSheet>

        {qrScannerOpen ? (
          <QrScannerModal
            visible={qrScannerOpen}
            onClose={() => setQrScannerOpen(false)}
            onMintDetected={(mint) => {
              setQrScannerOpen(false)
              setAnyCoinSheetOpen(false)
              setAnyCoinInput('')
              setAnyCoinError(null)
              handleSelectCoin(mint)
            }}
          />
        ) : null}

        {/* Wallet / Sample Portfolio Sheet */}
        <InteractiveLiquidSheet
          visible={walletSheetOpen}
          onClose={() => setWalletSheetOpen(false)}
          title="Choose Portfolio"
          subtitle="Connect your Seeker wallet, paste an address, or try a sample portfolio"
          testID="mirror-wallet-sheet"
        >
          <View style={styles.sheetContent}>
            {connectedAddress ? (
              <GlassPill
                testID="mirror-pick-connected"
                tone={activeWallet === connectedAddress ? 'accent' : 'neutral'}
                active={activeWallet === connectedAddress}
                onPress={() => selectWallet(connectedAddress)}
                style={styles.sheetOptionPill}
              >
                <Ionicons name="wallet-outline" size={16} color={SUNLIT_COLORS.safeFg} />
                <Text style={styles.sheetOptionText}>
                  Connected Wallet ({shortenAddress(connectedAddress)})
                </Text>
              </GlassPill>
            ) : (
              <SpringPressable
                testID="mirror-connect-seeker-btn"
                onPress={handleConnectWalletInSheet}
                style={styles.sheetConnectBtn}
              >
                <Ionicons name="flash-outline" size={16} color="#FFFFFF" />
                <Text style={styles.sheetConnectBtnText}>Connect Seeker Wallet</Text>
              </SpringPressable>
            )}

            <View style={styles.pasteBlock}>
              <Text style={styles.pasteLabel}>Paste Address or .skr</Text>
              <View style={styles.pasteRow}>
                <TextInput
                  testID="mirror-wallet-input"
                  value={walletInput}
                  onChangeText={setWalletInput}
                  placeholder="Paste Address or .skr"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.walletTextInput}
                />
                <SpringPressable
                  testID="mirror-wallet-submit"
                  onPress={handleApplyPastedWallet}
                  style={styles.pasteGoBtn}
                >
                  <Text style={styles.pasteGoText}>Go</Text>
                </SpringPressable>
              </View>
              {walletInputError ? (
                <Text selectable style={styles.errorText}>
                  {walletInputError}
                </Text>
              ) : null}
            </View>

            <View style={styles.presetSection}>
              <Text style={styles.pasteLabel}>Sample Portfolios</Text>
              <View style={styles.presetChipRow}>
                <GlassPill
                  testID="mirror-pick-demo"
                  tone={activeWallet === 'demo' ? 'accent' : 'neutral'}
                  active={activeWallet === 'demo'}
                  onPress={() => selectWallet('demo')}
                  style={styles.presetChip}
                >
                  <Text style={styles.presetChipText}>Active Trader</Text>
                </GlassPill>
                <GlassPill
                  testID="mirror-pick-degen"
                  tone={activeWallet === 'degen' ? 'accent' : 'neutral'}
                  active={activeWallet === 'degen'}
                  onPress={() => selectWallet('degen')}
                  style={styles.presetChip}
                >
                  <Text style={styles.presetChipText}>Meme Trader</Text>
                </GlassPill>
                <GlassPill
                  testID="mirror-pick-diamond"
                  tone={activeWallet === 'diamond' ? 'accent' : 'neutral'}
                  active={activeWallet === 'diamond'}
                  onPress={() => selectWallet('diamond')}
                  style={styles.presetChip}
                >
                  <Text style={styles.presetChipText}>SOL Holder</Text>
                </GlassPill>
              </View>
            </View>
          </View>
        </InteractiveLiquidSheet>

        {/* Pre-Trade Guard Sheet */}
        <PreTradeGuardSheet
          visible={guardSheetOpen}
          mint={selectedMint}
          symbol={activeSymbol}
          riskScore={activeRiskScore}
          onClose={() => setGuardSheetOpen(false)}
        />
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
    gap: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  screenOverline: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: SUNLIT_COLORS.textSecondary,
  },
  screenSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: SUNLIT_COLORS.textSecondary,
    marginTop: 2,
  },
  sgtHeaderPill: {
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 5,
  },
  sgtHeaderText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  coinStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  coinPill: {
    minHeight: 34,
    paddingHorizontal: 13,
    paddingVertical: 6,
    gap: 4,
  },
  coinPillText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  verdictCard: {
    gap: 12,
  },
  verdictLoadingBox: {
    minHeight: 110,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
  },
  retryPill: {
    minHeight: 34,
    paddingHorizontal: 14,
    gap: 5,
  },
  verdictTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  verdictPriceGroup: {
    gap: 2,
  },
  verdictTicker: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: SUNLIT_COLORS.textMuted,
  },
  priceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  livePriceText: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  liveChangeText: {
    fontSize: 14,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  shortBadgePill: {
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  shortBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  sellVerdictHeadline: {
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: SUNLIT_COLORS.textPrimary,
  },
  bulletsStack: {
    gap: 6,
    paddingTop: 2,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  bulletText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  chartCard: {
    gap: 12,
  },
  sellActionStack: {
    gap: 8,
  },
  setAlarmPrimaryBtn: {
    minHeight: 46,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  setAlarmPrimaryText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    ...TABULAR_NUMS_STYLE,
  },
  sellSecondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tradeGuardBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pinWidgetPill: {
    minHeight: 42,
    paddingHorizontal: 13,
    gap: 5,
  },
  pastExitsHeader: {
    paddingTop: 8,
    gap: 2,
  },
  pastExitsOverline: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.0,
    color: SUNLIT_COLORS.textSecondary,
  },
  pastExitsSub: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
  },
  walletPill: {
    alignSelf: 'stretch',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 11,
  },
  walletPillText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  loadingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  pastVerdictCard: {
    alignItems: 'flex-start',
    gap: 6,
  },
  modeTagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  sampleDisclaimerText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: SUNLIT_COLORS.textMuted,
  },
  modeTag: {
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  modeTagText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: SUNLIT_COLORS.textSecondary,
  },
  verdictTitle: {
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  verdictCopy: {
    fontSize: 13,
    lineHeight: 19,
    color: SUNLIT_COLORS.textSecondary,
  },
  storyCard: {
    gap: 8,
  },
  storyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  storyOverline: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: SUNLIT_COLORS.textMuted,
  },
  storyBadgeText: {
    fontSize: 13,
    fontWeight: '800',
    ...TABULAR_NUMS_STYLE,
  },
  storyHeadline: {
    fontSize: 16,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  storyBody: {
    fontSize: 13,
    lineHeight: 19,
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  buyBackBtn: {
    marginTop: 4,
    backgroundColor: SUNLIT_COLORS.accent,
    borderRadius: GLASS_RADII.pill,
    paddingVertical: 11,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  buyBackBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    ...TABULAR_NUMS_STYLE,
  },
  chartToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  chartToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  benchmarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  benchmarkLabel: {
    width: 108,
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  benchmarkTrack: {
    flex: 1,
    height: 10,
    borderRadius: 5,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    overflow: 'hidden',
  },
  benchmarkFillActual: {
    height: '100%',
    borderRadius: 5,
    backgroundColor: SUNLIT_COLORS.accent,
  },
  benchmarkFillSol: {
    height: '100%',
    borderRadius: 5,
    backgroundColor: SUNLIT_COLORS.safe,
  },
  benchmarkValue: {
    width: 72,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  benchmarkFootnote: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
    paddingTop: 2,
  },
  sealCaption: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
    textAlign: 'center',
  },
  actionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryActionBtn: {
    flex: 1.2,
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.textPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  primaryActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryActionPill: {
    minHeight: 44,
    gap: 5,
    paddingHorizontal: 14,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  feedbackCard: {
    gap: 6,
  },
  feedbackTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  feedbackBody: {
    fontSize: 12,
    color: SUNLIT_COLORS.textSecondary,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingTop: 4,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
    textAlign: 'center',
  },
  airdropBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  faucetPill: {
    alignSelf: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  airdropBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  disabled: {
    opacity: 0.5,
  },
  offscreenHost: {
    position: 'absolute',
    left: -9999,
    top: 0,
    opacity: 0,
  },
  sheetContent: {
    gap: 12,
  },
  presetSection: {
    gap: 8,
    paddingTop: 4,
  },
  presetChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  sheetOptionPill: {
    justifyContent: 'flex-start',
    gap: 8,
    paddingVertical: 12,
  },
  sheetOptionText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  sheetConnectBtn: {
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sheetConnectBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pasteBlock: {
    gap: 8,
    paddingTop: 4,
  },
  pasteLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  pasteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  walletTextInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    fontSize: 13,
    color: SUNLIT_COLORS.textPrimary,
  },
  pasteGoBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderCurve: 'continuous',
    backgroundColor: SUNLIT_COLORS.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pasteGoText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  scanQrBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  scanQrText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  instantMintBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.28)',
    backgroundColor: SUNLIT_COLORS.safeBg,
  },
  instantMintInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  instantMintText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  instantSelectBadge: {
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safe,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  instantSelectBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  gridHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  coinGridScroll: {
    maxHeight: 270,
  },
  coinGridContent: {
    gap: 8,
    paddingBottom: 6,
  },
  coinGridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  coinGridCard: {
    flex: 1,
    borderRadius: 14,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 2,
  },
  coinGridCardActive: {
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  coinGridCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  coinGridSymbol: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  coinGridPrice: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  coinGridName: {
    fontSize: 11,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
  },
  coinGridSpacer: {
    flex: 1,
  },
  emptySearchText: {
    fontSize: 12,
    fontWeight: '500',
    color: SUNLIT_COLORS.textMuted,
    paddingVertical: 14,
    textAlign: 'center',
  },
})
