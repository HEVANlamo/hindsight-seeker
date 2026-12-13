#!/usr/bin/env node
/**
 * Seeds `apps/proxy/src/data/trainPreloadedPool.json` (v3) with genuine historical
 * OHLCV candlestick series & 6-prediction segments fetched from the live GeckoTerminal API
 * across 5m, 15m, 1h, and 1d timeframes.
 *
 * ZERO synthetic/fake candles: every candle comes directly from live OHLCV responses.
 */

import { createHash } from 'node:crypto';
import dns from 'node:dns';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const OUTPUT_PATH = resolve(__dirname, '../src/data/trainPreloadedPool.json');

const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';
const REQUEST_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Hindsight-Proxy/5.1',
};

const REQUEST_PACE_MS = 3200;
const MAX_RETRIES_429 = 5;
const BACKOFF_429_MS = [8000, 18000, 35000, 50000, 65000];
const MIN_LIQUIDITY_USD = 50_000;
const TRENDING_MIN_LIQUIDITY_USD = 100_000;
const MAX_WICK_RATIO = 4.0;

const TARGET_VISIBLE_CANDLES = 50;
const ROUND_PREDICTIONS = 6;
const PREFERRED_SEGMENT_LEN = TARGET_VISIBLE_CANDLES + ROUND_PREDICTIONS; // 56
const WARMUP_PREFIX_CANDLES = 200;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_SAVED_PER_TIMEFRAME = 60;

const TIMEFRAMES = {
  '5m': { stepSec: 300, apiTf: 'minute', aggregate: 5, limit: 1000, minRangeRatio: 0.001, minStdDev: 5e-5 },
  '15m': { stepSec: 900, apiTf: 'minute', aggregate: 15, limit: 1000, minRangeRatio: 0.002, minStdDev: 8e-5 },
  '1h': { stepSec: 3600, apiTf: 'hour', aggregate: 1, limit: 500, minRangeRatio: 0.004, minStdDev: 1e-4 },
  '1d': { stepSec: 86400, apiTf: 'day', aggregate: 1, limit: 365, minRangeRatio: 0.005, minStdDev: 1e-4 },
};

const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

