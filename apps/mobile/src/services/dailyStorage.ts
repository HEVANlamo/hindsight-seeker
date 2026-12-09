import AsyncStorage from '@react-native-async-storage/async-storage'
import type { DailyCandleOutcome, DailyChallengeResponse } from '@tapcheck/shared'

export const DAILY_STORAGE_KEY = 'hindsight:daily:state:v1'
export const DAILY_DECK_CACHE_PREFIX = '@hindsight/daily-deck:'

export interface DailyPickRecord {
  guess: DailyCandleOutcome
  correct: boolean
}

export interface StoredDailyState {
  dateKey: string
  picks: Record<string, DailyPickRecord>
  streakDays: number
  lastCompletedDateKey: string | null
}

function parseUtcDateMs(dateKey: string | null | undefined): number | null {
  if (!dateKey) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim())
  if (!match) return null
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isFinite(ms) ? ms : null
}

export async function loadDailyState(todayDateKey: string): Promise<StoredDailyState> {
  const fallback: StoredDailyState = {
    dateKey: todayDateKey,
    picks: {},
    streakDays: 0,
    lastCompletedDateKey: null,
  }

  try {
    const raw = await AsyncStorage.getItem(DAILY_STORAGE_KEY)
    if (!raw) {
      return fallback
    }
    const parsed = JSON.parse(raw) as Partial<StoredDailyState> | null
    if (!parsed || typeof parsed !== 'object') {
      return fallback
    }

    const streakDays =
      typeof parsed.streakDays === 'number' && Number.isFinite(parsed.streakDays)
        ? Math.max(0, Math.floor(parsed.streakDays))
        : 0
    const lastCompletedDateKey =
      typeof parsed.lastCompletedDateKey === 'string' ? parsed.lastCompletedDateKey : null

    if (parsed.dateKey !== todayDateKey) {
      return {
        dateKey: todayDateKey,
        picks: {},
        streakDays,
        lastCompletedDateKey,
      }
    }

    const picks: Record<string, DailyPickRecord> = {}
    if (parsed.picks && typeof parsed.picks === 'object') {
      for (const [k, v] of Object.entries(parsed.picks)) {
        if (
          v &&
          typeof v === 'object' &&
          (v.guess === 'PUMP' || v.guess === 'DUMP') &&
          typeof v.correct === 'boolean'
        ) {
          picks[k] = { guess: v.guess, correct: v.correct }
        }
      }
    }

    return {
      dateKey: todayDateKey,
      picks,
      streakDays,
      lastCompletedDateKey,
    }
  } catch {
    return fallback
  }
}

export async function saveDailyState(state: StoredDailyState): Promise<void> {
  await AsyncStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(state))
}

export function recordDailyPick(
  prev: StoredDailyState,
  dateKey: string,
  cardId: string,
  guess: DailyCandleOutcome,
  actual: DailyCandleOutcome,
  totalCards: number,
): StoredDailyState {
  const basePicks = prev.dateKey === dateKey ? prev.picks : {}
  const nextPicks: Record<string, DailyPickRecord> = {
    ...basePicks,
    [cardId]: {
      guess,
      correct: guess === actual,
    },
  }

  let nextStreak = prev.streakDays
  let nextLastCompleted = prev.lastCompletedDateKey

  if (Object.keys(nextPicks).length >= totalCards && prev.lastCompletedDateKey !== dateKey) {
    const prevMs = parseUtcDateMs(prev.lastCompletedDateKey)
    const currMs = parseUtcDateMs(dateKey)
    const diffDays =
      prevMs !== null && currMs !== null ? Math.round((currMs - prevMs) / 86_400_000) : null

    nextStreak = diffDays === 1 ? prev.streakDays + 1 : 1
    nextLastCompleted = dateKey
  }

  return {
    dateKey,
    picks: nextPicks,
    streakDays: nextStreak,
    lastCompletedDateKey: nextLastCompleted,
  }
}

export async function getStoredDailyStreak(): Promise<number> {
  const todayKey = new Date().toISOString().slice(0, 10)
  const state = await loadDailyState(todayKey)
  return state.streakDays
}

export async function loadCachedDailyChallenge(
  dateKey: string,
): Promise<DailyChallengeResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(`${DAILY_DECK_CACHE_PREFIX}${dateKey}`)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as Partial<DailyChallengeResponse> | null
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.dateKey !== dateKey ||
      typeof parsed.challengeNumber !== 'number' ||
      !Array.isArray(parsed.cards) ||
      parsed.cards.length === 0 ||
      typeof parsed.updatedAt !== 'string'
    ) {
      return null
    }
    return parsed as DailyChallengeResponse
  } catch {
    return null
  }
}

export async function saveCachedDailyChallenge(data: DailyChallengeResponse): Promise<void> {
  try {
    await AsyncStorage.setItem(`${DAILY_DECK_CACHE_PREFIX}${data.dateKey}`, JSON.stringify(data))
  } catch {
    // Ignore storage write errors on constrained devices
  }
}
