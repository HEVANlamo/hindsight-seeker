import {
  SAMPLE_MINTS,
  buildPredictionReceiptHash,
  isValidSolanaAddress,
  sha256Hex,
  type ConvictionTier,
  type EnsembleAction,
  type PredictionGradeStatus,
  type PredictionHorizonGrade,
  type PredictionLedgerEntry,
  type RecordPredictionRequest,
  type RadarResponse,
  type TokenAuditResponse,
  type TrackRecordResponse,
} from '@tapcheck/shared';
import {
  AppError,
  resolveDevnetRpcUrls,
  resolveMainnetRpcUrl,
  type Env,
} from '../types';
import { fetchBatchSpotPrices } from './alerts';
import {
  getSolanaLongTailRadar,
  getTokenAudit,
  type CoingeckoServiceOptions,
} from './coingecko';
import { computeExitReality1k, computeTokenSpreadVsCoingecko } from './jupiter';
import { extractVerdictFromForecast, type OpportunityVerdict } from './opportunities';

export { buildPredictionReceiptHash, sha256Hex };

export type PredictionMemoCluster = 'devnet' | 'mainnet-beta';
export type StoredPredictionLedgerEntry = PredictionLedgerEntry & {
  memoCluster?: PredictionMemoCluster | null;
  safetyCapApplied?: boolean;
  verdict?: OpportunityVerdict;
};
export type AttachPredictionMemoInput = {
  entryId: string;
  mint: string;
  memoTxSignature?: string;
  memoCluster?: PredictionMemoCluster | null;
  walletAddress?: string;
};
export type RecordUserPredictionInput =
  | (RecordPredictionRequest & {
      memoCluster?: PredictionMemoCluster | null;
      entryId?: string;
    })
  | (Partial<RecordPredictionRequest> & AttachPredictionMemoInput);

export const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
export const CORE_TRACKED_MINTS = [
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.JUP,
  SAMPLE_MINTS.BONK,
  WIF_MINT,
] as const;

export const PREDICTIONS_LEDGER_KV_KEY = 'predictions:ledger:v1';
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const MAX_LEDGER_ENTRIES = 200;

let memLedger: StoredPredictionLedgerEntry[] | null = null;
let memLedgerKvFailed = false;

export function clearTrackRecordMemoryStore(): void {
  memLedger = null;
  memLedgerKvFailed = false;
}

export interface LockPredictionInput {
  id?: string;
  mint: string;
  symbol?: string;
  lockedAt?: string;
  entryPriceUsd: number;
  action: EnsembleAction;
  dropProb4hPct: number;
  dropProb24hPct: number;
  upsideProb24hPct: number;
  agreementCount: number;
  convictionTier: ConvictionTier;
  tp1Usd?: number | null;
  slUsd?: number | null;
  receiptSha256?: string;
  memoTxSignature?: string | null;
  memoCluster?: PredictionMemoCluster | null;
  walletAddress?: string | null;
  safetyCapApplied?: boolean;
  verdict?: OpportunityVerdict;
}

export interface MemoVerificationResult {
  verified: boolean;
  reason?: string;
  code?: string;
}

export interface TrackRecordOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  autoSeedIfEmpty?: boolean;
  getTokenAuditFn?: typeof getTokenAudit;
  auditFn?: (mint: string, env: Env, opts: CoingeckoServiceOptions) => Promise<TokenAuditResponse>;
  radarFn?: (env: Env, opts: CoingeckoServiceOptions) => Promise<RadarResponse>;
  verifyMemoTxFn?: (params: {
    signature: string;
    cluster: PredictionMemoCluster;
    expectedReceiptPrefix: string;
    env: Env;
  }) => Promise<MemoVerificationResult>;
}

function resolveAuditFn(opts: TrackRecordOptions) {
  return opts.getTokenAuditFn ?? opts.auditFn ?? getTokenAudit;
}

