# Submission Guide — Hindsight (`SUBMISSION_GUIDE.md`)

> **Version:** `Hindsight v5.0.0` (`versionCode: 13`, `package: com.tapcheck.app`) — *Solana Portfolio Exit Radar, Auto-TP & Risk for Seeker*  
> **Tracks:** `CoinGecko Long Tail Hackathon on Solana — Seeker Mobile Apps`, `Superteam Vietnam Build Station: Winter Challenge`, & `Solana Seeker dApp Store`  
> **Live Web App:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev)  
> **Live API Proxy (HTTPS):** [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) • [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) • [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json))  
> **Android Release APK:** Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml)

---

## (a) `<= 3 min` Demo Script

**Recording Setup:** Android Seeker device (or API 33+ emulator with Seed Vault / Phantom / Solflare), **Show Taps** enabled, screen resolution `1080×2400`.

| Time | Screen / Action | Spoken Script |
| :--- | :--- | :--- |
| **0:00 – 0:30** | Launch **Hindsight** into **Tab 1 (`Forecast`)** and open **Portfolio Exit Radar** (Wallet & Seeker sheet or web `#portfolio-triage` with `.skr` / wallet scan). Show `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD` rankings plus at-risk USD and net exit USD after Jupiter slippage. | *"Most traders know when they want to buy, not which bag in their wallet is most likely to dump next. Hindsight scans your whole wallet or .skr domain and ranks what to exit or trim first after real Jupiter slippage."* |
| **0:30 – 1:15** | Inspect **Tab 1 (`Forecast`)**: exit signal (`Sell` / `Trim` / `Hold` / `Wait`), `4h / 12h / 24h` odds, shaded **`Target` (green)** and **`Stop` (red)** zones, **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`), **House-Money Exit Ladder & Slippage Clip-Splitter**, `$1k / $5k / $25k` Jupiter `Est. Receive`, RugCheck + CoinGecko Pro holders, and `5m/1h` order flow. | *"Set your Entry to see exact initials-out math for your House-Money Exit Ladder, clip-splitting across $1k to $25k Jupiter depth, and RugCheck plus CoinGecko Pro whale concentration."* |
| **1:15 – 2:00** | Open **Sell / Auto-TP** (`PreTradeGuardSheet`): show immediate Mainnet `Token -> USDC` / `Token -> SOL` (`25% / 50% / 100%`) with spread checks, switch to **Jupiter Limit** to sign a non-custodial **Auto-TP** limit order via Seed Vault / MWA, and show a 1-click **Solana Blink** link (`/api/actions/sell/:mint`). | *"Exit right away with pre-trade spread checks, or set a non-custodial Jupiter Auto-TP limit order signed with Seed Vault so profits lock in while you sleep."* |
| **2:00 – 2:45** | Swipe to **Tab 2 (`Track Record`)**: show live 5-minute auto-graded forecasts, SHA-256 receipts, `HIT / MISS / Tracking` status, and **`Verify On-Chain`** Solana Memo. Swipe to **Tab 3 (`Alerts`)**, set a **`4h` Crash / `24h` Risk** push alert, and exit to the **Hindsight Home Screen Widget** showing **`Data powered by CoinGecko`**. | *"Every forecast is stamped with a SHA-256 receipt graded every 5 minutes against CoinGecko prices, backed by 4h and 24h risk push alerts and a Seeker home-screen widget."* |

---

## (b) Competition Submission Copy-Paste

### 1. Project Name
```text
Hindsight
```

### 2. Tagline (One-liner)
```text
Solana Portfolio Exit Radar, House-Money Ladders, non-custodial Jupiter Auto-TP limits, Blinks, and a 5-minute SHA-256 track record for Seeker — powered by CoinGecko.
```

### 3. Project Description
```text
Hindsight (v5.0.0 — versionCode 13) helps Solana traders protect profits and avoid round-tripping — from scanning an entire wallet to automating sleep-safe exits on Seeker.

1. Portfolio Exit Radar (Whole-Wallet & .skr Triage):
   - Scans any Solana wallet or .skr domain via GET /api/wallet/:addr/triage and ranks holdings into EXIT_NOW, TRIM_PROFIT, WATCH_RISK, and HOLD urgency buckets with total at-risk USD, estimated net exit USD after Jupiter slippage, and 1-click Sell Blink URLs.

2. Tab 1 — Forecast, House-Money Exit Ladder & Slippage Clip-Splitter:
   - Combines a 1D-CNN + ResMLP, LightGBM + XGBoost (XGBoost folded into drop4h), and Top-50 Historical Analogs in <15ms in pure TypeScript on Cloudflare Workers, calibrated on strictly chronological splits with 24h purge gaps and a deterministic RugCheck safety floor.
   - Displays clear signals (Sell, Trim, Hold, Wait), model agreement (3/3, 2/3, Mixed), and 4h / 12h / 24h drop risk & 24h upside probabilities alongside an interactive Target/Stop chart and Entry presets (-20%, Even, +50%, 2x, custom price).
   - Computes exact House-Money Exit Ladder initials-out sizing and splits large exits across Jupiter $1k / $5k / $25k Est. Receive quotes to avoid liquidity cliffs, backed by CoinGecko Pro Top-10 holder concentration, RugCheck LP/authority safety, and DexScreener 5m vs 1h order flow.

