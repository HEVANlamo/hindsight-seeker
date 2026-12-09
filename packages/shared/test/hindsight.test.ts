import { describe, expect, it } from 'vitest';
import {
  DailyCandleCardSchema,
  DailyChallengeResponseSchema,
  EndlessDeckResponseSchema,
  INITIAL_ENDLESS_RUN_STATS,
  MissedTradeItemSchema,
  SAMPLE_MINTS,
  WalletMirrorResponseSchema,
  applyEndlessOutcome,
  classifyTraderArchetype,
  computeInstinctRankTier,
  computeWhatIfReturn,
  estimateExit1kSlippageFromLiquidity,
  formatTicker,
  formatWordleShareText,
  getDailyChallengeNumber,
  isValidSkrDomain,
  splitCandlesForReveal,
  type DailyCandleCard,
  type OhlcvCandle,
} from '../src';

function makeCandles(closes: number[]): OhlcvCandle[] {
  return closes.map((close, idx) => ({
    timestamp: 1_700_000_000 + idx * 3600,
    open: idx === 0 ? close : closes[idx - 1],
    high: close * 1.04,
    low: close * 0.96,
    close,
    volume: 10_000 + idx * 500,
  }));
}

describe('HINDSIGHT shared schemas', () => {
  it('validates MissedTradeItem, WalletMirrorResponse, DailyCandleCard, and DailyChallengeResponse', () => {
    const trade = MissedTradeItemSchema.parse({
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      name: 'Jupiter',
      soldQty: 1000,
      exitPriceUsd: 0.5,
      currentPriceUsd: 1.25,
      exitValueUsd: 500,
      currentValueUsd: 1250,
      missedDeltaUsd: 750,
      missedDeltaPct: 150,
      kind: 'PAPER_HANDS',
      tradedAt: '2026-12-01T00:00:00.000Z',
    });

    const mirror = WalletMirrorResponseSchema.parse({
      wallet: 'demo',
      displayLabel: 'Demo Solana Trader',
      isDemo: true,
      archetype: 'PAPER_HANDS',
      archetypeTitle: 'Early Exiter',
      archetypeCopy: 'Sold winners too early.',
      totalMissedUsd: 750,
      totalDodgedUsd: 0,
      solBenchmarkDeltaPct: 12.5,
      actualPortfolioUsd: 1500,
      ifHeldSolUsd: 1687.5,
      paperHandsTop: [trade],
      bestDodges: [],
      updatedAt: '2026-12-07T00:00:00.000Z',
      stale: false,
    });
    expect(mirror.isDemo).toBe(true);

    const card = DailyCandleCardSchema.parse({
      id: '2026-12-07-0-JUPyiwrY',
      dateKey: '2026-12-07',
      index: 0,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      name: 'Jupiter',
      visibleCandles: makeCandles([1, 1.1, 1.2]),
      revealCandles: makeCandles([1.3, 1.5]),
      outcome: 'PUMP',
      movePct: 25,
      liquidityUsd: 250_000,
      exit1kSlippagePct: 0.79,
      quickRiskLabel: 'SAFE · Healthy pool liquidity',
    });

    const daily = DailyChallengeResponseSchema.parse({
      dateKey: '2026-12-07',
      challengeNumber: 341,
      cards: [card],
      updatedAt: '2026-12-07T00:00:00.000Z',
    });
    expect(daily.cards).toHaveLength(1);
  });
});

