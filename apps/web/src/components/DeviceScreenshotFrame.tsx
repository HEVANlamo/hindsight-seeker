import { Bell, CheckCircle2, QrCode, Search, ShieldCheck, Smartphone, Sparkles, Wallet } from 'lucide-react';
import { useState } from 'react';
import { mediaManifest, type ScreenshotKey } from '../config/mediaManifest';

export interface DeviceScreenshotFrameProps {
  screen: ScreenshotKey;
  alt: string;
  srcOverride?: string;
}

function SellCheckMiniPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F5F7FB] p-3.5 text-[#0B1220]">
      <div>
        {/* Search + QR bar */}
        <div className="flex items-center justify-between rounded-full border border-[#DCE5F2] bg-white px-3 py-1.5 text-[10px] text-[#64748B] shadow-2xs">
          <span className="inline-flex items-center gap-1.5">
            <Search className="h-3 w-3 text-[#007AFF]" />
            <span>Search token or paste mint</span>
          </span>
          <QrCode className="h-3.5 w-3.5 text-[#0B1220]" />
        </div>

        {/* Main Sell Check card */}
        <div className="mt-2.5 rounded-2xl border border-[#DCE5F2] bg-white/95 p-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold">SOL · Solana</div>
              <div className="tabular-nums text-[17px] font-extrabold tracking-tight">$184.20</div>
            </div>
            <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
              SELL ZONE
            </span>
          </div>

          {/* Mini SVG chart with draggable target rail */}
          <div className="mt-2 rounded-xl border border-[#E7EDF6] bg-[#FAFBFD] p-1.5">
            <svg viewBox="0 0 220 84" className="h-[74px] w-full" aria-hidden="true">
              <rect x="6" y="18" width="208" height="28" rx="4" fill="#16A34A" opacity="0.12" />
              <line x1="6" x2="214" y1="46" y2="46" stroke="#64748B" strokeDasharray="3 3" strokeWidth="1" />
              <path
                d="M 8 68 C 36 62, 54 70, 82 56 C 110 42, 134 54, 162 42 C 184 34, 198 44, 212 46"
                fill="none"
                stroke="#007AFF"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="212" cy="46" r="3.5" fill="#007AFF" />
              <line x1="6" x2="214" y1="18" y2="18" stroke="#16A34A" strokeWidth="2" />
              <rect x="128" y="8" width="84" height="18" rx="9" fill="#16A34A" />
              <text x="170" y="20" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#FFFFFF">
                Target +12.0%
              </text>
            </svg>
          </div>

          {/* 2-way range gauge */}
          <div className="mt-2.5">
            <div className="flex items-center justify-between text-[9px] font-semibold text-[#64748B]">
              <span>24h range</span>
              <span className="tabular-nums text-[#0B1220]">81% near peak</span>
            </div>
            <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-[#E7EDF6]">
              <div className="w-[62%] bg-[#0EA5E9]" />
              <div className="w-[20%] bg-[#16A34A]" />
            </div>
          </div>
        </div>
      </div>

      {/* Pre-Trade Guard pill */}
      <div className="rounded-2xl border border-[#16A34A]/25 bg-[#DCFCE7]/65 p-2.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1 font-bold text-[#15803D]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Pre-Trade Guard
          </span>
          <span className="tabular-nums font-bold text-[#15803D]">$1k → $996</span>
        </div>
        <div className="mt-0.5 text-[9px] text-[#4B5565]">
          Spread within 30 bps vs CoinGecko spot
        </div>
      </div>
    </div>
  );
}

function PastExitsMiniPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F5F7FB] p-3.5 text-[#0B1220]">
      <div>
        {/* Connected wallet pill */}
        <div className="flex items-center justify-between rounded-full border border-[#DCE5F2] bg-white px-3 py-1.5 text-[10px] shadow-2xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B1220]">
            <Wallet className="h-3 w-3 text-[#007AFF]" />
            <span>seeker.skr</span>
          </span>
          <span className="rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[9px] font-semibold text-[#0062CC]">
            MWA 30d
          </span>
        </div>

        {/* Summary score card */}
        <div className="mt-2.5 rounded-2xl border border-[#DCE5F2] bg-white/95 p-3 shadow-xs">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] font-semibold text-[#64748B]">30-day exits vs holding SOL</span>
            <span className="tabular-nums text-[12px] font-extrabold text-[#16A34A]">+14.2%</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10px]">
            <div className="rounded-xl bg-[#F5F7FB] p-2">
              <div className="text-[9px] text-[#64748B]">Realized sells</div>
              <div className="tabular-nums font-bold">11 swaps</div>
            </div>
            <div className="rounded-xl bg-[#F5F7FB] p-2">
              <div className="text-[9px] text-[#64748B]">Saved drawdowns</div>
              <div className="tabular-nums font-bold text-[#15803D]">+$640</div>
            </div>
          </div>
        </div>

        {/* You Sold Here chart */}
        <div className="mt-2.5 rounded-2xl border border-[#DCE5F2] bg-white/95 p-3 shadow-xs">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold">JUP exit audit</span>
            <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
              Clean exit
            </span>
          </div>
          <svg viewBox="0 0 220 72" className="mt-2 h-[66px] w-full" aria-hidden="true">
            <path
              d="M 8 54 C 34 46, 56 32, 86 24 C 102 20, 110 18, 122 20"
              fill="none"
              stroke="#007AFF"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M 122 20 C 148 34, 174 52, 212 58"
              fill="none"
              stroke="#64748B"
              strokeDasharray="3 3"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="122" cy="20" r="4.5" fill="#16A34A" />
            <rect x="78" y="2" width="88" height="15" rx="7.5" fill="#0B1220" />
            <text x="122" y="12" textAnchor="middle" fontSize="8" fontWeight="700" fill="#FFFFFF">
              You Sold Here
            </text>
          </svg>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-[#DCE5F2] bg-white/85 px-3 py-2 text-[9px] font-medium text-[#4B5565]">
        <span>Read-only wallet audit</span>
        <span className="font-semibold text-[#007AFF]">0 signing required</span>
      </div>
    </div>
  );
}

