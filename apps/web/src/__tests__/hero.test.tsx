import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import {
  buildExitBlinkUrl,
  buildJupiterSwapUrl,
  buildShareMintUrl,
  computeExitLadderPlan,
  computeExitTimingSignal,
  computePositionPlan,
  interpolateExitSlippagePct,
  SOL_MINT,
  type TokenAuditResponse,
  USDC_MINT,
} from '../lib/exitSignal';
import {
  COINGECKO_API_URL,
  FEATURED_SOLANA_COINS,
  formatDecimalInput,
  formatPct,
  formatUsd,
  roundTargetPrice,
} from '../lib/tokens';

const BANNED_COPY_RE =
  /1-Tap Position Plan|Neural Ensemble|Neural Exit|Neural TP\/SL|3-Model Neural|Causal Proof|Proof Tiles|Quant Ensemble|Jupiter Exit Reality|Exit Reality|Brier score|Diamond Vault|drawdown|TapCheck|Risk X-Ray|Wallet Shield|House-Money|Clip-Split Savings/i;

function buildMockAudit(overrides: Partial<TokenAuditResponse> = {}): TokenAuditResponse {
  const baseCandles = Array.from({ length: 24 }, (_, idx) => {
    const close = 100 + idx * 0.8;
    return {
      timestamp: 1_760_000_000 + idx * 3600,
      open: close - 0.5,
      high: close + 1.0,
      low: close - 1.2,
      close,
      volume: 120_000,
    };
  });

  return {
    mint: 'So11111111111111111111111111111111111111112',
    found: true,
    pooled: true,
    token: {
      name: 'Solana',
      symbol: 'SOL',
      decimals: 9,
      imageUrl: null,
      priceUsd: 118.4,
      fdvUsd: 65_000_000_000,
      marketCapUsd: 55_000_000_000,
      volume24hUsd: 2_400_000_000,
      priceChange24hPct: 4.25,
      coingeckoCoinId: 'solana',
    },
    primaryPool: {
      address: 'pool-sol-usdc',
      name: 'SOL / USDC',
      dexId: 'raydium',
      reserveUsd: 185_000_000,
      volume24hUsd: 420_000_000,
      priceUsd: 118.4,
      priceChange24hPct: 4.25,
    },
    ohlcvHourly: {
      available: true,
      candles: baseCandles,
    },
    topHolders: {
      available: true,
      top10Pct: 18.4,
    },
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 994.2,
      exitSlippagePct: 0.58,
      exitLossUsd: 5.8,
      priceImpactPct: 0.04,
      exit1kSlippagePct: 0.58,
      exit5kUsd: 4965.0,
      exit5kSlippagePct: 0.7,
      exit25kUsd: 24725.0,
      exit25kSlippagePct: 1.1,
      liquidityCliffRatio: 1.21,
    },
    marketRegime: {
      solPriceUsd: 118.4,
      solReturn4hPct: 1.8,
      solReturn24hPct: 4.25,
      solVolatility24hPct: 3.1,
      btcPriceUsd: 96_000,
      btcReturn24hPct: 2.1,
      btcVolatility24hPct: 1.9,
      regimeLabel: 'RISK_ON',
      updatedAt: '2026-12-09T02:00:00.000Z',
    },
    rugCheck: {
      available: true,
      mint: 'So11111111111111111111111111111111111111112',
      rugScore: 101,
      rugScoreNormalized: 0.07,
      lpLockedPct: 98.5,
      lpBurned: false,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      insiderRiskFlag: false,
      criticalRiskFlag: false,
      topRiskFlags: [],
    },
    dexFlow: {
      available: true,
      crossPoolLiquidityUsd: 185_000_000,
      buys5m: 142,
      sells5m: 96,
      buys1h: 1640,
      sells1h: 1210,
      buys6h: 7200,
      sells6h: 5900,
      buys24h: 28000,
      sells24h: 24500,
      buySellRatio5m: 0.6,
      buySellRatio1h: 0.58,
      buySellRatio6h: 0.55,
      buySellRatio24h: 0.53,
      sellAccel5mVs1h: -0.02,
      paidBoostCount: 10,
      paidPromotionFlag: true,
    },
    ensembleForecast: {
      available: true,
      mint: 'So11111111111111111111111111111111111111112',
      evaluatedAt: '2026-12-09T02:00:00.000Z',
      currentPriceUsd: 118.4,
      dropProb4hPct: 42.5,
      dropProb12hPct: 58.1,
      dropProb24hPct: 68.4,
      upsideProb24hPct: 24.2,
      modelBreakdown: {
        cnnDrop24hPct: 64.2,
        lgbmDrop24hPct: 71.0,
        analogDrop24hPct: 66.0,
        agreementCount: 3,
        agreementLabel: '3/3 signals warn of downside',
        convictionTier: 'HIGH',
      },
      analogSummary: {
        sampleCount: 50,
        medianReturn24hPct: -3.4,
        p25Return24hPct: -7.8,
        p75Return24hPct: 1.2,
        dropRatePct: 66.0,
        medianReturn4hPct: -1.1,
      },
      action: 'TAKE_PROFIT',
      takeProfitZone: {
        tp1Usd: 127.87,
        tp2Usd: 134.98,
        tp1Pct: 8.0,
        tp2Pct: 14.0,
      },
      stopLossZone: {
        slUsd: 111.3,
        slPct: 6.0,
      },
      plainSummary:
        'Higher chance of a dip — consider selling some.',
      safetyCapApplied: false,
      receiptSha256: 'aed70e8806c1034ffd9e34117be2a9d355702343f9b7b69c0b32385b6cd5ab97',
    },
    historicalProof: {
      available: true,
      evaluatedSignals: 24,
      correctSignals: 15,
      hitRatePct: 62.5,
      frictionBpsAssumed: 50,
      frictionAdjustedCorrectSignals: 13,
      frictionAdjustedHitRatePct: 54.2,
      recentSignals: [],
    },
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-09T02:00:00.000Z',
    warnings: [],
    ...overrides,
  };
}

