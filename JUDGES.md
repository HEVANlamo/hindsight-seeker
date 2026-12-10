# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

> **Profit-first clarity for real Solana traders:** *"Should I sell or hold right now, at what exact TP1/SL price, how much net `$1k / $5k / $25k` cash do I actually keep on Jupiter, and why should I trust this number?"*

Follow these three steps (~3 minutes total) to verify the live web experience, the Seeker Android APK (`v5.0.0`, `versionCode: 13`), the zero-leakage ML backtest & live SHA-256 ledger, and the automated release-readiness audit.

---

## Why Hindsight Stands Out on Seeker

Grounded strictly in shipped, verifiable capabilities across the Seeker Mobile Apps track (`sellby`, `trenchr`, `tailcheck`, `fairmark`):

| Capability | Hindsight (`v5.0.0`) | Typical Hackathon Peers |
| :--- | :--- | :--- |
| **Quantitative Edge** | **3-Model Quant Ensemble** (`1D-CNN + ResMLP`, `LightGBM`, `Top-50 Historical Analog k-NN`) running in **`< 15ms`** in pure TypeScript (`packages/shared/src/exitEnsemble.ts`) with strict **24h purged walk-forward validation** (`eval/BACKTEST_REPORT.md`). | Single heuristic rules, unvalidated scores, or opaque server LLM prompts. |
| **Net Exit Cash Reality** | Live Jupiter quotes across **`$1k / $5k / $25k`** exits (`liquidityCliffRatio`) + **True Mainnet Safe Sell** (`Token -> USDC` or `Token -> SOL` with `25% / 50% / 100%` sizing and spread/impact guard). | Spot price only without multi-size exit slippage or safe-sell execution. |
| **Verifiable Accountability** | **Public SHA-256 Prediction Ledger** graded every 5 minutes (`GET /api/predictions/track-record`) + optional **Solana Memo** on-chain receipt (`@solana-program/memo`). | Unlogged predictions with no out-of-sample or live grading proof. |
| **Native Seeker Integration** | **MWA + Seeker Connect**, **Ed25519 SIWS + SGT anti-Sybil**, **`.skr` domains**, **Android Share Intent**, **Expo Push TP/SL alerts**, and **Android Home Widget**. | Web wrappers or partial wallet-connect demos. |
| **Zero-Secrets & Parity Audit** | Automated `verify_no_leaked_keys.mjs` (source + unpacked APK Hermes/DEX/AXML) and `verify_release_readiness.mjs` cross-checking shipped artifacts against `eval/` reports. | Manual checks only. |

---

## Step 1 (45s) — Verify the Profit-First Live Web Showcase

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev).
2. In the **Live Sell Check Hero**, switch tokens (`SOL`, `JUP`, `WIF`, `BONK`, or paste any Solana mint):
   - Confirm the **3-Model Neural Exit Forecast** loads live (`TAKE PROFIT` / `SCALE OUT` / `HOLD` / `STOP-LOSS RISK` / `WAIT — NO EDGE`), showing `3/3` or `2/3` model agreement, `4h / 12h / 24h` drop risk & `24h` upside probabilities, and the `1D-CNN` / `LightGBM` / `Top-50 Analogs` breakdown.
   - Verify the interactive SVG chart displays shaded **TP1–TP2 (green)** and **SL (red)** zones, pulsing **Live Price** radar dot, and 2-way target dragging.
   - Click the **1-Tap Position Plan** presets (`-20%`, `Even`, `+50%`, `2x`, `Custom Entry`) and inspect the **4 Proof Tiles** (Analogs + causal hit rate, Jupiter `$1k / $5k / $25k` Exit Reality, RugCheck + CoinGecko Pro Top-10 holders, DexScreener `5m` vs `1h` flow).
3. Scroll to **Live Track Record** to confirm live `/api/predictions/track-record` entries with SHA-256 receipt hashes, `HIT` / `MISS` / `Tracking` badges, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 2 (75s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from the GitHub Actions artifact in [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Android Share Intent:** From Chrome, X, Telegram, Pump.fun, or DexScreener, share a Solana token link (or paste a mint) to **Hindsight** — confirm it opens directly to **Tab 1 (`Forecast`)** for that token.
3. **Forecast & Position Plan:**
   - Check the **3-Model Forecast** card, scrub the chart (`TP1–TP2` / `SL` zones + pulsing Live Price dot), tap **`-20% / Even / +50% / 2x`**, and tap **`+ Any Coin`** to confirm custom tokens persist across app restarts.
   - Tap through the **4 Proof Tiles** (Historical Analogs + causal hit rate, Jupiter `$1k / $5k / $25k` Exit Reality, CoinGecko Pro + RugCheck safety, DexScreener `5m / 1h` flow + Paid Boost flag).
4. **True Mainnet Sell Guard:**
   - Open the top-right **Wallet & Seeker** pill to connect via MWA / Seeker Connect (optional `.skr` + Ed25519 SGT SIWS verification).
   - Tap **`Sell Now (Jupiter Guard)`** to verify **True Sell** direction (`Token -> USDC` or `Token -> SOL`) with `25% / 50% / 100%` balance sizing and pre-trade spread/impact protection (or run **`Devnet Proof Test (0 SOL)`**).
5. **Track Record Memo Lock, Alerts & Home Widget:**
   - Swipe to **Tab 2 (`Track Record`)**, filter `All / Graded / Pending`, tap **`Lock On-Chain (Solana Memo)`**, or tap any row to open its live `Forecast`.
   - Swipe to **Tab 3 (`Alerts`)**, tap **`Set TP/SL Push Alert`**, and confirm the **Hindsight Home Screen Widget** updates with the token, dashed TP/SL target line, and clickable **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit ML Backtest, Live Ledger & Automated Release Gate

1. **Out-of-Sample ML Proof (Zero Fabricated Numbers):**
   - Review the live source-of-truth reports [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) and [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md), generated directly from the offline Python walk-forward pipeline alongside [`packages/shared/src/model/ensembleArtifacts.json`](./packages/shared/src/model/ensembleArtifacts.json).
   - Query the live Worker metrics endpoint [`GET /api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) to inspect the exact shipped `datasetStats` (strict `>= 24h` purge gaps) and `testMetrics` from the bundled artifact.
2. **Live API & Ledger Probe:**
   - Check [`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) (`coingeckoMode: "pro_analyst"`, `kvBound: true`) and [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (live SHA-256 predictions graded every 5 minutes).
3. **Run Automated Judge Release-Readiness & Zero-Secrets Audits:**
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   node scripts/verify_release_readiness.mjs --live
   ```
   `verify_release_readiness.mjs` automatically verifies zero leaked secrets, zero legacy user-facing branding, clickable CoinGecko attribution across mobile/widget/web, ML artifact size & schema budget, exact numeric parity between `ensembleArtifacts.json` and `eval/` docs, and live Cloudflare Worker health/ledger/SOL-audit invariants.
