import { z } from 'zod';
import { SAMPLE_MINTS } from './constants';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = (() => {
  const map = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE58_ALPHABET.length; i += 1) {
    map[BASE58_ALPHABET.charCodeAt(i)] = i;
  }
  return map;
})();

const SOLANA_BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Pure-JS Base58 decoder (zero Node builtins; compatible with Node, Workers, and Metro/Hermes).
 */
export function decodeBase58(input: string): Uint8Array | null {
  if (typeof input !== 'string' || input.length === 0) {
    return null;
  }

  let zeros = 0;
  while (zeros < input.length && input[zeros] === '1') {
    zeros += 1;
  }

  // Upper bound for decoded bytes: floor(len * log(58)/log(256)) + 1
  const size = Math.floor(((input.length - zeros) * 733) / 1000) + 1;
  const b256 = new Uint8Array(size);
  let length = 0;

  for (let i = zeros; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 128) {
      return null;
    }
    const val = BASE58_MAP[code];
    if (val === -1) {
      return null;
    }

    let carry = val;
    let j = 0;
    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k -= 1, j += 1) {
      carry += 58 * b256[k];
      b256[k] = carry & 0xff;
      carry >>= 8;
    }
    length = j;
  }

  // Skip leading zeroes in b256 buffer
  let it = size - length;
  while (it < size && b256[it] === 0) {
    it += 1;
  }

  const out = new Uint8Array(zeros + (size - it));
  out.fill(0, 0, zeros);
  let outIdx = zeros;
  while (it < size) {
    out[outIdx] = b256[it];
    outIdx += 1;
    it += 1;
  }

  return out;
}

export function isValidSolanaAddress(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!SOLANA_BASE58_REGEX.test(trimmed)) {
    return false;
  }
  const decoded = decodeBase58(trimmed);
  return decoded !== null && decoded.length === 32;
}

const QUOTE_FALLBACK_MINTS = new Set<string>([
  SAMPLE_MINTS.SOL,
  SAMPLE_MINTS.USDC,
  SAMPLE_MINTS.USDT,
]);

