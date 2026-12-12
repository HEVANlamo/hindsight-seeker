import { Layers } from 'lucide-react';
import { type MouseEvent, type TouchEvent, useMemo, useRef, useState } from 'react';
import { buildSmoothChartPaths, type TokenAuditResponse } from '../lib/exitSignal';
import { formatCompactUsd, formatUsd } from '../lib/tokens';
import {
  type ChartTimeframe,
  computeChartSeries,
  type KeyPriceLevels,
  type TradingVerdict,
} from '../lib/tradingIntelligenceAdapter';

export interface InteractiveOhlcvChartProps {
  audit: TokenAuditResponse | null;
  symbol: string;
  spotPrice: number | null;
  keyLevels: KeyPriceLevels;
  isOldData: boolean;
  verdict: TradingVerdict;
}

const VIEWBOX_WIDTH = 600;
const VIEWBOX_HEIGHT = 236;
const PLOT_TOP = 14;
const PRICE_BOTTOM = 178;
const PRICE_HEIGHT = PRICE_BOTTOM - PLOT_TOP;
const VOL_TOP = 188;
const VOL_BOTTOM = 224;
const VOL_HEIGHT = VOL_BOTTOM - VOL_TOP;
const PLOT_LEFT = 12;
const PLOT_RIGHT = VIEWBOX_WIDTH - 12;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;

const TIMEFRAMES: readonly ChartTimeframe[] = ['24H', '7D', '30D'];

function priceToY(price: number, minPrice: number, maxPrice: number): number {
  const span = maxPrice - minPrice;
  if (!Number.isFinite(span) || span <= 0) {
    return PLOT_TOP + PRICE_HEIGHT / 2;
  }
  const ratio = Math.min(1, Math.max(0, (price - minPrice) / span));
  return PLOT_TOP + (1 - ratio) * PRICE_HEIGHT;
}

