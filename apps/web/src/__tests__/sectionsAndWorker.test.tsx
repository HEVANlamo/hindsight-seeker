import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import workerEntry, { shouldProxyPath } from '../../worker/index';
import { ArchitectureProofStrip } from '../components/ArchitectureProofStrip';
import { DemoVideoTheater } from '../components/DemoVideoTheater';
import { LiveTrackRecordSection } from '../components/LiveTrackRecordSection';
import { PortfolioTriageSection } from '../components/PortfolioTriageSection';
import { ProductWalkthrough } from '../components/ProductWalkthrough';
import { SiteFooter } from '../components/SiteFooter';
import { TopNav } from '../components/TopNav';
import { mediaManifest } from '../config/mediaManifest';
import type {
  PortfolioTriageHolding,
  PredictionLedgerEntry,
  TrackRecordResponse,
  WalletTriageResponse,
} from '../lib/exitSignal';
import { COINGECKO_API_URL } from '../lib/tokens';

const BANNED_AI_SLOP_RE =
  /1-Tap Position Plan|Neural Ensemble|Neural Exit|Neural TP\/SL|3-Model Neural|Causal Proof|Proof Tiles|Quant Ensemble|Exit Reality|Brier score|Diamond Vault|drawdown|TapCheck|Risk X-Ray|Wallet Shield/i;

function buildMockTriageResponse(
  overrides: Partial<WalletTriageResponse> = {},
): WalletTriageResponse {
  const holdings: PortfolioTriageHolding[] = [
    {
      mint: '11111111111111111111111111111111',
      symbol: 'SOL',
      name: 'Solana',
      imageUrl: null,
      amount: 10,
      priceUsd: 60.0,
      valueUsd: 600,
      estimatedNetExitUsd: 600,
      exitSlippagePct: null,
      urgency: 'WATCH_RISK',
      urgencyScore: 25,
      suggestedSellPct: 25,
      action: null,
      actionLabel: 'Check',
      dropProb4hPct: null,
      dropProb24hPct: null,
      upsideProb24hPct: null,
      safetyCapApplied: false,
      riskScore: 0,
      tp1Usd: null,
      slUsd: null,
      reason: 'Native SOL balance.',
      auditAvailable: false,
      blinkUrl: '/api/actions/sell/So11111111111111111111111111111111111111112',
    },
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
      reason: 'Low near-term drop risk.',
      auditAvailable: true,
      blinkUrl: '/api/actions/sell/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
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
  ];

  return {
    walletAddress: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
    resolvedFromSkr: null,
    totalValueUsd: 5900,
    atRiskValueUsd: 3300,
    estimatedTotalNetExitUsd: 5590,
    urgentCount: 2,
    headline: '2 positions flagged for exit or trim.',
    holdings,
    warnings: [],
    updatedAt: '2026-12-10T16:00:00.000Z',
    cached: false,
    ...overrides,
  };
}

