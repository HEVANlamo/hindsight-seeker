import { Bell, Download, ExternalLink, Share2, ShieldCheck, Smartphone } from 'lucide-react';
import { mediaManifest } from '../config/mediaManifest';
import { formatPlainVerdictLabel, type TokenAuditResponse } from '../lib/exitSignal';
import { formatPct, formatUsd } from '../lib/tokens';

export interface SeekerMobileSectionProps {
  inspectedAudit: TokenAuditResponse | null;
}

function normalizeEmbedUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return videoId ? `https://www.youtube.com/embed/${videoId}` : trimmed;
    }
    if ((host === 'youtube.com' || host === 'www.youtube.com') && parsed.pathname === '/watch') {
      const videoId = parsed.searchParams.get('v');
      return videoId ? `https://www.youtube.com/embed/${videoId}` : trimmed;
    }
    if ((host === 'loom.com' || host === 'www.loom.com') && parsed.pathname.startsWith('/share/')) {
      const shareId = parsed.pathname.slice('/share/'.length).split('/')[0];
      return shareId ? `https://www.loom.com/embed/${shareId}` : trimmed;
    }
  } catch {
    return trimmed;
  }
  return trimmed;
}

const MOBILE_CAPABILITIES = [
  {
    icon: ShieldCheck,
    title: 'Direct Mainnet Sell',
    detail:
      'Sell directly to USDC or SOL via Jupiter and Mobile Wallet Adapter with a 4-line Sign Card showing exact minimum receive.',
  },
  {
    icon: Bell,
    title: 'Background Push Alerts',
    detail:
      'Set target or safety-floor alerts — Cloudflare checks every 5 minutes and pushes alerts straight to your phone.',
  },
  {
    icon: Smartphone,
    title: 'Android Home Screen Widget',
    detail:
      'Pin your coin to see live price and sell verdict right on your Seeker home screen.',
  },
  {
    icon: Share2,
    title: 'Share From X or Telegram',
    detail:
      'Share any Solana token link or contract address directly into Hindsight to run an instant check.',
  },
] as const;

export function SeekerMobileSection({ inspectedAudit }: SeekerMobileSectionProps) {
  const youtubeUrl = normalizeEmbedUrl(mediaManifest.youtubeEmbedUrl);
  const apkUrl = mediaManifest.apkDownloadUrl.trim();

  const symbol = inspectedAudit?.token?.symbol ?? 'SOL';
  const tokenName = inspectedAudit?.token?.name ?? 'Solana';
  const priceText =
    typeof inspectedAudit?.token?.priceUsd === 'number'
      ? formatUsd(inspectedAudit.token.priceUsd)
      : 'Live spot';
  const change24hText =
    typeof inspectedAudit?.token?.priceChange24hPct === 'number'
      ? `${formatPct(inspectedAudit.token.priceChange24hPct)} 24h`
      : 'Checking 24h move';
  const forecast = inspectedAudit?.ensembleForecast;
  const verdictLabel = forecast
    ? formatPlainVerdictLabel(forecast.action)
    : 'Checking setup';
  const analog = forecast?.analogSummary;
  const sampleCount = analog?.sampleCount ?? 100;
  const dropCount =
    typeof analog?.dropCount === 'number'
      ? analog.dropCount
      : typeof analog?.dropRatePct === 'number'
        ? Math.round((analog.dropRatePct / 100) * sampleCount)
        : null;
  const upsideCount =
    typeof analog?.upsideCount === 'number'
      ? analog.upsideCount
      : typeof analog?.upsideRatePct === 'number'
        ? Math.round((analog.upsideRatePct / 100) * sampleCount)
        : null;

  return (
    <section
      id="seeker-app"
      data-testid="seeker-mobile-section"
      className="scroll-mt-16 border-t border-[#E2E8F0] bg-white py-14 sm:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <span className="inline-flex items-center rounded-full border border-[#DCE5F2] bg-[#F7F9FC] px-3 py-1 text-xs font-bold text-[#0062CC]">
              Solana Seeker · Native Android App ({mediaManifest.appVersion})
            </span>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-[28px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[34px]">
              Built for Solana Seeker.
            </h2>
            <p className="mt-3 max-w-[58ch] text-[15px] leading-[1.6] text-[#475569] sm:text-[16px]">
              Check any coin here on the web. The native Android app adds direct wallet signing,
              background price alerts, and a live home-screen widget.
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {MOBILE_CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="rounded-2xl border border-[#DCE5F2] bg-[#FAFBFD] p-4"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
                      <h3 className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220]">
                        {cap.title}
                      </h3>
                    </div>
                    <p className="mt-1.5 text-xs leading-[1.6] text-[#475569]">{cap.detail}</p>
                  </div>
                );
              })}
            </div>

            {apkUrl && (
              <div className="mt-5">
                <a
                  href={apkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-[#007AFF] px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#0062CC]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Android APK ({mediaManifest.appVersion})
                  <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>

          <div className="lg:col-span-5">
            {youtubeUrl ? (
              <div className="overflow-hidden rounded-3xl border border-[#DCE5F2] bg-[#FAFBFD] p-2 shadow-sm">
                <div className="aspect-video w-full overflow-hidden rounded-2xl bg-[#0B1220]">
                  <iframe
                    src={youtubeUrl}
                    title="Hindsight Solana Seeker walkthrough"
                    className="h-full w-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-[330px] space-y-3">
                <div className="rounded-[32px] border-[6px] border-[#0B1220] bg-[#F7F9FC] p-4 shadow-xl">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748B]">
                    <span>Hindsight · Seeker</span>
                    <span>Check | Alerts</span>
                  </div>
                  <div className="mt-3 rounded-2xl border border-[#DCE5F2] bg-white p-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <span className="font-[family-name:var(--font-display)] text-sm font-extrabold text-[#0B1220]">
                          {symbol}
                        </span>{' '}
                        <span className="text-[11px] text-[#64748B]">{tokenName}</span>
                      </div>
                      <span className="text-sm font-bold text-[#0B1220] tabular-nums">
                        {priceText}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-[#64748B] tabular-nums">
                      {change24hText}
                    </p>
                    <div className="mt-2.5 rounded-xl bg-[#F1F5F9] px-2.5 py-1.5 text-xs font-bold text-[#0B1220]">
                      {verdictLabel}
                    </div>
                    <p className="mt-2 text-[11px] leading-[1.5] text-[#475569]">
                      {dropCount !== null && upsideCount !== null
                        ? `${dropCount}/${sampleCount} similar setups dropped 5%+ · ${upsideCount}/${sampleCount} rose 5%+ (24h).`
                        : 'Waiting for live historical setup comparison.'}
                    </p>
                    <div className="mt-3 rounded-xl bg-[#007AFF] py-2 text-center text-xs font-bold text-white">
                      Sell via Mobile Wallet Adapter
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#DCE5F2] bg-[#FAFBFD] px-4 py-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[#0B1220]">Home Widget · {symbol}</span>
                    <span className="font-bold text-[#0062CC] tabular-nums">{priceText}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#475569]">{verdictLabel}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
