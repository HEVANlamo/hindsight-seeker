import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import workerEntry from '../../worker/index';
import { App } from '../App';
import { ArchitectureProofStrip } from '../components/ArchitectureProofStrip';
import { DeviceScreenshotFrame } from '../components/DeviceScreenshotFrame';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { LiveTrackRecordSection } from '../components/LiveTrackRecordSection';
import { PortfolioTriageSection } from '../components/PortfolioTriageSection';
import {
  buildExitBlinkUrl,
  buildShareMintUrl,
  computeExitLadderPlan,
  interpolateExitSlippagePct,
  isValidWalletOrSkrInput,
  sortTriageHoldings,
  type PortfolioTriageHolding,
  type TokenAuditResponse,
  type TrackRecordResponse,
  type WalletTriageResponse,
} from '../lib/exitSignal';
import { COINGECKO_API_URL, formatUsd } from '../lib/tokens';

const BANNED_AI_SLOP_RE =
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

function buildMockTrackRecord(): TrackRecordResponse {
  return {
    totalLocked: 3,
    graded4hCount: 2,
    graded24hCount: 1,
    hits4h: 2,
    hits24h: 1,
    winRate4hPct: 100.0,
    winRate24hPct: 100.0,
    overallWinRatePct: 100.0,
    updatedAt: '2026-12-09T02:05:00.000Z',
    recentEntries: [
      {
        id: 'entry-jup-1',
        mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
        symbol: 'JUP',
        lockedAt: '2026-12-08T18:00:00.000Z',
        entryPriceUsd: 0.85,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 52.0,
        dropProb24hPct: 69.0,
        upsideProb24hPct: 21.0,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.91,
        slUsd: 0.79,
        receiptSha256: 'd5d66f2ca1b2c3d4e5f678901234567890abcdef1234567890abcdef12345678',
        memoTxSignature: '5xMemoSigExampleForJup111111111111111111111111111',
        status: 'GRADED',
        grade4h: {
          grade: 'HIT',
          realizedPct: -2.35,
          resolvedPriceUsd: 0.83,
          gradedAt: '2026-12-08T22:00:00.000Z',
        },
        grade24h: {
          grade: 'HIT',
          realizedPct: -4.71,
          resolvedPriceUsd: 0.81,
          gradedAt: '2026-12-09T18:00:00.000Z',
        },
      },
      {
        id: 'entry-bonk-2',
        mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        symbol: 'BONK',
        lockedAt: '2026-12-09T01:30:00.000Z',
        entryPriceUsd: 0.0000185,
        action: 'HOLD',
        dropProb4hPct: 18.0,
        dropProb24hPct: 28.0,
        upsideProb24hPct: 64.0,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.000021,
        slUsd: 0.0000172,
        receiptSha256: '1c185b9f00112233445566778899aabbccddeeff00112233445566778899aabb',
        memoTxSignature: null,
        status: 'LOCKED',
        grade4h: null,
        grade24h: null,
      },
    ],
  };
}

