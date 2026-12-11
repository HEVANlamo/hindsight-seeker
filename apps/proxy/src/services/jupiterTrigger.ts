import { z } from 'zod';
import { SAMPLE_MINTS, isValidSolanaAddress } from '@tapcheck/shared';
import { AppError, resolveMainnetRpcUrl, type Env } from '../types';
import { getCoinGeckoTokenMarketSnapshot } from './coingecko';
import { getMintOnchainStatus, solanaJsonRpc } from './rpc';

const DEFAULT_JUPITER_TRIGGER_CREATE_URL = 'https://lite-api.jup.ag/trigger/v1/createOrder';
const DEFAULT_JUPITER_TRIGGER_CANCEL_URL = 'https://lite-api.jup.ag/trigger/v1/cancelOrder';
const DEFAULT_JUPITER_TRIGGER_ORDERS_URL = 'https://lite-api.jup.ag/trigger/v1/getTriggerOrders';
const DEFAULT_JUPITER_QUOTE_URL = 'https://lite-api.jup.ag/swap/v1/quote';

const JUPITER_TRIGGER_TIMEOUT_MS = 5000;
const MIN_EXPIRY_SECONDS = 3600;
const DEFAULT_EXPIRY_SECONDS = 7 * 24 * 3600;
const MAX_EXPIRY_SECONDS = 30 * 24 * 3600;

const MAX_SOLANA_U64 = 18_446_744_073_709_551_615n;
const POSITIVE_INT_REGEX = /^[1-9][0-9]*$/;
const ALLOWED_OUTPUT_MINTS = new Set<string>([SAMPLE_MINTS.USDC, SAMPLE_MINTS.SOL]);

export interface JupiterTriggerEnv extends Env {
  JUPITER_TRIGGER_CREATE_URL?: string;
  JUPITER_TRIGGER_CANCEL_URL?: string;
  JUPITER_TRIGGER_ORDERS_URL?: string;
}

export interface JupiterTriggerOptions {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

const SolanaAddressSchema = z
  .string()
  .trim()
  .refine((val) => isValidSolanaAddress(val), {
    message: 'Must be a valid Solana Base58 address',
  });

const PositiveU64StringSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (!POSITIVE_INT_REGEX.test(val)) return false;
      try {
        const parsed = BigInt(val);
        return parsed > 0n && parsed <= MAX_SOLANA_U64;
      } catch {
        return false;
      }
    },
    {
      message: 'Amount must be a positive integer within Solana u64 bounds',
    },
  );

export const CreateTriggerOrderRequestSchema = z
  .object({
    maker: SolanaAddressSchema,
    payer: SolanaAddressSchema.optional(),
    inputMint: SolanaAddressSchema,
    outputMint: SolanaAddressSchema.refine((val) => ALLOWED_OUTPUT_MINTS.has(val), {
      message: 'outputMint must be USDC or SOL',
    }),
    makingAmountAtomic: PositiveU64StringSchema,
    targetPriceUsd: z.number().finite().positive().optional(),
    takingAmountAtomic: PositiveU64StringSchema.optional(),
    inputDecimals: z.number().int().min(0).max(18).optional(),
    currentPriceUsd: z.number().finite().positive().optional(),
    expiredAt: z.number().int().positive().optional(),
    slippageBps: z.number().int().min(0).max(5000).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.inputMint === data.outputMint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['outputMint'],
        message: 'inputMint and outputMint must differ',
      });
    }
    if (data.targetPriceUsd === undefined && data.takingAmountAtomic === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetPriceUsd'],
        message: 'Provide targetPriceUsd or takingAmountAtomic',
      });
    }
  });

export type CreateTriggerOrderRequest = z.infer<typeof CreateTriggerOrderRequestSchema>;

export const CancelTriggerOrderRequestSchema = z.object({
  maker: SolanaAddressSchema,
  order: SolanaAddressSchema,
});

export type CancelTriggerOrderRequest = z.infer<typeof CancelTriggerOrderRequestSchema>;

export interface CreateTriggerOrderResponse {
  order: string | null;
  transactionBase64: string;
  requestId: string | null;
  makingAmountAtomic: string;
  takingAmountAtomic: string;
  targetPriceUsd: number | null;
  expiresAtIso: string;
}

