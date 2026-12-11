/**
 * STEP 2 — FIRST-SCREEN CONTRACT (exit gate for steps 3-5).
 *
 * Renders the first screen (TopNav + LiveSellCheckHero) with the existing jsdom harness, drawers collapsed,
 * no scroll, no tap, and reads the RENDERED text (DOM text nodes + accessible attributes), never source.
 *
 * Contract per state (see EXPECTATIONS below):
 *   - exactly one coin, named by its own full name + ticker (`first-screen-coin`)
 *   - exactly one verdict element from { Sell now, Sell some, Hold }
 *   - exactly one `$` amount sourced from the selected $100 / $500 / $1,000 chip (`hero-receive-1k`)
 *   - exactly one primary action 'Sell ↗' (`cash-out-cta`)
 *   - zero banned words outside collapsed drawers
 *   - no horizontal overflow at 320 / 360 / 390 / web width (static DOM heuristic: jsdom has no layout engine)
 *
 * PENDING MECHANISM: Steps 1/3/4 are implemented concurrently. Clauses listed in PENDING are expected to fail
 * until the named step lands. In the default (lenient) mode a pending clause that fails prints a loud
 * `[PENDING <step>]` warning instead of failing the suite; a pending clause that already passes prints
 * `[PENDING-NOW-GREEN]` so the entry can be deleted. Every other clause is a hard failure.
 *
 * SHIP GATE: run with FIRST_SCREEN_STRICT=1 — every PENDING entry is ignored and every clause is hard.
 *   FIRST_SCREEN_STRICT=1 npx vitest run src/__tests__/firstScreen.test.tsx   (from apps/web)
 *
 * TEXT DUMP for the Beginner sign-off (untracked scratch path, never committed):
 *   FIRST_SCREEN_DUMP_PATH=/some/scratch/file.txt npx vitest run src/__tests__/firstScreen.test.tsx
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import { LiveSellCheckHero } from '../components/LiveSellCheckHero';
import { TopNav } from '../components/TopNav';
import { SOL_MINT, type TokenAuditResponse } from '../lib/exitSignal';
import { FEATURED_SOLANA_COINS } from '../lib/tokens';

// ---------------------------------------------------------------------------------------------------------
// Contract constants
// ---------------------------------------------------------------------------------------------------------

const STRICT = process.env.FIRST_SCREEN_STRICT === '1';
const DUMP_PATH = process.env.FIRST_SCREEN_DUMP_PATH ?? '';

const VERDICT_LABELS = ['Sell now', 'Sell some', 'Hold'] as const;
const PRIMARY_ACTION_LABEL = 'Sell ↗';
const CHIPS = [
  { label: '$100', usd: 100 },
  { label: '$500', usd: 500 },
  { label: '$1,000', usd: 1000 },
] as const;
const CANONICAL_ERRORS = [
  'Coin not found',
  'Not tradable right now',
  'Network temporarily unavailable',
] as const;

const WEB_WIDTH = 1280;
const PHONE_WIDTH = 360;
const OVERFLOW_ONLY_WIDTHS = [320, 390] as const;

const BANNED_WORDS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Blink', /blink/i],
  ['mint', /\bmints?\b/i],
  ['slippage', /slippage/i],
  ['SPL', /\bSPL\b/i],
  ['RPC', /\bRPC\b/i],
  ['DEX', /\bDEXs?\b/i],
  ['LP:', /\bLP:/],
  ['SIWS', /\bSIWS\b/i],
  ['MWA', /\bMWA\b/i],
  ['SKR', /\bSKR\b/i],
  ['.skr', /\.skr\b/i],
  ['Memo', /\bmemos?\b/i],
  ['ensemble', /ensemble/i],
  ['1D-CNN', /1D-CNN/i],
  ['LightGBM', /LightGBM/i],
  ['Analogs', /\banalogs?\b/i],
  ['Contract', /\bcontracts?\b/i],
  ['R:R', /\bR:R\b/],
  ['Paid Boost', /paid\s+boost/i],
  ['bags', /\bbags?\b/i],
  ['clips', /\bclips?\b/i],
  // any raw wallet hash: full base58 address or an ellipsified one (7xKX…Ab3q / 7xKX...Ab3q)
  ['raw wallet hash', /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/],
  ['raw wallet hash (short)', /\b[1-9A-HJ-NP-Za-km-z]{3,8}(?:…|\.{2,3})[1-9A-HJ-NP-Za-km-z]{3,8}\b/],
];

// Full names of every featured coin except the default SOL (case-sensitive: tickers like BONK are allowed).
const OTHER_COIN_NAMES = FEATURED_SOLANA_COINS.filter((c) => c.mint !== SOL_MINT).map((c) => c.name);

// ---------------------------------------------------------------------------------------------------------
// PENDING expectations: `${state}/${clause}` or `*/${clause}` -> the step that must turn it green.
// Final Editor: ship gate runs with FIRST_SCREEN_STRICT=1 and ignores this table.
// ---------------------------------------------------------------------------------------------------------

const PENDING: Record<string, string> = {};
const PENDING_INDEX_HTML_BANNED = '';

// ---------------------------------------------------------------------------------------------------------
// States and fixtures
// ---------------------------------------------------------------------------------------------------------

type StateId =
  | 'default'
  | 'loading'
  | 'error'
  | 'error-not-found'
  | 'quote-pending'
  | 'old-data'
  | 'dust'
  | 'unroutable';

const STATES: readonly StateId[] = [
  'default',
  'loading',
  'error',
  'error-not-found',
  'quote-pending',
  'old-data',
  'dust',
  'unroutable',
];

function buildAudit(overrides: Partial<TokenAuditResponse> = {}): TokenAuditResponse {
  const candles = Array.from({ length: 24 }, (_, idx) => {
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
    mint: SOL_MINT,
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
    ohlcvHourly: { available: true, candles },
    topHolders: { available: true, top10Pct: 18.4 },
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
      updatedAt: new Date().toISOString(),
    },
    rugCheck: {
      available: true,
      mint: SOL_MINT,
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
      mint: SOL_MINT,
      evaluatedAt: new Date().toISOString(),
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
      takeProfitZone: { tp1Usd: 127.87, tp2Usd: 134.98, tp1Pct: 8.0, tp2Pct: 14.0 },
      stopLossZone: { slUsd: 111.3, slPct: 6.0 },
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
      frictionBpsAssumed: 50,
      frictionAdjustedCorrectSignals: 13,
      frictionAdjustedHitRatePct: 54.2,
      recentSignals: [],
    },
    dataSource: 'coingecko_pro',
    cached: false,
    fetchedAt: new Date().toISOString(),
    warnings: [],
    ...overrides,
  };
}

/**
 * Fixture notes (state -> trigger). Old-data / unroutable / pending triggers are the existing audit fields
 * (`cached`, `dataSource`, `fetchedAt`, `warnings`, `pooled`, `exitReality.available/unavailableReason`);
 * if Steps 1/4 choose a different trigger, only this table needs to change.
 */
function auditForState(state: StateId): TokenAuditResponse | null {
  switch (state) {
    case 'default':
    case 'dust':
      return buildAudit();
    case 'quote-pending':
      return buildAudit({
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
          unavailableReason: 'quote_pending',
        },
      });
    case 'old-data':
      return buildAudit({
        cached: true,
        dataSource: 'geckoterminal_public',
        fetchedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
        warnings: ['served_stale_cache'],
      });
    case 'unroutable':
      return buildAudit({
        pooled: false,
        primaryPool: null,
        exitReality: {
          available: false,
          tradeSizeUsd: 1000,
          exit1kUsd: null,
          exitSlippagePct: null,
          exitLossUsd: null,
          priceImpactPct: null,
          unavailableReason: 'no_route',
        },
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

// ---------------------------------------------------------------------------------------------------------
// Rendered-text reader (DOM text nodes, not source)
// ---------------------------------------------------------------------------------------------------------

const BLOCK_TAGS = new Set([
  'div', 'p', 'section', 'h1', 'h2', 'h3', 'h4', 'li', 'ul', 'nav', 'header', 'footer', 'form', 'main',
  'button', 'a', 'label', 'article', 'aside', 'br', 'text', 'svg',
]);

function isExcludedFromRender(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  if ((el as HTMLElement).style?.display === 'none') return true;
  if (/(^|\s)hidden(\s|$)/.test(el.getAttribute('class') ?? '')) return true;
  if (el.localName === 'style' || el.localName === 'script') return true;
  if (el.localName === 'details' && !el.hasAttribute('open')) return false; // summary still renders; handled below
  // Expanded drawer bodies are checked separately by `drawers-collapsed`.
  if (/drawer-content$/.test(el.getAttribute('data-testid') ?? '')) return true;
  return false;
}

function renderedLines(root: Element, decorate = false): string[] {
  const lines: string[] = [];
  let cur = '';
  const flush = () => {
    const t = cur.replace(/\s+/g, ' ').trim();
    if (t) lines.push(t);
    cur = '';
  };
  let controlDepth = 0; // inside a button/link the label stays on one line
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      cur += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (isExcludedFromRender(el)) return;
    const tag = el.localName;
    if (tag === 'details' && !el.hasAttribute('open')) {
      const summary = el.querySelector('summary');
      if (summary) walk(summary);
      return;
    }
    if (tag === 'input') {
      flush();
      const placeholder = el.getAttribute('placeholder');
      const value = (el as HTMLInputElement).value;
      cur = decorate ? `(input: ${value || placeholder || ''})` : value || placeholder || '';
      flush();
      return;
    }
    const isControl = tag === 'button' || tag === 'a';
    const block = BLOCK_TAGS.has(tag) && controlDepth === 0;
    if (block) flush();
    else cur += ' ';
    const wrap = decorate && isControl;
    if (wrap) cur += tag === 'button' ? '[' : '<';
    if (isControl) controlDepth += 1;
    el.childNodes.forEach(walk);
    if (isControl) controlDepth -= 1;
    if (wrap) cur += tag === 'button' ? ']' : '>';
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

/** Text with the amount selector (the $100/$500/$1,000 chips + custom `$`) removed. */
function textOutsideChips(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('[data-testid="hero-amount-selector"]').forEach((n) => n.remove());
  return renderedText(clone);
}

const DOLLAR_RE = /\$\s?\d[\d,]*(?:\.\d+)?/g;

function dollarAmounts(text: string): string[] {
  return text.match(DOLLAR_RE) ?? [];
}

function parseUsd(text: string): number {
  return Number(text.replace(/[^0-9.]/g, ''));
}

// ---------------------------------------------------------------------------------------------------------
// Static horizontal-overflow heuristic (jsdom has no layout engine)
// ---------------------------------------------------------------------------------------------------------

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
    if (el.localName === 'svg') {
      const w = Number.parseFloat(el.getAttribute('width') ?? '');
      if (Number.isFinite(w) && w > width) risks.push(`svg width=${w}`);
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

// ---------------------------------------------------------------------------------------------------------
// Contract evaluation
// ---------------------------------------------------------------------------------------------------------

interface Check {
  clause: string;
  ok: boolean;
  detail: string;
}

const TIMESTAMP_RE =
  /\b\d{1,2}:\d{2}\b|\bago\b|\bupdated\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;

function evaluate(state: StateId, root: Element, width: number, scrollCalls: number): Check[] {
  const checks: Check[] = [];
  const add = (clause: string, ok: boolean, detail = '') => checks.push({ clause, ok, detail });

  const text = renderedText(root);
  const attrs = accessibleAttributeTexts(root);
  const q = (sel: string) => Array.from(root.querySelectorAll(sel));
  const buttonsAndLinks = q('button, a, [role="button"]');
  const labelOf = (el: Element) => normalize(renderedText(el));
  const sellState = state === 'default' || state === 'quote-pending' || state === 'old-data' || state === 'dust' || state === 'unroutable';

  // ---- common ----
  add('no-scroll-no-tap', scrollCalls === 0, `scroll calls=${scrollCalls}`);

  const expandedToggles = q('[aria-expanded="true"]').filter((el) => !/navigation/i.test(el.getAttribute('aria-label') ?? ''));
  const openDrawers = q('[data-testid$="drawer-content"]');
  add(
    'drawers-collapsed',
    expandedToggles.length === 0 && openDrawers.length === 0,
    `expanded toggles=${expandedToggles.length}, open drawer bodies=${openDrawers.length}`,
  );

  const bannedInText = BANNED_WORDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  add('banned-words-text', bannedInText.length === 0, `found: ${bannedInText.join(', ')}`);

  const attrBlob = attrs.join('\n');
  const bannedInAttrs = BANNED_WORDS.filter(([, re]) => re.test(attrBlob)).map(([name]) => name);
  add('banned-words-attrs', bannedInAttrs.length === 0, `found: ${bannedInAttrs.join(', ')} in ${JSON.stringify(attrs.filter((a) => BANNED_WORDS.some(([, re]) => re.test(a))))}`);

  const noInputs = root.cloneNode(true) as Element;
  noInputs.querySelectorAll('input').forEach((n) => n.remove());
  const textWithoutInputs = renderedText(noInputs);
  const otherCoins = OTHER_COIN_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(textWithoutInputs));
  add('only-one-coin-named', otherCoins.length === 0, `other coin names: ${otherCoins.join(', ')}`);

  add('no-garbage-figures', !/\bNaN\b|\bundefined\b|\bnull\b|Infinity|\$\s?-|\$0(?:\.0+)?(?![\d.])/.test(text), 'NaN/undefined/null/Infinity/$-/$0 in rendered text');

  const overflow = findOverflowRisks(root, width);
  add('no-horizontal-overflow', overflow.length === 0, overflow.slice(0, 4).join(' | '));

  // ---- coin ----
  const coins = q('[data-testid="first-screen-coin"]');
  const coinText = coins[0] ? labelOf(coins[0]) : '';
  if (sellState) {
    add('one-coin', coins.length === 1, `first-screen-coin count=${coins.length}`);
    add('coin-full-name-and-ticker', /\bSolana\b/.test(coinText) && /\bSOL\b/.test(coinText), `coin text="${coinText}"`);
  } else {
    add('one-coin', coins.length <= 1, `first-screen-coin count=${coins.length}`);
  }

  // ---- verdict ----
  const verdicts = q('[data-testid="ensemble-action-pill"], [data-testid="exit-verdict-badge"]');
  const verdictLabel = verdicts[0] ? labelOf(verdicts[0]) : '';
  const stray = q('span, div, p, button, a').filter(
    (el) => !verdicts.includes(el) && !verdicts.some((v) => v.contains(el)) && (VERDICT_LABELS as readonly string[]).includes(labelOf(el)) && el.children.length === 0,
  );
  if (state === 'default' || state === 'quote-pending' || state === 'old-data' || state === 'dust') {
    add('one-verdict', verdicts.length === 1, `verdict elements=${verdicts.length}`);
    add('verdict-label', (VERDICT_LABELS as readonly string[]).includes(verdictLabel), `verdict="${verdictLabel}" not in {${VERDICT_LABELS.join(', ')}}`);
    add('no-second-verdict', stray.length === 0, `stray verdict-word elements=${stray.length}`);
  } else if (state === 'unroutable') {
    add('one-verdict', verdicts.length <= 1, `verdict elements=${verdicts.length}`);
    if (verdicts.length === 1) add('verdict-label', (VERDICT_LABELS as readonly string[]).includes(verdictLabel), `verdict="${verdictLabel}"`);
  } else {
    add('no-verdict-without-data', verdicts.length === 0, `verdict elements=${verdicts.length}`);
  }

  // ---- amount ($ sourced from selected chip) ----
  const amounts = q('[data-testid="hero-receive-1k"]');
  const amountText = amounts[0] ? labelOf(amounts[0]) : '';
  if (state === 'default' || state === 'dust') {
    const figs = dollarAmounts(amountText);
    const value = figs.length === 1 ? parseUsd(figs[0]) : NaN;
    const sources = state === 'dust' ? [{ label: 'Holding ($3)', usd: 2.5 }] : CHIPS;
    const chip = sources.find((c) => value <= c.usd && value >= c.usd * 0.95);
    add('one-amount', amounts.length === 1 && figs.length === 1, `amount elements=${amounts.length}, "$" figures="${amountText}"`);
    add('amount-sourced-from-chip', Boolean(chip), `amount=${value} is not within 5% below any selected chip of ${sources.map((c) => c.label).join('/')}`);
  } else {
    add('no-amount-without-quote', amounts.length === 0 || dollarAmounts(amountText).length === 0, `amount text="${amountText}"`);
  }

  // ---- primary action ----
  const actions = q('[data-testid="cash-out-cta"]');
  const arrowActions = buttonsAndLinks.filter((el) => /↗/.test(labelOf(el)));
  if (state === 'default' || state === 'quote-pending' || state === 'old-data') {
    add('one-primary-action', actions.length === 1 && arrowActions.length === 1, `cash-out-cta=${actions.length}, ↗ actions=${arrowActions.length}`);
    add('primary-action-label', actions[0] ? labelOf(actions[0]) === PRIMARY_ACTION_LABEL : false, `label="${actions[0] ? labelOf(actions[0]) : ''}" expected "${PRIMARY_ACTION_LABEL}"`);
    const a = actions[0];
    add('primary-action-enabled', Boolean(a) && !a.hasAttribute('disabled') && a.getAttribute('aria-disabled') !== 'true', 'Sell ↗ must stay openable (old data / pending quote)');
  } else if (state === 'dust') {
    add('dust-at-most-one-primary-action', actions.length <= 1, `cash-out-cta=${actions.length} (dust policy undefined by contract)`);
  } else if (state === 'unroutable') {
    const sellish = buttonsAndLinks.filter((el) => /^(Sell|Cash Out)\b/i.test(labelOf(el)));
    add('unroutable-no-sell-action', actions.length === 0 && sellish.length === 0, `cash-out-cta=${actions.length}, Sell/Cash Out actions=${sellish.length}`);
    const cant = buttonsAndLinks.filter(
      (el) => /Can[’']t sell right now/.test(labelOf(el)) && (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'),
    );
    add('unroutable-disabled-cant-sell', cant.length === 1, `disabled "Can't sell right now" controls=${cant.length}`);
  } else {
    add('no-primary-action-without-data', actions.length === 0, `cash-out-cta=${actions.length}`);
  }
  if (sellState) {
    const legacy = buttonsAndLinks.filter((el) => /^Cash Out/i.test(labelOf(el)));
    add('no-legacy-cash-out-label', legacy.length === 0, `"Cash Out" controls=${legacy.length}`);
  }

  // ---- state specifics ----
  if (state === 'default') {
    add('no-old-data-chip', !/\bOld data\b/.test(text), 'default must not show Old data');
  }
  if (state === 'loading') {
    add('loading-skeleton', q('[data-testid="sell-check-loading"]').length === 1, 'sell-check-loading present');
  }
  if (state === 'error' || state === 'error-not-found') {
    const expected = state === 'error' ? 'Network temporarily unavailable' : 'Coin not found';
    const present = CANONICAL_ERRORS.filter((m) => text.includes(m));
    add('error-canonical-message', present.length === 1 && present[0] === expected, `expected "${expected}", rendered canonical=${JSON.stringify(present)}`);
    add('error-no-raw-text', !/HTTP \d{3}|Failed to fetch|timed out|Unable to reach|feed could not|returned/i.test(text), 'raw transport text leaked');
    add('error-retry', buttonsAndLinks.some((el) => /retry/i.test(labelOf(el))), 'Retry control present');
  }
  if (state === 'quote-pending') {
    add('pending-cant-check', /Can[’']t check right now/.test(text), `"Can't check right now" missing`);
    add('pending-retry', buttonsAndLinks.some((el) => /retry/i.test(labelOf(el))), 'Retry control present');
    add('pending-no-quote-number', !/→|~\s?\$|\bPending\b|quote pending/i.test(text), 'no quote number/range or "Pending" placeholder');
  }
  if (state === 'old-data') {
    const chips = q('span, div, button').filter((el) => el.children.length === 0 && labelOf(el) === 'Old data');
    add('old-data-chip', chips.length === 1, `bare "Old data" chips=${chips.length}`);
    add('old-data-no-timestamps', !TIMESTAMP_RE.test(text), `timestamp-like text: ${JSON.stringify(text.match(TIMESTAMP_RE))}`);
    const figs = dollarAmounts(textOutsideChips(root));
    add('old-data-hides-confident-dollars', figs.length === 0, `dollar figures still shown: ${figs.join(', ')}`);
  }
  if (state === 'unroutable') {
    add('unroutable-no-dollar-figure-for-sale', !/→|~\s?\$/.test(text), 'no cash-out figure for an unroutable coin');
  }

  return checks;
}

function pendingStepFor(state: StateId, clause: string): string | null {
  return PENDING[`${state}/${clause}`] ?? PENDING[`*/${clause}`] ?? null;
}

function report(state: StateId, width: number, checks: Check[]): void {
  const failing = checks.filter((c) => !c.ok);
  const hard = failing.filter((c) => STRICT || !pendingStepFor(state, c.clause));
  for (const c of failing) {
    const step = pendingStepFor(state, c.clause);
    if (step && !STRICT) {
      console.warn(`[PENDING ${step}] ${state}@${width}px ${c.clause}: ${c.detail}`);
    }
  }
  if (!STRICT) {
    for (const c of checks) {
      const step = pendingStepFor(state, c.clause);
      if (step && c.ok) console.info(`[PENDING-NOW-GREEN ${step}] ${state}@${width}px ${c.clause} — remove from PENDING`);
    }
  }
  expect(hard.map((c) => `${c.clause}: ${c.detail}`)).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------------------------------------

function setViewport(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  window.dispatchEvent(new Event('resize'));
}

const noopNavigate = () => {};

async function renderFirstScreen(state: StateId, width: number) {
  setViewport(width);
  const urls = stubFetchForState(state);
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  (window.scrollTo as ReturnType<typeof vi.fn>).mockClear?.();

  const view = render(
    <div data-testid="first-screen-root">
      <TopNav currentPath="/" onNavigate={noopNavigate} />
      <LiveSellCheckHero initialPositionUsd={state === 'dust' ? 2.5 : undefined} />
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

describe('First-screen contract (Step 2 exit gate)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  for (const state of STATES) {
    for (const width of [WEB_WIDTH, PHONE_WIDTH]) {
      it(`${state} @ ${width}px: one coin, one verdict, one $ amount, one Sell ↗, zero banned words, no overflow`, async () => {
        const { root, scrollCalls } = await renderFirstScreen(state, width);
        report(state, width, evaluate(state, root, width, scrollCalls));
      });
    }
    for (const width of OVERFLOW_ONLY_WIDTHS) {
      it(`${state} @ ${width}px: no horizontal overflow`, async () => {
        const { root, scrollCalls } = await renderFirstScreen(state, width);
        const checks = evaluate(state, root, width, scrollCalls).filter((c) => c.clause === 'no-horizontal-overflow');
        report(state, width, checks);
      });
    }
  }

  it('default: SOL is the default coin and the lookup key is the SOL mint', async () => {
    const { urls } = await renderFirstScreen('default', PHONE_WIDTH);
    expect(urls.some((u) => u.includes(`/api/token/${SOL_MINT}/audit`))).toBe(true);
    expect(urls.filter((u) => /\/audit/.test(u) && !u.includes(SOL_MINT))).toEqual([]);
  });

  it('default: the $ amount follows the selected $100 / $500 / $1,000 chip', async () => {
    const { root } = await renderFirstScreen('default', PHONE_WIDTH);
    const selector = root.querySelector('[data-testid="hero-amount-selector"]') as HTMLElement;
    for (const chip of CHIPS) {
      const button = Array.from(selector.querySelectorAll('button')).find((b) => normalize(b.textContent ?? '') === chip.label);
      expect(button, `chip ${chip.label}`).toBeDefined();
      fireEvent.click(button!);
      const amount = root.querySelector('[data-testid="hero-receive-1k"]') as HTMLElement;
      const figs = dollarAmounts(normalize(renderedText(amount)));
      expect(figs, `chip ${chip.label}`).toHaveLength(1);
      const value = parseUsd(figs[0]);
      expect(value).toBeLessThanOrEqual(chip.usd);
      expect(value).toBeGreaterThanOrEqual(chip.usd * 0.95);
    }
  });

  it('index.html declares a device-width viewport (static prerequisite for 320/360/390 layouts)', () => {
    expect(indexHtml).toMatch(/<meta\s+name="viewport"\s+content="[^"]*width=device-width/);
  });

  it('index.html static text contains none of the banned words', () => {
    const textual = (indexHtml.match(/<title>[^<]*<\/title>|content="[^"]*"/g) ?? []).join('\n');
    const bad = BANNED_WORDS.filter(([, re]) => re.test(textual)).map(([name]) => name);
    if (bad.length > 0 && !STRICT) {
      console.warn(`[PENDING ${PENDING_INDEX_HTML_BANNED}] index.html banned words: ${bad.join(', ')}`);
      return;
    }
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 360px text dump for the Beginner sign-off (only when FIRST_SCREEN_DUMP_PATH is set; never committed)
// ---------------------------------------------------------------------------------------------------------

describe.runIf(DUMP_PATH !== '')('360px rendered-text dump (Beginner sign-off)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes the dump', async () => {
    const dumpStates: StateId[] = ['default', 'error', 'quote-pending', 'old-data'];
    const sections: string[] = [
      `FIRST-SCREEN RENDERED TEXT @ ${PHONE_WIDTH}px  (generated ${new Date().toISOString()})`,
      'Drawers collapsed, no scroll, no tap. [..] = button, <..> = link, (input: ..) = text box.',
      '',
    ];
    for (const state of dumpStates) {
      const { root, scrollCalls } = await renderFirstScreen(state, PHONE_WIDTH);
      const checks = evaluate(state, root, PHONE_WIDTH, scrollCalls);
      sections.push(`===== STATE: ${state} =====`);
      sections.push(...renderedLines(root, true));
      sections.push('');
      sections.push(`-- contract check (${state}): ${checks.filter((c) => c.ok).length}/${checks.length} clauses green`);
      for (const c of checks.filter((c) => !c.ok)) sections.push(`   FAIL ${c.clause}: ${c.detail}`);
      sections.push('');
      cleanupBetweenStates();
    }
    writeFileSync(DUMP_PATH, `${sections.join('\n')}\n`, 'utf8');
    expect(sections.length).toBeGreaterThan(4);
  });
});

function cleanupBetweenStates(): void {
  // Unmount the previous render before the next state is rendered.
  cleanup();
  vi.unstubAllGlobals();
}
