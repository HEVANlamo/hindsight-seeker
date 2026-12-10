import { isValidSolanaAddress, type DexFlowSummary } from '@tapcheck/shared';
import type { Env } from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheSet,
  fetchJsonWithTimeout,
  toFiniteNumber,
  type ConnectorOptions,
} from './cache';

const DEXSCREENER_TOKENS_V1_BASE = 'https://api.dexscreener.com/tokens/v1/solana';
const DEXSCREENER_TOKEN_PAIRS_BASE = 'https://api.dexscreener.com/token-pairs/v1/solana';
const DEFAULT_DEXSCREENER_TIMEOUT_MS = 2500;
const DEXSCREENER_USER_AGENT = 'Hindsight-Proxy/5.0';

interface RawDexTxnWindow {
  buys?: unknown;
  sells?: unknown;
}

interface RawDexScreenerPair {
  chainId?: unknown;
  pairAddress?: unknown;
  liquidity?: { usd?: unknown } | null;
  volume?: { h24?: unknown } | null;
  txns?: {
    m5?: RawDexTxnWindow | null;
    h1?: RawDexTxnWindow | null;
    h6?: RawDexTxnWindow | null;
    h24?: RawDexTxnWindow | null;
  } | null;
  boosts?: { active?: unknown } | null;
}

interface RawDexScreenerResponse {
  pairs?: unknown;
}

function buildUnavailableDexFlow(unavailableReason: string): DexFlowSummary {
  return {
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
    unavailableReason,
  };
}

function computeBuyShare(buys: number, sells: number): number | null {
  const total = buys + sells;
  if (total <= 0) return null;
  return Number((buys / total).toFixed(4));
}

function computeSellShare(buys: number, sells: number): number | null {
  const total = buys + sells;
  if (total <= 0) return null;
  return sells / total;
}

function extractRawPairs(data: unknown): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === 'object' && Array.isArray((data as RawDexScreenerResponse).pairs)) {
    return (data as RawDexScreenerResponse).pairs as unknown[];
  }
  return [];
}

/**
 * Aggregates Solana DEX pair liquidity, multi-window buy/sell orderflow, sell acceleration,
 * and active paid boosts from DexScreener with 2.5s timeout, 90s fresh KV cache, and 15m stale fallback.
 */
