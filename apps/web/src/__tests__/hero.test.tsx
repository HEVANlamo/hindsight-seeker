import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import {
  buildExitBlinkUrl,
  computeExitLadderPlan,
  computeExitTimingSignal,
  computePositionPlan,
  type TokenAuditResponse,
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
  /1-Tap Position Plan|Neural Ensemble|Neural Exit|Neural TP\/SL|3-Model Neural|Causal Proof|Proof Tiles|Quant Ensemble|Jupiter Exit Reality|Exit Reality|Brier score|Diamond Vault|drawdown|TapCheck|Risk X-Ray|Wallet Shield/i;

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
        'Strong zone to lock in profit (68.4% pullback risk in 24h). Consider selling into strength around $127.87.',
      safetyCapApplied: false,
      receiptSha256: 'aed70e8806c1034ffd9e34117be2a9d355702343f9b7b69c0b32385b6cd5ab97',
    },
    historicalProof: {
      available: true,
      evaluatedSignals: 24,
      correctSignals: 15,
      hitRatePct: 62.5,
      recentSignals: [],
    },
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-09T02:00:00.000Z',
    warnings: [],
    ...overrides,
  };
}

describe('LiveSellCheckHero — Calm 2-Second Profit-First UX', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders crisp 2-second profit view above the fold with both drawers collapsed and zero range-gauge clutter', async () => {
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

    // Left editorial column: headline, Download APK, Scan Wallet, and clickable CoinGecko link
    expect(screen.getByRole('heading', { name: 'Know when to sell on Solana.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download APK/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Scan Wallet' })).toHaveAttribute(
      'href',
      '#portfolio-triage',
    );
    expect(screen.queryByRole('link', { name: 'Track Record' })).not.toBeInTheDocument();

    const cgLink = screen.getByRole('link', { name: 'Data powered by CoinGecko' });
    expect(cgLink).toHaveAttribute('href', COINGECKO_API_URL);

    // Top bar token tabs: SOL, JUP, BONK, WIF
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['SOL', 'JUP', 'BONK', 'WIF']);

    // ONE bold Action Verdict badge
    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Take Profit');
    expect(screen.queryByTestId('exit-verdict-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('safety-cap-banner')).not.toBeInTheDocument();

    // 4-Metric Profit Bar: 24h Risk, Target, Stop, Est. Receive ($1k)
    const metricsBar = screen.getByTestId('key-metrics-bar');
    expect(metricsBar).toHaveTextContent('24h Risk');
    expect(metricsBar).toHaveTextContent('68.4%');
    expect(metricsBar).toHaveTextContent('Target');
    expect(metricsBar).toHaveTextContent('$127.87');
    expect(metricsBar).toHaveTextContent('Stop');
    expect(metricsBar).toHaveTextContent('$111.30');
    expect(metricsBar).toHaveTextContent('Est. Receive ($1k)');
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('$994.20');
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('0.6% slip');

    expect(screen.getByTestId('ensemble-plain-summary')).toHaveTextContent(
      /Strong zone to lock in profit/i,
    );

    // Clean draggable chart without redundant range-gauge bar below it
    expect(screen.getByTestId('tp-zone-rect')).toBeInTheDocument();
    expect(screen.getByTestId('sl-zone-rect')).toBeInTheDocument();
    expect(screen.queryByTestId('range-gauge-legend')).not.toBeInTheDocument();
    expect(screen.queryByTestId('range-target-marker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('range-live-marker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('range-live-pulse')).not.toBeInTheDocument();

    // Single calm action row: target presets + readout + 1-click Copy Exit Blink immediately visible
    const blinkBtn = screen.getByTestId('copy-exit-blink-btn');
    expect(blinkBtn).toHaveTextContent('Copy Exit Blink');
    fireEvent.click(blinkBtn);
    await waitFor(() => {
      expect(blinkBtn).toHaveTextContent('Copied Blink URL');
    });
    expect(writeText).toHaveBeenCalledWith(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112',
    );

    // Both progressive disclosure drawers start collapsed with 1-line teasers
    const exitPlanToggle = screen.getByTestId('exit-plan-drawer-toggle');
    expect(exitPlanToggle).toHaveAttribute('aria-expanded', 'false');
    expect(exitPlanToggle).toHaveTextContent('Exit Plan & Ladder');
    expect(exitPlanToggle).toHaveTextContent('Set entry & size for house-money split');

    const marketDetailsToggle = screen.getByTestId('market-details-drawer-toggle');
    expect(marketDetailsToggle).toHaveAttribute('aria-expanded', 'false');
    expect(marketDetailsToggle).toHaveTextContent('Safety, Flow & Model Details');
    expect(marketDetailsToggle).toHaveTextContent('Safe · $1k/$5k/$25k slip · Order flow · 3/3 agree');

    expect(screen.queryByTestId('position-plan-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('market-data-grid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('model-breakdown')).not.toBeInTheDocument();

    expect(document.body.textContent ?? '').not.toMatch(BANNED_COPY_RE);
  });

  it('expands Exit Plan & Ladder drawer to configure Entry/Size presets, House-Money split, and Clip-Split savings', async () => {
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

    const toggle = screen.getByTestId('exit-plan-drawer-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('position-plan-card')).toBeInTheDocument();

    // Entry preset 2x -> triggers House-Money pull initials + round-trip warning
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('+100.00% (2x)');
    expect(screen.getByTestId('position-plan-sell-pct')).toHaveTextContent('Sell 50%');
    expect(screen.getByTestId('house-money-callout')).toHaveTextContent(/Pull initials: Sell 50%/i);
    expect(screen.getByTestId('round-trip-warning')).toHaveTextContent(/round-trip risk/i);

    const tranches = screen.getByTestId('exit-ladder-tranches');
    expect(within(tranches).getByTestId('ladder-tranche-now')).toHaveTextContent('Now');
    expect(within(tranches).getByTestId('ladder-tranche-target_1')).toHaveTextContent('Target 1');
    expect(within(tranches).getByTestId('ladder-tranche-target_2')).toHaveTextContent('Target 2');

    // Size presets ($5k & $25k) trigger Clip-Split Savings
    expect(screen.queryByTestId('clip-split-callout')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '$5k' }));
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Clip-Split Savings/i);
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Split into 5 clips/i);

    fireEvent.click(screen.getByRole('button', { name: '$25k' }));
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Split into 12 clips/i);
    expect(screen.getByTestId('house-money-callout')).toHaveTextContent('$12,500.00');

    // Custom Entry input
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByTestId('custom-entry-input'), { target: { value: '100' } });
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('+18.40% (Custom)');

    // Collapsing updates teaser summary
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('Pull 84% initials');
    expect(screen.queryByTestId('position-plan-card')).not.toBeInTheDocument();
  });

  it('expands Safety, Flow & Model Details drawer and shows safety-cap banner when triggered', async () => {
    const cappedAudit = buildMockAudit({
      ensembleForecast: {
        ...buildMockAudit().ensembleForecast!,
        action: 'STOP_LOSS_RISK',
        safetyCapApplied: true,
        safetyCapReason: 'Top 10 concentration & active mint authority',
      },
      historicalProof: {
        available: true,
        evaluatedSignals: 2,
        correctSignals: 1,
        hitRatePct: 50,
        recentSignals: [],
      },
      dexFlow: {
        available: false,
        crossPoolLiquidityUsd: null,
        buys5m: null,
        sells5m: null,
        buys1h: null,
        sells1h: null,
        buys6h: null,
        sells6h: null,
        buys24h: null,
        sells24h: null,
        buySellRatio5m: null,
        buySellRatio1h: null,
        buySellRatio6h: null,
        buySellRatio24h: null,
        sellAccel5mVs1h: null,
        paidBoostCount: 0,
        paidPromotionFlag: false,
        unavailableReason: 'RATE_LIMITED',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(cappedAudit), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Exit Risk');
    expect(screen.getByTestId('safety-cap-banner')).toHaveTextContent(
      'Safety Cap: Top 10 concentration & active mint authority',
    );

    const toggle = screen.getByTestId('market-details-drawer-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const grid = screen.getByTestId('market-data-grid');
    expect(grid).toBeInTheDocument();

    const receiveTile = screen.getByTestId('market-tile-receive');
    expect(receiveTile).toHaveTextContent('$994.20 / $1k');
    expect(receiveTile).toHaveTextContent('$5k 0.70%');
    expect(receiveTile).toHaveTextContent('$25k 1.10%');

    const safetyTile = screen.getByTestId('market-tile-safety');
    expect(safetyTile).toHaveTextContent('Safe');
    expect(safetyTile).toHaveTextContent('Top 10: 18.4%');
    expect(safetyTile).toHaveTextContent('LP 99% Locked');

    const flowTile = screen.getByTestId('market-tile-flow');
    expect(flowTile).toHaveTextContent('24h Vol $2.40B');
    expect(screen.queryByTestId('paid-boost-badge')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/rate-limited/i);

    const analogsTile = screen.getByTestId('market-tile-analogs');
    expect(analogsTile).toHaveTextContent('50 matches');
    expect(analogsTile).toHaveTextContent('33/50 dropped · 2 coin checks');

    const breakdown = screen.getByTestId('model-breakdown');
    expect(breakdown).toHaveTextContent('4h Risk: 42.5%');
    expect(breakdown).toHaveTextContent('12h Risk: 58.1%');
    expect(breakdown).toHaveTextContent('24h Upside: 24.2%');
    expect(breakdown).toHaveTextContent('1D-CNN 64.2%');
    expect(breakdown).toHaveTextContent('LightGBM 71.0%');
    expect(breakdown).toHaveTextContent('Analogs 66.0%');
    expect(breakdown).toHaveTextContent('3/3 agree');
  });

  it('supports ticker search, Pump.fun URL paste, chart presets/drag, and offline error recovery', async () => {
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

    // Target presets & pointer/keyboard drag
    fireEvent.click(screen.getByRole('button', { name: '+30%' }));
    expect(screen.getByTestId('target-readout-price')).toHaveTextContent('$153.92');
    fireEvent.click(screen.getByRole('button', { name: '-8%' }));
    expect(screen.getByTestId('target-readout-price')).toHaveTextContent('$108.93');

    const slider = screen.getByRole('slider', { name: /Sell target price for SOL/i });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(screen.getByTestId('target-readout-price')).not.toHaveTextContent('$108.93');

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
    expect(screen.getByTestId('target-readout-delta')).toHaveTextContent(/\+.*% vs spot/);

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

  it('recovers cleanly on offline proxy failure without fabricating prices', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Upstream down', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Live SOL feed could not be reached/i);
    });
    expect(screen.queryByTestId('live-spot-price')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry live quote/i }));
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
  });

  it('handles tiny memecoin prices (1e-9 to 1e-5) and NaN/edge guards across exitSignal and tokens helpers', () => {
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

    const timing = computeExitTimingSignal({
      priceUsd: tinyPrice,
      candles24h: [
        { timestamp: 1, open: tinyPrice, high: tinyPrice * 1.1, low: tinyPrice * 0.9, close: tinyPrice, volume: 100 },
      ],
      liquidityUsd: 50_000,
      exit1kSlippagePct: 0.8,
    });
    expect(timing.low24hUsd).toBeLessThanOrEqual(timing.high24hUsd!);
    expect(timing.estimatedKeep1kUsd).toBe(992);

    expect(buildExitBlinkUrl('https://pump.fun/coin/So11111111111111111111111111111111111111112')).toBe(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112',
    );
  });
});
