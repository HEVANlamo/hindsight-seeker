import { buildPredictionReceiptHash } from '@tapcheck/shared/src/receiptHash';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatPlainVerdictLabel,
  type EnsembleAction,
  type PredictionLedgerEntry,
  type TrackRecordResponse,
} from '../lib/exitSignal';
import { COINGECKO_API_URL, formatUpdatedTime, formatUsd } from '../lib/tokens';

export interface LiveTrackRecordSectionProps {
  onSelectMint?: (mint: string) => void;
  inModal?: boolean;
  onClose?: () => void;
}

type TrackFilter = 'all' | 'graded' | 'pending';
type LedgerEntryWithCluster = PredictionLedgerEntry & {
  memoCluster?: 'devnet' | 'mainnet-beta' | string | null;
};

const INITIAL_VISIBLE_COUNT = 5;
const MIN_SAMPLE_FOR_HEADLINE_PCT = 10;
const TRACK_RECORD_FETCH_TIMEOUT_MS = 12_000;
const BEARISH_ACTIONS = new Set<EnsembleAction>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'STOP_LOSS_RISK',
]);

function buildSolscanReceiptUrl(
  signature: string,
  memoCluster?: 'devnet' | 'mainnet-beta' | string | null,
): string {
  const base = `https://solscan.io/tx/${encodeURIComponent(signature)}`;
  return memoCluster === 'devnet' ? `${base}?cluster=devnet` : base;
}

function formatPlainOutcome(
  action: EnsembleAction,
  grade: 'HIT' | 'MISS' | 'NEUTRAL',
  realizedPct: number,
): string {
  const signedActual = `${realizedPct >= 0 ? '+' : ''}${realizedPct.toFixed(1)}%`;
  const predicted = BEARISH_ACTIONS.has(action)
    ? 'Predicted drop'
    : action === 'HOLD'
      ? 'Predicted rise'
      : 'Wait';
  if (grade === 'NEUTRAL') {
    return `Neutral · Wait vs Actual ${signedActual}`;
  }
  if (grade === 'HIT') {
    return `Checked: Right ✓ · ${predicted} vs Actual ${signedActual}`;
  }
  return `Checked: Missed ✗ · ${predicted} vs Actual ${signedActual}`;
}

function isEntryGraded(entry: PredictionLedgerEntry): boolean {
  return (
    entry.status === 'GRADED' ||
    entry.status === 'PARTIAL' ||
    entry.grade4h !== null ||
    entry.grade24h !== null
  );
}

function formatShortTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function GradeBadge({
  label,
  action,
  grade,
  realizedPct,
}: {
  label: string;
  action: EnsembleAction;
  grade: 'HIT' | 'MISS' | 'NEUTRAL';
  realizedPct: number;
}) {
  const tone =
    grade === 'HIT'
      ? 'border-[#16A34A]/30 bg-[#DCFCE7] text-[#15803D]'
      : grade === 'MISS'
        ? 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]'
        : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]';
  const outcomeText = formatPlainOutcome(action, grade, realizedPct);

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${tone}`}
    >
      {grade === 'HIT' ? (
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : grade === 'MISS' ? (
        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span className="opacity-75">{label}</span>
      <span>{outcomeText}</span>
    </span>
  );
}

function AccuracyStatBlock({
  testId,
  label,
  hits,
  gradedCount,
  winRatePct,
}: {
  testId: string;
  label: string;
  hits: number | null;
  gradedCount: number | null;
  winRatePct: number | null;
}) {
  const hasCount = typeof gradedCount === 'number' && Number.isFinite(gradedCount);
  const count = hasCount ? Math.max(0, gradedCount) : 0;
  const safeHits = typeof hits === 'number' && Number.isFinite(hits) ? Math.max(0, hits) : 0;
  const resolvedRate =
    typeof winRatePct === 'number' && Number.isFinite(winRatePct)
      ? winRatePct
      : count > 0
        ? (safeHits / count) * 100
        : null;
  const showHeadlinePct = count >= MIN_SAMPLE_FOR_HEADLINE_PCT && resolvedRate !== null;

  return (
    <div>
      <div className="text-[11px] font-semibold text-[#64748B]">{label}</div>
      <div
        data-testid={testId}
        className={`tabular-nums font-[family-name:var(--font-display)] font-extrabold ${
          showHeadlinePct ? 'text-xl text-[#15803D]' : 'text-sm text-[#0B1220]'
        }`}
      >
        {!hasCount
          ? '--'
          : showHeadlinePct
            ? `${resolvedRate.toFixed(1)}%`
            : 'Not enough calls yet'}
      </div>
      {hasCount && (
        <div
          data-testid={`${testId}-n`}
          className="tabular-nums text-[11px] font-medium text-[#64748B]"
        >
          {`${safeHits}/${count} right`}
        </div>
      )}
    </div>
  );
}

export function LiveTrackRecordSection({
  onSelectMint,
  inModal = false,
  onClose,
}: LiveTrackRecordSectionProps = {}) {
  const [data, setData] = useState<TrackRecordResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TrackFilter>('all');
  const [showAll, setShowAll] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [expandedReceipts, setExpandedReceipts] = useState<Record<string, boolean>>({});

  const requestSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadTrackRecord = useCallback(async (signal: AbortSignal) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    let timedOut = false;
    const timeoutController = new AbortController();
    const abortFromParent = () => timeoutController.abort();
    signal.addEventListener('abort', abortFromParent, { once: true });
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, TRACK_RECORD_FETCH_TIMEOUT_MS);

    try {
      const response = await fetch('/api/predictions/track-record', {
        signal: timeoutController.signal,
        headers: { accept: 'application/json' },
      });
      if (signal.aborted || !mountedRef.current || seq !== requestSeqRef.current) return;
      if (!response.ok) {
        throw new Error(`Track record returned HTTP ${response.status}`);
      }
      const payload = (await response.json()) as TrackRecordResponse;
      if (signal.aborted || !mountedRef.current || seq !== requestSeqRef.current) return;
      setData(payload);
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      if (timedOut) {
        setData(null);
        setError('Track record timed out after 12 seconds. Please try again.');
        return;
      }
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      setData(null);
      setError(
        err instanceof Error ? err.message : 'Unable to load live prediction ledger.',
      );
    } finally {
      window.clearTimeout(timeoutId);
      signal.removeEventListener('abort', abortFromParent);
      if (mountedRef.current && seq === requestSeqRef.current && (!signal.aborted || timedOut)) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadTrackRecord(controller.signal);
    return () => controller.abort();
  }, [loadTrackRecord, reloadNonce]);

  const entries = data?.recentEntries ?? [];

  const { gradedEntriesCount, activeTrackedCount, filteredEntries } = useMemo(() => {
    const graded = entries.filter(isEntryGraded);
    const pending = entries.filter((e) => !isEntryGraded(e));
    const list =
      filter === 'graded' ? graded : filter === 'pending' ? pending : entries;
    return {
      gradedEntriesCount: Math.max(graded.length, data?.graded24hCount ?? 0),
      activeTrackedCount: pending.length,
      filteredEntries: list,
    };
  }, [entries, filter, data?.graded24hCount]);

  const visibleEntries = showAll
    ? filteredEntries
    : filteredEntries.slice(0, INITIAL_VISIBLE_COUNT);

  const handleFilterChange = (nextFilter: TrackFilter) => {
    setFilter(nextFilter);
    setShowAll(false);
  };

  return (
    <section
      id="track-record"
      className={inModal ? 'bg-white p-5 sm:p-7' : 'scroll-mt-16 border-b border-[#E2E8F0] bg-white py-14 sm:py-16'}
    >
      <div className={inModal ? 'mx-auto max-w-4xl' : 'mx-auto max-w-6xl px-4 sm:px-6 lg:px-8'}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-[60ch]">
            <h2 className="font-[family-name:var(--font-display)] text-[24px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#0B1220] sm:text-[28px]">
              Live Prediction History
            </h2>
            <p className="mt-2 text-[14px] leading-[1.55] text-[#475569]">
              Every hour we lock predictions before price moves, then check actual prices 4h &amp; 24h later. Neutral &apos;Wait&apos; calls are shown for transparency and not counted as wins.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F7F9FC] px-3.5 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#CBD5E1]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#007AFF]' : ''}`}
                aria-hidden="true"
              />
              <span className="tabular-nums">
                {loading ? 'Syncing' : `Updated ${formatUpdatedTime(data?.updatedAt)}`}
              </span>
            </button>
            {inModal && onClose && (
              <button
                type="button"
                data-testid="track-record-modal-close"
                aria-label="Close history"
                onClick={onClose}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] transition-colors hover:text-[#0B1220]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Calm 1-row inline KPI strip (24h and 4h live accuracy separated, never pooled) */}
        <div
          data-testid="track-record-kpi-strip"
          className="sunlit-glass mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-5 py-3.5"
        >
          <div className="flex flex-wrap items-center gap-x-7 gap-y-3">
            <AccuracyStatBlock
              testId="track-record-accuracy-24h"
              label="24h live accuracy"
              hits={data?.hits24h ?? null}
              gradedCount={data?.graded24hCount ?? null}
              winRatePct={data?.winRate24hPct ?? null}
            />

            <AccuracyStatBlock
              testId="track-record-accuracy-4h"
              label="4h live accuracy"
              hits={data?.hits4h ?? null}
              gradedCount={data?.graded4hCount ?? null}
              winRatePct={data?.winRate4hPct ?? null}
            />

            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Checked</div>
              <div
                data-testid="track-record-graded-count"
                className="tabular-nums font-[family-name:var(--font-display)] text-xl font-extrabold text-[#0B1220]"
              >
                {data ? gradedEntriesCount : '--'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Checking in 24h</div>
              <div
                data-testid="track-record-active-count"
                className="tabular-nums font-[family-name:var(--font-display)] text-xl font-extrabold text-[#007AFF]"
              >
                {data ? activeTrackedCount : '--'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Total</div>
              <div
                data-testid="track-record-total-count"
                className="tabular-nums font-[family-name:var(--font-display)] text-xl font-extrabold text-[#0B1220]"
              >
                {data ? data.totalLocked : '--'}
              </div>
            </div>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter track record entries"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'graded', label: 'Checked' },
                { id: 'pending', label: 'Checking in 24h' },
              ] as const
            ).map((pill) => {
              const active = filter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => handleFilterChange(pill.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0B1220] text-white'
                      : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        {loading && !data && (
          <div data-testid="track-record-loading" className="mt-4 space-y-2.5" aria-busy="true">
            <div className="h-16 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
            <div className="h-16 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            className="mt-4 rounded-2xl border border-[#D97706]/30 bg-[#FEF3C7]/45 p-5"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <div>
                <h3 className="text-sm font-bold text-[#0B1220]">
                  Could not load live prediction ledger
                </h3>
                <p className="mt-1 text-sm text-[#475569]">{error}</p>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0B1220] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry ledger</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {data && (
          <div data-testid="track-record-list" className="mt-4">
            {filteredEntries.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DCE5F2] bg-[#FAFBFD] p-6 text-center text-sm text-[#64748B]">
                No {filter === 'all' ? '' : `${filter} `}predictions in this window yet.
              </div>
            ) : (
              <>
                <div className="sunlit-glass divide-y divide-[#E6ECF5] overflow-hidden rounded-2xl">
                  {visibleEntries.map((rawEntry) => {
                    const entry = rawEntry as LedgerEntryWithCluster;
                    const graded = isEntryGraded(entry);
                    const receiptOpen = Boolean(expandedReceipts[entry.id]);
                    const computedHash = receiptOpen
                      ? buildPredictionReceiptHash({
                          mint: entry.mint,
                          lockedAt: entry.lockedAt,
                          entryPriceUsd: entry.entryPriceUsd,
                          action: entry.action,
                          dropProb4hPct: entry.dropProb4hPct,
                          dropProb24hPct: entry.dropProb24hPct,
                          upsideProb24hPct: entry.upsideProb24hPct,
                        })
                      : null;
                    const hashMatches =
                      computedHash !== null &&
                      computedHash.toLowerCase() === entry.receiptSha256.trim().toLowerCase();
                    const isDevnetMemo = entry.memoCluster === 'devnet';
                    const solscanUrl = entry.memoTxSignature
                      ? buildSolscanReceiptUrl(entry.memoTxSignature, entry.memoCluster)
                      : null;

                    const actionColor =
                      entry.action === 'TAKE_PROFIT'
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : entry.action === 'STOP_LOSS_RISK'
                          ? 'bg-[#FFE4E6] text-[#B91C1C]'
                          : entry.action === 'SCALE_OUT'
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : entry.action === 'HOLD'
                              ? 'bg-[#E0F2FE] text-[#0369A1]'
                              : 'bg-[#F1F5F9] text-[#475569]';

                    return (
                      <article
                        key={entry.id}
                        data-testid={`track-entry-${entry.symbol}`}
                        className="bg-white/85 px-4 py-3 transition-colors hover:bg-white sm:px-5"
                      >
                        <div className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectMint?.(entry.mint);
                                }}
                                className="inline-flex items-center gap-1 font-[family-name:var(--font-display)] text-[15px] font-extrabold text-[#0B1220] transition-colors hover:text-[#007AFF]"
                              >
                                <span>{entry.symbol}</span>
                                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>

                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${actionColor}`}
                              >
                                {formatPlainVerdictLabel(entry.action)}
                              </span>

                              <span className="tabular-nums text-xs font-semibold text-[#0B1220]">
                                {formatUsd(entry.entryPriceUsd)}
                              </span>

                              <span className="tabular-nums text-[11px] text-[#64748B]">
                                {formatShortTimestamp(entry.lockedAt)}
                              </span>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[11px] text-[#64748B]">
                              <button
                                type="button"
                                data-testid={`verify-receipt-toggle-${entry.id}`}
                                aria-expanded={receiptOpen}
                                aria-controls={`verify-receipt-panel-${entry.id}`}
                                onClick={() =>
                                  setExpandedReceipts((prev) => ({
                                    ...prev,
                                    [entry.id]: !prev[entry.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 font-semibold text-[#0062CC] hover:text-[#007AFF]"
                              >
                                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                <span>Verify timestamp</span>
                                <ChevronDown
                                  className={`h-3 w-3 transition-transform ${receiptOpen ? 'rotate-180' : ''}`}
                                  aria-hidden="true"
                                />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                            {entry.grade24h && (
                              <GradeBadge
                                label="24h"
                                action={entry.action}
                                grade={entry.grade24h.grade}
                                realizedPct={entry.grade24h.realizedPct}
                              />
                            )}
                            {entry.grade4h && (
                              <GradeBadge
                                label="4h"
                                action={entry.action}
                                grade={entry.grade4h.grade}
                                realizedPct={entry.grade4h.realizedPct}
                              />
                            )}
                            {!graded && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#0EA5E9]/30 bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-bold text-[#0369A1]">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                Checking in 24h
                              </span>
                            )}
                          </div>
                        </div>

                        {receiptOpen && (
                          <div
                            id={`verify-receipt-panel-${entry.id}`}
                            data-testid={`verify-receipt-panel-${entry.id}`}
                            className="mt-2.5 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-3.5 py-2.5 text-[11px] text-[#475569]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                data-testid={`receipt-verify-status-${entry.id}`}
                                className={`inline-flex items-center gap-1 font-bold ${
                                  hashMatches ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {hashMatches ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{hashMatches ? 'Verified match' : 'Hash mismatch'}</span>
                              </span>

                              {solscanUrl && (
                                <a
                                  href={solscanUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-[#0062CC] hover:text-[#007AFF]"
                                >
                                  <span>{isDevnetMemo ? 'Solscan (Devnet)' : 'Solscan'}</span>
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>

                            <div className="mt-1.5 space-y-0.5 font-mono text-[10px] text-[#64748B] break-all">
                              <div>Stored SHA-256: {entry.receiptSha256}</div>
                              <div>Computed SHA-256: {computedHash}</div>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                {filteredEntries.length > INITIAL_VISIBLE_COUNT && (
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      data-testid="track-record-toggle-all"
                      onClick={() => setShowAll((prev) => !prev)}
                      className="rounded-full border border-[#DCE5F2] bg-white px-5 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
                    >
                      {showAll ? 'Show fewer' : `Show all (${filteredEntries.length})`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <p className="mt-6 text-right text-[11px] font-medium text-[#64748B]">
          <a
            href={COINGECKO_API_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#475569] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
          >
            Data powered by CoinGecko
          </a>
        </p>
      </div>
    </section>
  );
}