function TrainerMiniPreview() {
  const candles = [
    { x: 16, o: 58, c: 50, h: 46, l: 64, up: true },
    { x: 36, o: 50, c: 44, h: 40, l: 54, up: true },
    { x: 56, o: 44, c: 48, h: 41, l: 52, up: false },
    { x: 76, o: 48, c: 36, h: 32, l: 50, up: true },
    { x: 96, o: 36, c: 28, h: 22, l: 40, up: true },
    { x: 116, o: 28, c: 34, h: 24, l: 38, up: false },
    { x: 136, o: 34, c: 22, h: 16, l: 36, up: true },
    { x: 156, o: 22, c: 26, h: 18, l: 32, up: false },
    { x: 176, o: 26, c: 20, h: 14, l: 30, up: true },
    { x: 196, o: 20, c: 29, h: 17, l: 34, up: false },
  ];

  return (
    <div className="flex h-full flex-col justify-between bg-[#F5F7FB] p-3.5 text-[#0B1220]">
      <div>
        <div className="flex items-center justify-between">
          <span className="rounded-full bg-[#0B1220] px-2.5 py-1 text-[9px] font-bold text-white">
            Daily 5 · Round 3/5
          </span>
          <span className="rounded-full border border-[#DCE5F2] bg-white px-2 py-0.5 text-[9px] font-semibold text-[#4B5565]">
            1h · 30d
          </span>
        </div>

        {/* Blind Candlestick Chart */}
        <div className="mt-2.5 rounded-2xl border border-[#DCE5F2] bg-white/95 p-3 shadow-xs">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold">Blind Token #3</span>
            <span className="text-[9px] font-medium text-[#64748B]">Ticker hidden</span>
          </div>

          <svg viewBox="0 0 216 84" className="mt-2 h-[82px] w-full" aria-hidden="true">
            <line x1="4" x2="212" y1="24" y2="24" stroke="#E7EDF6" strokeWidth="1" />
            <line x1="4" x2="212" y1="54" y2="54" stroke="#E7EDF6" strokeWidth="1" />
            {candles.map((c) => {
              const color = c.up ? '#16A34A' : '#DC2626';
              const top = Math.min(c.o, c.c);
              const height = Math.max(4, Math.abs(c.c - c.o));
              return (
                <g key={c.x}>
                  <line x1={c.x} x2={c.x} y1={c.h} y2={c.l} stroke={color} strokeWidth="1.5" />
                  <rect x={c.x - 4.5} y={top} width="9" height={height} rx="2" fill={color} />
                </g>
              );
            })}
          </svg>

          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[#0EA5E9]/30 bg-[#E0F2FE]/70 py-1.5 text-center text-[10px] font-bold text-[#0369A1]">
              Hold · Tilt Left
            </div>
            <div className="rounded-xl border border-[#16A34A]/30 bg-[#DCFCE7]/80 py-1.5 text-center text-[10px] font-bold text-[#15803D]">
              Sell · Tilt Right
            </div>
          </div>
        </div>
      </div>

      {/* Devnet Memo proof strip */}
      <div className="rounded-2xl border border-[#DCE5F2] bg-white/90 p-2.5 text-[9px]">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 font-bold text-[#0B1220]">
            <Sparkles className="h-3 w-3 text-[#007AFF]" />
            Scorecard + Devnet Memo
          </span>
          <span className="tabular-nums font-bold text-[#16A34A]">88 pts</span>
        </div>
        <div className="mt-0.5 text-[#64748B]">PNG share card & on-chain proof</div>
      </div>
    </div>
  );
}

function WidgetAlarmsMiniPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F5F7FB] p-3.5 text-[#0B1220]">
      <div>
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1 font-bold">
            <Bell className="h-3.5 w-3.5 text-[#007AFF]" />
            Active Target Alarms
          </span>
          <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
            Synced
          </span>
        </div>

        {/* Two alarm progress cards */}
        <div className="mt-2.5 space-y-2">
          <div className="rounded-2xl border border-[#DCE5F2] bg-white/95 p-2.5 shadow-2xs">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">SOL ≥ $210.00</span>
              <span className="tabular-nums font-semibold text-[#15803D]">88% there</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E7EDF6]">
              <div className="h-full w-[88%] rounded-full bg-[#16A34A]" />
            </div>
          </div>

          <div className="rounded-2xl border border-[#DCE5F2] bg-white/95 p-2.5 shadow-2xs">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">JUP ≤ $0.78 Dip</span>
              <span className="tabular-nums font-semibold text-[#0369A1]">Watching</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E7EDF6]">
              <div className="h-full w-[54%] rounded-full bg-[#0EA5E9]" />
            </div>
          </div>
        </div>
      </div>

      {/* Android Seeker Home Widget card */}
      <div className="rounded-2xl border border-[#007AFF]/25 bg-white p-3 shadow-sm">
        <div className="flex items-center justify-between text-[9px] text-[#64748B]">
          <span className="inline-flex items-center gap-1 font-bold text-[#0B1220]">
            <Smartphone className="h-3 w-3 text-[#007AFF]" />
            Seeker Home Widget
          </span>
          <span className="inline-flex items-center gap-0.5 text-[#15803D]">
            <CheckCircle2 className="h-3 w-3" /> Pinned
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between">
          <span className="tabular-nums text-sm font-extrabold">SOL $184.20</span>
          <span className="tabular-nums text-[10px] font-bold text-[#16A34A]">Target $210</span>
        </div>
        <svg viewBox="0 0 200 34" className="mt-1.5 h-[30px] w-full" aria-hidden="true">
          <line x1="2" x2="198" y1="8" y2="8" stroke="#16A34A" strokeDasharray="3 3" strokeWidth="1.4" />
          <path
            d="M 4 28 C 34 24, 58 26, 86 19 C 118 12, 152 20, 196 14"
            fill="none"
            stroke="#007AFF"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

