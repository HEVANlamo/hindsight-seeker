import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  type AlertRule,
  computeExitTimingSignal,
  type EnsembleAction,
  type ExitTimingShortBadge,
  type InstinctRankTier,
  type MissedTradeItem,
  type TokenAuditResponse,
} from '@tapcheck/shared'
import React from 'react'
import { requestWidgetUpdate } from 'react-native-android-widget'
import {
  type PinnedWidgetSnapshot,
  TapCheckWidget,
  type TapCheckWidgetSnapshot,
} from './TapCheckWidget'

export type { PinnedWidgetSnapshot, TapCheckWidgetSnapshot }

export const TAPCHECK_WIDGET_NAME = 'TapCheckWidget'
export const WIDGET_SNAPSHOT_STORAGE_KEY = 'tapcheck:widget:pinned_snapshot:v1'
export const WIDGET_ALERTS_CACHE_KEY = 'tapcheck:widget:cached_alerts:v1'

async function readCachedWidgetAlerts(): Promise<{ hasCache: boolean; rules: AlertRule[] }> {
  try {
    const raw = await AsyncStorage.getItem(WIDGET_ALERTS_CACHE_KEY)
    if (raw === null) {
      return { hasCache: false, rules: [] }
    }
    const parsed = JSON.parse(raw) as unknown
    return {
      hasCache: true,
      rules: Array.isArray(parsed) ? (parsed as AlertRule[]) : [],
    }
  } catch {
    return { hasCache: false, rules: [] }
  }
}

const VALID_EXIT_BADGES = new Set<ExitTimingShortBadge>([
  'SELL ZONE',
  'HOLD DIP',
  'SPLIT SELL',
  'SET TARGET',
])

const VALID_NEURAL_ACTIONS = new Set<EnsembleAction>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'HOLD',
  'STOP_LOSS_RISK',
  'WAIT_NO_EDGE',
])

function mapEnsembleActionToLabel(action: EnsembleAction | null): string | null {
  switch (action) {
    case 'TAKE_PROFIT':
      return 'Take Profit'
    case 'SCALE_OUT':
      return 'Trim'
    case 'STOP_LOSS_RISK':
      return 'Exit Risk'
    case 'HOLD':
      return 'Hold'
    case 'WAIT_NO_EDGE':
      return 'Wait'
    default:
      return null
  }
}

export function sanitizeSparklinePrices(prices: unknown): number[] | undefined {
  if (!Array.isArray(prices)) {
    return undefined
  }
  const filtered = prices
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0)
    .slice(-24)
  return filtered.length > 0 ? filtered : undefined
}

