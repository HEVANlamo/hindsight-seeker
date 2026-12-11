import { SKR_MINT, isValidSolanaAddress } from '@tapcheck/shared';
import {
  AppError,
  RateLimitError,
  RpcUnavailableError,
  resolveDevnetRpcUrls,
  resolveMainnetRpcUrl,
  type Env,
} from '../types';

export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export const ALLOWED_RPC_METHODS = new Set<string>([
  'getLatestBlockhash',
  'sendTransaction',
  'getSignatureStatuses',
  'getBalance',
  'getAccountInfo',
  'simulateTransaction',
]);

export const DEVNET_ONLY_RPC_METHODS = new Set<string>(['requestAirdrop']);

export type RpcCluster = 'devnet' | 'mainnet-beta';

export interface RpcRelayOptions {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  airdropRateLimitMax?: number;
  airdropRateLimitWindowMs?: number;
  timeoutMs?: number;
}

const DEFAULT_RATE_LIMIT_MAX = 120;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_AIRDROP_RATE_LIMIT_MAX = 3;
const DEFAULT_AIRDROP_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_AIRDROP_LAMPORTS = 2_000_000_000;
const DEFAULT_RPC_TIMEOUT_MS = 10_000;
const MAINNET_PUBLIC_FALLBACK_URL = 'https://api.mainnet-beta.solana.com';
const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const rpcRateLimitStore = new Map<string, RateLimitBucket>();
const airdropRateLimitStore = new Map<string, RateLimitBucket>();

export function clearRpcRateLimitStore(): void {
  rpcRateLimitStore.clear();
  airdropRateLimitStore.clear();
}

function normalizeClientIp(clientIp?: string): string {
  if (!clientIp) return 'anonymous';
  const firstHop = clientIp.split(',')[0]?.trim();
  return firstHop && firstHop.length > 0 ? firstHop : 'anonymous';
}

function enforceRateLimitBucket(
  store: Map<string, RateLimitBucket>,
  bucketKey: string,
  units: number,
  nowFn: () => number,
  maxRequests: number,
  windowMs: number,
  errorMessage: string,
): void {
  const now = nowFn();
  for (const [key, bucket] of store.entries()) {
    if (bucket.resetAt <= now) {
      store.delete(key);
    }
  }

  const existing = store.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    if (units > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      throw new RateLimitError(retryAfterSeconds, errorMessage);
    }
    store.set(bucketKey, {
      count: units,
      resetAt: now + windowMs,
    });
    return;
  }

  if (existing.count + units > maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    throw new RateLimitError(retryAfterSeconds, errorMessage);
  }

  existing.count += units;
}

interface ValidatedJsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: unknown;
}

function validateJsonRpcItem(raw: unknown): ValidatedJsonRpcRequest {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AppError(400, 'INVALID_RPC_REQUEST', 'JSON-RPC request must be an object');
  }

  const record = raw as Record<string, unknown>;
  if (record.jsonrpc !== undefined && record.jsonrpc !== '2.0') {
    throw new AppError(400, 'INVALID_RPC_REQUEST', 'JSON-RPC version must be "2.0"');
  }

  if (typeof record.method !== 'string' || record.method.trim().length === 0) {
    throw new AppError(400, 'INVALID_RPC_REQUEST', 'JSON-RPC request must include a valid "method"');
  }

  if (
    record.id !== undefined &&
    record.id !== null &&
    typeof record.id !== 'string' &&
    typeof record.id !== 'number'
  ) {
    throw new AppError(400, 'INVALID_RPC_REQUEST', 'JSON-RPC "id" must be a string, number, or null');
  }

  const normalized: ValidatedJsonRpcRequest = {
    jsonrpc: '2.0',
    method: record.method,
  };
  if (record.id !== undefined) {
    normalized.id = record.id as string | number | null;
  }
  if (record.params !== undefined) {
    normalized.params = record.params;
  }
  return normalized;
}

