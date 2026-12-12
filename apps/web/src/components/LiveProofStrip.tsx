import { CheckCircle2, Clock, ShieldCheck, XCircle } from 'lucide-react';
import {
  formatPlainVerdictLabel,
  type EnsembleAction,
  type PredictionLedgerEntry,
  type TrackRecordResponse,
} from '../lib/exitSignal';
import { COINGECKO_API_URL, formatUsd } from '../lib/tokens';

export interface LiveProofStripProps {
  trackRecord: TrackRecordResponse | null;
  onSelectMint: (mint: string) => void;
  onOpenFullHistory: () => void;
  onOpenJudgesProof: () => void;
}

const MIN_SAMPLE_FOR_HEADLINE_PCT = 10;
const BEARISH_ACTIONS = new Set<EnsembleAction>([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'STOP_LOSS_RISK',
]);

function formatCardTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLatestGrade(entry: PredictionLedgerEntry) {
  if (entry.grade24h) {
    return { horizon: '24h', ...entry.grade24h };
  }
  if (entry.grade4h) {
    return { horizon: '4h', ...entry.grade4h };
  }
  return null;
}

function formatOutcomeSummary(
  action: EnsembleAction,
  grade: 'HIT' | 'MISS' | 'NEUTRAL',
  realizedPct: number,
  horizon: string,
): string {
  const signedActual = `${realizedPct >= 0 ? '+' : ''}${realizedPct.toFixed(1)}%`;
  const direction = BEARISH_ACTIONS.has(action)
    ? 'Predicted drop'
    : action === 'HOLD'
      ? 'Predicted rise'
      : 'Wait';
  if (grade === 'NEUTRAL') {
    return `Wait · Actual ${signedActual} (${horizon})`;
  }
  if (grade === 'HIT') {
    return `Checked: Right ✓ · ${direction}, actual ${signedActual} (${horizon})`;
  }
  return `Checked: Missed ✗ · ${direction}, actual ${signedActual} (${horizon})`;
}

export function LiveProofStrip({
  trackRecord,
  onSelectMint,
  onOpenFullHistory,
  onOpenJudgesProof,
}: LiveProofStripProps) {
  const recentGraded = (trackRecord?.recentEntries ?? [])
    .filter((entry) => entry.grade24h !== null || entry.grade4h !== null)
    .slice(0, 4);

  const graded24hCount = trackRecord?.graded24hCount ?? 0;
  const hits24h = trackRecord?.hits24h ?? 0;
  const winRate24hPct = trackRecord?.winRate24hPct ?? null;

  const accuracyPillText = !trackRecord
    ? 'Loading live checked calls...'
    : graded24hCount >= MIN_SAMPLE_FOR_HEADLINE_PCT && typeof winRate24hPct === 'number'
      ? `${winRate24hPct.toFixed(1)}% right · ${hits24h}/${graded24hCount} checked (24h)`
      : `${graded24hCount} checked 24h calls`;

  return (
    <section
      id="live-proof"
      data-testid="live-proof-strip"
      className="scroll-mt-16 border-t border-[#E2E8F0] bg-[#F7F9FC] py-14 sm:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#0B1220] sm:text-[32px]">
              Live accuracy &amp; data sources
            </h2>
            <p className="mt-2 max-w-[60ch] text-[15px] leading-[1.6] text-[#475569]">
              Every hour Hindsight locks calls before the price moves, then checks real prices 4h
              and 24h later.
            </p>
          </div>
          <span
            data-testid="live-proof-accuracy-pill"
            className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-xs font-bold text-[#0B1220] tabular-nums shadow-xs"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
            {accuracyPillText}
          </span>
        </div>

        <div className="mt-6">
          {recentGraded.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {recentGraded.map((entry) => {
                const latest = getLatestGrade(entry);
                const verdictText = formatPlainVerdictLabel(entry.action);
                const outcomeText = latest
                  ? formatOutcomeSummary(
                      entry.action,
                      latest.grade,
                      latest.realizedPct,
                      latest.horizon,
                    )
                  : 'Checking in 24h';
                const badgeTone = !latest
                  ? 'border-[#DCE5F2] bg-[#F8FAFC] text-[#475569]'
                  : latest.grade === 'HIT'
                    ? 'border-[#16A34A]/30 bg-[#DCFCE7] text-[#15803D]'
                    : latest.grade === 'MISS'
                      ? 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]'
                      : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]';

                return (
                  <div
                    key={entry.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#DCE5F2] bg-white p-4 shadow-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectMint(entry.mint)}
                          className="font-[family-name:var(--font-display)] text-sm font-extrabold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
                        >
                          {entry.symbol}
                        </button>
                        <span className="text-[11px] font-medium text-[#64748B] tabular-nums">
                          {formatUsd(entry.entryPriceUsd)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        {formatCardTimestamp(entry.lockedAt)}
                      </p>
                      <p className="mt-2.5 text-xs font-semibold text-[#0B1220]">{verdictText}</p>
                    </div>
                    <div
                      className={`mt-3 inline-flex items-start gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold leading-[1.4] tabular-nums ${badgeTone}`}
                    >
                      {latest?.grade === 'HIT' ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : latest?.grade === 'MISS' ? (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{outcomeText}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-[#DCE5F2] bg-white px-4 py-3 text-sm text-[#475569]">
              {trackRecord
                ? 'Checked calls will appear here automatically after the first 4h and 24h checks finish.'
                : 'Loading recent checked predictions...'}
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="live-proof-open-history"
            onClick={onOpenFullHistory}
            className="inline-flex items-center rounded-xl border border-[#DCE5F2] bg-white px-4 py-2 text-xs font-bold text-[#0B1220] transition-colors hover:border-[#007AFF] hover:text-[#007AFF]"
          >
            View all {trackRecord?.totalLocked ?? 0} calls &amp; verify SHA-256 →
          </button>
          <button
            type="button"
            data-testid="live-proof-open-judges"
            onClick={onOpenJudgesProof}
            className="inline-flex items-center rounded-xl border border-transparent bg-[#EAF2FF] px-4 py-2 text-xs font-bold text-[#0062CC] transition-colors hover:bg-[#DCE9FF]"
          >
            Inspect model &amp; backtest (Judges) →
          </button>
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#DCE5F2] bg-white p-4">
            <a
              href={COINGECKO_API_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF]"
            >
              CoinGecko Pro
            </a>
            <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">
              Live prices, 168h history, holder concentration, and pool liquidity across Solana.
            </p>
          </div>
          <div className="rounded-2xl border border-[#DCE5F2] bg-white p-4">
            <h3 className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220]">
              Jupiter
            </h3>
            <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">
              Real DEX swap quotes, exact minimum-receive floor, and direct mainnet execution.
            </p>
          </div>
          <div className="rounded-2xl border border-[#DCE5F2] bg-white p-4">
            <h3 className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220]">
              RugCheck
            </h3>
            <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">
              Live mint/freeze authority and token safety hazard checks.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
