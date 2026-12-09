export interface MediaManifest {
  readonly apkDownloadUrl: string;
  readonly githubRepoUrl: string;
  readonly youtubeEmbedUrl: string;
  readonly localVideoPath: string;
  readonly appVersion: string;
  readonly screenshots: {
    readonly sellCheck: string;
    readonly pastExits: string;
    readonly trainer: string;
    readonly widgetAlarms: string;
  };
}

export type ScreenshotKey = keyof MediaManifest['screenshots'];

/**
 * Drop-in media manifest for Hindsight's web showcase.
 *
 * Replace or populate files in `apps/web/public/media/` — or paste a YouTube/Loom
 * embed URL in `youtubeEmbedUrl` — without editing any component code.
 */
export const mediaManifest: MediaManifest = {
  apkDownloadUrl: 'https://github.com/HEVANlamo/hindsight-seeker/releases',
  githubRepoUrl: 'https://github.com/HEVANlamo/hindsight-seeker',
  youtubeEmbedUrl: '',
  localVideoPath: '/media/demo.mp4',
  appVersion: 'v4.1.0',
  screenshots: {
    sellCheck: '/media/01-sell-check.png',
    pastExits: '/media/02-past-exits.png',
    trainer: '/media/03-trainer.png',
    widgetAlarms: '/media/04-widget-alarms.png',
  },
} as const;
