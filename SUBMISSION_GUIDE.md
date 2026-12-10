# Submission Guide — Hindsight (`SUBMISSION_GUIDE.md`)

> **Version:** `Hindsight v5.0.0` (`versionCode: 13`, `package: com.tapcheck.app`) — *Solana Exit Targets & Risk for Seeker*  
> **Tracks:** `CoinGecko Long Tail Hackathon on Solana — Seeker Mobile Apps` & `Superteam Vietnam Build Station: Winter Challenge`  
> **Live Web App:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)  
> **Live API Proxy (HTTPS):** [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) • [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record))  
> **Android Release APK:** Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml)

---

## (a) `<= 3 min` Demo Script

**Recording Setup:** Android Seeker device (or API 33+ emulator with Seed Vault / Phantom / Solflare), **Show Taps** enabled, screen resolution `1080×2400`.

| Time | Screen / Action | Spoken Script |
| :--- | :--- | :--- |
| **0:00 – 0:08** | Launch **Hindsight** straight into **Tab 1 (`Forecast`)** — zero login wall. Show the exit signal (`Sell` / `Trim` / `Hold` / `Wait`), model agreement (`3/3`), `4h / 12h / 24h` drop & upside odds, shaded **`Target` (green)** and **`Stop` (red)** chart zones, and `$1k / $5k / $25k` Jupiter `Est. Receive`. | *"Before you sell or hold a Solana token, Hindsight shows your Target and Stop levels, calibrated 24h risk odds, and exact Jupiter net receive cash in one screen."* |
| **0:08 – 1:10** | Switch quick tokens (`SOL`, `JUP`, `WIF`, `BONK`), tap **`+ Add`** (CoinGecko pool search / QR scan), or trigger **Android Share Intent** from DexScreener/X. Scrub the chart, switch **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`, custom), and inspect Historical Analogs, Jupiter `$1k/$5k/$25k` `Est. Receive`, CoinGecko Pro Top-10 holders + RugCheck, and DexScreener `5m/1h` flow. | *"Pick your Entry preset to tailor Target and Stop levels, backed by past analog hit rates, multi-size Jupiter slippage, RugCheck plus CoinGecko Pro whale concentration, and live 5-minute flow."* |
| **1:10 – 1:55** | Open the top-right **Wallet & Seeker** sheet (MWA / Seeker Connect, Ed25519 SIWS + Seeker Genesis Token `SGT`, `.skr` domain resolution), then tap **`Sell`** to show Mainnet `Token -> USDC` or `Token -> SOL` quotes with `25% / 50% / 100%` wallet sizing and pre-trade spread/impact protection (or run the **`0-SOL` Devnet test**). | *"Connect with Seeker Connect or MWA, verify your Seeker Genesis Token, and execute a Mainnet sell into USDC or SOL at 25%, 50%, or 100% sizing with pre-trade spread checks."* |
| **1:55 – 2:45** | Swipe to **Tab 2 (`Track Record`)**: show live 5-minute auto-graded forecasts, SHA-256 receipts, `HIT / MISS / Tracking` status, and **`Verify On-Chain`**. Swipe to **Tab 3 (`Alerts`)**, set a **TP/SL Push Alert**, and exit to the **Hindsight Home Screen Widget** showing live price, dashed `Target`/`Stop` line, and **`Data powered by CoinGecko`**. | *"Every call is stamped with a SHA-256 receipt and graded every 5 minutes against CoinGecko prices, with optional Solana Memo receipts, push alerts, and a Seeker home-screen widget."* |

---

## (b) Competition Submission Copy-Paste

### 1. Project Name
```text
Hindsight
```

### 2. Tagline (One-liner)
```text
Calibrated Solana exit targets, 24h risk odds, net $1k/$5k/$25k Jupiter sell execution, and a 5-minute SHA-256 track record for Seeker — powered by CoinGecko.
```

### 3. Project Description
```text
Hindsight (v5.0.0 — versionCode 13) helps Solana traders decide when to sell, trim, hold, or wait — with clear Target and Stop levels, calibrated 24h Risk and 24h Upside probabilities, and real Jupiter net receive cash before executing a swap.

1. Tab 1 — Forecast (Exit Signal, Target/Stop Chart & Safe Sell):
   - Combines a 1D-CNN + ResMLP, LightGBM + XGBoost (XGBoost folded into drop4h), and Top-50 Historical Analogs in <15ms in pure TypeScript on Cloudflare Workers, calibrated on strictly chronological splits with 24h purge gaps and a deterministic RugCheck safety floor.
   - Displays clear signals (Sell, Trim, Hold, Wait), model agreement (3/3, 2/3, Mixed), and 4h / 12h / 24h drop risk & 24h upside probabilities.
   - Interactive Target/Stop chart with Entry presets (-20%, Even, +50%, 2x, custom price), historical analog hit rates, live Jupiter $1k / $5k / $25k Est. Receive slippage, CoinGecko Pro Top-10 holder concentration + RugCheck LP/authority checks, and DexScreener 5m vs 1h order flow.
   - Mainnet Sell via Jupiter (Token -> USDC or Token -> SOL at 25% / 50% / 100% sizing) with spread and price-impact checks, plus a 0-SOL Devnet test, + Add search/QR scanner, and Android Share Intent from any DEX or explorer link.

