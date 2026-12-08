import { z } from 'zod';
import { RISK_THRESHOLDS, SAMPLE_TOKENS } from './constants';
import { OverallRiskStatusSchema, type OverallRiskStatus } from './schemas';

export const RadarBucketSchema = z.enum(['trending', 'new']);
export type RadarBucket = z.infer<typeof RadarBucketSchema>;

export const RadarSourceSchema = z.enum(['coingecko_pro', 'geckoterminal', 'fallback']);
export type RadarSource = z.infer<typeof RadarSourceSchema>;

export const RadarTokenItemSchema = z.object({
  mint: z.string().min(32),
  symbol: z.string().min(1),
  name: z.string().min(1),
  priceUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  liquidityUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  poolAgeHours: z.number().nullable(),
  bucket: RadarBucketSchema,
  quickStatus: OverallRiskStatusSchema,
  quickReason: z.string().min(1),
});
export type RadarTokenItem = z.infer<typeof RadarTokenItemSchema>;

export const RadarResponseSchema = z.object({
  updatedAt: z.string(),
  source: RadarSourceSchema,
  items: z.array(RadarTokenItemSchema),
});
export type RadarResponse = z.infer<typeof RadarResponseSchema>;

export interface ClassifyRadarQuickStatusInput {
  liquidityUsd: number | null;
  poolAgeHours: number | null;
  priceChange24hPct: number | null;
}

export interface RadarQuickStatusResult {
  quickStatus: OverallRiskStatus;
  quickReason: string;
}

function isFiniteNum(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Deterministic SAFE | WARN | DANGER classification for live Solana radar items
 * grounded in RISK_THRESHOLDS.
 */
export function classifyRadarQuickStatus(
  input: ClassifyRadarQuickStatusInput,
): RadarQuickStatusResult {
  const liq = isFiniteNum(input.liquidityUsd) ? Math.max(0, input.liquidityUsd) : null;
  const age = isFiniteNum(input.poolAgeHours) ? Math.max(0, input.poolAgeHours) : null;
  const change = isFiniteNum(input.priceChange24hPct) ? input.priceChange24hPct : null;

  // 1. DANGER checks
  if (liq !== null && liq < RISK_THRESHOLDS.LIQUIDITY_DANGER_USD) {
    return { quickStatus: 'DANGER', quickReason: 'Thin liquidity (<$10K)' };
  }
  if (age !== null && age < 2 && (liq === null || liq < 25_000)) {
    return { quickStatus: 'DANGER', quickReason: 'Brand-new thin pool (<2h)' };
  }
  if (change !== null && change <= -50) {
    return { quickStatus: 'DANGER', quickReason: 'Severe 24h drawdown' };
  }

  // 2. WARN checks
  if (liq === null) {
    return { quickStatus: 'WARN', quickReason: 'Liquidity data pending' };
  }
  if (liq < RISK_THRESHOLDS.LIQUIDITY_WARN_USD) {
    return { quickStatus: 'WARN', quickReason: 'Moderate liquidity (<$100K)' };
  }
  if (age !== null && age < RISK_THRESHOLDS.POOL_AGE_YOUNG_HOURS) {
    return { quickStatus: 'WARN', quickReason: 'New pool (<24h)' };
  }
  if (change !== null && Math.abs(change) > RISK_THRESHOLDS.VOLATILITY_24H_PENALTY_PCT) {
    return { quickStatus: 'WARN', quickReason: 'High 24h volatility' };
  }

  // 3. SAFE
  return { quickStatus: 'SAFE', quickReason: 'Healthy pool liquidity' };
}

/**
 * Deterministic offline / upstream-failure fallback seed for SOL, JUP, BONK, MNGO.
 * Never fabricates live market prices (`priceUsd: null`).
 */
export const CLASSIC_RADAR_TOKENS: readonly RadarTokenItem[] = SAMPLE_TOKENS.map((token) => ({
  mint: token.mint,
  symbol: token.symbol,
  name: token.name,
  priceUsd: null,
  priceChange24hPct: null,
  liquidityUsd: null,
  volume24hUsd: null,
  poolAgeHours: null,
  bucket: 'trending',
  quickStatus: token.symbol === 'MNGO' ? 'WARN' : 'SAFE',
  quickReason: token.profile,
}));
