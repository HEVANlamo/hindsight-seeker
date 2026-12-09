import {
  BrainCircuit,
  Check,
  Copy,
  ExternalLink,
  FileCheck2,
  KeyRound,
  RefreshCw,
  Server,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COINGECKO_API_URL } from '../lib/tokens';

interface ProofItem {
  readonly title: string;
  readonly detail: string;
  readonly stack: string;
  readonly icon: 'brain' | 'key' | 'server' | 'memo';
}

const PROOF_ITEMS: readonly ProofItem[] = [
  {
    title: '3-Model Quant Ensemble',
    detail:
      'PyTorch 1D-CNN + ResMLP, LightGBM (153–165 trees/head), and Top-50 Historical Analogs (1,600 states) fused via a calibrated meta-stacker.',
    stack: 'drop4h AUC 0.7517 · upside24h AUC 0.7097 · 3/3 precision 64.67%',
    icon: 'brain',
  },
  {
    title: 'Multi-Source Edge Fusion',
    detail:
      'CoinGecko Pro Onchain OHLCV, Jupiter $1k/$5k/$25k quotes, RugCheck LP safety, and DexScreener 5m/1h flow run in < 15ms on Cloudflare Workers.',
    stack: 'Cloudflare Workers · KV Stale Fallback · 5m Grading Cron',
    icon: 'server',
  },
  {
    title: '0 Leaked Secrets in APK',
    detail:
      'Built on the official Solana Mobile Expo Kit with MWA + Seeker SGT SIWS; automated scanner verifies zero private keys or RPC secrets ship in the binary.',
    stack: 'scripts/verify_no_leaked_keys.mjs · @solana/kit v8',
    icon: 'key',
  },
  {
    title: 'SHA-256 + Solana Memo Proof',
    detail:
      'Every forecast locks a deterministic SHA-256 receipt with optional Solana Memo attestation and 300 bps Jupiter Mainnet Safe Sell spread protection.',
    stack: '@solana-program/memo · Verifiable Solscan Receipts',
    icon: 'memo',
  },
];

interface BacktestHighlight {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}

const BACKTEST_HIGHLIGHTS: readonly BacktestHighlight[] = [
  {
    label: '4h Drop ROC-AUC',
    value: '0.7517',
    note: 'Untouched out-of-sample test split (24h purge gap)',
  },
  {
    label: '24h Upside ROC-AUC',
    value: '0.7097',
    note: 'Stacked ensemble across 93 real Solana pools (58,873 states)',
  },
  {
    label: '3/3 High-Conviction Precision',
    value: '64.67%',
    note: '433 signals vs 18.41% base 24h drop rate (3.5x lift)',
  },
  {
    label: 'After-Slippage 24h PnL',
    value: '+1.37%',
    note: '+1.3709% ensemble vs +1.2863% (+1.29%) Buy & Hold',
  },
];

interface EndpointOption {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly description: string;
}

const INSPECTOR_ENDPOINTS: readonly EndpointOption[] = [
  {
    id: 'health',
    label: '/health',
    path: '/health',
    description: 'Live proxy status, CoinGecko tier, RPC binding, and Workers KV health.',
  },
  {
    id: 'jup-audit',
    label: '/api/token/JUP.../audit',
    path: '/api/token/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN/audit',
    description:
      'Live Jupiter (JUP) 3-model ensemble forecast, TP/SL zones, multi-size $1k/$5k/$25k exit reality, RugCheck, and DexScreener flow.',
  },
  {
    id: 'track-record',
    label: '/api/predictions/track-record',
    path: '/api/predictions/track-record',
    description:
      'Live public SHA-256 prediction ledger graded every 5 minutes against CoinGecko spot prices.',
  },
  {
    id: 'radar',
    label: '/api/radar/solana',
    path: '/api/radar/solana',
    description:
      'CoinGecko Pro Solana trending & new pool radar feeding live discovery.',
  },
];

