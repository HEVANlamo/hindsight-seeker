# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

> **Clarity for Solana traders:** *"Which bags in my wallet need exiting first? How much recovers my initial investment, what is my net `$1k / $5k / $25k` Est. Receive on Jupiter, can I automate Auto-TP while I sleep, and what does the live Track Record show?"*

Follow these three steps (~3 minutes total) to verify the web app (including Portfolio Exit Radar), the Seeker Android APK (`v5.0.0`, `versionCode: 13`), non-custodial Jupiter Trigger Auto-TP & Solana Actions/Blinks, the zero-leakage ML backtest and live SHA-256 ledger, and the automated release-readiness audit.

---

## Why Hindsight Stands Out on Seeker

Grounded strictly in shipped, verifiable capabilities across the Seeker Mobile Apps track (`sellby`, `trenchr`, `tailcheck`, `fairmark`) and CoinGecko Long Tail / Superteam Vietnam Build Station:

| Capability | Hindsight (`v5.0.0`) | Typical Hackathon Peers |
| :--- | :--- | :--- |
| **Portfolio Exit Radar** | Whole-wallet & `.skr` triage (`GET /api/wallet/:addr/triage`) ranking holdings into `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD` with net exit USD after Jupiter slippage. | Single-token lookup only; ignores overall wallet concentration and exit order. |
| **House-Money Ladder & Clip-Splitter** | Exact initials-out math (`packages/shared/src/exitLadder.ts`) + clip-splitting across Jupiter `$1k / $5k / $25k` `Est. Receive` curves to avoid slippage cliffs. | Spot price only without cost-basis recovery or multi-clip slippage math. |
| **Sleep-Safe Auto-TP & Guarded Sell** | Non-custodial **Jupiter Trigger** Auto-TP limit orders (`POST /api/trade/trigger/*`) signed with Seed Vault / MWA + Mainnet `Sell` (`Token -> USDC/SOL` at `25% / 50% / 100%`) with spread/impact guards. | Market swaps only, or custodial bots requiring private key custody. |
| **Proactive Model-Risk Push & Blinks** | Background `4h` crash / `24h` drop risk spike pushes (`drop_prob_4h`, `drop_prob_24h` `MODEL_RISK_ALERT`) via 5-minute cron + synced Seeker Home Widget + **Solana Actions v2.2 Blinks** (`/actions.json`, `/api/actions/sell/:mint`). | Static price alerts only; no model-risk alerts or Blink distribution. |
| **Calibrated Exit Model (`< 15ms`)** | 3-family ensemble (`1D-CNN + ResMLP`, `LightGBM + XGBoost` folded on `drop4h`, and `Top-50 Historical Analogs`) in pure TypeScript (`packages/shared/src/exitEnsemble.ts`) with strict **24h purged walk-forward validation** (`eval/BACKTEST_REPORT.md`). | Single heuristic rules, unvalidated scores, or opaque server LLM prompts. |
| **Public SHA-256 Track Record & Audit** | **SHA-256 Prediction Ledger** graded every 5 minutes (`GET /api/predictions/track-record`) + optional **Solana Memo** receipts, plus automated `verify_no_leaked_keys.mjs` (source + unpacked APK) & `verify_release_readiness.mjs`. | Unlogged predictions and manual checks only. |

---

## How Hindsight Turns Market Data Into Exit Levels

```text
Price History + Liquidity + Holder Safety + Order Flow
  -> Calibrated 24h Risk / 24h Upside & Target / Stop
  -> Sell / Trim / Hold / Wait
```

In 30 seconds, without linear-algebra jargon:

1. **Market Inputs:** Every lookup reads live 7-day hourly and 90-day daily price candles, pool liquidity, RugCheck LP/authority flags, CoinGecko Pro Top-10 holder share, DexScreener `5m` vs. `1h` buy/sell pressure, and SOL/BTC market direction.
2. **Three Independent Models (`< 15ms` in TypeScript):**
   - **Pattern Reader (`1D-CNN + ResMLP`):** Scans recent hourly candle shapes and SOL-relative moves for blow-off tops or breakdown setups.
   - **Feature Tree Models (`LightGBM + XGBoost`):** Weighs liquidity depth, volatility, 30-day range position, and trend exhaustion ratios, with multi-head `XGBoost` folding across `drop4h`, `drop12h`, `drop24h`, and `optSl24h` for sharper multi-horizon drop detection.
   - **Historical Analogs:** Pulls the closest past Solana market states from historical training data and measures how often those setups dropped `-5%` or rallied `+5%` over the next 24 hours.
3. **Calibration & Safety Floor:** A validation-fitted calibration layer turns raw scores into honest `24h Risk` and `24h Upside` probabilities, and a deterministic RugCheck rule caps upside (`<= 25%`) and floors drop risk (`>= 65%`) whenever critical mint/freeze or unlocked LP risks appear.
4. **Actionable Output:** Combines those odds with your `Entry` (`-20%`, `Even`, `+50%`, `2x`, or custom price) to set `Target` and `Stop` levels and a clear **`Sell` / `Trim` / `Hold` / `Wait`** decision.