function stripTrailingPunctuation(segment: string): string {
  return segment.replace(/[?#&/.,;:!?)>\]}'"`]+$/g, '').trim();
}

function pickPreferredMintFromPair(pairSegment: string): string | null {
  const parts = pairSegment.split(/[-_]/).map((p) => stripTrailingPunctuation(p));
  const validMints = parts.filter((p) => isValidSolanaAddress(p));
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

/**
 * Extracts a valid 32-byte Base58 Solana mint/address from raw strings,
 * Solana Pay URIs, DEX/Explorer URLs, or Telegram/X/Discord snippets.
 */
export function extractSolanaMintFromInput(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // 1. Solana Pay URI: solana:<recipient>?...spl-token=<mint>...
  const solanaUriMatch = trimmed.match(/solana:([^\s?#]+)(?:\?([^\s#]+))?/i);
  if (solanaUriMatch) {
    const recipient = stripTrailingPunctuation(solanaUriMatch[1] ?? '');
    const query = solanaUriMatch[2] ?? '';
    if (query) {
      const splTokenRaw = parseQueryParam(query, 'spl-token');
      const splToken = splTokenRaw ? stripTrailingPunctuation(splTokenRaw) : null;
      if (splToken && isValidSolanaAddress(splToken)) {
        return splToken;
      }
    }
    if (isValidSolanaAddress(recipient)) {
      return recipient;
    }
  }

  // 2. Known Explorer / DEX URLs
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
      } else if (isValidSolanaAddress(candidate)) {
        return candidate;
      }
    }
  }

  // 3. Direct standalone address
  if (isValidSolanaAddress(trimmed)) {
    return trimmed;
  }

  // 4. Raw / Telegram / X / Discord snippet scan
  // Scan full alphanumeric runs so corrupted tokens with adjacent 0/O/I/l (e.g. O<JUP>, <JUP>l, 0x...)
  // are evaluated as a whole and never yield an inner Base58 substring.
  const alphanumericRuns = /[A-Za-z0-9]+/g;
  let runMatch: RegExpExecArray | null;
  while ((runMatch = alphanumericRuns.exec(trimmed)) !== null) {
    const token = runMatch[0];
    if (token.length >= 32 && token.length <= 44 && isValidSolanaAddress(token)) {
      return token;
    }
  }

  return null;
}

export const SolanaAddressSchema = z
  .string()
  .trim()
  .refine(isValidSolanaAddress, { message: 'Invalid Solana Base58 public key (expected 32 bytes)' });

export const RiskStatusSchema = z.enum(['SAFE', 'WARN', 'DANGER', 'UNAVAILABLE']);
export type RiskStatus = z.infer<typeof RiskStatusSchema>;

export const OverallRiskStatusSchema = z.enum(['SAFE', 'WARN', 'DANGER']);
export type OverallRiskStatus = z.infer<typeof OverallRiskStatusSchema>;

export const RiskFactorIdSchema = z.enum([
  'liquidity_depth',
  'holder_concentration',
  'token_security',
  'pool_age_sell_pressure',
  'market_integrity',
]);
export type RiskFactorId = z.infer<typeof RiskFactorIdSchema>;

export const RiskFactorSchema = z.object({
  id: RiskFactorIdSchema,
  label: z.string(),
  score: z.number().min(0),
  maxScore: z.number().positive(),
  available: z.boolean(),
  status: RiskStatusSchema,
  rawMetric: z.string(),
  explanation: z.string(),
});
export type RiskFactor = z.infer<typeof RiskFactorSchema>;

export const PocketRiskScoreSchema = z.object({
  totalScore: z.number().int().min(0).max(100),
  overallStatus: OverallRiskStatusSchema,
  isPartial: z.boolean(),
  availableMaxScore: z.number().min(0).max(100),
  rawScore: z.number().min(0).max(100),
  factors: z.array(RiskFactorSchema).length(5),
});
export type PocketRiskScore = z.infer<typeof PocketRiskScoreSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal('tapcheck-proxy'),
  version: z.string(),
  cluster: z.string(),
  coingeckoMode: z.enum(['pro_analyst', 'demo_fallback', 'keyless_fallback']),
  mainnetRpcConfigured: z.boolean(),
  kvBound: z.boolean(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const PoolSummarySchema = z.object({
  address: z.string(),
  name: z.string(),
  dexId: z.string().nullable(),
  reserveUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  priceUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  createdAt: z.string().nullable(),
  poolAgeHours: z.number().nullable(),
  h1Buys: z.number().nullable(),
  h1Sells: z.number().nullable(),
  baseTokenAddress: z.string().nullable(),
  quoteTokenAddress: z.string().nullable(),
});
export type PoolSummary = z.infer<typeof PoolSummarySchema>;

export const OhlcvCandleSchema = z.object({
  timestamp: z.number().finite(),
  open: z.number().finite(),
  high: z.number().finite(),
  low: z.number().finite(),
  close: z.number().finite(),
  volume: z.number().finite(),
});
export type OhlcvCandle = z.infer<typeof OhlcvCandleSchema>;

export const TradeItemSchema = z.object({
  txHash: z.string(),
  kind: z.enum(['buy', 'sell', 'unknown']),
  volumeUsd: z.number().nullable(),
  priceUsd: z.number().nullable(),
  timestamp: z.string(),
  maker: z.string().nullable(),
});
export type TradeItem = z.infer<typeof TradeItemSchema>;

export const HolderItemSchema = z.object({
  rank: z.number().int().positive(),
  address: z.string(),
  percentage: z.number(),
  balance: z.number().nullable(),
  label: z.string().nullable().optional(),
});
export type HolderItem = z.infer<typeof HolderItemSchema>;

export const HolderChartPointSchema = z.object({
  timestamp: z.string(),
  top10Pct: z.number().nullable(),
  holderCount: z.number().nullable(),
});
export type HolderChartPoint = z.infer<typeof HolderChartPointSchema>;

export const TokenMetadataSchema = z.object({
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  decimals: z.number().int().nullable(),
  imageUrl: z.string().nullable(),
  priceUsd: z.number().nullable(),
  fdvUsd: z.number().nullable(),
  marketCapUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  coingeckoCoinId: z.string().nullable(),
});
export type TokenMetadata = z.infer<typeof TokenMetadataSchema>;

export const ExitRealitySchema = z.object({
  available: z.boolean(),
  tradeSizeUsd: z.literal(1000),
  exit1kUsd: z.number().nullable(),
  exitSlippagePct: z.number().nullable(),
  exitLossUsd: z.number().nullable(),
  priceImpactPct: z.number().nullable(),
  exit1kSlippagePct: z.number().nullable().optional(),
  exit5kUsd: z.number().nullable().optional(),
  exit5kSlippagePct: z.number().nullable().optional(),
  exit25kUsd: z.number().nullable().optional(),
  exit25kSlippagePct: z.number().nullable().optional(),
  liquidityCliffRatio: z.number().nullable().optional(),
  unavailableReason: z.string().optional(),
});
export type ExitReality = z.infer<typeof ExitRealitySchema>;

export const MarketRegimeLabelSchema = z.enum(['RISK_ON', 'NEUTRAL', 'RISK_OFF']);
export type MarketRegimeLabel = z.infer<typeof MarketRegimeLabelSchema>;

export const MarketRegimeSummarySchema = z.object({
  solPriceUsd: z.number().nullable(),
  solReturn4hPct: z.number().nullable(),
  solReturn24hPct: z.number().nullable(),
  solVolatility24hPct: z.number().nullable(),
  btcPriceUsd: z.number().nullable(),
  btcReturn24hPct: z.number().nullable(),
  btcVolatility24hPct: z.number().nullable(),
  regimeLabel: MarketRegimeLabelSchema,
  updatedAt: z.string(),
});
export type MarketRegimeSummary = z.infer<typeof MarketRegimeSummarySchema>;

export const RugCheckSummarySchema = z.object({
  available: z.boolean(),
  mint: z.string(),
  rugScore: z.number().nullable(),
  rugScoreNormalized: z.number().nullable(),
  lpLockedPct: z.number().nullable(),
  lpBurned: z.boolean().nullable(),
  mintAuthorityActive: z.boolean().nullable(),
  freezeAuthorityActive: z.boolean().nullable(),
  insiderRiskFlag: z.boolean(),
  criticalRiskFlag: z.boolean(),
  topRiskFlags: z.array(z.string()),
  unavailableReason: z.string().optional(),
});
export type RugCheckSummary = z.infer<typeof RugCheckSummarySchema>;

export const DexFlowSummarySchema = z.object({
  available: z.boolean(),
  crossPoolLiquidityUsd: z.number().nullable(),
  buys5m: z.number().nullable(),
  sells5m: z.number().nullable(),
  buys1h: z.number().nullable(),
  sells1h: z.number().nullable(),
  buys6h: z.number().nullable(),
  sells6h: z.number().nullable(),
  buys24h: z.number().nullable(),
  sells24h: z.number().nullable(),
  buySellRatio5m: z.number().nullable(),
  buySellRatio1h: z.number().nullable(),
  buySellRatio6h: z.number().nullable(),
  buySellRatio24h: z.number().nullable(),
  sellAccel5mVs1h: z.number().nullable(),
  paidBoostCount: z.number(),
  paidPromotionFlag: z.boolean(),
  primaryPairAddress: z.string().nullable().optional(),
  unavailableReason: z.string().optional(),
});
export type DexFlowSummary = z.infer<typeof DexFlowSummarySchema>;

export const BirdeyeBoosterSchema = z
  .object({
    available: z.boolean(),
    top10HolderPct: z.number().nullable().optional(),
    ownerBalancePct: z.number().nullable().optional(),
    creatorBalancePct: z.number().nullable().optional(),
    isToken2022: z.boolean().nullable().optional(),
    transferFeePct: z.number().nullable().optional(),
    holderCount: z.number().nullable().optional(),
    uniqueWallet24h: z.number().nullable().optional(),
    topTraderSellBiasPct: z.number().nullable().optional(),
    liquidityUsd: z.number().nullable().optional(),
    unavailableReason: z.string().optional(),
  })
  .passthrough();
export type BirdeyeBooster = z.infer<typeof BirdeyeBoosterSchema>;

export const SolscanBoosterSchema = z
  .object({
    available: z.boolean(),
    whaleTransferCount1h: z.number().nullable().optional(),
    whaleTransferCount24h: z.number().nullable().optional(),
    whaleVolumeUsd1h: z.number().nullable().optional(),
    whaleNetOutflowUsd1h: z.number().nullable().optional(),
    velocitySpikeRatio: z.number().nullable().optional(),
    unavailableReason: z.string().optional(),
  })
  .passthrough();
export type SolscanBooster = z.infer<typeof SolscanBoosterSchema>;

export const CryptopanicBoosterSchema = z
  .object({
    available: z.boolean(),
    bearishCount24h: z.number().nullable().optional(),
    bullishCount24h: z.number().nullable().optional(),
    totalPosts24h: z.number().nullable().optional(),
    bearishHeadline: z.string().nullable().optional(),
    sentimentScore: z.number().nullable().optional(),
    unavailableReason: z.string().optional(),
  })
  .passthrough();
export type CryptopanicBooster = z.infer<typeof CryptopanicBoosterSchema>;

export const ProBoostersSummarySchema = z.object({
  birdeye: BirdeyeBoosterSchema,
  solscan: SolscanBoosterSchema,
  cryptopanic: CryptopanicBoosterSchema,
});
export type ProBoostersSummary = z.infer<typeof ProBoostersSummarySchema>;

export const EnsembleActionSchema = z.enum([
  'TAKE_PROFIT',
  'SCALE_OUT',
  'HOLD',
  'STOP_LOSS_RISK',
  'WAIT_NO_EDGE',
]);
export type EnsembleAction = z.infer<typeof EnsembleActionSchema>;

export const TradingVerdictSchema = z.enum(['STRONG_BUY', 'BUY', 'WAIT', 'SELL', 'AVOID']);
export type TradingVerdict = z.infer<typeof TradingVerdictSchema>;

export const PillarSentimentSchema = z.enum(['positive', 'neutral', 'negative']);
export type PillarSentiment = z.infer<typeof PillarSentimentSchema>;

export const TrendPillarSchema = z.object({
  id: z.literal('trend'),
  title: z.literal('Trend'),
  ratingLabel: z.enum(['Bullish', 'Neutral', 'Bearish']),
  sentiment: PillarSentimentSchema,
  confidencePct: z.number().finite().min(0).max(100),
  weightPct: z.literal(35),
  summary: z.string(),
});
export type TrendPillar = z.infer<typeof TrendPillarSchema>;

export const MomentumPatternsPillarSchema = z.object({
  id: z.literal('momentum_patterns'),
  title: z.literal('Momentum & Patterns'),
  ratingLabel: z.enum(['Positive', 'Neutral', 'Negative']),
  sentiment: PillarSentimentSchema,
  confidencePct: z.number().finite().min(0).max(100),
  weightPct: z.literal(40),
  summary: z.string(),
});
export type MomentumPatternsPillar = z.infer<typeof MomentumPatternsPillarSchema>;

export const RiskSafetyPillarSchema = z.object({
  id: z.literal('risk_safety'),
  title: z.literal('Risk & Safety'),
  ratingLabel: z.enum(['Low Risk', 'Medium Risk', 'High Risk']),
  sentiment: PillarSentimentSchema,
  confidencePct: z.number().finite().min(0).max(100),
  weightPct: z.literal(25),
  summary: z.string(),
  overrideActive: z.boolean(),
  overrideReason: z.string().nullable(),
});
export type RiskSafetyPillar = z.infer<typeof RiskSafetyPillarSchema>;

export const ThreePillarBreakdownSchema = z.object({
  legend: z.string(),
  trend: TrendPillarSchema,
  momentumPatterns: MomentumPatternsPillarSchema,
  riskSafety: RiskSafetyPillarSchema,
  safetyOverrideApplied: z.boolean(),
  safetyOverrideReason: z.string().nullable(),
  synthesisSummary: z.string(),
});
export type ThreePillarBreakdown = z.infer<typeof ThreePillarBreakdownSchema>;

export const WhyThisCallSummarySchema = z.object({
  thesisSentence: z.string(),
  reasonsFor: z.array(z.string()),
  risksToWatch: z.array(z.string()),
});
export type WhyThisCallSummary = z.infer<typeof WhyThisCallSummarySchema>;

export const KeyPriceLevelsSchema = z.object({
  buyZoneLowUsd: z.number().finite().positive(),
  buyZoneHighUsd: z.number().finite().positive(),
  buyZoneMidUsd: z.number().finite().positive(),
  priceTargetUsd: z.number().finite().positive(),
  priceTargetPct: z.number().finite(),
  riskFloorUsd: z.number().finite().positive(),
  riskFloorPct: z.number().finite(),
  rewardRiskRatio: z.number().finite().nonnegative().nullable(),
  estTradingCostUsd: z.number().finite().nonnegative().nullable(),
  estTradingCostPct: z.number().finite().nonnegative().nullable(),
  highCostWarning: z.boolean(),
});
export type KeyPriceLevels = z.infer<typeof KeyPriceLevelsSchema>;

export const TechnicalDiagnosticsSchema = z.object({
  stackerWeights: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  empiricalBaseRates: z.object({
    upside24hPct: z.number().finite(),
    drop24hPct: z.number().finite(),
    flat24hPct: z.number().finite(),
  }),
  cnnDrop24hPct: z.number().finite().min(0).max(100),
  lgbmDrop24hPct: z.number().finite().min(0).max(100),
  xgbActiveHeads: z.array(z.string()),
  analogDrop24hPct: z.number().finite().min(0).max(100),
  analogUpside24hPct: z.number().finite().min(0).max(100),
  dropProb4hPct: z.number().finite().min(0).max(100),
  dropProb12hPct: z.number().finite().min(0).max(100),
  dropProb24hPct: z.number().finite().min(0).max(100),
  upsideProb24hPct: z.number().finite().min(0).max(100),
  analogQuantiles: z.object({
    sampleCount: z.number().int().nonnegative(),
    p25Return24hPct: z.number().finite(),
    medianReturn24hPct: z.number().finite(),
    p75Return24hPct: z.number().finite(),
    medianReturn4hPct: z.number().finite(),
  }),
  tieredSlippage: z.object({
    exit1kPct: z.number().finite().nullable(),
    exit5kPct: z.number().finite().nullable(),
    exit25kPct: z.number().finite().nullable(),
  }),
  receiptSha256: z.string(),
});
export type TechnicalDiagnostics = z.infer<typeof TechnicalDiagnosticsSchema>;

export const ConvictionTierSchema = z.enum(['HIGH', 'MEDIUM', 'LOW_NO_EDGE']);
export type ConvictionTier = z.infer<typeof ConvictionTierSchema>;

export const EnsembleModelBreakdownSchema = z.object({
  cnnDrop24hPct: z.number().finite().min(0).max(100),
  lgbmDrop24hPct: z.number().finite().min(0).max(100),
  analogDrop24hPct: z.number().finite().min(0).max(100),
  agreementCount: z.number().int().min(0).max(3),
  agreementLabel: z.string(),
  convictionTier: ConvictionTierSchema,
});
export type EnsembleModelBreakdown = z.infer<typeof EnsembleModelBreakdownSchema>;

export const EnsembleAnalogSummarySchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  medianReturn24hPct: z.number().finite(),
  p25Return24hPct: z.number().finite(),
  p75Return24hPct: z.number().finite(),
  dropRatePct: z.number().finite(),
  upsideRatePct: z.number().finite().optional(),
  dropCount: z.number().int().nonnegative().optional(),
  upsideCount: z.number().int().nonnegative().optional(),
  medianReturn4hPct: z.number().finite(),
});
export type EnsembleAnalogSummary = z.infer<typeof EnsembleAnalogSummarySchema>;

export const EnsembleTakeProfitZoneSchema = z.object({
  tp1Usd: z.number().finite().positive(),
  tp2Usd: z.number().finite().positive(),
  tp1Pct: z.number().finite(),
  tp2Pct: z.number().finite(),
});
export type EnsembleTakeProfitZone = z.infer<typeof EnsembleTakeProfitZoneSchema>;

export const EnsembleStopLossZoneSchema = z.object({
  slUsd: z.number().finite().positive(),
  slPct: z.number().finite(),
});
export type EnsembleStopLossZone = z.infer<typeof EnsembleStopLossZoneSchema>;

export const EnsembleExitForecastSchema = z.object({
  available: z.boolean(),
  mint: z.string(),
  evaluatedAt: z.string(),
  currentPriceUsd: z.number().finite().positive().nullable(),
  dropProb4hPct: z.number().finite().min(0).max(100).nullable(),
  dropProb12hPct: z.number().finite().min(0).max(100).nullable(),
  dropProb24hPct: z.number().finite().min(0).max(100).nullable(),
  upsideProb24hPct: z.number().finite().min(0).max(100).nullable(),
  modelBreakdown: EnsembleModelBreakdownSchema.nullable(),
  analogSummary: EnsembleAnalogSummarySchema.nullable(),
  action: EnsembleActionSchema,
  verdict: TradingVerdictSchema.optional(),
  verdictLabel: z.string().optional(),
  confidencePct: z.number().finite().min(0).max(100).optional(),
  netExpectedReturnPct: z.number().finite().nullable().optional(),
  rewardRiskRatio: z.number().finite().nonnegative().nullable().optional(),
  pillars: ThreePillarBreakdownSchema.nullable().optional(),
  whyThisCall: WhyThisCallSummarySchema.nullable().optional(),
  keyLevels: KeyPriceLevelsSchema.nullable().optional(),
  technicalDetails: TechnicalDiagnosticsSchema.nullable().optional(),
  takeProfitZone: EnsembleTakeProfitZoneSchema.nullable(),
  stopLossZone: EnsembleStopLossZoneSchema.nullable(),
  plainSummary: z.string(),
  safetyCapApplied: z.boolean(),
  safetyCapReason: z.string().optional(),
  receiptSha256: z.string(),
  unavailableReason: z.string().optional(),
});
export type EnsembleExitForecast = z.infer<typeof EnsembleExitForecastSchema>;

export const TokenCausalSignalSchema = z.object({
  timestamp: z.number(),
  action: EnsembleActionSchema,
  verdict: TradingVerdictSchema.optional(),
  entryPriceUsd: z.number(),
  outcome24hPct: z.number(),
  hit: z.boolean(),
  frictionAdjustedOutcome24hPct: z.number().optional(),
  frictionAdjustedHit: z.boolean().optional(),
});
export type TokenCausalSignal = z.infer<typeof TokenCausalSignalSchema>;

export const TokenCausalProofSchema = z.object({
  available: z.boolean(),
  evaluatedSignals: z.number().int().nonnegative(),
  correctSignals: z.number().int().nonnegative(),
  hitRatePct: z.number().nullable(),
  frictionBpsAssumed: z.number().nonnegative().optional(),
  frictionAdjustedCorrectSignals: z.number().int().nonnegative().optional(),
  frictionAdjustedHitRatePct: z.number().nullable().optional(),
  recentSignals: z.array(TokenCausalSignalSchema),
  unavailableReason: z.string().optional(),
});
export type TokenCausalProof = z.infer<typeof TokenCausalProofSchema>;

export const PositionPlanSchema = z.object({
  entryPriceUsd: z.number().finite().positive(),
  currentPriceUsd: z.number().finite().positive(),
  unrealizedPnlPct: z.number().finite(),
  presetLabel: z.string(),
  recommendation: EnsembleActionSchema,
  tp1Usd: z.number().finite().positive().nullable(),
  tp2Usd: z.number().finite().positive().nullable(),
  slUsd: z.number().finite().positive().nullable(),
  suggestedSellPct: z.number().finite().min(0).max(100).nullable().optional(),
  riskRewardRatio: z.number().finite().nonnegative().nullable().optional(),
  plainSummary: z.string(),
});
export type PositionPlan = z.infer<typeof PositionPlanSchema>;

export const TokenAuditResponseSchema = z.object({
  mint: z.string(),
  found: z.boolean(),
  pooled: z.boolean(),
  token: TokenMetadataSchema.nullable(),
  primaryPool: PoolSummarySchema.nullable(),
  pools: z.array(PoolSummarySchema),
  ohlcvHourly: z.object({
    available: z.boolean(),
    candles: z.array(OhlcvCandleSchema),
  }),
  recentTrades: z.object({
    available: z.boolean(),
    trades: z.array(TradeItemSchema),
  }),
  topHolders: z.object({
    available: z.boolean(),
    top10Pct: z.number().nullable(),
    holders: z.array(HolderItemSchema).nullable(),
    unavailableReason: z.string().optional(),
  }),
  holdersChart: z.object({
    available: z.boolean(),
    points: z.array(HolderChartPointSchema).nullable(),
    unavailableReason: z.string().optional(),
  }),
  security: z.object({
    mintAuthorityActive: z.boolean().nullable(),
    freezeAuthorityActive: z.boolean().nullable(),
    gtScore: z.number().nullable(),
  }),
  jupiterSpread: z.object({
    available: z.boolean(),
    deviationBps: z.number().nullable(),
    jupiterImpliedPriceUsd: z.number().nullable(),
  }),
  exitReality: ExitRealitySchema,
  riskScore: PocketRiskScoreSchema,
  ohlcvDaily: z
    .object({
      available: z.boolean(),
      candles: z.array(OhlcvCandleSchema),
    })
    .optional(),
  marketRegime: MarketRegimeSummarySchema.optional(),
  rugCheck: RugCheckSummarySchema.optional(),
  dexFlow: DexFlowSummarySchema.optional(),
  proBoosters: ProBoostersSummarySchema.optional(),
  ensembleForecast: EnsembleExitForecastSchema.optional(),
  historicalProof: TokenCausalProofSchema.optional(),
  dataSource: z.enum(['coingecko_pro', 'coingecko_demo', 'geckoterminal_public']),
  cached: z.boolean(),
  fetchedAt: z.string(),
  warnings: z.array(z.string()),
});
export type TokenAuditResponse = z.infer<typeof TokenAuditResponseSchema>;

export const WalletBalanceItemSchema = z.object({
  mint: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  amount: z.number(),
  priceUsd: z.number().nullable(),
  valueUsd: z.number().nullable(),
  imageUrl: z.string().nullable().optional(),
});
export type WalletBalanceItem = z.infer<typeof WalletBalanceItemSchema>;

export const WalletTradeItemSchema = z.object({
  txHash: z.string(),
  timestamp: z.string(),
  type: z.enum(['buy', 'sell', 'swap', 'unknown']),
  tokenMint: z.string().nullable(),
  tokenSymbol: z.string().nullable(),
  volumeUsd: z.number().nullable(),
  poolAddress: z.string().nullable(),
});
export type WalletTradeItem = z.infer<typeof WalletTradeItemSchema>;

export const WalletRiskFlagSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  reason: z.string(),
  severity: z.enum(['WARN', 'DANGER']),
});
export type WalletRiskFlag = z.infer<typeof WalletRiskFlagSchema>;