describe('classifyTraderArchetype', () => {
  it('classifies empty trade history honestly as DIAMOND_VAULT', () => {
    const res = classifyTraderArchetype({
      totalMissedUsd: 0,
      totalDodgedUsd: 0,
      paperHandsCount: 0,
      bestDodgeCount: 0,
      tradeCount: 0,
    });
    expect(res.archetype).toBe('DIAMOND_VAULT');
    expect(res.archetypeTitle).toBe('Disciplined Holder');
    expect(res.archetypeCopy).toContain('No recent Solana DEX exits');
  });

  it('classifies PAPER_HANDS when missed upside dominates', () => {
    const res = classifyTraderArchetype({
      totalMissedUsd: 1450,
      totalDodgedUsd: 120,
      paperHandsCount: 3,
      bestDodgeCount: 1,
      tradeCount: 6,
    });
    expect(res.archetype).toBe('PAPER_HANDS');
    expect(res.archetypeTitle).toBe('Early Exiter');
  });

  it('classifies RUG_DODGER when dodged drawdowns dominate', () => {
    const res = classifyTraderArchetype({
      totalMissedUsd: 40,
      totalDodgedUsd: 980,
      paperHandsCount: 1,
      bestDodgeCount: 3,
      tradeCount: 5,
    });
    expect(res.archetype).toBe('RUG_DODGER');
    expect(res.archetypeTitle).toBe('Drawdown Dodger');
  });

  it('classifies LONGTAIL_HUNTER on broad active rotation with balanced outcomes', () => {
    const res = classifyTraderArchetype({
      totalMissedUsd: 300,
      totalDodgedUsd: 310,
      paperHandsCount: 3,
      bestDodgeCount: 3,
      tradeCount: 12,
      distinctMintsCount: 6,
    });
    expect(res.archetype).toBe('LONGTAIL_HUNTER');
    expect(res.archetypeTitle).toBe('Active Rotator');
  });

  it('classifies low-turnover balanced traders as DIAMOND_VAULT', () => {
    const res = classifyTraderArchetype({
      totalMissedUsd: 20,
      totalDodgedUsd: 15,
      paperHandsCount: 1,
      bestDodgeCount: 1,
      tradeCount: 2,
      distinctMintsCount: 2,
    });
    expect(res.archetype).toBe('DIAMOND_VAULT');
    expect(res.archetypeTitle).toBe('Disciplined Holder');
  });
});

describe('computeWhatIfReturn', () => {
  it('computes positive gains, losses, and total rugs accurately', () => {
    expect(computeWhatIfReturn(0.5, 2.0, 1000)).toEqual({
      valid: true,
      principalUsd: 1000,
      units: 2000,
      currentValueUsd: 4000,
      deltaUsd: 3000,
      deltaPct: 300,
      multiple: 4,
    });

    expect(computeWhatIfReturn(10, 2.5, 1000)).toEqual({
      valid: true,
      principalUsd: 1000,
      units: 100,
      currentValueUsd: 250,
      deltaUsd: -750,
      deltaPct: -75,
      multiple: 0.25,
    });

    expect(computeWhatIfReturn(1, 0, 500)).toEqual({
      valid: true,
      principalUsd: 500,
      units: 500,
      currentValueUsd: 0,
      deltaUsd: -500,
      deltaPct: -100,
      multiple: 0,
    });
  });

  it('returns invalid cleanly for zero/negative/NaN inputs', () => {
    expect(computeWhatIfReturn(0, 10, 1000).valid).toBe(false);
    expect(computeWhatIfReturn(-1, 10, 1000).valid).toBe(false);
    expect(computeWhatIfReturn(1, -1, 1000).valid).toBe(false);
    expect(computeWhatIfReturn(1, 2, 0).valid).toBe(false);
    expect(computeWhatIfReturn(Number.NaN, 2, 1000).valid).toBe(false);
  });
});

