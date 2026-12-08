import { z } from 'zod';
import { OhlcvCandleSchema, type OhlcvCandle } from './schemas';

export const TraderArchetypeSchema = z.enum([
  'DIAMOND_VAULT',
  'PAPER_HANDS',
  'RUG_DODGER',
  'LONGTAIL_HUNTER',
]);
export type TraderArchetype = z.infer<typeof TraderArchetypeSchema>;

export const InstinctRankTierSchema = z.enum([
  'ROOKIE',
  'SCOUT',
  'SHARK',
  'ORACLE',
  'SOVEREIGN',
]);
export type InstinctRankTier = z.infer<typeof InstinctRankTierSchema>;

export const MirrorPresetIdSchema = z.enum(['demo', 'degen', 'diamond']);
export type MirrorPresetId = z.infer<typeof MirrorPresetIdSchema>;

export const MissedTradeKindSchema = z.enum(['PAPER_HANDS', 'BEST_DODGE']);
export type MissedTradeKind = z.infer<typeof MissedTradeKindSchema>;

export const MissedTradeItemSchema = z.object({
  mint: z.string().min(32),
  symbol: z.string().min(1),
  name: z.string().min(1),
  soldQty: z.number().nonnegative(),
  exitPriceUsd: z.number().positive(),
  currentPriceUsd: z.number().nonnegative(),
  exitValueUsd: z.number().nonnegative(),
  currentValueUsd: z.number().nonnegative(),
  missedDeltaUsd: z.number(),
  missedDeltaPct: z.number(),
  kind: MissedTradeKindSchema,
  tradedAt: z.string(),
  exitOhlcvCandles: z.array(OhlcvCandleSchema).optional(),
  exitCandleIndex: z.number().int().nonnegative().optional(),
});
export type MissedTradeItem = z.infer<typeof MissedTradeItemSchema>;

export const WalletMirrorResponseSchema = z.object({
  wallet: z.string().min(1),
  displayLabel: z.string().min(1),
  isDemo: z.boolean(),
  archetype: TraderArchetypeSchema,
  archetypeTitle: z.string().min(1),
  archetypeCopy: z.string().min(1),
  totalMissedUsd: z.number().nonnegative(),
  totalDodgedUsd: z.number().nonnegative(),
  solBenchmarkDeltaPct: z.number(),
  actualPortfolioUsd: z.number().nonnegative(),
  ifHeldSolUsd: z.number().nonnegative(),
  paperHandsTop: z.array(MissedTradeItemSchema),
  bestDodges: z.array(MissedTradeItemSchema),
  updatedAt: z.string(),
  stale: z.boolean().optional(),
});
export type WalletMirrorResponse = z.infer<typeof WalletMirrorResponseSchema>;

export const DailyCandleOutcomeSchema = z.enum(['PUMP', 'DUMP']);
export type DailyCandleOutcome = z.infer<typeof DailyCandleOutcomeSchema>;

export const DailyCandleCardSchema = z.object({
  id: z.string().min(1),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  index: z.number().int().min(0),
  mint: z.string().min(32),
  symbol: z.string().min(1),
  name: z.string().min(1),
  visibleCandles: z.array(OhlcvCandleSchema).min(1),
  revealCandles: z.array(OhlcvCandleSchema).min(1),
  outcome: DailyCandleOutcomeSchema,
  movePct: z.number(),
  liquidityUsd: z.number().nonnegative(),
  exit1kSlippagePct: z.number().min(0).max(100).nullable(),
  quickRiskLabel: z.string().min(1),
  timeframeLabel: z.string().min(1).optional(),
});
export type DailyCandleCard = z.infer<typeof DailyCandleCardSchema>;

export const DailyChallengeResponseSchema = z.object({
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  challengeNumber: z.number().int().positive(),
  cards: z.array(DailyCandleCardSchema),
  updatedAt: z.string(),
  stale: z.boolean().optional(),
});
export type DailyChallengeResponse = z.infer<typeof DailyChallengeResponseSchema>;

export const EndlessRunStatsSchema = z.object({
  currentStreak: z.number().int().nonnegative(),
  bestStreak: z.number().int().nonnegative(),
  comboMultiplier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5)]),
  practiceBankrollUsd: z.number().min(100),
  totalPlayed: z.number().int().nonnegative(),
  correctCount: z.number().int().nonnegative(),
  rankTier: InstinctRankTierSchema,
});
export type EndlessRunStats = z.infer<typeof EndlessRunStatsSchema>;

