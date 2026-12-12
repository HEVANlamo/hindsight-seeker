import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  VERDICT_PROBABILITY_THRESHOLDS,
  displayProbabilityPct,
  floorProbabilitiesInText,
  formatDisplayProbability,
  formatExactProbability,
} from '../src/probabilityDisplay';

const here = dirname(fileURLToPath(import.meta.url));
const ensembleSource = readFileSync(resolve(here, '../src/exitEnsemble.ts'), 'utf8');
const artifactsBytes = readFileSync(resolve(here, '../src/model/ensembleArtifacts.json'));

describe('probability display (display-only)', () => {
  it('rounds DOWN to 5% steps', () => {
    expect(displayProbabilityPct(68.9)).toBe(65);
    expect(displayProbabilityPct(65)).toBe(65);
    expect(displayProbabilityPct(64.99)).toBe(60);
    expect(formatDisplayProbability(51.9)).toBe('50%');
    expect(displayProbabilityPct(null)).toBeNull();
    expect(displayProbabilityPct(Number.NaN)).toBeNull();
    expect(formatDisplayProbability(undefined)).toBe('--');
  });

  it('never shows 0% or 100% for a nonzero raw value', () => {
    expect(displayProbabilityPct(0.4)).toBe(5);
    expect(displayProbabilityPct(4.9)).toBe(5);
    expect(displayProbabilityPct(99.9)).toBe(95);
    expect(displayProbabilityPct(100)).toBe(95);
    expect(displayProbabilityPct(0)).toBe(0);
  });

  it('never shows a value at or above a verdict threshold the raw value has not reached', () => {
    for (let tenth = 0; tenth <= 1000; tenth += 1) {
      const raw = tenth / 10;
      const shown = displayProbabilityPct(raw) as number;
      for (const threshold of VERDICT_PROBABILITY_THRESHOLDS) {
        if (raw < threshold) {
          expect(shown).toBeLessThan(threshold);
        }
      }
      expect(shown).toBeLessThanOrEqual(Math.max(raw, 5));
    }
  });

  it('keeps exact values for the judge drawer', () => {
    expect(formatExactProbability(68.34)).toBe('68.3%');
    expect(formatExactProbability(null)).toBe('--');
  });

  it('rewrites raw percentages in generated copy without touching "5%+" or P&L tokens', () => {
    expect(floorProbabilitiesInText('68.3% 24h 5%+ dip chance. Sell now.')).toBe(
      '65% 24h 5%+ dip chance. Sell now.',
    );
    expect(floorProbabilitiesInText('Mixed signal (62% dip / 51% rise).')).toBe(
      'Mixed signal (60% dip / 50% rise).',
    );
    expect(floorProbabilitiesInText('Even · Hold · +34% P&L')).toBe('Even · Hold · +34% P&L');
    expect(floorProbabilitiesInText('Strong zone to lock in profit (68.4% pullback risk in 24h).')).toBe(
      'Strong zone to lock in profit (65% pullback risk in 24h).',
    );
  });

  it('pins the 5-state verdict thresholds the display layer must never cross', () => {
    const expectedFragments = [
      'drop24Pct >= 52 && drop24Pct - up24Pct >= 8',
      'drop4Pct >= 60 && drop24Pct >= 48 && drop24Pct - up24Pct >= 12',
      'drop24Pct <= 35',
      'drop4Pct >= 48 && drop24Pct >= 55',
      'd4 >= 55',
      'dropProb24hPct >= 66',
      'dropProb24hPct >= 54 || dropProb4hPct >= 60',
      'dropProb24hPct >= 62 || dropProb4hPct >= 60',
      'upsideProb24hPct >= 58',
    ];
    for (const fragment of expectedFragments) {
      expect(ensembleSource).toContain(fragment);
    }
    for (const threshold of [35, 42, 48, 50, 52, 54, 55, 58, 60, 62, 66]) {
      expect(VERDICT_PROBABILITY_THRESHOLDS).toContain(threshold);
    }
  });

  it('pins the 5-state WAIT abstain rule and legacy WAIT_NO_EDGE adapter', () => {
    expect(ensembleSource).toContain("return { verdict: 'WAIT', isTwoWaySplit };");
    expect(ensembleSource).toContain("return 'WAIT_NO_EDGE';");
    expect(ensembleSource).toContain(
      "dropProb24hPct < 52 && upsideProb24hPct < 50\n        ? 'Low conviction'\n        : 'Split signals'",
    );
  });

  it('pins the model checksum (ensembleArtifacts.json is untouched)', () => {
    expect(createHash('sha256').update(artifactsBytes).digest('hex')).toBe(
      '71545cc1eb9a921235f12cc142ce3260144b2dedadf7b1aff2e27cc4ff4b8159',
    );
  });
});
