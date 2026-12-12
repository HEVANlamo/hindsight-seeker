import {
  SAMPLE_MINTS,
  isValidSolanaAddress,
  type EnsembleAction,
} from '@tapcheck/shared';
import { AppError, type Env } from '../types';
import { getTokenAudit, type CoingeckoServiceOptions } from './coingecko';
import {
  buildGuardedSwapTransaction,
  computeExitReality1k,
  computeTokenSpreadVsCoingecko,
} from './jupiter';
import { extractVerdictFromForecast, type OpportunityVerdict } from './opportunities';
import { getSolBalance, getWalletSplHoldingsRpc } from './rpc';

export const SOLANA_ACTION_VERSION = '2.2';
export const SOLANA_MAINNET_CHAIN_ID = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

export const SOLANA_ACTION_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept-Encoding',
  'Access-Control-Expose-Headers': 'X-Action-Version, X-Blockchain-Ids',
  'X-Action-Version': SOLANA_ACTION_VERSION,
  'X-Blockchain-Ids': SOLANA_MAINNET_CHAIN_ID,
};

export function isSolanaActionPath(path: string): boolean {
  return path === '/actions.json' || path === '/api/actions' || path.startsWith('/api/actions/');
}

export function setSolanaActionHeadersOnResponse(res: Response): Response {
  try {
    for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
      res.headers.set(key, val);
    }
    return res;
  } catch {
    const headers = new Headers(res.headers);
    for (const [key, val] of Object.entries(SOLANA_ACTION_HEADERS)) {
      headers.set(key, val);
    }
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
}

const DEFAULT_BLINK_ICON = 'https://assets.coingecko.com/coins/images/4128/standard/solana.png';
const MIN_SOL_GAS_RESERVE_LAMPORTS = 5_000_000n;
const MAX_SOLANA_U64 = 18_446_744_073_709_551_615n;

export interface SolanaActionLink {
  type: 'transaction';
  label: string;
  href: string;
}

export interface ActionGetResponse {
  type: 'action';
  icon: string;
  title: string;
  label: string;
  description: string;
  links: {
    actions: SolanaActionLink[];
  };
}

export interface ActionPostResponse {
  type: 'transaction';
  transaction: string;
  message: string;
}

export interface ActionsJsonResponse {
  rules: Array<{
    pathPattern: string;
    apiPath: string;
  }>;
}

export interface BlinksServiceOptions extends CoingeckoServiceOptions {
  getTokenAuditFn?: typeof getTokenAudit;
  getWalletSplHoldingsFn?: typeof getWalletSplHoldingsRpc;
  getSolBalanceFn?: typeof getSolBalance;
  buildGuardedSwapFn?: typeof buildGuardedSwapTransaction;
}

export function buildActionsJson(): ActionsJsonResponse {
  return {
    rules: [
      { pathPattern: '/api/actions/sell/**', apiPath: '/api/actions/sell/**' },
      { pathPattern: '/sell/**', apiPath: '/api/actions/sell/**' },
    ],
  };
}

function mapActionLabel(action: EnsembleAction | null | undefined): string {
  switch (action) {
    case 'STOP_LOSS_RISK':
      return 'Exit Risk';
    case 'TAKE_PROFIT':
      return 'Take Profit';
    case 'SCALE_OUT':
      return 'Trim';
    case 'HOLD':
      return 'Hold';
    case 'WAIT_NO_EDGE':
      return 'Wait';
    default:
      return 'Exit Check';
  }
}

function mapVerdictLabel(verdict: OpportunityVerdict): string {
  switch (verdict) {
    case 'STRONG_BUY':
      return 'Strong Buy';
    case 'BUY':
      return 'Buy';
    case 'SELL':
      return 'Sell';
    case 'AVOID':
      return 'Avoid';
    case 'WAIT':
    default:
      return 'Wait';
  }
}

function formatCompactPrice(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 'N/A';
  }
  if (value >= 1) {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (value >= 0.01) {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  }
  return `$${value.toPrecision(4)}`;
}

function resolveBlinkIcon(imageUrl: string | null | undefined): string {
  if (typeof imageUrl === 'string' && /^https:\/\//i.test(imageUrl.trim())) {
    return imageUrl.trim();
  }
  return DEFAULT_BLINK_ICON;
}