function isValidLedgerEntry(value: unknown): value is StoredPredictionLedgerEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Partial<StoredPredictionLedgerEntry>;
  const validCluster =
    e.memoCluster === undefined ||
    e.memoCluster === null ||
    e.memoCluster === 'devnet' ||
    e.memoCluster === 'mainnet-beta';
  const validSafetyCap =
    e.safetyCapApplied === undefined || typeof e.safetyCapApplied === 'boolean';
  const validVerdict =
    e.verdict === undefined ||
    e.verdict === 'STRONG_BUY' ||
    e.verdict === 'BUY' ||
    e.verdict === 'WAIT' ||
    e.verdict === 'SELL' ||
    e.verdict === 'AVOID';
  return (
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    typeof e.mint === 'string' &&
    isValidSolanaAddress(e.mint) &&
    typeof e.lockedAt === 'string' &&
    Number.isFinite(Date.parse(e.lockedAt)) &&
    typeof e.entryPriceUsd === 'number' &&
    Number.isFinite(e.entryPriceUsd) &&
    e.entryPriceUsd > 0 &&
    validCluster &&
    validSafetyCap &&
    validVerdict
  );
}

export function canonicalizeUnsignedLegacyReceipts(
  entries: readonly StoredPredictionLedgerEntry[],
): { entries: StoredPredictionLedgerEntry[]; repairedCount: number } {
  let repairedCount = 0;
  const canonicalized = entries.map((entry) => {
    if (typeof entry.memoTxSignature === 'string' && entry.memoTxSignature.trim().length > 0) {
      return entry;
    }
    const canonicalHash = buildPredictionReceiptHash({
      mint: entry.mint,
      lockedAt: entry.lockedAt,
      entryPriceUsd: entry.entryPriceUsd,
      action: entry.action,
      dropProb4hPct: entry.dropProb4hPct,
      dropProb24hPct: entry.dropProb24hPct,
      upsideProb24hPct: entry.upsideProb24hPct,
    });
    if (entry.receiptSha256 === canonicalHash) {
      return entry;
    }
    repairedCount += 1;
    return {
      ...entry,
      receiptSha256: canonicalHash,
    };
  });
  return { entries: canonicalized, repairedCount };
}

async function readLedger(kv?: KVNamespace): Promise<StoredPredictionLedgerEntry[]> {
  let rawEntries: StoredPredictionLedgerEntry[] = [];
  let fromKv = false;
  if (kv) {
    try {
      const kvVal = await kv.get<unknown[]>(PREDICTIONS_LEDGER_KV_KEY, 'json');
      if (Array.isArray(kvVal)) {
        rawEntries = kvVal.filter(isValidLedgerEntry);
        fromKv = true;
      } else if (kvVal === null && memLedgerKvFailed && memLedger) {
        rawEntries = memLedger.filter(isValidLedgerEntry);
      }
    } catch {
      rawEntries = memLedger ? memLedger.filter(isValidLedgerEntry) : [];
    }
  } else {
    rawEntries = memLedger ? memLedger.filter(isValidLedgerEntry) : [];
  }

  const { entries, repairedCount } = canonicalizeUnsignedLegacyReceipts(rawEntries);
  if (repairedCount > 0) {
    if (fromKv && kv) {
      await writeLedger(entries, kv);
    } else {
      memLedger = entries;
    }
  }
  return entries;
}

