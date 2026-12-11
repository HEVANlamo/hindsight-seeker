import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { SOL_MINT, type TokenAuditResponse } from '../lib/exitSignal';
import { buildMockAudit } from './auditFixture';

const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

function auditFor(mint: string, name: string, symbol: string, priceUsd: number): TokenAuditResponse {
  const base = buildMockAudit();
  return {
    ...base,
    mint,
    token: { ...base.token!, name, symbol, priceUsd },
    primaryPool: { ...base.primaryPool!, priceUsd },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface Deferred {
  resolve: (r: Response) => void;
  promise: Promise<Response>;
}

function deferred(): Deferred {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>((res) => {
    resolve = res;
  });
  return { resolve, promise };
}

describe('coin A -> B race: a late response for A never overwrites B', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stub(handlers: Record<string, () => Promise<Response>>) {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const m = /\/api\/token\/([^/]+)\/audit/.exec(url);
        if (!m) return Promise.resolve(jsonResponse({ items: [] }));
        const handler = handlers[decodeURIComponent(m[1])];
        return handler ? handler() : Promise.reject(new TypeError('Failed to fetch'));
      }),
    );
  }

  it('A is slow, B answers first, A answers late: screen stays on B', async () => {
    const a = deferred();
    stub({
      [SOL_MINT]: () => a.promise,
      [JUP_MINT]: () => Promise.resolve(jsonResponse(auditFor(JUP_MINT, 'Jupiter', 'JUP', 0.85))),
    });

    const view = render(<LiveSellCheckHero selectedMint={SOL_MINT} />);
    view.rerender(<LiveSellCheckHero selectedMint={JUP_MINT} />);

    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    });

    await act(async () => {
      a.resolve(jsonResponse(auditFor(SOL_MINT, 'Solana', 'SOL', 118.4)));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    expect(screen.getByTestId('first-screen-coin')).not.toHaveTextContent('Solana');
    expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.85');
  });

  it('A is slow and fails late, B already loaded: no error overwrites B', async () => {
    const a = deferred();
    stub({
      [SOL_MINT]: () => a.promise,
      [JUP_MINT]: () => Promise.resolve(jsonResponse(auditFor(JUP_MINT, 'Jupiter', 'JUP', 0.85))),
    });

    const view = render(<LiveSellCheckHero selectedMint={SOL_MINT} />);
    view.rerender(<LiveSellCheckHero selectedMint={JUP_MINT} />);
    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    });

    await act(async () => {
      a.resolve(jsonResponse({ error: 'not_found' }, 404));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    expect(screen.queryByText('Coin not found')).not.toBeInTheDocument();
  });

  it('B is slow, A answers first: A is never shown as B', async () => {
    const b = deferred();
    stub({
      [SOL_MINT]: () => Promise.resolve(jsonResponse(auditFor(SOL_MINT, 'Solana', 'SOL', 118.4))),
      [JUP_MINT]: () => b.promise,
    });

    const view = render(<LiveSellCheckHero selectedMint={SOL_MINT} />);
    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Solana');
    });
    view.rerender(<LiveSellCheckHero selectedMint={JUP_MINT} />);

    await act(async () => {
      b.resolve(jsonResponse(auditFor(JUP_MINT, 'Jupiter', 'JUP', 0.85)));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    });
    expect(screen.getByTestId('first-screen-coin')).not.toHaveTextContent('Solana');
  });

  it('clicking tab A -> B while A is still pending: late response for A never overwrites B', async () => {
    const a = deferred();
    stub({
      [SOL_MINT]: () => a.promise,
      [JUP_MINT]: () => Promise.resolve(jsonResponse(auditFor(JUP_MINT, 'Jupiter', 'JUP', 0.85))),
    });

    render(<LiveSellCheckHero />);
    fireEvent.click(screen.getByRole('tab', { name: 'JUP' }));

    await waitFor(() => {
      expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    });

    await act(async () => {
      a.resolve(jsonResponse(auditFor(SOL_MINT, 'Solana', 'SOL', 118.4)));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('first-screen-coin')).toHaveTextContent('Jupiter');
    expect(screen.getByTestId('first-screen-coin')).not.toHaveTextContent('Solana');
    expect(screen.getByTestId('live-spot-price')).toHaveTextContent('$0.85');
  });
});
