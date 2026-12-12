import {
  CLASSIC_RADAR_TOKENS,
  SAMPLE_MINTS,
  classifyRadarQuickStatus,
  computePocketRiskScore,
  isValidSolanaAddress,
  runEnsembleExitForecast,
  runTokenCausalProof,
  type DexFlowSummary,
  type EnsembleExitForecast,
  type ExitReality,
  type HolderChartPoint,
  type HolderItem,
  type MarketRegimeLabel,
  type MarketRegimeSummary,
  type OhlcvCandle,
  type PoolSummary,
  type ProBoostersSummary,
  type RadarBucket,
  type RadarResponse,
  type RadarSource,
  type RadarTokenItem,
  type RugCheckSummary,
  type TokenAuditResponse,
  type TokenCausalProof,
  type TokenMetadata,
  type TokenSearchItem,
  type TokenSearchResponse,
  type TradeItem,
  type WalletBalanceItem,
  type WalletRiskFlag,
  type WalletShieldResponse,
  type WalletTradeItem,
} from '@tapcheck/shared';
import {
  AppError,
  RateLimitError,
  RpcUnavailableError,
  resolveCoingeckoMode,
  type CoingeckoMode,
  type Env,
} from '../types';
import { CACHE_TTLS, cacheGet, cacheGetStale, cacheSet, cacheSetWithStale } from './cache';
import { fetchBirdeyeBooster } from './birdeye';
import { fetchCryptoPanicAlerts } from './cryptopanic';
import { fetchDexScreenerFlow } from './dexscreener';
import { computeExitRealityMultiSize } from './jupiter';
import { getMintOnchainStatus, getSolBalance } from './rpc';
import { fetchRugCheckSummary } from './rugcheck';
import { fetchSolscanWhaleVelocity } from './solscan';

export const CG_PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
export const CG_PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
export const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 5500;

const RETRY_DELAYS_MS = [300, 900, 2100] as const;
const MAX_RETRY_DELAY_MS = 3000;

export interface CoingeckoServiceOptions {
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  nowFn?: () => number;
  timeoutMs?: number;
  spreadLookupFn?: (
    mint: string,
    coingeckoPriceUsd: number | null,
    decimals: number | null,
    env: Env,
    fetchFn: typeof fetch,
  ) => Promise<{
    available: boolean;
    deviationBps: number | null;
    jupiterImpliedPriceUsd: number | null;
  }>;
  exitRealityLookupFn?: (
    mint: string,
    coingeckoPriceUsd: number | null,
    decimals: number | null,
    env: Env,
    fetchFn: typeof fetch,
  ) => Promise<ExitReality>;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));
const defaultRandom = (): number => Math.random();

export function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

export interface HttpResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
}

