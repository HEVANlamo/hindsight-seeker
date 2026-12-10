# Hindsight dApp Store Visual Assets

All PNG assets in this directory are valid, non-zero-byte OLED-themed (`#080B10`) graphics sized for the Solana dApp Store (`dapp-store/config.yaml`).

## Inventory

| File | Dimensions | Purpose | Notes |
| :--- | :--- | :--- | :--- |
| `icon-512x512.png` | `512 x 512` | App Icon | Hindsight geometric radar/shield icon with traffic-light accents |
| `banner-1200x600.png` | `1200 x 600` | Feature Banner | Dark OLED hero banner highlighting Exit Forecast, 300 bps Guard & Seeker + MWA |
| `screenshots/01-xray.png` | `1080 x 1920` | Screenshot 1 | Placeholder frame for **Token Forecast & Safety** (`SOL`, `JUP`, `MNGO` + 5-factor breakdown) |
| `screenshots/02-guard.png` | `1080 x 1920` | Screenshot 2 | Placeholder frame for **Pre-Trade Price Guard** (Devnet Memo + Mainnet Safe Swap) |
| `screenshots/03-wallet-shield.png` | `1080 x 1920` | Screenshot 3 | Placeholder frame for **Portfolio & Seeker Connect** (Seeker Connect + SIWS + SGT/SKR) |
| `screenshots/04-widget.png` | `1080 x 1920` | Screenshot 4 | Placeholder frame for **Home Widget & Alerts** (`TapCheckWidget` + Push Deep-Link) |

## Replacing Screenshot Placeholders with Real Device Captures

Before submitting to the Solana dApp Store portal (`https://publish.solanamobile.com`), capture 4 portrait screenshots (`1080 x 1920` or matching 9:16 device resolution) from a Solana Seeker phone or Android Emulator and overwrite:

- `dapp-store/assets/screenshots/01-xray.png`
- `dapp-store/assets/screenshots/02-guard.png`
- `dapp-store/assets/screenshots/03-wallet-shield.png`
- `dapp-store/assets/screenshots/04-widget.png`

Keep the exact filenames so `dapp-store/config.yaml` continues to resolve without edits.
