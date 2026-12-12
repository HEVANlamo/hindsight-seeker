import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileCheck2,
  KeyRound,
  RefreshCw,
  Server,
  Terminal,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatExactProbability } from '@tapcheck/shared/src/probabilityDisplay';
import {
  buildExitBlinkUrl,
  buildShareMintUrl,
  type ModelMetricsResponse,
  type TokenAuditResponse,
} from '../lib/exitSignal';

interface ProofItem {
  readonly title: string;
  readonly detail: string;
  readonly stack: string;
  readonly icon: 'model' | 'key' | 'server' | 'memo';
}

const FALLBACK_MODEL_METRICS: ModelMetricsResponse = {
  version: '1.0.0',
  trainedAt: '2026-12-10T17:53:52.862814+00:00',
  datasetStats: {
    poolsCount: 94,
    samplesTotal: 174582,
    trainCount: 118784,
    valCount: 25844,
    testCount: 25783,
    purgeGapHours: 24,
  },
  testMetrics: {
    auc: {
      drop4h: { cnn: 0.7438, lgbm: 0.7804, analog: 0.7179, ensemble: 0.7781 },
      drop12h: { cnn: 0.7139, lgbm: 0.722, analog: 0.6924, ensemble: 0.7217 },
      drop24h: { cnn: 0.6745, lgbm: 0.6939, analog: 0.6618, ensemble: 0.6932 },
      upside24h: { cnn: 0.7581, lgbm: 0.7853, analog: 0.7557, ensemble: 0.7855 },
    },
    brierUncalibrated: 0.1925,
    brierCalibrated: 0.1921,
    eceUncalibrated: 0.0346,
    eceCalibrated: 0.0309,
    baseDrop24hPct: 31.34,
    highConviction3of3Count: 2039,
    highConviction3of3PrecisionPct: 65.96,
    pnlBacktest: {
      testStates: 25783,
      ensembleExitThreshold: 0.71,
      buyAndHold: {
        meanReturn24hPct: 0.1361,
        stdReturn24hPct: 9.3822,
        riskAdjRatio: 0.0145,
        p10Return24hPct: -7.8942,
        severeLoss5PctRate: 16.42,
        exitRatePct: 0,
      },
      rsiBaseline: {
        meanReturn24hPct: 0.1826,
        stdReturn24hPct: 9.1718,
        riskAdjRatio: 0.0199,
        p10Return24hPct: -7.5334,
        severeLoss5PctRate: 15.57,
        exitRatePct: 3.27,
      },
      ensembleExit: {
        meanReturn24hPct: 0.2056,
        stdReturn24hPct: 9.1536,
        riskAdjRatio: 0.0225,
        p10Return24hPct: -7.5078,
        severeLoss5PctRate: 15.41,
        exitRatePct: 5.24,
      },
    },
  },
};

function isValidModelMetrics(value: unknown): value is ModelMetricsResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ModelMetricsResponse>;
  return Boolean(
    candidate.datasetStats &&
      typeof candidate.datasetStats.poolsCount === 'number' &&
      typeof candidate.datasetStats.samplesTotal === 'number' &&
      candidate.testMetrics &&
      candidate.testMetrics.auc &&
      typeof candidate.testMetrics.auc.drop4h?.ensemble === 'number' &&
      typeof candidate.testMetrics.auc.drop24h?.ensemble === 'number' &&
      typeof candidate.testMetrics.auc.upside24h?.ensemble === 'number' &&
      typeof candidate.testMetrics.highConviction3of3PrecisionPct === 'number' &&
      typeof candidate.testMetrics.pnlBacktest?.ensembleExit?.meanReturn24hPct === 'number',
  );
}

