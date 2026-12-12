import { Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';
import { formatPct, formatUsd } from '../lib/tokens';
import {
  type OpportunityItem,
  sortOpportunities,
  VERDICT_META,
} from '../lib/tradingIntelligenceAdapter';

export interface OpportunitiesDrawerProps {
  open: boolean;
  onClose: () => void;
  items: readonly OpportunityItem[];
  loading: boolean;
  selectedMint: string;
  onSelectMint: (mint: string) => void;
}

export function OpportunitiesDrawer({
  open,
  onClose,
  items,
  loading,
  selectedMint,
  onSelectMint,
}: OpportunitiesDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const ranked = sortOpportunities(items);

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
        aria-label="Top Opportunities"
        data-testid="opportunities-drawer"
        className="w-full max-w-lg rounded-3xl border border-[#DCE5F2] bg-white p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6ECF5] pb-3.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#E0F2FE] text-[#0062CC]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-lg font-extrabold text-[#0B1220]">
                Top Opportunities
              </h2>
              <p className="text-xs text-[#64748B]">
                Ranked liquid Solana coins — click any row to inspect.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="opportunities-close-btn"
            aria-label="Close top opportunities"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F7F9FC] text-[#475569] hover:text-[#0B1220]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-0.5">
          {loading && ranked.length === 0 && (
            <div className="py-8 text-center text-xs text-[#64748B]">
              Loading ranked opportunities...
            </div>
          )}

          {!loading && ranked.length === 0 && (
            <div className="py-8 text-center text-xs text-[#64748B]">
              Select any coin tab or search above to inspect live signals.
            </div>
          )}

          {ranked.map((item) => {
            const meta = VERDICT_META[item.verdict];
            const isSelected = item.mint === selectedMint;
            return (
              <button
                key={item.mint}
                type="button"
                data-testid={`opportunity-row-${item.symbol}`}
                onClick={() => {
                  onSelectMint(item.mint);
                  onClose();
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                  isSelected
                    ? 'border-[#007AFF] bg-[#F0F7FF]'
                    : 'border-[#E6ECF5] bg-[#FAFBFD] hover:border-[#CBD5E1] hover:bg-white'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt=""
                      width={28}
                      height={28}
                      className="h-7 w-7 shrink-0 rounded-full border border-[#E2E8F0] object-cover"
                    />
                  ) : (
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#E6ECF5] text-[11px] font-bold text-[#0B1220]">
                      {item.symbol.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-[#0B1220]">{item.symbol}</div>
                    <div className="truncate text-[11px] text-[#64748B]">{item.name}</div>
                  </div>
                </div>

                <div className="tabular-nums flex shrink-0 items-center gap-2.5">
                  <div className="text-right">
                    <div className="text-xs font-bold text-[#0B1220]">
                      {formatUsd(item.priceUsd)}
                    </div>
                    {item.priceChange24hPct !== null && (
                      <div
                        className={`text-[11px] font-semibold ${
                          item.priceChange24hPct >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatPct(item.priceChange24hPct)}
                      </div>
                    )}
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${meta.bg} ${meta.text} ${meta.border}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                    <span>{item.verdictLabel}</span>
                  </span>

                  <span className="w-9 text-right text-[11px] font-bold text-[#0B1220]">
                    {item.confidencePct}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
