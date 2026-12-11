import { useCallback, useEffect, useRef, useState } from 'react';
import { ArchitectureProofStrip } from './components/ArchitectureProofStrip';
import { DemoVideoTheater } from './components/DemoVideoTheater';
import { PrivacyPolicyPage, TermsOfUsePage } from './components/LegalPages';
import { LiveSellCheckHero } from './components/LiveSellCheckHero';
import { LiveTrackRecordSection } from './components/LiveTrackRecordSection';
import { PortfolioTriageSection } from './components/PortfolioTriageSection';
import { SiteFooter } from './components/SiteFooter';
import { TopNav } from './components/TopNav';
import { isValidSolanaMint } from './lib/exitSignal';
import { FEATURED_SOLANA_COINS } from './lib/tokens';

function normalizeRoute(pathname: string): '/' | '/privacy' | '/terms' {
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  if (trimmed === '/privacy') return '/privacy';
  if (trimmed === '/terms') return '/terms';
  return '/';
}

function readMintFromSearch(search: string): string | null {
  if (!search) return null;
  const raw = new URLSearchParams(search).get('mint')?.trim() ?? '';
  return isValidSolanaMint(raw) ? raw : null;
}

export function App() {
  const [route, setRoute] = useState<'/' | '/privacy' | '/terms'>(() =>
    normalizeRoute(typeof window !== 'undefined' ? window.location.pathname : '/'),
  );
  const [selectedMint, setSelectedMint] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return readMintFromSearch(window.location.search) ?? FEATURED_SOLANA_COINS[0].mint;
    }
    return FEATURED_SOLANA_COINS[0].mint;
  });
  const [inspectedPositionUsd, setInspectedPositionUsd] = useState<number | null>(null);
  const [navNonce, setNavNonce] = useState(0);
  const pendingHashRef = useRef<string | null>(
    typeof window !== 'undefined' && window.location.hash ? window.location.hash : null,
  );

  useEffect(() => {
    const handlePopState = () => {
      pendingHashRef.current = window.location.hash || null;
      const nextRoute = normalizeRoute(window.location.pathname);
      setRoute(nextRoute);
      if (nextRoute === '/') {
        const mintFromUrl = readMintFromSearch(window.location.search);
        setSelectedMint(mintFromUrl ?? FEATURED_SOLANA_COINS[0].mint);
        setInspectedPositionUsd(null);
      }
      setNavNonce((n) => n + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const targetHash = pendingHashRef.current;
    pendingHashRef.current = null;

    if (route === '/' && targetHash) {
      const target = document.querySelector(targetHash);
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }

    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [route, navNonce]);

  const navigate = useCallback((path: string, hash?: string) => {
    const normalized = normalizeRoute(path);
    const nextUrl = hash ? `${normalized}${hash}` : normalized;
    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState({}, '', nextUrl);
    }
    pendingHashRef.current = hash ?? null;
    setRoute(normalized);
    setNavNonce((n) => n + 1);
  }, []);

  const scrollToHero = useCallback(() => {
    const heroEl = document.querySelector('#live-sell-check');
    if (heroEl && typeof heroEl.scrollIntoView === 'function') {
      heroEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const syncMintUrl = useCallback((mint: string) => {
    if (
      typeof window === 'undefined' ||
      !window.history?.replaceState ||
      normalizeRoute(window.location.pathname) !== '/' ||
      !isValidSolanaMint(mint)
    ) {
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('mint', mint);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const handleHeroSelectMint = useCallback(
    (mint: string) => {
      setSelectedMint(mint);
      setInspectedPositionUsd(null);
      syncMintUrl(mint);
    },
    [syncMintUrl],
  );

  const handleWalletSelectMint = useCallback(
    (mint: string, holdingUsd?: number | null) => {
      setSelectedMint(mint);
      setInspectedPositionUsd(
        typeof holdingUsd === 'number' && Number.isFinite(holdingUsd) && holdingUsd > 0
          ? holdingUsd
          : null,
      );
      syncMintUrl(mint);
      scrollToHero();
    },
    [scrollToHero, syncMintUrl],
  );

  const handleTrackRecordSelectMint = useCallback(
    (mint: string) => {
      setSelectedMint(mint);
      setInspectedPositionUsd(null);
      syncMintUrl(mint);
      scrollToHero();
    },
    [scrollToHero, syncMintUrl],
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9FC] text-[#0B1220]">
      <TopNav currentPath={route} onNavigate={navigate} />

      <div className="flex-1">
        {route === '/privacy' ? (
          <PrivacyPolicyPage onBackHome={() => navigate('/')} />
        ) : route === '/terms' ? (
          <TermsOfUsePage onBackHome={() => navigate('/')} />
        ) : (
          <main>
            <LiveSellCheckHero
              selectedMint={selectedMint}
              onSelectMint={handleHeroSelectMint}
              initialPositionUsd={inspectedPositionUsd}
            />
            <PortfolioTriageSection onSelectMint={handleWalletSelectMint} />
            <LiveTrackRecordSection onSelectMint={handleTrackRecordSelectMint} />
            <DemoVideoTheater />
            <ArchitectureProofStrip />
          </main>
        )}
      </div>

      <SiteFooter onNavigate={(path) => navigate(path)} />
    </div>
  );
}

export default App;