const CURATED_TOKENS = [
  { mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', symbol: 'WBTC', name: 'Wrapped Bitcoin', coinId: 'bitcoin' },
  { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', symbol: 'WETH', name: 'Wrapped Ethereum', coinId: 'ethereum' },
  { mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', coinId: 'coinbase-wrapped-btc' },
  { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', coinId: 'solana' },
  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', coinId: 'jupiter-exchange-solana' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat', coinId: 'dogwifcoin' },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', coinId: 'bonk' },
  { mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', symbol: 'PYTH', name: 'Pyth Network', coinId: 'pyth-network' },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', coinId: 'raydium' },
  { mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', symbol: 'ORCA', name: 'Orca', coinId: 'orca' },
  { mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito', coinId: 'jito-governance-token' },
  { mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS', symbol: 'KMNO', name: 'Kamino', coinId: 'kamino' },
  { mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', symbol: 'POPCAT', name: 'Popcat', coinId: 'popcat' },
  { mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', symbol: 'RENDER', name: 'Render Token', coinId: 'render-token' },
  { mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux', symbol: 'HNT', name: 'Helium', coinId: 'helium' },
  { mint: 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5', symbol: 'MEW', name: 'cat in a dogs world', coinId: 'cat-in-a-dogs-world' },
  { mint: 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82', symbol: 'BOME', name: 'BOOK OF MEME', coinId: 'book-of-meme' },
  { mint: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7', symbol: 'DRIFT', name: 'Drift', coinId: 'drift-protocol' },
  { mint: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv', symbol: 'PENGU', name: 'Pudgy Penguins', coinId: 'pudgy-penguins' },
  { mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', symbol: 'FARTCOIN', name: 'Fartcoin', coinId: 'fartcoin' },
  { mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', symbol: 'TRUMP', name: 'Official Trump', coinId: 'official-trump' },
  { mint: '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4', symbol: 'JLP', name: 'Jupiter Perps LP', coinId: 'jupiter-perpetuals-liquidity-provider-token' },
  { mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', symbol: 'mSOL', name: 'Marinade staked SOL', coinId: 'msol' },
  { mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', symbol: 'JitoSOL', name: 'Jito Staked SOL', coinId: 'jito-staked-sol' },
  { mint: 'Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs', symbol: 'GRASS', name: 'Grass', coinId: 'grass' },
  { mint: 'nosXBVoaCTtYdLvKY6Csb4AC8JCdQKKAaWYtx2ZMoo7', symbol: 'NOS', name: 'Nosana', coinId: 'nosana' },
  { mint: '63LfDmNb3MQ8mw9MtZ2To9bEA2M71kZUUGq5tiJxcqj9', symbol: 'GIGA', name: 'GIGACHAD', coinId: 'gigachad-2' },
  { mint: 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', symbol: 'GOAT', name: 'Goatseus Maximus', coinId: 'goatseus-maximus' },
];

const CURATED_BY_MINT = new Map(CURATED_TOKENS.map((t) => [t.mint, t]));
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
let lastRequestTimeMs = 0;

function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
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
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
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
        const backoffMs = BACKOFF_429_MS[attempt] ?? 60000;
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
  if (c.timestamp <= 0 || c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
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

  const expectedStepSec = TIMEFRAMES[timeframe].stepSec;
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

function sha256(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function computeRawRunHash(coinId, timeframe, runs) {
  const canonical = runs
    .map((run) =>
      run
        .map(
          (c) =>
            `${Math.trunc(c.timestamp)}:${Number(c.open).toPrecision(8)}:${Number(c.high).toPrecision(8)}:${Number(c.low).toPrecision(8)}:${Number(c.close).toPrecision(8)}:${Number(c.volume).toPrecision(6)}`,
        )
        .join(','),
    )
    .join(';');
  return sha256(`${coinId}:${timeframe}:${canonical}`);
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
  return sha256(canonical);
}

function computeSegmentOverlapRatio(a, b) {
  if (a.mint !== b.mint && a.poolAddress !== b.poolAddress) return 0;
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

function evaluateSegmentQualityAndPattern(candles, initialVisibleCount, timeframe) {
  if (!Array.isArray(candles) || candles.length < 25 || initialVisibleCount < 20 || candles.length - initialVisibleCount < 5) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'INSUFFICIENT_CANDLES' };
  }

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!isValidRawCandle(c)) {
      return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'INVALID_OHLC' };
    }
    if (i > 0 && c.timestamp <= candles[i - 1].timestamp) {
      return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'INVALID_OHLC' };
    }
  }

  const tfSpec = TIMEFRAMES[timeframe];
  const diffs = [];
  for (let i = 1; i < candles.length; i += 1) {
    diffs.push(candles[i].timestamp - candles[i - 1].timestamp);
  }
  const maxAllowedGap = tfSpec.stepSec * 4;
  let exactStepCount = 0;
  for (const d of diffs) {
    if (d > maxAllowedGap) {
      return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'GAP_TOO_LARGE' };
    }
    if (d <= tfSpec.stepSec * 1.1) {
      exactStepCount += 1;
    }
  }

  let movingCount = 0;
  let volumePresentCount = 0;
  let minLow = Infinity;
  let maxHigh = 0;
  for (const c of candles) {
    if (c.high > c.low || Math.abs(c.close - c.open) > 0) movingCount += 1;
    if (c.volume > 0) volumePresentCount += 1;
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }

  if (movingCount * 5 < candles.length * 3) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'FLATLINE_SEGMENT' };
  }
  if (minLow <= 0 || (maxHigh - minLow) / minLow < tfSpec.minRangeRatio) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'LOW_VOLATILITY_FLATLINE' };
  }

  const futureWindow = candles.slice(initialVisibleCount - 1);
  let futureChanges = 0;
  for (let i = 1; i < futureWindow.length; i += 1) {
    if (futureWindow[i].close !== futureWindow[i - 1].close) futureChanges += 1;
  }
  const futureSteps = Math.max(1, futureWindow.length - 1);
  if (futureChanges < 2 || futureChanges / futureSteps < 0.2) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'DEAD_FUTURE_WINDOW' };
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
      return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'EXTREME_GLITCH_RETURN' };
    }
    returns.push(ret);
    const sign = ret > 1e-6 ? 1 : ret < -1e-6 ? -1 : 0;
    if (sign > 0) positiveReturns += 1;
    if (sign < 0) negativeReturns += 1;
    if (sign !== 0) {
      if (prevSign !== 0 && sign !== prevSign) signChanges += 1;
      prevSign = sign;
    }
  }

  const meanRet = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  const variance = returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / returns.length;
  const stdDev = Math.sqrt(variance);
  const absMean = Math.abs(meanRet);
  const coeffVar = absMean > 1e-8 ? stdDev / absMean : 1;
  if (signChanges === 0 && coeffVar < 0.08) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'MONOTONIC_ZERO_VARIANCE' };
  }
  if (stdDev < tfSpec.minStdDev) {
    return { valid: false, qualityScore: 0, patternCategory: 'mixed', patternSubtypes: [], rejectionReason: 'LOW_VOLATILITY_FLATLINE' };
  }

  const vis = candles.slice(0, initialVisibleCount);
  const visFirst = vis[0].close;
  const visLast = vis[vis.length - 1].close;
  const visNetPct = ((visLast - visFirst) / visFirst) * 100;
  const visMid = vis[Math.floor(vis.length / 2)].close;
  const firstHalfPct = ((visMid - visFirst) / visFirst) * 100;
  const secondHalfPct = ((visLast - visMid) / visMid) * 100;

  const { slopePerBar, r2 } = linearRegressionLog(vis.map((c) => c.close));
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
    if (i > 0) visReturns.push((c.close - vis[i - 1].close) / vis[i - 1].close);
  }

  const visDirCount = Math.max(1, visGreen + visRed);
  const alternationRate = visAlternations / Math.max(1, visDirCount - 1);
  const stdSlice = (arr) => {
    if (arr.length < 2) return 0;
    const m = arr.reduce((a, b) => a + b, 0) / arr.length;
    return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length);
  };
  const half1Std = stdSlice(visReturns.slice(0, Math.floor(visReturns.length / 2)));
  const half2Std = stdSlice(visReturns.slice(Math.floor(visReturns.length / 2)));

  const earlyHigh = Math.max(...vis.slice(0, Math.max(5, vis.length - 8)).map((c) => c.high));
  const earlyLow = Math.min(...vis.slice(0, Math.max(5, vis.length - 8)).map((c) => c.low));
  const lateHigh = Math.max(...vis.slice(-8).map((c) => c.high));
  const lateLow = Math.min(...vis.slice(-8).map((c) => c.low));
  const visMinLow = Math.min(...vis.map((c) => c.low));
  const visMaxHigh = Math.max(...vis.map((c) => c.high));
  const totalVisRange = Math.max(1e-12, visMaxHigh - visMinLow);

  let srTouches = 0;
  for (const c of vis) {
    if (c.low - visMinLow <= totalVisRange * 0.08 || visMaxHigh - c.high <= totalVisRange * 0.08) srTouches += 1;
  }

  const bullishStrength = (visNetPct + projectedTrendPct) / 2;
  let patternCategory = 'mixed';
  const patternSubtypes = [];

  if (bullishStrength >= 2.5 && (r2 >= 0.2 || visNetPct >= 4.5)) {
    patternCategory = 'bullish';
    if (r2 >= 0.55) patternSubtypes.push('clear_uptrend');
    if (firstHalfPct > 0.4 && secondHalfPct > 0.4 && visGreen > visRed) patternSubtypes.push('stair_step_increase');
    if (lateHigh > earlyHigh * 1.01 && secondHalfPct > firstHalfPct + 1.5) patternSubtypes.push('bullish_breakout');
    if (firstHalfPct < -0.8 && secondHalfPct > 2) patternSubtypes.push('pullback_recovery');
    if (patternSubtypes.length === 0) patternSubtypes.push('bullish_momentum_varied');
  } else if (bullishStrength <= -2.5 && (r2 >= 0.2 || visNetPct <= -4.5)) {
    patternCategory = 'bearish';
    if (r2 >= 0.55) patternSubtypes.push('clear_downtrend');
    if (firstHalfPct < -0.4 && secondHalfPct < -0.4 && visRed > visGreen) patternSubtypes.push('gradual_decline');
    if (lateLow < earlyLow * 0.99 && secondHalfPct < firstHalfPct - 1.5) patternSubtypes.push('bearish_breakdown');
    if (firstHalfPct > 0.8 && secondHalfPct < -2) patternSubtypes.push('temporary_recovery_decline');
    if (patternSubtypes.length === 0) patternSubtypes.push('bearish_momentum_varied');
  } else {
    patternCategory = 'mixed';
    if (alternationRate >= 0.45) patternSubtypes.push('alternating_candles');
    if (Math.abs(visNetPct) <= 4 && r2 < 0.2) patternSubtypes.push('sideways_consolidation');
    if (half1Std > 0 && half2Std >= half1Std * 1.35) patternSubtypes.push('volatility_expansion');
    if ((firstHalfPct >= 2 && secondHalfPct <= -2) || (firstHalfPct <= -2 && secondHalfPct >= 2)) patternSubtypes.push('reversal');
    if (srTouches >= 4) patternSubtypes.push('support_resistance');
    if (patternSubtypes.length === 0) patternSubtypes.push('realistic_market_noise');
  }

  const completenessScore = Math.min(18, (candles.length / PREFERRED_SEGMENT_LEN) * 18);
  const continuityScore = (exactStepCount / Math.max(1, diffs.length)) * 15;
  const diversityScore =
    Math.min(10, (movingCount / candles.length) * 10) +
    Math.min(8, (signChanges / Math.max(1, returns.length * 0.4)) * 8);
  const volScore =
    stdDev >= 0.002 && stdDev <= 0.08
      ? 15
      : stdDev < 0.002
        ? Math.max(3, (stdDev / 0.002) * 15)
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
      Math.min(100, completenessScore + continuityScore + diversityScore + volScore + trendClarityScore + balanceScore + volumeScore),
    ),
  );

  return { valid: true, qualityScore, patternCategory, patternSubtypes };
}

