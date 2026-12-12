# Hindsight `v5.0.0` — Exit Timing & Guarded Execution for Solana Seeker

> **Know what to do with your position in 2 seconds.** Open Hindsight on Web or Seeker to see a single verdict (**`Sell now`**, **`Sell some`**, or **`Hold`**), 5%-step floored probabilities (`Math.floor`), green **`Target $X`** and red **`Floor $Y`** chart labels, and net exit cash after Jupiter slippage — while exact calibrated probabilities, specialist model votes, Top-100 historical analogs, and `Copy Solana Blink` sit inside **`More Details`** -> **`Technical details`**.

---

## Live Links & Artifacts

| Surface | URL / Reference |
| :--- | :--- |
| **Live Web App (Cloudflare Workers)** | [`https://hindsight.tapcheck-proxy.workers.dev`](https://hindsight.tapcheck-proxy.workers.dev) |
| **Shareable Token Check URL** | `https://hindsight.tapcheck-proxy.workers.dev/?mint=<mint>` |
| **Live API Proxy (Cloudflare Workers)** | [`https://tapcheck-proxy.tapcheck-proxy.workers.dev`](https://tapcheck-proxy.tapcheck-proxy.workers.dev) ([`/health`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/health)) |
| **Live Model Metrics & Track Record** | [`/api/model/metrics`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/model/metrics) • [`/api/predictions/track-record`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/api/predictions/track-record) |
| **Solana Actions / Blinks Manifest** | [`/actions.json`](https://tapcheck-proxy.tapcheck-proxy.workers.dev/actions.json) • `/api/actions/sell/:mint` (via `Copy Solana Blink` in `More Details` -> `Technical details`) |
| **Android Release APK (`v5.0.0`, `versionCode: 13`)** | Download **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml) |
| **Judge 3-Minute Checklist** | [`JUDGES.md`](./JUDGES.md) |
| **Model Walkthrough, Backtest & Card** | [`eval/HOW_IT_WORKS.md`](./eval/HOW_IT_WORKS.md) • [`eval/BACKTEST_REPORT.md`](./eval/BACKTEST_REPORT.md) • [`eval/MODEL_CARD.md`](./eval/MODEL_CARD.md) |
| **dApp Store Config & Privacy Policy** | [`dapp-store/config.yaml`](./dapp-store/config.yaml) • [`dapp-store/PRIVACY.md`](./dapp-store/PRIVACY.md) |

---

## What It Does for a Solana Trader

1. **2-Second Primary View & Progressive Disclosure:** Every token screen leads with a plain 3-state verdict (**`Sell now` / `Sell some` / `Hold`**), 5%-step floored probabilities (`Math.floor`), interactive green **`Target $X`** and red **`Floor $Y`** chart labels, upfront custom `$` position sizing with **`Entry`** presets (`-20%`, `Even`, `+50%`, `2x`, custom), real Jupiter net receive cash (`$1k / $5k / $25k`), and conservative 50-bps friction-adjusted historical proof (`frictionAdjustedHitRatePct`). A single collapsed **`More Details`** drawer nests **`Technical details`** (exact calibrated probabilities for `4h 3%+ Dip`, `12h 4%+ Dip`, `24h 5%+ Dip`, `24h 5%+ Rise`, 3-model breakdown, and `Copy Solana Blink`).
2. **Routing & Stale-Data Honesty:** Confirmed unroutable tokens (`NO_JUPITER_EXIT_ROUTE`) display disabled `"Can't sell right now"`, while transient errors (`JUPITER_UNAVAILABLE`) display `"Can't check right now"` + `Retry`. Both Web and Mobile enforce a 5-minute `isOldData` check that hides stale dollar values as `"--"` and disables Web chart target presets while keeping `Sell ↗` / `Sell` openable.
3. **Portfolio Check (`GET /api/wallet/:addr/triage`):** Scan any Solana wallet or `.skr` domain to rank real positions (`>= $5`, excluding dust) by urgency with total at-risk USD, net exit USD aligned with unified `selectExitCostPct` across `estimatedNetExitUsd`, `EXIT_NOW` / `WATCH_RISK` thresholds, and response payload, honest `"No live exit route"` handling for unroutable tokens (`unquotedCount` / `unquotedValueUsd`), and 1-click **`Cash Out ↗`** on Web.
4. **House-Money Exit Ladder & Clip-Splitter (`packages/shared/src/exitLadder.ts`):** Exact initials-out sizing to recover cost basis and split exits across Jupiter depth curves (`$5k/$1k` `liquidityCliffRatio`, a conservative AMM LP fee floor `min(s1k, 0.25%)` below `$1,000`, and `displayedExitCostPct` for the `$1k` display anchor so positive Jupiter price impact is never masked as `0%`).
5. **Auto-Sell & Guarded Mainnet Sell (`/api/trade/trigger/*`, `/api/trade/swap`):** Place or cancel non-custodial **Jupiter Trigger** **`Auto-Sell`** limit orders signed directly with Seed Vault / MWA after client-side verification (`triggerOrders.ts`) of server-returned `makingAmountAtomic` and `takingAmountAtomic` against user-approved `SignCard` terms; execute guarded immediate sells (`Token -> Dollars (USDC)` or `Token -> SOL` at `25% / 50% / 100%`) with user-reviewed `minOutAmountAtomic` quote pinning and top-level Solana transaction program verification; or share `https://hindsight.tapcheck-proxy.workers.dev/?mint=<mint>` links and Solana Actions v2.2 Blinks (confirmations show `%` deviation and the guaranteed minimum output floor from `otherAmountThreshold`).
6. **Tab 3 Alerts (`WatchScreen.tsx`) & Seeker Home Widget:** Background **`Price`**, **`24h 5%+ Dip`**, and **`4h 5%+ Dip`** push alerts evaluated every 5 minutes via Cloudflare Cron & Expo Push (guest bucket token isolation via `X-Alert-Token` + SIWS-authenticated wallet buckets, free limit of 3 alerts), synced 2-way with the Seeker launcher widget (`{Sell now, Sell some, Hold}`).
7. **Public 5-Minute SHA-256 Track Record:** Every benchmark call is hashed with canonical SHA-256, graded every 5 minutes against real CoinGecko prices (sequential cron: grade pending rows first, then lock new calls with canonical SHA-256 receipts verifying `"Verified match"`), and reported with separated `4h` / `24h` KPIs (`MIN_SAMPLE_FOR_HEADLINE_PCT = 10`, excluding `safetyCapApplied` rows). Client-supplied `memoTxSignature` on initial `POST /api/predictions/record` without `entryId` is rejected/ignored so every Solscan receipt link passes through `verifyPredictionMemoOnChain`. The 50 most recent rows on the live endpoint each carry a SHA-256 receipt and 0 of 50 carry an on-chain memo (regenerated 2026-12-11 22:17 UTC).

---

## Verified Out-of-Sample Model (`< 15ms` TypeScript Inference)

Three complementary model families (`1D-CNN + ResMLP`, `LightGBM + XGBoost` with multi-head `XGBoost` folded across `drop4h`, `drop12h`, `drop24h`, and `optSl24h`, and `Top-100 Historical Analogs` over `1,600` quantized Train states) run in `< 15ms` pure TypeScript (`packages/shared/src/model/ensembleArtifacts.json`, `1,019,470` bytes / `0.972 MB`), backed by an action-only RugCheck safety override that preserves pure calibrated probabilities (`criticalRiskFlag` forces `Sell now`, while non-critical `safetyCapApplied` warnings map `HOLD`/`WAIT_NO_EDGE` to `Sell some` and are excluded from directional price-model live KPIs).

Evaluated on `94` Solana pools (`174,582` hourly states: `118,784` Train / `25,844` Val / `25,783` Test) across a **12-day test window (`Nov 27 – Dec 9, 2026`, UTC; used for model selection)** with strict `24h` purge gaps before both Validation and Test (`eval/BACKTEST_REPORT.md`):

| Metric | Test Result (`Nov 27 – Dec 9, 2026`, used for model selection) |
| :--- | :--- |
| **ROC-AUC (`drop4h` / `drop12h` / `drop24h` / `upside24h`)** | **`0.7781`** / **`0.7217`** / **`0.6932`** / **`0.7855`** |
| **Calibration (`drop24h` 10-Bin ECE / Brier)** | **`0.0309`** / **`0.1921`** (`+10.73%` skill vs. base rate) |
| **3/3 Agreement Precision (`drop24h`)** | **`65.96%`** across `2,039` signals (vs. `31.34%` base rate) |

---

## How CoinGecko & Solana Are Used

- **CoinGecko Pro & Onchain (Server-Side Only):** `apps/proxy/src/services/coingecko.ts` calls `/onchain/networks/solana/tokens/{mint}` (pools, info, top 10 holders, 7d holders chart), `/pools/{pool}/ohlcv/hour?limit=168`, `/ohlcv/day?limit=90`, `/pools/{pool}/trades`, `/trending_pools`, `/new_pools`, `/onchain/search/pools`, `/simple/token_price/solana`, `/coins/{solana,bitcoin}/market_chart`, and `/onchain/wallets/{wallet}/{balances,pnl,trades}`. Zero keys ship in the APK or web client; every surface (including Web Track Record, Footer, Hero, Mobile, and Widget) renders clickable **`Data powered by CoinGecko`** and **`GeckoTerminal`** links.
- **Solana Seeker Native:** MWA & Seeker Connect (`@solana/kit`, `@wallet-ui/react-native-kit`, `@solana-mobile/seeker-connect-react-native`), Ed25519 SIWS (bound to `hindsight.tapcheck-proxy.workers.dev`) + Mainnet Seeker Genesis Token (`SGT`) anti-Sybil verification (`@solana-mobile/skr-genesis-token`), `.skr` domain resolution (`@solana-mobile/skr-domain`), Jupiter Swap & Trigger Auto-Sell limit orders, Solana Actions v2.2 Blinks, non-duplicating `entryId` Solana Memo SHA-256 receipts (`@solana-program/memo`) verified via `verifyPredictionMemoOnChain`, Android Share Intent, and `TapCheckWidget` home widget.

---

## Monorepo Layout & Zero-Secrets Architecture

```text
hindsight-seeker/
├── packages/shared/       # @tapcheck/shared: TS inference (exitEnsemble.ts), exitLadder.ts, probabilityDisplay.ts, portfolioTriage.ts, ensembleArtifacts.json
├── apps/proxy/            # Cloudflare Workers + Hono API (CoinGecko Pro, RugCheck, DexScreener, Jupiter Swap/Trigger, Blinks, 5m Cron)
├── apps/mobile/           # Seeker Android Expo/RN app (Check/ForecastScreen, Track Record, Alerts/WatchScreen, Widget)
├── apps/web/              # Web app + same-origin Service Binding proxy (hindsight.tapcheck-proxy.workers.dev)
├── ml/                    # Offline Python pipeline (fetch_dataset.py, train_ensemble.py, benchmark_models.py)
├── eval/                  # HOW_IT_WORKS.md, BACKTEST_REPORT.md & MODEL_CARD.md
├── dapp-store/            # Solana dApp Store config.yaml, PRIVACY.md, icon, banner & screenshots
└── scripts/               # verify_no_leaked_keys.mjs & verify_release_readiness.mjs
```

- Ephemeral token-audit caching and per-IP rate limiting run on Cloudflare Cache API (`caches.default`) and isolate memory, reserving `TAPCHECK_KV` strictly for durable state (`siws_nonce:*`, `sgt:*`, `alerts:*`, push tokens, `predictions:ledger:v1`).
- Root [`.env.example`](./.env.example) has **zero secrets**; mobile builds only accept `EXPO_PUBLIC_PROXY_URL`, `EXPO_PUBLIC_WEB_ORIGIN`, and `EXPO_PUBLIC_SOLANA_CLUSTER`.
- Secrets (`COINGECKO_API_KEY`, `SOLANA_MAINNET_RPC_URL`, optional `BIRDEYE_API_KEY` / `SOLSCAN_API_KEY` / `CRYPTOPANIC_API_KEY`) live only in Cloudflare Worker secrets or gitignored `apps/proxy/.dev.vars`.

---

## Local Verification & Sideloading

```bash
npm ci
npm run build:shared
npm test
npm run typecheck
npm run lint
npm run build --workspace=@tapcheck/web
node scripts/verify_no_leaked_keys.mjs
node scripts/verify_release_readiness.mjs --live
node apps/proxy/scripts/smoke_live.mjs
```

To sideload on Seeker / Android, download the **`hindsight-v5.0.0-apk`** artifact from [`.github/workflows/build-android-apk.yml`](./.github/workflows/build-android-apk.yml), unzip `app-release.apk`, verify `node scripts/verify_no_leaked_keys.mjs --apk app-release.apk`, and run `adb install -r app-release.apk`.
