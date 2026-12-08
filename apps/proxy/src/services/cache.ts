import { RateLimitError } from '../types';

export const CACHE_TTLS = {
  TOKEN_AUDIT_SEC: 45,
  TOKEN_INFO_SEC: 120,
  WALLET_SHIELD_SEC: 30,
  SIWS_NONCE_SEC: 300,
  RADAR_SOLANA_SEC: 60,
  HINDSIGHT_MIRROR_SEC: 60,
  HINDSIGHT_DAILY_SEC: 300,
  HINDSIGHT_ENDLESS_SEC: 1800,
  HINDSIGHT_ENDLESS_STALE_SEC: 7200,
  HINDSIGHT_STALE_SEC: 3600,
  HINDSIGHT_SOL_OHLCV_SEC: 300,
  TOKEN_SEARCH_SEC: 300,
  HINDSIGHT_RATE_LIMIT_WINDOW_SEC: 60,
  HINDSIGHT_RATE_LIMIT_MAX_PER_MIN: 60,
} as const;

interface CacheEnvelope<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEnvelope<unknown>>();
const rateLimitMemoryStore = new Map<string, { count: number; expiresAt: number }>();

export function clearRateLimitMemoryStore(): void {
  rateLimitMemoryStore.clear();
}

export function clearMemoryCache(): void {
  memoryCache.clear();
  rateLimitMemoryStore.clear();
}

export async function cacheGet<T>(
  key: string,
  kv?: KVNamespace,
  nowMs: number = Date.now(),
): Promise<T | null> {
  const memEntry = memoryCache.get(key);
  if (memEntry) {
    if (memEntry.expiresAt > nowMs) {
      return memEntry.value as T;
    }
    memoryCache.delete(key);
  }

  if (!kv) {
    return null;
  }

  try {
    const raw = await kv.get(key, 'json');
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const envelope = raw as Partial<CacheEnvelope<T>>;
    if (typeof envelope.expiresAt !== 'number' || envelope.expiresAt <= nowMs) {
      return null;
    }
    memoryCache.set(key, {
      value: envelope.value,
      expiresAt: envelope.expiresAt,
    });
    return envelope.value as T;
  } catch {
    return null;
  }
}

export async function cacheSet<T>(
  key: string,
  value: T,
  ttlSeconds: number,
  kv?: KVNamespace,
  nowMs: number = Date.now(),
): Promise<void> {
  const safeTtl = Math.max(1, ttlSeconds);
  const expiresAt = nowMs + safeTtl * 1000;
  const envelope: CacheEnvelope<T> = { value, expiresAt };

  memoryCache.set(key, envelope);

  if (!kv) {
    return;
  }

  try {
    // Cloudflare KV enforces a minimum expirationTtl of 60 seconds;
    // logical TTL is enforced via envelope.expiresAt on read.
    await kv.put(key, JSON.stringify(envelope), {
      expirationTtl: Math.max(60, Math.ceil(safeTtl)),
    });
  } catch {
    // Non-fatal: isolate memory cache still holds the entry.
  }
}

export async function cacheDelete(key: string, kv?: KVNamespace): Promise<void> {
  memoryCache.delete(key);
  if (!kv) {
    return;
  }
  try {
    await kv.delete(key);
  } catch {
    // Ignore KV delete errors
  }
}

export function staleKey(key: string): string {
  return `${key}:stale`;
}

export async function cacheSetWithStale<T>(
  key: string,
  value: T,
  freshTtlSec: number,
  kv?: KVNamespace,
  nowMs: number = Date.now(),
  staleTtlSec: number = CACHE_TTLS.HINDSIGHT_STALE_SEC,
): Promise<void> {
  await Promise.all([
    cacheSet(key, value, freshTtlSec, kv, nowMs),
    cacheSet(staleKey(key), value, Math.max(freshTtlSec, staleTtlSec), kv, nowMs),
  ]);
}

export async function cacheGetStale<T>(
  key: string,
  kv?: KVNamespace,
  nowMs: number = Date.now(),
): Promise<T | null> {
  return cacheGet<T>(staleKey(key), kv, nowMs);
}

function normalizeRateLimitIp(clientIp?: string): string {
  if (!clientIp) return 'anonymous';
  const firstHop = clientIp.split(',')[0]?.trim();
  return firstHop && firstHop.length > 0 ? firstHop : 'anonymous';
}

export interface KvRateLimitOptions {
  nowMs?: number;
  maxRequests?: number;
  windowSec?: number;
}

/**
 * Fixed-window per-IP rate limiter backed by Cloudflare KV (plus isolate memory guard).
 */
export async function enforceKvIpRateLimit(
  scope: string,
  clientIp: string | undefined,
  kv?: KVNamespace,
  opts: KvRateLimitOptions = {},
): Promise<void> {
  const nowMs = opts.nowMs ?? Date.now();
  const maxRequests = opts.maxRequests ?? CACHE_TTLS.HINDSIGHT_RATE_LIMIT_MAX_PER_MIN;
  const windowSec = Math.max(1, opts.windowSec ?? CACHE_TTLS.HINDSIGHT_RATE_LIMIT_WINDOW_SEC);
  const windowMs = windowSec * 1000;
  const windowIndex = Math.floor(nowMs / windowMs);
  const windowEndMs = (windowIndex + 1) * windowMs;
  const ip = normalizeRateLimitIp(clientIp);
  const key = `rl:${scope}:${ip}:${windowIndex}`;

  for (const [entryKey, bucket] of rateLimitMemoryStore.entries()) {
    if (bucket.expiresAt <= nowMs) {
      rateLimitMemoryStore.delete(entryKey);
    }
  }

  let currentCount = 0;
  const memBucket = rateLimitMemoryStore.get(key);
  if (memBucket && memBucket.expiresAt > nowMs) {
    currentCount = memBucket.count;
  }

  if (kv) {
    try {
      const raw = (await kv.get(key, 'json')) as { count?: unknown } | null;
      if (raw && typeof raw.count === 'number' && Number.isFinite(raw.count)) {
        currentCount = Math.max(currentCount, raw.count);
      }
    } catch {
      // Fall back to isolate memory count on KV read error.
    }
  }

  if (currentCount >= maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
    throw new RateLimitError(
      retryAfterSeconds,
      `Rate limit exceeded (${maxRequests} requests/${windowSec}s per IP)`,
    );
  }

  const nextCount = currentCount + 1;
  rateLimitMemoryStore.set(key, { count: nextCount, expiresAt: windowEndMs });

  if (kv) {
    try {
      await kv.put(key, JSON.stringify({ count: nextCount }), {
        expirationTtl: Math.max(60, Math.ceil(windowSec)),
      });
    } catch {
      // Non-fatal: isolate memory counter still enforces locally.
    }
  }
}
