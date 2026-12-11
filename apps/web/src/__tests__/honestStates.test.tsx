import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { buildMockAudit } from './auditFixture';

const TIMESTAMP_RE =
  /\b\d{1,2}:\d{2}\b|\bago\b|\bupdated\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;
const DOLLAR_RE = /\$\s?\d[\d,]*(?:\.\d+)?/g;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function textWithoutAmountChips(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-testid="hero-amount-selector"]').forEach((n) => n.remove());
  return clone.textContent ?? '';
}

describe('Step 4 web honest states (LiveSellCheckHero)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('missing quote: shows "Can\'t check right now" + Retry, no Pending/number/range, and keeps Sell ↗ openable', async () => {
    const missingQuoteAudit = buildMockAudit({
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'quote_pending',
      },
    });
    const freshAudit = buildMockAudit();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(missingQuoteAudit))
      .mockResolvedValueOnce(json(freshAudit));
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent("Can't check right now");
    });

    const retryBtn = screen.getByTestId('quote-retry-btn');
    expect(retryBtn).toHaveTextContent('Retry');
    expect(container.textContent ?? '').not.toMatch(/\bPending\b|Quote pending|Live exit quote pending/i);
    expect(screen.getByTestId('hero-receive-1k').textContent ?? '').not.toMatch(/→|~\s?\$/);

    const sellCta = screen.getByTestId('cash-out-cta');
    expect(sellCta).toHaveTextContent('Sell ↗');
    expect(sellCta).not.toHaveAttribute('disabled');
    expect(sellCta).not.toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('→ ~$994');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('quote-retry-btn')).not.toBeInTheDocument();
  });

  it('old/fallback data: shows bare "Old data" chip, hides confident dollars & timestamps, keeps Sell ↗ openable', async () => {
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
    expect(allText).not.toMatch(/don't act on this|only you can approve|never hold your funds/i);
    expect(textWithoutAmountChips(container).match(DOLLAR_RE) ?? []).toEqual([]);

    const sellCta = screen.getByTestId('cash-out-cta');
    expect(sellCta).toHaveTextContent('Sell ↗');
    expect(sellCta).not.toHaveAttribute('disabled');
    expect(sellCta).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('stale warning alone also triggers the bare "Old data" chip and hides confident dollars', async () => {
    const staleWarnAudit = buildMockAudit({
      cached: true,
      dataSource: 'coingecko_pro',
      fetchedAt: new Date().toISOString(),
      warnings: ['served_stale_cache'],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(staleWarnAudit)));

    const { container } = render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('old-data-chip')).toBeInTheDocument();
    });
    expect(textWithoutAmountChips(container).match(DOLLAR_RE) ?? []).toEqual([]);
  });

  it('unroutable: disables action as "Can\'t sell right now" with no Sell ↗ and no cash-out dollar figure', async () => {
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

    const { container } = render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('unroutable-cant-sell-btn')).toBeInTheDocument();
    });

    const btn = screen.getByTestId('unroutable-cant-sell-btn');
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent("Can't sell right now");
    expect(screen.queryByTestId('cash-out-cta')).not.toBeInTheDocument();
    expect(container.textContent ?? '').not.toMatch(/Sell ↗|Cash Out|→|~\s?\$|\$0/);
  });

  it('fresh default: omits "Old data" chip, shows dollar figure, and enables Sell ↗', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(buildMockAudit())));

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('→ ~$994');
    });
    expect(screen.queryByTestId('old-data-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Sell ↗');
  });
});
