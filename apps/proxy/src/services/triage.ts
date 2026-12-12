import {
  NATIVE_SOL_SYSTEM_MINT,
  SAMPLE_MINTS,
  consolidateSolAmount,
  displayedExitCostPct,
  formatDisplayProbability,
  isCriticalSafetyCap,
  isValidSolanaAddress,
  safetyCapVerdict,
  toSolMint,
  type EnsembleAction,
  type TokenAuditResponse,
} from '@tapcheck/shared';
import { AppError, type Env } from '../types';
import { fetchBatchSpotPrices } from './alerts';
import { cacheGet, cacheSet } from './cache';
import { getTokenAudit, getWalletShield, type CoingeckoServiceOptions } from './coingecko';
import { computeExitReality1k, computeTokenSpreadVsCoingecko } from './jupiter';
import { extractVerdictFromForecast, type OpportunityVerdict } from './opportunities';
import { getSolBalance, getWalletSplHoldingsRpc } from './rpc';
import {
  looksLikeSkrDomain,
  resolveSkrDomainToWallet,
  type SkrCustomResolverFn,
} from './skrDomain';

export type TriageUrgency = 'EXIT_NOW' | 'TRIM_PROFIT' | 'WATCH_RISK' | 'HOLD';

export interface PortfolioTriageHolding {
  mint: string;
  symbol: string;
  name: string | null;
  imageUrl: string | null;
  amount: number;
  priceUsd: number | null;
  valueUsd: number | null;
  estimatedNetExitUsd: number | null;
  exitSlippagePct: number | null;
  /** Display-only exit cost: max(measured gap, Jupiter impact); null => "Can't check right now". */
  exitCostPct: number | null;
  urgency: TriageUrgency;
  urgencyScore: number;
  suggestedSellPct: number;
  action: EnsembleAction | null;
  actionLabel: string;
  dropProb4hPct: number | null;
  dropProb24hPct: number | null;
  upsideProb24hPct: number | null;
  safetyCapApplied: boolean;
  riskScore: number | null;
  tp1Usd: number | null;
  slUsd: number | null;
  reason: string;
  auditAvailable: boolean;
  blinkUrl: string;
}

export interface WalletTriageResponse {
  walletAddress: string;
  resolvedFromSkr: string | null;
  totalValueUsd: number;
  atRiskValueUsd: number;
  estimatedTotalNetExitUsd: number;
  unquotedCount: number;
  unquotedValueUsd: number;
  urgentCount: number;
  headline: string;
  holdings: PortfolioTriageHolding[];
  warnings: string[];
  updatedAt: string;
  cached: boolean;
}

export interface TriageServiceOptions extends CoingeckoServiceOptions {
  resolveSkrDomainFn?: SkrCustomResolverFn;
  nowFn?: () => number;
  auditTimeoutMs?: number;
  getWalletShieldFn?: typeof getWalletShield;
  getTokenAuditFn?: typeof getTokenAudit;
  getWalletSplHoldingsFn?: typeof getWalletSplHoldingsRpc;
  getSolBalanceFn?: typeof getSolBalance;
  fetchBatchSpotPricesFn?: typeof fetchBatchSpotPrices;
}

const TRIAGE_CACHE_TTL_SEC = 60;
const DUST_VALUE_USD_THRESHOLD = 5;
const MAX_TRIAGE_HOLDINGS = 6;
const AUDIT_CONCURRENCY = 6;
const DEFAULT_AUDIT_TIMEOUT_MS = 6500;

const STABLE_MINTS = new Set<string>([SAMPLE_MINTS.USDC, SAMPLE_MINTS.USDT]);
const STABLE_SYMBOLS = new Set<string>(['USDC', 'USDT']);

const URGENCY_RANK: Record<TriageUrgency, number> = {
  EXIT_NOW: 3,
  TRIM_PROFIT: 2,
  WATCH_RISK: 1,
  HOLD: 0,
};

