import { ShieldAlert } from 'lucide-react';
import type { PillarTone, ThreePillarBreakdown } from '../lib/tradingIntelligenceAdapter';

export interface ThreePillarBreakdownCardProps {
  breakdown: ThreePillarBreakdown;
  onOpenTechnicalDetails?: () => void;
}

function toneBadgeClass(tone: PillarTone): string {
  switch (tone) {
    case 'positive':
      return 'bg-[#DCFCE7] text-[#15803D] border-[#16A34A]/30';
    case 'negative':
      return 'bg-[#FFE4E6] text-[#B91C1C] border-[#DC2626]/30';
    case 'neutral':
    default:
      return 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]';
  }
}

function toneBarClass(tone: PillarTone): string {
  switch (tone) {
    case 'positive':
      return 'bg-[#16A34A]';
    case 'negative':
      return 'bg-[#DC2626]';
    case 'neutral':
    default:
      return 'bg-[#64748B]';
  }
}

export function ThreePillarBreakdownCard({
  breakdown,
  onOpenTechnicalDetails,
}: ThreePillarBreakdownCardProps) {
  return (
    <div
      data-testid="three-pillar-breakdown"
      className="mt-4 rounded-2xl border border-[#E6ECF5] bg-[#FAFBFD] p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-[#0B1220]">3-Pillar Breakdown</div>
        {breakdown.highRiskOverrideActive && (
          <span
            data-testid="high-risk-override-badge"
            className="inline-flex items-center gap-1 rounded-full border border-[#DC2626]/30 bg-[#FFE4E6] px-2.5 py-0.5 text-[11px] font-bold text-[#B91C1C]"
          >
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
            <span>Safety Override Active</span>
          </span>
        )}
      </div>

      <p data-testid="pillar-legend" className="mt-1 text-[11px] text-[#64748B]">
        {breakdown.legend}
      </p>

      <div className="mt-3 space-y-2.5">
        {breakdown.pillars.map((pillar) => (
          <div
            key={pillar.key}
            data-testid={`pillar-row-${pillar.key}`}
            className="rounded-xl border border-[#E2E8F0] bg-white p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#0B1220]">{pillar.label}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${toneBadgeClass(pillar.tone)}`}
                >
                  {pillar.ratingLabel}
                </span>
              </div>
              <div className="tabular-nums flex items-center gap-2 text-[11px] font-semibold text-[#475569]">
                <span>Confidence: {pillar.confidencePct}%</span>
                <span aria-hidden="true">·</span>
                <span>Weight: {pillar.weightPct}%</span>
              </div>
            </div>

            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E6ECF5]">
              <div
                className={`h-full rounded-full transition-all ${toneBarClass(pillar.tone)}`}
                style={{ width: `${pillar.confidencePct}%` }}
              />
            </div>

            <p className="mt-1.5 text-[11px] leading-[1.45] text-[#475569]">{pillar.detail}</p>
          </div>
        ))}
      </div>

      <div
        data-testid="pillar-synthesis"
        className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6ECF5] pt-2.5 text-xs text-[#334155]"
      >
        <span>{breakdown.synthesisLine}</span>
        {onOpenTechnicalDetails && (
          <button
            type="button"
            onClick={onOpenTechnicalDetails}
            className="font-semibold text-[#0062CC] hover:text-[#007AFF]"
          >
            Technical Details ↓
          </button>
        )}
      </div>
    </div>
  );
}
