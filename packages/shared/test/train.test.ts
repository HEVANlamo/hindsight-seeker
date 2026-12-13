import { describe, expect, it } from 'vitest';
import {
  CreateWidgetPinRequestSchema,
  SAMPLE_MINTS,
  SUPPORTED_TRAIN_TIMEFRAMES,
  TRAIN_INDICATOR_ALGO_VERSION,
  TRAIN_PREDICTIONS_PER_ROUND,
  TrainAssetInfoSchema,
  TrainPrecomputedIndicatorsSchema,
  TrainPredictRequestSchema,
  TrainSessionIndicatorsRequestSchema,
  TrainSessionStartRequestSchema,
  computeFullSeriesIndicators,
  computeTrainPredictionPoints,
  extractCausalIndicatorSlice,
  getTrainComboMultiplier,
  getTrainMilestoneReached,
} from '../src/index';

describe('train shared schemas & scoring helpers', () => {
  it('computes combo multipliers at 3, 5, 10, and 20 streaks', () => {
    expect(getTrainComboMultiplier(0)).toBe(1);
    expect(getTrainComboMultiplier(1)).toBe(1);
    expect(getTrainComboMultiplier(2)).toBe(1);
    expect(getTrainComboMultiplier(3)).toBe(2);
    expect(getTrainComboMultiplier(4)).toBe(2);
    expect(getTrainComboMultiplier(5)).toBe(3);
    expect(getTrainComboMultiplier(9)).toBe(3);
    expect(getTrainComboMultiplier(10)).toBe(4);
    expect(getTrainComboMultiplier(19)).toBe(4);
    expect(getTrainComboMultiplier(20)).toBe(5);
    expect(getTrainComboMultiplier(42)).toBe(5);
  });

  it('computes prediction points and milestone triggers', () => {
    expect(computeTrainPredictionPoints(true, 1)).toEqual({ pointsAwarded: 100, multiplier: 1 });
    expect(computeTrainPredictionPoints(true, 3)).toEqual({ pointsAwarded: 200, multiplier: 2 });
    expect(computeTrainPredictionPoints(true, 5)).toEqual({ pointsAwarded: 300, multiplier: 3 });
    expect(computeTrainPredictionPoints(true, 10)).toEqual({ pointsAwarded: 400, multiplier: 4 });
    expect(computeTrainPredictionPoints(true, 20)).toEqual({ pointsAwarded: 500, multiplier: 5 });
    expect(computeTrainPredictionPoints(false, 0)).toEqual({ pointsAwarded: 0, multiplier: 1 });

    expect(getTrainMilestoneReached(9)).toBeNull();
    expect(getTrainMilestoneReached(10)).toBe(10);
    expect(getTrainMilestoneReached(25)).toBe(25);
    expect(getTrainMilestoneReached(50)).toBe(50);
    expect(getTrainMilestoneReached(100)).toBe(100);
    expect(getTrainMilestoneReached(101)).toBeNull();
  });

  it('validates Train and Widget Pin Zod schemas and rejects bare symbol as mint', () => {
    expect(TRAIN_PREDICTIONS_PER_ROUND).toBe(6);
    expect(TRAIN_INDICATOR_ALGO_VERSION).toBe('v1');
    expect(SUPPORTED_TRAIN_TIMEFRAMES).toEqual(['5m', '15m', '1h', '1d']);

    const defaultStart = TrainSessionStartRequestSchema.parse({});
    expect(defaultStart.timeframe).toBe('5m');
    for (const tf of SUPPORTED_TRAIN_TIMEFRAMES) {
      expect(TrainSessionStartRequestSchema.safeParse({ timeframe: tf }).success).toBe(true);
    }
    expect(
      TrainSessionStartRequestSchema.safeParse({ timeframe: '4h' }).success,
    ).toBe(false);

    expect(
      TrainAssetInfoSchema.safeParse({
        coinId: 'solana',
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        name: 'Solana',
        poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
        poolLiquidityUsd: 12_000_000,
        timeframe: '5m',
      }).success,
    ).toBe(true);

    expect(
      TrainAssetInfoSchema.safeParse({
        coinId: 'bitcoin',
        mint: 'coingecko:bitcoin',
        symbol: 'BTC',
        name: 'Bitcoin',
        poolAddress: 'coingecko:bitcoin',
        poolLiquidityUsd: null,
        timeframe: '15m',
      }).success,
    ).toBe(true);

    expect(
      TrainSessionIndicatorsRequestSchema.safeParse({
        sessionId: 'sess-1',
        smaPeriod: 50,
        rsiPeriod: 14,
        atrPeriod: 14,
        bollingerPeriod: 20,
        bollingerStdDev: 2.5,
        volumeMaPeriod: 20,
      }).success,
    ).toBe(true);

    const sampleIndicators = extractCausalIndicatorSlice(
      computeFullSeriesIndicators([
        { timestamp: 1700000000, open: 100, high: 105, low: 98, close: 102, volume: 1000 },
        { timestamp: 1700000300, open: 102, high: 106, low: 100, close: 104, volume: 1200 },
      ]),
      0,
      1,
      'precomputed_cache',
    );
    expect(TrainPrecomputedIndicatorsSchema.safeParse(sampleIndicators).success).toBe(true);

    expect(
      TrainPredictRequestSchema.safeParse({
        sessionId: 'sess-1',
        stepToken: 'tok-1',
        direction: 'UP',
      }).success,
    ).toBe(true);
    expect(
      TrainPredictRequestSchema.safeParse({
        sessionId: 'sess-1',
        stepToken: 'tok-1',
        direction: 'SIDEWAYS',
      }).success,
    ).toBe(false);

    const validPin = CreateWidgetPinRequestSchema.safeParse({
      walletAddress: SAMPLE_MINTS.SOL,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      name: 'Jupiter',
    });
    expect(validPin.success).toBe(true);

    const bareSymbolMint = CreateWidgetPinRequestSchema.safeParse({
      walletAddress: SAMPLE_MINTS.SOL,
      mint: 'SOL',
      symbol: 'SOL',
    });
    expect(bareSymbolMint.success).toBe(false);
  });
});
