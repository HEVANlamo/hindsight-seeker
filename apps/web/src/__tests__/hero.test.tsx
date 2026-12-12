import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import {
  buildExitBlinkUrl,
  buildJupiterSwapUrl,
  buildShareMintUrl,
  formatPlainVerdictLabel,
  SOL_MINT,
  USDC_MINT,
} from '../lib/exitSignal';
import {
  FEATURED_SOLANA_COINS,
  formatDecimalInput,
  formatPct,
  formatUsd,
  roundTargetPrice,
} from '../lib/tokens';
import { buildMockAudit } from './auditFixture';

const BANNED_MAIN_COPY_RE =
  /Brier|\bECE\b|\bROC-?AUC\b|\bbps\b|1D-CNN|LightGBM|XGBoost|ML Ensemble|\bP25\b|\bP75\b|slippage|\bmint\b|Blink|45% Buys|exit plan|Liquidity isn't locked|\$1k sell cost|Amount to cash out|More Details|TapCheck|\b(?:ATR|RSI|MACD|multi-TF|R:R|TP1|TP2|SL|EV_net|RugCheck|Jupiter|DEX|MWA|SHA-256)\b|EMA\s*9\/21|\.skr\b|analog tail drawdown/i;

describe('LiveSellCheckHero — Proof-First Main Screen & Web Sell Modal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders plain verdict, 3-line "Why this call?" proof, inline Live Proof link, passive chart, and zero removed clutter', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const onOpenTrackRecord = vi.fn();

    render(
      <LiveSellCheckHero
        trackRecordSummary={{ graded24hCount: 26, winRate24hPct: 69.2 }}
        onOpenTrackRecord={onOpenTrackRecord}
      />,
    );

    expect(screen.getByTestId('sell-check-loading')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    // Header strip: Verified Track Record pill without removed marketing heading/duplication
    expect(screen.queryByRole('heading', { name: 'Should you sell now or wait?' })).not.toBeInTheDocument();
    const proofBtn = screen.getByTestId('hero-live-proof-link');
    expect(proofBtn).toHaveTextContent('Verified Track Record: 69% right across 26 checked 24h calls →');
    fireEvent.click(proofBtn);
    expect(onOpenTrackRecord).toHaveBeenCalledTimes(1);

    // Top bar coin tabs: Top Opportunities + SOL, JUP, BONK, WIF
    expect(screen.getByTestId('top-opportunities-pill')).toHaveTextContent('Top Opportunities');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['SOL', 'JUP', 'BONK', 'WIF']);

    // 5-state verdict pill + confidence + Share icon button
    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Sell');
    expect(screen.getByTestId('verdict-confidence-badge')).toHaveTextContent('% confidence');
    expect(screen.getByTestId('hero-share-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('safety-cap-banner')).not.toBeInTheDocument();

    // Removed clutter is completely absent
    expect(screen.queryByTestId('hero-amount-selector')).not.toBeInTheDocument();
    expect(screen.queryByTestId('more-details-drawer-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('copy-exit-blink-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unroutable-cant-sell-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+5%' })).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();

    // Single compact Price Plan row
    const pricePlan = screen.getByTestId('price-plan-row');
    expect(pricePlan).toHaveTextContent('Buy Zone');
    expect(pricePlan).toHaveTextContent('Price Target');
    expect(pricePlan).toHaveTextContent('Risk Floor');
    expect(pricePlan).toHaveTextContent('Reward vs. Risk');
    expect(pricePlan).toHaveTextContent('Est. Trading Cost');

    // Interactive OHLCV chart (Candles default, Overlays off by default)
    expect(screen.getByTestId('interactive-ohlcv-chart')).toBeInTheDocument();
    expect(screen.getByTestId('chart-candlesticks')).toBeInTheDocument();
    expect(screen.getByTestId('chart-volume-bars')).toBeInTheDocument();
    expect(screen.getByTestId('chart-overlays-toggle')).toHaveAttribute('aria-expanded', 'false');

    // Redesigned "Why this call?" with thesis + Reasons For / Risks to Watch
    const whyBlock = screen.getByTestId('why-this-call');
    expect(whyBlock).toHaveTextContent('Why this call?');
    expect(screen.getByTestId('why-thesis')).toBeInTheDocument();
    expect(screen.getByTestId('why-reasons-for')).toHaveTextContent('Reasons For');
    expect(screen.getByTestId('why-risks-to-watch')).toHaveTextContent('Risks to Watch');

    // 3-Pillar Breakdown & collapsed Technical Details
    expect(screen.getByTestId('three-pillar-breakdown')).toBeInTheDocument();
    expect(screen.getByTestId('technical-details-toggle')).toHaveAttribute('aria-expanded', 'false');

    // Primary Sell CTA
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Sell');
    expect(document.body.textContent ?? '').not.toMatch(BANNED_MAIN_COPY_RE);
  });

  it('never conflates neutral WAIT_NO_EDGE with directional HOLD across formatPlainVerdictLabel', () => {
    expect(formatPlainVerdictLabel('STOP_LOSS_RISK')).toBe(
      'High drop risk — consider selling now',
    );
    expect(formatPlainVerdictLabel('TAKE_PROFIT')).toBe('Good time to take some profit');
    expect(formatPlainVerdictLabel('SCALE_OUT')).toBe('Good time to take some profit');
    expect(formatPlainVerdictLabel('SCALE_OUT', { safetyCapApplied: true })).toBe(
      'Drop risk rising — consider selling some',
    );
    expect(formatPlainVerdictLabel('HOLD')).toBe(
      'Keep holding — upside stronger than drop risk',
    );
    expect(formatPlainVerdictLabel('WAIT_NO_EDGE')).toBe(
      'No clear edge right now — wait & watch',
    );
  });

  it('stays silent on clean SOL even with low LP lock %, and shows plain-English safety warnings ONLY on genuine hazards', async () => {
    const cleanSolAudit = buildMockAudit({
      mint: SOL_MINT,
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

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) {
          return Promise.resolve(
            new Response(JSON.stringify({ items: [] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify(cleanSolAudit), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );

    const { unmount } = render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
    expect(screen.queryByTestId('safety-cap-banner')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/Liquidity isn't locked/i);
    unmount();

    const hazardMint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const hazardAudit = buildMockAudit({
      mint: hazardMint,
      primaryPool: {
        address: 'pool-haz',
        name: 'HAZ / USDC',
        dexId: 'raydium',
        reserveUsd: 40_000,
        volume24hUsd: 80_000,
        priceUsd: 0.00002,
        priceChange24hPct: -12,
      },
      rugCheck: {
        available: true,
        mint: hazardMint,
        rugScore: 8400,
        rugScoreNormalized: 0.92,
        lpLockedPct: 2,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        topRiskFlags: ['Freeze authority enabled'],
      },
      ensembleForecast: {
        ...buildMockAudit().ensembleForecast!,
        mint: hazardMint,
        action: 'STOP_LOSS_RISK',
        safetyCapApplied: true,
        safetyCapReason: 'critical contract risk',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) {
          return Promise.resolve(
            new Response(JSON.stringify({ items: [] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify(hazardAudit), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );

    render(<LiveSellCheckHero selectedMint={hazardMint} />);
    await waitFor(() => {
      expect(screen.getByTestId('safety-cap-banner')).toBeInTheDocument();
    });

    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Avoid');
    const banner = screen.getByTestId('safety-cap-banner');
    expect(banner).toHaveTextContent('Warning: Creator can block selling');
    expect(banner).toHaveTextContent('Warning: Creator can print extra tokens');
    expect(banner).toHaveTextContent('Warning: Creator can pull out pool funds');
    expect(banner).toHaveTextContent('Warning: A few wallets hold most supply');
    expect(document.body.textContent ?? '').not.toMatch(/Liquidity isn't locked/i);
  });

  it('opens the Web Sell modal with amount input, live /api/trade/guard quote estimate, and 1-click Jupiter swap link', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/trade/guard')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              allowed: true,
              severity: 'SAFE',
              priceImpactPct: 0.04,
              jupiterImpliedPriceUsd: 118.1,
              quote: { outAmount: '498500000' },
              reasons: [],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    // Click Sell -> opens modal with amount input + Jupiter link
    fireEvent.click(screen.getByTestId('cash-out-cta'));
    const modal = screen.getByTestId('web-sell-modal');
    expect(modal).toBeInTheDocument();

    const amountInput = screen.getByTestId('sell-modal-amount-input');
    fireEvent.change(amountInput, { target: { value: '500' } });

    await waitFor(() => {
      expect(screen.getByTestId('sell-modal-quote')).toHaveTextContent('~$498.50');
    });

    const jupLink = screen.getByTestId('sell-modal-jupiter-link');
    expect(jupLink).toHaveTextContent('Open in Jupiter ↗');
    expect(jupLink).toHaveAttribute('href', `https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`);
    expect(modal.textContent ?? '').not.toMatch(/\bbps\b|slippage|\bmint\b|1D-CNN|LightGBM|SHA-256/i);

    fireEvent.click(screen.getByTestId('sell-modal-close'));
    expect(screen.queryByTestId('web-sell-modal')).not.toBeInTheDocument();
  });

  it('prevents USDC -> USDC swap links via buildJupiterSwapUrl and inside Sell modal', async () => {
    expect(buildJupiterSwapUrl(USDC_MINT)).toBe(`https://jup.ag/swap/${USDC_MINT}-${SOL_MINT}`);
    expect(buildJupiterSwapUrl(SOL_MINT)).toBe(`https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            buildMockAudit({
              mint: USDC_MINT,
              token: {
                name: 'USD Coin',
                symbol: 'USDC',
                decimals: 6,
                imageUrl: null,
                priceUsd: 1.0,
                fdvUsd: 5_000_000_000,
                marketCapUsd: 5_000_000_000,
                volume24hUsd: 800_000_000,
                priceChange24hPct: 0.01,
                coingeckoCoinId: 'usd-coin',
              },
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<LiveSellCheckHero selectedMint={USDC_MINT} onSelectMint={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$1.00');
    });

    fireEvent.click(screen.getByTestId('cash-out-cta'));
    expect(screen.getByTestId('sell-modal-jupiter-link')).toHaveAttribute(
      'href',
      `https://jup.ag/swap/${USDC_MINT}-${SOL_MINT}`,
    );
  });

  it('disables Sell CTA while isSyncingNewCoin is true and re-enables once loaded', async () => {
    const jupMint = FEATURED_SOLANA_COINS[1].mint;
    let resolveJup!: (res: Response) => void;
    const jupPromise = new Promise<Response>((resolve) => {
      resolveJup = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        if (String(input).includes(jupMint)) {
          return jupPromise;
        }
        return Promise.resolve(
          new Response(JSON.stringify(buildMockAudit()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    fireEvent.click(screen.getByRole('tab', { name: 'JUP' }));
    expect(screen.getByTestId('cash-out-cta')).toBeDisabled();

    resolveJup(
      new Response(
        JSON.stringify(
          buildMockAudit({
            mint: jupMint,
            token: {
              name: 'Jupiter',
              symbol: 'JUP',
              decimals: 6,
              imageUrl: null,
              priceUsd: 0.85,
              fdvUsd: 8_500_000_000,
              marketCapUsd: 1_200_000_000,
              volume24hUsd: 120_000_000,
              priceChange24hPct: 3.1,
              coingeckoCoinId: 'jupiter-exchange-solana',
            },
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.8500');
    });
    expect(screen.getByTestId('cash-out-cta')).not.toBeDisabled();
  });

  it('aborts stalled audit requests after 12s timeout and recovers on Retry', async () => {
    vi.useFakeTimers();

    try {
      let auditCallCount = 0;
      const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) {
          return Promise.resolve(
            new Response(JSON.stringify({ items: [] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        auditCallCount += 1;
        if (auditCallCount === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted', 'AbortError'));
            });
          });
        }
        return Promise.resolve(
          new Response(JSON.stringify(buildMockAudit()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      render(<LiveSellCheckHero />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_050);
      });

      expect(screen.getByRole('alert')).toHaveTextContent('Network temporarily unavailable');
      const retryBtn = screen.getByRole('button', { name: /Retry live quote/i });

      await act(async () => {
        fireEvent.click(retryBtn);
        await vi.advanceTimersByTimeAsync(10);
      });

      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports ticker search, pasted URLs, and helper formatting', async () => {
    expect(formatUsd(1.234e-9)).toBe('$0.000000001234');
    expect(formatPct(-0.001)).toBe('0.00%');
    expect(formatDecimalInput(1.234e-9)).toBe('0.000000001234');
    expect(roundTargetPrice(Number.NaN)).toBe(0);
    expect(buildShareMintUrl(SOL_MINT)).toBe(
      `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SOL_MINT}`,
    );
    expect(buildExitBlinkUrl(`https://pump.fun/coin/${SOL_MINT}`)).toBe(
      `${window.location.origin}/api/actions/sell/${SOL_MINT}`,
    );

    const customMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/tokens/search?q=pop')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: 'pop',
              items: [
                {
                  mint: customMint,
                  symbol: 'POPCAT',
                  name: 'Popcat',
                  priceUsd: 0.425,
                  liquidityUsd: 8_400_000,
                },
              ],
              updatedAt: '2026-12-10T06:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url.includes(`/api/token/${customMint}/audit`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify(
              buildMockAudit({
                mint: customMint,
                token: {
                  name: 'Popcat',
                  symbol: 'POPCAT',
                  decimals: 9,
                  imageUrl: null,
                  priceUsd: 0.425,
                  fdvUsd: 420_000_000,
                  marketCapUsd: 420_000_000,
                  volume24hUsd: 45_000_000,
                  priceChange24hPct: 11.4,
                  coingeckoCoinId: 'popcat',
                },
              }),
            ),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    const searchInput = screen.getByTestId('mint-search-input');
    fireEvent.change(searchInput, { target: { value: 'pop' } });
    await waitFor(() => {
      expect(screen.getByTestId('mint-search-results')).toHaveTextContent('Popcat');
    });
    fireEvent.click(within(screen.getByTestId('mint-search-results')).getByRole('option'));

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.4250');
    });
    expect(screen.getByRole('tab', { name: 'POPCAT' })).toHaveAttribute('aria-selected', 'true');
  });
});
