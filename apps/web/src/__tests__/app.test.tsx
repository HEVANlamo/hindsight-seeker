import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import workerEntry from '../../worker/index';
import { App } from '../App';
import { ArchitectureProofStrip } from '../components/ArchitectureProofStrip';
import { DeviceScreenshotFrame } from '../components/DeviceScreenshotFrame';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import type { TokenAuditResponse } from '../lib/exitSignal';
import { COINGECKO_API_URL, formatUsd } from '../lib/tokens';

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
    exitReality: {
      available: true,
      tradeSizeUsd: 1000,
      exit1kUsd: 994.2,
      exitSlippagePct: 0.58,
      exitLossUsd: 5.8,
      priceImpactPct: 0.04,
    },
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: '2026-12-09T02:00:00.000Z',
    warnings: [],
    ...overrides,
  };
}

describe('LiveSellCheckHero', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches live token audit data and updates readouts when preset chips or keyboard target change', async () => {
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

    // Near 24h peak -> SELL ZONE
    expect(screen.getByTestId('exit-verdict-badge')).toHaveTextContent('SELL ZONE');
    expect(screen.getByTestId('exit-reality-readout')).toHaveTextContent('Keep ~$994.20');

    // 24h range micro-legend + live price radar pulse marker + target ring marker
    const rangeLegend = screen.getByTestId('range-gauge-legend');
    expect(rangeLegend).toHaveTextContent('Live Price');
    expect(rangeLegend).toHaveTextContent('Drag target');
    expect(screen.getByTestId('range-live-marker')).toBeInTheDocument();
    expect(screen.getByTestId('range-live-pulse')).toHaveClass('hindsight-radar-pulse');
    expect(screen.getByTestId('range-live-pulse')).toHaveClass('motion-reduce:animate-none');
    expect(screen.getByTestId('range-target-marker')).toBeInTheDocument();

    // Default +15% target on $118.40 -> $136.16
    expect(screen.getByTestId('target-readout-price')).toHaveTextContent('$136.16');
    expect(screen.getByTestId('target-readout-delta')).toHaveTextContent('+15.00% vs spot');

    // Click +30% preset -> $153.92
    fireEvent.click(screen.getByRole('button', { name: '+30%' }));
    expect(screen.getByTestId('target-readout-price')).toHaveTextContent('$153.92');
    expect(screen.getByTestId('target-readout-delta')).toHaveTextContent('+30.00% vs spot');

    // Click -8% Dip preset -> $108.93
    fireEvent.click(screen.getByRole('button', { name: '-8% Dip' }));
    expect(screen.getByTestId('target-readout-price')).toHaveTextContent('$108.93');
    expect(screen.getByTestId('target-readout-delta')).toHaveTextContent('-8.00% vs spot');

    // Keyboard ArrowUp nudges target higher
    const slider = screen.getByRole('slider', { name: /Sell target price for SOL/i });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(screen.getByTestId('target-readout-price')).not.toHaveTextContent('$108.93');

    // Pointer drag on SVG updates target price smoothly
    const chartSvg = screen.getByLabelText(/SOL 24-hour price curve with draggable sell target/i);
    vi.spyOn(chartSvg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 224,
      right: 520,
      width: 520,
      height: 224,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(chartSvg, { pointerId: 1, clientY: 40 });
    fireEvent.pointerMove(chartSvg, { pointerId: 1, clientY: 36 });
    fireEvent.pointerUp(chartSvg, { pointerId: 1, clientY: 36 });
    expect(screen.getByTestId('target-readout-delta')).toHaveTextContent(/\+.*% vs spot/);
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
        /Live SOL feed could not be reached/i,
      );
    });
    expect(screen.queryByTestId('live-spot-price')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry live quote/i }));

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$118.40');
    });
  });

  it('shows retry alert instead of a blank card when API returns HTTP 200 without a live spot price', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildMockAudit({
            found: false,
            pooled: false,
            token: null,
            primaryPool: null,
            ohlcvHourly: { available: false, candles: [] },
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveSellCheckHero />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Live spot price is temporarily unavailable/i);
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
});

