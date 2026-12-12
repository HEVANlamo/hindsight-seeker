import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CANT_CHECK_RIGHT_NOW,
  CANT_SELL_RIGHT_NOW,
} from '@tapcheck/shared/src/moneyTruth';
import {
  floorProbabilitiesInText,
  formatDisplayProbability,
  formatExactProbability,
} from '@tapcheck/shared/src/probabilityDisplay';
import { mediaManifest } from '../config/mediaManifest';
import {
  buildExitBlinkUrl,
  buildJupiterSwapUrl,
  buildShareMintUrl,
  buildSmoothChartPaths,
  computeExitLadderPlan,
  computeExitTimingSignal,
  computePositionPlan,
  type EnsembleAction,
  type EnsembleExitForecast,
  type ExitTimingVerdict,
  extractSolanaMintFromInput,
  formatPlainVerdictLabel,
  interpolateExitSlippagePct,
  type RugCheckSummary,
  type TokenAuditResponse,
  type TokenSearchItem,
  type TokenSearchResponse,
} from '../lib/exitSignal';
import {
  COINGECKO_API_URL,
  FEATURED_SOLANA_COINS,
  formatCompactUsd,
  formatDecimalInput,
  formatPct,
  formatUpdatedTime,
  formatUsd,
  roundTargetPrice,
} from '../lib/tokens';

const HERO_FEATURED_COINS = FEATURED_SOLANA_COINS.slice(0, 4);
const VIEWBOX_WIDTH = 520;
const VIEWBOX_HEIGHT = 216;
const PLOT_TOP = 22;
const PLOT_BOTTOM = 190;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const PLOT_LEFT = 12;
const PLOT_RIGHT = VIEWBOX_WIDTH - 12;
const FETCH_TIMEOUT_MS = 12_000;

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
  { id: 'dip8', label: '-8%', multiplier: 0.92, isDip: true },
] as const;

type PositionPresetId = 'neg20' | 'even' | 'plus50' | 'twox' | 'custom';

interface PositionPreset {
  readonly id: PositionPresetId;
  readonly label: string;
  /** Entry = spotPrice / divisor so unrealized PnL equals the preset label. */
  readonly divisor: number;
}

const POSITION_PRESETS: readonly PositionPreset[] = [
  { id: 'neg20', label: '-20%', divisor: 0.8 },
  { id: 'even', label: 'Even', divisor: 1.0 },
  { id: 'plus50', label: '+50%', divisor: 1.5 },
  { id: 'twox', label: '2x', divisor: 2.0 },
  { id: 'custom', label: 'Custom', divisor: 1.0 },
] as const;

const HERO_AMOUNT_PRESETS = [
  { id: '100', label: '$100', usd: 100 },
  { id: '500', label: '$500', usd: 500 },
  { id: '1000', label: '$1,000', usd: 1000 },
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

function fallbackVerdictLabel(verdict: ExitTimingVerdict): string {
  switch (verdict) {
    case 'TAKE_PROFIT_ZONE':
    case 'THIN_LIQUIDITY_EXIT':
      return 'Sell some';
    case 'HOLD_NEAR_DIP':
    case 'BALANCED_HOLD':
    default:
      return 'Hold';
  }
}

function ensembleActionStyle(action: EnsembleAction): {
  bg: string;
  text: string;
  border: string;
  dot: string;
} {
  switch (action) {
    case 'TAKE_PROFIT':
      return {
        bg: 'bg-[#DCFCE7]',
        text: 'text-[#15803D]',
        border: 'border-[#16A34A]/30',
        dot: 'bg-[#16A34A]',
      };
    case 'SCALE_OUT':
      return {
        bg: 'bg-[#FEF3C7]',
        text: 'text-[#B45309]',
        border: 'border-[#D97706]/30',
        dot: 'bg-[#D97706]',
      };
    case 'STOP_LOSS_RISK':
      return {
        bg: 'bg-[#FFE4E6]',
        text: 'text-[#B91C1C]',
        border: 'border-[#DC2626]/30',
        dot: 'bg-[#DC2626]',
      };
    case 'HOLD':
      return {
        bg: 'bg-[#E0F2FE]',
        text: 'text-[#0369A1]',
        border: 'border-[#0EA5E9]/30',
        dot: 'bg-[#0EA5E9]',
      };
    case 'WAIT_NO_EDGE':
    default:
      return {
        bg: 'bg-[#F1F5F9]',
        text: 'text-[#475569]',
        border: 'border-[#CBD5E1]',
        dot: 'bg-[#64748B]',
      };
  }
}

function priceToPlotY(price: number, minBound: number, maxBound: number): number {
  const span = maxBound - minBound;
  if (!Number.isFinite(span) || span <= 0) {
    return PLOT_TOP + PLOT_HEIGHT / 2;
  }
  const ratio = Math.min(1, Math.max(0, (price - minBound) / span));
  return PLOT_TOP + (1 - ratio) * PLOT_HEIGHT;
}

function plotYToPrice(y: number, minBound: number, maxBound: number): number {
  const clampedY = Math.min(PLOT_BOTTOM, Math.max(PLOT_TOP, y));
  const ratio = 1 - (clampedY - PLOT_TOP) / PLOT_HEIGHT;
  return minBound + ratio * (maxBound - minBound);
}

function formatWholeUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '$0';
  if (value >= 100) {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }
  return formatUsd(value);
}

function isOldAuditData(audit: TokenAuditResponse | null): boolean {
  if (!audit) return false;
  if (audit.warnings?.some((w) => /stale|fallback/i.test(w))) return true;
  if (audit.dataSource === 'geckoterminal_public') return true;
  if (audit.cached) {
    const fetchedMs = Date.parse(audit.fetchedAt);
    if (Number.isFinite(fetchedMs) && Date.now() - fetchedMs > 5 * 60_000) {
      return true;
    }
  }
  return false;
}

function isUnroutableAudit(audit: TokenAuditResponse | null): boolean {
  if (!audit) return false;
  if (audit.pooled === false) return true;
  const reason = audit.exitReality?.unavailableReason;
  return (
    reason === 'no_route' ||
    reason === 'NO_ROUTE' ||
    reason === 'UNPOOLED_MINT' ||
    reason === 'NO_JUPITER_EXIT_ROUTE'
  );
}

function buildPlainContractWarnings(
  forecast: EnsembleExitForecast | null,
  rugCheck: RugCheckSummary | undefined,
): string[] {
  const warnings: string[] = [];
  const reasonText = (forecast?.safetyCapReason ?? '').toLowerCase();
  const flagsText = (rugCheck?.topRiskFlags ?? []).join(' ').toLowerCase();

  if (
    rugCheck?.freezeAuthorityActive ||
    reasonText.includes('freeze') ||
    flagsText.includes('freeze')
  ) {
    warnings.push('Creator can block selling');
  }
  if (
    rugCheck?.mintAuthorityActive ||
    reasonText.includes('mint') ||
    flagsText.includes('mint')
  ) {
    warnings.push('Creator can print more');
  }
  const unlockedLp =
    Boolean(rugCheck?.available) &&
    !rugCheck?.lpBurned &&
    rugCheck?.lpLockedPct !== null &&
    rugCheck?.lpLockedPct !== undefined &&
    rugCheck.lpLockedPct < 50;
  if (
    unlockedLp ||
    reasonText.includes('lp') ||
    reasonText.includes('liquidity') ||
    flagsText.includes('unlocked')
  ) {
    warnings.push("Liquidity isn't locked");
  }
  if (
    rugCheck?.insiderRiskFlag ||
    reasonText.includes('top 10') ||
    reasonText.includes('concentration') ||
    reasonText.includes('insider') ||
    flagsText.includes('holder')
  ) {
    warnings.push('Top holders control most supply');
  }

  const hasHazard =
    Boolean(forecast?.safetyCapApplied) ||
    Boolean(rugCheck?.criticalRiskFlag) ||
    Boolean(rugCheck?.freezeAuthorityActive) ||
    Boolean(rugCheck?.mintAuthorityActive) ||
    Boolean(rugCheck?.insiderRiskFlag) ||
    unlockedLp;

  if (warnings.length === 0 && hasHazard) {
    warnings.push('High risk detected');
  }

  return warnings;
}

