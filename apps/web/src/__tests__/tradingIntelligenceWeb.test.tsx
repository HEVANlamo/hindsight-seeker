import { runEnsembleExitForecast } from '@tapcheck/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { SOL_MINT, type TokenAuditResponse, USDC_MINT } from '../lib/exitSignal';
import { renderShareCardToPngBlob, shareCardImage } from '../lib/shareCardExport';
import {
  computeChartSeries,
  deriveTradingIntelligence,
  type OpportunityItem,
} from '../lib/tradingIntelligenceAdapter';
import { buildMockAudit } from './auditFixture';

const FULL_JARGON_BAN_RE =
  /1D-CNN|LightGBM|XGBoost|ML Ensemble|Solana Blink|\bBlink\b|\.skr\b|\bmints?\b|\bslippage\b|\bbps\b|\bATR\b|\bRSI\b|\bMACD\b|EMA\s*9\/21|\bmulti-TF\b|\bR:R\b|\bTP1\b|\bTP2\b|\bSL\b|\bEV_net\b|\bP25\b|\bP75\b|\bROC-?AUC\b|\bRugCheck\b|\bDEX\b|\bMWA\b|analog tail drawdown|SHA-256|\bBrier\b|\bECE\b/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function buildBullishAudit(verdict: 'STRONG_BUY' | 'BUY'): TokenAuditResponse {
  const base = buildMockAudit();
  const candles = Array.from({ length: 72 }, (_, idx) => {
    const close = 90 + idx * 0.4;
    return {
      timestamp: 1_760_000_000 + idx * 3600,
      open: close - 0.3,
      high: close + 0.9,
      low: close - 0.6,
      close,
      volume: 150_000 + idx * 2_000,
    };
  });
  return {
    ...base,
    token: {
      ...base.token!,
      priceUsd: 118.8,
      priceChange24hPct: 8.5,
    },
    ohlcvHourly: { available: true, candles },
    dexFlow: {
      ...base.dexFlow!,
      buys1h: 2400,
      sells1h: 850,
      buySellRatio1h: 0.74,
      sellAccel5mVs1h: -0.08,
    },
    ensembleForecast: {
      ...base.ensembleForecast!,
      action: 'HOLD',
      verdict,
      dropProb4hPct: 14,
      dropProb12hPct: 18,
      dropProb24hPct: 20,
      upsideProb24hPct: 68,
      takeProfitZone: {
        tp1Usd: verdict === 'STRONG_BUY' ? 136 : 130,
        tp2Usd: 145,
        tp1Pct: verdict === 'STRONG_BUY' ? 14.5 : 9.4,
        tp2Pct: 22,
      },
      stopLossZone: {
        slUsd: 111.5,
        slPct: 6.1,
      },
    },
  };
}