export const WalletShieldResponseSchema = z.object({
  address: z.string(),
  solBalance: z.number().nullable(),
  balances: z.object({
    available: z.boolean(),
    items: z.array(WalletBalanceItemSchema).nullable(),
    unavailableReason: z.string().optional(),
  }),
  pnl: z.object({
    available: z.boolean(),
    realizedPnlUsd: z.number().nullable(),
    unrealizedPnlUsd: z.number().nullable(),
    totalPnlUsd: z.number().nullable(),
    winRatePct: z.number().nullable(),
    unavailableReason: z.string().optional(),
  }),
  recentTrades: z.object({
    available: z.boolean(),
    trades: z.array(WalletTradeItemSchema).nullable(),
    unavailableReason: z.string().optional(),
  }),
  riskFlags: z.array(WalletRiskFlagSchema),
  dataSource: z.enum(['coingecko_pro', 'coingecko_demo', 'geckoterminal_public', 'rpc_only']),
  cached: z.boolean(),
  fetchedAt: z.string(),
  warnings: z.array(z.string()),
});
export type WalletShieldResponse = z.infer<typeof WalletShieldResponseSchema>;

export const TradeGuardRequestSchema = z.object({
  inputMint: SolanaAddressSchema,
  outputMint: SolanaAddressSchema,
  amountAtomic: z.string().regex(/^[1-9][0-9]*$/, { message: 'amountAtomic must be a positive integer string' }),
  slippageBps: z.number().int().min(1).max(5000).optional(),
});
export type TradeGuardRequest = z.infer<typeof TradeGuardRequestSchema>;

