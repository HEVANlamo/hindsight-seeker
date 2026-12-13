#!/usr/bin/env node
/**
 * Seeds `apps/proxy/src/data/trainPreloadedPool.json` with genuine historical
 * OHLCV candlestick segments fetched from the live GeckoTerminal Solana API.
 *
 * ZERO synthetic/fake candles: every candle comes directly from live OHLCV responses.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const OUTPUT_PATH = resolve(__dirname, '../src/data/trainPreloadedPool.json');

const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';
const REQUEST_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Hindsight-Proxy/5.0',
};

const REQUEST_PACE_MS = 2200;
const MAX_RETRIES_429 = 4;
const BACKOFF_429_MS = [5000, 12000, 25000, 45000];
const MIN_LIQUIDITY_USD = 50_000;
const TRENDING_MIN_LIQUIDITY_USD = 100_000;
const MAX_WICK_RATIO = 4.0;

const TARGET_VISIBLE_CANDLES = 50;
const PREFERRED_MIN_FUTURE_CANDLES = 15;
const PREFERRED_SEGMENT_TARGET_LEN = 80;
const PREFERRED_SEGMENT_MAX_LEN = 90;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_SAVED_PER_TIMEFRAME = 60;

const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

const CURATED_TOKENS = [
  {
    mint: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Solana',
    coinId: 'solana',
  },
  {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    coinId: 'jupiter-exchange-solana',
  },
  {
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    symbol: 'WIF',
    name: 'dogwifhat',
    coinId: 'dogwifcoin',
  },
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    name: 'Bonk',
    coinId: 'bonk',
  },
  {
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    symbol: 'PYTH',
    name: 'Pyth Network',
    coinId: 'pyth-network',
  },
  {
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    symbol: 'RAY',
    name: 'Raydium',
    coinId: 'raydium',
  },
  {
    mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
    symbol: 'ORCA',
    name: 'Orca',
    coinId: 'orca',
  },
  {
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    symbol: 'JTO',
    name: 'Jito',
    coinId: 'jito-governance-token',
  },
  {
    mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',
    symbol: 'KMNO',
    name: 'Kamino',
    coinId: 'kamino',
  },
  {
    mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    symbol: 'POPCAT',
    name: 'Popcat',
    coinId: 'popcat',
  },
  {
    mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
    symbol: 'RENDER',
    name: 'Render Token',
    coinId: 'render-token',
  },
  {
    mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
    symbol: 'HNT',
    name: 'Helium',
    coinId: 'helium',
  },
  {
    mint: 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5',
    symbol: 'MEW',
    name: 'cat in a dogs world',
    coinId: 'cat-in-a-dogs-world',
  },
  {
    mint: 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82',
    symbol: 'BOME',
    name: 'BOOK OF MEME',
    coinId: 'book-of-meme',
  },
  {
    mint: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7',
    symbol: 'DRIFT',
    name: 'Drift',
    coinId: 'drift-protocol',
  },
];

const CURATED_BY_MINT = new Map(CURATED_TOKENS.map((t) => [t.mint, t]));
const LOOKBACK_PRIORITY_SYMBOLS = ['SOL', 'JUP', 'WIF', 'BONK', 'RAY', 'POPCAT'];

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

let lastRequestTimeMs = 0;

function toFiniteNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round2(value) {
  return Number(value.toFixed(2));
}

function extractAddressFromRelationshipId(id) {
  if (!id || typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const idx = trimmed.indexOf('_');
  if (idx !== -1) {
    const suffix = trimmed.slice(idx + 1).trim();
    return suffix.length > 0 ? suffix : null;
  }
  return trimmed;
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

async function fetchGeckoJson(path) {
  const url = `${GECKOTERMINAL_BASE}${path}`;
  for (let attempt = 0; attempt <= MAX_RETRIES_429; attempt += 1) {
    const elapsed = Date.now() - lastRequestTimeMs;
    if (elapsed < REQUEST_PACE_MS) {
      await sleep(REQUEST_PACE_MS - elapsed);
    }
    lastRequestTimeMs = Date.now();

    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: REQUEST_HEADERS,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      if (attempt < MAX_RETRIES_429) {
        const waitMs = BACKOFF_429_MS[attempt] ?? 15000;
        console.warn(`[warn] network error for ${path}: ${err.message}; retrying in ${waitMs}ms`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
      if (attempt < MAX_RETRIES_429) {
        const backoffMs = BACKOFF_429_MS[attempt] ?? 45000;
        const waitMs = Math.max(retryAfterMs ?? 0, backoffMs);
        console.warn(`[429] rate limited on ${path}; waiting ${waitMs}ms (attempt ${attempt + 1}/${MAX_RETRIES_429})`);
        await sleep(waitMs);
        continue;
      }
      throw new Error(`HTTP 429 persisted after ${MAX_RETRIES_429} retries for ${path}`);
    }

    if (!response.ok) {
      console.warn(`[warn] HTTP ${response.status} for ${path}`);
      return null;
    }

    return response.json();
  }
  return null;
}

function parseOhlcvList(rawPayload) {
  const list = rawPayload?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((row) => Array.isArray(row) && row.length >= 6)
    .map((row) => ({
      timestamp: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }));
}

function isValidRawCandle(c) {
  if (
    !c ||
    !Number.isFinite(c.timestamp) ||
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }
  if (
    c.timestamp <= 0 ||
    c.open <= 0 ||
    c.high <= 0 ||
    c.low <= 0 ||
    c.close <= 0 ||
    c.volume < 0
  ) {
    return false;
  }
  if (c.high < c.low) return false;
  if (c.high < Math.max(c.open, c.close)) return false;
  if (c.low > Math.min(c.open, c.close)) return false;
  if (c.high / c.low > MAX_WICK_RATIO) return false;
  return true;
}

function validateAndNormalizeCandles(rawCandles, timeframe) {
  const byTs = new Map();
  for (const c of rawCandles) {
    if (!isValidRawCandle(c)) continue;
    const ts = Math.trunc(c.timestamp);
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    });
  }

  const sorted = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (sorted.length === 0) return [];

  const expectedStepSec = timeframe === '1h' ? 3600 : 86400;
  const maxGapSec = expectedStepSec * 4;

  const runs = [];
  let current = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.timestamp - prev.timestamp > maxGapSec) {
      runs.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  runs.push(current);
  return runs;
}

function computeSegmentContentHash(mint, timeframe, candles) {
  const canonical = [
    mint.trim(),
    timeframe,
    ...candles.map(
      (c) =>
        `${Math.trunc(c.timestamp)}:${Number(c.open).toPrecision(8)}:${Number(c.high).toPrecision(8)}:${Number(c.low).toPrecision(8)}:${Number(c.close).toPrecision(8)}`,
    ),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function computeSegmentOverlapRatio(a, b) {
  if (a.mint !== b.mint && a.poolAddress !== b.poolAddress) {
    return 0;
  }
  const lenA = a.endTimestamp - a.startTimestamp;
  const lenB = b.endTimestamp - b.startTimestamp;
  if (lenA <= 0 || lenB <= 0) return 0;
  const inter = Math.min(a.endTimestamp, b.endTimestamp) - Math.max(a.startTimestamp, b.startTimestamp);
  if (inter <= 0) return 0;
  return Math.max(0, Math.min(1, inter / Math.min(lenA, lenB)));
}

function linearRegressionLog(closes) {
  const n = closes.length;
  if (n < 3) return { slopePerBar: 0, r2: 0 };
  const ys = closes.map((p) => Math.log(p));
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((acc, y) => acc + y, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX <= 0) return { slopePerBar: 0, r2: 0 };
  const slopePerBar = num / denX;
  const r2 = denY > 0 ? Math.max(0, Math.min(1, (num * num) / (denX * denY))) : 0;
  return { slopePerBar, r2 };
}

function evaluateSegmentQualityAndPattern(candles, initialVisibleCount) {
  if (!Array.isArray(candles) || candles.length < 25 || initialVisibleCount < 20 || candles.length - initialVisibleCount < 5) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'INSUFFICIENT_CANDLES',
    };
  }

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!isValidRawCandle(c)) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'INVALID_OHLC',
      };
    }
    if (i > 0 && c.timestamp <= candles[i - 1].timestamp) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'INVALID_OHLC',
      };
    }
  }

  const diffs = [];
  for (let i = 1; i < candles.length; i += 1) {
    diffs.push(candles[i].timestamp - candles[i - 1].timestamp);
  }
  const sortedDiffs = diffs.slice().sort((a, b) => a - b);
  const medianDiff = sortedDiffs[Math.floor(sortedDiffs.length / 2)] || 3600;
  const inferredStepSec = medianDiff >= 43200 ? 86400 : 3600;
  const maxAllowedGap = inferredStepSec * 4;
  let exactStepCount = 0;
  for (const d of diffs) {
    if (d > maxAllowedGap) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'GAP_TOO_LARGE',
      };
    }
    if (d <= inferredStepSec * 1.1) {
      exactStepCount += 1;
    }
  }

  let movingCount = 0;
  let volumePresentCount = 0;
  let minLow = Infinity;
  let maxHigh = 0;
  for (const c of candles) {
    if (c.high > c.low || Math.abs(c.close - c.open) > 0) {
      movingCount += 1;
    }
    if (c.volume > 0) {
      volumePresentCount += 1;
    }
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }

  if (movingCount * 5 < candles.length * 3) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'FLATLINE_SEGMENT',
    };
  }

  if (minLow <= 0 || (maxHigh - minLow) / minLow < 0.005) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'LOW_VOLATILITY_FLATLINE',
    };
  }

  const futureWindow = candles.slice(initialVisibleCount - 1);
  let futureChanges = 0;
  for (let i = 1; i < futureWindow.length; i += 1) {
    if (futureWindow[i].close !== futureWindow[i - 1].close) {
      futureChanges += 1;
    }
  }
  const futureSteps = Math.max(1, futureWindow.length - 1);
  if (futureChanges < 3 || futureChanges / futureSteps < 0.2) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'DEAD_FUTURE_WINDOW',
    };
  }

  const returns = [];
  let signChanges = 0;
  let prevSign = 0;
  let positiveReturns = 0;
  let negativeReturns = 0;
  for (let i = 1; i < candles.length; i += 1) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    const ret = (curr - prev) / prev;
    if (Math.abs(ret) > 3.0) {
      return {
        valid: false,
        qualityScore: 0,
        patternCategory: 'mixed',
        patternSubtypes: [],
        rejectionReason: 'EXTREME_GLITCH_RETURN',
      };
    }
    returns.push(ret);
    const sign = ret > 1e-6 ? 1 : ret < -1e-6 ? -1 : 0;
    if (sign > 0) positiveReturns += 1;
    if (sign < 0) negativeReturns += 1;
    if (sign !== 0) {
      if (prevSign !== 0 && sign !== prevSign) {
        signChanges += 1;
      }
      prevSign = sign;
    }
  }

  const meanRet = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  const variance = returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / returns.length;
  const stdDev = Math.sqrt(variance);
  const absMean = Math.abs(meanRet);
  const coeffVar = absMean > 1e-8 ? stdDev / absMean : 1;
  if (signChanges === 0 && coeffVar < 0.08) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'MONOTONIC_ZERO_VARIANCE',
    };
  }

  if (stdDev < 1e-4) {
    return {
      valid: false,
      qualityScore: 0,
      patternCategory: 'mixed',
      patternSubtypes: [],
      rejectionReason: 'LOW_VOLATILITY_FLATLINE',
    };
  }

  // Classify pattern on visible candles
  const vis = candles.slice(0, initialVisibleCount);
  const visFirst = vis[0].close;
  const visLast = vis[vis.length - 1].close;
  const visNetPct = ((visLast - visFirst) / visFirst) * 100;
  const visMidIdx = Math.floor(vis.length / 2);
  const visMid = vis[visMidIdx].close;
  const firstHalfPct = ((visMid - visFirst) / visFirst) * 100;
  const secondHalfPct = ((visLast - visMid) / visMid) * 100;

  const visCloses = vis.map((c) => c.close);
  const { slopePerBar, r2 } = linearRegressionLog(visCloses);
  const projectedTrendPct = (Math.exp(slopePerBar * (vis.length - 1)) - 1) * 100;

  let visGreen = 0;
  let visRed = 0;
  let visAlternations = 0;
  let prevDir = 0;
  const visReturns = [];
  for (let i = 0; i < vis.length; i += 1) {
    const c = vis[i];
    const dir = c.close > c.open ? 1 : c.close < c.open ? -1 : 0;
    if (dir > 0) visGreen += 1;
    if (dir < 0) visRed += 1;
    if (dir !== 0) {
      if (prevDir !== 0 && dir !== prevDir) visAlternations += 1;
      prevDir = dir;
    }
    if (i > 0) {
      visReturns.push((c.close - vis[i - 1].close) / vis[i - 1].close);
    }
  }

  const visDirCount = Math.max(1, visGreen + visRed);
  const alternationRate = visAlternations / Math.max(1, visDirCount - 1);
  const half1Std = (() => {
    const slice = visReturns.slice(0, Math.floor(visReturns.length / 2));
    if (slice.length < 2) return 0;
    const m = slice.reduce((a, b) => a + b, 0) / slice.length;
    return Math.sqrt(slice.reduce((a, b) => a + (b - m) ** 2, 0) / slice.length);
  })();
  const half2Std = (() => {
    const slice = visReturns.slice(Math.floor(visReturns.length / 2));
    if (slice.length < 2) return 0;
    const m = slice.reduce((a, b) => a + b, 0) / slice.length;
    return Math.sqrt(slice.reduce((a, b) => a + (b - m) ** 2, 0) / slice.length);
  })();

  const earlyHigh = Math.max(...vis.slice(0, Math.max(5, vis.length - 8)).map((c) => c.high));
  const earlyLow = Math.min(...vis.slice(0, Math.max(5, vis.length - 8)).map((c) => c.low));
  const lateHigh = Math.max(...vis.slice(-8).map((c) => c.high));
  const lateLow = Math.min(...vis.slice(-8).map((c) => c.low));
  const visMinLow = Math.min(...vis.map((c) => c.low));
  const visMaxHigh = Math.max(...vis.map((c) => c.high));
  const totalVisRange = Math.max(1e-12, visMaxHigh - visMinLow);

  let srTouches = 0;
  for (const c of vis) {
    if (c.low - visMinLow <= totalVisRange * 0.08 || visMaxHigh - c.high <= totalVisRange * 0.08) {
      srTouches += 1;
    }
  }

  const bullishStrength = (visNetPct + projectedTrendPct) / 2;
  let patternCategory = 'mixed';
  const patternSubtypes = [];

  if (bullishStrength >= 3.5 && (r2 >= 0.22 || visNetPct >= 6)) {
    patternCategory = 'bullish';
    if (r2 >= 0.55) patternSubtypes.push('clear_uptrend');
    if (firstHalfPct > 0.5 && secondHalfPct > 0.5 && visGreen > visRed) patternSubtypes.push('stair_step_increase');
    if (lateHigh > earlyHigh * 1.015 && secondHalfPct > firstHalfPct + 2) patternSubtypes.push('bullish_breakout');
    if (firstHalfPct < -1 && secondHalfPct > 3) patternSubtypes.push('pullback_recovery');
    if (patternSubtypes.length === 0) patternSubtypes.push('bullish_momentum_varied');
  } else if (bullishStrength <= -3.5 && (r2 >= 0.22 || visNetPct <= -6)) {
    patternCategory = 'bearish';
    if (r2 >= 0.55) patternSubtypes.push('clear_downtrend');
    if (firstHalfPct < -0.5 && secondHalfPct < -0.5 && visRed > visGreen) patternSubtypes.push('gradual_decline');
    if (lateLow < earlyLow * 0.985 && secondHalfPct < firstHalfPct - 2) patternSubtypes.push('bearish_breakdown');
    if (firstHalfPct > 1 && secondHalfPct < -3) patternSubtypes.push('temporary_recovery_decline');
    if (patternSubtypes.length === 0) patternSubtypes.push('bearish_momentum_varied');
  } else {
    patternCategory = 'mixed';
    if (alternationRate >= 0.45) patternSubtypes.push('alternating_candles');
    if (Math.abs(visNetPct) <= 4 && r2 < 0.2) patternSubtypes.push('sideways_consolidation');
    if (half1Std > 0 && half2Std >= half1Std * 1.35) patternSubtypes.push('volatility_expansion');
    if ((firstHalfPct >= 3 && secondHalfPct <= -3) || (firstHalfPct <= -3 && secondHalfPct >= 3)) {
      patternSubtypes.push('reversal');
    }
    if (srTouches >= 4) patternSubtypes.push('support_resistance');
    if (patternSubtypes.length === 0) patternSubtypes.push('realistic_market_noise');
  }

  // Quality score (0..100)
  const completenessScore = Math.min(18, (candles.length / 80) * 18);
  const continuityScore = (exactStepCount / Math.max(1, diffs.length)) * 15;
  const diversityScore =
    Math.min(10, (movingCount / candles.length) * 10) +
    Math.min(8, (signChanges / Math.max(1, returns.length * 0.4)) * 8);
  // Volatility sweet spot: stdDev between 0.005 and 0.08
  const volScore =
    stdDev >= 0.005 && stdDev <= 0.08
      ? 15
      : stdDev < 0.005
        ? Math.max(3, (stdDev / 0.005) * 15)
        : Math.max(4, 15 - (stdDev - 0.08) * 60);
  const trendClarityScore =
    patternCategory === 'mixed'
      ? Math.min(12, 6 + patternSubtypes.length * 2)
      : Math.min(12, 4 + r2 * 8);
  const dirTotal = Math.max(1, positiveReturns + negativeReturns);
  const minorityRatio = Math.min(positiveReturns, negativeReturns) / dirTotal;
  const balanceScore = Math.min(12, (minorityRatio / 0.35) * 12);
  const volumeScore = (volumePresentCount / candles.length) * 10;

  const qualityScore = round2(
    Math.max(
      0,
      Math.min(
        100,
        completenessScore +
          continuityScore +
          diversityScore +
          volScore +
          trendClarityScore +
          balanceScore +
          volumeScore,
      ),
    ),
  );

  return {
    valid: true,
    qualityScore,
    patternCategory,
    patternSubtypes,
  };
}

function buildValidatedSegmentsFromCandles(candidate, rawCandles, timeframe, dataSource) {
  const runs = validateAndNormalizeCandles(rawCandles, timeframe);
  const segments = [];
  const poolLiquidityUsd =
    typeof candidate.liquidityUsd === 'number' &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd >= 0
      ? round2(candidate.liquidityUsd)
      : null;

  const curated = CURATED_BY_MINT.get(candidate.mint);
  const coinId = curated?.coinId ?? `solana:${candidate.mint.slice(0, 8).toLowerCase()}`;

  const asset = {
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
  };

  const pushSlice = (slice, initialVisibleCount, sliceIdx) => {
    const evalRes = evaluateSegmentQualityAndPattern(slice, initialVisibleCount);
    if (!evalRes.valid) return;
    const startTimestamp = slice[0].timestamp;
    const endTimestamp = slice[slice.length - 1].timestamp;
    const contentHash = computeSegmentContentHash(candidate.mint, timeframe, slice);
    segments.push({
      segmentId: `${candidate.mint.slice(0, 8)}:${timeframe}:${startTimestamp}:${endTimestamp}:${sliceIdx}`,
      coinId,
      mint: candidate.mint,
      symbol: candidate.symbol,
      name: candidate.name,
      poolAddress: candidate.poolAddress,
      poolLiquidityUsd,
      timeframe,
      startTimestamp,
      endTimestamp,
      candleCount: slice.length,
      dataSource,
      dataQualityStatus: 'verified',
      qualityScore: evalRes.qualityScore,
      patternCategory: evalRes.patternCategory,
      patternSubtypes: evalRes.patternSubtypes,
      usageCount: 0,
      lastAssignedAt: null,
      contentHash,
      initialVisibleCount,
      asset,
      candles: slice,
    });
  };

  const preferredMinLen = TARGET_VISIBLE_CANDLES + PREFERRED_MIN_FUTURE_CANDLES;
  for (const run of runs) {
    if (run.length >= preferredMinLen) {
      let offset = 0;
      let sliceIdx = 0;
      while (offset < run.length) {
        const remaining = run.length - offset;
        if (remaining < preferredMinLen) break;
        const takeLen =
          remaining - PREFERRED_SEGMENT_TARGET_LEN >= preferredMinLen
            ? PREFERRED_SEGMENT_TARGET_LEN
            : Math.min(PREFERRED_SEGMENT_MAX_LEN, remaining);
        const slice = run.slice(offset, offset + takeLen);
        pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx);
        offset += takeLen;
        sliceIdx += 1;
      }
    } else if (run.length >= FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES) {
      const initialVisibleCount = Math.min(
        TARGET_VISIBLE_CANDLES,
        run.length - FALLBACK_MIN_FUTURE_CANDLES,
      );
      pushSlice(run.slice(), initialVisibleCount, 0);
    }
  }

  return deduplicateSegments(segments);
}

function deduplicateSegments(segments) {
  const sorted = segments
    .filter((s) => s.dataQualityStatus === 'verified')
    .slice()
    .sort(
      (a, b) =>
        b.qualityScore - a.qualityScore ||
        b.startTimestamp - a.startTimestamp ||
        a.segmentId.localeCompare(b.segmentId),
    );

  const accepted = [];
  const seenHashes = new Set();

  for (const seg of sorted) {
    if (seenHashes.has(seg.contentHash)) continue;
    const tooClose = accepted.some((existing) => computeSegmentOverlapRatio(existing, seg) > 0.75);
    if (tooClose) continue;
    seenHashes.add(seg.contentHash);
    accepted.push(seg);
  }

  return accepted;
}

function selectBalancedSegments(segments, maxTotal = MAX_SAVED_PER_TIMEFRAME) {
  const deduped = deduplicateSegments(segments);
  const byCategory = {
    bullish: deduped.filter((s) => s.patternCategory === 'bullish'),
    bearish: deduped.filter((s) => s.patternCategory === 'bearish'),
    mixed: deduped.filter((s) => s.patternCategory === 'mixed'),
  };

  // Sort each bucket to maximize asset diversity first while preserving high quality
  const diversifyBucket = (bucket) => {
    const sorted = bucket.slice().sort((a, b) => b.qualityScore - a.qualityScore);
    const out = [];
    const seenIds = new Set();
    while (out.length < sorted.length) {
      const usedMintsThisPass = new Set();
      let pickedAny = false;
      for (const seg of sorted) {
        if (seenIds.has(seg.segmentId) || usedMintsThisPass.has(seg.mint)) continue;
        seenIds.add(seg.segmentId);
        usedMintsThisPass.add(seg.mint);
        out.push(seg);
        pickedAny = true;
      }
      if (!pickedAny) break;
    }
    return out;
  };

  const queues = {
    bullish: diversifyBucket(byCategory.bullish),
    bearish: diversifyBucket(byCategory.bearish),
    mixed: diversifyBucket(byCategory.mixed),
  };

  const selected = [];
  const categories = ['bullish', 'bearish', 'mixed'];
  let idx = 0;
  while (selected.length < maxTotal) {
    let addedInRound = false;
    for (const cat of categories) {
      if (selected.length >= maxTotal) break;
      const item = queues[cat][idx];
      if (item) {
        selected.push(item);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    idx += 1;
  }

  return selected;
}

function summarizeSegments(segments) {
  const byPattern = { bullish: 0, bearish: 0, mixed: 0 };
  const assets = new Set();
  for (const s of segments) {
    byPattern[s.patternCategory] += 1;
    assets.add(s.symbol);
  }
  return {
    total: segments.length,
    byPattern,
    assets: Array.from(assets).sort(),
  };
}

async function discoverCandidates() {
  const candidatesByMint = new Map();
  const mints = CURATED_TOKENS.map((t) => t.mint);

  console.log(`Discovering pools for ${mints.length} curated Solana tokens...`);
  const multiPayload = await fetchGeckoJson(
    `/networks/solana/tokens/multi/${mints.join(',')}?include=top_pools`,
  );

  const poolMap = new Map();
  if (Array.isArray(multiPayload?.included)) {
    for (const inc of multiPayload.included) {
      if (inc?.type === 'pool' && typeof inc.id === 'string') {
        poolMap.set(inc.id, inc);
      }
    }
  }

  if (Array.isArray(multiPayload?.data)) {
    for (const token of multiPayload.data) {
      const attrs = token?.attributes ?? {};
      const mint =
        (typeof attrs.address === 'string' ? attrs.address.trim() : null) ??
        extractAddressFromRelationshipId(token?.id);
      if (!mint) continue;
      const curated = CURATED_BY_MINT.get(mint);
      const topPoolRelId = token?.relationships?.top_pools?.data?.[0]?.id;
      const topPool = topPoolRelId ? poolMap.get(topPoolRelId) : null;
      const topPoolAttrs = topPool?.attributes;
      const poolAddress =
        typeof topPoolAttrs?.address === 'string'
          ? topPoolAttrs.address.trim()
          : extractAddressFromRelationshipId(topPoolRelId);
      const liquidityUsd = toFiniteNumber(topPoolAttrs?.reserve_in_usd);
      if (!poolAddress || liquidityUsd === null || liquidityUsd < MIN_LIQUIDITY_USD) continue;

      const baseMint = extractAddressFromRelationshipId(topPool?.relationships?.base_token?.data?.id);
      const quoteMint = extractAddressFromRelationshipId(topPool?.relationships?.quote_token?.data?.id);
      const isBaseToken = !(quoteMint === mint && baseMint !== mint);

      candidatesByMint.set(mint, {
        mint,
        symbol: (typeof attrs.symbol === 'string' && attrs.symbol.trim()) || curated?.symbol || mint.slice(0, 6),
        name: (typeof attrs.name === 'string' && attrs.name.trim()) || curated?.name || mint.slice(0, 6),
        poolAddress,
        liquidityUsd,
        isBaseToken,
      });
    }
  }

  console.log(`Resolved ${candidatesByMint.size} curated pools. Fetching trending Solana pools...`);
  const trendingPayload = await fetchGeckoJson(
    '/networks/solana/trending_pools?include=base_token&duration=24h',
  );
  const tokenMap = new Map();
  if (Array.isArray(trendingPayload?.included)) {
    for (const inc of trendingPayload.included) {
      if (inc?.type === 'token' && typeof inc.id === 'string') {
        tokenMap.set(inc.id, inc);
      }
    }
  }

  let extraAdded = 0;
  if (Array.isArray(trendingPayload?.data)) {
    for (const pool of trendingPayload.data) {
      if (extraAdded >= 5) break;
      const attrs = pool?.attributes ?? {};
      const poolAddress =
        (typeof attrs.address === 'string' && attrs.address.trim()) ||
        extractAddressFromRelationshipId(pool?.id);
      const baseTokenId = pool?.relationships?.base_token?.data?.id;
      const mint = extractAddressFromRelationshipId(baseTokenId);
      const liquidityUsd = toFiniteNumber(attrs.reserve_in_usd);
      if (
        !poolAddress ||
        !mint ||
        QUOTE_MINTS.has(mint) ||
        candidatesByMint.has(mint) ||
        liquidityUsd === null ||
        liquidityUsd < TRENDING_MIN_LIQUIDITY_USD
      ) {
        continue;
      }
      const incToken = baseTokenId ? tokenMap.get(baseTokenId) : null;
      const incAttrs = incToken?.attributes ?? {};
      const symbol =
        (typeof incAttrs.symbol === 'string' && incAttrs.symbol.trim()) ||
        (typeof attrs.name === 'string' ? attrs.name.split(/[\/\s]+/)[0]?.trim() : null) ||
        mint.slice(0, 6);
      const name = (typeof incAttrs.name === 'string' && incAttrs.name.trim()) || symbol;

      candidatesByMint.set(mint, {
        mint,
        symbol,
        name,
        poolAddress,
        liquidityUsd,
        isBaseToken: true,
      });
      extraAdded += 1;
    }
  }

  return Array.from(candidatesByMint.values()).sort(
    (a, b) => b.liquidityUsd - a.liquidityUsd || a.symbol.localeCompare(b.symbol),
  );
}

async function fetchPoolOhlcvHistory(candidate, timeframe, beforeTimestamp = null) {
  const ohlcvTf = timeframe === '1h' ? 'hour' : 'day';
  const limit = timeframe === '1h' ? 500 : 365;
  const tokenQuery = candidate.isBaseToken ? '' : '&token=quote';
  const beforeQuery = beforeTimestamp ? `&before_timestamp=${beforeTimestamp}` : '';
  const payload = await fetchGeckoJson(
    `/networks/solana/pools/${candidate.poolAddress}/ohlcv/${ohlcvTf}?limit=${limit}${tokenQuery}${beforeQuery}`,
  );
  return parseOhlcvList(payload);
}

async function main() {
  const dataSource = 'geckoterminal_historical_snapshot';
  const candidates = await discoverCandidates();
  console.log(`Total candidate pools to scan: ${candidates.length}`);

  const rawSegmentsByTf = {
    '1h': [],
    '1d': [],
  };
  const earliestByKey = new Map();

  for (const cand of candidates) {
    for (const tf of ['1h', '1d']) {
      try {
        const candles = await fetchPoolOhlcvHistory(cand, tf);
        if (candles.length > 0) {
          const validSorted = candles
            .map((c) => c.timestamp)
            .filter((t) => Number.isFinite(t) && t > 0)
            .sort((a, b) => a - b);
          if (validSorted.length > 0) {
            earliestByKey.set(`${cand.mint}:${tf}`, Math.trunc(validSorted[0]));
          }
        }
        const segs = buildValidatedSegmentsFromCandles(cand, candles, tf, dataSource);
        rawSegmentsByTf[tf].push(...segs);
        console.log(
          `  [${tf}] ${cand.symbol.padEnd(8)} raw=${String(candles.length).padStart(3)} -> validSegments=${segs.length}`,
        );
      } catch (err) {
        console.warn(`  [${tf}] ${cand.symbol} failed: ${err.message}`);
      }
    }
  }

  // Optional historical lookback pass if any pattern category has < 5 segments
  let lookbackRequestsUsed = 0;
  for (const tf of ['1h', '1d']) {
    const deduped = deduplicateSegments(rawSegmentsByTf[tf]);
    const counts = summarizeSegments(deduped).byPattern;
    const needsLookback = counts.bullish < 5 || counts.bearish < 5 || counts.mixed < 5;
    if (!needsLookback) continue;

    console.log(`[${tf}] Pattern counts (${JSON.stringify(counts)}) need historical lookback...`);
    for (const sym of LOOKBACK_PRIORITY_SYMBOLS) {
      if (lookbackRequestsUsed >= 6) break;
      const cand = candidates.find((c) => c.symbol === sym);
      const earliestTs = cand ? earliestByKey.get(`${cand.mint}:${tf}`) : null;
      if (!cand || !earliestTs) continue;

      lookbackRequestsUsed += 1;
      try {
        const olderCandles = await fetchPoolOhlcvHistory(cand, tf, earliestTs);
        const segs = buildValidatedSegmentsFromCandles(cand, olderCandles, tf, dataSource);
        rawSegmentsByTf[tf].push(...segs);
        console.log(
          `  [${tf}] lookback ${cand.symbol} before=${earliestTs} raw=${olderCandles.length} -> validSegments=${segs.length}`,
        );
      } catch (err) {
        console.warn(`  [${tf}] lookback ${cand.symbol} failed: ${err.message}`);
      }
    }
  }

  const finalPools = {
    '1h': selectBalancedSegments(rawSegmentsByTf['1h'], MAX_SAVED_PER_TIMEFRAME),
    '1d': selectBalancedSegments(rawSegmentsByTf['1d'], MAX_SAVED_PER_TIMEFRAME),
  };

  const summary = {
    '1h': summarizeSegments(finalPools['1h']),
    '1d': summarizeSegments(finalPools['1d']),
  };

  if (finalPools['1h'].length === 0 || finalPools['1d'].length === 0) {
    throw new Error('Failed to fetch valid historical segments for both 1h and 1d timeframes');
  }

  const output = {
    version: 2,
    generatedAt: new Date().toISOString(),
    dataSource,
    pools: finalPools,
    summary,
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log('\n=== Seeded Preloaded Train Pool ===');
  console.log(`Output: ${OUTPUT_PATH}`);
  console.log(`Generated At: ${output.generatedAt}`);
  console.log('1h Summary:', JSON.stringify(summary['1h']));
  console.log('1d Summary:', JSON.stringify(summary['1d']));
}

main().catch((err) => {
  console.error('Fatal seeder error:', err);
  process.exit(1);
});
