import { Ionicons } from '@expo/vector-icons'
import {
  extractSolanaMintFromInput,
  formatTicker,
  isValidSolanaAddress,
  SAMPLE_MINTS,
  type AlertCondition,
  type AlertMetric,
  type AlertRule,
  type AlertsListResponse,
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
  getAndRegisterExpoPushToken,
  triggerLocalAlertNotification,
} from '@/src/services/notifications'
import { useTapCheckWallet } from '@/src/services/walletAdapter'
import {
  formatUsd,
  GLASS_RADII,
  shortenAddress,
  SUNLIT_COLORS,
  TABULAR_NUMS_STYLE,
} from '@/src/theme/tokens'
import { syncAlarmsToWidget } from '@/src/widget/widgetStorage'

const CONDITION_OPTIONS: readonly LiquidSegmentOption<AlertCondition>[] = [
  { value: 'below', label: 'Below', testID: 'watch-cond-below' },
  { value: 'above', label: 'Above', testID: 'watch-cond-above' },
]

export type WatchAlertMetric = AlertMetric | 'drop_prob_24h' | 'drop_prob_4h'

const METRIC_OPTIONS: readonly LiquidSegmentOption<WatchAlertMetric>[] = [
  { value: 'price_usd', label: 'Price', testID: 'watch-metric-price' },
  { value: 'drop_prob_24h', label: '24h Risk', testID: 'watch-metric-drop24h' },
  { value: 'drop_prob_4h', label: '4h Crash', testID: 'watch-metric-drop4h' },
]

const RISK_THRESHOLD_PRESETS = [55, 65, 75] as const

function isRiskMetric(metric: string): metric is 'drop_prob_24h' | 'drop_prob_4h' {
  return metric === 'drop_prob_24h' || metric === 'drop_prob_4h'
}

