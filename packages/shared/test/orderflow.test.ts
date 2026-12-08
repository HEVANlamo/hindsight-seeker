import { describe, expect, it } from 'vitest';
import { computeTradePressure, type TradeItem } from '../src';

function makeTrade(
  kind: TradeItem['kind'],
  volumeUsd: number | null,
  idx = 0,
): TradeItem {
  return {
    txHash: `tx-${idx}`,
    kind,
    volumeUsd,
    priceUsd: 1.5,
    timestamp: '2026-12-06T18:00:00.000Z',
    maker: null,
  };
}

describe('computeTradePressure', () => {
  it('returns unavailable balanced summary for empty, invalid, or unknown-only trades', () => {
    expect(computeTradePressure([])).toEqual({
      available: false,
      buyCount: 0,
      sellCount: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      label: 'Balanced',
    });

    expect(computeTradePressure(null as unknown as TradeItem[])).toEqual({
      available: false,
      buyCount: 0,
      sellCount: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      label: 'Balanced',
    });

    expect(
      computeTradePressure([makeTrade('unknown', 500, 1), makeTrade('unknown', 250, 2)]),
    ).toEqual({
      available: false,
      buyCount: 0,
      sellCount: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      label: 'Balanced',
    });
  });

  it('weights by USD volume when finite positive volumes exist and ignores unknown trades', () => {
    const summary = computeTradePressure([
      makeTrade('buy', 640.125, 1),
      makeTrade('sell', 359.875, 2),
      makeTrade('unknown', 10_000, 3),
      makeTrade('buy', null, 4), // counted in buyCount, 0 added to volume
    ]);

    expect(summary).toEqual({
      available: true,
      buyCount: 2,
      sellCount: 1,
      buyVolumeUsd: 640.13,
      sellVolumeUsd: 359.88,
      buyRatioPct: 64,
      label: 'Buyers leading',
    });
  });

  it('falls back to trade counts when USD volumes are missing or non-positive', () => {
    const sellerHeavy = computeTradePressure([
      makeTrade('buy', null, 1),
      makeTrade('sell', null, 2),
      makeTrade('sell', 0, 3),
      makeTrade('sell', -50, 4),
    ]);

    expect(sellerHeavy).toEqual({
      available: true,
      buyCount: 1,
      sellCount: 3,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 25,
      label: 'Sellers leading',
    });
  });

  it('classifies label thresholds accurately (>=55 Buyers leading, <=45 Sellers leading, else Balanced)', () => {
    expect(
      computeTradePressure([makeTrade('buy', 55, 1), makeTrade('sell', 45, 2)]),
    ).toMatchObject({ buyRatioPct: 55, label: 'Buyers leading' });

    expect(
      computeTradePressure([makeTrade('buy', 45, 1), makeTrade('sell', 55, 2)]),
    ).toMatchObject({ buyRatioPct: 45, label: 'Sellers leading' });

    expect(
      computeTradePressure([makeTrade('buy', 54.9, 1), makeTrade('sell', 45.1, 2)]),
    ).toMatchObject({ buyRatioPct: 54.9, label: 'Balanced' });

    expect(
      computeTradePressure([makeTrade('buy', 45.1, 1), makeTrade('sell', 54.9, 2)]),
    ).toMatchObject({ buyRatioPct: 45.1, label: 'Balanced' });
  });
});
