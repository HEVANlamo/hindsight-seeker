import { AlertCircle, Download, GripHorizontal, RefreshCw, Terminal } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mediaManifest } from '../config/mediaManifest';
import {
  buildSmoothChartPaths,
  computeExitTimingSignal,
  type ExitTimingVerdict,
  type TokenAuditResponse,
} from '../lib/exitSignal';
import {
  COINGECKO_API_URL,
  FEATURED_SOLANA_COINS,
  formatCompactUsd,
  formatPct,
  formatUpdatedTime,
  formatUsd,
  roundTargetPrice,
} from '../lib/tokens';

const VIEWBOX_WIDTH = 520;
const VIEWBOX_HEIGHT = 224;
const PLOT_TOP = 24;
const PLOT_BOTTOM = 198;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const PLOT_LEFT = 12;
const PLOT_RIGHT = VIEWBOX_WIDTH - 12;

interface PresetOption {
  readonly id: string;
  readonly label: string;
  readonly multiplier: number;
  readonly isDip?: boolean;
}

const TARGET_PRESETS: readonly PresetOption[] = [
  { id: 'plus5', label: '+5%', multiplier: 1.05 },
  { id: 'plus15', label: '+15%', multiplier: 1.15 },
  { id: 'plus30', label: '+30%', multiplier: 1.3 },
  { id: 'dip8', label: '-8% Dip', multiplier: 0.92, isDip: true },
] as const;

function verdictStyle(verdict: ExitTimingVerdict): {
  bg: string;
  text: string;
  border: string;
  dot: string;
} {
  switch (verdict) {
    case 'TAKE_PROFIT_ZONE':
      return {
        bg: 'bg-[#DCFCE7]',
        text: 'text-[#15803D]',
        border: 'border-[#16A34A]/25',
        dot: 'bg-[#16A34A]',
      };
    case 'HOLD_NEAR_DIP':
      return {
        bg: 'bg-[#E0F2FE]',
        text: 'text-[#0369A1]',
        border: 'border-[#0EA5E9]/30',
        dot: 'bg-[#0EA5E9]',
      };
    case 'THIN_LIQUIDITY_EXIT':
      return {
        bg: 'bg-[#FEF3C7]',
        text: 'text-[#B45309]',
        border: 'border-[#D97706]/30',
        dot: 'bg-[#D97706]',
      };
    case 'BALANCED_HOLD':
    default:
      return {
        bg: 'bg-[#007AFF]/10',
        text: 'text-[#0062CC]',
        border: 'border-[#007AFF]/25',
        dot: 'bg-[#007AFF]',
      };
  }
}

function priceToPlotY(price: number, minBound: number, maxBound: number): number {
  const span = Math.max(1e-12, maxBound - minBound);
  const ratio = Math.min(1, Math.max(0, (price - minBound) / span));
  return PLOT_TOP + (1 - ratio) * PLOT_HEIGHT;
}

function plotYToPrice(y: number, minBound: number, maxBound: number): number {
  const clampedY = Math.min(PLOT_BOTTOM, Math.max(PLOT_TOP, y));
  const ratio = 1 - (clampedY - PLOT_TOP) / PLOT_HEIGHT;
  return minBound + ratio * (maxBound - minBound);
}

