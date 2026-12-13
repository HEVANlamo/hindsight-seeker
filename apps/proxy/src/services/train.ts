import {
  computeTrainPredictionPoints,
  getTrainComboMultiplier,
  getTrainMilestoneReached,
  type OhlcvCandle,
  type TrainAssetInfo,
  type TrainDirection,
  type TrainHudStats,
  type TrainPredictRequest,
  type TrainPredictResponse,
  type TrainSessionEndRequest,
  type TrainSessionEndResponse,
  type TrainSessionStartRequest,
  type TrainSessionStartResponse,
  type TrainTimeframe,
  type TrainUserStats,
} from '@tapcheck/shared';
import {
  AppError,
  RateLimitError,
  resolveCoingeckoMode,
  type Env,
} from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheGetStale,
  cacheSetWithStale,
} from './cache';
import {
  GECKOTERMINAL_BASE,
  fetchJsonWithBackoff,
  getRequestConfig,
  type CoingeckoServiceOptions,
  type HttpResult,
} from './coingecko';
import {
  extractPoolCandidates,
  fetchCuratedPoolCandidates,
  fetchPoolOhlcv,
  type DailyPoolCandidate,
} from './hindsight';

export interface TrainServiceOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  idGeneratorFn?: () => string;
  rateLimitMax?: number;
  rateLimitWindowSec?: number;
}

interface TrainSegment {
  segmentId: string;
  asset: TrainAssetInfo;
  initialVisibleCount: number;
  candles: OhlcvCandle[];
}

interface TrainPoolCache {
  timeframe: TrainTimeframe;
  segments: TrainSegment[];
  updatedAt: string;
}