export interface NormalizedTriggerOrder {
  orderKey: string;
  maker: string;
  inputMint: string;
  outputMint: string;
  makingAmountAtomic: string;
  takingAmountAtomic: string;
  remainingMakingAmountAtomic: string | null;
  remainingTakingAmountAtomic: string | null;
  status: string;
  createdAt: string | null;
  expiresAtIso: string | null;
}

export interface ListTriggerOrdersResponse {
  available: boolean;
  orders: NormalizedTriggerOrder[];
  reason: string | null;
}

export interface CancelTriggerOrderResponse {
  order: string;
  transactionBase64: string;
  requestId: string | null;
}

function getWellKnownDecimals(mint: string): number | null {
  if (mint === SAMPLE_MINTS.SOL) return 9;
  if (mint === SAMPLE_MINTS.USDC || mint === SAMPLE_MINTS.USDT) return 6;
  return null;
}

function createTimeoutFetch(fetchFn: typeof fetch, timeoutMs = 2500): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchFn(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      globalThis.clearTimeout(timer);
    }
  };
}

function isValidMintDecimals(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 18;
}

async function fetchTokenSupplyDecimalsRpc(
  mint: string,
  env: JupiterTriggerEnv,
  fetchFn: typeof fetch,
): Promise<number | null> {
  try {
    const rpcUrl = resolveMainnetRpcUrl(env);
    const timedFetch = createTimeoutFetch(fetchFn, 2500);
    const result = await solanaJsonRpc<{ value?: { decimals?: number } }>(
      rpcUrl,
      'getTokenSupply',
      [mint],
      timedFetch,
    );
    return isValidMintDecimals(result?.value?.decimals) ? result.value!.decimals : null;
  } catch {
    return null;
  }
}

async function resolveMintDecimals(
  mint: string,
  hintDecimals: number | undefined,
  snapshotDecimals: number | null,
  env: JupiterTriggerEnv,
  fetchFn: typeof fetch,
): Promise<number | null> {
  const known = getWellKnownDecimals(mint);
  if (known !== null) {
    return known;
  }
  if (isValidMintDecimals(snapshotDecimals)) {
    return snapshotDecimals;
  }
  const timedFetch = createTimeoutFetch(fetchFn, 2500);
  const rpcStatus = await getMintOnchainStatus(mint, env, timedFetch).catch(() => null);
  if (isValidMintDecimals(rpcStatus?.decimals)) {
    return rpcStatus.decimals;
  }
  const supplyDecimals = await fetchTokenSupplyDecimalsRpc(mint, env, fetchFn);
  if (supplyDecimals !== null) {
    return supplyDecimals;
  }
  if (isValidMintDecimals(hintDecimals)) {
    return hintDecimals;
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  timeoutMs = JUPITER_TRIGGER_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function readUpstreamErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof parsed.message === 'string' && parsed.message.trim().length > 0) {
        return parsed.message.trim();
      }
      if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
        return parsed.error.trim();
      }
    } catch {
      // Plain text error body
    }
    return text.slice(0, 180);
  } catch {
    return `HTTP ${res.status}`;
  }
}