3. Sleep-Safe Auto-TP Limit Orders, Guarded Mainnet Sell & Solana Actions / Blinks:
   - Execute immediate Mainnet swaps via Jupiter (Token -> USDC or Token -> SOL at 25% / 50% / 100% sizing) with pre-trade spread and price-impact checks, or create/list/cancel non-custodial Jupiter Trigger Auto-TP limit orders (/api/trade/trigger/*) signed directly via Seed Vault / MWA.
   - Exposes Solana Actions v2.2 Blinks (/actions.json and /api/actions/sell/:mint) with X-Action-Version and X-Blockchain-Ids headers for 1-click guarded sells, plus a 0-SOL Devnet test, + Add search/QR scanner, and Android Share Intent.

4. Tab 2 — Track Record & Tab 3 — Proactive Model-Risk Push Alerts + Home Widget:
   - Records timestamped SHA-256 forecast receipts, grades 4h and 24h outcomes automatically every 5 minutes against live CoinGecko spot prices (All / Graded / Pending), and supports on-chain Solana Memo sealing (@solana-program/memo) with Solscan links.
   - Dispatches background 4h/24h drop risk spike alerts (drop_prob_4h, drop_prob_24h MODEL_RISK_ALERT) and TP/SL triggers via Cloudflare Cron + Expo Push, synced 2-way with the Seeker Android Home Widget, MWA/Seeker Connect, Ed25519 SIWS + SGT anti-Sybil verification, and .skr domain resolution.

All out-of-sample metrics (94 pools, 174,582 hourly states, drop4h AUC 0.7781, drop24h AUC 0.6932, upside24h AUC 0.7855, ECE 0.0309, +0.2056% after-slippage 24h PnL vs +0.1361% Buy & Hold) are documented in eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md, and GET /api/model/metrics, audited by scripts/verify_no_leaked_keys.mjs and scripts/verify_release_readiness.mjs.
```

### 4. How CoinGecko API is Used
```text
All CoinGecko Pro and Onchain calls execute strictly server-side inside the Cloudflare Workers proxy (https://tapcheck-proxy.tapcheck-proxy.workers.dev) with exponential backoff + KV caching. Zero API keys ever ship in the Android APK or web client, and every mobile screen, widget, and web section renders clickable "Data powered by CoinGecko" and "GeckoTerminal" attribution.

1. GET /onchain/networks/solana/tokens/{mint}?include=top_pools (plus /tokens/{mint}/pools & /info) — Token metadata, live USD spot prices, and top pools sorted by liquidity.
2. GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168 & /ohlcv/day?limit=90 — 7-day hourly and 90-day daily OHLCV candles feeding the exit model, analog matching, and Target/Stop chart (with GeckoTerminal & /coins/{id}/market_chart fallbacks).
3. GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10 & /holders_chart?days=7 — CoinGecko Pro Top-10 holder concentration and 7-day holder count trends.
4. GET /onchain/networks/solana/pools/{pool}/trades, /trending_pools, /new_pools & /onchain/search/pools — Live Solana Radar, + Add token search, and pool order flow.
5. /coins/solana/market_chart & /coins/bitcoin/market_chart — SOL & BTC market regime classification (RISK_ON / NEUTRAL / RISK_OFF) and SOL-relative features.
6. /onchain/wallets/{wallet}/balances, /pnl & /trades — Wallet holdings, realized PnL, and token balance loading powering Portfolio Exit Radar triage, House-Money Exit Ladders, and 25% / 50% / 100% sell sizing.
```

### 5. How Solana is Used
```text
- Mobile Wallet Adapter (MWA) & Seeker Connect (@solana/kit, @wallet-ui/react-native-kit, @solana-mobile/seeker-connect-react-native) across Mainnet & Devnet.
- Ed25519 Sign-In-With-Solana (SIWS) + Mainnet Seeker Genesis Token (SGT) verification (@solana-mobile/skr-genesis-token) with single-use KV nonces and anti-Sybil sgt_claim binding.
- Live Mainnet .skr domain resolution (@solana-mobile/skr-domain) across Wallet & Seeker sheet and Portfolio Exit Radar.
- Jupiter Mainnet Sell (Mint -> USDC / SOL) with pre-trade spread & price-impact checks, non-custodial Jupiter Trigger Auto-TP limit order create/list/cancel (/api/trade/trigger/*), and a 0-SOL Devnet test.
- Solana Actions v2.2 Blinks (/actions.json & /api/actions/sell/:mint) with X-Action-Version and X-Blockchain-Ids headers for 1-click guarded sells.
- On-chain prediction receipt sealing via @solana-program/memo + Solscan verification links.
```

### 6. Live Links & Judge Verification
```text
- Live Web App: https://hindsight.tapcheck-proxy.workers.dev
- Live API Proxy: https://tapcheck-proxy.tapcheck-proxy.workers.dev (/health, /api/model/metrics, /api/predictions/track-record, /actions.json)
- Judge 3-Minute Checklist: JUDGES.md
- Model Walkthrough & Backtests: eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md
- Automated Release & Zero-Secrets Audit: node scripts/verify_no_leaked_keys.mjs && node scripts/verify_release_readiness.mjs --live
- Android Release APK: hindsight-v5.0.0-apk artifact in .github/workflows/build-android-apk.yml
```