function buildMockTrackRecord(count = 8): TrackRecordResponse {
  const symbols = ['JUP', 'BONK', 'WIF', 'POPCAT', 'SOL', 'RAY', 'PYTH', 'ORCA'];
  const entries: PredictionLedgerEntry[] = Array.from({ length: count }, (_, idx) => {
    const symbol = symbols[idx % symbols.length];
    const graded = idx % 2 === 0;
    return {
      id: `entry-${idx + 1}`,
      mint: `MintAddress${idx + 1}1111111111111111111111111111111`,
      symbol,
      lockedAt: `2026-12-09T0${idx % 9}:00:00.000Z`,
      entryPriceUsd: 0.85 + idx * 0.1,
      action: graded ? 'TAKE_PROFIT' : 'HOLD',
      dropProb4hPct: 52.0,
      dropProb24hPct: 69.0,
      upsideProb24hPct: 21.0,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 0.91,
      slUsd: 0.79,
      receiptSha256: `d5d66f2ca1b${idx}c3d4e5f678901234567890abcdef1234567890abcdef12345678`,
      memoTxSignature: idx === 0 ? '5xMemoSigExampleForJup111111111111111111111111111' : null,
      status: graded ? 'GRADED' : 'LOCKED',
      grade4h: graded
        ? {
            grade: 'HIT',
            realizedPct: -2.35,
            resolvedPriceUsd: 0.83,
            gradedAt: '2026-12-09T04:00:00.000Z',
          }
        : null,
      grade24h: graded
        ? {
            grade: 'HIT',
            realizedPct: -4.71,
            resolvedPriceUsd: 0.81,
            gradedAt: '2026-12-10T00:00:00.000Z',
          }
        : null,
    };
  });

  return {
    totalLocked: count,
    graded4hCount: 4,
    graded24hCount: 4,
    hits4h: 3,
    hits24h: 3,
    winRate4hPct: 75.0,
    winRate24hPct: 75.0,
    overallWinRatePct: 75.0,
    updatedAt: '2026-12-10T02:05:00.000Z',
    recentEntries: entries,
  };
}

describe('Cloudflare Web Worker /actions.json & /sell/* proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('proxies GET and OPTIONS /actions.json and preserves Solana Action + CORS headers', async () => {
    expect(shouldProxyPath('/actions.json')).toBe(true);
    expect(shouldProxyPath('/sell/So11111111111111111111111111111111111111112')).toBe(true);
    expect(shouldProxyPath('/health')).toBe(true);
    expect(shouldProxyPath('/api/model/metrics')).toBe(true);
    expect(shouldProxyPath('/privacy')).toBe(false);

    const actionsPayload = {
      rules: [
        { pathPattern: '/api/actions/sell/**', apiPath: '/api/actions/sell/**' },
        { pathPattern: '/sell/**', apiPath: '/api/actions/sell/**' },
      ],
    };

    const serviceFetch = vi.fn().mockImplementation((req: Request) => {
      if (req.method === 'OPTIONS') {
        return Promise.resolve(
          new Response(null, {
            status: 204,
            headers: {
              'access-control-allow-origin': '*',
              'access-control-allow-methods': 'GET, POST, OPTIONS',
              'x-action-version': '2.2',
              'x-blockchain-ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(actionsPayload), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
            'x-action-version': '2.2',
            'x-blockchain-ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
          },
        }),
      );
    });

    const assetsFetch = vi.fn().mockResolvedValue(new Response('<html>SPA</html>', { status: 200 }));
    const env = {
      ASSETS: { fetch: assetsFetch },
      UPSTREAM_API: { fetch: serviceFetch },
      UPSTREAM_API_URL: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
    };

    const res = await workerEntry.fetch(
      new Request('https://hindsight.tapcheck-proxy.workers.dev/actions.json'),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('x-action-version')).toBe('2.2');
    expect(res.headers.get('x-blockchain-ids')).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
    expect(res.headers.get('x-hindsight-proxy')).toBe('same-origin');
    expect(await res.json()).toEqual(actionsPayload);
    expect(assetsFetch).not.toHaveBeenCalled();

    const optRes = await workerEntry.fetch(
      new Request('https://hindsight.tapcheck-proxy.workers.dev/actions.json', { method: 'OPTIONS' }),
      env,
    );
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');

    // Also rewrites /sell/<mint> to upstream /api/actions/sell/<mint>
    await workerEntry.fetch(
      new Request(
        'https://hindsight.tapcheck-proxy.workers.dev/sell/So11111111111111111111111111111111111111112?pct=50',
      ),
      env,
    );
    const sellReq = serviceFetch.mock.calls[2][0] as Request;
    expect(sellReq.url).toBe(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112?pct=50',
    );
  });
});

