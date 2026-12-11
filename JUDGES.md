# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

> **Two-second clarity for traders; full proof on demand for judges.** Open Web or Mobile and immediately see **what to do (`Sell` / `Trim` / `Hold` / `Wait`)**, your **`Target` / `Stop`**, and **net cash after Jupiter slippage** — while specialist model votes, Top-100 historical analogs, and live API checks expand cleanly when you want to audit them.

---

## Shipped Capabilities & Verified Out-of-Sample Numbers

| Area | What Hindsight (`v5.0.0`, `versionCode: 13`) Ships |
| :--- | :--- |
| **Calm 2-Second Primary UX** | Single verdict (`Sell`, `Trim`, `Hold`, `Wait`), interactive green `Target` / red `Stop` chart, `Entry` presets (`-20%`, `Even`, `+50%`, `2x`), and net Jupiter cash; deeper model votes & checks sit behind progressive disclosure. |
| **Dust-Free Portfolio Exit Radar** | `GET /api/wallet/:addr/triage` scans any Solana wallet or `.skr` domain, filters `< $5` dust, and ranks positions into `EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, and `HOLD` with net exit USD after Jupiter slippage. |
| **House-Money Ladder & Clip-Splitter** | Exact initials-out sizing (`packages/shared/src/exitLadder.ts`) + split quotes across Jupiter `$1k / $5k / $25k` `Est. Receive` depth (`liquidityCliffRatio`). |
| **Sleep-Safe Auto-TP & Guarded Sell** | Non-custodial **Jupiter Trigger** Auto-TP limit orders (`/api/trade/trigger/*`) signed via Seed Vault / MWA, immediate `Token -> USDC/SOL` swaps (`25% / 50% / 100%`) with spread/impact guards, and **Solana Actions v2.2 Blinks** (`/actions.json`, `/api/actions/sell/:mint`). |
| **Model-Risk Push & Home Widget** | Proactive `4h` crash (`drop_prob_4h`) and `24h` drop risk (`drop_prob_24h`) push alerts + TP/SL triggers via 5-minute Cloudflare Cron & Expo Push, synced 2-way with the Seeker home widget. |
| **Calibrated Ensemble (`< 15ms` TS)** | `1D-CNN + ResMLP`, `LightGBM + XGBoost` (multi-head `XGBoost` folded across `drop4h`, `drop12h`, `drop24h`, `optSl24h`), and `Top-100 Historical Analogs` (`1,600` Train states) + deterministic RugCheck safety override (`upside <= 25%`, `drop24h >= 65%`). |
| **Public SHA-256 Track Record** | Timestamped predictions auto-graded every 5 minutes against CoinGecko spot prices (`GET /api/predictions/track-record`) + optional on-chain Solana Memo sealing. |

**Untouched Out-of-Sample Baseline (`eval/BACKTEST_REPORT.md`):** `94` Solana pools, `174,582` hourly states (`118,784` Train / `25,844` Val / `25,783` Test), `24h` purge gaps before Validation and Test:
- **Test ROC-AUC:** `drop4h` **`0.7781`**, `drop12h` **`0.7217`**, `drop24h` **`0.6932`**, `upside24h` **`0.7855`**.
- **Calibration (`drop24h`):** `10-bin ECE = 0.0309`, `Brier = 0.1921` (`+10.73%` skill vs. base rate); `3/3` agreement precision hits **`65.96%`** across `2,039` signals (vs. `31.34%` base rate).
- **After-Slippage 24h PnL (Test):** **`+0.2056%`** mean (`+0.0225` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70`.

Full model walkthrough and reports: [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md).

---

## Step 1 (45s) — Verify Live Web & Portfolio Exit Radar

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev).
2. Confirm the primary view stays calm and profit-first: verdict (`Sell / Trim / Hold / Wait`), shaded green `Target` / red `Stop` chart, `Entry` presets (`-20%`, `Even`, `+50%`, `2x`), and net Jupiter cash — then expand the progressive-disclosure details to inspect specialist model votes, `Top-100` historical analogs, RugCheck + CoinGecko Pro Top-10 holders, and `5m` vs. `1h` flow.
3. Test **Portfolio Exit Radar** (`#portfolio-triage`): paste any Solana wallet or `.skr` domain to confirm dust-free rankings (`EXIT_NOW`, `TRIM_PROFIT`, `WATCH_RISK`, `HOLD`), net exit USD after Jupiter slippage, and 1-click Sell Blink links.
4. Scroll to **Track Record** and confirm live `/api/predictions/track-record` SHA-256 receipts (`HIT` / `MISS` / `Tracking`) plus clickable **`Data powered by CoinGecko`** attribution.

---

## Step 2 (75s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Share Intent & Wallet Triage:** Share any Solana token link to **Hindsight** to open directly on **Tab 1 (`Forecast`)**. Open the top-right **Wallet & Seeker** sheet to connect via MWA / Seeker Connect (Ed25519 SIWS + SGT / `.skr`) and inspect dust-free **Portfolio Exit Radar** rankings.
3. **Forecast, House-Money Ladder & Auto-TP:** Verify the clean verdict + `Target`/`Stop` chart, expand the progressive-disclosure model/safety breakdown and **House-Money Exit Ladder**, then tap **`Sell`** to test guarded `Token -> USDC/SOL` (`25% / 50% / 100%`) quotes, **Jupiter Limit** non-custodial Auto-TP create/cancel, or the **`0-SOL` Devnet test**.
4. **Track Record, Model-Risk Alerts & Widget:** Swipe to **Tab 2 (`Track Record`)** to inspect live SHA-256 receipts and tap **`Verify On-Chain`** (Solana Memo). Swipe to **Tab 3 (`Alerts`)** to set a `4h` Crash / `24h` Risk (`drop_prob_4h`, `drop_prob_24h`) or TP/SL push alert and confirm the **Hindsight Home Screen Widget** updates with clickable **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit Live Endpoints, Secrets & Release Gate

1. **Live Endpoints:**
   - [`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) (`coingeckoMode: "pro_analyst"`, `kvBound: true`)
   - [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) (exact bundled `datasetStats` with `24h` purge gaps & `testMetrics`)
   - [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (5-minute auto-graded SHA-256 ledger)
   - [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) & [`/api/actions/sell/So11111111111111111111111111111111111111112`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112) (Solana Actions v2.2 headers & 25/50/100% sell actions)
2. **Run Automated Audits & Live Smoke Suite:**
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   node scripts/verify_release_readiness.mjs --live
   node apps/proxy/scripts/smoke_live.mjs
   ```
   `verify_no_leaked_keys.mjs` scans source files and unpacked APK bytecode/DEX/AXML for leaked keys; `verify_release_readiness.mjs` verifies zero secrets, zero legacy branding, clickable CoinGecko attribution, artifact budget (`< 1.5 MB`), numeric parity with `eval/` reports, copy quality, and live Worker probes; `smoke_live.mjs` verifies all API routes, Blinks headers, dust-free triage, Trigger orders, and live Web routing.
