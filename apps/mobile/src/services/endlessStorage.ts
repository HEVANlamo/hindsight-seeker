import {
  applyEndlessOutcome,
  INITIAL_ENDLESS_RUN_STATS,
  type DailyCandleCard,
  type DailyCandleOutcome,
  type EndlessDeckResponse,
  type EndlessRunStats,
} from '@tapcheck/shared'
import AsyncStorage from '@react-native-async-storage/async-storage'

export const ENDLESS_STATS_STORAGE_KEY = '@hindsight/endless-stats-v1'
export const ENDLESS_DECK_CACHE_PREFIX = '@hindsight/endless-deck:'

export async function loadEndlessStats(): Promise<EndlessRunStats> {
  try {
    const raw = await AsyncStorage.getItem(ENDLESS_STATS_STORAGE_KEY)
    if (!raw) {
      return { ...INITIAL_ENDLESS_RUN_STATS }
    }
    const parsed = JSON.parse(raw) as Partial<EndlessRunStats> | null
    if (!parsed || typeof parsed !== 'object') {
      return { ...INITIAL_ENDLESS_RUN_STATS }
    }
    const combo =
      parsed.comboMultiplier === 2 ||
      parsed.comboMultiplier === 3 ||
      parsed.comboMultiplier === 5
        ? parsed.comboMultiplier
        : 1
    const rankTier =
      parsed.rankTier === 'SCOUT' ||
      parsed.rankTier === 'SHARK' ||
      parsed.rankTier === 'ORACLE' ||
      parsed.rankTier === 'SOVEREIGN'
        ? parsed.rankTier
        : 'ROOKIE'
    return {
      currentStreak:
        typeof parsed.currentStreak === 'number' && Number.isFinite(parsed.currentStreak)
          ? Math.max(0, Math.floor(parsed.currentStreak))
          : 0,
      bestStreak:
        typeof parsed.bestStreak === 'number' && Number.isFinite(parsed.bestStreak)
          ? Math.max(0, Math.floor(parsed.bestStreak))
          : 0,
      comboMultiplier: combo,
      practiceBankrollUsd:
        typeof parsed.practiceBankrollUsd === 'number' &&
        Number.isFinite(parsed.practiceBankrollUsd) &&
        parsed.practiceBankrollUsd >= 100
          ? Number(parsed.practiceBankrollUsd.toFixed(2))
          : INITIAL_ENDLESS_RUN_STATS.practiceBankrollUsd,
      totalPlayed:
        typeof parsed.totalPlayed === 'number' && Number.isFinite(parsed.totalPlayed)
          ? Math.max(0, Math.floor(parsed.totalPlayed))
          : 0,
      correctCount:
        typeof parsed.correctCount === 'number' && Number.isFinite(parsed.correctCount)
          ? Math.max(0, Math.floor(parsed.correctCount))
          : 0,
      rankTier,
    }
  } catch {
    return { ...INITIAL_ENDLESS_RUN_STATS }
  }
}

export async function saveEndlessStats(stats: EndlessRunStats): Promise<void> {
  try {
    await AsyncStorage.setItem(ENDLESS_STATS_STORAGE_KEY, JSON.stringify(stats))
  } catch {
    // Ignore storage write errors on constrained devices
  }
}

export function recordEndlessResult(
  stats: EndlessRunStats,
  card: DailyCandleCard,
  pick: DailyCandleOutcome,
) {
  const outcome = applyEndlessOutcome(stats, card, pick)
  return outcome
}

export function resetPracticeBankroll(stats: EndlessRunStats): EndlessRunStats {
  return {
    ...stats,
    currentStreak: 0,
    comboMultiplier: 1,
    practiceBankrollUsd: INITIAL_ENDLESS_RUN_STATS.practiceBankrollUsd,
  }
}

export async function loadCachedEndlessDeck(
  dateKey: string,
): Promise<EndlessDeckResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(`${ENDLESS_DECK_CACHE_PREFIX}${dateKey}`)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as Partial<EndlessDeckResponse> | null
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.deckId !== 'string' ||
      !Array.isArray(parsed.cards) ||
      parsed.cards.length === 0 ||
      typeof parsed.nextCursor !== 'number'
    ) {
      return null
    }
    return parsed as EndlessDeckResponse
  } catch {
    return null
  }
}

export async function saveCachedEndlessDeck(
  data: EndlessDeckResponse,
  dateKey = new Date().toISOString().slice(0, 10),
): Promise<void> {
  try {
    await AsyncStorage.setItem(`${ENDLESS_DECK_CACHE_PREFIX}${dateKey}`, JSON.stringify(data))
  } catch {
    // Ignore storage write errors on constrained devices
  }
}
