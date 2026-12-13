import {
  SAMPLE_MINTS,
  classifyRadarQuickStatus,
  classifyTraderArchetype,
  estimateExit1kSlippageFromLiquidity,
  getDailyChallengeNumber,
  isValidSolanaAddress,
  splitCandlesForReveal,
  type DailyCandleCard,
  type DailyChallengeResponse,
  type EndlessDeckResponse,
  type MirrorPresetId,
  type MissedTradeItem,
  type OhlcvCandle,
  type WalletMirrorResponse,
} from '@tapcheck/shared';
import {
  AppError,
  RateLimitError,
  resolveCoingeckoMode,
  type CoingeckoMode,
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
  extractAddressFromRelationshipId,
  fetchJsonWithBackoff,
  getRequestConfig,
  toFiniteNumber,
  type CoingeckoServiceOptions,
  type HttpResult,
} from './coingecko';
import { getSolBalance, getWalletSplHoldingsRpc } from './rpc';
import {
  looksLikeSkrDomain,
  resolveSkrDomainToWallet,
  type SkrCustomResolverFn,
} from './skrDomain';

export interface HindsightServiceOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  rateLimitMax?: number;
  rateLimitWindowSec?: number;
  resolveSkrDomainFn?: SkrCustomResolverFn;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const defaultRandom = (): number => Math.random();

const QUOTE_MINTS = new Set<string>([
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
]);

interface PresetBaselineToken {
  mint: string;
  symbol: string;
  name: string;
}

interface MirrorPresetConfig {
  id: MirrorPresetId;
  displayLabel: string;
  notionalExitUsd: number;
  horizonDays: number;
  tokens: readonly PresetBaselineToken[];
}

