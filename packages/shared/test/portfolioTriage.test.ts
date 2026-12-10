import { describe, expect, it } from 'vitest';
import {
  PortfolioTriageResponseSchema,
  SAMPLE_MINTS,
  rankPortfolioExitTriage,
  type EnsembleExitForecast,
  type ExitReality,
} from '../src';

const BANNED_SLOP_RE =
  /\b(?:1-tap\s+(?:position|exit)\s+plan|neural\s+(?:ensemble|exit|tp\/sl|forecast)|causal\s+proof|(?:4\s+live\s+)?proof\s+tiles|quant\s+ensemble)\b/i;

function makeForecast(overrides: Partial<EnsembleExitForecast> = {}): EnsembleExitForecast {
  return {
    available: true,
    mint: SAMPLE_MINTS.JUP,
    evaluatedAt: '2026-12-10T12:00:00.000Z',
    currentPriceUsd: 1.0,
    dropProb4hPct: 25,
    dropProb12hPct: 30,
    dropProb24hPct: 32,
    upsideProb24hPct: 60,
    modelBreakdown: {
      cnnDrop24hPct: 30,
      lgbmDrop24hPct: 33,
      analogDrop24hPct: 34,
      agreementCount: 3,
      agreementLabel: '3/3 bullish',
      convictionTier: 'HIGH',
    },
    analogSummary: {
      sampleCount: 100,
      medianReturn24hPct: 6.2,
      p25Return24hPct: -2.0,
      p75Return24hPct: 16.0,
      dropRatePct: 32,
      medianReturn4hPct: 1.5,
    },
    action: 'HOLD',
    takeProfitZone: { tp1Usd: 1.12, tp2Usd: 1.21, tp1Pct: 12, tp2Pct: 21 },
    stopLossZone: { slUsd: 0.92, slPct: 8 },
    plainSummary: 'Hold with stop at $0.920.',
    safetyCapApplied: false,
    receiptSha256: 'b'.repeat(64),
    ...overrides,
  };
}

function makeExitReality(s1k = 0.5, s5k = 1.5, s25k = 6.0): ExitReality {
  return {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd: Number((1000 * (1 - s1k / 100)).toFixed(2)),
    exitSlippagePct: s1k,
    exitLossUsd: Number(((1000 * s1k) / 100).toFixed(2)),
    priceImpactPct: s1k,
    exit1kSlippagePct: s1k,
    exit5kUsd: Number((5000 * (1 - s5k / 100)).toFixed(2)),
    exit5kSlippagePct: s5k,
    exit25kUsd: Number((25000 * (1 - s25k / 100)).toFixed(2)),
    exit25kSlippagePct: s25k,
    liquidityCliffRatio: Number((s5k / Math.max(0.05, s1k)).toFixed(2)),
  };
}

