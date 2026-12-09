import { isValidSolanaAddress, type BirdeyeBooster } from '@tapcheck/shared';
import type { Env } from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheSet,
  fetchJsonWithTimeout,
  toFiniteNumber,
  type ConnectorOptions,
} from './cache';

const BIRDEYE_BASE = 'https://public-api.birdeye.so';
const DEFAULT_BIRDEYE_TIMEOUT_MS = 2000;

interface RawBirdeyeSecurityResponse {
  success?: unknown;
  data?: {
    top10HolderPercent?: unknown;
    top10UserPercent?: unknown;
    ownerPercentage?: unknown;
    creatorPercentage?: unknown;
    isToken2022?: unknown;
    transferFeeEnable?: unknown;
    transferFeeData?: {
      maximumFee?: unknown;
      transferFeeBasisPoints?: unknown;
    } | null;
  } | null;
}

interface RawBirdeyeOverviewResponse {
  success?: unknown;
  data?: {
    holder?: unknown;
    uniqueWallet24h?: unknown;
    liquidity?: unknown;
    buy24h?: unknown;
    sell24h?: unknown;
    vBuy24hUSD?: unknown;
    vSell24hUSD?: unknown;
  } | null;
}

interface RawBirdeyeTopTradersResponse {
  success?: unknown;
  data?: {
    items?: Array<{
      volumeBuy?: unknown;
      volumeSell?: unknown;
    }> | null;
  } | null;
}

function toPercentFromFractionOrPct(value: unknown): number | null {
  const num = toFiniteNumber(value);
  if (num === null || num < 0) return null;
  const pct = num <= 1 ? num * 100 : num;
  return Number(Math.min(100, pct).toFixed(2));
}

/**
 * Optional Birdeye Pro booster: token security, holder stats, and top trader sell bias.
 * Immediately returns API_KEY_NOT_CONFIGURED with zero fetch calls when BIRDEYE_API_KEY is unset.
 */
export async function fetchBirdeyeBooster(
  mint: string,
  env: Env,
  opts: ConnectorOptions = {},
): Promise<BirdeyeBooster> {
  const apiKey = env.BIRDEYE_API_KEY?.trim();
  if (!apiKey) {
    return { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' };
  }

  const cleanMint = typeof mint === 'string' ? mint.trim() : '';
  if (!isValidSolanaAddress(cleanMint)) {
    return { available: false, unavailableReason: 'INVALID_MINT' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `birdeye:booster:${cleanMint}`;
  const cached = await cacheGet<BirdeyeBooster>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_BIRDEYE_TIMEOUT_MS;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-API-KEY': apiKey,
    'x-chain': 'solana',
  };

  const encodedMint = encodeURIComponent(cleanMint);
  const [secRes, overviewRes, tradersRes] = await Promise.all([
    fetchJsonWithTimeout<RawBirdeyeSecurityResponse>(
      `${BIRDEYE_BASE}/defi/token_security?address=${encodedMint}`,
      { method: 'GET', headers, timeoutMs },
      opts.fetchFn,
    ),
    fetchJsonWithTimeout<RawBirdeyeOverviewResponse>(
      `${BIRDEYE_BASE}/defi/token_overview?address=${encodedMint}`,
      { method: 'GET', headers, timeoutMs },
      opts.fetchFn,
    ),
    fetchJsonWithTimeout<RawBirdeyeTopTradersResponse>(
      `${BIRDEYE_BASE}/defi/v2/tokens/top_traders?address=${encodedMint}&time_frame=24h&sort_by=volume&sort_type=desc&offset=0&limit=10`,
      { method: 'GET', headers, timeoutMs },
      opts.fetchFn,
    ),
  ]);

  const sec = secRes.ok && secRes.data?.data ? secRes.data.data : null;
  const overview = overviewRes.ok && overviewRes.data?.data ? overviewRes.data.data : null;
  const traders = tradersRes.ok && tradersRes.data?.data ? tradersRes.data.data : null;

  if (!sec && !overview && !traders) {
    return {
      available: false,
      unavailableReason:
        secRes.unavailableReason ??
        overviewRes.unavailableReason ??
        tradersRes.unavailableReason ??
        'UPSTREAM_UNAVAILABLE',
    };
  }

  let transferFeePct: number | null = null;
  if (sec?.transferFeeEnable === false) {
    transferFeePct = 0;
  } else if (sec?.transferFeeEnable === true) {
    const bps = toFiniteNumber(sec.transferFeeData?.transferFeeBasisPoints);
    if (bps !== null) {
      transferFeePct = Number((bps / 100).toFixed(2));
    }
  }

  let topTraderSellBiasPct: number | null = null;
  const items = Array.isArray(traders?.items) ? traders.items : [];
  if (items.length > 0) {
    let buySum = 0;
    let sellSum = 0;
    for (const item of items) {
      buySum += Math.max(0, toFiniteNumber(item?.volumeBuy) ?? 0);
      sellSum += Math.max(0, toFiniteNumber(item?.volumeSell) ?? 0);
    }
    if (buySum + sellSum > 0) {
      topTraderSellBiasPct = Number(((sellSum / (buySum + sellSum)) * 100).toFixed(2));
    }
  } else if (overview) {
    const buyVal = toFiniteNumber(overview.vBuy24hUSD ?? overview.buy24h);
    const sellVal = toFiniteNumber(overview.vSell24hUSD ?? overview.sell24h);
    if (buyVal !== null && sellVal !== null && buyVal + sellVal > 0) {
      topTraderSellBiasPct = Number(((sellVal / (buyVal + sellVal)) * 100).toFixed(2));
    }
  }

  const booster: BirdeyeBooster = {
    available: true,
    top10HolderPct: sec
      ? toPercentFromFractionOrPct(sec.top10HolderPercent ?? sec.top10UserPercent)
      : null,
    ownerBalancePct: sec ? toPercentFromFractionOrPct(sec.ownerPercentage) : null,
    creatorBalancePct: sec ? toPercentFromFractionOrPct(sec.creatorPercentage) : null,
    isToken2022: sec && typeof sec.isToken2022 === 'boolean' ? sec.isToken2022 : null,
    transferFeePct,
    holderCount: overview ? toFiniteNumber(overview.holder) : null,
    uniqueWallet24h: overview ? toFiniteNumber(overview.uniqueWallet24h) : null,
    topTraderSellBiasPct,
    liquidityUsd: overview ? toFiniteNumber(overview.liquidity) : null,
  };

  await cacheSet(cacheKey, booster, CACHE_TTLS.PRO_BOOSTER_SEC, env.TAPCHECK_KV, nowMs);
  return booster;
}
