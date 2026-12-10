import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Radar,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildExitBlinkUrl,
  formatTriageUrgencyLabel,
  isValidWalletOrSkrInput,
  sortTriageHoldings,
  type EnsembleAction,
  type PortfolioTriageHolding,
  type TriageUrgency,
  type WalletTriageResponse,
} from '../lib/exitSignal';
import { formatUpdatedTime, formatUsd } from '../lib/tokens';

export interface PortfolioTriageSectionProps {
  onSelectMint?: (mint: string) => void;
}

interface WatchPreset {
  readonly id: string;
  readonly label: string;
  readonly address: string;
  readonly subtitle: string;
}

const WATCH_PRESETS: readonly WatchPreset[] = [
  {
    id: 'toly-skr',
    label: 'toly.skr',
    address: 'toly.skr',
    subtitle: 'Seeker .skr',
  },
  {
    id: 'toly-pub',
    label: 'Toly Public',
    address: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
    subtitle: '86xC…2MMY',
  },
  {
    id: 'ecosystem',
    label: 'Ecosystem Watch',
    address: 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg',
    subtitle: 'vine…KPTg',
  },
] as const;

function shortenAddress(addr: string): string {
  const trimmed = addr.trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function urgencyBadgeStyle(urgency: TriageUrgency, action?: EnsembleAction | null): string {
  switch (urgency) {
    case 'EXIT_NOW':
      return 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]';
    case 'TRIM_PROFIT':
      return action === 'TAKE_PROFIT'
        ? 'border-[#16A34A]/30 bg-[#DCFCE7] text-[#15803D]'
        : 'border-[#D97706]/30 bg-[#FEF3C7] text-[#B45309]';
    case 'WATCH_RISK':
      return 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]';
    case 'HOLD':
    default:
      return 'border-[#0EA5E9]/30 bg-[#E0F2FE] text-[#0369A1]';
  }
}

