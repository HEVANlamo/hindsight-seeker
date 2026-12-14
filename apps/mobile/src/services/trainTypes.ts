import type { OhlcvCandle } from '@tapcheck/shared'
import type { TapCheckWidgetSnapshot } from '@/src/widget/TapCheckWidget'

export type TrainTimeframe = '5m' | '15m' | '1h' | '1d'
export type TrainDirection = 'UP' | 'DOWN'
export type TrainMilestone = 10 | 25 | 50 | 100
export type TrainDataStatus = 'ready' | 'preparing'
export type TrainInputMethod = 'tilt' | 'swipe' | 'buttons'

export interface TrainAssetInfo {
  mint: string
  symbol: string
  name: string
  poolAddress: string
  poolLiquidityUsd: number | null
  coinId?: string
  timeframe?: TrainTimeframe
}

export interface TrainPrecomputedIndicators {
  version: string
  source: 'precomputed_cache' | 'computed_full_series'
  warmupCandlesUsed: number
  ema: {
    '9': (number | null)[]
    '20': (number | null)[]
    '50': (number | null)[]
    '200': (number | null)[]
  }
  sma: {
    '20': (number | null)[]
    '50': (number | null)[]
    '200': (number | null)[]
  }
  vwap: { available: boolean; values: (number | null)[] }
  rsi14: (number | null)[]
  macd: {
    macd: (number | null)[]
    signal: (number | null)[]
    histogram: (number | null)[]
  }
  stochRsi: { k: (number | null)[]; d: (number | null)[] }
  bollinger: {
    upper: (number | null)[]
    middle: (number | null)[]
    lower: (number | null)[]
  }
  atr14: (number | null)[]
  volume: {
    hasVolume: boolean
    volumeMa20: (number | null)[]
    rvol: (number | null)[]
    spikeFlags: boolean[]
    latestVolume: number | null
    latestVolumeMa: number | null
    latestRvol: number | null
    rvolClassification:
      | 'Very Low Volume'
      | 'Low Volume'
      | 'Normal Volume'
      | 'High Volume'
      | 'Very High Volume'
      | 'Insufficient Data'
    volumeTrend: 'Above Average' | 'Near Average' | 'Below Average' | 'Insufficient Data'
  }
}

export interface TrainCustomIndicatorOverrides {
  ema?: Record<string, (number | null)[]>
  sma?: { period: number; values: (number | null)[] }
  rsi?: { period: number; values: (number | null)[] }
  atr?: { period: number; values: (number | null)[] }
  bollinger?: {
    period: number
    stdDev: number
    upper: (number | null)[]
    middle: (number | null)[]
    lower: (number | null)[]
  }
  volumeMa?: { period: number; values: (number | null)[] }
}

export interface TrainSessionIndicatorsRequest {
  sessionId: string
  ownerId?: string
  smaPeriod?: number
  rsiPeriod?: number
  atrPeriod?: number
  bollingerPeriod?: number
  bollingerStdDev?: number
  volumeMaPeriod?: number
  emaPeriods?: number[]
}

export interface TrainSessionIndicatorsResponse {
  sessionId?: string
  segmentId?: string
  precomputedIndicators?: TrainPrecomputedIndicators
  customIndicators?: TrainCustomIndicatorOverrides
  sma?: { period: number; values: (number | null)[] }
  rsi?: { period: number; values: (number | null)[] }
  atr?: { period: number; values: (number | null)[] }
  bollinger?: {
    period: number
    stdDev: number
    upper: (number | null)[]
    middle: (number | null)[]
    lower: (number | null)[]
  }
  volumeMa?: { period: number; values: (number | null)[] }
  updatedAt?: string
}

export interface TrainSessionStats {
  score: number
  combo: number
  multiplier: number
  bestCombo: number
  totalPredictions: number
  correctPredictions: number
  incorrectPredictions: number
  accuracyPct: number
  personalBestScore: number
  personalBestCombo: number
}

export interface TrainStartRequest {
  ownerId?: string
  timeframe?: TrainTimeframe
  asset?: string
  excludeSegmentIds?: string[]
}

export interface TrainStartResponse {
  sessionId: string
  stepToken: string
  stepId?: string
  stepSequence?: number
  segmentId: string
  asset: TrainAssetInfo
  timeframe: TrainTimeframe
  visibleCandles: OhlcvCandle[]
  remainingInSegment: number
  stats: TrainSessionStats
  segmentTransition: boolean
  dataStatus: TrainDataStatus
  updatedAt: string
  patternCategory?: 'bullish' | 'bearish' | 'mixed'
  qualityScore?: number
  poolSource?: string
  roundNumber?: number
  predictionsInRound?: number
  maxPredictionsPerRound?: number
  remainingInRound?: number
  roundsCompleted?: number
  nextRoundPreloaded?: boolean
  precomputedIndicators?: TrainPrecomputedIndicators
}

