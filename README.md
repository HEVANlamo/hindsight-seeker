# Hindsight (`v4.0.0` — "Know When to Sell")

> **Built for `Long Tail: Seeker Mobile Apps with CoinGecko Data` (`v4.0.0`, `versionCode: 10`): `Sell Check` (`computeExitTimingSignal` plain-English exit verdict, `ExitHorizonGauge` 24h dip-to-peak bar, 60fps UI-thread `DraggableTargetChart` with live target scrubbing, `Set Exit Alarm` handoff, `Sell Now (Trade Guard)`, & `"Your Past Exits"` Wallet Wrapped + `.skr` AllDomains resolution + `Seal On-Chain`) • `Train` (`SELL NOW` vs. `HOLD` instinct training on blind CoinGecko/GeckoTerminal OHLCV windows, seamless deadzoned Accelerometer Tilt-to-Predict, `Candles | Line` SVG curtain reveal, Vector Exit-Accuracy Ring `X/5`, & Endless Arena) • `Alarms` (`Exit & Price Alarms` with `AlarmProgressRail`, 1-tap `+ Take Profit (+10% on $JUP)` & `+ Buy-Back Dip (-8% on $JUP)` starter targets, per-row push testing, & Single-Bounce Seeker SGT SIWS) • `TapCheckWidget` with live Exit Timing badge — inside a Telegram iOS 26 Draggable Liquid Glass Dock.**

---

## Live Links & Release Status

