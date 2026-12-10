import {
  SAMPLE_MINTS,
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
import { AppError, type Env } from '../types';
import { fetchBatchSpotPrices } from './alerts';
import {
  getSolanaLongTailRadar,
  getTokenAudit,
  type CoingeckoServiceOptions,
} from './coingecko';

export { sha256Hex };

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

let memLedger: PredictionLedgerEntry[] | null = null;

export function clearTrackRecordMemoryStore(): void {
  memLedger = null;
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
  walletAddress?: string | null;
}

export interface TrackRecordOptions extends CoingeckoServiceOptions {
  nowFn?: () => number;
  autoSeedIfEmpty?: boolean;
  auditFn?: (mint: string, env: Env, opts: CoingeckoServiceOptions) => Promise<TokenAuditResponse>;
  radarFn?: (env: Env, opts: CoingeckoServiceOptions) => Promise<RadarResponse>;
}

function isValidLedgerEntry(value: unknown): value is PredictionLedgerEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Partial<PredictionLedgerEntry>;
  return (
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    typeof e.mint === 'string' &&
    isValidSolanaAddress(e.mint) &&
    typeof e.lockedAt === 'string' &&
    Number.isFinite(Date.parse(e.lockedAt)) &&
    typeof e.entryPriceUsd === 'number' &&
    Number.isFinite(e.entryPriceUsd) &&
    e.entryPriceUsd > 0
  );
}

async function readLedger(kv?: KVNamespace): Promise<PredictionLedgerEntry[]> {
  if (kv) {
    const kvVal = await kv.get<unknown[]>(PREDICTIONS_LEDGER_KV_KEY, 'json').catch(() => null);
    if (Array.isArray(kvVal)) {
      return kvVal.filter(isValidLedgerEntry);
    }
    return [];
  }
  return memLedger ? memLedger.filter(isValidLedgerEntry) : [];
}

async function writeLedger(entries: PredictionLedgerEntry[], kv?: KVNamespace): Promise<void> {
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
    await kv.put(PREDICTIONS_LEDGER_KV_KEY, JSON.stringify(trimmed));
  }
}

export function buildPredictionReceiptHash(input: {
  mint: string;
  lockedAt: string;
  entryPriceUsd: number;
  action: EnsembleAction;
  dropProb4hPct: number;
  dropProb24hPct: number;
  upsideProb24hPct: number;
}): string {
  const canonical = JSON.stringify({
    mint: input.mint,
    lockedAt: input.lockedAt,
    entryPriceUsd: Number(input.entryPriceUsd.toPrecision(8)),
    action: input.action,
    dropProb4hPct: Number(input.dropProb4hPct.toFixed(2)),
    dropProb24hPct: Number(input.dropProb24hPct.toFixed(2)),
    upsideProb24hPct: Number(input.upsideProb24hPct.toFixed(2)),
  });
  return sha256Hex(canonical);
}

export async function lockPrediction(
  entryInput: LockPredictionInput,
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<PredictionLedgerEntry> {
  if (!isValidSolanaAddress(entryInput.mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana mint address');
  }
  if (!Number.isFinite(entryInput.entryPriceUsd) || entryInput.entryPriceUsd <= 0) {
    throw new AppError(400, 'INVALID_PRICE', 'entryPriceUsd must be a positive number');
  }

  const nowMs = opts.nowFn?.() ?? Date.now();
  const lockedAt = entryInput.lockedAt ?? new Date(nowMs).toISOString();
  const symbol = entryInput.symbol?.trim() || entryInput.mint.slice(0, 6);

  const receiptSha256 =
    entryInput.receiptSha256?.trim() ||
    buildPredictionReceiptHash({
      mint: entryInput.mint,
      lockedAt,
      entryPriceUsd: entryInput.entryPriceUsd,
      action: entryInput.action,
      dropProb4hPct: entryInput.dropProb4hPct,
      dropProb24hPct: entryInput.dropProb24hPct,
      upsideProb24hPct: entryInput.upsideProb24hPct,
    });

  const existing = await readLedger(env.TAPCHECK_KV);
  if (entryInput.memoTxSignature) {
    const dup = existing.find((e) => e.memoTxSignature === entryInput.memoTxSignature);
    if (dup) {
      return dup;
    }
  }

  const entry: PredictionLedgerEntry = {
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
    walletAddress: entryInput.walletAddress ?? null,
    status: 'LOCKED',
    grade4h: null,
    grade24h: null,
  };

  await writeLedger([entry, ...existing], env.TAPCHECK_KV);
  return entry;
}

const BEARISH_EXIT_ACTIONS = new Set<EnsembleAction>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'STOP_LOSS_RISK',
]);

export function evaluatePredictionHorizon(
  action: EnsembleAction,
  entryPriceUsd: number,
  resolvedPriceUsd: number,
  horizon: '4h' | '24h',
  gradedAt: string,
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

  if (BEARISH_EXIT_ACTIONS.has(action)) {
    const thresholdPct = horizon === '4h' ? -1.0 : -2.0;
    grade = realizedPct <= thresholdPct ? 'HIT' : 'MISS';
  } else if (action === 'HOLD') {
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
  const auditFn = opts.auditFn ?? getTokenAudit;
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

  const lockedEntries: PredictionLedgerEntry[] = [];
  for (const res of auditResults) {
    if (res.status !== 'fulfilled') continue;
    const audit = res.value;
    const forecast = audit.ensembleForecast;
    if (!forecast || !forecast.available) continue;

    const entryPriceUsd = forecast.currentPriceUsd ?? audit.token?.priceUsd ?? audit.primaryPool?.priceUsd;
    if (entryPriceUsd === null || entryPriceUsd === undefined || entryPriceUsd <= 0) continue;

    const locked = await lockPrediction(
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
        receiptSha256: forecast.receiptSha256,
      },
      env,
      opts,
    );
    lockedEntries.push(locked);
  }

  return {
    lockedCount: lockedEntries.length,
    lockedEntries,
  };
}

export function summarizeTrackRecord(
  entries: readonly PredictionLedgerEntry[],
  nowMs: number = Date.now(),
): TrackRecordResponse {
  const sorted = [...entries].sort((a, b) => Date.parse(b.lockedAt) - Date.parse(a.lockedAt));
  const directional4h = sorted.filter((e) => e.grade4h !== null && e.grade4h.grade !== 'NEUTRAL');
  const directional24h = sorted.filter((e) => e.grade24h !== null && e.grade24h.grade !== 'NEUTRAL');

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

export async function recordUserPrediction(
  req: RecordPredictionRequest,
  env: Env,
  opts: TrackRecordOptions = {},
): Promise<{ ok: true; entry: PredictionLedgerEntry; trackRecord: TrackRecordResponse }> {
  const nowMs = opts.nowFn?.() ?? Date.now();
  const entry = await lockPrediction(
    {
      mint: req.mint,
      symbol: req.symbol,
      walletAddress: req.walletAddress ?? null,
      entryPriceUsd: req.entryPriceUsd,
      action: req.action,
      dropProb4hPct: req.dropProb4hPct,
      dropProb24hPct: req.dropProb24hPct,
      upsideProb24hPct: req.upsideProb24hPct,
      agreementCount: req.agreementCount,
      convictionTier: req.convictionTier,
      tp1Usd: req.tp1Usd ?? null,
      slUsd: req.slUsd ?? null,
      receiptSha256: req.receiptSha256,
      memoTxSignature: req.memoTxSignature ?? null,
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
