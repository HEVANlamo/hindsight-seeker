import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { TopNav } from '../components/TopNav';
import { SOL_MINT, type TokenAuditResponse } from '../lib/exitSignal';
import { FEATURED_SOLANA_COINS } from '../lib/tokens';
import { buildMockAudit } from './auditFixture';

const VERDICT_LABELS = [
  'Strong Buy',
  'Buy',
  'Wait',
  'Sell',
  'Avoid',
] as const;

const CANONICAL_ERRORS = [
  'Coin not found',
  'Not tradable right now',
  'Network temporarily unavailable',
] as const;

const WEB_WIDTH = 1280;
const PHONE_WIDTH = 360;
const OVERFLOW_ONLY_WIDTHS = [320, 390] as const;

const BANNED_MAIN_SCREEN_WORDS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Brier', /\bBrier\b/i],
  ['ECE', /\bECE\b/],
  ['ROC-AUC / AUC', /\b(?:ROC-)?AUC\b/],
  ['bps', /\bbps\b/i],
  ['1D-CNN', /1D-CNN/i],
  ['LightGBM', /LightGBM/i],
  ['XGBoost', /XGBoost/i],
  ['ML Ensemble', /ML Ensemble/i],
  ['P25/P75', /\bP25\b|\bP75\b/i],
  ['slippage', /slippage/i],
  ['mint', /\bmints?\b/i],
  ['Solana Blink / Blink', /\bblink\b/i],
  ['.skr', /\.skr\b/i],
  ['ATR / RSI / MACD / EMA 9/21', /\b(?:ATR|RSI|MACD)\b|EMA\s*9\/21/i],
  ['multi-TF', /\bmulti-TF\b/i],
  ['R:R / TP1 / TP2 / SL / EV_net', /\b(?:R:R|TP1|TP2|SL|EV_net)\b/i],
  ['RugCheck / Jupiter / DEX / MWA', /\b(?:RugCheck|Jupiter|DEX|MWA)\b/i],
  ['analog tail drawdown', /analog tail drawdown/i],
  ['SHA-256', /SHA-256/i],
  ['45% Buys', /\b\d+%\s*Buys\b/i],
  ['exit plan', /\bexit plan\b/i],
  ["Liquidity isn't locked", /Liquidity isn't locked/i],
  ['$1k sell cost', /\$1k sell cost/i],
  ['Amount to cash out', /Amount to cash out/i],
  ['More Details', /More Details/i],
  ['Contract', /\bcontracts?\b/i],
  ['Analogs', /\banalogs?\b/i],
  ['raw wallet hash', /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/],
];

const OTHER_COIN_NAMES = FEATURED_SOLANA_COINS.filter((c) => c.mint !== SOL_MINT).map((c) => c.name);

type StateId = 'default' | 'loading' | 'error' | 'error-not-found' | 'old-data';

const STATES: readonly StateId[] = ['default', 'loading', 'error', 'error-not-found', 'old-data'];

function auditForState(state: StateId): TokenAuditResponse | null {
  switch (state) {
    case 'default':
      return buildMockAudit({ fetchedAt: new Date().toISOString() });
    case 'old-data':
      return buildMockAudit({
        cached: true,
        dataSource: 'geckoterminal_public',
        fetchedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
        warnings: ['served_stale_cache'],
      });
    default:
      return null;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFetchForState(state: StateId): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (!/\/api\/token\/[^/]+\/audit/.test(url)) {
        return Promise.resolve(json({ items: [] }));
      }
      if (state === 'loading') return new Promise<Response>(() => {});
      if (state === 'error') return Promise.reject(new TypeError('Failed to fetch'));
      if (state === 'error-not-found') return Promise.resolve(json({ error: 'not_found' }, 404));
      return Promise.resolve(json(auditForState(state)));
    }),
  );
  return urls;
}

const BLOCK_TAGS = new Set([
  'div', 'p', 'section', 'h1', 'h2', 'h3', 'h4', 'li', 'ul', 'nav', 'header', 'footer', 'form', 'main',
  'button', 'a', 'label', 'article', 'aside', 'br', 'text', 'svg',
]);

function isExcludedFromRender(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  if ((el as HTMLElement).style?.display === 'none') return true;
  if (/(^|\s)hidden(\s|$)/.test(el.getAttribute('class') ?? '')) return true;
  if (el.localName === 'style' || el.localName === 'script') return true;
  return false;
}