function MiniatureUiPreview({ screen }: { screen: ScreenshotKey }) {
  switch (screen) {
    case 'sellCheck':
      return <SellCheckMiniPreview />;
    case 'pastExits':
      return <PastExitsMiniPreview />;
    case 'trainer':
      return <TrainerMiniPreview />;
    case 'widgetAlarms':
      return <WidgetAlarmsMiniPreview />;
  }
}

export function DeviceScreenshotFrame({
  screen,
  alt,
  srcOverride,
}: DeviceScreenshotFrameProps) {
  const src = srcOverride ?? mediaManifest.screenshots[screen];
  const [status, setStatus] = useState<'loading' | 'loaded' | 'fallback'>('loading');

  return (
    <div className="mx-auto w-full max-w-[292px]" data-testid={`device-frame-${screen}`}>
      {/* Refined Seeker phone bezel */}
      <div className="rounded-[38px] border border-[#CBD5E1] bg-[#0F172A] p-2.5 shadow-[0_20px_50px_rgba(11,18,32,0.16)]">
        {/* Top speaker / camera notch bar */}
        <div className="relative overflow-hidden rounded-[30px] bg-[#F5F7FB]">
          <div className="flex items-center justify-between bg-[#F5F7FB] px-5 pb-1.5 pt-2.5 text-[10px] font-semibold text-[#4B5565]">
            <span className="tabular-nums">9:41</span>
            <span className="h-3.5 w-16 rounded-full bg-[#0F172A]" aria-hidden="true" />
            <span className="tabular-nums">5G</span>
          </div>

          <div className="relative aspect-[9/14.5] w-full overflow-hidden">
            {/* Always-ready miniature Sunlit Glass UI preview when PNG isn't uploaded yet */}
            {status !== 'loaded' && (
              <div className="h-full w-full" data-testid={`device-fallback-${screen}`}>
                <MiniatureUiPreview screen={screen} />
              </div>
            )}

            {/* Real PNG screenshot: mounts silently and swaps in cleanly only when loaded */}
            {status !== 'fallback' && src && (
              <img
                src={src}
                alt={alt}
                loading="lazy"
                onLoad={(e) => {
                  if (e.currentTarget.naturalWidth > 0) {
                    setStatus('loaded');
                  } else {
                    setStatus('fallback');
                  }
                }}
                onError={() => setStatus('fallback')}
                className={
                  status === 'loaded'
                    ? 'h-full w-full object-cover object-top'
                    : 'pointer-events-none absolute inset-0 h-full w-full opacity-0'
                }
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