describe('rankPortfolioExitTriage', () => {
  it('ranks multi-token bags across EXIT_NOW, TRIM_PROFIT, WATCH_RISK, and HOLD with accurate totals', () => {
    const result = rankPortfolioExitTriage(
      [
        {
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          name: 'Solana',
          balanceUi: 10,
          valueUsd: 2000,
          priceUsd: 200,
          forecast: makeForecast({
            mint: SAMPLE_MINTS.SOL,
            action: 'HOLD',
            dropProb24hPct: 24,
            upsideProb24hPct: 62,
          }),
          exitReality: makeExitReality(0.05, 0.1, 0.25),
          liquidityUsd: 12_000_000,
          rugCritical: false,
        },
        {
          mint: SAMPLE_MINTS.BONK,
          symbol: 'BONK',
          name: 'Bonk',
          balanceUi: 50_000_000,
          valueUsd: 1000,
          priceUsd: 0.00002,
          forecast: makeForecast({
            mint: SAMPLE_MINTS.BONK,
            action: 'TAKE_PROFIT',
            dropProb24hPct: 58,
            upsideProb24hPct: 35,
          }),
          exitReality: makeExitReality(1.0, 3.0, 10.0),
          liquidityUsd: 400_000,
          rugCritical: false,
        },
        {
          mint: 'RUG1111111111111111111111111111111111111111',
          symbol: 'RUGX',
          name: 'Rug Token',
          balanceUi: 1000,
          valueUsd: 1000,
          priceUsd: 1.0,
          forecast: makeForecast({
            mint: 'RUG1111111111111111111111111111111111111111',
            action: 'STOP_LOSS_RISK',
            dropProb24hPct: 74,
            dropProb4hPct: 62,
            safetyCapApplied: true,
            safetyCapReason: 'critical contract risk',
          }),
          exitReality: makeExitReality(5.0, 15.0, 40.0),
          liquidityUsd: 12_000,
          rugCritical: true,
        },
        {
          mint: SAMPLE_MINTS.JUP,
          symbol: 'JUP',
          name: 'Jupiter',
          balanceUi: 500,
          valueUsd: 500,
          priceUsd: 1.0,
          forecast: null,
          exitReality: makeExitReality(0.2, 0.5, 1.5),
          liquidityUsd: 900_000,
          rugCritical: false,
        },
      ],
      '2026-12-10T12:00:00.000Z',
    );

    expect(PortfolioTriageResponseSchema.parse(result)).toBeTruthy();
    expect(result.items.map((i) => i.symbol)).toEqual(['RUGX', 'BONK', 'JUP', 'SOL']);
    expect(result.items.map((i) => i.triageBucket)).toEqual([
      'EXIT_NOW',
      'TRIM_PROFIT',
      'WATCH_RISK',
      'HOLD',
    ]);

    // Check strictly descending urgency scores
    for (let i = 1; i < result.items.length; i += 1) {
      expect(result.items[i - 1].urgencyScore).toBeGreaterThanOrEqual(result.items[i].urgencyScore);
    }

    // RUGX ($1,000 * (1 - 0.05) = $950), BONK ($1,000 * (1 - 0.01) = $990), JUP ($500 * (1 - 0.001) = $499.5), SOL ($2,000 * (1 - 0.0006) = $1998.8)
    expect(result.totalValueUsd).toBe(4500);
    expect(result.atRiskValueUsd).toBe(2000);
    expect(result.urgentCount).toBe(1);
    expect(result.items[0].estimatedNetExitUsd).toBe(950);
    expect(result.items[1].estimatedNetExitUsd).toBe(990);
    expect(result.estimatedTotalNetExitUsd).toBe(4438.3);
    expect(result.headline).toContain('1 urgent exit flagged (RUGX leads)');

    const allCopy = [result.headline, ...result.items.map((i) => i.reason)].join(' ');
    expect(BANNED_SLOP_RE.test(allCopy)).toBe(false);
  });

  it('breaks equal urgency ties by larger USD value first and handles missing exitReality', () => {
    const result = rankPortfolioExitTriage([
      {
        mint: 'AAA1111111111111111111111111111111111111111',
        symbol: 'SMALL',
        balanceUi: 10,
        valueUsd: 250,
        priceUsd: 25,
        forecast: null,
        exitReality: null,
        liquidityUsd: 100_000,
      },
      {
        mint: 'BBB1111111111111111111111111111111111111111',
        symbol: 'BIG',
        balanceUi: 100,
        valueUsd: 4000,
        priceUsd: 40,
        forecast: null,
        exitReality: null,
        liquidityUsd: 100_000,
      },
    ]);

    expect(result.items.map((i) => i.symbol)).toEqual(['BIG', 'SMALL']);
    expect(result.items[0].estimatedSlippagePct).toBeNull();
    expect(result.items[0].estimatedNetExitUsd).toBe(4000);
    expect(result.totalValueUsd).toBe(4250);
    expect(result.atRiskValueUsd).toBe(0);
    expect(result.urgentCount).toBe(0);
  });

  it('handles empty holdings cleanly', () => {
    const empty = rankPortfolioExitTriage([], '2026-12-10T12:00:00.000Z');
    expect(PortfolioTriageResponseSchema.parse(empty)).toBeTruthy();
    expect(empty.items).toEqual([]);
    expect(empty.totalValueUsd).toBe(0);
    expect(empty.atRiskValueUsd).toBe(0);
    expect(empty.estimatedTotalNetExitUsd).toBe(0);
    expect(empty.urgentCount).toBe(0);
    expect(empty.headline).toBe('No priced token bags to triage.');
  });
});