function formatCrosshairTime(timestampSec: number, timeframe: ChartTimeframe): string {
  const date = new Date(timestampSec * 1000);
  if (Number.isNaN(date.getTime())) return '';
  if (timeframe === '30D') {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function InteractiveOhlcvChart({
  audit,
  symbol,
  spotPrice,
  keyLevels,
  isOldData,
  verdict,
}: InteractiveOhlcvChartProps) {
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('24H');
  const [chartMode, setChartMode] = useState<'candles' | 'line'>('candles');
  const [overlaysOpen, setOverlaysOpen] = useState<boolean>(false);
  const [showTrendLines, setShowTrendLines] = useState<boolean>(false);
  const [showSupportResistance, setShowSupportResistance] = useState<boolean>(false);
  const [showPastSignals, setShowPastSignals] = useState<boolean>(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const series = useMemo(
    () => computeChartSeries(audit, timeframe, keyLevels),
    [audit, timeframe, keyLevels],
  );

  const candles = series.candles;
  const candleSlotWidth = candles.length > 0 ? PLOT_WIDTH / candles.length : PLOT_WIDTH;
  const candleBodyWidth = Math.max(2, Math.min(11, candleSlotWidth * 0.62));

  const indexToX = (idx: number): number => {
    if (candles.length <= 1) return PLOT_LEFT + PLOT_WIDTH / 2;
    return PLOT_LEFT + ((idx + 0.5) / candles.length) * PLOT_WIDTH;
  };

  const { linePath, areaPath, fastMaPath, slowMaPath } = useMemo(() => {
    if (candles.length === 0) {
      return { linePath: '', areaPath: '', fastMaPath: '', slowMaPath: '' };
    }
    const pts = candles.map((c, idx) => ({
      x: indexToX(idx),
      y: priceToY(c.close, series.minPriceUsd, series.maxPriceUsd),
    }));
    const smooth = buildSmoothChartPaths(pts, PRICE_BOTTOM);

    const buildMa = (pick: 'fast' | 'slow'): string => {
      const maPts = series.movingAverages
        .map((m, idx) => {
          const val = m[pick];
          if (val === null) return null;
          return {
            x: indexToX(idx),
            y: priceToY(val, series.minPriceUsd, series.maxPriceUsd),
          };
        })
        .filter((p): p is { x: number; y: number } => p !== null);
      if (maPts.length < 2) return '';
      return buildSmoothChartPaths(maPts, PRICE_BOTTOM).linePath;
    };

    return {
      linePath: smooth.linePath,
      areaPath: smooth.areaPath,
      fastMaPath: buildMa('fast'),
      slowMaPath: buildMa('slow'),
    };
  }, [candles, series]);

  const activeBands = useMemo(() => {
    if (isOldData) return [];
    // Show current verdict's primary visual band(s) without crowding text onto the plot
    return series.verdictBands.filter((band) => {
      if (verdict === 'STRONG_BUY' || verdict === 'BUY') {
        return band.kind === 'buy_zone' || band.kind === 'price_target' || band.kind === 'risk_floor';
      }
      return band.kind === 'price_target' || band.kind === 'risk_floor';
    });
  }, [series.verdictBands, isOldData, verdict]);

  const hoveredCandle =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < candles.length
      ? candles[hoverIndex]
      : null;

  const updateHoverFromClientX = (clientX: number) => {
    if (!svgRef.current || candles.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * VIEWBOX_WIDTH;
    const norm = Math.min(1, Math.max(0, (relX - PLOT_LEFT) / PLOT_WIDTH));
    const idx = Math.min(candles.length - 1, Math.max(0, Math.floor(norm * candles.length)));
    setHoverIndex(idx);
  };

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    updateHoverFromClientX(e.clientX);
  };

  const handleTouchMove = (e: TouchEvent<SVGSVGElement>) => {
    if (e.touches.length > 0) {
      updateHoverFromClientX(e.touches[0].clientX);
    }
  };

  const spotY =
    spotPrice !== null && Number.isFinite(spotPrice) && spotPrice > 0
      ? priceToY(spotPrice, series.minPriceUsd, series.maxPriceUsd)
      : null;

  const activeOverlaysCount =
    (showTrendLines ? 1 : 0) + (showSupportResistance ? 1 : 0) + (showPastSignals ? 1 : 0);

  return (
    <div
      data-testid="interactive-ohlcv-chart"
      className="mt-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-2.5 sm:p-3"
    >
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                data-testid={`chart-tf-${tf}`}
                aria-pressed={active}
                onClick={() => {
                  setTimeframe(tf);
                  setHoverIndex(null);
                }}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-[#0B1220] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0B1220]'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-full border border-[#E2E8F0] bg-white p-0.5" role="group" aria-label="Chart display mode">
            <button
              type="button"
              data-testid="chart-mode-candles"
              aria-pressed={chartMode === 'candles'}
              onClick={() => setChartMode('candles')}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                chartMode === 'candles' ? 'bg-[#007AFF] text-white' : 'text-[#475569] hover:text-[#0B1220]'
              }`}
            >
              Candles
            </button>
            <button
              type="button"
              data-testid="chart-mode-line"
              aria-pressed={chartMode === 'line'}
              onClick={() => setChartMode('line')}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                chartMode === 'line' ? 'bg-[#007AFF] text-white' : 'text-[#475569] hover:text-[#0B1220]'
              }`}
            >
              Line
            </button>
          </div>

          <button
            type="button"
            data-testid="chart-overlays-toggle"
            aria-expanded={overlaysOpen}
            onClick={() => setOverlaysOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              overlaysOpen || activeOverlaysCount > 0
                ? 'border-[#007AFF]/40 bg-[#E0F2FE] text-[#0062CC]'
                : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0B1220]'
            }`}
          >
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span>Overlays{activeOverlaysCount > 0 ? ` (${activeOverlaysCount})` : ''}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Overlays Bar (all OFF by default) */}
      {overlaysOpen && (
        <div
          data-testid="chart-overlays-panel"
          className="mb-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E6ECF5] bg-white px-2.5 py-1.5"
        >
          <button
            type="button"
            data-testid="overlay-trend-lines"
            aria-pressed={showTrendLines}
            onClick={() => setShowTrendLines((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              showTrendLines
                ? 'bg-[#0B1220] text-white'
                : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569]'
            }`}
          >
            Trend Lines
          </button>
          <button
            type="button"
            data-testid="overlay-sr-levels"
            aria-pressed={showSupportResistance}
            onClick={() => setShowSupportResistance((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              showSupportResistance
                ? 'bg-[#0B1220] text-white'
                : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569]'
            }`}
          >
            Support &amp; Resistance
          </button>
          <button
            type="button"
            data-testid="overlay-past-signals"
            aria-pressed={showPastSignals}
            onClick={() => setShowPastSignals((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              showPastSignals
                ? 'bg-[#0B1220] text-white'
                : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569]'
            }`}
          >
            Past Signals
          </button>
        </div>
      )}

      {/* Crosshair Readout or Range Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1 text-[11px] font-medium text-[#64748B]">
        {hoveredCandle ? (
          <div data-testid="chart-crosshair-readout" className="tabular-nums flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[#0B1220]">
            {!isOldData && <span>{formatCrosshairTime(hoveredCandle.timestamp, timeframe)}</span>}
            <span>O {formatUsd(hoveredCandle.open)}</span>
            <span>H {formatUsd(hoveredCandle.high)}</span>
            <span>L {formatUsd(hoveredCandle.low)}</span>
            <span className="font-bold">C {formatUsd(hoveredCandle.close)}</span>
            <span className="text-[#64748B]">Vol {formatCompactUsd(hoveredCandle.volume)}</span>
          </div>
        ) : (
          <span>
            {timeframe} Price &amp; Volume ({candles.length} bars)
          </span>
        )}
        {!isOldData && series.lowPriceUsd !== null && series.highPriceUsd !== null && (
          <span className="tabular-nums">
            Range {formatUsd(series.lowPriceUsd)} – {formatUsd(series.highPriceUsd)}
          </span>
        )}
      </div>

      {/* Interactive SVG Plot */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
        className="h-[212px] w-full select-none touch-pan-y sm:h-[236px]"
        aria-label={`${symbol} ${timeframe} price chart`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
        onTouchMove={handleTouchMove}
        onTouchEnd={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id="hindsightChartArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#007AFF" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#007AFF" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="hindsightTargetBand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#16A34A" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#16A34A" stopOpacity="0.05" />
          </linearGradient>
          <linearGradient id="hindsightBuyBand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="hindsightFloorBand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#DC2626" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#DC2626" stopOpacity="0.14" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines */}
        {[0.25, 0.5, 0.75].map((fraction) => {
          const y = PLOT_TOP + PRICE_HEIGHT * fraction;
          return (
            <line
              key={fraction}
              x1={PLOT_LEFT}
              x2={PLOT_RIGHT}
              y1={y}
              y2={y}
              stroke="#E6ECF5"
              strokeWidth={1}
            />
          );
        })}

        {/* Primary Verdict Bands (shaded zones only, zero colliding text on plot) */}
        {activeBands.map((band) => {
          const yHigh = priceToY(band.highUsd, series.minPriceUsd, series.maxPriceUsd);
          const yLow = priceToY(band.lowUsd, series.minPriceUsd, series.maxPriceUsd);
          const top = Math.min(yHigh, yLow);
          const height = Math.max(6, Math.abs(yLow - yHigh));
          const testId =
            band.kind === 'price_target'
              ? 'tp-zone-rect'
              : band.kind === 'risk_floor'
                ? 'sl-zone-rect'
                : 'buy-zone-rect';
          const fill =
            band.kind === 'price_target'
              ? 'url(#hindsightTargetBand)'
              : band.kind === 'risk_floor'
                ? 'url(#hindsightFloorBand)'
                : 'url(#hindsightBuyBand)';

          return (
            <rect
              key={band.kind}
              data-testid={testId}
              x={PLOT_LEFT}
              y={top}
              width={PLOT_WIDTH}
              height={height}
              rx={4}
              fill={fill}
            />
          );
        })}

        {/* Optional Overlay: Support & Resistance */}
        {showSupportResistance && (
          <g data-testid="chart-overlay-sr">
            {series.supportResistance.map((lvl) => {
              const y = priceToY(lvl.priceUsd, series.minPriceUsd, series.maxPriceUsd);
              return (
                <line
                  key={`${lvl.kind}-${lvl.priceUsd}`}
                  x1={PLOT_LEFT}
                  x2={PLOT_RIGHT}
                  y1={y}
                  y2={y}
                  stroke={lvl.kind === 'resistance' ? '#D97706' : '#0EA5E9'}
                  strokeWidth={1.25}
                  strokeDasharray="5 4"
                />
              );
            })}
          </g>
        )}

        {/* Volume Histogram */}
        {candles.length > 0 && (
          <g data-testid="chart-volume-bars">
            {candles.map((c, idx) => {
              const cx = indexToX(idx);
              const volRatio = Math.min(1, Math.max(0, c.volume / series.maxVolume));
              const h = Math.max(2, volRatio * VOL_HEIGHT);
              const isUp = c.close >= c.open;
              return (
                <rect
                  key={`v-${c.timestamp}-${idx}`}
                  x={cx - candleBodyWidth / 2}
                  y={VOL_BOTTOM - h}
                  width={candleBodyWidth}
                  height={h}
                  rx={1}
                  fill={isUp ? '#16A34A' : '#DC2626'}
                  opacity={0.28}
                />
              );
            })}
          </g>
        )}

        {/* Candlesticks (default) OR Smooth Line */}
        {candles.length > 0 ? (
          chartMode === 'candles' ? (
            <g data-testid="chart-candlesticks">
              {candles.map((c, idx) => {
                const cx = indexToX(idx);
                const yHigh = priceToY(c.high, series.minPriceUsd, series.maxPriceUsd);
                const yLow = priceToY(c.low, series.minPriceUsd, series.maxPriceUsd);
                const yOpen = priceToY(c.open, series.minPriceUsd, series.maxPriceUsd);
                const yClose = priceToY(c.close, series.minPriceUsd, series.maxPriceUsd);
                const isUp = c.close >= c.open;
                const color = isUp ? '#16A34A' : '#DC2626';
                const bodyTop = Math.min(yOpen, yClose);
                const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
                return (
                  <g key={`c-${c.timestamp}-${idx}`}>
                    <line
                      x1={cx}
                      x2={cx}
                      y1={yHigh}
                      y2={yLow}
                      stroke={color}
                      strokeWidth={1.25}
                    />
                    <rect
                      x={cx - candleBodyWidth / 2}
                      y={bodyTop}
                      width={candleBodyWidth}
                      height={bodyHeight}
                      rx={1}
                      fill={color}
                    />
                  </g>
                );
              })}
            </g>
          ) : (
            <g data-testid="chart-line-path">
              {areaPath && <path d={areaPath} fill="url(#hindsightChartArea)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#007AFF"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </g>
          )
        ) : (
          <text
            x={VIEWBOX_WIDTH / 2}
            y={PRICE_BOTTOM - 20}
            textAnchor="middle"
            fontSize={12}
            fontWeight={500}
            fill="#64748B"
          >
            Price history unavailable
          </text>
        )}

        {/* Optional Overlay: Trend Lines */}
        {showTrendLines && (
          <g data-testid="chart-overlay-trend-lines">
            {fastMaPath && (
              <path
                d={fastMaPath}
                fill="none"
                stroke="#007AFF"
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            )}
            {slowMaPath && (
              <path
                d={slowMaPath}
                fill="none"
                stroke="#D97706"
                strokeWidth={1.5}
                strokeDasharray="3 3"
                strokeLinecap="round"
              />
            )}
          </g>
        )}

        {/* Optional Overlay: Past Signals */}
        {showPastSignals && (
          <g data-testid="chart-overlay-signals">
            {series.causalMarkers.map((marker) => {
              const mx = indexToX(marker.index);
              const my = priceToY(marker.priceUsd, series.minPriceUsd, series.maxPriceUsd);
              const isBuy = marker.side === 'buy';
              return (
                <g key={`sig-${marker.index}-${marker.side}`}>
                  <circle
                    cx={mx}
                    cy={my}
                    r={6.5}
                    fill={isBuy ? '#16A34A' : '#DC2626'}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                  <text
                    x={mx}
                    y={my + 3}
                    textAnchor="middle"
                    fontSize={8}
                    fontWeight={800}
                    fill="#FFFFFF"
                  >
                    {isBuy ? 'B' : 'S'}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Live Spot Line */}
        {spotY !== null && !isOldData && (
          <line
            x1={PLOT_LEFT}
            x2={PLOT_RIGHT}
            y1={spotY}
            y2={spotY}
            stroke="#64748B"
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.65}
          />
        )}

        {/* Crosshair Line */}
        {hoveredCandle && hoverIndex !== null && (
          <g data-testid="chart-crosshair">
            <line
              x1={indexToX(hoverIndex)}
              x2={indexToX(hoverIndex)}
              y1={PLOT_TOP}
              y2={VOL_BOTTOM}
              stroke="#0B1220"
              strokeWidth={1}
              strokeDasharray="3 3"
              opacity={0.55}
            />
            <circle
              cx={indexToX(hoverIndex)}
              cy={priceToY(hoveredCandle.close, series.minPriceUsd, series.maxPriceUsd)}
              r={4}
              fill="#007AFF"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>
    </div>
  );
}