function buildSegmentsAndRawSeries(candidate, rawCandles, timeframe, dataSource) {
  const runs = validateAndNormalizeCandles(rawCandles, timeframe);
  if (runs.length === 0) return { rawEntry: null, segments: [] };

  const poolLiquidityUsd =
    typeof candidate.liquidityUsd === 'number' &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd >= 0
      ? round2(candidate.liquidityUsd)
      : null;

  const curated = CURATED_BY_MINT.get(candidate.mint);
  const coinId = curated?.coinId ?? `solana:${candidate.mint.slice(0, 8).toLowerCase()}`;
  const rawSeriesKey = `train:raw_ohlcv:v1:${coinId}:${timeframe}`;
  const rawHash = computeRawRunHash(coinId, timeframe, runs);

  const asset = {
    coinId,
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
  };

  const segments = [];
  const pushSlice = (slice, initialVisibleCount, sliceIdx, runIndex, segmentStartInRun) => {
    const evalRes = evaluateSegmentQualityAndPattern(slice, initialVisibleCount, timeframe);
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
      predictionCount: slice.length - initialVisibleCount,
      rawSeriesKey,
      rawHash,
      runIndex,
      segmentStartInRun,
      warmupCandleCount: segmentStartInRun,
      asset,
    });
  };

  for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
    const run = runs[runIndex];
    if (run.length >= WARMUP_PREFIX_CANDLES + PREFERRED_SEGMENT_LEN) {
      let offset = WARMUP_PREFIX_CANDLES;
      let sliceIdx = 0;
      while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
        const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
        pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, runIndex, offset);
        offset += PREFERRED_SEGMENT_LEN;
        sliceIdx += 1;
      }
    } else if (run.length >= PREFERRED_SEGMENT_LEN) {
      let offset = 0;
      let sliceIdx = 0;
      while (offset + PREFERRED_SEGMENT_LEN <= run.length) {
        const slice = run.slice(offset, offset + PREFERRED_SEGMENT_LEN);
        pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx, runIndex, offset);
        offset += PREFERRED_SEGMENT_LEN;
        sliceIdx += 1;
      }
    } else if (run.length >= FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES) {
      const futureLen = Math.min(ROUND_PREDICTIONS, Math.max(FALLBACK_MIN_FUTURE_CANDLES, run.length - FALLBACK_MIN_VISIBLE_CANDLES));
      const initialVisibleCount = Math.min(TARGET_VISIBLE_CANDLES, run.length - futureLen);
      pushSlice(run.slice(), initialVisibleCount, 0, runIndex, 0);
    }
  }

  const deduped = deduplicateSegments(segments);
  const rawEntry = {
    coinId,
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
    rawHash,
    runs: runs.map((run) =>
      run.map((c) => [c.timestamp, c.open, c.high, c.low, c.close, c.volume]),
    ),
  };

  return { rawSeriesKey, rawEntry, segments: deduped };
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
    uniqueCoins: assets.size,
    byPattern,
    assets: Array.from(assets).sort(),
  };
}

