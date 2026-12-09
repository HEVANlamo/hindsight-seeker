import { Ionicons } from '@expo/vector-icons'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  extractSolanaMintFromInput,
  formatTicker,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type AlertCondition,
  type AlertMetric,
  type AlertRule,
  type AlertsListResponse,
  type SeekerVerifyResponse,
  type SolanaCluster,
  type TokenAuditResponse,
  type TokenSearchItem,
} from '@tapcheck/shared'
import * as WebBrowser from 'expo-web-browser'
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
import Svg, { Circle, Line, Path } from 'react-native-svg'
import { AlarmProgressRail } from '@/src/components/AlarmProgressRail'
import { CoinGeckoAttribution } from '@/src/components/CoinGeckoAttribution'
import { AmbientBackdrop, GlassCard, GlassPill } from '@/src/components/GlassSurface'
import { InteractiveLiquidSheet } from '@/src/components/InteractiveLiquidSheet'
import {
  LiquidSegmentedControl,
  type LiquidSegmentOption,
} from '@/src/components/LiquidSegmentedControl'
import { PreTradeGuardSheet } from '@/src/components/PreTradeGuardSheet'
import { QrScannerModal } from '@/src/components/QrScannerModal'
import { SpringPressable } from '@/src/components/SpringPressable'
import { filterPopularCoins, POPULAR_SOLANA_COINS } from '@/src/constants/popularCoins'
import { apiClient, isApiError } from '@/src/services/apiClient'
import { getCachedTokenAudit, saveCachedTokenAudit } from '@/src/services/auditCache'
import { triggerSuccessHaptic } from '@/src/services/haptics'
import {
  ensureNotificationPermissions,
  triggerLocalAlertNotification,
} from '@/src/services/notifications'
import {
  isDevnetFaucetFallbackError,
  requestDevnetAirdropSol,
  SOLANA_FAUCET_URL,
} from '@/src/services/solanaTx'
import { isWalletCancelledError, useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatUsd,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import { syncAlarmsToWidget } from '@/src/widget/widgetStorage'

const CLUSTER_OPTIONS: readonly LiquidSegmentOption<SolanaCluster>[] = [
  { value: 'devnet', label: 'Devnet', testID: 'watch-cluster-devnet' },
  { value: 'mainnet-beta', label: 'Mainnet', testID: 'watch-cluster-mainnet' },
]

const CONDITION_OPTIONS: readonly LiquidSegmentOption<AlertCondition>[] = [
  { value: 'below', label: 'Drops Below', testID: 'watch-cond-below' },
  { value: 'above', label: 'Rises Above', testID: 'watch-cond-above' },
]

export interface WatchPrefillAlert {
  mint: string
  symbol: string
  targetPriceUsd?: number
  condition?: AlertCondition
  nonce: number | string
}

export interface WatchScreenProps {
  prefillAlert?: WatchPrefillAlert | null
  onAlertsCountChange?: (count: number) => void
  onVerificationUpdate?: (verification: SeekerVerifyResponse | null) => void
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

function EmptyAlarmHorizonGraphic() {
  return (
    <View testID="watch-empty-bell-svg" style={styles.emptyGraphicWrap}>
      <Svg width={92} height={64} viewBox="0 0 92 64">
        <Line
          x1={10}
          y1={50}
          x2={82}
          y2={50}
          stroke={SUNLIT_COLORS.border}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Path
          d="M14 44 C26 44, 30 34, 46 34 C62 34, 66 44, 78 44"
          fill="none"
          stroke={SUNLIT_COLORS.accent}
          strokeOpacity={0.32}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Path
          d="M46 11 V14"
          stroke={SUNLIT_COLORS.accent}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <Path
          d="M46 14 C39.5 14, 35.5 18.6, 35.5 25.2 V33.8 L32 39 H60 L56.5 33.8 V25.2 C56.5 18.6, 52.5 14, 46 14 Z"
          fill={SUNLIT_COLORS.accentBg}
          stroke={SUNLIT_COLORS.accent}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        <Path
          d="M41.5 41.5 C42.3 44.3, 44 45.8, 46 45.8 C48 45.8, 49.7 44.3, 50.5 41.5"
          fill="none"
          stroke={SUNLIT_COLORS.accent}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Circle cx={68} cy={18} r={4} fill={SUNLIT_COLORS.safe} />
      </Svg>
    </View>
  )
}

export function WatchScreen({
  prefillAlert,
  onAlertsCountChange,
  onVerificationUpdate,
}: WatchScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()

  const activeWallet = wallet.account ? String(wallet.account.address) : SAMPLE_MINTS.SOL

  const [alertsList, setAlertsList] = useState<AlertsListResponse | null>(null)
  const [alertsLoading, setAlertsLoading] = useState(true)
  const [alertsError, setAlertsError] = useState<string | null>(null)

  const [priceByMint, setPriceByMint] = useState<Record<string, number>>({})
  const [riskByMint, setRiskByMint] = useState<Record<string, number>>({})
  const priceByMintRef = useRef<Record<string, number>>({})
  const hydratedMintsRef = useRef<Set<string>>(new Set())
  const triggeredAlertKeysRef = useRef<Set<string>>(new Set())

  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const [coinSearchQuery, setCoinSearchQuery] = useState('')
  const [remoteSearchItems, setRemoteSearchItems] = useState<TokenSearchItem[]>([])
  const [remoteSearchBusy, setRemoteSearchBusy] = useState(false)
  const [qrScannerOpen, setQrScannerOpen] = useState(false)
  const [formMint, setFormMint] = useState<string>(SAMPLE_MINTS.JUP)
  const [formSymbol, setFormSymbol] = useState<string>('JUP')
  const [formMetric, setFormMetric] = useState<AlertMetric>('price_usd')
  const [formCondition, setFormCondition] = useState<AlertCondition>('above')
  const [formThreshold, setFormThreshold] = useState<string>('')
  const [createBusy, setCreateBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [starterBusy, setStarterBusy] = useState<'tp' | 'dip' | null>(null)
  const [starterNotice, setStarterNotice] = useState<string | null>(null)

  const [guardSheetOpen, setGuardSheetOpen] = useState(false)
  const [guardTarget, setGuardTarget] = useState<{ mint: string; symbol: string }>({
    mint: SAMPLE_MINTS.JUP,
    symbol: 'JUP',
  })

  const [pushNotice, setPushNotice] = useState<string | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [verification, setVerification] = useState<SeekerVerifyResponse | null>(null)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [airdropBusy, setAirdropBusy] = useState(false)
  const [airdropNotice, setAirdropNotice] = useState<string | null>(null)
  const [faucetCopiedAddress, setFaucetCopiedAddress] = useState<string | null>(null)

  const [prevPrefillNonce, setPrevPrefillNonce] = useState<string | number | null>(null)
  if (prefillAlert && prefillAlert.nonce !== prevPrefillNonce) {
    setPrevPrefillNonce(prefillAlert.nonce)
    setCoinSearchQuery('')
    setRemoteSearchItems([])
    setRemoteSearchBusy(false)
    setFormMint(prefillAlert.mint)
    setFormSymbol(prefillAlert.symbol || prefillAlert.mint.slice(0, 6))
    setFormMetric('price_usd')
    setFormCondition(prefillAlert.condition ?? 'below')
    if (typeof prefillAlert.targetPriceUsd === 'number' && prefillAlert.targetPriceUsd > 0) {
      setFormThreshold(String(Number(prefillAlert.targetPriceUsd.toFixed(4))))
    }
    setCreateSheetOpen(true)
  }

  useEffect(() => {
    priceByMintRef.current = priceByMint
  }, [priceByMint])

  const hydrateMintPrice = useCallback(async (mint: string): Promise<number | null> => {
    if (!isValidSolanaAddress(mint)) {
      return null
    }
    const cached = await getCachedTokenAudit(mint).catch(() => null)
    const cachedPrice = extractSpotPrice(cached?.audit)
    if (cached?.audit && cachedPrice !== null) {
      priceByMintRef.current = { ...priceByMintRef.current, [mint]: cachedPrice }
      setPriceByMint((prev) => ({ ...prev, [mint]: cachedPrice }))
      setRiskByMint((prev) => ({ ...prev, [mint]: cached.audit.riskScore.totalScore }))
    }

    try {
      const fresh = await apiClient.getTokenAudit(mint)
      const freshPrice = extractSpotPrice(fresh)
      if (freshPrice !== null) {
        priceByMintRef.current = { ...priceByMintRef.current, [mint]: freshPrice }
        setPriceByMint((prev) => ({ ...prev, [mint]: freshPrice }))
      }
      setRiskByMint((prev) => ({ ...prev, [mint]: fresh.riskScore.totalScore }))
      void saveCachedTokenAudit(fresh)
      return freshPrice ?? cachedPrice
    } catch {
      return cachedPrice
    }
  }, [])

  const refreshAlerts = useCallback(
    async (targetWallet: string) => {
      setAlertsLoading(true)
      setAlertsError(null)
      try {
        const res = await apiClient.listAlerts(targetWallet)
        setAlertsList(res)
        onAlertsCountChange?.(res.rules.length)
        await syncAlarmsToWidget(res.rules, priceByMintRef.current)
      } catch (err) {
        setAlertsError(err instanceof Error ? err.message : 'Unable to load alarms.')
      } finally {
        setAlertsLoading(false)
      }
    },
    [onAlertsCountChange],
  )

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void refreshAlerts(activeWallet)
      }
    })
    return () => {
      cancelled = true
    }
  }, [activeWallet, refreshAlerts])

  const rules = useMemo(() => alertsList?.rules ?? [], [alertsList?.rules])

  useEffect(() => {
    let cancelled = false
    const mintsToHydrate = new Set<string>([SAMPLE_MINTS.JUP])
    for (const rule of rules) {
      mintsToHydrate.add(rule.mint)
    }
    if (prefillAlert?.mint) {
      mintsToHydrate.add(prefillAlert.mint)
    }

    void Promise.resolve().then(async () => {
      if (cancelled) return
      const pendingRuleMints: Promise<number | null>[] = []
      for (const mint of mintsToHydrate) {
        if (isValidSolanaAddress(mint) && !hydratedMintsRef.current.has(mint)) {
          hydratedMintsRef.current.add(mint)
          const pending = hydrateMintPrice(mint)
          if (rules.some((rule) => rule.mint === mint)) {
            pendingRuleMints.push(pending)
          }
        }
      }
      if (pendingRuleMints.length > 0) {
        const resolved = await Promise.all(pendingRuleMints)
        if (!cancelled && resolved.some((price) => price !== null)) {
          await syncAlarmsToWidget(rules, priceByMintRef.current)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [hydrateMintPrice, prefillAlert?.mint, rules])

  // Foreground live alarm price refresher (45s interval while rules exist)
  useEffect(() => {
    if (rules.length === 0) {
      return
    }
    let cancelled = false
    const uniqueRuleMints = Array.from(
      new Set(rules.map((r) => r.mint).filter((m) => isValidSolanaAddress(m))),
    )

    const refreshRulePrices = async () => {
      if (cancelled) return
      const nextPrices: Record<string, number> = { ...priceByMintRef.current }
      let updated = false
      for (const mint of uniqueRuleMints) {
        if (cancelled) return
        const fresh = await hydrateMintPrice(mint)
        if (fresh !== null) {
          nextPrices[mint] = fresh
          updated = true
        }
      }
      if (!cancelled && updated) {
        void syncAlarmsToWidget(rules, nextPrices)
      }
    }

    const timer = setInterval(() => {
      void refreshRulePrices()
    }, 45_000)

    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [hydrateMintPrice, rules])

  // Foreground Live Alarm Evaluator: fire one local notification per threshold crossing
  useEffect(() => {
    for (const rule of rules) {
      if (rule.metric !== 'price_usd' || (rule as { active?: boolean }).active === false) {
        continue
      }
      const livePrice = priceByMint[rule.mint]
      if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
        continue
      }
      const isHit =
        rule.condition === 'above' ? livePrice >= rule.threshold : livePrice <= rule.threshold
      const triggerKey = `${rule.id}:${rule.threshold}`
      if (isHit && !triggeredAlertKeysRef.current.has(triggerKey)) {
        triggeredAlertKeysRef.current.add(triggerKey)
        const ticker = formatTicker(rule.symbol?.trim() || shortenAddress(rule.mint, 4))
        void triggerLocalAlertNotification({
          mint: rule.mint,
          symbol: rule.symbol ?? ticker,
          title: `Hindsight Alarm Hit: ${ticker}`,
          body: `Hindsight Alarm Hit: ${ticker} crossed ${formatUsd(rule.threshold)}!`,
        })
      }
    }
  }, [priceByMint, rules])

  // Debounced live coin search inside Custom Target sheet
  useEffect(() => {
    if (!createSheetOpen) {
      return
    }
    const trimmed = coinSearchQuery.trim()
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
          if (cancelled) return
          setRemoteSearchItems(res.items)
          const updates: Record<string, number> = {}
          for (const item of res.items) {
            if (typeof item.priceUsd === 'number' && Number.isFinite(item.priceUsd) && item.priceUsd > 0) {
              updates[item.mint] = item.priceUsd
            }
          }
          if (Object.keys(updates).length > 0) {
            priceByMintRef.current = { ...priceByMintRef.current, ...updates }
            setPriceByMint((prev) => ({ ...prev, ...updates }))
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
    }, 320)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [coinSearchQuery, createSheetOpen])

  const createStarterAlarm = async (kind: 'tp' | 'dip') => {
    if (starterBusy) return
    setStarterBusy(kind)
    setStarterNotice(null)
    try {
      let jupPrice: number | null = priceByMint[SAMPLE_MINTS.JUP] ?? null
      if (!jupPrice) {
        jupPrice = await hydrateMintPrice(SAMPLE_MINTS.JUP)
      }
      if (!jupPrice || jupPrice <= 0) {
        setStarterNotice('Live $JUP price unavailable — use Custom Target below.')
        return
      }
      const multiplier = kind === 'tp' ? 1.1 : 0.92
      const condition: AlertCondition = kind === 'tp' ? 'above' : 'below'
      const threshold = Number((jupPrice * multiplier).toPrecision(5))

      const created = await apiClient.createAlert({
        walletAddress: activeWallet,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition,
        threshold,
      })
      setAlertsList(created.list)
      onAlertsCountChange?.(created.list.rules.length)
      const nextPriceMap = { ...priceByMintRef.current, [SAMPLE_MINTS.JUP]: jupPrice }
      await syncAlarmsToWidget(created.list.rules, nextPriceMap)
      setStarterNotice(
        `${kind === 'tp' ? 'Take Profit' : 'Buy-Back Dip'} alarm set for $JUP at ${formatUsd(threshold)}.`,
      )
      void triggerSuccessHaptic()
    } catch (err) {
      if (isApiError(err) && err.kind === 'ALERT_LIMIT_REACHED') {
        setStarterNotice(
          'Free tier allows up to 3 active alarms. Verify Seeker SGT for unlimited.',
        )
      } else {
        setStarterNotice(err instanceof Error ? err.message : 'Unable to create alarm.')
      }
    } finally {
      setStarterBusy(null)
    }
  }

  const handleCreateAlert = async () => {
    const extracted = extractSolanaMintFromInput(formMint) ?? formMint.trim()
    const threshold = Number(formThreshold.trim())
    if (!isValidSolanaAddress(extracted)) {
      setFormError('Enter a valid Solana token mint address.')
      return
    }
    if (!Number.isFinite(threshold) || threshold <= 0) {
      setFormError('Enter a positive USD target price.')
      return
    }

    setCreateBusy(true)
    setFormError(null)
    try {
      const created = await apiClient.createAlert({
        walletAddress: activeWallet,
        mint: extracted,
        symbol: formSymbol.trim() || undefined,
        metric: formMetric,
        condition: formCondition,
        threshold,
      })
      setAlertsList(created.list)
      onAlertsCountChange?.(created.list.rules.length)
      setCreateSheetOpen(false)
      const nextPriceMap = { ...priceByMintRef.current }
      void syncAlarmsToWidget(created.list.rules, nextPriceMap).then(() =>
        hydrateMintPrice(extracted).then((fresh) => {
          if (fresh !== null) {
            return syncAlarmsToWidget(created.list.rules, {
              ...priceByMintRef.current,
              [extracted]: fresh,
            })
          }
          return undefined
        }),
      )
      void triggerSuccessHaptic()
    } catch (err) {
      if (isApiError(err) && err.kind === 'ALERT_LIMIT_REACHED') {
        setFormError('Free tier allows up to 3 active alarms. Verify Seeker SGT for unlimited.')
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to create alarm.')
      }
    } finally {
      setCreateBusy(false)
    }
  }

  const handleDeleteAlert = async (ruleId: string) => {
    try {
      await apiClient.deleteAlert(ruleId, activeWallet)
      await refreshAlerts(activeWallet)
    } catch {
      // Ignore transient delete errors
    }
  }

  const handleTestPush = async (targetRule?: AlertRule) => {
    setPushNotice(null)
    const granted = await ensureNotificationPermissions()
    if (!granted) {
      setPushNotice('Enable notifications in Android Settings to test alarm push notifications.')
      return
    }
    const rule = targetRule ?? rules[0]
    const mint = rule?.mint ?? SAMPLE_MINTS.JUP
    const sym = rule?.symbol ?? 'JUP'
    const ticker = formatTicker(sym)
    const ruleCondition: AlertCondition = rule?.condition ?? 'above'
    const targetLabel = rule ? formatUsd(rule.threshold) : '$0.52'
    const livePrice = priceByMint[mint] ?? null
    const nowLabel = livePrice !== null ? formatUsd(livePrice) : '--'
    await triggerLocalAlertNotification({
      mint,
      symbol: sym,
      title: `[Test Preview] ${ticker} Alarm`,
      body: `Preview only — real alert fires when ${ticker} ${ruleCondition === 'above' ? 'rises above' : 'drops below'} ${targetLabel} (Now: ${nowLabel}).`,
      delaySeconds: 1,
    })
    setPushNotice(`Scheduled local alarm push for ${ticker}.`)
  }

  const handleOpenCustomSheet = () => {
    const jupPrice = priceByMint[SAMPLE_MINTS.JUP]
    setCoinSearchQuery('')
    setRemoteSearchItems([])
    setRemoteSearchBusy(false)
    setFormMint(SAMPLE_MINTS.JUP)
    setFormSymbol('JUP')
    setFormCondition('above')
    setFormThreshold(jupPrice ? String(Number((jupPrice * 1.1).toFixed(4))) : '')
    setFormError(null)
    setCreateSheetOpen(true)
  }

  const handleSearchQueryChange = (text: string) => {
    setCoinSearchQuery(text)
    const trimmed = text.trim()
    if (trimmed.length < 2) {
      setRemoteSearchItems([])
      setRemoteSearchBusy(false)
    }
    const extracted = extractSolanaMintFromInput(trimmed)
    if (extracted && isValidSolanaAddress(extracted)) {
      setFormMint(extracted)
      setFormError(null)
      const popularMatch = POPULAR_SOLANA_COINS.find((c) => c.mint === extracted)
      if (popularMatch) {
        setFormSymbol(popularMatch.symbol)
      }
      void hydrateMintPrice(extracted)
    }
  }

  const handleSelectGridCoin = (coin: {
    mint: string
    symbol: string
    priceUsd: number | null
  }) => {
    setFormMint(coin.mint)
    setFormSymbol(coin.symbol)
    setFormError(null)
    const mult = formCondition === 'above' ? 1.1 : 0.92
    if (coin.priceUsd && coin.priceUsd > 0) {
      priceByMintRef.current = { ...priceByMintRef.current, [coin.mint]: coin.priceUsd }
      setPriceByMint((prev) => ({ ...prev, [coin.mint]: coin.priceUsd! }))
      setFormThreshold(String(Number((coin.priceUsd * mult).toPrecision(5))))
      return
    }
    void hydrateMintPrice(coin.mint).then((fetchedPrice) => {
      if (fetchedPrice && fetchedPrice > 0) {
        setFormThreshold(String(Number((fetchedPrice * mult).toPrecision(5))))
      }
    })
  }

  const normalizedFormMint = extractSolanaMintFromInput(formMint) ?? formMint.trim()
  const selectedCoinLivePrice =
    isValidSolanaAddress(normalizedFormMint) ? (priceByMint[normalizedFormMint] ?? null) : null

  const applyTargetPreset = (multiplier: number, condition: AlertCondition) => {
    setFormCondition(condition)
    if (selectedCoinLivePrice && selectedCoinLivePrice > 0) {
      setFormThreshold(String(Number((selectedCoinLivePrice * multiplier).toPrecision(5))))
      setFormError(null)
      return
    }
    if (isValidSolanaAddress(normalizedFormMint)) {
      void hydrateMintPrice(normalizedFormMint).then((live) => {
        if (live && live > 0) {
          setFormThreshold(String(Number((live * multiplier).toPrecision(5))))
          setFormError(null)
        }
      })
    }
  }

  const coinGridItems = useMemo(() => {
    const localMatches = filterPopularCoins(coinSearchQuery)
    const byMint = new Map<
      string,
      { mint: string; symbol: string; name: string; priceUsd: number | null }
    >()
    for (const coin of localMatches) {
      byMint.set(coin.mint, {
        mint: coin.mint,
        symbol: coin.symbol,
        name: coin.name,
        priceUsd: priceByMint[coin.mint] ?? null,
      })
    }
    if (coinSearchQuery.trim().length >= 2) {
      for (const item of remoteSearchItems) {
        const existing = byMint.get(item.mint)
        if (!existing) {
          byMint.set(item.mint, {
            mint: item.mint,
            symbol: item.symbol,
            name: item.name,
            priceUsd: item.priceUsd ?? priceByMint[item.mint] ?? null,
          })
        } else if (item.priceUsd && !existing.priceUsd) {
          byMint.set(item.mint, { ...existing, priceUsd: item.priceUsd })
        }
      }
    }
    return Array.from(byMint.values()).slice(0, 16)
  }, [coinSearchQuery, priceByMint, remoteSearchItems])

  const handleConnectWallet = async () => {
    setConnectError(null)
    try {
      await wallet.connect()
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        setConnectError(err instanceof Error ? err.message : 'Unable to connect wallet.')
      }
    }
  }

  const handleVerifySeekerSgt = async () => {
    if (verifyBusy) return
    setVerifyBusy(true)
    setVerifyError(null)
    try {
      if (!wallet.connected) {
        await wallet.connect()
      }
      const noncePayload = await apiClient.requestSeekerNonce()
      const siwsOut = await wallet.signIn({
        ...noncePayload,
        ...(wallet.account?.address ? { address: String(wallet.account.address) } : {}),
      })
      const verified = await apiClient.verifySeekerWallet({
        address: siwsOut.address,
        nonce: noncePayload.nonce,
        signature: siwsOut.signature,
        signedMessage: siwsOut.signedMessage,
      })
      setVerification(verified)
      onVerificationUpdate?.(verified)
      if (verified.verified) {
        void triggerSuccessHaptic()
      }
    } catch (err) {
      if (!isWalletCancelledError(err)) {
        setVerifyError(err instanceof Error ? err.message : 'Seeker SGT verification failed.')
      }
    } finally {
      setVerifyBusy(false)
    }
  }

  const handleAirdrop = async () => {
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

  const isSgtVerified = Boolean(verification?.verified)
  const jupLivePrice = priceByMint[SAMPLE_MINTS.JUP] ?? null

  return (
    <AmbientBackdrop>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView
          testID="watch-screen"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 104 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headerBlock}>
            <Text style={styles.overline}>ALARMS</Text>
            <Text style={styles.titleText}>Exit &amp; Price Alarms</Text>
            <Text style={styles.headerSubtitle}>
              Get notified the moment your sell or buy-back target hits.
            </Text>
          </View>

          {/* Active Alarms Card */}
          <GlassCard variant="elevated" style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Active Alarms ({rules.length})</Text>
              {rules.length > 0 ? (
                <GlassPill
                  testID="watch-open-create-btn"
                  tone="accent"
                  active
                  onPress={handleOpenCustomSheet}
                  style={styles.smallPill}
                >
                  <Ionicons name="add" size={14} color={SUNLIT_COLORS.accent} />
                  <Text style={[styles.smallPillText, { color: SUNLIT_COLORS.accent }]}>
                    Custom Target
                  </Text>
                </GlassPill>
              ) : null}
            </View>

            {pushNotice ? (
              <Text selectable testID="watch-push-notice" style={styles.noticeText}>
                {pushNotice}
              </Text>
            ) : null}

            {starterNotice ? (
              <Text selectable testID="watch-starter-notice" style={styles.noticeText}>
                {starterNotice}
              </Text>
            ) : null}

            {alertsLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                <Text style={styles.loadingText}>Loading your exit &amp; buy-back alarms...</Text>
              </View>
            ) : alertsError ? (
              <Text selectable style={styles.errorText}>
                {alertsError}
              </Text>
            ) : rules.length === 0 ? (
              <View testID="watch-empty-state" style={styles.emptyState}>
                <EmptyAlarmHorizonGraphic />
                <Text style={styles.emptyTitle}>No Active Alarms Yet</Text>
                <Text style={styles.emptyCopy}>
                  Start with a one-tap alarm on $JUP or set a custom target on any Solana coin.
                </Text>

                <View style={styles.starterStack}>
                  <SpringPressable
                    testID="watch-starter-tp-btn"
                    haptic
                    disabled={starterBusy !== null}
                    onPress={() => void createStarterAlarm('tp')}
                    style={[
                      styles.starterTpBtn,
                      starterBusy !== null ? styles.disabled : undefined,
                    ]}
                  >
                    {starterBusy === 'tp' ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="trending-up" size={16} color="#FFFFFF" />
                    )}
                    <Text style={styles.starterPrimaryText}>
                      {jupLivePrice
                        ? `+ Take Profit (+10% on $JUP · ${formatUsd(jupLivePrice * 1.1)})`
                        : '+ Take Profit (+10% on $JUP)'}
                    </Text>
                  </SpringPressable>

                  <SpringPressable
                    testID="watch-starter-dip-btn"
                    haptic
                    disabled={starterBusy !== null}
                    onPress={() => void createStarterAlarm('dip')}
                    style={[
                      styles.starterDipBtn,
                      starterBusy !== null ? styles.disabled : undefined,
                    ]}
                  >
                    {starterBusy === 'dip' ? (
                      <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
                    ) : (
                      <Ionicons name="trending-down" size={16} color={SUNLIT_COLORS.accent} />
                    )}
                    <Text style={styles.starterDipText}>
                      {jupLivePrice
                        ? `+ Buy-Back Dip (-8% on $JUP · ${formatUsd(jupLivePrice * 0.92)})`
                        : '+ Buy-Back Dip (-8% on $JUP)'}
                    </Text>
                  </SpringPressable>

                  <GlassPill
                    testID="watch-open-create-btn"
                    frosted
                    onPress={handleOpenCustomSheet}
                    style={styles.customTargetBtn}
                  >
                    <Ionicons name="options-outline" size={15} color={SUNLIT_COLORS.textPrimary} />
                    <Text style={styles.smallPillText}>Custom Target</Text>
                  </GlassPill>
                </View>
              </View>
            ) : (
              <View style={styles.rulesList}>
                {rules.map((rule) => {
                  const livePrice = priceByMint[rule.mint] ?? null
                  const isHit =
                    rule.metric === 'price_usd' &&
                    (rule as { active?: boolean }).active !== false &&
                    livePrice !== null &&
                    Number.isFinite(livePrice) &&
                    livePrice > 0 &&
                    (rule.condition === 'above'
                      ? livePrice >= rule.threshold
                      : livePrice <= rule.threshold)

                  return (
                    <AlarmProgressRail
                      key={rule.id}
                      testID={`watch-rule-${rule.id}`}
                      rule={rule}
                      currentPriceUsd={livePrice}
                      triggered={isHit}
                      onOpenTradeGuard={(targetRule) => {
                        setGuardTarget({
                          mint: targetRule.mint,
                          symbol: targetRule.symbol || shortenAddress(targetRule.mint, 4),
                        })
                        setGuardSheetOpen(true)
                      }}
                      onTestPush={(targetRule) => void handleTestPush(targetRule)}
                      onDelete={(ruleId) => void handleDeleteAlert(ruleId)}
                    />
                  )
                })}
              </View>
            )}
          </GlassCard>

          {/* Seeker Identity & Cluster Controls */}
          <GlassCard style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Seeker Wallet &amp; Network</Text>

            <LiquidSegmentedControl
              testID="watch-cluster-control"
              options={CLUSTER_OPTIONS}
              value={wallet.cluster}
              onChange={(nextCluster) => wallet.setCluster(nextCluster)}
            />

            <View style={styles.walletActions}>
              {wallet.connected && wallet.account ? (
                <View style={styles.connectedRow}>
                  <View style={styles.connectedInfo}>
                    <Text style={styles.connectedLabel}>Connected</Text>
                    <Text selectable style={styles.connectedAddress}>
                      {shortenAddress(String(wallet.account.address), 6)}
                    </Text>
                  </View>
                  <GlassPill
                    testID="watch-disconnect-btn"
                    onPress={() => void wallet.disconnect()}
                    style={styles.smallPill}
                  >
                    <Text style={styles.smallPillText}>Disconnect</Text>
                  </GlassPill>
                </View>
              ) : (
                <SpringPressable
                  testID="watch-connect-wallet-btn"
                  disabled={wallet.isConnecting}
                  onPress={handleConnectWallet}
                  style={styles.connectBtn}
                >
                  <Ionicons name="wallet-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.connectBtnText}>
                    {wallet.isConnecting ? 'Connecting...' : 'Connect Seeker / MWA Wallet'}
                  </Text>
                </SpringPressable>
              )}

              {isSgtVerified && verification ? (
                <GlassPill
                  testID="watch-sgt-verified-badge"
                  tone="safe"
                  active
                  style={styles.verifiedBadge}
                >
                  <Ionicons name="shield-checkmark" size={16} color={SUNLIT_COLORS.safeFg} />
                  <Text style={styles.verifiedBadgeText}>
                    Seeker SGT Verified · {verification.tier} ({verification.skrBalance.toFixed(1)} SKR)
                  </Text>
                </GlassPill>
              ) : (
                <SpringPressable
                  testID="watch-verify-sgt-btn"
                  disabled={verifyBusy}
                  onPress={handleVerifySeekerSgt}
                  style={[styles.verifyBtn, verifyBusy ? styles.disabled : undefined]}
                >
                  {verifyBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="shield-checkmark-outline" size={16} color="#FFFFFF" />
                  )}
                  <Text style={styles.connectBtnText}>Verify Seeker SGT (Single SIWS)</Text>
                </SpringPressable>
              )}

              <GlassPill
                testID="watch-airdrop-btn"
                disabled={airdropBusy}
                onPress={handleAirdrop}
                style={styles.airdropPill}
              >
                <Ionicons name="water-outline" size={15} color={SUNLIT_COLORS.accent} />
                <Text style={[styles.smallPillText, { color: SUNLIT_COLORS.accent }]}>
                  {airdropBusy ? 'Requesting Devnet SOL...' : 'Get Free Devnet SOL'}
                </Text>
              </GlassPill>
            </View>

            {connectError ? (
              <Text selectable style={styles.errorText}>
                {connectError}
              </Text>
            ) : null}
            {verifyError ? (
              <Text selectable style={styles.errorText}>
                {verifyError}
              </Text>
            ) : null}
            {airdropNotice ? (
              <Text selectable style={styles.noticeText}>
                {airdropNotice}
              </Text>
            ) : null}
            {faucetCopiedAddress ? (
              <GlassPill
                testID="watch-open-faucet-btn"
                tone="accent"
                active
                frosted
                onPress={handleOpenWebFaucet}
                style={styles.airdropPill}
              >
                <Ionicons name="open-outline" size={14} color={SUNLIT_COLORS.accent} />
                <Text style={[styles.smallPillText, { color: SUNLIT_COLORS.accent }]}>
                  Open Solana Faucet (Address Copied)
                </Text>
              </GlassPill>
            ) : null}
          </GlassCard>

          <CoinGeckoAttribution />
        </ScrollView>

        <InteractiveLiquidSheet
          visible={createSheetOpen}
          onClose={() => setCreateSheetOpen(false)}
          title="Set Exit or Buy-Back Alarm"
          subtitle="Search any Solana coin or scan a QR to set your target"
          testID="watch-create-alert-sheet"
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetForm}
          >
            <View style={styles.searchBarRow}>
              <TextInput
                testID="watch-coin-search-input"
                value={coinSearchQuery}
                onChangeText={handleSearchQueryChange}
                placeholder="Search coin, ticker, or paste mint / DEX link"
                placeholderTextColor={SUNLIT_COLORS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.textInput, styles.searchFlexInput]}
              />
              <SpringPressable
                testID="watch-scan-qr-btn"
                accessibilityRole="button"
                accessibilityLabel="Scan token QR code"
                onPress={() => setQrScannerOpen(true)}
                style={styles.scanQrBtn}
              >
                <Ionicons name="qr-code-outline" size={16} color={SUNLIT_COLORS.accent} />
                <Text style={styles.scanQrText}>Scan QR</Text>
              </SpringPressable>
            </View>

            <View style={styles.gridHeaderRow}>
              <Text style={styles.fieldLabel}>
                {coinSearchQuery.trim().length > 0 ? 'Matching Coins' : 'Popular Solana Coins'}
              </Text>
              {remoteSearchBusy ? (
                <ActivityIndicator size="small" color={SUNLIT_COLORS.accent} />
              ) : null}
            </View>

            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.coinGridScroll}
              contentContainerStyle={styles.coinGrid}
            >
              {coinGridItems.map((coin) => {
                const selected = normalizedFormMint === coin.mint
                return (
                  <SpringPressable
                    key={coin.mint}
                    testID={`watch-coin-pick-${coin.symbol}`}
                    onPress={() => handleSelectGridCoin(coin)}
                    style={[
                      styles.coinTile,
                      selected ? styles.coinTileSelected : undefined,
                    ]}
                  >
                    <View style={styles.coinTileTop}>
                      <Text style={styles.coinTileSymbol} numberOfLines={1}>
                        {formatTicker(coin.symbol)}
                      </Text>
                      {coin.priceUsd !== null ? (
                        <Text style={styles.coinTilePrice} numberOfLines={1}>
                          {formatUsd(coin.priceUsd)}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.coinTileName} numberOfLines={1}>
                      {coin.name}
                    </Text>
                  </SpringPressable>
                )
              })}
              {coinGridItems.length === 0 ? (
                <Text style={styles.emptySearchText}>
                  {remoteSearchBusy
                    ? 'Searching Solana pools...'
                    : 'No matches — paste a mint address below.'}
                </Text>
              ) : null}
            </ScrollView>

            <View style={styles.twoCol}>
              <View style={styles.col}>
                <Text style={styles.fieldLabel}>Symbol</Text>
                <TextInput
                  testID="watch-alert-symbol-input"
                  value={formSymbol}
                  onChangeText={setFormSymbol}
                  placeholder="JUP"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.textInput}
                />
              </View>
              <View style={styles.col}>
                <Text style={styles.fieldLabel}>Target USD</Text>
                <TextInput
                  testID="watch-alert-threshold-input"
                  value={formThreshold}
                  onChangeText={setFormThreshold}
                  keyboardType="decimal-pad"
                  placeholder="1.50"
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.textInput}
                />
              </View>
            </View>

            <View style={styles.presetRow}>
              <GlassPill
                testID="watch-preset-plus10"
                tone="safe"
                frosted
                onPress={() => applyTargetPreset(1.1, 'above')}
                style={styles.presetPill}
              >
                <Text style={[styles.presetPillText, { color: SUNLIT_COLORS.safeFg }]}>
                  {selectedCoinLivePrice
                    ? `+10% · ${formatUsd(selectedCoinLivePrice * 1.1)}`
                    : '+10%'}
                </Text>
              </GlassPill>
              <GlassPill
                testID="watch-preset-plus25"
                tone="safe"
                frosted
                onPress={() => applyTargetPreset(1.25, 'above')}
                style={styles.presetPill}
              >
                <Text style={[styles.presetPillText, { color: SUNLIT_COLORS.safeFg }]}>
                  {selectedCoinLivePrice
                    ? `+25% · ${formatUsd(selectedCoinLivePrice * 1.25)}`
                    : '+25%'}
                </Text>
              </GlassPill>
              <GlassPill
                testID="watch-preset-dip8"
                tone="accent"
                frosted
                onPress={() => applyTargetPreset(0.92, 'below')}
                style={styles.presetPill}
              >
                <Text style={[styles.presetPillText, { color: SUNLIT_COLORS.accent }]}>
                  {selectedCoinLivePrice
                    ? `-8% Dip · ${formatUsd(selectedCoinLivePrice * 0.92)}`
                    : '-8% Dip'}
                </Text>
              </GlassPill>
            </View>

            <LiquidSegmentedControl
              options={CONDITION_OPTIONS}
              value={formCondition}
              onChange={setFormCondition}
            />

            <Text style={styles.fieldLabel}>Token Mint (Auto-filled / Advanced)</Text>
            <TextInput
              testID="watch-alert-mint-input"
              value={formMint}
              onChangeText={setFormMint}
              placeholder="Solana mint address"
              placeholderTextColor={SUNLIT_COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.textInput}
            />

            {formError ? (
              <Text selectable style={styles.errorText}>
                {formError}
              </Text>
            ) : null}

            <SpringPressable
              testID="watch-submit-alert-btn"
              disabled={createBusy}
              onPress={handleCreateAlert}
              style={[styles.connectBtn, createBusy ? styles.disabled : undefined]}
            >
              {createBusy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.connectBtnText}>Save Alarm</Text>
              )}
            </SpringPressable>
          </ScrollView>
        </InteractiveLiquidSheet>

        <QrScannerModal
          visible={qrScannerOpen}
          onClose={() => setQrScannerOpen(false)}
          onMintDetected={(detectedMint) => {
            setFormMint(detectedMint)
            setCoinSearchQuery(detectedMint)
            const popularMatch = POPULAR_SOLANA_COINS.find((c) => c.mint === detectedMint)
            if (popularMatch) {
              setFormSymbol(popularMatch.symbol)
            }
            setFormError(null)
            void hydrateMintPrice(detectedMint)
          }}
        />

        <PreTradeGuardSheet
          visible={guardSheetOpen}
          mint={guardTarget.mint}
          symbol={guardTarget.symbol}
          riskScore={riskByMint[guardTarget.mint] ?? 75}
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
  headerBlock: {
    gap: 3,
  },
  overline: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: SUNLIT_COLORS.textMuted,
  },
  titleText: {
    fontSize: 24,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  headerSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: SUNLIT_COLORS.textSecondary,
  },
  sectionCard: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  smallPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 4,
  },
  smallPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 22,
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 8,
    gap: 8,
  },
  emptyGraphicWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
  },
  emptyCopy: {
    fontSize: 13,
    lineHeight: 19,
    color: SUNLIT_COLORS.textSecondary,
    textAlign: 'center',
  },
  starterStack: {
    width: '100%',
    gap: 8,
    paddingTop: 6,
  },
  starterTpBtn: {
    minHeight: 46,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safe,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  starterPrimaryText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    ...TABULAR_NUMS_STYLE,
  },
  starterDipBtn: {
    minHeight: 46,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accentBg,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.34)',
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  starterDipText: {
    fontSize: 13,
    fontWeight: '800',
    color: SUNLIT_COLORS.accent,
    ...TABULAR_NUMS_STYLE,
  },
  customTargetBtn: {
    alignSelf: 'center',
    minHeight: 38,
    paddingHorizontal: 16,
    gap: 6,
  },
  rulesList: {
    gap: 10,
  },
  walletActions: {
    gap: 10,
  },
  connectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  connectedInfo: {
    gap: 2,
  },
  connectedLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textMuted,
  },
  connectedAddress: {
    fontSize: 14,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  connectBtn: {
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  verifyBtn: {
    minHeight: 44,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.textPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  connectBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  verifiedBadge: {
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
  },
  verifiedBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
  },
  airdropPill: {
    alignSelf: 'flex-start',
    gap: 6,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.safeFg,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.dangerFg,
  },
  disabled: {
    opacity: 0.5,
  },
  sheetForm: {
    gap: 10,
    paddingBottom: 8,
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchFlexInput: {
    flex: 1,
  },
  scanQrBtn: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 12,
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
  gridHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  coinGridScroll: {
    maxHeight: 168,
  },
  coinGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  coinTile: {
    width: '48%',
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  coinTileSelected: {
    borderColor: SUNLIT_COLORS.accent,
    backgroundColor: SUNLIT_COLORS.accentBg,
  },
  coinTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  coinTileSymbol: {
    fontSize: 12,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    flexShrink: 1,
  },
  coinTilePrice: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
    ...TABULAR_NUMS_STYLE,
  },
  coinTileName: {
    fontSize: 11,
    color: SUNLIT_COLORS.textMuted,
  },
  emptySearchText: {
    fontSize: 12,
    color: SUNLIT_COLORS.textMuted,
    paddingVertical: 8,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  presetPillText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textSecondary,
  },
  textInput: {
    minHeight: 42,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: SUNLIT_COLORS.elevated,
    paddingHorizontal: 12,
    fontSize: 13,
    color: SUNLIT_COLORS.textPrimary,
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
  },
  col: {
    flex: 1,
    gap: 6,
  },
})
