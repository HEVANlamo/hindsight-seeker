import { buildPredictionReceiptHash } from '@tapcheck/shared/src/receiptHash';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import workerEntry, { shouldProxyPath } from '../../worker/index';
import { ArchitectureProofStrip } from '../components/ArchitectureProofStrip';
import { DemoVideoTheater } from '../components/DemoVideoTheater';
import { LiveTrackRecordSection } from '../components/LiveTrackRecordSection';
import { PortfolioTriageSection } from '../components/PortfolioTriageSection';
import { SiteFooter } from '../components/SiteFooter';
import { TopNav } from '../components/TopNav';
import { mediaManifest } from '../config/mediaManifest';
import {
  buildShareMintUrl,
  SOL_MINT,
  type EnsembleAction,
  type PortfolioTriageHolding,
  type PredictionLedgerEntry,
  type TrackRecordResponse,
  type WalletTriageResponse,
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
      reason: '4h drop risk 62% · 12.0% exit cost',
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
      reason: '24h drop risk 68% · 5.0% exit cost',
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

type MockLedgerEntry = PredictionLedgerEntry & {
  memoCluster?: 'devnet' | 'mainnet-beta' | string | null;
};

function buildMockTrackRecord(
  count = 8,
  overrides: Partial<TrackRecordResponse> = {},
): TrackRecordResponse {
  const symbols = ['JUP', 'BONK', 'WIF', 'POPCAT', 'SOL', 'RAY', 'PYTH', 'ORCA'];
  const entries: MockLedgerEntry[] = Array.from({ length: count }, (_, idx) => {
    const symbol = symbols[idx % symbols.length];
    const graded = idx % 2 === 0;
    const mint = `MintAddress${idx + 1}1111111111111111111111111111111`;
    const lockedAt = `2026-12-09T0${idx % 9}:00:00.000Z`;
    const entryPriceUsd = 0.85 + idx * 0.1;
    const action: EnsembleAction = graded ? 'TAKE_PROFIT' : 'HOLD';
    const dropProb4hPct = 52.0;
    const dropProb24hPct = 69.0;
    const upsideProb24hPct = 21.0;

    return {
      id: `entry-${idx + 1}`,
      mint,
      symbol,
      lockedAt,
      entryPriceUsd,
      action,
      dropProb4hPct,
      dropProb24hPct,
      upsideProb24hPct,
      agreementCount: 3,
      convictionTier: 'HIGH',
      tp1Usd: 0.91,
      slUsd: 0.79,
      receiptSha256: buildPredictionReceiptHash({
        mint,
        lockedAt,
        entryPriceUsd,
        action,
        dropProb4hPct,
        dropProb24hPct,
        upsideProb24hPct,
      }),
      memoTxSignature: idx === 0 ? '5xMemoSigExampleForJup111111111111111111111111111' : null,
      memoCluster: idx === 0 ? 'devnet' : null,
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
            realizedPct: -5.4,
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
    overallWinRatePct: 99.9,
    updatedAt: '2026-12-10T02:05:00.000Z',
    recentEntries: entries,
    ...overrides,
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

  it('proxies /api/train/* routes via UPSTREAM_API without prefix duplication or stripping', async () => {
    expect(shouldProxyPath('/api/train/session/start')).toBe(true);
    expect(shouldProxyPath('/api/train/session/predict')).toBe(true);
    expect(shouldProxyPath('/api/train/session/end')).toBe(true);
    expect(shouldProxyPath('/api/train/stats')).toBe(true);
    expect(shouldProxyPath('/api/train/pool/status')).toBe(true);

    let capturedUrl = '';
    let capturedMethod = '';
    let capturedContentType = '';
    let capturedAuthorization = '';
    let capturedAlertToken = '';
    let capturedBody = '';

    const serviceFetch = vi.fn().mockImplementation(async (req: Request) => {
      capturedUrl = req.url;
      capturedMethod = req.method;
      capturedContentType = req.headers.get('content-type') ?? '';
      capturedAuthorization = req.headers.get('authorization') ?? '';
      capturedAlertToken = req.headers.get('x-alert-token') ?? '';
      capturedBody = await req.text();
      return new Response(
        JSON.stringify({ sessionId: 'sess-123', stepToken: 'step-1', timeframe: '1h' }),
        {
          status: 201,
          headers: {
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
          },
        },
      );
    });

    const assetsFetch = vi.fn().mockResolvedValue(new Response('<html>SPA</html>', { status: 200 }));
    const env = {
      ASSETS: { fetch: assetsFetch },
      UPSTREAM_API: { fetch: serviceFetch },
      UPSTREAM_API_URL: 'https://tapcheck-proxy.tapcheck-proxy.workers.dev',
    };

    const payload = JSON.stringify({ ownerId: 'trader_alpha', timeframe: '1h' });
    const res = await workerEntry.fetch(
      new Request('https://hindsight.tapcheck-proxy.workers.dev/api/train/session/start', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer siws-token-abc',
          'x-alert-token': 'alert-token-xyz',
        },
        body: payload,
      }),
      env,
    );

    expect(res.status).toBe(201);
    expect(res.headers.get('x-hindsight-proxy')).toBe('same-origin');
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(capturedUrl).toBe(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/train/session/start',
    );
    expect(capturedMethod).toBe('POST');
    expect(capturedContentType).toBe('application/json');
    expect(capturedAuthorization).toBe('Bearer siws-token-abc');
    expect(capturedAlertToken).toBe('alert-token-xyz');
    expect(capturedBody).toBe(payload);
    expect(await res.json()).toEqual({
      sessionId: 'sess-123',
      stepToken: 'step-1',
      timeframe: '1h',
    });
  });
});

describe('DemoVideoTheater & mediaManifest v5.0.0', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears broken 404 private repo links, uses v5.0.0 in mediaManifest, and renders nothing when no video is configured', () => {
    expect(mediaManifest.appVersion).toBe('v5.0.0');
    expect(mediaManifest.apkDownloadUrl).toBe('');
    expect(mediaManifest.githubRepoUrl).toBe('');
    expect(mediaManifest.localVideoPath).toBe('');

    const { container } = render(<DemoVideoTheater />);
    expect(container.firstChild).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(
      /Drop in your walkthrough recording|demo\.mp4|mediaManifest\.ts/i,
    );
  });

  it('renders YouTube iframe or verified local video when configured without jargon captions', async () => {
    const { rerender } = render(
      <DemoVideoTheater youtubeEmbedUrl="https://youtu.be/abc123xyz" />,
    );
    const iframe = screen.getByTitle('Hindsight 3-minute Seeker walkthrough');
    expect(iframe).toHaveAttribute('src', 'https://www.youtube.com/embed/abc123xyz');
    expect(document.body.textContent ?? '').not.toMatch(/300 bps|SHA-256|\bmint\b|HIT\/MISS/);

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

describe('Plain TopNav (Check, Check a Wallet, Live Proof, Seeker App & gated Download APK)', () => {
  it('renders 4 plain-English nav links (no Track Record) and hides broken Download APK button in desktop and mobile menus', () => {
    render(<TopNav currentPath="/" onNavigate={vi.fn()} />);
    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    const links = within(primaryNav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([
      'Check',
      'Check a Wallet',
      'Live Proof',
      'Seeker App',
    ]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/#live-sell-check',
      '/#portfolio-triage',
      '/#live-proof',
      '/#seeker-app',
    ]);
    expect(screen.queryByRole('link', { name: 'Track Record' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Download APK/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: 'Mobile navigation' });
    expect(within(mobileNav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Check',
      'Check a Wallet',
      'Live Proof',
      'Seeker App',
    ]);
    expect(screen.queryByRole('link', { name: /Download APK/i })).not.toBeInTheDocument();
  });
});

describe('PortfolioTriageSection (Check a Wallet)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses plain Check a Wallet labels, passes holding USD on Inspect without double scroll, and copies share link cleanly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildMockTriageResponse({
            holdings: [
              ...buildMockTriageResponse().holdings,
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
                actionLabel: 'Sell some',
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
            ],
          }),
        ),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const onSelectMint = vi.fn();

    render(<PortfolioTriageSection onSelectMint={onSelectMint} />);

    expect(screen.getByRole('heading', { name: 'Check a Wallet' })).toBeInTheDocument();
    expect(screen.getByTestId('portfolio-wallet-input')).toHaveAttribute(
      'placeholder',
      'Paste a wallet address or name',
    );
    expect(screen.queryByTestId('portfolio-preset-toly-skr')).not.toBeInTheDocument();

    const presetBtn = screen.getByTestId('portfolio-preset-toly-pub');
    expect(presetBtn).toHaveTextContent('Try Sample Wallet');
    fireEvent.click(presetBtn);

    await waitFor(() => {
      expect(screen.getByTestId('triage-summary-bar')).toBeInTheDocument();
    });

    const summaryBar = screen.getByTestId('triage-summary-bar');
    expect(summaryBar).toHaveTextContent('Needs Attention');
    expect(summaryBar).toHaveTextContent('Est. Cash Out');
    expect(summaryBar).toHaveTextContent('$3,300.00');
    expect(summaryBar).toHaveTextContent('$5,590.00');
    expect(summaryBar).toHaveTextContent('$5,900.00');
    expect(summaryBar).toHaveTextContent('2');

    // Ranking order: POPCAT (Sell now) -> WIF (Take profit) -> JUP (Sell some) -> SOL (Wait) -> BONK (Hold)
    const articles = within(screen.getByTestId('triage-holdings-list')).getAllByRole('article');
    expect(articles.map((el) => el.getAttribute('data-testid'))).toEqual([
      'triage-holding-POPCAT',
      'triage-holding-WIF',
      'triage-holding-JUP',
      'triage-holding-SOL',
      'triage-holding-BONK',
    ]);
    expect(screen.getByTestId('triage-urgency-POPCAT')).toHaveTextContent('Sell now');
    expect(screen.getByTestId('triage-urgency-WIF')).toHaveTextContent('Sell some');
    expect(screen.getByTestId('triage-urgency-JUP')).toHaveTextContent('Sell some');
    expect(screen.getByTestId('triage-urgency-SOL')).toHaveTextContent('Hold');
    expect(screen.getByTestId('triage-urgency-BONK')).toHaveTextContent('Hold');

    // Unroutable token (exitSlippagePct === null): disabled "Can't sell right now", no dollar figure, no sell action
    expect(screen.getByTestId('triage-no-route-SOL')).toHaveTextContent("Can't sell right now");
    expect(screen.getByTestId('triage-no-route-SOL')).toBeDisabled();
    expect(screen.getByTestId('triage-holding-SOL').textContent ?? '').not.toContain('$');
    expect(screen.getByTestId('triage-unquoted-note')).toHaveTextContent('1 unquoted ($600.00)');

    // Redundant Inspect button is replaced by 1-click Cash Out ↗ link
    expect(screen.queryByRole('button', { name: 'Inspect' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('triage-cash-out-SOL')).not.toBeInTheDocument();

    // Clicking coin title SOL passes normalized wSOL mint AND holding USD value (600) without calling scrollIntoView
    const solRow = screen.getByTestId('triage-holding-SOL');
    fireEvent.click(within(solRow).getByRole('button', { name: 'SOL' }));
    expect(onSelectMint).toHaveBeenCalledWith(SOL_MINT, 600);
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('triage-copy-blink-SOL'));
    await waitFor(() => {
      expect(screen.getByTestId('triage-copy-blink-SOL')).toHaveAttribute(
        'aria-label',
        'Copied share link',
      );
    });
    expect(writeText).toHaveBeenCalledWith(buildShareMintUrl(SOL_MINT));
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
    expect(document.body.textContent ?? '').not.toMatch(
      /\.skr|Watch-Only Radar|Portfolio Exit Radar|\bRPC\b|non-stable token positions/i,
    );
  });

  it('aborts stalled wallet check after 12s timeout and shows Retry, and shows Copy failed on clipboard error', async () => {
    vi.useFakeTimers();

    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard blocked'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      })
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildMockTriageResponse()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<PortfolioTriageSection />);

    fireEvent.click(screen.getByTestId('portfolio-preset-toly-pub'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_050);
    });

    const errBanner = screen.getByTestId('portfolio-triage-error');
    expect(errBanner).toHaveTextContent(/timed out after 12 seconds/i);

    fireEvent.click(screen.getByRole('button', { name: /Retry check/i }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('triage-holdings-list')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('triage-copy-blink-SOL'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('triage-copy-blink-SOL')).toHaveTextContent('Copy failed');
  });
});

