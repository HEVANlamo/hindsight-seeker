import { describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  TrainPredictRequestSchema,
  TrainPredictResponseSchema,
  TrainSessionStartResponseSchema,
  TrainSessionStatusRequestSchema,
  TrainSessionStatusResponseSchema,
} from '../src/index';

describe('train idempotency & session status shared schemas', () => {
  const sampleAsset = {
    coinId: 'solana',
    mint: SAMPLE_MINTS.SOL,
    symbol: 'SOL',
    name: 'Solana',
    poolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    poolLiquidityUsd: 12_000_000,
    timeframe: '5m' as const,
  };

  const sampleCandle = {
    timestamp: 1700000000,
    open: 100,
    high: 105,
    low: 98,
    close: 102,
    volume: 1000,
  };

  const sampleHudStats = {
    score: 100,
    combo: 1,
    multiplier: 1 as const,
    bestCombo: 1,
    totalPredictions: 1,
    correctPredictions: 1,
    incorrectPredictions: 0,
    accuracyPct: 100,
    personalBestScore: 100,
    personalBestCombo: 1,
  };

  it('validates TrainSessionStartResponseSchema with optional stepId and stepSequence', () => {
    const baseStart = {
      sessionId: 'sess-1',
      stepToken: 'tok-0',
      segmentId: 'seg-1',
      asset: sampleAsset,
      timeframe: '5m' as const,
      visibleCandles: [sampleCandle],
      remainingInSegment: 6,
      roundNumber: 1,
      predictionsInRound: 0,
      maxPredictionsPerRound: 6,
      remainingInRound: 6,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      stats: sampleHudStats,
      segmentTransition: false,
      dataStatus: 'ready' as const,
      startedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(TrainSessionStartResponseSchema.safeParse(baseStart).success).toBe(true);
    expect(
      TrainSessionStartResponseSchema.safeParse({
        ...baseStart,
        stepId: 'seg-1:r1:s0:seq0',
        stepSequence: 0,
      }).success,
    ).toBe(true);
    expect(
      TrainSessionStartResponseSchema.safeParse({
        ...baseStart,
        stepSequence: -1,
      }).success,
    ).toBe(false);
  });

  it('validates predictionRequestId on TrainPredictRequestSchema and TrainPredictResponseSchema', () => {
    const parsedReq = TrainPredictRequestSchema.parse({
      sessionId: 'sess-1',
      stepToken: 'tok-1',
      direction: 'UP',
      predictionRequestId: '  req-123  ',
    });
    expect(parsedReq.predictionRequestId).toBe('req-123');

    expect(
      TrainPredictRequestSchema.safeParse({
        sessionId: 'sess-1',
        stepToken: 'tok-1',
        direction: 'UP',
        predictionRequestId: '   ',
      }).success,
    ).toBe(false);

    expect(
      TrainPredictRequestSchema.safeParse({
        sessionId: 'sess-1',
        stepToken: 'tok-1',
        direction: 'UP',
        predictionRequestId: 'x'.repeat(129),
      }).success,
    ).toBe(false);

    const samplePredictResponse = {
      sessionId: 'sess-1',
      stepToken: 'tok-1',
      nextStepToken: 'tok-1',
      predictionRequestId: 'req-123',
      idempotentReplay: true,
      stepId: 'seg-1:r1:s1:seq1',
      stepSequence: 1,
      segmentId: 'seg-1',
      asset: sampleAsset,
      timeframe: '5m' as const,
      prediction: 'UP' as const,
      predictedDirection: 'UP' as const,
      actualDirection: 'UP' as const,
      correct: true,
      pointsAwarded: 100,
      movePct: 2,
      revealedCandle: sampleCandle,
      visibleCandles: [sampleCandle],
      remainingInSegment: 5,
      roundNumber: 1,
      predictionsInRound: 1,
      maxPredictionsPerRound: 6,
      remainingInRound: 5,
      roundCompleted: false,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      segmentTransition: false,
      milestoneReached: null,
      stats: sampleHudStats,
      dataStatus: 'ready' as const,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(TrainPredictResponseSchema.safeParse(samplePredictResponse).success).toBe(true);
  });

  it('validates TrainSessionStatusRequestSchema and TrainSessionStatusResponseSchema', () => {
    expect(
      TrainSessionStatusRequestSchema.safeParse({
        sessionId: 'sess-1',
        ownerId: 'player_1',
        predictionRequestId: 'req-123',
      }).success,
    ).toBe(true);

    expect(
      TrainSessionStatusRequestSchema.safeParse({
        sessionId: '   ',
      }).success,
    ).toBe(false);

    expect(
      TrainSessionStatusRequestSchema.safeParse({
        sessionId: 'sess-1',
        predictionRequestId: '   ',
      }).success,
    ).toBe(false);

    const baseStatus = {
      sessionId: 'sess-1',
      active: true,
      ended: false,
      stepToken: 'tok-1',
      stepId: 'seg-1:r1:s1:seq1',
      stepSequence: 1,
      segmentId: 'seg-1',
      asset: sampleAsset,
      timeframe: '5m' as const,
      visibleCandles: [sampleCandle],
      remainingInSegment: 5,
      roundNumber: 1,
      predictionsInRound: 1,
      maxPredictionsPerRound: 6,
      remainingInRound: 5,
      roundsCompleted: 0,
      nextRoundPreloaded: true,
      stats: sampleHudStats,
      dataStatus: 'ready' as const,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(
      TrainSessionStatusResponseSchema.safeParse({
        ...baseStatus,
        requestStatus: 'not_found',
      }).success,
    ).toBe(true);

    expect(
      TrainSessionStatusResponseSchema.safeParse({
        ...baseStatus,
        ended: true,
        active: false,
        stepToken: null,
        requestStatus: 'completed',
        predictionResult: {
          sessionId: 'sess-1',
          stepToken: 'tok-1',
          nextStepToken: 'tok-1',
          predictionRequestId: 'req-123',
          idempotentReplay: true,
          stepId: 'seg-1:r1:s1:seq1',
          stepSequence: 1,
          segmentId: 'seg-1',
          asset: sampleAsset,
          timeframe: '5m',
          prediction: 'UP',
          predictedDirection: 'UP',
          actualDirection: 'UP',
          correct: true,
          pointsAwarded: 100,
          movePct: 2,
          revealedCandle: sampleCandle,
          visibleCandles: [sampleCandle],
          remainingInSegment: 5,
          roundNumber: 1,
          predictionsInRound: 1,
          maxPredictionsPerRound: 6,
          remainingInRound: 5,
          roundCompleted: false,
          roundsCompleted: 0,
          nextRoundPreloaded: true,
          segmentTransition: false,
          milestoneReached: null,
          stats: sampleHudStats,
          dataStatus: 'ready',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      }).success,
    ).toBe(true);
  });
});
