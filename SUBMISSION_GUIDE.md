# Submission Guide — Hindsight (`SUBMISSION_GUIDE.md`)

> **Version:** `Hindsight v5.0.0` (`versionCode: 13`, `package: com.tapcheck.app`) — *Exit Timing & Guarded Execution for Solana Seeker*  
> **Tracks:** `CoinGecko Long Tail Hackathon on Solana — Seeker Mobile Apps`, `Superteam Vietnam Build Station: Winter Challenge`, & `Solana Seeker dApp Store`  
> **Live Web App:** [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) (`?mint=<mint>` share links)  
> **Live API Proxy (HTTPS):** [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) • [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) • [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json))  
> **Android Release APK:** Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml)

---

## (a) `<= 3 min` Demo Script

**Recording Setup:** Android Seeker device (or API 33+ emulator with Seed Vault / Phantom / Solflare), **Show Taps** enabled, screen resolution `1080×2400`.

| Time | Screen / Action | Spoken Script |
| :--- | :--- | :--- |
| **0:00 – 0:30** | Launch **Hindsight** into **Tab 1 (`Check` / `ForecastScreen`)** — show the 2-second primary view (verdict: `Sell now` / `Sell some` / `Hold`, 5%-step floored probabilities, green `Target $X` / red `Floor $Y` chart labels, net Jupiter receive, 50-bps historical proof), then open the **Wallet** sheet (or Web `#portfolio-triage`) to show dust-free wallet triage with `"No live exit route"` honesty for unroutable tokens and 1-click **`Cash Out ↗`** on Web. | *"A trader should know what to do with their position in two seconds. Hindsight shows a plain verdict, Target and Floor levels, and real Jupiter cash up front — and checks your whole wallet to highlight which holdings need action first."* |
| **0:30 – 1:15** | Enter a custom `$` position size and switch **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`), expand **`More Details`** -> **`Technical details`** to inspect exact calibrated probabilities (`4h 3%+ Dip`, `12h 4%+ Dip`, `24h 5%+ Dip`, `24h 5%+ Rise`), 3-model breakdown, the **House-Money Exit Ladder & Slippage Clip-Splitter**, `$1k / $5k / $25k` Jupiter net receive, RugCheck + CoinGecko Pro holders, `Top-100` historical analogs, and `Copy Solana Blink` (alongside `https://hindsight.tapcheck-proxy.workers.dev/?mint=<mint>` share links). | *"Set your size and Entry to see exact initials-out math on the House-Money Ladder, clip-splitting across $1k to $25k Jupiter depth, and deeper model and safety checks tucked cleanly inside More Details."* |
| **1:15 – 2:00** | Open **Sell / Auto-Sell** (`PreTradeGuardSheet`): show immediate Mainnet `Token -> Dollars (USDC)` / `Token -> SOL` (`25% / 50% / 100%`) with quote pinning (`minOutAmountAtomic`) and top-level tx program verification, then switch to **`Auto-Sell`** (Jupiter Trigger) to show the plain-English holding notice and sign a non-custodial limit order via Seed Vault / MWA (with client-side `makingAmountAtomic` / `takingAmountAtomic` verification against `SignCard` terms). | *"Exit immediately with quote pinning and transaction verification, or sign a non-custodial Jupiter Auto-Sell order with Seed Vault that verifies order amounts client-side and holds coins until it fills or you cancel anytime."* |
| **2:00 – 2:45** | Swipe to **Tab 2 (`Track Record`)**: show 5-minute auto-graded canonical SHA-256 receipts (`"Verified match"`), separated `4h` / `24h` KPIs (`MIN_SAMPLE_FOR_HEADLINE_PCT = 10`, excluding `safetyCapApplied` rows), expand **`Verify receipt`** to inspect `3/3 Agree` and tap **`Lock Memo`** (non-duplicating `entryId` Solana Memo verified on-chain via `verifyPredictionMemoOnChain`). Swipe to **Tab 3 (`Alerts` / `WatchScreen.tsx`)**, set a **`Price` \| `24h 5%+ Dip` \| `4h 5%+ Dip`** push alert, and exit to the **Hindsight Home Screen Widget** showing **`Data powered by CoinGecko`**. | *"Every call is stamped with a SHA-256 receipt checked every 5 minutes against real CoinGecko prices, backed by 4h and 24h 5%+ dip alerts and a Seeker home widget."* |

---

## (b) Competition Submission Copy-Paste

### 1. Project Name
```text
Hindsight
```

### 2. Tagline (One-liner)
```text
Exit timing for Solana Seeker: wallet triage, House-Money Ladders, non-custodial Jupiter Auto-Sell orders, share links & Blinks, and a 5-minute SHA-256 track record — powered by CoinGecko.
```

