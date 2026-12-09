# Hindsight `v5.0.0` — 3-Minute Judge Verification Checklist

Follow these three steps (~3 minutes total) to verify the live web experience, the Seeker Android APK, and the zero-leakage ML + secret-scan audit.

---

## Step 1 (30s) — Open the Live Web Showcase

1. Open [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev).
2. In the **Live Sell Check Hero**, switch tokens (`SOL`, `JUP`, `WIF`, `BONK`, or paste any Solana mint):
   - Confirm the **3-Model Neural Exit Forecast** loads live (`TAKE PROFIT` / `SCALE OUT` / `HOLD` / `STOP-LOSS RISK` / `WAIT — NO EDGE`), showing `3/3` or `2/3` model agreement, `4h / 12h / 24h` drop risk & `24h` upside `%`, and the `1D-CNN` / `LightGBM` / `Top-50 Analogs` breakdown.
   - Verify the interactive SVG chart displays shaded **TP1–TP2 (green)** and **SL (red)** zones, pulsing **Live Price** radar dot, and 2-way target dragging.
   - Click the **1-Tap Position Plan** presets (`-20%`, `Even`, `+50%`, `2x`, `Custom Entry`) and inspect the **4 Proof Tiles** (Analogs + hit rate, Jupiter `$1k / $5k / $25k` Exit Reality, RugCheck + CoinGecko Pro Top-10 holders, DexScreener `5m` vs `1h` flow).
3. Scroll to **Live Track Record** to confirm live `/api/predictions/track-record` entries with SHA-256 receipt hashes, `HIT` / `MISS` / `Tracking` badges, and `Data powered by CoinGecko` attribution.

---

## Step 2 (60s) — Sideload & Test `hindsight-v5.0.0-apk` on Seeker / Android

1. Download **`hindsight-v5.0.0-apk`** from the GitHub Actions artifact in [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, and install:
   ```bash
   adb install -r app-release.apk
   ```
2. **Android Share Intent:** From Chrome, X, Telegram, Pump.fun, or DexScreener, share a Solana token link (or paste a mint) to **Hindsight** — confirm it opens directly to **Tab 1 (`Forecast`)** for that token.
3. **Forecast & Position Plan:**
   - Check the **3-Model Forecast** card, scrub the chart (`TP1–TP2` / `SL` zones + pulsing Live Price dot), tap **`-20% / Even / +50% / 2x`**, and tap **`+ Any Coin`** to confirm custom tokens persist across app restarts.
   - Tap through the **4 Proof Tiles** (Historical Analogs + hit rate, Jupiter `$1k / $5k / $25k` Exit Reality, CoinGecko Pro + RugCheck safety, DexScreener `5m / 1h` flow + Paid Boost flag).
4. **True Mainnet Sell Guard:**
   - Open the top-right **Wallet & Seeker** pill to connect via MWA / Seeker Connect (optional `.skr` + SGT SIWS verification).
   - Tap **`Sell Now (Jupiter Guard)`** to verify **True Sell** direction (`Token -> USDC` or `Token -> SOL`) with `25% / 50% / 100%` balance sizing and pre-trade spread/impact protection (or run **`Devnet Proof Test (0 SOL)`**).
5. **Track Record Memo Lock, Alerts & Home Widget:**
   - Swipe to **Tab 2 (`Track Record`)**, filter `All / Graded / Pending`, tap **`Lock On-Chain (Solana Memo)`**, or tap any row to open its live `Forecast`.
   - Swipe to **Tab 3 (`Alerts`)**, tap **`Set TP/SL Push Alert`** (or create an alert), and confirm the **Hindsight Home Screen Widget** updates with the token, dashed TP/SL target line, and **`Data powered by CoinGecko`** attribution.

---

## Step 3 (60s) — Audit ML Backtest, Live Ledger & Zero-Secrets Scan

1. **Out-of-Sample ML Proof:** Review [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) and [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) (`93` Solana pools, `58,873` states, `24h` purge gaps, `drop4h` AUC `0.7517`, `upside24h` AUC `0.7097`, 3/3 precision `64.67%` vs `18.41%` base rate, after-slippage PnL `+1.3709%` vs `+1.2863%` Buy & Hold).
2. **Bundled Artifacts:** Verify [`packages/shared/src/model/ensembleArtifacts.json`](./packages/shared/src/model/ensembleArtifacts.json) (`809,898` bytes / `0.772 MB`, `153–165` LightGBM trees/head, `1,600` quantized analog states, calibrated stacker `T=0.975`).
3. **Live API & Ledger Probe:** Check [`https://tapcheck-proxy.tapcheck-proxy.workers.dev/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health) and [`https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) (confirm `coingeckoMode: "pro_analyst"` and live SHA-256 predictions).
4. **Zero-Secrets Verification:** Run the repository and APK secret scanner:
   ```bash
   node scripts/verify_no_leaked_keys.mjs
   node scripts/verify_no_leaked_keys.mjs --apk path/to/app-release.apk
   ```
   Expected output: `OK: 0 leaked secrets found across repository...`.
