import { describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  evaluateContractSafety,
  getPlainContractWarnings,
  type RugCheckSummary,
} from '../src';

function makeRugCheck(overrides: Partial<RugCheckSummary> = {}): RugCheckSummary {
  return {
    available: true,
    mint: SAMPLE_MINTS.JUP,
    rugScore: 100,
    rugScoreNormalized: 0.05,
    lpLockedPct: 100,
    lpBurned: true,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    insiderRiskFlag: false,
    criticalRiskFlag: false,
    topRiskFlags: [],
    ...overrides,
  };
}

describe('contractSafety single source of truth', () => {
  it('exempts Wrapped SOL even with 0% LP locked and emits zero warnings', () => {
    const result = evaluateContractSafety({
      mint: SAMPLE_MINTS.SOL,
      rugCheck: makeRugCheck({
        mint: SAMPLE_MINTS.SOL,
        rugScore: 1500,
        rugScoreNormalized: 0.4,
        lpLockedPct: 0,
        lpBurned: false,
        mintAuthorityActive: false,
        freezeAuthorityActive: false,
        insiderRiskFlag: false,
        criticalRiskFlag: false,
      }),
      liquidityUsd: null,
    });

    expect(result.isWrappedSol).toBe(true);
    expect(result.unlockedLpRisk).toBe(false);
    expect(result.safetyCapApplied).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(result.statusLine).toBe('Contract safety: no major red flags');
    expect(getPlainContractWarnings({ mint: SAMPLE_MINTS.SOL, liquidityUsd: null })).toEqual([]);
  });

  it('exempts deep-liquid-clean tokens (>= $2M liquidity, rugScore < 1000, !criticalRiskFlag)', () => {
    const result = evaluateContractSafety({
      mint: SAMPLE_MINTS.JUP,
      rugCheck: makeRugCheck({
        rugScore: 400,
        rugScoreNormalized: 0.35,
        lpLockedPct: 0,
        lpBurned: false,
        criticalRiskFlag: false,
      }),
      liquidityUsd: 2_500_000,
    });

    expect(result.isWrappedSol).toBe(false);
    expect(result.isDeepLiquidClean).toBe(true);
    expect(result.unlockedLpRisk).toBe(false);
    expect(result.safetyCapApplied).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(result.statusLine).toBe('Contract safety: no major red flags');
  });

  it('flags thin unlocked pool with plain warning and never emits "Liquidity isn\'t locked"', () => {
    const input = {
      mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
      rugCheck: makeRugCheck({
        mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        rugScore: 150,
        rugScoreNormalized: 0.1,
        lpLockedPct: 0,
        lpBurned: false,
      }),
      liquidityUsd: 100_000,
    };

    const result = evaluateContractSafety(input);
    expect(result.unlockedLpRisk).toBe(true);
    expect(result.safetyCapApplied).toBe(true);
    expect(result.safetyCapReasons).toContain('unlocked LP (<10% locked)');
    expect(result.warnings).toEqual(['Warning: Creator can pull out pool funds']);
    expect(result.statusLine).toBe('Warning: Creator can pull out pool funds');
    expect(getPlainContractWarnings(input)).toEqual(result.warnings);
    expect(JSON.stringify(result)).not.toMatch(/isn't locked/i);
  });

  it('emits exact plain-English warnings for freeze authority, mint authority, and insider supply risk matching safetyCapApplied', () => {
    const freezeMintInsider = evaluateContractSafety({
      mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
      rugCheck: makeRugCheck({
        mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        freezeAuthorityActive: true,
        mintAuthorityActive: true,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        lpLockedPct: 100,
        lpBurned: true,
      }),
      liquidityUsd: 100_000,
    });

    expect(freezeMintInsider.safetyCapApplied).toBe(true);
    expect(freezeMintInsider.warnings).toEqual([
      'Warning: Creator can block selling',
      'Warning: Creator can print extra tokens',
      'Warning: A few wallets hold most supply',
    ]);
    expect(freezeMintInsider.statusLine).toBe('Warning: Creator can block selling');

    const securityFallback = evaluateContractSafety({
      mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
      rugCheck: null,
      security: { freezeAuthorityActive: true, mintAuthorityActive: true },
      safetyCapApplied: true,
    });
    expect(securityFallback.safetyCapApplied).toBe(true);
    expect(securityFallback.warnings).toEqual([
      'Warning: Creator can block selling',
      'Warning: Creator can print extra tokens',
    ]);

    const criticalOnly = evaluateContractSafety({
      mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
      rugCheck: makeRugCheck({
        mint: SAMPLE_MINTS.LONG_TAIL_SAMPLE,
        criticalRiskFlag: true,
        lpLockedPct: 100,
        lpBurned: true,
      }),
      liquidityUsd: 100_000,
    });
    expect(criticalOnly.safetyCapApplied).toBe(true);
    expect(criticalOnly.warnings).toEqual(['Warning: High contract risk detected']);
  });
});