function parseAndValidateRpcBody(body: unknown): {
  isBatch: boolean;
  items: ValidatedJsonRpcRequest[];
  forwardedBody: ValidatedJsonRpcRequest | ValidatedJsonRpcRequest[];
} {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      throw new AppError(400, 'INVALID_RPC_REQUEST', 'JSON-RPC batch array must not be empty');
    }
    const items = body.map(validateJsonRpcItem);
    return {
      isBatch: true,
      items,
      forwardedBody: items,
    };
  }

  const item = validateJsonRpcItem(body);
  return {
    isBatch: false,
    items: [item],
    forwardedBody: item,
  };
}

function resolveUpstreamRpcUrls(cluster: RpcCluster, env: Env): string[] {
  if (cluster === 'devnet') {
    return resolveDevnetRpcUrls(env);
  }
  const primary = resolveMainnetRpcUrl(env);
  if (primary !== MAINNET_PUBLIC_FALLBACK_URL) {
    return [primary, MAINNET_PUBLIC_FALLBACK_URL];
  }
  return [primary];
}

function isValidUpstreamPayload(parsed: unknown, isBatch: boolean): boolean {
  if (isBatch) {
    return Array.isArray(parsed);
  }
  return (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    ('result' in parsed || 'error' in parsed || 'jsonrpc' in parsed)
  );
}

const RETRYABLE_RPC_ERROR_CODES = new Set<number>([-32000, -32005, 401, 403, 429]);
const RETRYABLE_RPC_ERROR_MSG_RE = /unauthorized|api key|authenticate|rate limit|too many|forbidden/i;
const AUTH_RPC_ERROR_MSG_RE = /unauthorized|api key|authenticate|forbidden/i;
const AIRDROP_RATE_LIMIT_MSG_RE =
  /rate\s*limit|too\s*many|airdrop.*limit|airdrop.*fail|limit.*reached|faucet.*limit|faucet.*busy|faucet.*dry|quota|throttl|try\s*again/i;

function validateRequestAirdropParams(params: unknown): void {
  if (!Array.isArray(params) || params.length < 2) {
    throw new AppError(
      400,
      'INVALID_RPC_REQUEST',
      'requestAirdrop requires params [address, lamports]',
    );
  }

  const [address, lamports] = params;
  if (typeof address !== 'string' || address.trim() !== address || !isValidSolanaAddress(address)) {
    throw new AppError(
      400,
      'INVALID_RPC_REQUEST',
      'requestAirdrop params[0] must be a valid Solana Base58 address',
    );
  }

  if (
    typeof lamports !== 'number' ||
    !Number.isFinite(lamports) ||
    !Number.isInteger(lamports) ||
    lamports <= 0 ||
    lamports > MAX_AIRDROP_LAMPORTS
  ) {
    throw new AppError(
      400,
      'INVALID_RPC_REQUEST',
      `requestAirdrop params[1] must be a positive integer <= ${MAX_AIRDROP_LAMPORTS} lamports`,
    );
  }
}

export function isRetryableUpstreamRpcError(parsed: unknown): boolean {
  const items = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue;
    }
    const err = (item as { error?: unknown }).error;
    if (typeof err !== 'object' || err === null || Array.isArray(err)) {
      continue;
    }
    const code = (err as { code?: unknown }).code;
    const message = (err as { message?: unknown }).message;
    if (
      typeof code === 'number' &&
      RETRYABLE_RPC_ERROR_CODES.has(code) &&
      typeof message === 'string' &&
      RETRYABLE_RPC_ERROR_MSG_RE.test(message)
    ) {
      return true;
    }
  }
  return false;
}

