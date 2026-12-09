import {
  SAMPLE_MINTS,
  isValidSolanaAddress,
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
import {
  getCoinGeckoTokenMarketSnapshot,
  getSolanaLongTailRadar,
  getTokenAudit,
  type CoingeckoServiceOptions,
} from './coingecko';

export const PREDICTIONS_LEDGER_KV_KEY = 'predictions:ledger:v1';
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const MAX_LEDGER_ENTRIES = 200;

let memLedger: PredictionLedgerEntry[] | null = null;

export function clearTrackRecordMemoryStore(): void {
  memLedger = null;
}

/**
 * Pure-JS synchronous SHA-256 hex digest (zero Node builtins; Workers & Node compatible).
 */
export function sha256Hex(message: string): string {
  const utf8 = new TextEncoder().encode(message);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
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

async function readLedger(kv?: KVNamespace): Promise<PredictionLedgerEntry[]> {
  if (kv) {
    const kvVal = await kv.get<PredictionLedgerEntry[]>(PREDICTIONS_LEDGER_KV_KEY, 'json').catch(() => null);
    if (Array.isArray(kvVal)) {
      return kvVal;
    }
    return [];
  }
  return memLedger ? [...memLedger] : [];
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

  const priceByMint = new Map<string, number>();
  const settledPrices = await Promise.allSettled(
    Array.from(mintsToFetch).map(async (mint) => {
      const snap = await getCoinGeckoTokenMarketSnapshot(mint, env, opts);
      return { mint, priceUsd: snap.priceUsd };
    }),
  );

  for (const res of settledPrices) {
    if (res.status === 'fulfilled' && res.value.priceUsd !== null && res.value.priceUsd > 0) {
      priceByMint.set(res.value.mint, res.value.priceUsd);
    }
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

  const targetMints: string[] = [SAMPLE_MINTS.JUP, SAMPLE_MINTS.BONK, SAMPLE_MINTS.SOL];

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
  const directional4h = entries.filter((e) => e.grade4h !== null && e.grade4h.grade !== 'NEUTRAL');
  const directional24h = entries.filter((e) => e.grade24h !== null && e.grade24h.grade !== 'NEUTRAL');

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
    totalLocked: entries.length,
    graded4hCount,
    graded24hCount,
    hits4h,
    hits24h,
    winRate4hPct,
    winRate24hPct,
    overallWinRatePct,
    recentEntries: entries.slice(0, 50),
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
