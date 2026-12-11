# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

> **Two-second clarity for traders; full proof on demand for judges.** Open Web or Mobile and immediately see **what to do (`Sell now` / `Take profit` / `Sell some` / `Hold` / `Wait`)**, your **`Sell target` / `Safety floor`**, and **net cash after Jupiter slippage** — while specialist model votes, Top-100 historical analogs, and live API checks expand cleanly when you want to audit them.

---

## Shipped Capabilities & Verified Out-of-Sample Numbers

| Area | What Hindsight (`v5.0.0`, `versionCode: 13`) Ships |
| :--- | :--- |
| **2-Second Primary UX** | Plain verdict (`Sell now`, `Take profit`, `Sell some`, `Hold`, `Wait`), interactive green `Sell target` / red `Safety floor` chart, upfront custom `$` position size + `Entry` presets (`-20%`, `Even`, `+50%`, `2x`), net Jupiter cash, and 50-bps `frictionAdjustedHitRatePct` historical proof (`5%+` dip/rise thresholds explicit). |
| **Dust-Free Portfolio Check** | `GET /api/wallet/:addr/triage` scans any Solana wallet or `.skr` domain, filters `< $5` dust, excludes unroutable tokens (`"No live exit route"`, `unquotedCount` / `unquotedValueUsd`) from cash-out totals, and offers 1-click **`Cash Out ↗`** on Web. |
| **House-Money Ladder & Clip-Splitter** | Exact initials-out sizing (`packages/shared/src/exitLadder.ts`) + split quotes across Jupiter `$1k / $5k / $25k` depth (`$5k/$1k` `liquidityCliffRatio` and conservative AMM LP fee floor `min(s1k, 0.25%)` below `$1k`). |
| **Auto-Sell & Guarded Sell** | Non-custodial **Jupiter Trigger** `Auto-Sell` limit orders (`/api/trade/trigger/*`) signed via Seed Vault / MWA with a plain-English holding notice, immediate `Token -> Dollars (USDC) / SOL` swaps (`25% / 50% / 100%`) with `minOutAmountAtomic` quote pinning + top-level tx program verification, human `?mint=<mint>` share links, and **Solana Actions v2.2 Blinks** inside `More Details`. |
| **Alerts & Home Widget (Tab 3)** | `WatchScreen.tsx` delivers `Price`, `24h 5%+ Dip`, and `4h 5%+ Dip` push triggers via 5-minute Cloudflare Cron & Expo Push (guest `X-Alert-Token` isolation + SIWS wallet-bucket auth, free limit of 3 alerts), synced 2-way with the Seeker home widget. |
| **Calibrated Ensemble (`< 15ms` TS)** | `1D-CNN + ResMLP`, `LightGBM + XGBoost` (multi-head `XGBoost` folded across `drop4h`, `drop12h`, `drop24h`, `optSl24h`), and `Top-100 Historical Analogs` (`1,600` Train states) + deterministic RugCheck safety override (`upside <= 25%`, `drop24h >= 65%`; non-critical `safetyCapApplied` warnings map to `Sell some`). |
| **Public SHA-256 Track Record** | Sequential 5-minute cron (grades pending rows first, then locks new calls) with canonical SHA-256 receipts verifying `"Verified match"` (`GET /api/predictions/track-record`) + non-duplicating `entryId` Solana Memo locking verified on-chain via RPC. |

