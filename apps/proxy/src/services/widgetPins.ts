import {
  isValidSolanaAddress,
  type CreateWidgetPinRequest,
  type CreateWidgetPinResponse,
  type DeleteWidgetPinResponse,
  type WidgetPinItem,
  type WidgetPinsResponse,
} from '@tapcheck/shared';
import { AppError, type Env } from '../types';
import { verifyOrBindAlertBucketAuth } from './alerts';

interface WidgetPinsBucket {
  walletAddress: string;
  activeMint: string | null;
  pins: WidgetPinItem[];
  updatedAt: string;
}

const memWidgetPinsByWallet = new Map<string, WidgetPinsBucket>();

export function clearWidgetPinsMemoryStore(): void {
  memWidgetPinsByWallet.clear();
}

function widgetPinsKey(walletAddress: string): string {
  return `widget_pins:${walletAddress}`;
}

function isValidWidgetPinItem(raw: unknown): raw is WidgetPinItem {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Partial<WidgetPinItem>;
  return (
    typeof item.mint === 'string' &&
    isValidSolanaAddress(item.mint) &&
    typeof item.symbol === 'string' &&
    item.symbol.trim().length > 0 &&
    typeof item.pinnedAt === 'string' &&
    typeof item.updatedAt === 'string'
  );
}

async function readWidgetPinsBucket(
  walletAddress: string,
  kv?: KVNamespace,
  nowIso: string = new Date().toISOString(),
): Promise<WidgetPinsBucket> {
  const key = widgetPinsKey(walletAddress);
  if (kv) {
    const fromKv = await kv.get<Partial<WidgetPinsBucket>>(key, 'json').catch(() => null);
    if (fromKv && typeof fromKv === 'object' && Array.isArray(fromKv.pins)) {
      const pins = fromKv.pins.filter(isValidWidgetPinItem);
      const activeMint =
        typeof fromKv.activeMint === 'string' && pins.some((p) => p.mint === fromKv.activeMint)
          ? fromKv.activeMint
          : pins[0]?.mint ?? null;
      const bucket: WidgetPinsBucket = {
        walletAddress,
        activeMint,
        pins,
        updatedAt: typeof fromKv.updatedAt === 'string' ? fromKv.updatedAt : nowIso,
      };
      memWidgetPinsByWallet.set(walletAddress, bucket);
      return bucket;
    }
    return {
      walletAddress,
      activeMint: null,
      pins: [],
      updatedAt: nowIso,
    };
  }

  const mem = memWidgetPinsByWallet.get(walletAddress);
  if (mem) {
    return {
      ...mem,
      pins: mem.pins.filter(isValidWidgetPinItem),
    };
  }

  return {
    walletAddress,
    activeMint: null,
    pins: [],
    updatedAt: nowIso,
  };
}

async function writeWidgetPinsBucket(
  bucket: WidgetPinsBucket,
  kv?: KVNamespace,
): Promise<void> {
  memWidgetPinsByWallet.set(bucket.walletAddress, bucket);
  if (!kv) return;
  await kv.put(widgetPinsKey(bucket.walletAddress), JSON.stringify(bucket)).catch((err) => {
    console.error(
      'KV put failed in writeWidgetPinsBucket:',
      err instanceof Error ? err.message : String(err),
    );
  });
}

/**
 * Lists all persisted widget-pinned coins for a wallet or guest ownerId.
 */
