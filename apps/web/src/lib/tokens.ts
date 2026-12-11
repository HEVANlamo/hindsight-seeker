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
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    category: 'Community Token',
  },
  {
    symbol: 'WIF',
    name: 'dogwifhat',
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    category: 'Solana Meme',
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
    const decimals = Math.min(13, leadingZeros + 4);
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
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  const sign = includePlus && normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(2)}%`;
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

/**
 * Formats a positive price as a plain decimal string (avoiding scientific notation for tiny memecoins).
 */
export function formatDecimalInput(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price) || price <= 0) {
    return '';
  }
  const rounded = roundTargetPrice(price);
  if (rounded >= 100) {
    return rounded.toFixed(2);
  }
  if (rounded >= 1) {
    return rounded.toFixed(4);
  }
  if (rounded >= 1e-10) {
    const leadingZeros = Math.max(0, -Math.floor(Math.log10(rounded)) - 1);
    const decimals = Math.min(13, leadingZeros + 4);
    return rounded.toFixed(decimals).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  }
  return String(rounded);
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