describe('LiveSellCheckHero (Calm Solana Trading Instrument)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders plain-English action, 3-slot money readout, collapsed More Details drawer, entry plan, 2x2 market grid, and interactive target rail', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(buildMockAudit()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    expect(screen.getByTestId('sell-check-loading')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    expect(
      screen.getByRole('heading', { name: 'Should you sell now or wait?' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Sell some');
    expect(screen.queryByTestId('exit-verdict-badge')).not.toBeInTheDocument();

    // Clean 3-slot money readout (5%-floored probabilities on consumer screen)
    const metricsBar = screen.getByTestId('key-metrics-bar');
    expect(metricsBar).toHaveTextContent('Chance of 5%+ dip (24h)');
    expect(metricsBar).toHaveTextContent('65%');
    expect(metricsBar).toHaveTextContent('20% chance of 5%+ rise');
    expect(metricsBar).toHaveTextContent('Sell target / Safety floor');
    expect(metricsBar).toHaveTextContent('Target $127.87');
    expect(metricsBar).toHaveTextContent('Floor $111.30');
    expect(metricsBar).toHaveTextContent('Cash out $1,000');
    expect(screen.getByTestId('hero-receive-1k')).toHaveTextContent('$994');

    expect(screen.getByTestId('ensemble-plain-summary')).toHaveTextContent(
      /Higher chance of a dip — consider selling some\./i,
    );

    // Single More Details drawer starts collapsed
    const moreDetailsToggle = screen.getByTestId('more-details-drawer-toggle');
    expect(moreDetailsToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('position-plan-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('market-data-grid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('model-breakdown')).not.toBeInTheDocument();

    // Chart zones
    expect(screen.getByTestId('tp-zone-rect')).toBeInTheDocument();
    expect(screen.getByTestId('sl-zone-rect')).toBeInTheDocument();
    expect(screen.queryByTestId('range-gauge-legend')).not.toBeInTheDocument();
    expect(screen.queryByTestId('range-live-pulse')).not.toBeInTheDocument();

    // Expand More Details drawer
    fireEvent.click(moreDetailsToggle);
    expect(moreDetailsToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('position-plan-card')).toBeInTheDocument();

    // Clean Entry presets (-20%, Even, +50%, 2x, Custom)
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('+100.00% (2x)');
    expect(screen.getByTestId('position-plan-sell-pct')).toHaveTextContent('Sell 50%');

    fireEvent.click(screen.getByRole('button', { name: '-20%' }));
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('-20.00% (-20%)');

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const customInput = screen.getByTestId('custom-entry-input');
    fireEvent.change(customInput, { target: { value: '100' } });
    expect(screen.getByTestId('position-plan-pnl')).toHaveTextContent('+18.40% (Custom)');

    expect(screen.getByTestId('market-tile-receive')).toBeInTheDocument();
    expect(screen.getByTestId('market-tile-safety')).toBeInTheDocument();
    expect(screen.getByTestId('market-tile-flow')).toBeInTheDocument();
    expect(screen.getByTestId('market-tile-analogs')).toBeInTheDocument();
    expect(screen.queryByTestId('model-breakdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('judge-drawer-toggle')).not.toBeInTheDocument();

    // Expand Technical details inside More Details for exact probabilities and model breakdown
    const technicalToggle = screen.getByTestId('technical-details-toggle');
    expect(technicalToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(technicalToggle);
    expect(technicalToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('4h 3%+ Dip: 42.5%');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('12h 4%+ Dip: 58.1%');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('3/3 agree');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('68.4%');
    expect(screen.getByTestId('model-breakdown')).toHaveTextContent('24.2%');

    // Target presets & keyboard/pointer drag (slider aria-valuetext + chart aria-label)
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

    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });

  it('shows a clean retry state without fabricating prices when the live proxy fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Upstream error', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildMockAudit()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Network temporarily unavailable',
      );
    });
    expect(screen.queryByTestId('live-spot-price')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry live quote/i }));

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
  });

  it('shows retry alert when API returns HTTP 200 without a live spot price', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildMockAudit({
            found: false,
            pooled: false,
            token: null,
            primaryPool: null,
            ohlcvHourly: { available: false, candles: [] },
            ensembleForecast: undefined,
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Not tradable right now');
    });
    expect(screen.getByRole('button', { name: /Retry live quote/i })).toBeInTheDocument();
  });

  it('formats ultra-low-priced tokens without scientific notation and sets non-zero ARIA slider bounds', async () => {
    expect(formatUsd(0.00000187464)).toBe('$0.000001875');
    expect(formatUsd(0.000000874)).toBe('$0.0000008740');

    const bonkCandles = Array.from({ length: 24 }, (_, idx) => {
      const close = 0.0000018 + idx * 0.000000004;
      return {
        timestamp: 1_760_000_000 + idx * 3600,
        open: close,
        high: close * 1.02,
        low: close * 0.98,
        close,
        volume: 50_000,
      };
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildMockAudit({
            mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
            token: {
              name: 'Bonk',
              symbol: 'BONK',
              decimals: 5,
              imageUrl: null,
              priceUsd: 0.00000187464,
              fdvUsd: 100_000_000,
              marketCapUsd: 100_000_000,
              volume24hUsd: 20_000_000,
              priceChange24hPct: -2.83,
              coingeckoCoinId: 'bonk',
            },
            primaryPool: {
              address: 'pool-bonk-usdc',
              name: 'BONK / USDC',
              dexId: 'raydium',
              reserveUsd: 12_000_000,
              volume24hUsd: 18_000_000,
              priceUsd: 0.00000187464,
              priceChange24hPct: -2.83,
            },
            ohlcvHourly: { available: true, candles: bonkCandles },
            ensembleForecast: undefined,
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.000001875');
    });

    const slider = screen.getByRole('slider', { name: /Sell target price for BONK/i });
    expect(Number(slider.getAttribute('aria-valuemin'))).toBeGreaterThan(0);
    expect(Number(slider.getAttribute('aria-valuemax'))).toBeGreaterThan(
      Number(slider.getAttribute('aria-valuemin')),
    );
    const pillRect = slider.querySelector('rect');
    expect(Number(pillRect?.getAttribute('width'))).toBeGreaterThan(200);
  });

  it('loads any pasted Solana mint or Pump.fun URL immediately via /api/token/<mint>/audit', async () => {
    const customMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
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

    const input = screen.getByTestId('mint-search-input');
    fireEvent.change(input, { target: { value: `https://pump.fun/coin/${customMint}` } });

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.4250');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/token/${customMint}/audit`,
      expect.any(Object),
    );
  });

  it('searches Solana tickers via /api/tokens/search and loads selected token audit', async () => {
    const searchMint = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/tokens/search?q=wif')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: 'wif',
              items: [
                {
                  mint: searchMint,
                  symbol: 'WIF',
                  name: 'dogwifhat',
                  priceUsd: 1.92,
                  liquidityUsd: 18_500_000,
                },
              ],
              updatedAt: '2026-12-10T06:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url.includes(`/api/token/${searchMint}/audit`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify(
              buildMockAudit({
                mint: searchMint,
                token: {
                  name: 'dogwifhat',
                  symbol: 'WIF',
                  decimals: 6,
                  imageUrl: null,
                  priceUsd: 1.92,
                  fdvUsd: 1_920_000_000,
                  marketCapUsd: 1_920_000_000,
                  volume24hUsd: 210_000_000,
                  priceChange24hPct: 6.5,
                  coingeckoCoinId: 'dogwifcoin',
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

    const input = screen.getByTestId('mint-search-input');
    fireEvent.change(input, { target: { value: 'wif' } });

    await waitFor(() => {
      expect(screen.getByTestId('mint-search-results')).toHaveTextContent('dogwifhat');
    });

    fireEvent.click(within(screen.getByTestId('mint-search-results')).getByRole('option'));

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$1.92');
    });
  });

  it('shows honest analog baseline for low-sample coins and graceful flow fallback without rate-limited copy', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildMockAudit({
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
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    fireEvent.click(screen.getByTestId('more-details-drawer-toggle'));

    const analogsTile = screen.getByTestId('market-tile-analogs');
    expect(analogsTile).toHaveTextContent('Similar Setups');
    expect(analogsTile).toHaveTextContent('50 matches');

    const flowTile = screen.getByTestId('market-tile-flow');
    expect(flowTile).toHaveTextContent('24h Vol $2.40B');
    expect(screen.queryByTestId('paid-boost-badge')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/rate-limited/i);
  });

  it('switches position size ($1k/$5k/$25k), computes plain-English starting-cash plan + price impact notice, and copies share link', async () => {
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

    fireEvent.click(screen.getByTestId('more-details-drawer-toggle'));
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    const ladderCard = screen.getByTestId('exit-ladder-card');
    expect(ladderCard).toHaveTextContent('Get your starting cash back');
    expect(screen.getByTestId('house-money-callout')).toHaveTextContent(
      /Get your starting cash back: Sell/i,
    );

    const tranches = screen.getByTestId('exit-ladder-tranches');
    expect(within(tranches).getByTestId('ladder-tranche-now')).toHaveTextContent('Now');
    expect(within(tranches).getByTestId('ladder-tranche-target_1')).toHaveTextContent('Target 1');
    expect(within(tranches).getByTestId('ladder-tranche-target_2')).toHaveTextContent('Target 2');

    expect(screen.queryByTestId('clip-split-callout')).not.toBeInTheDocument();
    const customAmountInput = screen.getByTestId('hero-custom-amount-input');
    fireEvent.change(customAmountInput, { target: { value: '5000' } });
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Cost to sell a lot/i);
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Large sale moves price/i);

    fireEvent.change(customAmountInput, { target: { value: '25000' } });
    expect(screen.getByTestId('clip-split-callout')).toHaveTextContent(/Large sale moves price/i);

    const shareBtn = screen.getByTestId('copy-exit-blink-btn');
    fireEvent.click(shareBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        buildShareMintUrl('So11111111111111111111111111111111111111112'),
      );
    });
    expect(screen.queryByTestId('copy-solana-blink-btn')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('technical-details-toggle'));
    const solanaBlinkBtn = screen.getByTestId('copy-solana-blink-btn');
    fireEvent.click(solanaBlinkBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        buildExitBlinkUrl('So11111111111111111111111111111111111111112'),
      );
    });
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });
});