function renderedLines(root: Element): string[] {
  const lines: string[] = [];
  let cur = '';
  const flush = () => {
    const t = cur.replace(/\s+/g, ' ').trim();
    if (t) lines.push(t);
    cur = '';
  };
  let controlDepth = 0;
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      cur += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (isExcludedFromRender(el)) return;
    const tag = el.localName;
    if (tag === 'input') {
      flush();
      const placeholder = el.getAttribute('placeholder');
      const value = (el as HTMLInputElement).value;
      cur = value || placeholder || '';
      flush();
      return;
    }
    const isControl = tag === 'button' || tag === 'a';
    const block = BLOCK_TAGS.has(tag) && controlDepth === 0;
    if (block) flush();
    else cur += ' ';
    if (isControl) controlDepth += 1;
    el.childNodes.forEach(walk);
    if (isControl) controlDepth -= 1;
    if (block) flush();
    else cur += ' ';
  };
  walk(root);
  flush();
  return lines;
}

function renderedText(root: Element): string {
  return renderedLines(root).join('\n');
}

function accessibleAttributeTexts(root: Element): string[] {
  const out: string[] = [];
  const attrs = ['title', 'aria-label', 'placeholder', 'alt', 'aria-valuetext'];
  const visit = (el: Element) => {
    if (isExcludedFromRender(el)) return;
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v) out.push(v);
    }
    Array.from(el.children).forEach(visit);
  };
  visit(root);
  return out;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const BREAKPOINTS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };
const SAFE_WRAP_CLASS = /(^|\s)(truncate|break-all|break-words|break-anywhere|overflow-hidden|overflow-x-auto|overflow-x-scroll|text-ellipsis)(\s|$)/;

function findOverflowRisks(root: Element, width: number): string[] {
  const risks: string[] = [];
  const maxChars = Math.floor((width - 32) / 7);

  const hasWrapGuard = (el: Element | null): boolean => {
    for (let cur = el; cur && cur !== root.parentElement; cur = cur.parentElement) {
      if (SAFE_WRAP_CLASS.test(cur.getAttribute('class') ?? '')) return true;
    }
    return false;
  };

  const visit = (el: Element) => {
    if (isExcludedFromRender(el)) return;
    const cls = el.getAttribute('class') ?? '';
    for (const token of cls.split(/\s+/).filter(Boolean)) {
      const m = token.match(/^(?:(sm|md|lg|xl|2xl):)?(min-w|w)-\[(\d+(?:\.\d+)?)px\]$/);
      if (!m) continue;
      const bp = m[1] ? BREAKPOINTS[m[1]] : 0;
      const px = Number(m[3]);
      if (bp <= width && px > width) risks.push(`${el.localName}.${token} (${px}px > ${width}px)`);
    }
    const style = (el as HTMLElement).style;
    for (const prop of ['width', 'minWidth'] as const) {
      const v = style?.[prop];
      const px = v && /px$/.test(v) ? Number.parseFloat(v) : NaN;
      if (Number.isFinite(px) && px > width) risks.push(`${el.localName} style.${prop}=${v}`);
    }
    el.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        for (const tok of (child.textContent ?? '').split(/\s+/)) {
          if (tok.length > maxChars && !hasWrapGuard(el)) {
            risks.push(`unbreakable ${tok.length}-char token "${tok.slice(0, 24)}…" in <${el.localName}>`);
          }
        }
      }
    });
    Array.from(el.children).forEach(visit);
  };
  visit(root);
  return risks;
}

function setViewport(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  window.dispatchEvent(new Event('resize'));
}

