import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token';
import { address as toSolanaAddress, createSolanaRpc, getBase58Encoder } from '@solana/kit';
import { verifySignIn } from '@solana/wallet-standard-util';
import {
  sha256Hex,
  type SeekerNonceResponse,
  type SeekerVerifyRequest,
  type SeekerVerifyResponse,
} from '@tapcheck/shared';
import { AppError, RpcUnavailableError, resolveMainnetRpcUrl, type Env } from '../types';
import { getSkrBalance } from './rpc';

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

interface SgtClaimRecord {
  walletAddress: string;
  claimedAt: string;
}

interface WalletTierRecord {
  tier: 'SEEKER_PRO' | 'FREE';
  updatedAt: string;
}

export interface SiwsSessionRecord {
  tokenHash: string;
  walletAddress: string;
  issuedAt: string;
  expiresAt: string;
}

export type SeekerVerifyWithSessionResponse = SeekerVerifyResponse & {
  alertSessionToken?: string;
};

const SIWS_SESSION_TTL_SEC = 30 * 24 * 3600;

// In-memory fallback stores used when env.TAPCHECK_KV is unbound (e.g. Vitest) or on KV write errors.
const memNonceStore = new Map<string, SeekerNonceResponse>();
const memSgtClaimStore = new Map<string, SgtClaimRecord>();
const memWalletTierStore = new Map<string, WalletTierRecord>();
const memSiwsSessionStore = new Map<string, SiwsSessionRecord>();

export function clearSeekerMemoryStores(): void {
  memNonceStore.clear();
  memSgtClaimStore.clear();
  memWalletTierStore.clear();
  memSiwsSessionStore.clear();
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseAllowedDevWallets(env: Env): Set<string> {
  const raw = env.ALLOWED_DEV_SGT_WALLETS?.trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
}

async function consumeNonce(
  nonce: string,
  kv?: KVNamespace,
): Promise<SeekerNonceResponse | null> {
  const key = `siws_nonce:${nonce}`;

  // Memory fallback path (or local test store)
  const memVal = memNonceStore.get(key);
  if (memVal) {
    memNonceStore.delete(key);
    if (kv) {
      await kv.delete(key).catch(() => undefined);
    }
    return memVal;
  }

  if (!kv) {
    return null;
  }

  const kvVal = await kv.get<SeekerNonceResponse>(key, 'json').catch(() => null);
  if (!kvVal) {
    return null;
  }
  await kv.delete(key).catch(() => undefined);
  return kvVal;
}

async function readSgtClaim(
  sgtMint: string,
  kv?: KVNamespace,
): Promise<SgtClaimRecord | null> {
  const key = `sgt_claim:${sgtMint}`;
  const memVal = memSgtClaimStore.get(key);
  if (memVal) return memVal;

  if (!kv) return null;
  const kvVal = await kv.get<SgtClaimRecord>(key, 'json').catch(() => null);
  if (kvVal) {
    memSgtClaimStore.set(key, kvVal);
  }
  return kvVal;
}

async function writeSgtClaim(
  sgtMint: string,
  record: SgtClaimRecord,
  kv?: KVNamespace,
): Promise<void> {
  const key = `sgt_claim:${sgtMint}`;
  memSgtClaimStore.set(key, record);
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(record));
  } catch (err) {
    console.warn('KV put failed in writeSgtClaim:', err instanceof Error ? err.message : String(err));
  }
}

export async function getWalletEntitlementTier(
  walletAddress: string,
  env: Env,
): Promise<'SEEKER_PRO' | 'FREE'> {
  if (parseAllowedDevWallets(env).has(walletAddress)) {
    return 'SEEKER_PRO';
  }
  const key = `wallet_tier:${walletAddress}`;
  const memVal = memWalletTierStore.get(key);
  if (memVal) return memVal.tier;

  if (!env.TAPCHECK_KV) return 'FREE';
  const kvVal = await env.TAPCHECK_KV.get<WalletTierRecord>(key, 'json').catch(() => null);
  if (kvVal) {
    memWalletTierStore.set(key, kvVal);
    return kvVal.tier;
  }
  return 'FREE';
}

