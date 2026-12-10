import {
  Activity,
  Bell,
  Check,
  CheckCircle2,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import { useState } from 'react';

type V5TabKey = 'forecast' | 'trackRecord' | 'alerts';

interface FeaturePillar {
  readonly id: string;
  readonly tabKey: V5TabKey;
  readonly screenshotSrc: string;
  readonly title: string;
  readonly summary: string;
  readonly details: readonly string[];
  readonly screenshotAlt: string;
}

const FEATURE_PILLARS: readonly FeaturePillar[] = [
  {
    id: 'forecast',
    tabKey: 'forecast',
    screenshotSrc: '/media/01-sell-check.png',
    title: '1. Check — Targets, Ladder & Safe Sell',
    summary:
      'Share any Solana token link or mint into Hindsight to inspect 24h Risk, Target and Stop zones, House-Money exit ladders, Auto-TP Limit Orders, and guarded Jupiter execution.',
    details: [
      'Android Share Intent & QR scanner open straight to the token check',
      'Entry presets (-20%, Even, +50%, 2x, Custom) & size tiers ($1k/$5k/$25k) calculate clip-split savings',
      'Auto-TP Limit Orders on Jupiter Trigger plus 1-click Solana Blinks to sell from X or Telegram',
    ],
    screenshotAlt: 'Hindsight Tab 1 Check screen with Target and Stop zones and Jupiter sell controls',
  },
  {
    id: 'track-record',
    tabKey: 'trackRecord',
    screenshotSrc: '/media/02-track-record.png',
    title: '2. Track Record — Verified Ledger',
    summary:
      'Every call locks a SHA-256 receipt before real 4h and 24h outcomes are graded every 5 minutes against CoinGecko spot prices, with optional Solana Memo proof.',
    details: [
      'Live win rate, graded count, and active tokens with All / Graded / Pending filters',
      'Solana Memo lock records an immutable receipt verifiable on Solscan',
      'Tap any ledger row or Portfolio Radar holding to reopen that token in Tab 1',
    ],
    screenshotAlt: 'Hindsight Tab 2 Track Record ledger showing SHA-256 receipts and HIT/MISS grades',
  },
  {
    id: 'alerts',
    tabKey: 'alerts',
    screenshotSrc: '/media/04-widget-alarms.png',
    title: '3. Alerts — Model-Risk Alerts & Widget',
    summary:
      'Turn any Target, Stop, or 4h/24h Model-Risk threshold into a background push alert checked every 5 minutes, and pin the live target rail to your Android Seeker home-screen widget.',
    details: [
      'Model-Risk Alerts fire when 4h or 24h drop odds spike alongside Target and Stop price triggers',
      'Android Seeker home widget displays live sparkline, spot price, and target line',
      'Mobile Wallet Adapter, Seeker Genesis Token (SGT) SIWS, and Mainnet/Devnet toggle',
    ],
    screenshotAlt: 'Hindsight Tab 3 Alerts and synced Android Seeker home-screen widget',
  },
];

function ForecastTabPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F7F9FC] p-3.5 text-[#0B1220]">
      <div>
        <div className="flex items-center justify-between rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-[10px] text-[#64748B]">
          <span className="inline-flex items-center gap-1.5">
            <Search className="h-3 w-3 text-[#007AFF]" />
            <span>Search token or paste mint</span>
          </span>
          <QrCode className="h-3.5 w-3.5 text-[#0B1220]" />
        </div>

        <div className="mt-2.5 rounded-2xl border border-[#E2E8F0] bg-white p-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold">JUP · Jupiter</div>
              <div className="tabular-nums text-[17px] font-extrabold tracking-tight">$0.8420</div>
            </div>
            <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[9px] font-bold text-[#15803D]">
              Take Profit
            </span>
          </div>

          <div className="mt-2 rounded-xl border border-[#E6ECF5] bg-[#FAFBFD] p-1.5">
            <svg viewBox="0 0 220 84" className="h-[74px] w-full" aria-hidden="true">
              <rect x="6" y="10" width="208" height="20" rx="3" fill="#16A34A" opacity="0.14" />
              <rect x="6" y="64" width="208" height="14" rx="3" fill="#DC2626" opacity="0.14" />
              <line x1="6" x2="214" y1="46" y2="46" stroke="#64748B" strokeDasharray="3 3" strokeWidth="1" />
              <path
                d="M 8 64 C 36 58, 54 62, 82 50 C 110 38, 134 50, 162 40 C 184 34, 198 44, 212 46"
                fill="none"
                stroke="#007AFF"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="212" cy="46" r="3.5" fill="#007AFF" />
              <line x1="6" x2="214" y1="20" y2="20" stroke="#16A34A" strokeWidth="2" />
              <rect x="128" y="10" width="84" height="18" rx="9" fill="#16A34A" />
              <text x="170" y="22" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#FFFFFF">
                Target +10.2%
              </text>
            </svg>
          </div>

          <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[9px] tabular-nums">
            <div className="rounded-lg bg-[#F7F9FC] py-1 font-semibold">24h Risk 67%</div>
            <div className="rounded-lg bg-[#F7F9FC] py-1 font-semibold">Stop $0.79</div>
            <div className="rounded-lg bg-[#DCFCE7] py-1 font-bold text-[#15803D]">+50% Entry</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <div className="rounded-xl bg-[#007AFF] py-2 text-center text-[10px] font-bold text-white">
          Sell (USDC)
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white py-2 text-center text-[10px] font-bold text-[#0B1220]">
          Set Alert
        </div>
      </div>
    </div>
  );
}

function TrackRecordTabPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F7F9FC] p-3.5 text-[#0B1220]">
      <div>
        <div className="flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-white p-3">
          <div>
            <div className="text-[9px] font-semibold text-[#64748B]">Win Rate</div>
            <div className="tabular-nums text-xl font-extrabold text-[#15803D]">68.4%</div>
          </div>
          <div className="text-right text-[9px] tabular-nums text-[#475569]">
            <div className="font-bold text-[#0B1220]">19 Graded</div>
            <div>6 Active</div>
          </div>
        </div>

        <div className="mt-2.5 space-y-2">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-2.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">SOL · Take Profit</span>
              <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
                24h HIT (-5.4%)
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[9px] text-[#64748B]">
              <span className="font-mono">SHA: 68ea25b7…</span>
              <span className="font-semibold text-[#007AFF]">Solscan Memo ↗</span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-2.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">BONK · Hold</span>
              <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
                24h HIT (+6.2%)
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[9px] text-[#64748B]">
              <span className="font-mono">SHA: 1c185b9f…</span>
              <span className="tabular-nums">3/3 agree</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-[9px] font-semibold text-[#0B1220]">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="h-3.5 w-3.5 text-[#007AFF]" />
          5m Auto-Grading
        </span>
        <span className="text-[#15803D]">SHA-256 Verified</span>
      </div>
    </div>
  );
}

function AlertsTabPreview() {
  return (
    <div className="flex h-full flex-col justify-between bg-[#F7F9FC] p-3.5 text-[#0B1220]">
      <div>
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1 font-bold">
            <Bell className="h-3.5 w-3.5 text-[#007AFF]" />
            Price Alerts
          </span>
          <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[9px] font-bold text-[#15803D]">
            5m Cron Active
          </span>
        </div>

        <div className="mt-2.5 space-y-2">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-2.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">SOL Target ≥ $128.40</span>
              <span className="tabular-nums font-semibold text-[#15803D]">91% there</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6ECF5]">
              <div className="h-full w-[91%] rounded-full bg-[#16A34A]" />
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-2.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold">JUP Stop ≤ $0.7650</span>
              <span className="tabular-nums font-semibold text-[#B91C1C]">Stop Guard</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6ECF5]">
              <div className="h-full w-[42%] rounded-full bg-[#DC2626]" />
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#007AFF]/25 bg-white p-3">
        <div className="flex items-center justify-between text-[9px] text-[#64748B]">
          <span className="inline-flex items-center gap-1 font-bold text-[#0B1220]">
            <Smartphone className="h-3 w-3 text-[#007AFF]" />
            Seeker Home Widget
          </span>
          <span className="inline-flex items-center gap-0.5 text-[#15803D]">
            <CheckCircle2 className="h-3 w-3" /> Synced
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between">
          <span className="tabular-nums text-sm font-extrabold">SOL $118.40</span>
          <span className="tabular-nums text-[10px] font-bold text-[#16A34A]">Target $128.40</span>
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

function V5TabDeviceFrame({
  tabKey,
  src,
  alt,
}: {
  tabKey: V5TabKey;
  src: string;
  alt: string;
}) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'fallback'>('loading');

  return (
    <div className="mx-auto w-full max-w-[292px]" data-testid={`v5-device-frame-${tabKey}`}>
      <div className="rounded-[38px] border border-[#CBD5E1] bg-[#0F172A] p-2.5 shadow-[0_18px_42px_rgba(11,18,32,0.14)]">
        <div className="relative overflow-hidden rounded-[30px] bg-[#F7F9FC]">
          <div className="flex items-center justify-between bg-[#F7F9FC] px-5 pb-1.5 pt-2.5 text-[10px] font-semibold text-[#475569]">
            <span className="tabular-nums">9:41</span>
            <span className="h-3.5 w-16 rounded-full bg-[#0F172A]" aria-hidden="true" />
            <span className="tabular-nums">5G</span>
          </div>

          <div className="relative aspect-[9/14.5] w-full overflow-hidden">
            {status !== 'loaded' && (
              <div className="flex h-full w-full flex-col" data-testid={`v5-fallback-${tabKey}`}>
                <div
                  data-testid={`v5-preview-label-${tabKey}`}
                  className="flex items-center justify-center border-y border-[#E2E8F0] bg-white px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-[#64748B]"
                >
                  Illustrative UI Preview
                </div>
                <div className="min-h-0 flex-1">
                  {tabKey === 'forecast' ? (
                    <ForecastTabPreview />
                  ) : tabKey === 'trackRecord' ? (
                    <TrackRecordTabPreview />
                  ) : (
                    <AlertsTabPreview />
                  )}
                </div>
              </div>
            )}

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

export function ProductWalkthrough() {
  return (
    <section id="inside" className="scroll-mt-16 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-[60ch]">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3 py-1 text-xs font-semibold text-[#0062CC]">
            <span>Solana Seeker App</span>
          </div>
          <h2 className="mt-3 font-[family-name:var(--font-display)] text-[28px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[36px]">
            Built for Solana Seeker.
          </h2>
          <p className="mt-3 text-[15px] leading-[1.6] text-[#475569] sm:text-[16px]">
            Three focused tabs — Check, Track Record, and Alerts — paired with Auto-TP Limit
            Orders, Model-Risk Alerts, Solana Blinks, and{' '}
            <a
              href="#portfolio-triage"
              className="font-semibold text-[#0062CC] underline decoration-[#DCE5F2] underline-offset-4 hover:text-[#007AFF]"
            >
              Portfolio Radar
            </a>{' '}
            for fast one-handed decisions.
          </p>
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-sm font-bold text-[#0B1220]">
            <TrendingUp className="h-4 w-4 text-[#007AFF]" aria-hidden="true" />
            <span>1. Check</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-sm font-bold text-[#0B1220]">
            <Activity className="h-4 w-4 text-[#16A34A]" aria-hidden="true" />
            <span>2. Track Record</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-sm font-bold text-[#0B1220]">
            <Bell className="h-4 w-4 text-[#0EA5E9]" aria-hidden="true" />
            <span>3. Alerts</span>
          </div>
        </div>

        <div className="mt-10 space-y-10 sm:space-y-14">
          {FEATURE_PILLARS.map((pillar, index) => {
            const reverseOnDesktop = index % 2 === 1;
            return (
              <article
                key={pillar.id}
                className="sunlit-glass grid items-center gap-8 rounded-[24px] p-6 sm:p-10 lg:grid-cols-12 lg:gap-12"
              >
                <div
                  className={
                    reverseOnDesktop ? 'lg:order-2 lg:col-span-6' : 'lg:order-1 lg:col-span-6'
                  }
                >
                  <h3 className="font-[family-name:var(--font-display)] text-[22px] font-bold leading-[1.2] tracking-[-0.03em] text-[#0B1220] sm:text-[26px]">
                    {pillar.title}
                  </h3>
                  <p className="mt-3 max-w-[54ch] text-[15px] leading-[1.65] text-[#475569]">
                    {pillar.summary}
                  </p>
                  <ul className="mt-5 space-y-2.5">
                    {pillar.details.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-sm leading-[1.55] text-[#0B1220]"
                      >
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#007AFF]/10 text-[#007AFF]">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div
                  className={
                    reverseOnDesktop ? 'lg:order-1 lg:col-span-6' : 'lg:order-2 lg:col-span-6'
                  }
                >
                  <V5TabDeviceFrame
                    tabKey={pillar.tabKey}
                    src={pillar.screenshotSrc}
                    alt={pillar.screenshotAlt}
                  />
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
