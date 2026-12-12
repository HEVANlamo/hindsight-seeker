import {
  computeExitLadderPlan as computeSharedExitLadderPlan,
  interpolateExitSlippagePct,
  resolveLiquidityCliffRatio,
} from '@tapcheck/shared/src/exitLadder';
import type {
  ExitClipSplit,
  ExitLadderPlan,
  ExitLadderTranche,
  ExitLadderTrancheId,
  KeyPriceLevels as SharedKeyPriceLevels,
  TechnicalDiagnostics as SharedTechnicalDiagnostics,
  ThreePillarBreakdown as SharedThreePillarBreakdown,
  TradingVerdict as SharedTradingVerdict,
  WhyThisCallSummary as SharedWhyThisCallSummary,
} from '@tapcheck/shared/src/schemas';
import { formatUsd } from './tokens';

const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const QUOTE_FALLBACK_MINTS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

function stripTrailingPunctuation(segment: string): string {
  return segment.replace(/[?#&/.,;:!?)>\]}'"`]+$/g, '').trim();
}

function pickPreferredMintFromPair(pairSegment: string): string | null {
  const parts = pairSegment.split(/[-_]/).map((p) => stripTrailingPunctuation(p));
  const validMints = parts.filter((p) => isValidSolanaMint(p));
  if (validMints.length === 0) {
    return null;
  }
  const nonQuote = validMints.find((m) => !QUOTE_FALLBACK_MINTS.has(m));
  return nonQuote ?? validMints[0];
}

function parseQueryParam(queryString: string, targetKey: string): string | null {
  const pairs = queryString.split('&');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim().toLowerCase();
    if (key === targetKey.toLowerCase()) {
      const rawVal = pair.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export function isValidSolanaMint(value: string): boolean {
  return typeof value === 'string' && SOLANA_MINT_RE.test(value.trim());
}

/**
 * Extracts a valid Base58 Solana mint from raw mint text, Solana Pay URIs,
 * or Pump.fun / DexScreener / Birdeye / Jupiter / Solscan / GeckoTerminal URLs.
 */
export function extractSolanaMintFromInput(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = stripTrailingPunctuation(raw.trim());
  if (trimmed.length === 0) {
    return null;
  }

  if (isValidSolanaMint(trimmed)) {
    return trimmed;
  }

  const solanaUriMatch = trimmed.match(/solana:([^\s?#]+)(?:\?([^\s#]+))?/i);
  if (solanaUriMatch) {
    const recipient = stripTrailingPunctuation(solanaUriMatch[1] ?? '');
    const query = solanaUriMatch[2] ?? '';
    if (query) {
      const splTokenRaw = parseQueryParam(query, 'spl-token');
      const splToken = splTokenRaw ? stripTrailingPunctuation(splTokenRaw) : null;
      if (splToken && isValidSolanaMint(splToken)) {
        return splToken;
      }
    }
    if (isValidSolanaMint(recipient)) {
      return recipient;
    }
  }

  const urlPatterns: Array<{ regex: RegExp; isPair?: boolean }> = [
    { regex: /(?:https?:\/\/)?(?:www\.)?dexscreener\.com\/solana\/([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?birdeye\.so\/token\/([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?pump\.fun\/(?:coin\/)?([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?solscan\.io\/token\/([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?geckoterminal\.com\/solana\/(?:tokens|pools)\/([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?jup\.ag\/tokens\/([^\s/?#]+)/i },
    { regex: /(?:https?:\/\/)?(?:www\.)?jup\.ag\/swap\/([^\s/?#]+)/i, isPair: true },
  ];

  for (const pattern of urlPatterns) {
    const match = trimmed.match(pattern.regex);
    if (match && match[1]) {
      const candidate = stripTrailingPunctuation(match[1]);
      if (pattern.isPair) {
        const pairMint = pickPreferredMintFromPair(candidate);
        if (pairMint) {
          return pairMint;
        }
      } else if (isValidSolanaMint(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

export interface TokenSearchItem {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
}

export interface TokenSearchResponse {
  query: string;
  items: TokenSearchItem[];
  updatedAt: string;
  stale?: boolean;
}

export interface ModelAucBreakdown {
  cnn: number;
  lgbm: number;
  analog: number;
  ensemble: number;
}

export interface ModelPnlStrategyMetrics {
  meanReturn24hPct: number;
  stdReturn24hPct: number;
  riskAdjRatio: number;
  p10Return24hPct: number;
  severeLoss5PctRate: number;
  exitRatePct: number;
}

export interface ModelMetricsResponse {
  version: string;
  trainedAt: string;
  datasetStats: {
    poolsCount: number;
    samplesTotal: number;
    trainCount: number;
    valCount: number;
    testCount: number;
    purgeGapHours: number;
  } | null;
  testMetrics: {
    auc: {
      drop4h: ModelAucBreakdown;
      drop12h: ModelAucBreakdown;
      drop24h: ModelAucBreakdown;
      upside24h: ModelAucBreakdown;
    };
    brierUncalibrated: number;
    brierCalibrated: number;
    eceUncalibrated: number;
    eceCalibrated: number;
    baseDrop24hPct: number;
    highConviction3of3Count: number;
    highConviction3of3PrecisionPct: number;
    pnlBacktest: {
      testStates: number;
      ensembleExitThreshold: number;
      buyAndHold: ModelPnlStrategyMetrics;
      rsiBaseline: ModelPnlStrategyMetrics;
      ensembleExit: ModelPnlStrategyMetrics;
    };
  } | null;
}

export interface OhlcvCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TradeItem {
  txHash: string;
  kind: 'buy' | 'sell' | 'unknown';
  volumeUsd: number | null;
  priceUsd: number | null;
  timestamp: string;
  maker: string | null;
}

export interface ExitReality {
  available: boolean;
  tradeSizeUsd: 1000;
  exit1kUsd: number | null;
  exitSlippagePct: number | null;
  exitLossUsd: number | null;
  priceImpactPct: number | null;
  exit1kSlippagePct?: number | null;
  exit5kUsd?: number | null;
  exit5kSlippagePct?: number | null;
  exit25kUsd?: number | null;
  exit25kSlippagePct?: number | null;
  liquidityCliffRatio?: number | null;
  unavailableReason?: string;
}

export type MarketRegimeLabel = 'RISK_ON' | 'NEUTRAL' | 'RISK_OFF';

export interface MarketRegimeSummary {
  solPriceUsd: number | null;
  solReturn4hPct: number | null;
  solReturn24hPct: number | null;
  solVolatility24hPct: number | null;
  btcPriceUsd: number | null;
  btcReturn24hPct: number | null;
  btcVolatility24hPct: number | null;
  regimeLabel: MarketRegimeLabel;
  updatedAt: string;
}

export interface RugCheckSummary {
  available: boolean;
  mint: string;
  rugScore: number | null;
  rugScoreNormalized: number | null;
  lpLockedPct: number | null;
  lpBurned: boolean | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  insiderRiskFlag: boolean;
  criticalRiskFlag: boolean;
  topRiskFlags: string[];
  unavailableReason?: string;
}

export interface DexFlowSummary {
  available: boolean;
  crossPoolLiquidityUsd: number | null;
  buys5m: number | null;
  sells5m: number | null;
  buys1h: number | null;
  sells1h: number | null;
  buys6h: number | null;
  sells6h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  buySellRatio5m: number | null;
  buySellRatio1h: number | null;
  buySellRatio6h: number | null;
  buySellRatio24h: number | null;
  sellAccel5mVs1h: number | null;
  paidBoostCount: number;
  paidPromotionFlag: boolean;
  primaryPairAddress?: string | null;
  unavailableReason?: string;
}

export type EnsembleAction =
  | 'TAKE_PROFIT'
  | 'SCALE_OUT'
  | 'HOLD'
  | 'STOP_LOSS_RISK'
  | 'WAIT_NO_EDGE';

export type ConvictionTier = 'HIGH' | 'MEDIUM' | 'LOW_NO_EDGE';

export interface EnsembleModelBreakdown {
  cnnDrop24hPct: number;
  lgbmDrop24hPct: number;
  analogDrop24hPct: number;
  agreementCount: number;
  agreementLabel: string;
  convictionTier: ConvictionTier;
}

export interface EnsembleAnalogSummary {
  sampleCount: number;
  medianReturn24hPct: number;
  p25Return24hPct: number;
  p75Return24hPct: number;
  dropRatePct: number;
  upsideRatePct?: number;
  dropCount?: number;
  upsideCount?: number;
  medianReturn4hPct: number;
}

export interface EnsembleTakeProfitZone {
  tp1Usd: number;
  tp2Usd: number;
  tp1Pct: number;
  tp2Pct: number;
}

export interface EnsembleStopLossZone {
  slUsd: number;
  slPct: number;
}

export interface EnsembleExitForecast {
  available: boolean;
  mint: string;
  evaluatedAt: string;
  currentPriceUsd: number | null;
  dropProb4hPct: number | null;
  dropProb12hPct: number | null;
  dropProb24hPct: number | null;
  upsideProb24hPct: number | null;
  modelBreakdown: EnsembleModelBreakdown | null;
  analogSummary: EnsembleAnalogSummary | null;
  action: EnsembleAction;
  takeProfitZone: EnsembleTakeProfitZone | null;
  stopLossZone: EnsembleStopLossZone | null;
  plainSummary: string;
  safetyCapApplied: boolean;
  safetyCapReason?: string;
  receiptSha256: string;
  unavailableReason?: string;
  verdict?: SharedTradingVerdict;
  verdictLabel?: string;
  confidencePct?: number;
  netExpectedReturnPct?: number | null;
  netExpectedReturn24hPct?: number | null;
  rewardRiskRatio?: number | null;
  pillars?: SharedThreePillarBreakdown | null;
  whyThisCall?: SharedWhyThisCallSummary | null;
  keyLevels?: SharedKeyPriceLevels | null;
  technicalDetails?: SharedTechnicalDiagnostics | null;
}

export interface TokenCausalSignal {
  timestamp: number;
  action: EnsembleAction;
  entryPriceUsd: number;
  outcome24hPct: number;
  hit: boolean;
}

export interface TokenCausalProof {
  available: boolean;
  evaluatedSignals: number;
  correctSignals: number;
  hitRatePct: number | null;
  frictionBpsAssumed?: number;
  frictionAdjustedCorrectSignals?: number;
  frictionAdjustedHitRatePct?: number | null;
  recentSignals: TokenCausalSignal[];
  unavailableReason?: string;
}

export interface PositionPlan {
  entryPriceUsd: number;
  currentPriceUsd: number;
  unrealizedPnlPct: number;
  presetLabel: string;
  recommendation: EnsembleAction;
  suggestedSellLabel: string;
  tp1Usd: number | null;
  tp2Usd: number | null;
  slUsd: number | null;
  plainSummary: string;
}

export type PredictionGradeStatus = 'LOCKED' | 'PARTIAL' | 'GRADED';

export interface PredictionHorizonGrade {
  grade: 'HIT' | 'MISS' | 'NEUTRAL';
  realizedPct: number;
  resolvedPriceUsd: number;
  gradedAt: string;
}

export interface PredictionLedgerEntry {
  id: string;
  mint: string;
  symbol: string;
  lockedAt: string;
  entryPriceUsd: number;
  action: EnsembleAction;
  dropProb4hPct: number;
  dropProb24hPct: number;
  upsideProb24hPct: number;
  agreementCount: number;
  convictionTier: ConvictionTier;
  tp1Usd: number | null;
  slUsd: number | null;
  receiptSha256: string;
  memoTxSignature?: string | null;
  walletAddress?: string | null;
  status: PredictionGradeStatus;
  grade4h: PredictionHorizonGrade | null;
  grade24h: PredictionHorizonGrade | null;
}

export interface TrackRecordResponse {
  totalLocked: number;
  graded4hCount: number;
  graded24hCount: number;
  hits4h: number;
  hits24h: number;
  winRate4hPct: number | null;
  winRate24hPct: number | null;
  overallWinRatePct: number | null;
  recentEntries: PredictionLedgerEntry[];
  updatedAt: string;
}

export interface TokenAuditResponse {
  mint: string;
  found: boolean;
  pooled: boolean;
  token: {
    name: string | null;
    symbol: string | null;
    decimals: number | null;
    imageUrl: string | null;
    priceUsd: number | null;
    fdvUsd: number | null;
    marketCapUsd: number | null;
    volume24hUsd: number | null;
    priceChange24hPct: number | null;
    coingeckoCoinId: string | null;
  } | null;
  primaryPool: {
    address: string;
    name: string;
    dexId: string | null;
    reserveUsd: number | null;
    volume24hUsd: number | null;
    priceUsd: number | null;
    priceChange24hPct: number | null;
  } | null;
  ohlcvHourly: {
    available: boolean;
    candles: OhlcvCandle[];
  };
  ohlcvDaily?: {
    available: boolean;
    candles: OhlcvCandle[];
  };
  recentTrades?: {
    available: boolean;
    trades: TradeItem[];
  };
  topHolders?: {
    available: boolean;
    top10Pct: number | null;
    holders?: Array<{
      rank: number;
      address: string;
      percentage: number;
      balance: number | null;
      label?: string | null;
    }> | null;
    unavailableReason?: string;
  };
  security?: {
    mintAuthorityActive: boolean | null;
    freezeAuthorityActive: boolean | null;
    gtScore: number | null;
  };
  jupiterSpread?: {
    available: boolean;
    deviationBps: number | null;
    jupiterImpliedPriceUsd: number | null;
  };
  exitReality: ExitReality;
  riskScore?: {
    totalScore: number;
    overallStatus: 'SAFE' | 'WARN' | 'DANGER';
    isPartial?: boolean;
    availableMaxScore?: number;
    rawScore?: number;
    factors?: unknown[];
  };
  marketRegime?: MarketRegimeSummary;
  rugCheck?: RugCheckSummary;
  dexFlow?: DexFlowSummary;
  ensembleForecast?: EnsembleExitForecast;
  historicalProof?: TokenCausalProof;
  dataSource: 'coingecko_pro' | 'coingecko_demo' | 'geckoterminal_public';
  cached: boolean;
  fetchedAt: string;
  warnings?: string[];
}

export type ExitTimingVerdict =
  | 'TAKE_PROFIT_ZONE'
  | 'HOLD_NEAR_DIP'
  | 'THIN_LIQUIDITY_EXIT'
  | 'BALANCED_HOLD';

export type ExitTimingShortBadge =
  | 'Sell Zone'
  | 'Hold Dip'
  | 'Split Sell'
  | 'Set Target';

export interface ExitTimingSignalInput {
  priceUsd: number | null;
  candles24h: readonly OhlcvCandle[];
  liquidityUsd: number | null;
  exit1kSlippagePct: number | null;
}

export interface ExitTimingSignal {
  verdict: ExitTimingVerdict;
  shortBadge: ExitTimingShortBadge;
  headline: string;
  reason: string;
  rangePositionPct: number;
  low24hUsd: number | null;
  high24hUsd: number | null;
  suggestedTakeProfitUsd: number | null;
  suggestedStopAlertUsd: number | null;
  estimatedKeep1kUsd: number | null;
}

const THIN_LIQUIDITY_USD_THRESHOLD = 25_000;
const HIGH_SLIPPAGE_PCT_THRESHOLD = 5;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function clampValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const NATIVE_SOL_SYSTEM_MINT = '11111111111111111111111111111111';

/** Native SOL is reported under the system-program address; every route/link uses the SOL mint. */
function toSolMint(mint: string): string {
  return mint === NATIVE_SOL_SYSTEM_MINT ? SOL_MINT : mint;
}

export function buildJupiterTradeUrl(
  tokenMint: string,
  side: 'buy' | 'sell' = 'sell',
): string {
  const raw = typeof tokenMint === 'string' ? tokenMint.trim() : '';
  const resolved = toSolMint(extractSolanaMintFromInput(raw) ?? raw);
  const counterpartMint = resolved === USDC_MINT ? SOL_MINT : USDC_MINT;
  if (side === 'buy') {
    return `https://jup.ag/swap/${encodeURIComponent(counterpartMint)}-${encodeURIComponent(resolved)}`;
  }
  return `https://jup.ag/swap/${encodeURIComponent(resolved)}-${encodeURIComponent(counterpartMint)}`;
}

export function buildJupiterSwapUrl(inputMint: string): string {
  return buildJupiterTradeUrl(inputMint, 'sell');
}

export function formatEnsembleActionLabel(action: EnsembleAction): string {
  switch (action) {
    case 'TAKE_PROFIT':
      return 'Take Profit';
    case 'SCALE_OUT':
      return 'Trim';
    case 'HOLD':
      return 'Hold';
    case 'STOP_LOSS_RISK':
      return 'Exit Risk';
    case 'WAIT_NO_EDGE':
    default:
      return 'Wait';
  }
}

export interface PlainVerdictOptions {
  safetyCapApplied?: boolean;
  criticalRiskFlag?: boolean;
}

export function formatPlainVerdictLabel(
  action: EnsembleAction,
  options?: PlainVerdictOptions,
): string {
  if (action === 'STOP_LOSS_RISK' || Boolean(options?.criticalRiskFlag)) {
    return 'High drop risk — consider selling now';
  }
  if (action === 'TAKE_PROFIT' || action === 'SCALE_OUT') {
    return options?.safetyCapApplied
      ? 'Drop risk rising — consider selling some'
      : 'Good time to take some profit';
  }
  if (options?.safetyCapApplied) {
    return 'Drop risk rising — consider selling some';
  }
  if (action === 'HOLD') {
    return 'Keep holding — upside stronger than drop risk';
  }
  return 'No clear edge right now — wait & watch';
}

/**
 * Browser helper matching @tapcheck/shared `positionPlan()`
 * for entry presets (-20%, Even, +50%, 2x, Custom).
 */
export function computePositionPlan(
  forecast: EnsembleExitForecast | null | undefined,
  currentPriceUsd: number,
  entryPriceUsd: number,
  presetLabel?: string,
): PositionPlan {
  const safeCurrent = isPositiveFinite(currentPriceUsd) ? currentPriceUsd : 1;
  const safeEntry = isPositiveFinite(entryPriceUsd) ? entryPriceUsd : safeCurrent;
  const unrealizedPnlPct = round2(((safeCurrent - safeEntry) / safeEntry) * 100);

  let derivedLabel = presetLabel?.trim();
  if (!derivedLabel) {
    if (Math.abs(unrealizedPnlPct) < 0.5) derivedLabel = 'Even';
    else if (Math.abs(unrealizedPnlPct - 100) < 1) derivedLabel = '2x';
    else if (Math.abs(unrealizedPnlPct - 50) < 1) derivedLabel = '+50%';
    else if (Math.abs(unrealizedPnlPct + 20) < 1) derivedLabel = '-20%';
    else derivedLabel = 'Custom';
  }

  if (!forecast || !forecast.available || !forecast.takeProfitZone || !forecast.stopLossZone) {
    return {
      entryPriceUsd: safeEntry,
      currentPriceUsd: safeCurrent,
      unrealizedPnlPct,
      presetLabel: derivedLabel,
      recommendation: 'WAIT_NO_EDGE',
      suggestedSellLabel: 'Wait',
      tp1Usd: null,
      tp2Usd: null,
      slUsd: null,
      plainSummary: `P&L ${
        unrealizedPnlPct >= 0 ? `+${unrealizedPnlPct}%` : `${unrealizedPnlPct}%`
      } · Targets require 48h of hourly candles.`,
    };
  }

  const rawTp1Pct = forecast.takeProfitZone.tp1Pct;
  const safeTp1Pct = Number.isFinite(rawTp1Pct) ? Math.max(0, rawTp1Pct) : 0;
  const rawTp2Pct = forecast.takeProfitZone.tp2Pct;
  const safeTp2Pct = Number.isFinite(rawTp2Pct) ? Math.max(safeTp1Pct, rawTp2Pct) : safeTp1Pct;
  const rawSlPct = forecast.stopLossZone.slPct;
  const safeSlPct = Number.isFinite(rawSlPct) ? clampValue(Math.abs(rawSlPct), 0.1, 95) : 6;

  const tp1Usd = safeCurrent * (1 + safeTp1Pct / 100);
  const tp2Usd = safeCurrent * (1 + safeTp2Pct / 100);
  let slUsd = Math.max(safeCurrent * 0.05, safeCurrent * (1 - safeSlPct / 100));

  let recommendation: EnsembleAction = forecast.action;
  const drop24 =
    typeof forecast.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? clampValue(forecast.dropProb24hPct, 0, 100)
      : 50;

  if (!forecast.safetyCapApplied) {
    if (unrealizedPnlPct >= 50) {
      const profitFloor = safeEntry * 1.15;
      if (profitFloor < safeCurrent) {
        slUsd = Math.max(slUsd, profitFloor);
      }
      if (drop24 >= 48 || forecast.action === 'SCALE_OUT') {
        recommendation = 'TAKE_PROFIT';
      } else if (forecast.action === 'WAIT_NO_EDGE') {
        recommendation = 'SCALE_OUT';
      }
    } else if (unrealizedPnlPct <= -15 && drop24 >= 55) {
      recommendation = 'STOP_LOSS_RISK';
    }
  }

  let suggestedSellLabel = 'Wait';
  if (forecast.safetyCapApplied) {
    suggestedSellLabel = 'Exit 100%';
  } else if (recommendation === 'TAKE_PROFIT') {
    suggestedSellLabel = unrealizedPnlPct >= 50 ? 'Sell 50%' : 'Sell 35%';
  } else if (recommendation === 'SCALE_OUT') {
    suggestedSellLabel = 'Trim 25%';
  } else if (recommendation === 'STOP_LOSS_RISK') {
    suggestedSellLabel = 'Exit 50%';
  } else if (recommendation === 'HOLD') {
    suggestedSellLabel = 'Sell 0%';
  }

  const tp1Str = formatUsd(tp1Usd);
  const slStr = formatUsd(slUsd);
  const pnlPhrase =
    unrealizedPnlPct > 0.5
      ? `+${unrealizedPnlPct}% from entry`
      : unrealizedPnlPct < -0.5
        ? `${unrealizedPnlPct}% from entry`
        : 'Near breakeven';

  let plainSummary: string;
  if (forecast.safetyCapApplied) {
    plainSummary = `${pnlPhrase} · Safety flags active. Exit or guard below ${slStr}.`;
  } else if (recommendation === 'TAKE_PROFIT') {
    plainSummary = `${pnlPhrase} · Target ${tp1Str}, trailing stop ${slStr}.`;
  } else if (recommendation === 'SCALE_OUT') {
    plainSummary = `${pnlPhrase} · Trim into ${tp1Str}, stop ${slStr}.`;
  } else if (recommendation === 'STOP_LOSS_RISK') {
    plainSummary = `${pnlPhrase} · ${drop24}% 24h drop risk, hard stop ${slStr}.`;
  } else if (recommendation === 'HOLD') {
    plainSummary = `${pnlPhrase} · Target ${tp1Str}, stop ${slStr}.`;
  } else {
    plainSummary = `${pnlPhrase} · Watch ${tp1Str} target vs ${slStr} stop.`;
  }

  return {
    entryPriceUsd: safeEntry,
    currentPriceUsd: safeCurrent,
    unrealizedPnlPct,
    presetLabel: derivedLabel,
    recommendation,
    suggestedSellLabel,
    tp1Usd,
    tp2Usd,
    slUsd,
    plainSummary,
  };
}

/**
 * Deterministic exit timing verdict mirroring Hindsight mobile & @tapcheck/shared.
 */
export function computeExitTimingSignal(input: ExitTimingSignalInput): ExitTimingSignal {
  const validPrice = isPositiveFinite(input.priceUsd) ? input.priceUsd : null;

  const lowCandidates: number[] = [];
  const highCandidates: number[] = [];
  if (Array.isArray(input.candles24h)) {
    for (const candle of input.candles24h) {
      if (!candle) continue;
      if (isPositiveFinite(candle.low)) {
        lowCandidates.push(candle.low);
      } else if (isPositiveFinite(candle.close)) {
        lowCandidates.push(candle.close);
      }
      if (isPositiveFinite(candle.high)) {
        highCandidates.push(candle.high);
      } else if (isPositiveFinite(candle.close)) {
        highCandidates.push(candle.close);
      }
    }
  }

  const rawLow24h = lowCandidates.length > 0 ? Math.min(...lowCandidates) : validPrice;
  const rawHigh24h = highCandidates.length > 0 ? Math.max(...highCandidates) : validPrice;
  const low24hUsd =
    rawLow24h !== null && rawHigh24h !== null ? Math.min(rawLow24h, rawHigh24h) : rawLow24h;
  const high24hUsd =
    rawLow24h !== null && rawHigh24h !== null ? Math.max(rawLow24h, rawHigh24h) : rawHigh24h;

  let rangePositionPct = 50;
  if (validPrice !== null && low24hUsd !== null && high24hUsd !== null) {
    const range = high24hUsd - low24hUsd;
    if (range > 0) {
      const rawPct = ((validPrice - low24hUsd) / range) * 100;
      rangePositionPct = Math.round(Math.min(100, Math.max(0, rawPct)));
    }
  }

  const exitSlip =
    typeof input.exit1kSlippagePct === 'number' && Number.isFinite(input.exit1kSlippagePct)
      ? Math.max(0, input.exit1kSlippagePct)
      : null;

  const estimatedKeep1kUsd =
    exitSlip !== null ? Number(Math.max(0, 1000 * (1 - exitSlip / 100)).toFixed(2)) : null;

  const suggestedTakeProfitUsd =
    validPrice !== null ? Math.max(high24hUsd ?? validPrice, validPrice * 1.08) : null;
  const suggestedStopAlertUsd = validPrice !== null ? validPrice * 0.94 : null;

  const validLiquidity =
    typeof input.liquidityUsd === 'number' &&
    Number.isFinite(input.liquidityUsd) &&
    input.liquidityUsd >= 0
      ? input.liquidityUsd
      : null;

  const isThinLiquidity =
    (exitSlip !== null && exitSlip >= HIGH_SLIPPAGE_PCT_THRESHOLD) ||
    (validLiquidity !== null && validLiquidity < THIN_LIQUIDITY_USD_THRESHOLD);

  const keepPhrase =
    estimatedKeep1kUsd !== null
      ? `~$${estimatedKeep1kUsd.toFixed(0)} est. receive per $1k`
      : '$1k quote pending';

  let verdict: ExitTimingVerdict;
  let shortBadge: ExitTimingShortBadge;
  let headline: string;
  let reason: string;

  if (isThinLiquidity) {
    verdict = 'THIN_LIQUIDITY_EXIT';
    shortBadge = 'Split Sell';
    headline = 'Thin liquidity — split order size';
    reason = `${rangePositionPct}% of 24h range · ${keepPhrase}.`;
  } else if (rangePositionPct >= 75) {
    verdict = 'TAKE_PROFIT_ZONE';
    shortBadge = 'Sell Zone';
    headline = 'Near 24h high — take profit zone';
    reason = `${rangePositionPct}% of 24h range · ${keepPhrase}.`;
  } else if (rangePositionPct <= 25) {
    verdict = 'HOLD_NEAR_DIP';
    shortBadge = 'Hold Dip';
    headline = 'Near 24h low — hold or set target';
    reason = `${rangePositionPct}% of 24h range · ${keepPhrase}.`;
  } else {
    verdict = 'BALANCED_HOLD';
    shortBadge = 'Set Target';
    headline = 'Mid-range — set target or stop';
    reason = `${rangePositionPct}% of 24h range · ${keepPhrase}.`;
  }

  return {
    verdict,
    shortBadge,
    headline,
    reason,
    rangePositionPct,
    low24hUsd,
    high24hUsd,
    suggestedTakeProfitUsd,
    suggestedStopAlertUsd,
    estimatedKeep1kUsd,
  };
}

export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Builds a smooth Catmull-Rom cubic Bezier line path and matching closed area path.
 */
export function buildSmoothChartPaths(
  points: readonly ChartPoint[],
  baselineY: number,
): { linePath: string; areaPath: string } {
  if (points.length === 0) {
    return { linePath: '', areaPath: '' };
  }
  if (points.length === 1) {
    const p = points[0];
    return {
      linePath: `M ${p.x.toFixed(2)} ${p.y.toFixed(2)}`,
      areaPath: `M ${p.x.toFixed(2)} ${p.y.toFixed(2)} L ${p.x.toFixed(2)} ${baselineY.toFixed(2)} Z`,
    };
  }

  let line = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    line += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const area = `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;

  return { linePath: line, areaPath: area };
}

export const DEFAULT_HINDSIGHT_ORIGIN = 'https://hindsight.tapcheck-proxy.workers.dev';

export function resolveAppOrigin(): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    window.location.origin.startsWith('http')
  ) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return DEFAULT_HINDSIGHT_ORIGIN;
}

function resolveShareOrigin(): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    window.location.origin.startsWith('https://')
  ) {
    const hostname = window.location.hostname?.toLowerCase() ?? '';
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return window.location.origin.replace(/\/+$/, '');
    }
  }
  return DEFAULT_HINDSIGHT_ORIGIN;
}

export const BLINK_API_ORIGIN = DEFAULT_HINDSIGHT_ORIGIN;

const SKR_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.skr$/i;

export function buildShareMintUrl(mint: string, origin?: string): string {
  const raw = typeof mint === 'string' ? mint.trim() : '';
  const resolved = toSolMint(extractSolanaMintFromInput(raw) ?? raw);
  const resolvedOrigin = origin?.trim().replace(/\/+$/, '') || resolveShareOrigin();
  return `${resolvedOrigin}/?mint=${encodeURIComponent(resolved)}`;
}

export function buildExitBlinkUrl(mint: string): string {
  const raw = typeof mint === 'string' ? mint.trim() : '';
  const resolved = extractSolanaMintFromInput(raw) ?? raw;
  return `${resolveAppOrigin()}/api/actions/sell/${encodeURIComponent(resolved)}`;
}

export function isValidWalletOrSkrInput(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return isValidSolanaMint(trimmed) || SKR_DOMAIN_RE.test(trimmed);
}

export type TriageUrgency = 'EXIT_NOW' | 'TRIM_PROFIT' | 'WATCH_RISK' | 'HOLD';

export interface PortfolioTriageHolding {
  mint: string;
  symbol: string;
  name: string | null;
  imageUrl: string | null;
  amount: number;
  priceUsd: number | null;
  valueUsd: number | null;
  estimatedNetExitUsd: number | null;
  exitSlippagePct: number | null;
  /** Display-only exit cost: max(measured gap, Jupiter impact); null => "Can't check right now". */
  exitCostPct?: number | null;
  estimatedSlippagePct?: number | null;
  urgency: TriageUrgency;
  urgencyScore: number;
  suggestedSellPct: number;
  action: EnsembleAction | null;
  actionLabel: string;
  dropProb4hPct: number | null;
  dropProb24hPct: number | null;
  upsideProb24hPct: number | null;
  safetyCapApplied: boolean;
  riskScore: number | null;
  tp1Usd: number | null;
  slUsd: number | null;
  reason: string;
  auditAvailable: boolean;
  blinkUrl: string;
}

export interface WalletTriageResponse {
  walletAddress: string;
  resolvedFromSkr: string | null;
  totalValueUsd: number;
  atRiskValueUsd: number;
  estimatedTotalNetExitUsd: number;
  unquotedCount?: number;
  unquotedValueUsd?: number;
  urgentCount: number;
  headline: string;
  holdings: PortfolioTriageHolding[];
  warnings: string[];
  updatedAt: string;
  cached: boolean;
}

export function formatTriageUrgencyLabel(
  urgency: TriageUrgency,
  _action?: EnsembleAction | null,
): string {
  switch (urgency) {
    case 'EXIT_NOW':
      return 'Sell now';
    case 'TRIM_PROFIT':
      return 'Sell some';
    case 'WATCH_RISK':
    case 'HOLD':
    default:
      return 'Hold';
  }
}

function getTriageTierWeight(holding: PortfolioTriageHolding): number {
  if (holding.urgency === 'EXIT_NOW') return 4;
  if (holding.urgency === 'TRIM_PROFIT') {
    return holding.action === 'TAKE_PROFIT' ? 3 : 2;
  }
  if (holding.urgency === 'WATCH_RISK') return 1;
  return 0;
}

export function sortTriageHoldings(
  holdings: readonly PortfolioTriageHolding[],
): PortfolioTriageHolding[] {
  return [...holdings].sort((a, b) => {
    const tierDiff = getTriageTierWeight(b) - getTriageTierWeight(a);
    if (tierDiff !== 0) return tierDiff;
    if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
    return (b.valueUsd ?? 0) - (a.valueUsd ?? 0);
  });
}

export {
  interpolateExitSlippagePct,
  resolveLiquidityCliffRatio,
  type ExitClipSplit,
  type ExitLadderPlan,
  type ExitLadderTranche,
  type ExitLadderTrancheId,
};

export interface ExitLadderInput {
  currentPriceUsd: number;
  entryPriceUsd: number;
  positionUsd?: number | null;
  forecast?: EnsembleExitForecast | null;
  exitReality?: ExitReality | null;
}

const UNAVAILABLE_LADDER_FORECAST: EnsembleExitForecast = {
  available: false,
  mint: '',
  evaluatedAt: '',
  currentPriceUsd: null,
  dropProb4hPct: null,
  dropProb12hPct: null,
  dropProb24hPct: null,
  upsideProb24hPct: null,
  modelBreakdown: null,
  analogSummary: null,
  action: 'WAIT_NO_EDGE',
  takeProfitZone: null,
  stopLossZone: null,
  plainSummary: '',
  safetyCapApplied: false,
  receiptSha256: '',
};

/**
 * Computes a plain-English exit plan, liquidity-impact notice, and 3-step profit/safety schedule
 * via `@tapcheck/shared/src/exitLadder`.
 */
export function computeExitLadderPlan(input: ExitLadderInput): ExitLadderPlan {
  return computeSharedExitLadderPlan({
    currentPriceUsd: input.currentPriceUsd,
    entryPriceUsd: input.entryPriceUsd,
    positionUsd: input.positionUsd,
    forecast: input.forecast ?? UNAVAILABLE_LADDER_FORECAST,
    exitReality: input.exitReality,
  });
}