export const TradeGuardResponseSchema = z.object({
  available: z.boolean(),
  allowed: z.boolean(),
  severity: z.enum(['SAFE', 'WARN', 'BLOCK']),
  deviationBps: z.number().nullable(),
  thresholdBps: z.literal(300),
  priceImpactPct: z.number().nullable(),
  coingeckoPriceUsd: z.number().nullable(),
  jupiterImpliedPriceUsd: z.number().nullable(),
  quote: z.record(z.unknown()).nullable(),
  reasons: z.array(z.string()),
  checkedAt: z.string(),
});
export type TradeGuardResponse = z.infer<typeof TradeGuardResponseSchema>;

export const TradeSwapRequestSchema = z.object({
  userPublicKey: SolanaAddressSchema,
  inputMint: SolanaAddressSchema,
  outputMint: SolanaAddressSchema,
  amountAtomic: z.string().regex(/^[1-9][0-9]*$/, { message: 'amountAtomic must be a positive integer string' }),
  slippageBps: z.number().int().min(1).max(5000).optional(),
  overrideWarn: z.boolean().optional(),
});
export type TradeSwapRequest = z.infer<typeof TradeSwapRequestSchema>;

export const TradeSwapResponseSchema = z.object({
  swapTransactionBase64: z.string(),
  lastValidBlockHeight: z.number().int().nonnegative(),
  guard: TradeGuardResponseSchema,
});
export type TradeSwapResponse = z.infer<typeof TradeSwapResponseSchema>;