function parseIsoOrEpochToIso(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        const ms = num > 1e12 ? num : num * 1000;
        return new Date(ms).toISOString();
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

function pickNonEmptyString(...candidates: unknown[]): string | null {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function pickAtomicString(...candidates: unknown[]): string | null {
  for (const val of candidates) {
    if (typeof val === 'string' && /^[0-9]+$/.test(val.trim())) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return String(Math.trunc(val));
    }
  }
  return null;
}

function formatTriggerPriceUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1) {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  }
  if (value >= 0.0001) {
    return `$${value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  }
  const decimals = Math.min(18, Math.max(8, Math.ceil(-Math.log10(value)) + 4));
  return `$${value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '')}`;
}

function computeTakingAmountAtomic(
  makingAtomic: bigint,
  targetPriceUsd: number,
  outputPriceUsd: number,
  inputDecimals: number,
  outputDecimals: number,
): bigint {
  const priceRatio = targetPriceUsd / outputPriceUsd;
  if (!Number.isFinite(priceRatio) || priceRatio <= 0) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Target price ratio is invalid for limit order calculation',
    );
  }

  const expStr = priceRatio.toExponential(15);
  const match = /^([0-9]+)(?:\.([0-9]+))?[eE]([+-]?[0-9]+)$/.exec(expStr);
  if (!match) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Unable to compute exact output amount for target price',
    );
  }

  const intPart = match[1];
  const fracPart = match[2] ?? '';
  const exp = Number.parseInt(match[3], 10);
  const mantissa = BigInt(`${intPart}${fracPart}`);
  const totalExp10 = exp - fracPart.length + outputDecimals - inputDecimals;

  if (totalExp10 > 20) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Computed limit order output exceeds Solana u64 maximum — reduce sell size or target price.',
    );
  }
  if (totalExp10 < -60) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Order size is too small at this target price — output rounds to 0 atomic units.',
    );
  }

  const numerator = makingAtomic * mantissa;
  let takingBig: bigint;
  if (totalExp10 >= 0) {
    takingBig = numerator * 10n ** BigInt(totalExp10);
  } else {
    const denom = 10n ** BigInt(-totalExp10);
    takingBig = (numerator + denom / 2n) / denom;
  }

  if (takingBig < 1n) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Order size is too small at this target price — output rounds to 0 atomic units.',
    );
  }
  if (takingBig > MAX_SOLANA_U64) {
    throw new AppError(
      400,
      'INVALID_TAKING_AMOUNT',
      'Computed limit order output exceeds Solana u64 maximum — reduce sell size or target price.',
    );
  }
  return takingBig;
}

async function fetchSolUsdPriceFallback(
  env: JupiterTriggerEnv,
  fetchFn: typeof fetch,
): Promise<number | null> {
  const baseUrl = env.JUPITER_QUOTE_URL?.trim() || DEFAULT_JUPITER_QUOTE_URL;
  const url = new URL(baseUrl);
  url.searchParams.set('inputMint', SAMPLE_MINTS.SOL);
  url.searchParams.set('outputMint', SAMPLE_MINTS.USDC);
  url.searchParams.set('amount', '1000000000');
  url.searchParams.set('slippageBps', '50');
  try {
    const res = await fetchWithTimeout(
      url.toString(),
      { method: 'GET', headers: { Accept: 'application/json' } },
      fetchFn,
      3000,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { outAmount?: unknown };
    const outAtomic =
      typeof data?.outAmount === 'string' && /^[0-9]+$/.test(data.outAmount.trim())
        ? Number(data.outAmount.trim())
        : typeof data?.outAmount === 'number' && Number.isFinite(data.outAmount)
          ? data.outAmount
          : null;
    if (outAtomic === null || outAtomic <= 0) return null;
    const solUsd = outAtomic / 1_000_000;
    return Number.isFinite(solUsd) && solUsd > 0 ? solUsd : null;
  } catch {
    return null;
  }
}

async function fetchInputSpotPriceUsdFallback(
  inputMint: string,
  inputDecimals: number,
  env: JupiterTriggerEnv,
  fetchFn: typeof fetch,
): Promise<number | null> {
  if (inputMint === SAMPLE_MINTS.USDC || inputMint === SAMPLE_MINTS.USDT) {
    return 1.0;
  }
  if (inputMint === SAMPLE_MINTS.SOL) {
    return fetchSolUsdPriceFallback(env, fetchFn);
  }
  const baseUrl = env.JUPITER_QUOTE_URL?.trim() || DEFAULT_JUPITER_QUOTE_URL;
  const url = new URL(baseUrl);
  url.searchParams.set('inputMint', SAMPLE_MINTS.USDC);
  url.searchParams.set('outputMint', inputMint);
  url.searchParams.set('amount', '10000000'); // 10 USDC (6 decimals)
  url.searchParams.set('slippageBps', '50');
  try {
    const res = await fetchWithTimeout(
      url.toString(),
      { method: 'GET', headers: { Accept: 'application/json' } },
      fetchFn,
      3000,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { outAmount?: unknown };
    const outAmountStr =
      typeof data?.outAmount === 'string' && POSITIVE_INT_REGEX.test(data.outAmount.trim())
        ? data.outAmount.trim()
        : null;
    if (!outAmountStr) return null;
    const outUi = Number(outAmountStr) / 10 ** inputDecimals;
    if (!Number.isFinite(outUi) || outUi <= 0) return null;
    const impliedUsd = 10 / outUi;
    return Number.isFinite(impliedUsd) && impliedUsd > 0 ? impliedUsd : null;
  } catch {
    return null;
  }
}

/**
 * Validates and builds an unsigned non-custodial Jupiter Trigger v1 Take-Profit limit order transaction.
 */
export async function createJupiterTriggerOrder(
  rawReq: unknown,
  env: JupiterTriggerEnv,
  opts: JupiterTriggerOptions = {},
): Promise<CreateTriggerOrderResponse> {
  const parsed = CreateTriggerOrderRequestSchema.safeParse(rawReq);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid trigger order request',
      { issues: parsed.error.issues },
    );
  }

  const req = parsed.data;
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const nowSec = Math.floor((opts.nowFn?.() ?? Date.now()) / 1000);

  let expiresAtSec: number;
  if (req.expiredAt === undefined) {
    expiresAtSec = nowSec + DEFAULT_EXPIRY_SECONDS;
  } else {
    const deltaSec = req.expiredAt - nowSec;
    if (deltaSec < MIN_EXPIRY_SECONDS || deltaSec > MAX_EXPIRY_SECONDS) {
      throw new AppError(
        400,
        'INVALID_EXPIRY',
        'expiredAt must be between 1 hour and 30 days from now',
      );
    }
    expiresAtSec = req.expiredAt;
  }

  const needsOutputPrice = req.outputMint === SAMPLE_MINTS.SOL;

  const cgOpts = {
    fetchFn,
    ...(opts.sleepFn ? { sleepFn: opts.sleepFn } : {}),
  };

  const [inSnap, outSnap] = await Promise.all([
    getCoinGeckoTokenMarketSnapshot(req.inputMint, env, cgOpts).catch(() => null),
    needsOutputPrice
      ? getCoinGeckoTokenMarketSnapshot(SAMPLE_MINTS.SOL, env, cgOpts).catch(() => null)
      : Promise.resolve(null),
  ]);

  const inputDecimals = await resolveMintDecimals(
    req.inputMint,
    req.inputDecimals,
    inSnap?.decimals ?? null,
    env,
    fetchFn,
  );
  const outputDecimals = getWellKnownDecimals(req.outputMint) ?? 6;

  let serverSpotInputPriceUsd: number | null =
    inSnap?.priceUsd !== null && inSnap?.priceUsd !== undefined && inSnap.priceUsd > 0
      ? inSnap.priceUsd
      : null;
  if (serverSpotInputPriceUsd === null && inputDecimals !== null) {
    serverSpotInputPriceUsd = await fetchInputSpotPriceUsdFallback(
      req.inputMint,
      inputDecimals,
      env,
      fetchFn,
    );
  }
  const spotInputPriceUsd = serverSpotInputPriceUsd ?? req.currentPriceUsd ?? null;

  let outputPriceUsd =
    req.outputMint === SAMPLE_MINTS.USDC
      ? 1.0
      : outSnap?.priceUsd !== null && outSnap?.priceUsd !== undefined && outSnap.priceUsd > 0
        ? outSnap.priceUsd
        : null;

  if (req.outputMint === SAMPLE_MINTS.SOL && outputPriceUsd === null) {
    outputPriceUsd = await fetchSolUsdPriceFallback(env, fetchFn);
  }

  let resolvedTakingAtomic: string;
  let resolvedTargetPriceUsd: number | null = req.targetPriceUsd ?? null;

  if (req.takingAmountAtomic !== undefined) {
    resolvedTakingAtomic = req.takingAmountAtomic;
    if (
      resolvedTargetPriceUsd === null &&
      inputDecimals !== null &&
      outputPriceUsd !== null &&
      outputPriceUsd > 0
    ) {
      const makingUi = Number(BigInt(req.makingAmountAtomic)) / 10 ** inputDecimals;
      const takingUi = Number(BigInt(req.takingAmountAtomic)) / 10 ** outputDecimals;
      if (Number.isFinite(makingUi) && Number.isFinite(takingUi) && makingUi > 0 && takingUi > 0) {
        resolvedTargetPriceUsd = (takingUi * outputPriceUsd) / makingUi;
      }
    }
  } else {
    if (inputDecimals === null) {
      throw new AppError(
        400,
        'DECIMALS_UNAVAILABLE',
        'Unable to determine input token decimals to compute limit order output amount',
      );
    }
    if (outputPriceUsd === null || outputPriceUsd <= 0) {
      throw new AppError(
        502,
        'OUTPUT_PRICE_UNAVAILABLE',
        'Unable to determine output token USD price for limit order calculation',
      );
    }

    const takingBig = computeTakingAmountAtomic(
      BigInt(req.makingAmountAtomic),
      req.targetPriceUsd!,
      outputPriceUsd,
      inputDecimals,
      outputDecimals,
    );
    resolvedTakingAtomic = takingBig.toString();
  }

  if (
    spotInputPriceUsd !== null &&
    resolvedTargetPriceUsd !== null &&
    resolvedTargetPriceUsd <= spotInputPriceUsd
  ) {
    throw new AppError(
      400,
      'TARGET_BELOW_SPOT',
      `Target price (${formatTriggerPriceUsd(resolvedTargetPriceUsd)}) must be above current spot (${formatTriggerPriceUsd(spotInputPriceUsd)}). Jupiter limit orders fill when market reaches or exceeds your target price.`,
    );
  }

  const createUrl = env.JUPITER_TRIGGER_CREATE_URL?.trim() || DEFAULT_JUPITER_TRIGGER_CREATE_URL;
  const orderParams: Record<string, string> = {
    makingAmount: req.makingAmountAtomic,
    takingAmount: resolvedTakingAtomic,
    expiredAt: String(expiresAtSec),
  };
  if (req.slippageBps !== undefined) {
    orderParams.slippageBps = String(req.slippageBps);
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchWithTimeout(
      createUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          inputMint: req.inputMint,
          outputMint: req.outputMint,
          maker: req.maker,
          payer: req.payer ?? req.maker,
          params: orderParams,
          computeUnitPrice: 'auto',
          wrapAndUnwrapSol: true,
        }),
      },
      fetchFn,
    );
  } catch (err) {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_UNREACHABLE',
      `Jupiter Trigger createOrder failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!upstreamRes.ok) {
    const detail = await readUpstreamErrorDetail(upstreamRes);
    throw new AppError(
      502,
      'JUPITER_TRIGGER_CREATE_FAILED',
      `Jupiter Trigger createOrder returned HTTP ${upstreamRes.status}: ${detail}`,
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await upstreamRes.json()) as Record<string, unknown>;
  } catch {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_INVALID_RESPONSE',
      'Jupiter Trigger createOrder returned non-JSON payload',
    );
  }

  const transactionBase64 = pickNonEmptyString(payload?.transaction, payload?.tx);
  if (!transactionBase64) {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_INVALID_RESPONSE',
      'Missing unsigned transaction in Jupiter Trigger response',
    );
  }

  return {
    order: pickNonEmptyString(payload?.order, payload?.orderKey),
    transactionBase64,
    requestId: pickNonEmptyString(payload?.requestId),
    makingAmountAtomic: req.makingAmountAtomic,
    takingAmountAtomic: resolvedTakingAtomic,
    targetPriceUsd: resolvedTargetPriceUsd,
    expiresAtIso: new Date(expiresAtSec * 1000).toISOString(),
  };
}