function formatSignedPct(val: number, decimals = 4): string {
  const sign = val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

interface BacktestHighlight {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}

interface PipelineStage {
  readonly step: string;
  readonly title: string;
  readonly summary: string;
  readonly detail: string;
}

const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    step: '1. Market Inputs',
    title: 'Price, volume, liquidity & order flow',
    summary:
      'Reads the past 48–72 hours of hourly candles, pool depth, $1k–$25k Jupiter slippage, buy/sell flow, and SOL market regime.',
    detail: 'Raw Solana features updated live',
  },
  {
    step: '2. Risk & Price Model',
    title: 'Three independent checks combined',
    summary:
      'A 1D-CNN reads recent chart shape, LightGBM + XGBoost decision trees check liquidity and momentum rules, and Historical Analogs compare the Top-100 closest past setups.',
    detail: 'Calibrated into real drop & upside odds',
  },
  {
    step: '3. Actionable Exit Plan',
    title: 'Clear action, ladder & execution',
    summary:
      'Converts those probabilities into 24h Risk, Target, Stop, exit ladders, Auto-TP Limit Orders, and shareable Solana Blinks with a SHA-256 receipt.',
    detail: 'Jupiter swaps, Trigger orders & Blinks',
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
    id: 'model-metrics',
    label: '/api/model/metrics',
    path: '/api/model/metrics',
    description:
      'Dataset stats, out-of-sample ROC-AUC, calibration, and after-slippage PnL backtest JSON.',
  },
  {
    id: 'jup-audit',
    label: '/api/token/JUP.../audit',
    path: '/api/token/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN/audit',
    description:
      'Live Jupiter (JUP) forecast, Target/Stop zones, $1k/$5k/$25k Jupiter quotes, RugCheck, and order flow.',
  },
  {
    id: 'track-record',
    label: '/api/predictions/track-record',
    path: '/api/predictions/track-record',
    description:
      'Public SHA-256 prediction ledger graded every 5 minutes against CoinGecko spot prices.',
  },
  {
    id: 'radar',
    label: '/api/radar/solana',
    path: '/api/radar/solana',
    description:
      'CoinGecko Pro Solana trending & new pool radar feeding live discovery.',
  },
  {
    id: 'blink-sol',
    label: '/api/actions/sell/SOL',
    path: '/api/actions/sell/So11111111111111111111111111111111111111112',
    description:
      'Solana Actions (Blink) metadata for 1-click guarded 25% / 50% / 100% Jupiter sells.',
  },
  {
    id: 'actions-json',
    label: '/actions.json',
    path: '/actions.json',
    description: 'Same-origin Solana Actions Blink discovery manifest.',
  },
];

function ProofIcon({ kind }: { kind: ProofItem['icon'] }) {
  const cls = 'h-5 w-5 text-[#007AFF]';
  switch (kind) {
    case 'model':
      return <BarChart3 className={cls} aria-hidden="true" />;
    case 'key':
      return <KeyRound className={cls} aria-hidden="true" />;
    case 'server':
      return <Server className={cls} aria-hidden="true" />;
    case 'memo':
      return <FileCheck2 className={cls} aria-hidden="true" />;
  }
}

export interface ArchitectureProofStripProps {
  defaultOpen?: boolean;
  inModal?: boolean;
  onClose?: () => void;
  inspectedAudit?: TokenAuditResponse | null;
  selectedMint?: string;
}