export async function fetchJsonWithBackoff<T>(
  url: string,
  headers: Record<string, string>,
  opts: Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>> & {
    timeoutMs?: number;
  },
): Promise<HttpResult<T>> {
  const callFetch = opts.fetchFn;
  const callSleep = opts.sleepFn;
  const callRandom = opts.randomFn;
  const timeoutMs = Math.max(1, opts.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS);

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    const canUseAbortTimeout =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
    const fallbackController = canUseAbortTimeout ? null : new AbortController();
    const signal = canUseAbortTimeout
      ? AbortSignal.timeout(timeoutMs)
      : fallbackController?.signal;
    const fallbackTimer = fallbackController
      ? globalThis.setTimeout(() => fallbackController.abort(), timeoutMs)
      : null;

    let response: Response;
    try {
      response = await callFetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Hindsight-Proxy/5.0',
          ...headers,
        },
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (fallbackTimer !== null) {
        globalThis.clearTimeout(fallbackTimer);
      }
      const isTimeoutAbort =
        Boolean(signal?.aborted) ||
        (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'));
      if (!isTimeoutAbort && attempt < RETRY_DELAYS_MS.length) {
        const base = RETRY_DELAYS_MS[attempt];
        const jitter = 0.85 + callRandom() * 0.3;
        await callSleep(Math.min(MAX_RETRY_DELAY_MS, Math.round(base * jitter)));
        continue;
      }
      throw new AppError(
        502,
        'UPSTREAM_UNREACHABLE',
        `CoinGecko/GeckoTerminal request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (fallbackTimer !== null) {
      globalThis.clearTimeout(fallbackTimer);
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
      if (attempt < RETRY_DELAYS_MS.length) {
        const base = RETRY_DELAYS_MS[attempt];
        const jitter = 0.85 + callRandom() * 0.3;
        const backoffMs = Math.round(base * jitter);
        const delay = Math.min(MAX_RETRY_DELAY_MS, Math.max(retryAfterMs ?? 0, backoffMs));
        await callSleep(Math.max(1, delay));
        continue;
      }
      const retryAfterSeconds = Math.max(1, Math.ceil((retryAfterMs ?? MAX_RETRY_DELAY_MS) / 1000));
      throw new RateLimitError(
        retryAfterSeconds,
        'CoinGecko/GeckoTerminal rate limit exceeded after retries',
      );
    }

    if (!response.ok) {
      return { ok: false, status: response.status, data: null };
    }

    try {
      const json = (await response.json()) as T;
      return { ok: true, status: response.status, data: json };
    } catch {
      return { ok: false, status: 502, data: null };
    }
  }

  throw new RateLimitError(3);
}

export function getRequestConfig(mode: CoingeckoMode, apiKey?: string) {
  const trimmedKey = apiKey?.trim() ?? '';
  if (mode === 'pro_analyst') {
    return {
      onchainBase: `${CG_PRO_BASE}/onchain`,
      standardBase: CG_PRO_BASE,
      onchainHeaders: { 'x-cg-pro-api-key': trimmedKey } as Record<string, string>,
      standardHeaders: { 'x-cg-pro-api-key': trimmedKey } as Record<string, string>,
      dataSource: 'coingecko_pro' as const,
    };
  }
  if (mode === 'demo_fallback') {
    return {
      onchainBase: GECKOTERMINAL_BASE,
      standardBase: CG_PUBLIC_BASE,
      onchainHeaders: {} as Record<string, string>,
      standardHeaders: { 'x-cg-demo-api-key': trimmedKey } as Record<string, string>,
      dataSource: 'coingecko_demo' as const,
    };
  }
  return {
    onchainBase: GECKOTERMINAL_BASE,
    standardBase: CG_PUBLIC_BASE,
    onchainHeaders: {} as Record<string, string>,
    standardHeaders: {} as Record<string, string>,
    dataSource: 'geckoterminal_public' as const,
  };
}

export function extractAddressFromRelationshipId(id: string | undefined): string | null {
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

function mapPoolSummary(raw: any, targetMint: string, nowMs: number): PoolSummary | null {
  const attrs = raw?.attributes;
  if (!attrs) return null;
  const address = typeof attrs.address === 'string'
    ? attrs.address
    : extractAddressFromRelationshipId(raw?.id) ?? '';
  if (!address) return null;

  const baseAddr = extractAddressFromRelationshipId(raw?.relationships?.base_token?.data?.id);
  const quoteAddr = extractAddressFromRelationshipId(raw?.relationships?.quote_token?.data?.id);
  const dexId = raw?.relationships?.dex?.data?.id ?? attrs.dex_id ?? null;

  const createdAt = typeof attrs.pool_created_at === 'string' ? attrs.pool_created_at : null;
  let poolAgeHours: number | null = null;
  if (createdAt) {
    const createdMs = Date.parse(createdAt);
    if (Number.isFinite(createdMs)) {
      poolAgeHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
    }
  }

  const isQuoteTarget = quoteAddr === targetMint && baseAddr !== targetMint;
  const priceUsd = isQuoteTarget
    ? toFiniteNumber(attrs.quote_token_price_usd ?? attrs.token_price_usd)
    : toFiniteNumber(attrs.base_token_price_usd ?? attrs.token_price_usd);

  const h1 = attrs.transactions?.h1;
  return {
    address,
    name: typeof attrs.name === 'string' ? attrs.name : 'Solana Pool',
    dexId: typeof dexId === 'string' ? dexId : null,
    reserveUsd: toFiniteNumber(attrs.reserve_in_usd),
    volume24hUsd: toFiniteNumber(attrs.volume_usd?.h24),
    priceUsd,
    priceChange24hPct: toFiniteNumber(attrs.price_change_percentage?.h24),
    createdAt,
    poolAgeHours,
    h1Buys: toFiniteNumber(h1?.buys),
    h1Sells: toFiniteNumber(h1?.sells),
    baseTokenAddress: baseAddr,
    quoteTokenAddress: quoteAddr,
  };
}

function computePoolBuyShare(buys: number | null, sells: number | null): number | null {
  if (buys === null || sells === null) return null;
  const total = buys + sells;
  if (total <= 0) return null;
  return Number((buys / total).toFixed(4));
}

function computePoolSellShare(buys: number | null, sells: number | null): number | null {
  if (buys === null || sells === null) return null;
  const total = buys + sells;
  if (total <= 0) return null;
  return sells / total;
}

/**
 * Builds a DexFlowSummary from CoinGecko Pro / GeckoTerminal raw pool transaction windows
 * (`m5`, `h1`, `h6`, `h24`) and reserve liquidity when DexScreener is rate-limited or unavailable.
 */
export function buildCoinGeckoDexFlowFallback(
  rawPools: readonly any[],
  pools: readonly PoolSummary[],
): DexFlowSummary | null {
  if (!Array.isArray(rawPools) || rawPools.length === 0) {
    return null;
  }

  const seenAddresses = new Set<string>();
  let crossPoolLiquidityUsd = 0;
  let hasLiquidity = false;
  let bestPrimaryAddress: string | null = null;
  let bestReserve = -1;
  let bestVolume24h = -1;

  const totals = {
    m5: { hasData: false, buys: 0, sells: 0 },
    h1: { hasData: false, buys: 0, sells: 0 },
    h6: { hasData: false, buys: 0, sells: 0 },
    h24: { hasData: false, buys: 0, sells: 0 },
  };
  const windows = ['m5', 'h1', 'h6', 'h24'] as const;

  for (const raw of rawPools) {
    const attrs = raw?.attributes;
    if (!attrs || typeof attrs !== 'object') continue;

    const rawAddress =
      typeof attrs.address === 'string'
        ? attrs.address.trim()
        : (extractAddressFromRelationshipId(raw?.id) ?? '');
    if (rawAddress) {
      if (seenAddresses.has(rawAddress)) continue;
      seenAddresses.add(rawAddress);
    }

    const reserve = toFiniteNumber(attrs.reserve_in_usd);
    if (reserve !== null && reserve >= 0) {
      crossPoolLiquidityUsd += reserve;
      hasLiquidity = true;
    }

    const vol24 = toFiniteNumber(attrs.volume_usd?.h24) ?? 0;
    const poolReserve = reserve ?? 0;
    if (
      rawAddress &&
      (poolReserve > bestReserve || (poolReserve === bestReserve && vol24 > bestVolume24h))
    ) {
      bestReserve = poolReserve;
      bestVolume24h = vol24;
      bestPrimaryAddress = rawAddress;
    }

    const txns = attrs.transactions;
    if (!txns || typeof txns !== 'object') continue;

    for (const win of windows) {
      const entry = txns[win];
      if (!entry || typeof entry !== 'object') continue;
      const b = toFiniteNumber(entry.buys);
      const s = toFiniteNumber(entry.sells);
      if (b === null && s === null) continue;
      totals[win].hasData = true;
      totals[win].buys += Math.max(0, b ?? 0);
      totals[win].sells += Math.max(0, s ?? 0);
    }
  }

  if (!totals.m5.hasData && !totals.h1.hasData && !totals.h6.hasData && !totals.h24.hasData) {
    return null;
  }

  const buys5m = totals.m5.hasData ? totals.m5.buys : null;
  const sells5m = totals.m5.hasData ? totals.m5.sells : null;
  const buys1h = totals.h1.hasData ? totals.h1.buys : null;
  const sells1h = totals.h1.hasData ? totals.h1.sells : null;
  const buys6h = totals.h6.hasData ? totals.h6.buys : null;
  const sells6h = totals.h6.hasData ? totals.h6.sells : null;
  const buys24h = totals.h24.hasData ? totals.h24.buys : null;
  const sells24h = totals.h24.hasData ? totals.h24.sells : null;

  const sellShare5m = computePoolSellShare(buys5m, sells5m);
  const sellShare1h = computePoolSellShare(buys1h, sells1h);
  const sellAccel5mVs1h =
    sellShare5m !== null && sellShare1h !== null
      ? Number((sellShare5m - sellShare1h).toFixed(4))
      : null;

  return {
    available: true,
    crossPoolLiquidityUsd: hasLiquidity ? Number(crossPoolLiquidityUsd.toFixed(2)) : null,
    buys5m,
    sells5m,
    buys1h,
    sells1h,
    buys6h,
    sells6h,
    buys24h,
    sells24h,
    buySellRatio5m: computePoolBuyShare(buys5m, sells5m),
    buySellRatio1h: computePoolBuyShare(buys1h, sells1h),
    buySellRatio6h: computePoolBuyShare(buys6h, sells6h),
    buySellRatio24h: computePoolBuyShare(buys24h, sells24h),
    sellAccel5mVs1h,
    paidBoostCount: 0,
    paidPromotionFlag: false,
    primaryPairAddress: pools[0]?.address ?? bestPrimaryAddress ?? null,
  };
}

function mapTokenMetadata(raw: any, primaryPool: PoolSummary | null): TokenMetadata | null {
  const attrs = raw?.data?.attributes;
  if (!attrs) return null;
  return {
    name: typeof attrs.name === 'string' ? attrs.name : null,
    symbol: typeof attrs.symbol === 'string' ? attrs.symbol : null,
    decimals: typeof attrs.decimals === 'number' ? attrs.decimals : null,
    imageUrl: typeof attrs.image_url === 'string' ? attrs.image_url : null,
    priceUsd: toFiniteNumber(attrs.price_usd) ?? primaryPool?.priceUsd ?? null,
    fdvUsd: toFiniteNumber(attrs.fdv_usd),
    marketCapUsd: toFiniteNumber(attrs.market_cap_usd),
    volume24hUsd: toFiniteNumber(attrs.volume_usd?.h24) ?? primaryPool?.volume24hUsd ?? null,
    priceChange24hPct:
      toFiniteNumber(attrs.price_change_percentage?.h24) ?? primaryPool?.priceChange24hPct ?? null,
    coingeckoCoinId: typeof attrs.coingecko_coin_id === 'string' ? attrs.coingecko_coin_id : null,
  };
}

function parseAuthorityFlag(val: unknown): boolean | null {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'yes' || lower === 'true' || lower === 'active') return true;
    if (lower === 'no' || lower === 'false' || lower === 'revoked') return false;
  }
  return null;
}

function mapAnalystReason(status: number, mode: CoingeckoMode): string {
  if (status === 401 || status === 403) {
    return 'ANALYST_PLAN_REQUIRED';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  if (status >= 500) {
    return 'UPSTREAM_UNAVAILABLE';
  }
  if (mode === 'demo_fallback') {
    return 'ANALYST_PLAN_REQUIRED';
  }
  if (mode === 'keyless_fallback') {
    return 'UNSUPPORTED_IN_KEYLESS_MODE';
  }
  return 'DATA_UNAVAILABLE';
}

function degradeOptionalError(err: unknown): HttpResult<any> {
  if (err instanceof RateLimitError) {
    return { ok: false, status: 429, data: null };
  }
  if (err instanceof AppError) {
    return { ok: false, status: err.status, data: null };
  }
  return { ok: false, status: 502, data: null };
}

export interface TokenMarketSnapshot {
  priceUsd: number | null;
  decimals: number | null;
  symbol: string | null;
}

export async function getCoinGeckoTokenMarketSnapshot(
  mint: string,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<TokenMarketSnapshot> {
  if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) {
    return {
      priceUsd: 1.0,
      decimals: 6,
      symbol: mint === SAMPLE_MINTS.USDC ? 'USDC' : 'USDT',
    };
  }

  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };
  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const cacheKey = `cg_snapshot:${mode}:${mint}`;

  const cached = await cacheGet<TokenMarketSnapshot>(cacheKey, env.TAPCHECK_KV);
  if (cached) return cached;

  let priceUsd: number | null = null;
  let decimals: number | null = mint === SAMPLE_MINTS.SOL ? 9 : null;
  let symbol: string | null = mint === SAMPLE_MINTS.SOL ? 'SOL' : null;

  let rateLimitErr: RateLimitError | null = null;
  try {
    const tokenRes = await fetchJsonWithBackoff<any>(
      `${cfg.onchainBase}/networks/solana/tokens/${mint}`,
      cfg.onchainHeaders,
      httpOpts,
    );

    if (tokenRes.ok && tokenRes.data?.data?.attributes) {
      const attrs = tokenRes.data.data.attributes;
      priceUsd = toFiniteNumber(attrs.price_usd);
      if (typeof attrs.decimals === 'number') decimals = attrs.decimals;
      if (typeof attrs.symbol === 'string') symbol = attrs.symbol;
    }
  } catch (err) {
    if (err instanceof RateLimitError) {
      rateLimitErr = err;
    } else {
      throw err;
    }
  }

  if (priceUsd === null) {
    try {
      const simpleRes = await fetchJsonWithBackoff<Record<string, { usd?: number }>>(
        `${cfg.standardBase}/simple/token_price/solana?contract_addresses=${mint}&vs_currencies=usd`,
        cfg.standardHeaders,
        httpOpts,
      );
      if (simpleRes.ok && simpleRes.data?.[mint]?.usd !== undefined) {
        priceUsd = toFiniteNumber(simpleRes.data[mint].usd);
      }
    } catch (err) {
      if (err instanceof RateLimitError && rateLimitErr) {
        throw err;
      }
      if (!(err instanceof RateLimitError)) {
        throw err;
      }
    }
  }

  if (priceUsd === null && rateLimitErr) {
    throw rateLimitErr;
  }

  const snapshot = { priceUsd, decimals, symbol };
  if (priceUsd !== null || decimals !== null) {
    await cacheSet(cacheKey, snapshot, CACHE_TTLS.TOKEN_AUDIT_SEC, env.TAPCHECK_KV);
  }
  return snapshot;
}

type HttpOptions = Required<Pick<CoingeckoServiceOptions, 'fetchFn' | 'sleepFn' | 'randomFn'>> & {
  timeoutMs?: number;
};
type RequestConfig = ReturnType<typeof getRequestConfig>;

function parseOhlcvCandles(data: unknown): OhlcvCandle[] {
  const list = (data as { data?: { attributes?: { ohlcv_list?: unknown } } })?.data?.attributes
    ?.ohlcv_list;
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .filter((row: unknown): row is unknown[] => Array.isArray(row) && row.length >= 6)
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

function marketChartPricesToHourlyOhlcv(prices: unknown): OhlcvCandle[] {
  if (!Array.isArray(prices)) {
    return [];
  }
  const points: Array<{ tsMs: number; price: number }> = [];
  for (const row of prices) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const tsMs = toFiniteNumber(row[0]);
    const price = toFiniteNumber(row[1]);
    if (tsMs !== null && tsMs >= 0 && price !== null && price > 0) {
      points.push({ tsMs, price });
    }
  }
  if (points.length === 0) {
    return [];
  }
  points.sort((a, b) => a.tsMs - b.tsMs);

  const buckets = new Map<number, { open: number; high: number; low: number; close: number }>();
  for (const pt of points) {
    const bucketSec = Math.floor(pt.tsMs / 3_600_000) * 3600;
    const existing = buckets.get(bucketSec);
    if (!existing) {
      buckets.set(bucketSec, { open: pt.price, high: pt.price, low: pt.price, close: pt.price });
    } else {
      existing.high = Math.max(existing.high, pt.price);
      existing.low = Math.min(existing.low, pt.price);
      existing.close = pt.price;
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timestamp, b]) => ({
      timestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: 0,
    }));
}

async function fetchPoolHourlyOhlcv(
  baseUrl: string,
  headers: Record<string, string>,
  poolAddress: string,
  tokenQuery: string,
  httpOpts: HttpOptions,
  limit = 168,
): Promise<OhlcvCandle[]> {
  try {
    const res = await fetchJsonWithBackoff<any>(
      `${baseUrl}/networks/solana/pools/${poolAddress}/ohlcv/hour?limit=${limit}${tokenQuery}`,
      headers,
      httpOpts,
    );
    return res.ok ? parseOhlcvCandles(res.data) : [];
  } catch {
    return [];
  }
}

async function fetchPoolDailyOhlcv(
  baseUrl: string,
  headers: Record<string, string>,
  poolAddress: string,
  tokenQuery: string,
  httpOpts: HttpOptions,
  limit = 90,
): Promise<OhlcvCandle[]> {
  try {
    const res = await fetchJsonWithBackoff<any>(
      `${baseUrl}/networks/solana/pools/${poolAddress}/ohlcv/day?limit=${limit}${tokenQuery}`,
      headers,
      httpOpts,
    );
    return res.ok ? parseOhlcvCandles(res.data) : [];
  } catch {
    return [];
  }
}

async function fetchTokenDailyOhlcv(
  mint: string,
  pools: readonly PoolSummary[],
  cfg: RequestConfig,
  httpOpts: HttpOptions,
): Promise<OhlcvCandle[]> {
  let bestCandles: OhlcvCandle[] = [];

  for (const pool of pools.slice(0, 2)) {
    const tokenQuery =
      pool.quoteTokenAddress === mint && pool.baseTokenAddress !== mint ? '&token=quote' : '';

    let candles = await fetchPoolDailyOhlcv(
      cfg.onchainBase,
      cfg.onchainHeaders,
      pool.address,
      tokenQuery,
      httpOpts,
      90,
    );

    if (candles.length === 0 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
      candles = await fetchPoolDailyOhlcv(
        GECKOTERMINAL_BASE,
        {},
        pool.address,
        tokenQuery,
        httpOpts,
        90,
      );
    }

    if (candles.length > bestCandles.length) {
      bestCandles = candles;
    }
    if (bestCandles.length >= 14) {
      return bestCandles;
    }
  }

  return bestCandles;
}

export interface MarketRegimeResult extends MarketRegimeSummary {
  solHourlyCandles: OhlcvCandle[];
}

function computeHourlyReturnPct(candles: readonly OhlcvCandle[], hoursBack: number): number | null {
  if (candles.length < 2) return null;
  const last = candles[candles.length - 1];
  const refIdx = candles.length - 1 - hoursBack;
  const ref = refIdx >= 0 ? candles[refIdx] : candles[0];
  if (!ref || ref.close <= 0 || last.close <= 0) return null;
  return Number((((last.close - ref.close) / ref.close) * 100).toFixed(2));
}

function computeHourlyVolatility24hPct(candles: readonly OhlcvCandle[]): number | null {
  const window = candles.slice(-25);
  if (window.length < 3) return null;
  const rets: number[] = [];
  for (let i = 1; i < window.length; i += 1) {
    const prev = window[i - 1].close;
    const curr = window[i].close;
    if (prev > 0 && curr > 0) {
      rets.push((curr - prev) / prev);
    }
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((acc, r) => acc + r, 0) / rets.length;
  const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / rets.length;
  const vol24hPct = Math.sqrt(variance) * Math.sqrt(24) * 100;
  return Number.isFinite(vol24hPct) ? Number(vol24hPct.toFixed(2)) : null;
}

function classifyMarketRegime(params: {
  solReturn4hPct: number | null;
  solReturn24hPct: number | null;
  solVolatility24hPct: number | null;
  btcReturn24hPct: number | null;
}): MarketRegimeLabel {
  const { solReturn4hPct, solReturn24hPct, solVolatility24hPct, btcReturn24hPct } = params;
  if (
    (solReturn24hPct !== null && solReturn24hPct <= -5) ||
    (btcReturn24hPct !== null && btcReturn24hPct <= -4) ||
    (solReturn4hPct !== null && solReturn4hPct <= -3) ||
    (solVolatility24hPct !== null && solVolatility24hPct >= 12)
  ) {
    return 'RISK_OFF';
  }
  if (
    solReturn24hPct !== null &&
    solReturn24hPct >= 3 &&
    (btcReturn24hPct === null || btcReturn24hPct >= 1) &&
    (solReturn4hPct === null || solReturn4hPct >= -1)
  ) {
    return 'RISK_ON';
  }
  return 'NEUTRAL';
}

/**
 * Computes SOL + BTC 48h market regime cached 60s in KV, with solHourlyCandles for relative return channel ch5.
 * Degrades gracefully when SOL or BTC endpoints are unavailable.
 */
export async function getMarketRegime(
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<MarketRegimeResult> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const mode = resolveCoingeckoMode(env);
  const cacheKey = `market_regime:v1:${mode}`;
  const cached = await cacheGet<MarketRegimeResult>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };

  const fetchSolHourly = async (): Promise<OhlcvCandle[]> => {
    try {
      let poolsRes = await fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/tokens/${SAMPLE_MINTS.SOL}/pools?page=1`,
        cfg.onchainHeaders,
        httpOpts,
      ).catch(() => ({ ok: false, status: 500, data: null }));

      if ((!poolsRes.ok || !Array.isArray(poolsRes.data?.data)) && cfg.onchainBase !== GECKOTERMINAL_BASE) {
        poolsRes = await fetchJsonWithBackoff<any>(
          `${GECKOTERMINAL_BASE}/networks/solana/tokens/${SAMPLE_MINTS.SOL}/pools?page=1`,
          {},
          httpOpts,
        ).catch(() => ({ ok: false, status: 500, data: null }));
      }

      const rawPools = Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [];
      const pools = rawPools
        .map((p: any) => mapPoolSummary(p, SAMPLE_MINTS.SOL, nowMs))
        .filter((p: PoolSummary | null): p is PoolSummary => p !== null)
        .sort((a: PoolSummary, b: PoolSummary) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));

      for (const pool of pools.slice(0, 2)) {
        const tokenQuery =
          pool.quoteTokenAddress === SAMPLE_MINTS.SOL && pool.baseTokenAddress !== SAMPLE_MINTS.SOL
            ? '&token=quote'
            : '';
        let candles = await fetchPoolHourlyOhlcv(
          cfg.onchainBase,
          cfg.onchainHeaders,
          pool.address,
          tokenQuery,
          httpOpts,
          48,
        );
        if (candles.length === 0 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
          candles = await fetchPoolHourlyOhlcv(
            GECKOTERMINAL_BASE,
            {},
            pool.address,
            tokenQuery,
            httpOpts,
            48,
          );
        }
        if (candles.length >= 6) {
          return candles;
        }
      }

      // Fallback to standard /coins/solana/market_chart?days=2
      const solChartRes = await fetchJsonWithBackoff<any>(
        `${cfg.standardBase}/coins/solana/market_chart?vs_currency=usd&days=2`,
        cfg.standardHeaders,
        httpOpts,
      ).catch(() => ({ ok: false, status: 500, data: null }));
      if (solChartRes.ok) {
        return marketChartPricesToHourlyOhlcv(solChartRes.data?.prices);
      }
      return [];
    } catch {
      return [];
    }
  };

  const fetchBtcHourly = async (): Promise<OhlcvCandle[]> => {
    try {
      let btcRes = await fetchJsonWithBackoff<any>(
        `${cfg.standardBase}/coins/bitcoin/market_chart?vs_currency=usd&days=2`,
        cfg.standardHeaders,
        httpOpts,
      ).catch(() => ({ ok: false, status: 500, data: null }));

      if (!btcRes.ok && cfg.standardBase !== CG_PUBLIC_BASE) {
        btcRes = await fetchJsonWithBackoff<any>(
          `${CG_PUBLIC_BASE}/coins/bitcoin/market_chart?vs_currency=usd&days=2`,
          {},
          httpOpts,
        ).catch(() => ({ ok: false, status: 500, data: null }));
      }
      return btcRes.ok ? marketChartPricesToHourlyOhlcv(btcRes.data?.prices) : [];
    } catch {
      return [];
    }
  };

  const [solSettled, btcSettled] = await Promise.allSettled([fetchSolHourly(), fetchBtcHourly()]);
  const solHourlyCandles = solSettled.status === 'fulfilled' ? solSettled.value : [];
  const btcHourlyCandles = btcSettled.status === 'fulfilled' ? btcSettled.value : [];

  const solPriceUsd =
    solHourlyCandles.length > 0 ? solHourlyCandles[solHourlyCandles.length - 1].close : null;
  const solReturn4hPct = computeHourlyReturnPct(solHourlyCandles, 4);
  const solReturn24hPct = computeHourlyReturnPct(solHourlyCandles, 24);
  const solVolatility24hPct = computeHourlyVolatility24hPct(solHourlyCandles);

  const btcPriceUsd =
    btcHourlyCandles.length > 0 ? btcHourlyCandles[btcHourlyCandles.length - 1].close : null;
  const btcReturn24hPct = computeHourlyReturnPct(btcHourlyCandles, 24);
  const btcVolatility24hPct = computeHourlyVolatility24hPct(btcHourlyCandles);

  const regimeLabel = classifyMarketRegime({
    solReturn4hPct,
    solReturn24hPct,
    solVolatility24hPct,
    btcReturn24hPct,
  });

  const result: MarketRegimeResult = {
    solPriceUsd,
    solReturn4hPct,
    solReturn24hPct,
    solVolatility24hPct,
    btcPriceUsd,
    btcReturn24hPct,
    btcVolatility24hPct,
    regimeLabel,
    updatedAt: new Date(nowMs).toISOString(),
    solHourlyCandles,
  };

  if (solHourlyCandles.length > 0 || btcHourlyCandles.length > 0) {
    await cacheSet(cacheKey, result, CACHE_TTLS.MARKET_REGIME_SEC, env.TAPCHECK_KV, nowMs);
  }

  return result;
}