export interface TrainPredictRequest {
  sessionId: string
  stepToken: string
  direction: TrainDirection
  ownerId?: string
  predictionRequestId?: string
}

export interface TrainPredictResponse {
  sessionId: string
  nextStepToken: string | null
  stepToken?: string | null
  predictionRequestId?: string
  idempotentReplay?: boolean
  stepId?: string
  stepSequence?: number
  prediction: TrainDirection
  actualDirection: TrainDirection
  correct: boolean
  pointsAwarded: number
  revealedCandle: OhlcvCandle
  movePct: number
  milestoneReached: TrainMilestone | null
  segmentTransition: boolean
  segmentId: string
  asset: TrainAssetInfo
  timeframe: TrainTimeframe
  visibleCandles: OhlcvCandle[]
  remainingInSegment: number
  stats: TrainSessionStats
  dataStatus: TrainDataStatus
  updatedAt: string
  roundNumber?: number
  predictionsInRound?: number
  maxPredictionsPerRound?: number
  remainingInRound?: number
  roundCompleted?: boolean
  roundsCompleted?: number
  previousAsset?: TrainAssetInfo
  nextRoundPreloaded?: boolean
  precomputedIndicators?: TrainPrecomputedIndicators
}

export interface TrainSessionStatusRequest {
  sessionId: string
  ownerId?: string
  predictionRequestId?: string
}

export interface TrainSessionStatusResponse {
  sessionId: string
  active: boolean
  ended: boolean
  stepToken: string | null
  stepId: string
  stepSequence: number
  segmentId: string
  asset: TrainAssetInfo
  timeframe: TrainTimeframe
  visibleCandles: OhlcvCandle[]
  remainingInSegment: number
  roundNumber: number
  predictionsInRound: number
  maxPredictionsPerRound: number
  remainingInRound: number
  roundsCompleted: number
  nextRoundPreloaded: boolean
  precomputedIndicators?: TrainPrecomputedIndicators
  stats: TrainSessionStats
  dataStatus: TrainDataStatus
  updatedAt: string
  requestStatus?: 'completed' | 'not_found'
  predictionResult?: TrainPredictResponse
}

export interface TrainEndRequest {
  sessionId: string
  ownerId?: string
}

export interface TrainEndResponse {
  sessionId: string
  totalPredictions: number
  correctPredictions: number
  incorrectPredictions: number
  accuracyPct: number
  highestCombo: number
  totalScore: number
  personalBestScore: number
  personalBestCombo: number
  isNewPersonalBest: boolean
  previousPersonalBestScore: number
  endedAt: string
  roundsCompleted?: number
  coinsPlayed?: number
}

export interface TrainStatsResponse {
  personalBestScore: number
  personalBestCombo: number
  lifetimePredictions: number
  lifetimeCorrect: number
  lifetimeAccuracyPct: number
  recentSegmentIds: string[]
}

export interface WidgetPinItem {
  mint: string
  symbol: string
  name: string | null
  pinnedAt: string
  snapshot?: TapCheckWidgetSnapshot
}

export interface WidgetPinsListResponse {
  walletAddress: string
  activeMint: string | null
  pins: WidgetPinItem[]
  updatedAt: string
}

export interface WidgetPinUpsertRequest {
  walletAddress: string
  mint: string
  symbol: string
  name?: string
  setActive?: boolean
  snapshot?: TapCheckWidgetSnapshot
}

export interface WidgetPinUpsertResponse {
  alreadyPinned: boolean
  activeMint: string
  pins: WidgetPinItem[]
  updatedAt: string
}

export interface WidgetPinDeleteResponse {
  walletAddress: string
  activeMint: string | null
  pins: WidgetPinItem[]
  updatedAt: string
}

export interface TrainSettings {
  inputMethod: TrainInputMethod
  tiltSensitivity: number
  tiltDeadzone: number
  hapticsEnabled: boolean
  timeframe: TrainTimeframe
}

export interface TrainIndicatorConfig {
  emaPeriods: number[]
  smaEnabled: boolean
  smaPeriod: number
  vwapEnabled: boolean
  rsiEnabled: boolean
  rsiPeriod: number
  macdEnabled: boolean
  stochRsiEnabled: boolean
  bollingerEnabled: boolean
  bollingerPeriod: number
  bollingerStdDev: number
  atrEnabled: boolean
  atrPeriod: number
  volumeEnabled: boolean
  rvolEnabled: boolean
  volumeMaEnabled: boolean
  volumeMaPeriod: number
}