async function writeLedger(
  entries: StoredPredictionLedgerEntry[],
  kv?: KVNamespace,
): Promise<void> {
  const sorted = [...entries].sort((a, b) => Date.parse(b.lockedAt) - Date.parse(a.lockedAt));
  // Preserve pending/locked entries first if trimming, plus newest entries
  let trimmed = sorted;
  if (sorted.length > MAX_LEDGER_ENTRIES) {
    const pending = sorted.filter((e) => e.status !== 'GRADED');
    const graded = sorted.filter((e) => e.status === 'GRADED');
    const remainingSlots = Math.max(0, MAX_LEDGER_ENTRIES - pending.length);
    trimmed = [...pending, ...graded.slice(0, remainingSlots)]
      .slice(0, MAX_LEDGER_ENTRIES)
      .sort((a, b) => Date.parse(b.lockedAt) - Date.parse(a.lockedAt));
  }

  memLedger = trimmed;
  if (kv) {
    try {
      await kv.put(PREDICTIONS_LEDGER_KV_KEY, JSON.stringify(trimmed));
      memLedgerKvFailed = false;
    } catch (err) {
      memLedgerKvFailed = true;
      console.warn(
        'KV put failed in writeLedger:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

function buildLedgerEntry(
  entryInput: LockPredictionInput,
  nowMs: number,
): StoredPredictionLedgerEntry {
  if (!isValidSolanaAddress(entryInput.mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana mint address');
  }
  if (!Number.isFinite(entryInput.entryPriceUsd) || entryInput.entryPriceUsd <= 0) {
    throw new AppError(400, 'INVALID_PRICE', 'entryPriceUsd must be a positive number');
  }

  const lockedAt = entryInput.lockedAt ?? new Date(nowMs).toISOString();
  const symbol = entryInput.symbol?.trim() || entryInput.mint.slice(0, 6);

  const receiptSha256 = buildPredictionReceiptHash({
    mint: entryInput.mint,
    lockedAt,
    entryPriceUsd: entryInput.entryPriceUsd,
    action: entryInput.action,
    dropProb4hPct: entryInput.dropProb4hPct,
    dropProb24hPct: entryInput.dropProb24hPct,
    upsideProb24hPct: entryInput.upsideProb24hPct,
  });

  const memoCluster: PredictionMemoCluster | null =
    entryInput.memoCluster === 'devnet' || entryInput.memoCluster === 'mainnet-beta'
      ? entryInput.memoCluster
      : entryInput.memoTxSignature
        ? 'devnet'
        : null;

  return {
    id: entryInput.id ?? crypto.randomUUID(),
    mint: entryInput.mint,
    symbol,
    lockedAt,
    entryPriceUsd: entryInput.entryPriceUsd,
    action: entryInput.action,
    dropProb4hPct: entryInput.dropProb4hPct,
    dropProb24hPct: entryInput.dropProb24hPct,
    upsideProb24hPct: entryInput.upsideProb24hPct,
    agreementCount: Math.max(0, Math.min(3, Math.round(entryInput.agreementCount))),
    convictionTier: entryInput.convictionTier,
    tp1Usd: entryInput.tp1Usd ?? null,
    slUsd: entryInput.slUsd ?? null,
    receiptSha256,
    memoTxSignature: entryInput.memoTxSignature ?? null,
    memoCluster,
    walletAddress: entryInput.walletAddress ?? null,
    ...(entryInput.safetyCapApplied !== undefined
      ? { safetyCapApplied: Boolean(entryInput.safetyCapApplied) }
      : {}),
    ...(entryInput.verdict !== undefined ? { verdict: entryInput.verdict } : {}),
    status: 'LOCKED',
    grade4h: null,
    grade24h: null,
  };
}

export async function lockPrediction(
  entryInput: LockPredictionInput,
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<StoredPredictionLedgerEntry> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const entry = buildLedgerEntry(entryInput, nowMs);

  const existing = await readLedger(env.TAPCHECK_KV);
  if (entry.memoTxSignature) {
    const dup = existing.find((e) => e.memoTxSignature === entry.memoTxSignature);
    if (dup) {
      return dup;
    }
  }

  await writeLedger([entry, ...existing], env.TAPCHECK_KV);
  return entry;
}

const BEARISH_EXIT_SIGNALS = new Set<string>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'STOP_LOSS_RISK',
  'SELL',
  'AVOID',
]);

const BULLISH_ENTRY_SIGNALS = new Set<string>([
  'HOLD',
  'STRONG_BUY',
  'BUY',
]);

export function evaluatePredictionHorizon(
  action: EnsembleAction | OpportunityVerdict,
  entryPriceUsd: number,
  resolvedPriceUsd: number,
  horizon: '4h' | '24h',
  gradedAt: string,
  verdict?: OpportunityVerdict | null,
): PredictionHorizonGrade {
  if (
    !Number.isFinite(entryPriceUsd) ||
    entryPriceUsd <= 0 ||
    !Number.isFinite(resolvedPriceUsd) ||
    resolvedPriceUsd <= 0
  ) {
    return {
      grade: 'NEUTRAL',
      realizedPct: 0,
      resolvedPriceUsd,
      gradedAt,
    };
  }

  const realizedPct = Number((((resolvedPriceUsd - entryPriceUsd) / entryPriceUsd) * 100).toFixed(2));
  let grade: PredictionHorizonGrade['grade'];
  const signal = verdict ?? action;

  if (BEARISH_EXIT_SIGNALS.has(signal)) {
    const thresholdPct = horizon === '4h' ? -1.0 : -2.0;
    grade = realizedPct <= thresholdPct ? 'HIT' : 'MISS';
  } else if (BULLISH_ENTRY_SIGNALS.has(signal)) {
    grade = realizedPct >= 0 ? 'HIT' : 'MISS';
  } else {
    grade = 'NEUTRAL';
  }

  return {
    grade,
    realizedPct,
    resolvedPriceUsd,
    gradedAt,
  };
}

export async function gradePendingPredictions(
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<{
  checkedCount: number;
  graded4hCount: number;
  graded24hCount: number;
  entries: PredictionLedgerEntry[];
}> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const gradedAt = new Date(nowMs).toISOString();
  const entries = await readLedger(env.TAPCHECK_KV);

  const mintsToFetch = new Set<string>();
  const pendingIndices: number[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.status === 'GRADED') continue;
    const lockedMs = Date.parse(entry.lockedAt);
    if (!Number.isFinite(lockedMs)) continue;

    const needs4h = entry.grade4h === null && lockedMs + FOUR_HOURS_MS <= nowMs;
    const needs24h = entry.grade24h === null && lockedMs + TWENTY_FOUR_HOURS_MS <= nowMs;
    if (needs4h || needs24h) {
      pendingIndices.push(i);
      mintsToFetch.add(entry.mint);
    }
  }

  if (pendingIndices.length === 0) {
    return {
      checkedCount: 0,
      graded4hCount: 0,
      graded24hCount: 0,
      entries,
    };
  }

  let priceByMint = new Map<string, number>();
  try {
    priceByMint = await fetchBatchSpotPrices(Array.from(mintsToFetch), env, opts);
  } catch {
    priceByMint = new Map<string, number>();
  }

  let graded4hCount = 0;
  let graded24hCount = 0;
  let modified = false;
  const updatedEntries = [...entries];

  for (const idx of pendingIndices) {
    const entry = updatedEntries[idx];
    const resolvedPriceUsd = priceByMint.get(entry.mint);
    if (resolvedPriceUsd === undefined) continue;

    const lockedMs = Date.parse(entry.lockedAt);
    let nextGrade4h = entry.grade4h;
    let nextGrade24h = entry.grade24h;

    if (nextGrade4h === null && lockedMs + FOUR_HOURS_MS <= nowMs) {
      nextGrade4h = evaluatePredictionHorizon(
        entry.action,
        entry.entryPriceUsd,
        resolvedPriceUsd,
        '4h',
        gradedAt,
        entry.verdict ?? null,
      );
      graded4hCount += 1;
      modified = true;
    }

    if (nextGrade24h === null && lockedMs + TWENTY_FOUR_HOURS_MS <= nowMs) {
      nextGrade24h = evaluatePredictionHorizon(
        entry.action,
        entry.entryPriceUsd,
        resolvedPriceUsd,
        '24h',
        gradedAt,
        entry.verdict ?? null,
      );
      graded24hCount += 1;
      modified = true;
    }

    const nextStatus: PredictionGradeStatus =
      nextGrade4h !== null && nextGrade24h !== null
        ? 'GRADED'
        : nextGrade4h !== null || nextGrade24h !== null
          ? 'PARTIAL'
          : 'LOCKED';

    updatedEntries[idx] = {
      ...entry,
      grade4h: nextGrade4h,
      grade24h: nextGrade24h,
      status: nextStatus,
    };
  }

  if (modified) {
    await writeLedger(updatedEntries, env.TAPCHECK_KV);
  }

  return {
    checkedCount: pendingIndices.length,
    graded4hCount,
    graded24hCount,
    entries: updatedEntries,
  };
}

export async function lockScheduledPredictions(
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<{ lockedCount: number; lockedEntries: PredictionLedgerEntry[] }> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const auditFn = resolveAuditFn(opts);
  const radarFn = opts.radarFn ?? getSolanaLongTailRadar;

  const targetMints: string[] = [...CORE_TRACKED_MINTS];

  const radar = await radarFn(env, opts).catch(() => null);
  if (radar?.items && Array.isArray(radar.items)) {
    let added = 0;
    for (const item of radar.items) {
      if (added >= 2) break;
      if (item?.mint && isValidSolanaAddress(item.mint) && !targetMints.includes(item.mint)) {
        targetMints.push(item.mint);
        added += 1;
      }
    }
  }

  const existing = await readLedger(env.TAPCHECK_KV);
  const mintsNeedingLock = targetMints.filter((mint) => {
    const recent = existing.find((entry) => {
      if (entry.mint !== mint) return false;
      const lockedMs = Date.parse(entry.lockedAt);
      return Number.isFinite(lockedMs) && nowMs - lockedMs < FOUR_HOURS_MS;
    });
    return !recent;
  });

  if (mintsNeedingLock.length === 0) {
    return { lockedCount: 0, lockedEntries: [] };
  }

  const auditResults = await Promise.allSettled(
    mintsNeedingLock.map((mint) => auditFn(mint, env, opts)),
  );

  const lockedEntries: StoredPredictionLedgerEntry[] = [];
  for (const res of auditResults) {
    if (res.status !== 'fulfilled') continue;
    const audit = res.value;
    const forecast = audit.ensembleForecast;
    if (!forecast || !forecast.available) continue;

    const entryPriceUsd =
      forecast.currentPriceUsd ?? audit.token?.priceUsd ?? audit.primaryPool?.priceUsd;
    if (entryPriceUsd === null || entryPriceUsd === undefined || entryPriceUsd <= 0) continue;

    const verdict = extractVerdictFromForecast(forecast);
    lockedEntries.push(
      buildLedgerEntry(
        {
          mint: audit.mint,
          symbol: audit.token?.symbol ?? audit.mint.slice(0, 6),
          lockedAt: new Date(nowMs).toISOString(),
          entryPriceUsd,
          action: forecast.action,
          dropProb4hPct: forecast.dropProb4hPct ?? 50,
          dropProb24hPct: forecast.dropProb24hPct ?? 50,
          upsideProb24hPct: forecast.upsideProb24hPct ?? 50,
          agreementCount: forecast.modelBreakdown?.agreementCount ?? 1,
          convictionTier: forecast.modelBreakdown?.convictionTier ?? 'LOW_NO_EDGE',
          tp1Usd: forecast.takeProfitZone?.tp1Usd ?? null,
          slUsd: forecast.stopLossZone?.slUsd ?? null,
          safetyCapApplied: Boolean(forecast.safetyCapApplied),
          ...(verdict !== null ? { verdict } : {}),
        },
        nowMs,
      ),
    );
  }

  if (lockedEntries.length > 0) {
    await writeLedger([...lockedEntries, ...existing], env.TAPCHECK_KV);
  }

  return {
    lockedCount: lockedEntries.length,
    lockedEntries,
  };
}

export function summarizeTrackRecord(
  entries: readonly StoredPredictionLedgerEntry[],
  nowMs: number = Date.now(),
): TrackRecordResponse {
  const sorted = [...entries].sort((a, b) => Date.parse(b.lockedAt) - Date.parse(a.lockedAt));
  const directional4h = sorted.filter(
    (e) => e.safetyCapApplied !== true && e.grade4h !== null && e.grade4h.grade !== 'NEUTRAL',
  );
  const directional24h = sorted.filter(
    (e) => e.safetyCapApplied !== true && e.grade24h !== null && e.grade24h.grade !== 'NEUTRAL',
  );

  const graded4hCount = directional4h.length;
  const graded24hCount = directional24h.length;
  const hits4h = directional4h.filter((e) => e.grade4h?.grade === 'HIT').length;
  const hits24h = directional24h.filter((e) => e.grade24h?.grade === 'HIT').length;

  const winRate4hPct =
    graded4hCount > 0 ? Number(((hits4h / graded4hCount) * 100).toFixed(1)) : null;
  const winRate24hPct =
    graded24hCount > 0 ? Number(((hits24h / graded24hCount) * 100).toFixed(1)) : null;

  const totalDirectional = graded4hCount + graded24hCount;
  const totalHits = hits4h + hits24h;
  const overallWinRatePct =
    totalDirectional > 0 ? Number(((totalHits / totalDirectional) * 100).toFixed(1)) : null;

  return {
    totalLocked: sorted.length,
    graded4hCount,
    graded24hCount,
    hits4h,
    hits24h,
    winRate4hPct,
    winRate24hPct,
    overallWinRatePct,
    recentEntries: sorted.slice(0, 50),
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export async function getTrackRecord(
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<TrackRecordResponse> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  let entries = await readLedger(env.TAPCHECK_KV);

  if (entries.length === 0 && opts.autoSeedIfEmpty !== false) {
    await lockScheduledPredictions(env, opts).catch(() => undefined);
    entries = await readLedger(env.TAPCHECK_KV);
  }

  return summarizeTrackRecord(entries, nowMs);
}

function resolvePositiveFinitePrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

const MEMO_RETRY_DELAYS_MS = [500, 800, 1100, 1400] as const;
const MEMO_VERIFY_BUDGET_MS = 4000;

function collectTransactionMemoStrings(txResult: Record<string, unknown>): string[] {
  const collected: string[] = [];
  const pushVal = (val: unknown) => {
    if (typeof val === 'string' && val.length > 0) {
      collected.push(val);
    } else if (val && typeof val === 'object') {
      try {
        collected.push(JSON.stringify(val));
      } catch {
        // Ignore non-serializable values
      }
    }
  };

  const meta = txResult.meta as { logMessages?: unknown; innerInstructions?: unknown } | null | undefined;
  if (Array.isArray(meta?.logMessages)) {
    for (const msg of meta.logMessages) {
      pushVal(msg);
    }
  }
  if (Array.isArray(meta?.innerInstructions)) {
    for (const inner of meta.innerInstructions) {
      const ixs = (inner as { instructions?: unknown[] } | null)?.instructions;
      if (Array.isArray(ixs)) {
        for (const ix of ixs) {
          const obj = ix as { parsed?: unknown; data?: unknown } | null;
          if (obj?.parsed !== undefined) pushVal(obj.parsed);
          if (obj?.data !== undefined) pushVal(obj.data);
        }
      }
    }
  }

  const tx = txResult.transaction as
    | { message?: { instructions?: unknown[] } }
    | null
    | undefined;
  if (Array.isArray(tx?.message?.instructions)) {
    for (const ix of tx.message.instructions) {
      const obj = ix as { parsed?: unknown; data?: unknown } | null;
      if (obj?.parsed !== undefined) pushVal(obj.parsed);
      if (obj?.data !== undefined) pushVal(obj.data);
    }
  }

  return collected;
}

export async function verifyPredictionMemoOnChain(
  signature: string,
  cluster: PredictionMemoCluster,
  expectedReceiptPrefix: string,
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<MemoVerificationResult> {
  const fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const sleepFn =
    opts.sleepFn ?? ((ms: number) => new Promise((resolve) => globalThis.setTimeout(resolve, ms)));
  const nowFn = opts.nowFn ?? (() => Date.now());
  const startMs = nowFn();

  const rpcUrls =
    cluster === 'mainnet-beta'
      ? Array.from(new Set([resolveMainnetRpcUrl(env), 'https://api.mainnet-beta.solana.com']))
      : resolveDevnetRpcUrls(env);

  const normalizedPrefix = expectedReceiptPrefix.trim().toLowerCase();

  for (let attempt = 0; attempt <= MEMO_RETRY_DELAYS_MS.length; attempt += 1) {
    for (const rpcUrl of rpcUrls) {
      try {
        const res = await fetchFn(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getTransaction',
            params: [
              signature,
              {
                encoding: 'jsonParsed',
                commitment: 'confirmed',
                maxSupportedTransactionVersion: 0,
              },
            ],
          }),
        });
        if (!res.ok) {
          continue;
        }
        const json = (await res.json().catch(() => null)) as {
          result?: Record<string, unknown> | null;
          error?: unknown;
        } | null;

        if (!json || json.error || json.result === undefined || json.result === null) {
          continue;
        }

        const meta = json.result.meta as { err?: unknown } | null | undefined;
        if (!meta || meta.err !== null) {
          throw new AppError(422, 'MEMO_TX_FAILED', 'On-chain memo transaction failed');
        }

        const memoStrings = collectTransactionMemoStrings(json.result);
        const matches = memoStrings.some((s) => s.toLowerCase().includes(normalizedPrefix));
        if (!matches) {
          throw new AppError(
            422,
            'MEMO_RECEIPT_MISMATCH',
            'On-chain memo transaction does not contain the expected prediction receipt hash',
          );
        }

        return { verified: true };
      } catch (err) {
        if (err instanceof AppError) {
          throw err;
        }
        // Transient RPC/network error; try next URL or retry after backoff
      }
    }

    if (attempt < MEMO_RETRY_DELAYS_MS.length) {
      const elapsed = nowFn() - startMs;
      if (elapsed >= MEMO_VERIFY_BUDGET_MS) {
        break;
      }
      const delayMs = Math.min(MEMO_RETRY_DELAYS_MS[attempt], Math.max(0, MEMO_VERIFY_BUDGET_MS - elapsed));
      if (delayMs > 0) {
        await sleepFn(delayMs);
      }
    }
  }

  throw new AppError(
    422,
    'MEMO_TX_NOT_FOUND',
    'Unable to confirm memo transaction on Solana RPC within verification window',
  );
}

export async function recordUserPrediction(
  req: RecordUserPredictionInput,
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<{ ok: true; entry: StoredPredictionLedgerEntry; trackRecord: TrackRecordResponse }> {
  if (!isValidSolanaAddress(req.mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana mint address');
  }

  const nowMs = opts.nowFn?.() ?? Date.now();

  if (typeof req.entryId === 'string' && req.entryId.trim().length > 0) {
    const entryId = req.entryId.trim();
    const trimmedSig = typeof req.memoTxSignature === 'string' ? req.memoTxSignature.trim() : '';
    if (trimmedSig.length < 32 || trimmedSig.length > 128) {
      throw new AppError(
        400,
        'INVALID_MEMO_SIGNATURE',
        'memoTxSignature must be between 32 and 128 characters when attaching to entryId',
      );
    }
    if (req.walletAddress !== undefined && !isValidSolanaAddress(req.walletAddress)) {
      throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
    }

    const entries = await readLedger(env.TAPCHECK_KV);
    const idx = entries.findIndex((e) => e.id === entryId);
    if (idx === -1) {
      throw new AppError(404, 'PREDICTION_NOT_FOUND', `Prediction entry ${entryId} not found`);
    }

    const existingEntry = entries[idx];
    if (existingEntry.mint !== req.mint) {
      throw new AppError(
        400,
        'MINT_MISMATCH',
        'Prediction entry mint does not match request mint',
      );
    }

    const memoCluster: PredictionMemoCluster =
      req.memoCluster === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';

    if (
      existingEntry.memoTxSignature === trimmedSig &&
      existingEntry.memoCluster === memoCluster
    ) {
      return {
        ok: true,
        entry: existingEntry,
        trackRecord: summarizeTrackRecord(entries, nowMs),
      };
    }

    const usedElsewhere = entries.find(
      (e) => e.id !== entryId && e.memoTxSignature === trimmedSig,
    );
    if (usedElsewhere) {
      throw new AppError(
        409,
        'MEMO_SIGNATURE_ALREADY_USED',
        'Memo transaction signature is already attached to another prediction entry',
      );
    }

    const expectedReceiptPrefix = existingEntry.receiptSha256.slice(0, 16);
    const verification = opts.verifyMemoTxFn
      ? await opts.verifyMemoTxFn({
          signature: trimmedSig,
          cluster: memoCluster,
          expectedReceiptPrefix,
          env,
        })
      : await verifyPredictionMemoOnChain(
          trimmedSig,
          memoCluster,
          expectedReceiptPrefix,
          env,
          opts,
        );

    if (!verification.verified) {
      throw new AppError(
        422,
        verification.code ?? 'MEMO_TX_UNVERIFIED',
        verification.reason ?? 'Memo transaction verification failed',
      );
    }

    const updatedEntry: StoredPredictionLedgerEntry = {
      ...existingEntry,
      memoTxSignature: trimmedSig,
      memoCluster,
      ...(req.walletAddress ? { walletAddress: req.walletAddress } : {}),
    };
    const updatedEntries = [...entries];
    updatedEntries[idx] = updatedEntry;
    await writeLedger(updatedEntries, env.TAPCHECK_KV);

    return {
      ok: true,
      entry: updatedEntry,
      trackRecord: summarizeTrackRecord(updatedEntries, nowMs),
    };
  }

  const lockedAt = new Date(nowMs).toISOString();
  const auditFn = resolveAuditFn(opts);
  const audit = await auditFn(req.mint, env, {
    spreadLookupFn: computeTokenSpreadVsCoingecko,
    exitRealityLookupFn: computeExitReality1k,
    ...opts,
  });

  const forecast = audit.ensembleForecast;
  const entryPriceUsd =
    resolvePositiveFinitePrice(audit.primaryPool?.priceUsd) ??
    resolvePositiveFinitePrice(audit.token?.priceUsd);

  if (!audit.found || !forecast?.available || entryPriceUsd === null) {
    throw new AppError(
      422,
      'AUDIT_UNAVAILABLE',
      'Authoritative live token audit and ensemble forecast are unavailable for this mint',
    );
  }

  const action = forecast.action;
  const dropProb4hPct = forecast.dropProb4hPct ?? 50;
  const dropProb24hPct = forecast.dropProb24hPct ?? 50;
  const upsideProb24hPct = forecast.upsideProb24hPct ?? 50;
  const agreementCount = forecast.modelBreakdown?.agreementCount ?? 1;
  const convictionTier = forecast.modelBreakdown?.convictionTier ?? 'LOW_NO_EDGE';
  const tp1Usd = forecast.takeProfitZone?.tp1Usd ?? null;
  const slUsd = forecast.stopLossZone?.slUsd ?? null;
  const symbol = audit.token?.symbol?.trim() || req.symbol?.trim() || req.mint.slice(0, 6);

  const receiptSha256 = buildPredictionReceiptHash({
    mint: req.mint,
    lockedAt,
    entryPriceUsd,
    action,
    dropProb4hPct,
    dropProb24hPct,
    upsideProb24hPct,
  });

  // Never trust client-supplied memoTxSignature / memoCluster on initial create without entryId;
  // every Solscan receipt link must pass through verifyPredictionMemoOnChain via the entryId attach path.
  const verdict = extractVerdictFromForecast(forecast);
  const entry = await lockPrediction(
    {
      mint: req.mint,
      symbol,
      lockedAt,
      walletAddress: req.walletAddress ?? null,
      entryPriceUsd,
      action,
      dropProb4hPct,
      dropProb24hPct,
      upsideProb24hPct,
      agreementCount,
      convictionTier,
      tp1Usd,
      slUsd,
      receiptSha256,
      memoTxSignature: null,
      memoCluster: null,
      safetyCapApplied: Boolean(forecast.safetyCapApplied),
      ...(verdict !== null ? { verdict } : {}),
    },
    env,
    opts,
  );

  const entries = await readLedger(env.TAPCHECK_KV);
  return {
    ok: true,
    entry,
    trackRecord: summarizeTrackRecord(entries, nowMs),
  };
}
