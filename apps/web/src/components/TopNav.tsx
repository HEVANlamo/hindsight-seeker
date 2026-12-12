import { Download, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { mediaManifest } from '../config/mediaManifest';

export interface TopNavProps {
  currentPath: string;
  onNavigate: (path: string, hash?: string) => void;
}

const NAV_LINKS = [
  { label: 'Check', hash: '#live-sell-check' },
  { label: 'Check a Wallet', hash: '#portfolio-triage' },
  { label: 'Live Proof', hash: '#live-proof' },
  { label: 'Seeker App', hash: '#seeker-app' },
] as const;

export function TopNav({ currentPath, onNavigate }: TopNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const apkUrl = mediaManifest.apkDownloadUrl.trim();

  useEffect(() => {
    setMobileOpen(false);
  }, [currentPath]);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const handleSectionClick = (hash: string) => {
    setMobileOpen(false);
    if (currentPath !== '/') {
      onNavigate('/', hash);
      return;
    }
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', `/${hash}`);
    }
    const target = document.querySelector(hash);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <header className="sunlit-nav-glass sticky top-0 z-50">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setMobileOpen(false);
            onNavigate('/');
          }}
          className="flex items-center gap-2.5 text-[#0B1220]"
        >
          <img
            src="/icon.png"
            alt="Hindsight app icon"
            width={32}
            height={32}
            className="h-8 w-8 rounded-[10px] border border-[#DCE5F2] object-cover"
          />
          <span className="font-[family-name:var(--font-display)] text-[17px] font-bold tracking-[-0.03em]">
            Hindsight
          </span>
        </a>

        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.hash}
              href={`/${link.hash}`}
              onClick={(e) => {
                e.preventDefault();
                handleSectionClick(link.hash);
              }}
              className="text-sm font-medium text-[#475569] transition-colors hover:text-[#0B1220]"
            >
              {link.label}
            </a>
          ))}
        </nav>

        {apkUrl ? (
          <div className="hidden items-center md:flex">
            <a
              href={apkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-[#007AFF] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#0062CC]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download APK</span>
            </a>
          </div>
        ) : (
          <div className="hidden md:block" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#DCE5F2] bg-white text-[#0B1220] md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#DCE5F2] bg-white px-4 pb-5 pt-3 shadow-lg md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => (
              <a
                key={link.hash}
                href={`/${link.hash}`}
                onClick={(e) => {
                  e.preventDefault();
                  handleSectionClick(link.hash);
                }}
                className="rounded-xl px-3 py-2.5 text-[15px] font-medium text-[#0B1220] hover:bg-[#F7F9FC]"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {apkUrl && (
            <div className="mt-3 border-t border-[#DCE5F2] pt-3">
              <a
                href={apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#007AFF] px-4 py-2.5 text-sm font-semibold text-white"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download APK ({mediaManifest.appVersion})</span>
              </a>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