export function uiAmountToAtomic(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    return 0n;
  }
  if (amount >= 1e20) {
    return MAX_SOLANA_U64;
  }
  // Convert via fixed-point decimal string to avoid float overflow before BigInt conversion
  const fixed = amount.toFixed(decimals);
  if (fixed.includes('e') || fixed.includes('E')) {
    return amount >= 1 ? MAX_SOLANA_U64 : 0n;
  }
  const [intPart, fracPart = ''] = fixed.split('.');
  const paddedFrac = fracPart.padEnd(decimals, '0').slice(0, decimals);
  const rawStr = `${intPart}${paddedFrac}`.replace(/^0+/, '') || '0';
  try {
    const val = BigInt(rawStr);
    return val > MAX_SOLANA_U64 ? MAX_SOLANA_U64 : val;
  } catch {
    return 0n;
  }
}

export async function getSellActionMetadata(
  mintParam: string,
  env: Env,
  opts: BlinksServiceOptions = {},
): Promise<ActionGetResponse> {
  const mint = typeof mintParam === 'string' ? mintParam.trim() : '';
  if (!isValidSolanaAddress(mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana token mint address');
  }

  const getAuditFn = opts.getTokenAuditFn ?? getTokenAudit;
  const audit = await getAuditFn(mint, env, {
    spreadLookupFn: computeTokenSpreadVsCoingecko,
    exitRealityLookupFn: computeExitReality1k,
    ...opts,
  });

  if (!audit.found) {
    throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found on Solana DEX pools');
  }

  const symbol = audit.token?.symbol?.trim() || mint.slice(0, 6);
  const forecast = audit.ensembleForecast?.available ? audit.ensembleForecast : null;
  const verdict = extractVerdictFromForecast(forecast);
  const actionLabel = verdict ? mapVerdictLabel(verdict) : mapActionLabel(forecast?.action);

  const risk24hStr =
    typeof forecast?.dropProb24hPct === 'number' && Number.isFinite(forecast.dropProb24hPct)
      ? `${Math.round(forecast.dropProb24hPct)}%`
      : 'N/A';
  const tpStr = formatCompactPrice(forecast?.takeProfitZone?.tp1Usd);
  const slStr = formatCompactPrice(forecast?.stopLossZone?.slUsd);
  const exit1kStr =
    audit.exitReality?.available &&
    typeof audit.exitReality.exit1kUsd === 'number' &&
    Number.isFinite(audit.exitReality.exit1kUsd)
      ? `$${audit.exitReality.exit1kUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : 'N/A';

  const defaultOutput = mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC';

  return {
    type: 'action',
    icon: resolveBlinkIcon(audit.token?.imageUrl),
    title: `${symbol} — ${actionLabel}`,
    label: `Sell ${symbol}`,
    description: `24h Risk: ${risk24hStr} | Target: ${tpStr} | Stop: ${slStr} | $1k Est. Receive: ${exit1kStr}`,
    links: {
      actions: ([25, 50, 100] as const).map((pct) => ({
        type: 'transaction',
        label: `Sell ${pct}% -> ${defaultOutput}`,
        href: `/api/actions/sell/${mint}?pct=${pct}&output=${defaultOutput}`,
      })),
    },
  };
}

function formatMinimumOutputFloor(
  quote: Record<string, unknown> | null | undefined,
  outputRaw: 'USDC' | 'SOL',
): string | null {
  const rawThreshold = quote?.otherAmountThreshold;
  let atomicVal: number;
  if (typeof rawThreshold === 'string') {
    if (!/^[1-9][0-9]*$/.test(rawThreshold)) {
      return null;
    }
    atomicVal = Number(rawThreshold);
  } else if (typeof rawThreshold === 'number') {
    atomicVal = rawThreshold;
  } else {
    return null;
  }

  const decimals = outputRaw === 'SOL' ? 9 : 6;
  const uiAmount = atomicVal / 10 ** decimals;
  if (!Number.isFinite(uiAmount) || uiAmount <= 0) {
    return null;
  }

  const formatted =
    outputRaw === 'USDC'
      ? uiAmount >= 0.01
        ? uiAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : uiAmount.toFixed(4)
      : uiAmount >= 0.01
        ? uiAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
        : uiAmount.toFixed(6);

  return `${formatted} ${outputRaw}`;
}

export async function buildSellActionTransaction(
  params: {
    mint: string;
    body: unknown;
    pct?: string;
    output?: string;
    confirmWarn?: boolean;
  },
  env: Env,
  opts: BlinksServiceOptions = {},
): Promise<ActionPostResponse> {
  const mint = typeof params.mint === 'string' ? params.mint.trim() : '';
  if (!isValidSolanaAddress(mint)) {
    throw new AppError(400, 'INVALID_MINT', 'Invalid Solana token mint address');
  }

  if (!params.body || typeof params.body !== 'object' || Array.isArray(params.body)) {
    throw new AppError(400, 'INVALID_ACCOUNT', 'Request body must include a valid Solana "account"');
  }
  const accountRaw = (params.body as Record<string, unknown>).account;
  const account = typeof accountRaw === 'string' ? accountRaw.trim() : '';
  if (!isValidSolanaAddress(account)) {
    throw new AppError(400, 'INVALID_ACCOUNT', 'Invalid Solana "account" public key');
  }

  const pctRaw = (params.pct ?? '50').trim();
  const pctNum = Number(pctRaw);
  if (pctNum !== 25 && pctNum !== 50 && pctNum !== 100) {
    throw new AppError(400, 'INVALID_PERCENT', 'Query parameter "pct" must be 25, 50, or 100');
  }

  const defaultOutput = mint === SAMPLE_MINTS.USDC ? 'SOL' : 'USDC';
  const outputRaw = (params.output ?? defaultOutput).trim().toUpperCase();
  if (outputRaw !== 'USDC' && outputRaw !== 'SOL') {
    throw new AppError(400, 'INVALID_OUTPUT', 'Query parameter "output" must be USDC or SOL');
  }
  const outputMint = outputRaw === 'SOL' ? SAMPLE_MINTS.SOL : SAMPLE_MINTS.USDC;
  if (mint === outputMint) {
    throw new AppError(400, 'SAME_INPUT_OUTPUT_MINT', 'Input mint and output mint must differ');
  }

  const fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const getSplFn = opts.getWalletSplHoldingsFn ?? getWalletSplHoldingsRpc;
  const getSolFn = opts.getSolBalanceFn ?? getSolBalance;
  const buildSwapFn = opts.buildGuardedSwapFn ?? buildGuardedSwapTransaction;

  let sellAtomic = 0n;

  if (mint === SAMPLE_MINTS.SOL) {
    const solBalance = await getSolFn(account, env, fetchFn);
    const totalLamports = uiAmountToAtomic(solBalance, 9);
    if (totalLamports <= 0n) {
      throw new AppError(400, 'INSUFFICIENT_BALANCE', 'Wallet holds 0 SOL to sell');
    }
    if (totalLamports <= MIN_SOL_GAS_RESERVE_LAMPORTS) {
      throw new AppError(
        400,
        'INSUFFICIENT_BALANCE',
        'SOL balance is too low after reserving 0.005 SOL for network fees',
      );
    }
    const maxSellableLamports = totalLamports - MIN_SOL_GAS_RESERVE_LAMPORTS;
    const requestedLamports =
      pctNum === 100 ? maxSellableLamports : (totalLamports * BigInt(pctNum)) / 100n;
    sellAtomic =
      requestedLamports > maxSellableLamports ? maxSellableLamports : requestedLamports;
  } else {
    const holdings = await getSplFn(account, env, fetchFn);
    const matchingAccounts = holdings.filter((h) => h.mint === mint);
    let totalAtomic = 0n;
    for (const h of matchingAccounts) {
      if (typeof h.amountAtomic === 'string' && /^[0-9]+$/.test(h.amountAtomic)) {
        totalAtomic += BigInt(h.amountAtomic);
      } else if (Number.isFinite(h.amount) && h.amount > 0) {
        totalAtomic += uiAmountToAtomic(h.amount, h.decimals);
      }
    }
    if (totalAtomic <= 0n) {
      throw new AppError(
        400,
        'INSUFFICIENT_BALANCE',
        'Wallet holds 0 balance of this token to sell',
      );
    }
    if (totalAtomic > MAX_SOLANA_U64) {
      totalAtomic = MAX_SOLANA_U64;
    }
    sellAtomic = (totalAtomic * BigInt(pctNum)) / 100n;
  }

  if (sellAtomic <= 0n) {
    throw new AppError(
      400,
      'INSUFFICIENT_BALANCE',
      'Position is too small to sell this percentage — try selling 100% instead.',
    );
  }

  const swap = await buildSwapFn(
    {
      userPublicKey: account,
      inputMint: mint,
      outputMint,
      amountAtomic: sellAtomic.toString(),
      slippageBps: 100,
      overrideWarn: params.confirmWarn === true,
    },
    env,
    opts,
  );

  const details: string[] = [];
  if (typeof swap.guard.deviationBps === 'number' && Number.isFinite(swap.guard.deviationBps)) {
    details.push(`${(swap.guard.deviationBps / 100).toFixed(2)}% vs spot`);
  }
  const minOutputFloor = formatMinimumOutputFloor(swap.guard.quote, outputRaw);
  if (minOutputFloor) {
    details.push(`min received ${minOutputFloor}`);
  }
  const guardNote = details.length > 0 ? ` (${details.join(', ')})` : '';

  return {
    type: 'transaction',
    transaction: swap.swapTransactionBase64,
    message: `Guarded Jupiter swap ready: sell ${pctNum}% -> ${outputRaw}${guardNote}.`,
  };
}
