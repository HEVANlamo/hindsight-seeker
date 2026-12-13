import { describe, expect, it } from 'vitest';
import {
  TRAIN_INDICATOR_ALGO_VERSION,
  classifyRvol,
  classifyVolumeTrend,
  computeAtrSeries,
  computeBollingerBands,
  computeEmaSeries,
  computeFullSeriesIndicators,
  computeMacdSeries,
  computeMultiEmaSeries,
  computeRsiSeries,
  computeSmaSeries,
  computeStochRsiSeries,
  computeVolumeAnalytics,
  computeVwapSeries,
  extractCausalIndicatorSlice,
  type OhlcvCandle,
} from '../src/index';

function buildCandles(count: number, opts: { zeroVolume?: boolean; spikeAt?: number } = {}): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 100;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.45) * 2.5 + (i % 5 === 0 ? 1.2 : -0.4);
    const open = price;
    const close = Math.max(1, Number((open + wave).toFixed(4)));
    const high = Number((Math.max(open, close) + 1.5).toFixed(4));
    const low = Number((Math.max(0.5, Math.min(open, close) - 1.2)).toFixed(4));
    let volume = opts.zeroVolume ? 0 : 1000 + (i % 4) * 150;
    if (!opts.zeroVolume && opts.spikeAt === i) {
      volume = 4500;
    }
    out.push({
      timestamp: 1_700_000_000 + i * 3600,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return out;
}

describe('trainIndicators — strictly causal technical analysis & volume analytics', () => {
  it('computes EMA (9, 20, 50, 200) and SMA with honest null padding for insufficient history', () => {
    const candles = buildCandles(60);
    const multi = computeMultiEmaSeries(candles, [9, 20, 50, 200]);

    expect(multi[9].slice(0, 8).every((v) => v === null)).toBe(true);
    expect(multi[9][8]).toBeTypeOf('number');

    expect(multi[20].slice(0, 19).every((v) => v === null)).toBe(true);
    expect(multi[20][19]).toBeTypeOf('number');

    expect(multi[50].slice(0, 49).every((v) => v === null)).toBe(true);
    expect(multi[50][49]).toBeTypeOf('number');

    // 200-period EMA with only 60 candles must return all null
    expect(multi[200].every((v) => v === null)).toBe(true);

    const sma5 = computeSmaSeries(candles, 5);
    expect(sma5.slice(0, 4).every((v) => v === null)).toBe(true);
    const expectedMean =
      (candles[0].close + candles[1].close + candles[2].close + candles[3].close + candles[4].close) / 5;
    expect(sma5[4]).toBeCloseTo(expectedMean, 8);
  });

  it('computes VWAP when volume > 0 and returns available: false with all nulls when volume is zero', () => {
    const withVol = buildCandles(25);
    const vwapRes = computeVwapSeries(withVol);
    expect(vwapRes.available).toBe(true);
    expect(vwapRes.latest).toBeTypeOf('number');
    expect(vwapRes.values.every((v) => typeof v === 'number')).toBe(true);

    const noVol = buildCandles(25, { zeroVolume: true });
    const noVolRes = computeVwapSeries(noVol);
    expect(noVolRes.available).toBe(false);
    expect(noVolRes.latest).toBeNull();
    expect(noVolRes.values.every((v) => v === null)).toBe(true);
  });

  it('computes Wilder RSI(14), MACD(12,26,9), StochRSI, Bollinger Bands, and ATR(14)', () => {
    const candles = buildCandles(80);

    const shortRsi = computeRsiSeries(candles.slice(0, 14), 14);
    expect(shortRsi.every((v) => v === null)).toBe(true);

    const rsi = computeRsiSeries(candles, 14);
    expect(rsi.slice(0, 14).every((v) => v === null)).toBe(true);
    for (let i = 14; i < rsi.length; i += 1) {
      expect(rsi[i]).toBeGreaterThanOrEqual(0);
      expect(rsi[i]).toBeLessThanOrEqual(100);
    }

    const macd = computeMacdSeries(candles, 12, 26, 9);
    expect(macd.macd.slice(0, 25).every((v) => v === null)).toBe(true);
    expect(macd.macd[25]).toBeTypeOf('number');
    expect(macd.signal.slice(0, 33).every((v) => v === null)).toBe(true);
    expect(macd.signal[33]).toBeTypeOf('number');
    expect(macd.histogram[33]).toBeCloseTo(
      (macd.macd[33] as number) - (macd.signal[33] as number),
      10,
    );

    const stoch = computeStochRsiSeries(candles, 14, 14, 3, 3);
    const lastK = stoch.k[stoch.k.length - 1];
    const lastD = stoch.d[stoch.d.length - 1];
    expect(lastK).toBeGreaterThanOrEqual(0);
    expect(lastK).toBeLessThanOrEqual(100);
    expect(lastD).toBeGreaterThanOrEqual(0);
    expect(lastD).toBeLessThanOrEqual(100);

    const bb = computeBollingerBands(candles, 20, 2);
    expect(bb.middle.slice(0, 19).every((v) => v === null)).toBe(true);
    for (let i = 19; i < candles.length; i += 1) {
      expect((bb.upper[i] as number) >= (bb.middle[i] as number)).toBe(true);
      expect((bb.lower[i] as number) <= (bb.middle[i] as number)).toBe(true);
    }

    const atr = computeAtrSeries(candles, 14);
    expect(atr.slice(0, 14).every((v) => v === null)).toBe(true);
    for (let i = 14; i < atr.length; i += 1) {
      expect(atr[i]).toBeGreaterThan(0);
    }
  });

  it('computes Volume MA, RVOL 5-tier classification, volume trend, and spike detection', () => {
    expect(classifyRvol(null)).toBe('Insufficient Data');
    expect(classifyRvol(0.3)).toBe('Very Low Volume');
    expect(classifyRvol(0.65)).toBe('Low Volume');
    expect(classifyRvol(1.0)).toBe('Normal Volume');
    expect(classifyRvol(1.6)).toBe('High Volume');
    expect(classifyRvol(2.4)).toBe('Very High Volume');

    expect(classifyVolumeTrend(null)).toBe('Insufficient Data');
    expect(classifyVolumeTrend(1.3)).toBe('Above Average');
    expect(classifyVolumeTrend(1.0)).toBe('Near Average');
    expect(classifyVolumeTrend(0.7)).toBe('Below Average');

    const candlesWithSpike = buildCandles(30, { spikeAt: 29 });
    const volRes = computeVolumeAnalytics(candlesWithSpike, 20);
    expect(volRes.hasVolumeData).toBe(true);
    expect(volRes.volumeMa.slice(0, 19).every((v) => v === null)).toBe(true);
    expect(volRes.spikeIndices).toContain(29);
    expect(volRes.latestRvol).toBeGreaterThan(2.0);
    expect(volRes.rvolClassification).toBe('Very High Volume');
    expect(volRes.volumeTrend).toBe('Above Average');

    const zeroVol = computeVolumeAnalytics(buildCandles(30, { zeroVolume: true }), 20);
    expect(zeroVol.hasVolumeData).toBe(false);
    expect(zeroVol.latestVolume).toBeNull();
    expect(zeroVol.latestRvol).toBeNull();
    expect(zeroVol.rvolClassification).toBe('Insufficient Data');
    expect(zeroVol.volumeTrend).toBe('Insufficient Data');
    expect(zeroVol.spikeIndices).toEqual([]);
  });

  it('enforces strict zero-lookahead invariance across every indicator when future candles change', () => {
    const base = buildCandles(70);
    const cutoff = 49; // candles[0..49]
    const prefix = base.slice(0, cutoff + 1);

    const mutated = base.map((c, idx) =>
      idx > cutoff
        ? {
            ...c,
            open: c.open * 4,
            high: c.high * 5,
            low: c.low * 0.2,
            close: c.close * 3.5,
            volume: c.volume * 20,
          }
        : c,
    );

    expect(computeEmaSeries(prefix, 9)).toEqual(computeEmaSeries(mutated, 9).slice(0, cutoff + 1));
    expect(computeEmaSeries(prefix, 20)).toEqual(computeEmaSeries(mutated, 20).slice(0, cutoff + 1));
    expect(computeSmaSeries(prefix, 20)).toEqual(computeSmaSeries(mutated, 20).slice(0, cutoff + 1));
    expect(computeVwapSeries(prefix).values).toEqual(
      computeVwapSeries(mutated).values.slice(0, cutoff + 1),
    );
    expect(computeRsiSeries(prefix, 14)).toEqual(computeRsiSeries(mutated, 14).slice(0, cutoff + 1));
    expect(computeMacdSeries(prefix, 12, 26, 9).macd).toEqual(
      computeMacdSeries(mutated, 12, 26, 9).macd.slice(0, cutoff + 1),
    );
    expect(computeMacdSeries(prefix, 12, 26, 9).signal).toEqual(
      computeMacdSeries(mutated, 12, 26, 9).signal.slice(0, cutoff + 1),
    );
    expect(computeStochRsiSeries(prefix).k).toEqual(
      computeStochRsiSeries(mutated).k.slice(0, cutoff + 1),
    );
    expect(computeStochRsiSeries(prefix).d).toEqual(
      computeStochRsiSeries(mutated).d.slice(0, cutoff + 1),
    );
    expect(computeBollingerBands(prefix, 20, 2).upper).toEqual(
      computeBollingerBands(mutated, 20, 2).upper.slice(0, cutoff + 1),
    );
    expect(computeAtrSeries(prefix, 14)).toEqual(computeAtrSeries(mutated, 14).slice(0, cutoff + 1));
    expect(computeVolumeAnalytics(prefix, 20).volumeMa).toEqual(
      computeVolumeAnalytics(mutated, 20).volumeMa.slice(0, cutoff + 1),
    );
    expect(computeVolumeAnalytics(prefix, 20).rvolSeries).toEqual(
      computeVolumeAnalytics(mutated, 20).rvolSeries.slice(0, cutoff + 1),
    );
  });

  it('precomputes EMA 200 / SMA 200 with full historical warm-up and guarantees zero future leakage across slice extraction & corrupt future bars', () => {
    const base = buildCandles(300);
    const fullBase = computeFullSeriesIndicators(base);
    expect(fullBase.version).toBe(TRAIN_INDICATOR_ALGO_VERSION);

    const slice = extractCausalIndicatorSlice(fullBase, 200, 249, 'precomputed_cache');
    expect(slice.source).toBe('precomputed_cache');
    expect(slice.warmupCandlesUsed).toBe(200);
    expect(slice.ema['200']).toHaveLength(50);
    expect(slice.sma['200']).toHaveLength(50);
    expect(slice.ema['200'].every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true);
    expect(slice.sma['200'].every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true);
    expect(slice.rsi14).toHaveLength(50);
    expect(slice.macd.macd).toHaveLength(50);
    expect(slice.bollinger.upper).toHaveLength(50);
    expect(slice.atr14).toHaveLength(50);
    expect(slice.volume.volumeMa20).toHaveLength(50);
    expect(slice.volume.rvol).toHaveLength(50);
    expect(slice.volume.spikeFlags).toHaveLength(50);

    const mutatedFuture = base.map((c, idx) =>
      idx > 249
        ? {
            ...c,
            open: idx === 255 ? Number.NaN : c.open * 9,
            high: idx === 255 ? Number.NaN : c.high * 10,
            low: idx === 255 ? Number.NaN : c.low * 0.1,
            close: idx === 255 ? Number.NaN : c.close * 7,
            volume: c.volume * 50,
          }
        : c,
    );
    const fullMutated = computeFullSeriesIndicators(mutatedFuture);
    const mutatedSlice = extractCausalIndicatorSlice(fullMutated, 200, 249, 'precomputed_cache');
    expect(mutatedSlice).toEqual(slice);

    const zeroPrefixFutureVol = buildCandles(70, { zeroVolume: true }).map((c, idx) =>
      idx >= 55 ? { ...c, volume: 5000 } : c,
    );
    const fullZeroPrefix = computeFullSeriesIndicators(zeroPrefixFutureVol);
    const prefixSlice = extractCausalIndicatorSlice(fullZeroPrefix, 0, 49, 'computed_full_series');
    expect(prefixSlice.vwap.available).toBe(false);
    expect(prefixSlice.vwap.values.every((v) => v === null)).toBe(true);
    expect(prefixSlice.volume.hasVolume).toBe(false);
    expect(prefixSlice.volume.rvolClassification).toBe('Insufficient Data');
  });

  it('matches independent textbook reference calculations for EMA, SMA, Wilder RSI, Wilder ATR, Bollinger, and VWAP', () => {
    const candles: OhlcvCandle[] = [
      { timestamp: 1000, open: 10, high: 12, low: 9, close: 11, volume: 100 },
      { timestamp: 2000, open: 11, high: 13, low: 10, close: 12, volume: 200 },
      { timestamp: 3000, open: 12, high: 14, low: 11, close: 11.5, volume: 150 },
      { timestamp: 4000, open: 11.5, high: 15, low: 11, close: 14, volume: 300 },
      { timestamp: 5000, open: 14, high: 16, low: 13, close: 15, volume: 250 },
      { timestamp: 6000, open: 15, high: 16, low: 12, close: 13, volume: 400 },
    ];

    const sma3 = computeSmaSeries(candles, 3);
    expect(sma3[2]).toBeCloseTo((11 + 12 + 11.5) / 3, 10);
    expect(sma3[5]).toBeCloseTo((14 + 15 + 13) / 3, 10);

    const ema3 = computeEmaSeries(candles, 3);
    const seed = (11 + 12 + 11.5) / 3;
    const e3 = 0.5 * 14 + 0.5 * seed;
    const e4 = 0.5 * 15 + 0.5 * e3;
    const e5 = 0.5 * 13 + 0.5 * e4;
    expect(ema3[2]).toBeCloseTo(seed, 10);
    expect(ema3[5]).toBeCloseTo(e5, 10);

    const vwap = computeVwapSeries(candles);
    const tp0 = (12 + 9 + 11) / 3;
    const tp1 = (13 + 10 + 12) / 3;
    const tp2 = (14 + 11 + 11.5) / 3;
    const expectedVwap2 = (tp0 * 100 + tp1 * 200 + tp2 * 150) / (100 + 200 + 150);
    expect(vwap.values[2]).toBeCloseTo(expectedVwap2, 10);

    const rsi3 = computeRsiSeries(candles, 3);
    expect(rsi3[3]).toBeCloseTo(87.5, 10);

    const atr3 = computeAtrSeries(candles, 3);
    const tr1 = Math.max(13 - 10, Math.abs(13 - 11), Math.abs(10 - 11));
    const tr2 = Math.max(14 - 11, Math.abs(14 - 12), Math.abs(11 - 12));
    const tr3 = Math.max(15 - 11, Math.abs(15 - 11.5), Math.abs(11 - 11.5));
    expect(atr3[3]).toBeCloseTo((tr1 + tr2 + tr3) / 3, 10);

    const bb4 = computeBollingerBands(candles, 4, 2);
    const closes = [11, 12, 11.5, 14];
    const mean = closes.reduce((a, b) => a + b, 0) / 4;
    const sd = Math.sqrt(closes.reduce((a, c) => a + (c - mean) ** 2, 0) / 4);
    expect(bb4.middle[3]).toBeCloseTo(mean, 10);
    expect(bb4.upper[3]).toBeCloseTo(mean + 2 * sd, 10);
    expect(bb4.lower[3]).toBeCloseTo(mean - 2 * sd, 10);
  });
});
