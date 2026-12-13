import { z } from 'zod';
import { OhlcvCandleSchema, isValidSolanaAddress } from './schemas';

export const TRAIN_BASE_POINTS = 100;
export const TRAIN_MILESTONES = [10, 25, 50, 100] as const;

export type TrainMilestone = (typeof TRAIN_MILESTONES)[number];
export type TrainComboMultiplier = 1 | 2 | 3 | 4 | 5;

const SolanaAddressSchema = z
  .string()
  .trim()
  .refine((v) => isValidSolanaAddress(v), {
    message: 'Invalid Solana Base58 public key (expected 32 bytes)',
  });

/**
 * Returns the combo multiplier for consecutive correct Train predictions.
 */
export function getTrainComboMultiplier(combo: number): TrainComboMultiplier {
  if (!Number.isFinite(combo) || combo < 3) return 1;
  if (combo >= 20) return 5;
  if (combo >= 10) return 4;
  if (combo >= 5) return 3;
  return 2;
}

/**
 * Computes points awarded and active multiplier for a Train prediction step.
 */
export function computeTrainPredictionPoints(
  correct: boolean,
  nextCombo: number,
): { pointsAwarded: number; multiplier: TrainComboMultiplier } {
  if (!correct) {
    return { pointsAwarded: 0, multiplier: 1 };
  }
  const multiplier = getTrainComboMultiplier(nextCombo);
  return {
    pointsAwarded: TRAIN_BASE_POINTS * multiplier,
    multiplier,
  };
}

/**
 * Returns the milestone reached at `totalPredictions` (10, 25, 50, 100) or `null`.
 */
export function getTrainMilestoneReached(totalPredictions: number): TrainMilestone | null {
  for (const milestone of TRAIN_MILESTONES) {
    if (totalPredictions === milestone) {
      return milestone;
    }
  }
  return null;
}

export const TrainDirectionSchema = z.enum(['UP', 'DOWN']);
export type TrainDirection = z.infer<typeof TrainDirectionSchema>;

export const TrainTimeframeSchema = z.enum(['1h', '1d']);
export type TrainTimeframe = z.infer<typeof TrainTimeframeSchema>;

export const TrainDataStatusSchema = z.enum(['ready', 'preparing']);
export type TrainDataStatus = z.infer<typeof TrainDataStatusSchema>;

export const TrainAssetInfoSchema = z.object({
  mint: SolanaAddressSchema,
  symbol: z.string().min(1),
  name: z.string().min(1),
  poolAddress: z.string().min(1),
  poolLiquidityUsd: z.number().nonnegative().nullable(),
  timeframe: TrainTimeframeSchema,
});
export type TrainAssetInfo = z.infer<typeof TrainAssetInfoSchema>;

export const TrainHudStatsSchema = z.object({
  score: z.number().int().nonnegative(),
  combo: z.number().int().nonnegative(),
  multiplier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  bestCombo: z.number().int().nonnegative(),
  totalPredictions: z.number().int().nonnegative(),
  correctPredictions: z.number().int().nonnegative(),
  incorrectPredictions: z.number().int().nonnegative(),
  accuracyPct: z.number().min(0).max(100),
  personalBestScore: z.number().int().nonnegative(),
  personalBestCombo: z.number().int().nonnegative(),
});
export type TrainHudStats = z.infer<typeof TrainHudStatsSchema>;

export const TrainUserStatsSchema = z.object({
  ownerId: z.string().min(1),
  personalBestScore: z.number().int().nonnegative(),
  personalBestCombo: z.number().int().nonnegative(),
  lifetimePredictions: z.number().int().nonnegative(),
  lifetimeCorrect: z.number().int().nonnegative(),
  lifetimeIncorrect: z.number().int().nonnegative(),
  lifetimeAccuracyPct: z.number().min(0).max(100),
  sessionsCompleted: z.number().int().nonnegative(),
  recentSegmentIds: z.array(z.string()),
  updatedAt: z.string(),
});
export type TrainUserStats = z.infer<typeof TrainUserStatsSchema>;

export const TrainSessionStartRequestSchema = z.object({
  ownerId: z.string().trim().min(1).max(64).optional(),
  timeframe: TrainTimeframeSchema.default('1h'),
  excludeSegmentIds: z.array(z.string().min(1)).max(50).optional(),
  asset: z.string().trim().min(1).max(64).optional(),
  symbol: z.string().trim().min(1).max(64).optional(),
  mint: z.string().trim().min(1).max(64).optional(),
});
export type TrainSessionStartRequest = z.infer<typeof TrainSessionStartRequestSchema>;

export const TrainSessionStartResponseSchema = z.object({
  sessionId: z.string().min(1),
  stepToken: z.string().min(1),
  segmentId: z.string().min(1),
  asset: TrainAssetInfoSchema,
  timeframe: TrainTimeframeSchema,
  visibleCandles: z.array(OhlcvCandleSchema).min(1),
  remainingInSegment: z.number().int().nonnegative(),
  stats: TrainHudStatsSchema,
  segmentTransition: z.boolean(),
  dataStatus: TrainDataStatusSchema,
  startedAt: z.string(),
  updatedAt: z.string(),
  patternCategory: z.enum(['bullish', 'bearish', 'mixed']).optional(),
  qualityScore: z.number().finite().min(0).max(100).optional(),
  poolSource: z.string().min(1).optional(),
});
export type TrainSessionStartResponse = z.infer<typeof TrainSessionStartResponseSchema>;

export const TrainPredictRequestSchema = z.object({
  sessionId: z.string().trim().min(1),
  stepToken: z.string().trim().min(1),
  direction: TrainDirectionSchema,
  ownerId: z.string().trim().min(1).max(64).optional(),
});
export type TrainPredictRequest = z.infer<typeof TrainPredictRequestSchema>;