function classifyAirdropUpstreamPayload(parsed: unknown): {
  retryable: boolean;
  rateLimited: boolean;
} {
  const items = Array.isArray(parsed) ? parsed : [parsed];
  let retryable = false;
  let rateLimited = false;

  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue;
    }
    const err = (item as { error?: unknown }).error;
    if (typeof err !== 'object' || err === null || Array.isArray(err)) {
      continue;
    }
    const code = (err as { code?: unknown }).code;
    const message = (err as { message?: unknown }).message;
    const msg = typeof message === 'string' ? message : '';
    const isAuthMsg = AUTH_RPC_ERROR_MSG_RE.test(msg);
    const isLimitMsg = AIRDROP_RATE_LIMIT_MSG_RE.test(msg);

    if (code === 429) {
      retryable = true;
      rateLimited = true;
      continue;
    }

    if (code === -32601 || code === -32600) {
      retryable = true;
      if (isLimitMsg) {
        rateLimited = true;
      }
      continue;
    }

    if (code === -32603) {
      retryable = true;
      if (isLimitMsg || /internal error/i.test(msg)) {
        rateLimited = true;
      }
      continue;
    }

    if (code === -32000) {
      retryable = true;
      if (!isAuthMsg || isLimitMsg) {
        rateLimited = true;
      }
      continue;
    }

    if (code === -32005) {
      if (isAuthMsg || isLimitMsg) {
        retryable = true;
      }
      if (isLimitMsg) {
        rateLimited = true;
      }
      continue;
    }

    if (typeof code === 'number' && (code === 401 || code === 403) && isAuthMsg) {
      retryable = true;
      continue;
    }

    if (isLimitMsg) {
      retryable = true;
      rateLimited = true;
    }
  }

  return { retryable, rateLimited };
}

function parseRetryAfterSeconds(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }
  return null;
}

export async function relaySolanaRpc(
  cluster: RpcCluster,
  body: unknown,
  env: Env,
  clientIp?: string,
  opts: RpcRelayOptions = {},
): Promise<unknown> {
  const nowFn = opts.nowFn ?? Date.now;
  const rateLimitMax = opts.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX;
  const rateLimitWindowMs = opts.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const airdropRateLimitMax = opts.airdropRateLimitMax ?? DEFAULT_AIRDROP_RATE_LIMIT_MAX;
  const airdropRateLimitWindowMs =
    opts.airdropRateLimitWindowMs ?? DEFAULT_AIRDROP_RATE_LIMIT_WINDOW_MS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const ipKey = normalizeClientIp(clientIp);

  enforceRateLimitBucket(
    rpcRateLimitStore,
    ipKey,
    1,
    nowFn,
    rateLimitMax,
    rateLimitWindowMs,
    'RPC relay rate limit exceeded',
  );

  const { isBatch, items, forwardedBody } = parseAndValidateRpcBody(body);

  let airdropCount = 0;
  for (const item of items) {
    const isAllowed =
      ALLOWED_RPC_METHODS.has(item.method) ||
      (cluster === 'devnet' && DEVNET_ONLY_RPC_METHODS.has(item.method));
    if (!isAllowed) {
      throw new AppError(
        403,
        'RPC_METHOD_FORBIDDEN',
        `RPC method "${item.method}" is not allowlisted`,
      );
    }

    if (item.method === 'requestAirdrop') {
      validateRequestAirdropParams(item.params);
      airdropCount += 1;
    }
  }

  const hasAirdrop = airdropCount > 0;
  if (hasAirdrop) {
    enforceRateLimitBucket(
      airdropRateLimitStore,
      `airdrop:${ipKey}`,
      airdropCount,
      nowFn,
      airdropRateLimitMax,
      airdropRateLimitWindowMs,
      'Devnet airdrop rate limit exceeded',
    );
  }

  const upstreamUrls = resolveUpstreamRpcUrls(cluster, env);
  const serializedBody = JSON.stringify(forwardedBody);
  let sawAirdropRateLimit = false;
  let airdropRetryAfterSeconds = Math.max(1, Math.ceil(airdropRateLimitWindowMs / 1000));

  for (const upstreamUrl of upstreamUrls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(upstreamUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: serializedBody,
        signal: controller.signal,
      });

      if (!response.ok) {
        if (hasAirdrop) {
          if (response.status === 429) {
            sawAirdropRateLimit = true;
            const retryAfter = parseRetryAfterSeconds(response.headers.get('Retry-After'));
            if (retryAfter !== null) {
              airdropRetryAfterSeconds = retryAfter;
            }
          } else {
            const errBody = await response.text().catch(() => '');
            if (AIRDROP_RATE_LIMIT_MSG_RE.test(errBody) || /\b429\b/.test(errBody)) {
              sawAirdropRateLimit = true;
            }
          }
        }
        continue;
      }

      const parsed = (await response.json()) as unknown;
      if (!isValidUpstreamPayload(parsed, isBatch)) {
        continue;
      }

      if (hasAirdrop) {
        const classification = classifyAirdropUpstreamPayload(parsed);
        if (classification.rateLimited) {
          sawAirdropRateLimit = true;
        }
        if (classification.retryable) {
          continue;
        }
      } else if (isRetryableUpstreamRpcError(parsed)) {
        continue;
      }

      return parsed;
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  if (hasAirdrop && sawAirdropRateLimit) {
    throw new RateLimitError(
      airdropRetryAfterSeconds,
      'Devnet faucet is temporarily busy. Please try again or use faucet.solana.com.',
    );
  }

  throw new RpcUnavailableError('Solana RPC is currently unavailable');
}