async function persistWalletTier(
  walletAddress: string,
  tier: 'SEEKER_PRO' | 'FREE',
  kv?: KVNamespace,
): Promise<void> {
  const key = `wallet_tier:${walletAddress}`;
  const record: WalletTierRecord = {
    tier,
    updatedAt: new Date().toISOString(),
  };
  memWalletTierStore.set(key, record);
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(record));
  } catch (err) {
    console.warn('KV put failed in persistWalletTier:', err instanceof Error ? err.message : String(err));
  }
}

async function persistSiwsSession(
  walletAddress: string,
  record: SiwsSessionRecord,
  kv?: KVNamespace,
): Promise<void> {
  const key = `siws_session:${walletAddress}`;
  memSiwsSessionStore.set(key, record);
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(record), { expirationTtl: SIWS_SESSION_TTL_SEC });
  } catch (err) {
    console.warn('KV put failed in persistSiwsSession:', err instanceof Error ? err.message : String(err));
  }
}

export async function readWalletSiwsSession(
  walletAddress: string,
  kv?: KVNamespace,
): Promise<SiwsSessionRecord | null> {
  const key = `siws_session:${walletAddress}`;
  const nowMs = Date.now();
  const isValidRecord = (val: unknown): val is SiwsSessionRecord => {
    if (!val || typeof val !== 'object') return false;
    const rec = val as Partial<SiwsSessionRecord>;
    if (
      typeof rec.tokenHash !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(rec.tokenHash) ||
      typeof rec.walletAddress !== 'string' ||
      rec.walletAddress !== walletAddress ||
      typeof rec.expiresAt !== 'string'
    ) {
      return false;
    }
    const expMs = Date.parse(rec.expiresAt);
    return Number.isFinite(expMs) && expMs > nowMs;
  };

  if (kv) {
    const kvVal = await kv.get<SiwsSessionRecord>(key, 'json').catch(() => null);
    if (isValidRecord(kvVal)) {
      const normalized = { ...kvVal, tokenHash: kvVal.tokenHash.toLowerCase() };
      memSiwsSessionStore.set(key, normalized);
      return normalized;
    }
    if (kvVal !== null) {
      return null;
    }
  }

  const memVal = memSiwsSessionStore.get(key);
  if (isValidRecord(memVal)) {
    return { ...memVal, tokenHash: memVal.tokenHash.toLowerCase() };
  }
  if (memVal) {
    memSiwsSessionStore.delete(key);
  }
  return null;
}

export async function verifyWalletSiwsSession(
  walletAddress: string,
  token: string,
  env: Env,
): Promise<boolean> {
  const trimmed = token.trim();
  if (!trimmed) return false;
  const session = await readWalletSiwsSession(walletAddress, env.TAPCHECK_KV);
  if (!session) return false;
  const providedHash = sha256Hex(trimmed).toLowerCase();
  return constantTimeEqualHex(providedHash, session.tokenHash.toLowerCase());
}

export async function hasKnownWalletProfile(walletAddress: string, env: Env): Promise<boolean> {
  if (parseAllowedDevWallets(env).has(walletAddress)) {
    return true;
  }
  if (await readWalletSiwsSession(walletAddress, env.TAPCHECK_KV)) {
    return true;
  }
  const tierKey = `wallet_tier:${walletAddress}`;
  if (memWalletTierStore.has(tierKey)) {
    return true;
  }
  if (env.TAPCHECK_KV) {
    const kvTier = await env.TAPCHECK_KV.get<WalletTierRecord>(tierKey, 'json').catch(() => null);
    if (kvTier) {
      memWalletTierStore.set(tierKey, kvTier);
      return true;
    }
  }
  return false;
}