async function fetchTokenHourlyOhlcv(
  mint: string,
  pools: readonly PoolSummary[],
  tokenMeta: TokenMetadata | null,
  cfg: RequestConfig,
  httpOpts: HttpOptions,
): Promise<OhlcvCandle[]> {
  let bestCandles: OhlcvCandle[] = [];

  for (const pool of pools.slice(0, 2)) {
    const tokenQuery =
      pool.quoteTokenAddress === mint && pool.baseTokenAddress !== mint ? '&token=quote' : '';

    let candles = await fetchPoolHourlyOhlcv(
      cfg.onchainBase,
      cfg.onchainHeaders,
      pool.address,
      tokenQuery,
      httpOpts,
    );

    if (candles.length === 0 && cfg.onchainBase !== GECKOTERMINAL_BASE) {
      candles = await fetchPoolHourlyOhlcv(
        GECKOTERMINAL_BASE,
        {},
        pool.address,
        tokenQuery,
        httpOpts,
      );
    }

    if (candles.length > bestCandles.length) {
      bestCandles = candles;
    }
    if (bestCandles.length >= 6) {
      return bestCandles;
    }
  }

  const coinId = tokenMeta?.coingeckoCoinId?.trim();
  if (bestCandles.length === 0 && coinId) {
    try {
      const chartRes = await fetchJsonWithBackoff<any>(
        `${cfg.standardBase}/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=1`,
        cfg.standardHeaders,
        httpOpts,
      );
      if (chartRes.ok) {
        bestCandles = marketChartPricesToHourlyOhlcv(chartRes.data?.prices);
      }
    } catch {
      // Non-fatal: leave bestCandles empty if standard market_chart fails
    }
  }

  return bestCandles;
}

