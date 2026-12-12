import {
  RISK_THRESHOLDS,
  SAMPLE_MINTS,
  type ExitReality,
  type TradeGuardRequest,
  type TradeGuardResponse,
  type TradeSwapRequest,
  type TradeSwapResponse,
} from '@tapcheck/shared';
import { AppError, type Env } from '../types';
import { getCoinGeckoTokenMarketSnapshot, type CoingeckoServiceOptions } from './coingecko';
import { getMintOnchainStatus } from './rpc';

const DEFAULT_JUPITER_QUOTE_URL = 'https://lite-api.jup.ag/swap/v1/quote';
const DEFAULT_JUPITER_SWAP_URL = 'https://lite-api.jup.ag/swap/v1/swap';
const JUPITER_QUOTE_TIMEOUT_MS = 6000;
const JUPITER_SWAP_TIMEOUT_MS = 5000;
const MULTI_EXIT_SIZES_USD = [1000, 5000, 25000] as const;

const MAX_SOLANA_U64 = 18_446_744_073_709_551_615n;
const POSITIVE_INT_REGEX = /^[1-9][0-9]*$/;

const STABLE_MINTS = new Set<string>([SAMPLE_MINTS.USDC, SAMPLE_MINTS.USDT]);

function validateAmountAtomic(amountAtomic: string): bigint {
  if (typeof amountAtomic !== 'string' || !POSITIVE_INT_REGEX.test(amountAtomic)) {
    throw new AppError(
      400,
      'INVALID_AMOUNT',
      'amountAtomic must be a positive integer within Solana u64 bounds',
    );
  }
  let parsed: bigint;
  try {
    parsed = BigInt(amountAtomic);
  } catch {
    throw new AppError(
      400,
      'INVALID_AMOUNT',
      'amountAtomic must be a positive integer within Solana u64 bounds',
    );
  }
  if (parsed <= 0n || parsed > MAX_SOLANA_U64) {
    throw new AppError(
      400,
      'INVALID_AMOUNT',
      'amountAtomic must be a positive integer within Solana u64 bounds',
    );
  }
  return parsed;
}

function computeAtomicAmountString(sizeUsd: number, priceUsd: number, decimals: number): string | null {
  if (
    !Number.isFinite(sizeUsd) ||
    sizeUsd <= 0 ||
    !Number.isFinite(priceUsd) ||
    priceUsd <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18
  ) {
    return null;
  }
  const rawAtomic = (sizeUsd / priceUsd) * 10 ** decimals;
  if (!Number.isFinite(rawAtomic) || rawAtomic <= 0) {
    return null;
  }
  try {
    const rounded = Math.max(1, Math.round(rawAtomic));
    if (!Number.isSafeInteger(rounded)) {
      return null;
    }
    const asBigInt = BigInt(rounded);
    if (asBigInt <= 0n || asBigInt > MAX_SOLANA_U64) {
      return null;
    }
    return asBigInt.toString();
  } catch {
    return null;
  }
}

function getWellKnownDecimals(mint: string): number | null {
  if (mint === SAMPLE_MINTS.SOL) return 9;
  if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) return 6;
  return null;
}

export interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  priceImpactPct?: string | number | null;
  [key: string]: unknown;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

type JupiterQuoteFetchResult =
  | { ok: true; quote: JupiterQuoteResponse }
  | {
      ok: false;
      reason: 'NO_JUPITER_EXIT_ROUTE' | 'JUPITER_UNAVAILABLE' | 'INVALID_JUPITER_QUOTE';
    };

const CONFIRMED_NO_ROUTE_PATTERN =
  /COULD_NOT_FIND_ANY_ROUTE|NO_ROUTES_FOUND|TOKEN_NOT_TRADABLE|could not find any route|token not tradable|\bno[\s_-]*routes?\b/i;

function isConfirmedNoRouteErrorBody(rawBody: string): boolean {
  if (!rawBody) return false;
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      const fields = [parsed.errorCode, parsed.code, parsed.error, parsed.message];
      for (const field of fields) {
        if (typeof field === 'string' && CONFIRMED_NO_ROUTE_PATTERN.test(field)) {
          return true;
        }
      }
    }
  } catch {
    // Fall through to raw text check
  }
  return CONFIRMED_NO_ROUTE_PATTERN.test(rawBody);
}

