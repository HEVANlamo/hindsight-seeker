# Hackathon Submission Guide — Hindsight (`SUBMISSION_GUIDE.md`)

> **Version:** `Hindsight v5.0.0` (`versionCode: 13`, `package: com.tapcheck.app`) — *Profit-First Solana Exit Intelligence for Seeker*  
> **Tracks:** `CoinGecko Long Tail Hackathon on Solana — Seeker Mobile Apps` & `Superteam Vietnam Build Station: Winter Challenge`  
> **Live Web Showcase:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)  
> **Live API Proxy (HTTPS):** [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) • [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record))  
> **Android Release APK:** Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml)

---

## (a) `<= 3 min` Demo Script (Opens with 5-Second Profit Hook)

**Recording Setup:** Android Seeker device (or API 33+ emulator with Seed Vault / Phantom / Solflare), **Show Taps** enabled, screen resolution `1080×2400`.

| Time | Screen / Action | Spoken Script |
| :--- | :--- | :--- |
| **0:00 – 0:08** | **[5-Second Profit Hook]** Launch **Hindsight**: straight into **Tab 1 (`Forecast`)** — zero login wall. Show the **3-Model Quant Ensemble** verdict (`TAKE PROFIT` / `SCALE OUT` / `HOLD` / `STOP-LOSS RISK`), `3/3` agreement, `4h / 12h / 24h` drop & upside odds, shaded **TP1–TP2 (green)** and **SL (red)** zones, and `$1k / $5k / $25k` Jupiter exit cash. | *"Should you sell or hold right now, at what exact price, and how much cash do you actually keep? Hindsight gives you a calibrated 3-model exit forecast and real Jupiter exit cash the second you open the app."* |
| **0:08 – 1:10** | Switch quick pills (`SOL`, `JUP`, `WIF`, `BONK`), tap **`+ Any Coin`** (live CoinGecko pool search / QR scan), or trigger **Android Share Intent** from DexScreener/X. Scrub `DraggableTargetChart`, tap **1-Tap Position Plan** (`-20%`, `Even`, `+50%`, `2x`, `Custom Entry`), and inspect the **4 Proof Tiles** (Analogs + causal hit rate, Jupiter `$1k/$5k/$25k` Exit Reality, CoinGecko Pro Top-10 holders + RugCheck, DexScreener `5m/1h` flow). | *"Tap your entry preset to get personalized Take-Profit and Stop-Loss zones backed by four proof tiles: historical analogs, multi-size Jupiter exit slippage, RugCheck plus CoinGecko Pro whale concentration, and live 5-minute flow."* |
| **1:10 – 1:55** | Open the top-right **Wallet & Seeker** sheet (MWA / Seeker Connect, Ed25519 SIWS + Seeker Genesis Token `SGT`, `.skr` domain resolution), then tap **`Sell Now (Jupiter Guard)`** to show **True Mainnet Safe Sell** (`Token -> USDC` or `Token -> SOL` with `25% / 50% / 100%` wallet sizing and pre-trade spread/impact guard — or **`Devnet Proof Test (0 SOL)`**). | *"Connect with Seeker Connect or MWA, verify your Seeker Genesis Token, and execute a guarded Mainnet sell into USDC or SOL with 25%, 50%, or 100% balance sizing."* |
| **1:55 – 2:45** | Swipe to **Tab 2 (`Track Record`)**: show live 5-minute auto-graded forecasts, SHA-256 receipts, `HIT / MISS / Tracking` badges, and **`Lock On-Chain (Solana Memo)`**. Swipe to **Tab 3 (`Alerts`)**, set a **TP/SL Push Alert**, and exit to the **Hindsight Home Screen Widget** showing live price, dashed TP/SL target line, and **`Data powered by CoinGecko`**. | *"Every forecast locks a SHA-256 receipt graded automatically every 5 minutes, with one-tap Solana Memo sealing, background TP/SL push alerts, and a Seeker home-screen widget powered by CoinGecko."* |

---

## (b) Competition Submission Copy-Paste

### 1. Project Name
```text
Hindsight
```

### 2. Tagline (One-liner)
```text
Profit-first Solana exit intelligence for Seeker: <15ms 3-model quant forecasts, TP1/SL chart zones, net $1k/$5k/$25k Jupiter sell guard, and a live 5-minute SHA-256 track record powered by CoinGecko.
```