export function getTokenAuditCacheKey(mode: CoingeckoMode, mint: string): string {
  return `token_audit:v7:${mode}:${mint}`;
}

export async function getTokenAudit(
  mint: string,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<TokenAuditResponse> {
  if (!isValidSolanaAddress(mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana mint address');
  }

  const nowMs = opts.nowFn?.() ?? Date.now();
  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };

  const cacheKey = getTokenAuditCacheKey(mode, mint);
  const cachedAudit = await cacheGet<TokenAuditResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cachedAudit) {
    return { ...cachedAudit, cached: true };
  }

  try {
    const infoCacheKey = `token_info:${mode}:${mint}`;
    const cachedInfo = await cacheGet<any>(infoCacheKey, env.TAPCHECK_KV, nowMs);

    const [tokenRes, infoRes, rpcStatus] = await Promise.all([
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/tokens/${mint}?include=top_pools`,
        cfg.onchainHeaders,
        httpOpts,
      ),
      cachedInfo
        ? Promise.resolve<HttpResult<any>>({ ok: true, status: 200, data: cachedInfo })
        : fetchJsonWithBackoff<any>(
            `${cfg.onchainBase}/networks/solana/tokens/${mint}/info`,
            cfg.onchainHeaders,
            httpOpts,
          ).catch((err) => {
            if (err instanceof RateLimitError) {
              return { ok: false, status: 429, data: null } as HttpResult<any>;
            }
            throw err;
          }),
      getMintOnchainStatus(mint, env, fetchFn).catch(() => null),
    ]);

    if (infoRes.ok && infoRes.data && !cachedInfo) {
      await cacheSet(infoCacheKey, infoRes.data, CACHE_TTLS.TOKEN_INFO_SEC, env.TAPCHECK_KV, nowMs);
    }

    let rawPools: any[] = Array.isArray(tokenRes.data?.included)
      ? tokenRes.data.included.filter((item: any) => item?.type === 'pool')
      : [];

    if (rawPools.length === 0) {
      const poolsRes = await fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/tokens/${mint}/pools?page=1`,
        cfg.onchainHeaders,
        httpOpts,
      ).catch((err) => {
        if (err instanceof RateLimitError && tokenRes.ok && tokenRes.data?.data) {
          return { ok: false, status: 429, data: null } as HttpResult<any>;
        }
        throw err;
      });
      if (Array.isArray(poolsRes.data?.data)) {
        rawPools = poolsRes.data.data;
      }
    }
    const pools: PoolSummary[] = rawPools
    .map((p) => mapPoolSummary(p, mint, nowMs))
    .filter((p): p is PoolSummary => p !== null)
    .sort((a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));

  const primaryPool = pools[0] ?? null;
  let tokenMeta = mapTokenMetadata(tokenRes.data, primaryPool);

  const existsOnCoinGecko = tokenRes.ok && tokenMeta !== null;
  const existsOnChain = rpcStatus?.exists === true;

  if (!existsOnCoinGecko && pools.length === 0 && !existsOnChain) {
    throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token mint not found on Solana or CoinGecko', {
      found: false,
      pooled: false,
      mint,
    });
  }

  if (!tokenMeta && existsOnChain) {
    tokenMeta = {
      name: null,
      symbol: null,
      decimals: rpcStatus?.decimals ?? null,
      imageUrl: null,
      priceUsd: null,
      fdvUsd: null,
      marketCapUsd: null,
      volume24hUsd: null,
      priceChange24hPct: null,
      coingeckoCoinId: null,
    };
  } else if (tokenMeta && tokenMeta.decimals === null && rpcStatus?.decimals !== null && rpcStatus) {
    tokenMeta = { ...tokenMeta, decimals: rpcStatus.decimals };
  }

  // Fallback price via standard /simple/token_price/solana if token price is missing
  if (tokenMeta && tokenMeta.priceUsd === null && pools.length > 0) {
    const simpleRes = await fetchJsonWithBackoff<Record<string, { usd?: number }>>(
      `${cfg.standardBase}/simple/token_price/solana?contract_addresses=${mint}&vs_currencies=usd`,
      cfg.standardHeaders,
      httpOpts,
    ).catch(() => ({ ok: false, status: 500, data: null }));
    if (simpleRes.ok && simpleRes.data?.[mint]?.usd !== undefined) {
      tokenMeta = { ...tokenMeta, priceUsd: toFiniteNumber(simpleRes.data[mint].usd) };
    }
  }

  const warnings: string[] = [];
  const pooled = pools.length > 0;
  if (!pooled) {
    warnings.push('UNPOOLED_MINT: No active DEX pools found for this mint');
  }

  // Pool OHLCV (7d hourly + 90d daily) & recent trades (when primaryPool exists)
  let ohlcvHourly: TokenAuditResponse['ohlcvHourly'] = { available: false, candles: [] };
  let ohlcvDaily: NonNullable<TokenAuditResponse['ohlcvDaily']> = { available: false, candles: [] };
  let recentTrades: TokenAuditResponse['recentTrades'] = { available: false, trades: [] };

  const poolExtrasPromises: Promise<void>[] = [];
  if (primaryPool) {
    poolExtrasPromises.push(
      fetchTokenHourlyOhlcv(mint, pools, tokenMeta, cfg, httpOpts)
        .then((candles) => {
          ohlcvHourly = { available: candles.length > 0, candles };
        })
        .catch(() => undefined),
    );

    poolExtrasPromises.push(
      fetchTokenDailyOhlcv(mint, pools, cfg, httpOpts)
        .then((candles) => {
          ohlcvDaily = { available: candles.length > 0, candles };
        })
        .catch(() => undefined),
    );

    poolExtrasPromises.push(
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/pools/${primaryPool.address}/trades`,
        cfg.onchainHeaders,
        httpOpts,
      ).then((res) => {
        const rows = res.data?.data;
        if (res.ok && Array.isArray(rows)) {
          const trades: TradeItem[] = rows.slice(0, 25).map((item: any) => {
            const attrs = item?.attributes ?? {};
            const kindRaw = typeof attrs.kind === 'string' ? attrs.kind.toLowerCase() : '';
            const kind: TradeItem['kind'] =
              kindRaw === 'buy' ? 'buy' : kindRaw === 'sell' ? 'sell' : 'unknown';
            const priceUsd =
              kind === 'buy'
                ? toFiniteNumber(attrs.price_to_in_usd)
                : toFiniteNumber(attrs.price_from_in_usd);
            return {
              txHash: typeof attrs.tx_hash === 'string' ? attrs.tx_hash : String(item?.id ?? ''),
              kind,
              volumeUsd: toFiniteNumber(attrs.volume_in_usd),
              priceUsd,
              timestamp:
                typeof attrs.block_timestamp === 'string'
                  ? attrs.block_timestamp
                  : new Date(nowMs).toISOString(),
              maker: typeof attrs.tx_from_address === 'string' ? attrs.tx_from_address : null,
            };
          });
          recentTrades = { available: trades.length > 0, trades };
        }
      }).catch(() => undefined),
    );
  }

  // Analyst-only endpoints: top_holders and holders_chart
  let topHolders: TokenAuditResponse['topHolders'] = {
    available: false,
    top10Pct: null,
    holders: null,
    unavailableReason: mode === 'demo_fallback' ? 'ANALYST_PLAN_REQUIRED' : 'UNSUPPORTED_IN_KEYLESS_MODE',
  };

  let holdersChart: TokenAuditResponse['holdersChart'] = {
    available: false,
    points: null,
    unavailableReason: mode === 'demo_fallback' ? 'ANALYST_PLAN_REQUIRED' : 'UNSUPPORTED_IN_KEYLESS_MODE',
  };

  if (mode === 'pro_analyst') {
    poolExtrasPromises.push(
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/tokens/${mint}/top_holders?holders=10`,
        cfg.onchainHeaders,
        httpOpts,
      )
        .catch(degradeOptionalError)
        .then((res) => {
          if (!res.ok) {
            topHolders = {
              available: false,
              top10Pct: null,
              holders: null,
              unavailableReason: mapAnalystReason(res.status, mode),
            };
            return;
          }
          const rawHolders = res.data?.data?.attributes?.holders;
          if (!Array.isArray(rawHolders)) {
            topHolders = {
              available: false,
              top10Pct: null,
              holders: null,
              unavailableReason: 'DATA_UNAVAILABLE',
            };
            return;
          }
          const holders: HolderItem[] = rawHolders.slice(0, 10).map((h: any, idx: number) => ({
            rank: typeof h.rank === 'number' ? h.rank : idx + 1,
            address: typeof h.address === 'string' ? h.address : '',
            percentage: toFiniteNumber(h.percentage) ?? 0,
            balance: toFiniteNumber(h.amount),
            label: typeof h.label === 'string' ? h.label : null,
          }));
          const top10Pct =
            holders.length > 0
              ? Number(holders.reduce((sum, h) => sum + h.percentage, 0).toFixed(4))
              : null;
          topHolders = {
            available: holders.length > 0,
            top10Pct,
            holders,
          };
        }),
    );

    poolExtrasPromises.push(
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/tokens/${mint}/holders_chart?days=7`,
        cfg.onchainHeaders,
        httpOpts,
      )
        .catch(degradeOptionalError)
        .then((res) => {
          if (!res.ok) {
            holdersChart = {
              available: false,
              points: null,
              unavailableReason: mapAnalystReason(res.status, mode),
            };
            return;
          }
          const list = res.data?.data?.attributes?.token_holders_list;
          if (!Array.isArray(list)) {
            holdersChart = {
              available: false,
              points: null,
              unavailableReason: 'DATA_UNAVAILABLE',
            };
            return;
          }
          const points: HolderChartPoint[] = list
            .filter((row: unknown) => Array.isArray(row) && row.length >= 2)
            .map((row: [string, number]) => ({
              timestamp: String(row[0]),
              top10Pct: null,
              holderCount: toFiniteNumber(row[1]),
            }));
          holdersChart = {
            available: points.length > 0,
            points,
          };
        }),
    );
  }

  let jupiterSpread: TokenAuditResponse['jupiterSpread'] = {
    available: false,
    deviationBps: null,
    jupiterImpliedPriceUsd: null,
  };

  let exitReality: ExitReality = {
    available: false,
    tradeSizeUsd: 1000,
    exit1kUsd: null,
    exitSlippagePct: null,
    exitLossUsd: null,
    priceImpactPct: null,
    exit1kSlippagePct: null,
    exit5kUsd: null,
    exit5kSlippagePct: null,
    exit25kUsd: null,
    exit25kSlippagePct: null,
    liquidityCliffRatio: null,
    unavailableReason: pooled ? 'JUPITER_UNAVAILABLE' : 'UNPOOLED_MINT',
  };

  if (pooled && opts.spreadLookupFn) {
    const lookupSpread = opts.spreadLookupFn;
    poolExtrasPromises.push(
      lookupSpread(mint, tokenMeta?.priceUsd ?? null, tokenMeta?.decimals ?? null, env, fetchFn)
        .then((spread) => {
          jupiterSpread = spread;
        })
        .catch(() => undefined),
    );
  }

  if (pooled) {
    const lookupExitReality = opts.exitRealityLookupFn ?? computeExitRealityMultiSize;
    poolExtrasPromises.push(
      lookupExitReality(
        mint,
        tokenMeta?.priceUsd ?? null,
        tokenMeta?.decimals ?? null,
        env,
        fetchFn,
      )
        .then((result) => {
          exitReality = result;
        })
        .catch(() => undefined),
    );
  }

  let marketRegimeResult: MarketRegimeResult = {
    solPriceUsd: null,
    solReturn4hPct: null,
    solReturn24hPct: null,
    solVolatility24hPct: null,
    btcPriceUsd: null,
    btcReturn24hPct: null,
    btcVolatility24hPct: null,
    regimeLabel: 'NEUTRAL',
    updatedAt: new Date(nowMs).toISOString(),
    solHourlyCandles: [],
  };

  let rugCheck: RugCheckSummary = {
    available: false,
    mint,
    rugScore: null,
    rugScoreNormalized: null,
    lpLockedPct: null,
    lpBurned: null,
    mintAuthorityActive: null,
    freezeAuthorityActive: null,
    insiderRiskFlag: false,
    criticalRiskFlag: false,
    topRiskFlags: [],
    unavailableReason: 'UPSTREAM_UNAVAILABLE',
  };

  let dexFlow: DexFlowSummary = {
    available: false,
    crossPoolLiquidityUsd: null,
    buys5m: null,
    sells5m: null,
    buys1h: null,
    sells1h: null,
    buys6h: null,
    sells6h: null,
    buys24h: null,
    sells24h: null,
    buySellRatio5m: null,
    buySellRatio1h: null,
    buySellRatio6h: null,
    buySellRatio24h: null,
    sellAccel5mVs1h: null,
    paidBoostCount: 0,
    paidPromotionFlag: false,
    primaryPairAddress: null,
    unavailableReason: 'UPSTREAM_UNAVAILABLE',
  };

  const proBoosters: ProBoostersSummary = {
    birdeye: { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' },
    solscan: { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' },
    cryptopanic: { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' },
  };

  const connectorOpts = { fetchFn, nowMs };
  poolExtrasPromises.push(
    getMarketRegime(env, { ...opts, nowFn: () => nowMs })
      .then((res) => {
        marketRegimeResult = res;
      })
      .catch(() => undefined),
    fetchRugCheckSummary(mint, env, connectorOpts)
      .then((res) => {
        rugCheck = res;
      })
      .catch(() => undefined),
    fetchDexScreenerFlow(mint, env, connectorOpts)
      .then((res) => {
        dexFlow = res;
      })
      .catch(() => undefined),
    fetchBirdeyeBooster(mint, env, connectorOpts)
      .then((res) => {
        proBoosters.birdeye = res;
      })
      .catch(() => undefined),
    fetchSolscanWhaleVelocity(mint, env, connectorOpts)
      .then((res) => {
        proBoosters.solscan = res;
      })
      .catch(() => undefined),
    fetchCryptoPanicAlerts(tokenMeta?.symbol ?? '', env, connectorOpts)
      .then((res) => {
        proBoosters.cryptopanic = res;
      })
      .catch(() => undefined),
  );

  await Promise.all(poolExtrasPromises);

  if (!dexFlow.available && rawPools.length > 0) {
    const cgDexFlow = buildCoinGeckoDexFlowFallback(rawPools, pools);
    if (cgDexFlow) {
      dexFlow = cgDexFlow;
    }
  }

  const infoAttrs = infoRes.ok ? infoRes.data?.data?.attributes : null;
  const gtScore = toFiniteNumber(infoAttrs?.gt_score);
  const mintAuthorityActive =
    rpcStatus?.mintAuthorityActive ?? parseAuthorityFlag(infoAttrs?.mint_authority);
  const freezeAuthorityActive =
    rpcStatus?.freezeAuthorityActive ?? parseAuthorityFlag(infoAttrs?.freeze_authority);

  if (mode !== 'pro_analyst') {
    warnings.push(
      mode === 'demo_fallback'
        ? 'DEGRADED_MODE: Top holders and holders chart require CoinGecko Analyst+ plan.'
        : 'KEYLESS_MODE: Using public GeckoTerminal API; Analyst holder metrics unavailable.',
    );
  } else if (!topHolders.available && topHolders.unavailableReason) {
    warnings.push(`TOP_HOLDERS_UNAVAILABLE: ${topHolders.unavailableReason}`);
  }

  const riskScore = computePocketRiskScore({
    liquidityUsd: primaryPool?.reserveUsd ?? null,
    top10HolderPct: topHolders.available ? topHolders.top10Pct : null,
    mintAuthorityActive,
    freezeAuthorityActive,
    gtScore,
    poolAgeHours: primaryPool?.poolAgeHours ?? null,
    h1Buys: primaryPool?.h1Buys ?? null,
    h1Sells: primaryPool?.h1Sells ?? null,
    priceDeviationBps: jupiterSpread.available ? jupiterSpread.deviationBps : null,
    priceChange24hPct: tokenMeta?.priceChange24hPct ?? primaryPool?.priceChange24hPct ?? null,
  });

  const marketRegime: MarketRegimeSummary = {
    solPriceUsd: marketRegimeResult.solPriceUsd,
    solReturn4hPct: marketRegimeResult.solReturn4hPct,
    solReturn24hPct: marketRegimeResult.solReturn24hPct,
    solVolatility24hPct: marketRegimeResult.solVolatility24hPct,
    btcPriceUsd: marketRegimeResult.btcPriceUsd,
    btcReturn24hPct: marketRegimeResult.btcReturn24hPct,
    btcVolatility24hPct: marketRegimeResult.btcVolatility24hPct,
    regimeLabel: marketRegimeResult.regimeLabel,
    updatedAt: marketRegimeResult.updatedAt,
  };

  const effectiveTop10Pct = topHolders.available
    ? topHolders.top10Pct
    : (proBoosters.birdeye.top10HolderPct ?? null);
  const currentPriceUsd = tokenMeta?.priceUsd ?? primaryPool?.priceUsd ?? null;
  const liquidityUsd = primaryPool?.reserveUsd ?? dexFlow?.crossPoolLiquidityUsd ?? null;
  const evaluatedAtIso = new Date(nowMs).toISOString();

  let ensembleForecast: EnsembleExitForecast | undefined;
  try {
    ensembleForecast = runEnsembleExitForecast({
      mint,
      symbol: tokenMeta?.symbol ?? null,
      currentPriceUsd,
      liquidityUsd,
      candlesHourly: ohlcvHourly.candles,
      candlesDaily: ohlcvDaily.candles,
      solCandlesHourly: marketRegimeResult.solHourlyCandles,
      marketRegime,
      rugCheck,
      dexFlow,
      proBoosters,
      exitReality,
      top10HolderPct: effectiveTop10Pct,
      poolAgeHours: primaryPool?.poolAgeHours ?? null,
      evaluatedAt: evaluatedAtIso,
    });
  } catch {
    ensembleForecast = undefined;
  }

  let historicalProof: TokenCausalProof | undefined;
  try {
    historicalProof = runTokenCausalProof(ohlcvHourly.candles, {
      mint,
      symbol: tokenMeta?.symbol ?? null,
      liquidityUsd,
      solCandlesHourly: marketRegimeResult.solHourlyCandles,
      marketRegime,
      rugCheck,
      dexFlow,
      proBoosters,
      exitReality,
      top10HolderPct: effectiveTop10Pct,
      poolAgeHours: primaryPool?.poolAgeHours ?? null,
    });
  } catch {
    historicalProof = undefined;
  }

  const audit: TokenAuditResponse = {
    mint,
    found: true,
    pooled,
    token: tokenMeta,
    primaryPool,
    pools,
    ohlcvHourly,
    ohlcvDaily,
    recentTrades,
    topHolders,
    holdersChart,
    security: {
      mintAuthorityActive,
      freezeAuthorityActive,
      gtScore,
    },
    jupiterSpread,
    exitReality,
    riskScore,
    marketRegime,
    rugCheck,
    dexFlow,
    proBoosters,
    ...(ensembleForecast ? { ensembleForecast } : {}),
    ...(historicalProof ? { historicalProof } : {}),
    dataSource: cfg.dataSource,
    cached: false,
    fetchedAt: evaluatedAtIso,
    warnings,
  };

    await cacheSetWithStale(cacheKey, audit, CACHE_TTLS.TOKEN_AUDIT_SEC, env.TAPCHECK_KV, nowMs);
    if (tokenMeta && (tokenMeta.priceUsd !== null || tokenMeta.decimals !== null)) {
      await cacheSet(
        `cg_snapshot:${mode}:${mint}`,
        {
          priceUsd: tokenMeta.priceUsd,
          decimals: tokenMeta.decimals,
          symbol: tokenMeta.symbol,
        },
        CACHE_TTLS.TOKEN_AUDIT_SEC,
        env.TAPCHECK_KV,
        nowMs,
      );
    }
    return audit;
  } catch (err) {
    if (err instanceof AppError && (err.status === 400 || err.status === 404)) {
      throw err;
    }
    const stale = await cacheGetStale<TokenAuditResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return {
        ...stale,
        cached: true,
        warnings: stale.warnings.some((w) => w.startsWith('STALE_CACHE_FALLBACK'))
          ? stale.warnings
          : [
              ...stale.warnings,
              'STALE_CACHE_FALLBACK: Serving cached audit after upstream timeout/error',
            ],
      };
    }
    throw err;
  }
}

export async function getWalletShield(
  walletAddress: string,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<WalletShieldResponse> {
  if (!isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };

  const cacheKey = `wallet_shield:${mode}:${walletAddress}`;
  const cached = await cacheGet<WalletShieldResponse>(cacheKey, env.TAPCHECK_KV);
  if (cached) {
    return { ...cached, cached: true };
  }

  const nowMs = Date.now();
  const warnings: string[] = [];

  let solBalance: number | null = null;
  try {
    solBalance = await getSolBalance(walletAddress, env, fetchFn);
  } catch (err) {
    if (err instanceof RpcUnavailableError) {
      warnings.push(`SOLANA_RPC_UNAVAILABLE: ${err.message}`);
    }
  }

  const analystReason =
    mode === 'demo_fallback' ? 'ANALYST_PLAN_REQUIRED' : 'UNSUPPORTED_IN_KEYLESS_MODE';

  let balances: WalletShieldResponse['balances'] = {
    available: false,
    items: null,
    unavailableReason: analystReason,
  };
  let pnl: WalletShieldResponse['pnl'] = {
    available: false,
    realizedPnlUsd: null,
    unrealizedPnlUsd: null,
    totalPnlUsd: null,
    winRatePct: null,
    unavailableReason: analystReason,
  };
  let recentTrades: WalletShieldResponse['recentTrades'] = {
    available: false,
    trades: null,
    unavailableReason: analystReason,
  };

  const riskFlags: WalletRiskFlag[] = [];
  let dataSource: WalletShieldResponse['dataSource'] =
    mode === 'pro_analyst' ? 'coingecko_pro' : 'rpc_only';

  if (mode === 'pro_analyst') {
    const [balRes, pnlRes, tradesRes] = await Promise.all([
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/wallets/${walletAddress}/balances?networks=solana`,
        cfg.onchainHeaders,
        httpOpts,
      ).catch(degradeOptionalError),
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/wallets/${walletAddress}/pnl?networks=solana`,
        cfg.onchainHeaders,
        httpOpts,
      ).catch(degradeOptionalError),
      fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/networks/solana/wallets/${walletAddress}/trades`,
        cfg.onchainHeaders,
        httpOpts,
      ).catch(degradeOptionalError),
    ]);

    if (balRes.ok && Array.isArray(balRes.data?.data?.attributes?.balances)) {
      const rawBalances = balRes.data.data.attributes.balances as any[];
      const items: WalletBalanceItem[] = rawBalances.map((b) => {
        const decimals = typeof b.decimals === 'number' ? b.decimals : 0;
        const amount =
          toFiniteNumber(b.balance) ??
          (toFiniteNumber(b.balance_raw) !== null
            ? Number(b.balance_raw) / 10 ** decimals
            : 0);
        const priceUsd = toFiniteNumber(b.price_usd);
        const valueUsd = toFiniteNumber(b.value_usd);
        const reserveUsd = toFiniteNumber(b.total_reserve_in_usd);
        const mint = typeof b.address === 'string' ? b.address : '';
        const symbol = typeof b.symbol === 'string' ? b.symbol : null;

        if (mint && priceUsd === null) {
          riskFlags.push({
            mint,
            symbol: symbol ?? mint.slice(0, 6),
            reason: 'Token has no verified CoinGecko market price (illiquid or spam airdrop risk)',
            severity: 'WARN',
          });
        } else if (mint && reserveUsd !== null && reserveUsd < 10_000) {
          riskFlags.push({
            mint,
            symbol: symbol ?? mint.slice(0, 6),
            reason: `Extremely thin pool liquidity ($${reserveUsd.toFixed(0)} reserve)`,
            severity: 'DANGER',
          });
        }

        return {
          mint,
          symbol,
          name: typeof b.name === 'string' ? b.name : null,
          amount,
          priceUsd,
          valueUsd,
          imageUrl: typeof b.image_url === 'string' ? b.image_url : null,
        };
      });
      balances = { available: true, items };
    } else {
      balances = {
        available: false,
        items: null,
        unavailableReason: mapAnalystReason(balRes.status, mode),
      };
      if (balRes.status === 401 || balRes.status === 403) {
        warnings.push('BALANCES_UNAVAILABLE: CoinGecko Analyst+ plan required');
      }
    }

    if (pnlRes.ok && pnlRes.data?.data?.attributes) {
      const attrs = pnlRes.data.data.attributes;
      const realized = toFiniteNumber(attrs.total_realized_pnl_usd);
      const unrealized = toFiniteNumber(attrs.total_unrealized_pnl_usd);
      const total =
        realized !== null || unrealized !== null
          ? (realized ?? 0) + (unrealized ?? 0)
          : null;

      let winRatePct: number | null = null;
      const stats = Array.isArray(attrs.token_stats) ? attrs.token_stats : [];
      if (stats.length > 0) {
        const winners = stats.filter((s: any) => {
          const r = toFiniteNumber(s.realized_pnl_usd) ?? 0;
          const u = toFiniteNumber(s.unrealized_pnl_usd) ?? 0;
          return r + u > 0;
        }).length;
        winRatePct = Number(((winners / stats.length) * 100).toFixed(1));
      }

      pnl = {
        available: realized !== null || unrealized !== null,
        realizedPnlUsd: realized,
        unrealizedPnlUsd: unrealized,
        totalPnlUsd: total,
        winRatePct,
      };
    } else {
      pnl = {
        available: false,
        realizedPnlUsd: null,
        unrealizedPnlUsd: null,
        totalPnlUsd: null,
        winRatePct: null,
        unavailableReason: mapAnalystReason(pnlRes.status, mode),
      };
    }

    if (tradesRes.ok && Array.isArray(tradesRes.data?.data)) {
      const trades: WalletTradeItem[] = tradesRes.data.data.slice(0, 25).map((t: any) => {
        const attrs = t?.attributes ?? {};
        const kindRaw = typeof attrs.kind === 'string' ? attrs.kind.toLowerCase() : '';
        const type: WalletTradeItem['type'] =
          kindRaw === 'buy'
            ? 'buy'
            : kindRaw === 'sell'
              ? 'sell'
              : kindRaw === 'swap'
                ? 'swap'
                : 'unknown';
        const tokenMint =
          type === 'sell'
            ? (typeof attrs.from_token_address === 'string' ? attrs.from_token_address : null)
            : (typeof attrs.to_token_address === 'string' ? attrs.to_token_address : null);

        return {
          txHash: typeof attrs.tx_hash === 'string' ? attrs.tx_hash : String(t?.id ?? ''),
          timestamp:
            typeof attrs.block_timestamp === 'string'
              ? attrs.block_timestamp
              : new Date(nowMs).toISOString(),
          type,
          tokenMint,
          tokenSymbol: null,
          volumeUsd: toFiniteNumber(attrs.volume_in_usd),
          poolAddress: typeof attrs.pool_address === 'string' ? attrs.pool_address : null,
        };
      });
      recentTrades = { available: true, trades };
    } else {
      recentTrades = {
        available: false,
        trades: null,
        unavailableReason: mapAnalystReason(tradesRes.status, mode),
      };
    }

    if (!balances.available && !pnl.available && !recentTrades.available) {
      dataSource = mode === 'pro_analyst' ? 'coingecko_pro' : 'rpc_only';
    }
  } else {
    // Keyless / Demo fallback: keep Analyst-only wallet endpoints strictly unavailable (no fabrication).
    warnings.push(
      mode === 'demo_fallback'
        ? 'DEGRADED_MODE: Wallet balances, PnL, and trade history require CoinGecko Analyst+ plan.'
        : 'KEYLESS_MODE: Wallet balances, PnL, and trade history require CoinGecko Analyst+ API key.',
    );

    dataSource = mode === 'demo_fallback' ? 'coingecko_demo' : 'rpc_only';
  }

  const shield: WalletShieldResponse = {
    address: walletAddress,
    solBalance,
    balances,
    pnl,
    recentTrades,
    riskFlags,
    dataSource,
    cached: false,
    fetchedAt: new Date(nowMs).toISOString(),
    warnings,
  };

  await cacheSet(cacheKey, shield, CACHE_TTLS.WALLET_SHIELD_SEC, env.TAPCHECK_KV, nowMs);
  return shield;
}