export interface SeekerVerifyOptions {
  fetchFn?: typeof fetch;
  getSgtMintsFn?: (walletAddress: string, env: Env) => Promise<string[]>;
  getSkrBalanceFn?: (walletAddress: string, env: Env) => Promise<number>;
  verifySiwsFn?: typeof verifySignIn;
}

export async function issueSiwsNonce(env: Env): Promise<SeekerNonceResponse> {
  const randomBytes = new Uint8Array(16);
  crypto.getRandomValues(randomBytes);
  const nonce = bytesToHex(randomBytes);

  const issuedAt = new Date();
  const expirationTime = new Date(issuedAt.getTime() + 300_000);

  const payload: SeekerNonceResponse = {
    nonce,
    domain: env.SIWS_DOMAIN?.trim() || 'hindsight.tapcheck-proxy.workers.dev',
    uri: env.SIWS_URI?.trim() || 'https://hindsight.tapcheck-proxy.workers.dev',
    statement: 'Sign in with Solana to verify your Seeker device ownership on Hindsight.',
    version: '1',
    chainId: 'solana:mainnet',
    issuedAt: issuedAt.toISOString(),
    expirationTime: expirationTime.toISOString(),
  };

  const key = `siws_nonce:${nonce}`;
  memNonceStore.set(key, payload);
  if (env.TAPCHECK_KV) {
    try {
      await env.TAPCHECK_KV.put(key, JSON.stringify(payload), { expirationTtl: 300 });
    } catch (err) {
      console.warn('KV put failed in issueSiwsNonce:', err instanceof Error ? err.message : String(err));
    }
  }

  return payload;
}

