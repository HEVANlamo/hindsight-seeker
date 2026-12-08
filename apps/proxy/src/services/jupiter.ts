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

const STABLE_MINTS = new Set<string>([SAMPLE_MINTS.USDC, SAMPLE_MINTS.USDT]);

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

async function fetchJupiterQuote(
  params: {
    inputMint: string;
    outputMint: string;
    amountAtomic: string;
    slippageBps: number;
  },
  env: Env,
  fetchFn: typeof fetch,
): Promise<JupiterQuoteResponse | null> {
  const baseUrl = env.JUPITER_QUOTE_URL?.trim() || DEFAULT_JUPITER_QUOTE_URL;
  const url = new URL(baseUrl);
  url.searchParams.set('inputMint', params.inputMint);
  url.searchParams.set('outputMint', params.outputMint);
  url.searchParams.set('amount', params.amountAtomic);
  url.searchParams.set('slippageBps', String(params.slippageBps));

  try {
    const res = await fetchFn(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return null;
    }
    const json = (await res.json()) as JupiterQuoteResponse;
    if (!json || typeof json.inAmount !== 'string' || typeof json.outAmount !== 'string') {
      return null;
    }
    return json;
  } catch {
    return null;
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
  const quote = await fetchJupiterQuote(
    {
      inputMint: SAMPLE_MINTS.USDC,
      outputMint: mint,
      amountAtomic: '10000000', // 10 USDC (6 decimals)
      slippageBps: 50,
    },
    env,
    fetchFn,
  );
  if (!quote) {
    return { available: false, deviationBps: null, jupiterImpliedPriceUsd: null };
  }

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

/**
 * Simulates a $1,000 exit swap (token -> USDC) via Jupiter Quote API to expose
 * real-world exit slippage and dollar loss on thin pools without fabricating metrics.
 */
export async function computeExitReality1k(
  mint: string,
  coingeckoPriceUsd: number | null,
  decimals: number | null,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<ExitReality> {
  if (mint === SAMPLE_MINTS.USDC) {
    return {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 1000,
      exitSlippagePct: 0,
      exitLossUsd: 0,
      priceImpactPct: 0,
    };
  }

  if (
    coingeckoPriceUsd === null ||
    !Number.isFinite(coingeckoPriceUsd) ||
    coingeckoPriceUsd <= 0
  ) {
    return {
      available: false,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
      unavailableReason: 'SPOT_PRICE_UNAVAILABLE',
    };
  }

  const targetDecimals = await resolveDecimals(mint, decimals, env, fetchFn);
  if (targetDecimals === null) {
    return {
      available: false,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
      unavailableReason: 'DECIMALS_UNAVAILABLE',
    };
  }

  const tokensNeeded = 1000 / coingeckoPriceUsd;
  const amountAtomic = BigInt(
    Math.max(1, Math.round(tokensNeeded * 10 ** targetDecimals)),
  ).toString();

  const quote = await fetchJupiterQuote(
    {
      inputMint: mint,
      outputMint: SAMPLE_MINTS.USDC,
      amountAtomic,
      slippageBps: 50,
    },
    env,
    fetchFn,
  );

  if (!quote) {
    return {
      available: false,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
      unavailableReason: 'NO_JUPITER_EXIT_ROUTE',
    };
  }

  const actualInputUsd = (Number(quote.inAmount) / 10 ** targetDecimals) * coingeckoPriceUsd;
  const rawOutUsd = Number(quote.outAmount) / 10 ** 6;
  if (!Number.isFinite(actualInputUsd) || actualInputUsd <= 0 || !Number.isFinite(rawOutUsd)) {
    return {
      available: false,
      tradeSizeUsd: 1000,
      exit1kUsd: null,
      exitSlippagePct: null,
      exitLossUsd: null,
      priceImpactPct: null,
      unavailableReason: 'INVALID_JUPITER_QUOTE',
    };
  }

  const exit1kUsd = Number(rawOutUsd.toFixed(2));
  const exitLossUsd = Number((actualInputUsd - exit1kUsd).toFixed(2));
  const exitSlippagePct = Number((((actualInputUsd - exit1kUsd) / actualInputUsd) * 100).toFixed(2));
  const rawImpact =
    quote.priceImpactPct !== undefined && quote.priceImpactPct !== null
      ? Number(quote.priceImpactPct)
      : null;
  const priceImpactPct =
    rawImpact !== null && Number.isFinite(rawImpact)
      ? Number((Math.abs(rawImpact) * 100).toFixed(2))
      : null;

  return {
    available: true,
    tradeSizeUsd: 1000,
    exit1kUsd,
    exitSlippagePct,
    exitLossUsd,
    priceImpactPct,
  };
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

  const [quote, inSnap, outSnap] = await Promise.all([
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
      reasons: ['Jupiter quote unavailable; verify pool liquidity before swapping.'],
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
      reasons: ['Unable to resolve SPL mint decimals to verify implied execution price.'],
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
      reasons: ['Invalid quote amounts returned by Jupiter.'],
      checkedAt,
    };
  }

  let coingeckoPriceUsd: number | null = null;
  let jupiterImpliedPriceUsd: number | null = null;

  const inputIsStable = STABLE_MINTS.has(req.inputMint);
  const outputIsStable = STABLE_MINTS.has(req.outputMint);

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

  if (isDeviationBlock || isImpactBlock) {
    severity = 'BLOCK';
    allowed = false;
    if (isDeviationBlock) {
      reasons.push(
        `Execution price deviates ${deviationBps} bps from CoinGecko market price (>${RISK_THRESHOLDS.PRICE_DEVIATION_BLOCK_BPS} bps limit).`,
      );
    }
    if (isImpactBlock) {
      reasons.push(
        `Estimated price impact ${priceImpactPct!.toFixed(2)}% exceeds ${RISK_THRESHOLDS.PRICE_IMPACT_BLOCK_PCT}% safety cap.`,
      );
    }
  } else if (isDeviationWarn || isImpactWarn || deviationBps === null) {
    severity = 'WARN';
    allowed = true;
    if (isDeviationWarn) {
      reasons.push(
        `Moderate price spread (${deviationBps} bps) vs CoinGecko market price.`,
      );
    }
    if (isImpactWarn) {
      reasons.push(
        `Elevated price impact (${priceImpactPct!.toFixed(2)}%); consider smaller order size.`,
      );
    }
    if (deviationBps === null) {
      reasons.push('CoinGecko reference USD price unavailable for one leg; price deviation unchecked.');
    }
  } else {
    reasons.push(
      `Execution price within ${deviationBps} bps of CoinGecko spot with ${(priceImpactPct ?? 0).toFixed(2)}% impact.`,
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
    throw new AppError(502, 'JUPITER_QUOTE_UNAVAILABLE', guard.reasons[0] ?? 'Jupiter quote unavailable', {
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
      }),
    });
  } catch (err) {
    throw new AppError(
      502,
      'JUPITER_SWAP_UNREACHABLE',
      `Jupiter swap build failed: ${err instanceof Error ? err.message : String(err)}`,
    );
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