### 3. Project Description
```text
Hindsight (v5.0.0 — versionCode 13) answers the only question that matters to Solana traders before clicking sell or hold: "Should I sell or hold right now, at what exact TP1/SL price, how much net cash do I keep on Jupiter, and why should I trust this number?"

1. Tab 1 — Forecast (3-Model Quant Ensemble + TP/SL Chart + 4 Proof Tiles + True Mainnet Sell):
   - Runs a deterministic 3-model ensemble (PyTorch 1D-CNN + ResMLP, LightGBM, and Top-50 Historical Analog k-NN) in <15ms in pure TypeScript on Cloudflare Workers, fused with a calibrated meta-stacker and a deterministic RugCheck hard safety cap.
   - Displays plain-English Action Pills (TAKE PROFIT, SCALE OUT, HOLD, STOP-LOSS RISK, WAIT — NO EDGE), model agreement (3/3, 2/3, Mixed), and 4h / 12h / 24h drop & upside probabilities.
   - Interactive DraggableTargetChart renders shaded TP1-TP2 (green) and SL (red) zones, a pulsing Live Price radar dot, and 1-Tap Position Plan presets (-20%, Even, +50%, 2x, Custom Entry).
   - 4 Proof Tiles: Top-50 Historical Analogs + zero-lookahead causal hit rate, Jupiter $1k / $5k / $25k Exit Reality slippage, CoinGecko Pro Top-10 holder concentration + RugCheck LP/authority checks, and DexScreener 5m vs 1h orderflow + Paid Boost detection.
   - True Mainnet Safe Sell via Jupiter Guard (Token -> USDC or Token -> SOL with 25% / 50% / 100% wallet sizing and spread/impact protection) plus Devnet Proof Test (0 SOL), + Any Coin persisted search/QR scanner, and Android Share Intent deep-linking from any DEX/explorer URL.

2. Tab 2 — Track Record (Live 5-Minute Auto-Graded SHA-256 Ledger + Solana Memo):
   - Locks timestamped SHA-256 prediction receipts and grades 4h and 24h outcomes automatically every 5 minutes against live CoinGecko spot prices (All / Graded / Pending filters).
   - Supports one-tap on-chain receipt sealing via @solana-program/memo with direct Solscan links.

3. Tab 3 — Alerts, Seeker Identity & Android Home Widget:
   - Background TP/SL price, liquidity, and risk alerts backed by a 5-minute Cloudflare Workers cron and Expo Push notifications.
   - Native MWA & Seeker Connect wallet adapter, Ed25519 SIWS + Seeker Genesis Token (SGT) anti-Sybil verification, .skr domain resolution, and a Sunlit Porcelain Android Home Widget with dashed TP/SL target lines and clickable Data powered by CoinGecko attribution.

All out-of-sample ML validation metrics are tracked transparently in eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md, and GET /api/model/metrics, enforced by our automated release auditor (node scripts/verify_release_readiness.mjs).
```

### 4. How CoinGecko API is Used
```text
All CoinGecko Pro and Onchain calls execute strictly server-side inside the Cloudflare Workers proxy (https://tapcheck-proxy.tapcheck-proxy.workers.dev) with exponential backoff + KV caching. Zero API keys ever ship in the Android APK or web client, and every mobile screen, widget, and web section renders clickable "Data powered by CoinGecko" and "GeckoTerminal" attribution.

1. GET /onchain/networks/solana/tokens/{mint}?include=top_pools (plus /tokens/{mint}/pools & /info) — Token metadata, live USD spot prices, and top pools sorted by liquidity.
2. GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168 & /ohlcv/day?limit=90 — 7-day hourly and 90-day daily OHLCV candles feeding the 3-Model Quant Ensemble, causal proof, and TP/SL chart (with GeckoTerminal & /coins/{id}/market_chart fallbacks).
3. GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10 & /holders_chart?days=7 — CoinGecko Pro whale concentration and 7-day holder count trends.
4. GET /onchain/networks/solana/pools/{pool}/trades, /trending_pools, /new_pools & /onchain/search/pools — Live Solana Radar, + Any Coin token search, and pool orderflow context.
5. /coins/solana/market_chart & /coins/bitcoin/market_chart — SOL & BTC market regime classification (RISK_ON / NEUTRAL / RISK_OFF) and SOL-relative features.
6. /onchain/wallets/{wallet}/balances, /pnl & /trades — Wallet holdings and token balance loading for 25% / 50% / 100% sell sizing.
```

### 5. How Solana is Used
```text
- Mobile Wallet Adapter (MWA) & Seeker Connect (@solana/kit, @wallet-ui/react-native-kit, @solana-mobile/seeker-connect-react-native) across Mainnet & Devnet.
- Ed25519 Sign-In-With-Solana (SIWS) + Mainnet Seeker Genesis Token (SGT) verification (@solana-mobile/skr-genesis-token) with single-use KV nonces and anti-Sybil sgt_claim binding.
- Live Mainnet .skr domain resolution (@solana-mobile/skr-domain).
- Jupiter Mainnet Safe Sell (Mint -> USDC / SOL) with pre-trade spread & price-impact guard plus Devnet Proof Test (0 SOL).
- On-chain prediction receipt sealing via @solana-program/memo + Solscan verification links.
```

### 6. Live Links & Judge Verification
```text
- Live Web Showcase: https://hindsight.tapcheck-proxy.workers.dev
- Live API Proxy: https://tapcheck-proxy.tapcheck-proxy.workers.dev (/health, /api/model/metrics, /api/predictions/track-record)
- Judge 3-Minute Checklist: JUDGES.md
- Automated Release & Zero-Secrets Audit: node scripts/verify_release_readiness.mjs --live
- Android Release APK: hindsight-v5.0.0-apk artifact in .github/workflows/build-android-apk.yml
```