export const SeekerNonceResponseSchema = z.object({
  nonce: z.string().min(16),
  domain: z.string().min(1),
  uri: z.string().url(),
  statement: z.string().min(1),
  version: z.literal('1'),
  chainId: z.literal('solana:mainnet'),
  issuedAt: z.string(),
  expirationTime: z.string(),
});
export type SeekerNonceResponse = z.infer<typeof SeekerNonceResponseSchema>;

export const SeekerVerifyRequestSchema = z.object({
  address: SolanaAddressSchema,
  nonce: z.string().min(16),
  signature: z.array(z.number().int().min(0).max(255)).length(64),
  signedMessage: z.array(z.number().int().min(0).max(255)).min(1),
});
export type SeekerVerifyRequest = z.infer<typeof SeekerVerifyRequestSchema>;

export const SeekerVerifyResponseSchema = z.object({
  verified: z.boolean(),
  address: z.string(),
  hasSgt: z.boolean(),
  sgtMints: z.array(z.string()),
  primarySgtMint: z.string().nullable(),
  isFirstClaimForSgt: z.boolean(),
  sgtAlreadyClaimedByOtherWallet: z.boolean(),
  skrBalance: z.number().nonnegative(),
  tier: z.enum(['SEEKER_PRO', 'FREE']),
  devAllowlisted: z.boolean(),
  verifiedAt: z.string(),
});
export type SeekerVerifyResponse = z.infer<typeof SeekerVerifyResponseSchema>;

