export const APP_NAME = 'TapCheck' as const;
export const ANDROID_PACKAGE_ID = 'com.tapcheck.app' as const;

export const SOLANA_CLUSTERS = ['devnet', 'mainnet-beta'] as const;
export type SolanaCluster = (typeof SOLANA_CLUSTERS)[number];

export const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' as const;

export const SAMPLE_MINTS = {
  SOL: 'So11111111111111111111111111111111111111112',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  /**
   * Verified live thin-liquidity / long-tail Solana sample mint via api.geckoterminal.com/api/v2:
   * Mango (MNGO) — ~$42.6k top pool reserve, 20 active pools, gt_score ~59.48.
   */
  LONG_TAIL_SAMPLE: 'MangoCzJ36AjZyKwVj3VnYU4GTonjfVEnJmvvWaxLac',
} as const;

export const SAMPLE_TOKENS = [
  {
    symbol: 'SOL',
    name: 'Wrapped SOL',
    mint: SAMPLE_MINTS.SOL,
    profile: 'Blue-chip native liquidity',
  },
  {
    symbol: 'JUP',
    name: 'Jupiter',
    mint: SAMPLE_MINTS.JUP,
    profile: 'Deep Solana DEX aggregator token',
  },
  {
    symbol: 'BONK',
    name: 'Bonk',
    mint: SAMPLE_MINTS.BONK,
    profile: 'High-volume Solana community token',
  },
  {
    symbol: 'MNGO',
    name: 'Mango',
    mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
    profile: 'Thin-liquidity long-tail token',
  },
] as const;

export const RISK_THRESHOLDS = {
  LIQUIDITY_DANGER_USD: 10_000,
  LIQUIDITY_WARN_USD: 100_000,
  LIQUIDITY_MAX_SCORE_USD: 1_000_000,
  HOLDER_TOP10_DANGER_PCT: 65,
  HOLDER_TOP10_WARN_PCT: 35,
  POOL_AGE_YOUNG_HOURS: 24,
  SELL_BUY_RATIO_DANGER: 2.5,
  SELL_BUY_RATIO_WARN: 1.3,
  PRICE_DEVIATION_BLOCK_BPS: 300,
  PRICE_DEVIATION_WARN_BPS: 100,
  PRICE_IMPACT_BLOCK_PCT: 5,
  PRICE_IMPACT_WARN_PCT: 2,
  VOLATILITY_24H_PENALTY_PCT: 80,
  OVERALL_DANGER_MAX_SCORE: 45,
  OVERALL_SAFE_MIN_SCORE: 75,
  FREE_ALERT_LIMIT: 3,
} as const;

export const COINGECKO_ATTRIBUTION = {
  LABEL: 'Data powered by CoinGecko',
  COINGECKO_API_URL: 'https://www.coingecko.com/en/api',
  GECKOTERMINAL_URL: 'https://www.geckoterminal.com',
} as const;
