import { Clock, Film, Play, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { mediaManifest } from '../config/mediaManifest';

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
      'Share any Solana link or mint into Tab 1 to check 24h Risk, Target and Stop zones, entry P&L split, and net Jupiter receive.',
  },
  {
    time: '1:00',
    title: '2. Safe Sell & Memo Receipt',
    summary:
      'Execute Token to USDC/SOL swaps via Jupiter with 25%/50%/100% sizing and a 300 bps spread guard, then lock a Solana Memo receipt.',
  },
  {
    time: '2:00',
    title: '3. Track Record & Alerts',
    summary:
      'Inspect live 4h and 24h HIT/MISS grades, set background push price targets, and sync the home-screen widget.',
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

export function DemoVideoTheater() {
  const youtubeUrl = normalizeEmbedUrl(mediaManifest.youtubeEmbedUrl);
  const localVideoPath = mediaManifest.localVideoPath.trim();
  const [hasLocalVideo, setHasLocalVideo] = useState(false);

  useEffect(() => {
    if (youtubeUrl || !localVideoPath) {
      setHasLocalVideo(false);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function probeLocalVideo() {
      try {
        const res = await fetch(localVideoPath, {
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
  }, [youtubeUrl, localVideoPath]);

  return (
    <section id="demo" className="scroll-mt-16 border-t border-[#E2E8F0] bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-[60ch]">
          <h2 className="font-[family-name:var(--font-display)] text-[28px] font-extrabold leading-[1.14] tracking-[-0.03em] text-[#0B1220] sm:text-[36px]">
            3-minute Seeker walkthrough.
          </h2>
          <p className="mt-3 text-[15px] leading-[1.6] text-[#475569] sm:text-[16px]">
            End-to-end on Android: live exit check, guarded Jupiter sell, SHA-256 track record
            grading, and home-screen widget sync.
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
            ) : hasLocalVideo ? (
              <video
                controls
                playsInline
                preload="metadata"
                onError={() => setHasLocalVideo(false)}
                className="h-full w-full bg-[#0B1220] object-contain"
                src={localVideoPath}
              >
                Your browser does not support embedded MP4 playback.
              </video>
            ) : (
              <div
                data-testid="demo-theater-cover"
                className="flex h-full w-full flex-col justify-between bg-[radial-gradient(65%_75%_at_80%_15%,rgba(0,122,255,0.08),rgba(250,251,253,0)_65%),linear-gradient(180deg,#FAFBFD_0%,#EFF4FB_100%)] p-6 sm:p-10"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B1220]">
                    <Film className="h-3.5 w-3.5 text-[#007AFF]" aria-hidden="true" />
                    <span>Seeker Device Capture Ready</span>
                  </div>
                  <span className="tabular-nums inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-xs font-medium text-[#475569]">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>3:00 runtime</span>
                  </span>
                </div>

                <div className="my-auto flex flex-col items-center py-4 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#007AFF]/20 bg-white shadow-sm sm:h-20 sm:w-20">
                    <Play className="ml-1 h-7 w-7 fill-[#007AFF] text-[#007AFF] sm:h-8 sm:w-8" aria-hidden="true" />
                  </div>
                  <h3 className="mt-5 font-[family-name:var(--font-display)] text-xl font-bold text-[#0B1220] sm:text-2xl">
                    Drop in your walkthrough recording anytime
                  </h3>
                  <p className="mt-2 max-w-[52ch] text-sm leading-[1.6] text-[#475569]">
                    Place an MP4 at{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-[#0B1220]">
                      apps/web/public/media/demo.mp4
                    </code>{' '}
                    or add a YouTube/Loom URL in{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-[#0B1220]">
                      src/config/mediaManifest.ts
                    </code>
                    .
                  </p>
                </div>

                <div className="hidden items-center justify-between border-t border-[#E2E8F0] pt-4 text-xs font-medium text-[#475569] sm:flex">
                  <span className="inline-flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5 text-[#007AFF]" aria-hidden="true" />
                    <span>Ready for MP4 or embed</span>
                  </span>
                  <span className="tabular-nums text-[#64748B]">16:9 · 1080p</span>
                </div>
              </div>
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
