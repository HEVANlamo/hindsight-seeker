import { mediaManifest } from '../config/mediaManifest';
import { COINGECKO_API_URL } from '../lib/tokens';

export interface SiteFooterProps {
  onNavigate: (path: string) => void;
}

export function SiteFooter({ onNavigate }: SiteFooterProps) {
  return (
    <footer className="border-t border-[#DCE5F2] bg-white/70">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon.png"
              alt="Hindsight mark"
              width={28}
              height={28}
              className="h-7 w-7 rounded-lg border border-[#DCE5F2] object-cover"
            />
            <span className="font-[family-name:var(--font-display)] text-base font-bold tracking-[-0.03em] text-[#0B1220]">
              Hindsight
            </span>
            <span className="text-xs font-medium text-[#64748B]">· Built for Solana Seeker</span>
          </div>
          <p className="text-[13px] text-[#4B5565]">
            Live Solana market telemetry —{' '}
            <a
              href={COINGECKO_API_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#0B1220] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF]"
            >
              Data powered by CoinGecko
            </a>{' '}
            ·{' '}
            <a
              href="https://www.geckoterminal.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#4B5565] underline decoration-[#DCE5F2] underline-offset-4 transition-colors hover:text-[#007AFF]"
            >
              GeckoTerminal
            </a>
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap items-center gap-5 text-sm font-medium text-[#4B5565]">
          <a
            href={mediaManifest.githubRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[#0B1220]"
          >
            GitHub
          </a>
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/privacy');
            }}
            className="transition-colors hover:text-[#0B1220]"
          >
            Privacy
          </a>
          <a
            href="/terms"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/terms');
            }}
            className="transition-colors hover:text-[#0B1220]"
          >
            Terms
          </a>
        </nav>
      </div>
    </footer>
  );
}
