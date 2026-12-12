import { useCallback, useEffect, useRef, useState } from 'react';
import { ArchitectureProofStrip } from './components/ArchitectureProofStrip';
import { PrivacyPolicyPage, TermsOfUsePage } from './components/LegalPages';
import { LiveProofStrip } from './components/LiveProofStrip';
import { LiveSellCheckHero, type TrackRecordSummary } from './components/LiveSellCheckHero';
import { LiveTrackRecordSection } from './components/LiveTrackRecordSection';
import { PortfolioTriageSection } from './components/PortfolioTriageSection';
import { SeekerMobileSection } from './components/SeekerMobileSection';
import { SiteFooter } from './components/SiteFooter';
import { TopNav } from './components/TopNav';
import {
  isValidSolanaMint,
  type TokenAuditResponse,
  type TrackRecordResponse,
} from './lib/exitSignal';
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
  const [inspectedAudit, setInspectedAudit] = useState<TokenAuditResponse | null>(null);
  const [trackRecordData, setTrackRecordData] = useState<TrackRecordResponse | null>(null);
  const [trackRecordOpen, setTrackRecordOpen] = useState<boolean>(false);
  const [judgesProofOpen, setJudgesProofOpen] = useState<boolean>(false);
  const [navNonce, setNavNonce] = useState(0);
  const pendingHashRef = useRef<string | null>(
    typeof window !== 'undefined' && window.location.hash ? window.location.hash : null,
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadSummary() {
      try {
        const res = await fetch('/api/predictions/track-record', {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!res.ok) return;
        const payload = (await res.json()) as Partial<TrackRecordResponse>;
        if (!active) return;
        if (typeof payload.graded24hCount === 'number' && Number.isFinite(payload.graded24hCount)) {
          setTrackRecordData({
            totalLocked: typeof payload.totalLocked === 'number' ? payload.totalLocked : 0,
            graded4hCount: typeof payload.graded4hCount === 'number' ? payload.graded4hCount : 0,
            graded24hCount: payload.graded24hCount,
            hits4h: typeof payload.hits4h === 'number' ? payload.hits4h : 0,
            hits24h: typeof payload.hits24h === 'number' ? payload.hits24h : 0,
            winRate4hPct:
              typeof payload.winRate4hPct === 'number' && Number.isFinite(payload.winRate4hPct)
                ? payload.winRate4hPct
                : null,
            winRate24hPct:
              typeof payload.winRate24hPct === 'number' && Number.isFinite(payload.winRate24hPct)
                ? payload.winRate24hPct
                : null,
            overallWinRatePct:
              typeof payload.overallWinRatePct === 'number' && Number.isFinite(payload.overallWinRatePct)
                ? payload.overallWinRatePct
                : null,
            updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : '',
            recentEntries: Array.isArray(payload.recentEntries) ? payload.recentEntries : [],
          });
        }
      } catch {
        // Non-blocking inline trust summary; modal handles explicit fetch + retry.
      }
    }

    void loadSummary();
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!trackRecordOpen && !judgesProofOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTrackRecordOpen(false);
        setJudgesProofOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [trackRecordOpen, judgesProofOpen]);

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
      setTrackRecordOpen(false);
      setSelectedMint(mint);
      setInspectedPositionUsd(null);
      syncMintUrl(mint);
      scrollToHero();
    },
    [scrollToHero, syncMintUrl],
  );

  const trackRecordSummary: TrackRecordSummary | null =
    trackRecordData && Number.isFinite(trackRecordData.graded24hCount)
      ? {
          graded24hCount: trackRecordData.graded24hCount,
          winRate24hPct: trackRecordData.winRate24hPct,
        }
      : null;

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
              trackRecordSummary={trackRecordSummary}
              onOpenTrackRecord={() => setTrackRecordOpen(true)}
              onAuditLoaded={setInspectedAudit}
            />
            <PortfolioTriageSection onSelectMint={handleWalletSelectMint} />
            <LiveProofStrip
              trackRecord={trackRecordData}
              onSelectMint={handleTrackRecordSelectMint}
              onOpenFullHistory={() => setTrackRecordOpen(true)}
              onOpenJudgesProof={() => setJudgesProofOpen(true)}
            />
            <SeekerMobileSection inspectedAudit={inspectedAudit} />
          </main>
        )}
      </div>

      <SiteFooter
        onNavigate={(path) => navigate(path)}
        onOpenJudgesProof={() => setJudgesProofOpen(true)}
      />

      {trackRecordOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#0B1220]/50 p-4 backdrop-blur-xs sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setTrackRecordOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live Prediction History"
            data-testid="track-record-modal"
            className="my-4 w-full max-w-4xl overflow-hidden rounded-3xl border border-[#DCE5F2] bg-white shadow-2xl"
          >
            <LiveTrackRecordSection
              inModal
              onClose={() => setTrackRecordOpen(false)}
              onSelectMint={handleTrackRecordSelectMint}
            />
          </div>
        </div>
      )}

      {judgesProofOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#0B1220]/50 p-4 backdrop-blur-xs sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setJudgesProofOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Model and Proof for Judges"
            data-testid="judges-proof-modal"
            className="my-4 w-full max-w-5xl overflow-hidden rounded-3xl border border-[#DCE5F2] bg-white shadow-2xl"
          >
            <ArchitectureProofStrip
              inModal
              defaultOpen
              onClose={() => setJudgesProofOpen(false)}
              inspectedAudit={inspectedAudit}
              selectedMint={selectedMint}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