2. Tab 2 — Track Record (Live 5-Minute Auto-Graded SHA-256 Ledger + Solana Memo):
   - Records timestamped SHA-256 forecast receipts and grades 4h and 24h outcomes automatically every 5 minutes against live CoinGecko spot prices (All / Graded / Pending filters).
   - Supports on-chain receipt sealing via @solana-program/memo with direct Solscan links.

3. Tab 3 — Alerts, Seeker Identity & Android Home Widget:
   - Background TP/SL price, liquidity, and risk alerts backed by a 5-minute Cloudflare Workers cron and Expo Push notifications.
   - Native MWA & Seeker Connect wallet adapter, Ed25519 SIWS + Seeker Genesis Token (SGT) anti-Sybil verification, .skr domain resolution, and an Android Home Widget with dashed Target/Stop lines and clickable Data powered by CoinGecko attribution.

All out-of-sample metrics (94 pools, 174,582 hourly states, drop4h AUC 0.7757, drop24h AUC 0.6908, upside24h AUC 0.7823, ECE 0.0359, +0.1968% after-slippage 24h PnL vs +0.1361% Buy & Hold) are documented in eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md, and GET /api/model/metrics, verified by node scripts/verify_release_readiness.mjs.
```

### 4. How CoinGecko API is Used
```text
All CoinGecko Pro and Onchain calls execute strictly server-side inside the Cloudflare Workers proxy (https://tapcheck-proxy.tapcheck-proxy.workers.dev) with exponential backoff + KV caching. Zero API keys ever ship in the Android APK or web client, and every mobile screen, widget, and web section renders clickable "Data powered by CoinGecko" and "GeckoTerminal" attribution.

1. GET /onchain/networks/solana/tokens/{mint}?include=top_pools (plus /tokens/{mint}/pools & /info) — Token metadata, live USD spot prices, and top pools sorted by liquidity.
2. GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168 & /ohlcv/day?limit=90 — 7-day hourly and 90-day daily OHLCV candles feeding the exit model, analog matching, and Target/Stop chart (with GeckoTerminal & /coins/{id}/market_chart fallbacks).
3. GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10 & /holders_chart?days=7 — CoinGecko Pro Top-10 holder concentration and 7-day holder count trends.
4. GET /onchain/networks/solana/pools/{pool}/trades, /trending_pools, /new_pools & /onchain/search/pools — Live Solana Radar, + Add token search, and pool order flow.
5. /coins/solana/market_chart & /coins/bitcoin/market_chart — SOL & BTC market regime classification (RISK_ON / NEUTRAL / RISK_OFF) and SOL-relative features.
6. /onchain/wallets/{wallet}/balances, /pnl & /trades — Wallet holdings and token balance loading for 25% / 50% / 100% sell sizing.
```

### 5. How Solana is Used
```text
- Mobile Wallet Adapter (MWA) & Seeker Connect (@solana/kit, @wallet-ui/react-native-kit, @solana-mobile/seeker-connect-react-native) across Mainnet & Devnet.
- Ed25519 Sign-In-With-Solana (SIWS) + Mainnet Seeker Genesis Token (SGT) verification (@solana-mobile/skr-genesis-token) with single-use KV nonces and anti-Sybil sgt_claim binding.
- Live Mainnet .skr domain resolution (@solana-mobile/skr-domain).
- Jupiter Mainnet Sell (Mint -> USDC / SOL) with pre-trade spread & price-impact checks plus a 0-SOL Devnet test.
- On-chain prediction receipt sealing via @solana-program/memo + Solscan verification links.
```

### 6. Live Links & Judge Verification
```text
- Live Web App: https://hindsight.tapcheck-proxy.workers.dev
- Live API Proxy: https://tapcheck-proxy.tapcheck-proxy.workers.dev (/health, /api/model/metrics, /api/predictions/track-record)
- Judge 3-Minute Checklist: JUDGES.md
- Model Walkthrough & Backtests: eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md
- Automated Release & Zero-Secrets Audit: node scripts/verify_release_readiness.mjs --live
- Android Release APK: hindsight-v5.0.0-apk artifact in .github/workflows/build-android-apk.yml
```
