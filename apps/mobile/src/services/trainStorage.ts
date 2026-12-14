import AsyncStorage from '@react-native-async-storage/async-storage'
import type {
  TrainIndicatorConfig,
  TrainInputMethod,
  TrainSettings,
  TrainTimeframe,
} from '@/src/services/trainTypes'

const TRAIN_SETTINGS_KEY_PREFIX = 'hindsight:train:settings:v1:'
const TRAIN_INDICATORS_KEY_PREFIX = 'hindsight:train:indicators:v1:'
const TRAIN_BEST_KEY_PREFIX = 'hindsight:train:best:v1:'
const TRAIN_RECENT_SEGMENTS_KEY_PREFIX = 'hindsight:train:recent_segments:v1:'
const MAX_RECENT_TRAIN_SEGMENTS = 48

export const DEFAULT_TRAIN_SETTINGS: TrainSettings = {
  inputMethod: 'swipe',
  tiltSensitivity: 0.48,
  tiltDeadzone: 0.14,
  hapticsEnabled: true,
  timeframe: '5m',
}

export const DEFAULT_TRAIN_INDICATOR_CONFIG: TrainIndicatorConfig = {
  emaPeriods: [],
  smaEnabled: false,
  smaPeriod: 20,
  vwapEnabled: false,
  rsiEnabled: false,
  rsiPeriod: 14,
  macdEnabled: false,
  stochRsiEnabled: false,
  bollingerEnabled: false,
  bollingerPeriod: 20,
  bollingerStdDev: 2,
  atrEnabled: false,
  atrPeriod: 14,
  volumeEnabled: false,
  rvolEnabled: false,
  volumeMaEnabled: false,
  volumeMaPeriod: 20,
}

export interface LocalTrainBest {
  personalBestScore: number
  personalBestCombo: number
}

export function sanitizeInputMethod(val: unknown): TrainInputMethod {
  if (val === 'button' || val === 'buttons') return 'buttons'
  if (val === 'tilt' || val === 'swipe') return val
  return 'swipe'
}

function sanitizeTimeframe(val: unknown): TrainTimeframe {
  return val === '5m' || val === '15m' || val === '1h' || val === '1d' ? val : '5m'
}

export async function loadTrainSettings(ownerId: string): Promise<TrainSettings> {
  try {
    const raw = await AsyncStorage.getItem(`${TRAIN_SETTINGS_KEY_PREFIX}${ownerId}`)
    if (!raw) return { ...DEFAULT_TRAIN_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<TrainSettings> | null
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_TRAIN_SETTINGS }

    const tiltSensitivity =
      typeof parsed.tiltSensitivity === 'number' &&
      Number.isFinite(parsed.tiltSensitivity) &&
      parsed.tiltSensitivity >= 0.2 &&
      parsed.tiltSensitivity <= 0.85
        ? parsed.tiltSensitivity
        : DEFAULT_TRAIN_SETTINGS.tiltSensitivity

    const tiltDeadzone =
      typeof parsed.tiltDeadzone === 'number' &&
      Number.isFinite(parsed.tiltDeadzone) &&
      parsed.tiltDeadzone >= 0.05 &&
      parsed.tiltDeadzone <= 0.3
        ? parsed.tiltDeadzone
        : DEFAULT_TRAIN_SETTINGS.tiltDeadzone

    return {
      inputMethod: sanitizeInputMethod(parsed.inputMethod),
      tiltSensitivity,
      tiltDeadzone: Math.min(tiltDeadzone, Math.max(0.05, tiltSensitivity - 0.1)),
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean'
          ? parsed.hapticsEnabled
          : DEFAULT_TRAIN_SETTINGS.hapticsEnabled,
      timeframe: sanitizeTimeframe(parsed.timeframe),
    }
  } catch {
    return { ...DEFAULT_TRAIN_SETTINGS }
  }
}