export async function listWidgetPins(
  walletAddress: string,
  env: Env,
  authToken?: string,
  nowMs: number = Date.now(),
): Promise<WidgetPinsResponse> {
  const trimmedWallet = walletAddress.trim();
  if (!isValidSolanaAddress(trimmedWallet)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  await verifyOrBindAlertBucketAuth(trimmedWallet, authToken, env, 'read_or_delete', {
    invalidTokenStatus: 401,
  });

  const bucket = await readWidgetPinsBucket(
    trimmedWallet,
    env.TAPCHECK_KV,
    new Date(nowMs).toISOString(),
  );

  return {
    walletAddress: bucket.walletAddress,
    activeMint: bucket.activeMint,
    pins: bucket.pins,
    updatedAt: bucket.updatedAt,
  };
}

/**
 * Pins a coin (keyed by full Solana Base58 mint ID) to the user's persisted widget pins.
 * Handles duplicate pinning idempotently without deleting any existing pinned coins.
 */
export async function pinWidgetCoin(
  req: CreateWidgetPinRequest,
  env: Env,
  authToken?: string,
  nowMs: number = Date.now(),
): Promise<CreateWidgetPinResponse> {
  const walletAddress = req.walletAddress.trim();
  const mint = req.mint.trim();
  if (!isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }
  if (!isValidSolanaAddress(mint)) {
    throw new AppError(
      400,
      'INVALID_MINT',
      'Invalid Solana Base58 mint address (expected 32 bytes)',
    );
  }

  await verifyOrBindAlertBucketAuth(walletAddress, authToken, env, 'write', {
    invalidTokenStatus: 401,
  });

  const nowIso = new Date(nowMs).toISOString();
  const bucket = await readWidgetPinsBucket(walletAddress, env.TAPCHECK_KV, nowIso);
  const existingIdx = bucket.pins.findIndex((p) => p.mint === mint);
  const symbol = req.symbol.trim();
  const name = req.name === undefined ? undefined : req.name ? req.name.trim() : null;

  let pin: WidgetPinItem;
  let nextPins: WidgetPinItem[];
  let alreadyPinned = false;

  if (existingIdx !== -1) {
    alreadyPinned = true;
    const existing = bucket.pins[existingIdx];
    pin = {
      mint,
      symbol,
      name: name !== undefined ? name : existing.name,
      pinnedAt: existing.pinnedAt,
      updatedAt: nowIso,
      ...(req.snapshot !== undefined
        ? { snapshot: req.snapshot }
        : existing.snapshot !== undefined
          ? { snapshot: existing.snapshot }
          : {}),
    };
    nextPins = bucket.pins.map((item, idx) => (idx === existingIdx ? pin : item));
  } else {
    pin = {
      mint,
      symbol,
      name: name ?? null,
      pinnedAt: nowIso,
      updatedAt: nowIso,
      ...(req.snapshot !== undefined ? { snapshot: req.snapshot } : {}),
    };
    nextPins = [pin, ...bucket.pins];
  }

  const nextActiveMint =
    req.setActive === false ? bucket.activeMint ?? pin.mint : pin.mint;

  const updatedBucket: WidgetPinsBucket = {
    walletAddress,
    activeMint: nextActiveMint,
    pins: nextPins,
    updatedAt: nowIso,
  };

  await writeWidgetPinsBucket(updatedBucket, env.TAPCHECK_KV);

  return {
    pin,
    alreadyPinned,
    activeMint: updatedBucket.activeMint,
    pins: updatedBucket.pins,
    updatedAt: updatedBucket.updatedAt,
  };
}

/**
 * Unpins a single coin (`mint`) for `walletAddress`, preserving all other pinned coins
 * and updating `activeMint` to the next remaining pin or `null`.
 */
export async function unpinWidgetCoin(
  mintParam: string,
  walletParam: string | undefined,
  env: Env,
  authToken?: string,
  nowMs: number = Date.now(),
): Promise<DeleteWidgetPinResponse> {
  const walletAddress = walletParam?.trim() ?? '';
  if (!walletAddress) {
    throw new AppError(400, 'MISSING_WALLET', 'Query parameter "wallet" is required');
  }
  if (!isValidSolanaAddress(walletAddress)) {
    throw new AppError(400, 'INVALID_ADDRESS', 'Invalid Solana wallet address');
  }

  const mint = mintParam.trim();
  if (!isValidSolanaAddress(mint)) {
    throw new AppError(
      400,
      'INVALID_MINT',
      'Invalid Solana Base58 mint address (expected 32 bytes)',
    );
  }

  await verifyOrBindAlertBucketAuth(walletAddress, authToken, env, 'read_or_delete', {
    invalidTokenStatus: 401,
  });

  const nowIso = new Date(nowMs).toISOString();
  const bucket = await readWidgetPinsBucket(walletAddress, env.TAPCHECK_KV, nowIso);
  const nextPins = bucket.pins.filter((p) => p.mint !== mint);

  if (nextPins.length === bucket.pins.length) {
    throw new AppError(404, 'PIN_NOT_FOUND', 'Pinned coin not found for this wallet');
  }

  const nextActiveMint =
    bucket.activeMint === mint ? nextPins[0]?.mint ?? null : bucket.activeMint ?? nextPins[0]?.mint ?? null;

  const updatedBucket: WidgetPinsBucket = {
    walletAddress,
    activeMint: nextActiveMint,
    pins: nextPins,
    updatedAt: nowIso,
  };

  await writeWidgetPinsBucket(updatedBucket, env.TAPCHECK_KV);

  return {
    deleted: true,
    mint,
    walletAddress,
    activeMint: updatedBucket.activeMint,
    pins: updatedBucket.pins,
    updatedAt: updatedBucket.updatedAt,
  };
}