interface TrainSessionState {
  sessionId: string;
  ownerId: string;
  timeframe: TrainTimeframe;
  stepToken: string | null;
  currentSegment: TrainSegment;
  cursorIndex: number;
  visitedSegmentIds: string[];
  score: number;
  combo: number;
  bestCombo: number;
  totalPredictions: number;
  correctPredictions: number;
  incorrectPredictions: number;
  startingPersonalBestScore: number;
  ended: boolean;
  startedAt: string;
  updatedAt: string;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const defaultRandom = (): number => Math.random();

const TARGET_VISIBLE_CANDLES = 50;
const PREFERRED_MIN_FUTURE_CANDLES = 15;
const PREFERRED_SEGMENT_TARGET_LEN = 80;
const FALLBACK_MIN_VISIBLE_CANDLES = 20;
const FALLBACK_MIN_FUTURE_CANDLES = 5;
const MAX_CANDLE_WICK_RATIO = 4.0;
const MAX_RECENT_SEGMENTS = 12;

const OWNER_ID_REGEX = /^[A-Za-z0-9_-]{3,64}$/;

const memTrainSessions = new Map<string, TrainSessionState>();
const memTrainUserStats = new Map<string, TrainUserStats>();

export function clearTrainMemoryStore(): void {
  memTrainSessions.clear();
  memTrainUserStats.clear();
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function defaultIdGenerator(): string {
  return crypto.randomUUID();
}

function normalizeOwnerId(rawOwnerId?: string): string {
  if (rawOwnerId === undefined || rawOwnerId === null) {
    return 'guest';
  }
  const trimmed = rawOwnerId.trim();
  if (!trimmed) {
    return 'guest';
  }
  if (!OWNER_ID_REGEX.test(trimmed)) {
    throw new AppError(
      400,
      'INVALID_OWNER_ID',
      'ownerId must be 3-64 alphanumeric, underscore, or hyphen characters',
    );
  }
  return trimmed;
}

function createEmptyUserStats(ownerId: string, nowIso: string): TrainUserStats {
  return {
    ownerId,
    personalBestScore: 0,
    personalBestCombo: 0,
    lifetimePredictions: 0,
    lifetimeCorrect: 0,
    lifetimeIncorrect: 0,
    lifetimeAccuracyPct: 0,
    sessionsCompleted: 0,
    recentSegmentIds: [],
    updatedAt: nowIso,
  };
}

function trainSessionKey(sessionId: string): string {
  return `train:session:${sessionId}`;
}

function trainStatsKey(ownerId: string): string {
  return `train:stats:${ownerId}`;
}

async function readUserStats(
  ownerId: string,
  env: Env,
  nowMs: number,
): Promise<TrainUserStats> {
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<TrainUserStats>(
      trainStatsKey(ownerId),
      'json',
    ).catch(() => null);
    if (fromKv && typeof fromKv.ownerId === 'string') {
      memTrainUserStats.set(ownerId, fromKv);
      return fromKv;
    }
  }
  const mem = memTrainUserStats.get(ownerId);
  if (mem) {
    return mem;
  }
  return createEmptyUserStats(ownerId, new Date(nowMs).toISOString());
}

async function writeUserStats(stats: TrainUserStats, env: Env): Promise<void> {
  memTrainUserStats.set(stats.ownerId, stats);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(trainStatsKey(stats.ownerId), JSON.stringify(stats)).catch(
    (err) => {
      console.error(
        'KV put failed in writeUserStats:',
        err instanceof Error ? err.message : String(err),
      );
    },
  );
}

async function readSessionState(
  sessionId: string,
  env: Env,
): Promise<TrainSessionState | null> {
  const mem = memTrainSessions.get(sessionId);
  if (mem) {
    return mem;
  }
  if (env.TAPCHECK_KV) {
    const fromKv = await env.TAPCHECK_KV.get<TrainSessionState>(
      trainSessionKey(sessionId),
      'json',
    ).catch(() => null);
    if (fromKv && typeof fromKv.sessionId === 'string') {
      memTrainSessions.set(sessionId, fromKv);
      return fromKv;
    }
  }
  return null;
}

async function writeSessionState(session: TrainSessionState, env: Env): Promise<void> {
  memTrainSessions.set(session.sessionId, session);
  if (!env.TAPCHECK_KV) return;
  await env.TAPCHECK_KV.put(trainSessionKey(session.sessionId), JSON.stringify(session), {
    expirationTtl: CACHE_TTLS.TRAIN_SESSION_TTL_SEC,
  }).catch((err) => {
    console.error(
      'KV put failed in writeSessionState:',
      err instanceof Error ? err.message : String(err),
    );
  });
}

function isValidCandle(c: OhlcvCandle): boolean {
  return (
    Boolean(c) &&
    Number.isFinite(c.timestamp) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    Number.isFinite(c.volume) &&
    c.open > 0 &&
    c.high > 0 &&
    c.low > 0 &&
    c.close > 0 &&
    c.volume >= 0 &&
    c.high >= c.low &&
    c.high / c.low <= MAX_CANDLE_WICK_RATIO
  );
}

/**
 * Sanitizes raw OHLCV candles, deduplicates by timestamp, sorts ascending,
 * and splits into contiguous chronological runs without bridging across large gaps.
 */
function cleanChronologicalRuns(
  rawCandles: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
): OhlcvCandle[][] {
  const byTs = new Map<number, OhlcvCandle>();
  for (const c of rawCandles) {
    if (!isValidCandle(c)) continue;
    const ts = Math.trunc(c.timestamp);
    byTs.set(ts, {
      timestamp: ts,
      open: c.open,
      high: Math.max(c.high, c.open, c.close),
      low: Math.min(c.low, c.open, c.close),
      close: c.close,
      volume: c.volume,
    });
  }

  const sorted = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (sorted.length === 0) return [];

  const expectedStepSec = timeframe === '1h' ? 3600 : 86400;
  const maxGapSec = expectedStepSec * 4;

  const runs: OhlcvCandle[][] = [];
  let current: OhlcvCandle[] = [sorted[0]];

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

function isHealthySegmentCandles(
  candles: readonly OhlcvCandle[],
  initialVisibleCount: number,
): boolean {
  if (candles.length < initialVisibleCount + 1) return false;

  let movingCount = 0;
  for (const c of candles) {
    if (c.high > c.low || Math.abs(c.close - c.open) > 0) {
      movingCount += 1;
    }
  }
  if (movingCount * 5 < candles.length * 3) {
    return false;
  }

  // Ensure future candles actually vary rather than being dead flatlines
  const futureSlice = candles.slice(initialVisibleCount - 1);
  let hasDelta = false;
  for (let i = 1; i < futureSlice.length; i += 1) {
    if (futureSlice[i].close !== futureSlice[i - 1].close) {
      hasDelta = true;
      break;
    }
  }
  return hasDelta;
}

function buildSegmentsFromRun(
  candidate: DailyPoolCandidate,
  run: readonly OhlcvCandle[],
  timeframe: TrainTimeframe,
): TrainSegment[] {
  const segments: TrainSegment[] = [];
  const poolLiquidityUsd =
    typeof candidate.liquidityUsd === 'number' &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd >= 0
      ? round2(candidate.liquidityUsd)
      : null;

  const asset: TrainAssetInfo = {
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    poolAddress: candidate.poolAddress,
    poolLiquidityUsd,
    timeframe,
  };

  const pushSlice = (slice: OhlcvCandle[], initialVisibleCount: number, sliceIdx: number) => {
    if (!isHealthySegmentCandles(slice, initialVisibleCount)) {
      return;
    }
    const startTs = slice[0].timestamp;
    const endTs = slice[slice.length - 1].timestamp;
    segments.push({
      segmentId: `${candidate.mint.slice(0, 8)}:${timeframe}:${startTs}:${endTs}:${sliceIdx}`,
      asset,
      initialVisibleCount,
      candles: slice,
    });
  };

  const preferredMinLen = TARGET_VISIBLE_CANDLES + PREFERRED_MIN_FUTURE_CANDLES;
  if (run.length >= preferredMinLen) {
    let offset = 0;
    let sliceIdx = 0;
    while (offset < run.length) {
      const remaining = run.length - offset;
      if (remaining < preferredMinLen) break;

      const takeLen =
        remaining - PREFERRED_SEGMENT_TARGET_LEN >= preferredMinLen
          ? PREFERRED_SEGMENT_TARGET_LEN
          : Math.min(100, remaining);
      const slice = run.slice(offset, offset + takeLen);
      pushSlice(slice, TARGET_VISIBLE_CANDLES, sliceIdx);
      offset += takeLen;
      sliceIdx += 1;
    }
    if (segments.length > 0) {
      return segments;
    }
  }

  // Graceful fallback for shorter upstream histories (>= 20 visible + >= 5 future), never inventing candles
  const fallbackMinLen = FALLBACK_MIN_VISIBLE_CANDLES + FALLBACK_MIN_FUTURE_CANDLES;
  if (run.length >= fallbackMinLen) {
    const initialVisibleCount = Math.min(
      TARGET_VISIBLE_CANDLES,
      run.length - FALLBACK_MIN_FUTURE_CANDLES,
    );
    pushSlice(run.slice(), initialVisibleCount, 0);
  }

  return segments;
}

async function fetchCandidatesForTrainPool(
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<{ candidates: DailyPoolCandidate[]; sawRateLimit: boolean }> {
  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const seenMints = new Set<string>();
  const byMint = new Map<string, DailyPoolCandidate>();
  let sawRateLimit = false;

  const merge = (cand: DailyPoolCandidate) => {
    const existing = byMint.get(cand.mint);
    if (!existing || cand.liquidityUsd > existing.liquidityUsd) {
      byMint.set(cand.mint, cand);
    }
  };

  const proTrendingUrl = `${cfg.onchainBase}/networks/solana/trending_pools?include=base_token&duration=24h`;
  const [curatedSettled, trendingSettled] = await Promise.allSettled([
    fetchCuratedPoolCandidates(cfg, nowMs, httpOpts),
    fetchJsonWithBackoff<any>(proTrendingUrl, cfg.onchainHeaders, httpOpts),
  ]);

  if (curatedSettled.status === 'fulfilled') {
    for (const cand of curatedSettled.value) {
      merge(cand);
    }
  } else if (curatedSettled.reason instanceof RateLimitError) {
    sawRateLimit = true;
  }

  if (trendingSettled.status === 'fulfilled') {
    if (trendingSettled.value.ok && trendingSettled.value.data) {
      for (const cand of extractPoolCandidates(trendingSettled.value.data, nowMs, seenMints)) {
        merge(cand);
      }
    }
  } else if (trendingSettled.reason instanceof RateLimitError) {
    sawRateLimit = true;
  }

  if (byMint.size < 6 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
    const gtTrendingUrl = `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`;
    const gtRes = await fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts).catch((err) => {
      if (err instanceof RateLimitError) sawRateLimit = true;
      return { ok: false, status: 502, data: null } as HttpResult<any>;
    });
    if (gtRes.ok && gtRes.data) {
      for (const cand of extractPoolCandidates(gtRes.data, nowMs, seenMints)) {
        merge(cand);
      }
    }
  }

  const candidates = Array.from(byMint.values()).sort(
    (a, b) => b.liquidityUsd - a.liquidityUsd || a.mint.localeCompare(b.mint),
  );

  return { candidates: candidates.slice(0, 16), sawRateLimit };
}

async function loadTrainSegmentPool(
  timeframe: TrainTimeframe,
  env: Env,
  opts: TrainServiceOptions,
  forceRefresh = false,
): Promise<TrainPoolCache> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const cacheKey = `train:pool:v1:${mode}:${timeframe}`;

  if (!forceRefresh) {
    const cached = await cacheGet<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (cached && cached.segments.length > 0) {
      return cached;
    }
  }

  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const httpOpts = {
    fetchFn: opts.fetchFn ?? defaultFetch,
    sleepFn: opts.sleepFn ?? defaultSleep,
    randomFn: opts.randomFn ?? defaultRandom,
  };

  try {
    const { candidates, sawRateLimit: candRateLimit } = await fetchCandidatesForTrainPool(
      env,
      nowMs,
      httpOpts,
    );
    let sawRateLimit = candRateLimit;

    const ohlcvTf = timeframe === '1h' ? 'hour' : 'day';
    const limit = timeframe === '1h' ? 200 : 180;
    const segments: TrainSegment[] = [];
    const BATCH_SIZE = 6;

    for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
      const batch = candidates.slice(offset, offset + BATCH_SIZE);
      const batchResults = await Promise.allSettled(
        batch.map(async (candidate) => {
          let candles = await fetchPoolOhlcv(
            candidate.poolAddress,
            ohlcvTf,
            limit,
            candidate.isBaseToken,
            cfg.onchainBase,
            cfg.onchainHeaders,
            httpOpts,
          );
          if (candles.length < 25 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
            candles = await fetchPoolOhlcv(
              candidate.poolAddress,
              ohlcvTf,
              limit,
              candidate.isBaseToken,
              GECKOTERMINAL_BASE,
              {},
              httpOpts,
            );
          }
          return { candidate, candles };
        }),
      );

      for (const settled of batchResults) {
        if (settled.status === 'rejected') {
          if (settled.reason instanceof RateLimitError) {
            sawRateLimit = true;
          }
          continue;
        }
        const { candidate, candles } = settled.value;
        const runs = cleanChronologicalRuns(candles, timeframe);
        for (const run of runs) {
          segments.push(...buildSegmentsFromRun(candidate, run, timeframe));
        }
      }
    }

    if (segments.length === 0) {
      if (sawRateLimit) {
        throw new RateLimitError(
          3,
          'CoinGecko/GeckoTerminal rate limit prevented building Train candle segments',
        );
      }
      throw new AppError(
        503,
        'UPSTREAM_UNAVAILABLE',
        'No eligible historical OHLCV segments available for Train',
      );
    }

    const pool: TrainPoolCache = {
      timeframe,
      segments,
      updatedAt: new Date(nowMs).toISOString(),
    };

    await cacheSetWithStale(
      cacheKey,
      pool,
      CACHE_TTLS.TRAIN_POOL_SEC,
      env.TAPCHECK_KV,
      nowMs,
      CACHE_TTLS.TRAIN_POOL_STALE_SEC,
    );

    return pool;
  } catch (err) {
    const stale = await cacheGetStale<TrainPoolCache>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale && stale.segments.length > 0) {
      return stale;
    }
    throw err;
  }
}

