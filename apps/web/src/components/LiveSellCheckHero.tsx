import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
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
import { evaluateContractSafety } from '../lib/contractSafetyAdapter';
import {
  buildJupiterTradeUrl,
  buildShareMintUrl,
  extractSolanaMintFromInput,
  interpolateExitSlippagePct,
  SOL_MINT,
  type TokenAuditResponse,
  type TokenSearchItem,
  type TokenSearchResponse,
  USDC_MINT,
} from '../lib/exitSignal';
import type { ShareCardData } from '../lib/shareCardExport';
import {
  FEATURED_SOLANA_COINS,
  formatCompactUsd,
  formatPct,
  formatUpdatedTime,
  formatUsd,
} from '../lib/tokens';
import {
  buildOpportunityFromAudit,
  deriveTradingIntelligence,
  formatTradingCostSummary,
  type OpportunitiesResponse,
  type OpportunityItem,
  sortOpportunities,
  VERDICT_META,
} from '../lib/tradingIntelligenceAdapter';
import { InteractiveOhlcvChart } from './InteractiveOhlcvChart';
import { OpportunitiesDrawer } from './OpportunitiesDrawer';
import { ShareCardModal } from './ShareCardModal';
import { TechnicalDetailsDrawer } from './TechnicalDetailsDrawer';
import { ThreePillarBreakdownCard } from './ThreePillarBreakdownCard';

const HERO_FEATURED_COINS = FEATURED_SOLANA_COINS.slice(0, 4);
const FETCH_TIMEOUT_MS = 12_000;
const TRADE_MODAL_PRESETS = [100, 500, 1000] as const;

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