describe('Honest LiveTrackRecordSection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('suppresses headline % when N < 10, separates 24h vs 4h accuracy when N >= 10, never renders overallWinRatePct, and preserves CoinGecko link', async () => {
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

    const { unmount } = render(<LiveTrackRecordSection onSelectMint={onSelectMint} />);

    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h')).toHaveTextContent(
        'Not enough calls yet',
      );
    });
    expect(screen.getByTestId('track-record-accuracy-24h-n')).toHaveTextContent(/\/4 right$/);
    expect(screen.getByTestId('track-record-accuracy-4h')).toHaveTextContent(
      'Not enough calls yet',
    );
    expect(screen.getByTestId('track-record-accuracy-4h-n')).toHaveTextContent(/\/4 right$/);
    expect(screen.getByTestId('track-record-kpi-strip')).not.toHaveTextContent('99.9%');

    expect(
      screen.getByText(
        "Every hour we lock predictions before price moves, then check actual prices 4h & 24h later. Neutral 'Wait' calls are shown for transparency and not counted as wins.",
      ),
    ).toBeInTheDocument();

    const list = screen.getByTestId('track-record-list');
    expect(within(list).getAllByRole('article')).toHaveLength(5);

    const toggleBtn = screen.getByTestId('track-record-toggle-all');
    expect(toggleBtn).toHaveTextContent('Show all (8)');
    fireEvent.click(toggleBtn);
    expect(within(list).getAllByRole('article')).toHaveLength(8);
    expect(toggleBtn).toHaveTextContent('Show fewer');

    fireEvent.click(toggleBtn);
    expect(within(list).getAllByRole('article')).toHaveLength(5);

    // Filter Checked (4 items -> toggle disappears)
    fireEvent.click(screen.getByRole('button', { name: 'Checked' }));
    expect(within(list).getAllByRole('article')).toHaveLength(4);
    expect(screen.queryByTestId('track-record-toggle-all')).not.toBeInTheDocument();

    // Below-the-fold CoinGecko attribution link preserved in Track Record section
    const cgLink = screen.getByRole('link', { name: 'Data powered by CoinGecko' });
    expect(cgLink).toBeInTheDocument();
    expect(cgLink).toHaveAttribute('href', 'https://www.coingecko.com/en/api');

    // Clicking first entry selects mint
    fireEvent.click(within(within(list).getAllByRole('article')[0]).getByRole('button', { name: 'JUP' }));
    expect(onSelectMint).toHaveBeenCalledWith('MintAddress11111111111111111111111111111111');
    unmount();

    // Now verify N >= 10 shows separate 24h and 4h percentages while NEVER rendering pooled overallWinRatePct
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            buildMockTrackRecord(4, {
              totalLocked: 30,
              graded24hCount: 12,
              hits24h: 9,
              winRate24hPct: 75.0,
              graded4hCount: 15,
              hits4h: 10,
              winRate4hPct: 66.7,
              overallWinRatePct: 70.4,
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<LiveTrackRecordSection />);
    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h')).toHaveTextContent('75.0%');
    });
    expect(screen.getByTestId('track-record-accuracy-4h')).toHaveTextContent('66.7%');
    expect(screen.getByTestId('track-record-kpi-strip')).toHaveTextContent('9/12 right');
    expect(screen.getByTestId('track-record-kpi-strip')).toHaveTextContent('10/15 right');
    expect(screen.getByTestId('track-record-kpi-strip')).not.toHaveTextContent('70.4%');
  });

  it('renders plain-English outcome phrasing and verifies SHA-256 receipts + devnet Solscan links inside Verify receipt toggle', async () => {
    const validMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
    const validLockedAt = '2026-12-09T00:00:00.000Z';
    const validEntryPrice = 0.85;
    const validAction: EnsembleAction = 'TAKE_PROFIT';
    const validHash = buildPredictionReceiptHash({
      mint: validMint,
      lockedAt: validLockedAt,
      entryPriceUsd: validEntryPrice,
      action: validAction,
      dropProb4hPct: 52.0,
      dropProb24hPct: 69.0,
      upsideProb24hPct: 21.0,
    });

    const entries: MockLedgerEntry[] = [
      {
        id: 'row-bearish-hit',
        mint: validMint,
        symbol: 'JUP',
        lockedAt: validLockedAt,
        entryPriceUsd: validEntryPrice,
        action: 'TAKE_PROFIT',
        dropProb4hPct: 52.0,
        dropProb24hPct: 69.0,
        upsideProb24hPct: 21.0,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.91,
        slUsd: 0.79,
        receiptSha256: validHash,
        memoTxSignature: '5xDevnetMemoSig11111111111111111111111111111111111',
        memoCluster: 'devnet',
        status: 'GRADED',
        grade4h: {
          grade: 'MISS',
          realizedPct: 5.4,
          resolvedPriceUsd: 0.896,
          gradedAt: '2026-12-09T04:00:00.000Z',
        },
        grade24h: {
          grade: 'HIT',
          realizedPct: -5.4,
          resolvedPriceUsd: 0.804,
          gradedAt: '2026-12-10T00:00:00.000Z',
        },
      },
      {
        id: 'row-bullish-tampered',
        mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        symbol: 'BONK',
        lockedAt: '2026-12-09T01:00:00.000Z',
        entryPriceUsd: 0.00002,
        action: 'HOLD',
        dropProb4hPct: 18.0,
        dropProb24hPct: 24.0,
        upsideProb24hPct: 66.0,
        agreementCount: 3,
        convictionTier: 'HIGH',
        tp1Usd: 0.000024,
        slUsd: 0.000018,
        receiptSha256: '000000000000000000000000000000000000000000000000000000000000dead',
        memoTxSignature: '5xMainnetMemoSig1111111111111111111111111111111111',
        memoCluster: 'mainnet-beta',
        status: 'GRADED',
        grade4h: {
          grade: 'MISS',
          realizedPct: -3.2,
          resolvedPriceUsd: 0.00001936,
          gradedAt: '2026-12-09T05:00:00.000Z',
        },
        grade24h: {
          grade: 'HIT',
          realizedPct: 6.1,
          resolvedPriceUsd: 0.00002122,
          gradedAt: '2026-12-10T01:00:00.000Z',
        },
      },
      {
        id: 'row-neutral',
        mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
        symbol: 'WIF',
        lockedAt: '2026-12-09T02:00:00.000Z',
        entryPriceUsd: 1.5,
        action: 'WAIT_NO_EDGE',
        dropProb4hPct: 31.0,
        dropProb24hPct: 35.0,
        upsideProb24hPct: 35.0,
        agreementCount: 1,
        convictionTier: 'LOW_NO_EDGE',
        tp1Usd: null,
        slUsd: null,
        receiptSha256: 'abc123',
        memoTxSignature: null,
        status: 'GRADED',
        grade4h: null,
        grade24h: {
          grade: 'NEUTRAL',
          realizedPct: 0.1,
          resolvedPriceUsd: 1.5015,
          gradedAt: '2026-12-10T02:00:00.000Z',
        },
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            buildMockTrackRecord(3, {
              recentEntries: entries,
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    render(<LiveTrackRecordSection />);

    await waitFor(() => {
      expect(screen.getByTestId('track-entry-JUP')).toBeInTheDocument();
    });

    const jupCard = screen.getByTestId('track-entry-JUP');
    expect(jupCard).toHaveTextContent('Checked: Right ✓ · Predicted drop vs Actual -5.4%');
    expect(jupCard).toHaveTextContent('Checked: Missed ✗ · Predicted drop vs Actual +5.4%');
    expect(jupCard).not.toHaveTextContent('24h HIT');

    const bonkCard = screen.getByTestId('track-entry-BONK');
    expect(bonkCard).toHaveTextContent('Checked: Right ✓ · Predicted rise vs Actual +6.1%');
    expect(bonkCard).toHaveTextContent('Checked: Missed ✗ · Predicted rise vs Actual -3.2%');

    expect(screen.getByTestId('track-entry-WIF')).toHaveTextContent('Neutral · Wait vs Actual +0.1%');

    // Receipt drawer collapsed by default
    expect(screen.queryByTestId('verify-receipt-panel-row-bearish-hit')).not.toBeInTheDocument();

    // Expand JUP receipt -> Verified match + ?cluster=devnet Solscan link
    fireEvent.click(screen.getByTestId('verify-receipt-toggle-row-bearish-hit'));
    expect(screen.getByTestId('receipt-verify-status-row-bearish-hit')).toHaveTextContent(
      'Verified match',
    );
    expect(
      within(screen.getByTestId('verify-receipt-panel-row-bearish-hit')).getByRole('link', {
        name: /Solscan/i,
      }),
    ).toHaveAttribute(
      'href',
      'https://solscan.io/tx/5xDevnetMemoSig11111111111111111111111111111111111?cluster=devnet',
    );

    // Expand tampered BONK receipt -> Hash mismatch + mainnet Solscan link
    fireEvent.click(screen.getByTestId('verify-receipt-toggle-row-bullish-tampered'));
    expect(screen.getByTestId('receipt-verify-status-row-bullish-tampered')).toHaveTextContent(
      'Hash mismatch',
    );
    expect(
      within(screen.getByTestId('verify-receipt-panel-row-bullish-tampered')).getByRole('link', {
        name: /Solscan/i,
      }),
    ).toHaveAttribute(
      'href',
      'https://solscan.io/tx/5xMainnetMemoSig1111111111111111111111111111111111',
    );
  });

  it('guards loadTrackRecord with requestSeqRef + signal.aborted so slow stale fetches never overwrite newer state', async () => {
    let resolveSlowFirst!: (value: Response) => void;
    const slowFirstPromise = new Promise<Response>((resolve) => {
      resolveSlowFirst = resolve;
    });

    const stalePayload = buildMockTrackRecord(1, {
      totalLocked: 1,
      recentEntries: [
        {
          ...buildMockTrackRecord(1).recentEntries[0],
          id: 'stale-entry',
          symbol: 'STALE',
        },
      ],
    });
    const freshPayload = buildMockTrackRecord(1, {
      totalLocked: 25,
      recentEntries: [
        {
          ...buildMockTrackRecord(1).recentEntries[0],
          id: 'fresh-entry',
          symbol: 'FRESH',
        },
      ],
    });

    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(slowFirstPromise)
      .mockResolvedValueOnce(
        new Response(JSON.stringify(freshPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveTrackRecordSection />);

    // Trigger second fetch before first completes
    fireEvent.click(screen.getByRole('button', { name: /Syncing/i }));

    await waitFor(() => {
      expect(screen.getByTestId('track-record-total-count')).toHaveTextContent('25');
    });
    expect(screen.getByTestId('track-entry-FRESH')).toBeInTheDocument();

    // Now resolve the stale first fetch (even though its AbortController was aborted, mock ignores signal)
    await act(async () => {
      resolveSlowFirst(
        new Response(JSON.stringify(stalePayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByTestId('track-record-total-count')).toHaveTextContent('25');
    expect(screen.getByTestId('track-entry-FRESH')).toBeInTheDocument();
    expect(screen.queryByTestId('track-entry-STALE')).not.toBeInTheDocument();
  });

  it('aborts stalled track record fetch after 12s timeout and recovers on Retry ledger', async () => {
    vi.useFakeTimers();

    try {
      let callCount = 0;
      const fetchMock = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
          });
        }
        return Promise.resolve(
          new Response(JSON.stringify(buildMockTrackRecord(3)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      render(<LiveTrackRecordSection />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_050);
      });

      expect(screen.getByRole('alert')).toHaveTextContent(/timed out after 12 seconds/i);
      const retryBtn = screen.getByRole('button', { name: /Retry ledger/i });

      await act(async () => {
        fireEvent.click(retryBtn);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId('track-entry-JUP')).toHaveTextContent('Good time to take some profit');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Collapsed Judges Proof Drawer (ArchitectureProofStrip) & SiteFooter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps all proof metrics, pipeline, and API inspector collapsed inside Verify Data & Model (For Judges), and hides broken GitHub link in SiteFooter', async () => {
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
        <SiteFooter onNavigate={vi.fn()} onOpenJudgesProof={vi.fn()} />
      </>,
    );

    // Entire proof strip collapsed by default
    const toggle = screen.getByTestId('judge-proof-drawer-toggle');
    expect(toggle).toHaveTextContent('Verify Data & Model (For Judges)');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('judge-proof-drawer-content')).not.toBeInTheDocument();
    expect(screen.queryByTestId('backtest-metrics-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('architecture-dataset-summary')).not.toBeInTheDocument();

    // Expand drawer -> reveals live hydrated metrics, pipeline & inspector
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await waitFor(() => {
      expect(screen.getByTestId('backtest-metrics-strip')).toHaveTextContent('0.7842');
    });
    expect(screen.getByTestId('model-pipeline-flow')).toHaveTextContent(/Top-100/i);
    expect(screen.getByTestId('architecture-dataset-summary')).toHaveTextContent(/Nov 27 – Dec 9/);

    fireEvent.click(screen.getByRole('button', { name: 'GET /health' }));
    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"pro_analyst"');
    });

    // Footer includes quiet Model & Proof (Judges) button, hides GitHub link, and keeps CoinGecko link
    expect(screen.getByTestId('footer-judges-proof-btn')).toHaveTextContent('Model & Proof (Judges)');
    expect(screen.queryByRole('link', { name: 'GitHub' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Data powered by CoinGecko' })).toHaveAttribute(
      'href',
      COINGECKO_API_URL,
    );
    expect(document.body.textContent ?? '').not.toMatch(BANNED_AI_SLOP_RE);
  });
});