### 3. Project Description
```text
Hindsight (v5.0.0 — versionCode 13) helps Solana traders evaluate exits in 2 seconds without information overload — from scanning an entire wallet to automating limit exits on Seeker.

1. 2-Second Forecast + Progressive Disclosure (Tab 1 Check & Web Hero):
   - Leads with a 3-state verdict (Sell now, Sell some, or Hold), 5%-step floored probabilities (Math.floor), interactive green Target $X and red Floor $Y chart labels, inline custom $ size + Entry presets (-20%, Even, +50%, 2x), real Jupiter net receive cash ($1k / $5k / $25k), and conservative 50-bps friction-adjusted historical proof (frictionAdjustedHitRatePct).
   - Confirmed unroutable tokens (NO_JUPITER_EXIT_ROUTE) show disabled "Can't sell right now", transient failures (JUPITER_UNAVAILABLE) show "Can't check right now" + Retry, and >5-minute cached responses (isOldData) show "--" for stale dollar amounts while keeping Sell openable.
   - Deeper details — House-Money Exit Ladder & Slippage Clip-Splitter (packages/shared/src/exitLadder.ts with $5k/$1k liquidityCliffRatio, conservative AMM fee floor below $1k, and displayedExitCostPct anchor), CoinGecko Pro Top-10 holders, RugCheck LP/authority checks, 5m/1h order flow, and a collapsed Technical details sub-toggle (exact calibrated 4h 3%+ Dip, 12h 4%+ Dip, 24h 5%+ Dip, 24h 5%+ Rise probabilities, 3-model breakdown, Top-100 Historical Analogs, and Copy Solana Blink) — stay tucked inside a single collapsed More Details drawer.
   - Runs <15ms pure TypeScript inference combining 1D-CNN + ResMLP, LightGBM + XGBoost (multi-head XGBoost folded across drop4h, drop12h, drop24h, and optSl24h), and Top-100 Historical Analogs (1,600 quantized Train states), backed by an action-only RugCheck safety override that preserves pure calibrated probabilities (critical flags -> Sell now; non-critical safetyCapApplied warnings -> Sell some with "Safety warning overrides price odds").

2. Dust-Free Wallet Triage (Whole-Wallet & .skr Support):
   - Scans any Solana wallet or .skr domain via GET /api/wallet/:addr/triage, filters out <$5 dust spam, excludes unroutable tokens ("No live exit route") from overstated cash-out totals, computes unified selectExitCostPct across estimatedNetExitUsd, EXIT_NOW / WATCH_RISK checks, and response payload, and provides 1-click "Cash Out ↗" on Web alongside https://hindsight.tapcheck-proxy.workers.dev/?mint=<mint> share links.

3. Auto-Sell Limit Orders, Guarded Mainnet Sell & Solana Actions / Blinks:
   - Execute guarded Mainnet swaps via Jupiter (Token -> Dollars (USDC) or Token -> SOL at 25% / 50% / 100%) with user-reviewed minOutAmountAtomic quote pinning and top-level Solana transaction program allowlist verification, or create/list/cancel non-custodial Jupiter Trigger Auto-Sell limit orders (/api/trade/trigger/*) signed directly via Seed Vault / MWA after client-side verification of makingAmountAtomic and takingAmountAtomic against SignCard terms.
   - Exposes Solana Actions v2.2 Blinks (/actions.json and /api/actions/sell/:mint) with X-Action-Version and X-Blockchain-Ids headers inside More Details -> Technical details (confirmations show % deviation and guaranteed minimum output floor from otherAmountThreshold), plus a 0-SOL Devnet test, + Add search/QR scanner, and Android Share Intent.

4. Tab 2 — Track Record & Tab 3 — WatchScreen Alerts + Home Widget:
   - Sequential 5-minute cron grades pending calls first and locks new calls with canonical SHA-256 receipts ("Verified match") and separated 4h / 24h KPIs (MIN_SAMPLE_FOR_HEADLINE_PCT = 10, excluding safetyCapApplied rows). Client-supplied memoTxSignature on initial POST /api/predictions/record without entryId is rejected/ignored so every Solscan receipt link passes through verifyPredictionMemoOnChain.
   - Tab 3 (WatchScreen.tsx) dispatches Price, 24h 5%+ Dip, and 4h 5%+ Dip push alerts via Cloudflare Cron + Expo Push with guest X-Alert-Token isolation, SIWS-authenticated wallet buckets, a free limit of 3 alerts, and 2-way sync with the Seeker Android Home Widget ({Sell now, Sell some, Hold}).

All Test-window metrics (94 pools, 174,582 hourly states, 24h purge gaps across the 12-day Nov 27 – Dec 9, 2026 UTC test window (used for model selection); drop4h AUC 0.7781, drop12h AUC 0.7217, drop24h AUC 0.6932, upside24h AUC 0.7855, ECE 0.0309, Brier 0.1921, 3/3 precision 65.96% across 2,039 signals) are verified in eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md, and GET /api/model/metrics, audited by scripts/verify_no_leaked_keys.mjs and scripts/verify_release_readiness.mjs.
```

