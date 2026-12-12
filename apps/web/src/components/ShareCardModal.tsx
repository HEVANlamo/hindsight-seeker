import { Check, Copy, Download, Share2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  downloadShareCardBlob,
  renderShareCardToPngBlob,
  type ShareCardData,
  shareCardImage,
} from '../lib/shareCardExport';
import { formatPct, formatUpdatedTime, formatUsd } from '../lib/tokens';
import { VERDICT_META } from '../lib/tradingIntelligenceAdapter';

export interface ShareCardModalProps {
  open: boolean;
  onClose: () => void;
  data: ShareCardData | null;
}

export function ShareCardModal({ open, onClose, data }: ShareCardModalProps) {
  const [busyAction, setBusyAction] = useState<'share' | 'download' | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCopyStatus('idle');
      setShareFeedback(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const sparklinePoints = useMemo(() => {
    if (!data) return '';
    const closes = data.candles
      .slice(-24)
      .map((c) => c.close)
      .filter((v) => Number.isFinite(v) && v > 0);
    if (closes.length < 2) return '';
    const minP = Math.min(...closes);
    const maxP = Math.max(...closes);
    const span = Math.max(maxP - minP, maxP * 0.02, 1e-12);
    return closes
      .map((v, idx) => {
        const x = 8 + (idx / (closes.length - 1)) * 284;
        const y = 52 - ((v - minP) / span) * 40;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [data]);

  if (!open || !data) return null;

  const meta = VERDICT_META[data.verdict];

  const handleNativeShare = async () => {
    setBusyAction('share');
    setShareFeedback(null);
    try {
      const outcome = await shareCardImage(data);
      setShareFeedback(outcome === 'shared' ? 'Shared card image' : 'Downloaded PNG card');
    } catch {
      setShareFeedback('Could not open share sheet — try Download PNG');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPng = async () => {
    setBusyAction('download');
    setShareFeedback(null);
    try {
      const blob = await renderShareCardToPngBlob(data);
      downloadShareCardBlob(blob, data.symbol);
      setShareFeedback('Downloaded PNG card');
    } catch {
      setShareFeedback('PNG download failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyLink = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setCopyStatus('failed');
      return;
    }
    try {
      await navigator.clipboard.writeText(data.shareUrl);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2000);
    } catch {
      setCopyStatus('failed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Share Trading Card"
        data-testid="share-card-modal"
        className="w-full max-w-md rounded-3xl border border-[#DCE5F2] bg-white p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-center justify-between gap-3 pb-3">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-extrabold text-[#0B1220]">
            Share Trading Card
          </h2>
          <button
            type="button"
            data-testid="share-card-close-btn"
            aria-label="Close share card"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:text-[#0B1220]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Social-Ready Zero-Jargon Card Preview */}
        <div
          data-testid="share-card-preview"
          className="rounded-2xl border border-[#DCE5F2] bg-[#F7F9FC] p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              {data.imageUrl ? (
                <img
                  src={data.imageUrl}
                  alt={`${data.symbol} icon`}
                  width={36}
                  height={36}
                  className="h-9 w-9 rounded-full border border-[#DCE5F2] object-cover"
                />
              ) : (
                <span
                  data-testid="share-card-monogram"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#E6ECF5] text-xs font-extrabold text-[#0B1220]"
                >
                  {data.symbol.slice(0, 2).toUpperCase()}
                </span>
              )}
              <div>
                <div className="text-sm font-extrabold text-[#0B1220]">{data.symbol}</div>
                <div className="text-xs text-[#64748B]">{data.name}</div>
              </div>
            </div>

            <div className="text-right">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${meta.bg} ${meta.text} ${meta.border}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                <span>{data.verdictLabel}</span>
              </span>
              <div className="tabular-nums mt-1 text-[11px] font-bold text-[#475569]">
                Confidence: {data.confidencePct}%
              </div>
            </div>
          </div>

          {!data.isOldData && (
            <div className="mt-3 flex items-baseline gap-2">
              <span className="tabular-nums font-[family-name:var(--font-display)] text-2xl font-extrabold text-[#0B1220]">
                {formatUsd(data.priceUsd)}
              </span>
              {data.priceChange24hPct !== null && (
                <span
                  className={`tabular-nums text-xs font-bold ${
                    data.priceChange24hPct >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }`}
                >
                  {formatPct(data.priceChange24hPct)} 24h
                </span>
              )}
            </div>
          )}

          {/* Compact Zone Mini-Chart */}
          <div className="mt-3 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white p-2">
            <svg viewBox="0 0 300 64" className="h-14 w-full" aria-hidden="true">
              <rect x={4} y={4} width={292} height={14} rx={3} fill="#16A34A" opacity={0.12} />
              <rect x={4} y={46} width={292} height={14} rx={3} fill="#DC2626" opacity={0.1} />
              {sparklinePoints && (
                <polyline
                  fill="none"
                  stroke="#007AFF"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={sparklinePoints}
                />
              )}
            </svg>
          </div>

          {!data.isOldData && data.keyLevels.available && (
            <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#E2E8F0] bg-white p-2.5 text-[11px]">
              <div>
                <div className="text-[#64748B]">Buy Zone</div>
                <div className="font-bold text-[#0B1220]">
                  {formatUsd(data.keyLevels.buyZoneMidUsd)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Price Target</div>
                <div className="font-bold text-[#15803D]">
                  {formatUsd(data.keyLevels.priceTargetUsd)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Risk Floor</div>
                <div className="font-bold text-[#B91C1C]">
                  {formatUsd(data.keyLevels.riskFloorUsd)}
                </div>
              </div>
            </div>
          )}

          <p className="mt-3 text-xs leading-[1.45] text-[#334155]">{data.thesis}</p>

          <div className="mt-3 flex items-center justify-between border-t border-[#E2E8F0] pt-2 text-[11px] font-medium text-[#64748B]">
            <span>Hindsight</span>
            <span className="tabular-nums">
              {data.isOldData ? 'Old data' : `Live · ${formatUpdatedTime(data.fetchedAt)}`}
            </span>
          </div>
        </div>

        {shareFeedback && (
          <div className="mt-2.5 text-center text-xs font-semibold text-[#0062CC]">
            {shareFeedback}
          </div>
        )}

        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="share-card-native-btn"
            disabled={busyAction !== null}
            onClick={() => void handleNativeShare()}
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#007AFF] px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#0062CC] disabled:opacity-50"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Share</span>
          </button>

          <button
            type="button"
            data-testid="share-card-download-btn"
            disabled={busyAction !== null}
            onClick={() => void handleDownloadPng()}
            className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-2.5 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download PNG</span>
          </button>

          <button
            type="button"
            data-testid="share-card-copy-link-btn"
            onClick={() => void handleCopyLink()}
            className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-2.5 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40"
          >
            {copyStatus === 'copied' ? (
              <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {copyStatus === 'copied'
                ? 'Copied'
                : copyStatus === 'failed'
                  ? 'Failed'
                  : 'Copy Link'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
