import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatEnsembleActionLabel,
  type PredictionLedgerEntry,
  type TrackRecordResponse,
} from '../lib/exitSignal';
import { COINGECKO_API_URL, formatPct, formatUpdatedTime, formatUsd } from '../lib/tokens';

export interface LiveTrackRecordSectionProps {
  onSelectMint?: (mint: string) => void;
}

type TrackFilter = 'all' | 'graded' | 'pending';

const INITIAL_VISIBLE_COUNT = 5;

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
  grade,
  realizedPct,
}: {
  label: string;
  grade: 'HIT' | 'MISS' | 'NEUTRAL';
  realizedPct: number;
}) {
  const tone =
    grade === 'HIT'
      ? 'border-[#16A34A]/30 bg-[#DCFCE7] text-[#15803D]'
      : grade === 'MISS'
        ? 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]'
        : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${tone}`}
    >
      {grade === 'HIT' ? (
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      ) : grade === 'MISS' ? (
        <XCircle className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Clock className="h-3 w-3" aria-hidden="true" />
      )}
      <span>
        {label} {grade} ({formatPct(realizedPct)})
      </span>
    </span>
  );
}

export function LiveTrackRecordSection({ onSelectMint }: LiveTrackRecordSectionProps = {}) {
  const [data, setData] = useState<TrackRecordResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TrackFilter>('all');
  const [showAll, setShowAll] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadTrackRecord = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/predictions/track-record', {
        signal,
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Track record returned HTTP ${response.status}`);
      }
      const payload = (await response.json()) as TrackRecordResponse;
      setData(payload);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setData(null);
      setError(
        err instanceof Error ? err.message : 'Unable to load live prediction ledger.',
      );
    } finally {
      setLoading(false);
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
      className="scroll-mt-16 border-b border-[#E2E8F0] bg-white py-14 sm:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-[58ch]">
            <h2 className="font-[family-name:var(--font-display)] text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#0B1220] sm:text-[32px]">
              Live Track Record
            </h2>
            <p className="mt-2 text-[15px] leading-[1.55] text-[#475569]">
              Timestamped SHA-256 calls graded every 5 minutes against live CoinGecko spot.
            </p>
          </div>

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
        </div>

        {/* Calm 1-row inline KPI strip */}
        <div
          data-testid="track-record-kpi-strip"
          className="sunlit-glass mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-5 py-3.5"
        >
          <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Win Rate</div>
              <div
                data-testid="track-record-win-rate"
                className="tabular-nums font-[family-name:var(--font-display)] text-xl font-extrabold text-[#15803D]"
              >
                {data?.overallWinRatePct !== null && data?.overallWinRatePct !== undefined
                  ? `${data.overallWinRatePct.toFixed(1)}%`
                  : 'Tracking'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Graded</div>
              <div
                data-testid="track-record-graded-count"
                className="tabular-nums font-[family-name:var(--font-display)] text-xl font-extrabold text-[#0B1220]"
              >
                {data ? gradedEntriesCount : '--'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#64748B]">Pending</div>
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

          {data && (
            <div className="tabular-nums text-xs font-medium text-[#64748B]">
              4h {data.hits4h}/{data.graded4hCount} · 24h {data.hits24h}/{data.graded24hCount}
            </div>
          )}
        </div>

        {/* Filter Pills + CoinGecko Attribution */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter track record entries"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'graded', label: 'Graded' },
                { id: 'pending', label: 'Pending' },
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

          <a
            href={COINGECKO_API_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-[#475569] underline decoration-[#DCE5F2] underline-offset-4 hover:text-[#007AFF]"
          >
            Data powered by CoinGecko
          </a>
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
                  {visibleEntries.map((entry) => {
                    const graded = isEntryGraded(entry);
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
                        className="flex flex-col justify-between gap-2.5 bg-white/85 px-4 py-3 transition-colors hover:bg-white sm:flex-row sm:items-center sm:px-5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectMint?.(entry.mint);
                                const heroEl = document.querySelector('#live-sell-check');
                                if (heroEl && typeof heroEl.scrollIntoView === 'function') {
                                  heroEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                }
                              }}
                              className="inline-flex items-center gap-1 font-[family-name:var(--font-display)] text-[15px] font-extrabold text-[#0B1220] transition-colors hover:text-[#007AFF]"
                            >
                              <span>{entry.symbol}</span>
                              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>

                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${actionColor}`}
                            >
                              {formatEnsembleActionLabel(entry.action)}
                            </span>

                            <span className="tabular-nums text-xs font-semibold text-[#0B1220]">
                              {formatUsd(entry.entryPriceUsd)}
                            </span>

                            <span className="tabular-nums text-[11px] text-[#64748B]">
                              {formatShortTimestamp(entry.lockedAt)}
                            </span>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] text-[#64748B]">
                            <span title={entry.receiptSha256} className="font-mono">
                              SHA-256: {entry.receiptSha256.slice(0, 12)}…
                            </span>

                            {entry.memoTxSignature && (
                              <a
                                href={`https://solscan.io/tx/${encodeURIComponent(entry.memoTxSignature)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-[#0062CC] hover:text-[#007AFF]"
                              >
                                <span>Solscan</span>
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                          {entry.grade24h && (
                            <GradeBadge
                              label="24h"
                              grade={entry.grade24h.grade}
                              realizedPct={entry.grade24h.realizedPct}
                            />
                          )}
                          {entry.grade4h && (
                            <GradeBadge
                              label="4h"
                              grade={entry.grade4h.grade}
                              realizedPct={entry.grade4h.realizedPct}
                            />
                          )}
                          {!graded && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#0EA5E9]/30 bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-bold text-[#0369A1]">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              Tracking…
                            </span>
                          )}
                        </div>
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
      </div>
    </section>
  );
}