describe('DemoVideoTheater & mediaManifest v5.0.0', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses v5.0.0 in mediaManifest and renders nothing (null) when no video is configured', () => {
    expect(mediaManifest.appVersion).toBe('v5.0.0');
    expect(mediaManifest.localVideoPath).toBe('');

    const { container } = render(<DemoVideoTheater />);
    expect(container.firstChild).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(
      /Drop in your walkthrough recording|demo\.mp4|mediaManifest\.ts/i,
    );
  });

  it('renders YouTube iframe or verified local video when configured', async () => {
    const { rerender } = render(
      <DemoVideoTheater youtubeEmbedUrl="https://youtu.be/abc123xyz" />,
    );
    const iframe = screen.getByTitle('Hindsight 3-minute Seeker walkthrough');
    expect(iframe).toHaveAttribute('src', 'https://www.youtube.com/embed/abc123xyz');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        }),
      ),
    );
    rerender(<DemoVideoTheater youtubeEmbedUrl="" localVideoPath="/media/demo.mp4" />);
    await waitFor(() => {
      const video = document.querySelector('video');
      expect(video).not.toBeNull();
      expect(video?.getAttribute('src')).toBe('/media/demo.mp4');
    });
  });
});

describe('Slim TopNav (4 links + Download APK)', () => {
  it('renders 4 clean nav links (Check, Portfolio, Track Record, Proof) and omits Demo', () => {
    render(<TopNav currentPath="/" onNavigate={vi.fn()} />);
    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    const links = within(primaryNav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([
      'Check',
      'Portfolio',
      'Track Record',
      'Proof',
    ]);
    expect(screen.queryByRole('link', { name: 'Demo' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download APK/i })).toHaveAttribute(
      'href',
      mediaManifest.apkDownloadUrl,
    );
  });
});

describe('Decluttered PortfolioTriageSection (Verified Presets & Native SOL Normalization)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes only verified Toly Public preset, renders compact 1-bar summary + scannable rows, and maps native SOL to wSOL on Inspect & Copy Blink', async () => {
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

    // Broken presets must not exist
    expect(screen.queryByTestId('portfolio-preset-toly-skr')).not.toBeInTheDocument();
    expect(screen.queryByTestId('portfolio-preset-ecosystem')).not.toBeInTheDocument();

    const presetBtn = screen.getByTestId('portfolio-preset-toly-pub');
    expect(presetBtn).toHaveTextContent('Toly Public');
    fireEvent.click(presetBtn);

    await waitFor(() => {
      expect(screen.getByTestId('triage-summary-bar')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/wallet/86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY/triage',
      expect.any(Object),
    );

    const summaryBar = screen.getByTestId('triage-summary-bar');
    expect(summaryBar).toHaveTextContent('$3,300.00');
    expect(summaryBar).toHaveTextContent('$5,590.00');
    expect(summaryBar).toHaveTextContent('$5,900.00');
    expect(summaryBar).toHaveTextContent('2');

    // Ranking order: POPCAT (EXIT_NOW) -> WIF (TRIM_PROFIT) -> SOL (WATCH_RISK) -> BONK (HOLD)
    const articles = within(screen.getByTestId('triage-holdings-list')).getAllByRole('article');
    expect(articles.map((el) => el.getAttribute('data-testid'))).toEqual([
      'triage-holding-POPCAT',
      'triage-holding-WIF',
      'triage-holding-SOL',
      'triage-holding-BONK',
    ]);

    // Native SOL (11111111111111111111111111111111) normalizes to wSOL on Inspect & Copy Blink
    const solRow = screen.getByTestId('triage-holding-SOL');
    fireEvent.click(within(solRow).getByRole('button', { name: 'Inspect' }));
    expect(onSelectMint).toHaveBeenCalledWith('So11111111111111111111111111111111111111112');

    fireEvent.click(screen.getByTestId('triage-copy-blink-SOL'));
    expect(writeText).toHaveBeenCalledWith(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112',
    );
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });
});

describe('Simplified LiveTrackRecordSection (5-row cap + Show all + CoinGecko link)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('caps initial rows to 5, expands on Show all (8), filters cleanly, and preserves clickable CoinGecko link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(buildMockTrackRecord(8)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const onSelectMint = vi.fn();

    render(<LiveTrackRecordSection onSelectMint={onSelectMint} />);

    await waitFor(() => {
      expect(screen.getByTestId('track-record-win-rate')).toHaveTextContent('75.0%');
    });

    const list = screen.getByTestId('track-record-list');
    expect(within(list).getAllByRole('article')).toHaveLength(5);

    const toggleBtn = screen.getByTestId('track-record-toggle-all');
    expect(toggleBtn).toHaveTextContent('Show all (8)');
    fireEvent.click(toggleBtn);
    expect(within(list).getAllByRole('article')).toHaveLength(8);
    expect(toggleBtn).toHaveTextContent('Show fewer');

    fireEvent.click(toggleBtn);
    expect(within(list).getAllByRole('article')).toHaveLength(5);

    // Filter Graded (4 items -> toggle disappears)
    fireEvent.click(screen.getByRole('button', { name: 'Graded' }));
    expect(within(list).getAllByRole('article')).toHaveLength(4);
    expect(screen.queryByTestId('track-record-toggle-all')).not.toBeInTheDocument();

    // CoinGecko attribution link present and clickable
    const cgLink = screen.getByRole('link', { name: 'Data powered by CoinGecko' });
    expect(cgLink).toHaveAttribute('href', COINGECKO_API_URL);

    // Clicking first entry selects mint
    fireEvent.click(within(within(list).getAllByRole('article')[0]).getByRole('button', { name: 'JUP' }));
    expect(onSelectMint).toHaveBeenCalledWith('MintAddress11111111111111111111111111111111');
  });
});