export function LiveSellCheckHero() {
  const [selectedMint, setSelectedMint] = useState<string>(FEATURED_SOLANA_COINS[0].mint);
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [targetPriceUsd, setTargetPriceUsd] = useState<number | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>('plus15');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const selectedCoin = useMemo(
    () => FEATURED_SOLANA_COINS.find((c) => c.mint === selectedMint) ?? FEATURED_SOLANA_COINS[0],
    [selectedMint],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadAudit() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/token/${encodeURIComponent(selectedMint)}/audit`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) {
          throw new Error(`Live proxy returned HTTP ${response.status}`);
        }
        const payload = (await response.json()) as TokenAuditResponse;
        if (!active) return;
        const liveSpot =
          payload.token?.priceUsd ??
          payload.primaryPool?.priceUsd ??
          payload.ohlcvHourly?.candles?.[payload.ohlcvHourly.candles.length - 1]?.close ??
          null;
        if (liveSpot && Number.isFinite(liveSpot) && liveSpot > 0) {
          setAudit(payload);
          setTargetPriceUsd(roundTargetPrice(liveSpot * 1.15));
          setActivePresetId('plus15');
        } else {
          setAudit(null);
          setTargetPriceUsd(null);
          setActivePresetId(null);
          setError('Live spot price is temporarily unavailable for this token');
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setAudit(null);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to reach Hindsight live market proxy.',
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadAudit();

    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedMint, reloadNonce]);

  const validCandles = useMemo(() => {
    if (!audit?.ohlcvHourly?.candles) return [];
    return audit.ohlcvHourly.candles
      .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
      .slice(-24);
  }, [audit]);

  const spotPrice = useMemo(() => {
    const candidate =
      audit?.token?.priceUsd ??
      audit?.primaryPool?.priceUsd ??
      validCandles[validCandles.length - 1]?.close ??
      null;
    return candidate !== null && Number.isFinite(candidate) && candidate > 0 ? candidate : null;
  }, [audit, validCandles]);

  const liquidityUsd = audit?.primaryPool?.reserveUsd ?? null;
  const exitSlippagePct =
    audit?.exitReality?.available && typeof audit.exitReality.exitSlippagePct === 'number'
      ? audit.exitReality.exitSlippagePct
      : null;

  const signal = useMemo(
    () =>
      computeExitTimingSignal({
        priceUsd: spotPrice,
        candles24h: validCandles,
        liquidityUsd,
        exit1kSlippagePct: exitSlippagePct,
      }),
    [spotPrice, validCandles, liquidityUsd, exitSlippagePct],
  );

  // Fixed Y-domain per loaded coin so dragging the target rail never causes the curve to rescale.
  const { minBound, maxBound, linePath, areaPath, spotY, lastPoint } = useMemo(() => {
    if (!spotPrice) {
      return {
        minBound: 0,
        maxBound: 1,
        linePath: '',
        areaPath: '',
        spotY: PLOT_TOP + PLOT_HEIGHT / 2,
        lastPoint: { x: PLOT_RIGHT, y: PLOT_TOP + PLOT_HEIGHT / 2 },
      };
    }

    const low = signal.low24hUsd ?? spotPrice;
    const high = signal.high24hUsd ?? spotPrice;
    const computedMin = Math.min(low * 0.985, spotPrice * 0.86);
    const computedMax = Math.max(high * 1.015, spotPrice * 1.35);

    if (validCandles.length === 0) {
      const y = priceToPlotY(spotPrice, computedMin, computedMax);
      return {
        minBound: computedMin,
        maxBound: computedMax,
        linePath: '',
        areaPath: '',
        spotY: y,
        lastPoint: { x: PLOT_RIGHT, y },
      };
    }

    const widthSpan = PLOT_RIGHT - PLOT_LEFT;
    const points = validCandles.map((candle, idx) => {
      const x =
        validCandles.length === 1
          ? PLOT_LEFT + widthSpan / 2
          : PLOT_LEFT + (idx / (validCandles.length - 1)) * widthSpan;
      const y = priceToPlotY(candle.close, computedMin, computedMax);
      return { x, y };
    });

    const { linePath: smoothLine, areaPath: smoothArea } = buildSmoothChartPaths(
      points,
      PLOT_BOTTOM,
    );

    return {
      minBound: computedMin,
      maxBound: computedMax,
      linePath: smoothLine,
      areaPath: smoothArea,
      spotY: priceToPlotY(spotPrice, computedMin, computedMax),
      lastPoint: points[points.length - 1],
    };
  }, [spotPrice, validCandles, signal.low24hUsd, signal.high24hUsd]);

  const effectiveTarget = useMemo(() => {
    if (targetPriceUsd !== null && Number.isFinite(targetPriceUsd) && targetPriceUsd > 0) {
      return targetPriceUsd;
    }
    return spotPrice ? roundTargetPrice(spotPrice * 1.15) : null;
  }, [targetPriceUsd, spotPrice]);

  const targetY = useMemo(() => {
    if (!effectiveTarget || !spotPrice) {
      return PLOT_TOP + PLOT_HEIGHT * 0.35;
    }
    return priceToPlotY(effectiveTarget, minBound, maxBound);
  }, [effectiveTarget, spotPrice, minBound, maxBound]);

  const deltaPct = useMemo(() => {
    if (!spotPrice || !effectiveTarget) return null;
    return ((effectiveTarget - spotPrice) / spotPrice) * 100;
  }, [spotPrice, effectiveTarget]);

  const isDipTarget = deltaPct !== null && deltaPct < 0;
  const railColor = isDipTarget ? '#0EA5E9' : '#16A34A';

  const updateTargetFromClientY = useCallback(
    (clientY: number) => {
      const svg = svgRef.current;
      if (!svg || !spotPrice) return;
      const rect = svg.getBoundingClientRect();
      if (rect.height <= 0) return;
      const relY = ((clientY - rect.top) / rect.height) * VIEWBOX_HEIGHT;
      const nextPrice = roundTargetPrice(plotYToPrice(relY, minBound, maxBound));
      if (nextPrice > 0) {
        setTargetPriceUsd(nextPrice);
        setActivePresetId(null);
      }
    },
    [minBound, maxBound, spotPrice],
  );

  const isSyncingNewCoin = loading && audit !== null && audit.mint !== selectedMint;

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!spotPrice || isSyncingNewCoin) return;
    draggingRef.current = true;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events in unit tests where pointer capture is unavailable.
    }
    updateTargetFromClientY(e.clientY);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    updateTargetFromClientY(e.clientY);
  };

  const handlePointerEnd = (e: PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events without active pointer capture.
    }
  };

  const handleSliderKeyDown = (e: KeyboardEvent<SVGGElement>) => {
    if (!spotPrice || !effectiveTarget) return;
    let stepMultiplier = 0;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') stepMultiplier = 0.01;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') stepMultiplier = -0.01;
    else if (e.key === 'PageUp') stepMultiplier = 0.05;
    else if (e.key === 'PageDown') stepMultiplier = -0.05;
    else return;

    e.preventDefault();
    const rawNext = effectiveTarget * (1 + stepMultiplier);
    const clamped = Math.min(maxBound, Math.max(minBound, rawNext));
    setTargetPriceUsd(roundTargetPrice(clamped));
    setActivePresetId(null);
  };

  const applyPreset = (preset: PresetOption) => {
    if (!spotPrice || isSyncingNewCoin) return;
    setTargetPriceUsd(roundTargetPrice(spotPrice * preset.multiplier));
    setActivePresetId(preset.id);
  };

  const projectedPositionAtTarget = useMemo(() => {
    if (deltaPct === null) return null;
    return 1000 * (1 + deltaPct / 100);
  }, [deltaPct]);

  const keep1kAfterSlippage = useMemo(() => {
    if (
      audit?.exitReality?.available &&
      typeof audit.exitReality.exit1kUsd === 'number' &&
      Number.isFinite(audit.exitReality.exit1kUsd)
    ) {
      return audit.exitReality.exit1kUsd;
    }
    return signal.estimatedKeep1kUsd;
  }, [audit, signal.estimatedKeep1kUsd]);

  const netKeepAtTarget = useMemo(() => {
    if (projectedPositionAtTarget === null) return null;
    if (exitSlippagePct === null) return projectedPositionAtTarget;
    return Math.max(0, projectedPositionAtTarget * (1 - Math.abs(exitSlippagePct) / 100));
  }, [projectedPositionAtTarget, exitSlippagePct]);

  const change24h = audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null;
  const vStyle = verdictStyle(signal.verdict);

  const shadedTopY = Math.min(spotY, targetY);
  const shadedHeight = Math.abs(targetY - spotY);

  const liveRangePct = Math.min(100, Math.max(0, signal.rangePositionPct));
  const liveRangeColor =
    signal.rangePositionPct >= 75
      ? '#16A34A'
      : signal.rangePositionPct <= 25
        ? '#0EA5E9'
        : '#007AFF';
  const rangeTargetPct = useMemo(() => {
    if (
      effectiveTarget === null ||
      signal.low24hUsd === null ||
      signal.high24hUsd === null ||
      signal.high24hUsd <= signal.low24hUsd
    ) {
      return null;
    }
    const rawPct =
      ((effectiveTarget - signal.low24hUsd) / (signal.high24hUsd - signal.low24hUsd)) * 100;
    return Math.min(100, Math.max(0, rawPct));
  }, [effectiveTarget, signal.low24hUsd, signal.high24hUsd]);

  const targetPillLabel = `${isDipTarget ? 'Dip ' : 'Target '}${formatUsd(effectiveTarget)} (${formatPct(deltaPct)})`;
  // Dynamically size pill width to fit long sub-cent prices (e.g., BONK) and high prices (cbBTC) cleanly inside PLOT_RIGHT.
  const targetPillWidth = Math.min(
    PLOT_RIGHT - PLOT_LEFT - 68,
    Math.max(176, Math.ceil(targetPillLabel.length * 7.2 + 28)),
  );
  const targetPillX = PLOT_RIGHT - targetPillWidth - 2;
  const displayedSymbol =
    audit && audit.mint === selectedMint
      ? (audit.token?.symbol ?? selectedCoin.symbol)
      : (audit?.token?.symbol ?? selectedCoin.symbol);

  return (
    <section
      id="live-sell-check"
      className="sunlit-ambient-hero scroll-mt-16 border-b border-[#DCE5F2]/80 pb-16 pt-10 sm:pb-24 sm:pt-14"
    >
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-10 lg:px-8">
        {/* Left editorial column */}
        <div className="lg:col-span-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#DCE5F2] bg-white/85 px-3 py-1.5 text-xs font-semibold text-[#4B5565] shadow-2xs">
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
            <span>Solana Seeker · Android {mediaManifest.appVersion}</span>
          </div>

          <h1 className="mt-5 font-[family-name:var(--font-display)] text-[36px] font-extrabold leading-[1.08] tracking-[-0.03em] text-[#0B1220] sm:text-[44px] lg:text-[48px]">
            Know when to take profit or hold on Solana.
          </h1>

          <p className="mt-5 max-w-[54ch] text-[16px] leading-[1.65] text-[#4B5565] sm:text-[17px]">
            Hindsight pairs live CoinGecko Onchain exit signals with Jupiter $1,000 slippage reality
            before you swap. Audit your real 30-day wallet exits, sharpen timing on blind
            candlestick drills, and pin targets straight to your Seeker home widget.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <a
              href={mediaManifest.apkDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0062CC]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download Android APK ({mediaManifest.appVersion})</span>
            </a>

            <a
              href="#architecture"
              onClick={(e) => {
                e.preventDefault();
                document.querySelector('#architecture')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-[#DCE5F2] bg-white/90 px-5 py-3 text-sm font-semibold text-[#0B1220] shadow-2xs transition-colors hover:bg-white"
            >
              <Terminal className="h-4 w-4 text-[#4B5565]" aria-hidden="true" />
              <span>Inspect Live API</span>
            </a>
          </div>

          <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-[#64748B]">
            <span>Built on Solana Mobile Expo Kit</span>
            <span aria-hidden="true">·</span>
            <span>Zero keys in APK</span>
            <span aria-hidden="true">·</span>
            <a
              href={COINGECKO_API_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
            >
              Data by CoinGecko
            </a>
          </p>
        </div>

        {/* Right column: Live Browser Draggable Sell-Check Instrument */}
        <div className="lg:col-span-7">
          <div
            className="sunlit-glass-instrument rounded-[26px] p-4 sm:p-6"
            aria-label="Live browser Sell-Check instrument"
          >
            {/* Coin selector pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE5F2]/80 pb-3.5">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Select Solana token">
                {FEATURED_SOLANA_COINS.map((coin) => {
                  const active = coin.mint === selectedMint;
                  return (
                    <button
                      key={coin.mint}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedMint(coin.mint)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#0B1220] text-white shadow-2xs'
                          : 'border border-[#DCE5F2] bg-white/80 text-[#4B5565] hover:border-[#007AFF]/40 hover:text-[#0B1220]'
                      }`}
                    >
                      {coin.symbol}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                aria-label={`Refresh live ${selectedCoin.symbol} quote`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white/80 px-2.5 py-1 text-xs font-medium text-[#4B5565] transition-colors hover:text-[#0B1220]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#007AFF]' : ''}`}
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {loading ? 'Syncing' : formatUpdatedTime(audit?.fetchedAt)}
                </span>
              </button>
            </div>

            {/* Loading state */}
            {loading && !audit && (
              <div className="py-6" data-testid="sell-check-loading" aria-busy="true">
                <div className="flex items-start justify-between">
                  <div className="space-y-2">
                    <div className="h-4 w-28 animate-pulse rounded-md bg-[#E7EDF6]" />
                    <div className="h-9 w-40 animate-pulse rounded-lg bg-[#E7EDF6]" />
                  </div>
                  <div className="h-7 w-24 animate-pulse rounded-full bg-[#E7EDF6]" />
                </div>
                <div className="mt-5 h-[224px] w-full animate-pulse rounded-2xl bg-[#E7EDF6]/75" />
                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div className="h-16 animate-pulse rounded-xl bg-[#E7EDF6]/75" />
                  <div className="h-16 animate-pulse rounded-xl bg-[#E7EDF6]/75" />
                  <div className="h-16 animate-pulse rounded-xl bg-[#E7EDF6]/75" />
                </div>
              </div>
            )}

            {/* Error state */}
            {!loading && error && (
              <div
                className="my-6 rounded-2xl border border-[#D97706]/30 bg-[#FEF3C7]/45 p-5 text-left"
                role="alert"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1220]">
                      Live {selectedCoin.symbol} feed could not be reached
                    </h3>
                    <p className="mt-1 text-sm text-[#4B5565]">
                      {error}. Hindsight never fabricates prices when upstream telemetry is offline.
                    </p>
                    <button
                      type="button"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#0B1220] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry live quote</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Live data instrument */}
            {audit && spotPrice !== null && (
              <div className={`pt-4 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
                {/* Spot price + exit verdict header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-[family-name:var(--font-display)] text-base font-bold text-[#0B1220]">
                        {audit.token?.symbol ?? selectedCoin.symbol}
                      </span>
                      <span className="text-xs font-medium text-[#64748B]">
                        {audit.token?.name ?? selectedCoin.name}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-2.5">
                      <span
                        data-testid="live-spot-price"
                        className="tabular-nums font-[family-name:var(--font-display)] text-[30px] font-extrabold leading-none tracking-[-0.03em] text-[#0B1220]"
                      >
                        {formatUsd(spotPrice)}
                      </span>
                      {change24h !== null && (
                        <span
                          className={`tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold ${
                            change24h >= 0
                              ? 'bg-[#DCFCE7] text-[#15803D]'
                              : 'bg-[#FFE4E6] text-[#B91C1C]'
                          }`}
                        >
                          {formatPct(change24h)} 24h
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    <span
                      data-testid="exit-verdict-badge"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${vStyle.bg} ${vStyle.text} ${vStyle.border}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${vStyle.dot}`} aria-hidden="true" />
                      {signal.shortBadge}
                    </span>
                    <span className="tabular-nums text-[11px] font-medium text-[#64748B]">
                      {signal.rangePositionPct}% of 24h range
                    </span>
                  </div>
                </div>

                {/* Draggable 24h SVG Chart */}
                <div className="relative mt-4 overflow-hidden rounded-2xl border border-[#DCE5F2] bg-[#FAFBFD] p-2">
                  <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-medium text-[#64748B]">
                    <span>Drag target rail on 24h curve</span>
                    <span className="tabular-nums">
                      24h {formatUsd(signal.low24hUsd)} – {formatUsd(signal.high24hUsd)}
                    </span>
                  </div>

                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
                    className={`h-[210px] w-full select-none touch-none sm:h-[224px] ${
                      isDragging ? 'cursor-grabbing' : 'cursor-ns-resize'
                    }`}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerEnd}
                    onPointerCancel={handlePointerEnd}
                    aria-label={`${displayedSymbol} 24-hour price curve with draggable sell target`}
                  >
                    <defs>
                      <linearGradient id="hindsightCurveFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#007AFF" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#007AFF" stopOpacity="0.01" />
                      </linearGradient>
                      <linearGradient id="hindsightProfitZone" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16A34A" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#16A34A" stopOpacity="0.05" />
                      </linearGradient>
                      <linearGradient id="hindsightDipZone" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.06" />
                        <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.2" />
                      </linearGradient>
                    </defs>

                    {/* Subtle horizontal grid */}
                    {[0.25, 0.5, 0.75].map((fraction) => {
                      const y = PLOT_TOP + PLOT_HEIGHT * fraction;
                      return (
                        <line
                          key={fraction}
                          x1={PLOT_LEFT}
                          x2={PLOT_RIGHT}
                          y1={y}
                          y2={y}
                          stroke="#E7EDF6"
                          strokeWidth={1}
                        />
                      );
                    })}

                    {/* Shaded Profit / Dip zone between Spot and Target */}
                    {shadedHeight > 1 && (
                      <rect
                        x={PLOT_LEFT}
                        y={shadedTopY}
                        width={PLOT_RIGHT - PLOT_LEFT}
                        height={shadedHeight}
                        rx={4}
                        fill={isDipTarget ? 'url(#hindsightDipZone)' : 'url(#hindsightProfitZone)'}
                      />
                    )}

                    {/* 24h smooth area + line */}
                    {areaPath && <path d={areaPath} fill="url(#hindsightCurveFill)" />}
                    {linePath ? (
                      <path
                        d={linePath}
                        fill="none"
                        stroke="#007AFF"
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : (
                      <text
                        x={VIEWBOX_WIDTH / 2}
                        y={PLOT_BOTTOM - 12}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={500}
                        fill="#64748B"
                      >
                        24h hourly candles unavailable — drag target rail vs live spot
                      </text>
                    )}

                    {/* Spot horizontal dashed line */}
                    <line
                      x1={PLOT_LEFT}
                      x2={PLOT_RIGHT}
                      y1={spotY}
                      y2={spotY}
                      stroke="#64748B"
                      strokeWidth={1.25}
                      strokeDasharray="4 4"
                      opacity={0.75}
                    />
                    <circle cx={lastPoint.x} cy={lastPoint.y} r={4.5} fill="#007AFF" />
                    <circle
                      cx={lastPoint.x}
                      cy={lastPoint.y}
                      r={8.5}
                      fill="#007AFF"
                      opacity={0.18}
                    />

                    {/* Spot label tag */}
                    <g transform={`translate(${PLOT_LEFT + 4}, ${Math.min(PLOT_BOTTOM - 14, Math.max(PLOT_TOP + 12, spotY - 8))})`}>
                      <rect x={0} y={-10} width={54} height={18} rx={9} fill="#FFFFFF" stroke="#DCE5F2" />
                      <text
                        x={27}
                        y={2.5}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        fill="#4B5565"
                      >
                        Spot
                      </text>
                    </g>

                    {/* Draggable Target Rail */}
                    <g
                      role="slider"
                      tabIndex={0}
                      aria-label={`Sell target price for ${displayedSymbol}`}
                      aria-valuemin={roundTargetPrice(minBound)}
                      aria-valuemax={roundTargetPrice(maxBound)}
                      aria-valuenow={effectiveTarget ?? spotPrice}
                      aria-valuetext={`${formatUsd(effectiveTarget)} (${formatPct(deltaPct)})`}
                      onKeyDown={handleSliderKeyDown}
                    >
                      <line
                        x1={PLOT_LEFT}
                        x2={PLOT_RIGHT}
                        y1={targetY}
                        y2={targetY}
                        stroke={railColor}
                        strokeWidth={2.25}
                      />

                      {/* Right-aligned dynamically sized draggable target pill */}
                      <g
                        transform={`translate(${targetPillX}, ${Math.min(
                          PLOT_BOTTOM - 16,
                          Math.max(PLOT_TOP + 16, targetY),
                        ) - 14})`}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={targetPillWidth}
                          height={28}
                          rx={14}
                          fill={railColor}
                        />
                        <text
                          x={targetPillWidth / 2}
                          y={18}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={700}
                          fill="#FFFFFF"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {targetPillLabel}
                        </text>
                      </g>
                    </g>
                  </svg>

                  {/* Synchronized 24h range position gauge */}
                  <div className="mt-1.5 px-2 pb-1">
                    <div
                      data-testid="range-gauge-legend"
                      className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[#64748B]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full ring-2 ring-white shadow-2xs"
                          style={{ backgroundColor: liveRangeColor }}
                          aria-hidden="true"
                        />
                        <span>Live Price</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full border-2 border-[#0B1220] bg-white shadow-2xs"
                          aria-hidden="true"
                        />
                        <span>Drag target</span>
                      </span>
                    </div>

                    <div className="relative flex h-4 items-center">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E7EDF6]">
                        <div
                          className="h-full rounded-full transition-all duration-150"
                          style={{
                            width: `${Math.max(6, liveRangePct)}%`,
                            background: liveRangeColor,
                          }}
                        />
                      </div>

                      {rangeTargetPct !== null && (
                        <span
                          data-testid="range-target-marker"
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B1220] bg-white shadow-xs transition-[left] duration-150"
                          style={{ left: `${rangeTargetPct}%` }}
                        />
                      )}

                      <span
                        data-testid="range-live-marker"
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[left] duration-150"
                        style={{ left: `${liveRangePct}%` }}
                      >
                        <span className="relative flex h-3 w-3 items-center justify-center">
                          <span
                            data-testid="range-live-pulse"
                            className="hindsight-radar-pulse motion-reduce:animate-none absolute inset-0 rounded-full"
                            style={{ backgroundColor: liveRangeColor }}
                          />
                          <span
                            className="relative h-2.5 w-2.5 rounded-full border-2 border-white shadow-xs"
                            style={{ backgroundColor: liveRangeColor }}
                          />
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Preset target chips */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TARGET_PRESETS.map((preset) => {
                      const active = activePresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={isSyncingNewCoin}
                          onClick={() => applyPreset(preset)}
                          className={`tabular-nums rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            active
                              ? preset.isDip
                                ? 'bg-[#0EA5E9] text-white'
                                : 'bg-[#16A34A] text-white'
                              : 'border border-[#DCE5F2] bg-white text-[#4B5565] hover:border-[#0B1220]/25 hover:text-[#0B1220]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B]">
                    <GripHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Drag rail or tap presets</span>
                  </span>
                </div>

                {/* Live Exit Telemetry Readout */}
                <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                  <div className="rounded-2xl border border-[#DCE5F2] bg-white/90 p-3">
                    <div className="text-[11px] font-medium text-[#64748B]">
                      {isDipTarget ? 'Dip buy-back target' : 'Sell target'}
                    </div>
                    <div
                      data-testid="target-readout-price"
                      className="tabular-nums mt-1 text-base font-bold text-[#0B1220]"
                    >
                      {formatUsd(effectiveTarget)}
                    </div>
                    <div
                      data-testid="target-readout-delta"
                      className={`tabular-nums text-xs font-semibold ${
                        isDipTarget ? 'text-[#0369A1]' : 'text-[#15803D]'
                      }`}
                    >
                      {formatPct(deltaPct)} vs spot
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#DCE5F2] bg-white/90 p-3">
                    <div className="text-[11px] font-medium text-[#64748B]">
                      $1,000 exit reality
                    </div>
                    <div
                      data-testid="exit-reality-readout"
                      className="tabular-nums mt-1 text-base font-bold text-[#0B1220]"
                    >
                      {keep1kAfterSlippage !== null
                        ? `Keep ~${formatUsd(keep1kAfterSlippage)}`
                        : 'Quote pending'}
                    </div>
                    <div className="tabular-nums text-xs font-medium text-[#4B5565]">
                      {exitSlippagePct !== null
                        ? `$1,000 → -${Math.abs(exitSlippagePct).toFixed(2)}% slip`
                        : 'Jupiter route unavailable'}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#DCE5F2] bg-white/90 p-3">
                    <div className="text-[11px] font-medium text-[#64748B]">
                      {netKeepAtTarget !== null ? 'At target ($1,000 net)' : 'Top pool depth'}
                    </div>
                    <div
                      data-testid="projected-net-readout"
                      className="tabular-nums mt-1 text-base font-bold text-[#0B1220]"
                    >
                      {netKeepAtTarget !== null
                        ? `Keep ~${formatUsd(netKeepAtTarget)}`
                        : formatCompactUsd(liquidityUsd)}
                    </div>
                    <div className="tabular-nums text-xs font-medium text-[#4B5565]">
                      {exitSlippagePct !== null
                        ? `-${Math.abs(exitSlippagePct).toFixed(2)}% slip · Pool ${formatCompactUsd(liquidityUsd)}`
                        : `Pool ${formatCompactUsd(liquidityUsd)}`}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
