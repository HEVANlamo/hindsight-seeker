import { useEffect, useState } from 'react';
import { mediaManifest } from '../config/mediaManifest';

export interface DemoVideoTheaterProps {
  youtubeEmbedUrl?: string;
  localVideoPath?: string;
}

interface WalkthroughChapter {
  readonly time: string;
  readonly title: string;
  readonly summary: string;
}

const CHAPTERS: readonly WalkthroughChapter[] = [
  {
    time: '0:00',
    title: '1. Live Exit Check',
    summary:
      'Paste any Solana coin or link into Tab 1 to check 24h dip odds, sell target and safety floor, entry P&L plan, and estimated cash out.',
  },
  {
    time: '1:00',
    title: '2. Safe Sell & Receipt',
    summary:
      'Sell 25%, 50%, or 100% to Dollars (USDC) or SOL via Jupiter with a 3% price-cost guard, then save a verifiable on-chain receipt.',
  },
  {
    time: '2:00',
    title: '3. Track Record & Alerts',
    summary:
      'Inspect live 4h and 24h Right/Missed outcomes, set background push price alerts, and sync the home-screen widget.',
  },
];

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

export function DemoVideoTheater({
  youtubeEmbedUrl = mediaManifest.youtubeEmbedUrl,
  localVideoPath = mediaManifest.localVideoPath,
}: DemoVideoTheaterProps = {}) {
  const youtubeUrl = normalizeEmbedUrl(youtubeEmbedUrl);
  const resolvedLocalPath = localVideoPath.trim();
  const [hasLocalVideo, setHasLocalVideo] = useState(false);

  useEffect(() => {
    if (youtubeUrl || !resolvedLocalPath) {
      setHasLocalVideo(false);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function probeLocalVideo() {
      try {
        const res = await fetch(resolvedLocalPath, {
          method: 'HEAD',
          signal: controller.signal,
        });
        if (!active) return;
        const contentType = res.headers.get('content-type') ?? '';
        setHasLocalVideo(res.ok && contentType.toLowerCase().startsWith('video/'));
      } catch {
        if (active) {
          setHasLocalVideo(false);
        }
      }
    }

    void probeLocalVideo();

    return () => {
      active = false;
      controller.abort();
    };
  }, [youtubeUrl, resolvedLocalPath]);

  if (!youtubeUrl && !hasLocalVideo) {
    return null;
  }

  return (
    <section id="demo" className="scroll-mt-16 border-t border-[#E2E8F0] bg-white py-14 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-[60ch]">
          <h2 className="font-[family-name:var(--font-display)] text-[28px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[36px]">
            3-minute Seeker walkthrough.
          </h2>
          <p className="mt-3 text-[15px] leading-[1.6] text-[#475569] sm:text-[16px]">
            End-to-end on Android: live sell check, guarded Jupiter swap, verified live track record,
            and home-screen widget sync.
          </p>
        </div>

        <div className="sunlit-glass-instrument mt-8 overflow-hidden rounded-[24px] p-3 sm:p-4">
          <div className="relative aspect-video w-full overflow-hidden rounded-[18px] border border-[#E2E8F0] bg-[#FAFBFD]">
            {youtubeUrl ? (
              <iframe
                src={youtubeUrl}
                title="Hindsight 3-minute Seeker walkthrough"
                className="h-full w-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <video
                controls
                playsInline
                preload="metadata"
                onError={() => setHasLocalVideo(false)}
                className="h-full w-full bg-[#0B1220] object-contain"
                src={resolvedLocalPath}
              >
                Your browser does not support embedded MP4 playback.
              </video>
            )}
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {CHAPTERS.map((chapter) => (
              <div
                key={chapter.time}
                className="rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-4"
              >
                <div className="flex items-center gap-2">
                  <span className="tabular-nums rounded-full bg-[#007AFF]/10 px-2.5 py-0.5 text-xs font-bold text-[#0062CC]">
                    {chapter.time}
                  </span>
                  <h3 className="font-[family-name:var(--font-display)] text-sm font-bold text-[#0B1220]">
                    {chapter.title}
                  </h3>
                </div>
                <p className="mt-2 text-xs leading-[1.6] text-[#475569]">{chapter.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