export interface MintOnchainStatus {
  exists: boolean;
  isMintAccount: boolean;
  decimals: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
}

export interface RpcTokenHolding {
  mint: string;
  amount: number;
  decimals: number;
  amountAtomic?: string;
}

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: number;
  result?: T;
  error?: { code?: number; message?: string };
}

export async function solanaJsonRpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchFn: typeof fetch = defaultFetch,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params,
      }),
    });
  } catch (err) {
    throw new RpcUnavailableError(
      `Failed to reach Solana Mainnet RPC: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!response.ok) {
    throw new RpcUnavailableError(`Solana Mainnet RPC returned HTTP ${response.status}`);
  }

  let payload: JsonRpcResponse<T>;
  try {
    payload = (await response.json()) as JsonRpcResponse<T>;
  } catch {
    throw new RpcUnavailableError('Solana Mainnet RPC returned invalid JSON');
  }

  if (payload.error || payload.result === undefined) {
    throw new RpcUnavailableError(
      `Solana Mainnet RPC error: ${payload.error?.message ?? 'missing result'}`,
    );
  }

  return payload.result;
}

interface GetAccountInfoResult {
  value: {
    owner?: string;
    data?: {
      program?: string;
      parsed?: {
        type?: string;
        info?: {
          decimals?: number;
          mintAuthority?: string | null;
          freezeAuthority?: string | null;
        };
      };
    } | unknown;
  } | null;
}

export async function getMintOnchainStatus(
  mint: string,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<MintOnchainStatus> {
  const rpcUrl = resolveMainnetRpcUrl(env);
  const result = await solanaJsonRpc<GetAccountInfoResult>(
    rpcUrl,
    'getAccountInfo',
    [mint, { encoding: 'jsonParsed' }],
    fetchFn,
  );

  if (!result.value) {
    return {
      exists: false,
      isMintAccount: false,
      decimals: null,
      mintAuthorityActive: null,
      freezeAuthorityActive: null,
    };
  }

  const data = result.value.data as
    | {
        parsed?: {
          type?: string;
          info?: {
            decimals?: number;
            mintAuthority?: string | null;
            freezeAuthority?: string | null;
          };
        };
      }
    | undefined;

  const owner = result.value.owner;
  const isTokenProgram = owner === SPL_TOKEN_PROGRAM_ID || owner === TOKEN_2022_PROGRAM_ID;
  const parsed = data?.parsed;

  if (parsed?.type === 'mint' && parsed.info) {
    const info = parsed.info;
    return {
      exists: true,
      isMintAccount: true,
      decimals: typeof info.decimals === 'number' ? info.decimals : null,
      mintAuthorityActive:
        info.mintAuthority !== undefined ? info.mintAuthority !== null && info.mintAuthority !== '' : null,
      freezeAuthorityActive:
        info.freezeAuthority !== undefined
          ? info.freezeAuthority !== null && info.freezeAuthority !== ''
          : null,
    };
  }

  return {
    exists: true,
    isMintAccount: isTokenProgram,
    decimals: null,
    mintAuthorityActive: null,
    freezeAuthorityActive: null,
  };
}

export async function getSolBalance(
  walletAddress: string,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<number> {
  const rpcUrl = resolveMainnetRpcUrl(env);
  const result = await solanaJsonRpc<{ value: number }>(
    rpcUrl,
    'getBalance',
    [walletAddress],
    fetchFn,
  );
  return typeof result.value === 'number' && Number.isFinite(result.value)
    ? result.value / 1_000_000_000
    : 0;
}

interface TokenAccountsResult {
  value: Array<{
    account?: {
      data?: {
        parsed?: {
          info?: {
            mint?: string;
            tokenAmount?: {
              amount?: string;
              uiAmount?: number | null;
              uiAmountString?: string;
              decimals?: number;
            };
          };
        };
      };
    };
  }>;
}

export async function getSkrBalance(
  walletAddress: string,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<number> {
  const rpcUrl = resolveMainnetRpcUrl(env);
  const skrMint = env.SKR_MINT?.trim() || SKR_MINT;
  const result = await solanaJsonRpc<TokenAccountsResult>(
    rpcUrl,
    'getTokenAccountsByOwner',
    [walletAddress, { mint: skrMint }, { encoding: 'jsonParsed' }],
    fetchFn,
  );

  let total = 0;
  for (const item of result.value ?? []) {
    const tokenAmount = item.account?.data?.parsed?.info?.tokenAmount;
    const val =
      typeof tokenAmount?.uiAmount === 'number'
        ? tokenAmount.uiAmount
        : Number(tokenAmount?.uiAmountString ?? 0);
    if (Number.isFinite(val) && val > 0) {
      total += val;
    }
  }
  return total;
}

export async function getWalletSplHoldingsRpc(
  walletAddress: string,
  env: Env,
  fetchFn: typeof fetch = defaultFetch,
): Promise<RpcTokenHolding[]> {
  const rpcUrl = resolveMainnetRpcUrl(env);
  const [splSettled, token2022Settled] = await Promise.allSettled([
    solanaJsonRpc<TokenAccountsResult>(
      rpcUrl,
      'getTokenAccountsByOwner',
      [walletAddress, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }],
      fetchFn,
    ),
    solanaJsonRpc<TokenAccountsResult>(
      rpcUrl,
      'getTokenAccountsByOwner',
      [walletAddress, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }],
      fetchFn,
    ),
  ]);

  if (splSettled.status === 'rejected' && token2022Settled.status === 'rejected') {
    throw splSettled.reason;
  }

  const splItems = splSettled.status === 'fulfilled' ? (splSettled.value.value ?? []) : [];
  const token2022Items =
    token2022Settled.status === 'fulfilled' ? (token2022Settled.value.value ?? []) : [];

  const byMint = new Map<
    string,
    { mint: string; amount: number; decimals: number; atomicSum: bigint | null }
  >();
  for (const item of [...splItems, ...token2022Items]) {
    const info = item.account?.data?.parsed?.info;
    const mint = info?.mint;
    if (!mint) continue;
    const decimals = typeof info?.tokenAmount?.decimals === 'number' ? info.tokenAmount.decimals : 0;
    const rawAtomicStr =
      typeof info?.tokenAmount?.amount === 'string' ? info.tokenAmount.amount.trim() : '';
    const parsedAtomic = /^[0-9]+$/.test(rawAtomicStr) ? BigInt(rawAtomicStr) : null;
    const parsedUi =
      typeof info?.tokenAmount?.uiAmount === 'number'
        ? info.tokenAmount.uiAmount
        : Number(info?.tokenAmount?.uiAmountString ?? 0);
    const amount =
      Number.isFinite(parsedUi) && parsedUi > 0
        ? parsedUi
        : parsedAtomic !== null && parsedAtomic > 0n
          ? Number(parsedAtomic) / 10 ** decimals
          : 0;
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const existing = byMint.get(mint);
    if (existing) {
      existing.amount += amount;
      if (existing.atomicSum !== null && parsedAtomic !== null) {
        existing.atomicSum += parsedAtomic;
      } else {
        existing.atomicSum = null;
      }
    } else {
      byMint.set(mint, { mint, amount, decimals, atomicSum: parsedAtomic });
    }
  }

  return Array.from(byMint.values()).map((entry) => ({
    mint: entry.mint,
    amount: entry.amount,
    decimals: entry.decimals,
    ...(entry.atomicSum !== null ? { amountAtomic: entry.atomicSum.toString() } : {}),
  }));
}