**Untouched Out-of-Sample Baseline (`eval/BACKTEST_REPORT.md`):** `94` Solana pools, `174,582` hourly states (`118,784` Train / `25,844` Val / `25,783` Test) over a **12-day untouched out-of-sample test window (`Nov 27 – Dec 9, 2026`, UTC)**, with `24h` purge gaps before Validation and Test:
- **Test ROC-AUC:** `drop4h` **`0.7781`**, `drop12h` **`0.7217`**, `drop24h` **`0.6932`**, `upside24h` **`0.7855`**.
- **Calibration (`drop24h`):** `10-bin ECE = 0.0309`, `Brier = 0.1921` (`+10.73%` skill vs. base rate); `3/3` agreement precision hits **`65.96%`** across `2,039` signals (vs. `31.34%` base rate).
- **After-Slippage 24h PnL (Test):** **`+0.2056%`** mean (`+0.0225` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70`.

Full model walkthrough and reports: [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md).

---

## Step 1 (45s) — Verify Live Web & Portfolio Check

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) (and test `?mint=<mint>` URL hydration via `Share link`, or `Copy Solana Blink` inside `More Details`).
2. Confirm the primary view stays calm and profit-first: verdict (`Sell now / Take profit / Sell some / Hold / Wait`), shaded green `Sell target` / red `Safety floor` chart, upfront custom `$` input + `Entry` presets (`-20%`, `Even`, `+50%`, `2x`), net Jupiter cash, and 50-bps `frictionAdjustedHitRatePct` historical proof — then expand `More Details` / `How It Works` to inspect specialist model votes, `Top-100` historical analogs (`5%+` thresholds), RugCheck + CoinGecko Pro Top-10 holders, and `5m` vs. `1h` flow.
3. Test **Portfolio Check** (`#portfolio-triage`): paste any Solana wallet or `.skr` domain to confirm dust-free rankings, honest `"No live exit route"` handling for unroutable tokens, net exit USD after Jupiter slippage, and 1-click **`Cash Out ↗`**.
4. Scroll to **Track Record** (`"Every past call is checked against real prices every 5 minutes."`) and confirm plain verdicts (`Sell now` / `Sell some`), live `/api/predictions/track-record` canonical SHA-256 receipts (`"Verified match"`), and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 2 (75s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Share Intent & Wallet Triage:** Share any Solana token link to **Hindsight** to open directly on **Tab 1 (`Check` / `ForecastScreen`)**; tapping `Share link` produces `https://hindsight.tapcheck-proxy.workers.dev/?mint=<mint>`. Open the top-right **Wallet** sheet to connect via MWA / Seeker Connect (Ed25519 SIWS bound to `hindsight.tapcheck-proxy.workers.dev` + SGT / `.skr`) and inspect dust-free portfolio holdings.
3. **Forecast, House-Money Ladder & Auto-Sell:** Verify the verdict + `Sell target` / `Safety floor` chart, expand the model/safety breakdown and **House-Money Exit Ladder**, then tap **`Sell ~$...`** to confirm position size pre-fills cleanly into `PreTradeGuardSheet`: inspect guarded `Token -> Dollars (USDC) / SOL` (`25% / 50% / 100%`) quotes with `minOutAmountAtomic` pinning + top-level tx program verification, switch to **`Auto-Sell`** (Jupiter Trigger) to inspect the plain-English holding notice and create/cancel a limit order, or run the **`0-SOL` Devnet test**.
4. **Track Record, Alerts (`WatchScreen`) & Widget:** Swipe to **Tab 2 (`Track Record`)** to inspect live SHA-256 receipts and expand **`Verify receipt`** to inspect `3/3 Agree` and tap **`Lock Memo`** (non-duplicating `entryId` Solana Memo verified on-chain via RPC). Swipe to **Tab 3 (`Alerts` / `WatchScreen.tsx`)** to set a **`Price` | `24h 5%+ Dip` | `4h 5%+ Dip`** push alert (free limit of 3 alerts) and confirm the **Hindsight Home Screen Widget** updates with clickable **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit Live Endpoints, Secrets & Release Gate

1. **Live Endpoints:**
   - [`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) (`coingeckoMode: "pro_analyst"`, `kvBound: true`)
   - [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) (exact bundled `datasetStats` with `24h` purge gaps & `testMetrics`)
   - [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (5-minute auto-graded canonical SHA-256 ledger)
   - [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) & [`/api/actions/sell/So11111111111111111111111111111111111111112`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/actions/sell/So11111111111111111111111111111111111111112) (Solana Actions v2.2 headers & 25/50/100% sell actions)
2. **Run Automated Audits & Live Smoke Suite:**
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   node scripts/verify_release_readiness.mjs --live
   node apps/proxy/scripts/smoke_live.mjs
   ```
   `verify_no_leaked_keys.mjs` scans source files and unpacked APK bytecode/DEX/AXML for leaked keys; `verify_release_readiness.mjs` verifies zero secrets, zero legacy branding, SIWS domain branding, clickable CoinGecko attribution, artifact budget (`< 1.5 MB`), numeric parity with `eval/` reports, copy quality, and live Worker probes; `smoke_live.mjs` verifies all API routes, Blinks headers, dust-free triage, Trigger orders, and live Web routing.
