import { describe, expect, it } from 'vitest';
import { PocketRiskScoreSchema, computePocketRiskScore } from '../src';

describe('computePocketRiskScore', () => {
  it('scores a blue-chip healthy token as SAFE (>= 75)', () => {
    const result = computePocketRiskScore({
      liquidityUsd: 2_500_000,
      top10HolderPct: 18,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 92,
      poolAgeHours: 24 * 365,
      h1Buys: 120,
      h1Sells: 95,
      priceDeviationBps: 12,
      priceChange24hPct: 4.5,
    });

    expect(PocketRiskScoreSchema.parse(result)).toEqual(result);
    expect(result.isPartial).toBe(false);
    expect(result.availableMaxScore).toBe(100);
    expect(result.totalScore).toBeGreaterThanOrEqual(90);
    expect(result.overallStatus).toBe('SAFE');
    expect(result.factors.every((f) => f.status === 'SAFE' && f.available)).toBe(true);
  });

  it('scores a thin-liquidity long-tail token as WARN', () => {
    const result = computePocketRiskScore({
      liquidityUsd: 42_639,
      top10HolderPct: 48,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 59.5,
      poolAgeHours: 24 * 180,
      h1Buys: 20,
      h1Sells: 28, // 1.4x ratio -> WARN
      priceDeviationBps: 145, // 100..300 -> WARN
      priceChange24hPct: -12,
    });

    expect(PocketRiskScoreSchema.parse(result)).toEqual(result);
    expect(result.isPartial).toBe(false);
    expect(result.overallStatus).toBe('WARN');
    expect(result.totalScore).toBeGreaterThanOrEqual(45);
    expect(result.totalScore).toBeLessThan(85);
  });

  it('scores a high-risk rug profile as DANGER (< 45)', () => {
    const result = computePocketRiskScore({
      liquidityUsd: 3_200,
      top10HolderPct: 84,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      gtScore: 22,
      poolAgeHours: 2,
      h1Buys: 5,
      h1Sells: 35,
      priceDeviationBps: 520,
      priceChange24hPct: -92,
    });

    expect(PocketRiskScoreSchema.parse(result)).toEqual(result);
    expect(result.overallStatus).toBe('DANGER');
    expect(result.totalScore).toBeLessThan(45);
    expect(result.factors.find((f) => f.id === 'liquidity_depth')?.status).toBe('DANGER');
    expect(result.factors.find((f) => f.id === 'holder_concentration')?.status).toBe('DANGER');
    expect(result.factors.find((f) => f.id === 'token_security')?.status).toBe('DANGER');
    expect(result.factors.find((f) => f.id === 'pool_age_sell_pressure')?.status).toBe('DANGER');
    expect(result.factors.find((f) => f.id === 'market_integrity')?.status).toBe('DANGER');
  });

  it('forces overallStatus DANGER when critical liquidity or market integrity factor is DANGER', () => {
    const thinLiq = computePocketRiskScore({
      liquidityUsd: 4_000, // critical DANGER
      top10HolderPct: 10,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 90,
      poolAgeHours: 500,
      h1Buys: 50,
      h1Sells: 40,
      priceDeviationBps: 10,
      priceChange24hPct: 2,
    });
    expect(thinLiq.overallStatus).toBe('DANGER');

    const badSpread = computePocketRiskScore({
      liquidityUsd: 1_500_000,
      top10HolderPct: 15,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 90,
      poolAgeHours: 500,
      h1Buys: 50,
      h1Sells: 40,
      priceDeviationBps: 420, // critical DANGER > 300 bps
      priceChange24hPct: 5,
    });
    expect(badSpread.overallStatus).toBe('DANGER');
  });

  it('excludes unavailable factors from denominator without fabricating metrics (keyless partial mode)', () => {
    const partial = computePocketRiskScore({
      liquidityUsd: 1_200_000,
      top10HolderPct: null, // Analyst-only unavailable
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 88,
      poolAgeHours: 720,
      h1Buys: 80,
      h1Sells: 60,
      priceDeviationBps: 15,
      priceChange24hPct: 3,
    });

    expect(PocketRiskScoreSchema.parse(partial)).toEqual(partial);
    expect(partial.isPartial).toBe(true);
    expect(partial.availableMaxScore).toBe(75);
    const holderFactor = partial.factors.find((f) => f.id === 'holder_concentration');
    expect(holderFactor?.available).toBe(false);
    expect(holderFactor?.status).toBe('UNAVAILABLE');
    expect(holderFactor?.score).toBe(0);
    expect(partial.totalScore).toBeGreaterThanOrEqual(95);
    expect(partial.overallStatus).toBe('SAFE');
  });

  it('handles all-null inputs gracefully and deterministically', () => {
    const emptyInput = {
      liquidityUsd: null,
      top10HolderPct: null,
      mintAuthorityActive: null,
      freezeAuthorityActive: null,
      gtScore: null,
      poolAgeHours: null,
      h1Buys: null,
      h1Sells: null,
      priceDeviationBps: null,
      priceChange24hPct: null,
    };

    const a = computePocketRiskScore(emptyInput);
    const b = computePocketRiskScore(emptyInput);

    expect(a).toEqual(b);
    expect(PocketRiskScoreSchema.parse(a)).toEqual(a);
    expect(a.isPartial).toBe(true);
    expect(a.availableMaxScore).toBe(0);
    expect(a.totalScore).toBe(0);
    expect(a.overallStatus).toBe('DANGER');
    expect(a.factors.every((f) => !f.available && f.status === 'UNAVAILABLE')).toBe(true);
  });

  it('resolves high-liquidity established token (JUP-like) with elevated top-10 concentration as SAFE with treasury/vault note', () => {
    const jupLike = computePocketRiskScore({
      liquidityUsd: 1_400_000,
      top10HolderPct: 55,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 90,
      poolAgeHours: 8_000,
      h1Buys: 100,
      h1Sells: 90,
      priceDeviationBps: 12,
      priceChange24hPct: 2,
    });

    expect(PocketRiskScoreSchema.parse(jupLike)).toEqual(jupLike);
    expect(jupLike.totalScore).toBeGreaterThanOrEqual(80);
    expect(jupLike.overallStatus).toBe('SAFE');

    const holderFactor = jupLike.factors.find((f) => f.id === 'holder_concentration');
    expect(holderFactor?.status).toBe('WARN');
    expect(holderFactor?.explanation).toMatch(/treasuries|CEX custody|LP vaults/i);
  });

  it('prevents SAFE status when critical hard-cap red flags are active even if totalScore >= 75', () => {
    const activeMint = computePocketRiskScore({
      liquidityUsd: 2_000_000,
      top10HolderPct: 15,
      mintAuthorityActive: true,
      freezeAuthorityActive: false,
      gtScore: 92,
      poolAgeHours: 8_000,
      h1Buys: 100,
      h1Sells: 90,
      priceDeviationBps: 10,
      priceChange24hPct: 1,
    });
    expect(activeMint.totalScore).toBeGreaterThanOrEqual(75);
    expect(activeMint.overallStatus).toBe('WARN');

    const activeFreeze = computePocketRiskScore({
      liquidityUsd: 2_000_000,
      top10HolderPct: 15,
      mintAuthorityActive: false,
      freezeAuthorityActive: true,
      gtScore: 92,
      poolAgeHours: 8_000,
      h1Buys: 100,
      h1Sells: 90,
      priceDeviationBps: 10,
      priceChange24hPct: 1,
    });
    expect(activeFreeze.totalScore).toBeGreaterThanOrEqual(75);
    expect(activeFreeze.overallStatus).toBe('WARN');

    const thinPool = computePocketRiskScore({
      liquidityUsd: 8_500,
      top10HolderPct: 10,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 95,
      poolAgeHours: 5_000,
      h1Buys: 100,
      h1Sells: 80,
      priceDeviationBps: 5,
      priceChange24hPct: 1,
    });
    expect(thinPool.totalScore).toBeGreaterThanOrEqual(75);
    expect(thinPool.overallStatus).toBe('DANGER');

    const highSpread = computePocketRiskScore({
      liquidityUsd: 2_000_000,
      top10HolderPct: 10,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      gtScore: 95,
      poolAgeHours: 5_000,
      h1Buys: 100,
      h1Sells: 80,
      priceDeviationBps: 350,
      priceChange24hPct: 1,
    });
    expect(highSpread.totalScore).toBeGreaterThanOrEqual(75);
    expect(highSpread.overallStatus).toBe('DANGER');
  });
});