describe('LiveSellCheckHero — Plain-English 2-Second Sell Check', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders plain-English 2-second Hero above the fold, upfront dollar picker, 3-slot money readout, Cash Out CTA, and collapsed More Details drawer', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);

    expect(screen.getByTestId('sell-check-loading')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    // Left column: plain headline, Check a Wallet, clickable CoinGecko link, NO broken APK/GitHub 404s or jargon
    expect(screen.getByRole('heading', { name: 'Should you sell now or wait?' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Download APK/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Solana Seeker/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Zero keys in APK/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Check a Wallet' })).toHaveAttribute(
      'href',
      '#portfolio-triage',
    );

    const cgLink = screen.getByRole('link', { name: 'Data powered by CoinGecko' });
    expect(cgLink).toHaveAttribute('href', COINGECKO_API_URL);

    // Plain search placeholder
    expect(
      screen.getByPlaceholderText('Search any coin (Solana, Bonk...) or paste a link'),
    ).toBeInTheDocument();

    // Top bar coin tabs: SOL, JUP, BONK, WIF
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['SOL', 'JUP', 'BONK', 'WIF']);

    // ONE plain verdict pill
    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Sell some');
    expect(screen.queryByTestId('exit-verdict-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('safety-cap-banner')).not.toBeInTheDocument();

    // Upfront dollar amount selector ($100 / $500 / $1,000 + inline custom $ input)
    const amountSelector = screen.getByTestId('hero-amount-selector');
    expect(within(amountSelector).getByRole('button', { name: '$100' })).toBeInTheDocument();
    expect(within(amountSelector).getByRole('button', { name: '$500' })).toBeInTheDocument();
    expect(within(amountSelector).getByRole('button', { name: '$1,000' })).toBeInTheDocument();
    const customAmountInput = within(amountSelector).getByTestId('hero-custom-amount-input');
    expect(customAmountInput).toBeInTheDocument();

    // Clean 3-slot money readout with zero slip/bps/Jupiter jargon, 5%-floored probabilities, and one dollar figure per target/floor line
    const metricsBar = screen.getByTestId('key-metrics-bar');
    expect(metricsBar).toHaveTextContent('Chance of 5%+ dip (24h)');
    expect(metricsBar).toHaveTextContent('65%');
    expect(metricsBar).toHaveTextContent('20% chance of 5%+ rise');
    expect(metricsBar).toHaveTextContent('Sell target / Safety floor');
    expect(metricsBar).toHaveTextContent('Target $127.87');
    expect(metricsBar).toHaveTextContent('Floor $111.30');
    expect(screen.queryByTestId('target-level-net-delta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stop-level-net-delta')).not.toBeInTheDocument();
    expect(metricsBar).toHaveTextContent('Cash out $1,000');
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('→ ~$994');
    expect(metricsBar.textContent ?? '').not.toMatch(/\bslip\b|\bbps\b|Jupiter|expected upside|expected downside/i);

    // Selecting $100 and typing custom $2,500 updates Cash out readout (includes 0.25% <$1k AMM fee floor)
    fireEvent.click(within(amountSelector).getByRole('button', { name: '$100' }));
    expect(metricsBar).toHaveTextContent('Cash out $100');
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('→ ~$99.72');
    fireEvent.change(customAmountInput, { target: { value: '2500' } });
    expect(metricsBar).toHaveTextContent('Cash out $2,500');
    fireEvent.click(within(amountSelector).getByRole('button', { name: '$1,000' }));

    // Chart uses Now / Sell target / Safety floor (never Spot / Stop Price)
    const chartSvg = screen.getByLabelText(/SOL 24-hour price curve with draggable sell target/i);
    expect(chartSvg).toHaveTextContent('Now');
    expect(chartSvg).toHaveTextContent('Sell target');
    expect(chartSvg).toHaveTextContent('Safety floor');
    expect(chartSvg.textContent ?? '').not.toMatch(/\bSpot\b|\bStop\b/);

    // Primary Sell ↗ CTA without "Opens swap on jup.ag" clutter
    const cashOutCta = screen.getByTestId('cash-out-cta');
    expect(cashOutCta).toHaveTextContent('Sell ↗');
    expect(cashOutCta).toHaveAttribute(
      'href',
      `https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`,
    );
    expect(screen.queryByText('Opens swap on jup.ag')).not.toBeInTheDocument();

    // Consumer Share link copies human-readable ?mint= URL
    const shareBtn = screen.getByTestId('copy-exit-blink-btn');
    expect(shareBtn).toHaveTextContent('Copy share link');
    fireEvent.click(shareBtn);
    await waitFor(() => {
      expect(shareBtn).toHaveTextContent('Copied link');
    });
    expect(writeText).toHaveBeenCalledWith(
      `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SOL_MINT}`,
    );
    expect(buildShareMintUrl(SOL_MINT)).toBe(
      `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SOL_MINT}`,
    );
    expect(writeText.mock.calls[0][0]).not.toContain('tapcheck-proxy.tapcheck-proxy.workers.dev');

    // Single collapsed More Details drawer
    const moreToggle = screen.getByTestId('more-details-drawer-toggle');
    expect(moreToggle).toHaveAttribute('aria-expanded', 'false');
    expect(moreToggle).toHaveTextContent('More Details');
    expect(screen.queryByTestId('more-details-drawer-content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('position-plan-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('market-data-grid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('model-breakdown')).not.toBeInTheDocument();

    expect(document.body.textContent ?? '').not.toMatch(BANNED_COPY_RE);
  });

  it('syncs initialPositionUsd from Wallet Check and warns only when exit cost >= 2%', async () => {
    const thinAudit = buildMockAudit({
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 970.0,
        exitSlippagePct: 3.0,
        exitLossUsd: 30.0,
        priceImpactPct: 1.4,
        exit1kSlippagePct: 3.0,
        exit5kUsd: 4550.0,
        exit5kSlippagePct: 9.0,
        exit25kUsd: 19500.0,
        exit25kSlippagePct: 22.0,
        liquidityCliffRatio: 3.0,
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(thinAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero initialPositionUsd={2400} />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    expect(screen.getByTestId('hero-amount-holding')).toHaveTextContent('Holding ($2,400)');
    expect(screen.getByTestId('key-metrics-bar')).toHaveTextContent('Cash out $2,400');
    expect(screen.getByTestId('hero-depth-warning')).toHaveTextContent(/Low market depth \(-\$122 cost\)/);
  });

  it('expands single More Details drawer for exit plan, starting-cash recovery, large-order impact notice, market grid, plain model breakdown, and Copy Solana Blink', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const thinAudit = buildMockAudit({
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 988.0,
        exitSlippagePct: 1.2,
        exitLossUsd: 12.0,
        priceImpactPct: 0.4,
        exit1kSlippagePct: 1.2,
        exit5kUsd: 4725.0,
        exit5kSlippagePct: 5.5,
        exit25kUsd: 20500.0,
        exit25kSlippagePct: 18.0,
        liquidityCliffRatio: 4.58,
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(thinAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    const toggle = screen.getByTestId('more-details-drawer-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('position-plan-card')).toBeInTheDocument();

    // Duplicate Size picker is removed from More Details
    expect(screen.queryByRole('group', { name: 'Position size' })).not.toBeInTheDocument();

    // Entry preset 2x -> triggers plain-English "Get your starting cash back"
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('+100.00% (2x)');
    expect(screen.getByTestId('position-plan-sell-pct')).toHaveTextContent('Sell 50%');
    expect(screen.getByTestId('house-money-callout')).toHaveTextContent(
      /Get your starting cash back: Sell 50%/i,
    );
    expect(screen.getByTestId('round-trip-warning')).toHaveTextContent(
      /get your starting cash back/i,
    );

    const tranches = screen.getByTestId('exit-ladder-tranches');
    expect(within(tranches).getByTestId('ladder-tranche-now')).toHaveTextContent('Now');
    expect(within(tranches).getByTestId('ladder-tranche-target_1')).toHaveTextContent('Target 1');
    expect(within(tranches).getByTestId('ladder-tranche-target_2')).toHaveTextContent('Target 2');

    // Typing $5,000 in inline custom amount shows honest Cost to sell a lot
    expect(screen.queryByTestId('clip-split-callout')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('hero-custom-amount-input'), { target: { value: '5000' } });
    const impactNotice = screen.getByTestId('clip-split-callout');
    expect(impactNotice).toHaveTextContent('Cost to sell a lot');
    expect(impactNotice).toHaveTextContent(/Large sale moves price ~5\.5% — expect ~\$4,725 cash\./);
    expect(impactNotice.textContent ?? '').not.toMatch(/Clip-Split Savings|Save ~/i);

    // Market grid uses selected $5,000 stake, Pass/Fail Safety check (no LP:), and 50-bps frictionAdjustedHitRatePct (54%)
    expect(screen.getByTestId('market-tile-receive')).toHaveTextContent('$4,725 / $5,000');
    const safetyTile = screen.getByTestId('market-tile-safety');
    expect(safetyTile).toHaveTextContent('Top 10: 18.4%');
    expect(safetyTile).toHaveTextContent('Pass');
    expect(safetyTile.textContent ?? '').not.toMatch(/\bLP:/);
    expect(screen.getByTestId('market-tile-analogs')).toHaveTextContent('54% hit rate');
    expect(screen.getByTestId('market-tile-analogs')).not.toHaveTextContent('63% hit rate');
    expect(screen.getByTestId('market-tile-analogs')).toHaveTextContent('33/50 dropped 5%+ · 13/24 coin checks');

    // Model breakdown & Copy Solana Blink stay hidden until Technical details inside More Details is expanded
    expect(screen.queryByTestId('model-breakdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('copy-solana-blink-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('judge-drawer-toggle')).not.toBeInTheDocument();

    const technicalToggle = screen.getByTestId('technical-details-toggle');
    fireEvent.click(technicalToggle);
    expect(technicalToggle).toHaveAttribute('aria-expanded', 'true');

    const breakdown = screen.getByTestId('model-breakdown');
    expect(breakdown).toHaveTextContent('4h 3%+ Dip: 42.5%');
    expect(breakdown).toHaveTextContent('12h 4%+ Dip: 58.1%');
    expect(breakdown).toHaveTextContent('24h 5%+ Rise: 24.2%');
    expect(breakdown).toHaveTextContent('Chart shape 64.2%');
    expect(breakdown).toHaveTextContent('Market rules 71.0%');
    expect(breakdown).toHaveTextContent('Past setups 66.0%');
    expect(breakdown).toHaveTextContent('3/3 agree');
    expect(document.body.textContent ?? '').not.toMatch(/1D-CNN|LightGBM|\bAnalogs\b/);

    // Copy Solana Blink lives inside Technical details
    const blinkBtn = screen.getByTestId('copy-solana-blink-btn');
    expect(blinkBtn).toHaveTextContent('Copy Solana Blink');
    fireEvent.click(blinkBtn);
    await waitFor(() => {
      expect(blinkBtn).toHaveTextContent('Copied Solana Blink');
    });
    expect(writeText).toHaveBeenCalledWith(buildExitBlinkUrl(SOL_MINT));

    expect(document.body.textContent ?? '').not.toMatch(BANNED_COPY_RE);
  });

  it('shows separate red Contract Warning banner with plain consequences while preserving pure calibrated probabilities', async () => {
    const hazardAudit = buildMockAudit({
      rugCheck: {
        available: true,
        mint: SOL_MINT,
        rugScore: 8400,
        rugScoreNormalized: 0.92,
        lpLockedPct: 12,
        lpBurned: false,
        mintAuthorityActive: true,
        freezeAuthorityActive: true,
        insiderRiskFlag: true,
        criticalRiskFlag: true,
        topRiskFlags: ['Freeze authority enabled'],
      },
      ensembleForecast: {
        ...buildMockAudit().ensembleForecast!,
        action: 'STOP_LOSS_RISK',
        dropProb24hPct: 31.4,
        upsideProb24hPct: 48.2,
        safetyCapApplied: true,
        safetyCapReason: 'Freeze authority & unlocked LP',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(hazardAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Sell now');
    const banner = screen.getByTestId('safety-cap-banner');
    expect(banner).toHaveTextContent('Safety warning:');
    expect(banner).toHaveTextContent('Creator can block selling');
    expect(banner).toHaveTextContent('Creator can print more');
    expect(banner).toHaveTextContent("Liquidity isn't locked");
    expect(banner).toHaveTextContent('Top holders control most supply');

    // Consumer screen shows 5%-floored probabilities; Technical details preserves exact values
    expect(screen.getByTestId('key-metrics-bar')).toHaveTextContent('30%');
    expect(screen.getByTestId('key-metrics-bar')).toHaveTextContent('45% chance of 5%+ rise');
    fireEvent.click(screen.getByTestId('more-details-drawer-toggle'));
    fireEvent.click(screen.getByTestId('technical-details-toggle'));
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('31.4%');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('48.2%');
  });

  it('prevents USDC -> USDC swap links via buildJupiterSwapUrl and on rendered Hero CTA', async () => {
    expect(buildJupiterSwapUrl(USDC_MINT)).toBe(
      `https://jup.ag/swap/${USDC_MINT}-${SOL_MINT}`,
    );
    expect(buildJupiterSwapUrl(SOL_MINT)).toBe(
      `https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`,
    );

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

    const cta = screen.getByTestId('cash-out-cta');
    expect(cta).toHaveAttribute('href', `https://jup.ag/swap/${USDC_MINT}-${SOL_MINT}`);
  });

  it('disables Cash Out CTA and Share link while isSyncingNewCoin is true', async () => {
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

    const cta = screen.getByTestId('cash-out-cta');
    const shareBtn = screen.getByTestId('copy-exit-blink-btn');
    expect(cta).toHaveAttribute('aria-disabled', 'true');
    expect(shareBtn).toBeDisabled();

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    cta.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);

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
    expect(screen.getByTestId('cash-out-cta')).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('copy-exit-blink-btn')).not.toBeDisabled();
  });

  it('aborts stalled audit requests after 12s timeout and recovers on Retry', async () => {
    vi.useFakeTimers();

    try {
      let callCount = 0;
      const fetchMock = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        callCount += 1;
        if (callCount === 1) {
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

  it('shows honest Copy failed state when clipboard write rejects instead of faking Copied', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard blocked'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    const shareBtn = screen.getByTestId('copy-exit-blink-btn');
    fireEvent.click(shareBtn);

    await waitFor(() => {
      expect(shareBtn).toHaveTextContent('Copy failed');
    });
    expect(shareBtn).not.toHaveTextContent(/Copied/i);
  });

  it('supports ticker search, chart presets/drag, and offline error recovery', async () => {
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

    // Target presets & pointer/keyboard drag (slider aria-valuetext + chart aria-label)
    const slider = screen.getByRole('slider', { name: /Sell target price for SOL/i });
    fireEvent.click(screen.getByRole('button', { name: '+30%' }));
    expect(slider).toHaveAttribute('aria-valuetext', '$153.92');
    fireEvent.click(screen.getByRole('button', { name: '-8%' }));
    expect(slider).toHaveAttribute('aria-valuetext', '$108.93');

    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(slider).not.toHaveAttribute('aria-valuetext', '$108.93');

    const chartSvg = screen.getByLabelText(/SOL 24-hour price curve with draggable sell target/i);
    vi.spyOn(chartSvg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 216,
      right: 520,
      width: 520,
      height: 216,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(chartSvg, { pointerId: 1, clientY: 40 });
    fireEvent.pointerMove(chartSvg, { pointerId: 1, clientY: 36 });
    fireEvent.pointerUp(chartSvg, { pointerId: 1, clientY: 36 });
    expect(slider.getAttribute('aria-valuetext')).toMatch(/^\$\d+/);

    // Search ticker & select custom coin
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

  it('clamps negative slippage to 0%, computes net-of-slippage starting cash recovery, and generates same-origin share URLs', () => {
    expect(FEATURED_SOLANA_COINS.slice(0, 4).map((c) => c.symbol)).toEqual([
      'SOL',
      'JUP',
      'BONK',
      'WIF',
    ]);

    expect(formatUsd(1.234e-9)).toBe('$0.000000001234');
    expect(formatUsd(0.00000187464)).toBe('$0.000001875');
    expect(formatUsd(0.000000874)).toBe('$0.0000008740');
    expect(formatUsd(-0)).toBe('$0.00');
    expect(formatUsd(Number.NaN)).toBe('--');
    expect(formatPct(-0.001)).toBe('0.00%');
    expect(formatDecimalInput(1.234e-9)).toBe('0.000000001234');
    expect(roundTargetPrice(Number.NaN)).toBe(0);

    // Shared exitLadder money-truth: negative gap + negative impact -> null (never fakes 0%);
    // explicit 0 Jupiter impact -> 0%; positive Jupiter impact is never masked by negative gap;
    // <$1k quotes include 0.25% AMM fee floor.
    const negativeSlipReality = {
      available: true,
      tradeSizeUsd: 1000 as const,
      exit1kUsd: 1008,
      exitSlippagePct: -0.8,
      exitLossUsd: 0,
      priceImpactPct: -0.3,
      exit1kSlippagePct: -0.8,
      exit5kUsd: 5025,
      exit5kSlippagePct: -0.5,
      exit25kUsd: 25100,
      exit25kSlippagePct: -0.4,
    };
    expect(interpolateExitSlippagePct(1000, negativeSlipReality)).toBeNull();
    expect(
      interpolateExitSlippagePct(1000, { ...negativeSlipReality, priceImpactPct: 0 }),
    ).toBe(0);
    expect(
      interpolateExitSlippagePct(5000, { ...negativeSlipReality, priceImpactPct: 0 }),
    ).toBe(0);
    expect(
      interpolateExitSlippagePct(1000, { ...negativeSlipReality, priceImpactPct: 1.5 }),
    ).toBe(1.5);
    expect(
      interpolateExitSlippagePct(100, {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 990,
        exitSlippagePct: 1.0,
        exitLossUsd: 10,
        priceImpactPct: 0.2,
        exit1kSlippagePct: 1.0,
      }),
    ).toBe(0.33);

    const negTiming = computeExitTimingSignal({
      priceUsd: 100,
      candles24h: [],
      liquidityUsd: 500_000,
      exit1kSlippagePct: -0.8,
    });
    expect(negTiming.estimatedKeep1kUsd).toBe(1000);

    // Net-of-slippage starting cash recovery + zero fake clip-split savings
    const highSlipReality = {
      available: true,
      tradeSizeUsd: 1000 as const,
      exit1kUsd: 900,
      exitSlippagePct: 10,
      exitLossUsd: 100,
      priceImpactPct: 5,
      exit1kSlippagePct: 10,
      exit5kUsd: 4000,
      exit5kSlippagePct: 20,
      exit25kUsd: 15000,
      exit25kSlippagePct: 40,
      liquidityCliffRatio: 2.0,
    };
    const netLadder = computeExitLadderPlan({
      currentPriceUsd: 200,
      entryPriceUsd: 100,
      positionUsd: 5000,
      forecast: buildMockAudit().ensembleForecast,
      exitReality: highSlipReality,
    });
    // entry / (current * (1 - slip)) -> at ~2500 sale, interpolated slip is ~13.75%, so > 50%
    expect(netLadder.initialsRecoverySellPct).toBeGreaterThan(55);
    expect(netLadder.clipSplit?.estimatedSlippageSavedUsd).toBe(0);
    expect(netLadder.clipSplit?.clipAdvice).toMatch(/Large sale moves price ~20\.0% — expect ~\$4,000 cash\./);

    const tinyPrice = 2.5e-8;
    const baseForecast = buildMockAudit().ensembleForecast!;
    const weirdForecast = {
      ...baseForecast,
      dropProb24hPct: Number.NaN,
      takeProfitZone: { tp1Usd: tinyPrice * 1.1, tp2Usd: tinyPrice * 1.2, tp1Pct: -5, tp2Pct: Number.NaN },
      stopLossZone: { slUsd: tinyPrice * 0.94, slPct: -6 },
    };

    const posPlan = computePositionPlan(weirdForecast, tinyPrice, tinyPrice * 0.5, '2x');
    expect(Number.isFinite(posPlan.unrealizedPnlPct)).toBe(true);
    expect(posPlan.slUsd).toBeGreaterThan(0);
    expect(posPlan.slUsd!).toBeLessThan(tinyPrice);

    const ladder = computeExitLadderPlan({
      currentPriceUsd: tinyPrice,
      entryPriceUsd: tinyPrice * 0.5,
      positionUsd: 1000,
      forecast: weirdForecast,
      exitReality: null,
    });
    expect(ladder.available).toBe(true);
    expect(ladder.stopFloorUsd).toBeGreaterThan(0);
    expect(ladder.stopFloorUsd!).toBeLessThan(tinyPrice);
    expect(ladder.tranches.every((t) => Number.isFinite(t.priceDeltaPct) && t.targetPriceUsd > 0)).toBe(true);

    const blinkUrl = buildExitBlinkUrl(`https://pump.fun/coin/${SOL_MINT}`);
    expect(blinkUrl).toBe(`${window.location.origin}/api/actions/sell/${SOL_MINT}`);
    expect(blinkUrl).not.toContain('tapcheck-proxy.tapcheck-proxy.workers.dev');
  });

  it('distinguishes NO_JUPITER_EXIT_ROUTE (disabled "Can\'t sell right now") from JUPITER_UNAVAILABLE ("Can\'t check right now" + Retry)', async () => {
    const noRouteAudit = buildMockAudit({
      pooled: true,
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'NO_JUPITER_EXIT_ROUTE',
      },
    });
    const jupiterDownAudit = buildMockAudit({
      pooled: true,
      exitReality: {
        available: false,
        tradeSizeUsd: 1000,
        exit1kUsd: null,
        exitSlippagePct: null,
        exitLossUsd: null,
        priceImpactPct: null,
        unavailableReason: 'JUPITER_UNAVAILABLE',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(noRouteAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const { unmount } = render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('unroutable-cant-sell-btn')).toBeInTheDocument();
    });
    expect(screen.getByTestId('unroutable-cant-sell-btn')).toBeDisabled();
    expect(screen.getByTestId('unroutable-cant-sell-btn')).toHaveTextContent("Can't sell right now");
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('--');
    expect(screen.queryByTestId('cash-out-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('quote-retry-btn')).not.toBeInTheDocument();
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(jupiterDownAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent("Can't check right now");
    });
    expect(screen.getByTestId('quote-retry-btn')).toHaveTextContent('Retry');
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Sell ↗');
    expect(screen.queryByTestId('unroutable-cant-sell-btn')).not.toBeInTheDocument();
  });

  it('disables target presets on isOldData while keeping them mounted and Sell ↗ openable, and floors roundTripWarning probabilities', async () => {
    const oldAudit = buildMockAudit({
      cached: true,
      dataSource: 'geckoterminal_public',
      fetchedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
      warnings: ['served_stale_cache'],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(oldAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const { unmount } = render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('old-data-chip')).toBeInTheDocument();
    });

    for (const label of ['+5%', '+15%', '+30%', '-8%']) {
      const btn = screen.getByRole('button', { name: label });
      expect(btn).toBeInTheDocument();
      expect(btn).toBeDisabled();
    }
    const metricsBar = screen.getByTestId('key-metrics-bar');
    expect(metricsBar).toHaveTextContent('--');
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Sell ↗');
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
    fireEvent.click(screen.getByTestId('more-details-drawer-toggle'));
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    // Raw dropProb24hPct is 68.4 -> 68% in roundTripWarning, floored at render to 65%
    expect(screen.getByTestId('round-trip-warning')).toHaveTextContent('65% 24h drop odds');
    expect(screen.getByTestId('round-trip-warning')).not.toHaveTextContent('68%');
  });

  it('guards slider keyboard adjustments while isSyncingNewCoin is true', async () => {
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

    const slider = screen.getByRole('slider', { name: /Sell target price for SOL/i });
    const initialValueText = slider.getAttribute('aria-valuetext');

    fireEvent.click(screen.getByRole('tab', { name: 'JUP' }));
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(slider.getAttribute('aria-valuetext')).toBe(initialValueText);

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
  });
});