function getVisibleWindow(segment: TrainSegment, cursorIndex: number): OhlcvCandle[] {
  const start = Math.max(0, cursorIndex - (TARGET_VISIBLE_CANDLES - 1));
  return segment.candles.slice(start, cursorIndex + 1);
}

function pickSegment(
  segments: readonly TrainSegment[],
  excludedIds: ReadonlySet<string>,
  recentSegmentIds: readonly string[],
  allowRepeatFallback: boolean,
): TrainSegment | null {
  if (segments.length === 0) return null;

  const fresh = segments.filter((s) => !excludedIds.has(s.segmentId));
  if (fresh.length > 0) {
    return fresh[0];
  }

  if (!allowRepeatFallback) {
    return null;
  }

  // Avoid immediately repeating the most recently played segment when all segments were visited
  const mostRecent = recentSegmentIds[0];
  const nonImmediate = segments.filter((s) => s.segmentId !== mostRecent);
  if (nonImmediate.length > 0) {
    return nonImmediate[nonImmediate.length - 1];
  }
  return segments[0];
}

function recordRecentSegmentId(recent: readonly string[], segmentId: string): string[] {
  const next = [segmentId, ...recent.filter((id) => id !== segmentId)];
  return next.slice(0, MAX_RECENT_SEGMENTS);
}