export type RadarPreScoreLabel = 'Strong Flow' | 'Building' | 'Neutral' | 'Caution';

export interface RadarPreScore {
  momentumScore: number;
  flowScore: number;
  liquidityScore: number;
  compositeScore: number;
  label: RadarPreScoreLabel;
}

export type ScoredRadarTokenItem = RadarTokenItem & { preScore?: RadarPreScore };
export type ScoredRadarResponse = Omit<RadarResponse, 'items'> & { items: ScoredRadarTokenItem[] };

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function computeTxRatioScore(buys: number | null, sells: number | null): number | null {
  if (buys === null || sells === null) return null;
  const safeBuys = Math.max(0, buys);
  const safeSells = Math.max(0, sells);
  const total = safeBuys + safeSells;
  if (total <= 0) return null;
  const rawScore = (safeBuys / total) * 100;
  const weight = Math.min(1, total / 10);
  return 50 + (rawScore - 50) * weight;
}

/**
 * Computes zero-extra-call momentum, flow, and liquidity pre-scores strictly from
 * fields already returned in the CoinGecko/GeckoTerminal radar pool payload.
 */
export function computeRadarPreScore(input: {
  priceChange24hPct: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  poolAgeHours: number | null;
  h1Buys: number | null;
  h1Sells: number | null;
  h24Buys: number | null;
  h24Sells: number | null;
}): RadarPreScore {
  const change =
    typeof input.priceChange24hPct === 'number' && Number.isFinite(input.priceChange24hPct)
      ? input.priceChange24hPct
      : null;
  const vol =
    typeof input.volume24hUsd === 'number' && Number.isFinite(input.volume24hUsd)
      ? Math.max(0, input.volume24hUsd)
      : null;
  const liq =
    typeof input.liquidityUsd === 'number' && Number.isFinite(input.liquidityUsd)
      ? Math.max(0, input.liquidityUsd)
      : null;
  const age =
    typeof input.poolAgeHours === 'number' && Number.isFinite(input.poolAgeHours)
      ? Math.max(0, input.poolAgeHours)
      : null;

  // 1. Momentum score (0..100)
  let momentumRaw = 50;
  if (change !== null) {
    if (change >= 0) {
      momentumRaw += Math.min(35, change * 0.7);
      if (change > 80) {
        momentumRaw -= Math.min(18, (change - 80) * 0.25);
      }
    } else {
      momentumRaw -= Math.min(45, Math.abs(change) * 0.75);
    }
  }
  if (vol !== null && liq !== null && liq > 0) {
    const turnover = vol / liq;
    if (turnover >= 0.5 && turnover <= 8) {
      momentumRaw += 10;
    } else if (turnover >= 0.2) {
      momentumRaw += 5;
    } else if (turnover < 0.05) {
      momentumRaw -= 8;
    }
  }
  const momentumScore = clampScore(momentumRaw);

  // 2. Flow score (0..100)
  const h1Score = computeTxRatioScore(input.h1Buys, input.h1Sells);
  const h24Score = computeTxRatioScore(input.h24Buys, input.h24Sells);
  let flowRaw: number;
  if (h1Score !== null && h24Score !== null) {
    flowRaw = h1Score * 0.6 + h24Score * 0.4;
  } else if (h1Score !== null) {
    flowRaw = h1Score;
  } else if (h24Score !== null) {
    flowRaw = h24Score;
  } else {
    flowRaw = 50;
    if (change !== null) {
      flowRaw += Math.max(-10, Math.min(10, change * 0.25));
    }
    if (vol !== null && liq !== null && liq > 0 && vol / liq >= 0.3) {
      flowRaw += 5;
    }
    flowRaw = Math.max(35, Math.min(65, flowRaw));
  }
  const flowScore = clampScore(flowRaw);

  // 3. Liquidity score (0..100)
  let liquidityRaw = 30;
  if (liq !== null) {
    if (liq < 10_000) {
      liquidityRaw = 10;
    } else if (liq < 50_000) {
      liquidityRaw = 25 + ((liq - 10_000) / 40_000) * 20;
    } else if (liq < 100_000) {
      liquidityRaw = 45 + ((liq - 50_000) / 50_000) * 15;
    } else if (liq < 500_000) {
      liquidityRaw = 60 + ((liq - 100_000) / 400_000) * 20;
    } else {
      liquidityRaw = Math.min(95, 80 + Math.log10(liq / 500_000) * 10);
    }
  }
  if (age !== null) {
    if (age < 2) {
      liquidityRaw -= 20;
    } else if (age < 24) {
      liquidityRaw -= 10;
    } else if (age >= 168) {
      liquidityRaw += 5;
    }
  }
  const liquidityScore = clampScore(liquidityRaw);

  // 4. Composite & label
  let compositeScore = clampScore(
    momentumScore * 0.35 + flowScore * 0.35 + liquidityScore * 0.30,
  );
  const isCriticalPoolRisk =
    (liq !== null && liq < 10_000) ||
    (age !== null && age < 2 && (liq === null || liq < 25_000)) ||
    (change !== null && change <= -50);
  if (isCriticalPoolRisk) {
    compositeScore = Math.min(compositeScore, 39);
  }

  let label: RadarPreScoreLabel;
  if (compositeScore >= 72 && liquidityScore >= 50 && flowScore >= 55) {
    label = 'Strong Flow';
  } else if (compositeScore >= 56 && liquidityScore >= 40) {
    label = 'Building';
  } else if (compositeScore >= 40) {
    label = 'Neutral';
  } else {
    label = 'Caution';
  }

  return {
    momentumScore,
    flowScore,
    liquidityScore,
    compositeScore,
    label,
  };
}