export const EndlessDeckResponseSchema = z.object({
  deckId: z.string().min(1),
  cursor: z.number().int().nonnegative(),
  nextCursor: z.number().int().nonnegative(),
  hasMore: z.literal(true),
  totalDeckSize: z.number().int().positive(),
  cards: z.array(DailyCandleCardSchema),
  updatedAt: z.string(),
  stale: z.boolean().optional(),
});
export type EndlessDeckResponse = z.infer<typeof EndlessDeckResponseSchema>;

export const INITIAL_ENDLESS_RUN_STATS: EndlessRunStats = {
  currentStreak: 0,
  bestStreak: 0,
  comboMultiplier: 1,
  practiceBankrollUsd: 1000,
  totalPlayed: 0,
  correctCount: 0,
  rankTier: 'ROOKIE',
};

export interface ClassifyTraderArchetypeInput {
  totalMissedUsd: number;
  totalDodgedUsd: number;
  paperHandsCount: number;
  bestDodgeCount: number;
  tradeCount: number;
  distinctMintsCount?: number;
  solBenchmarkDeltaPct?: number;
}

export interface TraderArchetypeClassification {
  archetype: TraderArchetype;
  archetypeTitle: string;
  archetypeCopy: string;
}

export interface WhatIfReturnResult {
  valid: boolean;
  principalUsd: number;
  units: number;
  currentValueUsd: number;
  deltaUsd: number;
  deltaPct: number;
  multiple: number;
}

export interface SplitCandlesResult {
  visibleCandles: OhlcvCandle[];
  revealCandles: OhlcvCandle[];
  outcome: DailyCandleOutcome;
  movePct: number;
}

export function round2(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Formats a Solana token ticker with a single leading `$` and uppercase letters (never `$$`).
 */
export function formatTicker(symbol: string | null | undefined): string {
  const cleaned = (symbol ?? '').trim().replace(/^\$+/, '').toUpperCase();
  return cleaned.length > 0 ? `$${cleaned}` : '$TOKEN';
}

function clampNonNegative(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, value);
}

/**
 * Classifies a Solana trader into a deterministic HINDSIGHT archetype based on
 * realized exit performance vs. current spot prices and trade breadth.
 */
export function classifyTraderArchetype(
  input: ClassifyTraderArchetypeInput,
): TraderArchetypeClassification {
  const totalMissedUsd = clampNonNegative(input.totalMissedUsd);
  const totalDodgedUsd = clampNonNegative(input.totalDodgedUsd);
  const paperHandsCount = clampNonNegative(input.paperHandsCount);
  const bestDodgeCount = clampNonNegative(input.bestDodgeCount);
  const tradeCount = clampNonNegative(input.tradeCount);
  const distinctMintsCount = clampNonNegative(
    input.distinctMintsCount ?? paperHandsCount + bestDodgeCount,
  );

  if (tradeCount <= 0) {
    return {
      archetype: 'DIAMOND_VAULT',
      archetypeTitle: 'Diamond Vault',
      archetypeCopy: 'No recent Solana DEX exits found — holding steady on-chain.',
    };
  }

  if (
    (totalMissedUsd > totalDodgedUsd * 1.25 && totalMissedUsd >= 50) ||
    (paperHandsCount > bestDodgeCount && totalMissedUsd > totalDodgedUsd)
  ) {
    return {
      archetype: 'PAPER_HANDS',
      archetypeTitle: 'Certified Paper Hands',
      archetypeCopy:
        'Exited winning Solana positions early before their major follow-through rallies.',
    };
  }

  if (
    (totalDodgedUsd > totalMissedUsd * 1.25 && totalDodgedUsd >= 50) ||
    (bestDodgeCount > paperHandsCount && totalDodgedUsd >= totalMissedUsd)
  ) {
    return {
      archetype: 'RUG_DODGER',
      archetypeTitle: 'Apex Rug Dodger',
      archetypeCopy:
        'Rotated out ahead of sharp drawdowns, preserving capital before pools bled.',
    };
  }

  if (distinctMintsCount >= 4 || tradeCount >= 8) {
    return {
      archetype: 'LONGTAIL_HUNTER',
      archetypeTitle: 'Long-Tail Hunter',
      archetypeCopy:
        'Actively rotating across emerging Solana DEX pools with balanced wins and dodges.',
    };
  }

  return {
    archetype: 'DIAMOND_VAULT',
    archetypeTitle: 'Diamond Vault',
    archetypeCopy:
      'Disciplined execution with minimal regret across recent Solana DEX positions.',
  };
}

/**
 * Computes counterfactual USD return if `principalUsd` entered at `entryPrice` and is now at `currentPrice`.
 */
