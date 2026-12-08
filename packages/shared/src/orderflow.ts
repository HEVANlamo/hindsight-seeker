import type { TradeItem } from './schemas';

export type TradePressureLabel = 'Buyers leading' | 'Sellers leading' | 'Balanced';

export interface TradePressureSummary {
  available: boolean;
  buyCount: number;
  sellCount: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  buyRatioPct: number;
  label: TradePressureLabel;
}

/**
 * Pure aggregation of recent DEX buy vs. sell pressure.
 * Uses USD trade volume when available, falling back to buy/sell counts when volume is missing.
 */
export function computeTradePressure(trades: readonly TradeItem[]): TradePressureSummary {
  if (!Array.isArray(trades) || trades.length === 0) {
    return {
      available: false,
      buyCount: 0,
      sellCount: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      label: 'Balanced',
    };
  }

  let buyCount = 0;
  let sellCount = 0;
  let rawBuyVolumeUsd = 0;
  let rawSellVolumeUsd = 0;

  for (const trade of trades) {
    if (!trade) continue;
    if (trade.kind === 'buy') {
      buyCount += 1;
      if (typeof trade.volumeUsd === 'number' && Number.isFinite(trade.volumeUsd) && trade.volumeUsd > 0) {
        rawBuyVolumeUsd += trade.volumeUsd;
      }
    } else if (trade.kind === 'sell') {
      sellCount += 1;
      if (typeof trade.volumeUsd === 'number' && Number.isFinite(trade.volumeUsd) && trade.volumeUsd > 0) {
        rawSellVolumeUsd += trade.volumeUsd;
      }
    }
  }

  const totalCount = buyCount + sellCount;
  if (totalCount === 0) {
    return {
      available: false,
      buyCount: 0,
      sellCount: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      label: 'Balanced',
    };
  }

  const buyVolumeUsd = Number(rawBuyVolumeUsd.toFixed(2));
  const sellVolumeUsd = Number(rawSellVolumeUsd.toFixed(2));
  const totalVol = buyVolumeUsd + sellVolumeUsd;

  const buyRatioPct =
    totalVol > 0
      ? Number(((buyVolumeUsd / totalVol) * 100).toFixed(1))
      : Number(((buyCount / totalCount) * 100).toFixed(1));

  let label: TradePressureLabel = 'Balanced';
  if (buyRatioPct >= 55) {
    label = 'Buyers leading';
  } else if (buyRatioPct <= 45) {
    label = 'Sellers leading';
  }

  return {
    available: true,
    buyCount,
    sellCount,
    buyVolumeUsd,
    sellVolumeUsd,
    buyRatioPct,
    label,
  };
}