function buildMockTriageResponse(
  overrides: Partial<WalletTriageResponse> = {},
): WalletTriageResponse {
  const holdings: PortfolioTriageHolding[] = [
    {
      mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      symbol: 'BONK',
      name: 'Bonk',
      imageUrl: null,
      amount: 100_000_000,
      priceUsd: 0.00002,
      valueUsd: 2000,
      estimatedNetExitUsd: 1960,
      exitSlippagePct: 2.0,
      urgency: 'HOLD',
      urgencyScore: 12,
      suggestedSellPct: 0,
      action: 'HOLD',
      actionLabel: 'Hold',
      dropProb4hPct: 18.0,
      dropProb24hPct: 28.0,
      upsideProb24hPct: 62.0,
      safetyCapApplied: false,
      riskScore: 15,
      tp1Usd: 0.000023,
      slUsd: 0.000018,
      reason: 'Low near-term drop risk with healthy exit liquidity.',
      auditAvailable: true,
      blinkUrl: '/api/actions/sell/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    },
    {
      mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      symbol: 'WIF',
      name: 'dogwifhat',
      imageUrl: null,
      amount: 1200,
      priceUsd: 1.5,
      valueUsd: 1800,
      estimatedNetExitUsd: 1710,
      exitSlippagePct: 5.0,
      urgency: 'TRIM_PROFIT',
      urgencyScore: 68,
      suggestedSellPct: 50,
      action: 'TAKE_PROFIT',
      actionLabel: 'Take Profit',
      dropProb4hPct: 41.0,
      dropProb24hPct: 68.0,
      upsideProb24hPct: 24.0,
      safetyCapApplied: false,
      riskScore: 42,
      tp1Usd: 1.65,
      slUsd: 1.38,
      reason: '24h drop risk 68% · 5.0% exit slippage',
      auditAvailable: true,
      blinkUrl: '/api/actions/sell/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    },
    {
      mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
      symbol: 'POPCAT',
      name: 'Popcat',
      imageUrl: null,
      amount: 3000,
      priceUsd: 0.5,
      valueUsd: 1500,
      estimatedNetExitUsd: 1320,
      exitSlippagePct: 12.0,
      urgency: 'EXIT_NOW',
      urgencyScore: 94,
      suggestedSellPct: 100,
      action: 'STOP_LOSS_RISK',
      actionLabel: 'Exit Risk',
      dropProb4hPct: 62.0,
      dropProb24hPct: 77.0,
      upsideProb24hPct: 14.0,
      safetyCapApplied: true,
      riskScore: 79,
      tp1Usd: 0.54,
      slUsd: 0.45,
      reason: '4h drop risk 62% · 12.0% exit slippage',
      auditAvailable: true,
      blinkUrl: '/api/actions/sell/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    },
    {
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      symbol: 'JUP',
      name: 'Jupiter',
      imageUrl: null,
      amount: 1000,
      priceUsd: 0.9,
      valueUsd: 900,
      estimatedNetExitUsd: 891,
      exitSlippagePct: 1.0,
      urgency: 'TRIM_PROFIT',
      urgencyScore: 58,
      suggestedSellPct: 25,
      action: 'SCALE_OUT',
      actionLabel: 'Trim',
      dropProb4hPct: 38.0,
      dropProb24hPct: 56.0,
      upsideProb24hPct: 36.0,
      safetyCapApplied: false,
      riskScore: 22,
      tp1Usd: 0.98,
      slUsd: 0.84,
      reason: '24h drop risk 56%',
      auditAvailable: true,
      blinkUrl: '/api/actions/sell/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    },
  ];

  return {
    walletAddress: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
    resolvedFromSkr: 'toly.skr',
    totalValueUsd: 6200,
    atRiskValueUsd: 4200,
    estimatedTotalNetExitUsd: 5881,
    urgentCount: 3,
    headline: '3 positions flagged for exit or trim ($4,200 at risk) — POPCAT is highest urgency.',
    holdings,
    warnings: [],
    updatedAt: '2026-12-10T16:00:00.000Z',
    cached: false,
    ...overrides,
  };
}

describe('PortfolioTriageSection (Wallet & .skr Portfolio Radar)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scans a .skr domain or wallet preset, ranks Exit Risk -> Take Profit -> Trim -> Hold, copies Blink, and selects mint for Hero', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(buildMockTriageResponse()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const onSelectMint = vi.fn();

    render(<PortfolioTriageSection onSelectMint={onSelectMint} />);

    expect(screen.getByTestId('portfolio-empty-prompt')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('portfolio-preset-toly-pub'));

    await waitFor(() => {
      expect(screen.getByTestId('triage-total-value')).toHaveTextContent('$6,200.00');
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/wallet/86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY/triage',
      expect.any(Object),
    );
    expect(screen.getByTestId('triage-at-risk-value')).toHaveTextContent('$4,200.00');
    expect(screen.getByTestId('triage-net-exit-value')).toHaveTextContent('$5,881.00');
    expect(screen.getByTestId('triage-positions-count')).toHaveTextContent('4');
    expect(screen.getByTestId('triage-urgent-count')).toHaveTextContent('3');

    // Verify ranking order: POPCAT (Exit Risk) -> WIF (Take Profit) -> JUP (Trim) -> BONK (Hold)
    const list = screen.getByTestId('triage-holdings-list');
    const articles = within(list).getAllByRole('article');
    expect(articles.map((el) => el.getAttribute('data-testid'))).toEqual([
      'triage-holding-POPCAT',
      'triage-holding-WIF',
      'triage-holding-JUP',
      'triage-holding-BONK',
    ]);
    expect(screen.getByTestId('triage-urgency-POPCAT')).toHaveTextContent('Sell now');
    expect(screen.getByTestId('triage-urgency-WIF')).toHaveTextContent('Sell some');
    expect(screen.getByTestId('triage-urgency-JUP')).toHaveTextContent('Sell some');
    expect(screen.getByTestId('triage-urgency-BONK')).toHaveTextContent('Hold');

    // Click Copy Blink on POPCAT
    fireEvent.click(screen.getByTestId('triage-copy-blink-POPCAT'));
    await waitFor(() => {
      expect(screen.getByTestId('triage-copy-blink-POPCAT')).toHaveAttribute(
        'aria-label',
        'Copied share link',
      );
    });
    expect(writeText).toHaveBeenCalledWith(
      buildShareMintUrl('7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr'),
    );

    // Click POPCAT to jump into Hero Forecast Chart (with holding USD value)
    fireEvent.click(within(screen.getByTestId('triage-holding-POPCAT')).getByRole('button', { name: 'POPCAT' }));
    expect(onSelectMint).toHaveBeenCalledWith('7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', 1500);

    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });

  it('validates invalid wallet input and recovers cleanly on offline error + retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'RPC timeout' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildMockTriageResponse({ holdings: [], totalValueUsd: 0, atRiskValueUsd: 0, estimatedTotalNetExitUsd: 0, urgentCount: 0, headline: 'No non-stable token positions above $5 found in this wallet.' })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<PortfolioTriageSection />);

    const input = screen.getByTestId('portfolio-wallet-input');
    fireEvent.change(input, { target: { value: 'not-a-wallet' } });
    fireEvent.click(screen.getByTestId('portfolio-scan-submit'));

    expect(screen.getByRole('alert')).toHaveTextContent(/valid Solana wallet address or wallet name/i);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY' } });
    fireEvent.click(screen.getByTestId('portfolio-scan-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('portfolio-triage-error')).toHaveTextContent(/RPC timeout/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry check/i }));

    await waitFor(() => {
      expect(screen.getByTestId('triage-positions-count')).toHaveTextContent('0');
    });
  });
});

describe('Exit Ladder & Triage deterministic helpers', () => {
  it('interpolates Jupiter slippage, triggers liquidity-impact notice, validates wallets/.skr, and builds Blink URLs', () => {
    const mockAudit = buildMockAudit({
      exitReality: {
        available: true,
        tradeSizeUsd: 1000,
        exit1kUsd: 990,
        exitSlippagePct: 1.0,
        exitLossUsd: 10,
        priceImpactPct: 0.2,
        exit1kSlippagePct: 1.0,
        exit5kUsd: 4750,
        exit5kSlippagePct: 5.0,
        exit25kUsd: 21000,
        exit25kSlippagePct: 16.0,
        liquidityCliffRatio: 5.0,
      },
    });

    expect(interpolateExitSlippagePct(1000, mockAudit.exitReality)).toBe(1.0);
    expect(interpolateExitSlippagePct(3000, mockAudit.exitReality)).toBe(3.0);
    expect(interpolateExitSlippagePct(5000, mockAudit.exitReality)).toBe(5.0);

    const plan = computeExitLadderPlan({
      currentPriceUsd: 2.0,
      entryPriceUsd: 1.0,
      positionUsd: 5000,
      forecast: mockAudit.ensembleForecast,
      exitReality: mockAudit.exitReality,
    });

    expect(plan.available).toBe(true);
    expect(plan.initialsRecoverySellPct).toBeGreaterThan(50);
    expect(plan.initialsRecoverySellPct).toBeLessThan(55);
    expect(plan.roundTripWarning).toMatch(/get your starting cash back/i);
    expect(plan.clipSplit).not.toBeNull();
    expect(plan.clipSplit?.recommendedClips).toBe(5);
    expect(plan.clipSplit?.estimatedSlippageSavedUsd).toBe(0);
    expect(plan.clipSplit?.clipAdvice).toMatch(/Large sale moves price/i);

    expect(isValidWalletOrSkrInput('toly.skr')).toBe(true);
    expect(isValidWalletOrSkrInput('86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY')).toBe(true);
    expect(isValidWalletOrSkrInput('bad..skr')).toBe(false);
    expect(buildExitBlinkUrl('So11111111111111111111111111111111111111112')).toMatch(
      /\/api\/actions\/sell\/So11111111111111111111111111111111111111112$/,
    );

    const sorted = sortTriageHoldings(buildMockTriageResponse().holdings);
    expect(sorted.map((h) => h.symbol)).toEqual(['POPCAT', 'WIF', 'JUP', 'BONK']);
  });
});

describe('LiveTrackRecordSection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches live prediction track record, separates 24h vs 4h accuracy, filters Graded vs Pending, expands Verify receipt, and notifies onSelectMint', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(buildMockTrackRecord()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const onSelectMint = vi.fn();

    render(<LiveTrackRecordSection onSelectMint={onSelectMint} />);

    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h')).toHaveTextContent(
        'Not enough calls yet',
      );
    });
    expect(screen.getByTestId('track-record-accuracy-24h-n')).toHaveTextContent(/\/1 right$/);

    expect(screen.getByTestId('track-record-accuracy-4h')).toHaveTextContent(
      'Not enough calls yet',
    );
    expect(screen.getByTestId('track-record-accuracy-4h-n')).toHaveTextContent(/\/2 right$/);
    expect(screen.getByTestId('track-record-graded-count')).toHaveTextContent('1');
    expect(screen.getByTestId('track-record-active-count')).toHaveTextContent('1');
    expect(screen.getByTestId('track-record-total-count')).toHaveTextContent('3');
    expect(screen.getByTestId('track-record-kpi-strip')).not.toHaveTextContent('100.0%');

    const jupCard = screen.getByTestId('track-entry-JUP');
    expect(jupCard).toHaveTextContent('Sell some');
    expect(jupCard).toHaveTextContent('Warned of drop → fell 4.7% (Right)');
    expect(screen.queryByTestId('verify-receipt-panel-entry-jup-1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('verify-receipt-toggle-entry-jup-1'));
    expect(screen.getByTestId('verify-receipt-panel-entry-jup-1')).toHaveTextContent(
      'd5d66f2ca1b2c3d4e5f678901234567890abcdef1234567890abcdef12345678',
    );
    expect(within(jupCard).getByRole('link', { name: /Solscan/i })).toHaveAttribute(
      'href',
      'https://solscan.io/tx/5xMemoSigExampleForJup111111111111111111111111111',
    );

    // Filter Graded
    fireEvent.click(screen.getByRole('button', { name: 'Graded' }));
    expect(screen.getByTestId('track-entry-JUP')).toBeInTheDocument();
    expect(screen.queryByTestId('track-entry-BONK')).not.toBeInTheDocument();

    // Filter Pending
    fireEvent.click(screen.getByRole('button', { name: 'Pending' }));
    expect(screen.queryByTestId('track-entry-JUP')).not.toBeInTheDocument();
    expect(screen.getByTestId('track-entry-BONK')).toHaveTextContent('Tracking…');

    // Back to All & click JUP to load into Hero
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(within(screen.getByTestId('track-entry-JUP')).getByRole('button', { name: 'JUP' }));
    expect(onSelectMint).toHaveBeenCalledWith('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
  });
});

describe('DeviceScreenshotFrame', () => {
  it('renders the miniature UI preview when screenshot PNG fails to load', () => {
    render(
      <DeviceScreenshotFrame
        screen="sellCheck"
        alt="Sell Check preview"
        srcOverride="/media/missing-screenshot.png"
      />,
    );

    const img = screen.getByAltText('Sell Check preview');
    fireEvent.error(img);

    expect(screen.getByTestId('device-fallback-sellCheck')).toBeInTheDocument();
    expect(screen.queryByAltText('Sell Check preview')).not.toBeInTheDocument();
    expect(screen.getByText(/Pre-Trade Guard/i)).toBeInTheDocument();
  });

  it('displays the real PNG screenshot once loaded with valid dimensions', () => {
    render(
      <DeviceScreenshotFrame
        screen="widgetAlarms"
        alt="Widget Alarms screenshot"
        srcOverride="/media/04-widget-alarms.png"
      />,
    );

    const img = screen.getByAltText('Widget Alarms screenshot') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', { value: 1080, configurable: true });
    fireEvent.load(img);

    expect(screen.queryByTestId('device-fallback-widgetAlarms')).not.toBeInTheDocument();
    expect(screen.getByAltText('Widget Alarms screenshot')).toBeVisible();
  });
});

describe('App routing, Check a Wallet holding pass-through, click-to-load track record, legal pages, CoinGecko attribution, and zero AI-slop', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/predictions/track-record')) {
          return Promise.resolve(
            new Response(JSON.stringify(buildMockTrackRecord()), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        if (url.includes('/api/wallet/')) {
          return Promise.resolve(
            new Response(JSON.stringify(buildMockTriageResponse()), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        if (url.includes('/api/token/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr/audit')) {
          return Promise.resolve(
            new Response(
              JSON.stringify(
                buildMockAudit({
                  mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
                  token: {
                    name: 'Popcat',
                    symbol: 'POPCAT',
                    decimals: 9,
                    imageUrl: null,
                    priceUsd: 0.5,
                    fdvUsd: 490_000_000,
                    marketCapUsd: 490_000_000,
                    volume24hUsd: 45_000_000,
                    priceChange24hPct: 4.1,
                    coingeckoCoinId: 'popcat',
                  },
                }),
              ),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        if (url.includes('/api/token/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN/audit')) {
          return Promise.resolve(
            new Response(
              JSON.stringify(
                buildMockAudit({
                  mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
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
        }
        if (url.includes('/api/token/')) {
          return Promise.resolve(
            new Response(JSON.stringify(buildMockAudit()), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(new Response('', { status: 404 }));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('removes ProductWalkthrough, passes holding USD from Check a Wallet with single scroll, loads Track Record into Hero, verifies CoinGecko links, and routes cleanly', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
    await waitFor(() => {
      expect(screen.getByTestId('track-entry-JUP')).toBeInTheDocument();
    });

    // ProductWalkthrough mockups and TopNav proof/APK 404s are absent
    expect(screen.queryByTestId('v5-preview-label-forecast')).not.toBeInTheDocument();
    expect(screen.queryByText('Illustrative UI Preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Download APK/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'GitHub' })).not.toBeInTheDocument();

    // Verify zero banned AI-slop phrases across the entire rendered landing page
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);

    // Check a Wallet -> Click POPCAT coin title ($1,500) -> passes holding USD into Hero & scrolls ONLY ONCE
    fireEvent.click(screen.getByTestId('portfolio-preset-toly-pub'));
    await waitFor(() => {
      expect(screen.getByTestId('triage-holding-POPCAT')).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId('triage-holding-POPCAT')).getByRole('link', { name: 'Sell ↗' }),
    ).toHaveAttribute(
      'href',
      'https://jup.ag/swap/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr-EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    );
    scrollIntoViewMock.mockClear();
    fireEvent.click(
      within(screen.getByTestId('triage-holding-POPCAT')).getByRole('button', { name: 'POPCAT' }),
    );
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?mint=7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr');
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.5000');
    });
    expect(screen.getByTestId('hero-amount-holding')).toHaveTextContent('$1,500');

    // Click JUP inside Track Record -> loads JUP into Hero, clears holding pill, and scrolls ONLY ONCE
    scrollIntoViewMock.mockClear();
    fireEvent.click(within(screen.getByTestId('track-entry-JUP')).getByRole('button', { name: 'JUP' }));
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.8500');
    });
    expect(screen.queryByTestId('hero-amount-holding')).not.toBeInTheDocument();

    // CoinGecko attribution links across Hero, Track Record, and Footer
    const cgLinks = screen.getAllByRole('link', { name: 'Data powered by CoinGecko' });
    expect(cgLinks).toHaveLength(3);
    for (const link of cgLinks) {
      expect(link).toHaveAttribute('href', COINGECKO_API_URL);
    }

    // Navigate to /privacy (clean path without ?mint=)
    fireEvent.click(screen.getByRole('link', { name: 'Privacy' }));
    expect(window.location.pathname).toBe('/privacy');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();

    // Navigate to /terms (clean path without ?mint=)
    fireEvent.click(screen.getByRole('link', { name: 'Terms' }));
    expect(window.location.pathname).toBe('/terms');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('heading', { name: 'Terms of Use' })).toBeInTheDocument();

    // Return home
    fireEvent.click(screen.getByRole('button', { name: /Back to Hindsight/i }));
    expect(window.location.pathname).toBe('/');
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });
  });

  it('hydrates selectedMint from ?mint= query param on mount and updates on popstate', async () => {
    const jupMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
    const popcatMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
    window.history.pushState({}, '', `/?mint=${jupMint}`);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.8500');
    });
    expect(screen.getByRole('tab', { name: 'JUP' })).toHaveAttribute('aria-selected', 'true');

    // Simulate browser back/forward navigation to another ?mint=
    window.history.pushState({}, '', `/?mint=${popcatMint}`);
    fireEvent(window, new PopStateEvent('popstate'));

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.5000');
    });
    expect(screen.getByRole('tab', { name: 'POPCAT' })).toHaveAttribute('aria-selected', 'true');
  });

  it('scrolls to a landing section hash from /privacy without snapping back to top', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo');
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('link', { name: 'Privacy' }));
    expect(window.location.pathname).toBe('/privacy');

    scrollToSpy.mockClear();
    scrollIntoViewMock.mockClear();

    fireEvent.click(screen.getByRole('link', { name: 'Track Record' }));
    expect(window.location.pathname).toBe('/');
    expect(window.location.hash).toBe('#track-record');
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });
  });
});

describe('ArchitectureProofStrip collapsed Judges drawer, out-of-sample metrics & live endpoint inspector', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps metrics and inspector collapsed by default and reveals pipeline, metrics, and JSON inspector on toggle', async () => {
    const healthPayload = {
      ok: true,
      service: 'tapcheck-proxy',
      coingeckoMode: 'pro_analyst',
      kvBound: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(healthPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    render(<ArchitectureProofStrip />);

    const judgeToggle = screen.getByTestId('judge-proof-drawer-toggle');
    expect(judgeToggle).toHaveTextContent('Verify Data & Model (For Judges)');
    expect(judgeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('backtest-metrics-strip')).not.toBeInTheDocument();

    fireEvent.click(judgeToggle);
    expect(judgeToggle).toHaveAttribute('aria-expanded', 'true');

    const strip = screen.getByTestId('backtest-metrics-strip');
    expect(strip).toHaveTextContent('0.7781');
    expect(strip).toHaveTextContent('0.7855');
    expect(strip).toHaveTextContent('65.96%');
    expect(strip).toHaveTextContent('+0.21%');

    const pipeline = screen.getByTestId('model-pipeline-flow');
    expect(pipeline).toHaveTextContent('1. Market Inputs');
    expect(pipeline).toHaveTextContent('2. Risk & Price Model');
    expect(pipeline).toHaveTextContent('3. Actionable Exit Plan');
    expect(pipeline).toHaveTextContent(/1D-CNN/i);
    expect(pipeline).toHaveTextContent(/LightGBM/i);
    expect(pipeline).toHaveTextContent(/Historical Analogs/i);
    expect(pipeline).toHaveTextContent(/Top-100/i);
    expect(screen.getByTestId('architecture-dataset-summary')).toHaveTextContent(/Nov 27 – Dec 9/);
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);

    fireEvent.click(screen.getByRole('button', { name: 'GET /health' }));

    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"pro_analyst"');
    });
    expect(screen.getByRole('link', { name: /Open Raw JSON/i })).toHaveAttribute('href', '/health');
  });

  it('ignores stale out-of-order responses when switching endpoints rapidly', async () => {
    let resolveSlow!: (value: Response) => void;
    const slowPromise = new Promise<Response>((resolve) => {
      resolveSlow = resolve;
    });

    const fetchMock = vi.fn().mockImplementation((url: RequestInfo | URL) => {
      if (String(url).includes('/api/predictions/track-record')) {
        return slowPromise;
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, endpoint: 'health' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<ArchitectureProofStrip />);

    fireEvent.click(screen.getByTestId('judge-proof-drawer-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'GET /api/predictions/track-record' }));
    fireEvent.click(screen.getByRole('button', { name: 'GET /health' }));

    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"endpoint": "health"');
    });

    resolveSlow(
      new Response(JSON.stringify({ stale: 'track-record-should-not-win' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"endpoint": "health"');
    expect(screen.getByTestId('endpoint-inspector-panel')).not.toHaveTextContent(
      'track-record-should-not-win',
    );
  });

  it('hydrates live metrics from GET /api/model/metrics and exposes it in the endpoint inspector', async () => {
    const liveMetrics = {
      version: '5.1.0',
      trainedAt: '2026-12-10T05:00:00.000Z',
      datasetStats: {
        poolsCount: 142,
        samplesTotal: 84210,
        trainCount: 59000,
        valCount: 12000,
        testCount: 11200,
        purgeGapHours: 24,
      },
      testMetrics: {
        auc: {
          drop4h: { cnn: 0.76, lgbm: 0.78, analog: 0.69, ensemble: 0.7842 },
          drop12h: { cnn: 0.7, lgbm: 0.72, analog: 0.65, ensemble: 0.715 },
          drop24h: { cnn: 0.67, lgbm: 0.71, analog: 0.61, ensemble: 0.7085 },
          upside24h: { cnn: 0.75, lgbm: 0.7, analog: 0.65, ensemble: 0.7391 },
        },
        brierUncalibrated: 0.161,
        brierCalibrated: 0.1542,
        eceUncalibrated: 0.132,
        eceCalibrated: 0.0891,
        baseDrop24hPct: 18.41,
        highConviction3of3Count: 512,
        highConviction3of3PrecisionPct: 68.75,
        pnlBacktest: {
          testStates: 11200,
          ensembleExitThreshold: 0.68,
          buyAndHold: {
            meanReturn24hPct: 1.2863,
            stdReturn24hPct: 8.9,
            riskAdjRatio: 0.144,
            p10Return24hPct: -4.6,
            severeLoss5PctRate: 9.1,
            exitRatePct: 0,
          },
          rsiBaseline: {
            meanReturn24hPct: 1.403,
            stdReturn24hPct: 8.5,
            riskAdjRatio: 0.165,
            p10Return24hPct: -4.2,
            severeLoss5PctRate: 7.6,
            exitRatePct: 4.05,
          },
          ensembleExit: {
            meanReturn24hPct: 1.624,
            stdReturn24hPct: 8.1,
            riskAdjRatio: 0.2005,
            p10Return24hPct: -3.9,
            severeLoss5PctRate: 6.4,
            exitRatePct: 3.5,
          },
        },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        if (String(input).includes('/api/model/metrics')) {
          return Promise.resolve(
            new Response(JSON.stringify(liveMetrics), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(new Response('', { status: 404 }));
      }),
    );

    render(<ArchitectureProofStrip />);
    fireEvent.click(screen.getByTestId('judge-proof-drawer-toggle'));

    await waitFor(() => {
      expect(screen.getByTestId('backtest-metrics-strip')).toHaveTextContent('0.7842');
    });

    const strip = screen.getByTestId('backtest-metrics-strip');
    expect(strip).toHaveTextContent('0.7085');
    expect(strip).toHaveTextContent('0.7391');
    expect(strip).toHaveTextContent('68.75%');
    expect(strip).toHaveTextContent('Calibrated Brier 0.1542 · ECE 0.0891');
    expect(strip).toHaveTextContent('+1.62%');
    expect(strip).toHaveTextContent('+1.6240% ensemble vs +1.2863% Buy & Hold & +1.4030% RSI(14)');
    expect(screen.getByTestId('architecture-dataset-summary')).toHaveTextContent(
      '142 real Solana pools and 84,210 hourly market states',
    );
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);

    fireEvent.click(screen.getByRole('button', { name: 'GET /api/model/metrics' }));
    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"version": "5.1.0"');
    });
  });

  it('gracefully keeps baseline metrics when /api/model/metrics returns 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('Not found', { status: 404 })),
    );

    render(<ArchitectureProofStrip />);
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.click(screen.getByTestId('judge-proof-drawer-toggle'));

    const strip = screen.getByTestId('backtest-metrics-strip');
    expect(strip).toHaveTextContent('0.7781');
    expect(strip).toHaveTextContent('0.7855');
    expect(strip).toHaveTextContent('65.96%');
    expect(strip).toHaveTextContent('+0.21%');
  });
});

describe('Cloudflare Workers same-origin proxy (worker/index.ts)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('forwards /health and /api/* to UPSTREAM_API_URL and serves static assets for SPA routes', async () => {
    const upstreamFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', upstreamFetch);

    const assetsFetch = vi.fn().mockResolvedValue(new Response('<html>SPA</html>', { status: 200 }));
    const env = {
      ASSETS: { fetch: assetsFetch },
      UPSTREAM_API_URL: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
    };

    const apiRes = await workerEntry.fetch(
      new Request('https://hindsight.app/api/predictions/track-record'),
      env,
    );
    expect(apiRes.status).toBe(200);
    expect(apiRes.headers.get('x-hindsight-proxy')).toBe('same-origin');
    expect(upstreamFetch).toHaveBeenCalledWith(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(assetsFetch).not.toHaveBeenCalled();

    const spaRes = await workerEntry.fetch(new Request('https://hindsight.app/privacy'), env);
    expect(spaRes.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
  });

  it('returns HTTP 502 JSON error when upstream API is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const assetsFetch = vi.fn();
    const env = {
      ASSETS: { fetch: assetsFetch },
      UPSTREAM_API_URL: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
    };

    const res = await workerEntry.fetch(new Request('https://hindsight.app/health'), env);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('prefers the UPSTREAM_API Cloudflare Service Binding when configured', async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal('fetch', globalFetch);

    const serviceFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, service: 'tapcheck-proxy' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const assetsFetch = vi.fn();
    const env = {
      ASSETS: { fetch: assetsFetch },
      UPSTREAM_API: { fetch: serviceFetch },
      UPSTREAM_API_URL: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
    };

    const res = await workerEntry.fetch(
      new Request('https://hindsight.tapcheck-proxy.workers.dev/health'),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-hindsight-proxy')).toBe('same-origin');
    expect(serviceFetch).toHaveBeenCalledTimes(1);
    const forwardedReq = serviceFetch.mock.calls[0][0] as Request;
    expect(forwardedReq).toBeInstanceOf(Request);
    expect(forwardedReq.url).toBe('https://tapcheck-proxy.tapcheck-proxy.workers.dev/health');
    expect(globalFetch).not.toHaveBeenCalled();
    expect(assetsFetch).not.toHaveBeenCalled();
  });
});
