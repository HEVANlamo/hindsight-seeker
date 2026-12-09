import type { CryptopanicBooster } from '@tapcheck/shared';
import type { Env } from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheSet,
  fetchJsonWithTimeout,
  toFiniteNumber,
  type ConnectorOptions,
} from './cache';

const CRYPTOPANIC_POSTS_URL = 'https://cryptopanic.com/api/v1/posts/';
const DEFAULT_CRYPTOPANIC_TIMEOUT_MS = 2000;

interface RawCryptoPanicPost {
  title?: unknown;
  published_at?: unknown;
  votes?: {
    negative?: unknown;
    positive?: unknown;
    toxic?: unknown;
    important?: unknown;
  } | null;
}

interface RawCryptoPanicResponse {
  count?: unknown;
  results?: unknown;
}

/**
 * Optional CryptoPanic booster: fetches recent bearish news alerts for a token symbol.
 * Immediately returns API_KEY_NOT_CONFIGURED with zero fetch calls when CRYPTOPANIC_API_KEY is unset.
 */
export async function fetchCryptoPanicAlerts(
  symbol: string,
  env: Env,
  opts: ConnectorOptions = {},
): Promise<CryptopanicBooster> {
  const apiKey = env.CRYPTOPANIC_API_KEY?.trim();
  if (!apiKey) {
    return { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' };
  }

  const cleanSymbol =
    typeof symbol === 'string'
      ? symbol
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
      : '';
  if (!cleanSymbol) {
    return { available: false, unavailableReason: 'SYMBOL_UNAVAILABLE' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `cryptopanic:alerts:${cleanSymbol}`;
  const cached = await cacheGet<CryptopanicBooster>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const url = `${CRYPTOPANIC_POSTS_URL}?auth_token=${encodeURIComponent(apiKey)}&currencies=${encodeURIComponent(cleanSymbol)}&filter=bearish&public=true`;
  const res = await fetchJsonWithTimeout<RawCryptoPanicResponse>(
    url,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: opts.timeoutMs ?? DEFAULT_CRYPTOPANIC_TIMEOUT_MS,
    },
    opts.fetchFn,
  );

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return {
      available: false,
      unavailableReason: res.unavailableReason ?? 'UPSTREAM_UNAVAILABLE',
    };
  }

  const rawResults: RawCryptoPanicPost[] = Array.isArray(res.data.results)
    ? res.data.results.filter((p): p is RawCryptoPanicPost => Boolean(p && typeof p === 'object'))
    : [];

  const cutoffMs = nowMs - 86_400_000;
  const recentPosts = rawResults.filter((post) => {
    if (typeof post.published_at !== 'string' || !post.published_at.trim()) {
      return true;
    }
    const parsed = Date.parse(post.published_at);
    return !Number.isFinite(parsed) || parsed >= cutoffMs;
  });

  let bearishCount24h = 0;
  let bullishCount24h = 0;
  for (const post of recentPosts) {
    const pos = toFiniteNumber(post.votes?.positive) ?? 0;
    const neg = (toFiniteNumber(post.votes?.negative) ?? 0) + (toFiniteNumber(post.votes?.toxic) ?? 0);
    if (pos > neg && pos > 0) {
      bullishCount24h += 1;
    } else {
      bearishCount24h += 1;
    }
  }

  const totalPosts24h = recentPosts.length;
  const firstHeadline = recentPosts.find(
    (p) => typeof p.title === 'string' && p.title.trim().length > 0,
  )?.title;
  const bearishHeadline = typeof firstHeadline === 'string' ? firstHeadline.trim() : null;

  const totalDirectional = bearishCount24h + bullishCount24h;
  const sentimentScore =
    totalDirectional > 0
      ? Number(((bullishCount24h - bearishCount24h) / totalDirectional).toFixed(4))
      : 0;

  const booster: CryptopanicBooster = {
    available: true,
    bearishCount24h,
    bullishCount24h,
    totalPosts24h,
    bearishHeadline,
    sentimentScore,
  };

  await cacheSet(cacheKey, booster, CACHE_TTLS.CRYPTOPANIC_SEC, env.TAPCHECK_KV, nowMs);
  return booster;
}