export function snapshotFromTokenAudit(audit: TokenAuditResponse): TapCheckWidgetSnapshot {
  const candles = audit.ohlcvHourly?.candles ?? []
  const sparklinePrices = sanitizeSparklinePrices(candles.slice(-24).map((c) => c.close))
  const priceUsd =
    audit.token?.priceUsd ??
    audit.primaryPool?.priceUsd ??
    (candles.length > 0 ? candles[candles.length - 1].close : null)
  const exitSlippagePct = audit.exitReality?.available ? audit.exitReality.exitSlippagePct : null
  const exit1kUsd = audit.exitReality?.available ? audit.exitReality.exit1kUsd : null

  const exitSignal = computeExitTimingSignal({
    priceUsd,
    candles24h: candles,
    liquidityUsd: audit.primaryPool?.reserveUsd ?? null,
    exit1kSlippagePct: exitSlippagePct,
    recentTrades: audit.recentTrades?.available ? audit.recentTrades.trades : undefined,
  })

  const forecast = audit.ensembleForecast?.available ? audit.ensembleForecast : null
  const neuralAction = forecast ? forecast.action : null
  const actionLabel = mapEnsembleActionToLabel(neuralAction)
  const dropProb24hPct =
    forecast &&
    typeof forecast.dropProb24hPct === 'number' &&
    Number.isFinite(forecast.dropProb24hPct)
      ? forecast.dropProb24hPct
      : null
  const agreementCount =
    forecast?.modelBreakdown &&
    typeof forecast.modelBreakdown.agreementCount === 'number' &&
    Number.isFinite(forecast.modelBreakdown.agreementCount)
      ? Math.max(0, Math.min(3, Math.floor(forecast.modelBreakdown.agreementCount)))
      : null
  const tp1Usd =
    forecast?.takeProfitZone &&
    typeof forecast.takeProfitZone.tp1Usd === 'number' &&
    Number.isFinite(forecast.takeProfitZone.tp1Usd) &&
    forecast.takeProfitZone.tp1Usd > 0
      ? forecast.takeProfitZone.tp1Usd
      : null
  const slUsd =
    forecast?.stopLossZone &&
    typeof forecast.stopLossZone.slUsd === 'number' &&
    Number.isFinite(forecast.stopLossZone.slUsd) &&
    forecast.stopLossZone.slUsd > 0
      ? forecast.stopLossZone.slUsd
      : null

  return {
    mint: audit.mint,
    symbol: audit.token?.symbol ?? audit.mint.slice(0, 6),
    name: audit.token?.name ?? null,
    priceUsd,
    priceChange24hPct:
      audit.token?.priceChange24hPct ?? audit.primaryPool?.priceChange24hPct ?? null,
    riskScore: audit.riskScore.totalScore,
    overallStatus: audit.riskScore.overallStatus,
    exitBadge: exitSignal.shortBadge,
    neuralAction,
    actionLabel,
    dropProb24hPct,
    agreementCount,
    tp1Usd,
    slUsd,
    exitSlippagePct,
    exit1kUsd,
    ...(sparklinePrices ? { sparklinePrices } : {}),
    updatedAt: audit.fetchedAt,
  }
}

export function snapshotFromMissedTrade(
  item: MissedTradeItem,
  streakDays = 0,
  sparklinePrices?: number[],
  endlessBestStreak = 0,
  rankTier?: InstinctRankTier,
): TapCheckWidgetSnapshot {
  const sanitized = sanitizeSparklinePrices(sparklinePrices)
  return {
    mint: item.mint,
    symbol: item.symbol,
    name: item.name,
    priceUsd: item.currentPriceUsd,
    priceChange24hPct: item.missedDeltaPct,
    riskScore: null,
    overallStatus: item.missedDeltaUsd >= 0 ? 'WARN' : 'SAFE',
    exitBadge: null,
    missedDeltaUsd: item.missedDeltaUsd,
    dailyStreakDays: streakDays > 0 ? streakDays : null,
    endlessBestStreak: endlessBestStreak > 0 ? endlessBestStreak : null,
    rankTier: rankTier ?? null,
    tagline: 'The One That Got Away',
    ...(sanitized ? { sparklinePrices: sanitized } : {}),
    updatedAt: new Date().toISOString(),
  }
}

