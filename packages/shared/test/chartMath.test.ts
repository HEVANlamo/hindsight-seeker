import { describe, expect, it } from 'vitest';
import {
  computeChartSeries,
  type KeyPriceLevels,
  type OhlcvCandle,
  type TokenCausalSignal,
} from '../src';

function makeHourlyCandles(count: number, startTs = 1733000000): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 10;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.35) * 0.04 + 0.0015;
    const open = price;
    const close = Math.max(0.5, open * (1 + wave));
    const high = Math.max(open, close) * 1.02;
    const low = Math.min(open, close) * 0.98;
    out.push({
      timestamp: startTs + i * 3600,
      open,
      high,
      low,
      close,
      volume: 10_000 + (i % 10) * 1_500,
    });
    price = close;
  }
  return out;
}

function makeDailyCandles(count: number, startTs = 1730000000): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 8;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.cos(i * 0.4) * 0.06 + 0.008;
    const open = price;
    const close = Math.max(0.5, open * (1 + wave));
    const high = Math.max(open, close) * 1.04;
    const low = Math.min(open, close) * 0.96;
    out.push({
      timestamp: startTs + i * 86400,
      open,
      high,
      low,
      close,
      volume: 250_000 + (i % 7) * 25_000,
    });
    price = close;
  }
  return out;
}

describe('chartMath shared module', () => {
  it('consumes full 7d hourly and 30d daily candles without truncating 7D to 24h', () => {
    const hourly = makeHourlyCandles(240);
    const daily = makeDailyCandles(45);

    const res24h = computeChartSeries({
      timeframe: '24H',
      ohlcvHourly: hourly,
      ohlcvDaily: daily,
    });
    expect(res24h.candles).toHaveLength(24);
    expect(res24h.trendLines.fast).toHaveLength(24);
    expect(res24h.trendLines.slow).toHaveLength(24);
    expect(res24h.candles[23].timestamp).toBe(hourly[239].timestamp);

    const res7d = computeChartSeries({
      timeframe: '7D',
      ohlcvHourly: hourly,
      ohlcvDaily: daily,
    });
    expect(res7d.candles).toHaveLength(168);
    expect(res7d.trendLines.fast).toHaveLength(168);
    expect(res7d.trendLines.slow).toHaveLength(168);
    expect(res7d.candles[0].timestamp).toBe(hourly[240 - 168].timestamp);
    expect(res7d.candles[167].timestamp).toBe(hourly[239].timestamp);

    const res30d = computeChartSeries({
      timeframe: '30D',
      ohlcvHourly: hourly,
      ohlcvDaily: daily,
    });
    expect(res30d.candles).toHaveLength(30);
    expect(res30d.candles[0].timestamp).toBe(daily[45 - 30].timestamp);
    expect(res30d.candles[29].timestamp).toBe(daily[44].timestamp);
  });

  it('falls back to UTC daily-bucketed hourly candles on 30D when ohlcvDaily is missing', () => {
    const startUtcDay = 1733011200; // exact UTC midnight
    const hourly = makeHourlyCandles(240, startUtcDay); // 10 full UTC days

    const res30d = computeChartSeries({
      timeframe: '30D',
      ohlcvHourly: hourly,
    });
    expect(res30d.candles).toHaveLength(10);
    expect(res30d.candles[0].open).toBe(hourly[0].open);
    expect(res30d.candles[0].close).toBe(hourly[23].close);
    expect(res30d.periodChangePct).not.toBeNull();
  });

  it('computes finite moving averages, swing support/resistance, zone bands, and causal past signals', () => {
    const hourly = makeHourlyCandles(168);
    const keyLevels: KeyPriceLevels = {
      buyZoneLowUsd: 9.8,
      buyZoneHighUsd: 10.1,
      buyZoneMidUsd: 9.95,
      priceTargetUsd: 11.4,
      priceTargetPct: 14,
      riskFloorUsd: 9.1,
      riskFloorPct: -9,
      rewardRiskRatio: 1.71,
      estTradingCostUsd: 2.5,
      estTradingCostPct: 0.25,
      highCostWarning: false,
    };

    const signals: TokenCausalSignal[] = [
      // Before window -> excluded
      {
        timestamp: hourly[0].timestamp - 7200,
        action: 'HOLD',
        verdict: 'BUY',
        entryPriceUsd: 9.5,
        outcome24hPct: 4.2,
        hit: true,
      },
      // Inside window -> included
      {
        timestamp: hourly[30].timestamp,
        action: 'HOLD',
        verdict: 'STRONG_BUY',
        entryPriceUsd: hourly[30].close,
        outcome24hPct: 8.1,
        hit: true,
      },
      // Same hour duplicate -> deduplicated
      {
        timestamp: hourly[30].timestamp + 60,
        action: 'HOLD',
        verdict: 'BUY',
        entryPriceUsd: hourly[30].close,
        outcome24hPct: 8.1,
        hit: true,
      },
      // WAIT -> excluded
      {
        timestamp: hourly[60].timestamp,
        action: 'WAIT_NO_EDGE',
        verdict: 'WAIT',
        entryPriceUsd: hourly[60].close,
        outcome24hPct: 0.2,
        hit: false,
      },
      // SELL -> included
      {
        timestamp: hourly[90].timestamp,
        action: 'SCALE_OUT',
        verdict: 'SELL',
        entryPriceUsd: hourly[90].close,
        outcome24hPct: -6.0,
        hit: true,
      },
      // Future beyond last candle -> strictly excluded (zero lookahead)
      {
        timestamp: hourly[167].timestamp + 3600,
        action: 'STOP_LOSS_RISK',
        verdict: 'AVOID',
        entryPriceUsd: 12,
        outcome24hPct: -10,
        hit: true,
      },
    ];

    const res = computeChartSeries({
      timeframe: '7D',
      ohlcvHourly: hourly,
      keyLevels,
      historicalSignals: signals,
    });

    expect(res.supportResistance.some((l) => l.kind === 'support')).toBe(true);
    expect(res.supportResistance.some((l) => l.kind === 'resistance')).toBe(true);
    expect(res.zoneBands).toEqual({
      buyZoneLowUsd: 9.8,
      buyZoneHighUsd: 10.1,
      priceTargetUsd: 11.4,
      riskFloorUsd: 9.1,
    });
    expect(res.pastSignals).toHaveLength(2);
    expect(res.pastSignals[0]).toMatchObject({
      timestamp: hourly[30].timestamp,
      side: 'buy',
      verdict: 'STRONG_BUY',
    });
    expect(res.pastSignals[1]).toMatchObject({
      timestamp: hourly[90].timestamp,
      side: 'sell',
      verdict: 'SELL',
    });
    for (const p of [...res.trendLines.fast, ...res.trendLines.slow]) {
      expect(Number.isFinite(p.value)).toBe(true);
    }
    expect(res.maxVolume).toBeGreaterThan(0);
    expect(res.priceMax).toBeGreaterThan(res.priceMin);
  });

  it('handles empty and degenerate inputs safely', () => {
    const empty = computeChartSeries({
      timeframe: '24H',
      ohlcvHourly: [],
    });
    expect(empty.candles).toEqual([]);
    expect(empty.supportResistance).toEqual([]);
    expect(empty.zoneBands).toBeNull();
    expect(empty.pastSignals).toEqual([]);
    expect(empty.firstClose).toBeNull();
    expect(empty.lastClose).toBeNull();
    expect(empty.periodChangePct).toBeNull();
  });
});