const MIRROR_PRESETS: Record<MirrorPresetId, MirrorPresetConfig> = {
  demo: {
    id: 'demo',
    displayLabel: 'Active Trader',
    notionalExitUsd: 1000,
    horizonDays: 14,
    tokens: [
      { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter' },
      {
        mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
        symbol: 'RAY',
        name: 'Raydium',
      },
      {
        mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
        symbol: 'ORCA',
        name: 'Orca',
      },
      {
        mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',
        symbol: 'KMNO',
        name: 'Kamino',
      },
      {
        mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
        symbol: 'PYTH',
        name: 'Pyth Network',
      },
    ],
  },
  degen: {
    id: 'degen',
    displayLabel: 'Meme Trader',
    notionalExitUsd: 1250,
    horizonDays: 7,
    tokens: [
      {
        mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
        symbol: 'WIF',
        name: 'dogwifhat',
      },
      { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk' },
      {
        mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
        symbol: 'POPCAT',
        name: 'Popcat',
      },
      {
        mint: 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5',
        symbol: 'MEW',
        name: 'cat in a dogs world',
      },
      {
        mint: 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82',
        symbol: 'BOME',
        name: 'BOOK OF MEME',
      },
    ],
  },
  diamond: {
    id: 'diamond',
    displayLabel: 'SOL Holder',
    notionalExitUsd: 1500,
    horizonDays: 28,
    tokens: [
      {
        mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
        symbol: 'JTO',
        name: 'Jito',
      },
      { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter' },
      {
        mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
        symbol: 'HNT',
        name: 'Helium',
      },
      {
        mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
        symbol: 'RENDER',
        name: 'Render Token',
      },
      { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana' },
    ],
  },
};

const MIN_TRAIN_LIQUIDITY_USD = 50_000;
const PREFERRED_TRAIN_LIQUIDITY_USD = 100_000;
const MIN_TRAIN_VISIBLE_CANDLES = 8;
const MIN_TRAIN_REVEAL_CANDLES = 4;
const MIN_TRAIN_MOVE_PCT = 1.5;
const MAX_TRAIN_MOVE_PCT = 180;
const MAX_CANDLE_WICK_RATIO = 4.0;

export const CURATED_TRAIN_TOKENS: readonly PresetBaselineToken[] = [
  { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana' },
  { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter' },
  {
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    symbol: 'WIF',
    name: 'dogwifhat',
  },
  { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk' },
  {
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    symbol: 'PYTH',
    name: 'Pyth Network',
  },
  {
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    symbol: 'RAY',
    name: 'Raydium',
  },
  {
    mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
    symbol: 'ORCA',
    name: 'Orca',
  },
  {
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    symbol: 'JTO',
    name: 'Jito',
  },
  {
    mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',
    symbol: 'KMNO',
    name: 'Kamino',
  },
  {
    mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    symbol: 'POPCAT',
    name: 'Popcat',
  },
  {
    mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
    symbol: 'RENDER',
    name: 'Render Token',
  },
  {
    mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
    symbol: 'HNT',
    name: 'Helium',
  },
  {
    mint: 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5',
    symbol: 'MEW',
    name: 'cat in a dogs world',
  },
  {
    mint: 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82',
    symbol: 'BOME',
    name: 'BOOK OF MEME',
  },
  {
    mint: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7',
    symbol: 'DRIFT',
    name: 'Drift',
  },
];

interface LiveTokenInfo {
  mint: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  topPoolAddress: string | null;
  topPoolIsBase: boolean;
  topPoolLiquidityUsd: number | null;
  topPoolPriceChange24hPct: number | null;
  topPoolAgeHours: number | null;
}

export interface DailyPoolCandidate {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  liquidityUsd: number;
  priceChange24hPct: number | null;
  poolAgeHours: number | null;
  isBaseToken: boolean;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function parseOhlcvList(raw: unknown): OhlcvCandle[] {
  const list = (raw as { data?: { attributes?: { ohlcv_list?: unknown } } })?.data?.attributes
    ?.ohlcv_list;
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .filter((row): row is number[] => Array.isArray(row) && row.length >= 6)
    .map((row) => ({
      timestamp: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .filter(
      (c) =>
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        Number.isFinite(c.volume) &&
        c.close > 0,
    )
    .sort((a, b) => a.timestamp - b.timestamp);
}

async function fetchMultiTokensLive(
  mints: readonly string[],
  cfg: ReturnType<typeof getRequestConfig>,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
  opts: { nowMs?: number; skipSimplePriceFallback?: boolean } = {},
): Promise<Map<string, LiveTokenInfo>> {
  const nowMs = opts.nowMs ?? Date.now();
  const result = new Map<string, LiveTokenInfo>();
  const uniqueMints = Array.from(
    new Set(mints.map((m) => m.trim()).filter((m) => isValidSolanaAddress(m))),
  ).slice(0, 50);

  if (uniqueMints.length === 0) {
    return result;
  }

  for (const mint of uniqueMints) {
    if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) {
      result.set(mint, {
        mint,
        symbol: mint === SAMPLE_MINTS.USDC ? 'USDC' : 'USDT',
        name: mint === SAMPLE_MINTS.USDC ? 'USD Coin' : 'Tether USD',
        priceUsd: 1.0,
        topPoolAddress: null,
        topPoolIsBase: true,
        topPoolLiquidityUsd: null,
        topPoolPriceChange24hPct: null,
        topPoolAgeHours: null,
      });
    }
  }

  const queryMints = uniqueMints.filter(
    (m) => m !== SAMPLE_MINTS.USDC && m !== SAMPLE_MINTS.USDT,
  );
  if (queryMints.length === 0) {
    return result;
  }

  const multiRes = await fetchJsonWithBackoff<any>(
    `${cfg.onchainBase}/networks/solana/tokens/multi/${queryMints.join(',')}?include=top_pools`,
    cfg.onchainHeaders,
    httpOpts,
  );

  const poolMap = new Map<string, any>();
  if (multiRes.ok && Array.isArray(multiRes.data?.included)) {
    for (const inc of multiRes.data.included) {
      if (inc && inc.type === 'pool' && typeof inc.id === 'string') {
        poolMap.set(inc.id, inc);
      }
    }
  }

  if (multiRes.ok && Array.isArray(multiRes.data?.data)) {
    for (const token of multiRes.data.data) {
      const attrs = token?.attributes ?? {};
      const mint =
        (typeof attrs.address === 'string' ? attrs.address.trim() : null) ??
        extractAddressFromRelationshipId(token?.id);
      if (!mint) continue;

      const topPoolRelId =
        typeof token?.relationships?.top_pools?.data?.[0]?.id === 'string'
          ? token.relationships.top_pools.data[0].id
          : null;
      const topPool = topPoolRelId ? poolMap.get(topPoolRelId) : undefined;
      const topPoolAttrs = topPool?.attributes;
      const topPoolBaseMint = extractAddressFromRelationshipId(
        topPool?.relationships?.base_token?.data?.id,
      );
      const topPoolQuoteMint = extractAddressFromRelationshipId(
        topPool?.relationships?.quote_token?.data?.id,
      );
      const topPoolIsBase = topPoolQuoteMint === mint && topPoolBaseMint !== mint ? false : true;
      const topPoolAddress =
        typeof topPoolAttrs?.address === 'string'
          ? topPoolAttrs.address
          : extractAddressFromRelationshipId(topPoolRelId ?? undefined);

      const poolPriceUsd = topPoolIsBase
        ? toFiniteNumber(topPoolAttrs?.base_token_price_usd ?? topPoolAttrs?.token_price_usd)
        : toFiniteNumber(topPoolAttrs?.quote_token_price_usd ?? topPoolAttrs?.token_price_usd);

      const topPoolLiquidityUsd = toFiniteNumber(topPoolAttrs?.reserve_in_usd);
      const topPoolPriceChange24hPct = toFiniteNumber(topPoolAttrs?.price_change_percentage?.h24);
      let topPoolAgeHours: number | null = null;
      if (typeof topPoolAttrs?.pool_created_at === 'string') {
        const createdMs = Date.parse(topPoolAttrs.pool_created_at);
        if (Number.isFinite(createdMs)) {
          topPoolAgeHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
        }
      }

      result.set(mint, {
        mint,
        symbol: typeof attrs.symbol === 'string' && attrs.symbol.trim() ? attrs.symbol.trim() : null,
        name: typeof attrs.name === 'string' && attrs.name.trim() ? attrs.name.trim() : null,
        priceUsd: toFiniteNumber(attrs.price_usd) ?? poolPriceUsd,
        topPoolAddress: topPoolAddress ?? null,
        topPoolIsBase,
        topPoolLiquidityUsd,
        topPoolPriceChange24hPct,
        topPoolAgeHours,
      });
    }
  }

  if (opts.skipSimplePriceFallback) {
    return result;
  }

  const missingPriceMints = queryMints.filter((m) => {
    const info = result.get(m);
    return !info || info.priceUsd === null;
  });

  if (missingPriceMints.length > 0) {
    const simpleRes = await fetchJsonWithBackoff<Record<string, { usd?: number }>>(
      `${cfg.standardBase}/simple/token_price/solana?contract_addresses=${missingPriceMints.join(',')}&vs_currencies=usd`,
      cfg.standardHeaders,
      httpOpts,
    ).catch(() => ({ ok: false, status: 502, data: null }) as HttpResult<Record<string, { usd?: number }>>);

    if (simpleRes.ok && simpleRes.data) {
      for (const mint of missingPriceMints) {
        const priceUsd = toFiniteNumber(simpleRes.data[mint]?.usd);
        if (priceUsd !== null) {
          const existing = result.get(mint);
          result.set(mint, {
            mint,
            symbol: existing?.symbol ?? null,
            name: existing?.name ?? null,
            priceUsd,
            topPoolAddress: existing?.topPoolAddress ?? null,
            topPoolIsBase: existing?.topPoolIsBase ?? true,
            topPoolLiquidityUsd: existing?.topPoolLiquidityUsd ?? null,
            topPoolPriceChange24hPct: existing?.topPoolPriceChange24hPct ?? null,
            topPoolAgeHours: existing?.topPoolAgeHours ?? null,
          });
        }
      }
    }
  }

  return result;
}

export async function fetchPoolOhlcv(
  poolAddress: string,
  timeframe: 'day' | 'hour' | 'minute',
  limit: number,
  isBaseToken: boolean,
  onchainBase: string,
  onchainHeaders: Record<string, string>,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
  options?: { aggregate?: number; beforeTimestamp?: number },
): Promise<OhlcvCandle[]> {
  const tokenQuery = isBaseToken ? '' : '&token=quote';
  const aggregateQuery =
    options?.aggregate !== undefined ? `&aggregate=${Math.trunc(options.aggregate)}` : '';
  const beforeQuery =
    options?.beforeTimestamp !== undefined
      ? `&before_timestamp=${Math.trunc(options.beforeTimestamp)}`
      : '';
  const url = `${onchainBase}/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?limit=${limit}${aggregateQuery}${beforeQuery}${tokenQuery}`;
  const res = await fetchJsonWithBackoff<any>(url, onchainHeaders, httpOpts);
  if (!res.ok || !res.data) {
    return [];
  }
  return parseOhlcvList(res.data);
}

async function getSolDailyOhlcvCached(
  solPoolAddress: string | null,
  solIsBase: boolean,
  mode: CoingeckoMode,
  cfg: ReturnType<typeof getRequestConfig>,
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<OhlcvCandle[]> {
  const cacheKey = `hindsight:sol_ohlcv:v1:${mode}`;
  const fresh = await cacheGet<OhlcvCandle[]>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (fresh && fresh.length > 0) {
    return fresh;
  }

  if (!solPoolAddress) {
    return (await cacheGetStale<OhlcvCandle[]>(cacheKey, env.TAPCHECK_KV, nowMs)) ?? [];
  }

  try {
    const candles = await fetchPoolOhlcv(
      solPoolAddress,
      'day',
      30,
      solIsBase,
      cfg.onchainBase,
      cfg.onchainHeaders,
      httpOpts,
    );
    if (candles.length > 0) {
      await cacheSetWithStale(
        cacheKey,
        candles,
        CACHE_TTLS.HINDSIGHT_SOL_OHLCV_SEC,
        env.TAPCHECK_KV,
        nowMs,
      );
      return candles;
    }
  } catch (err) {
    const stale = await cacheGetStale<OhlcvCandle[]>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale && stale.length > 0) {
      return stale;
    }
    if (err instanceof RateLimitError) {
      throw err;
    }
  }

  return (await cacheGetStale<OhlcvCandle[]>(cacheKey, env.TAPCHECK_KV, nowMs)) ?? [];
}

function findPriceNearTimestamp(
  targetTsMs: number,
  candles: readonly OhlcvCandle[],
  fallbackPrice: number,
): number {
  if (candles.length === 0) {
    return fallbackPrice;
  }
  const targetSec = Math.floor(targetTsMs / 1000);
  let best = candles[0];
  let bestDiff = Math.abs(candles[0].timestamp - targetSec);
  for (let i = 1; i < candles.length; i += 1) {
    const diff = Math.abs(candles[i].timestamp - targetSec);
    if (diff < bestDiff) {
      best = candles[i];
      bestDiff = diff;
    }
  }
  return best.close > 0 ? best.close : fallbackPrice;
}

function findCandleIndexNearTimestamp(
  targetTsMs: number,
  candles: readonly OhlcvCandle[],
): number {
  if (candles.length === 0) {
    return 0;
  }
  const targetSec = Math.floor(targetTsMs / 1000);
  let bestIdx = 0;
  let bestDiff = Math.abs(candles[0].timestamp - targetSec);
  for (let i = 1; i < candles.length; i += 1) {
    const diff = Math.abs(candles[i].timestamp - targetSec);
    if (diff < bestDiff) {
      bestIdx = i;
      bestDiff = diff;
    }
  }
  return bestIdx;
}

function sliceExitOhlcvCandles(
  candles: readonly OhlcvCandle[],
  exitIndex = 0,
): { candles: OhlcvCandle[]; exitCandleIndex: number } | undefined {
  if (candles.length < 2) {
    return undefined;
  }
  const safeExitIdx = Math.max(0, Math.min(candles.length - 1, Math.floor(exitIndex)));
  const start = Math.max(0, safeExitIdx - 6);
  const sliced = candles.slice(start, start + 30);
  if (sliced.length < 2) {
    return undefined;
  }
  return {
    candles: sliced,
    exitCandleIndex: Math.max(0, Math.min(sliced.length - 1, safeExitIdx - start)),
  };
}

function buildMissedTradeItem(params: {
  mint: string;
  symbol: string;
  name: string;
  soldQty: number;
  exitPriceUsd: number;
  currentPriceUsd: number;
  tradedAt: string;
  exitOhlcvCandles?: OhlcvCandle[];
  exitCandleIndex?: number;
}): MissedTradeItem {
  const exitValueUsd = round2(params.soldQty * params.exitPriceUsd);
  const currentValueUsd = round2(params.soldQty * params.currentPriceUsd);
  const missedDeltaUsd = round2(currentValueUsd - exitValueUsd);
  const missedDeltaPct = round2(
    ((params.currentPriceUsd - params.exitPriceUsd) / params.exitPriceUsd) * 100,
  );
  return {
    mint: params.mint,
    symbol: params.symbol,
    name: params.name,
    soldQty: Number(params.soldQty.toFixed(6)),
    exitPriceUsd: params.exitPriceUsd,
    currentPriceUsd: params.currentPriceUsd,
    exitValueUsd,
    currentValueUsd,
    missedDeltaUsd,
    missedDeltaPct,
    kind: missedDeltaUsd >= 0 ? 'PAPER_HANDS' : 'BEST_DODGE',
    tradedAt: params.tradedAt,
    ...(params.exitOhlcvCandles && params.exitOhlcvCandles.length >= 2
      ? {
          exitOhlcvCandles: params.exitOhlcvCandles,
          ...(typeof params.exitCandleIndex === 'number'
            ? { exitCandleIndex: params.exitCandleIndex }
            : {}),
        }
      : {}),
  };
}

async function buildPresetWalletMirror(
  preset: MirrorPresetConfig,
  mode: CoingeckoMode,
  cfg: ReturnType<typeof getRequestConfig>,
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<WalletMirrorResponse> {
  const mints = [
    SAMPLE_MINTS.SOL,
    ...preset.tokens.map((t) => t.mint),
  ];

  const liveMap = await fetchMultiTokensLive(mints, cfg, httpOpts);
  const solInfo = liveMap.get(SAMPLE_MINTS.SOL);
  const liveSolPrice = solInfo?.priceUsd ?? null;
  if (liveSolPrice === null || liveSolPrice <= 0) {
    throw new AppError(503, 'UPSTREAM_UNAVAILABLE', `Live SOL spot price unavailable for ${preset.id} mirror`);
  }

  const solCandles = await getSolDailyOhlcvCached(
    solInfo?.topPoolAddress ?? null,
    solInfo?.topPoolIsBase ?? true,
    mode,
    cfg,
    env,
    nowMs,
    httpOpts,
  );

  const candleLimit = Math.max(36, preset.horizonDays + 8);
  const tokenCandlesList = await Promise.all(
    preset.tokens.map(async (token) => {
      const info = liveMap.get(token.mint);
      if (token.mint === SAMPLE_MINTS.SOL) {
        return { token, info, candles: solCandles };
      }
      if (!info?.topPoolAddress || info.priceUsd === null || info.priceUsd <= 0) {
        return { token, info, candles: [] as OhlcvCandle[] };
      }
      try {
        const candles = await fetchPoolOhlcv(
          info.topPoolAddress,
          'day',
          candleLimit,
          info.topPoolIsBase,
          cfg.onchainBase,
          cfg.onchainHeaders,
          httpOpts,
        );
        return { token, info, candles };
      } catch (err) {
        if (err instanceof RateLimitError) {
          throw err;
        }
        return { token, info, candles: [] as OhlcvCandle[] };
      }
    }),
  );

  const items: MissedTradeItem[] = [];
  let ifHeldSolFromExitsUsd = 0;
  let totalExitProceedsUsd = 0;

  for (const entry of tokenCandlesList) {
    const spotPriceUsd = entry.info?.priceUsd ?? null;
    if (spotPriceUsd === null || spotPriceUsd <= 0 || entry.candles.length === 0) {
      continue;
    }
    const exitIdx = Math.max(0, entry.candles.length - 1 - preset.horizonDays);
    const historicalCandle = entry.candles[exitIdx];
    const exitPriceUsd = historicalCandle.close;
    if (!Number.isFinite(exitPriceUsd) || exitPriceUsd <= 0) {
      continue;
    }

    const soldQty = preset.notionalExitUsd / exitPriceUsd;
    const tradedAtMs = historicalCandle.timestamp * 1000;
    const tradedAt = new Date(tradedAtMs).toISOString();

    const slicedExit = sliceExitOhlcvCandles(entry.candles, exitIdx);
    const item = buildMissedTradeItem({
      mint: entry.token.mint,
      symbol: entry.info?.symbol ?? entry.token.symbol,
      name: entry.info?.name ?? entry.token.name,
      soldQty,
      exitPriceUsd,
      currentPriceUsd: spotPriceUsd,
      tradedAt,
      exitOhlcvCandles: slicedExit?.candles,
      exitCandleIndex: slicedExit?.exitCandleIndex,
    });
    items.push(item);

    const exitSolPrice = findPriceNearTimestamp(tradedAtMs, solCandles, liveSolPrice);
    totalExitProceedsUsd += item.exitValueUsd;
    ifHeldSolFromExitsUsd += item.exitValueUsd * (liveSolPrice / exitSolPrice);
  }

  if (items.length < 3) {
    throw new AppError(
      503,
      'UPSTREAM_UNAVAILABLE',
      `Insufficient live CoinGecko OHLCV baseline data for ${preset.id} mirror`,
    );
  }

  const paperHandsTop = items
    .filter((i) => i.missedDeltaUsd >= 0)
    .sort((a, b) => b.missedDeltaUsd - a.missedDeltaUsd)
    .slice(0, 5)
    .map((item, idx) =>
      idx < 3
        ? item
        : { ...item, exitOhlcvCandles: undefined, exitCandleIndex: undefined },
    );

  const bestDodges = items
    .filter((i) => i.missedDeltaUsd < 0)
    .sort((a, b) => a.missedDeltaUsd - b.missedDeltaUsd)
    .slice(0, 5)
    .map((item, idx) =>
      idx < 3
        ? item
        : { ...item, exitOhlcvCandles: undefined, exitCandleIndex: undefined },
    );

  const totalMissedUsd = round2(
    paperHandsTop.reduce((sum, item) => sum + Math.max(0, item.missedDeltaUsd), 0),
  );
  const totalDodgedUsd = round2(
    bestDodges.reduce((sum, item) => sum + Math.abs(Math.min(0, item.missedDeltaUsd)), 0),
  );

  const baseSolReserveUsd = 5 * liveSolPrice;
  const actualPortfolioUsd = round2(totalExitProceedsUsd + baseSolReserveUsd);
  const ifHeldSolUsd = round2(ifHeldSolFromExitsUsd + baseSolReserveUsd);
  const solBenchmarkDeltaPct =
    actualPortfolioUsd > 0
      ? round2(((ifHeldSolUsd - actualPortfolioUsd) / actualPortfolioUsd) * 100)
      : 0;

  const archetypeInfo = classifyTraderArchetype({
    totalMissedUsd,
    totalDodgedUsd,
    paperHandsCount: paperHandsTop.length,
    bestDodgeCount: bestDodges.length,
    tradeCount: items.length,
    distinctMintsCount: items.length,
    solBenchmarkDeltaPct,
  });

  return {
    wallet: preset.id,
    displayLabel: preset.displayLabel,
    isDemo: true,
    archetype: archetypeInfo.archetype,
    archetypeTitle: archetypeInfo.archetypeTitle,
    archetypeCopy: archetypeInfo.archetypeCopy,
    totalMissedUsd,
    totalDodgedUsd,
    solBenchmarkDeltaPct,
    actualPortfolioUsd,
    ifHeldSolUsd,
    paperHandsTop,
    bestDodges,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

interface AggregatedExit {
  mint: string;
  soldQty: number;
  exitValueUsd: number;
  latestTradedAtMs: number;
  latestTradedAtIso: string;
}

function aggregateWalletExits(rawTrades: any[], fallbackNowMs: number): AggregatedExit[] {
  const byMint = new Map<string, AggregatedExit>();

  for (const trade of rawTrades) {
    const attrs = trade?.attributes;
    if (!attrs || attrs.is_anomalous === true) {
      continue;
    }

    const kind = typeof attrs.kind === 'string' ? attrs.kind.toLowerCase() : '';
    const fromMint =
      typeof attrs.from_token_address === 'string' ? attrs.from_token_address.trim() : '';
    const toMint =
      typeof attrs.to_token_address === 'string' ? attrs.to_token_address.trim() : '';

    if (!isValidSolanaAddress(fromMint) || QUOTE_MINTS.has(fromMint)) {
      continue;
    }

    const isExitTrade = kind === 'sell' || QUOTE_MINTS.has(toMint);
    if (!isExitTrade) {
      continue;
    }

    const soldQty = toFiniteNumber(attrs.from_token_amount);
    if (soldQty === null || soldQty <= 0) {
      continue;
    }

    const volumeUsd = toFiniteNumber(attrs.volume_in_usd);
    const unitPrice =
      toFiniteNumber(attrs.price_from_in_usd) ??
      (volumeUsd !== null && volumeUsd > 0 ? volumeUsd / soldQty : null);
    if (unitPrice === null || unitPrice <= 0) {
      continue;
    }

    const exitValueUsd =
      volumeUsd !== null && volumeUsd > 0 ? volumeUsd : soldQty * unitPrice;

    const timestampStr =
      typeof attrs.block_timestamp === 'string' && attrs.block_timestamp.trim().length > 0
        ? attrs.block_timestamp
        : new Date(fallbackNowMs).toISOString();
    const parsedMs = Date.parse(timestampStr);
    const tradedAtMs = Number.isFinite(parsedMs) ? parsedMs : fallbackNowMs;

    const existing = byMint.get(fromMint);
    if (existing) {
      existing.soldQty += soldQty;
      existing.exitValueUsd += exitValueUsd;
      if (tradedAtMs >= existing.latestTradedAtMs) {
        existing.latestTradedAtMs = tradedAtMs;
        existing.latestTradedAtIso = new Date(tradedAtMs).toISOString();
      }
    } else {
      byMint.set(fromMint, {
        mint: fromMint,
        soldQty,
        exitValueUsd,
        latestTradedAtMs: tradedAtMs,
        latestTradedAtIso: new Date(tradedAtMs).toISOString(),
      });
    }
  }

  return Array.from(byMint.values());
}

async function buildRealWalletMirror(
  walletAddress: string,
  mode: CoingeckoMode,
  cfg: ReturnType<typeof getRequestConfig>,
  env: Env,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<WalletMirrorResponse> {
  const fromDate = new Date(nowMs - 29 * 86_400_000).toISOString().slice(0, 10);
  const toDate = new Date(nowMs).toISOString().slice(0, 10);

  const tradesPromise =
    mode === 'pro_analyst'
      ? (async () => {
          const url = `${cfg.onchainBase}/networks/solana/wallets/${walletAddress}/trades?from=${fromDate}&to=${toDate}&per_page=100`;
          const res = await fetchJsonWithBackoff<any>(url, cfg.onchainHeaders, httpOpts);
          if (!res.ok && res.status === 400) {
            return fetchJsonWithBackoff<any>(
              `${cfg.onchainBase}/networks/solana/wallets/${walletAddress}/trades?per_page=100`,
              cfg.onchainHeaders,
              httpOpts,
            );
          }
          return res;
        })()
      : Promise.resolve<HttpResult<any>>({ ok: false, status: 403, data: null });

  const [tradesRes, solBalance, splHoldings] = await Promise.all([
    tradesPromise,
    getSolBalance(walletAddress, env, httpOpts.fetchFn).catch(() => null),
    getWalletSplHoldingsRpc(walletAddress, env, httpOpts.fetchFn).catch(() => []),
  ]);

  const rawTrades = tradesRes.ok && Array.isArray(tradesRes.data?.data) ? tradesRes.data.data : [];
  const aggregatedExits = aggregateWalletExits(rawTrades, nowMs);

  const mintsToPrice = [
    SAMPLE_MINTS.SOL,
    ...aggregatedExits.map((e) => e.mint),
    ...splHoldings.map((h) => h.mint),
  ];

  const liveMap = await fetchMultiTokensLive(mintsToPrice, cfg, httpOpts);
  const solInfo = liveMap.get(SAMPLE_MINTS.SOL);
  const liveSolPrice = solInfo?.priceUsd ?? 0;

  let holdingsUsd = (solBalance ?? 0) * liveSolPrice;
  for (const holding of splHoldings) {
    const tokenPrice = liveMap.get(holding.mint)?.priceUsd ?? 0;
    if (tokenPrice > 0) {
      holdingsUsd += holding.amount * tokenPrice;
    }
  }
  const actualPortfolioUsd = round2(Math.max(0, holdingsUsd));
  const displayLabel = `${walletAddress.slice(0, 4)}...${walletAddress.slice(-4)}`;

  if (aggregatedExits.length === 0) {
    const emptyClassification = classifyTraderArchetype({
      totalMissedUsd: 0,
      totalDodgedUsd: 0,
      paperHandsCount: 0,
      bestDodgeCount: 0,
      tradeCount: 0,
    });
    return {
      wallet: walletAddress,
      displayLabel,
      isDemo: false,
      archetype: emptyClassification.archetype,
      archetypeTitle: emptyClassification.archetypeTitle,
      archetypeCopy: emptyClassification.archetypeCopy,
      totalMissedUsd: 0,
      totalDodgedUsd: 0,
      solBenchmarkDeltaPct: 0,
      actualPortfolioUsd,
      ifHeldSolUsd: actualPortfolioUsd,
      paperHandsTop: [],
      bestDodges: [],
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  const solCandles =
    liveSolPrice > 0
      ? await getSolDailyOhlcvCached(
          solInfo?.topPoolAddress ?? null,
          solInfo?.topPoolIsBase ?? true,
          mode,
          cfg,
          env,
          nowMs,
          httpOpts,
        )
      : [];

  const items: MissedTradeItem[] = [];
  let solCounterfactualDeltaUsd = 0;

  for (const exit of aggregatedExits) {
    const tokenInfo = liveMap.get(exit.mint);
    if (!tokenInfo || tokenInfo.priceUsd === null) {
      continue;
    }
    const exitPriceUsd = exit.exitValueUsd / exit.soldQty;
    if (!Number.isFinite(exitPriceUsd) || exitPriceUsd <= 0) {
      continue;
    }

    const item = buildMissedTradeItem({
      mint: exit.mint,
      symbol: tokenInfo.symbol ?? exit.mint.slice(0, 6),
      name: tokenInfo.name ?? tokenInfo.symbol ?? exit.mint.slice(0, 6),
      soldQty: exit.soldQty,
      exitPriceUsd,
      currentPriceUsd: tokenInfo.priceUsd,
      tradedAt: exit.latestTradedAtIso,
    });
    items.push(item);

    if (liveSolPrice > 0) {
      const exitSolPrice = findPriceNearTimestamp(exit.latestTradedAtMs, solCandles, liveSolPrice);
      const ifHeldSolValue = item.exitValueUsd * (liveSolPrice / exitSolPrice);
      solCounterfactualDeltaUsd += ifHeldSolValue - item.exitValueUsd;
    }
  }

  const paperHandsTopRaw = items
    .filter((i) => i.missedDeltaUsd >= 0)
    .sort((a, b) => b.missedDeltaUsd - a.missedDeltaUsd)
    .slice(0, 5);

  const bestDodgesRaw = items
    .filter((i) => i.missedDeltaUsd < 0)
    .sort((a, b) => a.missedDeltaUsd - b.missedDeltaUsd)
    .slice(0, 5);

  // Attach real daily OHLCV candles on top 3 paperHandsTop and top 3 bestDodges
  const itemsToEnrich = [...paperHandsTopRaw.slice(0, 3), ...bestDodgesRaw.slice(0, 3)];
  const enrichedMap = new Map<string, { candles: OhlcvCandle[]; exitCandleIndex: number }>();
  await Promise.all(
    itemsToEnrich.map(async (item) => {
      const info = liveMap.get(item.mint);
      if (!info?.topPoolAddress) return;
      try {
        const candles = await fetchPoolOhlcv(
          info.topPoolAddress,
          'day',
          30,
          info.topPoolIsBase,
          cfg.onchainBase,
          cfg.onchainHeaders,
          httpOpts,
        );
        const tradedAtMs = Date.parse(item.tradedAt);
        const exitIdx = Number.isFinite(tradedAtMs)
          ? findCandleIndexNearTimestamp(tradedAtMs, candles)
          : 0;
        const sliced = sliceExitOhlcvCandles(candles, exitIdx);
        if (sliced) {
          enrichedMap.set(item.mint, sliced);
        }
      } catch {
        // Non-fatal: omit chart history for this item on transient error
      }
    }),
  );

  const attachCandles = (item: MissedTradeItem): MissedTradeItem => {
    const enriched = enrichedMap.get(item.mint);
    return enriched
      ? {
          ...item,
          exitOhlcvCandles: enriched.candles,
          exitCandleIndex: enriched.exitCandleIndex,
        }
      : item;
  };
  const paperHandsTop = paperHandsTopRaw.map(attachCandles);
  const bestDodges = bestDodgesRaw.map(attachCandles);

  const totalMissedUsd = round2(
    paperHandsTop.reduce((sum, item) => sum + Math.max(0, item.missedDeltaUsd), 0),
  );
  const totalDodgedUsd = round2(
    bestDodges.reduce((sum, item) => sum + Math.abs(Math.min(0, item.missedDeltaUsd)), 0),
  );

  const ifHeldSolUsd = round2(Math.max(0, actualPortfolioUsd + solCounterfactualDeltaUsd));
  const solBenchmarkDeltaPct =
    actualPortfolioUsd > 0
      ? round2(((ifHeldSolUsd - actualPortfolioUsd) / actualPortfolioUsd) * 100)
      : 0;

  const archetypeInfo = classifyTraderArchetype({
    totalMissedUsd,
    totalDodgedUsd,
    paperHandsCount: paperHandsTop.length,
    bestDodgeCount: bestDodges.length,
    tradeCount: rawTrades.length,
    distinctMintsCount: items.length,
    solBenchmarkDeltaPct,
  });

  return {
    wallet: walletAddress,
    displayLabel,
    isDemo: false,
    archetype: archetypeInfo.archetype,
    archetypeTitle: archetypeInfo.archetypeTitle,
    archetypeCopy: archetypeInfo.archetypeCopy,
    totalMissedUsd,
    totalDodgedUsd,
    solBenchmarkDeltaPct,
    actualPortfolioUsd,
    ifHeldSolUsd,
    paperHandsTop,
    bestDodges,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Computes the HINDSIGHT Wallet Mirror (demo baseline or real Solana wallet).
 * Uses KV stale-while-revalidate (`:stale` TTL 3600s) to protect CoinGecko/Helius quotas.
 */
export async function getHindsightMirror(
  walletParam: string,
  env: Env,
  opts: HindsightServiceOptions = {},
): Promise<WalletMirrorResponse> {
  const trimmed = typeof walletParam === 'string' ? walletParam.trim() : '';
  const lowered = trimmed.toLowerCase();
  const preset =
    lowered === 'demo' || lowered === 'degen' || lowered === 'diamond'
      ? MIRROR_PRESETS[lowered]
      : null;

  let normalizedWallet = trimmed;
  let skrDisplayName: string | null = null;

  if (preset) {
    normalizedWallet = preset.id;
  } else if (looksLikeSkrDomain(trimmed)) {
    const resolved = await resolveSkrDomainToWallet(trimmed, env, opts.resolveSkrDomainFn);
    normalizedWallet = resolved.address;
    skrDisplayName = resolved.displayName;
  } else if (!isValidSolanaAddress(trimmed)) {
    throw new AppError(
      400,
      'INVALID_WALLET',
      'Wallet parameter must be "demo", "degen", "diamond", a ".skr" domain, or a valid Solana Base58 address',
    );
  }

  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const mode = resolveCoingeckoMode(env);
  const cacheKey = `hindsight:mirror:v3:${mode}:${normalizedWallet}`;

  const withDisplayLabel = (resp: WalletMirrorResponse): WalletMirrorResponse =>
    skrDisplayName ? { ...resp, displayLabel: skrDisplayName } : resp;

  const fresh = await cacheGet<WalletMirrorResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (fresh) {
    return withDisplayLabel(fresh);
  }

  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const httpOpts = {
    fetchFn: opts.fetchFn ?? defaultFetch,
    sleepFn: opts.sleepFn ?? defaultSleep,
    randomFn: opts.randomFn ?? defaultRandom,
  };

  try {
    const response = preset
      ? await buildPresetWalletMirror(preset, mode, cfg, env, nowMs, httpOpts)
      : await buildRealWalletMirror(normalizedWallet, mode, cfg, env, nowMs, httpOpts);

    await cacheSetWithStale(
      cacheKey,
      response,
      CACHE_TTLS.HINDSIGHT_MIRROR_SEC,
      env.TAPCHECK_KV,
      nowMs,
    );
    return withDisplayLabel(response);
  } catch (err) {
    const stale = await cacheGetStale<WalletMirrorResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return withDisplayLabel({ ...stale, stale: true });
    }
    throw err;
  }
}

/**
 * Validates OHLCV candles and 70/30 split metrics to exclude glitch pumps,
 * dead flatlines, and broken outlier wicks from training charts.
 */
export function isTrainableOhlcv(
  candles: readonly OhlcvCandle[],
  split: {
    visibleCandles: readonly OhlcvCandle[];
    revealCandles: readonly OhlcvCandle[];
    movePct: number;
  },
): boolean {
  if (
    !split ||
    !Array.isArray(split.visibleCandles) ||
    !Array.isArray(split.revealCandles) ||
    split.visibleCandles.length < MIN_TRAIN_VISIBLE_CANDLES ||
    split.revealCandles.length < MIN_TRAIN_REVEAL_CANDLES
  ) {
    return false;
  }

  if (
    typeof split.movePct !== 'number' ||
    !Number.isFinite(split.movePct) ||
    Math.abs(split.movePct) < MIN_TRAIN_MOVE_PCT ||
    Math.abs(split.movePct) > MAX_TRAIN_MOVE_PCT
  ) {
    return false;
  }

  const allCandles = [...split.visibleCandles, ...split.revealCandles];
  if (candles.length > 0 && candles.length < allCandles.length) {
    return false;
  }

  let movingCount = 0;
  for (const candle of allCandles) {
    if (
      !Number.isFinite(candle.open) ||
      !Number.isFinite(candle.high) ||
      !Number.isFinite(candle.low) ||
      !Number.isFinite(candle.close) ||
      candle.open <= 0 ||
      candle.close <= 0 ||
      candle.low <= 0 ||
      candle.high < candle.low ||
      candle.high / candle.low > MAX_CANDLE_WICK_RATIO
    ) {
      return false;
    }
    if (candle.high > candle.low) {
      movingCount += 1;
    }
  }

  return movingCount * 5 >= allCandles.length * 3;
}

/**
 * Validates that a Daily/Endless training card meets liquidity and OHLCV quality floors.
 */
export function isTrainableCandleCard(card: DailyCandleCard): boolean {
  if (
    !card ||
    typeof card.liquidityUsd !== 'number' ||
    !Number.isFinite(card.liquidityUsd) ||
    card.liquidityUsd < MIN_TRAIN_LIQUIDITY_USD
  ) {
    return false;
  }

  const combined = [...card.visibleCandles, ...card.revealCandles];
  return isTrainableOhlcv(combined, {
    visibleCandles: card.visibleCandles,
    revealCandles: card.revealCandles,
    movePct: card.movePct,
  });
}

function mergeCandidate(
  byMint: Map<string, DailyPoolCandidate>,
  candidate: DailyPoolCandidate,
): void {
  if (!Number.isFinite(candidate.liquidityUsd) || candidate.liquidityUsd < MIN_TRAIN_LIQUIDITY_USD) {
    return;
  }
  const existing = byMint.get(candidate.mint);
  if (!existing || candidate.liquidityUsd > existing.liquidityUsd) {
    byMint.set(candidate.mint, candidate);
  }
}

function sortTrainCandidates(
  candidates: readonly DailyPoolCandidate[],
  seedPrefix: string,
): DailyPoolCandidate[] {
  return candidates
    .filter((c) => Number.isFinite(c.liquidityUsd) && c.liquidityUsd >= MIN_TRAIN_LIQUIDITY_USD)
    .slice()
    .sort((a, b) => {
      const aPreferred = a.liquidityUsd >= PREFERRED_TRAIN_LIQUIDITY_USD ? 1 : 0;
      const bPreferred = b.liquidityUsd >= PREFERRED_TRAIN_LIQUIDITY_USD ? 1 : 0;
      if (aPreferred !== bPreferred) {
        return bPreferred - aPreferred;
      }
      const ha = fnv1aHash(`${seedPrefix}:${a.mint}`);
      const hb = fnv1aHash(`${seedPrefix}:${b.mint}`);
      if (ha !== hb) return ha - hb;
      return a.mint.localeCompare(b.mint);
    });
}

export async function fetchCuratedPoolCandidates(
  cfg: ReturnType<typeof getRequestConfig>,
  nowMs: number,
  httpOpts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>>,
): Promise<DailyPoolCandidate[]> {
  const mints = CURATED_TRAIN_TOKENS.map((t) => t.mint);
  let liveMap = await fetchMultiTokensLive(mints, cfg, httpOpts, {
    nowMs,
    skipSimplePriceFallback: true,
  });

  if (liveMap.size === 0 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
    liveMap = await fetchMultiTokensLive(
      mints,
      {
        ...cfg,
        onchainBase: GECKOTERMINAL_BASE,
        onchainHeaders: {},
      },
      httpOpts,
      {
        nowMs,
        skipSimplePriceFallback: true,
      },
    );
  }

  const out: DailyPoolCandidate[] = [];
  for (const token of CURATED_TRAIN_TOKENS) {
    const info = liveMap.get(token.mint);
    if (
      !info?.topPoolAddress ||
      info.topPoolLiquidityUsd === null ||
      info.topPoolLiquidityUsd < MIN_TRAIN_LIQUIDITY_USD
    ) {
      continue;
    }
    out.push({
      mint: token.mint,
      symbol: info.symbol ?? token.symbol,
      name: info.name ?? token.name,
      poolAddress: info.topPoolAddress,
      liquidityUsd: info.topPoolLiquidityUsd,
      priceChange24hPct: info.topPoolPriceChange24hPct,
      poolAgeHours: info.topPoolAgeHours,
      isBaseToken: info.topPoolIsBase,
    });
  }

  return out;
}

export function extractPoolCandidates(
  rawPayload: any,
  nowMs: number,
  seenMints: Set<string>,
): DailyPoolCandidate[] {
  if (!rawPayload || !Array.isArray(rawPayload.data)) {
    return [];
  }

  const tokenMap = new Map<string, any>();
  if (Array.isArray(rawPayload.included)) {
    for (const inc of rawPayload.included) {
      if (inc && inc.type === 'token' && typeof inc.id === 'string') {
        tokenMap.set(inc.id, inc);
      }
    }
  }

  const candidates: DailyPoolCandidate[] = [];

  for (const pool of rawPayload.data) {
    const attrs = pool?.attributes ?? {};
    const poolAddress =
      typeof attrs.address === 'string' && attrs.address.trim()
        ? attrs.address.trim()
        : extractAddressFromRelationshipId(pool?.id) ?? '';
    if (!poolAddress) continue;

    const baseTokenId =
      typeof pool?.relationships?.base_token?.data?.id === 'string'
        ? pool.relationships.base_token.data.id
        : undefined;
    const includedToken = baseTokenId ? tokenMap.get(baseTokenId) : undefined;
    const includedAttrs = includedToken?.attributes;

    const rawMint =
      extractAddressFromRelationshipId(baseTokenId) ??
      (typeof includedAttrs?.address === 'string' ? includedAttrs.address : null);
    const mint = rawMint ? rawMint.trim() : null;

    if (!mint || !isValidSolanaAddress(mint) || QUOTE_MINTS.has(mint) || seenMints.has(mint)) {
      continue;
    }

    const liquidityUsd = toFiniteNumber(attrs.reserve_in_usd);
    if (liquidityUsd === null || liquidityUsd < MIN_TRAIN_LIQUIDITY_USD) {
      continue;
    }

    seenMints.add(mint);

    let poolAgeHours: number | null = null;
    if (typeof attrs.pool_created_at === 'string') {
      const createdMs = Date.parse(attrs.pool_created_at);
      if (Number.isFinite(createdMs)) {
        poolAgeHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
      }
    }

    const includedSymbol =
      typeof includedAttrs?.symbol === 'string' && includedAttrs.symbol.trim().length > 0
        ? includedAttrs.symbol.trim()
        : null;
    const poolNameSymbol =
      !includedSymbol && typeof attrs.name === 'string'
        ? attrs.name.split(/[\/\s]+/)[0]?.trim() || null
        : null;
    const symbol = includedSymbol ?? poolNameSymbol ?? mint.slice(0, 6);
    const name =
      typeof includedAttrs?.name === 'string' && includedAttrs.name.trim().length > 0
        ? includedAttrs.name.trim()
        : symbol;

    candidates.push({
      mint,
      symbol,
      name,
      poolAddress,
      liquidityUsd,
      priceChange24hPct: toFiniteNumber(attrs.price_change_percentage?.h24),
      poolAgeHours,
      isBaseToken: true,
    });
  }

  return candidates;
}

/**
 * Builds the 5-card Daily Candle Challenge seeded deterministically by UTC YYYY-MM-DD.
 * Uses KV TTL 300s + `:stale` TTL 3600s fallback on upstream failure/429.
 */
export async function getHindsightDailyChallenge(
  env: Env,
  opts: HindsightServiceOptions = {},
): Promise<DailyChallengeResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const dateKey = new Date(nowMs).toISOString().slice(0, 10);
  const challengeNumber = getDailyChallengeNumber(dateKey);
  const mode = resolveCoingeckoMode(env);
  const cacheKey = `hindsight:daily:v2:${mode}:${dateKey}`;

  const fresh = await cacheGet<DailyChallengeResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (fresh) {
    return fresh;
  }

  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const httpOpts = {
    fetchFn: opts.fetchFn ?? defaultFetch,
    sleepFn: opts.sleepFn ?? defaultSleep,
    randomFn: opts.randomFn ?? defaultRandom,
  };

  try {
    let sawRateLimit = false;
    const seenMints = new Set<string>();
    const candidateByMint = new Map<string, DailyPoolCandidate>();

    const proTrendingUrl = `${cfg.onchainBase}/networks/solana/trending_pools?include=base_token&duration=24h`;
    const gtTrendingUrl = `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`;

    const collectFromSettled = (settled: PromiseSettledResult<HttpResult<any>>) => {
      if (settled.status === 'fulfilled') {
        if (settled.value.ok && settled.value.data) {
          for (const cand of extractPoolCandidates(settled.value.data, nowMs, seenMints)) {
            mergeCandidate(candidateByMint, cand);
          }
        }
      } else if (settled.reason instanceof RateLimitError) {
        sawRateLimit = true;
      }
    };

    const [trendingSettled, curatedSettled] = await Promise.allSettled([
      fetchJsonWithBackoff<any>(proTrendingUrl, cfg.onchainHeaders, httpOpts),
      fetchCuratedPoolCandidates(cfg, nowMs, httpOpts),
    ]);
    collectFromSettled(trendingSettled);
    if (curatedSettled.status === 'fulfilled') {
      for (const cand of curatedSettled.value) {
        mergeCandidate(candidateByMint, cand);
      }
    } else if (curatedSettled.reason instanceof RateLimitError) {
      sawRateLimit = true;
    }

    if (candidateByMint.size < 8 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
      const gtResults = await Promise.allSettled([
        fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts),
      ]);
      gtResults.forEach(collectFromSettled);
    }

    const sortedCandidates = sortTrainCandidates(
      Array.from(candidateByMint.values()),
      dateKey,
    ).slice(0, 18);

    const fetchWithFallback = async (
      candidate: DailyPoolCandidate,
      timeframe: 'hour' | 'day',
      limit: number,
    ): Promise<OhlcvCandle[]> => {
      let candles = await fetchPoolOhlcv(
        candidate.poolAddress,
        timeframe,
        limit,
        candidate.isBaseToken,
        cfg.onchainBase,
        cfg.onchainHeaders,
        httpOpts,
      );
      if (candles.length < 12 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
        candles = await fetchPoolOhlcv(
          candidate.poolAddress,
          timeframe,
          limit,
          candidate.isBaseToken,
          GECKOTERMINAL_BASE,
          {},
          httpOpts,
        );
      }
      return candles;
    };

    const pickDailyCardFromOhlcv = (
      candidate: DailyPoolCandidate,
      candles: readonly OhlcvCandle[],
      cardIndex: number,
      timeframeLabel?: string,
    ): DailyCandleCard | null => {
      const windows: Array<readonly OhlcvCandle[]> = [];
      if (candles.length >= 36) {
        const half = Math.floor(candles.length / 2);
        const firstHalf = candles.slice(0, half);
        const secondHalf = candles.slice(half);
        const preferRecent = fnv1aHash(`${dateKey}:win:${candidate.mint}`) % 2 === 0;
        if (preferRecent) {
          windows.push(secondHalf, firstHalf);
        } else {
          windows.push(firstHalf, secondHalf);
        }
      }
      windows.push(candles);

      for (const windowCandles of windows) {
        const card = buildCardFromCandles(
          candidate,
          windowCandles,
          dateKey,
          null,
          cardIndex,
          timeframeLabel,
        );
        if (card) {
          return card;
        }
      }
      return null;
    };

    const cards: DailyCandleCard[] = [];
    const BATCH_SIZE = 6;

    for (let offset = 0; offset < sortedCandidates.length && cards.length < 5; offset += BATCH_SIZE) {
      const batch = sortedCandidates.slice(offset, offset + BATCH_SIZE);
      const batchSettled = await Promise.allSettled(
        batch.map(async (candidate) => {
          const hourlyCandles = await fetchWithFallback(candidate, 'hour', 48);
          return { candidate, hourlyCandles };
        }),
      );

      for (const res of batchSettled) {
        if (cards.length >= 5) break;
        if (res.status === 'rejected') {
          if (res.reason instanceof RateLimitError) {
            sawRateLimit = true;
          }
          continue;
        }

        const { candidate, hourlyCandles } = res.value;
        const cardIndex = cards.length;
        let card = pickDailyCardFromOhlcv(candidate, hourlyCandles, cardIndex);

        if (!card) {
          try {
            const dailyCandles = await fetchWithFallback(candidate, 'day', 30);
            card = pickDailyCardFromOhlcv(candidate, dailyCandles, cardIndex, '30d History');
          } catch (err) {
            if (err instanceof RateLimitError) {
              sawRateLimit = true;
            }
          }
        }

        if (card && isTrainableCandleCard(card)) {
          cards.push(card);
        }
      }
    }

    if (cards.length < 5) {
      if (sawRateLimit) {
        throw new RateLimitError(
          3,
          'CoinGecko/GeckoTerminal rate limit prevented building 5 daily candle cards',
        );
      }
      throw new AppError(
        503,
        'UPSTREAM_UNAVAILABLE',
        `Unable to build 5 live daily candle cards (built ${cards.length})`,
      );
    }

    const response: DailyChallengeResponse = {
      dateKey,
      challengeNumber,
      cards,
      updatedAt: new Date(nowMs).toISOString(),
    };

    await cacheSetWithStale(
      cacheKey,
      response,
      CACHE_TTLS.HINDSIGHT_DAILY_SEC,
      env.TAPCHECK_KV,
      nowMs,
    );

    return response;
  } catch (err) {
    const stale = await cacheGetStale<DailyChallengeResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return { ...stale, stale: true };
    }
    throw err;
  }
}

interface EndlessCachedDeck {
  deckId: string;
  cards: DailyCandleCard[];
  updatedAt: string;
}

function buildCardFromCandles(
  candidate: DailyPoolCandidate,
  candles: readonly OhlcvCandle[],
  dateKey: string,
  suffix: string | null,
  cardIndex: number,
  timeframeLabel?: string,
): DailyCandleCard | null {
  if (!Number.isFinite(candidate.liquidityUsd) || candidate.liquidityUsd < MIN_TRAIN_LIQUIDITY_USD) {
    return null;
  }
  const split = splitCandlesForReveal(candles);
  if (!split || !isTrainableOhlcv(candles, split)) {
    return null;
  }
  const quick = classifyRadarQuickStatus({
    liquidityUsd: candidate.liquidityUsd,
    poolAgeHours: candidate.poolAgeHours,
    priceChange24hPct: candidate.priceChange24hPct,
  });
  const card: DailyCandleCard = {
    id: suffix
      ? `${dateKey}-${suffix}-${cardIndex}-${candidate.mint.slice(0, 8)}`
      : `${dateKey}-${cardIndex}-${candidate.mint.slice(0, 8)}`,
    dateKey,
    index: cardIndex,
    mint: candidate.mint,
    symbol: candidate.symbol,
    name: candidate.name,
    visibleCandles: split.visibleCandles,
    revealCandles: split.revealCandles,
    outcome: split.outcome,
    movePct: split.movePct,
    liquidityUsd: round2(candidate.liquidityUsd),
    exit1kSlippagePct: estimateExit1kSlippageFromLiquidity(candidate.liquidityUsd),
    quickRiskLabel: `${quick.quickStatus} · ${quick.quickReason}`,
    ...(timeframeLabel ? { timeframeLabel } : {}),
  };
  return isTrainableCandleCard(card) ? card : null;
}

/**
 * Serves an infinite quota-safe Endless Arena deck backed by a shared mixed-timeframe KV deck
 * (`TTL 1800s` + `:stale` `7200s`) with deterministic paginated wrap-around (`hasMore: true`).
 */
export async function getHindsightEndlessDeck(
  cursorParam: number,
  limitParam: number,
  env: Env,
  opts: HindsightServiceOptions = {},
): Promise<EndlessDeckResponse> {
  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const dateKey = new Date(nowMs).toISOString().slice(0, 10);
  const mode = resolveCoingeckoMode(env);
  const cacheKey = `hindsight:endless:v3:${mode}:${dateKey}`;

  const safeCursor = Number.isFinite(cursorParam) ? Math.max(0, Math.floor(cursorParam)) : 0;
  const safeLimit = Number.isFinite(limitParam)
    ? Math.max(1, Math.min(15, Math.floor(limitParam)))
    : 10;

  let deck: EndlessCachedDeck | null = await cacheGet<EndlessCachedDeck>(
    cacheKey,
    env.TAPCHECK_KV,
    nowMs,
  );
  let staleServed = false;

  if (!deck || deck.cards.length === 0) {
    const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
    const httpOpts = {
      fetchFn: opts.fetchFn ?? defaultFetch,
      sleepFn: opts.sleepFn ?? defaultSleep,
      randomFn: opts.randomFn ?? defaultRandom,
    };

    try {
      let sawRateLimit = false;
      const seenMints = new Set<string>();
      const candidateByMint = new Map<string, DailyPoolCandidate>();

      const collect = (settled: PromiseSettledResult<HttpResult<any>>) => {
        if (settled.status === 'fulfilled') {
          if (settled.value.ok && settled.value.data) {
            for (const cand of extractPoolCandidates(settled.value.data, nowMs, seenMints)) {
              mergeCandidate(candidateByMint, cand);
            }
          }
        } else if (settled.reason instanceof RateLimitError) {
          sawRateLimit = true;
        }
      };

      const [trendingSettled, poolsSettled, curatedSettled] = await Promise.allSettled([
        fetchJsonWithBackoff<any>(
          `${cfg.onchainBase}/networks/solana/trending_pools?include=base_token&duration=24h`,
          cfg.onchainHeaders,
          httpOpts,
        ),
        fetchJsonWithBackoff<any>(
          `${cfg.onchainBase}/networks/solana/pools?include=base_token&page=1`,
          cfg.onchainHeaders,
          httpOpts,
        ),
        fetchCuratedPoolCandidates(cfg, nowMs, httpOpts),
      ]);
      collect(trendingSettled);
      collect(poolsSettled);
      if (curatedSettled.status === 'fulfilled') {
        for (const cand of curatedSettled.value) {
          mergeCandidate(candidateByMint, cand);
        }
      } else if (curatedSettled.reason instanceof RateLimitError) {
        sawRateLimit = true;
      }

      if (candidateByMint.size < 12 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
        const gtResults = await Promise.allSettled([
          fetchJsonWithBackoff<any>(
            `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`,
            {},
            httpOpts,
          ),
          fetchJsonWithBackoff<any>(
            `${GECKOTERMINAL_BASE}/networks/solana/pools?include=base_token&page=1`,
            {},
            httpOpts,
          ),
        ]);
        gtResults.forEach(collect);
      }

      const selectedCandidates = sortTrainCandidates(
        Array.from(candidateByMint.values()),
        `endless:${dateKey}`,
      ).slice(0, 12);

      const hourlyRecent: DailyCandleCard[] = [];
      const hourlyEarlier: DailyCandleCard[] = [];
      const dailyRecent: DailyCandleCard[] = [];
      const dailyEarlier: DailyCandleCard[] = [];
      const BATCH_SIZE = 6;

      const fetchCandidateTimeframe = async (
        candidate: DailyPoolCandidate,
        timeframe: 'hour' | 'day',
        limit: number,
      ): Promise<OhlcvCandle[]> => {
        let candles = await fetchPoolOhlcv(
          candidate.poolAddress,
          timeframe,
          limit,
          candidate.isBaseToken,
          cfg.onchainBase,
          cfg.onchainHeaders,
          httpOpts,
        );
        if (candles.length < 12 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
          candles = await fetchPoolOhlcv(
            candidate.poolAddress,
            timeframe,
            limit,
            candidate.isBaseToken,
            GECKOTERMINAL_BASE,
            {},
            httpOpts,
          );
        }
        return candles;
      };

      for (let offset = 0; offset < selectedCandidates.length; offset += BATCH_SIZE) {
        const batch = selectedCandidates.slice(offset, offset + BATCH_SIZE);
        const batchRes = await Promise.all(
          batch.map(async (candidate) => {
            const [hourlySettled, dailySettled] = await Promise.allSettled([
              fetchCandidateTimeframe(candidate, 'hour', 48),
              fetchCandidateTimeframe(candidate, 'day', 30),
            ]);
            if (hourlySettled.status === 'rejected' && hourlySettled.reason instanceof RateLimitError) {
              sawRateLimit = true;
            }
            if (dailySettled.status === 'rejected' && dailySettled.reason instanceof RateLimitError) {
              sawRateLimit = true;
            }
            return {
              candidate,
              hourlyCandles: hourlySettled.status === 'fulfilled' ? hourlySettled.value : [],
              dailyCandles: dailySettled.status === 'fulfilled' ? dailySettled.value : [],
            };
          }),
        );

        for (const { candidate, hourlyCandles, dailyCandles } of batchRes) {
          if (hourlyCandles.length >= 24) {
            const half = Math.floor(hourlyCandles.length / 2);
            const firstHalf = hourlyCandles.slice(0, half);
            const secondHalf = hourlyCandles.slice(half);
            const cardA = buildCardFromCandles(
              candidate,
              secondHalf,
              dateKey,
              'h2',
              hourlyRecent.length,
              'Recent 1h',
            );
            const cardB = buildCardFromCandles(
              candidate,
              firstHalf,
              dateKey,
              'h1',
              hourlyEarlier.length,
              'Recent 1h',
            );
            if (cardA) hourlyRecent.push(cardA);
            if (cardB) hourlyEarlier.push(cardB);
            if (!cardA && !cardB) {
              const single = buildCardFromCandles(
                candidate,
                hourlyCandles,
                dateKey,
                'h0',
                hourlyRecent.length,
                'Recent 1h',
              );
              if (single) hourlyRecent.push(single);
            }
          } else if (hourlyCandles.length >= 12) {
            const single = buildCardFromCandles(
              candidate,
              hourlyCandles,
              dateKey,
              'h0',
              hourlyRecent.length,
              'Recent 1h',
            );
            if (single) hourlyRecent.push(single);
          }

          if (dailyCandles.length >= 24) {
            const half = Math.floor(dailyCandles.length / 2);
            const firstHalf = dailyCandles.slice(0, half);
            const secondHalf = dailyCandles.slice(half);
            const cardA = buildCardFromCandles(
              candidate,
              secondHalf,
              dateKey,
              'd2',
              dailyRecent.length,
              '30d History',
            );
            const cardB = buildCardFromCandles(
              candidate,
              firstHalf,
              dateKey,
              'd1',
              dailyEarlier.length,
              '30d History',
            );
            if (cardA) dailyRecent.push(cardA);
            if (cardB) dailyEarlier.push(cardB);
            if (!cardA && !cardB) {
              const single = buildCardFromCandles(
                candidate,
                dailyCandles,
                dateKey,
                'd0',
                dailyRecent.length,
                '30d History',
              );
              if (single) dailyRecent.push(single);
            }
          } else if (dailyCandles.length >= 12) {
            const single = buildCardFromCandles(
              candidate,
              dailyCandles,
              dateKey,
              'd0',
              dailyRecent.length,
              '30d History',
            );
            if (single) dailyRecent.push(single);
          }
        }
      }

      const rotateCards = (arr: DailyCandleCard[]): DailyCandleCard[] => {
        if (arr.length <= 1) return arr;
        const shift = Math.max(1, Math.floor(arr.length / 2));
        return [...arr.slice(shift), ...arr.slice(0, shift)];
      };
      const interleaveCards = (a: DailyCandleCard[], b: DailyCandleCard[]): DailyCandleCard[] => {
        const out: DailyCandleCard[] = [];
        const maxLen = Math.max(a.length, b.length);
        for (let i = 0; i < maxLen; i += 1) {
          if (i < a.length) out.push(a[i]);
          if (i < b.length) out.push(b[i]);
        }
        return out;
      };

      const recentMixed = interleaveCards(hourlyRecent, rotateCards(dailyRecent));
      const earlierMixed = interleaveCards(hourlyEarlier, rotateCards(dailyEarlier));
      const builtCards = [...recentMixed, ...earlierMixed]
        .filter(isTrainableCandleCard)
        .slice(0, 40);
      if (builtCards.length < 5) {
        if (sawRateLimit) {
          throw new RateLimitError(
            3,
            'CoinGecko/GeckoTerminal rate limit prevented building the Endless deck',
          );
        }
        throw new AppError(
          503,
          'UPSTREAM_UNAVAILABLE',
          `Unable to build Endless deck (built ${builtCards.length} valid cards)`,
        );
      }

      deck = {
        deckId: `endless-${dateKey}-${builtCards.length}`,
        cards: builtCards,
        updatedAt: new Date(nowMs).toISOString(),
      };

      await cacheSetWithStale(
        cacheKey,
        deck,
        CACHE_TTLS.HINDSIGHT_ENDLESS_SEC,
        env.TAPCHECK_KV,
        nowMs,
        CACHE_TTLS.HINDSIGHT_ENDLESS_STALE_SEC,
      );
    } catch (err) {
      const stale = await cacheGetStale<EndlessCachedDeck>(cacheKey, env.TAPCHECK_KV, nowMs);
      if (stale && stale.cards.length > 0) {
        deck = stale;
        staleServed = true;
      } else {
        throw err;
      }
    }
  }

  const totalDeckSize = deck.cards.length;
  const pageCards: DailyCandleCard[] = [];
  for (let i = 0; i < safeLimit; i += 1) {
    const absPos = safeCursor + i;
    const cycle = Math.floor(absPos / totalDeckSize);
    const slot = (absPos + cycle * 7) % totalDeckSize;
    const baseCard = deck.cards[slot];
    pageCards.push({
      ...baseCard,
      id: `${baseCard.id}-c${cycle}-p${absPos}`,
      index: absPos,
    });
  }

  return {
    deckId: deck.deckId,
    cursor: safeCursor,
    nextCursor: safeCursor + pageCards.length,
    hasMore: true,
    totalDeckSize,
    cards: pageCards,
    updatedAt: deck.updatedAt,
    ...(staleServed ? { stale: true } : {}),
  };
}
