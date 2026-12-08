import { describe, expect, it } from 'vitest';
import {
  CLASSIC_RADAR_TOKENS,
  RadarResponseSchema,
  RadarTokenItemSchema,
  SAMPLE_MINTS,
  SAMPLE_TOKENS,
  classifyRadarQuickStatus,
} from '../src';

describe('constants & CLASSIC_RADAR_TOKENS', () => {
  it('includes BONK in SAMPLE_MINTS and orders SAMPLE_TOKENS as SOL, JUP, BONK, MNGO', () => {
    expect(SAMPLE_MINTS.BONK).toBe('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
    expect(SAMPLE_TOKENS.map((t) => t.symbol)).toEqual(['SOL', 'JUP', 'BONK', 'MNGO']);
  });

  it('exports deterministic CLASSIC_RADAR_TOKENS without fabricated live prices', () => {
    expect(CLASSIC_RADAR_TOKENS).toHaveLength(4);
    expect(CLASSIC_RADAR_TOKENS.map((t) => [t.symbol, t.quickStatus])).toEqual([
      ['SOL', 'SAFE'],
      ['JUP', 'SAFE'],
      ['BONK', 'SAFE'],
      ['MNGO', 'WARN'],
    ]);

    for (const item of CLASSIC_RADAR_TOKENS) {
      expect(RadarTokenItemSchema.parse(item)).toEqual(item);
      expect(item.priceUsd).toBeNull();
      expect(item.priceChange24hPct).toBeNull();
      expect(item.liquidityUsd).toBeNull();
      expect(item.quickReason.length).toBeGreaterThan(0);
    }

    const parsedResponse = RadarResponseSchema.parse({
      updatedAt: '2026-12-06T18:00:00.000Z',
      source: 'fallback',
      items: [...CLASSIC_RADAR_TOKENS],
    });
    expect(parsedResponse.items).toHaveLength(4);
  });
});

describe('classifyRadarQuickStatus', () => {
  it('flags DANGER on thin liquidity (<$10K) including negative liquidity', () => {
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 9_999,
        poolAgeHours: 100,
        priceChange24hPct: 5,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Thin liquidity (<$10K)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: -500,
        poolAgeHours: 100,
        priceChange24hPct: 0,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Thin liquidity (<$10K)',
    });
  });

  it('flags DANGER on brand-new thin pool (<2h with null or <$25K liquidity)', () => {
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: null,
        poolAgeHours: 1.5,
        priceChange24hPct: 0,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Brand-new thin pool (<2h)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 24_999,
        poolAgeHours: 0.5,
        priceChange24hPct: 10,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Brand-new thin pool (<2h)',
    });

    // >= $25K liquidity and < 2h does NOT trigger brand-new thin pool DANGER; falls to WARN
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 50_000,
        poolAgeHours: 1,
        priceChange24hPct: 0,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'Moderate liquidity (<$100K)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 150_000,
        poolAgeHours: 1,
        priceChange24hPct: 0,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'New pool (<24h)',
    });
  });

  it('flags DANGER on severe 24h drawdown (<= -50%)', () => {
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 500_000,
        poolAgeHours: 200,
        priceChange24hPct: -50,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Severe 24h drawdown',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 500_000,
        poolAgeHours: 200,
        priceChange24hPct: -85,
      }),
    ).toEqual({
      quickStatus: 'DANGER',
      quickReason: 'Severe 24h drawdown',
    });
  });

  it('flags WARN for pending/non-finite liquidity, moderate liquidity, new pools (<24h), and high volatility (>80%)', () => {
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: null,
        poolAgeHours: 48,
        priceChange24hPct: 2,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'Liquidity data pending',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: Number.NaN,
        poolAgeHours: 48,
        priceChange24hPct: 2,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'Liquidity data pending',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 10_000,
        poolAgeHours: 48,
        priceChange24hPct: 2,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'Moderate liquidity (<$100K)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 99_999,
        poolAgeHours: 48,
        priceChange24hPct: 2,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'Moderate liquidity (<$100K)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 250_000,
        poolAgeHours: 23.9,
        priceChange24hPct: 2,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'New pool (<24h)',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 250_000,
        poolAgeHours: 48,
        priceChange24hPct: 80.1,
      }),
    ).toEqual({
      quickStatus: 'WARN',
      quickReason: 'High 24h volatility',
    });
  });

  it('returns SAFE when liquidity >= $100K, pool age >= 24h or null, and volatility is normal', () => {
    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 100_000,
        poolAgeHours: 24,
        priceChange24hPct: 80,
      }),
    ).toEqual({
      quickStatus: 'SAFE',
      quickReason: 'Healthy pool liquidity',
    });

    expect(
      classifyRadarQuickStatus({
        liquidityUsd: 2_500_000,
        poolAgeHours: null,
        priceChange24hPct: -49.9,
      }),
    ).toEqual({
      quickStatus: 'SAFE',
      quickReason: 'Healthy pool liquidity',
    });
  });
});