const RADAR_CACHE_KEY = 'radar:solana:v1';
const RADAR_BUCKET_LIMIT = 5;
const RADAR_TOTAL_LIMIT = 10;
const EXCLUDED_RADAR_MINTS = new Set<string>([
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
]);

function extractSettledPayload(
  settled: PromiseSettledResult<HttpResult<any>> | undefined,
): any | null {
  if (!settled || settled.status !== 'fulfilled') return null;
  if (!settled.value.ok || !settled.value.data) return null;
  return settled.value.data;
}

function normalizeRadarBucket(
  rawPayload: any,
  bucket: RadarBucket,
  nowMs: number,
  seenMints: Set<string>,
  maxItems: number = RADAR_BUCKET_LIMIT,
): ScoredRadarTokenItem[] {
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

  const items: ScoredRadarTokenItem[] = [];

  for (const pool of rawPayload.data) {
    if (items.length >= maxItems) break;

    const baseTokenId =
      typeof pool?.relationships?.base_token?.data?.id === 'string'
        ? pool.relationships.base_token.data.id
        : undefined;
    const includedToken = baseTokenId ? tokenMap.get(baseTokenId) : undefined;
    const includedAttrs = includedToken?.attributes;

    const rawMint =
      extractAddressFromRelationshipId(baseTokenId) ??
      (typeof includedAttrs?.address === 'string' ? includedAttrs.address : null);
    const baseMint = rawMint ? rawMint.trim() : null;

    if (
      !baseMint ||
      !isValidSolanaAddress(baseMint) ||
      EXCLUDED_RADAR_MINTS.has(baseMint) ||
      seenMints.has(baseMint)
    ) {
      continue;
    }

    seenMints.add(baseMint);

    const attrs = pool?.attributes ?? {};
    const priceUsd =
      toFiniteNumber(attrs.base_token_price_usd) ?? toFiniteNumber(includedAttrs?.price_usd);
    const priceChange24hPct = toFiniteNumber(attrs.price_change_percentage?.h24);
    const liquidityUsd = toFiniteNumber(attrs.reserve_in_usd);
    const volume24hUsd = toFiniteNumber(attrs.volume_usd?.h24);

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
    let poolNameSymbol: string | null = null;
    if (!includedSymbol && typeof attrs.name === 'string') {
      const firstSegment = attrs.name.split(/[\/\s]+/)[0]?.trim();
      if (firstSegment && firstSegment.length > 0) {
        poolNameSymbol = firstSegment;
      }
    }
    const symbol = includedSymbol ?? poolNameSymbol ?? baseMint.slice(0, 6);

    const name =
      typeof includedAttrs?.name === 'string' && includedAttrs.name.trim().length > 0
        ? includedAttrs.name.trim()
        : symbol;

    const { quickStatus, quickReason } = classifyRadarQuickStatus({
      liquidityUsd,
      poolAgeHours,
      priceChange24hPct,
    });

    const h1Buys = toFiniteNumber(attrs.transactions?.h1?.buys);
    const h1Sells = toFiniteNumber(attrs.transactions?.h1?.sells);
    const h24Buys = toFiniteNumber(attrs.transactions?.h24?.buys);
    const h24Sells = toFiniteNumber(attrs.transactions?.h24?.sells);

    const preScore = computeRadarPreScore({
      priceChange24hPct,
      volume24hUsd,
      liquidityUsd,
      poolAgeHours,
      h1Buys,
      h1Sells,
      h24Buys,
      h24Sells,
    });

    items.push({
      mint: baseMint,
      symbol,
      name,
      priceUsd,
      priceChange24hPct,
      liquidityUsd,
      volume24hUsd,
      poolAgeHours,
      bucket,
      quickStatus,
      quickReason,
      preScore,
    });
  }

  return items;
}

