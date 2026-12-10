# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

> **Clarity for Solana traders:** *"Sell, trim, hold, or wait? At what Target and Stop? What is my net `$1k / $5k / $25k` Est. Receive on Jupiter, and what does the live Track Record show?"*

Follow these three steps (~3 minutes total) to verify the web app, the Seeker Android APK (`v5.0.0`, `versionCode: 13`), the zero-leakage ML backtest and live SHA-256 ledger, and the automated release-readiness audit.

---

## Why Hindsight Stands Out on Seeker

Grounded strictly in shipped, verifiable capabilities across the Seeker Mobile Apps track (`sellby`, `trenchr`, `tailcheck`, `fairmark`):

| Capability | Hindsight (`v5.0.0`) | Typical Hackathon Peers |
| :--- | :--- | :--- |
| **Calibrated Exit Model** | 3-family ensemble (`1D-CNN + ResMLP`, `LightGBM + XGBoost` folded on `drop4h`, and `Top-50 Historical Analogs`) running in **`< 15ms`** in pure TypeScript (`packages/shared/src/exitEnsemble.ts`) with strict **24h purged walk-forward validation** (`eval/BACKTEST_REPORT.md`). | Single heuristic rules, unvalidated scores, or opaque server LLM prompts. |
| **Est. Receive & Safe Sell** | Live Jupiter quotes across **`$1k / $5k / $25k`** exits (`liquidityCliffRatio`) + Mainnet **`Sell`** (`Token -> USDC` or `Token -> SOL` with `25% / 50% / 100%` sizing and spread/impact checks). | Spot price only without multi-size exit slippage or safe-sell execution. |
| **Public Track Record** | **SHA-256 Prediction Ledger** graded every 5 minutes (`GET /api/predictions/track-record`) + optional **Solana Memo** on-chain receipt (`@solana-program/memo`). | Unlogged predictions with no out-of-sample or live grading proof. |
| **Native Seeker Stack** | **MWA + Seeker Connect**, **Ed25519 SIWS + SGT anti-Sybil**, **`.skr` domains**, **Android Share Intent**, **Expo Push TP/SL alerts**, and **Android Home Widget**. | Web wrappers or partial wallet-connect demos. |
| **Zero-Secrets & Parity Audit** | Automated `verify_no_leaked_keys.mjs` (source + unpacked APK Hermes/DEX/AXML) and `verify_release_readiness.mjs` cross-checking shipped artifacts against `eval/` reports. | Manual checks only. |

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
   - **Feature Tree Models (`LightGBM + XGBoost`):** Weighs liquidity depth, volatility, 30-day range position, and trend exhaustion ratios, with `XGBoost` adopted on `drop4h` for sharper 4h crash detection.
   - **Historical Analogs:** Pulls the closest past Solana market states from historical training data and measures how often those setups dropped `-5%` or rallied `+5%` over the next 24 hours.
3. **Calibration & Safety Floor:** A validation-fitted calibration layer turns raw scores into honest `24h Risk` and `24h Upside` probabilities, and a deterministic RugCheck rule caps upside (`<= 25%`) and floors drop risk (`>= 65%`) whenever critical mint/freeze or unlocked LP risks appear.
4. **Actionable Output:** Combines those odds with your `Entry` (`-20%`, `Even`, `+50%`, `2x`, or custom price) to set `Target` and `Stop` levels and a clear **`Sell` / `Trim` / `Hold` / `Wait`** decision.

**Untouched Out-of-Sample Baseline (`eval/BACKTEST_REPORT.md`):** `94` Solana pools, `174,582` hourly states, strict `24h` purge gaps before Validation and Test:
- **Test ROC-AUC:** `drop4h` **`0.7757`**, `drop12h` **`0.7190`**, `drop24h` **`0.6908`**, `upside24h` **`0.7823`**.
- **Calibration (`drop24h`):** `10-bin ECE = 0.0359`, `Brier = 0.1925` (`+10.53%` skill vs. base rate); `3/3` high-conviction agreement hits **`65.90%`** precision across `2,079` signals (vs. `31.34%` base rate).
- **After-Slippage 24h PnL (Test):** **`+0.1968%`** mean (`+0.0215` risk-adj) vs. **`+0.1361%`** Buy & Hold and **`+0.1826%`** `RSI(14) >= 70`.

