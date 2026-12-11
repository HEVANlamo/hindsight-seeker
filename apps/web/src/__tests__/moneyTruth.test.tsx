import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortfolioTriageSection } from '../components/PortfolioTriageSection';
import {
  buildJupiterSwapUrl,
  buildShareMintUrl,
  SOL_MINT,
  USDC_MINT,
  type PortfolioTriageHolding,
  type WalletTriageResponse,
} from '../lib/exitSignal';

const NATIVE_SOL = '11111111111111111111111111111111';
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';

function holding(overrides: Partial<PortfolioTriageHolding>): PortfolioTriageHolding {
  return {
    mint: BONK_MINT,
    symbol: 'BONK',
    name: 'Bonk',
    imageUrl: null,
    amount: 1000,
    priceUsd: 1,
    valueUsd: 1000,
    estimatedNetExitUsd: 990,
    exitSlippagePct: 1,
    urgency: 'HOLD',
    urgencyScore: 10,
    suggestedSellPct: 0,
    action: 'HOLD',
    actionLabel: 'Hold',
    dropProb4hPct: 10,
    dropProb24hPct: 20,
    upsideProb24hPct: 60,
    safetyCapApplied: false,
    riskScore: 10,
    tp1Usd: 1.1,
    slUsd: 0.9,
    reason: 'Low near-term drop risk.',
    auditAvailable: true,
    blinkUrl: `/api/actions/sell/${BONK_MINT}`,
    ...overrides,
  };
}

function triage(holdings: PortfolioTriageHolding[]): WalletTriageResponse {
  return {
    walletAddress: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
    resolvedFromSkr: null,
    totalValueUsd: 3000,
    atRiskValueUsd: 0,
    estimatedTotalNetExitUsd: 2900,
    urgentCount: 0,
    headline: '',
    holdings,
    warnings: [],
    updatedAt: '2026-12-10T16:00:00.000Z',
    cached: false,
  };
}

async function renderTriage(holdings: PortfolioTriageHolding[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify(triage(holdings)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
  render(<PortfolioTriageSection />);
  fireEvent.click(screen.getByTestId('portfolio-preset-toly-pub'));
  await waitFor(() => {
    expect(screen.getByTestId('triage-holdings-list')).toBeInTheDocument();
  });
}

describe('Step 1 money truth: Check a Wallet rows', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('(c) a no-route row is a disabled "Can\'t sell right now" with no dollar figure and no sell button', async () => {
    await renderTriage([
      holding({
        mint: NATIVE_SOL,
        symbol: 'SOL',
        name: 'Solana',
        valueUsd: 600,
        estimatedNetExitUsd: 0,
        exitSlippagePct: null,
        exitCostPct: null,
        urgency: 'WATCH_RISK',
        action: null,
        actionLabel: 'Check',
        dropProb4hPct: null,
        dropProb24hPct: null,
        upsideProb24hPct: null,
        slUsd: 0.5,
        tp1Usd: 0.7,
        reason: 'Live audit temporarily unavailable. Safety floor $0.50.',
        auditAvailable: false,
      }),
      holding({ symbol: 'BONK' }),
    ]);

    const row = screen.getByTestId('triage-holding-SOL');
    const disabled = within(row).getByTestId('triage-no-route-SOL');
    expect(disabled).toHaveTextContent("Can't sell right now");
    expect(disabled).toBeDisabled();
    expect(row.textContent ?? '').not.toContain('$');
    expect(within(row).queryByTestId('triage-cash-out-SOL')).not.toBeInTheDocument();
    expect(within(row).queryByText(/Cash Out|Sell ↗/)).not.toBeInTheDocument();
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();

    // A routable row keeps its action.
    const bonk = screen.getByTestId('triage-holding-BONK');
    expect(within(bonk).getByTestId('triage-cash-out-BONK')).toBeInTheDocument();
    expect(within(bonk).queryByTestId('triage-no-route-BONK')).not.toBeInTheDocument();
  });

  it('(b) shows the displayed cost, "Can\'t check right now" when unknown, and never a fake 0.00%', async () => {
    await renderTriage([
      holding({ symbol: 'BONK', exitSlippagePct: 0.4, exitCostPct: 1.2 }),
      holding({ mint: JUP_MINT, symbol: 'JUP', exitSlippagePct: -0.3, exitCostPct: null }),
      holding({ mint: WIF_MINT, symbol: 'WIF', exitSlippagePct: -0.3, exitCostPct: 0 }),
    ]);

    expect(screen.getByTestId('triage-holding-BONK')).toHaveTextContent('1.20%');
    expect(screen.getByTestId('triage-holding-BONK')).not.toHaveTextContent('0.40%');

    const jup = screen.getByTestId('triage-holding-JUP');
    expect(jup).toHaveTextContent("Can't check right now");
    expect(jup.textContent ?? '').not.toMatch(/0\.00%/);

    // Jupiter's own impact is 0 => 0.00% is legitimate.
    expect(screen.getByTestId('triage-holding-WIF')).toHaveTextContent('0.00%');
  });

  it('(a) native SOL rows get a real SOL cash-out route and inspect as SOL', () => {
    expect(buildJupiterSwapUrl(NATIVE_SOL)).toBe(`https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`);
    expect(buildShareMintUrl(NATIVE_SOL, 'https://example.test')).toBe(
      `https://example.test/?mint=${SOL_MINT}`,
    );
  });

  it('(e) every row Copy share link copies /?mint= and never a Blink URL', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    await renderTriage([
      holding({ mint: NATIVE_SOL, symbol: 'SOL', name: 'Solana', exitSlippagePct: 0.5, exitCostPct: 0.5 }),
      holding({ symbol: 'BONK' }),
      holding({ mint: JUP_MINT, symbol: 'JUP', exitSlippagePct: null, exitCostPct: null }),
    ]);

    const expected: Record<string, string> = {
      SOL: SOL_MINT,
      BONK: BONK_MINT,
      JUP: JUP_MINT,
    };
    for (const symbol of ['SOL', 'BONK', 'JUP']) {
      writeText.mockClear();
      fireEvent.click(screen.getByTestId(`triage-copy-blink-${symbol}`));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const copied = String(writeText.mock.calls[0][0]);
      expect(copied).toBe(buildShareMintUrl(expected[symbol]));
      expect(copied).toContain(`/?mint=${expected[symbol]}`);
      expect(copied).not.toMatch(/api\/actions|blink/i);
    }
  });
});