export function ArchitectureProofStrip({
  defaultOpen = false,
  inModal = false,
  onClose,
  inspectedAudit = null,
  selectedMint,
}: ArchitectureProofStripProps = {}) {
  const [modelMetrics, setModelMetrics] = useState<ModelMetricsResponse>(FALLBACK_MODEL_METRICS);
  const [metricsSyncedLive, setMetricsSyncedLive] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => Boolean(defaultOpen || inModal));

  const [selectedEndpoint, setSelectedEndpoint] = useState<EndpointOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [jsonText, setJsonText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [blinkCopyStatus, setBlinkCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [shareCopyStatus, setShareCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadModelMetrics() {
      try {
        const res = await fetch('/api/model/metrics', {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!res.ok) return;
        const readable = typeof res.clone === 'function' ? res.clone() : res;
        const payload = (await readable.json()) as unknown;
        if (!active || !isValidModelMetrics(payload)) return;
        setModelMetrics(payload);
        setMetricsSyncedLive(true);
      } catch {
        // Keep verified baseline fallback constants when endpoint is unavailable.
      }
    }

    void loadModelMetrics();
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (blinkTimerRef.current !== null) {
        window.clearTimeout(blinkTimerRef.current);
      }
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const datasetStats = modelMetrics.datasetStats ?? FALLBACK_MODEL_METRICS.datasetStats!;
  const testMetrics = modelMetrics.testMetrics ?? FALLBACK_MODEL_METRICS.testMetrics!;

  const backtestHighlights: readonly BacktestHighlight[] = useMemo(() => {
    const drop4h = testMetrics.auc.drop4h.ensemble;
    const drop24h = testMetrics.auc.drop24h.ensemble;
    const upside24h = testMetrics.auc.upside24h.ensemble;
    const precision = testMetrics.highConviction3of3PrecisionPct;
    const count = testMetrics.highConviction3of3Count;
    const baseRate = testMetrics.baseDrop24hPct;
    const lift = baseRate > 0 ? precision / baseRate : 0;
    const brierCal = testMetrics.brierCalibrated;
    const eceCal = testMetrics.eceCalibrated;
    const ensMean = testMetrics.pnlBacktest.ensembleExit.meanReturn24hPct;
    const bhMean = testMetrics.pnlBacktest.buyAndHold.meanReturn24hPct;
    const rsiMean = testMetrics.pnlBacktest.rsiBaseline.meanReturn24hPct;

    return [
      {
        label: '4h Drop ROC-AUC',
        value: drop4h.toFixed(4),
        note: `drop24h AUC ${drop24h.toFixed(4)} · ${datasetStats.purgeGapHours}h purge gap (${datasetStats.testCount.toLocaleString('en-US')} test states · 12-day Nov 27 – Dec 9 test)`,
      },
      {
        label: '24h Upside ROC-AUC',
        value: upside24h.toFixed(4),
        note: `${datasetStats.poolsCount.toLocaleString('en-US')} Solana pools · ${datasetStats.samplesTotal.toLocaleString('en-US')} hourly states`,
      },
      {
        label: '3/3 Agreement Precision',
        value: `${precision.toFixed(2)}%`,
        note: `${count.toLocaleString('en-US')} signals vs ${baseRate.toFixed(2)}% base (${lift.toFixed(1)}x lift) · Calibrated Brier ${brierCal.toFixed(4)} · ECE ${eceCal.toFixed(4)}`,
      },
      {
        label: 'After-Slippage 24h PnL',
        value: formatSignedPct(ensMean, 2),
        note: `${formatSignedPct(ensMean, 4)} ensemble vs ${formatSignedPct(bhMean, 4)} Buy & Hold & ${formatSignedPct(rsiMean, 4)} RSI(14)`,
      },
    ];
  }, [datasetStats, testMetrics]);

  const proofItems: readonly ProofItem[] = useMemo(
    () => [
      {
        title: 'Calibrated Multi-Model Stack',
        detail:
          '1D-CNN, LightGBM + XGBoost, and Historical Analogs combined into calibrated drop and upside probabilities.',
        stack: `drop4h AUC ${testMetrics.auc.drop4h.ensemble.toFixed(4)} · upside24h AUC ${testMetrics.auc.upside24h.ensemble.toFixed(4)} · 3/3 precision ${testMetrics.highConviction3of3PrecisionPct.toFixed(2)}%`,
        icon: 'model',
      },
      {
        title: 'Live Edge Telemetry',
        detail:
          'CoinGecko Pro OHLCV, Jupiter $1k/$5k/$25k quotes, RugCheck LP safety, and DexScreener order flow run on Cloudflare Workers.',
        stack: 'Cloudflare Workers · KV Fallback · 5m Grading Cron',
        icon: 'server',
      },
      {
        title: 'Zero Keys in APK',
        detail:
          'Built on Solana Mobile Expo Kit with MWA + Seeker SGT SIWS; automated scanner verifies zero private keys or RPC secrets ship in the binary.',
        stack: 'scripts/verify_no_leaked_keys.mjs · @solana/kit v8',
        icon: 'key',
      },
      {
        title: 'SHA-256 + Memo Proof',
        detail:
          'Every call locks a deterministic SHA-256 receipt with optional Solana Memo attestation and 300 bps Jupiter spread protection.',
        stack: '@solana-program/memo · Verifiable Solscan Receipts',
        icon: 'memo',
      },
    ],
    [testMetrics],
  );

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

  const activeMint = selectedMint ?? inspectedAudit?.mint ?? null;
  const activeForecast = inspectedAudit?.ensembleForecast?.available
    ? inspectedAudit.ensembleForecast
    : null;
  const activeAnalog = activeForecast?.analogSummary ?? null;
  const activeExit = inspectedAudit?.exitReality?.available ? inspectedAudit.exitReality : null;

  const handleCopySolanaBlink = async () => {
    if (!activeMint || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setBlinkCopyStatus('failed');
      return;
    }
    try {
      await navigator.clipboard.writeText(buildExitBlinkUrl(activeMint));
      setBlinkCopyStatus('copied');
    } catch {
      setBlinkCopyStatus('failed');
    }
    if (blinkTimerRef.current !== null) {
      window.clearTimeout(blinkTimerRef.current);
    }
    blinkTimerRef.current = window.setTimeout(() => setBlinkCopyStatus('idle'), 2000);
  };

  const handleCopyShare = async () => {
    if (!activeMint || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setShareCopyStatus('failed');
      return;
    }
    try {
      await navigator.clipboard.writeText(buildShareMintUrl(activeMint));
      setShareCopyStatus('copied');
    } catch {
      setShareCopyStatus('failed');
    }
    if (shareTimerRef.current !== null) {
      window.clearTimeout(shareTimerRef.current);
    }
    shareTimerRef.current = window.setTimeout(() => setShareCopyStatus('idle'), 2000);
  };

  return (
    <section
      id="architecture"
      className={inModal ? 'bg-white p-5 sm:p-7' : 'scroll-mt-16 border-t border-[#E2E8F0] py-10 sm:py-12'}
    >
      <div className={inModal ? 'mx-auto max-w-5xl' : 'mx-auto max-w-6xl px-4 sm:px-6 lg:px-8'}>
        {inModal ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-[22px] font-extrabold tracking-[-0.03em] text-[#0B1220]">
                Model &amp; Proof (Judges)
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Out-of-sample ROC-AUC, calibration, 3-model breakdown, quantile bands, Blink URL, and live JSON inspector.
              </p>
            </div>
            {onClose && (
              <button
                type="button"
                data-testid="judges-proof-modal-close"
                aria-label="Close judges proof"
                onClick={onClose}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] transition-colors hover:text-[#0B1220]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              data-testid="judge-proof-drawer-toggle"
              aria-expanded={drawerOpen}
              aria-controls="judge-proof-drawer-content"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="inline-flex items-center gap-2 rounded-full border border-[#DCE5F2] bg-white px-4 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
            >
              <span>Verify Data &amp; Model (For Judges)</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${drawerOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        )}

        {(inModal || drawerOpen) && (
          <div
            id="judge-proof-drawer-content"
            data-testid="judge-proof-drawer-content"
            className="mt-6 space-y-6"
          >
            {(activeForecast || activeMint) && (
              <div
                data-testid="judges-coin-internals"
                className="sunlit-glass rounded-2xl p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6ECF5] pb-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wide text-[#0062CC]">
                      Inspected Coin Quant Internals
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-[#0B1220]">
                      {inspectedAudit?.token?.symbol ?? 'Token'}{' '}
                      {activeMint && (
                        <span className="font-mono text-[11px] font-normal text-[#64748B]">
                          ({activeMint})
                        </span>
                      )}
                    </div>
                  </div>
                  {activeMint && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="judges-copy-share-btn"
                        onClick={() => void handleCopyShare()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0B1220] hover:border-[#007AFF]/40"
                      >
                        {shareCopyStatus === 'copied' ? (
                          <Check className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
                        ) : shareCopyStatus === 'failed' ? (
                          <AlertCircle className="h-3 w-3 text-[#B91C1C]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>
                          {shareCopyStatus === 'copied'
                            ? 'Copied Share Link'
                            : shareCopyStatus === 'failed'
                              ? 'Copy failed'
                              : 'Copy Share Link'}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid="copy-solana-blink-btn"
                        onClick={() => void handleCopySolanaBlink()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0B1220] hover:border-[#007AFF]/40"
                      >
                        {blinkCopyStatus === 'copied' ? (
                          <Check className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
                        ) : blinkCopyStatus === 'failed' ? (
                          <AlertCircle className="h-3 w-3 text-[#B91C1C]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>
                          {blinkCopyStatus === 'copied'
                            ? 'Copied Solana Blink'
                            : blinkCopyStatus === 'failed'
                              ? 'Copy failed'
                              : 'Copy Solana Blink'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {activeForecast && (
                  <div className="mt-3 space-y-2.5 text-xs tabular-nums text-[#475569]">
                    <div data-testid="model-breakdown" className="flex flex-wrap gap-x-5 gap-y-1.5">
                      <span>
                        4h 3%+ Dip:{' '}
                        <strong className="text-[#0B1220]">
                          {formatExactProbability(activeForecast.dropProb4hPct)}
                        </strong>
                      </span>
                      <span>
                        12h 4%+ Dip:{' '}
                        <strong className="text-[#0B1220]">
                          {formatExactProbability(activeForecast.dropProb12hPct)}
                        </strong>
                      </span>
                      <span>
                        24h 5%+ Dip:{' '}
                        <strong className="text-[#0B1220]">
                          {formatExactProbability(activeForecast.dropProb24hPct)}
                        </strong>
                      </span>
                      <span>
                        24h 5%+ Rise:{' '}
                        <strong className="text-[#15803D]">
                          {formatExactProbability(activeForecast.upsideProb24hPct)}
                        </strong>
                      </span>
                      {activeForecast.modelBreakdown && (
                        <>
                          <span>
                            1D-CNN:{' '}
                            <strong className="text-[#0B1220]">
                              {activeForecast.modelBreakdown.cnnDrop24hPct.toFixed(1)}%
                            </strong>
                          </span>
                          <span>
                            LightGBM:{' '}
                            <strong className="text-[#0B1220]">
                              {activeForecast.modelBreakdown.lgbmDrop24hPct.toFixed(1)}%
                            </strong>
                          </span>
                          <span>
                            Analogs:{' '}
                            <strong className="text-[#0B1220]">
                              {activeForecast.modelBreakdown.analogDrop24hPct.toFixed(1)}%
                            </strong>
                          </span>
                          <span className="font-semibold text-[#0062CC]">
                            {activeForecast.modelBreakdown.agreementCount}/3 agree (
                            {activeForecast.modelBreakdown.convictionTier})
                          </span>
                        </>
                      )}
                    </div>

                    {activeAnalog && (
                      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-[#E6ECF5] pt-2">
                        <span>
                          Analogs N=<strong>{activeAnalog.sampleCount}</strong>
                        </span>
                        <span>
                          Median 24h:{' '}
                          <strong>
                            {activeAnalog.medianReturn24hPct >= 0 ? '+' : ''}
                            {activeAnalog.medianReturn24hPct.toFixed(1)}%
                          </strong>
                        </span>
                        <span>
                          P25:{' '}
                          <strong>
                            {activeAnalog.p25Return24hPct >= 0 ? '+' : ''}
                            {activeAnalog.p25Return24hPct.toFixed(1)}%
                          </strong>
                        </span>
                        <span>
                          P75:{' '}
                          <strong>
                            {activeAnalog.p75Return24hPct >= 0 ? '+' : ''}
                            {activeAnalog.p75Return24hPct.toFixed(1)}%
                          </strong>
                        </span>
                        <span>
                          Drop rate: <strong>{activeAnalog.dropRatePct.toFixed(1)}%</strong>
                          {typeof activeAnalog.dropCount === 'number'
                            ? ` (${activeAnalog.dropCount}/${activeAnalog.sampleCount})`
                            : ''}
                        </span>
                        {typeof activeAnalog.upsideRatePct === 'number' && (
                          <span>
                            Upside rate: <strong>{activeAnalog.upsideRatePct.toFixed(1)}%</strong>
                            {typeof activeAnalog.upsideCount === 'number'
                              ? ` (${activeAnalog.upsideCount}/${activeAnalog.sampleCount})`
                              : ''}
                          </span>
                        )}
                      </div>
                    )}

                    {activeExit && (
                      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-[#E6ECF5] pt-2">
                        <span>
                          $1k exit slippage:{' '}
                          <strong>
                            {(activeExit.exit1kSlippagePct ?? activeExit.exitSlippagePct ?? 0).toFixed(2)}%
                          </strong>
                        </span>
                        {activeExit.exit5kSlippagePct != null && (
                          <span>
                            $5k exit slippage: <strong>{activeExit.exit5kSlippagePct.toFixed(2)}%</strong>
                          </span>
                        )}
                        {activeExit.exit25kSlippagePct != null && (
                          <span>
                            $25k exit slippage: <strong>{activeExit.exit25kSlippagePct.toFixed(2)}%</strong>
                          </span>
                        )}
                        {activeMint && (
                          <span className="font-mono text-[11px] text-[#64748B]">
                            Blink: {buildExitBlinkUrl(activeMint)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="max-w-[66ch]">
              <h2 className="font-[family-name:var(--font-display)] text-[24px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#0B1220] sm:text-[28px]">
                Verified Out-of-Sample Backtest
              </h2>
              <p
                data-testid="architecture-dataset-summary"
                className="mt-2 text-[15px] leading-[1.55] text-[#475569]"
              >
                Trained with {datasetStats.purgeGapHours}-hour purged walk-forward splits across{' '}
                {datasetStats.poolsCount.toLocaleString('en-US')} real Solana pools and{' '}
                {datasetStats.samplesTotal.toLocaleString('en-US')} hourly market states (12-day
                Nov 27 – Dec 9 out-of-sample test window) — zero lookahead, zero client keys.
                {metricsSyncedLive && (
                  <span className="ml-2 inline-flex items-center rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#15803D]">
                    Live Model Sync · v{modelMetrics.version}
                  </span>
                )}
              </p>
            </div>

            {/* Clean 4-metric Verified Out-of-Sample Backtest Strip (auto-synced from /api/model/metrics) */}
            <div
              data-testid="backtest-metrics-strip"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              {backtestHighlights.map((item) => (
                <div key={item.label} className="sunlit-glass rounded-2xl p-4 sm:p-5">
                  <div className="text-xs font-semibold text-[#64748B]">{item.label}</div>
                  <div className="tabular-nums mt-1 font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#0B1220]">
                    {item.value}
                  </div>
                  <p className="mt-1 text-xs leading-[1.5] text-[#475569]">{item.note}</p>
                </div>
              ))}
            </div>

            {/* Plain-Language 3-Step Prediction Pipeline */}
            <div
              data-testid="model-pipeline-flow"
              className="sunlit-glass rounded-[22px] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6ECF5] pb-3.5">
                <span className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220]">
                  From Market Data to Exit Plan
                </span>
                <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-medium text-[#64748B]">
                  <span>Market features</span>
                  <ArrowRight className="h-3 w-3 text-[#007AFF]" aria-hidden="true" />
                  <span>Calibrated risk &amp; upside</span>
                  <ArrowRight className="h-3 w-3 text-[#007AFF]" aria-hidden="true" />
                  <span>Target, Stop &amp; Action</span>
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-3">
                {PIPELINE_STAGES.map((stage) => (
                  <div
                    key={stage.step}
                    className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-4"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0062CC]">{stage.step}</div>
                      <h3 className="mt-1 font-[family-name:var(--font-display)] text-[15px] font-bold text-[#0B1220]">
                        {stage.title}
                      </h3>
                      <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">
                        {stage.summary}
                      </p>
                    </div>
                    <div className="mt-3 border-t border-[#E6ECF5] pt-2.5 text-[11px] font-medium text-[#64748B]">
                      {stage.detail}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 4 Verification Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {proofItems.map((item) => (
                <div
                  key={item.title}
                  className="sunlit-glass flex flex-col justify-between rounded-2xl p-5"
                >
                  <div>
                    <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F7F9FC]">
                      <ProofIcon kind={item.icon} />
                    </div>
                    <h3 className="mt-3.5 font-[family-name:var(--font-display)] text-[15px] font-bold leading-snug text-[#0B1220]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">{item.detail}</p>
                  </div>
                  <div className="mt-4 border-t border-[#E6ECF5] pt-3 text-[11px] font-semibold text-[#64748B]">
                    {item.stack}
                  </div>
                </div>
              ))}
            </div>

            {/* Interactive Live Endpoint Inspector */}
            <div className="sunlit-glass-instrument rounded-[24px] p-5 sm:p-6">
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
                      Inspect live same-origin JSON responses from the Hindsight proxy
                    </p>
                  </div>
                </div>

                {selectedEndpoint && (
                  <a
                    href={selectedEndpoint.path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]"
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
                          ? 'bg-[#007AFF] text-white'
                          : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]'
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
                  className="mt-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#0B1220] text-[#E2E8F0]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-white">
                        {selectedEndpoint.path}
                      </span>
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
                          {copied ? (
                            <Check className="h-3 w-3 text-[#4ADE80]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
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
                <div className="mt-4 rounded-2xl border border-dashed border-[#E2E8F0] bg-[#FAFBFD] px-4 py-4 text-xs text-[#64748B]">
                  Select any route above to inspect live JSON from{' '}
                  <span className="font-mono font-semibold text-[#0B1220]">/health</span>,{' '}
                  <span className="font-mono font-semibold text-[#0B1220]">/actions.json</span>, or{' '}
                  <span className="font-mono font-semibold text-[#0B1220]">/api/*</span>.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