export async function getPinnedWidgetSnapshot(): Promise<TapCheckWidgetSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(WIDGET_SNAPSHOT_STORAGE_KEY)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as Partial<TapCheckWidgetSnapshot> | null
    if (!parsed || typeof parsed.mint !== 'string' || typeof parsed.symbol !== 'string') {
      return null
    }
    const sparklinePrices = sanitizeSparklinePrices(parsed.sparklinePrices)
    const parsedBadge =
      typeof parsed.exitBadge === 'string' &&
      VALID_EXIT_BADGES.has(parsed.exitBadge as ExitTimingShortBadge)
        ? (parsed.exitBadge as ExitTimingShortBadge)
        : null
    const parsedNeuralAction =
      typeof parsed.neuralAction === 'string' &&
      VALID_NEURAL_ACTIONS.has(parsed.neuralAction as EnsembleAction)
        ? (parsed.neuralAction as EnsembleAction)
        : null
    return {
      mint: parsed.mint,
      symbol: parsed.symbol,
      name: typeof parsed.name === 'string' ? parsed.name : null,
      priceUsd: typeof parsed.priceUsd === 'number' ? parsed.priceUsd : null,
      priceChange24hPct:
        typeof parsed.priceChange24hPct === 'number' ? parsed.priceChange24hPct : null,
      riskScore: typeof parsed.riskScore === 'number' ? parsed.riskScore : null,
      overallStatus:
        parsed.overallStatus === 'SAFE' ||
        parsed.overallStatus === 'WARN' ||
        parsed.overallStatus === 'DANGER'
          ? parsed.overallStatus
          : null,
      exitBadge: parsedBadge,
      neuralAction: parsedNeuralAction,
      actionLabel:
        typeof parsed.actionLabel === 'string' && parsed.actionLabel.trim().length > 0
          ? parsed.actionLabel.trim()
          : mapEnsembleActionToLabel(parsedNeuralAction),
      dropProb24hPct:
        typeof parsed.dropProb24hPct === 'number' && Number.isFinite(parsed.dropProb24hPct)
          ? parsed.dropProb24hPct
          : null,
      agreementCount:
        typeof parsed.agreementCount === 'number' && Number.isFinite(parsed.agreementCount)
          ? Math.max(0, Math.min(3, Math.floor(parsed.agreementCount)))
          : null,
      tp1Usd:
        typeof parsed.tp1Usd === 'number' &&
        Number.isFinite(parsed.tp1Usd) &&
        parsed.tp1Usd > 0
          ? parsed.tp1Usd
          : null,
      slUsd:
        typeof parsed.slUsd === 'number' &&
        Number.isFinite(parsed.slUsd) &&
        parsed.slUsd > 0
          ? parsed.slUsd
          : null,
      exitSlippagePct:
        typeof parsed.exitSlippagePct === 'number' ? parsed.exitSlippagePct : null,
      exit1kUsd: typeof parsed.exit1kUsd === 'number' ? parsed.exit1kUsd : null,
      missedDeltaUsd:
        typeof parsed.missedDeltaUsd === 'number' ? parsed.missedDeltaUsd : null,
      dailyStreakDays:
        typeof parsed.dailyStreakDays === 'number' ? parsed.dailyStreakDays : null,
      endlessBestStreak:
        typeof parsed.endlessBestStreak === 'number' ? parsed.endlessBestStreak : null,
      rankTier:
        parsed.rankTier === 'ROOKIE' ||
        parsed.rankTier === 'SCOUT' ||
        parsed.rankTier === 'SHARK' ||
        parsed.rankTier === 'ORACLE' ||
        parsed.rankTier === 'SOVEREIGN'
          ? parsed.rankTier
          : null,
      tagline: typeof parsed.tagline === 'string' ? parsed.tagline : null,
      activeTargetPriceUsd:
        typeof parsed.activeTargetPriceUsd === 'number' &&
        Number.isFinite(parsed.activeTargetPriceUsd) &&
        parsed.activeTargetPriceUsd > 0
          ? parsed.activeTargetPriceUsd
          : null,
      activeTargetCondition:
        parsed.activeTargetCondition === 'above' || parsed.activeTargetCondition === 'below'
          ? parsed.activeTargetCondition
          : null,
      activeAlertsCount:
        typeof parsed.activeAlertsCount === 'number' &&
        Number.isFinite(parsed.activeAlertsCount) &&
        parsed.activeAlertsCount >= 0
          ? Math.floor(parsed.activeAlertsCount)
          : null,
      ...(sparklinePrices ? { sparklinePrices } : {}),
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export async function savePinnedWidgetSnapshot(
  snapshot: TapCheckWidgetSnapshot,
  options?: { preserveExplicitNullTarget?: boolean },
): Promise<TapCheckWidgetSnapshot> {
  const existing = await getPinnedWidgetSnapshot()
  const sparklinePrices = sanitizeSparklinePrices(snapshot.sparklinePrices)

  const resolvedDailyStreakDays =
    snapshot.dailyStreakDays !== undefined
      ? snapshot.dailyStreakDays
      : (existing?.dailyStreakDays ?? null)
  const resolvedEndlessBestStreak =
    snapshot.endlessBestStreak !== undefined
      ? snapshot.endlessBestStreak
      : (existing?.endlessBestStreak ?? null)
  const resolvedRankTier =
    snapshot.rankTier !== undefined ? snapshot.rankTier : (existing?.rankTier ?? null)

  let resolvedTargetPriceUsd =
    typeof snapshot.activeTargetPriceUsd === 'number' &&
    Number.isFinite(snapshot.activeTargetPriceUsd) &&
    snapshot.activeTargetPriceUsd > 0
      ? snapshot.activeTargetPriceUsd
      : null
  let resolvedTargetCondition =
    snapshot.activeTargetCondition === 'above' || snapshot.activeTargetCondition === 'below'
      ? snapshot.activeTargetCondition
      : null
  let resolvedAlertsCount =
    typeof snapshot.activeAlertsCount === 'number' &&
    Number.isFinite(snapshot.activeAlertsCount) &&
    snapshot.activeAlertsCount >= 0
      ? Math.floor(snapshot.activeAlertsCount)
      : null

  if (!options?.preserveExplicitNullTarget && snapshot.activeTargetPriceUsd === undefined) {
    const { hasCache, rules: cachedRules } = await readCachedWidgetAlerts()
    if (hasCache) {
      const matched = cachedRules.find(
        (rule) =>
          rule.mint === snapshot.mint &&
          rule.metric === 'price_usd' &&
          (rule as { active?: boolean }).active !== false,
      )
      if (
        matched &&
        typeof matched.threshold === 'number' &&
        Number.isFinite(matched.threshold) &&
        matched.threshold > 0
      ) {
        resolvedTargetPriceUsd = matched.threshold
        resolvedTargetCondition = matched.condition
      } else {
        resolvedTargetPriceUsd = null
        resolvedTargetCondition = null
      }
      if (snapshot.activeAlertsCount === undefined) {
        resolvedAlertsCount = cachedRules.length
      }
    }
  }

  const normalizedNeuralAction =
    typeof snapshot.neuralAction === 'string' && VALID_NEURAL_ACTIONS.has(snapshot.neuralAction)
      ? snapshot.neuralAction
      : null
  const normalizedActionLabel =
    typeof snapshot.actionLabel === 'string' && snapshot.actionLabel.trim().length > 0
      ? snapshot.actionLabel.trim()
      : mapEnsembleActionToLabel(normalizedNeuralAction)

  const normalized: TapCheckWidgetSnapshot = {
    ...snapshot,
    exitBadge: snapshot.exitBadge ?? null,
    neuralAction: normalizedNeuralAction,
    actionLabel: normalizedActionLabel,
    dropProb24hPct:
      typeof snapshot.dropProb24hPct === 'number' && Number.isFinite(snapshot.dropProb24hPct)
        ? snapshot.dropProb24hPct
        : null,
    agreementCount:
      typeof snapshot.agreementCount === 'number' && Number.isFinite(snapshot.agreementCount)
        ? Math.max(0, Math.min(3, Math.floor(snapshot.agreementCount)))
        : null,
    tp1Usd:
      typeof snapshot.tp1Usd === 'number' &&
      Number.isFinite(snapshot.tp1Usd) &&
      snapshot.tp1Usd > 0
        ? snapshot.tp1Usd
        : null,
    slUsd:
      typeof snapshot.slUsd === 'number' &&
      Number.isFinite(snapshot.slUsd) &&
      snapshot.slUsd > 0
        ? snapshot.slUsd
        : null,
    exitSlippagePct: snapshot.exitSlippagePct ?? null,
    exit1kUsd: snapshot.exit1kUsd ?? null,
    missedDeltaUsd: snapshot.missedDeltaUsd ?? null,
    dailyStreakDays: resolvedDailyStreakDays,
    endlessBestStreak: resolvedEndlessBestStreak,
    rankTier: resolvedRankTier,
    tagline: snapshot.tagline ?? null,
    activeTargetPriceUsd: resolvedTargetPriceUsd,
    activeTargetCondition: resolvedTargetCondition,
    activeAlertsCount: resolvedAlertsCount,
    ...(sparklinePrices ? { sparklinePrices } : { sparklinePrices: undefined }),
  }
  if (!sparklinePrices) {
    delete normalized.sparklinePrices
  }
  await AsyncStorage.setItem(WIDGET_SNAPSHOT_STORAGE_KEY, JSON.stringify(normalized))
  await refreshTapCheckWidget(normalized)
  return normalized
}

export async function syncEndlessStatsToWidget(
  bestStreak: number,
  rankTier: InstinctRankTier,
): Promise<void> {
  const existing = await getPinnedWidgetSnapshot()
  if (!existing) {
    return
  }
  await savePinnedWidgetSnapshot({
    ...existing,
    endlessBestStreak: bestStreak > 0 ? Math.floor(bestStreak) : null,
    rankTier,
    updatedAt: new Date().toISOString(),
  })
}

export async function syncAlarmsToWidget(
  rules: readonly AlertRule[],
  priceByMint: Record<string, number>,
): Promise<void> {
  await AsyncStorage.setItem(WIDGET_ALERTS_CACHE_KEY, JSON.stringify(rules))
  const existing = await getPinnedWidgetSnapshot()
  const nowIso = new Date().toISOString()

  if (existing) {
    const matchingRule = rules.find(
      (rule) =>
        rule.mint === existing.mint &&
        rule.metric === 'price_usd' &&
        (rule as { active?: boolean }).active !== false,
    )
    const latestPrice = priceByMint[existing.mint]
    const nextPriceUsd =
      typeof latestPrice === 'number' && Number.isFinite(latestPrice) && latestPrice > 0
        ? latestPrice
        : existing.priceUsd

    await savePinnedWidgetSnapshot(
      {
        ...existing,
        priceUsd: nextPriceUsd,
        activeTargetPriceUsd: matchingRule ? matchingRule.threshold : null,
        activeTargetCondition: matchingRule ? matchingRule.condition : null,
        activeAlertsCount: rules.length,
        updatedAt: nowIso,
      },
      { preserveExplicitNullTarget: true },
    )
    return
  }

  if (rules.length === 0) {
    return
  }

  const primaryRule =
    rules.find(
      (rule) =>
        rule.metric === 'price_usd' && (rule as { active?: boolean }).active !== false,
    ) ?? rules[0]
  if (!primaryRule) {
    return
  }

  const trimmedSymbol = primaryRule.symbol?.trim()
  const symbol =
    trimmedSymbol && trimmedSymbol.length > 0
      ? trimmedSymbol
      : `${primaryRule.mint.slice(0, 4)}...${primaryRule.mint.slice(-4)}`
  const livePrice = priceByMint[primaryRule.mint]

  await savePinnedWidgetSnapshot({
    mint: primaryRule.mint,
    symbol,
    name: null,
    priceUsd:
      typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
        ? livePrice
        : null,
    priceChange24hPct: null,
    riskScore: null,
    overallStatus: 'SAFE',
    exitBadge: 'SET TARGET',
    activeTargetPriceUsd: primaryRule.metric === 'price_usd' ? primaryRule.threshold : null,
    activeTargetCondition: primaryRule.metric === 'price_usd' ? primaryRule.condition : null,
    activeAlertsCount: rules.length,
    updatedAt: nowIso,
  })
}

export async function clearPinnedWidgetSnapshot(): Promise<void> {
  await AsyncStorage.removeItem(WIDGET_SNAPSHOT_STORAGE_KEY)
  await refreshTapCheckWidget(null)
}

export async function refreshTapCheckWidget(
  snapshotOverride?: TapCheckWidgetSnapshot | null,
): Promise<void> {
  const snapshot =
    snapshotOverride !== undefined ? snapshotOverride : await getPinnedWidgetSnapshot()

  try {
    await requestWidgetUpdate({
      widgetName: TAPCHECK_WIDGET_NAME,
      renderWidget: () => React.createElement(TapCheckWidget, { snapshot }),
    })
  } catch {
    // Ignore when no widget is pinned or outside Android runtime (e.g. unit tests)
  }
}
