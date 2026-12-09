import type { HealthResponse } from '@tapcheck/shared';

export type CoingeckoMode = HealthResponse['coingeckoMode'];

export interface Env {
  TAPCHECK_KV?: KVNamespace;
  SOLANA_CLUSTER?: string;
  SIWS_DOMAIN?: string;
  SIWS_URI?: string;
  SKR_MINT?: string;
  COINGECKO_API_TIER?: string;
  COINGECKO_API_KEY?: string;
  SOLANA_MAINNET_RPC_URL?: string;
  SOLANA_DEVNET_RPC_URL?: string;
  ALLOWED_DEV_SGT_WALLETS?: string;
  JUPITER_QUOTE_URL?: string;
  JUPITER_SWAP_URL?: string;
  PROXY_VERSION?: string;
  BIRDEYE_API_KEY?: string;
  SOLSCAN_API_KEY?: string;
  CRYPTOPANIC_API_KEY?: string;
}

export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Upstream rate limit exceeded') {
    super(429, 'RATE_LIMITED', message, { retryAfterSeconds });
    this.name = 'RateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class RpcUnavailableError extends AppError {
  constructor(message = 'Solana RPC is currently unavailable') {
    super(503, 'RPC_UNAVAILABLE', message);
    this.name = 'RpcUnavailableError';
  }
}

export function resolveCoingeckoMode(env: Env): CoingeckoMode {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (!apiKey) {
    return 'keyless_fallback';
  }
  const tier = env.COINGECKO_API_TIER?.trim().toLowerCase();
  if (tier === 'demo') {
    return 'demo_fallback';
  }
  return 'pro_analyst';
}

export function resolveMainnetRpcUrl(env: Env): string {
  const configured = env.SOLANA_MAINNET_RPC_URL?.trim();
  return configured && configured.length > 0 ? configured : 'https://api.mainnet-beta.solana.com';
}

function deriveHeliusDevnetUrl(mainnetRpcUrl?: string): string | undefined {
  const trimmed = mainnetRpcUrl?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const apiKey = parsed.searchParams.get('api-key')?.trim();
    if (host === 'mainnet.helius-rpc.com') {
      parsed.hostname = 'devnet.helius-rpc.com';
      return parsed.toString();
    }
    if (host.includes('helius') && apiKey) {
      return `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
    }
  } catch {
    // Ignore invalid URL strings
  }
  return undefined;
}

export function resolveDevnetRpcUrls(env: Env): string[] {
  const candidates = [
    env.SOLANA_DEVNET_RPC_URL?.trim(),
    deriveHeliusDevnetUrl(env.SOLANA_MAINNET_RPC_URL),
    'https://api.devnet.solana.com',
    'https://rpc.ankr.com/solana_devnet',
  ];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const url of candidates) {
    if (url && url.length > 0 && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}
