# Hindsight Drop-In Media Folder

Drop your real Seeker Emulator screenshots and demo walkthrough video into this folder (`apps/web/public/media/`) to automatically replace the built-in interactive previews — no React component edits required.

## Expected Files

| File | Where it appears | Recommended resolution |
| --- | --- | --- |
| `01-sell-check.png` | Product Walkthrough — Sell Check & 2-Way Target Gauge | `1080 × 2400` (9:20 portrait PNG) |
| `02-past-exits.png` | Product Walkthrough — Your Past Exits (Wallet Mirror) | `1080 × 2400` (9:20 portrait PNG) |
| `03-trainer.png` | Product Walkthrough — Exit Timing Trainer | `1080 × 2400` (9:20 portrait PNG) |
| `04-widget-alarms.png` | Product Walkthrough — Synced Alarms & Seeker Home Widget | `1080 × 2400` (9:20 portrait PNG) |
| `demo.mp4` | Demo Video Theater (16:9 HTML5 player) | `1920 × 1080` MP4 (H.264 + AAC) |

## Using YouTube or Loom Instead of a Local MP4

If you prefer hosting the 3-minute walkthrough on YouTube or Loom, paste the embed URL (for example `https://www.youtube.com/embed/YOUR_VIDEO_ID`) into `youtubeEmbedUrl` inside `apps/web/src/config/mediaManifest.ts`. When `youtubeEmbedUrl` is set, the Demo Theater renders the iframe automatically.