export async function getSolanaLongTailRadar(
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<ScoredRadarResponse> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const cached = await cacheGet<ScoredRadarResponse>(RADAR_CACHE_KEY, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const mode = resolveCoingeckoMode(env);
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };

  const proTrendingUrl = `${CG_PRO_BASE}/onchain/networks/solana/trending_pools?include=base_token&duration=24h`;
  const proNewUrl = `${CG_PRO_BASE}/onchain/networks/solana/new_pools?include=base_token`;
  const gtTrendingUrl = `${GECKOTERMINAL_BASE}/networks/solana/trending_pools?include=base_token&duration=24h`;
  const gtNewUrl = `${GECKOTERMINAL_BASE}/networks/solana/new_pools?include=base_token`;

  const seenMints = new Set<string>();
  let trendingItems: ScoredRadarTokenItem[] = [];
  let newItems: ScoredRadarTokenItem[] = [];
  let proContributed = false;
  let gtContributed = false;

  if (mode === 'pro_analyst') {
    const proHeaders = { 'x-cg-pro-api-key': env.COINGECKO_API_KEY?.trim() ?? '' };
    const [proTrendingSettled, proNewSettled] = await Promise.allSettled([
      fetchJsonWithBackoff<any>(proTrendingUrl, proHeaders, httpOpts),
      fetchJsonWithBackoff<any>(proNewUrl, proHeaders, httpOpts),
    ]);

    const proTrendingPayload = extractSettledPayload(proTrendingSettled);
    const proNewPayload = extractSettledPayload(proNewSettled);

    if (proTrendingPayload) {
      trendingItems = normalizeRadarBucket(proTrendingPayload, 'trending', nowMs, seenMints);
      if (trendingItems.length > 0) {
        proContributed = true;
      }
    }

    const proNewHasRawData = Boolean(
      proNewPayload && Array.isArray(proNewPayload.data) && proNewPayload.data.length > 0,
    );

    if (trendingItems.length === 0 && !proNewHasRawData) {
      const [gtTrendingSettled, gtNewSettled] = await Promise.allSettled([
        fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts),
        fetchJsonWithBackoff<any>(gtNewUrl, {}, httpOpts),
      ]);
      const gtTrendingPayload = extractSettledPayload(gtTrendingSettled);
      const gtNewPayload = extractSettledPayload(gtNewSettled);

      if (gtTrendingPayload) {
        trendingItems = normalizeRadarBucket(gtTrendingPayload, 'trending', nowMs, seenMints);
        if (trendingItems.length > 0) gtContributed = true;
      }
      if (gtNewPayload) {
        newItems = normalizeRadarBucket(gtNewPayload, 'new', nowMs, seenMints);
        if (newItems.length > 0) gtContributed = true;
      }
    } else {
      if (trendingItems.length === 0) {
        const [gtTrendingSettled] = await Promise.allSettled([
          fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts),
        ]);
        const gtTrendingPayload = extractSettledPayload(gtTrendingSettled);
        if (gtTrendingPayload) {
          trendingItems = normalizeRadarBucket(gtTrendingPayload, 'trending', nowMs, seenMints);
          if (trendingItems.length > 0) gtContributed = true;
        }
      }

      if (proNewPayload) {
        newItems = normalizeRadarBucket(proNewPayload, 'new', nowMs, seenMints);
        if (newItems.length > 0) {
          proContributed = true;
        }
      }

      if (newItems.length === 0) {
        const [gtNewSettled] = await Promise.allSettled([
          fetchJsonWithBackoff<any>(gtNewUrl, {}, httpOpts),
        ]);
        const gtNewPayload = extractSettledPayload(gtNewSettled);
        if (gtNewPayload) {
          newItems = normalizeRadarBucket(gtNewPayload, 'new', nowMs, seenMints);
          if (newItems.length > 0) gtContributed = true;
        }
      }
    }
  } else {
    const [gtTrendingSettled, gtNewSettled] = await Promise.allSettled([
      fetchJsonWithBackoff<any>(gtTrendingUrl, {}, httpOpts),
      fetchJsonWithBackoff<any>(gtNewUrl, {}, httpOpts),
    ]);
    const gtTrendingPayload = extractSettledPayload(gtTrendingSettled);
    const gtNewPayload = extractSettledPayload(gtNewSettled);

    if (gtTrendingPayload) {
      trendingItems = normalizeRadarBucket(gtTrendingPayload, 'trending', nowMs, seenMints);
      if (trendingItems.length > 0) gtContributed = true;
    }
    if (gtNewPayload) {
      newItems = normalizeRadarBucket(gtNewPayload, 'new', nowMs, seenMints);
      if (newItems.length > 0) gtContributed = true;
    }
  }

  const items = [...trendingItems, ...newItems].slice(0, RADAR_TOTAL_LIMIT);
  if (items.length === 0) {
    const stale = await cacheGetStale<ScoredRadarResponse>(RADAR_CACHE_KEY, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return stale;
    }
    return {
      updatedAt: new Date(nowMs).toISOString(),
      source: 'fallback',
      items: [...CLASSIC_RADAR_TOKENS],
    };
  }

  const source: RadarSource = proContributed
    ? 'coingecko_pro'
    : gtContributed
      ? 'geckoterminal'
      : 'fallback';

  const result: ScoredRadarResponse = {
    updatedAt: new Date(nowMs).toISOString(),
    source,
    items,
  };

  if (result.source !== 'fallback') {
    await cacheSetWithStale(
      RADAR_CACHE_KEY,
      result,
      CACHE_TTLS.RADAR_SOLANA_SEC,
      env.TAPCHECK_KV,
      nowMs,
    );
  }

  return result;
}