interface CandidateHolding {
  mint: string;
  symbol: string | null;
  name: string | null;
  imageUrl: string | null;
  amount: number;
  priceUsd: number | null;
  valueUsd: number | null;
}

interface SolPieces {
  nativeAmounts: number[];
  wrappedAmounts: number[];
  priceUsd: number | null;
  imageUrl: string | null;
}

function newSolPieces(): SolPieces {
  return { nativeAmounts: [], wrappedAmounts: [], priceUsd: null, imageUrl: null };
}

function isSolMintLike(mint: string): boolean {
  const trimmed = mint.trim();
  return trimmed === NATIVE_SOL_SYSTEM_MINT || trimmed === SAMPLE_MINTS.SOL;
}

function addSolPiece(
  pieces: SolPieces,
  mint: string,
  amount: number,
  priceUsd: number | null,
  imageUrl: string | null,
): void {
  if (mint.trim() === NATIVE_SOL_SYSTEM_MINT) {
    pieces.nativeAmounts.push(amount);
  } else {
    pieces.wrappedAmounts.push(amount);
  }
  if (pieces.priceUsd === null && typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0) {
    pieces.priceUsd = priceUsd;
  }
  if (pieces.imageUrl === null && imageUrl) {
    pieces.imageUrl = imageUrl;
  }
}

function buildSolCandidate(pieces: SolPieces, priceUsd: number | null): CandidateHolding | null {
  const amount = consolidateSolAmount(pieces);
  if (amount <= 0) return null;
  const price = pieces.priceUsd ?? priceUsd;
  return {
    mint: SAMPLE_MINTS.SOL,
    symbol: 'SOL',
    name: 'Solana',
    imageUrl: pieces.imageUrl,
    amount,
    priceUsd: price,
    valueUsd: price !== null ? amount * price : null,
  };
}

function roundUsd(value: number): number {
  return Number(value.toFixed(2));
}

function resolveLivePriceUsd(...prices: Array<number | null | undefined>): number | null {
  let sawZero = false;
  for (const p of prices) {
    if (typeof p === 'number' && Number.isFinite(p)) {
      if (p > 0) return p;
      if (p === 0) sawZero = true;
    }
  }
  return sawZero ? 0 : null;
}