export const AlertMetricSchema = z.enum([
  'price_usd',
  'liquidity_usd',
  'risk_score',
  'drop_prob_24h',
  'drop_prob_4h',
]);
export type AlertMetric = z.infer<typeof AlertMetricSchema>;

export const AlertConditionSchema = z.enum(['above', 'below']);
export type AlertCondition = z.infer<typeof AlertConditionSchema>;

export const AlertRuleSchema = z.object({
  id: z.string(),
  walletAddress: SolanaAddressSchema,
  mint: SolanaAddressSchema,
  symbol: z.string().optional(),
  metric: AlertMetricSchema,
  condition: AlertConditionSchema,
  threshold: z.number(),
  active: z.boolean(),
  createdAt: z.string(),
  lastTriggeredAt: z.string().nullable().optional(),
});
export type AlertRule = z.infer<typeof AlertRuleSchema>;

export const CreateAlertRequestSchema = z.object({
  walletAddress: SolanaAddressSchema,
  mint: SolanaAddressSchema,
  symbol: z.string().max(24).optional(),
  metric: AlertMetricSchema,
  condition: AlertConditionSchema,
  threshold: z.number().finite(),
  expoPushToken: z.string().max(200).optional(),
});
export type CreateAlertRequest = z.infer<typeof CreateAlertRequestSchema>;