function buildHudStats(
  session: TrainSessionState,
  userStats: TrainUserStats,
): TrainHudStats {
  const accuracyPct =
    session.totalPredictions > 0
      ? round2((session.correctPredictions / session.totalPredictions) * 100)
      : 0;
  return {
    score: session.score,
    combo: session.combo,
    multiplier: getTrainComboMultiplier(session.combo),
    bestCombo: session.bestCombo,
    totalPredictions: session.totalPredictions,
    correctPredictions: session.correctPredictions,
    incorrectPredictions: session.incorrectPredictions,
    accuracyPct,
    personalBestScore: Math.max(userStats.personalBestScore, session.score),
    personalBestCombo: Math.max(userStats.personalBestCombo, session.bestCombo),
  };
}

/**
 * Starts a new endless Train session, returning ONLY the initial visible candle window
 * (zero future candles exposed) and an opaque single-use `stepToken`.
 */
export async function startTrainSession(
  req: TrainSessionStartRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionStartResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const genId = opts.idGeneratorFn ?? defaultIdGenerator;
  const ownerId = normalizeOwnerId(req.ownerId);
  const timeframe: TrainTimeframe = req.timeframe ?? '1h';

  const [pool, userStats] = await Promise.all([
    loadTrainSegmentPool(timeframe, env, opts),
    readUserStats(ownerId, env, nowMs),
  ]);

  const excluded = new Set<string>([
    ...userStats.recentSegmentIds,
    ...(req.excludeSegmentIds ?? []),
  ]);

  const segment = pickSegment(pool.segments, excluded, userStats.recentSegmentIds, true);
  if (!segment) {
    throw new AppError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'No eligible historical OHLCV segments available for Train',
    );
  }

  const sessionId = genId();
  const stepToken = genId();
  const cursorIndex = segment.initialVisibleCount - 1;

  const session: TrainSessionState = {
    sessionId,
    ownerId,
    timeframe,
    stepToken,
    currentSegment: segment,
    cursorIndex,
    visitedSegmentIds: [segment.segmentId],
    score: 0,
    combo: 0,
    bestCombo: 0,
    totalPredictions: 0,
    correctPredictions: 0,
    incorrectPredictions: 0,
    startingPersonalBestScore: userStats.personalBestScore,
    ended: false,
    startedAt: nowIso,
    updatedAt: nowIso,
  };

  const updatedStats: TrainUserStats = {
    ...userStats,
    recentSegmentIds: recordRecentSegmentId(userStats.recentSegmentIds, segment.segmentId),
    updatedAt: nowIso,
  };

  await Promise.all([writeSessionState(session, env), writeUserStats(updatedStats, env)]);

  const remainingInSegment = Math.max(0, segment.candles.length - 1 - cursorIndex);

  return {
    sessionId,
    stepToken,
    segmentId: segment.segmentId,
    asset: segment.asset,
    timeframe: segment.asset.timeframe,
    visibleCandles: getVisibleWindow(segment, cursorIndex),
    remainingInSegment,
    stats: buildHudStats(session, updatedStats),
    segmentTransition: false,
    dataStatus: 'ready',
    startedAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Validates a Train prediction strictly server-side using the stored segment candles,
 * enforces single-use `stepToken` anti-duplicate protection, advances the window +1
 * (or rotates seamlessly to a fresh chronological segment), and persists user records.
 */
export async function submitTrainPrediction(
  req: TrainPredictRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainPredictResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const genId = opts.idGeneratorFn ?? defaultIdGenerator;

  const session = await readSessionState(req.sessionId, env);
  if (!session) {
    throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
  }

  if (req.ownerId !== undefined) {
    const requestedOwner = normalizeOwnerId(req.ownerId);
    if (requestedOwner !== session.ownerId) {
      throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
    }
  }

  if (session.ended) {
    throw new AppError(409, 'TRAIN_SESSION_ENDED', 'Train session has already ended');
  }

  if (!session.stepToken || session.stepToken !== req.stepToken) {
    throw new AppError(
      409,
      'DUPLICATE_PREDICTION',
      'Step token already consumed or invalid; duplicate prediction rejected',
    );
  }

  // Consume stepToken synchronously before any async I/O to block concurrent duplicate submissions
  session.stepToken = null;

  const prevCandle = session.currentSegment.candles[session.cursorIndex];
  const revealedCandle = session.currentSegment.candles[session.cursorIndex + 1];
  if (!prevCandle || !revealedCandle) {
    throw new AppError(
      409,
      'NO_REMAINING_CANDLES',
      'No remaining future candle in active Train segment',
    );
  }

  const actualDirection: TrainDirection =
    revealedCandle.close >= prevCandle.close ? 'UP' : 'DOWN';
  const correct = req.direction === actualDirection;
  const movePct = round2(((revealedCandle.close - prevCandle.close) / prevCandle.close) * 100);

  const nextCombo = correct ? session.combo + 1 : 0;
  const { pointsAwarded } = computeTrainPredictionPoints(correct, nextCombo);

  session.combo = nextCombo;
  if (nextCombo > session.bestCombo) {
    session.bestCombo = nextCombo;
  }
  session.score += pointsAwarded;
  session.totalPredictions += 1;
  if (correct) {
    session.correctPredictions += 1;
  } else {
    session.incorrectPredictions += 1;
  }
  session.cursorIndex += 1;
  session.updatedAt = nowIso;

  const milestoneReached = getTrainMilestoneReached(session.totalPredictions);

  const userStats = await readUserStats(session.ownerId, env, nowMs);
  const nextLifetimeTotal = userStats.lifetimePredictions + 1;
  const nextLifetimeCorrect = userStats.lifetimeCorrect + (correct ? 1 : 0);
  const nextLifetimeIncorrect = userStats.lifetimeIncorrect + (correct ? 0 : 1);

  let updatedUserStats: TrainUserStats = {
    ...userStats,
    personalBestScore: Math.max(userStats.personalBestScore, session.score),
    personalBestCombo: Math.max(userStats.personalBestCombo, session.bestCombo),
    lifetimePredictions: nextLifetimeTotal,
    lifetimeCorrect: nextLifetimeCorrect,
    lifetimeIncorrect: nextLifetimeIncorrect,
    lifetimeAccuracyPct:
      nextLifetimeTotal > 0 ? round2((nextLifetimeCorrect / nextLifetimeTotal) * 100) : 0,
    updatedAt: nowIso,
  };

  let segmentTransition = false;
  let dataStatus: 'ready' | 'preparing' = 'ready';
  let message: string | undefined;
  let nextStepToken: string | null = null;
  let visibleCandles = getVisibleWindow(session.currentSegment, session.cursorIndex);

  const hasMoreInSegment = session.cursorIndex + 1 < session.currentSegment.candles.length;

  if (hasMoreInSegment) {
    nextStepToken = genId();
    session.stepToken = nextStepToken;
  } else {
    // End of current chronological segment: seamlessly rotate to an unvisited segment
    const visitedSet = new Set<string>(session.visitedSegmentIds);
    let nextSegment: TrainSegment | null = null;

    try {
      const pool = await loadTrainSegmentPool(session.timeframe, env, opts, false);
      nextSegment = pickSegment(
        pool.segments,
        new Set<string>([...visitedSet, ...updatedUserStats.recentSegmentIds]),
        updatedUserStats.recentSegmentIds,
        false,
      );
      if (!nextSegment) {
        nextSegment = pickSegment(pool.segments, visitedSet, updatedUserStats.recentSegmentIds, false);
      }

      if (!nextSegment) {
        const refreshedPool = await loadTrainSegmentPool(session.timeframe, env, opts, true);
        nextSegment = pickSegment(
          refreshedPool.segments,
          visitedSet,
          updatedUserStats.recentSegmentIds,
          false,
        );
      }
    } catch {
      nextSegment = null;
    }

    if (nextSegment) {
      segmentTransition = true;
      session.currentSegment = nextSegment;
      session.cursorIndex = nextSegment.initialVisibleCount - 1;
      session.visitedSegmentIds = [...session.visitedSegmentIds, nextSegment.segmentId];
      nextStepToken = genId();
      session.stepToken = nextStepToken;
      visibleCandles = getVisibleWindow(nextSegment, session.cursorIndex);
      updatedUserStats = {
        ...updatedUserStats,
        recentSegmentIds: recordRecentSegmentId(
          updatedUserStats.recentSegmentIds,
          nextSegment.segmentId,
        ),
      };
    } else {
      dataStatus = 'preparing';
      session.stepToken = null;
      message = 'More verified historical candle data is being prepared.';
    }
  }

  await Promise.all([writeSessionState(session, env), writeUserStats(updatedUserStats, env)]);

  const remainingInSegment =
    dataStatus === 'preparing'
      ? 0
      : Math.max(0, session.currentSegment.candles.length - 1 - session.cursorIndex);

  return {
    sessionId: session.sessionId,
    stepToken: nextStepToken,
    nextStepToken,
    segmentId: session.currentSegment.segmentId,
    asset: session.currentSegment.asset,
    timeframe: session.currentSegment.asset.timeframe,
    prediction: req.direction,
    predictedDirection: req.direction,
    actualDirection,
    correct,
    pointsAwarded,
    movePct,
    revealedCandle,
    visibleCandles,
    remainingInSegment,
    segmentTransition,
    milestoneReached,
    stats: buildHudStats(session, updatedUserStats),
    dataStatus,
    updatedAt: nowIso,
    ...(message ? { message } : {}),
  };
}

/**
 * Ends a Train session voluntarily, persists final records, and returns the session summary
 * including personal best comparison.
 */
export async function endTrainSession(
  req: TrainSessionEndRequest,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainSessionEndResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const session = await readSessionState(req.sessionId, env);
  if (!session) {
    throw new AppError(404, 'TRAIN_SESSION_NOT_FOUND', 'Train session not found or expired');
  }

  if (req.ownerId !== undefined) {
    const requestedOwner = normalizeOwnerId(req.ownerId);
    if (requestedOwner !== session.ownerId) {
      throw new AppError(403, 'FORBIDDEN', 'Train session does not belong to this ownerId');
    }
  }

  const userStats = await readUserStats(session.ownerId, env, nowMs);
  const wasAlreadyEnded = session.ended;

  session.ended = true;
  session.stepToken = null;
  session.updatedAt = nowIso;

  const personalBestScore = Math.max(userStats.personalBestScore, session.score);
  const personalBestCombo = Math.max(userStats.personalBestCombo, session.bestCombo);
  const isNewPersonalBest = session.score > session.startingPersonalBestScore && session.score > 0;

  const updatedUserStats: TrainUserStats = {
    ...userStats,
    personalBestScore,
    personalBestCombo,
    sessionsCompleted: wasAlreadyEnded
      ? userStats.sessionsCompleted
      : userStats.sessionsCompleted + 1,
    updatedAt: nowIso,
  };

  await Promise.all([writeSessionState(session, env), writeUserStats(updatedUserStats, env)]);

  const accuracyPct =
    session.totalPredictions > 0
      ? round2((session.correctPredictions / session.totalPredictions) * 100)
      : 0;

  return {
    sessionId: session.sessionId,
    ownerId: session.ownerId,
    totalPredictions: session.totalPredictions,
    correctPredictions: session.correctPredictions,
    incorrectPredictions: session.incorrectPredictions,
    accuracyPct,
    highestCombo: session.bestCombo,
    totalScore: session.score,
    personalBestScore,
    previousPersonalBestScore: session.startingPersonalBestScore,
    isNewPersonalBest,
    personalBestCombo,
    segmentsPlayed: session.visitedSegmentIds.length,
    endedAt: nowIso,
  };
}

/**
 * Returns persisted Train personal bests and lifetime statistics for `ownerId`.
 */
export async function getTrainUserStats(
  rawOwnerId: string | undefined,
  env: Env,
  opts: TrainServiceOptions = {},
): Promise<TrainUserStats> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const ownerId = normalizeOwnerId(rawOwnerId);
  return readUserStats(ownerId, env, nowMs);
}