async function renderFirstScreen(state: StateId, width: number) {
  setViewport(width);
  const urls = stubFetchForState(state);
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  (window.scrollTo as ReturnType<typeof vi.fn>).mockClear?.();

  const view = render(
    <div data-testid="first-screen-root">
      <TopNav currentPath="/" onNavigate={() => {}} />
      <LiveSellCheckHero />
    </div>,
  );

  if (state !== 'loading') {
    await waitFor(() => {
      expect(screen.queryByTestId('sell-check-loading')).not.toBeInTheDocument();
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const root = view.container.querySelector('[data-testid="first-screen-root"]') as HTMLElement;
  const scrollCalls =
    (window.scrollTo as ReturnType<typeof vi.fn>).mock.calls.length + scrollIntoView.mock.calls.length;
  return { root, urls, scrollCalls };
}

describe('First-screen proof contract', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  for (const state of STATES) {
    for (const width of [WEB_WIDTH, PHONE_WIDTH]) {
      it(`${state} @ ${width}px: zero banned jargon, zero Amount-to-cash-out/More-Details clutter, clean coin & verdict`, async () => {
        const { root, scrollCalls } = await renderFirstScreen(state, width);
        expect(scrollCalls).toBe(0);

        const text = renderedText(root);
        const attrs = accessibleAttributeTexts(root).join('\n');

        const bannedInText = BANNED_MAIN_SCREEN_WORDS.filter(([, re]) => re.test(text)).map(([n]) => n);
        expect(bannedInText).toEqual([]);

        const bannedInAttrs = BANNED_MAIN_SCREEN_WORDS.filter(([, re]) => re.test(attrs)).map(([n]) => n);
        expect(bannedInAttrs).toEqual([]);

        const noInputs = root.cloneNode(true) as Element;
        noInputs.querySelectorAll('input').forEach((n) => n.remove());
        const textWithoutInputs = renderedText(noInputs);
        const otherCoins = OTHER_COIN_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(textWithoutInputs));
        expect(otherCoins).toEqual([]);

        expect(text).not.toMatch(/\bNaN\b|\bundefined\b|\bnull\b|Infinity/);
        expect(findOverflowRisks(root, width)).toEqual([]);

        expect(root.querySelector('[data-testid="hero-amount-selector"]')).toBeNull();
        expect(root.querySelector('[data-testid="more-details-drawer-toggle"]')).toBeNull();
        expect(text).not.toMatch(/Should you sell now or wait\?/i);

        if (state === 'default' || state === 'old-data') {
          const coinEl = root.querySelector('[data-testid="first-screen-coin"]') as HTMLElement;
          expect(coinEl).not.toBeNull();
          expect(normalize(renderedText(coinEl))).toMatch(/\bSolana\b/);

          const verdict = root.querySelector('[data-testid="ensemble-action-pill"]') as HTMLElement;
          expect(verdict).not.toBeNull();
          expect((VERDICT_LABELS as readonly string[])).toContain(normalize(renderedText(verdict)));

          const sellCta = root.querySelector('[data-testid="cash-out-cta"]') as HTMLElement;
          expect(sellCta).not.toBeNull();
          expect(normalize(renderedText(sellCta))).toBe('Sell');
          expect(sellCta).not.toHaveAttribute('disabled');
        } else if (state === 'loading') {
          expect(root.querySelector('[data-testid="sell-check-loading"]')).not.toBeNull();
        } else {
          const expected = state === 'error' ? 'Network temporarily unavailable' : 'Coin not found';
          const present = CANONICAL_ERRORS.filter((m) => text.includes(m));
          expect(present).toEqual([expected]);
        }
      });
    }

    for (const width of OVERFLOW_ONLY_WIDTHS) {
      it(`${state} @ ${width}px: no horizontal overflow`, async () => {
        const { root } = await renderFirstScreen(state, width);
        expect(findOverflowRisks(root, width)).toEqual([]);
      });
    }
  }

  it('default: SOL is the default coin and Sell opens the Web Sell modal without banned jargon', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/api/trade/guard')) {
          return Promise.resolve(
            json({
              available: true,
              allowed: true,
              severity: 'SAFE',
              priceImpactPct: 0.05,
              jupiterImpliedPriceUsd: 118.2,
              quote: { outAmount: '99800000' },
              reasons: [],
            }),
          );
        }
        return Promise.resolve(json(buildMockAudit({ fetchedAt: new Date().toISOString() })));
      }),
    );

    const { urls } = await renderFirstScreen('default', PHONE_WIDTH);
    expect(urls.some((u) => u.includes(`/api/token/${SOL_MINT}/audit`))).toBe(true);

    fireEvent.click(screen.getByTestId('cash-out-cta'));
    const modal = screen.getByTestId('web-sell-modal');
    expect(modal).toBeInTheDocument();
    const modalText = renderedText(modal);
    const bannedInModal = BANNED_MAIN_SCREEN_WORDS
      .filter(([name]) => name !== 'RugCheck / Jupiter / DEX / MWA')
      .filter(([, re]) => re.test(modalText))
      .map(([n]) => n);
    expect(bannedInModal).toEqual([]);
  });

  it('index.html declares device-width viewport and clean title without banned jargon', () => {
    expect(indexHtml).toMatch(/<meta\s+name="viewport"\s+content="[^"]*width=device-width/);
    expect(indexHtml).toMatch(/<title>Hindsight — Solana Sell Timing &amp; Safety Check<\/title>/);
    const textual = (indexHtml.match(/<title>[^<]*<\/title>|content="[^"]*"/g) ?? []).join('\n');
    const bad = BANNED_MAIN_SCREEN_WORDS.filter(([, re]) => re.test(textual)).map(([name]) => name);
    expect(bad).toEqual([]);
  });
});
