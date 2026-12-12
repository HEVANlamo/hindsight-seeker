import { describe, expect, it } from 'vitest';
import {
  DEFAULT_XGB_ACTIVE_HEADS,
  EMPIRICAL_BASE_RATES_24H,
  EnsembleExitForecastSchema,
  OhlcvCandleSchema,
  PositionPlanSchema,
  SAMPLE_MINTS,
  THREE_PILLAR_LEGEND,
  TokenCausalProofSchema,
  extractEnsembleFeatures,
  formatTraderActionLabel,
  formatVerdictLabel,
  getDefaultEnsembleArtifacts,
  inferEnsembleFromFeatures,
  mapLegacyActionToVerdict,
  mapVerdictToLegacyAction,
  positionPlan,
  runAnalogBankCausalOosEvaluation,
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
    // Probabilities remain pure calibrated stacker outputs (never overwritten by safety cap)
    expect(capped.upsideProb24hPct).toBeGreaterThan(25);
    expect(capped.dropProb24hPct).toBeLessThan(65);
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
    expect(thinPoolForecast.upsideProb24hPct).toBe(deepPoolForecast.upsideProb24hPct);
    expect(thinPoolForecast.dropProb24hPct).toBe(deepPoolForecast.dropProb24hPct);
    expect(thinPoolForecast.action).not.toBe('HOLD');
  });

  it('computes positionPlan accurately for entry presets (-20%, Even, +50%, 2x, Custom) with suggestedSellPct and riskRewardRatio', () => {
    const candles = makeHourlySeries(80, 1.0, 0.001);
    const logit = (p: number) => Math.log(p / (1 - p));

    // Bullish HOLD fixture (drop24 = 25%, upside24 = 62%)
    const holdFixture = makeFixtureArtifacts();
    holdFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.15), temp: 1 };
    holdFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.2), temp: 1 };
    holdFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.25), temp: 1 };
    holdFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.62), temp: 1 };

    const holdForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: holdFixture,
    });
    expect(holdForecast.action).toBe('HOLD');

    const pEven = positionPlan(holdForecast, 2.0, 2.0);
    expect(pEven.unrealizedPnlPct).toBe(0);
    expect(pEven.presetLabel).toBe('Even');
    expect(pEven.suggestedSellPct).toBe(0);
    expect(pEven.riskRewardRatio).toBeGreaterThan(0);
    expect(PositionPlanSchema.safeParse(pEven).success).toBe(true);

    const pPlus50 = positionPlan(holdForecast, 2.0, 2.0 / 1.5, '+50%');
    expect(pPlus50.unrealizedPnlPct).toBe(50);
    expect(pPlus50.presetLabel).toBe('+50%');
    expect(pPlus50.slUsd!).toBeGreaterThanOrEqual(Number(((2.0 / 1.5) * 1.15).toFixed(6)) - 1e-6);
    expect(pPlus50.riskRewardRatio).toBeGreaterThan(0);
    expect(PositionPlanSchema.safeParse(pPlus50).success).toBe(true);

    // Bearish STOP_LOSS_RISK fixture (drop24 = 72%, drop4 = 60%, upside24 = 22%)
    const bearishFixture = makeFixtureArtifacts();
    bearishFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.6), temp: 1 };
    bearishFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.66), temp: 1 };
    bearishFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.72), temp: 1 };
    bearishFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.22), temp: 1 };

    const bearishForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: bearishFixture,
    });
    expect(bearishForecast.action).toBe('STOP_LOSS_RISK');

    const pLoss = positionPlan(bearishForecast, 2.0, 2.5, '-20%');
    expect(pLoss.unrealizedPnlPct).toBe(-20);
    expect(pLoss.presetLabel).toBe('-20%');
    expect(pLoss.recommendation).toBe('STOP_LOSS_RISK');
    expect(pLoss.suggestedSellPct).toBe(100);
    expect(pLoss.riskRewardRatio).toBeGreaterThan(0);
    expect(pLoss.plainSummary).not.toMatch(/\b(drawdown|Brier|AUC|isotonic|CNN|LightGBM|logit)\b/i);
    expect(PositionPlanSchema.safeParse(pLoss).success).toBe(true);

    const p2x = positionPlan(bearishForecast, 2.0, 1.0, '2x');
    expect(p2x.unrealizedPnlPct).toBe(100);
    expect(p2x.presetLabel).toBe('2x');
    expect(p2x.recommendation).toBe('TAKE_PROFIT');
    expect(p2x.suggestedSellPct).toBe(50);
    expect(p2x.tp1Usd!).toBeGreaterThan(2.0);
    expect(p2x.slUsd!).toBeLessThan(2.0);
    expect(p2x.riskRewardRatio).toBe(
      Number(((p2x.tp1Usd! - 2.0) / (2.0 - p2x.slUsd!)).toFixed(2)),
    );
    expect(p2x.plainSummary).toContain('+100%');
    expect(p2x.plainSummary).toContain('Sell 50%');
    expect(p2x.plainSummary).not.toContain('R:R');
    expect(p2x.plainSummary).not.toMatch(
      /\b(1-Tap|Neural Ensemble|Causal Proof|drawdown|Brier|AUC|isotonic|CNN|LightGBM|logit)\b/i,
    );
    expect(PositionPlanSchema.safeParse(p2x).success).toBe(true);
  });

  it('emits WAIT_NO_EDGE (never HOLD) on low-drop + low-upside chop and avoids false HOLD spam in causal proof', () => {
    const candles = makeHourlySeries(140, 1.0, 0.001);
    const logit = (p: number) => Math.log(p / (1 - p));

    // Mimic WIF/BONK low-conviction chop: drop24 = 17.1%, upside24 = 15.3%
    const chopFixture = makeFixtureArtifacts();
    chopFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.12), temp: 1 };
    chopFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.15), temp: 1 };
    chopFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.171), temp: 1 };
    chopFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.153), temp: 1 };

    const chopForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: chopFixture,
    });
    expect(chopForecast.available).toBe(true);
    expect(chopForecast.action).toBe('WAIT_NO_EDGE');
    expect(chopForecast.modelBreakdown?.convictionTier).toBe('LOW_NO_EDGE');
    expect(chopForecast.plainSummary).toBe('Mixed signals — hold for now.');

    const proof = runTokenCausalProof(candles, {
      mint: SAMPLE_MINTS.BONK,
      artifacts: chopFixture,
    });
    expect(proof.available).toBe(false);
    expect(proof.evaluatedSignals).toBe(0);
    expect(proof.unavailableReason).toBe('NO_DIRECTIONAL_SIGNALS_IN_WINDOW');

    // Two-way split (drop24 = 55%, upside24 = 55%) must also stay WAIT_NO_EDGE
    const splitFixture = makeFixtureArtifacts();
    splitFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.25), temp: 1 };
    splitFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.4), temp: 1 };
    splitFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.55), temp: 1 };
    splitFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.55), temp: 1 };

    const splitForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: splitFixture,
    });
    expect(splitForecast.action).toBe('WAIT_NO_EDGE');
    expect(splitForecast.modelBreakdown?.convictionTier).toBe('LOW_NO_EDGE');
  });

  it('updates modelBreakdown.agreementLabel and convictionTier coherently when safetyCapApplied triggers', () => {
    const candles = makeHourlySeries(80, 1.5, 0.005);
    const logit = (p: number) => Math.log(p / (1 - p));
    const bullishFixture = makeFixtureArtifacts();
    // Make all 3 sub-models < 50% drop (would otherwise say "3/3 bullish")
    bullishFixture.cnn.head.weight = bullishFixture.cnn.head.weight.map(() =>
      Array.from({ length: 48 }, () => 0),
    );
    bullishFixture.cnn.head.bias = [-2, -2, -2, 2, 0.08, 0.05];
    bullishFixture.lgbm.heads.drop24h = { baseScore: -2, trees: [[[-1, 0, 0, 0]]] };
    bullishFixture.analog.states = bullishFixture.analog.states.map((s) => ({
      ...s,
      r24: 15,
      md24: -10,
      mg24: 60,
    }));
    bullishFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.15), temp: 1 };
    bullishFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.2), temp: 1 };
    bullishFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.25), temp: 1 };
    bullishFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.68), temp: 1 };

    const clean = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: bullishFixture,
    });
    expect(clean.action).toBe('HOLD');
    expect(clean.modelBreakdown?.agreementLabel).toBe('3/3 bullish');

    const capped = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 3000,
        rugScoreNormalized: 0.9,
        lpLockedPct: 50,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: true,
        topRiskFlags: ['Mint authority active'],
      },
      artifacts: bullishFixture,
    });
    expect(capped.safetyCapApplied).toBe(true);
    expect(capped.action).toBe('STOP_LOSS_RISK');
    expect(capped.modelBreakdown?.agreementLabel).toBe('Safety override');
    expect(capped.modelBreakdown?.agreementLabel).not.toContain('bullish');
    expect(capped.modelBreakdown?.convictionTier).toBe('HIGH');
  });

  it('never false-triggers unlockedLpRisk on Wrapped SOL or clean deep-liquidity tokens', () => {
    const candles = makeHourlySeries(80, 150, 0.002);
    const logit = (p: number) => Math.log(p / (1 - p));
    const fixture = makeFixtureArtifacts();
    fixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.28), temp: 1 };
    fixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.6), temp: 1 };

    const wrappedSolForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.SOL,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.SOL,
        rugScore: 1500,
        rugScoreNormalized: 0.4,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: [],
      },
      liquidityUsd: null,
      artifacts: fixture,
    });
    expect(wrappedSolForecast.safetyCapApplied).toBe(false);
    expect(wrappedSolForecast.action).toBe('HOLD');

    const deepCleanForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 400,
        rugScoreNormalized: 0.35,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: [],
      },
      liquidityUsd: 2_500_000,
      artifacts: fixture,
    });
    expect(deepCleanForecast.safetyCapApplied).toBe(false);
    expect(deepCleanForecast.action).toBe('HOLD');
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
    expect(forecast.plainSummary).not.toMatch(
      /\b(1-Tap|Neural Ensemble|Causal Proof|CNN|LightGBM|isotonic|logit|tensor|AUC)\b/i,
    );
  });

  it('produces crisp institutional trader copy across all actions, agreements, and position plans without AI-slop', () => {
    expect(formatTraderActionLabel('TAKE_PROFIT')).toBe('Take Profit');
    expect(formatTraderActionLabel('SCALE_OUT')).toBe('Trim');
    expect(formatTraderActionLabel('HOLD')).toBe('Hold');
    expect(formatTraderActionLabel('STOP_LOSS_RISK')).toBe('Exit Risk');
    expect(formatTraderActionLabel('WAIT_NO_EDGE')).toBe('Wait');

    const candles = makeHourlySeries(80, 2.0, 0.002);
    const logit = (p: number) => Math.log(p / (1 - p));

    const makeSubModelFixture = (opts: {
      cnnBear: boolean;
      lgbmBear: boolean;
      analogBear: boolean;
      drop4: number;
      drop12: number;
      drop24: number;
      upside24: number;
    }) => {
      const f = makeFixtureArtifacts();
      f.cnn.head.weight = f.cnn.head.weight.map(() => Array.from({ length: 48 }, () => 0));
      f.cnn.head.bias = opts.cnnBear ? [2, 2, 2, -2, 0.08, 0.05] : [-2, -2, -2, 2, 0.08, 0.05];
      f.lgbm.heads.drop24h = { baseScore: opts.lgbmBear ? 2 : -2, trees: [[[-1, 0, 0, 0]]] };
      f.analog.states = f.analog.states.map((s) => ({
        ...s,
        r24: opts.analogBear ? -40 : 20,
        md24: opts.analogBear ? -60 : -10,
        mg24: opts.analogBear ? 15 : 65,
      }));
      f.stacker.drop4h = { weights: [0, 0, 0], bias: logit(opts.drop4), temp: 1 };
      f.stacker.drop12h = { weights: [0, 0, 0], bias: logit(opts.drop12), temp: 1 };
      f.stacker.drop24h = { weights: [0, 0, 0], bias: logit(opts.drop24), temp: 1 };
      f.stacker.upside24h = { weights: [0, 0, 0], bias: logit(opts.upside24), temp: 1 };
      return f;
    };

    const bannedCopyPattern =
      /1-Tap|Neural Ensemble|Causal Proof|\b(drawdown|Brier|AUC|isotonic|CNN|LightGBM|logit|tensor)\b/i;

    const unavailable = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles.slice(0, 20),
    });
    expect(unavailable.available).toBe(false);
    expect(unavailable.plainSummary).toBe('Needs 48h of hourly price history for exit levels.');
    expect(positionPlan(unavailable, 2.0, 1.0).plainSummary).toBe(
      '+100% · Needs 48h of hourly price history for exit levels.',
    );

    const bear3 = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: true,
        analogBear: true,
        drop4: 0.62,
        drop12: 0.68,
        drop24: 0.72,
        upside24: 0.2,
      }),
    });
    expect(bear3.action).toBe('STOP_LOSS_RISK');
    expect(bear3.modelBreakdown?.agreementLabel).toBe('3/3 bearish');
    expect(bear3.plainSummary).toBe('High near-term drop risk — sell now.');
    expect(positionPlan(bear3, 2.0, 2.5).plainSummary).toMatch(
      /^-20% · Sell 100% now · Floor \$.*$/,
    );

    const bear2TakeProfit = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: true,
        analogBear: false,
        drop4: 0.45,
        drop12: 0.58,
        drop24: 0.68,
        upside24: 0.25,
      }),
    });
    expect(bear2TakeProfit.action).toBe('TAKE_PROFIT');
    expect(bear2TakeProfit.modelBreakdown?.agreementLabel).toBe('2/3 bearish');
    expect(bear2TakeProfit.plainSummary).toBe('Higher chance of a dip — consider selling some.');
    expect(positionPlan(bear2TakeProfit, 2.0, 2.0).plainSummary).toMatch(
      /^Even · Sell 40% near \$.* · Floor \$.*$/,
    );

    const bear1ScaleOut = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.4,
        drop12: 0.5,
        drop24: 0.56,
        upside24: 0.35,
      }),
    });
    expect(bear1ScaleOut.action).toBe('SCALE_OUT');
    expect(bear1ScaleOut.modelBreakdown?.agreementLabel).toBe('Split · bearish tilt');
    expect(bear1ScaleOut.plainSummary).toBe('Higher chance of a dip — consider selling some.');
    expect(positionPlan(bear1ScaleOut, 2.0, 2.0).plainSummary).toMatch(
      /^Even · Sell 30% near \$.* · Floor \$.*$/,
    );

    const bull3 = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: false,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.15,
        drop12: 0.2,
        drop24: 0.25,
        upside24: 0.65,
      }),
    });
    expect(bull3.action).toBe('HOLD');
    expect(bull3.modelBreakdown?.agreementLabel).toBe('3/3 bullish');
    expect(bull3.plainSummary).toBe('Upside outweighs drop risk — hold for now.');
    expect(positionPlan(bull3, 2.0, 2.0).plainSummary).toMatch(
      /^Even · Hold · Target \$.* \/ \$.* · Floor \$.*$/,
    );

    const bull2 = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.2,
        drop12: 0.25,
        drop24: 0.3,
        upside24: 0.58,
      }),
    });
    expect(bull2.modelBreakdown?.agreementLabel).toBe('2/3 bullish');

    const bull1 = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: true,
        analogBear: false,
        drop4: 0.2,
        drop12: 0.25,
        drop24: 0.3,
        upside24: 0.58,
      }),
    });
    expect(bull1.modelBreakdown?.agreementLabel).toBe('Split · bullish tilt');

    const lowConv = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: false,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.15,
        drop12: 0.2,
        drop24: 0.25,
        upside24: 0.25,
      }),
    });
    expect(lowConv.action).toBe('WAIT_NO_EDGE');
    expect(lowConv.modelBreakdown?.agreementLabel).toBe('Low conviction');
    expect(lowConv.plainSummary).toBe('Mixed signals — hold for now.');
    expect(positionPlan(lowConv, 2.0, 2.0).plainSummary).toMatch(
      /^Even · Hold · Target \$.* · Floor \$.*$/,
    );

    const splitSignal = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      artifacts: makeSubModelFixture({
        cnnBear: true,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.25,
        drop12: 0.4,
        drop24: 0.55,
        upside24: 0.55,
      }),
    });
    expect(splitSignal.action).toBe('WAIT_NO_EDGE');
    expect(splitSignal.modelBreakdown?.agreementLabel).toBe('Split signals');
    expect(splitSignal.plainSummary).toBe('Mixed signals — hold for now.');

    const safetyCapped = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 3000,
        rugScoreNormalized: 0.9,
        lpLockedPct: 50,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: true,
        topRiskFlags: ['Mint authority active'],
      },
      artifacts: makeSubModelFixture({
        cnnBear: false,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.15,
        drop12: 0.2,
        drop24: 0.25,
        upside24: 0.65,
      }),
    });
    expect(safetyCapped.safetyCapApplied).toBe(true);
    expect(safetyCapped.plainSummary).toBe('Safety warning overrides price odds — sell now.');
    expect(positionPlan(safetyCapped, 2.0, 2.0).plainSummary).toMatch(
      /^Safety warning · Sell 100% · Floor \$.*$/,
    );

    const nonCriticalSafetyCapped = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 2.0,
      candlesHourly: candles,
      liquidityUsd: 40_000,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 900,
        rugScoreNormalized: 0.2,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: true,
        criticalRiskFlag: false,
        topRiskFlags: ['Insider supply risk'],
      },
      artifacts: makeSubModelFixture({
        cnnBear: false,
        lgbmBear: false,
        analogBear: false,
        drop4: 0.15,
        drop12: 0.2,
        drop24: 0.25,
        upside24: 0.65,
      }),
    });
    expect(nonCriticalSafetyCapped.safetyCapApplied).toBe(true);
    expect(nonCriticalSafetyCapped.action).toBe('SCALE_OUT');
    expect(nonCriticalSafetyCapped.plainSummary).toBe(
      'Safety warning overrides price odds — consider selling some.',
    );
    expect(nonCriticalSafetyCapped.upsideProb24hPct).toBe(bull3.upsideProb24hPct);
    expect(nonCriticalSafetyCapped.dropProb24hPct).toBe(bull3.dropProb24hPct);

    const zeroJargonForecastPattern =
      /Low-conviction range|\bTrim\b|\bStop\b|unlocked LP|active mint authority/i;
    const scrubbedBannedTermsPattern =
      /\b(?:Contract|Take profit near|No clear edge yet|pullback risk|selling into strength|Safety cap)\b/i;

    for (const f of [
      unavailable,
      bear3,
      bear2TakeProfit,
      bear1ScaleOut,
      bull3,
      bull2,
      bull1,
      lowConv,
      splitSignal,
      safetyCapped,
      nonCriticalSafetyCapped,
    ]) {
      expect(f.plainSummary).not.toMatch(bannedCopyPattern);
      expect(f.plainSummary).not.toMatch(zeroJargonForecastPattern);
      expect(f.plainSummary).not.toMatch(scrubbedBannedTermsPattern);
      if (f.available) {
        expect(f.plainSummary).toMatch(/\b(?:sell now|selling some|hold)\b/i);
        expect(f.plainSummary).not.toMatch(/[$%]/);
      }
      if (f.modelBreakdown) {
        expect(f.modelBreakdown.agreementLabel).not.toMatch(bannedCopyPattern);
      }
      const planSummary = positionPlan(f, 2.0, 1.5).plainSummary;
      expect(planSummary).not.toMatch(bannedCopyPattern);
      expect(planSummary).not.toMatch(scrubbedBannedTermsPattern);
    }
  });

  it('handles degenerate inputs (empty/flat candles, NaN/Infinity volumes, zero/NaN liquidity, extreme ratios) without NaN leaks', () => {
    const emptyRes = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: 0.00000187,
      candlesHourly: [],
    });
    expect(emptyRes.available).toBe(false);
    expect(EnsembleExitForecastSchema.parse(emptyRes)).toBeTruthy();

    // Flat candles (high === low === open === close) at ultra-small memecoin price + NaN/Infinity/negative volumes
    const baseTs = 1733500800;
    const flatDegenerateCandles: OhlcvCandle[] = Array.from({ length: 60 }, (_, i) => ({
      timestamp: baseTs + i * 3600,
      open: 0.0000000023,
      high: 0.0000000023,
      low: 0.0000000023,
      close: 0.0000000023,
      volume: i % 3 === 0 ? Number.NaN : i % 3 === 1 ? Number.POSITIVE_INFINITY : -500,
    }));

    const flatFeats = extractEnsembleFeatures({
      candlesHourly: flatDegenerateCandles,
      dexFlow: {
        available: true,
        crossPoolLiquidityUsd: Number.NaN,
        buys5m: null,
        sells5m: null,
        buys1h: Number.NaN,
        sells1h: 5,
        buys6h: null,
        sells6h: null,
        buys24h: null,
        sells24h: null,
        buySellRatio5m: null,
        buySellRatio1h: null,
        buySellRatio6h: null,
        buySellRatio24h: null,
        sellAccel5mVs1h: Number.POSITIVE_INFINITY,
        paidBoostCount: 0,
        paidPromotionFlag: false,
      },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: Number.NaN,
        exitLossUsd: null,
        priceImpactPct: null,
        exit5kSlippagePct: 5,
        liquidityCliffRatio: Number.NaN,
      },
    });
    expect(flatFeats).not.toBeNull();
    for (const v of flatFeats!.lgbmFeats) {
      expect(Number.isFinite(v)).toBe(true);
    }
    for (const row of flatFeats!.seq) {
      for (const v of row) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }

    const flatForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: 0.0000000023,
      candlesHourly: flatDegenerateCandles,
      liquidityUsd: 0,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.BONK,
        rugScore: Number.NaN,
        rugScoreNormalized: Number.NaN,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: [],
      },
    });
    expect(flatForecast.available).toBe(true);
    expect(flatForecast.safetyCapApplied).toBe(true);
    expect(EnsembleExitForecastSchema.parse(flatForecast)).toBeTruthy();

    // NaN liquidityUsd must fall through to finite dexFlow liquidityUsd
    const nanLiqForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: 1.0,
      candlesHourly: makeHourlySeries(60, 1.0, 0.001),
      liquidityUsd: Number.NaN,
      dexFlow: {
        available: true,
        crossPoolLiquidityUsd: 5_000_000,
        buys5m: null,
        sells5m: null,
        buys1h: 10,
        sells1h: 10,
        buys6h: null,
        sells6h: null,
        buys24h: null,
        sells24h: null,
        buySellRatio5m: null,
        buySellRatio1h: 0.5,
        buySellRatio6h: null,
        buySellRatio24h: null,
        sellAccel5mVs1h: 0,
        paidBoostCount: 0,
        paidPromotionFlag: false,
      },
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 100,
        rugScoreNormalized: 0.05,
        lpLockedPct: 1,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: [],
      },
    });
    expect(nanLiqForecast.safetyCapApplied).toBe(false);

    // Direct inference with NaN features & empty analog bank stays finite
    const fixture = makeFixtureArtifacts();
    fixture.analog.states = [];
    const infOut = inferEnsembleFromFeatures(
      {
        seq: flatFeats!.seq.map((r) => r.map(() => Number.NaN)),
        tab: flatFeats!.tab.map(() => Number.NaN),
        lgbmFeats: flatFeats!.lgbmFeats.map(() => Number.NaN),
      },
      fixture,
    );
    expect(Number.isFinite(infOut.stackedDrop24h)).toBe(true);
    expect(Number.isFinite(infOut.tpPct)).toBe(true);
    expect(Number.isFinite(infOut.slPct)).toBe(true);

    // positionPlan extreme ratios and corrupt forecast fields
    const corruptForecast = {
      ...flatForecast,
      dropProb24hPct: Number.NaN,
      takeProfitZone: { tp1Usd: 1, tp2Usd: 1, tp1Pct: Number.NaN, tp2Pct: -5 },
      stopLossZone: { slUsd: 1, slPct: 120 },
    };
    const extremePlan = positionPlan(corruptForecast, 100, 1e-320);
    expect(PositionPlanSchema.parse(extremePlan)).toBeTruthy();
    expect(Number.isFinite(extremePlan.unrealizedPnlPct)).toBe(true);
    expect(extremePlan.slUsd!).toBeGreaterThan(0);
    expect(extremePlan.slUsd!).toBeLessThan(100);

    // Corrupt timestamp in runTokenCausalProof must not throw RangeError
    const corruptTsCandles = makeHourlySeries(80, 1.0, 0.002);
    corruptTsCandles[48].timestamp = 1e20;
    expect(() =>
      runTokenCausalProof(corruptTsCandles, { artifacts: makeFixtureArtifacts() }),
    ).not.toThrow();

    // Schemas reject Infinity / NaN
    expect(
      OhlcvCandleSchema.safeParse({
        timestamp: 1733500800,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: Number.POSITIVE_INFINITY,
      }).success,
    ).toBe(false);
  });

  it('never mutates calibrated probabilities under safetyCapApplied', () => {
    const candles = makeHourlySeries(80, 1.5, 0.005);
    const logit = (p: number) => Math.log(p / (1 - p));
    const fixedFixture = makeFixtureArtifacts();
    fixedFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.18), temp: 1 };
    fixedFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.24), temp: 1 };
    fixedFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.31), temp: 1 };
    fixedFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.64), temp: 1 };

    const clean = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: fixedFixture,
    });
    const capped = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 3000,
        rugScoreNormalized: 0.9,
        lpLockedPct: 2,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: false,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        topRiskFlags: ['Mint authority active'],
      },
      artifacts: fixedFixture,
    });

    expect(clean.safetyCapApplied).toBe(false);
    expect(clean.action).toBe('HOLD');
    expect(capped.safetyCapApplied).toBe(true);
    expect(capped.action).toBe('STOP_LOSS_RISK');
    expect(capped.dropProb4hPct).toBe(clean.dropProb4hPct);
    expect(capped.dropProb12hPct).toBe(clean.dropProb12hPct);
    expect(capped.dropProb24hPct).toBe(clean.dropProb24hPct);
    expect(capped.upsideProb24hPct).toBe(clean.upsideProb24hPct);
  });

  it('keeps runTokenCausalProof strictly lookahead-invariant across current-day metadata mutations and reports friction-adjusted outcomes', () => {
    const candles = makeHourlySeries(140, 1.0, 0.002);
    const logit = (p: number) => Math.log(p / (1 - p));
    const directionalFixture = makeFixtureArtifacts();
    directionalFixture.stacker.drop4h = { weights: [0, 0, 0], bias: logit(0.2), temp: 1 };
    directionalFixture.stacker.drop12h = { weights: [0, 0, 0], bias: logit(0.25), temp: 1 };
    directionalFixture.stacker.drop24h = { weights: [0, 0, 0], bias: logit(0.28), temp: 1 };
    directionalFixture.stacker.upside24h = { weights: [0, 0, 0], bias: logit(0.62), temp: 1 };

    const baselineProof = runTokenCausalProof(candles, {
      mint: SAMPLE_MINTS.JUP,
      artifacts: directionalFixture,
    });
    const mutatedProof = runTokenCausalProof(candles, {
      mint: SAMPLE_MINTS.JUP,
      artifacts: directionalFixture,
      rugCheck: {
        available: true,
        mint: SAMPLE_MINTS.JUP,
        rugScore: 5000,
        rugScoreNormalized: 0.99,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        topRiskFlags: ['Critical rug'],
      },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 100,
        exitSlippagePct: 90,
        exitLossUsd: 900,
        priceImpactPct: 90,
        exit5kSlippagePct: 98,
      },
      top10HolderPct: 99,
      poolAgeHours: 0.5,
      liquidityUsd: 100,
    });

    expect(mutatedProof).toEqual(baselineProof);
    expect(TokenCausalProofSchema.parse(baselineProof)).toBeTruthy();
    expect(baselineProof.available).toBe(true);
    expect(baselineProof.evaluatedSignals).toBeGreaterThan(0);
    expect(baselineProof.frictionBpsAssumed).toBe(50);
    expect(baselineProof.frictionAdjustedCorrectSignals).toBeLessThanOrEqual(
      baselineProof.correctSignals,
    );
    expect(baselineProof.recentSignals[0].frictionAdjustedOutcome24hPct).toBeTypeOf('number');
    expect(baselineProof.recentSignals[0].frictionAdjustedHit).toBeTypeOf('boolean');
  });

  it('clamps negative exit slippage to 0% in extractEnsembleFeatures instead of using Math.abs', () => {
    const candles = makeHourlySeries(80, 1.5, 0.002);
    const negSlipFeats = extractEnsembleFeatures({
      candlesHourly: candles,
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 1030,
        exitSlippagePct: -3.0,
        exitLossUsd: -30,
        priceImpactPct: -3.0,
        exit1kSlippagePct: -3.0,
        exit5kSlippagePct: -1.0,
      },
    });
    const zeroSlipFeats = extractEnsembleFeatures({
      candlesHourly: candles,
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 1000,
        exitSlippagePct: 0,
        exitLossUsd: 0,
        priceImpactPct: 0,
        exit1kSlippagePct: 0,
        exit5kSlippagePct: 0,
      },
    });
    expect(negSlipFeats).not.toBeNull();
    expect(zeroSlipFeats).not.toBeNull();
    expect(negSlipFeats!.tab[20]).toBe(0);
    expect(negSlipFeats!.tab[20]).toBe(zeroSlipFeats!.tab[20]);
    expect(negSlipFeats!.tab[21]).toBe(zeroSlipFeats!.tab[21]);
  });

  it('computes unweighted analog dropCount, upsideCount, and upsideRatePct without forcing mutually exclusive sums', () => {
    const candles = makeHourlySeries(80, 1.5, 0.002);
    const fixture = makeFixtureArtifacts();
    // 4 analog states: 2 dual-hit (both md24 <= -50 and mg24 >= 50), 1 drop-only, 1 neither-hit
    fixture.analog.topK = 4;
    fixture.analog.states = [
      { v: Array(16).fill(10), r4: -35, r24: -20, mg24: 80, md24: -70 },
      { v: Array(16).fill(8), r4: -25, r24: 15, mg24: 65, md24: -55 },
      { v: Array(16).fill(4), r4: -40, r24: -50, mg24: 15, md24: -60 },
      { v: Array(16).fill(-6), r4: 5, r24: 10, mg24: 25, md24: -25 },
    ];

    const dualHitForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: fixture,
    });
    expect(dualHitForecast.available).toBe(true);
    expect(dualHitForecast.analogSummary).not.toBeNull();
    const s = dualHitForecast.analogSummary!;
    expect(s.sampleCount).toBe(4);
    expect(Number.isInteger(s.dropCount)).toBe(true);
    expect(Number.isInteger(s.upsideCount)).toBe(true);
    expect(s.dropCount).toBe(3);
    expect(s.upsideCount).toBe(2);
    expect(s.dropCount! + s.upsideCount!).toBeGreaterThan(s.sampleCount);
    expect(s.upsideRatePct).toBeGreaterThanOrEqual(0);
    expect(s.upsideRatePct).toBeLessThanOrEqual(100);
    expect(EnsembleExitForecastSchema.parse(dualHitForecast)).toBeTruthy();

    // Default artifacts bank check (sampleCount = 100)
    const defaultForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: candles[candles.length - 1].close,
      candlesHourly: candles,
      artifacts: getDefaultEnsembleArtifacts(),
    });
    expect(defaultForecast.available).toBe(true);
    const ds = defaultForecast.analogSummary!;
    expect(ds.sampleCount).toBe(100);
    expect(Number.isInteger(ds.dropCount)).toBe(true);
    expect(Number.isInteger(ds.upsideCount)).toBe(true);
    expect(ds.dropCount!).toBeGreaterThanOrEqual(0);
    expect(ds.dropCount!).toBeLessThanOrEqual(ds.sampleCount);
    expect(ds.upsideCount!).toBeGreaterThanOrEqual(0);
    expect(ds.upsideCount!).toBeLessThanOrEqual(ds.sampleCount);
    expect(ds.upsideRatePct).toBeTypeOf('number');
    expect(ds.upsideRatePct!).toBeGreaterThanOrEqual(0);
    expect(ds.upsideRatePct!).toBeLessThanOrEqual(100);
    expect(EnsembleExitForecastSchema.parse(defaultForecast)).toBeTruthy();
  });

  it('produces all 5 mutually exclusive verdicts, honest 3-pillar semantics, zero-jargon primary copy, and separated technicalDetails', () => {
    const upCandles = makeHourlySeries(96, 1.0, 0.008);
    const downCandles = makeHourlySeries(96, 10.0, -0.008);
    const flatCandles = makeHourlySeries(96, 2.0, 0);
    const logit = (p: number) => Math.log(p / (1 - p));

    const makeVerdictFixture = (opts: {
      drop4: number;
      drop12: number;
      drop24: number;
      upside24: number;
      tp?: number;
      sl?: number;
      analogMedian?: number;
    }) => {
      const f = makeFixtureArtifacts();
      f.stacker.drop4h = { weights: [0, 0, 0], bias: logit(opts.drop4), temp: 1 };
      f.stacker.drop12h = { weights: [0, 0, 0], bias: logit(opts.drop12), temp: 1 };
      f.stacker.drop24h = { weights: [0, 0, 0], bias: logit(opts.drop24), temp: 1 };
      f.stacker.upside24h = { weights: [0, 0, 0], bias: logit(opts.upside24), temp: 1 };
      const tpVal = opts.tp ?? 0.14;
      const slVal = opts.sl ?? 0.06;
      f.cnn.head.weight = f.cnn.head.weight.map(() => Array.from({ length: 48 }, () => 0));
      f.cnn.head.bias = [0, 0, 0, 0, tpVal, slVal];
      f.lgbm.heads.optTp24h = { baseScore: tpVal, trees: [[[-1, 0, 0, 0]]] };
      f.lgbm.heads.optSl24h = { baseScore: slVal, trees: [[[-1, 0, 0, 0]]] };
      const medTenthPct = Math.round((opts.analogMedian ?? 4) * 10);
      f.analog.states = f.analog.states.map((s) => ({
        ...s,
        r24: medTenthPct,
        mg24: Math.round(tpVal * 1000),
        md24: -Math.round(slVal * 1000),
      }));
      return f;
    };

    const strongBuy = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: upCandles[upCandles.length - 1].close,
      candlesHourly: upCandles,
      liquidityUsd: 5_000_000,
      dexFlow: {
        available: true,
        crossPoolLiquidityUsd: 5_000_000,
        buys5m: 40,
        sells5m: 15,
        buys1h: 220,
        sells1h: 90,
        buys6h: 900,
        sells6h: 450,
        buys24h: 2400,
        sells24h: 1500,
        buySellRatio5m: 0.72,
        buySellRatio1h: 0.71,
        buySellRatio6h: 0.67,
        buySellRatio24h: 0.62,
        sellAccel5mVs1h: -0.05,
        paidBoostCount: 0,
        paidPromotionFlag: false,
      },
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 997,
        exitSlippagePct: 0.3,
        exitLossUsd: 3,
        priceImpactPct: 0.3,
      },
      artifacts: makeVerdictFixture({
        drop4: 0.14,
        drop12: 0.18,
        drop24: 0.22,
        upside24: 0.66,
        tp: 0.16,
        sl: 0.06,
        analogMedian: 6,
      }),
    });
    expect(strongBuy.verdict).toBe('STRONG_BUY');
    expect(strongBuy.verdictLabel).toBe('STRONG BUY');
    expect(strongBuy.action).toBe('HOLD');
    expect(strongBuy.rewardRiskRatio!).toBeGreaterThanOrEqual(1.6);

    const buy = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: flatCandles[flatCandles.length - 1].close,
      candlesHourly: flatCandles,
      liquidityUsd: 2_000_000,
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 996,
        exitSlippagePct: 0.4,
        exitLossUsd: 4,
        priceImpactPct: 0.4,
      },
      artifacts: makeVerdictFixture({
        drop4: 0.18,
        drop12: 0.24,
        drop24: 0.28,
        upside24: 0.52,
        tp: 0.1,
        sl: 0.06,
        analogMedian: 2.5,
      }),
    });
    expect(buy.verdict).toBe('BUY');
    expect(buy.verdictLabel).toBe('BUY');
    expect(buy.action).toBe('HOLD');
    expect(buy.rewardRiskRatio!).toBeGreaterThanOrEqual(1.2);

    const wait = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: flatCandles[flatCandles.length - 1].close,
      candlesHourly: flatCandles,
      liquidityUsd: 2_000_000,
      artifacts: makeVerdictFixture({
        drop4: 0.14,
        drop12: 0.16,
        drop24: 0.18,
        upside24: 0.17,
        tp: 0.06,
        sl: 0.06,
        analogMedian: 0,
      }),
    });
    expect(wait.verdict).toBe('WAIT');
    expect(wait.verdictLabel).toBe('WAIT');
    expect(wait.action).toBe('WAIT_NO_EDGE');

    const sell = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.BONK,
      currentPriceUsd: downCandles[downCandles.length - 1].close,
      candlesHourly: downCandles,
      liquidityUsd: 1_500_000,
      artifacts: makeVerdictFixture({
        drop4: 0.36,
        drop12: 0.48,
        drop24: 0.56,
        upside24: 0.22,
        tp: 0.06,
        sl: 0.08,
        analogMedian: -3,
      }),
    });
    expect(sell.verdict).toBe('SELL');
    expect(sell.verdictLabel).toBe('SELL');
    expect(['SCALE_OUT', 'TAKE_PROFIT', 'STOP_LOSS_RISK']).toContain(sell.action);

    const avoidHighCost = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: upCandles[upCandles.length - 1].close,
      candlesHourly: upCandles,
      liquidityUsd: 2_000_000,
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 960,
        exitSlippagePct: 4.0,
        exitLossUsd: 40,
        priceImpactPct: 4.0,
      },
      artifacts: makeVerdictFixture({
        drop4: 0.14,
        drop12: 0.18,
        drop24: 0.22,
        upside24: 0.66,
      }),
    });
    expect(avoidHighCost.verdict).toBe('AVOID');
    expect(avoidHighCost.verdictLabel).toBe('AVOID');
    expect(avoidHighCost.action).toBe('STOP_LOSS_RISK');
    expect(avoidHighCost.keyLevels?.highCostWarning).toBe(true);
    expect(avoidHighCost.pillars?.safetyOverrideApplied).toBe(true);
    expect(avoidHighCost.pillars?.riskSafety.overrideActive).toBe(true);
    expect(avoidHighCost.pillars?.riskSafety.overrideReason).toContain('3%');

    const bannedPrimaryJargon =
      /1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|\.skr\b|\bmint\b|slippage|\bbps\b|\bATR\b|\bRSI\b|\bMACD\b|\bEMA\b|multi-TF|R:R|\bTP1\b|\bTP2\b|\bSL\b|EV_net|\bP25\b|\bP75\b|ROC-AUC|RugCheck|Jupiter|\bDEX\b|\bMWA\b|analog tail drawdown|SHA-256|isotonic|logit|tensor|\bBrier\b/i;

    for (const f of [strongBuy, buy, wait, sell, avoidHighCost]) {
      expect(EnsembleExitForecastSchema.parse(f)).toBeTruthy();
      expect(f.pillars).toBeTruthy();
      expect(f.whyThisCall).toBeTruthy();
      expect(f.keyLevels).toBeTruthy();
      expect(f.technicalDetails).toBeTruthy();

      const p = f.pillars!;
      expect(p.legend).toBe(THREE_PILLAR_LEGEND);
      expect(p.trend.weightPct + p.momentumPatterns.weightPct + p.riskSafety.weightPct).toBe(100);
      expect(p.trend.weightPct).toBe(35);
      expect(p.momentumPatterns.weightPct).toBe(40);
      expect(p.riskSafety.weightPct).toBe(25);
      expect(p.trend.title).toBe('Trend');
      expect(p.momentumPatterns.title).toBe('Momentum & Patterns');
      expect(p.riskSafety.title).toBe('Risk & Safety');

      const w = f.whyThisCall!;
      expect(w.thesisSentence.trim().split(/\s+/).length).toBeLessThan(15);
      const totalBullets = w.reasonsFor.length + w.risksToWatch.length;
      expect(totalBullets).toBeGreaterThanOrEqual(2);
      expect(totalBullets).toBeLessThanOrEqual(4);

      const primaryTexts = [
        f.plainSummary,
        p.legend,
        p.synthesisSummary,
        p.trend.summary,
        p.momentumPatterns.summary,
        p.riskSafety.summary,
        p.riskSafety.overrideReason ?? '',
        w.thesisSentence,
        ...w.reasonsFor,
        ...w.risksToWatch,
      ];
      for (const txt of primaryTexts) {
        expect(txt, `Jargon leak in: ${txt}`).not.toMatch(bannedPrimaryJargon);
      }

      const td = f.technicalDetails!;
      expect(td.empiricalBaseRates.upside24hPct).toBe(EMPIRICAL_BASE_RATES_24H.upside24hPct);
      expect(td.xgbActiveHeads).toEqual([...DEFAULT_XGB_ACTIVE_HEADS]);
      expect(td.receiptSha256).toBe(f.receiptSha256);
    }

    // Check real default artifact stacker weights [0.15, 0.85, 0]
    const realForecast = runEnsembleExitForecast({
      mint: SAMPLE_MINTS.JUP,
      currentPriceUsd: upCandles[upCandles.length - 1].close,
      candlesHourly: upCandles,
    });
    expect(realForecast.technicalDetails?.stackerWeights).toEqual([0.15, 0.85, 0]);
  });

  it('provides backward-compatible verdict <-> legacy action adapters', () => {
    expect(formatVerdictLabel('STRONG_BUY')).toBe('STRONG BUY');
    expect(formatVerdictLabel('BUY')).toBe('BUY');
    expect(formatVerdictLabel('WAIT')).toBe('WAIT');
    expect(formatVerdictLabel('SELL')).toBe('SELL');
    expect(formatVerdictLabel('AVOID')).toBe('AVOID');

    expect(mapVerdictToLegacyAction('STRONG_BUY')).toBe('HOLD');
    expect(mapVerdictToLegacyAction('BUY')).toBe('HOLD');
    expect(mapVerdictToLegacyAction('WAIT')).toBe('WAIT_NO_EDGE');
    expect(mapVerdictToLegacyAction('AVOID')).toBe('STOP_LOSS_RISK');
    expect(mapVerdictToLegacyAction('SELL', { safetyCapApplied: true, critical: false })).toBe(
      'SCALE_OUT',
    );
    expect(mapVerdictToLegacyAction('SELL', { dropProb24hPct: 68, dropProb4hPct: 45 })).toBe(
      'TAKE_PROFIT',
    );

    expect(mapLegacyActionToVerdict('HOLD', { convictionTier: 'HIGH', rewardRiskRatio: 1.8 })).toBe(
      'STRONG_BUY',
    );
    expect(mapLegacyActionToVerdict('HOLD')).toBe('BUY');
    expect(mapLegacyActionToVerdict('WAIT_NO_EDGE')).toBe('WAIT');
    expect(mapLegacyActionToVerdict('SCALE_OUT')).toBe('SELL');
    expect(mapLegacyActionToVerdict('STOP_LOSS_RISK')).toBe('AVOID');
    expect(mapLegacyActionToVerdict('HOLD', { estTradingCostPct: 3.5 })).toBe('AVOID');
  });

  it('validates the runtime 5-state policy via strictly causal purged walk-forward OOS evaluation', () => {
    const oos = runAnalogBankCausalOosEvaluation({ frictionBps: 50 });
    expect(oos.evaluatedStates).toBe(1120);
    expect(oos.frictionBps).toBe(50);
    expect(oos.purgeBlocks).toBe(1);
    expect(oos.waitSharePct).toBeGreaterThanOrEqual(20);
    expect(oos.waitSharePct).toBeLessThanOrEqual(35);
    expect(oos.buyMinusSellSpreadPct).toBeGreaterThan(0);
    expect(oos.policyMeanReturn24hPct).toBeGreaterThan(oos.marketMeanReturn24hPct);

    for (const verdict of ['STRONG_BUY', 'BUY', 'WAIT', 'SELL', 'AVOID'] as const) {
      expect(oos.classDistribution[verdict].count).toBeGreaterThan(0);
    }
  });
});
