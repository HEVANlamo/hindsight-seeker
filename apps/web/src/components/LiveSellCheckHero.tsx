import {
  AlertCircle,
  AlertTriangle,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { mediaManifest } from '../config/mediaManifest';
import { evaluateContractSafety } from '../lib/contractSafetyAdapter';
import {
  buildJupiterSwapUrl,
  buildSmoothChartPaths,
  computeExitTimingSignal,
  type EnsembleAction,
  extractSolanaMintFromInput,
  formatPlainVerdictLabel,
  interpolateExitSlippagePct,
  SOL_MINT,
  type TokenAuditResponse,
  type TokenSearchItem,
  type TokenSearchResponse,
  USDC_MINT,
} from '../lib/exitSignal';
import {
  COINGECKO_API_URL,
  FEATURED_SOLANA_COINS,
  formatCompactUsd,
  formatPct,
  formatUpdatedTime,
  formatUsd,
} from '../lib/tokens';

const HERO_FEATURED_COINS = FEATURED_SOLANA_COINS.slice(0, 4);
const VIEWBOX_WIDTH = 520;
const VIEWBOX_HEIGHT = 196;
const PLOT_TOP = 20;
const PLOT_BOTTOM = 174;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const PLOT_LEFT = 12;
const PLOT_RIGHT = VIEWBOX_WIDTH - 12;
const FETCH_TIMEOUT_MS = 12_000;
const SELL_MODAL_PRESETS = [100, 500, 1000] as const;

export interface TrackRecordSummary {
  graded24hCount: number;
  winRate24hPct: number | null;
}

export interface LiveSellCheckHeroProps {
  selectedMint?: string;
  onSelectMint?: (mint: string) => void;
  initialPositionUsd?: number | null;
  trackRecordSummary?: TrackRecordSummary | null;
  onOpenTrackRecord?: () => void;
  onAuditLoaded?: (audit: TokenAuditResponse | null) => void;
}

interface TradeGuardQuoteResponse {
  available: boolean;
  allowed: boolean;
  severity: 'SAFE' | 'WARN' | 'BLOCK';
  priceImpactPct: number | null;
  jupiterImpliedPriceUsd: number | null;
  quote: { outAmount?: string } | null;
  reasons: string[];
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

function formatSignedWholePct(val: number): string {
  const rounded = Math.round(val);
  if (rounded === 0) return '0%';
  return rounded > 0 ? `+${rounded}%` : `${rounded}%`;
}

function formatPlainActivityLine(audit: TokenAuditResponse | null): string {
  const dexFlow = audit?.dexFlow;
  let ratio: number | null = null;
  if (dexFlow?.available) {
    if (typeof dexFlow.buySellRatio1h === 'number' && Number.isFinite(dexFlow.buySellRatio1h)) {
      ratio = dexFlow.buySellRatio1h;
    } else if (
      typeof dexFlow.buys1h === 'number' &&
      typeof dexFlow.sells1h === 'number' &&
      dexFlow.buys1h + dexFlow.sells1h > 0
    ) {
      ratio = dexFlow.buys1h / (dexFlow.buys1h + dexFlow.sells1h);
    }
  }

  if (ratio === null && audit?.recentTrades?.available && audit.recentTrades.trades.length > 0) {
    const buys = audit.recentTrades.trades.filter((t) => t.kind === 'buy').length;
    const sells = audit.recentTrades.trades.filter((t) => t.kind === 'sell').length;
    if (buys + sells > 0) {
      ratio = buys / (buys + sells);
    }
  }

  if (ratio === null) {
    return 'Last hour: live trading activity unavailable';
  }
  if (ratio >= 0.55) {
    return 'Last hour: more buyers than sellers';
  }
  if (ratio <= 0.45) {
    return 'Last hour: more sellers than buyers';
  }
  return 'Last hour: balanced buying and selling';
}

function computeAmountAtomic(usdAmount: number, spotPriceUsd: number, decimals: number): string {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0 || !Number.isFinite(spotPriceUsd) || spotPriceUsd <= 0) {
    return '1000000';
  }
  const safeDecimals = Math.min(12, Math.max(0, Math.floor(decimals)));
  const tokenFloat = usdAmount / spotPriceUsd;
  const scaled = Math.max(1, Math.round(tokenFloat * 10 ** Math.min(safeDecimals, 6)));
  const extraScale = safeDecimals > 6 ? 10n ** BigInt(safeDecimals - 6) : 1n;
  return (BigInt(scaled) * extraScale).toString();
}

function formatTokenQty(usdAmount: number, spotPriceUsd: number): string {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0 || !Number.isFinite(spotPriceUsd) || spotPriceUsd <= 0) {
    return '0';
  }
  const qty = usdAmount / spotPriceUsd;
  if (qty >= 10_000) {
    return Math.round(qty).toLocaleString('en-US');
  }
  if (qty >= 1) {
    return qty.toLocaleString('en-US', { maximumFractionDigits: 3 });
  }
  return qty.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export function LiveSellCheckHero({
  selectedMint: controlledMint,
  onSelectMint,
  initialPositionUsd,
  trackRecordSummary,
  onOpenTrackRecord,
  onAuditLoaded,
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

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<TokenSearchItem[]>([]);
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  const [sellModalOpen, setSellModalOpen] = useState<boolean>(false);
  const [sellAmountUsdInput, setSellAmountUsdInput] = useState<string>(() =>
    typeof initialPositionUsd === 'number' && Number.isFinite(initialPositionUsd) && initialPositionUsd > 0
      ? String(Math.round(initialPositionUsd * 100) / 100)
      : '100',
  );
  const [guardLoading, setGuardLoading] = useState<boolean>(false);
  const [guardResult, setGuardResult] = useState<TradeGuardQuoteResponse | null>(null);
  const [guardError, setGuardError] = useState<boolean>(false);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const guardSeqRef = useRef<number>(0);

  useEffect(() => {
    if (
      typeof initialPositionUsd === 'number' &&
      Number.isFinite(initialPositionUsd) &&
      initialPositionUsd > 0
    ) {
      setSellAmountUsdInput(String(Math.round(initialPositionUsd * 100) / 100));
    }
  }, [initialPositionUsd]);

  useEffect(() => {
    setSellModalOpen(false);
    setGuardResult(null);
    setGuardError(false);
  }, [selectedMint]);

  useEffect(() => {
    if (!sellModalOpen) return;
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSellModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [sellModalOpen]);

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
          onAuditLoaded?.(payload);
        } else {
          setAudit(null);
          onAuditLoaded?.(null);
          setError('Not tradable right now');
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (timedOut) {
            setAudit(null);
            onAuditLoaded?.(null);
            setError('Network temporarily unavailable');
          }
          return;
        }
        setAudit(null);
        onAuditLoaded?.(null);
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
  }, [selectedMint, reloadNonce, onAuditLoaded]);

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
    const slFloor = slZone ? Math.max(spotPrice * 0.65, slZone.slUsd * 0.97) : spotPrice * 0.88;
    const tpCeil = tpZone ? Math.min(spotPrice * 1.65, tpZone.tp2Usd * 1.04) : spotPrice * 1.25;
    const computedMin = Math.min(low * 0.985, spotPrice * 0.88, slFloor);
    const computedMax = Math.max(high * 1.015, spotPrice * 1.25, tpCeil);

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

  const isSyncingNewCoin = loading && audit !== null && audit.mint !== selectedMint;
  const isOldData = isOldAuditData(audit);

  const change24h = audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null;

  const contractSafety = useMemo(
    () =>
      evaluateContractSafety({
        mint: audit?.mint ?? selectedMint,
        rugCheck: audit?.rugCheck,
        liquidityUsd: audit?.primaryPool?.reserveUsd ?? null,
        crossPoolLiquidityUsd: audit?.dexFlow?.crossPoolLiquidityUsd ?? null,
        safetyCapApplied: forecast?.safetyCapApplied,
        safetyCapReason: forecast?.safetyCapReason,
      }),
    [audit, selectedMint, forecast?.safetyCapApplied, forecast?.safetyCapReason],
  );

  const fallbackAction: EnsembleAction =
    signal.verdict === 'TAKE_PROFIT_ZONE' || signal.verdict === 'THIN_LIQUIDITY_EXIT'
      ? 'SCALE_OUT'
      : signal.verdict === 'HOLD_NEAR_DIP'
        ? 'HOLD'
        : 'WAIT_NO_EDGE';

  const resolvedAction = forecast?.action ?? fallbackAction;
  const eStyle = ensembleActionStyle(
    contractSafety.criticalHazard ? 'STOP_LOSS_RISK' : resolvedAction,
  );
  const verdictText = formatPlainVerdictLabel(resolvedAction, {
    safetyCapApplied: forecast?.safetyCapApplied,
    criticalRiskFlag: contractSafety.criticalHazard,
  });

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

  const displayedSymbol = audit?.token?.symbol ?? selectedCoin.symbol;

  const analogSummary = forecast?.analogSummary ?? null;
  const setupsLine = useMemo(() => {
    if (!analogSummary) {
      return 'Need at least 48h of price history to match similar past Solana setups.';
    }
    const sampleCount = analogSummary.sampleCount;
    const dropCount =
      typeof analogSummary.dropCount === 'number' && Number.isFinite(analogSummary.dropCount)
        ? analogSummary.dropCount
        : Math.round((analogSummary.dropRatePct / 100) * sampleCount);
    const upsideCount =
      typeof analogSummary.upsideCount === 'number' && Number.isFinite(analogSummary.upsideCount)
        ? analogSummary.upsideCount
        : Math.round(
            ((analogSummary.upsideRatePct ?? forecast?.upsideProb24hPct ?? 0) / 100) * sampleCount,
          );
    const lowStr = formatSignedWholePct(analogSummary.p25Return24hPct);
    const highStr = formatSignedWholePct(analogSummary.p75Return24hPct);
    return `In ${sampleCount} similar past Solana setups, ${dropCount} dropped 5%+ and ${upsideCount} rose 5%+ within 24h (typical 24h move: ${lowStr} to ${highStr}).`;
  }, [analogSummary, forecast?.upsideProb24hPct]);

  const tpDisplayUsd = tpZone ? tpZone.tp1Usd : signal.suggestedTakeProfitUsd;
  const slDisplayUsd = slZone ? slZone.slUsd : signal.suggestedStopAlertUsd;
  const tpPctDisplay = useMemo(() => {
    if (tpZone && Number.isFinite(tpZone.tp1Pct)) return Math.round(tpZone.tp1Pct);
    if (tpDisplayUsd && spotPrice && spotPrice > 0) {
      return Math.max(1, Math.round(((tpDisplayUsd - spotPrice) / spotPrice) * 100));
    }
    return 8;
  }, [tpZone, tpDisplayUsd, spotPrice]);
  const slPctDisplay = useMemo(() => {
    if (slZone && Number.isFinite(slZone.slPct)) return Math.round(slZone.slPct);
    if (slDisplayUsd && spotPrice && spotPrice > 0) {
      return Math.max(1, Math.round(((spotPrice - slDisplayUsd) / spotPrice) * 100));
    }
    return 6;
  }, [slZone, slDisplayUsd, spotPrice]);

  const levelsLine = useMemo(() => {
    if (isOldData || tpDisplayUsd == null || slDisplayUsd == null) {
      return 'Optional reference levels are paused while refreshing live prices.';
    }
    return `Optional levels from recent swings: Profit zone ~${formatUsd(tpDisplayUsd)} (+${tpPctDisplay}%) · Safety floor ~${formatUsd(slDisplayUsd)} (-${slPctDisplay}%) — reference levels, not a command to sell now.`;
  }, [isOldData, tpDisplayUsd, slDisplayUsd, tpPctDisplay, slPctDisplay]);

  const activityLine = useMemo(() => {
    const base = formatPlainActivityLine(audit);
    if (contractSafety.warnings.length > 0) {
      return `${base} · ${contractSafety.warnings.join(' · ')}`;
    }
    return base;
  }, [audit, contractSafety.warnings]);

  const liveProofLabel = useMemo(() => {
    if (
      trackRecordSummary &&
      trackRecordSummary.graded24hCount >= 10 &&
      trackRecordSummary.winRate24hPct != null
    ) {
      return `Live Proof: ${Math.round(trackRecordSummary.winRate24hPct)}% right across ${trackRecordSummary.graded24hCount} checked 24h calls · View history →`;
    }
    if (trackRecordSummary && trackRecordSummary.graded24hCount > 0) {
      return `Live Proof: ${trackRecordSummary.graded24hCount} checked 24h calls · View history →`;
    }
    return 'Live Proof: View checked call history →';
  }, [trackRecordSummary]);

  const showPublicApkLink =
    mediaManifest.apkDownloadUrl.trim().length > 0 &&
    !mediaManifest.apkDownloadUrl.includes('github.com/HEVANlamo/hindsight-seeker');

  const swapUrl = buildJupiterSwapUrl(selectedMint);

  const sellAmountUsd = useMemo(() => {
    const parsed = Number(sellAmountUsdInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [sellAmountUsdInput]);

  useEffect(() => {
    if (!sellModalOpen || !audit || !spotPrice || sellAmountUsd <= 0) {
      setGuardLoading(false);
      setGuardResult(null);
      setGuardError(false);
      return;
    }

    const controller = new AbortController();
    const seq = ++guardSeqRef.current;
    const outputMint = selectedMint === USDC_MINT ? SOL_MINT : USDC_MINT;
    const decimals = audit.token?.decimals ?? (selectedMint === USDC_MINT ? 6 : 9);
    const amountAtomic = computeAmountAtomic(sellAmountUsd, spotPrice, decimals);

    setGuardLoading(true);
    setGuardError(false);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/trade/guard', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            inputMint: selectedMint,
            outputMint,
            amountAtomic,
          }),
        });
        if (seq !== guardSeqRef.current) return;
        if (!res.ok) {
          setGuardResult(null);
          setGuardError(true);
          return;
        }
        const payload = (await res.json()) as TradeGuardQuoteResponse;
        if (seq !== guardSeqRef.current) return;
        setGuardResult(payload);
      } catch (err) {
        if (seq !== guardSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setGuardResult(null);
        setGuardError(true);
      } finally {
        if (seq === guardSeqRef.current) {
          setGuardLoading(false);
        }
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sellModalOpen, audit, spotPrice, sellAmountUsd, selectedMint]);

  const estimatedSellProceedsUsd = useMemo(() => {
    if (sellAmountUsd <= 0 || !spotPrice) return null;
    const outputMint = selectedMint === USDC_MINT ? SOL_MINT : USDC_MINT;
    if (guardResult?.available && guardResult.quote?.outAmount) {
      const outNum = Number(guardResult.quote.outAmount);
      if (Number.isFinite(outNum) && outNum > 0) {
        if (outputMint === USDC_MINT) {
          return outNum / 1e6;
        }
        const solPrice = audit?.marketRegime?.solPriceUsd ?? 100;
        return (outNum / 1e9) * solPrice;
      }
    }
    if (
      guardResult?.available &&
      typeof guardResult.jupiterImpliedPriceUsd === 'number' &&
      Number.isFinite(guardResult.jupiterImpliedPriceUsd) &&
      guardResult.jupiterImpliedPriceUsd > 0
    ) {
      return (sellAmountUsd / spotPrice) * guardResult.jupiterImpliedPriceUsd;
    }
    const fallbackSlip = interpolateExitSlippagePct(sellAmountUsd, audit?.exitReality);
    if (fallbackSlip !== null) {
      return Math.max(0, sellAmountUsd * (1 - Math.max(0, fallbackSlip) / 100));
    }
    return null;
  }, [sellAmountUsd, spotPrice, selectedMint, guardResult, audit]);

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
            Plain-English sell timing, historical setup proof, and token safety checks.
          </p>

          <div className="mt-5">
            <button
              type="button"
              data-testid="hero-live-proof-link"
              onClick={() => onOpenTrackRecord?.()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-left text-xs font-semibold text-[#0062CC] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
            >
              <span>{liveProofLabel}</span>
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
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

        {/* Right column: Proof-First Decision Card */}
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
                  <div className="h-7 w-44 animate-pulse rounded-full bg-[#E6ECF5]" />
                </div>
                <div className="mt-5 h-24 w-full animate-pulse rounded-xl bg-[#E6ECF5]/80" />
                <div className="mt-4 h-[196px] w-full animate-pulse rounded-xl bg-[#E6ECF5]/75" />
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
                {/* Decision Header: Coin & Price left + Plain Verdict Pill right */}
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

                  <span
                    data-testid={forecast ? 'ensemble-action-pill' : 'exit-verdict-badge'}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold ${eStyle.bg} ${eStyle.text} ${eStyle.border}`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${eStyle.dot}`} aria-hidden="true" />
                    <span>{verdictText}</span>
                  </span>
                </div>

                {/* Separate red safety warning banner (ONLY when genuine hazards fire) */}
                {contractSafety.warnings.length > 0 && (
                  <div
                    data-testid="safety-cap-banner"
                    className="mt-3 flex items-start gap-2 rounded-xl border border-[#DC2626]/30 bg-[#FFE4E6]/80 px-3 py-2 text-xs font-semibold text-[#B91C1C]"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{contractSafety.warnings.join(' · ')}</span>
                  </div>
                )}

                {/* Crisp 3-Line "Why this call?" Proof Block */}
                <div
                  data-testid="why-this-call"
                  className="mt-4 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3.5"
                >
                  <div className="text-xs font-bold text-[#0B1220]">Why this call?</div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-[1.55] text-[#334155]">
                    <li data-testid="why-line-setups">{setupsLine}</li>
                    <li data-testid="why-line-levels">{levelsLine}</li>
                    <li data-testid="why-line-activity">{activityLine}</li>
                  </ul>
                </div>

                {/* Clean 24h Price Context Chart (reference zones only, no command pills) */}
                <div className="mt-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 pb-1 text-[11px] font-medium text-[#64748B]">
                    <span>24h Price &amp; Reference Zones</span>
                    {!isOldData && (
                      <span className="tabular-nums">
                        Range {formatUsd(signal.low24hUsd)} – {formatUsd(signal.high24hUsd)}
                      </span>
                    )}
                  </div>

                  <svg
                    viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
                    className="h-[184px] w-full select-none sm:h-[196px]"
                    aria-label={`${displayedSymbol} 24-hour price curve`}
                  >
                    <defs>
                      <linearGradient id="hindsightCurveFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#007AFF" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="#007AFF" stopOpacity="0.01" />
                      </linearGradient>
                      <linearGradient id="hindsightTpBand" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16A34A" stopOpacity="0.16" />
                        <stop offset="100%" stopColor="#16A34A" stopOpacity="0.06" />
                      </linearGradient>
                      <linearGradient id="hindsightSlBand" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#DC2626" stopOpacity="0.08" />
                        <stop offset="100%" stopColor="#DC2626" stopOpacity="0.16" />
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
                          Profit zone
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
                        24h price history unavailable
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
                  </svg>
                </div>

                {/* Primary CTA Row: ONE clear working Sell button + Check a Wallet */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
                  <a
                    href="#portfolio-triage"
                    onClick={(e) => {
                      e.preventDefault();
                      const el = document.querySelector('#portfolio-triage');
                      if (el && typeof el.scrollIntoView === 'function') {
                        el.scrollIntoView({ behavior: 'smooth' });
                      }
                    }}
                    className="inline-flex items-center justify-center rounded-full border border-[#DCE5F2] bg-white px-4 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#CBD5E1]"
                  >
                    Check a Wallet
                  </a>

                  <button
                    type="button"
                    data-testid="cash-out-cta"
                    disabled={isSyncingNewCoin}
                    onClick={() => setSellModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0062CC] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>Sell</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Lightweight Working Web Sell Modal */}
      {sellModalOpen && audit && spotPrice !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSellModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="web-sell-modal-title"
            data-testid="web-sell-modal"
            className="w-full max-w-md rounded-3xl border border-[#DCE5F2] bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="web-sell-modal-title"
                  className="font-[family-name:var(--font-display)] text-lg font-extrabold text-[#0B1220]"
                >
                  Sell {displayedSymbol}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Enter how much to sell, check your estimated proceeds, then confirm in Jupiter.
                </p>
              </div>
              <button
                type="button"
                data-testid="sell-modal-close"
                aria-label="Close sell dialog"
                onClick={() => setSellModalOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:text-[#0B1220]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4">
              <label
                htmlFor="sell-modal-amount-input"
                className="block text-xs font-semibold text-[#0B1220]"
              >
                Amount to sell (USD)
              </label>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {SELL_MODAL_PRESETS.map((presetUsd) => {
                  const active = Math.abs(sellAmountUsd - presetUsd) < 0.01;
                  return (
                    <button
                      key={presetUsd}
                      type="button"
                      onClick={() => setSellAmountUsdInput(String(presetUsd))}
                      className={`tabular-nums rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#0B1220] text-white'
                          : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                      }`}
                    >
                      ${presetUsd.toLocaleString('en-US')}
                    </button>
                  );
                })}
                {typeof initialPositionUsd === 'number' &&
                  Number.isFinite(initialPositionUsd) &&
                  initialPositionUsd > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSellAmountUsdInput(String(Math.round(initialPositionUsd * 100) / 100))
                      }
                      className="tabular-nums rounded-full border border-[#007AFF]/30 bg-[#E0F2FE] px-3 py-1 text-xs font-semibold text-[#0062CC]"
                    >
                      Holding ({formatUsd(initialPositionUsd)})
                    </button>
                  )}
              </div>

              <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-[#DCE5F2] bg-[#FAFBFD] px-3 py-2 focus-within:border-[#007AFF] focus-within:bg-white">
                <span className="text-sm font-bold text-[#64748B]">$</span>
                <input
                  id="sell-modal-amount-input"
                  data-testid="sell-modal-amount-input"
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="any"
                  value={sellAmountUsdInput}
                  onChange={(e) => setSellAmountUsdInput(e.target.value)}
                  className="tabular-nums w-full bg-transparent text-sm font-bold text-[#0B1220] focus:outline-none"
                />
                <span className="shrink-0 tabular-nums text-xs font-medium text-[#64748B]">
                  ≈ {formatTokenQty(sellAmountUsd, spotPrice)} {displayedSymbol}
                </span>
              </div>
            </div>

            <div
              data-testid="sell-modal-quote"
              className="mt-4 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3.5"
            >
              <div className="text-[11px] font-semibold text-[#64748B]">
                Estimated net proceeds
              </div>
              <div className="mt-1 tabular-nums text-xl font-extrabold text-[#0B1220]">
                {guardLoading
                  ? 'Checking live quote...'
                  : estimatedSellProceedsUsd !== null
                    ? `~${formatUsd(estimatedSellProceedsUsd)}`
                    : 'Live quote unavailable'}
              </div>
              {guardError && estimatedSellProceedsUsd === null && (
                <p className="mt-1 text-xs text-[#64748B]">
                  Jupiter will calculate exact proceeds before you approve the swap.
                </p>
              )}
            </div>

            {(contractSafety.warnings.length > 0 ||
              guardResult?.severity === 'WARN' ||
              guardResult?.severity === 'BLOCK') && (
              <div className="mt-3 rounded-xl border border-[#D97706]/30 bg-[#FEF3C7]/60 px-3 py-2 text-xs font-medium text-[#92400E]">
                {contractSafety.warnings.length > 0
                  ? contractSafety.warnings.join(' · ')
                  : guardResult?.reasons?.[0] || 'Quote differs from reference price — double-check proceeds in Jupiter before signing.'}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2">
              <a
                data-testid="sell-modal-jupiter-link"
                href={swapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#0062CC]"
              >
                <span>Open directly in Jupiter ↗</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
