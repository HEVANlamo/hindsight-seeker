import {
  Check,
  Copy,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Layers,
  RefreshCw,
  Server,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface ProofItem {
  readonly title: string;
  readonly detail: string;
  readonly stack: string;
  readonly icon: 'layers' | 'key' | 'server' | 'memo';
}

const PROOF_ITEMS: readonly ProofItem[] = [
  {
    title: 'Official Solana Mobile Template',
    detail:
      'Built on the official Expo Solana Mobile Kit with Mobile Wallet Adapter and Seeker Genesis Token SIWS verification.',
    stack: '@solana/kit v8 · @wallet-ui/react-native-kit · MWA · SGT SIWS',
    icon: 'layers',
  },
  {
    title: '0 Leaked Secrets in APK',
    detail:
      'Automated bytecode, DEX pool, and resource scanner verifies zero CoinGecko keys or private RPC credentials ship in the binary.',
    stack: 'scripts/verify_no_leaked_keys.mjs',
    icon: 'key',
  },
  {
    title: 'Edge Proxy + KV Stale Fallback',
    detail:
      'Cloudflare Workers edge proxy shields CoinGecko Pro & Helius RPC quotas with KV stale-while-revalidate protection.',
    stack: 'Cloudflare Workers · Workers KV · Same-Origin /api/*',
    icon: 'server',
  },
  {
    title: 'Solana Devnet On-Chain Proof',
    detail:
      'Daily 5 trainer scorecards anchor deterministic Memo attestations on Solana Devnet for instant Solscan verification.',
    stack: '@solana-program/memo · Verifiable Solscan Proofs',
    icon: 'memo',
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
    description: 'Live Jupiter (JUP) spot price, 24h OHLCV candles, pool liquidity, and $1,000 exit slippage.',
  },
  {
    id: 'daily',
    label: '/api/hindsight/daily',
    path: '/api/hindsight/daily',
    description: 'Today’s 5 real CoinGecko blind candlestick challenges for Exit Timing Trainer.',
  },
  {
    id: 'endless',
    label: '/api/hindsight/endless',
    path: '/api/hindsight/endless',
    description: 'Paginated endless Solana historical exit drills powered by live OHLCV telemetry.',
  },
];

function ProofIcon({ kind }: { kind: ProofItem['icon'] }) {
  const cls = 'h-5 w-5 text-[#007AFF]';
  switch (kind) {
    case 'layers':
      return <Layers className={cls} aria-hidden="true" />;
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
        <div className="max-w-[66ch]">
          <h2 className="font-[family-name:var(--font-display)] text-[30px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[38px]">
            Verifiable architecture, inspectable in one click.
          </h2>
          <p className="mt-3.5 text-[16px] leading-[1.65] text-[#4B5565]">
            No mock responses and no keys bundled inside the client. Probe the live Cloudflare
            Workers proxy below to verify real CoinGecko Onchain and Solana telemetry.
          </p>
        </div>

        {/* 4 Judge-Ready Verification Cards */}
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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

          {/* Drawer / Preview Panel */}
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