export const RegisterPushTokenRequestSchema = z.object({
  walletAddress: SolanaAddressSchema,
  expoPushToken: z.string().min(1).max(200),
});
export type RegisterPushTokenRequest = z.infer<typeof RegisterPushTokenRequestSchema>;

export const PredictionGradeStatusSchema = z.enum(['LOCKED', 'PARTIAL', 'GRADED']);
export type PredictionGradeStatus = z.infer<typeof PredictionGradeStatusSchema>;

export const PredictionHorizonGradeSchema = z.object({
  grade: z.enum(['HIT', 'MISS', 'NEUTRAL']),
  realizedPct: z.number(),
  resolvedPriceUsd: z.number(),
  gradedAt: z.string(),
});
export type PredictionHorizonGrade = z.infer<typeof PredictionHorizonGradeSchema>;

export const PredictionLedgerEntrySchema = z.object({
  id: z.string(),
  mint: z.string(),
  symbol: z.string(),
  lockedAt: z.string(),
  entryPriceUsd: z.number(),
  action: EnsembleActionSchema,
  verdict: TradingVerdictSchema.optional(),
  dropProb4hPct: z.number(),
  dropProb24hPct: z.number(),
  upsideProb24hPct: z.number(),
  agreementCount: z.number().int().min(0).max(3),
  convictionTier: ConvictionTierSchema,
  safetyCapApplied: z.boolean().optional(),
  tp1Usd: z.number().nullable(),
  slUsd: z.number().nullable(),
  receiptSha256: z.string(),
  memoTxSignature: z.string().nullable().optional(),
  memoCluster: z.enum(['devnet', 'mainnet-beta']).nullable().optional(),
  walletAddress: z.string().nullable().optional(),
  status: PredictionGradeStatusSchema,
  grade4h: PredictionHorizonGradeSchema.nullable(),
  grade24h: PredictionHorizonGradeSchema.nullable(),
});
export type PredictionLedgerEntry = z.infer<typeof PredictionLedgerEntrySchema>;

export const TrackRecordResponseSchema = z.object({
  totalLocked: z.number().int().nonnegative(),
  graded4hCount: z.number().int().nonnegative(),
  graded24hCount: z.number().int().nonnegative(),
  hits4h: z.number().int().nonnegative(),
  hits24h: z.number().int().nonnegative(),
  winRate4hPct: z.number().nullable(),
  winRate24hPct: z.number().nullable(),
  overallWinRatePct: z.number().nullable(),
  recentEntries: z.array(PredictionLedgerEntrySchema),
  updatedAt: z.string(),
});
export type TrackRecordResponse = z.infer<typeof TrackRecordResponseSchema>;

export const RecordPredictionRequestSchema = z.object({
  entryId: z.string().min(1).max(128).optional(),
  mint: SolanaAddressSchema,
  symbol: z.string().max(24).optional(),
  walletAddress: SolanaAddressSchema.optional(),
  entryPriceUsd: z.number().finite().positive(),
  action: EnsembleActionSchema,
  verdict: TradingVerdictSchema.optional(),
  dropProb4hPct: z.number().finite().min(0).max(100),
  dropProb24hPct: z.number().finite().min(0).max(100),
  upsideProb24hPct: z.number().finite().min(0).max(100),
  agreementCount: z.number().int().min(0).max(3),
  convictionTier: ConvictionTierSchema,
  tp1Usd: z.number().finite().positive().nullable().optional(),
  slUsd: z.number().finite().positive().nullable().optional(),
  receiptSha256: z.string().min(16).max(128).optional(),
  memoTxSignature: z.string().min(32).max(128).optional(),
  memoCluster: z.enum(['devnet', 'mainnet-beta']).nullable().optional(),
});
export type RecordPredictionRequest = z.infer<typeof RecordPredictionRequestSchema>;

export const AlertsListResponseSchema = z.object({
  walletAddress: z.string(),
  tier: z.enum(['SEEKER_PRO', 'FREE']),
  maxRules: z.number().int().positive().nullable(),
  rules: z.array(AlertRuleSchema),
});
export type AlertsListResponse = z.infer<typeof AlertsListResponseSchema>;

export const TokenSearchItemSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  name: z.string(),
  priceUsd: z.number().nullable(),
  liquidityUsd: z.number().nullable(),
});
export type TokenSearchItem = z.infer<typeof TokenSearchItemSchema>;

export const TokenSearchResponseSchema = z.object({
  query: z.string(),
  items: z.array(TokenSearchItemSchema),
  updatedAt: z.string(),
  stale: z.boolean().optional(),
});
export type TokenSearchResponse = z.infer<typeof TokenSearchResponseSchema>;

export const ExitLadderTrancheIdSchema = z.enum(['NOW', 'TARGET_1', 'TARGET_2']);
export type ExitLadderTrancheId = z.infer<typeof ExitLadderTrancheIdSchema>;