async function discoverCandidates() {
  const candidatesByMint = new Map();
  const mints = CURATED_TOKENS.map((t) => t.mint);
  const CHUNK_SIZE = 28;

  console.log(`Discovering pools for ${mints.length} curated Solana tokens...`);
  for (let i = 0; i < mints.length; i += CHUNK_SIZE) {
    const chunk = mints.slice(i, i + CHUNK_SIZE);
    const multiPayload = await fetchGeckoJson(
      `/networks/solana/tokens/multi/${chunk.join(',')}?include=top_pools`,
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
        const topPoolRefs = Array.isArray(token?.relationships?.top_pools?.data)
          ? token.relationships.top_pools.data
          : [];
        let bestPool = null;
        let bestScore = -1;
        for (const ref of topPoolRefs) {
          const p = ref?.id ? poolMap.get(ref.id) : null;
          const pAttrs = p?.attributes;
          const pAddr =
            typeof pAttrs?.address === 'string'
              ? pAttrs.address.trim()
              : extractAddressFromRelationshipId(ref?.id);
          const pLiq = toFiniteNumber(pAttrs?.reserve_in_usd);
          if (!pAddr || pLiq === null || pLiq < MIN_LIQUIDITY_USD) continue;
          const createdMs = typeof pAttrs?.pool_created_at === 'string' ? Date.parse(pAttrs.pool_created_at) : NaN;
          const ageDays = Number.isFinite(createdMs) ? Math.max(0, (Date.now() - createdMs) / 86_400_000) : 0;
          const establishedBonus = ageDays >= 30 ? 1e9 : ageDays >= 7 ? 1e7 : 0;
          const score = establishedBonus + pLiq;
          if (score > bestScore) {
            bestScore = score;
            bestPool = { p, pAttrs, pAddr, pLiq };
          }
        }
        if (!bestPool) continue;
        const { p: topPool, pAddr: poolAddress, pLiq: liquidityUsd } = bestPool;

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
      if (extraAdded >= 4) break;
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
  const spec = TIMEFRAMES[timeframe];
  const tokenQuery = candidate.isBaseToken ? '' : '&token=quote';
  const aggQuery = spec.aggregate > 1 ? `&aggregate=${spec.aggregate}` : '';
  const beforeQuery = beforeTimestamp ? `&before_timestamp=${beforeTimestamp}` : '';
  const payload = await fetchGeckoJson(
    `/networks/solana/pools/${candidate.poolAddress}/ohlcv/${spec.apiTf}?limit=${spec.limit}${aggQuery}${tokenQuery}${beforeQuery}`,
  );
  return parseOhlcvList(payload);
}

async function main() {
  const dataSource = 'geckoterminal_historical_snapshot';
  const candidates = await discoverCandidates();
  console.log(`Total candidate pools to scan: ${candidates.length}`);

  const rawSegmentsByTf = {
    '5m': [],
    '15m': [],
    '1h': [],
    '1d': [],
  };
  const allRawSeries = {};

  for (const cand of candidates) {
    for (const tf of Object.keys(TIMEFRAMES)) {
      try {
        const candles = await fetchPoolOhlcvHistory(cand, tf);
        const { rawSeriesKey, rawEntry, segments } = buildSegmentsAndRawSeries(
          cand,
          candles,
          tf,
          dataSource,
        );
        if (segments.length > 0 && rawEntry) {
          allRawSeries[rawSeriesKey] = rawEntry;
          rawSegmentsByTf[tf].push(...segments);
        }
        console.log(
          `  [${tf.padEnd(3)}] ${cand.symbol.padEnd(9)} raw=${String(candles.length).padStart(4)} -> validSegments=${segments.length}`,
        );
      } catch (err) {
        console.warn(`  [${tf}] ${cand.symbol} failed: ${err.message}`);
      }
    }
  }

  const finalPools = {
    '5m': selectBalancedSegments(rawSegmentsByTf['5m'], MAX_SAVED_PER_TIMEFRAME),
    '15m': selectBalancedSegments(rawSegmentsByTf['15m'], MAX_SAVED_PER_TIMEFRAME),
    '1h': selectBalancedSegments(rawSegmentsByTf['1h'], MAX_SAVED_PER_TIMEFRAME),
    '1d': selectBalancedSegments(rawSegmentsByTf['1d'], MAX_SAVED_PER_TIMEFRAME),
  };

  // Keep only rawSeries spans referenced by selected segments (for <4 MB bundle size while preserving 200-candle warmup)
  const filteredRawSeries = {};
  for (const tf of Object.keys(finalPools)) {
    const bySeries = new Map();
    for (const seg of finalPools[tf]) {
      if (!seg.rawSeriesKey) continue;
      const arr = bySeries.get(seg.rawSeriesKey) || [];
      arr.push(seg);
      bySeries.set(seg.rawSeriesKey, arr);
    }
    for (const [seriesKey, segs] of bySeries.entries()) {
      const orig = allRawSeries[seriesKey];
      if (!orig) continue;
      const newRuns = [];
      const runIndexRemap = new Map();
      const byRun = new Map();
      for (const s of segs) {
        const arr = byRun.get(s.runIndex) || [];
        arr.push(s);
        byRun.set(s.runIndex, arr);
      }
      for (const [origRunIdx, rSegs] of byRun.entries()) {
        const origRun = orig.runs[origRunIdx];
        if (!origRun) continue;
        const minStart = Math.max(0, Math.min(...rSegs.map((x) => x.segmentStartInRun)) - WARMUP_PREFIX_CANDLES);
        const maxEnd = Math.max(...rSegs.map((x) => x.segmentStartInRun + x.candleCount));
        const newRunIdx = newRuns.length;
        newRuns.push(origRun.slice(minStart, maxEnd));
        runIndexRemap.set(origRunIdx, { newRunIdx, minStart });
      }
      const normalizedRunsForHash = newRuns.map((r) =>
        r.map((row) => ({
          timestamp: row[0],
          open: row[1],
          high: row[2],
          low: row[3],
          close: row[4],
          volume: row[5],
        })),
      );
      const newRawHash = computeRawRunHash(orig.coinId, orig.timeframe, normalizedRunsForHash);
      filteredRawSeries[seriesKey] = {
        ...orig,
        rawHash: newRawHash,
        runs: newRuns,
      };
      for (const s of segs) {
        const remap = runIndexRemap.get(s.runIndex);
        if (!remap) continue;
        s.runIndex = remap.newRunIdx;
        s.segmentStartInRun = s.segmentStartInRun - remap.minStart;
        s.warmupCandleCount = s.segmentStartInRun;
        s.rawHash = newRawHash;
      }
    }
  }

  const summary = {
    '5m': summarizeSegments(finalPools['5m']),
    '15m': summarizeSegments(finalPools['15m']),
    '1h': summarizeSegments(finalPools['1h']),
    '1d': summarizeSegments(finalPools['1d']),
  };

  for (const tf of Object.keys(TIMEFRAMES)) {
    if (finalPools[tf].length === 0) {
      throw new Error(`Failed to fetch valid historical segments for ${tf}`);
    }
  }

  const output = {
    version: 3,
    generatedAt: new Date().toISOString(),
    dataSource,
    rawSeries: filteredRawSeries,
    pools: finalPools,
    summary,
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output)}\n`, { encoding: 'utf8', mode: 0o664 });

  console.log('\n=== Seeded Preloaded Train Pool (v3) ===');
  console.log(`Output: ${OUTPUT_PATH}`);
  console.log(`Generated At: ${output.generatedAt}`);
  console.log(`Raw Series Stored: ${Object.keys(filteredRawSeries).length}`);
  for (const tf of Object.keys(TIMEFRAMES)) {
    console.log(`${tf} Summary:`, JSON.stringify(summary[tf]));
  }
}

main().catch((err) => {
  console.error('Fatal seeder error:', err);
  process.exit(1);
});