| Resource | Link / Status |
| :--- | :--- |
| **Live Cloudflare Workers Proxy (HTTPS)** | `https://tapcheck-proxy.tapcheck-proxy.workers.dev` (`pro_analyst`, `mainnetRpcConfigured=true`, `kvBound=true`, Worker Version ID: `03fd73f1-9c98-4e8a-a110-1d0b577db69e`, `18/18` `smoke_live.mjs` PASS — `JUP` `ohlcv=24`, all 3 presets `Active Trader` / `Meme Trader` / `SOL Holder`) |
| **HINDSIGHT Endpoints** | [`/api/hindsight/mirror/demo`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/mirror/demo) • [`/api/hindsight/mirror/degen`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/mirror/degen) • [`/api/hindsight/mirror/diamond`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/mirror/diamond) • [`/api/hindsight/daily`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/daily) • [`/api/hindsight/endless`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/hindsight/endless?cursor=0&limit=10) |
| **Final Hindsight v4.0.0 Release APK (EAS `dapp-store`)** | [PENDING_V400_APK] |
| **Previous v3.3.0 Release APK (EAS `dapp-store`)** | [Download Hindsight v3.3.0 APK](https://expo.dev/artifacts/eas/ZKLeioYsBdeXzo2frS3Tcl0TSuEalvu0Ui5-bK-_SMA.apk) (`3.3.0` • `versionCode: 9` • Build ID: [`6b1579be-1193-4bd7-b62a-259bc78250ea`](https://expo.dev/accounts/hevanlamo/projects/tapcheck/builds/6b1579be-1193-4bd7-b62a-259bc78250ea)) |
| **GitHub Releases Mirror** | `[PLACEHOLDER — Upload Final Release APK to GitHub Releases and paste URL here]` |
| **Demo Video (<= 3 min)** | `[PLACEHOLDER — Paste YouTube / Loom / X demo video URL here]` |
| **dApp Store Config & Privacy Policy** | [`dapp-store/config.yaml`](./dapp-store/config.yaml) • [`dapp-store/PRIVACY.md`](./dapp-store/PRIVACY.md) |

---

## What's Inside Hindsight (`4.0.0` / `versionCode: 10`)

1. **Tab 1 — `Sell Check` (`MirrorScreen.tsx`):**
   - **Above the fold ("Know When to Sell" in 2 seconds):** 1-tap token pills (**`SOL` · `JUP` · `WIF` · `BONK`**) + **`+ Any Coin`** sheet (`InteractiveLiquidSheet` without Close buttons) hydrate live CoinGecko audit & 24h OHLCV data.
   - **Hero Exit Verdict (`computeExitTimingSignal`):** Plain-English verdict (`Good Zone to Take Profit` / `Hold — Near Today's Low` / `Thin Pool — Split Your Sell` / `Balanced — Set Your Sell Target`) with short badge (`SELL ZONE` / `HOLD DIP` / `SPLIT SELL` / `SET TARGET`), live `tabular-nums` Price & 24h `%`, **`ExitHorizonGauge`** (24h dip-to-peak bar synced 1:1 with your target price), and `$1,000` real exit retention + buy/sell pressure.
   - **60fps UI-Thread `DraggableTargetChart`:** Drag your `Sell Target` directly across the 24h CoinGecko price curve (or tap `+5%`, `+15%`, `+30%`, `-8% Dip`), then tap **`Set Exit Alarm`** (navigates to `Alarms` prefilled with `{ mint, symbol, targetPriceUsd, condition }`), **`Sell Now (Trade Guard)`** (`PreTradeGuardSheet`), or **`Pin Widget`**.
   - **Below the fold — `"Your Past Exits"`:** Inspect real past wallet exits via `Connect Seeker Wallet` / `.skr` AllDomains resolution or switch presets (`Active Trader`, `Meme Trader`, `SOL Holder`): `Sold Too Early` (with expandable `YouSoldHereChart` & `Notify Me` handoff), `Smartest Exit`, `Hold vs. Trade`, `Seal On-Chain` (Devnet Memo + Solscan), and `Share Wrapped` (`1080×1350` PNG).
2. **Tab 2 — `Train` (`DailyChallengeScreen.tsx`):**
   - **Exit Timing Instinct Training (`Daily 5` + `Endless`):** Every round poses `"You hold $1,000 right now · SELL NOW or HOLD for 6h?"` over blind CoinGecko / GeckoTerminal OHLCV windows (`Candles | Line` SVG toggle + `0.65s` curtain reveal).
   - **Seamless Tilt & Swipe:** Always-on proportional Accelerometer Tilt-to-Predict (`0.14` deadzone, `280ms` hold commit, `SELL NOW` / `HOLD` corner stamps) + button/swipe choices, with exit-focused outcome headlines (`Smart Exit!`, `Sold Too Early!`, `Great Hold!`, `Held Too Long!`).
   - **Vector Exit-Accuracy Ring (`X/5`):** Crisp `react-native-svg` circular progress ring (`daily-accuracy-ring`) + 5 tappable token outcome tiles, `$1,000` Practice Bankroll, `2×–5×` Fever badge (for combos `>= 2`), Instinct Rank tiers (`ROOKIE` → `SOVEREIGN`), Wordle share grid, and Devnet record sealing.
3. **Tab 3 — `Alarms` (`WatchScreen.tsx`):**
   - **`Exit & Price Alarms`:** Live spot price hydration (`priceByMint`) and **`AlarmProgressRail`** cards showing real-time progress toward each target with inline `Trade Guard`, per-row push test bells (`expo-notifications`), and delete.
   - **1-Tap Starter Targets & Custom Targets:** Minimal vector bell-horizon empty state with **`+ Take Profit (+10% on $JUP)`**, **`+ Buy-Back Dip (-8% on $JUP)`**, and **`Custom Target`** sheet (`InteractiveLiquidSheet` without Close buttons), plus `Devnet | Mainnet` switch (`overshootClamping: true`), single-bounce Seeker SGT Ed25519 SIWS, and `Get Free Devnet SOL`.
4. **Telegram iOS 26 Draggable Liquid Glass Dock (`FloatingTabBar.tsx`) & Sunlit Porcelain Widget (`TapCheckWidget.tsx`):**
   - Creamy `BlurView` (`intensity={80}`, `dimezisBlurView`) + UI-thread `Gesture.Pan` liquid lens pill across **`Sell Check`**, **`Train`**, and **`Alarms`**, paired with refined `AnimatedTabIcon.tsx` SVGs (horizon/balance pulse, white-core flame + 3 rising embers, single-ring notification bell).
   - Bright `#FAFBFD` Android Home Widget (`'use no memo';` on line 1) displaying live **Exit Timing Badge** (`SELL ZONE` / `HOLD DIP` / `SPLIT SELL` / `SET TARGET`), live Price, 24h `%`, 24h `SvgWidget` sparkline, `$1k` exit retention, streak/rank badges, and clickable `Data powered by CoinGecko` / `GeckoTerminal` attribution (`>= 10sp`).

---

## Monorepo Architecture

```text
tapcheck-seeker/
├── packages/shared/       # @tapcheck/shared: computeExitTimingSignal, HINDSIGHT calculators, Zod schemas, riskScore, radar
├── apps/proxy/            # Cloudflare Workers + Hono HTTPS proxy (CoinGecko Pro, SWR :stale KV, 60 req/min/IP RL, Helius RPC, SIWS/SGT, Alerts)
├── apps/mobile/           # Native Android Expo/RN app (Sell Check, Train, Alarms, DraggableTargetChart, ExitHorizonGauge, AlarmProgressRail, Liquid Glass Dock, Home Widget)
├── dapp-store/            # Solana dApp Store config.yaml, PRIVACY.md, icon, banner & screenshot assets
└── scripts/
    └── verify_no_leaked_keys.mjs   # Scans repo + unpacked APK (Hermes .hbc, DEX, res, AndroidManifest.xml)
```

---

## How CoinGecko API is Used

Hindsight's Cloudflare Workers proxy (`apps/proxy/src/services/hindsight.ts` + `coingecko.ts`) keeps all CoinGecko Pro API keys strictly off-device (`0` leaked keys in APK) and applies KV `stale-while-revalidate` (`60s` mirror / `300s` daily / `3600s` `:stale`) + `60 req/min/IP` rate limiting:

1. `GET /onchain/networks/solana/wallets/{address}/trades` — Real Solana wallet DEX exit history compared against live spot prices (`GET /api/hindsight/mirror/:wallet`).
2. `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` — Batched live USD spot prices and primary pools for mirror holdings/exits and demo baseline.
3. `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day` — 30-day SOL benchmark OHLCV (`ifHeldSolUsd`) and demo baseline historical exit pricing.
4. `GET /onchain/networks/solana/trending_pools` & `/new_pools` (`?include=base_token`, GeckoTerminal fallback) — Powers UTC-seeded 5-card `GET /api/hindsight/daily`.
5. `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour` — 24h hourly candles (multi-pool `&token=quote` + GeckoTerminal fallback + `/coins/{id}/market_chart?vs_currency=usd&days=1` hourly bucketing fallback, ensuring `JUP` and long-tail tokens return full `24`-candle series) split 70%/30% for the Daily Challenge and scrubbed live in `InteractivePriceChart` (`What-If $100`).
6. `GET /onchain/networks/solana/tokens/{address}` + `/info` + `/top_holders` + `/holders_chart` + `/trades` — Powers Token Audit, Pre-Trade Guard, and Watch charts.

---

## Verification & Setup

```bash
npm install
npm run build --workspace=@tapcheck/shared
npm test
npm run typecheck
npm run lint
node apps/proxy/scripts/smoke_live.mjs
node scripts/verify_no_leaked_keys.mjs
```
