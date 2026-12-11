import { render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { TopNav } from '../components/TopNav';
import { buildMockAudit } from './auditFixture';

// vitest runs with the web package as cwd (CSS ?raw imports are emptied by the test CSS pipeline).
const indexCss = readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

const WIDTHS = [320, 360, 390] as const;
const BREAKPOINTS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };

describe('viewport-fit=cover ships together with safe-area padding', () => {
  const viewport = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(indexHtml)?.[1] ?? '';
  const insets = ['top', 'right', 'bottom', 'left'].map((edge) => ({
    edge,
    used: new RegExp(`padding-${edge}:\\s*env\\(safe-area-inset-${edge}\\)`).test(indexCss),
  }));

  it('declares viewport-fit=cover and keeps width=device-width', () => {
    expect(viewport).toMatch(/width=device-width/);
    expect(viewport).toMatch(/viewport-fit=cover/);
  });

  it('pads every edge by its safe-area inset', () => {
    expect(insets.filter((i) => !i.used).map((i) => i.edge)).toEqual([]);
  });

  it('never has one without the other', () => {
    const cover = /viewport-fit=cover/.test(viewport);
    const padded = insets.every((i) => i.used);
    expect(cover).toBe(padded);
  });
});

describe.each(WIDTHS)('first screen at %ipx: verdict visible, no horizontal overflow', (width) => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the verdict and nothing wider than the viewport', async () => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
    window.dispatchEvent(new Event('resize'));
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const body = /\/api\/token\/[^/]+\/audit/.test(url) ? buildMockAudit() : { items: [] };
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
        );
      }),
    );

    const { container } = render(
      <div data-testid="vp-root">
        <TopNav currentPath="/" onNavigate={() => {}} />
        <LiveSellCheckHero />
      </div>,
    );
    await waitFor(() => {
      expect(screen.queryByTestId('sell-check-loading')).not.toBeInTheDocument();
    });

    // Verdict is present, non-empty, and not hidden by any ancestor.
    const verdict = (screen.queryByTestId('ensemble-action-pill') ??
      screen.getByTestId('exit-verdict-badge')) as HTMLElement;
    expect((verdict.textContent ?? '').trim().length).toBeGreaterThan(0);
    for (let el: HTMLElement | null = verdict; el; el = el.parentElement) {
      expect(el.hasAttribute('hidden')).toBe(false);
      expect(el.style.display).not.toBe('none');
      expect(/(^|\s)hidden(\s|$)/.test(el.getAttribute('class') ?? '')).toBe(false);
    }

    // jsdom has no layout engine: flag any fixed pixel width wider than the viewport.
    const risks: string[] = [];
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('*'))) {
      for (const token of (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)) {
        const m = /^(?:(sm|md|lg|xl|2xl):)?(min-w|w)-\[(\d+(?:\.\d+)?)px\]$/.exec(token);
        if (!m) continue;
        const bp = m[1] ? BREAKPOINTS[m[1]] : 0;
        if (bp <= width && Number(m[3]) > width) risks.push(`${el.localName}.${token}`);
      }
      for (const prop of ['width', 'minWidth'] as const) {
        const v = el.style[prop];
        if (v && /px$/.test(v) && Number.parseFloat(v) > width) risks.push(`${el.localName} style.${prop}=${v}`);
      }
    }
    expect(risks).toEqual([]);
  });
});