function formatRiskRuleLabel(
  metric: 'drop_prob_24h' | 'drop_prob_4h',
  condition: AlertCondition,
  threshold: number,
): string {
  const horizon = metric === 'drop_prob_4h' ? '4h' : '24h'
  const op = condition === 'below' ? '<=' : '>='
  return `${horizon} Risk ${op} ${Math.round(threshold)}%`
}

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
}: WatchScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useTapCheckWallet()

  const activeWallet = wallet.account ? String(wallet.account.address) : SAMPLE_MINTS.SOL

  const [alertsList, setAlertsList] = useState<AlertsListResponse | null>(null)
  const [alertsLoading, setAlertsLoading] = useState(true)
  const [alertsError, setAlertsError] = useState<string | null>(null)

  const [priceByMint, setPriceByMint] = useState<Record<string, number>>({})
  const [dropProb24hByMint, setDropProb24hByMint] = useState<Record<string, number>>({})
  const [dropProb4hByMint, setDropProb4hByMint] = useState<Record<string, number>>({})
  const [riskByMint, setRiskByMint] = useState<Record<string, number>>({})
  const [decimalsByMint, setDecimalsByMint] = useState<Record<string, number | null>>({})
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
  const [formMetric, setFormMetric] = useState<WatchAlertMetric>('price_usd')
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

  const applyAuditSnapshot = useCallback((mint: string, audit: TokenAuditResponse | null | undefined) => {
    if (!audit) return
    setRiskByMint((prev) => ({ ...prev, [mint]: audit.riskScore.totalScore }))
    setDecimalsByMint((prev) => ({ ...prev, [mint]: audit.token?.decimals ?? null }))
    const forecast = audit.ensembleForecast?.available ? audit.ensembleForecast : null
    if (forecast) {
      if (typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)) {
        const drop24 = forecast.dropProb24hPct
        setDropProb24hByMint((prev) => ({ ...prev, [mint]: drop24 }))
      }
      if (typeof forecast.dropProb4hPct === 'number' && Number.isFinite(forecast.dropProb4hPct)) {
        const drop4 = forecast.dropProb4hPct
        setDropProb4hByMint((prev) => ({ ...prev, [mint]: drop4 }))
      }
    }
  }, [])

  const hydrateMintPrice = useCallback(async (mint: string): Promise<number | null> => {
    if (!isValidSolanaAddress(mint)) {
      return null
    }
    const cached = await getCachedTokenAudit(mint).catch(() => null)
    const cachedPrice = extractSpotPrice(cached?.audit)
    if (cached?.audit) {
      applyAuditSnapshot(mint, cached.audit)
      if (cachedPrice !== null) {
        priceByMintRef.current = { ...priceByMintRef.current, [mint]: cachedPrice }
        setPriceByMint((prev) => ({ ...prev, [mint]: cachedPrice }))
      }
    }

    try {
      const fresh = await apiClient.getTokenAudit(mint)
      const freshPrice = extractSpotPrice(fresh)
      if (freshPrice !== null) {
        priceByMintRef.current = { ...priceByMintRef.current, [mint]: freshPrice }
        setPriceByMint((prev) => ({ ...prev, [mint]: freshPrice }))
      }
      applyAuditSnapshot(mint, fresh)
      void saveCachedTokenAudit(fresh)
      return freshPrice ?? cachedPrice
    } catch {
      return cachedPrice
    }
  }, [applyAuditSnapshot])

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
      if ((rule as { active?: boolean }).active === false) {
        continue
      }
      const metric = rule.metric as string
      if (metric === 'price_usd') {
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
            title: `${ticker} Alert Triggered`,
            body: `${ticker} crossed ${formatUsd(rule.threshold)}.`,
          })
        }
        continue
      }

      if (isRiskMetric(metric)) {
        const liveRisk =
          metric === 'drop_prob_4h' ? dropProb4hByMint[rule.mint] : dropProb24hByMint[rule.mint]
        if (typeof liveRisk !== 'number' || !Number.isFinite(liveRisk)) {
          continue
        }
        const isHit =
          rule.condition === 'below' ? liveRisk <= rule.threshold : liveRisk >= rule.threshold
        const triggerKey = `${rule.id}:${metric}:${rule.threshold}`
        if (isHit && !triggeredAlertKeysRef.current.has(triggerKey)) {
          triggeredAlertKeysRef.current.add(triggerKey)
          const ticker = formatTicker(rule.symbol?.trim() || shortenAddress(rule.mint, 4))
          const horizon = metric === 'drop_prob_4h' ? '4h' : '24h'
          void triggerLocalAlertNotification({
            mint: rule.mint,
            symbol: rule.symbol ?? ticker,
            title: `${ticker} ${horizon} Risk Spike`,
            body: `${ticker} ${horizon} drop risk reached ${Math.round(liveRisk)}% (alert ${Math.round(rule.threshold)}%).`,
          })
        }
      }
    }
  }, [dropProb24hByMint, dropProb4hByMint, priceByMint, rules])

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

      const expoPushToken = await getAndRegisterExpoPushToken(activeWallet).catch(() => null)
      const created = await apiClient.createAlert({
        walletAddress: activeWallet,
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        metric: 'price_usd',
        condition,
        threshold,
        ...(expoPushToken ? { expoPushToken } : {}),
      })
      setAlertsList(created.list)
      onAlertsCountChange?.(created.list.rules.length)
      const nextPriceMap = { ...priceByMintRef.current, [SAMPLE_MINTS.JUP]: jupPrice }
      await syncAlarmsToWidget(created.list.rules, nextPriceMap)
      setStarterNotice(
        `${kind === 'tp' ? 'Target' : 'Stop'} alert set for $JUP at ${formatUsd(threshold)}.`,
      )
      void triggerSuccessHaptic()
    } catch (err) {
      if (isApiError(err) && err.kind === 'ALERT_LIMIT_REACHED') {
        setStarterNotice(
          'Free limit reached (3 alerts). Verify Seeker SGT for unlimited.',
        )
      } else {
        setStarterNotice(err instanceof Error ? err.message : 'Unable to create alert.')
      }
    } finally {
      setStarterBusy(null)
    }
  }

  const handleCreateAlert = async () => {
    const extracted = extractSolanaMintFromInput(formMint) ?? formMint.trim()
    const threshold = Number(formThreshold.trim())
    const riskMode = isRiskMetric(formMetric)
    if (!isValidSolanaAddress(extracted)) {
      setFormError('Enter a valid Solana token mint address.')
      return
    }
    if (riskMode) {
      if (!Number.isFinite(threshold) || threshold < 1 || threshold > 100) {
        setFormError('Enter a risk threshold between 1 and 100%.')
        return
      }
    } else if (!Number.isFinite(threshold) || threshold <= 0) {
      setFormError('Enter a positive USD target price.')
      return
    }

    setCreateBusy(true)
    setFormError(null)
    try {
      const expoPushToken = await getAndRegisterExpoPushToken(activeWallet).catch(() => null)
      const created = await apiClient.createAlert({
        walletAddress: activeWallet,
        mint: extracted,
        symbol: formSymbol.trim() || undefined,
        metric: formMetric as AlertMetric,
        condition: riskMode ? 'above' : formCondition,
        threshold,
        ...(expoPushToken ? { expoPushToken } : {}),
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
        setFormError('Free limit reached (3 alerts). Verify Seeker SGT for unlimited.')
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to create alert.')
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
      setPushNotice('Enable notifications in Android Settings to test push alerts.')
      return
    }
    const rule = targetRule ?? rules[0]
    const mint = rule?.mint ?? SAMPLE_MINTS.JUP
    const sym = rule?.symbol ?? 'JUP'
    const ticker = formatTicker(sym)
    const ruleCondition: AlertCondition = rule?.condition ?? 'above'
    const ruleMetric = (rule?.metric ?? 'price_usd') as string
    if (isRiskMetric(ruleMetric) && rule) {
      const horizon = ruleMetric === 'drop_prob_4h' ? '4h' : '24h'
      const liveRisk =
        ruleMetric === 'drop_prob_4h' ? dropProb4hByMint[mint] : dropProb24hByMint[mint]
      const nowRiskLabel =
        typeof liveRisk === 'number' && Number.isFinite(liveRisk)
          ? `${Math.round(liveRisk)}%`
          : '--'
      await triggerLocalAlertNotification({
        mint,
        symbol: sym,
        title: `[Test] ${ticker} ${horizon} Risk Alert`,
        body: `Test preview · Fires when ${ticker} ${horizon} drop risk reaches ${Math.round(rule.threshold)}% (Now ${nowRiskLabel}).`,
        delaySeconds: 1,
      })
      setPushNotice(`Test alert sent for ${ticker}.`)
      return
    }

    const targetLabel = rule ? formatUsd(rule.threshold) : '$0.52'
    const livePrice = priceByMint[mint] ?? null
    const nowLabel = livePrice !== null ? formatUsd(livePrice) : '--'
    await triggerLocalAlertNotification({
      mint,
      symbol: sym,
      title: `[Test] ${ticker} Alert`,
      body: `Test preview · Fires when ${ticker} ${ruleCondition === 'above' ? 'rises above' : 'drops below'} ${targetLabel} (Now ${nowLabel}).`,
      delaySeconds: 1,
    })
    setPushNotice(`Test alert sent for ${ticker}.`)
  }

  const handleOpenCustomSheet = () => {
    const jupPrice = priceByMint[SAMPLE_MINTS.JUP]
    setCoinSearchQuery('')
    setRemoteSearchItems([])
    setRemoteSearchBusy(false)
    setFormMint(SAMPLE_MINTS.JUP)
    setFormSymbol('JUP')
    setFormMetric('price_usd')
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
      if (formMetric === 'price_usd') {
        setFormThreshold(String(Number((coin.priceUsd * mult).toPrecision(5))))
      }
      return
    }
    void hydrateMintPrice(coin.mint).then((fetchedPrice) => {
      if (formMetric === 'price_usd' && fetchedPrice && fetchedPrice > 0) {
        setFormThreshold(String(Number((fetchedPrice * mult).toPrecision(5))))
      }
    })
  }

  const normalizedFormMint = extractSolanaMintFromInput(formMint) ?? formMint.trim()
  const selectedCoinLivePrice =
    isValidSolanaAddress(normalizedFormMint) ? (priceByMint[normalizedFormMint] ?? null) : null

  const handleMetricChange = (nextMetric: WatchAlertMetric) => {
    setFormMetric(nextMetric)
    setFormError(null)
    if (isRiskMetric(nextMetric)) {
      setFormCondition('above')
      setFormThreshold(nextMetric === 'drop_prob_4h' ? '55' : '65')
      return
    }
    const mult = formCondition === 'above' ? 1.1 : 0.92
    if (selectedCoinLivePrice && selectedCoinLivePrice > 0) {
      setFormThreshold(String(Number((selectedCoinLivePrice * mult).toPrecision(5))))
    } else {
      setFormThreshold('')
    }
  }

  const applyRiskPreset = (pct: number) => {
    setFormCondition('above')
    setFormThreshold(String(pct))
    setFormError(null)
  }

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

  const jupLivePrice = priceByMint[SAMPLE_MINTS.JUP] ?? null

  const triggeredCount = useMemo(
    () =>
      rules.filter((rule) => {
        if ((rule as { active?: boolean }).active === false) {
          return false
        }
        const metric = rule.metric as string
        if (metric === 'price_usd') {
          const livePrice = priceByMint[rule.mint] ?? null
          return (
            livePrice !== null &&
            Number.isFinite(livePrice) &&
            livePrice > 0 &&
            (rule.condition === 'above'
              ? livePrice >= rule.threshold
              : livePrice <= rule.threshold)
          )
        }
        if (isRiskMetric(metric)) {
          const liveRisk =
            metric === 'drop_prob_4h'
              ? (dropProb4hByMint[rule.mint] ?? null)
              : (dropProb24hByMint[rule.mint] ?? null)
          return (
            liveRisk !== null &&
            Number.isFinite(liveRisk) &&
            (rule.condition === 'below'
              ? liveRisk <= rule.threshold
              : liveRisk >= rule.threshold)
          )
        }
        return false
      }).length,
    [dropProb24hByMint, dropProb4hByMint, priceByMint, rules],
  )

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
            <Text style={styles.titleText}>Alerts</Text>
          </View>

          {/* Active Alerts Card */}
          <GlassCard variant="elevated" style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionTitle}>Active ({rules.length})</Text>
                {triggeredCount > 0 ? (
                  <View style={styles.triggeredCountPill}>
                    <Text style={styles.triggeredCountText}>
                      Triggered ({triggeredCount})
                    </Text>
                  </View>
                ) : null}
              </View>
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
                    New Alert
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
                <Text style={styles.loadingText}>Loading alerts...</Text>
              </View>
            ) : alertsError ? (
              <Text selectable style={styles.errorText}>
                {alertsError}
              </Text>
            ) : rules.length === 0 ? (
              <View testID="watch-empty-state" style={styles.emptyState}>
                <EmptyAlarmHorizonGraphic />
                <Text style={styles.emptyTitle}>No Active Alerts</Text>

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
                        ? `Target +10% · $JUP (${formatUsd(jupLivePrice * 1.1)})`
                        : 'Target +10% · $JUP'}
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
                        ? `Stop -8% · $JUP (${formatUsd(jupLivePrice * 0.92)})`
                        : 'Stop -8% · $JUP'}
                    </Text>
                  </SpringPressable>

                  <GlassPill
                    testID="watch-open-create-btn"
                    frosted
                    onPress={handleOpenCustomSheet}
                    style={styles.customTargetBtn}
                  >
                    <Ionicons name="options-outline" size={15} color={SUNLIT_COLORS.textPrimary} />
                    <Text style={styles.smallPillText}>New Alert</Text>
                  </GlassPill>
                </View>
              </View>
            ) : (
              <View style={styles.rulesList}>
                {rules.map((rule) => {
                  const livePrice = priceByMint[rule.mint] ?? null
                  const ruleMetric = rule.metric as string

                  if (isRiskMetric(ruleMetric)) {
                    const horizon = ruleMetric === 'drop_prob_4h' ? '4h' : '24h'
                    const liveRisk =
                      ruleMetric === 'drop_prob_4h'
                        ? (dropProb4hByMint[rule.mint] ?? null)
                        : (dropProb24hByMint[rule.mint] ?? null)
                    const hasLiveRisk = liveRisk !== null && Number.isFinite(liveRisk)
                    const isRiskHit =
                      (rule as { active?: boolean }).active !== false &&
                      hasLiveRisk &&
                      (rule.condition === 'below'
                        ? liveRisk <= rule.threshold
                        : liveRisk >= rule.threshold)
                    const isRiskClose =
                      !isRiskHit && hasLiveRisk && Math.abs(rule.threshold - liveRisk) <= 5
                    const ticker = formatTicker(rule.symbol?.trim() || shortenAddress(rule.mint, 4))
                    const ruleLabel = formatRiskRuleLabel(ruleMetric, rule.condition, rule.threshold)
                    const progressPct = hasLiveRisk
                      ? Math.max(4, Math.min(100, Math.round(liveRisk)))
                      : 0
                    const distanceLabel = isRiskHit
                      ? 'Risk Threshold Hit'
                      : hasLiveRisk
                        ? `${Math.max(0, Math.round(rule.threshold - liveRisk))}% below trigger`
                        : 'Model check pending'

                    return (
                      <View key={rule.id} style={styles.ruleCardWrap}>
                        <GlassCard testID={`watch-rule-${rule.id}`} style={styles.riskRuleCard}>
                          <View style={styles.riskRuleTopRow}>
                            <View style={styles.riskRuleIdentity}>
                              <Text style={styles.riskRuleTicker}>{ticker}</Text>
                              <View
                                testID={`watch-risk-rule-label-${rule.id}`}
                                style={[
                                  styles.riskRuleBadge,
                                  {
                                    backgroundColor: isRiskHit
                                      ? SUNLIT_COLORS.dangerBg
                                      : SUNLIT_COLORS.warnBg,
                                    borderColor: isRiskHit
                                      ? 'rgba(220, 38, 38, 0.30)'
                                      : 'rgba(217, 119, 6, 0.30)',
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.riskRuleBadgeText,
                                    TABULAR_NUMS_STYLE,
                                    {
                                      color: isRiskHit
                                        ? SUNLIT_COLORS.dangerFg
                                        : SUNLIT_COLORS.warnFg,
                                    },
                                  ]}
                                >
                                  {ruleLabel}
                                </Text>
                              </View>
                              {isRiskHit ? (
                                <View
                                  testID={`watch-triggered-${rule.id}`}
                                  style={styles.riskTriggeredBadge}
                                >
                                  <Text style={styles.riskTriggeredText}>RISK SPIKE</Text>
                                </View>
                              ) : null}
                            </View>

                            <View style={styles.riskRuleActions}>
                              <SpringPressable
                                testID={`watch-guard-${rule.id}`}
                                haptic={false}
                                accessibilityRole="button"
                                accessibilityLabel={`Trade Guard for ${ticker}`}
                                onPress={() => {
                                  setGuardTarget({
                                    mint: rule.mint,
                                    symbol: rule.symbol || shortenAddress(rule.mint, 4),
                                  })
                                  setGuardSheetOpen(true)
                                }}
                                style={styles.riskActionGuardPill}
                              >
                                <Text style={styles.riskActionGuardText}>Trade Guard</Text>
                              </SpringPressable>

                              <SpringPressable
                                testID={`watch-test-push-${rule.id}`}
                                haptic={false}
                                accessibilityRole="button"
                                accessibilityLabel="Send test preview notification"
                                hitSlop={4}
                                onPress={() => void handleTestPush(rule)}
                                style={styles.riskActionTestPill}
                              >
                                <Ionicons
                                  name="notifications-outline"
                                  size={13}
                                  color={SUNLIT_COLORS.textPrimary}
                                />
                                <Text style={styles.riskActionTestText}>Test</Text>
                              </SpringPressable>

                              <SpringPressable
                                testID={`watch-delete-${rule.id}`}
                                haptic={false}
                                accessibilityRole="button"
                                accessibilityLabel={`Delete alert for ${ticker}`}
                                hitSlop={6}
                                onPress={() => void handleDeleteAlert(rule.id)}
                                style={styles.riskDeleteBtn}
                              >
                                <Ionicons
                                  name="trash-outline"
                                  size={16}
                                  color={SUNLIT_COLORS.dangerFg}
                                />
                              </SpringPressable>
                            </View>
                          </View>

                          <View style={styles.riskTrackWrap}>
                            <View style={styles.riskTrackBase}>
                              <View
                                style={[
                                  styles.riskTrackFill,
                                  {
                                    width: `${progressPct}%`,
                                    backgroundColor: isRiskHit
                                      ? SUNLIT_COLORS.danger
                                      : SUNLIT_COLORS.warn,
                                  },
                                ]}
                              />
                            </View>
                            <View style={styles.riskMetricsRow}>
                              <Text style={[styles.riskNowText, TABULAR_NUMS_STYLE]}>
                                {hasLiveRisk
                                  ? `Now ${horizon} Risk ${Math.round(liveRisk)}%`
                                  : `${horizon} Risk monitoring`}
                              </Text>
                              <Text style={[styles.riskTriggerText, TABULAR_NUMS_STYLE]}>
                                {livePrice !== null ? `Spot ${formatUsd(livePrice)}` : ruleLabel}
                              </Text>
                            </View>
                          </View>
                        </GlassCard>

                        <View style={styles.ruleActionBar}>
                          <View
                            testID={`watch-distance-${rule.id}`}
                            style={[
                              styles.distancePill,
                              {
                                backgroundColor:
                                  isRiskHit || isRiskClose
                                    ? SUNLIT_COLORS.dangerBg
                                    : SUNLIT_COLORS.recessedTrack,
                                borderColor:
                                  isRiskHit || isRiskClose
                                    ? 'rgba(220, 38, 38, 0.28)'
                                    : SUNLIT_COLORS.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.distancePillText,
                                {
                                  color:
                                    isRiskHit || isRiskClose
                                      ? SUNLIT_COLORS.dangerFg
                                      : SUNLIT_COLORS.textSecondary,
                                },
                              ]}
                              numberOfLines={1}
                            >
                              {distanceLabel}
                            </Text>
                          </View>

                          {isRiskHit || isRiskClose ? (
                            <SpringPressable
                              testID={`watch-sell-now-${rule.id}`}
                              haptic
                              accessibilityRole="button"
                              accessibilityLabel={`Sell Now for ${rule.symbol || rule.mint}`}
                              onPress={() => {
                                setGuardTarget({
                                  mint: rule.mint,
                                  symbol: rule.symbol || shortenAddress(rule.mint, 4),
                                })
                                setGuardSheetOpen(true)
                              }}
                              style={[
                                styles.sellNowBtn,
                                { backgroundColor: SUNLIT_COLORS.danger },
                              ]}
                            >
                              <Ionicons name="flash" size={13} color="#FFFFFF" />
                              <Text style={styles.sellNowBtnText}>Sell</Text>
                            </SpringPressable>
                          ) : null}
                        </View>
                      </View>
                    )
                  }

                  const isHit =
                    ruleMetric === 'price_usd' &&
                    (rule as { active?: boolean }).active !== false &&
                    livePrice !== null &&
                    Number.isFinite(livePrice) &&
                    livePrice > 0 &&
                    (rule.condition === 'above'
                      ? livePrice >= rule.threshold
                      : livePrice <= rule.threshold)

                  const isPriceRule = ruleMetric === 'price_usd'
                  const hasLivePrice =
                    isPriceRule &&
                    livePrice !== null &&
                    Number.isFinite(livePrice) &&
                    livePrice > 0 &&
                    Number.isFinite(rule.threshold) &&
                    rule.threshold > 0
                  const isTakeProfit = rule.condition === 'above'
                  const deltaPct = hasLivePrice
                    ? ((rule.threshold - livePrice) / livePrice) * 100
                    : null
                  const isClose = !isHit && deltaPct !== null && Math.abs(deltaPct) <= 5
                  const distanceLabel = isHit
                    ? isTakeProfit
                      ? 'Target Triggered'
                      : 'Stop Triggered'
                    : deltaPct !== null
                      ? `${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}% to ${isTakeProfit ? 'Target' : 'Stop'}`
                      : 'Price pending'

                  const distancePillColors =
                    isHit || isClose
                      ? isTakeProfit
                        ? {
                            bg: SUNLIT_COLORS.safeBg,
                            fg: SUNLIT_COLORS.safeFg,
                            border: 'rgba(22, 163, 74, 0.28)',
                          }
                        : {
                            bg: SUNLIT_COLORS.dangerBg,
                            fg: SUNLIT_COLORS.dangerFg,
                            border: 'rgba(220, 38, 38, 0.28)',
                          }
                      : {
                          bg: SUNLIT_COLORS.recessedTrack,
                          fg: SUNLIT_COLORS.textSecondary,
                          border: SUNLIT_COLORS.border,
                        }

                  return (
                    <View key={rule.id} style={styles.ruleCardWrap}>
                      <AlarmProgressRail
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

                      {isPriceRule ? (
                        <View style={styles.ruleActionBar}>
                          <View
                            testID={`watch-distance-${rule.id}`}
                            style={[
                              styles.distancePill,
                              {
                                backgroundColor: distancePillColors.bg,
                                borderColor: distancePillColors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[styles.distancePillText, { color: distancePillColors.fg }]}
                              numberOfLines={1}
                            >
                              {distanceLabel}
                            </Text>
                          </View>

                          {isHit || isClose ? (
                            <SpringPressable
                              testID={`watch-sell-now-${rule.id}`}
                              haptic
                              accessibilityRole="button"
                              accessibilityLabel={`Sell Now for ${rule.symbol || rule.mint}`}
                              onPress={() => {
                                setGuardTarget({
                                  mint: rule.mint,
                                  symbol: rule.symbol || shortenAddress(rule.mint, 4),
                                })
                                setGuardSheetOpen(true)
                              }}
                              style={[
                                styles.sellNowBtn,
                                {
                                  backgroundColor: isTakeProfit
                                    ? SUNLIT_COLORS.safe
                                    : SUNLIT_COLORS.danger,
                                },
                              ]}
                            >
                              <Ionicons name="flash" size={13} color="#FFFFFF" />
                              <Text style={styles.sellNowBtnText}>Sell</Text>
                            </SpringPressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  )
                })}
              </View>
            )}
          </GlassCard>

          <CoinGeckoAttribution />
        </ScrollView>

        <InteractiveLiquidSheet
          visible={createSheetOpen}
          onClose={() => setCreateSheetOpen(false)}
          title="New Alert"
          subtitle="Price target or drop risk alert"
          testID="watch-create-alert-sheet"
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetForm}
          >
            <LiquidSegmentedControl
              testID="watch-metric-segmented"
              accessibilityLabel="Alert trigger metric"
              options={METRIC_OPTIONS}
              value={formMetric}
              onChange={handleMetricChange}
              height={38}
            />

            <View style={styles.searchBarRow}>
              <TextInput
                testID="watch-coin-search-input"
                value={coinSearchQuery}
                onChangeText={handleSearchQueryChange}
                placeholder="Search token or paste mint"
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
                {coinSearchQuery.trim().length > 0 ? 'Matching Tokens' : 'Popular Tokens'}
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
                <Text style={styles.fieldLabel}>
                  {formMetric === 'drop_prob_24h'
                    ? '24h Drop Risk (%)'
                    : formMetric === 'drop_prob_4h'
                      ? '4h Crash Risk (%)'
                      : 'Price (USD)'}
                </Text>
                <TextInput
                  testID="watch-alert-threshold-input"
                  value={formThreshold}
                  onChangeText={setFormThreshold}
                  keyboardType="decimal-pad"
                  placeholder={
                    formMetric === 'drop_prob_4h'
                      ? '55'
                      : formMetric === 'drop_prob_24h'
                        ? '65'
                        : '1.50'
                  }
                  placeholderTextColor={SUNLIT_COLORS.textMuted}
                  style={styles.textInput}
                />
              </View>
            </View>

            {isRiskMetric(formMetric) ? (
              <>
                <View style={styles.presetRow}>
                  {RISK_THRESHOLD_PRESETS.map((pct) => {
                    const activePreset = Number(formThreshold.trim()) === pct
                    return (
                      <GlassPill
                        key={pct}
                        testID={`watch-risk-preset-${pct}`}
                        tone={pct >= 75 ? 'danger' : 'warn'}
                        active={activePreset}
                        frosted
                        onPress={() => applyRiskPreset(pct)}
                        style={styles.presetPill}
                      >
                        <Text
                          style={[
                            styles.presetPillText,
                            {
                              color:
                                pct >= 75 ? SUNLIT_COLORS.dangerFg : SUNLIT_COLORS.warnFg,
                            },
                          ]}
                        >
                          {`${pct}% Risk`}
                        </Text>
                      </GlassPill>
                    )
                  })}
                </View>

                <View testID="watch-risk-condition-banner" style={styles.riskConditionBanner}>
                  <Ionicons name="shield-checkmark-outline" size={14} color={SUNLIT_COLORS.warnFg} />
                  <Text style={[styles.riskConditionBannerText, TABULAR_NUMS_STYLE]}>
                    {`Push alert when ${formMetric === 'drop_prob_4h' ? '4h Crash' : '24h Drop'} Risk >= ${formThreshold.trim() || '--'}%`}
                  </Text>
                </View>
              </>
            ) : (
              <>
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
                        ? `-8% Stop · ${formatUsd(selectedCoinLivePrice * 0.92)}`
                        : '-8% Stop'}
                    </Text>
                  </GlassPill>
                </View>

                <LiquidSegmentedControl
                  options={CONDITION_OPTIONS}
                  value={formCondition}
                  onChange={setFormCondition}
                />
              </>
            )}

            <Text style={styles.fieldLabel}>Token Mint</Text>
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
                <Text style={styles.connectBtnText}>Save Alert</Text>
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
          decimals={decimalsByMint[guardTarget.mint] ?? null}
          priceUsd={priceByMint[guardTarget.mint] ?? null}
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
    gap: 2,
  },
  titleText: {
    fontSize: 24,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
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
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  triggeredCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.safeBg,
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.28)',
  },
  triggeredCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.safeFg,
    ...TABULAR_NUMS_STYLE,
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
  ruleCardWrap: {
    gap: 6,
  },
  ruleActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 4,
  },
  distancePill: {
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  distancePillText: {
    fontSize: 11,
    fontWeight: '700',
    ...TABULAR_NUMS_STYLE,
  },
  sellNowBtn: {
    minHeight: 30,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  sellNowBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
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
  riskConditionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.28)',
    backgroundColor: SUNLIT_COLORS.warnBg,
  },
  riskConditionBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.warnFg,
  },
  riskRuleCard: {
    padding: 14,
    gap: 12,
  },
  riskRuleTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  riskRuleIdentity: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  riskRuleTicker: {
    fontSize: 16,
    fontWeight: '800',
    color: SUNLIT_COLORS.textPrimary,
    ...TABULAR_NUMS_STYLE,
  },
  riskRuleBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
  },
  riskRuleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  riskTriggeredBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: GLASS_RADII.pill,
    backgroundColor: SUNLIT_COLORS.danger,
    borderWidth: 1,
    borderColor: '#B91C1C',
  },
  riskTriggeredText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
    color: '#FFFFFF',
  },
  riskRuleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  riskActionGuardPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: 'rgba(0, 122, 255, 0.28)',
    backgroundColor: SUNLIT_COLORS.accentBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  riskActionGuardText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.accent,
  },
  riskActionTestPill: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: GLASS_RADII.pill,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  riskActionTestText: {
    fontSize: 11,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
  riskDeleteBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: SUNLIT_COLORS.border,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  riskTrackWrap: {
    gap: 7,
  },
  riskTrackBase: {
    height: 5,
    borderRadius: 999,
    backgroundColor: SUNLIT_COLORS.recessedTrack,
    overflow: 'hidden',
  },
  riskTrackFill: {
    height: 5,
    borderRadius: 999,
  },
  riskMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  riskNowText: {
    fontSize: 12,
    fontWeight: '600',
    color: SUNLIT_COLORS.textSecondary,
  },
  riskTriggerText: {
    fontSize: 12,
    fontWeight: '700',
    color: SUNLIT_COLORS.textPrimary,
  },
})