**Untouched Out-of-Sample Baseline (`eval/BACKTEST_REPORT.md`):** `94` Solana pools, `174,582` hourly states, strict `24h` purge gaps before Validation and Test:
- **Test ROC-AUC:** `drop4h` **`0.7781`**, `drop12h` **`0.7217`**, `drop24h` **`0.6932`**, `upside24h` **`0.7855`**.
- **Calibration (`drop24h`):** `10-bin ECE = 0.0309`, `Brier = 0.1921` (`+10.73%` skill vs. base rate); `3/3` high-conviction agreement hits **`65.96%`** precision across `2,039` signals (vs. `31.34%` base rate).
- **After-Slippage 24h PnL (Test):** **`+0.2056%`** mean (`+0.0225` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70`.

Full walkthrough and model audit: [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md).

---

## Step 1 (45s) — Verify the Live Web Experience & Portfolio Exit Radar

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev).
2. Test **Portfolio Exit Radar** (`#portfolio-triage`): paste any Solana wallet or `.skr` domain to confirm holdings rank into `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD` with total at-risk USD, net exit USD after Jupiter slippage, and 1-click Sell Blink copy links (`/api/actions/sell/:mint`).
3. Switch tokens (`SOL`, `JUP`, `WIF`, `BONK`, or paste any Solana mint):
   - Confirm the exit forecast loads live (`Sell` / `Trim` / `Hold` / `Wait`), showing model agreement (`3/3` or `2/3`), `4h / 12h / 24h` drop risk and `24h` upside probabilities, and per-model breakdown.
   - Verify the interactive SVG chart displays shaded **Target (green)** and **Stop (red)** zones, the live price marker, and draggable target control.
   - Switch **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`, or custom price) and inspect historical analogs, Jupiter **`$1k / $5k / $25k` Est. Receive** slippage, RugCheck + CoinGecko Pro Top-10 holders, and DexScreener `5m` vs. `1h` flow.
4. Scroll to **Track Record** to confirm live `/api/predictions/track-record` entries with SHA-256 receipt hashes, `HIT` / `MISS` / `Tracking` status, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 2 (75s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from the GitHub Actions artifact in [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Android Share Intent & Portfolio Exit Radar:** From Chrome, X, Telegram, Pump.fun, or DexScreener, share a Solana token link (or paste a mint) to **Hindsight** — confirm it opens directly to **Tab 1 (`Forecast`)**. Open the top-right **Wallet & Seeker** sheet to connect via MWA / Seeker Connect (optional `.skr` + Ed25519 SGT SIWS verification) and view **Portfolio Exit Radar** rankings across wallet holdings.
3. **House-Money Exit Ladder, Target / Stop & Entry Presets:**
   - Check the exit signal card, scrub the chart (`Target` / `Stop` zones + live price dot), switch **`Entry`** (`-20%`, `Even`, `+50%`, `2x`), inspect the **House-Money Exit Ladder & Slippage Clip-Splitter**, and tap **`+ Add`** to confirm custom tokens persist across restarts.
   - Inspect Historical Analogs, Jupiter `$1k / $5k / $25k` `Est. Receive`, CoinGecko Pro + RugCheck LP/authority checks, and DexScreener `5m / 1h` flow + Paid Boost detection.
4. **Mainnet Safe Sell & Sleep-Safe Auto-TP Limit Orders:**
   - Tap **`Sell`** to inspect **`Token -> USDC`** or **`Token -> SOL`** quotes with `25% / 50% / 100%` balance sizing and pre-trade spread/impact protection, switch to **Jupiter Limit** to create/list/cancel a non-custodial **Auto-TP** limit order signed via Seed Vault / MWA, or run the **`0-SOL` Devnet test**.
5. **Track Record Memo Lock, Proactive Model-Risk Push Alerts & Home Widget:**
   - Swipe to **Tab 2 (`Track Record`)**, filter `All / Graded / Pending`, tap **`Verify On-Chain`**, or tap any row to open its live `Forecast`.
   - Swipe to **Tab 3 (`Alerts`)**, set a **`4h` Crash / `24h` Risk** (`drop_prob_4h`, `drop_prob_24h`) or TP/SL push alert, and confirm the **Hindsight Home Screen Widget** updates with the token, dashed `Target`/`Stop` line, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit ML Backtest, Solana Actions & Automated Release Gate

1. **Out-of-Sample ML Proof (Zero Fabricated Numbers):**
   - Review [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md), [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md), and [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md), generated directly from the offline Python walk-forward pipeline alongside [`packages/shared/src/model/ensembleArtifacts.json`](./packages/shared/src/model/ensembleArtifacts.json).
   - Query the live Worker endpoint [`GET /api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) to inspect the exact shipped `datasetStats` (`>= 24h` purge gaps) and `testMetrics` from the bundled artifact.
2. **Live API, Ledger & Solana Actions / Blinks Probe:**
   - Check [`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) (`coingeckoMode: "pro_analyst"`, `kvBound: true`), [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (live SHA-256 predictions graded every 5 minutes), and [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) + `/api/actions/sell/So11111111111111111111111111111111111111112` (Solana Actions v2.2 headers & Blink metadata).
3. **Run Automated Release-Readiness & Zero-Secrets Audits:**
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   node scripts/verify_release_readiness.mjs --live
   ```
   `verify_no_leaked_keys.mjs` scans source files and unpacked APK bytecode/DEX/AXML for CoinGecko, Jupiter, Helius, Birdeye, Cloudflare, Expo/EAS, and Solana private key leaks. `verify_release_readiness.mjs` automatically verifies zero leaked secrets, zero legacy user-facing branding, clickable CoinGecko attribution across mobile/widget/web, ML artifact size & schema budget, exact numeric parity between `ensembleArtifacts.json` and `eval/` docs, copy quality (`eval/HOW_IT_WORKS.md` + anti-slop scan), and live Cloudflare Worker health/ledger/SOL-audit/metrics probes.
