import type { OhlcvCandle } from '@tapcheck/shared'
import type { TapCheckWidgetSnapshot } from '@/src/widget/TapCheckWidget'

export type TrainTimeframe = '1h' | '1d'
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
}

export interface TrainPredictRequest {
  sessionId: string
  stepToken: string
  direction: TrainDirection
  ownerId?: string
}

export interface TrainPredictResponse {
  sessionId: string
  nextStepToken: string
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
