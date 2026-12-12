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

    // RUGX ($1,000 * (1 - 0.05) = $950), BONK ($1,000 * (1 - 0.01) = $990), JUP ($500 * (1 - 0.002) = $499), SOL ($2,000 * (1 - 0.0006) = $1998.8)
    expect(result.totalValueUsd).toBe(4500);
    expect(result.atRiskValueUsd).toBe(2000);
    expect(result.urgentCount).toBe(1);
    expect(result.items[0].estimatedNetExitUsd).toBe(950);
    expect(result.items[1].estimatedNetExitUsd).toBe(990);
    expect(result.estimatedTotalNetExitUsd).toBe(4437.8);
    expect(result.unquotedCount).toBe(0);
    expect(result.unquotedValueUsd).toBe(0);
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
    expect(result.items[0].estimatedNetExitUsd).toBe(0);
    expect(result.items[1].estimatedNetExitUsd).toBe(0);
    expect(result.totalValueUsd).toBe(4250);
    expect(result.estimatedTotalNetExitUsd).toBe(0);
    expect(result.unquotedCount).toBe(2);
    expect(result.unquotedValueUsd).toBe(4250);
    expect(result.atRiskValueUsd).toBe(0);
    expect(result.urgentCount).toBe(0);
  });

  it('excludes unroutable holdings from estimatedTotalNetExitUsd and reports unquotedCount/unquotedValueUsd in mixed portfolios', () => {
    const mixed = rankPortfolioExitTriage([
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        balanceUi: 1000,
        valueUsd: 1000,
        priceUsd: 1.0,
        forecast: makeForecast({ mint: SAMPLE_MINTS.JUP, action: 'HOLD' }),
        exitReality: makeExitReality(1.0, 2.0, 5.0),
        liquidityUsd: 500_000,
      },
      {
        mint: 'UNROUTABLE111111111111111111111111111111111',
        symbol: 'DEAD',
        balanceUi: 500,
        valueUsd: 750,
        priceUsd: 1.5,
        forecast: makeForecast({ mint: 'UNROUTABLE111111111111111111111111111111111', action: 'SCALE_OUT' }),
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
        },
        liquidityUsd: 10_000,
      },
    ]);

    expect(PortfolioTriageResponseSchema.parse(mixed)).toBeTruthy();
    expect(mixed.totalValueUsd).toBe(1750);
    expect(mixed.estimatedTotalNetExitUsd).toBe(990);
    expect(mixed.unquotedCount).toBe(1);
    expect(mixed.unquotedValueUsd).toBe(750);
    const dead = mixed.items.find((i) => i.symbol === 'DEAD');
    expect(dead?.estimatedSlippagePct).toBeNull();
    expect(dead?.estimatedNetExitUsd).toBe(0);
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

  it('filters sub-$5 spam dust (including rugCritical dust) while keeping >= $5 holdings', () => {
    const result = rankPortfolioExitTriage(
      [
        {
          mint: 'SPAM111111111111111111111111111111111111111',
          symbol: 'SCAM',
          balanceUi: 1200,
          valueUsd: 0.0024,
          priceUsd: 0.000002,
          forecast: makeForecast({
            action: 'STOP_LOSS_RISK',
            dropProb24hPct: 95,
            dropProb4hPct: 85,
            safetyCapApplied: true,
            safetyCapReason: 'critical contract risk',
          }),
          rugCritical: true,
        },
        {
          mint: 'DUST222222222222222222222222222222222222222',
          symbol: 'ALMOST5',
          balanceUi: 100,
          valueUsd: 4.999,
          priceUsd: 0.04999,
          forecast: makeForecast({ action: 'STOP_LOSS_RISK', dropProb24hPct: 80 }),
          rugCritical: true,
        },
        {
          mint: 'ZERO333333333333333333333333333333333333333',
          symbol: 'ZERO',
          balanceUi: 0,
          valueUsd: 0,
          priceUsd: null,
          rugCritical: true,
        },
        {
          mint: 'NAN4444444444444444444444444444444444444444',
          symbol: 'NANBAG',
          balanceUi: 100,
          valueUsd: Number.NaN,
          priceUsd: Number.NaN,
          rugCritical: true,
        },
        {
          mint: 'NEG5555555555555555555555555555555555555555',
          symbol: 'NEGBAG',
          balanceUi: 10,
          valueUsd: -25,
          priceUsd: 2.5,
        },
        {
          mint: SAMPLE_MINTS.SOL,
          symbol: 'SOL',
          balanceUi: 0.025,
          valueUsd: 5.0,
          priceUsd: 200,
          forecast: makeForecast({
            mint: SAMPLE_MINTS.SOL,
            action: 'HOLD',
            dropProb24hPct: 20,
            upsideProb24hPct: 65,
          }),
          liquidityUsd: 10_000_000,
        },
      ],
      '2026-12-10T12:00:00.000Z',
    );

    expect(PortfolioTriageResponseSchema.parse(result)).toBeTruthy();
    expect(result.items.map((i) => i.symbol)).toEqual(['SOL']);
    expect(result.urgentCount).toBe(0);
    expect(result.atRiskValueUsd).toBe(0);
    expect(result.totalValueUsd).toBe(5);
    expect(result.headline).toContain('1 bag looks steady');
  });

  it('handles all-dust, all-HOLD, missing dropProb24hPct, and deterministic sorting', () => {
    const allDust = rankPortfolioExitTriage([
      {
        mint: 'DUST111111111111111111111111111111111111111',
        symbol: 'TINY',
        balanceUi: 50,
        valueUsd: 3.5,
        priceUsd: 0.07,
        rugCritical: true,
      },
    ]);
    expect(PortfolioTriageResponseSchema.parse(allDust)).toBeTruthy();
    expect(allDust.items).toEqual([]);
    expect(allDust.urgentCount).toBe(0);
    expect(allDust.headline).toBe('No priced token bags to triage.');

    // Missing dropProb24hPct must not print "0% 24h drop odds"
    const missingProbs = rankPortfolioExitTriage([
      {
        mint: 'AAA1111111111111111111111111111111111111111',
        symbol: 'HOLDME',
        balanceUi: 100,
        valueUsd: 500,
        priceUsd: 5,
        forecast: makeForecast({
          action: 'HOLD',
          dropProb24hPct: null,
          dropProb4hPct: null,
        }),
        liquidityUsd: 500_000,
      },
      {
        mint: 'BBB1111111111111111111111111111111111111111',
        symbol: 'TRIMME',
        balanceUi: 100,
        valueUsd: 500,
        priceUsd: 5,
        forecast: makeForecast({
          action: 'TAKE_PROFIT',
          dropProb24hPct: null,
          dropProb4hPct: null,
        }),
        liquidityUsd: 500_000,
      },
      {
        mint: 'CCC1111111111111111111111111111111111111111',
        symbol: 'EXITME',
        balanceUi: 100,
        valueUsd: 500,
        priceUsd: 5,
        forecast: makeForecast({
          action: 'STOP_LOSS_RISK',
          dropProb24hPct: null,
          dropProb4hPct: null,
        }),
        liquidityUsd: 500_000,
      },
    ]);
    expect(PortfolioTriageResponseSchema.parse(missingProbs)).toBeTruthy();
    for (const item of missingProbs.items) {
      expect(item.reason).not.toContain('0% 24h');
    }

    // All-HOLD bags
    const allHold = rankPortfolioExitTriage([
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        balanceUi: 5,
        valueUsd: 1000,
        priceUsd: 200,
        forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 22, upsideProb24hPct: 64 }),
        liquidityUsd: 10_000_000,
      },
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        balanceUi: 500,
        valueUsd: 500,
        priceUsd: 1,
        forecast: makeForecast({ action: 'HOLD', dropProb24hPct: 28, upsideProb24hPct: 58 }),
        liquidityUsd: 2_000_000,
      },
    ]);
    expect(allHold.items.every((i) => i.triageBucket === 'HOLD')).toBe(true);
    expect(allHold.urgentCount).toBe(0);
    expect(allHold.atRiskValueUsd).toBe(0);
    expect(allHold.headline).toContain('All 2 bags look steady');

    // Deterministic tie-breaking regardless of input order
    const tiedHoldings = [
      {
        mint: 'ZZZ1111111111111111111111111111111111111111',
        symbol: 'BETA',
        balanceUi: 10,
        valueUsd: 500,
        priceUsd: 50,
        forecast: null,
        liquidityUsd: 100_000,
      },
      {
        mint: 'AAA1111111111111111111111111111111111111111',
        symbol: 'ALPHA',
        balanceUi: 10,
        valueUsd: 500,
        priceUsd: 50,
        forecast: null,
        liquidityUsd: 100_000,
      },
      {
        mint: 'MMM1111111111111111111111111111111111111111',
        symbol: 'ALPHA',
        balanceUi: 10,
        valueUsd: 500,
        priceUsd: 50,
        forecast: null,
        liquidityUsd: 100_000,
      },
    ];
    const r1 = rankPortfolioExitTriage(tiedHoldings, '2026-12-10T12:00:00.000Z');
    const r2 = rankPortfolioExitTriage([...tiedHoldings].reverse(), '2026-12-10T12:00:00.000Z');
    expect(r1.items.map((i) => i.mint)).toEqual([
      'AAA1111111111111111111111111111111111111111',
      'MMM1111111111111111111111111111111111111111',
      'ZZZ1111111111111111111111111111111111111111',
    ]);
    expect(r2.items.map((i) => i.mint)).toEqual(r1.items.map((i) => i.mint));
  });

  it('maps 5-state TradingVerdict seamlessly alongside legacy action in portfolio triage', () => {
    const res = rankPortfolioExitTriage([
      {
        mint: SAMPLE_MINTS.SOL,
        symbol: 'SOL',
        balanceUi: 5,
        valueUsd: 1000,
        priceUsd: 200,
        forecast: makeForecast({
          mint: SAMPLE_MINTS.SOL,
          action: 'HOLD',
          verdict: 'STRONG_BUY',
          verdictLabel: 'STRONG BUY',
          dropProb24hPct: 22,
          upsideProb24hPct: 65,
        }),
        liquidityUsd: 10_000_000,
      },
      {
        mint: SAMPLE_MINTS.JUP,
        symbol: 'JUP',
        balanceUi: 500,
        valueUsd: 500,
        priceUsd: 1,
        forecast: makeForecast({
          mint: SAMPLE_MINTS.JUP,
          action: 'WAIT_NO_EDGE',
          verdict: 'WAIT',
          verdictLabel: 'WAIT',
          dropProb24hPct: 30,
          upsideProb24hPct: 30,
        }),
        liquidityUsd: 2_000_000,
      },
      {
        mint: SAMPLE_MINTS.BONK,
        symbol: 'BONK',
        balanceUi: 50_000_000,
        valueUsd: 500,
        priceUsd: 0.00001,
        forecast: makeForecast({
          mint: SAMPLE_MINTS.BONK,
          action: 'SCALE_OUT',
          verdict: 'SELL',
          verdictLabel: 'SELL',
          dropProb24hPct: 56,
          upsideProb24hPct: 32,
        }),
        liquidityUsd: 500_000,
      },
      {
        mint: 'AVOID11111111111111111111111111111111111111',
        symbol: 'BAD',
        balanceUi: 100,
        valueUsd: 500,
        priceUsd: 5,
        forecast: makeForecast({
          mint: 'AVOID11111111111111111111111111111111111111',
          action: 'STOP_LOSS_RISK',
          verdict: 'AVOID',
          verdictLabel: 'AVOID',
          dropProb24hPct: 72,
          dropProb4hPct: 58,
        }),
        liquidityUsd: 500_000,
      },
    ]);

    expect(PortfolioTriageResponseSchema.parse(res)).toBeTruthy();
    expect(res.items.map((i) => `${i.symbol}:${i.verdict}:${i.triageBucket}`)).toEqual([
      'BAD:AVOID:EXIT_NOW',
      'BONK:SELL:TRIM_PROFIT',
      'JUP:WAIT:WATCH_RISK',
      'SOL:STRONG_BUY:HOLD',
    ]);
  });
});
