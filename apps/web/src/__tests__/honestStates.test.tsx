import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { SOL_MINT, USDC_MINT } from '../lib/exitSignal';
import { buildMockAudit } from './auditFixture';

const TIMESTAMP_RE =
  /\b\d{1,2}:\d{2}\b|\bago\b|\bupdated\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Proof-first web honest states (LiveSellCheckHero)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('old/fallback data: shows bare "Old data" chip, hides live spot & timestamps, keeps Sell button working', async () => {
    const oldAudit = buildMockAudit({
      cached: true,
      dataSource: 'geckoterminal_public',
      fetchedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
      warnings: ['served_stale_cache'],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(oldAudit)));

    const { container } = render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('old-data-chip')).toBeInTheDocument();
    });

    const chip = screen.getByTestId('old-data-chip');
    expect(chip.textContent?.trim()).toBe('Old data');
    expect(chip.children).toHaveLength(0);

    const allText = container.textContent ?? '';
    expect(allText).not.toMatch(TIMESTAMP_RE);
    expect(screen.queryByTestId('live-spot-price')).not.toBeInTheDocument();
    expect(screen.getByTestId('why-line-levels')).toHaveTextContent(
      'Optional reference levels are paused while refreshing live prices.',
    );

    const sellCta = screen.getByTestId('cash-out-cta');
    expect(sellCta).toHaveTextContent('Sell');
    expect(sellCta).not.toHaveAttribute('disabled');
  });

  it('stale warning alone also triggers the bare "Old data" chip and pauses reference levels', async () => {
    const staleWarnAudit = buildMockAudit({
      cached: true,
      dataSource: 'coingecko_pro',
      fetchedAt: new Date().toISOString(),
      warnings: ['served_stale_cache'],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(staleWarnAudit)));

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('old-data-chip')).toBeInTheDocument();
    });
    expect(screen.getByTestId('why-line-levels')).toHaveTextContent(
      'Optional reference levels are paused while refreshing live prices.',
    );
  });

  it('never renders a disabled unroutable-cant-sell-btn dead-end; Sell always opens the Web Sell modal', async () => {
    const unroutableAudit = buildMockAudit({
      pooled: false,
      primaryPool: null,
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'no_route',
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(unroutableAudit)));

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('cash-out-cta')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('unroutable-cant-sell-btn')).not.toBeInTheDocument();
    const sellBtn = screen.getByTestId('cash-out-cta');
    expect(sellBtn).not.toBeDisabled();

    fireEvent.click(sellBtn);
    expect(screen.getByTestId('web-sell-modal')).toBeInTheDocument();
    expect(screen.getByTestId('sell-modal-jupiter-link')).toHaveAttribute(
      'href',
      `https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`,
    );
  });

  it('fresh default: omits "Old data" chip, shows 3-line "Why this call?" proof, and opens Sell modal cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(buildMockAudit())));

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
    expect(screen.queryByTestId('old-data-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('why-this-call')).toBeInTheDocument();
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Sell');
  });
});
