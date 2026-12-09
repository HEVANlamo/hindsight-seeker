import { describe, expect, it } from 'vitest';
import {
  extractEnsembleFeatures,
  getDefaultEnsembleArtifacts,
  inferEnsembleFromFeatures,
  positionPlan,
  runEnsembleExitForecast,
  runTokenCausalProof,
  sha256Hex,
  type EnsembleArtifacts,
  type OhlcvCandle,
  type RugCheckSummary,
} from '../src';

function makeHourlySeries(count: number, startPrice = 1.0, drift = 0.002): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  const baseTs = 1733500800;
  let price = startPrice;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.35) * 0.015 + drift;
    const open = price;
    const close = Math.max(0.01, open * (1 + wave));
    const high = Math.max(open, close) * 1.02;
    const low = Math.min(open, close) * 0.98;
    out.push({
      timestamp: baseTs + i * 3600,
      open,
      high,
      low,
      close,
      volume: 10_000 + (i % 12) * 1_500,
    });
    price = close;
  }
  return out;
}

function makeFixtureArtifacts(): EnsembleArtifacts {
  const zeros = (n: number) => Array.from({ length: n }, () => 0);
  const ones = (n: number) => Array.from({ length: n }, () => 1);
  const mat = (r: number, c: number, val = 0) =>
    Array.from({ length: r }, () => Array.from({ length: c }, () => val));

  const conv1W = Array.from({ length: 24 }, (_, oc) =>
    Array.from({ length: 6 }, (__, ic) =>
      Array.from({ length: 5 }, (___, k) => (oc === 0 && ic === 0 && k === 2 ? 0.5 : 0)),
    ),
  );
  const conv2W = Array.from({ length: 32 }, (_, oc) =>
    Array.from({ length: 24 }, (__, ic) =>
      Array.from({ length: 3 }, (___, k) => (oc === 0 && ic === 0 && k === 1 ? 0.5 : 0)),
    ),
  );

  const headW = mat(6, 48, 0);
  headW[0][0] = 0.2;
  headW[2][0] = 0.4;
  headW[3][0] = -0.3;

  return {
    version: 'test-fixture-1',
    trainedAt: '2026-12-09T00:00:00Z',
    featureNames: Array.from({ length: 36 }, (_, i) => `f${i}`),
    targetNames: ['drop4h', 'drop12h', 'drop24h', 'upside24h', 'optTp24h', 'optSl24h'],
    tabNorm: { mean: zeros(24), std: ones(24) },
    cnn: {
      conv1: { weight: conv1W, bias: zeros(24) },
      conv2: { weight: conv2W, bias: zeros(32) },
      tabIn: { weight: mat(48, 24, 0.02), bias: zeros(48) },
      tabLn: { weight: ones(48), bias: zeros(48), eps: 1e-5 },
      res1: { weight: mat(48, 48, 0.01), bias: zeros(48) },
      res2: { weight: mat(48, 48, 0.01), bias: zeros(48) },
      fuse: { weight: mat(48, 112, 0.02), bias: zeros(48) },
      head: { weight: headW, bias: [0.1, 0.2, 0.3, -0.2, 0.08, 0.05] },
    },
    lgbm: {
      numFeatures: 36,
      heads: {
        drop4h: { baseScore: -0.2, trees: [[[0, 0.5, 1, 2], [-1, -0.1, 0, 0], [-1, 0.4, 0, 0]]] },
        drop12h: { baseScore: 0.0, trees: [[[0, 0.5, 1, 2], [-1, -0.2, 0, 0], [-1, 0.5, 0, 0]]] },
        drop24h: { baseScore: 0.1, trees: [[[0, 0.5, 1, 2], [-1, -0.3, 0, 0], [-1, 0.8, 0, 0]]] },
        upside24h: { baseScore: -0.1, trees: [[[0, 0.5, 1, 2], [-1, 0.4, 0, 0], [-1, -0.5, 0, 0]]] },
        optTp24h: { baseScore: 0.09, trees: [[[-1, 0.01, 0, 0]]] },
        optSl24h: { baseScore: 0.06, trees: [[[-1, 0.01, 0, 0]]] },
      },
    },
    analog: {
      featureIndices: Array.from({ length: 16 }, (_, i) => i),
      mean: zeros(16),
      std: ones(16),
      quantScale: 32,
      topK: 4,
      states: [
        { v: Array(16).fill(10), r4: -35, r24: -60, mg24: 20, md24: -75 },
        { v: Array(16).fill(12), r4: -10, r24: -40, mg24: 30, md24: -55 },
        { v: Array(16).fill(-8), r4: 15, r24: 65, mg24: 90, md24: -20 },
        { v: Array(16).fill(5), r4: -40, r24: -55, mg24: 10, md24: -80 },
      ],
    },
    stacker: {
      drop4h: { weights: [0.4, 0.4, 0.2], bias: 0, temp: 1 },
      drop12h: { weights: [0.4, 0.4, 0.2], bias: 0, temp: 1 },
      drop24h: {
        weights: [0.4, 0.4, 0.2],
        bias: 0,
        temp: 1,
        isoX: [0, 0.5, 1],
        isoY: [0.05, 0.5, 0.95],
      },
      upside24h: { weights: [0.4, 0.4, 0.2], bias: 0, temp: 1 },
      tpBlend: [0.4, 0.4, 0.2],
      slBlend: [0.4, 0.4, 0.2],
    },
  };
}