export function computeWhatIfReturn(
  entryPrice: number,
  currentPrice: number,
  principalUsd: number,
): WhatIfReturnResult {
  const safePrincipal =
    typeof principalUsd === 'number' && Number.isFinite(principalUsd) && principalUsd > 0
      ? round2(principalUsd)
      : 0;

  if (
    typeof entryPrice !== 'number' ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    typeof currentPrice !== 'number' ||
    !Number.isFinite(currentPrice) ||
    currentPrice < 0 ||
    typeof principalUsd !== 'number' ||
    !Number.isFinite(principalUsd) ||
    principalUsd <= 0
  ) {
    return {
      valid: false,
      principalUsd: safePrincipal,
      units: 0,
      currentValueUsd: 0,
      deltaUsd: 0,
      deltaPct: 0,
      multiple: 0,
    };
  }

  const units = principalUsd / entryPrice;
  const currentValueUsd = round2(units * currentPrice);
  const deltaUsd = round2(currentValueUsd - principalUsd);
  const deltaPct = round2(((currentPrice - entryPrice) / entryPrice) * 100);
  const multiple = Number((currentPrice / entryPrice).toFixed(4));

  return {
    valid: true,
    principalUsd: safePrincipal,
    units,
    currentValueUsd,
    deltaUsd,
    deltaPct,
    multiple,
  };
}

/**
 * Formats a Wordle-style shareable text summary for the Daily Candle Challenge.
 */
export function formatWordleShareText(
  challengeNumber: number,
  results: readonly boolean[],
  streakDays: number,
  seekerVerified: boolean,
): string {
  const safeNumber =
    typeof challengeNumber === 'number' && Number.isFinite(challengeNumber)
      ? Math.max(1, Math.floor(challengeNumber))
      : 1;
  const paddedNum = String(safeNumber).padStart(3, '0');
  const correct = results.filter(Boolean).length;
  const total = results.length;
  const grid = results.map((ok) => (ok ? '🟩' : '🟥')).join('');
  const safeStreak =
    typeof streakDays === 'number' && Number.isFinite(streakDays)
      ? Math.max(0, Math.floor(streakDays))
      : 0;

  const base = `HINDSIGHT #${paddedNum} · ${correct}/${total} ${grid} · 🔥 ${safeStreak}d Streak`;
  return seekerVerified ? `${base} · 🛡️ Seeker Verified` : base;
}

const DAILY_EPOCH_UTC_MS = Date.UTC(2026, 0, 1);
const MS_PER_DAY = 86_400_000;

/**
 * Returns deterministic 1-indexed challenge number from a UTC `YYYY-MM-DD` date key.
 */
export function getDailyChallengeNumber(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) {
    return 1;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const targetMs = Date.UTC(year, month, day);
  if (!Number.isFinite(targetMs)) {
    return 1;
  }
  const diffDays = Math.floor((targetMs - DAILY_EPOCH_UTC_MS) / MS_PER_DAY) + 1;
  return Math.max(1, diffDays);
}

/**
 * Sorts OHLCV candles ascending by timestamp and splits into 70% visible / 30% reveal.
 */
export function splitCandlesForReveal(candles: readonly OhlcvCandle[]): SplitCandlesResult | null {
  const valid = candles
    .filter(
      (c) =>
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        Number.isFinite(c.volume) &&
        c.close > 0,
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length < 2) {
    return null;
  }

  const splitIdx = Math.max(1, Math.min(valid.length - 1, Math.round(valid.length * 0.7)));
  const visibleCandles = valid.slice(0, splitIdx);
  const revealCandles = valid.slice(splitIdx);

  const anchorClose = visibleCandles[visibleCandles.length - 1].close;
  const finalClose = revealCandles[revealCandles.length - 1].close;
  if (!Number.isFinite(anchorClose) || anchorClose <= 0 || !Number.isFinite(finalClose)) {
    return null;
  }

  const movePct = round2(((finalClose - anchorClose) / anchorClose) * 100);
  const outcome: DailyCandleOutcome = movePct >= 0 ? 'PUMP' : 'DUMP';

  return {
    visibleCandles,
    revealCandles,
    outcome,
    movePct,
  };
}

/**
 * Estimates $1,000 sell slippage percentage using constant-product pool depth.
 */
export function estimateExit1kSlippageFromLiquidity(
  liquidityUsd: number | null | undefined,
): number | null {
  if (typeof liquidityUsd !== 'number' || !Number.isFinite(liquidityUsd) || liquidityUsd <= 0) {
    return null;
  }
  const effectiveDepth = Math.max(100, liquidityUsd / 2);
  const slippagePct = (1000 / (effectiveDepth + 1000)) * 100;
  return Math.min(100, Math.max(0, round2(slippagePct)));
}

