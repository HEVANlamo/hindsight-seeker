import {
  SAMPLE_MINTS,
  displayedExitCostPct,
  isCriticalSafetyCap,
  type TokenAuditResponse,
} from '@tapcheck/shared';
import { RateLimitError, resolveCoingeckoMode, type Env } from '../types';
import { CACHE_TTLS, cacheGet, cacheGetStale, cacheSetWithStale } from './cache';
import {
  getTokenAudit,
  getTokenAuditCacheKey,
  type CoingeckoServiceOptions,
} from './coingecko';
import { computeExitReality1k, computeTokenSpreadVsCoingecko } from './jupiter';

export const OPPORTUNITIES_CACHE_KEY = 'opportunities:solana:v1';

export type OpportunityVerdict = 'STRONG_BUY' | 'BUY' | 'WAIT' | 'SELL' | 'AVOID';

export const VERDICT_LABELS: Record<OpportunityVerdict, string> = {
  STRONG_BUY: 'STRONG BUY',
  BUY: 'BUY',
  WAIT: 'WAIT',
  SELL: 'SELL',
  AVOID: 'AVOID',
};

export interface TrackedOpportunityToken {
  mint: string;
  symbol: string;
  name: string;
}

export const TRACKED_OPPORTUNITY_TOKENS: readonly TrackedOpportunityToken[] = [
  { mint: SAMPLE_MINTS.SOL, symbol: 'SOL', name: 'Solana' },
  { mint: SAMPLE_MINTS.JUP, symbol: 'JUP', name: 'Jupiter' },
  { mint: SAMPLE_MINTS.BONK, symbol: 'BONK', name: 'Bonk' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat' },
  { mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC' },
  { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', symbol: 'WETH', name: 'Wrapped Ether (Wormhole)' },
  { mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', symbol: 'PYTH', name: 'Pyth Network' },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium' },
  { mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito' },
  { mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', symbol: 'RENDER', name: 'Render Token' },
  { mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', symbol: 'ORCA', name: 'Orca' },
  { mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS', symbol: 'KMNO', name: 'Kamino' },
] as const;

export interface OpportunityItem {
  mint: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  verdict: OpportunityVerdict;
  verdictLabel: string;
  confidencePct: number;
  rewardRiskRatio: number | null;
  estTradingCostPct: number | null;
  thesisSentence: string;
  cachedAt: string;
  stale: boolean;
}

export interface OpportunitiesResponse {
  updatedAt: string;
  cached: boolean;
  items: OpportunityItem[];
}

export interface OpportunitiesServiceOptions extends CoingeckoServiceOptions {
  getTokenAuditFn?: typeof getTokenAudit;
  maxUncachedRefreshes?: number;
  maxConcurrency?: number;
  auditTimeoutMs?: number;
  tokens?: readonly TrackedOpportunityToken[];
}

const DEFAULT_MAX_UNCACHED_REFRESHES = 2;
const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_AUDIT_TIMEOUT_MS = 4500;
const PARTIAL_WARMUP_TTL_SEC = 30;

const VERDICT_RANK: Record<OpportunityVerdict, number> = {
  STRONG_BUY: 4,
  BUY: 3,
  SELL: 2,
  WAIT: 1,
  AVOID: 0,
};

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  promise.catch(() => undefined);
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(() => {
      reject(new Error(`Audit timed out after ${timeoutMs}ms for ${label}`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
  });
}

/**
 * Extracts a canonical 5-state verdict from an ensembleForecast object (when Workstream 1
 * fields are present) without requiring compile-time coupling to Workstream 1 types.
 */
export function extractVerdictFromForecast(forecast: unknown): OpportunityVerdict | null {
  if (!forecast || typeof forecast !== 'object') return null;
  const raw = (forecast as Record<string, unknown>).verdict;
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase().replace(/\s+/g, '_');
  if (
    normalized === 'STRONG_BUY' ||
    normalized === 'BUY' ||
    normalized === 'WAIT' ||
    normalized === 'SELL' ||
    normalized === 'AVOID'
  ) {
    return normalized;
  }
  return null;
}

function extractWorkstreamFields(forecastObj: Record<string, unknown> | null): {
  confidencePct: number | null;
  rewardRiskRatio: number | null;
  estTradingCostPct: number | null;
  thesisSentence: string | null;
  verdictLabel: string | null;
} {
  if (!forecastObj) {
    return {
      confidencePct: null,
      rewardRiskRatio: null,
      estTradingCostPct: null,
      thesisSentence: null,
      verdictLabel: null,
    };
  }

  const keyLevels =
    forecastObj.keyLevels && typeof forecastObj.keyLevels === 'object'
      ? (forecastObj.keyLevels as Record<string, unknown>)
      : null;
  const whyThisCall =
    forecastObj.whyThisCall && typeof forecastObj.whyThisCall === 'object'
      ? (forecastObj.whyThisCall as Record<string, unknown>)
      : null;

  const rawConf = isFiniteNum(forecastObj.confidencePct)
    ? forecastObj.confidencePct
    : isFiniteNum(forecastObj.overallConfidencePct)
      ? forecastObj.overallConfidencePct
      : null;

  const rawRr = isFiniteNum(forecastObj.rewardRiskRatio)
    ? forecastObj.rewardRiskRatio
    : keyLevels && isFiniteNum(keyLevels.rewardRiskRatio)
      ? keyLevels.rewardRiskRatio
      : null;

  const rawCost = isFiniteNum(forecastObj.estTradingCostPct)
    ? forecastObj.estTradingCostPct
    : keyLevels && isFiniteNum(keyLevels.estTradingCostPct)
      ? keyLevels.estTradingCostPct
      : null;

  const rawThesis =
    typeof forecastObj.thesisSentence === 'string' && forecastObj.thesisSentence.trim().length > 0
      ? forecastObj.thesisSentence.trim()
      : whyThisCall &&
          typeof whyThisCall.thesisSentence === 'string' &&
          whyThisCall.thesisSentence.trim().length > 0
        ? whyThisCall.thesisSentence.trim()
        : whyThisCall && typeof whyThisCall.thesis === 'string' && whyThisCall.thesis.trim().length > 0
          ? whyThisCall.thesis.trim()
          : null;

  const rawVerdictLabel =
    typeof forecastObj.verdictLabel === 'string' && forecastObj.verdictLabel.trim().length > 0
      ? forecastObj.verdictLabel.trim()
      : null;

  return {
    confidencePct: rawConf !== null ? clampPct(rawConf) : null,
    rewardRiskRatio: rawRr !== null && rawRr >= 0 ? Number(rawRr.toFixed(2)) : null,
    estTradingCostPct: rawCost !== null && rawCost >= 0 ? Number(rawCost.toFixed(2)) : null,
    thesisSentence: rawThesis,
    verdictLabel: rawVerdictLabel,
  };
}

function computeLegacyTradingCostPct(audit: TokenAuditResponse): number | null {
  const er = audit.exitReality;
  if (!er?.available) return null;
  const measuredGapPct = er.exit1kSlippagePct ?? er.exitSlippagePct ?? null;
  const cost = displayedExitCostPct({
    measuredGapPct,
    jupiterImpactPct: er.priceImpactPct ?? null,
  });
  return isFiniteNum(cost) ? Number(Math.max(0, cost).toFixed(2)) : null;
}

function computeLegacyRewardRiskRatio(
  priceUsd: number | null,
  tp1Usd: number | null | undefined,
  slUsd: number | null | undefined,
): number | null {
  if (!isFinitePositive(priceUsd) || !isFinitePositive(tp1Usd) || !isFinitePositive(slUsd)) {
    return null;
  }
  const reward = tp1Usd - priceUsd;
  const risk = priceUsd - slUsd;
  if (reward <= 0 || risk <= 0) return null;
  return Number((reward / risk).toFixed(2));
}

function buildPlainThesisFallback(
  symbol: string,
  verdict: OpportunityVerdict,
  estTradingCostPct: number | null,
  rewardRiskRatio: number | null,
  criticalSafety: boolean,
): string {
  if (verdict === 'AVOID') {
    if (criticalSafety) {
      return `${symbol} failed safety checks — avoid trading.`;
    }
    if (estTradingCostPct !== null && estTradingCostPct > 3) {
      return `${symbol} trading cost exceeds 3% — avoid entry.`;
    }
    return `${symbol} shows steep downside risk — avoid new exposure.`;
  }
  if (verdict === 'STRONG_BUY') {
    return rewardRiskRatio !== null
      ? `${symbol} shows strong upside alignment (${rewardRiskRatio.toFixed(1)}x reward vs risk).`
      : `${symbol} shows aligned trend, buyer flow, and clean safety.`;
  }
  if (verdict === 'BUY') {
    return rewardRiskRatio !== null
      ? `${symbol} holds a constructive edge (${rewardRiskRatio.toFixed(1)}x reward vs risk).`
      : `${symbol} shows positive buyer flow with clean safety.`;
  }
  if (verdict === 'SELL') {
    return `${symbol} faces weakening trend and rising downside pressure.`;
  }
  return `${symbol} is range-bound with unclear edge after trading costs.`;
}

export function mapAuditToOpportunityItem(
  token: TrackedOpportunityToken,
  audit: TokenAuditResponse,
  nowIso: string,
  stale: boolean,
): OpportunityItem {
  const symbol = audit.token?.symbol?.trim() || token.symbol;
  const name = audit.token?.name?.trim() || token.name;
  const imageUrl = audit.token?.imageUrl ?? null;

  const forecast = audit.ensembleForecast?.available ? audit.ensembleForecast : null;
  const forecastObj = forecast ? (forecast as unknown as Record<string, unknown>) : null;
  const ws = extractWorkstreamFields(forecastObj);

  const rawPrice = audit.token?.priceUsd ?? audit.primaryPool?.priceUsd ?? forecast?.currentPriceUsd ?? null;
  const priceUsd = isFinitePositive(rawPrice) ? rawPrice : null;

  const rawChange = audit.token?.priceChange24hPct ?? audit.primaryPool?.priceChange24hPct ?? null;
  const priceChange24hPct = isFiniteNum(rawChange) ? Number(rawChange.toFixed(2)) : null;

  const estTradingCostPct = ws.estTradingCostPct ?? computeLegacyTradingCostPct(audit);
  const rewardRiskRatio =
    ws.rewardRiskRatio ??
    computeLegacyRewardRiskRatio(
      priceUsd,
      forecast?.takeProfitZone?.tp1Usd,
      forecast?.stopLossZone?.slUsd,
    );

  const criticalSafety =
    Boolean(audit.rugCheck?.criticalRiskFlag) ||
    isCriticalSafetyCap({
      rugCritical: audit.rugCheck?.criticalRiskFlag,
      safetyCapReason: forecast?.safetyCapReason,
    });

  let verdict: OpportunityVerdict = extractVerdictFromForecast(forecastObj) ?? 'WAIT';

  if (extractVerdictFromForecast(forecastObj) === null && forecast) {
    const drop4h = forecast.dropProb4hPct ?? 50;
    const drop24h = forecast.dropProb24hPct ?? 50;
    const upside24h = forecast.upsideProb24hPct ?? 50;
    const highTradingCost = estTradingCostPct !== null && estTradingCostPct > 3;

    if (
      criticalSafety ||
      highTradingCost ||
      (forecast.action === 'STOP_LOSS_RISK' && (forecast.safetyCapApplied || drop4h >= 60))
    ) {
      verdict = 'AVOID';
    } else if (forecast.action === 'HOLD') {
      const strongEdge = upside24h >= 58 || upside24h - drop24h >= 25;
      const rrOk = rewardRiskRatio === null || rewardRiskRatio >= 1.6;
      verdict = !forecast.safetyCapApplied && strongEdge && rrOk ? 'STRONG_BUY' : 'BUY';
    } else if (
      forecast.action === 'TAKE_PROFIT' ||
      forecast.action === 'SCALE_OUT' ||
      forecast.action === 'STOP_LOSS_RISK'
    ) {
      verdict = 'SELL';
    } else {
      verdict = 'WAIT';
    }
  }

  let confidencePct: number;
  if (ws.confidencePct !== null) {
    confidencePct = ws.confidencePct;
  } else if (!forecast) {
    confidencePct = 0;
  } else if (verdict === 'STRONG_BUY' || verdict === 'BUY') {
    confidencePct = clampPct(forecast.upsideProb24hPct ?? 55);
  } else if (verdict === 'SELL') {
    confidencePct = clampPct(Math.max(forecast.dropProb24hPct ?? 55, forecast.dropProb4hPct ?? 0));
  } else if (verdict === 'AVOID') {
    confidencePct = clampPct(
      Math.max(
        forecast.dropProb24hPct ?? 70,
        forecast.dropProb4hPct ?? 70,
        criticalSafety ? 85 : 70,
      ),
    );
  } else {
    const spread = Math.abs((forecast.upsideProb24hPct ?? 50) - (forecast.dropProb24hPct ?? 50));
    confidencePct = clampPct(Math.max(35, Math.min(75, 65 - spread * 0.5)));
  }

  const verdictLabel = ws.verdictLabel ?? VERDICT_LABELS[verdict];
  const thesisSentence =
    ws.thesisSentence ??
    buildPlainThesisFallback(symbol, verdict, estTradingCostPct, rewardRiskRatio, criticalSafety);

  return {
    mint: token.mint,
    symbol,
    name,
    imageUrl,
    priceUsd,
    priceChange24hPct,
    verdict,
    verdictLabel,
    confidencePct,
    rewardRiskRatio,
    estTradingCostPct,
    thesisSentence,
    cachedAt: audit.fetchedAt || nowIso,
    stale,
  };
}

export function buildPendingOpportunityItem(
  token: TrackedOpportunityToken,
  nowIso: string,
): OpportunityItem {
  return {
    mint: token.mint,
    symbol: token.symbol,
    name: token.name,
    imageUrl: null,
    priceUsd: null,
    priceChange24hPct: null,
    verdict: 'WAIT',
    verdictLabel: VERDICT_LABELS.WAIT,
    confidencePct: 0,
    rewardRiskRatio: null,
    estTradingCostPct: null,
    thesisSentence: 'Live audit pending — open token to refresh.',
    cachedAt: nowIso,
    stale: true,
  };
}

export function rankOpportunityItems(items: readonly OpportunityItem[]): OpportunityItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = VERDICT_RANK[b.verdict] - VERDICT_RANK[a.verdict];
    if (rankDiff !== 0) return rankDiff;
    if (a.stale !== b.stale) return a.stale ? 1 : -1;
    const aHasPrice = a.priceUsd !== null;
    const bHasPrice = b.priceUsd !== null;
    if (aHasPrice !== bHasPrice) return aHasPrice ? -1 : 1;
    const confDiff = b.confidencePct - a.confidencePct;
    if (confDiff !== 0) return confDiff;
    const rrDiff = (b.rewardRiskRatio ?? -1) - (a.rewardRiskRatio ?? -1);
    if (rrDiff !== 0) return rrDiff;
    return a.symbol.localeCompare(b.symbol);
  });
}

/**
 * Returns ranked verdicts for the core liquid Solana universe backed by KV-cached token audits.
 * Strictly bounds uncached upstream refreshes per request and aborts immediately on 429s
 * so CoinGecko/GeckoTerminal rate limits never trigger a fan-out storm.
 */
export async function getTrackedOpportunities(
  env: Env,
  opts: OpportunitiesServiceOptions = {},
): Promise<OpportunitiesResponse> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const cachedResponse = await cacheGet<OpportunitiesResponse>(
    OPPORTUNITIES_CACHE_KEY,
    env.TAPCHECK_KV,
    nowMs,
  );
  if (cachedResponse) {
    return {
      ...cachedResponse,
      cached: true,
    };
  }

  const tokens = opts.tokens ?? TRACKED_OPPORTUNITY_TOKENS;
  const mode = resolveCoingeckoMode(env);
  const getAuditFn = opts.getTokenAuditFn ?? getTokenAudit;
  const maxUncachedRefreshes = Math.max(
    0,
    Math.floor(opts.maxUncachedRefreshes ?? DEFAULT_MAX_UNCACHED_REFRESHES),
  );
  const maxConcurrency = Math.min(
    2,
    Math.max(1, Math.floor(opts.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY)),
  );
  const auditTimeoutMs = opts.auditTimeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS;

  type TokenCacheSlot = {
    token: TrackedOpportunityToken;
    audit: TokenAuditResponse | null;
    stale: boolean;
    needsRefresh: boolean;
    hasAnyCache: boolean;
  };

  const slots: TokenCacheSlot[] = await Promise.all(
    tokens.map(async (token) => {
      const key = getTokenAuditCacheKey(mode, token.mint);
      const fresh = await cacheGet<TokenAuditResponse>(key, env.TAPCHECK_KV, nowMs);
      if (fresh) {
        return {
          token,
          audit: fresh,
          stale: false,
          needsRefresh: false,
          hasAnyCache: true,
        };
      }
      const staleAudit = await cacheGetStale<TokenAuditResponse>(key, env.TAPCHECK_KV, nowMs);
      if (staleAudit) {
        return {
          token,
          audit: staleAudit,
          stale: true,
          needsRefresh: true,
          hasAnyCache: true,
        };
      }
      return {
        token,
        audit: null,
        stale: true,
        needsRefresh: true,
        hasAnyCache: false,
      };
    }),
  );

  // Refresh completely uncached tokens first, then stale tokens, up to maxUncachedRefreshes.
  const refreshTargets = [
    ...slots.filter((s) => s.needsRefresh && !s.hasAnyCache),
    ...slots.filter((s) => s.needsRefresh && s.hasAnyCache),
  ].slice(0, maxUncachedRefreshes);

  const auditOpts: CoingeckoServiceOptions = {
    spreadLookupFn: computeTokenSpreadVsCoingecko,
    exitRealityLookupFn: computeExitReality1k,
    ...opts,
  };

  let rateLimited = false;
  for (let i = 0; i < refreshTargets.length; i += maxConcurrency) {
    if (rateLimited) break;
    const chunk = refreshTargets.slice(i, i + maxConcurrency);
    const settled = await Promise.allSettled(
      chunk.map((slot) =>
        withTimeout(
          getAuditFn(slot.token.mint, env, auditOpts),
          auditTimeoutMs,
          slot.token.symbol,
        ),
      ),
    );

    for (let j = 0; j < chunk.length; j += 1) {
      const slot = chunk[j];
      const res = settled[j];
      if (res.status === 'fulfilled') {
        slot.audit = res.value;
        slot.stale = false;
      } else if (res.reason instanceof RateLimitError) {
        rateLimited = true;
      }
    }
  }

  const anyRealAudit = slots.some((s) => s.audit !== null);
  if (!anyRealAudit) {
    const staleResponse = await cacheGetStale<OpportunitiesResponse>(
      OPPORTUNITIES_CACHE_KEY,
      env.TAPCHECK_KV,
      nowMs,
    );
    if (staleResponse) {
      return {
        ...staleResponse,
        cached: true,
        items: staleResponse.items.map((item) => ({ ...item, stale: true })),
      };
    }
  }

  const rawItems: OpportunityItem[] = slots.map((slot) =>
    slot.audit
      ? mapAuditToOpportunityItem(slot.token, slot.audit, nowIso, slot.stale)
      : buildPendingOpportunityItem(slot.token, nowIso),
  );

  const items = rankOpportunityItems(rawItems);
  const response: OpportunitiesResponse = {
    updatedAt: nowIso,
    cached: false,
    items,
  };

  if (anyRealAudit) {
    const allAuditsResolved = slots.every((s) => s.audit !== null && !s.stale);
    const freshTtl = allAuditsResolved
      ? CACHE_TTLS.OPPORTUNITIES_SOLANA_SEC
      : PARTIAL_WARMUP_TTL_SEC;
    await cacheSetWithStale(
      OPPORTUNITIES_CACHE_KEY,
      response,
      freshTtl,
      env.TAPCHECK_KV,
      nowMs,
      CACHE_TTLS.OPPORTUNITIES_SOLANA_STALE_SEC,
    );
  }

  return response;
}
