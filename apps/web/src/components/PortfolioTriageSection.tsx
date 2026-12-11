import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Radar,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildJupiterSwapUrl,
  buildShareMintUrl,
  formatTriageUrgencyLabel,
  isValidWalletOrSkrInput,
  sortTriageHoldings,
  type EnsembleAction,
  type PortfolioTriageHolding,
  type TriageUrgency,
  type WalletTriageResponse,
} from '../lib/exitSignal';
import {
  CANT_CHECK_RIGHT_NOW,
  CANT_SELL_RIGHT_NOW,
  displayedExitCostPct,
} from '@tapcheck/shared/src/moneyTruth';
import { formatDisplayProbability } from '@tapcheck/shared/src/probabilityDisplay';
import { formatUpdatedTime, formatUsd } from '../lib/tokens';

export interface PortfolioTriageSectionProps {
  onSelectMint?: (mint: string, holdingUsd?: number | null) => void;
}

interface WatchPreset {
  readonly id: string;
  readonly label: string;
  readonly address: string;
}

const NATIVE_SOL_SYSTEM_MINT = '11111111111111111111111111111111';
const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';
const WALLET_FETCH_TIMEOUT_MS = 12_000;

const WATCH_PRESETS: readonly WatchPreset[] = [
  {
    id: 'toly-pub',
    label: 'Try Sample Wallet',
    address: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
  },
] as const;