export function PortfolioTriageSection({ onSelectMint }: PortfolioTriageSectionProps = {}) {
  const [walletInput, setWalletInput] = useState<string>('');
  const [activeTarget, setActiveTarget] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [data, setData] = useState<WalletTriageResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedBlinkMint, setCopiedBlinkMint] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const runTriageScan = useCallback(async (rawAddress: string) => {
    const trimmed = rawAddress.trim();
    if (!isValidWalletOrSkrInput(trimmed)) {
      setValidationError('Enter a valid Solana wallet address or .skr domain (e.g. toly.skr).');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setValidationError(null);
    setError(null);
    setLoading(true);
    setActiveTarget(trimmed);

    try {
      const response = await fetch(`/api/wallet/${encodeURIComponent(trimmed)}/triage`, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });

      if (!response.ok) {
        let serverMessage = `Wallet scan returned HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as { message?: unknown };
          if (typeof errJson?.message === 'string' && errJson.message.trim().length > 0) {
            serverMessage = errJson.message.trim();
          }
        } catch {
          // Ignore non-JSON error payloads.
        }
        throw new Error(serverMessage);
      }

      const payload = (await response.json()) as WalletTriageResponse;
      if (seq !== requestSeqRef.current) return;
      setData(payload);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setData(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach live wallet triage scanner. Retry when online.',
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runTriageScan(walletInput);
  };

  const handlePresetClick = (preset: WatchPreset) => {
    setWalletInput(preset.address);
    void runTriageScan(preset.address);
  };

  const handleInspectMint = (mint: string) => {
    onSelectMint?.(mint);
    const heroEl = document.querySelector('#live-sell-check');
    if (heroEl && typeof heroEl.scrollIntoView === 'function') {
      heroEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleCopyBlink = async (mint: string) => {
    const blinkUrl = buildExitBlinkUrl(mint);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(blinkUrl);
      } catch {
        // Ignore clipboard errors in restricted environments while updating visual confirmation.
      }
    }
    setCopiedBlinkMint(mint);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedBlinkMint(null);
    }, 2000);
  };

  const sortedHoldings: PortfolioTriageHolding[] = useMemo(() => {
    if (!data?.holdings) return [];
    return sortTriageHoldings(data.holdings);
  }, [data]);

  return (
    <section
      id="portfolio-triage"
      className="scroll-mt-16 border-b border-[#E2E8F0] bg-[#FAFBFD] py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-[64ch]">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-1 text-xs font-semibold text-[#0062CC]">
              <Radar className="h-3.5 w-3.5 text-[#007AFF]" aria-hidden="true" />
              <span>Portfolio Radar</span>
            </div>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-[28px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[36px]">
              Scan any Solana wallet or .skr domain.
            </h2>
            <p className="mt-3 text-[15px] leading-[1.6] text-[#475569] sm:text-[16px]">
              Ranks every token bag from Exit Risk to Take Profit, Trim, and Hold — showing USD at
              risk after Jupiter slippage, with one-click chart inspection.
            </p>
          </div>
        </div>

        {/* Scanner Input + Watch Presets */}
        <div className="sunlit-glass mt-8 rounded-[24px] p-5 sm:p-6">
          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                type="text"
                data-testid="portfolio-wallet-input"
                aria-label="Solana wallet address or .skr domain"
                value={walletInput}
                onChange={(e) => {
                  setWalletInput(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="Paste Solana wallet address or .skr domain (e.g. toly.skr)..."
                className="w-full rounded-full border border-[#E2E8F0] bg-white py-2.5 pl-10 pr-10 text-sm font-medium text-[#0B1220] placeholder:text-[#64748B] focus:border-[#007AFF] focus:outline-none"
              />
              {walletInput.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear wallet input"
                  onClick={() => {
                    setWalletInput('');
                    setValidationError(null);
                  }}
                  className="absolute right-3 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0B1220]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="submit"
              data-testid="portfolio-scan-submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0062CC] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Scanning...</span>
                </>
              ) : (
                <>
                  <Radar className="h-4 w-4" aria-hidden="true" />
                  <span>Scan Portfolio</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#64748B]">Watch presets:</span>
            {WATCH_PRESETS.map((preset) => {
              const isSelected = activeTarget === preset.address;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`portfolio-preset-${preset.id}`}
                  onClick={() => handlePresetClick(preset)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    isSelected
                      ? 'bg-[#0B1220] text-white'
                      : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                  }`}
                >
                  <span>{preset.label}</span>
                  <span className="opacity-70">· {preset.subtitle}</span>
                </button>
              );
            })}
          </div>

          {validationError && (
            <div
              role="alert"
              className="mt-3 flex items-center gap-2 rounded-xl border border-[#DC2626]/25 bg-[#FFE4E6]/70 px-3.5 py-2 text-xs font-semibold text-[#B91C1C]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}
        </div>

        {/* Pre-scan empty prompt */}
        {!activeTarget && !loading && !data && !error && (
          <div
            data-testid="portfolio-empty-prompt"
            className="mt-6 rounded-2xl border border-dashed border-[#DCE5F2] bg-white p-6 text-center text-sm text-[#475569]"
          >
            Enter any Solana address or <span className="font-semibold text-[#0B1220]">.skr</span>{' '}
            domain above — or click a live watch preset — to rank every holding by live exit risk
            and Jupiter net receive.
          </div>
        )}

        {/* Loading skeleton */}
        {loading && !data && (
          <div data-testid="portfolio-triage-loading" className="mt-6 space-y-3" aria-busy="true">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="h-24 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
              ))}
            </div>
            <div className="h-24 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
            <div className="h-24 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
          </div>
        )}

        {/* Error state (never fabricate data) */}
        {!loading && error && (
          <div
            role="alert"
            data-testid="portfolio-triage-error"
            className="mt-6 rounded-2xl border border-[#D97706]/30 bg-[#FEF3C7]/45 p-5"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-[#0B1220]">
                  Could not scan wallet holdings
                </h3>
                <p className="mt-1 text-sm text-[#475569]">
                  {error}. Holdings and risk metrics are never fabricated when live RPC or market
                  data is unavailable.
                </p>
                {activeTarget && (
                  <button
                    type="button"
                    onClick={() => void runTriageScan(activeTarget)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0B1220] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry scan</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Live Triage Results */}
        {data && (
          <div className={`mt-6 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sunlit-glass rounded-2xl p-5">
                <div className="text-xs font-semibold text-[#64748B]">Total Value</div>
                <div
                  data-testid="triage-total-value"
                  className="tabular-nums mt-1.5 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#0B1220]"
                >
                  {formatUsd(data.totalValueUsd)}
                </div>
                <div className="mt-1 text-xs font-medium text-[#64748B]">
                  {data.resolvedFromSkr
                    ? `${data.resolvedFromSkr} (${shortenAddress(data.walletAddress)})`
                    : shortenAddress(data.walletAddress)}
                </div>
              </div>

              <div className="sunlit-glass rounded-2xl p-5">
                <div className="text-xs font-semibold text-[#64748B]">USD at Risk</div>
                <div
                  data-testid="triage-at-risk-value"
                  className="tabular-nums mt-1.5 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#B91C1C]"
                >
                  {formatUsd(data.atRiskValueUsd)}
                </div>
                <div className="tabular-nums mt-1 text-xs font-medium text-[#64748B]">
                  {data.urgentCount} {data.urgentCount === 1 ? 'bag flagged' : 'bags flagged'}
                </div>
              </div>

              <div className="sunlit-glass rounded-2xl p-5">
                <div className="text-xs font-semibold text-[#64748B]">Est. Net Exit</div>
                <div
                  data-testid="triage-net-exit-value"
                  className="tabular-nums mt-1.5 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#15803D]"
                >
                  {formatUsd(data.estimatedTotalNetExitUsd)}
                </div>
                <div className="mt-1 text-xs font-medium text-[#64748B]">
                  After Jupiter slippage
                </div>
              </div>

              <div className="sunlit-glass rounded-2xl p-5">
                <div className="text-xs font-semibold text-[#64748B]">Positions</div>
                <div
                  data-testid="triage-positions-count"
                  className="tabular-nums mt-1.5 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#0B1220]"
                >
                  {sortedHoldings.length}
                </div>
                <div className="tabular-nums mt-1 text-xs font-medium text-[#64748B]">
                  Updated {formatUpdatedTime(data.updatedAt)}
                </div>
              </div>
            </div>

            <div
              data-testid="triage-headline"
              className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs font-semibold text-[#0B1220]"
            >
              <span className="inline-flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#007AFF]" aria-hidden="true" />
                <span>{data.headline}</span>
              </span>
              <span className="text-[11px] font-medium text-[#64748B]">
                Ranked Exit Risk → Take Profit → Trim → Hold
              </span>
            </div>

            {sortedHoldings.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#DCE5F2] bg-white p-6 text-center text-sm text-[#64748B]">
                No non-stable token positions above $5 were found for this wallet.
              </div>
            ) : (
              <div data-testid="triage-holdings-list" className="mt-4 space-y-3">
                {sortedHoldings.map((holding) => {
                  const urgencyLabel = formatTriageUrgencyLabel(holding.urgency, holding.action);
                  const badgeCls = urgencyBadgeStyle(holding.urgency, holding.action);
                  const isCopied = copiedBlinkMint === holding.mint;

                  return (
                    <article
                      key={holding.mint}
                      data-testid={`triage-holding-${holding.symbol}`}
                      className="sunlit-glass flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleInspectMint(holding.mint)}
                            className="inline-flex items-center gap-1 font-[family-name:var(--font-display)] text-base font-extrabold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
                          >
                            <span>{holding.symbol}</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>

                          <span
                            data-testid={`triage-urgency-${holding.symbol}`}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badgeCls}`}
                          >
                            {urgencyLabel}
                          </span>

                          {holding.suggestedSellPct > 0 && (
                            <span className="tabular-nums rounded-full border border-[#E2E8F0] bg-[#F7F9FC] px-2 py-0.5 text-[11px] font-semibold text-[#0B1220]">
                              Sell {holding.suggestedSellPct}%
                            </span>
                          )}

                          {holding.safetyCapApplied && (
                            <span className="rounded-full bg-[#FFE4E6] px-2 py-0.5 text-[10px] font-bold text-[#B91C1C]">
                              Safety Cap
                            </span>
                          )}
                        </div>

                        <p className="text-xs leading-[1.5] text-[#475569]">{holding.reason}</p>

                        <div className="tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B]">
                          <span>
                            24h Risk{' '}
                            <strong className="text-[#0B1220]">
                              {holding.dropProb24hPct !== null
                                ? `${holding.dropProb24hPct.toFixed(1)}%`
                                : '--'}
                            </strong>
                          </span>
                          {holding.tp1Usd !== null && (
                            <span>
                              Target <strong className="text-[#15803D]">{formatUsd(holding.tp1Usd)}</strong>
                            </span>
                          )}
                          {holding.slUsd !== null && (
                            <span>
                              Stop <strong className="text-[#B91C1C]">{formatUsd(holding.slUsd)}</strong>
                            </span>
                          )}
                          <span>
                            Slippage{' '}
                            <strong className="text-[#0B1220]">
                              {holding.exitSlippagePct !== null
                                ? `${holding.exitSlippagePct.toFixed(2)}%`
                                : '--'}
                            </strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-3 sm:flex-col sm:items-end">
                        <div className="tabular-nums text-left sm:text-right">
                          <div className="text-sm font-extrabold text-[#0B1220]">
                            {formatUsd(holding.valueUsd)}
                          </div>
                          <div className="text-[11px] font-medium text-[#15803D]">
                            Net {formatUsd(holding.estimatedNetExitUsd)}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            data-testid={`triage-copy-blink-${holding.symbol}`}
                            onClick={() => void handleCopyBlink(holding.mint)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#DCE5F2] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
                                <span>Copied Blink URL</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy Blink</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleInspectMint(holding.mint)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#007AFF] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#0062CC]"
                          >
                            <span>Inspect Chart</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