const SKR_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.skr$/;

/**
 * Validates single-label `.skr` Seeker domain names (case-insensitive).
 */
export function isValidSkrDomain(input: string): boolean {
  const normalized = input.trim().toLowerCase();
  return SKR_DOMAIN_RE.test(normalized);
}

/**
 * Maps Endless Arena streak, accuracy percentage, and volume to an instinct rank tier.
 */
export function computeInstinctRankTier(
  bestStreak: number,
  accuracyPct: number,
  totalPlayed: number,
): InstinctRankTier {
  const safeStreak = Number.isFinite(bestStreak) ? Math.max(0, Math.floor(bestStreak)) : 0;
  const safeAcc = Number.isFinite(accuracyPct) ? Math.max(0, accuracyPct) : 0;
  const safePlayed = Number.isFinite(totalPlayed) ? Math.max(0, Math.floor(totalPlayed)) : 0;

  if (safeStreak >= 10 && safeAcc >= 75 && safePlayed >= 15) {
    return 'SOVEREIGN';
  }
  if (safeStreak >= 7 && safeAcc >= 65 && safePlayed >= 10) {
    return 'ORACLE';
  }
  if (safeStreak >= 4 && safeAcc >= 55 && safePlayed >= 5) {
    return 'SHARK';
  }
  if (safeStreak >= 2 || safePlayed >= 3) {
    return 'SCOUT';
  }
  return 'ROOKIE';
}

export interface EndlessOutcomeResult {
  nextStats: EndlessRunStats;
  isCorrect: boolean;
  pnlUsd: number;
}

/**
 * Applies a single blind-candle prediction outcome to Endless Arena practice stats.
 */
export function applyEndlessOutcome(
  stats: EndlessRunStats,
  card: DailyCandleCard,
  pick: DailyCandleOutcome,
): EndlessOutcomeResult {
  const isCorrect = card.outcome === pick;
  const baseBankroll =
    typeof stats.practiceBankrollUsd === 'number' &&
    Number.isFinite(stats.practiceBankrollUsd) &&
    stats.practiceBankrollUsd >= 100
      ? stats.practiceBankrollUsd
      : 1000;
  const clampedMoveFrac =
    Math.min(50, Math.abs(Number.isFinite(card.movePct) ? card.movePct : 0)) / 100;

  const totalPlayed = Math.max(0, Math.floor(stats.totalPlayed)) + 1;
  const prevCorrect = Math.max(0, Math.floor(stats.correctCount));
  const correctCount = isCorrect ? prevCorrect + 1 : prevCorrect;
  const prevStreak = Math.max(0, Math.floor(stats.currentStreak));
  const prevBest = Math.max(0, Math.floor(stats.bestStreak));

  let currentStreak = 0;
  let bestStreak = prevBest;
  let comboMultiplier: 1 | 2 | 3 | 5 = 1;
  let nextBankroll = baseBankroll;
  let pnlUsd = 0;

  if (isCorrect) {
    currentStreak = prevStreak + 1;
    bestStreak = Math.max(prevBest, currentStreak);
    comboMultiplier =
      currentStreak >= 7 ? 5 : currentStreak >= 4 ? 3 : currentStreak >= 2 ? 2 : 1;
    const effGain = Math.min(0.65, clampedMoveFrac * (1 + (comboMultiplier - 1) * 0.15));
    const rawGain = round2(baseBankroll * effGain);
    nextBankroll = round2(Math.min(1_000_000, baseBankroll + rawGain));
    pnlUsd = round2(nextBankroll - baseBankroll);
  } else {
    currentStreak = 0;
    comboMultiplier = 1;
    const rawLoss = round2(baseBankroll * Math.min(0.45, clampedMoveFrac));
    nextBankroll = round2(Math.max(100, baseBankroll - rawLoss));
    pnlUsd = round2(nextBankroll - baseBankroll);
  }

  const accuracyPct = totalPlayed > 0 ? (correctCount / totalPlayed) * 100 : 0;
  const rankTier = computeInstinctRankTier(bestStreak, accuracyPct, totalPlayed);

  return {
    nextStats: {
      currentStreak,
      bestStreak,
      comboMultiplier,
      practiceBankrollUsd: nextBankroll,
      totalPlayed,
      correctCount,
      rankTier,
    },
    isCorrect,
    pnlUsd,
  };
}