export async function saveTrainSettings(
  ownerId: string,
  settings: TrainSettings,
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${TRAIN_SETTINGS_KEY_PREFIX}${ownerId}`,
      JSON.stringify(settings),
    )
  } catch {
    // Ignore storage failures
  }
}

export async function loadTrainIndicatorConfig(
  ownerId: string,
): Promise<TrainIndicatorConfig> {
  try {
    const raw = await AsyncStorage.getItem(`${TRAIN_INDICATORS_KEY_PREFIX}${ownerId}`)
    if (!raw) return { ...DEFAULT_TRAIN_INDICATOR_CONFIG, emaPeriods: [] }
    const parsed = JSON.parse(raw) as Partial<TrainIndicatorConfig> | null
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_TRAIN_INDICATOR_CONFIG, emaPeriods: [] }
    }
    const emaPeriods = Array.isArray(parsed.emaPeriods)
      ? parsed.emaPeriods.filter((p): p is number => [9, 20, 50, 200].includes(p))
      : []

    return {
      ...DEFAULT_TRAIN_INDICATOR_CONFIG,
      ...parsed,
      emaPeriods,
      smaPeriod:
        typeof parsed.smaPeriod === 'number' && parsed.smaPeriod >= 5 && parsed.smaPeriod <= 200
          ? Math.floor(parsed.smaPeriod)
          : DEFAULT_TRAIN_INDICATOR_CONFIG.smaPeriod,
      rsiPeriod:
        typeof parsed.rsiPeriod === 'number' && parsed.rsiPeriod >= 4 && parsed.rsiPeriod <= 50
          ? Math.floor(parsed.rsiPeriod)
          : DEFAULT_TRAIN_INDICATOR_CONFIG.rsiPeriod,
      atrPeriod:
        typeof parsed.atrPeriod === 'number' && parsed.atrPeriod >= 4 && parsed.atrPeriod <= 50
          ? Math.floor(parsed.atrPeriod)
          : DEFAULT_TRAIN_INDICATOR_CONFIG.atrPeriod,
      volumeMaPeriod:
        typeof parsed.volumeMaPeriod === 'number' &&
        parsed.volumeMaPeriod >= 5 &&
        parsed.volumeMaPeriod <= 50
          ? Math.floor(parsed.volumeMaPeriod)
          : DEFAULT_TRAIN_INDICATOR_CONFIG.volumeMaPeriod,
    }
  } catch {
    return { ...DEFAULT_TRAIN_INDICATOR_CONFIG, emaPeriods: [] }
  }
}

export async function saveTrainIndicatorConfig(
  ownerId: string,
  config: TrainIndicatorConfig,
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${TRAIN_INDICATORS_KEY_PREFIX}${ownerId}`,
      JSON.stringify(config),
    )
  } catch {
    // Ignore storage failures
  }
}

export async function loadLocalTrainBest(ownerId: string): Promise<LocalTrainBest> {
  try {
    const raw = await AsyncStorage.getItem(`${TRAIN_BEST_KEY_PREFIX}${ownerId}`)
    if (!raw) return { personalBestScore: 0, personalBestCombo: 0 }
    const parsed = JSON.parse(raw) as Partial<LocalTrainBest> | null
    return {
      personalBestScore:
        typeof parsed?.personalBestScore === 'number' && Number.isFinite(parsed.personalBestScore)
          ? Math.max(0, Math.floor(parsed.personalBestScore))
          : 0,
      personalBestCombo:
        typeof parsed?.personalBestCombo === 'number' && Number.isFinite(parsed.personalBestCombo)
          ? Math.max(0, Math.floor(parsed.personalBestCombo))
          : 0,
    }
  } catch {
    return { personalBestScore: 0, personalBestCombo: 0 }
  }
}

export async function saveLocalTrainBest(
  ownerId: string,
  best: LocalTrainBest,
): Promise<void> {
  try {
    await AsyncStorage.setItem(`${TRAIN_BEST_KEY_PREFIX}${ownerId}`, JSON.stringify(best))
  } catch {
    // Ignore storage failures
  }
}

function sanitizeRecentSegments(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const dedupedReversed: string[] = []
  for (let i = input.length - 1; i >= 0; i -= 1) {
    const raw = input[i]
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    dedupedReversed.push(trimmed)
    if (dedupedReversed.length >= MAX_RECENT_TRAIN_SEGMENTS) break
  }
  return dedupedReversed.reverse()
}

/**
 * Loads the persisted bounded list of recently played Train segment IDs for an owner.
 */
export async function loadRecentTrainSegments(ownerId: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(`${TRAIN_RECENT_SEGMENTS_KEY_PREFIX}${ownerId}`)
    if (!raw) return []
    return sanitizeRecentSegments(JSON.parse(raw) as unknown)
  } catch {
    return []
  }
}

/**
 * Persists up to the most recent 48 played Train segment IDs for an owner.
 */
export async function saveRecentTrainSegments(
  ownerId: string,
  segmentIds: readonly string[],
): Promise<void> {
  try {
    const sanitized = sanitizeRecentSegments(segmentIds)
    await AsyncStorage.setItem(
      `${TRAIN_RECENT_SEGMENTS_KEY_PREFIX}${ownerId}`,
      JSON.stringify(sanitized),
    )
  } catch {
    // Ignore storage failures
  }
}