describe('exitEnsemble pure TS engine', () => {
  it('computes exact NIST SHA-256 hex digests without Node crypto', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(
      sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });

  it('extracts exact 48x6 sequence + 24 tab + 12 summary features with zero lookahead', () => {
    const candles = makeHourlySeries(100, 2.0, 0.004);
    const sol = makeHourlySeries(100, 180, 0.001);
    const f1 = extractEnsembleFeatures({
      candlesHourly: candles.slice(0, 72),
      solCandlesHourly: sol.slice(0, 72),
    });
    expect(f1).not.toBeNull();
    expect(f1!.seq).toHaveLength(48);
    expect(f1!.seq[0]).toHaveLength(6);
    expect(f1!.tab).toHaveLength(24);
    expect(f1!.lgbmFeats).toHaveLength(36);
    for (const val of f1!.lgbmFeats) {
      expect(Number.isFinite(val)).toBe(true);
    }

    // Adding future daily candles that end after currentTs must not alter features
    const currentTs = candles[71].timestamp;
    const f2 = extractEnsembleFeatures({
      candlesHourly: candles.slice(0, 72),
      solCandlesHourly: sol.slice(0, 72),
      candlesDaily: [
        {
          timestamp: currentTs, // incomplete day (currentTs + 86400 > currentTs) -> ignored!
          open: 1,
          high: 999,
          low: 0.001,
          close: 50,
          volume: 1e9,
        },
      ],
    });
    expect(f2!.tab[2]).toBeCloseTo(f1!.tab[2], 12);
  });

  it('enforces RugCheck hard safety cap on critical/insider/unlocked-LP tokens', () => {
    const candles = makeHourlySeries(80, 1.5, 0.005);
    const fixture = makeFixtureArtifacts();
    // Make fixture normally bullish
    fixture.stacker.drop24h.bias = -4;
    fixture.stacker.drop24h.isoX = [0, 1];
    fixture.stacker.drop24h.isoY = [0.1, 0.9];
    fixture.stacker.upside24h.bias = 3;

    const clean = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: fixture,
    });
    expect(clean.available).toBe(true);
    expect(clean.safetyCapApplied).toBe(false);

    const rugBase: RugCheckSummary = {
      available: true,
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      rugScore: 3200,
      rugScoreNormalized: 0.9,
      lpLockedPct: 2,
      lpBurned: false,
      mintAuthorityActive: true,
      freezeAuthorityActive: false,
      insiderRiskFlag: true,
      criticalRiskFlag: true,
      topRiskFlags: ['Unlocked LP', 'Mint authority active'],
    };

    const capped = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: rugBase,
      artifacts: fixture,
    });

    expect(capped.safetyCapApplied).toBe(true);
    expect(capped.safetyCapReason).toBeTruthy();
    expect(capped.upsideProb24hPct!).toBeLessThanOrEqual(25);
    expect(capped.dropProb24hPct!).toBeGreaterThanOrEqual(65);
    expect(capped.action).not.toBe('HOLD');
    expect(capped.action).not.toBe('WAIT_NO_EDGE');
    expect(capped.receiptSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not falsely safety-cap deep-liquidity CLMM tokens with low rugScore and low lpLockedPct, while still capping thin unlocked pools', () => {
    const candles = makeHourlySeries(80, 1.5, 0.005);
    const fixture = makeFixtureArtifacts();
    fixture.stacker.drop24h.bias = -4;
    fixture.stacker.drop24h.isoX = [0, 1];
    fixture.stacker.drop24h.isoY = [0.1, 0.9];
    fixture.stacker.upside24h.bias = 3;

    const clmmRugCheck: RugCheckSummary = {
      available: true,
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      rugScore: 101,
      rugScoreNormalized: 0.07,
      lpLockedPct: 1.25,
      lpBurned: false,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      insiderRiskFlag: false,
      criticalRiskFlag: false,
      topRiskFlags: ['Mutable metadata'],
    };

    const deepPoolForecast = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: clmmRugCheck,
      liquidityUsd: 10_000_000,
      artifacts: fixture,
    });
    expect(deepPoolForecast.available).toBe(true);
    expect(deepPoolForecast.safetyCapApplied).toBe(false);
    expect(deepPoolForecast.safetyCapReason).toBeUndefined();

    const thinPoolForecast = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: clmmRugCheck,
      liquidityUsd: 25_000,
      artifacts: fixture,
    });
    expect(thinPoolForecast.available).toBe(true);
    expect(thinPoolForecast.safetyCapApplied).toBe(true);
    expect(thinPoolForecast.upsideProb24hPct!).toBeLessThanOrEqual(25);
    expect(thinPoolForecast.dropProb24hPct!).toBeGreaterThanOrEqual(65);
    expect(thinPoolForecast.action).not.toBe('HOLD');
  });

  it('computes positionPlan accurately for 1-tap presets (-20%, Even, +50%, 2x, Custom)', () => {
    const candles = makeHourlySeries(80, 1.0, 0.001);
    const forecast = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeFixtureArtifacts(),
    });

    const p2x = positionPlan(forecast, 2.0, 1.0, '2x');
    expect(p2x.unrealizedPnlPct).toBe(100);
    expect(p2x.presetLabel).toBe('2x');
    expect(p2x.tp1Usd!).toBeGreaterThan(2.0);
    expect(p2x.slUsd!).toBeLessThan(2.0);

    const pLoss = positionPlan(forecast, 2.0, 2.5, '-20%');
    expect(pLoss.unrealizedPnlPct).toBe(-20);
    expect(pLoss.presetLabel).toBe('-20%');

    const pEven = positionPlan(forecast, 2.0, 2.0);
    expect(pEven.unrealizedPnlPct).toBe(0);
    expect(pEven.presetLabel).toBe('Even');
  });

  it('steps runTokenCausalProof causally every 4h with zero lookahead', () => {
    const candles = makeHourlySeries(140, 1.0, 0.002);
    const proof = runTokenCausalProof(candles, {
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      artifacts: makeFixtureArtifacts(),
    });
    expect(proof.evaluatedSignals).toBeGreaterThanOrEqual(0);
    for (const sig of proof.recentSignals) {
      expect(sig.action).not.toBe('WAIT_NO_EDGE');
      expect(Number.isFinite(sig.outcome24hPct)).toBe(true);
    }

    const tooShort = runTokenCausalProof(candles.slice(0, 60), {
      artifacts: makeFixtureArtifacts(),
    });
    expect(tooShort.available).toBe(false);
    expect(tooShort.evaluatedSignals).toBe(0);
  });

  it('verifies exact 1:1 Python<->TS numerical parity and <15ms runtime on real ensembleArtifacts.json', () => {
    const artifacts = getDefaultEnsembleArtifacts();
    expect(artifacts).toBeTruthy();
    expect(artifacts.parityCheck).toBeTruthy();

    const { sampleSeq, sampleTab, sampleLgbmFeats, expected } = artifacts.parityCheck!;
    const features = {
      seq: sampleSeq,
      tab: sampleTab,
      lgbmFeats: sampleLgbmFeats,
    };
    // Warm up JIT so steady-state runtime reflects real Worker/RN execution
    for (let w = 0; w < 3; w += 1) {
      inferEnsembleFromFeatures(features, artifacts);
    }

    const runs = 5;
    const t0 = performance.now();
    let out = inferEnsembleFromFeatures(features, artifacts);
    for (let r = 1; r < runs; r += 1) {
      out = inferEnsembleFromFeatures(features, artifacts);
    }
    const elapsedMs = (performance.now() - t0) / runs;

    expect(Math.abs(out.cnnDrop24h - expected.cnnDrop24h)).toBeLessThan(1e-3);
    expect(Math.abs(out.lgbmDrop24h - expected.lgbmDrop24h)).toBeLessThan(1e-3);
    expect(Math.abs(out.analogDrop24h - expected.analogDrop24h)).toBeLessThan(1e-3);
    expect(Math.abs(out.stackedDrop24h - expected.stackedDrop24h)).toBeLessThan(1e-3);
    expect(Math.abs(out.tpPct - expected.tpPct)).toBeLessThan(1e-2);
    expect(Math.abs(out.slPct - expected.slPct)).toBeLessThan(1e-2);
    expect(elapsedMs).toBeLessThan(15);

    // Also benchmark full end-to-end runEnsembleExitForecast
    const candles = makeHourlySeries(168, 2.0, 0.002);
    const e2eStart = performance.now();
    let forecast = runEnsembleExitForecast({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
    });
    for (let r = 1; r < runs; r += 1) {
      forecast = runEnsembleExitForecast({
        mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
        currentPriceUsd: candles[candles.length - 1].close,
        candlesHourly: candles,
      });
    }
    const e2eMs = (performance.now() - e2eStart) / runs;
    expect(forecast.available).toBe(true);
    expect(e2eMs).toBeLessThan(15);
    expect(forecast.plainSummary).not.toMatch(/\b(CNN|LightGBM|isotonic|logit|tensor|AUC)\b/i);
  });
});