/**
 * Fetches and normalizes active non-custodial Jupiter Trigger orders for a wallet.
 */
export async function listJupiterTriggerOrders(
  wallet: string,
  env: JupiterTriggerEnv,
  opts: JupiterTriggerOptions = {},
): Promise<ListTriggerOrdersResponse> {
  const parsedWallet = SolanaAddressSchema.safeParse(wallet);
  if (!parsedWallet.success) {
    throw new AppError(400, 'INVALID_WALLET', 'Invalid Solana wallet address');
  }

  const fetchFn = opts.fetchFn ?? defaultFetch;
  const baseUrl = env.JUPITER_TRIGGER_ORDERS_URL?.trim() || DEFAULT_JUPITER_TRIGGER_ORDERS_URL;
  const url = new URL(baseUrl);
  url.searchParams.set('user', parsedWallet.data);
  url.searchParams.set('orderStatus', 'active');

  let res: Response;
  try {
    res = await fetchWithTimeout(
      url.toString(),
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      fetchFn,
    );
  } catch (err) {
    return {
      available: false,
      orders: [],
      reason: `Jupiter Trigger orders unreachable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    return {
      available: false,
      orders: [],
      reason: `Jupiter Trigger orders returned HTTP ${res.status}`,
    };
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return {
      available: false,
      orders: [],
      reason: 'Jupiter Trigger orders returned invalid JSON',
    };
  }

  const rawOrders = Array.isArray(json)
    ? json
    : json !== null &&
        typeof json === 'object' &&
        Array.isArray((json as { orders?: unknown }).orders)
      ? (json as { orders: unknown[] }).orders
      : null;

  if (!rawOrders) {
    return {
      available: false,
      orders: [],
      reason: 'Jupiter Trigger orders response missing orders array',
    };
  }

  const orders: NormalizedTriggerOrder[] = [];
  for (const entry of rawOrders) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const orderKey = pickNonEmptyString(item.orderKey, item.order, item.publicKey);
    const inputMint = pickNonEmptyString(item.inputMint);
    const outputMint = pickNonEmptyString(item.outputMint);
    const makingAmountAtomic = pickAtomicString(
      item.makingAmount,
      item.rawMakingAmount,
      item.inAmount,
    );
    const takingAmountAtomic = pickAtomicString(
      item.takingAmount,
      item.rawTakingAmount,
      item.outAmount,
      item.quotedAmount,
    );

    if (!orderKey || !inputMint || !outputMint || !makingAmountAtomic || !takingAmountAtomic) {
      continue;
    }

    orders.push({
      orderKey,
      maker: pickNonEmptyString(item.userPubkey, item.maker, item.owner) ?? parsedWallet.data,
      inputMint,
      outputMint,
      makingAmountAtomic,
      takingAmountAtomic,
      remainingMakingAmountAtomic: pickAtomicString(
        item.remainingMakingAmount,
        item.rawRemainingMakingAmount,
      ),
      remainingTakingAmountAtomic: pickAtomicString(
        item.remainingTakingAmount,
        item.rawRemainingTakingAmount,
      ),
      status: pickNonEmptyString(item.status) ?? 'active',
      createdAt: parseIsoOrEpochToIso(item.createdAt),
      expiresAtIso: parseIsoOrEpochToIso(item.expiredAt),
    });
  }

  return {
    available: true,
    orders,
    reason: null,
  };
}

/**
 * Builds an unsigned non-custodial Jupiter Trigger v1 cancelOrder transaction for wallet signing.
 */
export async function cancelJupiterTriggerOrder(
  rawReq: unknown,
  env: JupiterTriggerEnv,
  opts: JupiterTriggerOptions = {},
): Promise<CancelTriggerOrderResponse> {
  const parsed = CancelTriggerOrderRequestSchema.safeParse(rawReq);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Invalid cancel trigger order request',
      { issues: parsed.error.issues },
    );
  }

  const req = parsed.data;
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const cancelUrl = env.JUPITER_TRIGGER_CANCEL_URL?.trim() || DEFAULT_JUPITER_TRIGGER_CANCEL_URL;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchWithTimeout(
      cancelUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          maker: req.maker,
          order: req.order,
          computeUnitPrice: 'auto',
        }),
      },
      fetchFn,
    );
  } catch (err) {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_UNREACHABLE',
      `Jupiter Trigger cancelOrder failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!upstreamRes.ok) {
    const detail = await readUpstreamErrorDetail(upstreamRes);
    throw new AppError(
      502,
      'JUPITER_TRIGGER_CANCEL_FAILED',
      `Jupiter Trigger cancelOrder returned HTTP ${upstreamRes.status}: ${detail}`,
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await upstreamRes.json()) as Record<string, unknown>;
  } catch {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_INVALID_RESPONSE',
      'Jupiter Trigger cancelOrder returned non-JSON payload',
    );
  }

  const transactionBase64 = pickNonEmptyString(payload?.transaction, payload?.tx);
  if (!transactionBase64) {
    throw new AppError(
      502,
      'JUPITER_TRIGGER_INVALID_RESPONSE',
      'Missing unsigned cancel transaction in Jupiter Trigger response',
    );
  }

  return {
    order: req.order,
    transactionBase64,
    requestId: pickNonEmptyString(payload?.requestId),
  };
}