export async function fetchDexScreenerFlow(
  mint: string,
  env: Env,
  opts: ConnectorOptions = {},
): Promise<DexFlowSummary> {
  const cleanMint = typeof mint === 'string' ? mint.trim() : '';
  if (!isValidSolanaAddress(cleanMint)) {
    return buildUnavailableDexFlow('INVALID_MINT');
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `dexscreener:flow:${cleanMint}`;
  const staleCacheKey = `dexscreener:flow:stale:${cleanMint}`;
  const cached = await cacheGet<DexFlowSummary>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_DEXSCREENER_TIMEOUT_MS;
  const headers = {
    Accept: 'application/json',
    'User-Agent': DEXSCREENER_USER_AGENT,
  };
  const url = `${DEXSCREENER_TOKENS_V1_BASE}/${encodeURIComponent(cleanMint)}`;
  const res = await fetchJsonWithTimeout<unknown[] | RawDexScreenerResponse>(
    url,
    {
      method: 'GET',
      headers,
      timeoutMs,
    },
    opts.fetchFn,
  );

  let rawPairs: unknown[] = [];
  if (res.ok && res.data && typeof res.data === 'object') {
    rawPairs = extractRawPairs(res.data);
  } else if (res.status === 429 || res.unavailableReason === 'RATE_LIMITED') {
    // Do not fire a second DexScreener request on 429; return stale snapshot if present.
    const stale = await cacheGet<DexFlowSummary>(staleCacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return stale;
    }
    return buildUnavailableDexFlow('RATE_LIMITED');
  } else if (res.unavailableReason === 'TIMEOUT') {
    const stale = await cacheGet<DexFlowSummary>(staleCacheKey, env.TAPCHECK_KV, nowMs);
    if (stale) {
      return stale;
    }
    return buildUnavailableDexFlow('TIMEOUT');
  } else {
    const fallbackUrl = `${DEXSCREENER_TOKEN_PAIRS_BASE}/${encodeURIComponent(cleanMint)}`;
    const fallbackRes = await fetchJsonWithTimeout<unknown[] | RawDexScreenerResponse>(
      fallbackUrl,
      {
        method: 'GET',
        headers,
        timeoutMs,
      },
      opts.fetchFn,
    );
    if (fallbackRes.ok && fallbackRes.data && typeof fallbackRes.data === 'object') {
      rawPairs = extractRawPairs(fallbackRes.data);
    } else {
      const stale = await cacheGet<DexFlowSummary>(staleCacheKey, env.TAPCHECK_KV, nowMs);
      if (stale) {
        return stale;
      }
      return buildUnavailableDexFlow(
        fallbackRes.unavailableReason ?? res.unavailableReason ?? 'UPSTREAM_UNAVAILABLE',
      );
    }
  }
  const solanaPairs: RawDexScreenerPair[] = [];
  const seenAddresses = new Set<string>();

  for (const item of rawPairs) {
    if (!item || typeof item !== 'object') continue;
    const pair = item as RawDexScreenerPair;
    if (String(pair.chainId ?? '').trim().toLowerCase() !== 'solana') continue;
    const addr = typeof pair.pairAddress === 'string' ? pair.pairAddress.trim() : '';
    if (addr) {
      if (seenAddresses.has(addr)) continue;
      seenAddresses.add(addr);
    }
    solanaPairs.push(pair);
  }

  if (solanaPairs.length === 0) {
    return buildUnavailableDexFlow('NO_SOLANA_PAIRS');
  }

  let crossPoolLiquidityUsd = 0;
  let hasLiquidity = false;
  let buys5m = 0;
  let sells5m = 0;
  let buys1h = 0;
  let sells1h = 0;
  let buys6h = 0;
  let sells6h = 0;
  let buys24h = 0;
  let sells24h = 0;
  let paidBoostCount = 0;

  let primaryPairAddress: string | null = null;
  let bestLiquidity = -1;
  let bestVolume24h = -1;

  for (const pair of solanaPairs) {
    const liq = toFiniteNumber(pair.liquidity?.usd);
    if (liq !== null && liq >= 0) {
      crossPoolLiquidityUsd += liq;
      hasLiquidity = true;
    }

    const vol24 = toFiniteNumber(pair.volume?.h24) ?? 0;
    const addr = typeof pair.pairAddress === 'string' && pair.pairAddress.trim() ? pair.pairAddress.trim() : null;
    const pairLiq = liq ?? 0;
    if (addr && (pairLiq > bestLiquidity || (pairLiq === bestLiquidity && vol24 > bestVolume24h))) {
      bestLiquidity = pairLiq;
      bestVolume24h = vol24;
      primaryPairAddress = addr;
    }

    buys5m += Math.max(0, toFiniteNumber(pair.txns?.m5?.buys) ?? 0);
    sells5m += Math.max(0, toFiniteNumber(pair.txns?.m5?.sells) ?? 0);
    buys1h += Math.max(0, toFiniteNumber(pair.txns?.h1?.buys) ?? 0);
    sells1h += Math.max(0, toFiniteNumber(pair.txns?.h1?.sells) ?? 0);
    buys6h += Math.max(0, toFiniteNumber(pair.txns?.h6?.buys) ?? 0);
    sells6h += Math.max(0, toFiniteNumber(pair.txns?.h6?.sells) ?? 0);
    buys24h += Math.max(0, toFiniteNumber(pair.txns?.h24?.buys) ?? 0);
    sells24h += Math.max(0, toFiniteNumber(pair.txns?.h24?.sells) ?? 0);

    const activeBoosts = toFiniteNumber(pair.boosts?.active);
    if (activeBoosts !== null && activeBoosts > 0) {
      paidBoostCount += Math.round(activeBoosts);
    }
  }

  const sellShare5m = computeSellShare(buys5m, sells5m);
  const sellShare1h = computeSellShare(buys1h, sells1h);
  const sellAccel5mVs1h =
    sellShare5m !== null && sellShare1h !== null
      ? Number((sellShare5m - sellShare1h).toFixed(4))
      : null;

  const summary: DexFlowSummary = {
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
    buySellRatio5m: computeBuyShare(buys5m, sells5m),
    buySellRatio1h: computeBuyShare(buys1h, sells1h),
    buySellRatio6h: computeBuyShare(buys6h, sells6h),
    buySellRatio24h: computeBuyShare(buys24h, sells24h),
    sellAccel5mVs1h,
    paidBoostCount,
    paidPromotionFlag: paidBoostCount > 0,
    primaryPairAddress,
  };

  await Promise.all([
    cacheSet(cacheKey, summary, CACHE_TTLS.DEXSCREENER_SEC, env.TAPCHECK_KV, nowMs),
    cacheSet(staleCacheKey, summary, CACHE_TTLS.DEXSCREENER_STALE_SEC, env.TAPCHECK_KV, nowMs),
  ]);
  return summary;
}