describe('DeviceScreenshotFrame', () => {
  it('renders the miniature Sunlit Glass UI preview when screenshot PNG fails to load', () => {
    render(
      <DeviceScreenshotFrame
        screen="sellCheck"
        alt="Sell Check preview"
        srcOverride="/media/missing-screenshot.png"
      />,
    );

    const img = screen.getByAltText('Sell Check preview');
    fireEvent.error(img);

    // Fallback miniature UI stays visible and broken img is unmounted
    expect(screen.getByTestId('device-fallback-sellCheck')).toBeInTheDocument();
    expect(screen.queryByAltText('Sell Check preview')).not.toBeInTheDocument();
    expect(screen.getByText(/Pre-Trade Guard/i)).toBeInTheDocument();
  });

  it('displays the real PNG screenshot once loaded with valid dimensions', () => {
    render(
      <DeviceScreenshotFrame
        screen="pastExits"
        alt="Past Exits screenshot"
        srcOverride="/media/02-past-exits.png"
      />,
    );

    const img = screen.getByAltText('Past Exits screenshot') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', { value: 1080, configurable: true });
    fireEvent.load(img);

    expect(screen.queryByTestId('device-fallback-pastExits')).not.toBeInTheDocument();
    expect(screen.getByAltText('Past Exits screenshot')).toBeVisible();
  });
});

describe('App routing, legal pages, and CoinGecko attribution', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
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

  it('includes clickable Data by CoinGecko links in both Hero trust row and Footer, and routes to /privacy and /terms', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });

    const cgLinks = screen.getAllByRole('link', { name: 'Data by CoinGecko' });
    expect(cgLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of cgLinks) {
      expect(link).toHaveAttribute('href', COINGECKO_API_URL);
    }

    // Navigate to /privacy
    fireEvent.click(screen.getByRole('link', { name: 'Privacy' }));
    expect(window.location.pathname).toBe('/privacy');
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText(/never accesses, stores, transmits, or sees your private keys/i)).toBeInTheDocument();

    // Navigate to /terms
    fireEvent.click(screen.getByRole('link', { name: 'Terms' }));
    expect(window.location.pathname).toBe('/terms');
    expect(screen.getByRole('heading', { name: 'Terms of Use' })).toBeInTheDocument();
    expect(screen.getByText(/not financial advice/i)).toBeInTheDocument();

    // Return home
    fireEvent.click(screen.getByRole('button', { name: /Back to Hindsight/i }));
    expect(window.location.pathname).toBe('/');
    expect(
      screen.getByRole('heading', { name: /Know when to take profit or hold on Solana/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });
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

    // Click Architecture in desktop nav while on /privacy
    fireEvent.click(screen.getByRole('link', { name: 'Architecture' }));
    expect(window.location.pathname).toBe('/');
    expect(window.location.hash).toBe('#architecture');
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByTestId('live-spot-price')).toBeInTheDocument();
    });
  });
});

describe('ArchitectureProofStrip live endpoint inspector', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches and pretty-prints JSON when a judge clicks an endpoint pill', async () => {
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
      if (String(url).includes('/api/hindsight/daily')) {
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

    // Trigger slow request first, then fast /health request immediately
    fireEvent.click(screen.getByRole('button', { name: 'GET /api/hindsight/daily' }));
    fireEvent.click(screen.getByRole('button', { name: 'GET /health' }));

    await waitFor(() => {
      expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"endpoint": "health"');
    });

    // Now resolve the older slow request — panel must NOT revert to stale daily payload
    resolveSlow(
      new Response(JSON.stringify({ stale: 'daily-should-not-win' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('endpoint-inspector-panel')).toHaveTextContent('"endpoint": "health"');
    expect(screen.getByTestId('endpoint-inspector-panel')).not.toHaveTextContent(
      'daily-should-not-win',
    );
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
      new Request('https://hindsight.app/api/hindsight/endless?cursor=0&limit=5'),
      env,
    );
    expect(apiRes.status).toBe(200);
    expect(apiRes.headers.get('x-hindsight-proxy')).toBe('same-origin');
    expect(upstreamFetch).toHaveBeenCalledWith(
      'https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/endless?cursor=0&limit=5',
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