export const TrainPredictResponseSchema = z.object({
  sessionId: z.string().min(1),
  stepToken: z.string().min(1).nullable(),
  nextStepToken: z.string().min(1).nullable(),
  segmentId: z.string().min(1),
  asset: TrainAssetInfoSchema,
  timeframe: TrainTimeframeSchema,
  prediction: TrainDirectionSchema,
  predictedDirection: TrainDirectionSchema,
  actualDirection: TrainDirectionSchema,
  correct: z.boolean(),
  pointsAwarded: z.number().int().nonnegative(),
  movePct: z.number().finite(),
  revealedCandle: OhlcvCandleSchema,
  visibleCandles: z.array(OhlcvCandleSchema).min(1),
  remainingInSegment: z.number().int().nonnegative(),
  segmentTransition: z.boolean(),
  milestoneReached: z.union([
    z.literal(10),
    z.literal(25),
    z.literal(50),
    z.literal(100),
    z.null(),
  ]),
  stats: TrainHudStatsSchema,
  dataStatus: TrainDataStatusSchema,
  updatedAt: z.string(),
  message: z.string().optional(),
});
export type TrainPredictResponse = z.infer<typeof TrainPredictResponseSchema>;

export const TrainSessionEndRequestSchema = z.object({
  sessionId: z.string().trim().min(1),
  ownerId: z.string().trim().min(1).max(64).optional(),
});
export type TrainSessionEndRequest = z.infer<typeof TrainSessionEndRequestSchema>;

export const TrainSessionEndResponseSchema = z.object({
  sessionId: z.string().min(1),
  ownerId: z.string().min(1),
  totalPredictions: z.number().int().nonnegative(),
  correctPredictions: z.number().int().nonnegative(),
  incorrectPredictions: z.number().int().nonnegative(),
  accuracyPct: z.number().min(0).max(100),
  highestCombo: z.number().int().nonnegative(),
  totalScore: z.number().int().nonnegative(),
  personalBestScore: z.number().int().nonnegative(),
  previousPersonalBestScore: z.number().int().nonnegative(),
  isNewPersonalBest: z.boolean(),
  personalBestCombo: z.number().int().nonnegative(),
  segmentsPlayed: z.number().int().nonnegative(),
  endedAt: z.string(),
});
export type TrainSessionEndResponse = z.infer<typeof TrainSessionEndResponseSchema>;

export const WidgetPinSnapshotSchema = z
  .object({
    priceUsd: z.number().finite().nullable().optional(),
    priceChange24hPct: z.number().finite().nullable().optional(),
    riskScore: z.number().finite().nullable().optional(),
    overallStatus: z.string().nullable().optional(),
    exitBadge: z.string().nullable().optional(),
    neuralAction: z.string().nullable().optional(),
    actionLabel: z.string().nullable().optional(),
    dropProb24hPct: z.number().finite().nullable().optional(),
    agreementCount: z.number().int().nullable().optional(),
    tp1Usd: z.number().finite().nullable().optional(),
    slUsd: z.number().finite().nullable().optional(),
    exitSlippagePct: z.number().finite().nullable().optional(),
    exit1kUsd: z.number().finite().nullable().optional(),
    tagline: z.string().nullable().optional(),
    sparklinePrices: z.array(z.number().finite().positive()).max(48).optional(),
    updatedAt: z.string().optional(),
  })
  .passthrough();
export type WidgetPinSnapshot = z.infer<typeof WidgetPinSnapshotSchema>;

export const WidgetPinItemSchema = z.object({
  mint: SolanaAddressSchema,
  symbol: z.string().trim().min(1).max(24),
  name: z.string().trim().min(1).max(64).nullable(),
  pinnedAt: z.string(),
  updatedAt: z.string(),
  snapshot: WidgetPinSnapshotSchema.nullable().optional(),
});
export type WidgetPinItem = z.infer<typeof WidgetPinItemSchema>;

export const WidgetPinsResponseSchema = z.object({
  walletAddress: SolanaAddressSchema,
  activeMint: SolanaAddressSchema.nullable(),
  pins: z.array(WidgetPinItemSchema),
  updatedAt: z.string(),
});
export type WidgetPinsResponse = z.infer<typeof WidgetPinsResponseSchema>;

export const CreateWidgetPinRequestSchema = z.object({
  walletAddress: SolanaAddressSchema,
  mint: SolanaAddressSchema,
  symbol: z.string().trim().min(1).max(24),
  name: z
    .union([z.string().trim().max(64), z.null()])
    .optional()
    .transform((v) => (typeof v === 'string' ? (v.length > 0 ? v : null) : v)),
  setActive: z.boolean().optional(),
  snapshot: WidgetPinSnapshotSchema.nullable().optional(),
});
export type CreateWidgetPinRequest = z.infer<typeof CreateWidgetPinRequestSchema>;

export const CreateWidgetPinResponseSchema = z.object({
  pin: WidgetPinItemSchema,
  alreadyPinned: z.boolean(),
  activeMint: SolanaAddressSchema.nullable(),
  pins: z.array(WidgetPinItemSchema),
  updatedAt: z.string(),
});
export type CreateWidgetPinResponse = z.infer<typeof CreateWidgetPinResponseSchema>;

export const DeleteWidgetPinResponseSchema = z.object({
  deleted: z.literal(true),
  mint: SolanaAddressSchema,
  walletAddress: SolanaAddressSchema,
  activeMint: SolanaAddressSchema.nullable(),
  pins: z.array(WidgetPinItemSchema),
  updatedAt: z.string(),
});
export type DeleteWidgetPinResponse = z.infer<typeof DeleteWidgetPinResponseSchema>;