function ProofIcon({ kind }: { kind: ProofItem['icon'] }) {
  const cls = 'h-5 w-5 text-[#007AFF]';
  switch (kind) {
    case 'brain':
      return <BrainCircuit className={cls} aria-hidden="true" />;
    case 'key':
      return <KeyRound className={cls} aria-hidden="true" />;
    case 'server':
      return <Server className={cls} aria-hidden="true" />;
    case 'memo':
      return <FileCheck2 className={cls} aria-hidden="true" />;
  }
}

export function ArchitectureProofStrip() {
  const [selectedEndpoint, setSelectedEndpoint] = useState<EndpointOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [jsonText, setJsonText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const inspectEndpoint = useCallback(async (endpoint: EndpointOption) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setSelectedEndpoint(endpoint);
    setLoading(true);
    setErrorMessage(null);
    setStatusCode(null);
    setLatencyMs(null);
    setJsonText(null);
    setCopied(false);

    const startedAt = performance.now();
    try {
      const response = await fetch(endpoint.path, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      const text = await response.text();
      if (seq !== requestSeqRef.current) return;

      const elapsed = Math.round(performance.now() - startedAt);
      setStatusCode(response.status);
      setLatencyMs(elapsed);

      try {
        const parsed = JSON.parse(text) as unknown;
        setJsonText(JSON.stringify(parsed, null, 2));
      } catch {
        setJsonText(text);
      }

      if (!response.ok) {
        setErrorMessage(`Endpoint responded with HTTP ${response.status}.`);
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setJsonText(null);
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to fetch live endpoint payload.',
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const handleCopy = async () => {
    if (!jsonText || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard write errors in restricted contexts.
    }
  };

  return (
    <section id="architecture" className="scroll-mt-16 border-t border-[#DCE5F2]/80 py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-[68ch]">
          <h2 className="font-[family-name:var(--font-display)] text-[30px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[38px]">
            3-Model Quant Ensemble & verifiable edge architecture.
          </h2>
          <p className="mt-3.5 text-[16px] leading-[1.65] text-[#4B5565]">
            Trained with strict 24-hour purged walk-forward splits on 93 real Solana pools and
            58,873 hourly market states — zero lookahead, zero client keys, and inspectable live
            below.
          </p>
        </div>

        {/* Out-of-Sample Backtest Strip (verbatim from eval/BACKTEST_REPORT.md) */}
        <div
          data-testid="backtest-metrics-strip"
          className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          {BACKTEST_HIGHLIGHTS.map((item) => (
            <div key={item.label} className="sunlit-glass rounded-[22px] p-5">
              <div className="text-xs font-semibold text-[#64748B]">{item.label}</div>
              <div className="tabular-nums mt-1.5 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#0B1220]">
                {item.value}
              </div>
              <p className="mt-1 text-xs leading-[1.5] text-[#4B5565]">{item.note}</p>
            </div>
          ))}
        </div>

        {/* 4 Architecture & Safety Cards */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PROOF_ITEMS.map((item) => (
            <div
              key={item.title}
              className="sunlit-glass flex flex-col justify-between rounded-[22px] p-5"
            >
              <div>
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#DCE5F2] bg-white">
                  <ProofIcon kind={item.icon} />
                </div>
                <h3 className="mt-4 font-[family-name:var(--font-display)] text-[16px] font-bold leading-snug text-[#0B1220]">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-[1.6] text-[#4B5565]">{item.detail}</p>
              </div>
              <div className="mt-4 border-t border-[#DCE5F2]/80 pt-3 text-[11px] font-semibold text-[#64748B]">
                {item.stack}
              </div>
            </div>
          ))}
        </div>

        {/* CoinGecko Attribution Strip */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE5F2] bg-white/85 px-5 py-3.5 text-xs">
          <span className="font-medium text-[#4B5565]">
            Multi-source market telemetry powered by CoinGecko Pro Onchain API, Jupiter Quote API,
            RugCheck, and DexScreener.
          </span>
          <div className="flex items-center gap-3 font-semibold">
            <a
              href={COINGECKO_API_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 hover:text-[#007AFF]"
            >
              Data powered by CoinGecko
            </a>
            <span aria-hidden="true" className="text-[#CBD5E1]">
              ·
            </span>
            <a
              href="https://www.geckoterminal.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4B5565] underline decoration-[#DCE5F2] underline-offset-4 hover:text-[#007AFF]"
            >
              GeckoTerminal
            </a>
          </div>
        </div>

        {/* Interactive Live Endpoint Inspector */}
        <div className="sunlit-glass-instrument mt-8 rounded-[26px] p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B1220] text-white">
                <Terminal className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-[family-name:var(--font-display)] text-base font-bold text-[#0B1220]">
                  Live Endpoint Inspector
                </h3>
                <p className="text-xs text-[#64748B]">
                  Click any route to fetch live same-origin JSON directly from the Hindsight proxy
                </p>
              </div>
            </div>

            {selectedEndpoint && (
              <a
                href={selectedEndpoint.path}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]"
              >
                <span>Open Raw JSON</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {INSPECTOR_ENDPOINTS.map((endpoint) => {
              const active = selectedEndpoint?.id === endpoint.id;
              return (
                <button
                  key={endpoint.id}
                  type="button"
                  onClick={() => void inspectEndpoint(endpoint)}
                  className={`rounded-full px-3.5 py-2 font-mono text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#007AFF] text-white shadow-xs'
                      : 'border border-[#DCE5F2] bg-white text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]'
                  }`}
                >
                  GET {endpoint.label}
                </button>
              );
            })}
          </div>

          {selectedEndpoint ? (
            <div
              data-testid="endpoint-inspector-panel"
              className="mt-4 overflow-hidden rounded-2xl border border-[#DCE5F2] bg-[#0B1220] text-[#E2E8F0]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-white">{selectedEndpoint.path}</span>
                  {statusCode !== null && (
                    <span
                      className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        statusCode >= 200 && statusCode < 300
                          ? 'bg-[#16A34A]/20 text-[#4ADE80]'
                          : 'bg-[#D97706]/25 text-[#FCD34D]'
                      }`}
                    >
                      HTTP {statusCode}
                    </span>
                  )}
                  {latencyMs !== null && (
                    <span className="tabular-nums text-[#94A3B8]">{latencyMs} ms</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void inspectEndpoint(selectedEndpoint)}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/15"
                  >
                    <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refetch</span>
                  </button>
                  {jsonText && (
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/15"
                    >
                      {copied ? <Check className="h-3 w-3 text-[#4ADE80]" /> : <Copy className="h-3 w-3" />}
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-4">
                <p className="mb-3 text-xs text-[#94A3B8]">{selectedEndpoint.description}</p>
                {loading && (
                  <div className="py-6 text-xs text-[#94A3B8]">
                    Querying live Cloudflare Workers proxy...
                  </div>
                )}
                {!loading && errorMessage && (
                  <div className="rounded-xl border border-[#D97706]/40 bg-[#D97706]/15 p-3 text-xs text-[#FDE68A]">
                    {errorMessage}
                  </div>
                )}
                {!loading && jsonText && (
                  <pre className="max-h-[340px] overflow-auto rounded-xl bg-black/35 p-3.5 font-mono text-[12px] leading-[1.55] text-[#E2E8F0]">
                    {jsonText}
                  </pre>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-dashed border-[#DCE5F2] bg-[#FAFBFD] px-4 py-4 text-xs text-[#64748B]">
              Select any route above to inspect live JSON straight from{' '}
              <span className="font-mono font-semibold text-[#0B1220]">/health</span> or{' '}
              <span className="font-mono font-semibold text-[#0B1220]">/api/*</span>.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
