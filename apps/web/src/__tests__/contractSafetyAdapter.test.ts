import { describe, expect, it } from 'vitest';
import { SOL_MINT } from '../lib/exitSignal';
import { evaluateContractSafety } from '../lib/contractSafetyAdapter';

describe('evaluateContractSafety (contractSafetyAdapter)', () => {
  it('stays completely silent on Wrapped SOL even when lpLockedPct is 0', () => {
    const res = evaluateContractSafety({
      mint: SOL_MINT,
      liquidityUsd: 185_000_000,
      rugCheck: {
        available: true,
        mint: SOL_MINT,
        rugScore: 101,
        rugScoreNormalized: 0.07,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: ['Low Amount of LP Providers'],
      },
    });

    expect(res.warnings).toEqual([]);
    expect(res.hasHazard).toBe(false);
    expect(res.isExempt).toBe(true);
  });

  it('exempts deep-liquid-clean tokens (>= $2M liquidity, rugScore < 1000, !criticalRiskFlag)', () => {
    const res = evaluateContractSafety({
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      liquidityUsd: 5_400_000,
      rugCheck: {
        available: true,
        mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
        rugScore: 250,
        rugScoreNormalized: 0.1,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
        topRiskFlags: [],
      },
    });

    expect(res.warnings).toEqual([]);
    expect(res.hasHazard).toBe(false);
    expect(res.isExempt).toBe(true);
  });

  it('emits exact plain-English warnings on genuine rug/contract hazards and never emits "Liquidity isn\'t locked"', () => {
    const res = evaluateContractSafety({
      mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      liquidityUsd: 45_000,
      rugCheck: {
        available: true,
        mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        rugScore: 4500,
        rugScoreNormalized: 0.82,
        lpLockedPct: 2,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        topRiskFlags: ['Freeze authority enabled'],
      },
    });

    expect(res.warnings).toEqual([
      'Warning: Creator can block selling',
      'Warning: Creator can print extra tokens',
      'Warning: Creator can pull out pool funds',
      'Warning: A few wallets hold most supply',
    ]);
    expect(res.warnings.join(' ')).not.toMatch(/Liquidity isn't locked/i);
    expect(res.hasHazard).toBe(true);
    expect(res.criticalHazard).toBe(true);
    expect(res.isExempt).toBe(false);
  });
});
