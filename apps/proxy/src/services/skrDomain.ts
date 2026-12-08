import { address, createSolanaRpc } from '@solana/kit';
import { normalizeSkrName, resolveSkrDomain } from '@solana-mobile/skr-domain';
import { AppError, RpcUnavailableError, resolveMainnetRpcUrl, type Env } from '../types';

export type SkrCustomResolverFn = (domainName: string) => Promise<string | null>;

export interface ResolvedSkrWallet {
  address: string;
  displayName: string;
}

export function looksLikeSkrDomain(value: string): boolean {
  return value.trim().toLowerCase().endsWith('.skr');
}

/**
 * Resolves a `.skr` Seeker domain forward to its current Solana Mainnet owner address.
 * Never caches forward-resolved addresses so transfers/lookups always reflect live ownership.
 */
export async function resolveSkrDomainToWallet(
  rawInput: string,
  env: Env,
  customResolver?: SkrCustomResolverFn,
): Promise<ResolvedSkrWallet> {
  let normalizedLabel: string;
  try {
    normalizedLabel = normalizeSkrName(rawInput);
  } catch {
    throw new AppError(
      400,
      'INVALID_WALLET',
      'Invalid .skr domain format (use e.g. "alice.skr").',
    );
  }

  const displayName = `${normalizedLabel}.skr`;

  let resolvedOwner: string | null = null;
  try {
    if (customResolver) {
      resolvedOwner = await customResolver(displayName);
    } else {
      const rpc = createSolanaRpc(resolveMainnetRpcUrl(env));
      const domain = await resolveSkrDomain(rpc, displayName);
      resolvedOwner = domain ? String(domain.owner) : null;
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new RpcUnavailableError('Unable to resolve .skr domain via Solana Mainnet RPC');
  }

  if (!resolvedOwner) {
    throw new AppError(
      404,
      'SKR_DOMAIN_NOT_FOUND',
      `Seeker domain "${displayName}" is unregistered or has expired.`,
    );
  }

  return {
    address: resolvedOwner,
    displayName,
  };
}

export function normalizeSolanaAddressArg(raw: string): string {
  return String(address(raw.trim()));
}