export const ExitLadderTrancheSchema = z.object({
  id: ExitLadderTrancheIdSchema,
  label: z.string(),
  targetPriceUsd: z.number().finite().positive(),
  priceDeltaPct: z.number().finite(),
  sellPct: z.number().finite().min(0).max(100),
  grossUsd: z.number().finite().nonnegative().nullable(),
  estimatedSlippagePct: z.number().finite().min(0).max(100).nullable(),
  netReceiveUsd: z.number().finite().nonnegative().nullable(),
  rationale: z.string(),
});
export type ExitLadderTranche = z.infer<typeof ExitLadderTrancheSchema>;

export const ExitClipSplitSchema = z.object({
  recommendedClips: z.number().int().min(2).max(20),
  clipSizeUsd: z.number().finite().positive(),
  singleShotSlippagePct: z.number().finite().min(0).max(100),
  perClipSlippagePct: z.number().finite().min(0).max(100),
  estimatedSlippageSavedUsd: z.number().finite().nonnegative(),
  clipAdvice: z.string(),
});
export type ExitClipSplit = z.infer<typeof ExitClipSplitSchema>;

export const ExitLadderPlanSchema = z.object({
  available: z.boolean(),
  currentPriceUsd: z.number().finite().positive(),
  entryPriceUsd: z.number().finite().positive(),
  positionUsd: z.number().finite().positive().nullable(),
  unrealizedPnlPct: z.number().finite(),
  recommendation: EnsembleActionSchema,
  initialsRecoverySellPct: z.number().finite().min(1).max(95).nullable(),
  initialsRecoverySellUsd: z.number().finite().nonnegative().nullable(),
  remainingRunnerUsd: z.number().finite().nonnegative().nullable(),
  roundTripWarning: z.string().nullable(),
  stopFloorUsd: z.number().finite().positive().nullable(),
  totalPlannedSellPct: z.number().finite().min(0).max(100),
  moonbagPct: z.number().finite().min(0).max(100),
  moonbagUsd: z.number().finite().nonnegative().nullable(),
  totalGrossUsd: z.number().finite().nonnegative().nullable(),
  totalEstimatedSlippagePct: z.number().finite().min(0).max(100).nullable(),
  totalNetReceiveUsd: z.number().finite().nonnegative().nullable(),
  tranches: z.array(ExitLadderTrancheSchema).length(3),
  clipSplit: ExitClipSplitSchema.nullable(),
  plainSummary: z.string(),
});
export type ExitLadderPlan = z.infer<typeof ExitLadderPlanSchema>;

export const PortfolioTriageBucketSchema = z.enum([
  'EXIT_NOW',
  'TRIM_PROFIT',
  'WATCH_RISK',
  'HOLD',
]);
export type PortfolioTriageBucket = z.infer<typeof PortfolioTriageBucketSchema>;

export const PortfolioTriageItemSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  name: z.string().nullable(),
  balanceUi: z.number().finite().nonnegative(),
  valueUsd: z.number().finite().nonnegative(),
  priceUsd: z.number().finite().positive().nullable(),
  triageBucket: PortfolioTriageBucketSchema,
  urgencyScore: z.number().int().min(0).max(100),
  action: EnsembleActionSchema.nullable(),
  verdict: TradingVerdictSchema.nullable().optional(),
  dropProb24hPct: z.number().finite().min(0).max(100).nullable(),
  dropProb4hPct: z.number().finite().min(0).max(100).nullable(),
  estimatedSlippagePct: z.number().finite().min(0).max(100).nullable(),
  estimatedNetExitUsd: z.number().finite().nonnegative(),
  liquidityUsd: z.number().finite().nonnegative().nullable(),
  rugCritical: z.boolean(),
  reason: z.string(),
});
export type PortfolioTriageItem = z.infer<typeof PortfolioTriageItemSchema>;

export const PortfolioTriageResponseSchema = z.object({
  items: z.array(PortfolioTriageItemSchema),
  totalValueUsd: z.number().finite().nonnegative(),
  atRiskValueUsd: z.number().finite().nonnegative(),
  estimatedTotalNetExitUsd: z.number().finite().nonnegative(),
  unquotedCount: z.number().int().nonnegative().optional(),
  unquotedValueUsd: z.number().finite().nonnegative().optional(),
  urgentCount: z.number().int().nonnegative(),
  headline: z.string(),
  evaluatedAt: z.string(),
});
export type PortfolioTriageResponse = z.infer<typeof PortfolioTriageResponseSchema>;

export const TriggerOrderSideSchema = z.enum(['TAKE_PROFIT', 'STOP_LOSS', 'LIMIT_SELL']);
export type TriggerOrderSide = z.infer<typeof TriggerOrderSideSchema>;

export const TriggerOrderPreviewSchema = z.object({
  mint: z.string().min(1),
  symbol: z.string().min(1).max(24),
  outputMint: z.string().min(1),
  outputSymbol: z.string().min(1).max(24),
  side: TriggerOrderSideSchema,
  sellPct: z.number().finite().min(0).max(100),
  triggerPriceUsd: z.number().finite().positive(),
  currentPriceUsd: z.number().finite().positive(),
  priceDeltaPct: z.number().finite(),
  estimatedGrossUsd: z.number().finite().nonnegative().nullable(),
  estimatedNetUsd: z.number().finite().nonnegative().nullable(),
  makingAmountAtomic: z.string().regex(/^[1-9][0-9]*$/).nullable().optional(),
  takingAmountAtomic: z.string().regex(/^[1-9][0-9]*$/).nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  provider: z.enum(['jupiter_trigger', 'alert_only']),
  note: z.string(),
});
export type TriggerOrderPreview = z.infer<typeof TriggerOrderPreviewSchema>;
