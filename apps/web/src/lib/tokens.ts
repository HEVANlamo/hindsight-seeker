export interface FeaturedSolanaCoin {
  readonly symbol: string;
  readonly name: string;
  readonly mint: string;
  readonly category: string;
}

export const COINGECKO_API_URL = 'https://www.coingecko.com/en/api';

/**
 * Canonical Solana SPL mints matching Hindsight mobile (`popularCoins.ts`).
 */
export const FEATURED_SOLANA_COINS: readonly FeaturedSolanaCoin[] = [
  {
    symbol: 'SOL',
    name: 'Solana',
    mint: 'So11111111111111111111111111111111111111112',
    category: 'Native Layer 1',
  },
  {
    symbol: 'JUP',
    name: 'Jupiter',
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    category: 'DEX Aggregator',
  },
  {
    symbol: 'WIF',
    name: 'dogwifhat',
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    category: 'Solana Meme',
  },
  {
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    category: 'Community Token',
  },
  {
    symbol: 'cbBTC',
    name: 'Coinbase Wrapped BTC',
    mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij',
    category: 'Wrapped Bitcoin',
  },
  {
    symbol: 'WETH',
    name: 'Wrapped Ether',
    mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    category: 'Wrapped Ether',
  },
] as const;

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--';
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) {
    return `${sign}$${abs.toFixed(2)}`;
  }
  if (abs >= 0.01) {
    return `${sign}$${abs.toFixed(4)}`;
  }
  if (abs >= 0.0001) {
    return `${sign}$${abs.toFixed(5)}`;
  }
  if (abs === 0) {
    return '$0.00';
  }
  if (abs >= 1e-10) {
    const leadingZeros = Math.max(0, -Math.floor(Math.log10(abs)) - 1);
    const decimals = Math.min(12, leadingZeros + 4);
    return `${sign}$${abs.toFixed(decimals)}`;
  }
  return `${sign}$${abs.toExponential(2)}`;
}

export function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--';
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs >= 1_000) {
    return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
  return formatUsd(value);
}

export function formatPct(value: number | null | undefined, includePlus = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '--';
  }
  const sign = includePlus && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function roundTargetPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) {
    return 0;
  }
  if (price >= 100) {
    return Number(price.toFixed(2));
  }
  if (price >= 1) {
    return Number(price.toFixed(4));
  }
  return Number(price.toPrecision(4));
}

export function formatUpdatedTime(iso: string | null | undefined): string {
  if (!iso) {
    return 'Live';
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return 'Live';
  }
  return parsed.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