async function defaultGetSgtMints(walletAddress: string, env: Env): Promise<string[]> {
  const rpcUrl = resolveMainnetRpcUrl(env);
  try {
    const rpc = createSolanaRpc(rpcUrl);
    const tokens = await getSeekerGenesisTokens(
      rpc as Parameters<typeof getSeekerGenesisTokens>[0],
      toSolanaAddress(walletAddress),
    );
    return tokens.map((token) => String(token.mint));
  } catch (err) {
    throw new RpcUnavailableError(
      `Failed to verify Seeker Genesis Token on Solana Mainnet RPC: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

export async function verifySeekerWallet(
  req: SeekerVerifyRequest,
  env: Env,
  opts: SeekerVerifyOptions = {},
): Promise<SeekerVerifyWithSessionResponse> {
  // 1. Shape checks before touching Ed25519 verify
  if (!Array.isArray(req.signature) || req.signature.length !== 64) {
    throw new AppError(400, 'MALFORMED_SIGNATURE', 'Signature must be a 64-byte array');
  }
  if (!Array.isArray(req.signedMessage) || req.signedMessage.length === 0) {
    throw new AppError(400, 'MALFORMED_SIGNED_MESSAGE', 'signedMessage must be a non-empty byte array');
  }

  // 2. Consume nonce atomically/single-use BEFORE checking signature
  const issued = await consumeNonce(req.nonce, env.TAPCHECK_KV);
  if (!issued) {
    throw new AppError(
      401,
      'INVALID_OR_EXPIRED_NONCE',
      'SIWS nonce is invalid, expired, or has already been used.',
    );
  }

  const expiresAtMs = Date.parse(issued.expirationTime);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    throw new AppError(401, 'EXPIRED_NONCE', 'SIWS nonce has expired.');
  }

  // 3. Derive verifying publicKey solely from req.address (never from client account/publicKey)
  const publicKey = getBase58Encoder().encode(req.address);
  if (publicKey.length !== 32) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Address does not decode to a 32-byte Ed25519 key');
  }

  // 4. Verify Ed25519 SIWS signature against server-pinned payload
  const verifyFn = opts.verifySiwsFn ?? verifySignIn;
  let signatureValid = false;
  try {
    signatureValid = verifyFn(
      { ...issued, address: req.address },
      {
        account: {
          address: req.address,
          chains: [],
          features: [],
          publicKey,
        },
        signature: new Uint8Array(req.signature),
        signedMessage: new Uint8Array(req.signedMessage),
      },
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new AppError(
      401,
      'INVALID_SIWS_SIGNATURE',
      'Sign-In With Solana Ed25519 signature verification failed.',
    );
  }

  // 5. Query Mainnet RPC for SGTs & SKR balance (RPC outages MUST map to HTTP 503)
  const fetchFn = opts.fetchFn ?? defaultFetch;
  const getSgtMints = opts.getSgtMintsFn ?? defaultGetSgtMints;
  const getSkr = opts.getSkrBalanceFn ?? ((addr, e) => getSkrBalance(addr, e, fetchFn));

  const [sgtMints, skrBalance] = await Promise.all([
    getSgtMints(req.address, env),
    getSkr(req.address, env),
  ]);

  const hasSgt = sgtMints.length > 0;
  const nowIso = new Date().toISOString();

  // 6. Multi-SGT anti-sybil check via KV (`sgt_claim:<sgtMint>`)
  // Note: Cloudflare KV is eventually consistent without atomic SETNX; acceptable for hackathon demo.
  let primarySgtMint: string | null = null;
  let isFirstClaimForSgt = false;
  let sgtAlreadyClaimedByOtherWallet = false;

  if (hasSgt) {
    const existingRecords = await Promise.all(
      sgtMints.map(async (mint) => ({
        mint,
        record: await readSgtClaim(mint, env.TAPCHECK_KV),
      })),
    );

    const ownedBySameWallet = existingRecords.find(
      (entry) => entry.record?.walletAddress === req.address,
    );

    if (ownedBySameWallet) {
      primarySgtMint = ownedBySameWallet.mint;
      isFirstClaimForSgt = false;
      sgtAlreadyClaimedByOtherWallet = false;
    } else {
      const unclaimed = existingRecords.find((entry) => entry.record === null);
      if (unclaimed) {
        await writeSgtClaim(
          unclaimed.mint,
          { walletAddress: req.address, claimedAt: nowIso },
          env.TAPCHECK_KV,
        );
        primarySgtMint = unclaimed.mint;
        isFirstClaimForSgt = true;
        sgtAlreadyClaimedByOtherWallet = false;
      } else {
        primarySgtMint = sgtMints[0] ?? null;
        isFirstClaimForSgt = false;
        sgtAlreadyClaimedByOtherWallet = true;
      }
    }
  }

  const devAllowlisted = parseAllowedDevWallets(env).has(req.address);
  const tier: SeekerVerifyResponse['tier'] =
    (hasSgt && !sgtAlreadyClaimedByOtherWallet) || devAllowlisted ? 'SEEKER_PRO' : 'FREE';

  await persistWalletTier(req.address, tier, env.TAPCHECK_KV);

  const sessionBytes = new Uint8Array(32);
  crypto.getRandomValues(sessionBytes);
  const alertSessionToken = `siws_${bytesToHex(sessionBytes)}`;
  const sessionExpiresAt = new Date(Date.now() + SIWS_SESSION_TTL_SEC * 1000).toISOString();
  await persistSiwsSession(
    req.address,
    {
      tokenHash: sha256Hex(alertSessionToken).toLowerCase(),
      walletAddress: req.address,
      issuedAt: nowIso,
      expiresAt: sessionExpiresAt,
    },
    env.TAPCHECK_KV,
  );
  if (env.TAPCHECK_KV) {
    await env.TAPCHECK_KV.delete(`alert_auth:${req.address}`).catch(() => undefined);
  }

  return {
    verified: true,
    address: req.address,
    hasSgt,
    sgtMints,
    primarySgtMint,
    isFirstClaimForSgt,
    sgtAlreadyClaimedByOtherWallet,
    skrBalance,
    tier,
    devAllowlisted,
    verifiedAt: nowIso,
    alertSessionToken,
  };
}