function resolveInspectableMint(mint: string): string {
  const trimmed = mint.trim();
  return trimmed === NATIVE_SOL_SYSTEM_MINT ? WRAPPED_SOL_MINT : trimmed;
}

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
  const [copyBlinkState, setCopyBlinkState] = useState<{
    mint: string;
    status: 'copied' | 'failed';
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const requestSeqRef = useRef<number>(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const runTriageScan = useCallback(async (rawAddress: string) => {
    const trimmed = rawAddress.trim();
    if (!isValidWalletOrSkrInput(trimmed)) {
      setValidationError('Enter a valid Solana wallet address or wallet name.');
      return;
    }

    abortRef.current?.abort();
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;
    let timedOut = false;

    timeoutRef.current = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, WALLET_FETCH_TIMEOUT_MS);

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
        let serverMessage = `Wallet check returned HTTP ${response.status}`;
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
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      setData(payload);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (timedOut) {
        setData(null);
        setError('Wallet check timed out after 12 seconds. Please try again.');
        return;
      }
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setData(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach live wallet checker. Retry when online.',
      );
    } finally {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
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

  const handleInspectMint = (rawMint: string, holdingUsd: number | null) => {
    onSelectMint?.(resolveInspectableMint(rawMint), holdingUsd);
  };

  const handleCopyShareLink = async (rawMint: string) => {
    const inspectableMint = resolveInspectableMint(rawMint);
    const shareUrl = buildShareMintUrl(inspectableMint);
    let nextStatus: 'copied' | 'failed' = 'failed';
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        nextStatus = 'copied';
      } catch {
        nextStatus = 'failed';
      }
    }
    setCopyBlinkState({ mint: rawMint, status: nextStatus });
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyBlinkState(null);
    }, 2000);
  };

  const sortedHoldings: PortfolioTriageHolding[] = useMemo(() => {
    if (!data?.holdings) return [];
    return sortTriageHoldings(data.holdings);
  }, [data]);

  const { unquotedCount, unquotedValueUsd } = useMemo(() => {
    if (!data) {
      return { unquotedCount: 0, unquotedValueUsd: 0 };
    }
    if (
      typeof data.unquotedCount === 'number' &&
      Number.isFinite(data.unquotedCount) &&
      typeof data.unquotedValueUsd === 'number' &&
      Number.isFinite(data.unquotedValueUsd)
    ) {
      return {
        unquotedCount: Math.max(0, data.unquotedCount),
        unquotedValueUsd: Math.max(0, data.unquotedValueUsd),
      };
    }
    let count = 0;
    let valueUsd = 0;
    for (const holding of data.holdings ?? []) {
      const slip = holding.exitSlippagePct ?? holding.estimatedSlippagePct ?? null;
      if (slip === null) {
        count += 1;
        valueUsd += holding.valueUsd ?? 0;
      }
    }
    return { unquotedCount: count, unquotedValueUsd: valueUsd };
  }, [data]);

  return (
    <section
      id="portfolio-triage"
      className="scroll-mt-16 border-b border-[#E2E8F0] bg-[#FAFBFD] py-14 sm:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-[58ch]">
            <h2 className="font-[family-name:var(--font-display)] text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#0B1220] sm:text-[32px]">
              Check a Wallet
            </h2>
            <p className="mt-2 text-[15px] leading-[1.55] text-[#475569]">
              See which coins in any Solana wallet need attention first and how much cash you would get out.
            </p>
          </div>
        </div>

        <div className="sunlit-glass mt-6 rounded-[22px] p-4 sm:p-5">
          <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                type="text"
                data-testid="portfolio-wallet-input"
                aria-label="Wallet address or name"
                value={walletInput}
                onChange={(e) => {
                  setWalletInput(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="Paste a wallet address or name"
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
                  <span>Checking...</span>
                </>
              ) : (
                <>
                  <Radar className="h-4 w-4" aria-hidden="true" />
                  <span>Check Wallet</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-3 flex flex-wrap items-center gap-2">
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

        {!activeTarget && !loading && !data && !error && (
          <div
            data-testid="portfolio-empty-prompt"
            className="mt-5 rounded-2xl border border-dashed border-[#DCE5F2] bg-white px-5 py-4 text-center text-sm text-[#475569]"
          >
            Paste a wallet address or name — or click{' '}
            <span className="font-semibold text-[#0B1220]">Try Sample Wallet</span> — to see which
            coins need attention.
          </div>
        )}

        {loading && !data && (
          <div data-testid="portfolio-triage-loading" className="mt-5 space-y-2.5" aria-busy="true">
            <div className="h-14 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
            <div className="h-16 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
            <div className="h-16 animate-pulse rounded-2xl bg-[#E6ECF5]/75" />
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            data-testid="portfolio-triage-error"
            className="mt-5 rounded-2xl border border-[#D97706]/30 bg-[#FEF3C7]/45 p-4 sm:p-5"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-[#0B1220]">
                  Could not check wallet holdings
                </h3>
                <p className="mt-1 text-sm text-[#475569]">
                  {error} Holdings and risk metrics are never fabricated when live wallet or market
                  data is unavailable.
                </p>
                {activeTarget && (
                  <button
                    type="button"
                    onClick={() => void runTriageScan(activeTarget)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0B1220] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry check</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {data && (
          <div className={`mt-5 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
            {/* Compact 1-bar summary */}
            <div
              data-testid="triage-summary-bar"
              className="sunlit-glass flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl px-5 py-3.5"
            >
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div>
                  <div className="text-[11px] font-semibold text-[#64748B]">At Risk</div>
                  <div
                    data-testid="triage-at-risk-value"
                    className="tabular-nums font-[family-name:var(--font-display)] text-lg font-extrabold text-[#B91C1C]"
                  >
                    {formatUsd(data.atRiskValueUsd)}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-[#64748B]">Est. Cash Out</div>
                  <div
                    data-testid="triage-net-exit-value"
                    className="tabular-nums font-[family-name:var(--font-display)] text-lg font-extrabold text-[#15803D]"
                  >
                    {formatUsd(data.estimatedTotalNetExitUsd)}
                  </div>
                  {unquotedCount > 0 && (
                    <div
                      data-testid="triage-unquoted-note"
                      className="tabular-nums text-[11px] font-medium text-[#B45309]"
                    >
                      {unquotedCount} unquoted ({formatUsd(unquotedValueUsd)})
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-[#64748B]">Total</div>
                  <div
                    data-testid="triage-total-value"
                    className="tabular-nums font-[family-name:var(--font-display)] text-lg font-extrabold text-[#0B1220]"
                  >
                    {formatUsd(data.totalValueUsd)}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-[#64748B]">Needs Attention</div>
                  <div
                    data-testid="triage-urgent-count"
                    className="tabular-nums font-[family-name:var(--font-display)] text-lg font-extrabold text-[#0B1220]"
                  >
                    {data.urgentCount}
                  </div>
                </div>
              </div>

              <div className="tabular-nums text-xs font-medium text-[#64748B]">
                <span>
                  {data.resolvedFromSkr
                    ? `${data.resolvedFromSkr} (${shortenAddress(data.walletAddress)})`
                    : shortenAddress(data.walletAddress)}
                </span>
                <span> · </span>
                <span data-testid="triage-positions-count">{sortedHoldings.length}</span>
                <span> positions · {formatUpdatedTime(data.updatedAt)}</span>
              </div>
            </div>

            {sortedHoldings.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#DCE5F2] bg-white p-6 text-center text-sm text-[#64748B]">
                No tradeable coins above $5 were found in this wallet.
              </div>
            ) : (
              <div
                data-testid="triage-holdings-list"
                className="sunlit-glass mt-4 divide-y divide-[#E6ECF5] overflow-hidden rounded-2xl"
              >
                {sortedHoldings.map((holding) => {
                  const urgencyLabel = formatTriageUrgencyLabel(holding.urgency, holding.action);
                  const badgeCls = urgencyBadgeStyle(holding.urgency, holding.action);
                  const isCopied =
                    copyBlinkState?.mint === holding.mint && copyBlinkState.status === 'copied';
                  const isCopyFailed =
                    copyBlinkState?.mint === holding.mint && copyBlinkState.status === 'failed';
                  const resolvedSlippagePct =
                    holding.exitSlippagePct ?? holding.estimatedSlippagePct ?? null;
                  const isUnroutable = resolvedSlippagePct === null;
                  const swapUrl = buildJupiterSwapUrl(resolveInspectableMint(holding.mint));
                  const subParts: string[] = [];
                  if (holding.dropProb24hPct !== null) {
                    subParts.push(`${formatDisplayProbability(holding.dropProb24hPct)} dip chance (24h)`);
                  }
                  if (!isUnroutable) {
                    const displayedCostPct =
                      holding.exitCostPct !== undefined
                        ? holding.exitCostPct
                        : displayedExitCostPct({ measuredGapPct: resolvedSlippagePct });
                    subParts.push(
                      displayedCostPct === null
                        ? CANT_CHECK_RIGHT_NOW
                        : `Est. cost ${displayedCostPct.toFixed(2)}%`,
                    );
                  }
                  if (!isUnroutable && holding.slUsd !== null) {
                    subParts.push(`Safety floor ${formatUsd(holding.slUsd)}`);
                  }

                  return (
                    <article
                      key={holding.mint}
                      data-testid={`triage-holding-${holding.symbol}`}
                      className="flex flex-col justify-between gap-3 bg-white/80 px-4 py-3.5 transition-colors hover:bg-white sm:flex-row sm:items-center sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleInspectMint(holding.mint, holding.valueUsd ?? null)}
                            className="inline-flex items-center gap-1 font-[family-name:var(--font-display)] text-[15px] font-extrabold text-[#0B1220] transition-colors hover:text-[#007AFF]"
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
                              Safety warning
                            </span>
                          )}
                        </div>

                        {subParts.length > 0 && (
                          <p className="mt-1 truncate text-xs text-[#64748B]">
                            {subParts.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                        <div className="tabular-nums text-left sm:text-right">
                          {!isUnroutable && (
                            <>
                              <div className="text-sm font-extrabold text-[#0B1220]">
                                {formatUsd(holding.valueUsd)}{' '}
                                <span className="text-xs font-semibold text-[#15803D]">
                                  → {formatUsd(holding.estimatedNetExitUsd)}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#64748B]">Est. cash out</div>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {isUnroutable ? (
                            <button
                              type="button"
                              disabled
                              data-testid={`triage-no-route-${holding.symbol}`}
                              className="inline-flex cursor-not-allowed items-center gap-1 rounded-full bg-[#E2E8F0] px-3.5 py-1.5 text-xs font-semibold text-[#64748B]"
                            >
                              <span>{CANT_SELL_RIGHT_NOW}</span>
                            </button>
                          ) : (
                            <a
                              data-testid={`triage-cash-out-${holding.symbol}`}
                              href={swapUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0062CC]"
                            >
                              <span>Sell ↗</span>
                            </a>
                          )}

                          <button
                            type="button"
                            data-testid={`triage-copy-blink-${holding.symbol}`}
                            aria-label={
                              isCopyFailed
                                ? 'Copy failed'
                                : isCopied
                                  ? 'Copied share link'
                                  : `Copy share link for ${holding.symbol}`
                            }
                            title={
                              isCopyFailed
                                ? 'Copy failed'
                                : isCopied
                                  ? 'Copied share link'
                                  : 'Copy share link'
                            }
                            onClick={() => void handleCopyShareLink(holding.mint)}
                            className={`inline-flex items-center justify-center rounded-full border transition-colors ${
                              isCopyFailed
                                ? 'h-8 border-[#DC2626]/30 bg-[#FFE4E6] px-2.5 text-[11px] font-semibold text-[#B91C1C]'
                                : 'h-8 w-8 border-[#DCE5F2] bg-white text-[#475569] hover:border-[#007AFF]/40 hover:text-[#007AFF]'
                            }`}
                          >
                            {isCopyFailed ? (
                              <span>Copy failed</span>
                            ) : isCopied ? (
                              <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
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