async function fetchJupiterQuote(
  params: {
    inputMint: string;
    outputMint: string;
    amountAtomic: string;
    slippageBps: number;
  },
  env: Env,
  fetchFn: typeof fetch,
): Promise<JupiterQuoteFetchResult> {
  const baseUrl = env.JUPITER_QUOTE_URL?.trim() || DEFAULT_JUPITER_QUOTE_URL;
  const url = new URL(baseUrl);
  url.searchParams.set('inputMint', params.inputMint);
  url.searchParams.set('outputMint', params.outputMint);
  url.searchParams.set('amount', params.amountAtomic);
  url.searchParams.set('slippageBps', String(params.slippageBps));

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), JUPITER_QUOTE_TIMEOUT_MS);

  try {
    const res = await fetchFn(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        return { ok: false, reason: 'JUPITER_UNAVAILABLE' };
      }
      const bodyText = await res.text().catch(() => '');
      if (res.status === 400 || isConfirmedNoRouteErrorBody(bodyText)) {
        return { ok: false, reason: 'NO_JUPITER_EXIT_ROUTE' };
      }
      return { ok: false, reason: 'JUPITER_UNAVAILABLE' };
    }
    let json: JupiterQuoteResponse;
    try {
      json = (await res.json()) as JupiterQuoteResponse;
    } catch {
      return { ok: false, reason: 'INVALID_JUPITER_QUOTE' };
    }
    if (
      !json ||
      typeof json.inAmount !== 'string' ||
      typeof json.outAmount !== 'string' ||
      !POSITIVE_INT_REGEX.test(json.inAmount) ||
      !POSITIVE_INT_REGEX.test(json.outAmount)
    ) {
      if (isConfirmedNoRouteErrorBody(JSON.stringify(json ?? ''))) {
        return { ok: false, reason: 'NO_JUPITER_EXIT_ROUTE' };
      }
      return { ok: false, reason: 'INVALID_JUPITER_QUOTE' };
    }
    return { ok: true, quote: json };
  } catch {
    return { ok: false, reason: 'JUPITER_UNAVAILABLE' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function resolveDecimals(
  mint: string,
  cgDecimals: number | null,
  env: Env,
  fetchFn: typeof fetch,
): Promise<number | null> {
  if (typeof cgDecimals === 'number' && Number.isInteger(cgDecimals)) {
    return cgDecimals;
  }
  const known = getWellKnownDecimals(mint);
  if (known !== null) {
    return known;
  }
  const rpcStatus = await getMintOnchainStatus(mint, env, fetchFn).catch(() => null);
  return rpcStatus?.decimals ?? null;
}

/**
 * Computes Jupiter implied USD price vs CoinGecko spot price for a single target mint
 * (quoted against USDC with 10 USDC input) for TokenAuditResponse.jupiterSpread.
 */
export async function computeTokenSpreadVsCoingecko(
  mint: string,
  coingeckoPriceUsd: number | null,
  decimals: number | null,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<{
  available: boolean;
  deviationBps: number | null;
  jupiterImpliedPriceUsd: number | null;
}> {
  if (
    coingeckoPriceUsd === null ||
    !Number.isFinite(coingeckoPriceUsd) ||
    coingeckoPriceUsd <= 0 ||
    mint === SAMPLE_MINTS.USDC
  ) {
    return { available: false, deviationBps: null, jupiterImpliedPriceUsd: null };
  }

  const targetDecimals = await resolveDecimals(mint, decimals, env, fetchFn);
  if (targetDecimals === null) {
    return { available: false, deviationBps: null, jupiterImpliedPriceUsd: null };
  }

  // Quote 10 USDC -> target mint
  const quoteRes = await fetchJupiterQuote(
    {
      inputMint: SAMPLE_MINTS.USDC,
      outputMint: mint,
      amountAtomic: '10000000', // 10 USDC (6 decimals)
      slippageBps: 50,
    },
    env,
    fetchFn,
  );
  if (!quoteRes.ok) {
    return { available: false, deviationBps: null, jupiterImpliedPriceUsd: null };
  }
  const quote = quoteRes.quote;

  const inUi = Number(quote.inAmount) / 10 ** 6;
  const outUi = Number(quote.outAmount) / 10 ** targetDecimals;
  if (!Number.isFinite(inUi) || !Number.isFinite(outUi) || inUi <= 0 || outUi <= 0) {
    return { available: false, deviationBps: null, jupiterImpliedPriceUsd: null };
  }

  const jupiterImpliedPriceUsd = inUi / outUi;
  const deviationBps = Math.round(
    (Math.abs(jupiterImpliedPriceUsd - coingeckoPriceUsd) / coingeckoPriceUsd) * 10_000,
  );

  return {
    available: true,
    deviationBps,
    jupiterImpliedPriceUsd,
  };
}

interface ParsedExitQuote {
  exitUsd: number;
  lossUsd: number;
  slippagePct: number;
  priceImpactPct: number | null;
}

function buildUnavailableMultiExit(unavailableReason: string): ExitReality {
  return {
    available: false,
    tradeSizeUsd: 1000,
    exit1kUsd: null,
    exitSlippagePct: null,
    exitLossUsd: null,
    priceImpactPct: null,
    exit1kSlippagePct: null,
    exit5kUsd: null,
    exit5kSlippagePct: null,
    exit25kUsd: null,
    exit25kSlippagePct: null,
    liquidityCliffRatio: null,
    unavailableReason,
  };
}

function parseExitQuote(
  quote: JupiterQuoteResponse | null,
  inputDecimals: number,
  outputDecimals: number,
  coingeckoPriceUsd: number,
): ParsedExitQuote | null {
  if (!quote) return null;
  const actualInputUsd = (Number(quote.inAmount) / 10 ** inputDecimals) * coingeckoPriceUsd;
  const rawOutUsd = Number(quote.outAmount) / 10 ** outputDecimals;
  if (!Number.isFinite(actualInputUsd) || actualInputUsd <= 0 || !Number.isFinite(rawOutUsd)) {
    return null;
  }
  const exitUsd = Number(rawOutUsd.toFixed(2));
  const lossUsd = Number((actualInputUsd - exitUsd).toFixed(2));
  const slippagePct = Number((((actualInputUsd - exitUsd) / actualInputUsd) * 100).toFixed(2));
  const rawImpact =
    quote.priceImpactPct !== undefined && quote.priceImpactPct !== null
      ? Number(quote.priceImpactPct)
      : null;
  const priceImpactPct =
    rawImpact !== null && Number.isFinite(rawImpact)
      ? Number((Math.abs(rawImpact) * 100).toFixed(2))
      : null;

  return { exitUsd, lossUsd, slippagePct, priceImpactPct };
}

/**
 * Simulates $1,000, $5,000, and $25,000 exit swaps (token -> USDC, or USDC -> USDT) in parallel
 * via Jupiter Quote API to expose multi-tier exit slippage and liquidity cliff ratios.
 */
export async function computeExitRealityMultiSize(
  mint: string,
  coingeckoPriceUsd: number | null,
  decimals: number | null,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<ExitReality> {
  if (
    coingeckoPriceUsd === null ||
    !Number.isFinite(coingeckoPriceUsd) ||
    coingeckoPriceUsd <= 0
  ) {
    return buildUnavailableMultiExit('SPOT_PRICE_UNAVAILABLE');
  }

  const targetDecimals = await resolveDecimals(mint, decimals, env, fetchFn);
  if (targetDecimals === null) {
    return buildUnavailableMultiExit('DECIMALS_UNAVAILABLE');
  }

  const outputMint = mint === SAMPLE_MINTS.USDC ? SAMPLE_MINTS.USDT : SAMPLE_MINTS.USDC;
  const outputDecimals = 6;

  const quoteResults = await Promise.allSettled(
    MULTI_EXIT_SIZES_USD.map((sizeUsd) => {
      const amountAtomic = computeAtomicAmountString(sizeUsd, coingeckoPriceUsd, targetDecimals);
      if (!amountAtomic) {
        return Promise.resolve<JupiterQuoteFetchResult>({
          ok: false,
          reason: 'NO_JUPITER_EXIT_ROUTE',
        });
      }
      return fetchJupiterQuote(
        {
          inputMint: mint,
          outputMint,
          amountAtomic,
          slippageBps: 50,
        },
        env,
        fetchFn,
      );
    }),
  );

  const [res1k, res5k, res25k] = quoteResults.map(
    (res): JupiterQuoteFetchResult =>
      res.status === 'fulfilled' ? res.value : { ok: false, reason: 'JUPITER_UNAVAILABLE' },
  );
  const quote1k = res1k.ok ? res1k.quote : null;
  const quote5k = res5k.ok ? res5k.quote : null;
  const quote25k = res25k.ok ? res25k.quote : null;
  const parsed1k = parseExitQuote(quote1k, targetDecimals, outputDecimals, coingeckoPriceUsd);
  const parsed5k = parseExitQuote(quote5k, targetDecimals, outputDecimals, coingeckoPriceUsd);
  const parsed25k = parseExitQuote(quote25k, targetDecimals, outputDecimals, coingeckoPriceUsd);

  if (!parsed1k) {
    const unavailableReason = res1k.ok ? 'INVALID_JUPITER_QUOTE' : res1k.reason;
    return {
      ...buildUnavailableMultiExit(unavailableReason),
      exit5kUsd: parsed5k?.exitUsd ?? null,
      exit5kSlippagePct: parsed5k?.slippagePct ?? null,
      exit25kUsd: parsed25k?.exitUsd ?? null,
      exit25kSlippagePct: parsed25k?.slippagePct ?? null,
    };
  }

  let liquidityCliffRatio: number | null = null;
  const denom1k = Math.max(0.05, parsed1k.slippagePct);
  if (parsed5k) {
    liquidityCliffRatio = Number((Math.max(0, parsed5k.slippagePct) / denom1k).toFixed(2));
  }

  return {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd: parsed1k.exitUsd,
    exitSlippagePct: parsed1k.slippagePct,
    exitLossUsd: parsed1k.lossUsd,
    priceImpactPct: parsed1k.priceImpactPct,
    exit1kSlippagePct: parsed1k.slippagePct,
    exit5kUsd: parsed5k?.exitUsd ?? null,
    exit5kSlippagePct: parsed5k?.slippagePct ?? null,
    exit25kUsd: parsed25k?.exitUsd ?? null,
    exit25kSlippagePct: parsed25k?.slippagePct ?? null,
    liquidityCliffRatio,
  };
}

/**
 * Backward-compatible alias delegating to computeExitRealityMultiSize so all existing callers
 * receive $1k, $5k, and $25k exit reality with liquidityCliffRatio.
 */
export async function computeExitReality1k(
  mint: string,
  coingeckoPriceUsd: number | null,
  decimals: number | null,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<ExitReality> {
  return computeExitRealityMultiSize(mint, coingeckoPriceUsd, decimals, env, fetchFn);
}

export async function runTradeGuard(
  req: TradeGuardRequest,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<TradeGuardResponse> {
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const slippageBps = req.slippageBps ?? 50;
  const checkedAt = new Date().toISOString();

  if (req.inputMint === req.outputMint) {
    throw new AppError(400, 'SAME_INPUT_OUTPUT_MINT', 'inputMint and outputMint must differ');
  }

  validateAmountAtomic(req.amountAtomic);
  if (
    req.slippageBps !== undefined &&
    (!Number.isInteger(req.slippageBps) || req.slippageBps < 1 || req.slippageBps > 5000)
  ) {
    throw new AppError(400, 'INVALID_SLIPPAGE', 'slippageBps must be an integer between 1 and 5000');
  }

  const [quoteRes, inSnap, outSnap] = await Promise.all([
    fetchJupiterQuote(
      {
        inputMint: req.inputMint,
        outputMint: req.outputMint,
        amountAtomic: req.amountAtomic,
        slippageBps,
      },
      env,
      fetchFn,
    ),
    getCoinGeckoTokenMarketSnapshot(req.inputMint, env, opts),
    getCoinGeckoTokenMarketSnapshot(req.outputMint, env, opts),
  ]);
  const quote = quoteRes.ok ? quoteRes.quote : null;

  if (!quote) {
    return {
      available: false,
      allowed: false,
      severity: 'WARN',
      deviationBps: null,
      thresholdBps: RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS,
      priceImpactPct: null,
      coingeckoPriceUsd: null,
      jupiterImpliedPriceUsd: null,
      quote: null,
      reasons: ['No Jupiter route available. Check pool liquidity before trading.'],
      checkedAt,
    };
  }

  const [inDecimals, outDecimals] = await Promise.all([
    resolveDecimals(req.inputMint, inSnap.decimals, env, fetchFn),
    resolveDecimals(req.outputMint, outSnap.decimals, env, fetchFn),
  ]);

  // Jupiter v1 priceImpactPct is returned as a decimal fraction (e.g. "0.02" = 2%, "0.201" = 20.1%).
  const rawImpact = quote.priceImpactPct !== undefined && quote.priceImpactPct !== null
    ? Number(quote.priceImpactPct)
    : null;
  const priceImpactPct =
    rawImpact !== null && Number.isFinite(rawImpact) ? Math.abs(rawImpact) * 100 : null;

  if (inDecimals === null || outDecimals === null) {
    return {
      available: false,
      allowed: false,
      severity: 'WARN',
      deviationBps: null,
      thresholdBps: RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS,
      priceImpactPct,
      coingeckoPriceUsd: null,
      jupiterImpliedPriceUsd: null,
      quote,
      reasons: ['Token decimals unavailable; unable to verify execution price.'],
      checkedAt,
    };
  }

  const inUi = Number(quote.inAmount) / 10 ** inDecimals;
  const outUi = Number(quote.outAmount) / 10 ** outDecimals;

  if (!Number.isFinite(inUi) || !Number.isFinite(outUi) || inUi <= 0 || outUi <= 0) {
    return {
      available: false,
      allowed: false,
      severity: 'WARN',
      deviationBps: null,
      thresholdBps: RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS,
      priceImpactPct,
      coingeckoPriceUsd: null,
      jupiterImpliedPriceUsd: null,
      quote,
      reasons: ['Jupiter returned invalid quote amounts.'],
      checkedAt,
    };
  }

  let coingeckoPriceUsd: number | null = null;
  let jupiterImpliedPriceUsd: number | null = null;

  const inputIsStable = STABLE_MINTS.has(req.inputMint);
  const outputIsStable = STABLE_MINTS.has(req.outputMint);
  const sellTargetLabel =
    req.outputMint === SAMPLE_MINTS.USDC
      ? 'USDC'
      : req.outputMint === SAMPLE_MINTS.USDT
        ? 'USDT'
        : req.outputMint === SAMPLE_MINTS.SOL
          ? 'SOL'
          : null;
  const isTrueSell = !inputIsStable && sellTargetLabel !== null;
  const actionLabel = isTrueSell && sellTargetLabel ? `Sell to ${sellTargetLabel}` : 'Swap';

  if (inputIsStable && outSnap.priceUsd !== null && outSnap.priceUsd > 0) {
    // Reference leg is inputMint ($1.00), target is outputMint
    jupiterImpliedPriceUsd = (inUi * 1.0) / outUi;
    coingeckoPriceUsd = outSnap.priceUsd;
  } else if (outputIsStable && inSnap.priceUsd !== null && inSnap.priceUsd > 0) {
    // Reference leg is outputMint ($1.00), target is inputMint
    jupiterImpliedPriceUsd = (outUi * 1.0) / inUi;
    coingeckoPriceUsd = inSnap.priceUsd;
  } else if (
    req.outputMint === SAMPLE_MINTS.SOL &&
    outSnap.priceUsd !== null &&
    outSnap.priceUsd > 0 &&
    inSnap.priceUsd !== null &&
    inSnap.priceUsd > 0
  ) {
    // Token -> SOL: quote leg is SOL, target is inputMint
    jupiterImpliedPriceUsd = (outUi * outSnap.priceUsd) / inUi;
    coingeckoPriceUsd = inSnap.priceUsd;
  } else if (
    inSnap.priceUsd !== null &&
    inSnap.priceUsd > 0 &&
    outSnap.priceUsd !== null &&
    outSnap.priceUsd > 0
  ) {
    // Arbitrary pair (including SOL -> Token or TokenA -> TokenB): target is outputMint
    jupiterImpliedPriceUsd = (inUi * inSnap.priceUsd) / outUi;
    coingeckoPriceUsd = outSnap.priceUsd;
  }

  let deviationBps: number | null = null;
  if (
    coingeckoPriceUsd !== null &&
    jupiterImpliedPriceUsd !== null &&
    coingeckoPriceUsd > 0
  ) {
    deviationBps = Math.round(
      (Math.abs(jupiterImpliedPriceUsd - coingeckoPriceUsd) / coingeckoPriceUsd) * 10_000,
    );
  }

  const reasons: string[] = [];
  let severity: TradeGuardResponse['severity'] = 'SAFE';
  let allowed = true;

  const isDeviationBlock =
    deviationBps !== null && deviationBps > RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS;
  const isImpactBlock =
    priceImpactPct !== null && priceImpactPct > RISK_THRESHOLDS.PRICE_IMPACT_BLOCK_PCT;
  const isDeviationWarn =
    deviationBps !== null &&
    deviationBps >= RISK_THRESHOLDS.PRICE_DEVIATION_WARN_BPS &&
    !isDeviationBlock;
  const isImpactWarn =
    priceImpactPct !== null &&
    priceImpactPct >= RISK_THRESHOLDS.PRICE_IMPACT_WARN_PCT &&
    !isImpactBlock;

  let netUsdProceeds: number | null = null;
  if (isTrueSell) {
    if (outputIsStable) {
      netUsdProceeds = outUi;
    } else if (
      req.outputMint === SAMPLE_MINTS.SOL &&
      outSnap.priceUsd !== null &&
      outSnap.priceUsd > 0
    ) {
      netUsdProceeds = outUi * outSnap.priceUsd;
    }
  }
  const formattedNetUsd =
    netUsdProceeds !== null && Number.isFinite(netUsdProceeds)
      ? `~$${netUsdProceeds.toFixed(2)}`
      : null;

  if (isTrueSell) {
    if (isImpactBlock) {
      severity = 'BLOCK';
      allowed = false;
      reasons.push(
        `${actionLabel} blocked: extreme ${priceImpactPct!.toFixed(2)}% pool price impact (max ${RISK_THRESHOLDS.PRICE_IMPACT_BLOCK_PCT}%${formattedNetUsd ? `, estimated net proceeds ${formattedNetUsd}` : ''}). High net-loss risk — split order size.`,
      );
    } else if (isDeviationBlock || isDeviationWarn || isImpactWarn || deviationBps === null) {
      severity = 'WARN';
      allowed = true;
      if (isDeviationBlock || isDeviationWarn) {
        if (formattedNetUsd) {
          reasons.push(
            `${actionLabel} quote is ${formattedNetUsd} (${deviationBps} bps off CoinGecko spot, ${(priceImpactPct ?? 0).toFixed(2)}% pool impact). Confirm to proceed.`,
          );
        } else {
          reasons.push(
            `${actionLabel} quote is ${deviationBps} bps off CoinGecko spot (${(priceImpactPct ?? 0).toFixed(2)}% pool impact). Confirm to proceed.`,
          );
        }
      }
      if (isImpactWarn) {
        reasons.push(
          `${actionLabel} impact ${priceImpactPct!.toFixed(2)}%${formattedNetUsd ? ` (${formattedNetUsd} net proceeds)` : ''} (spread ${deviationBps !== null ? `${deviationBps} bps` : 'n/a'}). Consider splitting size.`,
        );
      }
      if (deviationBps === null) {
        if (formattedNetUsd) {
          reasons.push(
            `${actionLabel} quote is ${formattedNetUsd} (spot price unavailable; ${priceImpactPct !== null ? `${priceImpactPct.toFixed(2)}%` : 'n/a'} pool impact). Confirm to proceed.`,
          );
        } else {
          reasons.push(
            `Spot price unavailable; ${actionLabel.toLowerCase()} spread unverified (impact ${priceImpactPct !== null ? `${priceImpactPct.toFixed(2)}%` : 'n/a'}). Confirm to proceed.`,
          );
        }
      }
    } else {
      reasons.push(
        `${actionLabel} clear: ${deviationBps} bps spread, ${(priceImpactPct ?? 0).toFixed(2)}% price impact.`,
      );
    }
  } else if (isDeviationBlock || isImpactBlock) {
    severity = 'BLOCK';
    allowed = false;
    if (isDeviationBlock) {
      reasons.push(
        `${actionLabel} blocked: ${deviationBps} bps off spot (max ${RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS} bps). Thin or stale pool.`,
      );
    }
    if (isImpactBlock) {
      reasons.push(
        `${actionLabel} blocked: ${priceImpactPct!.toFixed(2)}% price impact (max ${RISK_THRESHOLDS.PRICE_IMPACT_BLOCK_PCT}%). Split order size.`,
      );
    }
  } else if (isDeviationWarn || isImpactWarn || deviationBps === null) {
    severity = 'WARN';
    allowed = true;
    if (isDeviationWarn) {
      reasons.push(
        `${actionLabel} spread ${deviationBps} bps vs spot (${(priceImpactPct ?? 0).toFixed(2)}% impact). Confirm to proceed.`,
      );
    }
    if (isImpactWarn) {
      reasons.push(
        `${actionLabel} impact ${priceImpactPct!.toFixed(2)}% (spread ${deviationBps !== null ? `${deviationBps} bps` : 'n/a'}). Consider splitting size.`,
      );
    }
    if (deviationBps === null) {
      reasons.push(
        `Spot price unavailable; ${actionLabel.toLowerCase()} spread unverified (impact ${priceImpactPct !== null ? `${priceImpactPct.toFixed(2)}%` : 'n/a'}).`,
      );
    }
  } else {
    reasons.push(
      `${actionLabel} clear: ${deviationBps} bps spread, ${(priceImpactPct ?? 0).toFixed(2)}% price impact.`,
    );
  }

  return {
    available: true,
    allowed,
    severity,
    deviationBps,
    thresholdBps: RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS,
    priceImpactPct,
    coingeckoPriceUsd,
    jupiterImpliedPriceUsd,
    quote,
    reasons,
    checkedAt,
  };
}

export async function buildGuardedSwapTransaction(
  req: TradeSwapRequest,
  env: Env,
  opts: CoingeckoServiceOptions = {},
): Promise<TradeSwapResponse> {
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const guard = await runTradeGuard(
    {
      inputMint: req.inputMint,
      outputMint: req.outputMint,
      amountAtomic: req.amountAtomic,
      slippageBps: req.slippageBps,
    },
    env,
    opts,
  );

  if (!guard.available || !guard.quote) {
    throw new AppError(502, 'JUPITER_QUOTE_UNAVAILABLE', guard.reasons[0] ?? 'No Jupiter route available', {
      guard,
    });
  }

  if (guard.severity === 'BLOCK' || !guard.allowed) {
    throw new AppError(
      422,
      'TRADE_GUARD_BLOCKED',
      guard.reasons.join(' '),
      { guard },
    );
  }

  if (guard.severity === 'WARN' && req.overrideWarn !== true) {
    throw new AppError(
      409,
      'TRADE_GUARD_WARN_CONFIRM_REQUIRED',
      guard.reasons.join(' '),
      { guard },
    );
  }

  const swapUrl = env.JUPITER_SWAP_URL?.trim() || DEFAULT_JUPITER_SWAP_URL;
  const swapController = new AbortController();
  const swapTimer = globalThis.setTimeout(() => swapController.abort(), JUPITER_SWAP_TIMEOUT_MS);
  let swapRes: Response;
  try {
    swapRes = await fetchFn(swapUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        quoteResponse: guard.quote,
        userPublicKey: req.userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: 'auto',
      }),
      signal: swapController.signal,
    });
  } catch (err) {
    throw new AppError(
      502,
      'JUPITER_SWAP_UNREACHABLE',
      `Jupiter swap build failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    globalThis.clearTimeout(swapTimer);
  }

  if (!swapRes.ok) {
    throw new AppError(
      502,
      'JUPITER_SWAP_FAILED',
      `Jupiter swap endpoint returned HTTP ${swapRes.status}`,
    );
  }

  const payload = (await swapRes.json()) as {
    swapTransaction?: string;
    lastValidBlockHeight?: number;
  };

  if (typeof payload.swapTransaction !== 'string' || payload.swapTransaction.length === 0) {
    throw new AppError(502, 'JUPITER_SWAP_INVALID_RESPONSE', 'Missing swapTransaction in Jupiter response');
  }

  return {
    swapTransactionBase64: payload.swapTransaction,
    lastValidBlockHeight:
      typeof payload.lastValidBlockHeight === 'number' ? payload.lastValidBlockHeight : 0,
    guard,
  };
}