const EXCLUDED_SEARCH_MINTS = new Set<string>([
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
]);

function normalizeTokenSearchResults(rawPayload: any): TokenSearchItem[] {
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

  const bestByMint = new Map<string, TokenSearchItem>();

  for (const pool of rawPayload.data) {
    const networkId =
      typeof pool?.relationships?.network?.data?.id === 'string'
        ? pool.relationships.network.data.id.trim().toLowerCase()
        : null;
    if (networkId && networkId !== 'solana') {
      continue;
    }

    const baseTokenId =
      typeof pool?.relationships?.base_token?.data?.id === 'string'
        ? pool.relationships.base_token.data.id
        : undefined;
    const includedToken = baseTokenId ? tokenMap.get(baseTokenId) : undefined;
    const includedAttrs = includedToken?.attributes;
    const attrs = pool?.attributes ?? {};

    const rawMint =
      extractAddressFromRelationshipId(baseTokenId) ??
      (typeof includedAttrs?.address === 'string' ? includedAttrs.address : null) ??
      (typeof attrs.base_token_address === 'string' ? attrs.base_token_address : null);
    const mint = rawMint ? rawMint.trim() : null;

    if (!mint || !isValidSolanaAddress(mint) || EXCLUDED_SEARCH_MINTS.has(mint)) {
      continue;
    }

    const liquidityUsd = toFiniteNumber(attrs.reserve_in_usd);
    const priceUsd =
      toFiniteNumber(attrs.base_token_price_usd) ??
      toFiniteNumber(includedAttrs?.price_usd) ??
      toFiniteNumber(attrs.token_price_usd);

    const includedSymbol =
      typeof includedAttrs?.symbol === 'string' && includedAttrs.symbol.trim().length > 0
        ? includedAttrs.symbol.trim()
        : null;
    const poolNameSymbol =
      !includedSymbol && typeof attrs.name === 'string'
        ? attrs.name.split(/[\/\s]+/)[0]?.trim() || null
        : null;
    const symbol = includedSymbol ?? poolNameSymbol ?? mint.slice(0, 6);

    const poolBaseName =
      typeof attrs.name === 'string'
        ? attrs.name.split('/')[0]?.trim() || null
        : null;
    const name =
      typeof includedAttrs?.name === 'string' && includedAttrs.name.trim().length > 0
        ? includedAttrs.name.trim()
        : poolBaseName ?? symbol;

    const existing = bestByMint.get(mint);
    if (!existing) {
      bestByMint.set(mint, {
        mint,
        symbol,
        name,
        priceUsd,
        liquidityUsd,
      });
    } else {
      const existingLiq = existing.liquidityUsd ?? -1;
      const nextLiq = liquidityUsd ?? -1;
      if (nextLiq > existingLiq) {
        bestByMint.set(mint, {
          mint,
          symbol: symbol || existing.symbol,
          name: name || existing.name,
          priceUsd: priceUsd ?? existing.priceUsd,
          liquidityUsd,
        });
      }
    }
  }

  return Array.from(bestByMint.values())
    .sort((a, b) => (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1))
    .slice(0, 15);
}

/**
 * Searches Solana pools on CoinGecko Onchain / GeckoTerminal, deduplicates by valid base mint,
 * excludes USDC/USDT quote-only duplicates, sorts by liquidity descending, and caches in KV.
 */
export async function searchSolanaTokens(
  query: string,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<TokenSearchResponse> {
  const q = typeof query === 'string' ? query.trim() : '';
  if (q.length === 0) {
    throw new AppError(400, 'INVALID_QUERY', 'Query parameter "q" must not be empty');
  }

  const nowMs = opts.nowFn?.() ?? Date.now();
  const mode = resolveCoingeckoMode(env);
  const cfg = getRequestConfig(mode, env.COINGECKO_API_KEY);
  const cacheKey = `token_search:v1:${mode}:${q.toLowerCase()}`;

  const fresh = await cacheGet<TokenSearchResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (fresh) {
    return fresh;
  }

  const fetchFn = opts.fetchFn ?? defaultFetch;
  const sleepFn = opts.sleepFn ?? defaultSleep;
  const randomFn = opts.randomFn ?? defaultRandom;
  const httpOpts = { fetchFn, sleepFn, randomFn, timeoutMs: opts.timeoutMs };
  const encodedQuery = encodeURIComponent(q);

  try {
    let items: TokenSearchItem[] = [];
    let succeeded = false;
    let primaryError: unknown = null;

    try {
      const primaryRes = await fetchJsonWithBackoff<any>(
        `${cfg.onchainBase}/search/pools?query=${encodedQuery}&network=solana`,
        cfg.onchainHeaders,
        httpOpts,
      );
      if (primaryRes.ok && primaryRes.data) {
        succeeded = true;
        items = normalizeTokenSearchResults(primaryRes.data);
      }
    } catch (err) {
      primaryError = err;
    }

    if ((!succeeded || items.length === 0) && cfg.onchainBase !== GECKOTERMINAL_BASE) {
      try {
        const fallbackRes = await fetchJsonWithBackoff<any>(
          `${GECKOTERMINAL_BASE}/search/pools?query=${encodedQuery}&network=solana`,
          {},
          httpOpts,
        );
        if (fallbackRes.ok && fallbackRes.data) {
          succeeded = true;
          const fallbackItems = normalizeTokenSearchResults(fallbackRes.data);
          if (fallbackItems.length > 0) {
            items = fallbackItems;
          }
        }
      } catch (fallbackErr) {
        if (!primaryError) {
          primaryError = fallbackErr;
        }
      }
    }

    if (!succeeded) {
      if (primaryError) {
        throw primaryError;
      }
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Token search upstream failed');
    }

    const response: TokenSearchResponse = {
      query: q,
      items,
      updatedAt: new Date(nowMs).toISOString(),
    };

    await cacheSetWithStale(
      cacheKey,
      response,
      CACHE_TTLS.TOKEN_SEARCH_SEC,
      env.TAPCHECK_KV,
      nowMs,
    );
    return response;
  } catch (err) {
    const stale = await cacheGetStale<TokenSearchResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return { ...stale, stale: true };
    }
    throw err;
  }
}