export interface LiveSellCheckHeroProps {
  selectedMint?: string;
  onSelectMint?: (mint: string) => void;
  initialPositionUsd?: number | null;
}

export function LiveSellCheckHero({
  selectedMint: controlledMint,
  onSelectMint,
  initialPositionUsd,
}: LiveSellCheckHeroProps = {}) {
  const [internalMint, setInternalMint] = useState<string>(HERO_FEATURED_COINS[0].mint);
  const selectedMint = controlledMint ?? internalMint;
  const selectMint = useCallback(
    (mint: string) => {
      if (onSelectMint) {
        onSelectMint(mint);
      } else {
        setInternalMint(mint);
      }
    },
    [onSelectMint],
  );

  const [audit, setAudit] = useState<TokenAuditResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [targetPriceUsd, setTargetPriceUsd] = useState<number | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>('plus15');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [moreDetailsOpen, setMoreDetailsOpen] = useState<boolean>(false);
  const [technicalDetailsOpen, setTechnicalDetailsOpen] = useState<boolean>(false);

  const [positionPresetId, setPositionPresetId] = useState<PositionPresetId>('even');
  const [positionSizeUsd, setPositionSizeUsd] = useState<number>(() =>
    typeof initialPositionUsd === 'number' &&
    Number.isFinite(initialPositionUsd) &&
    initialPositionUsd > 0
      ? Math.round(initialPositionUsd * 100) / 100
      : 1000,
  );
  const [customSizeInput, setCustomSizeInput] = useState<string>('');
  const [customEntryInput, setCustomEntryInput] = useState<string>('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [blinkCopyStatus, setBlinkCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<TokenSearchItem[]>([]);
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const blinkCopyTimerRef = useRef<number | null>(null);
  const solanaBlinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      typeof initialPositionUsd === 'number' &&
      Number.isFinite(initialPositionUsd) &&
      initialPositionUsd > 0
    ) {
      setPositionSizeUsd(Math.round(initialPositionUsd * 100) / 100);
      setCustomSizeInput('');
    }
  }, [initialPositionUsd]);

  useEffect(() => {
    setCopyStatus('idle');
    setBlinkCopyStatus('idle');
  }, [selectedMint]);

  useEffect(() => {
    return () => {
      if (blinkCopyTimerRef.current !== null) {
        window.clearTimeout(blinkCopyTimerRef.current);
      }
      if (solanaBlinkTimerRef.current !== null) {
        window.clearTimeout(solanaBlinkTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || extractSolanaMintFromInput(trimmed) !== null) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    let timedOut = false;
    let timeoutTimer: number | null = null;
    setSearchLoading(true);
    setSearchError(null);

    const debounceTimer = window.setTimeout(async () => {
      timeoutTimer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, FETCH_TIMEOUT_MS);

      try {
        const res = await fetch(`/api/tokens/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!res.ok) {
          throw new Error(`Search returned HTTP ${res.status}`);
        }
        const payload = (await res.json()) as TokenSearchResponse;
        if (!active) return;
        setSearchResults(Array.isArray(payload.items) ? payload.items.slice(0, 6) : []);
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (timedOut) {
            setSearchResults([]);
            setSearchError('Search timed out — try again or paste a token link');
          }
          return;
        }
        setSearchResults([]);
        setSearchError('Search unavailable — paste a coin address or link directly');
      } finally {
        if (timeoutTimer !== null) {
          window.clearTimeout(timeoutTimer);
        }
        if (active) {
          setSearchLoading(false);
        }
      }
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(debounceTimer);
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer);
      }
      controller.abort();
    };
  }, [searchQuery]);

  const commitSearchMint = useCallback(
    (mint: string) => {
      selectMint(mint);
      setSearchQuery('');
      setSearchResults([]);
      setSearchOpen(false);
      setSearchError(null);
      setSearchLoading(false);
    },
    [selectMint],
  );

  const handleSearchInputChange = (value: string) => {
    const extracted = extractSolanaMintFromInput(value);
    if (extracted) {
      commitSearchMint(extracted);
      return;
    }
    setSearchQuery(value);
    if (value.trim().length >= 2) {
      setSearchOpen(true);
    } else {
      setSearchOpen(false);
      setSearchResults([]);
      setSearchError(null);
    }
  };

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const extracted = extractSolanaMintFromInput(searchQuery);
    if (extracted) {
      commitSearchMint(extracted);
      return;
    }
    if (searchResults.length > 0) {
      commitSearchMint(searchResults[0].mint);
    }
  };

  const selectedCoin = useMemo(() => {
    const featured = FEATURED_SOLANA_COINS.find((c) => c.mint === selectedMint);
    if (featured) return featured;
    const loadedSymbol =
      audit && audit.mint === selectedMint && audit.token?.symbol
        ? audit.token.symbol
        : selectedMint.slice(0, 6);
    const loadedName =
      audit && audit.mint === selectedMint && audit.token?.name
        ? audit.token.name
        : 'Solana Coin';
    return {
      symbol: loadedSymbol,
      name: loadedName,
      mint: selectedMint,
      category: 'Custom Coin',
    };
  }, [selectedMint, audit]);

  const isCustomSelectedMint = useMemo(
    () => !HERO_FEATURED_COINS.some((c) => c.mint === selectedMint),
    [selectedMint],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, FETCH_TIMEOUT_MS);

    async function loadAudit() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/token/${encodeURIComponent(selectedMint)}/audit`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) {
          throw new Error(
            response.status === 404 ? 'Coin not found' : 'Network temporarily unavailable',
          );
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
          const defaultTp = payload.ensembleForecast?.takeProfitZone?.tp1Usd;
          if (defaultTp && Number.isFinite(defaultTp) && defaultTp > 0) {
            setTargetPriceUsd(roundTargetPrice(defaultTp));
            setActivePresetId(null);
          } else {
            setTargetPriceUsd(roundTargetPrice(liveSpot * 1.15));
            setActivePresetId('plus15');
          }
          setCustomEntryInput(formatDecimalInput(liveSpot));
        } else {
          setAudit(null);
          setTargetPriceUsd(null);
          setActivePresetId(null);
          setError('Not tradable right now');
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (timedOut) {
            setAudit(null);
            setError('Network temporarily unavailable');
          }
          return;
        }
        setAudit(null);
        setError(
          err instanceof Error && err.message === 'Coin not found'
            ? 'Coin not found'
            : 'Network temporarily unavailable',
        );
      } finally {
        window.clearTimeout(timeoutId);
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadAudit();

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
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
  const rawExit1kSlip = audit?.exitReality?.available
    ? (audit.exitReality.exit1kSlippagePct ?? audit.exitReality.exitSlippagePct ?? null)
    : null;
  const exitSlippagePct =
    typeof rawExit1kSlip === 'number' && Number.isFinite(rawExit1kSlip)
      ? Math.max(0, rawExit1kSlip)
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

  const forecast = audit?.ensembleForecast?.available ? audit.ensembleForecast : null;
  const tpZone = forecast?.takeProfitZone ?? null;
  const slZone = forecast?.stopLossZone ?? null;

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
    const slFloor = slZone ? Math.max(spotPrice * 0.65, slZone.slUsd * 0.97) : spotPrice * 0.86;
    const tpCeil = tpZone ? Math.min(spotPrice * 1.65, tpZone.tp2Usd * 1.04) : spotPrice * 1.35;
    const computedMin = Math.min(low * 0.985, spotPrice * 0.86, slFloor);
    const computedMax = Math.max(high * 1.015, spotPrice * 1.35, tpCeil);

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
  }, [spotPrice, validCandles, signal.low24hUsd, signal.high24hUsd, tpZone, slZone]);

  const effectiveTarget = useMemo(() => {
    if (targetPriceUsd !== null && Number.isFinite(targetPriceUsd) && targetPriceUsd > 0) {
      return targetPriceUsd;
    }
    if (tpZone?.tp1Usd && Number.isFinite(tpZone.tp1Usd) && tpZone.tp1Usd > 0) {
      return roundTargetPrice(tpZone.tp1Usd);
    }
    return spotPrice ? roundTargetPrice(spotPrice * 1.15) : null;
  }, [targetPriceUsd, spotPrice, tpZone]);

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
  const isOldData = isOldAuditData(audit);
  const isUnroutable = isUnroutableAudit(audit);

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
    if (!spotPrice || !effectiveTarget || isSyncingNewCoin) return;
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
    if (!spotPrice || isSyncingNewCoin || isOldData) return;
    setTargetPriceUsd(roundTargetPrice(spotPrice * preset.multiplier));
    setActivePresetId(preset.id);
  };

  const resolvedEntryPrice = useMemo(() => {
    if (!spotPrice) return null;
    const preset = POSITION_PRESETS.find((p) => p.id === positionPresetId) ?? POSITION_PRESETS[1];
    let entryPrice = spotPrice / preset.divisor;
    if (positionPresetId === 'custom') {
      const parsed = Number(customEntryInput);
      if (Number.isFinite(parsed) && parsed > 0) {
        entryPrice = parsed;
      }
    }
    return entryPrice;
  }, [spotPrice, positionPresetId, customEntryInput]);

  const currentPositionPlan = useMemo(() => {
    if (!spotPrice || !resolvedEntryPrice) return null;
    const preset = POSITION_PRESETS.find((p) => p.id === positionPresetId) ?? POSITION_PRESETS[1];
    return computePositionPlan(audit?.ensembleForecast, spotPrice, resolvedEntryPrice, preset.label);
  }, [spotPrice, resolvedEntryPrice, positionPresetId, audit?.ensembleForecast]);

  const exitLadder = useMemo(() => {
    if (!spotPrice || !resolvedEntryPrice) return null;
    return computeExitLadderPlan({
      currentPriceUsd: spotPrice,
      entryPriceUsd: resolvedEntryPrice,
      positionUsd: positionSizeUsd,
      forecast: audit?.ensembleForecast,
      exitReality: audit?.exitReality,
    });
  }, [spotPrice, resolvedEntryPrice, positionSizeUsd, audit?.ensembleForecast, audit?.exitReality]);

  const handleCopyShareLink = useCallback(async () => {
    if (isSyncingNewCoin) return;
    const shareUrl = buildShareMintUrl(selectedMint);
    let succeeded = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        succeeded = true;
      } catch {
        succeeded = false;
      }
    }
    setCopyStatus(succeeded ? 'copied' : 'failed');
    if (blinkCopyTimerRef.current !== null) {
      window.clearTimeout(blinkCopyTimerRef.current);
    }
    blinkCopyTimerRef.current = window.setTimeout(() => {
      setCopyStatus('idle');
    }, 2000);
  }, [isSyncingNewCoin, selectedMint]);

  const handleCopySolanaBlink = useCallback(async () => {
    if (isSyncingNewCoin) return;
    const blinkUrl = buildExitBlinkUrl(selectedMint);
    let succeeded = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(blinkUrl);
        succeeded = true;
      } catch {
        succeeded = false;
      }
    }
    setBlinkCopyStatus(succeeded ? 'copied' : 'failed');
    if (solanaBlinkTimerRef.current !== null) {
      window.clearTimeout(solanaBlinkTimerRef.current);
    }
    solanaBlinkTimerRef.current = window.setTimeout(() => {
      setBlinkCopyStatus('idle');
    }, 2000);
  }, [isSyncingNewCoin, selectedMint]);

  const change24h = audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null;
  const vStyle = verdictStyle(signal.verdict);
  const eStyle = ensembleActionStyle(forecast?.action ?? 'WAIT_NO_EDGE');

  const shadedTopY = Math.min(spotY, targetY);
  const shadedHeight = Math.abs(targetY - spotY);

  const tpBandCoords = useMemo(() => {
    if (!tpZone || !spotPrice) return null;
    const yTp2 = priceToPlotY(tpZone.tp2Usd, minBound, maxBound);
    const yTp1 = priceToPlotY(tpZone.tp1Usd, minBound, maxBound);
    const top = Math.min(yTp1, yTp2);
    const height = Math.max(8, Math.abs(yTp1 - yTp2));
    return { top, height };
  }, [tpZone, spotPrice, minBound, maxBound]);

  const slBandCoords = useMemo(() => {
    if (!slZone || !spotPrice) return null;
    const ySl = priceToPlotY(slZone.slUsd, minBound, maxBound);
    const top = Math.min(ySl, PLOT_BOTTOM);
    const height = Math.max(8, PLOT_BOTTOM - top);
    return { top, height };
  }, [slZone, spotPrice, minBound, maxBound]);

  const targetPillLabel = isOldData
    ? isDipTarget
      ? 'Dip target'
      : 'Sell target'
    : `${isDipTarget ? 'Dip ' : 'Sell target '}${formatUsd(effectiveTarget)}`;
  const targetPillWidth = Math.min(
    PLOT_RIGHT - PLOT_LEFT - 68,
    Math.max(176, Math.ceil(targetPillLabel.length * 7.2 + 28)),
  );
  const targetPillX = PLOT_RIGHT - targetPillWidth - 2;
  const displayedSymbol = audit?.token?.symbol ?? selectedCoin.symbol;

  const analogSampleCount = forecast?.analogSummary?.sampleCount ?? 100;
  const analogDropCount =
    forecast?.analogSummary != null
      ? Math.round((forecast.analogSummary.dropRatePct / 100) * analogSampleCount)
      : null;
  const evaluatedCoinSignals = audit?.historicalProof?.evaluatedSignals ?? 0;
  const displayedCoinHitRatePct =
    audit?.historicalProof?.frictionAdjustedHitRatePct ??
    audit?.historicalProof?.hitRatePct ??
    null;
  const displayedCoinCorrectSignals =
    audit?.historicalProof?.frictionAdjustedCorrectSignals ??
    audit?.historicalProof?.correctSignals ??
    0;
  const hasReliableCoinHistory = Boolean(
    audit?.historicalProof?.available &&
      displayedCoinHitRatePct !== null &&
      evaluatedCoinSignals >= 5,
  );

  const rawSlip1k = audit?.exitReality?.exit1kSlippagePct ?? audit?.exitReality?.exitSlippagePct ?? null;
  const slip1k = typeof rawSlip1k === 'number' && Number.isFinite(rawSlip1k) ? Math.max(0, rawSlip1k) : null;
  const rawSlip5k = audit?.exitReality?.exit5kSlippagePct ?? null;
  const slip5k = typeof rawSlip5k === 'number' && Number.isFinite(rawSlip5k) ? Math.max(0, rawSlip5k) : null;
  const rawSlip25k = audit?.exitReality?.exit25kSlippagePct ?? null;
  const slip25k = typeof rawSlip25k === 'number' && Number.isFinite(rawSlip25k) ? Math.max(0, rawSlip25k) : null;

  const selectedExitCostPct = useMemo(
    () => interpolateExitSlippagePct(positionSizeUsd, audit?.exitReality),
    [positionSizeUsd, audit?.exitReality],
  );
  const estimatedCashOutUsd = useMemo(() => {
    if (selectedExitCostPct === null) return null;
    return Math.max(0, positionSizeUsd * (1 - Math.max(0, selectedExitCostPct) / 100));
  }, [positionSizeUsd, selectedExitCostPct]);
  const estimatedCostUsd = useMemo(() => {
    if (estimatedCashOutUsd === null) return null;
    return Math.max(0, positionSizeUsd - estimatedCashOutUsd);
  }, [positionSizeUsd, estimatedCashOutUsd]);

  const isQuoteMissing = Boolean(
    audit &&
      !isUnroutable &&
      !isOldData &&
      (!audit.exitReality?.available || estimatedCashOutUsd === null),
  );

  const rugCheck = audit?.rugCheck;
  const top10Pct = audit?.topHolders?.available ? audit.topHolders.top10Pct : null;
  const dexFlow = audit?.dexFlow;
  const recentTrades = audit?.recentTrades?.available ? audit.recentTrades.trades : [];
  const recentTradeBuys = recentTrades.filter((t) => t.kind === 'buy').length;
  const recentTradeSells = recentTrades.filter((t) => t.kind === 'sell').length;
  const recentTradeTotal = recentTrades.length;

  const targetDisplayUsd = tpZone ? tpZone.tp1Usd : signal.suggestedTakeProfitUsd;
  const stopDisplayUsd = slZone ? slZone.slUsd : signal.suggestedStopAlertUsd;

  const contractWarnings = useMemo(
    () => buildPlainContractWarnings(forecast, rugCheck),
    [forecast, rugCheck],
  );

  const safetyLabel = rugCheck?.available
    ? rugCheck.criticalRiskFlag
      ? 'High Risk'
      : rugCheck.insiderRiskFlag
        ? 'Caution'
        : 'Safe'
    : 'Checking';

  const safetyPassFail = rugCheck?.available
    ? rugCheck.criticalRiskFlag || rugCheck.insiderRiskFlag || contractWarnings.length > 0
      ? 'Fail'
      : 'Pass'
    : "Can't check right now";

  const safetyDotClass = rugCheck?.criticalRiskFlag
    ? 'bg-[#DC2626]'
    : rugCheck?.insiderRiskFlag
      ? 'bg-[#D97706]'
      : rugCheck?.available
        ? 'bg-[#16A34A]'
        : 'bg-[#94A3B8]';

  const moreDetailsTeaser = useMemo(() => {
    return [safetyLabel, 'Exit plan', 'Market depth'].join(' · ');
  }, [safetyLabel]);

  const hasCustomHoldingPill =
    typeof initialPositionUsd === 'number' &&
    Number.isFinite(initialPositionUsd) &&
    initialPositionUsd > 0 &&
    !HERO_AMOUNT_PRESETS.some((p) => Math.abs(p.usd - initialPositionUsd) < 1);

  const showPublicApkLink =
    mediaManifest.apkDownloadUrl.trim().length > 0 &&
    !mediaManifest.apkDownloadUrl.includes('github.com/HEVANlamo/hindsight-seeker');

  const swapUrl = buildJupiterSwapUrl(selectedMint);

  return (
    <section
      id="live-sell-check"
      className="sunlit-ambient-hero scroll-mt-16 border-b border-[#E2E8F0] pb-14 pt-10 sm:pb-20 sm:pt-14"
    >
      <div className="mx-auto grid max-w-6xl items-start gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-10 lg:px-8">
        {/* Left editorial column */}
        <div className="lg:col-span-5 lg:pt-8">
          <h1 className="font-[family-name:var(--font-display)] text-[36px] font-extrabold leading-[1.08] tracking-[-0.03em] text-[#0B1220] sm:text-[44px] lg:text-[48px]">
            Should you sell now or wait?
          </h1>

          <p className="mt-4 max-w-[44ch] text-[16px] leading-[1.6] text-[#475569] sm:text-[17px]">
            Check live dip odds, sell targets, and what you&apos;d actually cash out.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            {showPublicApkLink && (
              <a
                href={mediaManifest.apkDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#0062CC]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download APK</span>
              </a>
            )}

            <a
              href="#portfolio-triage"
              onClick={(e) => {
                e.preventDefault();
                const el = document.querySelector('#portfolio-triage');
                if (el && typeof el.scrollIntoView === 'function') {
                  el.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              className="inline-flex items-center justify-center rounded-full border border-[#DCE5F2] bg-white px-5 py-3 text-sm font-semibold text-[#0B1220] transition-colors hover:border-[#CBD5E1]"
            >
              Check a Wallet
            </a>
          </div>

          <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-[#64748B]">
            <a
              href={COINGECKO_API_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
            >
              Data powered by CoinGecko
            </a>
          </p>
        </div>

        {/* Right column: Plain-English 2-Second Sell Check */}
        <div className="lg:col-span-7">
          <div
            className="sunlit-glass-instrument rounded-[24px] p-4 sm:p-6"
            aria-label="Live Solana sell check"
          >
            {/* Top bar: Coin tabs + Timestamp */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Select Solana coin">
                {HERO_FEATURED_COINS.map((coin) => {
                  const active = coin.mint === selectedMint;
                  return (
                    <button
                      key={coin.mint}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectMint(coin.mint)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#0B1220] text-white'
                          : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                      }`}
                    >
                      {coin.symbol}
                    </button>
                  );
                })}
                {isCustomSelectedMint && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    onClick={() => selectMint(selectedMint)}
                    className="rounded-full bg-[#007AFF] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {displayedSymbol}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isOldData && (
                  <span
                    data-testid="old-data-chip"
                    className="rounded-full border border-[#D97706]/30 bg-[#FEF3C7] px-2.5 py-1 text-xs font-semibold text-[#B45309]"
                  >
                    Old data
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  aria-label={`Refresh live ${selectedCoin.symbol} quote`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F7F9FC] px-2.5 py-1 text-xs font-medium text-[#64748B] transition-colors hover:text-[#0B1220]"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loading ? 'animate-spin text-[#007AFF]' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    {loading ? 'Syncing' : isOldData ? 'Refresh' : formatUpdatedTime(audit?.fetchedAt)}
                  </span>
                </button>
              </div>
            </div>

            {/* Search any coin or paste a link */}
            <div ref={searchBoxRef} className="relative border-b border-[#E6ECF5] pb-4">
              <form onSubmit={handleSearchSubmit} className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#64748B]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  data-testid="mint-search-input"
                  aria-label="Search any coin or paste a link"
                  value={searchQuery}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  onFocus={() => {
                    if (searchQuery.trim().length >= 2) {
                      setSearchOpen(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchOpen(false);
                    }
                  }}
                  placeholder="Search any coin (Solana, Bonk...) or paste a link"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F7F9FC] py-2 pl-8 pr-8 text-xs font-medium text-[#0B1220] placeholder:text-[#64748B] focus:border-[#007AFF] focus:bg-white focus:outline-none"
                />
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    aria-label="Clear coin search"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setSearchOpen(false);
                      setSearchError(null);
                    }}
                    className="absolute right-2.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[#64748B] hover:bg-[#E6ECF5] hover:text-[#0B1220]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </form>

              {searchOpen && searchQuery.trim().length >= 2 && (
                <div
                  role="listbox"
                  data-testid="mint-search-results"
                  aria-label="Solana coin search results"
                  className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-[#DCE5F2] bg-white shadow-lg"
                >
                  {searchLoading && (
                    <div className="px-3.5 py-2.5 text-xs text-[#64748B]">
                      Searching coins...
                    </div>
                  )}
                  {!searchLoading && searchError && (
                    <div className="px-3.5 py-2.5 text-xs text-[#B45309]">{searchError}</div>
                  )}
                  {!searchLoading && !searchError && searchResults.length === 0 && (
                    <div className="px-3.5 py-2.5 text-xs text-[#64748B]">
                      No coins matched — paste a coin address or link directly
                    </div>
                  )}
                  {!searchLoading &&
                    !searchError &&
                    searchResults.map((item) => (
                      <button
                        key={item.mint}
                        type="button"
                        role="option"
                        aria-selected={item.mint === selectedMint}
                        onClick={() => commitSearchMint(item.mint)}
                        className="flex w-full items-center justify-between gap-3 border-b border-[#F1F5F9] px-3.5 py-2 text-left text-xs transition-colors last:border-b-0 hover:bg-[#F7F9FC]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[#0B1220]">{item.symbol}</span>
                            <span className="truncate text-[#64748B]">{item.name}</span>
                          </div>
                          <div className="truncate font-mono text-[10px] text-[#64748B]">
                            {item.mint}
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="font-bold text-[#0B1220]">
                            {formatUsd(item.priceUsd)}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            Depth {formatCompactUsd(item.liquidityUsd)}
                          </div>
                        </div>
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Loading state */}
            {loading && !audit && (
              <div className="py-6" data-testid="sell-check-loading" aria-busy="true">
                <div className="flex items-start justify-between">
                  <div className="space-y-2">
                    <div className="h-4 w-28 animate-pulse rounded-md bg-[#E6ECF5]" />
                    <div className="h-9 w-40 animate-pulse rounded-lg bg-[#E6ECF5]" />
                  </div>
                  <div className="h-7 w-24 animate-pulse rounded-full bg-[#E6ECF5]" />
                </div>
                <div className="mt-5 h-14 w-full animate-pulse rounded-xl bg-[#E6ECF5]/80" />
                <div className="mt-4 h-[216px] w-full animate-pulse rounded-xl bg-[#E6ECF5]/75" />
              </div>
            )}

            {/* Error state */}
            {!loading && error && (
              <div
                className="my-6 rounded-xl border border-[#D97706]/30 bg-[#FEF3C7]/45 p-5 text-left"
                role="alert"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1220]">{error}</h3>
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

            {/* Live Decision Card */}
            {audit && spotPrice !== null && (
              <div className={`pt-4 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
                {/* Decision Header: Price left + ONE Plain Verdict Pill right */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div data-testid="first-screen-coin" className="flex items-center gap-2">
                      <span className="font-[family-name:var(--font-display)] text-base font-bold text-[#0B1220]">
                        {audit.token?.symbol ?? selectedCoin.symbol}
                      </span>
                      <span className="text-xs font-medium text-[#64748B]">
                        {audit.token?.name ?? selectedCoin.name}
                      </span>
                    </div>
                    {!isOldData && (
                      <div className="mt-1 flex items-baseline gap-2.5">
                        <span
                          data-testid="live-spot-price"
                          className="tabular-nums font-[family-name:var(--font-display)] text-[32px] font-extrabold leading-none tracking-[-0.03em] text-[#0B1220]"
                        >
                          {formatUsd(spotPrice)}
                        </span>
                        {change24h !== null && (
                          <span
                            className={`tabular-nums text-xs font-semibold ${
                              change24h >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                            }`}
                          >
                            {formatPct(change24h)} 24h
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {forecast ? (
                    <span
                      data-testid="ensemble-action-pill"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold ${eStyle.bg} ${eStyle.text} ${eStyle.border}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${eStyle.dot}`} aria-hidden="true" />
                      {formatPlainVerdictLabel(forecast.action)}
                    </span>
                  ) : (
                    <span
                      data-testid="exit-verdict-badge"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold ${vStyle.bg} ${vStyle.text} ${vStyle.border}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${vStyle.dot}`} aria-hidden="true" />
                      {fallbackVerdictLabel(signal.verdict)}
                    </span>
                  )}
                </div>

                {/* Separate red safety warning banner (only when hazards fire) */}
                {contractWarnings.length > 0 && (
                  <div
                    data-testid="safety-cap-banner"
                    className="mt-3 flex items-start gap-2 rounded-xl border border-[#DC2626]/30 bg-[#FFE4E6]/80 px-3 py-2 text-xs font-semibold text-[#B91C1C]"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Safety warning: {contractWarnings.join(' · ')}</span>
                  </div>
                )}

                {/* Upfront Dollar Amount Selector */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6ECF5] pt-3.5">
                  <span className="text-xs font-semibold text-[#475569]">Amount to cash out</span>
                  <div
                    data-testid="hero-amount-selector"
                    role="group"
                    aria-label="Amount to cash out"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {HERO_AMOUNT_PRESETS.map((preset) => {
                      const active = customSizeInput === '' && positionSizeUsd === preset.usd;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setCustomSizeInput('');
                            setPositionSizeUsd(preset.usd);
                          }}
                          className={`tabular-nums rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-[#0B1220] text-white'
                              : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    {hasCustomHoldingPill && initialPositionUsd && (
                      <button
                        type="button"
                        data-testid="hero-amount-holding"
                        onClick={() => {
                          setCustomSizeInput('');
                          setPositionSizeUsd(Math.round(initialPositionUsd * 100) / 100);
                        }}
                        className={`tabular-nums rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                          customSizeInput === '' && Math.abs(positionSizeUsd - initialPositionUsd) < 1
                            ? 'bg-[#007AFF] text-white'
                            : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                        }`}
                      >
                        Holding ({formatWholeUsd(initialPositionUsd)})
                      </button>
                    )}
                    <label className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#475569] focus-within:border-[#007AFF]">
                      <span className="text-[#64748B]">$</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="1"
                        step="any"
                        data-testid="hero-custom-amount-input"
                        aria-label="Custom cash out amount in dollars"
                        value={customSizeInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCustomSizeInput(raw);
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed) && parsed > 0) {
                            setPositionSizeUsd(Math.round(parsed * 100) / 100);
                          }
                        }}
                        placeholder="Custom"
                        className="tabular-nums w-16 bg-transparent text-xs font-semibold text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none"
                      />
                    </label>
                  </div>
                </div>

                {/* Clean 3-Slot Money Readout */}
                <div className="mt-3">
                  <div
                    data-testid="key-metrics-bar"
                    className="grid grid-cols-1 gap-3 sm:grid-cols-3"
                  >
                    {/* Slot 1: Chance of 5%+ dip (24h) */}
                    <div className="rounded-xl border border-[#E6ECF5] bg-[#FAFBFD] p-3">
                      <div className="text-[11px] font-medium text-[#64748B]">
                        Chance of 5%+ dip (24h)
                      </div>
                      <div className="tabular-nums mt-1 text-lg font-extrabold text-[#B91C1C]">
                        {formatDisplayProbability(forecast?.dropProb24hPct)}
                      </div>
                      <div className="tabular-nums mt-0.5 text-[11px] text-[#64748B]">
                        {forecast?.upsideProb24hPct != null &&
                        Number.isFinite(forecast.upsideProb24hPct)
                          ? `${formatDisplayProbability(forecast.upsideProb24hPct)} chance of 5%+ rise (24h)`
                          : 'Waiting for 48h history'}
                      </div>
                    </div>

                    {/* Slot 2: Sell target / Safety floor */}
                    <div className="rounded-xl border border-[#E6ECF5] bg-[#FAFBFD] p-3">
                      <div className="text-[11px] font-medium text-[#64748B]">
                        Sell target / Safety floor
                      </div>
                      <div className="tabular-nums mt-1 text-sm font-bold text-[#15803D]">
                        <span>
                          {isOldData || targetDisplayUsd == null
                            ? '--'
                            : `Target ${formatUsd(targetDisplayUsd)}`}
                        </span>
                      </div>
                      <div className="tabular-nums mt-0.5 text-xs font-semibold text-[#B91C1C]">
                        <span>
                          {isOldData || stopDisplayUsd == null
                            ? '--'
                            : `Floor ${formatUsd(stopDisplayUsd)}`}
                        </span>
                      </div>
                    </div>

                    {/* Slot 3: Cash out [$X] -> ~$Y */}
                    <div className="rounded-xl border border-[#E6ECF5] bg-[#FAFBFD] p-3">
                      <div className="text-[11px] font-medium text-[#64748B]">
                        {isOldData || isQuoteMissing || isUnroutable
                          ? 'Cash out'
                          : `Cash out ${formatWholeUsd(positionSizeUsd)}`}
                      </div>
                      <div
                        data-testid="hero-receive-1k"
                        className="tabular-nums mt-1 text-lg font-extrabold text-[#0B1220]"
                      >
                        {isUnroutable
                          ? '--'
                          : isOldData || isQuoteMissing
                            ? CANT_CHECK_RIGHT_NOW
                            : `→ ~${formatWholeUsd(estimatedCashOutUsd!)}`}
                      </div>
                      {isQuoteMissing ? (
                        <button
                          type="button"
                          data-testid="quote-retry-btn"
                          onClick={() => setReloadNonce((n) => n + 1)}
                          className="mt-1 inline-flex items-center gap-1 rounded-full border border-[#DCE5F2] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#0B1220] hover:border-[#CBD5E1]"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      ) : isOldData || isUnroutable ? null : selectedExitCostPct !== null &&
                        selectedExitCostPct >= 2 &&
                        estimatedCostUsd !== null ? (
                        <div
                          data-testid="hero-depth-warning"
                          className="tabular-nums mt-0.5 text-[11px] font-semibold text-[#B45309]"
                        >
                          Low market depth (-{formatWholeUsd(estimatedCostUsd)} cost)
                        </div>
                      ) : (
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          Estimated cash received
                        </div>
                      )}
                    </div>
                  </div>

                  {!isOldData && (
                    <p
                      data-testid="ensemble-plain-summary"
                      className="mt-2.5 text-xs leading-[1.5] text-[#475569]"
                    >
                      {floorProbabilitiesInText(forecast?.plainSummary ?? signal.headline)}
                    </p>
                  )}
                </div>

                {/* Clean Draggable 24h Price & Target Chart */}
                <div className="mt-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 pb-1 text-[11px] font-medium text-[#64748B]">
                    <span>24h Price &amp; Sell Target</span>
                    {!isOldData && (
                      <span className="tabular-nums">
                        Range {formatUsd(signal.low24hUsd)} – {formatUsd(signal.high24hUsd)}
                      </span>
                    )}
                  </div>

                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
                    className={`h-[200px] w-full select-none touch-none sm:h-[216px] ${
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
                        <stop offset="0%" stopColor="#007AFF" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="#007AFF" stopOpacity="0.01" />
                      </linearGradient>
                      <linearGradient id="hindsightProfitZone" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16A34A" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="#16A34A" stopOpacity="0.04" />
                      </linearGradient>
                      <linearGradient id="hindsightDipZone" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.05" />
                        <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.16" />
                      </linearGradient>
                      <linearGradient id="hindsightTpBand" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16A34A" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#16A34A" stopOpacity="0.08" />
                      </linearGradient>
                      <linearGradient id="hindsightSlBand" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#DC2626" stopOpacity="0.09" />
                        <stop offset="100%" stopColor="#DC2626" stopOpacity="0.18" />
                      </linearGradient>
                    </defs>

                    {[0.25, 0.5, 0.75].map((fraction) => {
                      const y = PLOT_TOP + PLOT_HEIGHT * fraction;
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

                    {tpBandCoords && (
                      <g data-testid="tp-zone-group">
                        <rect
                          data-testid="tp-zone-rect"
                          x={PLOT_LEFT}
                          y={tpBandCoords.top}
                          width={PLOT_RIGHT - PLOT_LEFT}
                          height={tpBandCoords.height}
                          rx={4}
                          fill="url(#hindsightTpBand)"
                        />
                        <text
                          x={PLOT_LEFT + 6}
                          y={Math.max(PLOT_TOP + 10, tpBandCoords.top + 11)}
                          fontSize={9}
                          fontWeight={700}
                          fill="#15803D"
                        >
                          Sell target
                        </text>
                      </g>
                    )}

                    {slBandCoords && (
                      <g data-testid="sl-zone-group">
                        <rect
                          data-testid="sl-zone-rect"
                          x={PLOT_LEFT}
                          y={slBandCoords.top}
                          width={PLOT_RIGHT - PLOT_LEFT}
                          height={slBandCoords.height}
                          rx={4}
                          fill="url(#hindsightSlBand)"
                        />
                        <text
                          x={PLOT_LEFT + 6}
                          y={Math.min(PLOT_BOTTOM - 4, slBandCoords.top + 11)}
                          fontSize={9}
                          fontWeight={700}
                          fill="#B91C1C"
                        >
                          Safety floor
                        </text>
                      </g>
                    )}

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

                    {areaPath && <path d={areaPath} fill="url(#hindsightCurveFill)" />}
                    {linePath ? (
                      <path
                        d={linePath}
                        fill="none"
                        stroke="#007AFF"
                        strokeWidth={2.25}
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
                        24h price history unavailable — drag sell target line
                      </text>
                    )}

                    <line
                      x1={PLOT_LEFT}
                      x2={PLOT_RIGHT}
                      y1={spotY}
                      y2={spotY}
                      stroke="#64748B"
                      strokeWidth={1.25}
                      strokeDasharray="4 4"
                      opacity={0.7}
                    />
                    <circle
                      cx={lastPoint.x}
                      cy={lastPoint.y}
                      r={9}
                      fill="#007AFF"
                      opacity={0.16}
                    />
                    <circle cx={lastPoint.x} cy={lastPoint.y} r={4.25} fill="#007AFF" />

                    <g
                      transform={`translate(${PLOT_LEFT + 4}, ${
                        Math.min(PLOT_BOTTOM - 14, Math.max(PLOT_TOP + 12, spotY - 8))
                      })`}
                    >
                      <rect x={0} y={-10} width={44} height={18} rx={9} fill="#FFFFFF" stroke="#DCE5F2" />
                      <text
                        x={22}
                        y={2.5}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        fill="#475569"
                      >
                        Now
                      </text>
                    </g>

                    <g
                      role="slider"
                      tabIndex={0}
                      aria-label={`Sell target price for ${displayedSymbol}`}
                      aria-valuemin={roundTargetPrice(minBound)}
                      aria-valuemax={roundTargetPrice(maxBound)}
                      aria-valuenow={effectiveTarget ?? spotPrice}
                      aria-valuetext={isOldData ? 'Sell target' : formatUsd(effectiveTarget)}
                      onKeyDown={handleSliderKeyDown}
                    >
                      <line
                        x1={PLOT_LEFT}
                        x2={PLOT_RIGHT}
                        y1={targetY}
                        y2={targetY}
                        stroke={railColor}
                        strokeWidth={2}
                      />

                      <g
                        transform={`translate(${targetPillX}, ${
                          Math.min(PLOT_BOTTOM - 16, Math.max(PLOT_TOP + 16, targetY)) - 14
                        })`}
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
                </div>

                {/* Target presets + Live target readout + Cash Out CTA & Share link */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TARGET_PRESETS.map((preset) => {
                      const active = activePresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={isSyncingNewCoin || isOldData}
                          onClick={() => applyPreset(preset)}
                          className={`tabular-nums rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            active
                              ? preset.isDip
                                ? 'bg-[#0EA5E9] text-white'
                                : 'bg-[#16A34A] text-white'
                              : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="copy-exit-blink-btn"
                        disabled={isSyncingNewCoin}
                        onClick={() => void handleCopyShareLink()}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                          copyStatus === 'failed'
                            ? 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]'
                            : 'border-[#DCE5F2] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                        }`}
                      >
                        {copyStatus === 'copied' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                            <span>Copied link</span>
                          </>
                        ) : copyStatus === 'failed' ? (
                          <>
                            <AlertCircle className="h-3.5 w-3.5 text-[#B91C1C]" aria-hidden="true" />
                            <span>Copy failed</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copy share link</span>
                          </>
                        )}
                      </button>

                      {isUnroutable ? (
                        <button
                          type="button"
                          disabled
                          data-testid="unroutable-cant-sell-btn"
                          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full bg-[#E2E8F0] px-4 py-1.5 text-xs font-semibold text-[#64748B]"
                        >
                          <span>{CANT_SELL_RIGHT_NOW}</span>
                        </button>
                      ) : (
                        <a
                          data-testid="cash-out-cta"
                          href={swapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-disabled={isSyncingNewCoin ? 'true' : undefined}
                          tabIndex={isSyncingNewCoin ? -1 : undefined}
                          onClick={(e) => {
                            if (isSyncingNewCoin) {
                              e.preventDefault();
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0062CC] ${
                            isSyncingNewCoin ? 'pointer-events-none opacity-50' : ''
                          }`}
                        >
                          <span>Sell ↗</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Single Collapsed More Details Drawer */}
                <div className="mt-4 border-t border-[#E6ECF5] pt-3.5">
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD]">
                    <button
                      type="button"
                      data-testid="more-details-drawer-toggle"
                      aria-expanded={moreDetailsOpen}
                      onClick={() => setMoreDetailsOpen((prev) => !prev)}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F1F5F9]/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B1220]">
                          <Layers className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" aria-hidden="true" />
                          <span>More Details</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[#64748B]">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${safetyDotClass}`} aria-hidden="true" />
                          <span className="truncate">{moreDetailsTeaser}</span>
                        </div>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#64748B] transition-transform ${
                          moreDetailsOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {moreDetailsOpen && (
                      <div
                        data-testid="more-details-drawer-content"
                        className="space-y-3.5 border-t border-[#E2E8F0] bg-white p-3.5"
                      >
                        {/* 1. Exit Plan & Entry Controls */}
                        <div data-testid="position-plan-card" className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#0B1220]">Your Entry</span>
                              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Entry preset">
                                {POSITION_PRESETS.map((preset) => {
                                  const active = positionPresetId === preset.id;
                                  return (
                                    <button
                                      key={preset.id}
                                      type="button"
                                      onClick={() => setPositionPresetId(preset.id)}
                                      className={`tabular-nums rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                        active
                                          ? 'bg-[#007AFF] text-white'
                                          : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                                      }`}
                                    >
                                      {preset.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>

                          {positionPresetId === 'custom' && (
                            <div className="mt-2.5 flex items-center gap-2">
                              <label htmlFor="custom-entry-usd" className="text-[11px] font-medium text-[#64748B]">
                                Entry USD
                              </label>
                              <input
                                id="custom-entry-usd"
                                data-testid="custom-entry-input"
                                type="number"
                                step="any"
                                min="0"
                                value={customEntryInput}
                                onChange={(e) => setCustomEntryInput(e.target.value)}
                                placeholder={formatDecimalInput(spotPrice)}
                                className="tabular-nums w-36 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#0B1220] focus:border-[#007AFF] focus:outline-none"
                              />
                            </div>
                          )}

                          {currentPositionPlan && (
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                              <span
                                data-testid="position-plan-pnl"
                                className={`font-bold ${
                                  currentPositionPlan.unrealizedPnlPct >= 0
                                    ? 'text-[#15803D]'
                                    : 'text-[#B91C1C]'
                                }`}
                              >
                                {formatPct(currentPositionPlan.unrealizedPnlPct)} ({currentPositionPlan.presetLabel})
                              </span>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-[#475569]">
                                <span>
                                  {currentPositionPlan.tp1Usd !== null && currentPositionPlan.slUsd !== null
                                    ? `Sell target ${formatUsd(currentPositionPlan.tp1Usd)} · Safety floor ${formatUsd(currentPositionPlan.slUsd)}`
                                    : 'Needs 48h history'}
                                </span>
                                <span
                                  data-testid="position-plan-sell-pct"
                                  className="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-semibold text-[#0B1220]"
                                >
                                  {currentPositionPlan.suggestedSellLabel}
                                </span>
                              </div>
                            </div>
                          )}

                          {exitLadder && (
                            <div
                              data-testid="exit-ladder-card"
                              className="mt-3 rounded-xl border border-[#DCE5F2] bg-white p-3"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-[#0B1220]">
                                  Get your starting cash back
                                </span>
                                <span className="tabular-nums rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0369A1]">
                                  {exitLadder.moonbagPct.toFixed(0)}% remaining position
                                </span>
                                {exitLadder.stopFloorUsd !== null && (
                                  <span className="tabular-nums rounded-full bg-[#FFE4E6] px-2 py-0.5 text-[10px] font-bold text-[#B91C1C]">
                                    Safety floor {formatUsd(exitLadder.stopFloorUsd)}
                                  </span>
                                )}
                              </div>

                              {(exitLadder.initialsRecoverySellPct !== null || exitLadder.roundTripWarning) && (
                                <div
                                  data-testid="house-money-callout"
                                  className="mt-2.5 rounded-lg border border-[#16A34A]/25 bg-[#DCFCE7]/55 px-2.5 py-2 text-[11px] text-[#0B1220]"
                                >
                                  {exitLadder.initialsRecoverySellPct !== null && (
                                    <div className="tabular-nums font-semibold text-[#15803D]">
                                      Get your starting cash back: Sell {exitLadder.initialsRecoverySellPct.toFixed(0)}% (
                                      {formatUsd(exitLadder.initialsRecoverySellUsd)}) · Keep{' '}
                                      {formatUsd(exitLadder.remainingRunnerUsd)} remaining position
                                    </div>
                                  )}
                                  {exitLadder.roundTripWarning && (
                                    <p
                                      data-testid="round-trip-warning"
                                      className="mt-0.5 text-[11px] leading-[1.45] text-[#475569]"
                                    >
                                      {floorProbabilitiesInText(exitLadder.roundTripWarning)}
                                    </p>
                                  )}
                                </div>
                              )}

                              <div
                                data-testid="exit-ladder-tranches"
                                className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3"
                              >
                                {exitLadder.tranches.map((tranche) => (
                                  <div
                                    key={tranche.id}
                                    data-testid={`ladder-tranche-${tranche.id.toLowerCase()}`}
                                    className="rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] p-2.5 text-[11px] tabular-nums"
                                  >
                                    <div className="flex items-center justify-between font-bold text-[#0B1220]">
                                      <span>{tranche.label}</span>
                                      <span className="text-[#007AFF]">{tranche.sellPct}%</span>
                                    </div>
                                    <div className="mt-1 font-semibold text-[#0B1220]">
                                      {formatUsd(tranche.targetPriceUsd)}{' '}
                                      <span className="text-[10px] font-medium text-[#64748B]">
                                        ({tranche.id === 'NOW' ? 'Now' : formatPct(tranche.priceDeltaPct)})
                                      </span>
                                    </div>
                                    <div className="mt-0.5 text-[10px] text-[#64748B]">
                                      {tranche.netReceiveUsd !== null && tranche.estimatedSlippagePct !== null
                                        ? `Est. cash ${formatUsd(tranche.netReceiveUsd)} · ${Math.max(0, tranche.estimatedSlippagePct).toFixed(2)}% cost`
                                        : tranche.grossUsd !== null
                                          ? `Est. ${formatUsd(tranche.grossUsd)}`
                                          : CANT_CHECK_RIGHT_NOW}
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {exitLadder.clipSplit && (
                                <div
                                  data-testid="clip-split-callout"
                                  className="mt-2.5 rounded-lg border border-[#D97706]/30 bg-[#FEF3C7]/60 px-2.5 py-2 text-[11px] text-[#0B1220]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#B45309]">
                                    <span>Cost to sell a lot</span>
                                  </div>
                                  <p className="mt-0.5 text-[11px] leading-[1.45] text-[#475569]">
                                    {exitLadder.clipSplit.clipAdvice}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 2. Safety, Market Depth, Order Flow & Similar Setups */}
                        <div
                          data-testid="market-data-grid"
                          className="grid gap-3 sm:grid-cols-2"
                        >
                          <div
                            data-testid="market-tile-receive"
                            className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3"
                          >
                            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B]">
                              <span>Market Depth</span>
                              <span className="tabular-nums text-[#0B1220]">
                                Pool {formatCompactUsd(liquidityUsd)}
                              </span>
                            </div>
                            <div
                              data-testid="exit-reality-readout"
                              className="tabular-nums mt-1 text-sm font-bold text-[#0B1220]"
                            >
                              {estimatedCashOutUsd !== null && !isOldData
                                ? `${formatWholeUsd(estimatedCashOutUsd)} / ${formatWholeUsd(positionSizeUsd)}`
                                : CANT_CHECK_RIGHT_NOW}
                            </div>
                            <div className="tabular-nums mt-0.5 text-[11px] text-[#64748B]">
                              {audit.exitReality?.available
                                ? `$1k ${slip1k !== null ? `${slip1k.toFixed(2)}%` : '--'} · $5k ${slip5k !== null ? `${slip5k.toFixed(2)}%` : '--'} · $25k ${slip25k !== null ? `${slip25k.toFixed(2)}%` : '--'} cost`
                                : CANT_CHECK_RIGHT_NOW}
                            </div>
                          </div>

                          <div
                            data-testid="market-tile-safety"
                            className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3"
                          >
                            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B]">
                              <span>Safety check</span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  rugCheck?.criticalRiskFlag
                                    ? 'bg-[#FFE4E6] text-[#B91C1C]'
                                    : rugCheck?.insiderRiskFlag
                                      ? 'bg-[#FEF3C7] text-[#B45309]'
                                      : 'bg-[#DCFCE7] text-[#15803D]'
                                }`}
                              >
                                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                {safetyPassFail}
                              </span>
                            </div>
                            <div className="tabular-nums mt-1 text-sm font-bold text-[#0B1220]">
                              {top10Pct !== null ? `Top 10: ${top10Pct.toFixed(1)}%` : 'Top 10: --'}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              {contractWarnings.length > 0
                                ? contractWarnings.join(' · ')
                                : rugCheck?.available
                                  ? 'Supply fixed · Selling enabled'
                                  : 'On-chain holder & pool check'}
                            </div>
                          </div>

                          <div
                            data-testid="market-tile-flow"
                            className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3"
                          >
                            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B]">
                              <span>Order Flow</span>
                              <span className="text-[10px] font-medium text-[#64748B]">
                                5m / 1h buys vs sells
                              </span>
                            </div>
                            <div className="tabular-nums mt-1 text-sm font-bold text-[#0B1220]">
                              {dexFlow?.available && dexFlow.buys5m !== null && dexFlow.sells5m !== null
                                ? `5m ${dexFlow.buys5m} buys · ${dexFlow.sells5m} sells`
                                : dexFlow?.available && dexFlow.buys1h !== null && dexFlow.sells1h !== null
                                  ? `1h ${dexFlow.buys1h} buys · ${dexFlow.sells1h} sells`
                                  : recentTradeTotal > 0
                                    ? `Recent ${recentTradeBuys} buys · ${recentTradeSells} sells`
                                    : `24h Vol ${formatCompactUsd(audit.token?.volume24hUsd ?? audit.primaryPool?.volume24hUsd ?? null)}`}
                            </div>
                            <div className="tabular-nums mt-0.5 text-[11px] text-[#64748B]">
                              {dexFlow?.available && dexFlow.buys1h !== null && dexFlow.sells1h !== null
                                ? `1h ${dexFlow.buys1h} buys · ${dexFlow.sells1h} sells${
                                    dexFlow.buySellRatio1h !== null
                                      ? ` · ${(dexFlow.buySellRatio1h * 100).toFixed(0)}% buys`
                                      : ''
                                  }`
                                : dexFlow?.available && dexFlow.buys24h !== null && dexFlow.sells24h !== null
                                  ? `24h ${dexFlow.buys24h} buys · ${dexFlow.sells24h} sells${
                                      dexFlow.buySellRatio24h !== null
                                        ? ` · ${(dexFlow.buySellRatio24h * 100).toFixed(0)}% buys`
                                        : ''
                                    }`
                                  : recentTradeTotal > 0
                                    ? `Recent fills (${recentTradeTotal} trades)`
                                    : '24h pool volume active'}
                            </div>
                          </div>

                          <div
                            data-testid="market-tile-analogs"
                            className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3"
                          >
                            <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B]">
                              <span>Similar Setups</span>
                              <span className="tabular-nums text-[#0B1220]">
                                {hasReliableCoinHistory && displayedCoinHitRatePct != null
                                  ? `${displayedCoinHitRatePct.toFixed(0)}% hit rate`
                                  : `${analogSampleCount} matches`}
                              </span>
                            </div>
                            <div className="tabular-nums mt-1 text-sm font-bold text-[#0B1220]">
                              {forecast?.analogSummary
                                ? `Median 24h ${formatPct(forecast.analogSummary.medianReturn24hPct)}`
                                : 'Pending 72h candles'}
                            </div>
                            <div className="tabular-nums mt-0.5 text-[11px] text-[#64748B]">
                              {hasReliableCoinHistory
                                ? `${analogDropCount ?? '--'}/${analogSampleCount} dropped 5%+ · ${displayedCoinCorrectSignals}/${evaluatedCoinSignals} coin checks`
                                : analogDropCount !== null
                                  ? `${analogDropCount}/${analogSampleCount} dropped 5%+${
                                      evaluatedCoinSignals > 0
                                        ? ` · ${evaluatedCoinSignals} coin checks`
                                        : ''
                                    }`
                                  : 'Needs 72h+ hourly history'}
                            </div>
                          </div>
                        </div>

                        {/* 3. Technical details (exact probabilities, 3-model breakdown & Blink) */}
                        <div className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD]">
                          <button
                            type="button"
                            data-testid="technical-details-toggle"
                            aria-expanded={technicalDetailsOpen}
                            onClick={() => setTechnicalDetailsOpen((prev) => !prev)}
                            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[11px] font-semibold text-[#64748B] transition-colors hover:bg-[#F1F5F9]/60"
                          >
                            <span>Technical details</span>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-[#64748B] transition-transform ${
                                technicalDetailsOpen ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          {technicalDetailsOpen && (
                            <div
                              data-testid="technical-details-content"
                              className="space-y-3 border-t border-[#E2E8F0] bg-white p-3"
                            >
                              {forecast && (
                                <div
                                  data-testid="model-breakdown"
                                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3 text-[11px] tabular-nums"
                                >
                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#475569]">
                                    <span>
                                      4h 3%+ Dip:{' '}
                                      <strong className="text-[#0B1220]">
                                        {formatExactProbability(forecast.dropProb4hPct)}
                                      </strong>
                                    </span>
                                    <span>
                                      12h 4%+ Dip:{' '}
                                      <strong className="text-[#0B1220]">
                                        {formatExactProbability(forecast.dropProb12hPct)}
                                      </strong>
                                    </span>
                                    <span>
                                      24h 5%+ Dip:{' '}
                                      <strong className="text-[#0B1220]">
                                        {formatExactProbability(forecast.dropProb24hPct)}
                                      </strong>
                                    </span>
                                    <span>
                                      24h 5%+ Rise:{' '}
                                      <strong className="text-[#15803D]">
                                        {formatExactProbability(forecast.upsideProb24hPct)}
                                      </strong>
                                    </span>
                                    {tpZone && (
                                      <span>
                                        Stretch Target:{' '}
                                        <strong className="text-[#15803D]">
                                          {formatUsd(tpZone.tp2Usd)}
                                        </strong>
                                      </span>
                                    )}
                                  </div>

                                  {forecast.modelBreakdown && (
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#E2E8F0] pt-2 text-[#475569]">
                                      <span className="font-semibold text-[#0B1220]">
                                        Chart shape {forecast.modelBreakdown.cnnDrop24hPct.toFixed(1)}%
                                      </span>
                                      <span className="font-semibold text-[#0B1220]">
                                        Market rules {forecast.modelBreakdown.lgbmDrop24hPct.toFixed(1)}%
                                      </span>
                                      <span className="font-semibold text-[#0B1220]">
                                        Past setups {forecast.modelBreakdown.analogDrop24hPct.toFixed(1)}%
                                      </span>
                                      <span className="ml-auto font-semibold text-[#0062CC]">
                                        {forecast.modelBreakdown.agreementCount}/3 agree
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                                <button
                                  type="button"
                                  data-testid="copy-solana-blink-btn"
                                  disabled={isSyncingNewCoin}
                                  onClick={() => void handleCopySolanaBlink()}
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                    blinkCopyStatus === 'failed'
                                      ? 'border-[#DC2626]/30 bg-[#FFE4E6] text-[#B91C1C]'
                                      : 'border-[#DCE5F2] bg-[#FAFBFD] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                                  }`}
                                >
                                  {blinkCopyStatus === 'copied' ? (
                                    <>
                                      <Check className="h-3 w-3 text-[#16A34A]" aria-hidden="true" />
                                      <span>Copied Solana Blink</span>
                                    </>
                                  ) : blinkCopyStatus === 'failed' ? (
                                    <>
                                      <AlertCircle className="h-3 w-3 text-[#B91C1C]" aria-hidden="true" />
                                      <span>Copy failed</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" aria-hidden="true" />
                                      <span>Copy Solana Blink</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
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