describe('Tabbed ProductWalkthrough (1 mobile showcase, zero 404 img probes)', () => {
  it('switches across Check, Track Record, and Alerts tabs without rendering 404 image tags', () => {
    render(<ProductWalkthrough />);

    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByTestId('walkthrough-panel-forecast')).toBeInTheDocument();
    expect(screen.getByTestId('v5-preview-label-forecast')).toHaveTextContent('Illustrative UI Preview');
    expect(screen.queryByTestId('walkthrough-panel-trackRecord')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('walkthrough-tab-trackRecord'));
    expect(screen.getByTestId('walkthrough-panel-trackRecord')).toBeInTheDocument();
    expect(screen.queryByTestId('walkthrough-panel-forecast')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('walkthrough-tab-alerts'));
    expect(screen.getByTestId('walkthrough-panel-alerts')).toBeInTheDocument();
    expect(within(screen.getByTestId('v5-device-frame-alerts')).getByText('Seeker Home Widget')).toBeInTheDocument();

    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });
});

describe('Progressive-Disclosure ArchitectureProofStrip & SiteFooter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows 4-metric backtest strip, syncs /api/model/metrics, keeps judge drawer collapsed by default, and opens inspector on toggle', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/model/metrics')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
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
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url === '/health') {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, coingeckoMode: 'pro_analyst' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('Not found', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <>
        <ArchitectureProofStrip />
        <SiteFooter onNavigate={vi.fn()} />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('backtest-metrics-strip')).toHaveTextContent('0.7842');
    });

    // Judge drawer collapsed by default
    const toggle = screen.getByTestId('judge-proof-drawer-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('judge-proof-drawer-content')).not.toBeInTheDocument();

    // Expand drawer -> reveals pipeline, cards & inspector
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('model-pipeline-flow')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'GET /health' }));
    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"pro_analyst"');
    });

    // Footer keeps clickable CoinGecko attribution
    expect(screen.getByRole('link', { name: 'Data powered by CoinGecko' })).toHaveAttribute(
      'href',
      COINGECKO_API_URL,
    );
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });
});