Full walkthrough and model audit: [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md).

---

## Step 1 (45s) — Verify the Live Web Experience

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev).
2. Switch tokens (`SOL`, `JUP`, `WIF`, `BONK`, or paste any Solana mint):
   - Confirm the exit forecast loads live (`Sell` / `Trim` / `Hold` / `Wait`), showing model agreement (`3/3` or `2/3`), `4h / 12h / 24h` drop risk and `24h` upside probabilities, and per-model breakdown.
   - Verify the interactive SVG chart displays shaded **Target (green)** and **Stop (red)** zones, the live price marker, and draggable target control.
   - Switch **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`, or custom price) and inspect historical analogs, Jupiter **`$1k / $5k / $25k` Est. Receive** slippage, RugCheck + CoinGecko Pro Top-10 holders, and DexScreener `5m` vs. `1h` flow.
3. Scroll to **Track Record** to confirm live `/api/predictions/track-record` entries with SHA-256 receipt hashes, `HIT` / `MISS` / `Tracking` status, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 2 (75s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from the GitHub Actions artifact in [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Android Share Intent:** From Chrome, X, Telegram, Pump.fun, or DexScreener, share a Solana token link (or paste a mint) to **Hindsight** — confirm it opens directly to **Tab 1 (`Forecast`)** for that token.
3. **Forecast, Target / Stop & Entry Presets:**
   - Check the exit signal card, scrub the chart (`Target` / `Stop` zones + live price dot), switch **`Entry`** (`-20%`, `Even`, `+50%`, `2x`), and tap **`+ Add`** to confirm custom tokens persist across restarts.
   - Inspect Historical Analogs, Jupiter `$1k / $5k / $25k` `Est. Receive`, CoinGecko Pro + RugCheck LP/authority checks, and DexScreener `5m / 1h` flow + Paid Boost detection.
4. **Mainnet Safe Sell:**
   - Open the top-right **Wallet & Seeker** sheet to connect via MWA / Seeker Connect (optional `.skr` + Ed25519 SGT SIWS verification).
   - Tap **`Sell`** to inspect **`Token -> USDC`** or **`Token -> SOL`** quotes with `25% / 50% / 100%` balance sizing and pre-trade spread/impact protection (or run the **`0-SOL` Devnet test**).
5. **Track Record Memo Lock, Alerts & Home Widget:**
   - Swipe to **Tab 2 (`Track Record`)**, filter `All / Graded / Pending`, tap **`Verify On-Chain`**, or tap any row to open its live `Forecast`.
   - Swipe to **Tab 3 (`Alerts`)**, set a TP/SL push alert, and confirm the **Hindsight Home Screen Widget** updates with the token, dashed `Target`/`Stop` line, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit ML Backtest, Live Ledger & Automated Release Gate

1. **Out-of-Sample ML Proof (Zero Fabricated Numbers):**
   - Review [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md), [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md), and [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md), generated directly from the offline Python walk-forward pipeline alongside [`packages/shared/src/model/ensembleArtifacts.json`](./packages/shared/src/model/ensembleArtifacts.json).
   - Query the live Worker endpoint [`GET /api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) to inspect the exact shipped `datasetStats` (`>= 24h` purge gaps) and `testMetrics` from the bundled artifact.
2. **Live API & Ledger Probe:**
   - Check [`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) (`coingeckoMode: "pro_analyst"`, `kvBound: true`) and [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (live SHA-256 predictions graded every 5 minutes).
3. **Run Automated Release-Readiness & Zero-Secrets Audits:**
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   node scripts/verify_release_readiness.mjs --live
   ```
   `verify_release_readiness.mjs` automatically verifies zero leaked secrets, zero legacy user-facing branding, clickable CoinGecko attribution across mobile/widget/web, ML artifact size & schema budget, exact numeric parity between `ensembleArtifacts.json` and `eval/` docs, and live Cloudflare Worker health/ledger/SOL-audit invariants.