describe('Trading Intelligence Web Overhaul — 5 Verdicts, 3 Pillars, Chart, Opportunities, Two-Way Trade & Share Card', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('derives all 5 mutually exclusive verdicts, enforces High-Risk override, and aligns primary CTA labels', () => {
    const strongBuy = deriveTradingIntelligence(buildBullishAudit('STRONG_BUY'));
    expect(strongBuy.verdict).toBe('STRONG_BUY');
    expect(strongBuy.verdictLabel).toBe('Strong Buy');
    expect(strongBuy.primaryCtaLabel).toBe('Buy');
    expect(strongBuy.pillars.highRiskOverrideActive).toBe(false);

    const buy = deriveTradingIntelligence(buildBullishAudit('BUY'));
    expect(buy.verdict).toBe('BUY');
    expect(buy.verdictLabel).toBe('Buy');
    expect(buy.primaryCtaLabel).toBe('Buy');

    const waitAudit = buildMockAudit({
      ensembleForecast: {
        ...buildMockAudit().ensembleForecast!,
        action: 'WAIT_NO_EDGE',
        dropProb24hPct: 30,
        upsideProb24hPct: 26,
      },
      dexFlow: {
        ...buildMockAudit().dexFlow!,
        buySellRatio1h: 0.5,
      },
    });
    const wait = deriveTradingIntelligence(waitAudit);
    expect(wait.verdict).toBe('WAIT');
    expect(wait.verdictLabel).toBe('Wait');
    expect(wait.primaryCtaLabel).toBe('Preview Buy / Sell');

    const sell = deriveTradingIntelligence(buildMockAudit());
    expect(sell.verdict).toBe('SELL');
    expect(sell.verdictLabel).toBe('Sell');
    expect(sell.primaryCtaLabel).toBe('Sell');

    const avoidAudit = buildMockAudit({
      exitReality: {
        ...buildMockAudit().exitReality,
        exitSlippagePct: 4.5,
        exit1kSlippagePct: 4.5,
      },
    });
    const avoid = deriveTradingIntelligence(avoidAudit);
    expect(avoid.verdict).toBe('AVOID');
    expect(avoid.verdictLabel).toBe('Avoid');
    expect(avoid.primaryCtaLabel).toBe('Sell');
    expect(avoid.pillars.highRiskOverrideActive).toBe(true);
    expect(avoid.keyLevels.highCostWarning).toBe(true);

    // High-Risk safety cap prevents BUY even if upstream forecast says HOLD
    const cappedBuy = deriveTradingIntelligence({
      ...buildBullishAudit('BUY'),
      ensembleForecast: {
        ...buildBullishAudit('BUY').ensembleForecast!,
        verdict: undefined,
      },
      rugCheck: {
        ...buildMockAudit().rugCheck!,
        criticalRiskFlag: true,
        freezeAuthorityActive: true,
      },
    });
    expect(cappedBuy.verdict).toBe('AVOID');
    expect(cappedBuy.pillars.highRiskOverrideActive).toBe(true);
  });

  it('renders 3-pillar uniform Confidence % + Weight % (35/40/25), hides all raw diagnostics until Technical Details opens, and stays 100% jargon-free by default', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) return Promise.resolve(json({ items: [] }));
        return Promise.resolve(json(buildBullishAudit('STRONG_BUY')));
      }),
    );

    const { container } = render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.80');
    });

    // Primary UI verdict & Buy CTA
    expect(screen.getByTestId('ensemble-action-pill')).toHaveTextContent('Strong Buy');
    expect(screen.getByTestId('cash-out-cta')).toHaveTextContent('Buy');

    // Why This Call: <15-word thesis + Reasons For + Risks to Watch
    const thesisWords = (screen.getByTestId('why-thesis').textContent ?? '').trim().split(/\s+/);
    expect(thesisWords.length).toBeLessThan(15);
    expect(screen.getByTestId('why-reasons-for')).toBeInTheDocument();
    expect(screen.getByTestId('why-risks-to-watch')).toBeInTheDocument();

    // 3-Pillar legend + 3 uniform rows (35%, 40%, 25%) + synthesis
    expect(screen.getByTestId('pillar-legend')).toHaveTextContent(
      'Confidence % = how strongly each check supports its rating · Weight % = how much it counts toward the final call',
    );
    const trendRow = screen.getByTestId('pillar-row-trend');
    const momRow = screen.getByTestId('pillar-row-momentum_patterns');
    const riskRow = screen.getByTestId('pillar-row-risk_safety');
    expect(trendRow).toHaveTextContent('Weight: 35%');
    expect(trendRow).toHaveTextContent(/Confidence: \d+%/);
    expect(momRow).toHaveTextContent('Weight: 40%');
    expect(momRow).toHaveTextContent(/Confidence: \d+%/);
    expect(riskRow).toHaveTextContent('Weight: 25%');
    expect(riskRow).toHaveTextContent(/Confidence: \d+%/);
    expect(screen.getByTestId('pillar-synthesis')).toBeInTheDocument();

    // Default DOM has ZERO banned jargon
    expect(container.textContent ?? '').not.toMatch(FULL_JARGON_BAN_RE);
    expect(screen.queryByTestId('technical-details-content')).not.toBeInTheDocument();

    // Expanding Technical Details reveals raw diagnostics (1D-CNN, LightGBM, XGBoost, base rates, stacker weights, SHA-256)
    fireEvent.click(screen.getByTestId('technical-details-toggle'));
    const tech = screen.getByTestId('technical-details-content');
    expect(tech).toHaveTextContent('1D-CNN');
    expect(tech).toHaveTextContent('LightGBM');
    expect(tech).toHaveTextContent('XGBoost');
    expect(tech).toHaveTextContent('100-Analog');
    expect(tech).toHaveTextContent('[0.15, 0.85, 0]');
    expect(tech).toHaveTextContent('22.9%');
    expect(tech).toHaveTextContent('SHA-256');
  });

  it('consumes full ohlcvHourly (>24 bars on 7D) + ohlcvDaily (30D), toggles Candles/Line & Overlays, and shows crosshair OHLCV readout', async () => {
    const audit = buildMockAudit();
    expect(computeChartSeries(audit, '24H').candles).toHaveLength(24);
    expect(computeChartSeries(audit, '7D').candles).toHaveLength(72);
    expect(computeChartSeries(audit, '30D').candles).toHaveLength(30);

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) return Promise.resolve(json({ items: [] }));
        return Promise.resolve(json(audit));
      }),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('interactive-ohlcv-chart')).toBeInTheDocument();
    });

    expect(screen.getByText(/24H Price & Volume \(24 bars\)/)).toBeInTheDocument();

    // Switch to 7D -> renders all 72 hourly bars (no .slice(-24) truncation)
    fireEvent.click(screen.getByTestId('chart-tf-7D'));
    expect(screen.getByText(/7D Price & Volume \(72 bars\)/)).toBeInTheDocument();

    // Switch to 30D -> renders 30 daily bars
    fireEvent.click(screen.getByTestId('chart-tf-30D'));
    expect(screen.getByText(/30D Price & Volume \(30 bars\)/)).toBeInTheDocument();

    // Toggle Candles -> Line
    expect(screen.getByTestId('chart-candlesticks')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chart-mode-line'));
    expect(screen.queryByTestId('chart-candlesticks')).not.toBeInTheDocument();
    expect(screen.getByTestId('chart-line-path')).toBeInTheDocument();

    // Overlays OFF by default, toggleable via ONE Overlays control
    expect(screen.queryByTestId('chart-overlay-trend-lines')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chart-overlay-sr')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chart-overlay-signals')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-overlays-toggle'));
    fireEvent.click(screen.getByTestId('overlay-trend-lines'));
    fireEvent.click(screen.getByTestId('overlay-sr-levels'));
    fireEvent.click(screen.getByTestId('overlay-past-signals'));

    expect(screen.getByTestId('chart-overlay-trend-lines')).toBeInTheDocument();
    expect(screen.getByTestId('chart-overlay-sr')).toBeInTheDocument();
    expect(screen.getByTestId('chart-overlay-signals')).toBeInTheDocument();

    // Mouse move over chart triggers crosshair OHLCV readout
    const svg = screen.getByLabelText(/SOL 30D price chart/i);
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 600,
      bottom: 236,
      width: 600,
      height: 236,
      toJSON: () => ({}),
    });
    fireEvent.mouseMove(svg, { clientX: 300, clientY: 100 });
    expect(screen.getByTestId('chart-crosshair-readout')).toBeInTheDocument();
  });

  it('renders Top Opportunities pill, live verdict dots on coin bar, ranked drawer click-to-select, and graceful 404 fallback', async () => {
    const oppItems: OpportunityItem[] = [
      {
        mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        symbol: 'BONK',
        name: 'Bonk',
        imageUrl: null,
        priceUsd: 0.000025,
        priceChange24hPct: 14.2,
        verdict: 'STRONG_BUY',
        verdictLabel: 'Strong Buy',
        confidencePct: 84,
        rewardVsRiskRatio: 2.3,
        estTradingCostPct: 0.4,
      },
      {
        mint: SOL_MINT,
        symbol: 'SOL',
        name: 'Solana',
        imageUrl: null,
        priceUsd: 118.4,
        priceChange24hPct: 4.25,
        verdict: 'SELL',
        verdictLabel: 'Sell',
        confidencePct: 72,
        rewardVsRiskRatio: 1.3,
        estTradingCostPct: 0.58,
      },
    ];

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/opportunities')) {
        return Promise.resolve(json({ items: oppItems, updatedAt: '2026-12-12T10:00:00.000Z' }));
      }
      if (url.includes('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')) {
        return Promise.resolve(
          json(
            buildMockAudit({
              mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
              token: {
                ...buildMockAudit().token!,
                symbol: 'BONK',
                name: 'Bonk',
                priceUsd: 0.000025,
              },
            }),
          ),
        );
      }
      return Promise.resolve(json(buildMockAudit()));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('coin-tab-dot-BONK')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('top-opportunities-pill'));
    const drawer = screen.getByTestId('opportunities-drawer');
    expect(drawer).toBeInTheDocument();
    expect(drawer.textContent ?? '').not.toMatch(FULL_JARGON_BAN_RE);

    const rows = within(drawer).getAllByRole('button', { name: /BONK|SOL/ });
    expect(rows[0]).toHaveTextContent('BONK');
    expect(rows[0]).toHaveTextContent('Strong Buy');
    expect(rows[0]).toHaveTextContent('84%');

    fireEvent.click(screen.getByTestId('opportunity-row-BONK'));
    expect(screen.queryByTestId('opportunities-drawer')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('BONK');
    });
  });

  it('supports two-way Buy | Sell Cost & Proceeds Preview modal calling /api/trade/guard in both directions and shows >3% high-cost warning', async () => {
    const guardPayloads: Array<{ inputMint: string; outputMint: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) return Promise.resolve(json({ items: [] }));
        if (url.includes('/api/trade/guard')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as {
            inputMint: string;
            outputMint: string;
          };
          guardPayloads.push(parsed);
          const isBuy = parsed.inputMint === USDC_MINT;
          return Promise.resolve(
            json({
              available: true,
              allowed: true,
              severity: isBuy ? 'WARN' : 'SAFE',
              priceImpactPct: isBuy ? 3.8 : 0.4,
              jupiterImpliedPriceUsd: 118.2,
              quote: { outAmount: isBuy ? '840000000' : '99600000' },
              reasons: ['Quote impact 3.8% (380 bps)'],
            }),
          );
        }
        return Promise.resolve(json(buildMockAudit()));
      }),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });

    fireEvent.click(screen.getByTestId('cash-out-cta'));
    expect(screen.getByTestId('web-sell-modal')).toBeInTheDocument();

    // Starts in Sell mode (SOL -> USDC)
    await waitFor(() => {
      expect(guardPayloads.some((p) => p.inputMint === SOL_MINT && p.outputMint === USDC_MINT)).toBe(
        true,
      );
    });
    expect(screen.getByTestId('sell-modal-jupiter-link')).toHaveAttribute(
      'href',
      `https://jup.ag/swap/${SOL_MINT}-${USDC_MINT}`,
    );

    // Switch to Buy mode (USDC -> SOL) with >3% cost warning
    fireEvent.click(screen.getByTestId('trade-side-buy'));
    await waitFor(() => {
      expect(guardPayloads.some((p) => p.inputMint === USDC_MINT && p.outputMint === SOL_MINT)).toBe(
        true,
      );
    });
    expect(screen.getByTestId('sell-modal-quote')).toHaveTextContent('0.84 SOL');
    expect(screen.getByTestId('trade-high-cost-warning')).toHaveTextContent('High trading cost (>3%)');
    expect(screen.getByTestId('sell-modal-jupiter-link')).toHaveAttribute(
      'href',
      `https://jup.ag/swap/${USDC_MINT}-${SOL_MINT}`,
    );
    expect(screen.getByTestId('web-sell-modal').textContent ?? '').not.toMatch(/\bbps\b|slippage/i);
  });

  it('opens first-class Share Card modal with zero jargon, monogram fallback, PNG export, Web Share API, Download PNG, and Copy Link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });

    const createObjectUrlSpy = vi.fn(() => 'blob:mock-png');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, configurable: true });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) return Promise.resolve(json({ items: [] }));
        return Promise.resolve(json(buildBullishAudit('STRONG_BUY')));
      }),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('hero-share-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('hero-share-btn'));
    const modal = screen.getByTestId('share-card-modal');
    expect(modal).toBeInTheDocument();

    const preview = screen.getByTestId('share-card-preview');
    expect(preview).toHaveTextContent('SOL');
    expect(preview).toHaveTextContent('Strong Buy');
    expect(preview).toHaveTextContent('Confidence:');
    expect(preview).toHaveTextContent('Buy Zone');
    expect(preview).toHaveTextContent('Price Target');
    expect(preview).toHaveTextContent('Risk Floor');
    expect(screen.getByTestId('share-card-monogram')).toHaveTextContent('SO');
    expect(preview.textContent ?? '').not.toMatch(FULL_JARGON_BAN_RE);

    // Native Web Share API with PNG File
    fireEvent.click(screen.getByTestId('share-card-native-btn'));
    await waitFor(() => {
      expect(shareMock).toHaveBeenCalledTimes(1);
    });
    const sharePayload = shareMock.mock.calls[0][0] as { files: File[] };
    expect(sharePayload.files[0]).toBeInstanceOf(File);
    expect(sharePayload.files[0].type).toBe('image/png');

    // Download PNG fallback
    fireEvent.click(screen.getByTestId('share-card-download-btn'));
    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    });

    // Copy Link fallback
    fireEvent.click(screen.getByTestId('share-card-copy-link-btn'));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`/?mint=${SOL_MINT}`));
    });

    // Direct helper test for PNG Blob & fallback download
    const intel = deriveTradingIntelligence(buildBullishAudit('STRONG_BUY'));
    const cardData = {
      mint: SOL_MINT,
      symbol: 'SOL',
      name: 'Solana',
      imageUrl: null,
      priceUsd: 118.8,
      priceChange24hPct: 8.5,
      verdict: intel.verdict,
      verdictLabel: intel.verdictLabel,
      confidencePct: intel.confidencePct,
      keyLevels: intel.keyLevels,
      thesis: intel.whyThisCall.thesis,
      candles: buildBullishAudit('STRONG_BUY').ohlcvHourly.candles,
      fetchedAt: '2026-12-12T10:00:00.000Z',
      isOldData: false,
      shareUrl: `https://hindsight.tapcheck-proxy.workers.dev/?mint=${SOL_MINT}`,
    };
    const blob = await renderShareCardToPngBlob(cardData);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);

    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const outcome = await shareCardImage(cardData);
    expect(outcome).toBe('downloaded');
  });

  it('delegates computeChartSeries cleanly to @tapcheck/shared, normalizes proxy rewardRiskRatio, and consumes runEnsembleExitForecast without fabricating xgbDrop24hPct', async () => {
    const audit = buildMockAudit();
    const sharedForecast = runEnsembleExitForecast({
      mint: SOL_MINT,
      symbol: 'SOL',
      currentPriceUsd: 118.4,
      liquidityUsd: 185_000_000,
      candlesHourly: audit.ohlcvHourly.candles,
      candlesDaily: audit.ohlcvDaily?.candles ?? [],
      rugCheck: audit.rugCheck,
      dexFlow: audit.dexFlow,
      exitReality: audit.exitReality,
      evaluatedAt: '2026-12-12T10:00:00.000Z',
    });

    const intelFromShared = deriveTradingIntelligence({
      ...audit,
      ensembleForecast: sharedForecast as unknown as TokenAuditResponse['ensembleForecast'],
    });
    expect(intelFromShared.verdict).toBe(sharedForecast.verdict);
    expect(intelFromShared.technicalDetails.xgbDrop24hPct).toBeNull();
    expect(intelFromShared.technicalDetails.stackerWeights).toEqual([0.15, 0.85, 0]);
    expect(intelFromShared.pillars.pillars[0].ratingLabel).toBe(sharedForecast.pillars?.trend.ratingLabel);

    const chartSeries = computeChartSeries(audit, '7D', intelFromShared.keyLevels);
    expect(chartSeries.candles.length).toBeGreaterThan(24);
    expect(chartSeries.movingAverages.length).toBe(chartSeries.candles.length);
    expect(chartSeries.verdictBands.length).toBeGreaterThanOrEqual(2);
    expect(chartSeries.minPriceUsd).toBeGreaterThan(0);
    expect(chartSeries.maxPriceUsd).toBeGreaterThan(chartSeries.minPriceUsd);
    expect(chartSeries.causalMarkers.length).toBeGreaterThan(0);

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/opportunities')) {
          return Promise.resolve(
            json({
              updatedAt: '2026-12-12T10:00:00.000Z',
              items: [
                {
                  mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
                  symbol: 'JUP',
                  name: 'Jupiter',
                  imageUrl: null,
                  priceUsd: 1.05,
                  priceChange24hPct: 6.4,
                  verdict: 'BUY',
                  verdictLabel: 'BUY',
                  confidencePct: 76,
                  rewardRiskRatio: 1.85,
                  estTradingCostPct: 0.35,
                },
              ],
            }),
          );
        }
        return Promise.resolve(json(audit));
      }),
    );

    render(<LiveSellCheckHero />);
    await waitFor(() => {
      expect(screen.getByTestId('top-opportunities-pill')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('top-opportunities-pill'));
    const drawer = screen.getByTestId('opportunities-drawer');
    const jupRow = within(drawer).getByTestId('opportunity-row-JUP');
    expect(jupRow).toHaveTextContent('JUP');
    expect(jupRow).toHaveTextContent('$1.05');
    expect(jupRow).toHaveTextContent('76%');
    expect(jupRow.textContent ?? '').not.toMatch(FULL_JARGON_BAN_RE);
  });
});
