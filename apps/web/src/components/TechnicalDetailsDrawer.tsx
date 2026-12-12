import { Check, ChevronDown, Copy } from 'lucide-react';
import { useState } from 'react';
import type { TechnicalDiagnostics } from '../lib/tradingIntelligenceAdapter';

export interface TechnicalDetailsDrawerProps {
  diagnostics: TechnicalDiagnostics;
  open?: boolean;
  onToggle?: () => void;
}

export function TechnicalDetailsDrawer({
  diagnostics,
  open: controlledOpen,
  onToggle,
}: TechnicalDetailsDrawerProps) {
  const [internalOpen, setInternalOpen] = useState<boolean>(false);
  const [copiedHash, setCopiedHash] = useState<boolean>(false);

  const isOpen = controlledOpen ?? internalOpen;
  const handleToggle = () => {
    if (onToggle) onToggle();
    else setInternalOpen((prev) => !prev);
  };

  const handleCopyHash = async () => {
    if (!diagnostics.receiptSha256 || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(diagnostics.receiptSha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  return (
    <div className="mt-4">
      <button
        type="button"
        data-testid="technical-details-toggle"
        aria-expanded={isOpen}
        aria-controls="technical-details-panel"
        onClick={handleToggle}
        className="inline-flex w-full items-center justify-between rounded-xl border border-[#DCE5F2] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#0B1220] transition-colors hover:border-[#007AFF]/40"
      >
        <span>Technical Details</span>
        <ChevronDown
          className={`h-4 w-4 text-[#64748B] transition-transform ${isOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div
          id="technical-details-panel"
          data-testid="technical-details-content"
          className="mt-2 space-y-3 rounded-2xl border border-[#DCE5F2] bg-[#FAFBFD] p-4 text-xs tabular-nums text-[#334155]"
        >
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#0062CC]">
              Raw Model &amp; Base-Rate Diagnostics
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5">
                <div className="text-[11px] text-[#64748B]">1D-CNN (24h drop prob)</div>
                <div className="font-bold text-[#0B1220]">
                  {diagnostics.cnnDrop24hPct !== null ? `${diagnostics.cnnDrop24hPct.toFixed(1)}%` : '--'}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5">
                <div className="text-[11px] text-[#64748B]">LightGBM / XGBoost (24h drop prob)</div>
                <div className="font-bold text-[#0B1220]">
                  {diagnostics.lgbmDrop24hPct !== null ? `${diagnostics.lgbmDrop24hPct.toFixed(1)}%` : '--'}
                  {diagnostics.xgbDrop24hPct !== null ? ` / ${diagnostics.xgbDrop24hPct.toFixed(1)}%` : ''}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5">
                <div className="text-[11px] text-[#64748B]">100-Analog Drop Rate</div>
                <div className="font-bold text-[#0B1220]">
                  {diagnostics.analogDrop24hPct !== null ? `${diagnostics.analogDrop24hPct.toFixed(1)}%` : '--'}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5">
                <div className="text-[11px] text-[#64748B]">Stacker Weights [CNN, Tree, Analog]</div>
                <div className="font-bold text-[#0B1220]">
                  [{diagnostics.stackerWeights.join(', ')}]
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
            <div className="text-[11px] font-semibold text-[#64748B]">
              Empirical 24h +/-5% Base Rates
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[#0B1220]">
              <span>Upside +5%: {diagnostics.empiricalBaseRates.upside5Pct}%</span>
              <span>Drop -5%: {diagnostics.empiricalBaseRates.drop5Pct}%</span>
              <span>Flat &lt;5%: {diagnostics.empiricalBaseRates.flatPct}%</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#F1F5F9] pt-2 text-[#475569]">
              <span>
                4h drop:{' '}
                <strong className="text-[#0B1220]">
                  {diagnostics.dropProb4hPct !== null ? `${diagnostics.dropProb4hPct.toFixed(1)}%` : '--'}
                </strong>
              </span>
              <span>
                12h drop:{' '}
                <strong className="text-[#0B1220]">
                  {diagnostics.dropProb12hPct !== null ? `${diagnostics.dropProb12hPct.toFixed(1)}%` : '--'}
                </strong>
              </span>
              <span>
                24h drop:{' '}
                <strong className="text-[#0B1220]">
                  {diagnostics.dropProb24hPct !== null ? `${diagnostics.dropProb24hPct.toFixed(1)}%` : '--'}
                </strong>
              </span>
              <span>
                24h upside:{' '}
                <strong className="text-[#15803D]">
                  {diagnostics.upsideProb24hPct !== null ? `${diagnostics.upsideProb24hPct.toFixed(1)}%` : '--'}
                </strong>
              </span>
            </div>
          </div>

          {diagnostics.analogSampleCount !== null && (
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
              <div className="text-[11px] font-semibold text-[#64748B]">
                Analog Quantiles (N={diagnostics.analogSampleCount})
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Median: <strong>{diagnostics.analogMedianReturn24hPct?.toFixed(1) ?? '--'}%</strong>
                </span>
                <span>
                  P25: <strong>{diagnostics.analogP25Return24hPct?.toFixed(1) ?? '--'}%</strong>
                </span>
                <span>
                  P75: <strong>{diagnostics.analogP75Return24hPct?.toFixed(1) ?? '--'}%</strong>
                </span>
                <span>
                  Drop rate: <strong>{diagnostics.analogDropRatePct?.toFixed(1) ?? '--'}%</strong>
                </span>
                {diagnostics.analogUpsideRatePct !== null && (
                  <span>
                    Upside rate: <strong>{diagnostics.analogUpsideRatePct.toFixed(1)}%</strong>
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
            <div className="text-[11px] font-semibold text-[#64748B]">Tiered Exit Slippage</div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                $1k: <strong>{diagnostics.exit1kSlippagePct !== null ? `${diagnostics.exit1kSlippagePct.toFixed(2)}%` : '--'}</strong>
              </span>
              <span>
                $5k: <strong>{diagnostics.exit5kSlippagePct !== null ? `${diagnostics.exit5kSlippagePct.toFixed(2)}%` : '--'}</strong>
              </span>
              <span>
                $25k: <strong>{diagnostics.exit25kSlippagePct !== null ? `${diagnostics.exit25kSlippagePct.toFixed(2)}%` : '--'}</strong>
              </span>
            </div>
          </div>

          {diagnostics.receiptSha256 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-[#64748B]">
                  SHA-256 Verification Receipt
                </div>
                <div className="truncate font-mono text-[11px] text-[#0B1220]">
                  {diagnostics.receiptSha256}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyHash()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#DCE5F2] bg-[#F7F9FC] px-2.5 py-1 text-[11px] font-semibold text-[#0B1220]"
              >
                {copiedHash ? <Check className="h-3 w-3 text-[#16A34A]" /> : <Copy className="h-3 w-3" />}
                <span>{copiedHash ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
