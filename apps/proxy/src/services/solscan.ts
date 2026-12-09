import { isValidSolanaAddress, type SolscanBooster } from '@tapcheck/shared';
import type { Env } from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheSet,
  fetchJsonWithTimeout,
  toFiniteNumber,
  type ConnectorOptions,
} from './cache';

const SOLSCAN_TRANSFER_URL = 'https://pro-api.solscan.io/v2.0/token/transfer';
const DEFAULT_SOLSCAN_TIMEOUT_MS = 2000;
const WHALE_TRANSFER_USD_THRESHOLD = 10_000;

interface RawSolscanTransfer {
  block_time?: unknown;
  value?: unknown;
  flow?: unknown;
}

interface RawSolscanTransferResponse {
  success?: unknown;
  data?: unknown;
}

/**
 * Optional Solscan Pro v2 booster: tracks recent large/whale token transfers and velocity spikes.
 * Immediately returns API_KEY_NOT_CONFIGURED with zero fetch calls when SOLSCAN_API_KEY is unset.
 */
export async function fetchSolscanWhaleVelocity(
  mint: string,
  env: Env,
  opts: ConnectorOptions = {},
): Promise<SolscanBooster> {
  const apiKey = env.SOLSCAN_API_KEY?.trim();
  if (!apiKey) {
    return { available: false, unavailableReason: 'API_KEY_NOT_CONFIGURED' };
  }

  const cleanMint = typeof mint === 'string' ? mint.trim() : '';
  if (!isValidSolanaAddress(cleanMint)) {
    return { available: false, unavailableReason: 'INVALID_MINT' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `solscan:whale:${cleanMint}`;
  const cached = await cacheGet<SolscanBooster>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const url = `${SOLSCAN_TRANSFER_URL}?address=${encodeURIComponent(cleanMint)}&page=1&page_size=40&sort_by=block_time&sort_order=desc`;
  const res = await fetchJsonWithTimeout<RawSolscanTransferResponse>(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        token: apiKey,
      },
      timeoutMs: opts.timeoutMs ?? DEFAULT_SOLSCAN_TIMEOUT_MS,
    },
    opts.fetchFn,
  );

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return {
      available: false,
      unavailableReason: res.unavailableReason ?? 'UPSTREAM_UNAVAILABLE',
    };
  }

  if (res.data.success === false) {
    return { available: false, unavailableReason: 'UPSTREAM_ERROR' };
  }

  const rows: RawSolscanTransfer[] = Array.isArray(res.data.data)
    ? res.data.data.filter((r): r is RawSolscanTransfer => Boolean(r && typeof r === 'object'))
    : [];

  const nowSec = Math.floor(nowMs / 1000);
  const cutoff1h = nowSec - 3600;
  const cutoff24h = nowSec - 86400;

  let whaleTransferCount1h = 0;
  let whaleTransferCount24h = 0;
  let allTransfers1h = 0;
  let allTransfers24h = 0;
  let whaleVolumeUsd1h = 0;
  let hasUsdValues1h = false;
  let whaleNetOutflowUsd1h = 0;
  let hasFlow1h = false;

  for (const row of rows) {
    const bt = toFiniteNumber(row.block_time);
    if (bt === null || bt < cutoff24h) continue;
    allTransfers24h += 1;

    const valUsd = toFiniteNumber(row.value);
    const isWhale = valUsd !== null && valUsd >= WHALE_TRANSFER_USD_THRESHOLD;
    if (isWhale) {
      whaleTransferCount24h += 1;
    }

    if (bt >= cutoff1h) {
      allTransfers1h += 1;
      if (isWhale && valUsd !== null) {
        whaleTransferCount1h += 1;
        whaleVolumeUsd1h += valUsd;
        hasUsdValues1h = true;

        if (typeof row.flow === 'string') {
          const flow = row.flow.trim().toLowerCase();
          if (flow === 'out') {
            whaleNetOutflowUsd1h += valUsd;
            hasFlow1h = true;
          } else if (flow === 'in') {
            whaleNetOutflowUsd1h -= valUsd;
            hasFlow1h = true;
          }
        }
      }
    }
  }

  const velocitySpikeRatio =
    whaleTransferCount24h > 0
      ? Number((whaleTransferCount1h / Math.max(0.25, whaleTransferCount24h / 24)).toFixed(2))
      : allTransfers24h > 0
        ? Number((allTransfers1h / Math.max(0.25, allTransfers24h / 24)).toFixed(2))
        : 0;

  const booster: SolscanBooster = {
    available: true,
    whaleTransferCount1h,
    whaleTransferCount24h,
    whaleVolumeUsd1h: hasUsdValues1h ? Number(whaleVolumeUsd1h.toFixed(2)) : 0,
    whaleNetOutflowUsd1h: hasFlow1h ? Number(whaleNetOutflowUsd1h.toFixed(2)) : null,
    velocitySpikeRatio,
  };

  await cacheSet(cacheKey, booster, CACHE_TTLS.PRO_BOOSTER_SEC, env.TAPCHECK_KV, nowMs);
  return booster;
}
