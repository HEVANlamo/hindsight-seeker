import { SAMPLE_MINTS, isValidSolanaAddress, type RugCheckSummary } from '@tapcheck/shared';
import type { Env } from '../types';
import {
  CACHE_TTLS,
  cacheGet,
  cacheSet,
  fetchJsonWithTimeout,
  toFiniteNumber,
  type ConnectorOptions,
} from './cache';

const RUGCHECK_SUMMARY_BASE = 'https://api.rugcheck.xyz/v1/tokens';
const DEFAULT_RUGCHECK_TIMEOUT_MS = 2500;
const CRITICAL_RISK_PATTERN = /(rug|unlocked|insider|honeypot)/i;
const CANONICAL_NATIVE_OR_STABLE_MINTS = new Set<string>([
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
]);

interface RawRugCheckRisk {
  name?: unknown;
  value?: unknown;
  description?: unknown;
  score?: unknown;
  level?: unknown;
}

interface RawRugCheckMarket {
  lp?: {
    lpLockedPct?: unknown;
    lpBurned?: unknown;
    quoteUSD?: unknown;
  } | null;
}

interface RawRugCheckSummary {
  score?: unknown;
  score_normalised?: unknown;
  scoreNormalized?: unknown;
  lpLockedPct?: unknown;
  lpBurned?: unknown;
  mintAuthority?: unknown;
  mintAuthorityActive?: unknown;
  freezeAuthority?: unknown;
  freezeAuthorityActive?: unknown;
  insiderRiskFlag?: unknown;
  detectedInsider?: unknown;
  insidersDetected?: unknown;
  graphInsidersDetected?: unknown;
  risks?: unknown;
  markets?: unknown;
}

function buildUnavailableRugCheck(mint: string, unavailableReason: string): RugCheckSummary {
  return {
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
    unavailableReason,
  };
}

function isDangerLevel(level: unknown): boolean {
  if (typeof level !== 'string') return false;
  const norm = level.trim().toLowerCase();
  return norm === 'danger' || norm === 'critical' || norm === 'error';
}

function riskPriorityRank(level: unknown): number {
  if (isDangerLevel(level)) return 3;
  if (typeof level === 'string' && level.trim().toLowerCase() === 'warn') return 2;
  return 1;
}

function parseAuthorityFlag(
  explicitActive: unknown,
  authorityFieldPresent: boolean,
  authorityFieldVal: unknown,
  risks: RawRugCheckRisk[],
  pattern: RegExp,
): boolean | null {
  if (typeof explicitActive === 'boolean') {
    return explicitActive;
  }
  if (authorityFieldPresent) {
    if (authorityFieldVal === null || authorityFieldVal === undefined) {
      return false;
    }
    if (typeof authorityFieldVal === 'string') {
      return authorityFieldVal.trim().length > 0;
    }
    return Boolean(authorityFieldVal);
  }
  const hasFlagRisk = risks.some((r) => {
    const text = `${typeof r.name === 'string' ? r.name : ''} ${typeof r.description === 'string' ? r.description : ''}`;
    return pattern.test(text) && riskPriorityRank(r.level) >= 2;
  });
  return hasFlagRisk ? true : null;
}

/**
 * Fetches token safety & LP lock summary from RugCheck with 2.5s timeout and 300s KV cache.
 * Never throws; returns a graceful unavailable summary on upstream failure.
 */