describe('formatWordleShareText & daily challenge helpers', () => {
  it('formats Wordle-style share text with optional Seeker Verified badge', () => {
    expect(formatWordleShareText(42, [true, true, false, true, true], 6, false)).toBe(
      'HINDSIGHT #042 · 4/5 🟩🟩🟥🟩🟩 · 🔥 6d Streak',
    );
    expect(formatWordleShareText(42, [true, true, false, true, true], 6, true)).toBe(
      'HINDSIGHT #042 · 4/5 🟩🟩🟥🟩🟩 · 🔥 6d Streak · 🛡️ Seeker Verified',
    );
  });

  it('splits candles 70/30 ascending and classifies PUMP vs DUMP', () => {
    const reversedPump = makeCandles([10, 11, 12, 13, 14, 15, 16, 18, 20, 24]).reverse();
    const pumpSplit = splitCandlesForReveal(reversedPump);
    expect(pumpSplit).not.toBeNull();
    expect(pumpSplit?.visibleCandles).toHaveLength(7);
    expect(pumpSplit?.revealCandles).toHaveLength(3);
    expect(pumpSplit?.outcome).toBe('PUMP');
    expect(pumpSplit?.movePct).toBe(50);

    const dumpSplit = splitCandlesForReveal(makeCandles([10, 10, 10, 10, 10, 10, 10, 8, 6, 5]));
    expect(dumpSplit?.outcome).toBe('DUMP');
    expect(dumpSplit?.movePct).toBe(-50);
  });

  it('formats token tickers cleanly without double dollar signs', () => {
    expect(formatTicker('$WIF')).toBe('$WIF');
    expect(formatTicker('$$WIF')).toBe('$WIF');
    expect(formatTicker('wif')).toBe('$WIF');
    expect(formatTicker('  jup  ')).toBe('$JUP');
    expect(formatTicker('')).toBe('$TOKEN');
    expect(formatTicker(null)).toBe('$TOKEN');
  });

  it('computes deterministic daily challenge numbers and 1k slippage estimates', () => {
    expect(getDailyChallengeNumber('2026-01-01')).toBe(1);
    expect(getDailyChallengeNumber('2026-01-10')).toBe(10);
    expect(estimateExit1kSlippageFromLiquidity(null)).toBeNull();
    expect(estimateExit1kSlippageFromLiquidity(200_000)).toBe(0.99);
  });

  it('validates .skr Seeker domain names, computes InstinctRankTier, applies Endless outcomes, and parses EndlessDeckResponse', () => {
    expect(isValidSkrDomain('alice.skr')).toBe(true);
    expect(isValidSkrDomain('Bob-42.SKR')).toBe(true);
    expect(isValidSkrDomain('sub.alice.skr')).toBe(false);
    expect(isValidSkrDomain('alice.sol')).toBe(false);
    expect(isValidSkrDomain('.skr')).toBe(false);

    expect(computeInstinctRankTier(0, 0, 0)).toBe('ROOKIE');
    expect(computeInstinctRankTier(2, 50, 2)).toBe('SCOUT');
    expect(computeInstinctRankTier(4, 60, 5)).toBe('SHARK');
    expect(computeInstinctRankTier(7, 70, 10)).toBe('ORACLE');
    expect(computeInstinctRankTier(10, 80, 15)).toBe('SOVEREIGN');

    const card: DailyCandleCard = {
      id: '2026-12-07-0-JUP',
      dateKey: '2026-12-07',
      index: 0,
      mint: SAMPLE_MINTS.JUP,
      symbol: 'JUP',
      name: 'Jupiter',
      visibleCandles: makeCandles([1, 1.05]),
      revealCandles: makeCandles([1.1, 1.32]),
      outcome: 'PUMP',
      movePct: 20,
      liquidityUsd: 250_000,
      exit1kSlippagePct: 0.79,
      quickRiskLabel: 'SAFE · Healthy pool liquidity',
    };

    let stats = { ...INITIAL_ENDLESS_RUN_STATS };
    for (let i = 0; i < 7; i += 1) {
      const res = applyEndlessOutcome(stats, card, 'PUMP');
      expect(res.isCorrect).toBe(true);
      expect(res.pnlUsd).toBeGreaterThan(0);
      stats = res.nextStats;
    }
    expect(stats.currentStreak).toBe(7);
    expect(stats.bestStreak).toBe(7);
    expect(stats.comboMultiplier).toBe(5);
    expect(stats.practiceBankrollUsd).toBeGreaterThan(1000);

    // Wrong call resets streak & combo, clamps bankroll >= $100
    const dumpCard: DailyCandleCard = { ...card, outcome: 'DUMP', movePct: -80 };
    let lowStats = { ...stats, practiceBankrollUsd: 120 };
    const miss = applyEndlessOutcome(lowStats, dumpCard, 'PUMP');
    expect(miss.isCorrect).toBe(false);
    expect(miss.nextStats.currentStreak).toBe(0);
    expect(miss.nextStats.comboMultiplier).toBe(1);
    expect(miss.nextStats.practiceBankrollUsd).toBe(100);

    const endlessParsed = EndlessDeckResponseSchema.parse({
      deckId: 'endless-2026-12-07-10',
      cursor: 0,
      nextCursor: 1,
      hasMore: true,
      totalDeckSize: 10,
      cards: [card],
      updatedAt: '2026-12-07T00:00:00.000Z',
    });
    expect(endlessParsed.hasMore).toBe(true);
  });
});
