import { Check } from 'lucide-react';
import type { ScreenshotKey } from '../config/mediaManifest';
import { DeviceScreenshotFrame } from './DeviceScreenshotFrame';

interface FeaturePillar {
  readonly id: string;
  readonly screen: ScreenshotKey;
  readonly title: string;
  readonly summary: string;
  readonly details: readonly string[];
  readonly screenshotAlt: string;
}

const FEATURE_PILLARS: readonly FeaturePillar[] = [
  {
    id: 'sell-check',
    screen: 'sellCheck',
    title: 'Sell Check & 2-Way Target Gauge',
    summary:
      'Search any Solana mint or scan a QR code to inspect 24-hour range position, real $1,000 exit slippage, and a draggable take-profit or dip-buy rail synced to a 2-color range bar.',
    details: [
      'Universal Solana coin search plus on-device camera & gallery QR decoding',
      'Draggable 24h price curve synchronized with a 2-color range position gauge',
      'Pre-Trade Guard blocks abnormal Jupiter vs. CoinGecko spot spread before signing',
    ],
    screenshotAlt: 'Hindsight Sell Check screen with draggable target rail and 2-way gauge',
  },
  {
    id: 'past-exits',
    screen: 'pastExits',
    title: 'Your Past Exits (Wallet Mirror)',
    summary:
      'Connect via Mobile Wallet Adapter or type a .skr domain to audit your actual 30-day Solana DEX sells against simply holding SOL — complete with post-exit trajectories.',
    details: [
      'Read-only wallet inspection with zero transaction signing required',
      'Resolves .skr Solana Seeker domains directly to public wallet addresses',
      'Pre-exit "You Sold Here" charts show what happened in the days after each sell',
    ],
    screenshotAlt: 'Hindsight Past Exits wallet mirror auditing 30-day Solana DEX sells',
  },
  {
    id: 'trainer',
    screen: 'trainer',
    title: 'Exit Timing Trainer (Daily 5 & Endless)',
    summary:
      'Train exit discipline on real, anonymized CoinGecko candlestick history across 1-hour and 30-day windows using natural Android tilt or swipe controls.',
    details: [
      'Blind real Solana market history removes ticker bias while building pattern memory',
      'Tilt Seeker left to hold or right to sell, or tap crisp tactile buttons',
      'Export shareable PNG scorecards and anchor verifiable Solana Devnet Memo proofs',
    ],
    screenshotAlt: 'Hindsight Exit Timing Trainer blind candlestick drill on Seeker',
  },
  {
    id: 'widget-alarms',
    screen: 'widgetAlarms',
    title: 'Synced Alarms & Seeker Home Widget',
    summary:
      'Turn any dragged chart level into a live price target alarm with progress rails that mirror directly onto your Android home-screen widget sparkline.',
    details: [
      'One-tap alarm creation for take-profit highs and dip-buy re-entry targets',
      'Android home-screen widget renders live sparkline and dashed target threshold',
      'Local AsyncStorage snapshots keep launcher telemetry instant without leaking keys',
    ],
    screenshotAlt: 'Hindsight synced target alarms and Seeker Android home-screen widget',
  },
];

export function ProductWalkthrough() {
  return (
    <section id="inside" className="scroll-mt-16 py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-[66ch]">
          <h2 className="font-[family-name:var(--font-display)] text-[30px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[38px]">
            Four instruments built for the moments you decide whether to sell.
          </h2>
          <p className="mt-4 text-[16px] leading-[1.65] text-[#4B5565]">
            Every screen inside Hindsight shares the same sunlit glass precision: real market
            liquidity up front, zero clutter, and one-handed ergonomics tuned for Solana Seeker.
          </p>
        </div>

        <div className="mt-14 space-y-12 sm:space-y-20">
          {FEATURE_PILLARS.map((pillar, index) => {
            const reverseOnDesktop = index % 2 === 1;
            return (
              <article
                key={pillar.id}
                className="sunlit-glass grid items-center gap-8 rounded-[28px] p-6 sm:p-10 lg:grid-cols-12 lg:gap-12"
              >
                <div
                  className={
                    reverseOnDesktop ? 'lg:order-2 lg:col-span-6' : 'lg:order-1 lg:col-span-6'
                  }
                >
                  <h3 className="font-[family-name:var(--font-display)] text-[24px] font-bold leading-[1.2] tracking-[-0.03em] text-[#0B1220] sm:text-[28px]">
                    {pillar.title}
                  </h3>
                  <p className="mt-3.5 max-w-[56ch] text-[15px] leading-[1.68] text-[#4B5565] sm:text-[16px]">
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
                  <DeviceScreenshotFrame screen={pillar.screen} alt={pillar.screenshotAlt} />
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