function resolveHoldingRawValueUsd(
  candidate: CandidateHolding,
  audit: TokenAuditResponse,
): { priceUsd: number | null; rawValueUsd: number | null } {
  const priceUsd = resolveLivePriceUsd(
    candidate.priceUsd,
    audit.token?.priceUsd,
    audit.primaryPool?.priceUsd,
  );
  let rawValueUsd: number | null = null;
  if (candidate.valueUsd !== null && Number.isFinite(candidate.valueUsd) && candidate.valueUsd > 0) {
    rawValueUsd = candidate.valueUsd;
  } else if (priceUsd !== null) {
    rawValueUsd = candidate.amount * priceUsd;
  } else if (candidate.valueUsd !== null && Number.isFinite(candidate.valueUsd)) {
    rawValueUsd = candidate.valueUsd;
  }
  return { priceUsd, rawValueUsd };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  // Prevent unhandled rejection if the underlying promise rejects after timeout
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

function mapActionToLabel(action: EnsembleAction | null | undefined): string {
  switch (action) {
    case 'STOP_LOSS_RISK':
      return 'Exit Risk';
    case 'TAKE_PROFIT':
      return 'Take Profit';
    case 'SCALE_OUT':
      return 'Trim';
    case 'HOLD':
      return 'Hold';
    case 'WAIT_NO_EDGE':
      return 'Wait';
    default:
      return 'Check';
  }
}

function mapVerdictToTriageLabel(verdict: OpportunityVerdict): string {
  switch (verdict) {
    case 'STRONG_BUY':
      return 'Strong Buy';
    case 'BUY':
      return 'Buy';
    case 'SELL':
      return 'Sell';
    case 'AVOID':
      return 'Avoid';
    case 'WAIT':
    default:
      return 'Wait';
  }
}

function selectExitSlippagePct(audit: TokenAuditResponse, valueUsd: number | null): number | null {
  const er = audit.exitReality;
  if (!er?.available) return null;
  if (valueUsd !== null && valueUsd >= 15_000 && typeof er.exit25kSlippagePct === 'number') {
    return er.exit25kSlippagePct;
  }
  if (valueUsd !== null && valueUsd >= 3_500 && typeof er.exit5kSlippagePct === 'number') {
    return er.exit5kSlippagePct;
  }
  if (typeof er.exit1kSlippagePct === 'number') {
    return er.exit1kSlippagePct;
  }
  return er.exitSlippagePct ?? null;
}

function selectExitCostPct(
  audit: TokenAuditResponse,
  exitSlippagePct: number | null,
): number | null {
  const er = audit.exitReality;
  if (!er?.available || exitSlippagePct === null) return null;
  return displayedExitCostPct({
    measuredGapPct: exitSlippagePct,
    jupiterImpactPct: er.priceImpactPct,
  });
}

function classifyHolding(
  candidate: CandidateHolding,
  audit: TokenAuditResponse,
): PortfolioTriageHolding {
  const symbol = audit.token?.symbol?.trim() || candidate.symbol?.trim() || candidate.mint.slice(0, 6);
  const name = audit.token?.name ?? candidate.name ?? null;
  const imageUrl = audit.token?.imageUrl ?? candidate.imageUrl ?? null;
  const { priceUsd, rawValueUsd } = resolveHoldingRawValueUsd(candidate, audit);
  const valueUsd = rawValueUsd !== null ? roundUsd(rawValueUsd) : null;

  const forecast = audit.ensembleForecast?.available ? audit.ensembleForecast : null;
  const dropProb4hPct = forecast?.dropProb4hPct ?? null;
  const dropProb24hPct = forecast?.dropProb24hPct ?? null;
  const upsideProb24hPct = forecast?.upsideProb24hPct ?? null;
  const action = forecast?.action ?? null;
  const verdict = extractVerdictFromForecast(forecast);
  const safetyCapApplied = forecast?.safetyCapApplied ?? false;
  const criticalRug = audit.rugCheck?.criticalRiskFlag ?? false;

  const exitSlippagePct = selectExitSlippagePct(audit, valueUsd);
  const exitCostPct = selectExitCostPct(audit, exitSlippagePct);
  const estimatedNetExitUsd =
    exitCostPct !== null && valueUsd !== null
      ? Math.min(valueUsd, roundUsd(Math.max(0, valueUsd * (1 - Math.min(99, Math.max(0, exitCostPct)) / 100))))
      : 0;

  let urgency: TriageUrgency = 'HOLD';
  let suggestedSellPct = 0;

  // Shared contract: critical cap => Sell now (EXIT_NOW); non-critical cap => Sell some (TRIM_PROFIT).
  const capCritical = isCriticalSafetyCap({
    rugCritical: criticalRug,
    safetyCapReason: forecast?.safetyCapReason,
  });
  const capVerdict = safetyCapVerdict({ safetyCapApplied, critical: capCritical });

  if (
    verdict === 'AVOID' ||
    action === 'STOP_LOSS_RISK' ||
    capVerdict === 'Sell now' ||
    criticalRug ||
    (dropProb4hPct !== null && dropProb4hPct >= 55) ||
    (exitCostPct !== null && exitCostPct >= 10)
  ) {
    urgency = 'EXIT_NOW';
    suggestedSellPct = 100;
  } else if (
    verdict === 'SELL' ||
    capVerdict === 'Sell some' ||
    action === 'TAKE_PROFIT' ||
    action === 'SCALE_OUT' ||
    (dropProb24hPct !== null && dropProb24hPct >= 58)
  ) {
    urgency = 'TRIM_PROFIT';
    suggestedSellPct =
      capVerdict === 'Sell some'
        ? 75
        : action === 'TAKE_PROFIT' || verdict === 'SELL'
          ? 50
          : 25;
  } else if (
    (dropProb24hPct !== null && dropProb24hPct >= 45) ||
    (dropProb4hPct !== null && dropProb4hPct >= 40) ||
    (exitCostPct !== null && exitCostPct >= 3) ||
    audit.riskScore.overallStatus === 'DANGER'
  ) {
    urgency = 'WATCH_RISK';
    suggestedSellPct = 25;
  }

  const tierBase = URGENCY_RANK[urgency] * 25;
  const rawRiskSignal =
    (dropProb4hPct ?? 0) * 0.4 +
    (dropProb24hPct ?? 0) * 0.25 +
    Math.min(25, Math.max(0, exitCostPct ?? 0) * 1.5) +
    (safetyCapApplied || criticalRug ? 15 : 0);
  const urgencyScore = Math.min(100, Math.round(tierBase + Math.min(25, rawRiskSignal * 0.25)));

  const reasonParts: string[] = [];
  if (safetyCapApplied && forecast?.safetyCapReason) {
    reasonParts.push(forecast.safetyCapReason);
  } else if (criticalRug) {
    reasonParts.push('RugCheck flagged critical contract risk');
  }
  if (dropProb4hPct !== null && dropProb4hPct >= 40) {
    reasonParts.push(`4h drop risk ${formatDisplayProbability(dropProb4hPct)}`);
  }
  if (dropProb24hPct !== null && dropProb24hPct >= 45) {
    reasonParts.push(`24h drop risk ${formatDisplayProbability(dropProb24hPct)}`);
  }
  if (exitCostPct !== null && exitCostPct >= 3) {
    reasonParts.push(`${exitCostPct.toFixed(1)}% exit slippage`);
  }
  if (reasonParts.length === 0) {
    reasonParts.push(
      forecast?.plainSummary ||
        (urgency === 'HOLD'
          ? 'Low near-term drop risk with healthy exit liquidity.'
          : 'Elevated volatility — monitor exit liquidity.'),
    );
  }

  return {
    mint: candidate.mint,
    symbol,
    name,
    imageUrl,
    amount: candidate.amount,
    priceUsd,
    valueUsd,
    estimatedNetExitUsd,
    exitSlippagePct,
    exitCostPct,
    urgency,
    urgencyScore,
    suggestedSellPct,
    action,
    actionLabel: verdict ? mapVerdictToTriageLabel(verdict) : mapActionToLabel(action),
    dropProb4hPct,
    dropProb24hPct,
    upsideProb24hPct,
    safetyCapApplied,
    riskScore: audit.riskScore?.totalScore ?? null,
    tp1Usd: forecast?.takeProfitZone?.tp1Usd ?? null,
    slUsd: forecast?.stopLossZone?.slUsd ?? null,
    reason: reasonParts.join(' · '),
    auditAvailable: true,
    blinkUrl: `/api/actions/sell/${candidate.mint}`,
  };
}

function buildDegradedHolding(candidate: CandidateHolding): PortfolioTriageHolding {
  const symbol = candidate.symbol?.trim() || candidate.mint.slice(0, 6);
  const valueUsd =
    candidate.valueUsd !== null
      ? roundUsd(candidate.valueUsd)
      : candidate.priceUsd !== null && candidate.priceUsd > 0
        ? roundUsd(candidate.amount * candidate.priceUsd)
        : null;

  return {
    mint: candidate.mint,
    symbol,
    name: candidate.name,
    imageUrl: candidate.imageUrl,
    amount: candidate.amount,
    priceUsd: candidate.priceUsd,
    valueUsd,
    estimatedNetExitUsd: 0,
    exitSlippagePct: null,
    exitCostPct: null,
    urgency: 'WATCH_RISK',
    urgencyScore: 15,
    suggestedSellPct: 0,
    action: null,
    actionLabel: 'Check',
    dropProb4hPct: null,
    dropProb24hPct: null,
    upsideProb24hPct: null,
    safetyCapApplied: false,
    riskScore: null,
    tp1Usd: null,
    slUsd: null,
    reason: 'Live audit temporarily unavailable — open token to retry.',
    auditAvailable: false,
    blinkUrl: `/api/actions/sell/${candidate.mint}`,
  };
}

function formatHeadline(holdings: PortfolioTriageHolding[], atRiskValueUsd: number): string {
  if (holdings.length === 0) {
    return 'No non-stable token positions above $5 found in this wallet.';
  }
  const urgent = holdings.filter(
    (h) => h.urgency === 'EXIT_NOW' || h.urgency === 'TRIM_PROFIT',
  );
  if (urgent.length === 0) {
    return `${holdings.length} position${holdings.length === 1 ? '' : 's'} checked — no urgent exit risk detected.`;
  }
  const top = urgent[0];
  const riskUsdText = atRiskValueUsd > 0 ? ` ($${Math.round(atRiskValueUsd).toLocaleString('en-US')} at risk)` : '';
  return `${urgent.length} position${urgent.length === 1 ? '' : 's'} flagged for exit or trim${riskUsdText} — ${top.symbol} is highest urgency.`;
}

function isStableHolding(mint: string, symbol: string | null): boolean {
  if (STABLE_MINTS.has(mint)) return true;
  if (symbol && STABLE_SYMBOLS.has(symbol.trim().toUpperCase())) return true;
  return false;
}

export async function getWalletTriage(
  rawAddr: string,
  env: Env,
  opts: TriageServiceOptions = {},
): Promise<WalletTriageResponse> {
  const trimmed = typeof rawAddr === 'string' ? rawAddr.trim() : '';
  let walletAddress = trimmed;
  let resolvedFromSkr: string | null = null;

  if (looksLikeSkrDomain(trimmed)) {
    const resolved = await resolveSkrDomainToWallet(trimmed, env, opts.resolveSkrDomainFn);
    walletAddress = resolved.address;
    resolvedFromSkr = resolved.displayName;
  } else if (!isValidSolanaAddress(trimmed)) {
    throw new AppError(
      400,
      'INVALID_WALLET',
      'Wallet parameter must be a valid Solana Base58 address or .skr domain',
    );
  }

  const nowMs = opts.nowFn ? opts.nowFn() : Date.now();
  const cacheKey = `wallet_triage:${walletAddress}`;
  const cached = await cacheGet<WalletTriageResponse>(cacheKey, env.TAPCHECK_KV, nowMs);
  if (cached) {
    return {
      ...cached,
      resolvedFromSkr,
      cached: true,
    };
  }

  const fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const getShieldFn = opts.getWalletShieldFn ?? getWalletShield;
  const getAuditFn = opts.getTokenAuditFn ?? getTokenAudit;
  const getSplFn = opts.getWalletSplHoldingsFn ?? getWalletSplHoldingsRpc;
  const getSolFn = opts.getSolBalanceFn ?? getSolBalance;
  const getBatchPricesFn = opts.fetchBatchSpotPricesFn ?? fetchBatchSpotPrices;

  const warnings: string[] = [];
  let shield: Awaited<ReturnType<typeof getWalletShield>> | null = null;
  try {
    shield = await getShieldFn(walletAddress, env, opts);
    if (shield.warnings.length > 0) {
      warnings.push(...shield.warnings);
    }
  } catch (err) {
    warnings.push(
      `WALLET_SHIELD_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const candidates: CandidateHolding[] = [];

  if (shield?.balances.available && Array.isArray(shield.balances.items) && shield.balances.items.length > 0) {
    const solPieces = newSolPieces();
    for (const item of shield.balances.items) {
      if (!item.mint || item.amount <= 0) continue;
      if (isStableHolding(item.mint, item.symbol)) continue;
      if (isSolMintLike(item.mint)) {
        addSolPiece(solPieces, item.mint, item.amount, item.priceUsd, item.imageUrl ?? null);
        continue;
      }
      candidates.push({
        mint: item.mint,
        symbol: item.symbol,
        name: item.name,
        imageUrl: item.imageUrl ?? null,
        amount: item.amount,
        priceUsd: item.priceUsd,
        valueUsd: item.valueUsd,
      });
    }

    if (shield.solBalance !== null && shield.solBalance > 0) {
      solPieces.nativeAmounts.push(shield.solBalance);
    }
    if (consolidateSolAmount(solPieces) > 0) {
      let solPrice: number | null = solPieces.priceUsd;
      if (solPrice === null) {
        try {
          const prices = await getBatchPricesFn([SAMPLE_MINTS.SOL], env, opts);
          solPrice = prices.get(SAMPLE_MINTS.SOL) ?? null;
        } catch {
          // Price will be resolved during token audit if available
        }
      }
      const solCandidate = buildSolCandidate(solPieces, solPrice);
      if (solCandidate) candidates.push(solCandidate);
    }
  } else {
    let splHoldings: Array<{ mint: string; amount: number; decimals: number }> = [];
    let rpcFailed = false;
    try {
      splHoldings = await getSplFn(walletAddress, env, fetchFn);
    } catch (err) {
      rpcFailed = true;
      warnings.push(
        `RPC_HOLDINGS_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let solBalance = shield?.solBalance ?? null;
    if (solBalance === null) {
      try {
        solBalance = await getSolFn(walletAddress, env, fetchFn);
      } catch (err) {
        if (!rpcFailed) {
          warnings.push(
            `SOL_BALANCE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    const solPieces = newSolPieces();
    const nonStableSpl: Array<{ mint: string; amount: number; decimals: number }> = [];
    for (const h of splHoldings) {
      if (!(h.amount > 0) || isStableHolding(h.mint, null)) continue;
      if (isSolMintLike(h.mint)) {
        addSolPiece(solPieces, h.mint, h.amount, null, null);
      } else {
        nonStableSpl.push(h);
      }
    }
    if (solBalance !== null && solBalance > 0) {
      solPieces.nativeAmounts.push(solBalance);
    }
    const hasSolAmount = consolidateSolAmount(solPieces) > 0;

    const mintsToPrice = nonStableSpl.map((h) => h.mint);
    if (hasSolAmount) {
      mintsToPrice.push(SAMPLE_MINTS.SOL);
    }

    const priceMap =
      mintsToPrice.length > 0
        ? await getBatchPricesFn(mintsToPrice, env, opts).catch(() => new Map<string, number>())
        : new Map<string, number>();

    for (const h of nonStableSpl) {
      const priceUsd = priceMap.get(h.mint) ?? null;
      candidates.push({
        mint: h.mint,
        symbol: null,
        name: null,
        imageUrl: null,
        amount: h.amount,
        priceUsd,
        valueUsd: priceUsd !== null ? h.amount * priceUsd : null,
      });
    }

    if (hasSolAmount) {
      const solCandidate = buildSolCandidate(solPieces, priceMap.get(SAMPLE_MINTS.SOL) ?? null);
      if (solCandidate) candidates.push(solCandidate);
    }
  }

  // Filter out dust (< $5 when priced) and select top 6 by USD value
  const filtered = candidates.filter((c) => {
    const val = c.valueUsd ?? (c.priceUsd !== null ? c.amount * c.priceUsd : null);
    if (val !== null && val < DUST_VALUE_USD_THRESHOLD) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const valA = a.valueUsd ?? (a.priceUsd !== null ? a.amount * a.priceUsd : null);
    const valB = b.valueUsd ?? (b.priceUsd !== null ? b.amount * b.priceUsd : null);
    if (valA !== null && valB !== null) return valB - valA;
    if (valA !== null) return -1;
    if (valB !== null) return 1;
    return b.amount - a.amount;
  });

  const selected = filtered.slice(0, MAX_TRIAGE_HOLDINGS);
  const auditTimeoutMs = opts.auditTimeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS;
  const holdings: PortfolioTriageHolding[] = [];

  for (let i = 0; i < selected.length; i += AUDIT_CONCURRENCY) {
    const chunk = selected.slice(i, i + AUDIT_CONCURRENCY);
    const settled = await Promise.allSettled(
      chunk.map((candidate) =>
        withTimeout(
          getAuditFn(candidate.mint, env, {
            spreadLookupFn: computeTokenSpreadVsCoingecko,
            exitRealityLookupFn: computeExitReality1k,
            ...opts,
          }),
          auditTimeoutMs,
          candidate.symbol ?? candidate.mint,
        ),
      ),
    );

    for (let j = 0; j < chunk.length; j += 1) {
      const candidate = chunk[j];
      const res = settled[j];
      if (res.status === 'fulfilled') {
        const audit = res.value;
        if (isStableHolding(candidate.mint, audit.token?.symbol ?? candidate.symbol)) {
          continue;
        }
        const { rawValueUsd } = resolveHoldingRawValueUsd(candidate, audit);
        if (
          (rawValueUsd !== null && rawValueUsd < DUST_VALUE_USD_THRESHOLD) ||
          (!audit.found && rawValueUsd === null)
        ) {
          continue;
        }
        holdings.push(classifyHolding(candidate, audit));
      } else {
        const msg = res.reason instanceof Error ? res.reason.message : String(res.reason);
        warnings.push(`AUDIT_PARTIAL_FAILURE (${candidate.symbol ?? candidate.mint}): ${msg}`);
        const degraded = buildDegradedHolding(candidate);
        if (degraded.valueUsd === null || degraded.valueUsd >= DUST_VALUE_USD_THRESHOLD) {
          holdings.push(degraded);
        }
      }
    }
  }

  holdings.sort((a, b) => {
    const rankDiff = URGENCY_RANK[b.urgency] - URGENCY_RANK[a.urgency];
    if (rankDiff !== 0) return rankDiff;
    const scoreDiff = b.urgencyScore - a.urgencyScore;
    if (scoreDiff !== 0) return scoreDiff;
    return (b.valueUsd ?? 0) - (a.valueUsd ?? 0);
  });

  const totalValueUsd = roundUsd(
    holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0),
  );
  const quotedHoldings = holdings.filter((h) => h.exitSlippagePct !== null);
  const unquotedHoldings = holdings.filter((h) => h.exitSlippagePct === null);
  const unquotedCount = unquotedHoldings.length;
  const unquotedValueUsd = roundUsd(
    unquotedHoldings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0),
  );
  const estimatedTotalNetExitUsd = roundUsd(
    quotedHoldings.reduce((sum, h) => sum + (h.estimatedNetExitUsd ?? 0), 0),
  );
  const urgentHoldings = holdings.filter(
    (h) => h.urgency === 'EXIT_NOW' || h.urgency === 'TRIM_PROFIT',
  );
  const urgentCount = urgentHoldings.length;
  const atRiskValueUsd = roundUsd(
    urgentHoldings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0),
  );

  const response: WalletTriageResponse = {
    walletAddress,
    resolvedFromSkr,
    totalValueUsd,
    atRiskValueUsd,
    estimatedTotalNetExitUsd,
    unquotedCount,
    unquotedValueUsd,
    urgentCount,
    headline: formatHeadline(holdings, atRiskValueUsd),
    holdings,
    warnings: Array.from(new Set(warnings)),
    updatedAt: new Date(nowMs).toISOString(),
    cached: false,
  };

  await cacheSet(cacheKey, response, TRIAGE_CACHE_TTL_SEC, env.TAPCHECK_KV, nowMs);
  return response;
}