export async function fetchRugCheckSummary(
  mint: string,
  env: Env,
  opts: ConnectorOptions = {},
): Promise<RugCheckSummary> {
  const cleanMint = typeof mint === 'string' ? mint.trim() : '';
  if (!isValidSolanaAddress(cleanMint)) {
    return buildUnavailableRugCheck(cleanMint, 'INVALID_MINT');
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `rugcheck:summary:v2:${cleanMint}`;
  const cached = await cacheGet<RugCheckSummary>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return cached;
  }

  const url = `${RUGCHECK_SUMMARY_BASE}/${encodeURIComponent(cleanMint)}/report/summary`;
  const res = await fetchJsonWithTimeout<RawRugCheckSummary>(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Hindsight-Proxy/5.0',
      },
      timeoutMs: opts.timeoutMs ?? DEFAULT_RUGCHECK_TIMEOUT_MS,
    },
    opts.fetchFn,
  );

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return buildUnavailableRugCheck(cleanMint, res.unavailableReason ?? 'UPSTREAM_UNAVAILABLE');
  }

  const raw = res.data;
  const risks: RawRugCheckRisk[] = Array.isArray(raw.risks)
    ? raw.risks.filter((r): r is RawRugCheckRisk => Boolean(r && typeof r === 'object'))
    : [];
  const markets: RawRugCheckMarket[] = Array.isArray(raw.markets)
    ? raw.markets.filter((m): m is RawRugCheckMarket => Boolean(m && typeof m === 'object'))
    : [];

  const rugScore = toFiniteNumber(raw.score);
  const rawSnakeNorm = toFiniteNumber(raw.score_normalised);
  const rawCamelNorm = toFiniteNumber(raw.scoreNormalized);
  let rugScoreNormalized: number | null = null;
  if (rawSnakeNorm !== null) {
    // RugCheck API `score_normalised` is always on a 0..100 scale (e.g. 1 => 0.01, 100 => 1.0).
    const scaled = rawSnakeNorm / 100;
    rugScoreNormalized = Number(Math.min(1, Math.max(0, scaled)).toFixed(4));
  } else if (rawCamelNorm !== null) {
    let scaled: number;
    if (rawCamelNorm > 1) {
      scaled = rawCamelNorm / 100;
    } else if (rawCamelNorm === 1) {
      // Only treat camelCase scoreNormalized === 1 as 100% risk if rugScore confirms >= 1000.
      scaled = rugScore !== null && rugScore >= 1000 ? 1 : 0.01;
    } else {
      scaled = rawCamelNorm;
    }
    rugScoreNormalized = Number(Math.min(1, Math.max(0, scaled)).toFixed(4));
  } else if (rugScore !== null) {
    rugScoreNormalized = Number(Math.min(1, Math.max(0, rugScore / 5000)).toFixed(4));
  }

  let lpLockedPct = toFiniteNumber(raw.lpLockedPct);
  if (lpLockedPct === null && markets.length > 0) {
    let bestQuote = -1;
    for (const m of markets) {
      const pct = toFiniteNumber(m.lp?.lpLockedPct);
      if (pct === null) continue;
      const quoteUsd = toFiniteNumber(m.lp?.quoteUSD) ?? 0;
      if (quoteUsd >= bestQuote) {
        bestQuote = quoteUsd;
        lpLockedPct = pct;
      }
    }
  }

  let lpBurned: boolean | null = typeof raw.lpBurned === 'boolean' ? raw.lpBurned : null;
  if (lpBurned === null && markets.length > 0) {
    const burnedFlags = markets
      .map((m) => m.lp?.lpBurned)
      .filter((v): v is boolean => typeof v === 'boolean');
    if (burnedFlags.length > 0) {
      lpBurned = burnedFlags.some(Boolean);
    }
  }

  const mintAuthorityActive = parseAuthorityFlag(
    raw.mintAuthorityActive,
    'mintAuthority' in raw,
    raw.mintAuthority,
    risks,
    /mint\s*authority/i,
  );
  const freezeAuthorityActive = parseAuthorityFlag(
    raw.freezeAuthorityActive,
    'freezeAuthority' in raw,
    raw.freezeAuthority,
    risks,
    /freeze\s*authority/i,
  );

  const insiderRiskFlag = Boolean(
    raw.insiderRiskFlag === true ||
      raw.detectedInsider === true ||
      (Array.isArray(raw.insidersDetected) && raw.insidersDetected.length > 0) ||
      (typeof raw.graphInsidersDetected === 'number' && raw.graphInsidersDetected > 0) ||
      risks.some((r) =>
        /insider/i.test(
          `${typeof r.name === 'string' ? r.name : ''} ${typeof r.description === 'string' ? r.description : ''}`,
        ),
      ),
  );

  const dangerKeywordRisk = risks.some((r) => {
    if (!isDangerLevel(r.level)) return false;
    const text = `${typeof r.name === 'string' ? r.name : ''} ${typeof r.description === 'string' ? r.description : ''}`;
    return CRITICAL_RISK_PATTERN.test(text);
  });

  const hasLpLiquidityRisk = risks.some((r) => {
    const text = `${typeof r.name === 'string' ? r.name : ''} ${typeof r.description === 'string' ? r.description : ''}`;
    return /(\blp\b|liquidity)/i.test(text);
  });

  const isCanonicalAsset = CANONICAL_NATIVE_OR_STABLE_MINTS.has(cleanMint);
  const unlockedLpWithRisk =
    !isCanonicalAsset &&
    lpLockedPct !== null &&
    lpLockedPct < 10 &&
    lpBurned !== true &&
    ((rugScoreNormalized !== null && rugScoreNormalized >= 0.25) ||
      (rugScore !== null && rugScore >= 1000) ||
      hasLpLiquidityRisk);

  const criticalRiskFlag = Boolean(
    dangerKeywordRisk ||
      (rugScore !== null && rugScore >= 2000) ||
      unlockedLpWithRisk,
  );

  const sortedRisks = [...risks].sort((a, b) => {
    const rankDiff = riskPriorityRank(b.level) - riskPriorityRank(a.level);
    if (rankDiff !== 0) return rankDiff;
    return (toFiniteNumber(b.score) ?? 0) - (toFiniteNumber(a.score) ?? 0);
  });

  const topRiskFlags: string[] = [];
  const seenFlags = new Set<string>();
  for (const r of sortedRisks) {
    const label =
      (typeof r.name === 'string' && r.name.trim()) ||
      (typeof r.description === 'string' && r.description.trim()) ||
      '';
    if (label && !seenFlags.has(label)) {
      seenFlags.add(label);
      topRiskFlags.push(label);
      if (topRiskFlags.length >= 6) break;
    }
  }

  const summary: RugCheckSummary = {
    available: true,
    mint: cleanMint,
    rugScore,
    rugScoreNormalized,
    lpLockedPct,
    lpBurned,
    mintAuthorityActive,
    freezeAuthorityActive,
    insiderRiskFlag,
    criticalRiskFlag,
    topRiskFlags,
  };

  await cacheSet(cacheKey, summary, CACHE_TTLS.RUGCHECK_SEC, env.TAPCHECK_KV, nowMs);
  return summary;
}