function shortenAddress(addr: string): string {
  const trimmed = addr.trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function computeAmountAtomic(usdAmount: number, unitPriceUsd: number, decimals: number): string {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0 || !Number.isFinite(unitPriceUsd) || unitPriceUsd <= 0) {
    return '1000000';
  }
  const safeDecimals = Math.min(12, Math.max(0, Math.floor(decimals)));
  const tokenFloat = usdAmount / unitPriceUsd;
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

function formatRawTokenUnits(rawOutAmount: string | undefined, decimals: number): number | null {
  if (!rawOutAmount) return null;
  const num = Number(rawOutAmount);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num / 10 ** Math.max(0, Math.min(12, Math.floor(decimals)));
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
  const [loadedAuditsByMint, setLoadedAuditsByMint] = useState<Record<string, TokenAuditResponse>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [opportunitiesLoading, setOpportunitiesLoading] = useState<boolean>(false);
  const [opportunitiesOpen, setOpportunitiesOpen] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<TokenSearchItem[]>([]);
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  const [tradeModalOpen, setTradeModalOpen] = useState<boolean>(false);
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('sell');
  const [tradeAmountUsdInput, setTradeAmountUsdInput] = useState<string>(() =>
    typeof initialPositionUsd === 'number' && Number.isFinite(initialPositionUsd) && initialPositionUsd > 0
      ? String(Math.round(initialPositionUsd * 100) / 100)
      : '100',
  );
  const [guardLoading, setGuardLoading] = useState<boolean>(false);
  const [guardResult, setGuardResult] = useState<TradeGuardQuoteResponse | null>(null);
  const [guardError, setGuardError] = useState<boolean>(false);

  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [linkCopyStatus, setLinkCopyStatus] = useState<'idle' | 'copied'>('idle');
  const [techDetailsOpen, setTechDetailsOpen] = useState<boolean>(false);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const guardSeqRef = useRef<number>(0);
  const techDetailsContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (
      typeof initialPositionUsd === 'number' &&
      Number.isFinite(initialPositionUsd) &&
      initialPositionUsd > 0
    ) {
      setTradeAmountUsdInput(String(Math.round(initialPositionUsd * 100) / 100));
    }
  }, [initialPositionUsd]);

  useEffect(() => {
    setTradeModalOpen(false);
    setShareModalOpen(false);
    setTechDetailsOpen(false);
    setGuardResult(null);
    setGuardError(false);
  }, [selectedMint]);

  useEffect(() => {
    if (!tradeModalOpen) return;
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTradeModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [tradeModalOpen]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Non-blocking opportunities fetch with graceful fallback to loaded session audits
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadOpportunities() {
      setOpportunitiesLoading(true);
      try {
        const res = await fetch('/api/opportunities', {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!res.ok) return;
        const readable = typeof res.clone === 'function' ? res.clone() : res;
        const payload = (await readable.json()) as Partial<OpportunitiesResponse>;
        if (!active || !Array.isArray(payload.items)) return;
        const normalizedItems: OpportunityItem[] = payload.items.map((raw) => {
          const rec = raw as OpportunityItem & { rewardRiskRatio?: number | null };
          return {
            ...rec,
            rewardVsRiskRatio:
              typeof rec.rewardVsRiskRatio === 'number'
                ? rec.rewardVsRiskRatio
                : typeof rec.rewardRiskRatio === 'number'
                  ? rec.rewardRiskRatio
                  : null,
          };
        });
        setOpportunities(normalizedItems);
      } catch {
        // Fallback derives from loadedAuditsByMint below
      } finally {
        if (active) {
          setOpportunitiesLoading(false);
        }
      }
    }

    void loadOpportunities();
    return () => {
      active = false;
      controller.abort();
    };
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
        const readable = typeof response.clone === 'function' ? response.clone() : response;
        const payload = (await readable.json()) as TokenAuditResponse;
        if (!active) return;
        const liveSpot =
          payload.token?.priceUsd ??
          payload.primaryPool?.priceUsd ??
          payload.ohlcvHourly?.candles?.[payload.ohlcvHourly.candles.length - 1]?.close ??
          null;
        if (liveSpot && Number.isFinite(liveSpot) && liveSpot > 0) {
          setAudit(payload);
          setLoadedAuditsByMint((prev) => ({ ...prev, [payload.mint]: payload }));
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

  const spotPrice = useMemo(() => {
    const candles = audit?.ohlcvHourly?.candles ?? [];
    const candidate =
      audit?.token?.priceUsd ??
      audit?.primaryPool?.priceUsd ??
      candles[candles.length - 1]?.close ??
      null;
    return candidate !== null && Number.isFinite(candidate) && candidate > 0 ? candidate : null;
  }, [audit]);

  const isSyncingNewCoin = loading && audit !== null && audit.mint !== selectedMint;
  const isOldData = isOldAuditData(audit);
  const change24h = audit?.token?.priceChange24hPct ?? audit?.primaryPool?.priceChange24hPct ?? null;

  const intelligence = useMemo(
    () => deriveTradingIntelligence(audit, { isOldData }),
    [audit, isOldData],
  );

  const contractSafety = useMemo(
    () =>
      evaluateContractSafety({
        mint: audit?.mint ?? selectedMint,
        rugCheck: audit?.rugCheck,
        liquidityUsd: audit?.primaryPool?.reserveUsd ?? null,
        crossPoolLiquidityUsd: audit?.dexFlow?.crossPoolLiquidityUsd ?? null,
        safetyCapApplied: audit?.ensembleForecast?.safetyCapApplied,
        safetyCapReason: audit?.ensembleForecast?.safetyCapReason,
      }),
    [audit, selectedMint],
  );

  const mergedOpportunities = useMemo(() => {
    const byMint = new Map<string, OpportunityItem>();
    for (const item of opportunities) {
      byMint.set(item.mint, item);
    }
    for (const cachedAudit of Object.values(loadedAuditsByMint)) {
      const derived = buildOpportunityFromAudit(cachedAudit);
      if (!byMint.has(cachedAudit.mint)) {
        byMint.set(cachedAudit.mint, derived);
      }
    }
    if (audit && spotPrice !== null) {
      byMint.set(audit.mint, buildOpportunityFromAudit(audit));
    }
    return sortOpportunities(Array.from(byMint.values()));
  }, [opportunities, loadedAuditsByMint, audit, spotPrice]);

  const verdictDotByMint = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of mergedOpportunities) {
      map.set(item.mint, VERDICT_META[item.verdict].dot);
    }
    return map;
  }, [mergedOpportunities]);

  const displayedSymbol = audit?.token?.symbol ?? selectedCoin.symbol;
  const displayedName = audit?.token?.name ?? selectedCoin.name;
  const verdictMeta = VERDICT_META[intelligence.verdict];

  const liveProofLabel = useMemo(() => {
    if (
      trackRecordSummary &&
      trackRecordSummary.graded24hCount >= 10 &&
      trackRecordSummary.winRate24hPct != null
    ) {
      return `Verified Track Record: ${Math.round(trackRecordSummary.winRate24hPct)}% right across ${trackRecordSummary.graded24hCount} checked 24h calls →`;
    }
    if (trackRecordSummary && trackRecordSummary.graded24hCount > 0) {
      return `Verified Track Record: ${trackRecordSummary.graded24hCount} checked 24h calls →`;
    }
    return 'Verified Track Record: View checked call history →';
  }, [trackRecordSummary]);

  const tradeAmountUsd = useMemo(() => {
    const parsed = Number(tradeAmountUsdInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [tradeAmountUsdInput]);

  useEffect(() => {
    if (!tradeModalOpen || !audit || !spotPrice || tradeAmountUsd <= 0) {
      setGuardLoading(false);
      setGuardResult(null);
      setGuardError(false);
      return;
    }

    const controller = new AbortController();
    const seq = ++guardSeqRef.current;
    const counterpartMint = selectedMint === USDC_MINT ? SOL_MINT : USDC_MINT;
    const tokenDecimals = audit.token?.decimals ?? (selectedMint === USDC_MINT ? 6 : 9);
    const solPrice = audit.marketRegime?.solPriceUsd ?? (selectedMint === SOL_MINT ? spotPrice : 100);

    const inputMint = tradeSide === 'buy' ? counterpartMint : selectedMint;
    const outputMint = tradeSide === 'buy' ? selectedMint : counterpartMint;
    const amountAtomic =
      tradeSide === 'buy'
        ? inputMint === USDC_MINT
          ? computeAmountAtomic(tradeAmountUsd, 1, 6)
          : computeAmountAtomic(tradeAmountUsd, solPrice, 9)
        : computeAmountAtomic(tradeAmountUsd, spotPrice, tokenDecimals);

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
            inputMint,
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
  }, [tradeModalOpen, tradeSide, audit, spotPrice, tradeAmountUsd, selectedMint]);

  const modalEstimate = useMemo(() => {
    if (tradeAmountUsd <= 0 || !spotPrice) {
      return { primaryText: '--', costUsd: null as number | null, costPct: null as number | null };
    }
    const tokenDecimals = audit?.token?.decimals ?? (selectedMint === USDC_MINT ? 6 : 9);
    const counterpartMint = selectedMint === USDC_MINT ? SOL_MINT : USDC_MINT;
    const solPrice = audit?.marketRegime?.solPriceUsd ?? (selectedMint === SOL_MINT ? spotPrice : 100);

    let estCostPct: number | null =
      typeof guardResult?.priceImpactPct === 'number' && Number.isFinite(guardResult.priceImpactPct)
        ? Math.max(0, guardResult.priceImpactPct)
        : interpolateExitSlippagePct(tradeAmountUsd, audit?.exitReality);

    if (tradeSide === 'buy') {
      let outTokens: number | null = null;
      if (guardResult?.available && guardResult.quote?.outAmount) {
        outTokens = formatRawTokenUnits(guardResult.quote.outAmount, tokenDecimals);
      }
      if (outTokens === null) {
        const slipFactor = estCostPct !== null ? Math.max(0.1, 1 - estCostPct / 100) : 1;
        outTokens = (tradeAmountUsd / spotPrice) * slipFactor;
      }
      const qtyStr =
        outTokens >= 10_000
          ? Math.round(outTokens).toLocaleString('en-US')
          : outTokens >= 1
            ? outTokens.toLocaleString('en-US', { maximumFractionDigits: 3 })
            : outTokens.toLocaleString('en-US', { maximumFractionDigits: 6 });

      const costUsd = estCostPct !== null ? (tradeAmountUsd * estCostPct) / 100 : null;
      return {
        primaryText: `~${qtyStr} ${displayedSymbol}`,
        costUsd,
        costPct: estCostPct,
      };
    }

    let proceedsUsd: number | null = null;
    if (guardResult?.available && guardResult.quote?.outAmount) {
      const outNum = Number(guardResult.quote.outAmount);
      if (Number.isFinite(outNum) && outNum > 0) {
        proceedsUsd =
          counterpartMint === USDC_MINT ? outNum / 1e6 : (outNum / 1e9) * solPrice;
      }
    }
    if (
      proceedsUsd === null &&
      guardResult?.available &&
      typeof guardResult.jupiterImpliedPriceUsd === 'number' &&
      Number.isFinite(guardResult.jupiterImpliedPriceUsd) &&
      guardResult.jupiterImpliedPriceUsd > 0
    ) {
      proceedsUsd = (tradeAmountUsd / spotPrice) * guardResult.jupiterImpliedPriceUsd;
    }
    if (proceedsUsd === null && estCostPct !== null) {
      proceedsUsd = Math.max(0, tradeAmountUsd * (1 - estCostPct / 100));
    }

    if (proceedsUsd !== null && estCostPct === null) {
      estCostPct = Math.max(0, ((tradeAmountUsd - proceedsUsd) / tradeAmountUsd) * 100);
    }
    const costUsd =
      proceedsUsd !== null
        ? Math.max(0, tradeAmountUsd - proceedsUsd)
        : estCostPct !== null
          ? (tradeAmountUsd * estCostPct) / 100
          : null;

    return {
      primaryText: proceedsUsd !== null ? `~${formatUsd(proceedsUsd)}` : 'Live quote unavailable',
      costUsd,
      costPct: estCostPct,
    };
  }, [tradeAmountUsd, spotPrice, audit, selectedMint, guardResult, tradeSide, displayedSymbol]);

  const modalHighCostWarning =
    (modalEstimate.costPct !== null && modalEstimate.costPct > 3) ||
    guardResult?.severity === 'BLOCK';

  const openTradeModal = () => {
    setTradeSide(intelligence.primaryActionSide === 'sell' ? 'sell' : 'buy');
    setTradeModalOpen(true);
  };

  const handleCopyShareUrl = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(buildShareMintUrl(selectedMint));
      setLinkCopyStatus('copied');
      window.setTimeout(() => setLinkCopyStatus('idle'), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const shareCardData: ShareCardData | null = useMemo(() => {
    if (!audit || spotPrice === null) return null;
    return {
      mint: audit.mint,
      symbol: displayedSymbol,
      name: displayedName,
      imageUrl: audit.token?.imageUrl ?? null,
      priceUsd: spotPrice,
      priceChange24hPct: change24h,
      verdict: intelligence.verdict,
      verdictLabel: intelligence.verdictLabel,
      confidencePct: intelligence.confidencePct,
      keyLevels: intelligence.keyLevels,
      thesis: intelligence.whyThisCall.thesis,
      candles: audit.ohlcvHourly?.candles ?? [],
      fetchedAt: audit.fetchedAt,
      isOldData,
      shareUrl: buildShareMintUrl(selectedMint),
    };
  }, [audit, spotPrice, displayedSymbol, displayedName, change24h, intelligence, isOldData, selectedMint]);

  const swapUrl = buildJupiterTradeUrl(selectedMint, tradeSide);

  return (
    <section
      id="live-sell-check"
      className="sunlit-ambient-hero scroll-mt-16 border-b border-[#E2E8F0] pb-12 pt-6 sm:pb-16 sm:pt-8"
    >
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        {/* Compact Header Strip: ONE Verified Track Record proof pill */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="hero-live-proof-link"
            onClick={() => onOpenTrackRecord?.()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-left text-xs font-semibold text-[#0062CC] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
          >
            <span>{liveProofLabel}</span>
          </button>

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
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#64748B] transition-colors hover:text-[#0B1220]"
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

        {/* Full-Prominence Trading Intelligence Card */}
        <div
          className="sunlit-glass-instrument rounded-[24px] p-4 sm:p-6"
          aria-label="Live Solana trading intelligence"
        >
          {/* Coin Bar: Top Opportunities pill + Live verdict dots on coin tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="top-opportunities-pill"
                onClick={() => setOpportunitiesOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#007AFF]/35 bg-[#E0F2FE] px-3 py-1.5 text-xs font-bold text-[#0062CC] transition-colors hover:bg-[#BAE6FD]"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Top Opportunities</span>
              </button>

              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Select Solana coin">
                {HERO_FEATURED_COINS.map((coin) => {
                  const active = coin.mint === selectedMint;
                  const dotClass = verdictDotByMint.get(coin.mint);
                  return (
                    <button
                      key={coin.mint}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectMint(coin.mint)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#0B1220] text-white'
                          : 'border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B1220]'
                      }`}
                    >
                      {dotClass && (
                        <span
                          data-testid={`coin-tab-dot-${coin.symbol}`}
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
                          aria-hidden="true"
                        />
                      )}
                      <span>{coin.symbol}</span>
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
            </div>
          </div>

          {/* Search any coin or paste an address/link */}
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
                placeholder="Search any coin (Solana, Bonk...) or paste an address or link"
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
                  <div className="px-3.5 py-2.5 text-xs text-[#64748B]">Searching coins...</div>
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
                          {shortenAddress(item.mint)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="font-bold text-[#0B1220]">{formatUsd(item.priceUsd)}</div>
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
              <div className="mt-4 h-[212px] w-full animate-pulse rounded-xl bg-[#E6ECF5]/75" />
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
              {/* Asset Header: Logo + Name/Price left, 5-State Verdict + Confidence + Share button right */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  {audit.token?.imageUrl ? (
                    <img
                      src={audit.token.imageUrl}
                      alt={`${displayedSymbol} logo`}
                      width={40}
                      height={40}
                      className="h-10 w-10 shrink-0 rounded-full border border-[#DCE5F2] object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E6ECF5] text-xs font-extrabold text-[#0B1220]"
                    >
                      {displayedSymbol.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div>
                    <div data-testid="first-screen-coin" className="flex items-center gap-2">
                      <span className="font-[family-name:var(--font-display)] text-base font-bold text-[#0B1220]">
                        {displayedSymbol}
                      </span>
                      <span className="text-xs font-medium text-[#64748B]">{displayedName}</span>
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
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="ensemble-action-pill"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold ${verdictMeta.bg} ${verdictMeta.text} ${verdictMeta.border}`}
                    >
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${verdictMeta.dot}`} aria-hidden="true" />
                      <span>{intelligence.verdictLabel}</span>
                    </span>
                    <span
                      data-testid="verdict-confidence-badge"
                      className="tabular-nums rounded-full border border-[#DCE5F2] bg-[#FAFBFD] px-2.5 py-1 text-[11px] font-bold text-[#475569]"
                    >
                      {intelligence.confidencePct}% confidence
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="hero-share-btn"
                    aria-label="Share trading card"
                    onClick={() => setShareModalOpen(true)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#DCE5F2] bg-white text-[#0B1220] transition-colors hover:border-[#007AFF]/40 hover:text-[#007AFF]"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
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

              {/* Single Compact Plain-English Price Plan Row */}
              {!isOldData && intelligence.keyLevels.available ? (
                <div
                  data-testid="price-plan-row"
                  className="tabular-nums mt-4 grid grid-cols-2 gap-2 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3 text-xs sm:grid-cols-5"
                >
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Buy Zone</div>
                    <div className="mt-0.5 font-bold text-[#0B1220]">
                      {formatUsd(intelligence.keyLevels.buyZoneLowUsd)} –{' '}
                      {formatUsd(intelligence.keyLevels.buyZoneHighUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Price Target</div>
                    <div className="mt-0.5 font-bold text-[#15803D]">
                      {formatUsd(intelligence.keyLevels.priceTargetUsd)} (+
                      {Math.round(intelligence.keyLevels.priceTargetPct ?? 0)}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Risk Floor</div>
                    <div className="mt-0.5 font-bold text-[#B91C1C]">
                      {formatUsd(intelligence.keyLevels.riskFloorUsd)} (-
                      {Math.round(intelligence.keyLevels.riskFloorPct ?? 0)}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Reward vs. Risk</div>
                    <div className="mt-0.5 font-bold text-[#0B1220]">
                      {intelligence.keyLevels.rewardVsRiskRatio !== null
                        ? `${intelligence.keyLevels.rewardVsRiskRatio.toFixed(1)}x`
                        : '--'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[#64748B]">Est. Trading Cost</div>
                    <div
                      className={`mt-0.5 font-bold ${
                        intelligence.keyLevels.highCostWarning ? 'text-[#B91C1C]' : 'text-[#0B1220]'
                      }`}
                    >
                      {formatTradingCostSummary(intelligence.keyLevels)}
                    </div>
                    {intelligence.keyLevels.highCostWarning && (
                      <div
                        data-testid="price-plan-high-cost-warning"
                        className="mt-0.5 text-[10px] font-bold text-[#B91C1C]"
                      >
                        High cost (&gt;3%)
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  data-testid="price-plan-paused"
                  className="mt-4 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] px-3.5 py-2.5 text-xs text-[#64748B]"
                >
                  Price plan levels are paused while refreshing live prices.
                </div>
              )}

              {/* Interactive OHLCV Candlestick/Line Chart */}
              <InteractiveOhlcvChart
                audit={audit}
                symbol={displayedSymbol}
                spotPrice={spotPrice}
                keyLevels={intelligence.keyLevels}
                isOldData={isOldData}
                verdict={intelligence.verdict}
              />

              {/* Primary Trade CTA + Lean Secondary Actions */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  data-testid="hero-copy-link-btn"
                  onClick={() => void handleCopyShareUrl()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-4 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#CBD5E1]"
                >
                  {linkCopyStatus === 'copied' ? (
                    <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{linkCopyStatus === 'copied' ? 'Copied Link' : 'Copy Link'}</span>
                </button>

                <button
                  type="button"
                  data-testid="cash-out-cta"
                  disabled={isSyncingNewCoin}
                  onClick={openTradeModal}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-6 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#0062CC] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{intelligence.primaryCtaLabel}</span>
                </button>
              </div>

              {/* Redesigned "Why this call?" — Thesis + Reasons For / Risks to Watch */}
              <div
                data-testid="why-this-call"
                className="mt-5 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3.5 sm:p-4"
              >
                <div className="text-xs font-bold text-[#0B1220]">Why this call?</div>
                <p
                  data-testid="why-thesis"
                  className="mt-1 text-sm font-semibold leading-[1.45] text-[#0B1220]"
                >
                  {intelligence.whyThisCall.thesis}
                </p>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div
                    data-testid="why-reasons-for"
                    className="rounded-xl border border-[#16A34A]/20 bg-white p-3"
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wide text-[#15803D]">
                      Reasons For
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-[1.5] text-[#334155]">
                      {intelligence.whyThisCall.reasonsFor.map((bullet, idx) => (
                        <li key={idx}>• {bullet}</li>
                      ))}
                    </ul>
                  </div>

                  <div
                    data-testid="why-risks-to-watch"
                    className="rounded-xl border border-[#D97706]/25 bg-white p-3"
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wide text-[#B45309]">
                      Risks to Watch
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-[1.5] text-[#334155]">
                      {intelligence.whyThisCall.risksToWatch.map((bullet, idx) => (
                        <li key={idx}>• {bullet}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Architecturally Honest 3-Pillar Breakdown */}
              <ThreePillarBreakdownCard
                breakdown={intelligence.pillars}
                onOpenTechnicalDetails={() => {
                  setTechDetailsOpen(true);
                  techDetailsContainerRef.current?.scrollIntoView?.({
                    behavior: 'smooth',
                    block: 'nearest',
                  });
                }}
              />

              {/* Collapsed Technical Details Drawer */}
              <div ref={techDetailsContainerRef}>
                <TechnicalDetailsDrawer
                  diagnostics={intelligence.technicalDetails}
                  open={techDetailsOpen}
                  onToggle={() => setTechDetailsOpen((prev) => !prev)}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Top Opportunities Ranked Modal */}
      <OpportunitiesDrawer
        open={opportunitiesOpen}
        onClose={() => setOpportunitiesOpen(false)}
        items={mergedOpportunities}
        loading={opportunitiesLoading}
        selectedMint={selectedMint}
        onSelectMint={selectMint}
      />

      {/* First-Class Visual Share Card Modal */}
      <ShareCardModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        data={shareCardData}
      />

      {/* Two-Way Buy / Sell Cost & Proceeds Preview Modal (zero wallet-adapter deps) */}
      {tradeModalOpen && audit && spotPrice !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setTradeModalOpen(false);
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
                  {tradeSide === 'buy' ? `Buy ${displayedSymbol}` : `Sell ${displayedSymbol}`}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Preview estimated {tradeSide === 'buy' ? 'tokens and trading cost' : 'proceeds and trading cost'} before opening Jupiter.
                </p>
              </div>
              <button
                type="button"
                data-testid="sell-modal-close"
                aria-label="Close trade dialog"
                onClick={() => setTradeModalOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:text-[#0B1220]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Buy | Sell Toggle */}
            <div
              className="mt-4 grid grid-cols-2 gap-1 rounded-full border border-[#DCE5F2] bg-[#F7F9FC] p-1"
              role="group"
              aria-label="Trade direction"
            >
              <button
                type="button"
                data-testid="trade-side-buy"
                aria-pressed={tradeSide === 'buy'}
                onClick={() => setTradeSide('buy')}
                className={`rounded-full py-1.5 text-xs font-bold transition-colors ${
                  tradeSide === 'buy' ? 'bg-[#16A34A] text-white' : 'text-[#475569] hover:text-[#0B1220]'
                }`}
              >
                Buy
              </button>
              <button
                type="button"
                data-testid="trade-side-sell"
                aria-pressed={tradeSide === 'sell'}
                onClick={() => setTradeSide('sell')}
                className={`rounded-full py-1.5 text-xs font-bold transition-colors ${
                  tradeSide === 'sell' ? 'bg-[#0B1220] text-white' : 'text-[#475569] hover:text-[#0B1220]'
                }`}
              >
                Sell
              </button>
            </div>

            <div className="mt-4">
              <label
                htmlFor="sell-modal-amount-input"
                className="block text-xs font-semibold text-[#0B1220]"
              >
                {tradeSide === 'buy' ? 'Amount to buy (USD)' : 'Amount to sell (USD)'}
              </label>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {TRADE_MODAL_PRESETS.map((presetUsd) => {
                  const active = Math.abs(tradeAmountUsd - presetUsd) < 0.01;
                  return (
                    <button
                      key={presetUsd}
                      type="button"
                      onClick={() => setTradeAmountUsdInput(String(presetUsd))}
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
                        setTradeAmountUsdInput(String(Math.round(initialPositionUsd * 100) / 100))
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
                  value={tradeAmountUsdInput}
                  onChange={(e) => setTradeAmountUsdInput(e.target.value)}
                  className="tabular-nums w-full bg-transparent text-sm font-bold text-[#0B1220] focus:outline-none"
                />
                <span className="shrink-0 tabular-nums text-xs font-medium text-[#64748B]">
                  ≈ {formatTokenQty(tradeAmountUsd, spotPrice)} {displayedSymbol}
                </span>
              </div>
            </div>

            <div
              data-testid="sell-modal-quote"
              className="mt-4 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3.5"
            >
              <div className="text-[11px] font-semibold text-[#64748B]">
                {tradeSide === 'buy' ? 'Estimated tokens received' : 'Estimated net proceeds'}
              </div>
              <div className="mt-1 tabular-nums text-xl font-extrabold text-[#0B1220]">
                {guardLoading ? 'Checking live quote...' : modalEstimate.primaryText}
              </div>

              <div
                data-testid="trade-modal-cost"
                className="tabular-nums mt-2 flex items-center justify-between border-t border-[#E6ECF5] pt-2 text-xs text-[#475569]"
              >
                <span>Est. Trading Cost</span>
                <span className={`font-bold ${modalHighCostWarning ? 'text-[#B91C1C]' : 'text-[#0B1220]'}`}>
                  {modalEstimate.costPct !== null && modalEstimate.costUsd !== null
                    ? `~${formatUsd(modalEstimate.costUsd)} / ${modalEstimate.costPct.toFixed(2)}%`
                    : 'Checking...'}
                </span>
              </div>

              {guardError && modalEstimate.costPct === null && (
                <p className="mt-1.5 text-xs text-[#64748B]">
                  Jupiter will calculate exact {tradeSide === 'buy' ? 'tokens' : 'proceeds'} before you approve the swap.
                </p>
              )}
            </div>

            {modalHighCostWarning && (
              <div
                data-testid="trade-high-cost-warning"
                className="mt-3 rounded-xl border border-[#DC2626]/30 bg-[#FFE4E6] px-3 py-2 text-xs font-semibold text-[#B91C1C]"
              >
                High trading cost (&gt;3%): consider splitting your order into smaller amounts.
              </div>
            )}

            {(contractSafety.warnings.length > 0 || guardResult?.severity === 'WARN') &&
              !modalHighCostWarning && (
                <div className="mt-3 rounded-xl border border-[#D97706]/30 bg-[#FEF3C7]/60 px-3 py-2 text-xs font-medium text-[#92400E]">
                  {contractSafety.warnings.length > 0
                    ? contractSafety.warnings.join(' · ')
                    : 'Quote differs noticeably from reference price — verify final amount in Jupiter before confirming.'}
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
                <span>Open in Jupiter ↗</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              <p className="text-center text-[11px] text-[#64748B]">
                Prefer mobile signing? Open this coin in the Hindsight mobile app.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
