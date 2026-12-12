import type { OhlcvCandle } from './exitSignal';
import { formatPct, formatUpdatedTime, formatUsd } from './tokens';
import {
  type KeyPriceLevels,
  type TradingVerdict,
  VERDICT_META,
} from './tradingIntelligenceAdapter';

export interface ShareCardData {
  mint: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  verdict: TradingVerdict;
  verdictLabel: string;
  confidencePct: number;
  keyLevels: KeyPriceLevels;
  thesis: string;
  candles: readonly OhlcvCandle[];
  fetchedAt: string;
  isOldData: boolean;
  shareUrl: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

export function buildShareCardSvgMarkup(data: ShareCardData): string {
  const meta = VERDICT_META[data.verdict];
  const priceText = data.isOldData ? 'Refreshing price' : formatUsd(data.priceUsd);
  const changeText =
    !data.isOldData && data.priceChange24hPct !== null
      ? `${formatPct(data.priceChange24hPct)} 24h`
      : '';
  const freshnessText = data.isOldData
    ? 'Old data'
    : `Live · ${formatUpdatedTime(data.fetchedAt)}`;

  const closes = data.candles
    .slice(-24)
    .map((c) => c.close)
    .filter((v) => Number.isFinite(v) && v > 0);
  const minP = closes.length > 0 ? Math.min(...closes) : 0;
  const maxP = closes.length > 0 ? Math.max(...closes) : 1;
  const span = Math.max(maxP - minP, maxP * 0.02, 1e-12);
  const points = closes
    .map((v, idx) => {
      const x = 40 + (closes.length <= 1 ? 260 : (idx / (closes.length - 1)) * 520);
      const y = 390 - ((v - minP) / span) * 110;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const levelsLine =
    !data.isOldData && data.keyLevels.available && data.keyLevels.priceTargetUsd !== null && data.keyLevels.riskFloorUsd !== null
      ? `Target ${formatUsd(data.keyLevels.priceTargetUsd)} · Floor ${formatUsd(data.keyLevels.riskFloorUsd)}`
      : 'Check live price plan in Hindsight';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
  <rect width="1200" height="675" rx="36" fill="#F7F9FC"/>
  <rect x="36" y="36" width="1128" height="603" rx="28" fill="#FFFFFF" stroke="#DCE5F2" stroke-width="2"/>
  <text x="80" y="108" font-family="Inter, sans-serif" font-size="34" font-weight="800" fill="#0B1220">${escapeXml(data.symbol)} · ${escapeXml(data.name)}</text>
  <rect x="860" y="68" width="256" height="52" rx="26" fill="${meta.hexBg}"/>
  <text x="988" y="102" text-anchor="middle" font-family="Inter, sans-serif" font-size="22" font-weight="700" fill="${meta.hexText}">${escapeXml(data.verdictLabel)} · ${data.confidencePct}%</text>
  <text x="80" y="196" font-family="Inter, sans-serif" font-size="56" font-weight="800" fill="#0B1220">${escapeXml(priceText)}</text>
  <text x="80" y="236" font-family="Inter, sans-serif" font-size="22" font-weight="600" fill="#475569">${escapeXml(changeText)}</text>
  ${points ? `<polyline fill="none" stroke="#007AFF" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" points="${points}"/>` : ''}
  <text x="80" y="468" font-family="Inter, sans-serif" font-size="22" font-weight="600" fill="#0B1220">${escapeXml(levelsLine)}</text>
  <text x="80" y="528" font-family="Inter, sans-serif" font-size="24" font-weight="500" fill="#334155">${escapeXml(data.thesis)}</text>
  <text x="80" y="592" font-family="Inter, sans-serif" font-size="18" font-weight="600" fill="#64748B">Hindsight · ${escapeXml(freshnessText)}</text>
</svg>`;
}

export async function renderShareCardToPngBlob(data: ShareCardData): Promise<Blob> {
  if (typeof document === 'undefined') {
    return new Blob([buildShareCardSvgMarkup(data)], { type: 'image/svg+xml' });
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // Graceful fallback in non-canvas environments such as jsdom
    return new Blob([buildShareCardSvgMarkup(data)], { type: 'image/png' });
  }

  const meta = VERDICT_META[data.verdict];

  // Background canvas
  ctx.fillStyle = '#F7F9FC';
  ctx.fillRect(0, 0, 1200, 675);

  // Inner white card
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#DCE5F2';
  ctx.lineWidth = 2;
  roundRectPath(ctx, 36, 36, 1128, 603, 28);
  ctx.fill();
  ctx.stroke();

  // Asset logo or monogram circle
  const logoImg = data.imageUrl ? await loadCorsImage(data.imageUrl) : null;
  ctx.save();
  ctx.beginPath();
  ctx.arc(108, 108, 32, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (logoImg) {
    ctx.drawImage(logoImg, 76, 76, 64, 64);
  } else {
    ctx.fillStyle = '#E6ECF5';
    ctx.fillRect(76, 76, 64, 64);
    ctx.fillStyle = '#0B1220';
    ctx.font = '700 24px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.symbol.slice(0, 2).toUpperCase(), 108, 109);
  }
  ctx.restore();

  // Asset Symbol & Name
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0B1220';
  ctx.font = '800 32px Inter, sans-serif';
  ctx.fillText(data.symbol, 156, 105);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 20px Inter, sans-serif';
  ctx.fillText(data.name, 156, 134);

  // Verdict badge + Confidence %
  const badgeText = `${data.verdictLabel} · ${data.confidencePct}% confidence`;
  ctx.font = '700 20px Inter, sans-serif';
  const badgeW = Math.max(240, ctx.measureText(badgeText).width + 54);
  const badgeX = 1124 - badgeW;
  ctx.fillStyle = meta.hexBg;
  roundRectPath(ctx, badgeX, 76, badgeW, 50, 25);
  ctx.fill();
  ctx.fillStyle = meta.hexDot;
  ctx.beginPath();
  ctx.arc(badgeX + 24, 101, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = meta.hexText;
  ctx.fillText(badgeText, badgeX + 40, 108);

  // Price & 24h change
  ctx.fillStyle = '#0B1220';
  ctx.font = '800 54px Inter, sans-serif';
  ctx.fillText(data.isOldData ? 'Refreshing price' : formatUsd(data.priceUsd), 76, 212);

  if (!data.isOldData && data.priceChange24hPct !== null) {
    ctx.fillStyle = data.priceChange24hPct >= 0 ? '#15803D' : '#B91C1C';
    ctx.font = '700 22px Inter, sans-serif';
    ctx.fillText(`${formatPct(data.priceChange24hPct)} (24h)`, 76, 248);
  }

  // Mini zone chart box
  const chartX = 76;
  const chartY = 276;
  const chartW = 1048;
  const chartH = 152;
  ctx.fillStyle = '#FAFBFD';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, chartX, chartY, chartW, chartH, 18);
  ctx.fill();
  ctx.stroke();

  // Target & Floor bands
  ctx.fillStyle = 'rgba(22, 163, 74, 0.12)';
  ctx.fillRect(chartX + 12, chartY + 12, chartW - 24, 34);
  ctx.fillStyle = 'rgba(220, 38, 38, 0.10)';
  ctx.fillRect(chartX + 12, chartY + chartH - 42, chartW - 24, 30);

  const closes = data.candles
    .slice(-24)
    .map((c) => c.close)
    .filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length >= 2) {
    const minP = Math.min(...closes);
    const maxP = Math.max(...closes);
    const span = Math.max(maxP - minP, maxP * 0.02, 1e-12);
    ctx.beginPath();
    closes.forEach((v, idx) => {
      const px = chartX + 24 + (idx / (closes.length - 1)) * (chartW - 48);
      const py = chartY + chartH - 24 - ((v - minP) / span) * (chartH - 48);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#007AFF';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // Key Levels row
  if (!data.isOldData && data.keyLevels.available) {
    const buyStr =
      data.keyLevels.buyZoneLowUsd !== null && data.keyLevels.buyZoneHighUsd !== null
        ? `${formatUsd(data.keyLevels.buyZoneLowUsd)} – ${formatUsd(data.keyLevels.buyZoneHighUsd)}`
        : '--';
    const tgtStr =
      data.keyLevels.priceTargetUsd !== null
        ? `${formatUsd(data.keyLevels.priceTargetUsd)} (+${Math.round(data.keyLevels.priceTargetPct ?? 0)}%)`
        : '--';
    const flrStr =
      data.keyLevels.riskFloorUsd !== null
        ? `${formatUsd(data.keyLevels.riskFloorUsd)} (-${Math.round(data.keyLevels.riskFloorPct ?? 0)}%)`
        : '--';

    ctx.fillStyle = '#64748B';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText('Buy Zone', 76, 466);
    ctx.fillText('Price Target', 440, 466);
    ctx.fillText('Risk Floor', 800, 466);

    ctx.fillStyle = '#0B1220';
    ctx.font = '700 22px Inter, sans-serif';
    ctx.fillText(buyStr, 76, 496);
    ctx.fillStyle = '#15803D';
    ctx.fillText(tgtStr, 440, 496);
    ctx.fillStyle = '#B91C1C';
    ctx.fillText(flrStr, 800, 496);
  }

  // 1-sentence plain-English takeaway
  ctx.fillStyle = '#334155';
  ctx.font = '500 22px Inter, sans-serif';
  ctx.fillText(data.thesis, 76, 554);

  // Footer
  ctx.fillStyle = '#64748B';
  ctx.font = '600 17px Inter, sans-serif';
  const footerRight = data.isOldData
    ? 'Old data'
    : `Live · ${formatUpdatedTime(data.fetchedAt)}`;
  ctx.fillText('Hindsight Trading Intelligence', 76, 606);
  ctx.textAlign = 'right';
  ctx.fillText(footerRight, 1124, 606);

  return new Promise<Blob>((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob ?? new Blob([buildShareCardSvgMarkup(data)], { type: 'image/png' }));
    }, 'image/png');
  });
}

export function downloadShareCardBlob(blob: Blob, symbol: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const safeSymbol = symbol.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'token';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `hindsight-${safeSymbol}-card.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareCardImage(data: ShareCardData): Promise<'shared' | 'downloaded'> {
  const blob = await renderShareCardToPngBlob(data);
  const safeSymbol = data.symbol.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'token';
  const file =
    typeof File !== 'undefined'
      ? new File([blob], `hindsight-${safeSymbol}-card.png`, { type: 'image/png' })
      : null;

  if (
    file &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))
  ) {
    await navigator.share({
      files: [file],
      title: `${data.symbol} — ${data.verdictLabel}`,
      text: data.thesis,
      url: data.shareUrl,
    });
    return 'shared';
  }

  downloadShareCardBlob(blob, data.symbol);
  return 'downloaded';
}