### 4. How CoinGecko API is Used
```text
All CoinGecko Pro and Onchain calls execute strictly server-side inside the Cloudflare Workers proxy (https://tapcheck-proxy.tapcheck-proxy.workers.dev) with exponential backoff + Cloudflare Cache API (caches.default) and isolate-memory ephemeral caching for short-lived token audits (reserving TAPCHECK_KV for durable state). Zero API keys ever ship in the Android APK or web client, and every mobile screen, widget, and web section renders clickable "Data powered by CoinGecko" and "GeckoTerminal" attribution.

1. GET /onchain/networks/solana/tokens/{mint}?include=top_pools (plus /tokens/{mint}/pools & /info) — Token metadata, live USD spot prices, and top pools sorted by liquidity.
2. GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=168 & /ohlcv/day?limit=90 — 7-day hourly and 90-day daily OHLCV candles feeding the exit model, analog matching, and Target / Floor chart (with GeckoTerminal & /coins/{id}/market_chart fallbacks).
3. GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=10 & /holders_chart?days=7 — CoinGecko Pro Top-10 holder concentration and 7-day holder count trends.
4. GET /onchain/networks/solana/pools/{pool}/trades, /trending_pools, /new_pools & /onchain/search/pools — Live Solana discovery, + Add token search, and pool order flow.
5. /coins/solana/market_chart & /coins/bitcoin/market_chart — SOL & BTC market regime classification (RISK_ON / NEUTRAL / RISK_OFF) and SOL-relative features.
6. /onchain/wallets/{wallet}/balances, /pnl & /trades — Wallet holdings, realized PnL, and token balance loading powering dust-free portfolio triage, House-Money Exit Ladders, and 25% / 50% / 100% sell sizing.
```

### 5. How Solana is Used
```text
- Mobile Wallet Adapter (MWA) & Seeker Connect (@solana/kit, @wallet-ui/react-native-kit, @solana-mobile/seeker-connect-react-native) across Mainnet & Devnet.
- Ed25519 Sign-In-With-Solana (SIWS) bound to live origin hindsight.tapcheck-proxy.workers.dev + Mainnet Seeker Genesis Token (SGT) verification (@solana-mobile/skr-genesis-token) with single-use KV nonces, anti-Sybil sgt_claim binding, and SIWS-authenticated wallet alert buckets.
- Live Mainnet .skr domain resolution (@solana-mobile/skr-domain) inside wallet search/connection and portfolio triage.
- Jupiter Mainnet Sell (Mint -> USDC / SOL) with pre-trade spread & price-impact checks, user-reviewed minOutAmountAtomic quote pinning, top-level transaction instruction program allowlist verification (Jupiter v6 Swap, Jupiter Trigger, SPL Token, Token-2022, ATA, ComputeBudget, System, Memo), non-custodial Jupiter Trigger Auto-Sell limit order create/list/cancel (/api/trade/trigger/*) with client-side amount verification before signing, and a 0-SOL Devnet test.
- Solana Actions v2.2 Blinks (/actions.json & /api/actions/sell/:mint) with X-Action-Version and X-Blockchain-Ids headers inside More Details -> Technical details alongside ?mint=<mint> share links.
- Non-duplicating entryId on-chain prediction receipt sealing via @solana-program/memo verified against Solana RPC (confirmed commitment via verifyPredictionMemoOnChain) + Solscan verification links.
```

### 6. Live Links & Judge Verification
```text
- Live Web App: https://hindsight.tapcheck-proxy.workers.dev (and ?mint=<mint> share links)
- Live API Proxy: https://tapcheck-proxy.tapcheck-proxy.workers.dev (/health, /api/model/metrics, /api/predictions/track-record, /actions.json)
- Judge 3-Minute Checklist: JUDGES.md
- Model Walkthrough & Backtests: eval/HOW_IT_WORKS.md, eval/BACKTEST_REPORT.md, eval/MODEL_CARD.md
- Automated Release & Live Verification: node scripts/verify_no_leaked_keys.mjs && node scripts/verify_release_readiness.mjs --live && node apps/proxy/scripts/smoke_live.mjs
- Android Release APK: hindsight-v5.0.0-apk artifact in .github/workflows/build-android-apk.yml
```
